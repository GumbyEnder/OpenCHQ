#!/usr/bin/env python3
"""PB-817 mutant battery - the concealed army is the army pass's kind-0 buy at 3389, and the pin says so.

Subject: web/test/nodes/pb817_concealed_army.mjs, driven through web/test/run-one-node.mjs. No HTTP,
no lobby: the node deals real matches through openMatch/orderFor and grades the AI's purchase path.

Rows:
  clean                     untouched tree: green, ONE_CTX_OK
  M-1-arm-off               the army-pass kind-0 fallback is not called, so 0bd6's empty board keeps
                            the freeze the card opened on (the aircraft arm declines and the loop
                            ends): nothing buys kind 0 at 3389.
                                                          -> PB817-concealed-army
  M-2-window-open           the era gate is dropped, so the concealed year's fallback buys on 1942
                            and 1986 too - the calm rows PB-807 pinned at zero start buying.
                                                          -> PB817-calm-buy
  M-3-wrong-kind            the fallback buys a tank (kind 1) where the bytes leave local_6 == 0 at
                            3389, and 0 is the infantry price byte 0x2e16 + 0.
                                                          -> PB817-concealed-army

Usage:  python3 web/test/mutants/pb817_concealed_army_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import re
import subprocess
import pathlib

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb817_concealed_army_mutants", env_prefix="PB817")

NODE_FILE = "pb817_concealed_army.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

LOOP_HEAD = """      if (seatAirBuyGate(match, side).buy) {
        if (!armyAirBuy(match, side, events, level, focus)) break;
      } else if (!armyInfantryBuy(match, side, events, level, focus)) {
        break;
      }"""
LOOP_OFF = """      if (seatAirBuyGate(match, side).buy) {
        if (!armyAirBuy(match, side, events, level, focus)) break;
      } else if (true) { // MUTANT M-1: the kind-0 fallback is not called
        break;
      }"""

ERA_GATE = "  if (eraIndexOf(match) !== 4) return false;                 // concealed year only (0x19e == 4)"
ERA_OPEN = "  if (false) return false; // MUTANT M-2: the era gate is dropped"

KIND_BUY = """    bought = buy(match, side, "infantry", target.x, target.y, board, level);"""
KIND_TANK = """    bought = buy(match, side, "tank", target.x, target.y, board, level); // MUTANT M-3"""

MUTANTS = [
    ("M-1-arm-off", BOT, LOOP_HEAD, LOOP_OFF, "PB817-concealed-army"),
    ("M-2-window-open", BOT, ERA_GATE, ERA_OPEN, "PB817-calm-buy"),
    ("M-3-wrong-kind", BOT, KIND_BUY, KIND_TANK, "PB817-concealed-army"),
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


def main():
    refuse_self_mutation("pb817_concealed_army_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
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
    restore_ok = after == baseline
    rows.append(("restore", "PASS(tree byte-identical)" if restore_ok else "FAIL(tree dirty: %s)" % after, 0, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join("=== %s rc=%s\n%s" % (name, rc, out) for name, _, rc, out in rows))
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
