#!/usr/bin/env python3
"""PB-540 commit 2 mutant battery - the measured, per-era air circles and the one squared metric.

web/test/nodes/pb540b_reach_eras.mjs grades, through air.mjs and the seat briefing:
  config-maps / config-addresses   the two per-era tables and their ADDRESS provenance
  era-1986 / era-2023              restricted 15 (15 rides, 16 refused), maximum 100
  era-1942 / era-1918 / era-9999   restricted 10 (10 rides, 11 refused), maximum 70
  metric-diagonal                  a (11,11) target is refused: 242 > 225, chebyshev 11 must not ride
  transfer-1986                    unloaded 80 rides, 101 does not; loaded 14 rides, 16 does not
  transfer-1942                    unloaded 70 rides, 71 does not (the maximum is era-bound)
  loader-strict                    the loaded transfer's pick is dist^2 < 9, strict
  briefing                         the seat brief ships the era's own two numbers
  no-six                           no shipped file states 6/10 as the old air circle

Each mutant turns ONE rule off. "red as required" means rc != 0, the expected arm appears in the
run, and the named CONTROL arm is still ok - so a mutant cannot pass by reddening everything.

Usage:  python3 web/test/mutants/pb540b_reach_eras_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb540b_reach_eras_mutants", env_prefix="PB540B")

NODE = "pb540b_reach_eras.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"

ARMS = {
    "1986": "pb540b arm era-1986 ok",
    "1986_red": "arm era-1986:",
    "2023_red": "arm era-2023:",
    "1942": "pb540b arm era-1942 ok",
    "1942_red": "arm era-1942:",
    "diag": "pb540b arm metric-diagonal ok",
    "diag_red": "arm metric-diagonal:",
    "t1986": "pb540b arm transfer-1986 ok",
    "t1986_red": "arm transfer-1986:",
    "t1942": "pb540b arm transfer-1942 ok",
    "t1942_red": "arm transfer-1942:",
    "loader": "pb540b arm loader-strict ok",
    "loader_red": "arm loader-strict:",
}

# (name, expected red arm, control arm that must stay ok, old text, new text)
MUTANTS = [
    (
        "M-1-strike-chebyshev", ARMS["1986_red"], ARMS["loader"],
        "      const away = paces(plane, { x: wx, y: at.y });\n      if (away > restricted * restricted) {",
        "      const away = chebyshev(plane, { x: wx, y: at.y }); // MUTANT M-1\n      if (away > restricted * restricted) {",
    ),
    (
        "M-2-transfer-loader-chebyshev", ARMS["loader_red"], ARMS["1986"],
        "    const away = paces(plane, rider);\n    if (away >= LOAD_CELLS * LOAD_CELLS) {",
        "    const away = chebyshev(plane, rider); // MUTANT M-2\n    if (away >= LOAD_CELLS * LOAD_CELLS) {",
    ),
    (
        "M-3-transfer-destination-chebyshev", ARMS["t1986_red"], ARMS["loader"],
        "  const away = paces(plane, { x: wx, y });\n  if (circle > 0 && away > circle * circle) {",
        "  const away = chebyshev(plane, { x: wx, y }); // MUTANT M-3\n  if (circle > 0 && away > circle * circle) {",
    ),
    (
        "M-4-era-blind-15", ARMS["1942_red"], ARMS["1986"],
        "  const value = Number(table && typeof table === \"object\" ? table[eraKeyOf(match)] : table);",
        "  const value = Number(table && typeof table === \"object\" ? (key === \"restrictedReach\" ? 15 : table[eraKeyOf(match)]) : table); // MUTANT M-4",
    ),
    (
        "M-5-era-blind-10", ARMS["1986_red"], ARMS["1942"],
        "  const value = Number(table && typeof table === \"object\" ? table[eraKeyOf(match)] : table);",
        "  const value = Number(table && typeof table === \"object\" ? (key === \"restrictedReach\" ? 10 : table[eraKeyOf(match)]) : table); // MUTANT M-5",
    ),
    (
        "M-6-maximum-ignores-era", ARMS["t1942_red"], ARMS["t1986"],
        "  const value = Number(table && typeof table === \"object\" ? table[eraKeyOf(match)] : table);",
        "  const value = Number(table && typeof table === \"object\" ? (key === \"reach\" ? 100 : table[eraKeyOf(match)]) : table); // MUTANT M-6",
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

    for name, want_red, control, old, new in MUTANTS:
        target = WT / AIR
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), AIR))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = want_red in out and control in out
        verdict = "PASS(red %s)" % want_red if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm/control: " + want_red)
        rows.append((name, verdict, rc))
        logs.append("===== " + name + " (rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB540B_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
