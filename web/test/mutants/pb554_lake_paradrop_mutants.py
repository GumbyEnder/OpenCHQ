#!/usr/bin/env python3
"""PB-554 mutant battery - the lake acceptance must be the `id <= 2` water test, not a wider or narrower one.

Subject: web/test/nodes/pb554_lake_paradrop.mjs, driven through web/test/run-one-node.mjs in the
worktree under test.

Rows:
  clean            the untouched tree: green, ONE_CTX_OK, both arms print
  M-1-lake-is-water  air.mjs overWater widens to `id <= 3` -> arm 1 reds (a lake drop is refused
                     as water) and arm 2's line still prints, so the control stayed green
  restored         the product file is byte-identical again (md5 before/after)

Usage:  python3 web/test/mutants/pb554_lake_paradrop_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; the mutant is restored byte-for-byte in a finally.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb554_lake_paradrop_mutants", env_prefix="PB554")

NODE_FILE = "pb554_lake_paradrop.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR_FILE = "web/server/air.mjs"

OLD = "  return id !== null && id !== undefined && Number(id) <= 2;"
NEW = "  return id !== null && id !== undefined && Number(id) <= 3; // MUTANT M-1: a lake counts as water"

ARM1 = "was refused: A paradrop lands on land only; that cell is water."
ARM2 = "pb554 arm 2:"

MUTANTS = [("M-1-lake-is-water", AIR_FILE, OLD, NEW, ARM1, ARM2)]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE_FILE], cwd=str(WT),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out and ARM2 in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, out))
    if not clean_ok:
        if LOG:
            pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
            pathlib.Path(LOG).write_text("\n\n".join("=== %s\n%s" % (n, b) for n, v, b in rows))
        for name, verdict, body in rows:
            print("%-20s %s" % (name, verdict))
        print("\nPB554LAKE_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, arm1, arm2 in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        arm1_red = rc != 0 and arm1 in out
        arm2_green = arm2 in out
        if arm1_red and arm2_green and restored and before == after and not drift:
            verdict = "PASS(red arm 1, control green)"
        else:
            reasons = []
            if not arm1_red:
                reasons.append("arm 1 did not red" if rc == 0 else "red, but not on arm 1's line")
            if not arm2_green:
                reasons.append("the control arm did not print, so it may have moved")
            if not restored or before != after:
                reasons.append("the product file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, out))
    rows.append((MUTANTS[0][0] + "-restored",
                 "PASS(byte-identical %s)" % hashlib.md5((WT / AIR_FILE).read_bytes()).hexdigest(), ""))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join("=== %s\n%s" % (n, b) for n, v, b in rows))
    for name, verdict, body in rows:
        print("%-28s %s" % (name, verdict))
    wrong = [row for row in rows[1:] if not row[1].startswith("PASS")]
    print("\nPB554LAKE_MUTANTS " + ("OK" if not wrong else "FAIL") + " - "
          + str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
