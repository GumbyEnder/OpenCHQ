#!/usr/bin/env python3
"""PB-534 mutant battery - a nuke fired at 1986 peace must not touch the peace.

Subject: web/test/nodes/pb534_peacetime_nuke.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP, no board server: the node builds the match itself.

Rows:
  clean                the untouched tree: green, ONE_CTX_OK
  M-1-ends-peace       a launch flips peace.active off                      -> red on the peace arm
  M-2-spends-window    a launch drains peace.units                          -> red on the window arm

Usage:  python3 web/test/mutants/pb534_peacetime_nuke_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb534_peacetime_nuke_mutants", env_prefix="PB534NUKE")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb534_peacetime_nuke.mjs"
RUNNER = "web/test/run-one-node.mjs"
LATE = "web/server/late.mjs"

# The anchor sits above nukeStrike's own call and inside the nuke branch only: the same string with
# two-space indentation exists elsewhere in the file, so the indentation is part of the anchor.
ANCHOR = "    const strike = nukeStrike(match, side, at);"

MUTANTS = [
    (
        "M-1-ends-peace", LATE,
        ANCHOR,
        "    if (match.peace) match.peace.active = false; // MUTANT M-1: the launch ends the peace\n" + ANCHOR,
        "A NUKE ENDED THE PEACE",
    ),
    (
        "M-2-spends-window", LATE,
        ANCHOR,
        "    if (match.peace) match.peace.units = 0; // MUTANT M-2: the launch spends the window\n" + ANCHOR,
        "the strike spent the peace window",
    ),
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
        print("\nPB534NUKE_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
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
    print("\nPB534NUKE_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
