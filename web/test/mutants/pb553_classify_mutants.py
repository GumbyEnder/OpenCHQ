#!/usr/bin/env python3
"""PB-553 mutant battery - the pb424 classifier must red when one of the four new entries is dropped.

PB-553 is tests-only: four --url legs that landed after the PB-508 sweep (pb528-transfer-live,
pb534-peace-nuke-live, pb535-oil-flash-live, pb538-acknotes) sat unclassified, so A-EXH was red at
origin/web 7fd2a13 with exactly those four names. The fix is one NEVER_ENDS row per leg, each reason
citing that leg's own lines.

The card asks for ONE mutant: drop one of the four classifications and A-EXH must go red on its own
line. The classifier prints the unclassified set as a JSON array, so the row that reds has to name
the dropped file, not merely fail.

  M-1-drop-acknotes     the pb538-acknotes.mjs row is deleted  -> "A-EXH every --url leg is
                                                                 classified (ENDS or NEVER_ENDS by
                                                                 name)" and the detail names the file.

"red as required" means rc != 0 AND the arm's own FAIL line is present AND the dropped leg is the
file named in its detail. A green clean tree runs first: a red that was already there cannot be
credited to a mutant. The arms file is restored byte-for-byte in a finally and the md5 is compared.

Usage:  python3 web/test/mutants/pb553_classify_mutants.py [--worktree <path>] [--log <path>]
No board data and no live host are needed: the arms file reads sources and spawns the runner stub.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb553_classify_mutants", env_prefix="PB553")

ARMS = "tests/e2e/pb424-live-leg-arms.test.mjs"

MUTANTS = [
    (
        "M-1-drop-acknotes",
        '  "pb538-acknotes.mjs": "read: flies one drop and one CAP-while-inactive in a 9999 war '
        'and counts the bar notes (:273, :334) with the clock held (:190); no ending order",\n',
        "",
        "A-EXH every --url leg is classified (ENDS or NEVER_ENDS by name)",
        "pb538-acknotes.mjs",
    ),
]


def run_arms():
    assert WT is not None
    proc = subprocess.run(
        ["node", ARMS], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def arm_red(out, arm, names):
    """rc != 0 is not a verdict: the red has to be the arm's own FAIL line, naming the dropped leg."""
    for line in out.splitlines():
        if line.startswith("FAIL ") and arm in line and names in line:
            return True
    return False


def main():
    rows = []
    rc, out = run_arms()
    rows.append((ARMS + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % ARMS)
        if LOG:
            pathlib.Path(LOG).write_text("\n\n".join(
                "=== %s %s rc=%s\n%s" % (name, verdict, code, body) for name, verdict, code, body in rows))
        return 1

    for name, old, new, arm, leg in MUTANTS:
        target = WT / ARMS
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), ARMS))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_arms()
        finally:
            target.write_bytes(original)
        after = hashlib.md5(target.read_bytes()).hexdigest()
        bitten = rc != 0 and arm_red(out, arm, leg)
        rows.append((name, "PASS(red %s)" % leg if bitten else "FAIL(%s)" % (
            "green" if rc == 0 else "rc %d without the arm's own FAIL line naming %s" % (rc, leg)), rc, out))
        rows.append((name + "-restored", "PASS(byte-identical %s)" % after if after == before
                     else "FAIL(%s -> %s)" % (before, after), 0, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s %s rc=%s\n%s" % (name, verdict, code, body) for name, verdict, code, body in rows))

    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"^FAIL .*", body, re.M)
            tail = "  <- " + hit.group(0)[:200] if hit else ""
            if "rc=" in verdict and "clean" not in name:
                pass
        print("%-32s %s%s" % (name, verdict, tail))

    mutated = [row for row in rows if not row[0].endswith(("-clean", "-restored"))]
    wrong = [row for row in mutated if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(mutated), len(mutated) - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
