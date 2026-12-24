#!/usr/bin/env python3
"""PB-940 mutant battery - break the AI buy's GATE ORDER, one defect per named arm.

Subject: web/test/nodes/pb940_buy_gate_order.mjs, driven through web/test/run-one-node.mjs
in the worktree under test. No HTTP.

The claim is narrow: for every arm PB-940 pins on botBuy's gate cluster, there is a one-line
defect in bot.mjs that puts the purchase gates back to a state the original does not describe
(the money read at 1621-1628 precedes the slot check at 1629; a full table refuses the buy
outright), and the pin notices it. A mutant that stays green means the arm it targets does not
exist.

Verify-first (the card's rule): the readiness/level/anchor axis of the same call is
t032_buy_draw_site's (PB-262); the ai_turn_process purchase-loop floor is pb481's
(PB-791/797, docs/re/AI.md 11a); buy()'s own pool refusal and the record cap are the
pb499/pb902/pb934 line, which owns the economy-side gate. This battery's rows therefore edit
only botBuy's own gates - the money boundary, the slot gate, the record-table constant, and
the money gate's existence - and cite the nodes above instead of re-pinning them.
economy.mjs is NOT edited: its pool gate is pinned by the player-facing line cited above.

Rows (the declared red set is the arm letter the node's first failing line names):

  clean                        the untouched tree: green, ONE_CTX_OK
  M-1-money-boundary-flip      `seat.cash < price` becomes `<=`: a bot with exactly the price
                               is refused - the handicap knob starves the AI  -> (b)
  M-2-slot-gate-removed        `if (!hasFreeUnitSlot(match))` becomes `if (false)`: the full
                               table no longer refuses and no bot_skip fires  -> (c)
  M-3-unit-records-99          UNIT_RECORDS 100 -> 99: the boundary one record below the cap
                               starts refusing                    -> (d)
  M-4-money-gate-dropped       botBuy's money gate becomes `if (false)`: on a FULL table the
                               cash-short bot now reaches the slot gate and the skip surfaces
                               - the money gate's silence was the first thing the original
                               read (1621-1628 before 1629)       -> (e)

Arm (a) (the money-short silence on a not-full table) carries no mutant by design: with
buy()'s own pool gate intact, deleting botBuy's gate is unobservable there - the refusal is
identical and silent either way. Arm (e) is the witness for the gate's existence, and M-4
reds it. A gates-SWAPPED defect (slot before money, neither deleted) reds the same arm (e)
through the same fixture; deletion and swap are observationally equivalent on every fixture
this node builds, so the battery carries the deletion edit only.

Each row records the md5 of the edited file before the edit and after the restore and requires
the restore to be byte-identical (pb899 discipline), plus a dirty-set drift check (pb496).

Usage:  python3 web/test/mutants/pb940_buy_gate_order_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb940_buy_gate_order_mutants", env_prefix="PB940")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb940_buy_gate_order.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

MONEY_GATE = ('  if (!Number.isFinite(price) || !Number.isFinite(seat.cash)'
              ' || seat.cash < price) return false;\n')

# (name, relative path, old, new, declared first-failing arm letters)
MUTANTS = [
    (
        "M-1-money-boundary-flip", BOT,
        MONEY_GATE,
        ('  if (!Number.isFinite(price) || !Number.isFinite(seat.cash)'
         ' || seat.cash <= price) return false; // MUTANT M-1: cash==price now refuses\n'),
        ["b"],
    ),
    (
        "M-2-slot-gate-removed", BOT,
        "  if (!hasFreeUnitSlot(match)) {\n",
        "  if (false) { // MUTANT M-2: the free-slot gate never fires\n",
        ["c"],
    ),
    (
        "M-3-unit-records-99", BOT,
        "export const UNIT_RECORDS = 100;\n",
        "export const UNIT_RECORDS = 99; // MUTANT M-3: the record table shrinks by one\n",
        ["d"],
    ),
    (
        "M-4-money-gate-dropped", BOT,
        MONEY_GATE,
        "  if (false) return false; // MUTANT M-4: botBuy's money gate is dropped\n",
        ["e"],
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+\(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out, "", "", ""))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        before = md5(target)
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
        after = md5(target)
        restored = target.read_bytes() == original and before == after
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
                reasons.append("the file was not restored byte-identically")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out, before, after, "byte-identical" if restored else "DIFFERS"))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, code, body, *_ in
            [(r[0], r[2], r[3]) for r in rows]))
    print("%-46s %-40s %-34s %-34s %s" % ("row", "verdict", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored in rows:
        print("%-46s %-40s %-34s %-34s %s" % (name, verdict, before or "-", after or "-", restored or "-"))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB940_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
