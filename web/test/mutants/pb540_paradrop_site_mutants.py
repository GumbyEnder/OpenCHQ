#!/usr/bin/env python3
"""PB-540 mutant battery - a paradrop's loader and destination are gated by the exe's own numbers.

web/test/nodes/pb540_paradrop_site.mjs grades, through paradrop (the one drop door) and the seat
briefing:
  (a) an infantry more than three spaces from the aircraft is refused;
  (b) the metric is squared euclidean with x-wrap and the three-space compare is STRICT (8 rides,
      10 is refused even at chebyshev 3, 9 exactly is refused);
  (c) a MOVING infantry is refused (p.22, and the exe's type-nibble test);
  (d) a destination outside air.restrictedReach is refused;
  (e1-e4) the water, enemy-city, enemy-unit and carrier refusals that already existed stay;
  (f) the seat briefing ships dropCells and the page's picker reads it in the same metric.

Mutants:
  M-1 three-space-dropped      the loader gate is gone                          -> (a)
  M-2 moving-dropped           p.22's non-moving test is gone                   -> (c)
  M-3 strict-becomes-loose     dist^2 == 9 now rides                            -> (b)
  M-4 radius-dropped           the destination circle is gone                   -> (d)
  M-5 chebyshev-metric         the loader uses chebyshev (the old air metric)   -> (b)
  M-6 page-guesses-the-rule    the picker stops reading dropCells               -> (f)

M-3 and M-5 are the pair the card's UNVERIFIED asked for: the exe's compare is `dist^2 < 9`, so a
`<=` and a chebyshev reading are both wrong in opposite directions and each must red.

"red as required" means rc != 0 AND the output carries EVERY arm listed for that mutant.

Usage:  python3 web/test/mutants/pb540_paradrop_site_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb540_paradrop_site_mutants", env_prefix="PB540")

NODE = "pb540_paradrop_site.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"
APP = "web/public/app.js"

ARMS = {
    "a": "arm (a) loader-within-three",
    "b": "arm (b) metric-euclidean-strict-pick",
    "c": "arm (c) loader-non-moving",
    "d": "arm (d) destination-inside-restricted-radius",
    "f": "arm (f) page-loader-pick-ships-the-rule",
}

MUTANTS = [
    (
        "M-1-three-space-dropped", AIR,
        "  if (away >= DROP_CELLS * DROP_CELLS) {",
        "  if (false) { // MUTANT M-1: the loader's three spaces are gone",
        NODE, ARMS["a"],
    ),
    (
        "M-2-moving-dropped", AIR,
        '  if (Array.isArray(piece.path) && piece.path.length > 0) {\n'
        '    return { error: "A paradrop needs an infantry that is standing still; that one is moving." };\n'
        "  }",
        "  // MUTANT M-2: p.22's non-moving test is gone",
        NODE, ARMS["c"],
    ),
    (
        "M-3-strict-becomes-loose", AIR,
        "  if (away >= DROP_CELLS * DROP_CELLS) {",
        "  if (away > DROP_CELLS * DROP_CELLS) { // MUTANT M-3: dist^2 == 9 rides",
        NODE, ARMS["b"],
    ),
    (
        "M-4-radius-dropped", AIR,
        "  if (circle > 0 && paces(plane, { x: wx, y }) > circle * circle) {",
        "  if (false) { // MUTANT M-4: the destination circle is gone",
        NODE, ARMS["d"],
    ),
    (
        "M-5-chebyshev-metric", AIR,
        "  const away = paces(plane, piece);",
        "  const away = chebyshev(plane, piece); // MUTANT M-5: the old air metric",
        NODE, ARMS["b"],
    ),
    (
        "M-6-page-guesses-the-rule", APP,
        "const limit = briefing && Number.isFinite(Number(briefing.dropCells)) ? Number(briefing.dropCells) : 0;",
        "const limit = briefing && Number.isFinite(Number(briefing.loadCells)) ? Number(briefing.loadCells) : 0; // MUTANT M-6",
        NODE, ARMS["f"],
    ),
]


def run_node(node):
    proc = subprocess.run(["node", RUNNER, str(WT), node], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node(NODE)
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, node, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(node)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> " + node, verdict, rc))
        logs.append("===== " + name + " (" + node + ", rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB540_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
