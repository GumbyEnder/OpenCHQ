#!/usr/bin/env python3
"""PB-692 mutant battery - three mutations, each must red its named token.

Subject: web/test/nodes/pb692_site_row_attrition.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                    untouched tree: green, ONE_CTX_OK
  M-1-underlying-terrain   the field cell keeps the TMAP land code: the type-5 site row is not
                           painted into the grid (board.mjs PAINT_CENTER loses `facility`)
                                                                  -> PB692-field-row
  M-2-facility-rate        the port invents a rate on the key it happens to use for the field cell
                           (config combat.attritionPerRound gains `facility`: 0.5)
                                                                  -> PB692-facility-key
  M-3-control-holds        the desert row is silenced, so the two draining cells stop draining
                                                                  -> PB692-well-drains

Usage:  python3 web/test/mutants/pb692_site_row_attrition_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb692_site_row_attrition_mutants", env_prefix="PB692")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb692_site_row_attrition.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOARD = "web/server/board.mjs"
CONFIG = "config/game.json"

PAINT_HEAD = "  facility: 15,\n"
PAINT_NONE = "  // MUTANT M-1: the field cell keeps its TMAP land code\n"

RATES_HEAD = "\"docks\": 0.5 },"
RATES_FACILITY = "\"docks\": 0.5, \"facility\": 0.5 },"
DESERT_HEAD = "\"value\": { \"desert\": 0.5,"
DESERT_ZERO = "\"value\": { \"desert\": 0,"

MUTANTS = [
    ("M-1-underlying-terrain", BOARD, PAINT_HEAD, PAINT_NONE, "PB692-field-row"),
    ("M-2-facility-rate", CONFIG, RATES_HEAD, RATES_FACILITY, "PB692-facility-key"),
    ("M-3-control-holds", CONFIG, DESERT_HEAD, DESERT_ZERO, "PB692-well-drains"),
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
    print("\nPB692_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
