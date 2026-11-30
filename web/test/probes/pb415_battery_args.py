#!/usr/bin/env python3
"""PB-415 probe: one invocation contract for every mutant battery.

Runs the shared parser (web/test/mutants/_harness.py) through every shape a caller uses, and a
crash through the failure hook, in child processes so the exit codes are real:

  (a) `--worktree=<path>` and `--worktree <path>` resolve to the same absolute tree, and line one
      is `worktree=<abs> HEAD=<sha>` with the tree's own HEAD;
  (b) `--log=<path>` and `--log <path>` both reach the battery (the PB-412 bug: `--log=` used to be
      read as the worktree);
  (c) a bare positional repo root still works;
  (d) an unknown option, a missing value, and a path that is not a worktree each exit 64 with
      `FAIL <battery> :: bad invocation:` and the usage line;
  (e) an uncaught exception prints `FAIL <battery> :: <ExcType>: <msg>` and exits 1, with no
      "Traceback (most recent call last)" in the output.

Usage: python3 web/test/probes/pb415_battery_args.py [--worktree <path>]
The probe grades itself: PB415_ARGS OK / FAIL, rc 0 / 1.
"""
import os
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
WT = pathlib.Path(os.environ.get("PB415_WT", HERE.parent.parent.parent)).resolve()
for i, arg in enumerate(sys.argv[1:]):
    if arg == "--worktree" and i + 2 <= len(sys.argv) - 1:
        WT = pathlib.Path(sys.argv[i + 2]).resolve()
    elif arg.startswith("--worktree="):
        WT = pathlib.Path(arg.split("=", 1)[1]).resolve()

MUTANTS = WT / "web" / "test" / "mutants"
assert (MUTANTS / "_harness.py").is_file(), "no _harness.py under " + str(MUTANTS)

bad = 0


def mark(label, ok, detail):
    global bad
    if not ok:
        bad += 1
    print(("PASS " if ok else "FAIL ") + label + " :: " + detail)


def run(argv, cwd=None):
    env = dict(os.environ)
    env["PYTHONPATH"] = str(MUTANTS) + os.pathsep + env.get("PYTHONPATH", "")
    return subprocess.run([sys.executable, "-c", argv] if isinstance(argv, str) else [sys.executable] + argv,
                          cwd=str(cwd or WT), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                          timeout=60)


CALL = ("import sys, pathlib; sys.path.insert(0, %r);"
        "from _harness import battery;"
        "wt, log = battery('probe', sys.argv[1:]);"
        "print('WT=%%s LOG=%%s' %% (wt, log))" % str(MUTANTS))


def head_of(worktree):
    out = subprocess.run(["git", "-C", str(worktree), "rev-parse", "HEAD"], stdout=subprocess.PIPE, text=True)
    return out.stdout.strip()


# (a) both spine forms, same tree, line one names the tree's own HEAD
for form, argv in (("--worktree=<path>", ["--worktree=" + str(WT)]), ("--worktree <path>", ["--worktree", str(WT)])):
    proc = run(["-c", CALL] + argv, cwd="/")  # cwd outside the repo: the flag, not the cwd, decides
    first = (proc.stdout.splitlines() or [""])[0]
    mark("(a) %s resolves the tree and prints line one" % form,
         proc.returncode == 0 and first == "worktree=%s HEAD=%s" % (WT, head_of(WT)) and "WT=%s " % WT in proc.stdout,
         "rc=%d first=%r evidence=%r" % (proc.returncode, first, proc.stdout.strip()[:200]))

# (b) --log both forms reaches the parser (PB-412: it used to land in the worktree slot)
for form, argv in (("--log=<path>", ["--log=/tmp/pb415-a.log"]), ("--log <path>", ["--log", "/tmp/pb415-b.log"])):
    proc = run(["-c", CALL, "--worktree=" + str(WT)] + argv, cwd="/")
    mark("(b) %s reaches the battery" % form,
         proc.returncode == 0 and ("LOG=" + argv[-1].split("=", 1)[-1]) in proc.stdout,
         "rc=%d out=%r" % (proc.returncode, proc.stdout.strip()[:200]))

# (c) a bare positional repo root
proc = run(["-c", CALL, str(WT)], cwd="/")
mark("(c) a bare positional repo root still works",
     proc.returncode == 0 and ("WT=%s " % WT) in proc.stdout, "rc=%d out=%r" % (proc.returncode, proc.stdout.strip()[:160]))

# (d) bad invocations: 64, one FAIL line, usage
cases = [
    ("unknown option", ["--bogus"], "unknown option --bogus"),
    ("missing value", ["--worktree"], "--worktree needs a value"),
    ("not a worktree", ["--worktree=/tmp"], "not a worktree"),
]
for label, argv, want in cases:
    proc = run(["-c", CALL] + argv, cwd="/")
    out = proc.stdout + proc.stderr
    mark("(d) %s exits 64 with a FAIL line" % label,
         proc.returncode == 64 and ("FAIL probe :: bad invocation: " in out) and want in out
         and "usage: python3 web/test/mutants/probe.py" in out,
         "rc=%d out=%r" % (proc.returncode, out.strip()[:260]))

# (e) a crash prints the battery's FAIL line, not a bare traceback
crash = ("import sys; sys.path.insert(0, %r); from _harness import install_fail_line;"
         "install_fail_line('probe'); raise RuntimeError('boom')" % str(MUTANTS))
proc = run(["-c", crash], cwd="/")
out = proc.stdout + proc.stderr
mark("(e) a crash prints FAIL <battery> :: <ExcType>: <msg>",
     proc.returncode == 1 and "FAIL probe :: RuntimeError: boom" in out and "Traceback (most recent call last)" not in out,
     "rc=%d out=%r" % (proc.returncode, out.strip()[:260]))

print("PB415_ARGS " + ("FAIL" if bad else "OK") + " - %d/%d checks" % (9 - bad, 9))
sys.exit(1 if bad else 0)
