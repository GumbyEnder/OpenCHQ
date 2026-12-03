#!/usr/bin/env python3
"""PB-542 mutant battery - the paradrop's cost must be the exe's S - trunc(S/5), not a manual percentage
and not a rounded float.

Subject: web/test/nodes/pb542_paradrop_loss.mjs, driven through web/test/run-one-node.mjs in the
worktree under test.

Rows:
  clean              the untouched tree: green, ONE_CTX_OK
  M-1-use-0.25       the application reads the manual's 25 per cent       -> red on the 50 rung
  M-2-round-half     trunc becomes round-half-up                          -> red on the 24 rung

Usage:  python3 web/test/mutants/pb542_paradrop_loss_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb542_paradrop_loss_mutants", env_prefix="PB542LOSS")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb542_paradrop_loss.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR_FILE = "web/server/air.mjs"

LOSS_OLD = "  const loss = Math.trunc(Number((before * combat.paradropLoss).toFixed(6)));"
M1_NEW = "  const loss = Math.trunc(Number((before * 0.25).toFixed(6))); // MUTANT M-1: the manual's 25 per cent"
M2_NEW = "  const loss = Math.round(Number((before * combat.paradropLoss).toFixed(6))); // MUTANT M-2: round half up"

EXPECT = "S - trunc(S/5)"

MUTANTS = [
    ("M-1-use-0.25", AIR_FILE, LOSS_OLD, M1_NEW, EXPECT),
    ("M-2-round-half", AIR_FILE, LOSS_OLD, M2_NEW, EXPECT),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, out))
    if not clean_ok:
        for name, verdict, body in rows:
            print("%-18s %s" % (name, verdict))
        print("\nPB542LOSS_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, expect in MUTANTS:
        target = ROOT_DIR / rel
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
        if rc != 0 and expect in out and restored and before == after and not drift:
            verdict = "PASS(red: " + expect + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif expect not in out:
                reasons.append("red, but not on the card's arm")
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s" % (row_name, body) for row_name, verdict, body in rows))
    for row_name, verdict, body in rows:
        print("%-18s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB542LOSS_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
