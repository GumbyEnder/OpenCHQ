#!/usr/bin/env python3
"""PB-788 mutant battery - the air dispatch's constants, bounds and its two arms.

web/test/nodes/pb788_air_dispatch.mjs grades FUN_107e_1bec and its strike arm FUN_107e_22ee:
the ready-slot sweep (bound 0x1e), the per-site score row (`-0xea6e`, +5 an enemy plane, -5 an own
one), the 0x40 score bound, the best-site pick, the 0x14/0x41 gates into launch (verb 6) or strike
(verb 7), and the one-slot-per-pass rule under the <3 cap.

Mutants:
  M-1-bonus-signs-swapped        +5/-5 swapped at the score row        -> (a1) red
  M-2-coverage-bound-dropped     `index >= 0x40` guard removed         -> (a6) red
  M-3-two-orders-per-pass        the launch arm continues instead of   -> (a7) red
                                 returning 1 after a queued order
  M-4-cap-gate-removed           the `spent < budget` guard removed    -> (a8) red
  M-5-air-table-bound-dropped    the ready sweep stops at nothing      -> (a5) red
  M-6-strike-gate-always         the 0x14/0x41 gates forced to strike  -> (a2) red
  M-7-on-site-plane-counted      1863's non-zero distance test dropped -> (a1) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb788_air_dispatch_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb788_air_dispatch_mutants", env_prefix="PB788")

NODE = "pb788_air_dispatch.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

MUTANTS = [
    # 1862 / 1866: the sign pair is the whole reason a site with enemy planes near it is worth
    # launching at and a site with our own planes over it is not.
    (
        "M-1-bonus-signs-swapped", BOT,
        "      score += plane.side === side ? -AIR_PLANE_BONUS : AIR_PLANE_BONUS;",
        "      score += plane.side === side ? AIR_PLANE_BONUS : -AIR_PLANE_BONUS; // MUTANT M-1",
        "the ±5 pair reads",
    ),
    # 1851: sites past 0x40 are not scored at all, so they can never be the launch target.
    (
        "M-2-coverage-bound-dropped", BOT,
        "    if (index >= AIR_SITE_RECORDS) break;",
        "    if (false) break; // MUTANT M-2",
        "a site past 0x40 still scored",
    ),
    # 1bec returns 1 the moment one order is queued; a loop that carries on spends the pass's whole
    # allowance on air and hands the army nothing. Re-pointed for PB-796: the accept block now pushes
    # the bot_air witness inside itself, so the anchor carries that line (assertions unchanged).
    (
        "M-3-two-orders-per-pass", BOT,
        "    if (launched && launched.ok) {\n      for (const event of launched.events || []) events.push(event);\n      // PB-796: the launch ACCEPT site's witness, printed by the lobby next to the buy/order lines.\n      events.push({ type: \"bot_air\", side, pieceId: plane.id, verb: \"transfer\", from, to: { x: Number(best.site.x), y: Number(best.site.y) } });\n      return 1;\n    }",
        "    if (launched && launched.ok) {\n      for (const event of launched.events || []) events.push(event);\n      // PB-796: the launch ACCEPT site's witness, printed by the lobby next to the buy/order lines.\n      events.push({ type: \"bot_air\", side, pieceId: plane.id, verb: \"transfer\", from, to: { x: Number(best.site.x), y: Number(best.site.y) } });\n      continue; // MUTANT M-3\n    }",
        "two launchable planes queued",
    ),
    # 1197: the air dispatch is called only while `local_c < 3`, and its return is added to that same
    # counter. Without the guard it acts after the cap is spent.
    # PB-887 re-anchor: the live 1197 gate carries PB-805's airAsked trace increment, and arm (a8)
    # asserts the gate was never ASKED (node :390) BEFORE the spentOrders assert (:395) whose
    # sentence names the arm - fail() aborts at the first, so a cap-drop that keeps the increment
    # reddens the arm without its sentence (measured). The mutation drops the cap and the trace
    # increment together at the loop site (:2697); the rule broken (the air arm acts after the cap
    # is spent) and the named arm are unchanged. The tail site (:2736) is not a candidate:
    # airTailDispatch returns 0 in the fixture, so cutting it stays green (measured).
    # Measured red at (a8): "with the three-action cap already spent the air arm still queued 1
    # orders: [\"red:plane:0\"]".
    (
        "M-4-cap-gate-removed", BOT,
        "    if (spent < budget && !airFired) {\n      airAsked += 1;\n      if (airSpend === null) airSpend = spent;\n",
        "    if (!airFired) { // MUTANT M-4: the cap no longer gates the air arm\n      if (airSpend === null) airSpend = spent;\n",
        "with the three-action cap already spent the air arm still queued",
    ),
    # 1843-1849: the table is 30 slots; a 31st ready plane is not in it.
    (
        "M-5-air-table-bound-dropped", BOT,
        "    if (ready.length >= AIR_TABLE_SLOTS) break;",
        "    if (false) break; // MUTANT M-5",
        "the sweep acted on a plane past the 30-slot table",
    ),
    # 1921-1932: the launch is the LEFTOVER arm - strike only when the best site is not 0x14 better,
    # or the two sites are within 0x41. Forcing the strike drops verb 6 entirely.
    (
        "M-6-strike-gate-always", BOT,
        "    if (best.bestScore < AIR_STRIKE_GAP || best.bestScore - homeScore < AIR_STRIKE_GAP || near) {",
        "    if (true) { // MUTANT M-6",
        "not the one verb 6",
    ),
    # 1863: `calculate_distance(...) != 0` - the plane STANDING on the site is not one of the planes
    # in the air around it.
    (
        "M-7-on-site-plane-counted", BOT,
        "      if (squaredDistance(site, plane) === 0) continue;",
        "      if (false) continue; // MUTANT M-7",
        "the plane standing ON the site was counted",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT)

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        edits = old if isinstance(old, list) else [(old, new)]
        for o, n in edits:
            if text.count(o) != 1:
                print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(o), rel))
                return 1
            text = text.replace(o, n)
        target.write_bytes(text.encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + str(LOG))
    print("\nPB788_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
