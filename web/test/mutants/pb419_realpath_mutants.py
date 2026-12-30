#!/usr/bin/env python3
"""PB-419 mutant battery - put the non-realpath compare back, and the symlink probe must red.

PB-419's subject is the entry guard in web/test/run.mjs. Node resolves the entry module to its real
path, so import.meta.url names the real file while process.argv[1] keeps the path the caller typed;
comparing them without realpath made `node <symlink-to-run.mjs>` exit 0 having run and printed
nothing. The probe (web/test/probes/pb419_symlink_probe.mjs) runs the suite through a symlink from a
temp cwd and requires the summary and WEB_OK.

  M-1-nonrealpath-compare  the guard goes back to
                           path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
                           -> the symlink run prints nothing, the probe reds exactly arm (a),
                           and nothing else is disturbed.

Tests-only ticket: no product row is touched by the clean tree or by the mutant.

Usage:  python3 web/test/mutants/pb419_realpath_mutants.py [--worktree <path>] [--log <path>]
The expected-passed count is the PB419_EXPECT_PASSED env fallback (PB-1066: PB-415's harness owns
argv, so --expect-passed is not a CLI flag); when set, the probe is run with --expect-passed=<n>.
The tree must be clean before and after; the mutant is restored byte-for-byte. OPENCHQ_DATA is
inherited when set (the probe and the suite read it), so pass the reference tree to keep 297.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb419_realpath_mutants", env_prefix="PB419")
# PB-1066: PB-415's parser replacement dropped this battery's EXPECT assignment (the pre-PB-415
# parser read it from PB419_EXPECT_PASSED / --expect-passed), leaving run_probe() reading a name
# defined nowhere - every call died NameError at the `if EXPECT:` line and the battery never
# graded. EXPECT holds the expected passed count the probe pins with --expect-passed; the env
# fallback keeps its old name per the harness rule. Empty (the default) = the probe runs unpinned.
EXPECT = os.environ.get("PB419_EXPECT_PASSED", "")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PROBE = "web/test/probes/pb419_symlink_probe.mjs"
RUNNER = "web/test/run.mjs"

MUTANTS = [
    (
        "M-1-nonrealpath-compare", RUNNER,
        "const invokedDirectly =\n"
        "  Boolean(process.argv[1]) &&\n"
        "  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));\n",
        "// MUTANT M-1: the non-realpath compare is back\n"
        "const invokedDirectly =\n"
        "  Boolean(process.argv[1]) &&\n"
        "  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);\n",
        ["(a) node <symlink-to-run.mjs> runs the suite and prints the summary"],
    ),
]


def run_probe():
    cmd = ["node", PROBE]
    if EXPECT:
        cmd.append("--expect-passed=" + str(EXPECT))
    proc = subprocess.run(
        cmd, cwd=str(ROOT_DIR), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1500,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"],
                          cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The probe's own `FAIL <arm> :: <detail>` lines, arm text only."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            arms.append(line[5:].split(" :: ", 1)[0].strip())
    return arms


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_probe()
    clean_ok = rc == 0 and not failed_arms(out) and "PB419_PROBE_OK" in out
    rows.append((PROBE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PROBE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_probe()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no FAIL line")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no FAIL line for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> probe", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB419_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
