#!/usr/bin/env python3
"""PB-439 mutant battery - every arm of the repair walk has a bite.

web/test/nodes/pb439_repairs.mjs grades repair through tickMatch: a damaged piece on a friendly city,
base or type-5 oil field gains combat.repairPerRound each ROUND until the starting maximum and then
stops; a hull repairs only in a dock; the draw-only `oilfield` well repairs nothing (PB-153).

Four mutants, one per rule the card names:

  M-1 off-dock-hull-repairs    repairSite hands every friendly cell to a sea unit      -> (d) red
  M-2 draw-well-seen           the land list accepts kind `oilfield` (PB-153 undone)   -> (e) red
  M-3 cap-dropped              repairStep adds the rate without Math.min              -> (c) red at the cap
  M-4 tick-drops-repair        tickMatch no longer runs repairStep                    -> (a) red at round 1

M-1 and M-2 have to leave the arms they do not own green: a battery where every mutant reds every
arm cannot tell "the dock rule is wrong" from "the pin is red whatever happens".
"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first.

Usage:  python3 web/test/mutants/pb439_repairs_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb439_repairs_mutants", env_prefix="PB439")

NODE = "pb439_repairs.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-off-dock-hull-repairs", "web/server/move.mjs",
        '  if (piece.domain === "sea") return site.kind === "dock" || site.kind === "docks";',
        '  if (piece.domain === "sea") return true;  // MUTANT M-1: any friendly cell repairs a hull',
        "(d) p.23 (off dock)",
    ),
    (
        "M-2-draw-well-seen", "web/server/move.mjs",
        '  return LAND_REPAIR_KINDS.has(site.kind) || isOilField(site);',
        '  return LAND_REPAIR_KINDS.has(site.kind) || isOilField(site) || site.kind === "oilfield";  // MUTANT M-2: PB-153 undone',
        "(e) PB-153: a unit on the draw-only well",
    ),
    (
        "M-3-cap-dropped", "web/server/move.mjs",
        "    piece.strength = Math.min(max, before + rate);",
        "    piece.strength = before + rate;  // MUTANT M-3: no cap",
        "(c) l.190 (cap)",
    ),
    (
        "M-4-tick-drops-repair", "web/server/tick.mjs",
        "  for (const step of [resolve, tickEntrench, repairStep, occupy, tickAir, upkeep, pay]) {",
        "  for (const step of [resolve, tickEntrench, occupy, tickAir, upkeep, pay]) {  // MUTANT M-4: repair never runs",
        "expected 65 (60 + 5 a round)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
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
    print("\nPB439_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
