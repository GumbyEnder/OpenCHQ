#!/usr/bin/env python3
"""PB-877 mutant battery - five mutations, each must red its named arm.

Subject: web/test/nodes/pb877_terrain_guard.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                    untouched tree: green, ONE_CTX_OK
  M-1-grid-read-dropped    attritionStep no longer reads the board grid (the terrain name stays
                           null), so nothing drains                                    -> PB877-leave-drains
  M-2-fixed-desert         every cell reads as desert, so leaving never stops the drain  -> PB877-leave-stops
  M-3-polar-rate           the polar per-round stand-in is edited (0.5 -> 0.6)           -> PB877-round-table
  M-4-base-out-of-cover    config terrain.cover cityLike loses base, so base stops
                           covering (20 -> 20 instead of 20 -> 13)                      -> PB877-base-defends
  M-5-repair-for-enemy     repairStep drops the owner gate, so an enemy city repairs
                           the enemy standing on it                                     -> PB877-own-city-round

Usage:  python3 web/test/mutants/pb877_terrain_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb877_terrain_mutants", env_prefix="PB877")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb877_terrain_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
MOVE = "web/server/move.mjs"
CONFIG = "config/game.json"

GRID_HEAD = "      const id = grid[Number(piece.y) * CELL_W + Number(piece.x)];\n"
GRID_NULL = "      const id = null;\n"
GRID_DESERT = "      const id = 11;\n"

FRIENDLY_HEAD = "    const friendly = Boolean(site) && site.owner === piece.side && repairSite(site, piece);\n"
FRIENDLY_OPEN = "    const friendly = Boolean(site) && repairSite(site, piece);\n"

POLAR_HEAD = "\"polar\": 0.5"
POLAR_BUMP = "\"polar\": 0.6"

COVER_HEAD = ("        \"cityLike\": [\n"
              "          \"capital\",\n"
              "          \"base\",\n"
              "          \"city\"\n"
              "        ],\n")
COVER_NO_BASE = ("        \"cityLike\": [\n"
                 "          \"capital\",\n"
                 "          \"city\"\n"
                 "        ],\n")

MUTANTS = [
    ("M-1-grid-read-dropped", MOVE, GRID_HEAD, GRID_NULL, "PB877-leave-drains"),
    ("M-2-fixed-desert", MOVE, GRID_HEAD, GRID_DESERT, "PB877-leave-stops"),
    ("M-3-polar-rate", CONFIG, POLAR_HEAD, POLAR_BUMP, "PB877-round-table"),
    ("M-4-base-out-of-cover", CONFIG, COVER_HEAD, COVER_NO_BASE, "PB877-base-defends"),
    ("M-5-repair-for-enemy", MOVE, FRIENDLY_HEAD, FRIENDLY_OPEN, "PB877-own-city-round"),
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
    print("\nPB877_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())