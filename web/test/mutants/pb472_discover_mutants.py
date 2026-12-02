#!/usr/bin/env python3
"""PB-472 mutant battery - every seam the discovery sentence stands on has a bite.

web/test/nodes/pb472_discover_sites.mjs grades FUN_1c0d_08e4 @ 1c0d:08e4 (decompiled.c 9380-9419):
a sight sweep that posts token 0xf3 "We discovered " with an argument token 0xf4..0xf7 chosen by the
site's low three bits (catalogue DS:0x5052, exe_strings.txt:627/:655-660). MEASURED (PB-471): both
callers sit inside `3 < *(uint*)0x19e`, so the sentence only runs in era index 4 (the port's "9999"),
and the once-only mark is the site's own 0x1102 bit (blue 0x08, red 0x10; FILTER :6780, WRITE :9392):

  (a) the REAL concealed board prints it for a red city and oil field;
  (b) forced era 4: first sight of an enemy capital/base/city/oilfield -> one line, bar on, untagged, no cell;
  (c) once per site per seat, and the mark is the site's known bit;
  (d) a READY aircraft discovers, an aircraft away on a mission does not;
  (e) neutral sites never trigger (but are marked), and a red dock is not a capital;
  (f) only the discovering seat is told, in both directions;
  (g) 1918/1942/1986/2023 print nothing over a 20-round run and write no bit;
  (h) the mark survives packMatch/unpackMatch;
  (i) the literals, twice: exe_strings.txt and the catalogue in the EXE.

Eight mutants, one per seam:
  M-1 every-sweep              the known-bit test is gone               -> (c) red
  M-2 wrong-kind-map           "a base" reads as "a capital"          -> (b) red
  M-3 neutral-fires            the enemy-owner test drops to "any owner" -> (e) red
  M-4 other-seat-fires         the walk hard-codes red as the enemy   -> (f) red
  M-5 away-aircraft-fires      the readiness test is gone             -> (d) red
  M-6 no-bar                   the line loses the Message Bar marker  -> (b) red
  M-7 era-gate-removed         the `3 < 0x19e` test is gone           -> (g) red
  M-8 mask-not-saved           packMatch stops writing siteKnown      -> (h) red

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb472_discover_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb472_discover_mutants", env_prefix="PB472")

NODE = "pb472_discover_sites.mjs"
RUNNER = "web/test/run-one-node.mjs"
DISC = "web/server/discoveries.mjs"

MUTANTS = [
    (
        "M-1-every-sweep", DISC,
        "    const known = knownMask(site);\n    if ((known & bit) !== 0) continue;",
        "    const known = knownMask(site);  // MUTANT M-1: the known-bit test is gone - every sweep re-announces",
        "pb472: (c)",
    ),
    (
        "M-2-wrong-kind-map", DISC,
        'const ARGUMENT = [null, "a capital", "a capital", "a base", "a city", "an oilfield"];',
        'const ARGUMENT = [null, "a capital", "a capital", "a capital", "a city", "an oilfield"];  // MUTANT M-2',
        "pb472: (b)",
    ),
    (
        "M-3-neutral-fires", DISC,
        "    if (site.owner !== enemy) continue;",
        "    if (site.owner === side) continue;  // MUTANT M-3: a neutral site counts as a discovery",
        "pb472: (e)",
    ),
    (
        "M-4-other-seat-fires", DISC,
        '  const enemy = side === "blue" ? "red" : "blue";',
        '  const enemy = "red";  // MUTANT M-4: the walk forgets which seat is reading',
        "pb472: (f)",
    ),
    (
        "M-5-away-aircraft-fires", DISC,
        "      if (isAircraft(piece) && inactiveRounds(piece, match.round) > 0) return false;",
        "      // MUTANT M-5: a plane away on a mission still sweeps",
        "pb472: (d)",
    ),
    (
        "M-6-no-bar", DISC,
        '    push(DISCOVER_PREFIX + argument, null, "discover:" + side + ":" + key, null, true);',
        '    push(DISCOVER_PREFIX + argument, null, "discover:" + side + ":" + key, null, false);  // MUTANT M-6',
        "pb472: (b)",
    ),
    (
        "M-7-era-gate-removed", DISC,
        '  if (String(match.era) !== CONCEALED_ERA) return [];',
        '  // MUTANT M-7: `3 < *(uint*)0x19e` is gone - every era announces',
        "pb472: (g)",
    ),
    (
        "M-8-mask-not-saved", "web/server/rooms.mjs",
        "    const known = Number(site.known);\n    if (Number.isFinite(known) && known > 0) siteKnown[String(site.id)] = Math.floor(known);",
        "    // MUTANT M-8: the known mask is not written, so a save/load re-announces",
        "pb472: (h)",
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
    print("\nPB472_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
