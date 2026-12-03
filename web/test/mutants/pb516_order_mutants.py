#!/usr/bin/env python3
"""PB-516 mutant battery - the missile refusal ORDER.

Subject: web/test/nodes/pb516_refusal_order.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

The clean row runs the node on the untouched tree. Each mutant restores one half of the OLD order and
the declared red set is the arm label the node's first failing line names.

Rows:
  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-lead-first        late.useTool grades the lead before the aim again        -> a
                        (the old order: home + shield + lead reads the lead sentence)
  M-2-shield-first      nukestrike.nukeTarget grades the shield before home      -> a
                        (the old oracle order: a home cell inside its own shield reads 0xDC)
  M-3-shield-dropped    shieldedCapital() is short-circuited to null             -> b
                        (proves arm (b) is graded by the shield and not by the lead behind it)

Usage:  python3 web/test/mutants/pb516_order_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb516_order_mutants", env_prefix="PB516ORDER")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb516_refusal_order.mjs"
RUNNER = "web/test/run-one-node.mjs"
LATE = "web/server/late.mjs"
NUKES = "web/server/nukestrike.mjs"

MUTANTS = [
    (
        "M-1-lead-first", LATE,
        "    // PB-230: the refusals, all above the charge and each with its own sentence - the capital shield",
        "    if (!nukeStatus(match, side).allowed) return { error: nukeStatus(match, side).reason }; // MUTANT M-1: the lead is graded first\n"
        "    // PB-230: the refusals, all above the charge and each with its own sentence - the capital shield",
        ["a"],
    ),
    (
        "M-2-shield-first", NUKES,
        "  // PB-516: the exe's id-8 arm tests the cell's HOME COUNTRY",
        "  { const sh = shieldedCapital(match, cell); if (sh) return { error: CAPITAL_SHIELD_TEXT, capital: { x: sh.x, y: sh.y, side: sh.side } }; } // MUTANT M-2: the shield is graded first\n"
        "  // PB-516: the exe's id-8 arm tests the cell's HOME COUNTRY",
        ["a"],
    ),
    (
        "M-3-shield-dropped", NUKES,
        "  const shield = shieldedCapital(match, cell);",
        "  const shield = false && shieldedCapital(match, cell); // MUTANT M-3: the shield is dropped",
        ["b"],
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb516:\s+\(([^)]+)\)", out)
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
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, rc, out))
    if not clean_ok:
        for name, verdict, code, body in rows:
            print("%-42s %s" % (name, verdict))
        print("\nPB516ORDER_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and before == after and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored or before != after:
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
    print("\nPB516ORDER_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
