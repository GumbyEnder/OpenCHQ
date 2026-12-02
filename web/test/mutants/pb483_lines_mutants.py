#!/usr/bin/env python3
"""PB-483 mutant battery - the alignment announcement and the fuel-shortage sentence.

web/test/nodes/pb483_lines.mjs grades, through the production doors:
  (a) an aid step that moves at least one city prints exactly one "<City> city changed alignment"
      line to the seat that gave the aid, on the bar, untagged, on no cell;
  (b) the name is a city that actually moved, and it is the picked city when the picked city moved -
      one line per pass, however many cities moved;
  (c) a gift that only banks a step prints no alignment line;
  (d) the other seat never reads the alignment line, and an allied step's other-seat line stays the
      one PB-473 sentence;
  (e) the payer's PB-236/PB-464 line is unchanged;
  (f) a 1986 payday whose oil penalty strikes cities off prints "<N> of our cities is/are short of
      fuel", N = citiesBeforeOil - cities;
  (g) 1942 and 9999 never print it and carry no flag;
  (h) the exe's |last - now| > 1 hysteresis holds (same count silent, change of 1 silent, change of 2
      announces);
  (i) the log is a pure renderer.

Five mutants:
  M-1 line-never-fires       the alignment push loses its label                    -> (a)
  M-2 always-the-picked      the line names event.name whether or not it moved      -> (b)
  M-3 fuel-era-gate-dropped  the producer announces in every era                    -> (g)
  M-4 hysteresis-dropped     every shortage announces, every round                  -> (h)
  M-5 count-off-by-one       the sentence carries lost + 1                          -> (f)

M-2 is the one that matters for (b): the board moves exactly one city per gift, so a picked-only
naming rule passes the production walk unchanged - the renderer arm with a three-city move is what
separates "the picked city when it moved" from "the picked city, always".

"red as required" means rc != 0 AND the output carries EVERY arm listed for that mutant. The clean
tree is graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb483_lines_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb483_lines_mutants", env_prefix="PB483")

NODE = "pb483_lines.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOG_MJS = "web/server/log.mjs"
ECON = "web/server/economy.mjs"

MUTANTS = [
    (
        "M-1-line-never-fires", LOG_MJS,
        "            const label = named && named.name ? String(named.name) : \"\";",
        "            const label = \"\";  // MUTANT M-1: the announcement never reaches the bar",
        ("pb483: (a)",),
    ),
    (
        "M-2-always-the-picked", LOG_MJS,
        "            const named = picked || movedCities[0];",
        "            const named = { name: event.name };  // MUTANT M-2: the picked city, moved or not",
        ("pb483: (b)",),
    ),
    (
        "M-3-fuel-era-gate-dropped", ECON,
        "  if (era !== \"1986\" && era !== \"2023\") return false;",
        "  if (false) return false;  // MUTANT M-3: every era announces",
        ("pb483: (g)",),
    ),
    (
        "M-4-hysteresis-dropped", ECON,
        "  return !had || Math.abs(lost - before) > 1;",
        "  return lost > 0;  // MUTANT M-4: every shortage announces, every round",
        ("pb483: (h)",),
    ),
    (
        "M-5-count-off-by-one", ECON,
        "      event.oilShortCities = lost;",
        "      event.oilShortCities = lost + 1;  // MUTANT M-5: the sentence counts one city too many",
        ("pb483: (f)",),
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

    for name, rel, old, new, arms in MUTANTS:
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
        missing = [arm for arm in arms if arm not in out]
        verdict = "PASS(red %s)" % "+".join(arms) if (rc != 0 and not missing) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without " + ", ".join(missing))
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    mutants = len(rows) - 1
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB483_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
