#!/usr/bin/env python3
"""PB-868 mutant battery - the land-combat guard reds by name on each of its five cuts.

Subject: web/test/nodes/pb868_land_combat_guard.mjs, driven through
web/test/run-one-node.mjs. No HTTP, no lobby: the node drives the real resolve()/
issueOrder()/damageFor() path on decoded-board fixtures and reads the real config table.

Rows:
  clean                        untouched tree: green, ONE_CTX_OK
  M-1-cadence-doubled          the pair's clock is doubled at the read site, so the
                               exchange fires every fourth round instead of every
                               other one (D-017's lever, pulled); the pin round r4
                               is still silent but the r1 shot is gone.
                                                          -> PB868-pin-at
  M-2-pin-never-set            the pin threshold jumps by 1000 rounds, so a long
                               fight never pins (p.22: heavily engaged units pin).
                                                          -> PB868-pin-at
  M-3-busy-gate-drop           the defender-busy clause leaves the flank/rear gate,
                               so a 1-vs-1 hit on a defender facing away earns the
                               flank bonus; the original requires a third piece
                               (T-009: 1v1 rear reads 20, no bonus).
                                                          -> PB868-entrench-out
  M-4-order-clear-drop         a new order stops clearing the pin (move.mjs; manual
                               p.22: a pinned unit stands until it is re-ordered).
                                                          -> PB868-pin-release
  M-5-reset-drop               the no-target branch stops resetting fightRounds, so
                               a piece that lost its target keeps its fight clock
                               and re-pins on the next contact (d-b).
                                                          -> PB868-pin-release

Usage:  python3 web/test/mutants/pb868_land_combat_guard_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import re
import subprocess
import pathlib

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb868_land_combat_guard_mutants", env_prefix="PB868")

NODE_FILE = "pb868_land_combat_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
COMBAT = "web/server/combat.mjs"
MOVE = "web/server/move.mjs"
PRODUCTION_FILES = (COMBAT, MOVE)

CADENCE_CALL = "if (!pairDue(attacker, target, round, combat.shotEveryRounds)) continue;"
CADENCE_DOUBLE = "if (!pairDue(attacker, target, round, combat.shotEveryRounds * 2)) continue; // MUTANT M-1: cadence doubled"

PIN_GATE = "piece.fightRounds >= combat.pinRounds &&\n        piece.pinned !== true"
PIN_NEVER = "piece.fightRounds >= combat.pinRounds + 1000 &&\n        piece.pinned !== true // MUTANT M-2: pin never set"

BUSY_GATE = "if (attackerCode < 7 && defenderCode < 5 && attackFacing && defendFacing && busy) {"
BUSY_DROP = "if (attackerCode < 7 && defenderCode < 5 && attackFacing && defendFacing) { // MUTANT M-3: busy gate dropped"

ORDER_CLEAR = "if (piece.repairing === true) piece.repairing = false;\n  if (piece.pinned === true) piece.pinned = false;"
ORDER_NO_CLEAR = "if (piece.repairing === true) piece.repairing = false; // MUTANT M-4: the order leaves the pin"

RESET_BLOCK = "      piece.fighting = null;\n      piece.fightRounds = 0;\n      // Time, not damage, unpins a land piece that is no longer engaged."
RESET_DROP = "      piece.fighting = null;\n      // Time, not damage, unpins a land piece that is no longer engaged. // MUTANT M-5: fightRounds survives the loss"

MUTANTS = [
    ("M-1-cadence-doubled", COMBAT, CADENCE_CALL, CADENCE_DOUBLE, "PB868-pin-at"),
    ("M-2-pin-never-set", COMBAT, PIN_GATE, PIN_NEVER, "PB868-pin-at"),
    ("M-3-busy-gate-drop", COMBAT, BUSY_GATE, BUSY_DROP, "PB868-entrench-out"),
    ("M-4-order-clear-drop", MOVE, ORDER_CLEAR, ORDER_NO_CLEAR, "PB868-pin-release"),
    ("M-5-reset-drop", COMBAT, RESET_BLOCK, RESET_DROP, "PB868-pin-release"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE_FILE], cwd=str(WT),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def md5_set():
    out = {}
    for rel in PRODUCTION_FILES:
        digest = hashlib.md5((WT / rel).read_bytes()).hexdigest()
        out[rel] = digest
    return out


def main():
    refuse_self_mutation("pb868_land_combat_guard_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
    md5_before = md5_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%s)" % rc, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arm in MUTANTS:
        path = WT / rel
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d in %s)" % (text.count(old), rel), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        hit = re.search(r"ONE_CTX_FAIL [^:]+: ([A-Za-z0-9-]+)", out) or re.search(r"Error: ([A-Za-z0-9-]+)", out)
        saw = hit.group(1) if hit else "no arm tag"
        ok = rc != 0 and saw == arm
        rows.append((name, "PASS(red %s)" % arm if ok else "FAIL(%s)" % ("green" if rc == 0 else "red on %s" % saw), rc, out))

    after = dirty_set()
    md5_after = md5_set()
    restore_ok = after == baseline and md5_after == md5_before
    detail = "byte-identical" if restore_ok else "tree dirty: %s; md5 drift: %s" % (after, {k: (md5_before[k], md5_after[k]) for k in md5_before if md5_before[k] != md5_after[k]})
    rows.append(("restore", "PASS(tree %s)" % detail if restore_ok else "FAIL(%s)" % detail, 0, ""))

    if LOG:
        lines = ["md5 before: %s" % md5_before, "md5 after:  %s" % md5_after]
        lines += ["=== %s rc=%s\n%s" % (name, rc, out) for name, _, rc, out in rows]
        pathlib.Path(LOG).write_text("\n\n".join(lines))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"ONE_CTX_FAIL .*|Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-28s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    red_ok = len([row for row in rows if row[1].startswith("PASS(red")])
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), red_ok, len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())