#!/usr/bin/env python3
"""PB-653 (ii) mutant battery - break the queue test and the conditional rotation.

Subject: web/test/nodes/pb653ii_queue_rotation.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (the declared red set is the arm letter the node's first failing line names):

  clean                        the untouched tree: green, ONE_CTX_OK
  M-1-queue-ignored            queueRank() returns its list untouched, i.e. 0c27bf9's old behaviour
                               (order the nearest hull whatever stands in front of it)      -> (a)
  M-2-rotate-every-round       needsRotation() is always true when there are two rungs, i.e. the
                               unconditional ring that regressed the 651 row (PM 14220 §1)  -> (b)

M-1 is the card's own lever: with the queue ignored, the near hull behind a live path is ordered
again and the clear hull is not preferred. M-2 is the re-cut's whole point.

Usage:  python3 web/test/mutants/pb653ii_queue_rotation_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb653ii_queue_rotation_mutants", env_prefix="PB653II")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb653ii_queue_rotation.mjs"
RUNNER = "web/test/run-one-node.mjs"
POLICY = "tests/e2e/soak-policy.mjs"

QUEUE_HEAD = """  const cells = Number(opts.cells ?? meterCells(f));
  const list = (rows || []).slice();
  if (!Number.isFinite(cells)) return list;
"""

QUEUE_MUTANT = """  const cells = Number(opts.cells ?? meterCells(f));
  const list = (rows || []).slice();
  return list; // MUTANT M-1: the queue is ignored, the old nearest-hull pick is back
"""

ROTATE_HEAD = """  const stallRounds = Number(opts.stallRounds ?? STALL_ROUNDS);
  if (!Array.isArray(priced) || priced.length < 2) return false;
"""

ROTATE_MUTANT = """  const stallRounds = Number(opts.stallRounds ?? STALL_ROUNDS);
  return Array.isArray(priced) && priced.length >= 2; // MUTANT M-2: rotate every round
"""

MUTANTS = [
    ("M-1-queue-ignored", POLICY, QUEUE_HEAD, QUEUE_MUTANT, ["a"]),
    ("M-2-rotate-every-round", POLICY, ROTATE_HEAD, ROTATE_MUTANT, ["b"]),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+\(([a-z])\)", out)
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
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB653II_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
