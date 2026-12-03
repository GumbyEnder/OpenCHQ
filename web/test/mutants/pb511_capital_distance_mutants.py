#!/usr/bin/env python3
"""PB-511 mutant battery - the capital rule is the exe's squared distance.

Subject: web/test/nodes/pb511_capital_distance.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (the declared red set is the arm label the node's first failing line names):

  clean                     the untouched tree: green, ONE_CTX_OK
  M-1-linear-cap            the old rule is restored verbatim: linear units < 1499        -> (b)
                            (restored byte-identical; the harness checks that in the same row)

M-1 is the exact regression PB-504 item 1 named: 1499/30 = 49.97 tiles instead of sqrt(1499) = 38.72.
The metric arm (a) stays green under it on purpose - the defect was the call site's spelling, not
FUN_188b_0216 - so (b) is the arm that has to catch it.

Usage:  python3 web/test/mutants/pb511_capital_distance_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; the mutant is restored byte-for-byte.
"""
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb511_capital_distance_mutants", env_prefix="PB511CD")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb511_capital_distance.mjs"
RUNNER = "web/test/run-one-node.mjs"
WORLDGEN = "web/server/worldgen.mjs"

MUTANTS = [
    (
        "M-1-linear-cap", WORLDGEN,
        "      if (distanceSquared(pick, blue) <= CAPITAL_MIN_DIST2) continue;",
        "      if (distanceUnits(pick, blue) < 1499) continue; // MUTANT M-1: the linear cap",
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb511:\s+\(([^)]+)\)", out)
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
    print("\nPB511CD_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
