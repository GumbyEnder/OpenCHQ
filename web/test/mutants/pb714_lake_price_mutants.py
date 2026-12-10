#!/usr/bin/env python3
"""PB-714 mutant battery - two mutations, each must red its named token.

Subject: web/test/nodes/pb714_lake_price.mjs, driven through web/test/run-one-node.mjs. No HTTP.
This card is tests-only (an arm), so both mutations break PRODUCT behaviour the arm grades, in the
two ways a lake step can be mispriced:

Rows:
  clean                  untouched tree: green, ONE_CTX_OK
  M-1-lake-free          config.terrain.stepCost.lake 20 -> 0, the reading that treats the path byte
                         (DS:0x011C[3] = 0) as the price and makes a lake step free
                                                                     -> PB714-table
  M-2-charge-path-byte   move.mjs's ordered-step charge reads pathCostFor instead of stepCostFor, so
                         every step is billed at its ROUTING cost (lake 0 floored to 1)
                                                                     -> PB714-debit

Usage:  python3 web/test/mutants/pb714_lake_price_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb714_lake_price_mutants", env_prefix="PB714")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb714_lake_price.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
MOVE = "web/server/move.mjs"
NODE = "web/test/nodes/pb714_lake_price.mjs"

LAKE_PRICE = '        "lake": 20,\n'
LAKE_FREE = '        "lake": 0,\n'

CHARGE_HEAD = (
    "      const stepCost = metered\n"
    "        ? Math.max(1, stepCostFor(terrainAt(piece.x, piece.y)))\n"
)
CHARGE_PATH = (
    "      const stepCost = metered\n"
    "        ? Math.max(1, pathCostFor(terrainAt(piece.x, piece.y))) // MUTANT M-2\n"
)

MUTANTS = [
    ("M-1-lake-free", CONFIG, LAKE_PRICE, LAKE_FREE, "PB714-table"),
    ("M-2-charge-path-byte", MOVE, CHARGE_HEAD, CHARGE_PATH, "PB714-debit"),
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
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, marker in MUTANTS:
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
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-24s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB714_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
