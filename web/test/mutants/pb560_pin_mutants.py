#!/usr/bin/env python3
"""PB-560 mutant battery - the per-leg pin must be able to go RED on its own line.

The card asks for ONE mutant: make the compare always true and a named leg must red ON THE PIN LINE,
not on a downstream check. That is what M-1 does, and what the arm's `PIN-NAMED` line grades.

The graded command is the arm itself (tests/e2e/pb560-pin-arms.test.mjs), not a live leg: the arm
starts its own stub host on 127.0.0.1 and hands pb157a-air-bomb.mjs a literal the stub does not
serve. No production host, no account store, no real match is touched.

  clean tree   -> PB560_PIN_ARMS OK (required first: a red tree credits nothing to a mutant)
  M-1          -> the arm exits non-zero with "FAIL PIN-NAMED a named leg refuses the wrong build"

A red counts only when it is that exact line: a crash, a timeout or a different PIN-* check failing
is not the pin biting.

Usage:  python3 web/test/mutants/pb560_pin_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb560_pin_mutants", env_prefix="PB560")

ARM = "tests/e2e/pb560-pin-arms.test.mjs"

MUTANTS = [
    (
        "M-1-compare-always-true", "tests/e2e/pin.mjs",
        "  if (!served.startsWith(expect)) {",
        "  if (false) {  // MUTANT M-1: the compare always passes",
        "PIN-NAMED a named leg refuses the wrong build",
    ),
]


def run_arm():
    assert WT is not None
    proc = subprocess.run(
        ["node", ARM], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def arm_red(out, arm):
    """The arm's own FAIL line for `arm`, not any red it happens to print."""
    return re.search(r"^FAIL " + re.escape(arm) + r"( |$)", out, re.M) is not None


def write_log(rows):
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))


def main():
    rows = []
    rc, out = run_arm()
    rows.append((ARM + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean arm is already red - the mutant proves nothing")
        write_log(rows)
        for name, verdict, code, body in rows:
            print("%-30s %s" % (name, verdict))
        return 1

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            write_log(rows)
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_arm()
        finally:
            target.write_bytes(original)
        bitten = rc != 0 and arm_red(out, arm)
        verdict = "PASS(red %s)" % arm if bitten else "FAIL(%s)" % (
            "green" if rc == 0 else "rc %d without the pin's own FAIL line" % rc)
        rows.append((name, verdict, rc, out))

    write_log(rows)
    for name, verdict, code, body in rows:
        print("%-30s %s" % (name, verdict))
    mutated = [row for row in rows if not row[0].endswith("-clean")]
    wrong = [row for row in mutated if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(mutated), len(mutated) - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
