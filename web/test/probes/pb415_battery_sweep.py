#!/usr/bin/env python3
"""PB-415 adoption sweep: every battery speaks the one invocation contract.

For each web/test/mutants/*.py (except the shared _harness.py):
  - py_compile
  - `--help` exits 0
  - `--bogus` exits 64 and prints one `FAIL <battery> :: bad invocation:` line plus the usage line
  - no bespoke parser left: no `sys.argv[1:]` filter/hand-rolled `--worktree` loop outside _harness
  - the battery imports the harness (or is the argparse-only t030_ac8 case, which prints line one)

Then, for the batteries whose LOG is a source file, every MUTANTS entry's path must exist, which is
what the LOG -> LOG_SRC rename has to preserve.

Usage: python3 web/test/probes/pb415_battery_sweep.py [--worktree <path>]
Prints PB415_SWEEP OK/FAIL and exits 0/1.
"""
import os
import pathlib
import py_compile
import re
import subprocess
import sys

ROOT = pathlib.Path(os.environ.get("PB415_WT", pathlib.Path(__file__).resolve().parents[3])).resolve()
for i, arg in enumerate(sys.argv[1:]):
    if arg == "--worktree" and i + 2 <= len(sys.argv):
        ROOT = pathlib.Path(sys.argv[i + 2]).resolve()
    elif arg.startswith("--worktree="):
        ROOT = pathlib.Path(arg.split("=", 1)[1]).resolve()
MUTANTS = ROOT / "web" / "test" / "mutants"
SOURCE_LOG = ["pb374_aid_rules_mutants.py", "pb378_crisis_mutants.py", "pb386_peace_names_mutants.py",
              "pb389_strike_names_mutants.py", "pb393_sight_entry_mutants.py"]

bad = 0


def mark(label, ok, detail):
    global bad
    if not ok:
        bad += 1
    print(("PASS " if ok else "FAIL ") + label + " :: " + detail)


def run(argv):
    return subprocess.run([sys.executable] + argv, cwd=str(ROOT), stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True, timeout=120)


files = sorted(p for p in MUTANTS.glob("*.py") if p.name != "_harness.py")
for path in files:
    name = path.stem
    try:
        py_compile.compile(str(path), doraise=True)
        compiled = True
    except py_compile.PyCompileError as exc:
        compiled = False
        print("FAIL %s :: compile: %s" % (name, exc.msg.strip().splitlines()[-1]))
    help_proc = run([str(path), "--help"])
    bad_proc = run([str(path), "--bogus"])
    out = bad_proc.stdout + bad_proc.stderr
    one_fail = out.count("FAIL ") == 1 and ("FAIL %s :: bad invocation: " % name) in out
    usage_line = "usage:" in out and name in out
    text = path.read_text()
    bespoke = bool(re.search(r"sys\.argv\[1:\]", text)) and "_harness" not in text
    harness = "from _harness import" in text
    ok = compiled and help_proc.returncode == 0 and bad_proc.returncode == 64 and one_fail and usage_line \
        and not bespoke and (harness or name == "t030_ac8_fix_mutants")
    mark(name, ok, "compile=%s help=%d bogus=%d fail_line=%s usage=%s harness=%s bespoke=%s"
         % (compiled, help_proc.returncode, bad_proc.returncode, one_fail, usage_line, harness, bespoke))

# LOG -> LOG_SRC: every mutant path in those five must resolve to a real file
probe = (
    "import importlib.util, sys, pathlib\n"
    "sys.path.insert(0, str(pathlib.Path(sys.argv[1]).parent))\n"
    "sys.argv = [sys.argv[1]]\n"
    "spec = importlib.util.spec_from_file_location('m', sys.argv[0])\n"
    "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)\n"
    "print('MUTANTS=%d' % len(m.MUTANTS))\n"
)
for name in SOURCE_LOG:
    path = MUTANTS / name
    proc = subprocess.run([sys.executable, "-c", probe, str(path)], cwd=str(ROOT), stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True, timeout=120)
    detail = (proc.stdout + proc.stderr).strip().splitlines()
    count = next((l for l in detail if l.startswith("MUTANTS=")), "MUTANTS=?")
    ok = proc.returncode == 0 and count != "MUTANTS=0"
    mark(name + " renames LOG to LOG_SRC", ok, "rc=%d %s %s" % (proc.returncode, count,
                                                                "" if ok else " | ".join(detail[-2:])))

print("PB415_SWEEP " + ("FAIL" if bad else "OK") + " - %d/%d checks" % (len(files) + len(SOURCE_LOG) - bad,
                                                                        len(files) + len(SOURCE_LOG)))
sys.exit(1 if bad else 0)
