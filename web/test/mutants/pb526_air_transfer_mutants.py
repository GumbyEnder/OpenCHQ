#!/usr/bin/env python3
"""PB-526 mutant battery - an air transfer is unready 8 rounds, not 4, and the charge STACKS.

Subject: web/test/nodes/pb526_air_transfer.mjs, driven through web/test/run-one-node.mjs with the
NODE argv shape the runner actually takes (`<repo-root> <node-file>`). No HTTP.

Rows:
  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-gate-restored     the old `air.mjs` readiness refusal is put back, so an unready plane is
                        turned away instead of transferring                     -> a
                        (PM 12583 s3 AC (c): restoring the :305 gate must red (a))
  M-2-reset-not-add     the charge overwrites `round + cost` instead of adding to what the plane
                        already owes                                          -> a
                        (proves (a)'s 5-left -> 13 is graded by the ADD, not by the charge. Only 'a'
                        can print: the node fails fast on the first mismatch, and the 2-left -> 10
                        half is graded by M-3's cap row. Wording fixed per frodo 12596 s5 / PM
                        12598 s2; no arm changes.)
  M-3-cap-dropped       the 15 cap is removed (remaining + cost, uncapped)     -> b
                        (12 + 8 must be 15, not 20)

Usage:  python3 web/test/mutants/pb526_air_transfer_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb526_air_transfer_mutants", env_prefix="PB526")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb526_air_transfer.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"

GATE_ANCHOR = (
    "  // PB-526 (PM 12583 s3): the exe has NO readiness gate on a transfer. "
)
GATE_RESTORED = (
    "  const remaining0 = inactiveRounds(plane, match.round);\n"
    "  if (remaining0 > 0) return { error: `That aircraft is inactive for ${remaining0} more rounds.` }; "
    "// MUTANT M-1: the removed gate\n" + GATE_ANCHOR
)

ADD_LINE = "    plane.inactiveUntil = now + Math.min(UNREADY_CAP, remaining + cost);"
RESET_LINE = "    plane.inactiveUntil = now + cost; // MUTANT M-2: reset, not add"
CAPLESS_LINE = "    plane.inactiveUntil = now + (remaining + cost); // MUTANT M-3: no 15 cap"

MUTANTS = [
    ("M-1-gate-restored", AIR, GATE_ANCHOR, GATE_RESTORED, ["a"]),
    ("M-2-reset-not-add", AIR, ADD_LINE, RESET_LINE, ["a"]),
    ("M-3-cap-dropped", AIR, ADD_LINE, CAPLESS_LINE, ["b"]),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+([a-z]):", out)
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
        print("\nPB526_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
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
    print("\nPB526_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
