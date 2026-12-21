#!/usr/bin/env python3
"""PB-875 mutant battery - each submarine-visibility seam must bite on its own arm.

The subject is web/test/nodes/pb875_sub_visibility_guard.mjs, driven through
web/test/run-one-node.mjs in the worktree under test. No HTTP: the node builds matches
in-process.

Rows (the declared red arm is the letter the node's first failing line names):

  clean                   the untouched tree: green, ONE_CTX_OK
  M-1-sub-always-visible  the hiding clause is gone: a still boat is drawn        -> (a)
  M-2-contact-not-a-door  a fighting boat is hidden again: contact reveals none   -> (a)
  M-3-radius-exclusive    the class radius stops being inclusive at its edge      -> (b)
  M-4-sub-memory-six      a sub seeds like a surface unit: six drawn values       -> (c)

"red as required" means rc != 0 AND the first ONE_CTX_FAIL line names the arm.

M-1 and M-2 both name (a) on purpose: (a) is the contact-door arm and carries both ends of
the door - the pre-tick still-absent control (M-1 reds it) and the post-contact present
assert (M-2 reds it). The dock-door and air-recon mutants the card listed as examples
already live in the pb593 and pb413 batteries; this battery's mutants target the three
seams pb875 adds, and M-1 carries the live anchor for the hiding clause the (stale-anchor)
pb593 battery's M-1 row can no longer apply.

Usage:  python3 web/test/mutants/pb875_sub_sight_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb875_sub_sight_mutants", env_prefix="PB875")
ROOT_DIR = WT

NODE_FILE = "pb875_sub_visibility_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
VIEW = "web/server/view.mjs"
RULES = "web/server/rules.mjs"

CLAUSE = (
    "  if (unit.kind === \"submarine\" && !movedThisRound(unit, match) && !unit.fighting\n"
    "    && !inOwnDock(match, side, unit)) return false;\n"
)

MUTANTS = [
    ("M-1-sub-always-visible", VIEW, CLAUSE,
     "  // PB-875 M-1: the hiding clause is gone - a still boat is drawn\n", ["a"]),
    ("M-2-contact-not-a-door", VIEW,
     "!movedThisRound(unit, match) && !unit.fighting\n",
     "!movedThisRound(unit, match) && true\n", ["a"]),
    ("M-3-radius-exclusive", RULES,
     "return distance2(from, to) <= r2;",
     "return distance2(from, to) < r2;", ["b"]),
    ("M-4-sub-memory-six", VIEW,
     "n: unit.kind === \"submarine\" ? 6 : 1,",
     "n: 1,", ["c"]),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb875: \(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    if not (ROOT_DIR / "web").is_dir():
        print("not a worktree: " + str(ROOT_DIR))
        return 64
    baseline = dirty_set()
    rows = []
    logs = []

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc))
    logs.append("===== clean (rc=%d)\n%s" % (rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        got = failed_arms(out)
        ok = rc != 0 and got == arms_wanted and restored and not drift
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ")") if ok else
                   "WRONG (rc=%d arms=%s restored=%s drift=%s)" % (rc, got, restored, drift), rc))
        logs.append("===== %s (rc=%d)\n%s" % (name, rc, out))

    print("")
    width = max(len(r[0]) for r in rows) + 2
    for name, verdict, rc in rows:
        print(name.ljust(width) + verdict)
    if LOG:
        pathlib.Path(LOG).expanduser().write_text("\n".join(logs))
        print("log: " + LOG)
    bad = [r for r in rows if not r[1].startswith(("PASS", "RED-AS-REQUIRED"))]
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())