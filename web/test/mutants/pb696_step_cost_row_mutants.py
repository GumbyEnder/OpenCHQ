#!/usr/bin/env python3
"""PB-696 mutant battery - five mutations, each must red its named token.

Subject: web/test/nodes/pb696_step_cost_row.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                    untouched tree: green, ONE_CTX_OK
  M-1-fold-off             stepCostFor reads the raw painted id again, so a facility cell (port id
                           15) prices at the 0x1976 byte the exe can never index - 0x00, floored to
                           1 by every reader                       -> PB696-fold
  M-2-id-table             a row INSIDE the exe's own 0-14 table moves (desert 20 -> 25), so the
                           quote no longer matches the measured DS:0x1976 vector byte for byte
                                                                        -> PB696-table
  M-3-340-cheap-step       stepsThisPass' no-route arm quotes 1 a step instead of the ground under
                           the piece                                        -> PB696-reader-340
  M-4-407-flat-quote       walkRounds quotes 1 a step on the metered arm instead of the ground
                                                                             -> PB696-reader-407
  M-5-1241-stationary      isStationary stops asking the ground price, so a friend that cannot pay
                           the facility row reads as "walking" and the AC6 detour never fires
                                                                        -> PB696-reader-1241

Usage:  python3 web/test/mutants/pb696_step_cost_row_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb696_step_cost_row_mutants", env_prefix="PB696")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb696_step_cost_row.mjs"
RUNNER = "web/test/run-one-node.mjs"
RULES = "web/server/rules.mjs"
MOVE = "web/server/move.mjs"
CONFIG = "config/game.json"

FOLD_HEAD = "  const id = Number(terrainRowId(terrainId));\n"
FOLD_OFF = "  // MUTANT M-1: the port id is the row id\n  const id = Number(terrainId);\n"

ROW_HEAD = '        "desert": 20,\n'
ROW_MOVED = '        "desert": 25,\n'

STEP_HEAD = "    const cost = Math.max(1, stepCostFor(terrainAt(piece.x, piece.y)));\n"
STEP_CHEAP = "    // MUTANT M-3: a step costs one point\n    const cost = 1;\n"

QUOTE_HEAD = "        ? Math.max(1, stepCostFor(here))\n"
QUOTE_FLAT = "        ? 1\n"

STILL_HEAD = ("  return kindCodeOf(unit) > 0 && pieceMeterOf(unit) < "
              "Math.max(1, stepCostFor(terrainAt(unit.x, unit.y)));\n")
STILL_BLIND = ("  // MUTANT M-5: any ordered friend is on the move\n"
               "  return kindCodeOf(unit) > 0 && pieceMeterOf(unit) < 1;\n")

MUTANTS = [
    ("M-1-fold-off", RULES, FOLD_HEAD, FOLD_OFF, "PB696-fold"),
    ("M-2-id-table", CONFIG, ROW_HEAD, ROW_MOVED, "PB696-table"),
    ("M-3-340-cheap-step", MOVE, STEP_HEAD, STEP_CHEAP, "PB696-reader-340"),
    ("M-4-407-flat-quote", MOVE, QUOTE_HEAD, QUOTE_FLAT, "PB696-reader-407"),
    ("M-5-1241-stationary", MOVE, STILL_HEAD, STILL_BLIND, "PB696-reader-1241"),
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
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB696_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
