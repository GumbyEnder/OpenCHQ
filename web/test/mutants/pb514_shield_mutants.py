#!/usr/bin/env python3
"""PB-514 mutant battery - the missile capital shield.

Subject: web/test/nodes/pb514_missile_shield.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (the declared red set is the arm label the node's first failing line names):

  clean                     the untouched tree: green, ONE_CTX_OK
  M-1-no-shield             shieldedCapital() always answers null               -> c
                            (the shield is gone: the first arm to notice is the boundary, because the
                            node's useTool arms above it do not depend on the shield and its (d) arm
                            is below (c); the file is restored byte-identical)
  M-2-inclusive-25          the strict `< 0x19` becomes `<= 0x19`                -> c
                            (five tiles exactly is refused, which the archive does not do)

The card asks for one mutant that drops the shield and reds (c); M-2 is the second, cheaper proof
that the boundary itself is graded and not just the presence of a check.

Usage:  python3 web/test/mutants/pb514_shield_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; the mutant is restored byte-for-byte.
"""
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb514_shield_mutants", env_prefix="PB514SH")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb514_missile_shield.mjs"
RUNNER = "web/test/run-one-node.mjs"
NUKES = "web/server/nukestrike.mjs"

MUTANTS = [
    (
        "M-1-no-shield", NUKES,
        "    if (distanceSquared(capital, cell) < CAPITAL_SHIELD_DIST2) return capital;",
        "    if (false && distanceSquared(capital, cell) < CAPITAL_SHIELD_DIST2) return capital; // MUTANT M-1: the shield is dropped",
        ["c"],
    ),
    (
        "M-2-inclusive-25", NUKES,
        "    if (distanceSquared(capital, cell) < CAPITAL_SHIELD_DIST2) return capital;",
        "    if (distanceSquared(capital, cell) <= CAPITAL_SHIELD_DIST2) return capital; // MUTANT M-2: the strict compare is flipped",
        ["c"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb514:\s+\(([^)]+)\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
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
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB514SH_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
