#!/usr/bin/env python3
"""PB-468 step 2 mutant battery - every seam the air-mission odds stand on has a bite.

web/test/nodes/pb468_air_fail.mjs grades the resolver against FUN_1ac5_0dbe / FUN_1ac5_1206 /
FUN_1ac5_1156 (decompiled.c 8679-8823, 8863-8905, 8830-8855):
  (a) no interceptor -> local_e 101, local_a 10, and the STRICT compare's boundary (roll 90 flies,
      91 is the first failure; 97..99 shoot somebody down, parity picking the victim);
  (b) the range: dist^2 100 counts, 101 does not, and a non-ready interceptor's dist^2 is doubled;
  (c) the 0x906 nibble adds exactly 10, behind the config map (carrier 9, cruiser 8);
  (d) the dogfight runs at local_e 8 and not 9, with 50/25/25 ready and 50/40/10 unready;
  (e) a failed mission damages nothing and prints "Our air mission failed" (attacker, bar, no cell);
  (f) a shoot-down removes the aircraft the branch names, on the right side;
  (g) the defender reads "We repelled an air mission" only when it can see the cell.

Eleven mutants, one per seam:
  M-1 strict-compare-loosened     `100 - local_a < roll` becomes `<=`           -> (a) red
  M-2 range-start-100             the search starts at 100, not 101            -> (a) red (see note)
  M-3 non-ready-doubling-dropped  a not-ready aircraft's dist^2 stops doubling -> (b) red
  M-4 cruiser-map-demoted         the config map drops a cruiser to nibble 7   -> (c) red
  M-10 nibble-condition-inverted  the +10 lands on nibble < 7 instead of > 7   -> (a) red
  M-5 dogfight-gate-inclusive     local_e 9 takes the dogfight                 -> (d) red
  M-6 readiness-bands-swapped     the READY aircraft gets the 0x19 edge         -> (d) red
  M-7 shoot-down-parity-flipped   an odd failing roll destroys the attacker     -> (f) red
  M-8 defender-always-told        the repelled line loses its sight gate        -> (g) red
  M-9 attacker-reads-own-failure  the attacker is handed the defender's line    -> (e) red
  M-11 no-engagement-kills         the unready scrambler's no-show destroys it    -> (d) red
  M-12 seed-gate-drops-loopback   the forced seed loses its loopback bind test  -> (j) red

Arm (h), the transfer exemption, has NO separate seam: it is the early `mode === "transfer"`
return at the top of sendMission, and a mutant that moved it would red five other pins before this
one (air_missions, t021_layers, late_ops). It is graded by the pin's own call, and said so here
rather than dressed up as a mutant.

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb468_air_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb468_air_mutants", env_prefix="PB468")

NODE = "pb468_air_fail.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-strict-compare-loosened", "web/server/air.mjs",
        "  if (100 - localA < roll) {",
        "  if (100 - localA <= roll) {  // MUTANT M-1: one percent too generous",
        "(a)",
    ),
    (
        "M-2-range-start-100", "config/game.json",
        '      "rangeStart": 101,',
        '      "rangeStart": 100,',
        # Cited arm (a), not (b), on purpose: moving the start value reds the arm that reads it
        # first. M-3 is what carries the (b) range/doubling arm.
        "(a)",
    ),
    (
        "M-3-non-ready-doubling-dropped", "web/server/air.mjs",
        "    if (inactiveRounds(piece, round) > 0) d2 = d2 * 2;",
        "    // MUTANT M-3: an unready interceptor keeps its raw distance",
        "(b)",
    ),
    (
        "M-4-cruiser-map-demoted", "config/game.json",
        '        "cruiser": 8,',
        '        "cruiser": 7,',
        "(c)",
    ),
    (
        "M-10-nibble-condition-inverted", "web/server/air.mjs",
        "  const localA = cfg.basePercent + (7 < nibble ? cfg.typeBonus : 0) - (localE >> 1);",
        "  const localA = cfg.basePercent + (7 > nibble ? cfg.typeBonus : 0) - (localE >> 1);  // MUTANT M-10",
        "(a)",
    ),
    (
        "M-5-dogfight-gate-inclusive", "web/server/air.mjs",
        "  if (localE < cfg.dogfightBelow) {",
        "  if (localE <= cfg.dogfightBelow) {  // MUTANT M-5: local_e 9 dogfights",
        "(d)",
    ),
    (
        "M-6-readiness-bands-swapped", "web/server/air.mjs",
        "  const edge = interceptorReady ? 0 : 0x19;",
        "  const edge = interceptorReady ? 0x19 : 0;  // MUTANT M-6: the bands are swapped",
        "(d)",
    ),
    (
        "M-7-shoot-down-parity-flipped", "web/server/air.mjs",
        '      result.killed = (roll & 1) === 0 || !intercept ? "attacker" : "interceptor";',
        '      result.killed = (roll & 1) === 1 || !intercept ? "attacker" : "interceptor";  // MUTANT M-7',
        "(f)",
    ),
    (
        "M-8-defender-always-told", "web/server/log.mjs",
        '        else if (legible(match, side, event)) push("We repelled an air mission", null, key, null, true);',
        '        else if (true) push("We repelled an air mission", null, key, null, true);  // MUTANT M-8: no sight gate',
        "(g)",
    ),
    (
        "M-11-no-engagement-kills-the-interceptor", "web/server/air.mjs",
        '      result.branch = "dogfight-no-engagement";',
        '      result.branch = "dogfight-interceptor-lost"; result.killed = "interceptor";  // MUTANT M-11',
        "(d)",
    ),
    (
        "M-9-attacker-reads-defender-line", "web/server/log.mjs",
        '        if (mine) push("Our air mission failed", null, key, null, true);',
        '        if (mine) push("We repelled an air mission", null, key, null, true);  // MUTANT M-9',
        "(e)",
    ),
    (
        "M-12-seed-gate-drops-loopback", "web/server/air.mjs",
        '      && process.env.OPENCHQ_WEB_HOST === "127.0.0.1") {',
        '      ) {  // MUTANT M-12: the token alone enables the seed',
        "(j)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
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
        print("\nlog " + LOG)
    print("\nPB468_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
