#!/usr/bin/env python3
"""PB-486 mutant battery - the match seed stands on six seams.

web/test/nodes/pb486_match_seed.mjs grades the production door (openMatch -> seedOwners, the two
calls lobby's opened() makes) with no seed supplied, which is what every room-opening call in
lobby.mjs does:

  (a) 20 fresh rooms carry 20 distinct INTEGER seeds stored on the match, none the era string, and
      the film row's packer records that seed (frodo 12138 item 1: it wrote `match.seed`);
  (b) their first air AND first nuke draws are not one constant, and no room opens on
      seedOf("air:1986");
  (c) a JSON round trip / an explicit seed reproduces the stream, and a reload continues it;
  (d) fresh concealed (9999) rooms roll per-room capitals (60 rooms, >= 40 distinct) and a PINNED
      batch of 20 seeds rolls 19 distinct sets, while a FILE year keeps the file's;
  (e) air, nukes and the aftermath switch all initialise from matchSeedOf, and the nuke stream and
      the switch are no longer the same sequence;
  (f) a legacy row (no seed, no capitalSet) is repaired once and the repacked row carries the seed;
  (f2) a row WITH a capital set and WITHOUT a seed - the shape every in-flight room has at deploy
      (frodo 12159 s6, the bounce) - mints and stores a seed anyway, keeps the exact capitals it
      saved, repacks the seed, and 20 such rows do not open on the fixture constant;
  (g) the only seedless stream left is a bare fixture, pinned to seedOf("air:").

Seven mutants:
  M-1 air-back-to-era        air.mjs seeds from match.era again (the shipped bug)      -> (b)
  M-2 match-seed-is-era      openMatch stores the era string as the seed               -> (a)
  M-3 concealed-capital-era  economy re-rolls rolled capitals from match.era           -> (d)
  M-4 aftermath-shared       the switch drops its domain prefix (same rolls as nukes)  -> (e)
  M-5 legacy-not-stored      the legacy repair mints a seed it does not keep           -> (f) AND (f2)
  M-6 matchSeedOf-is-era     rng.matchSeedOf returns match.era (frodo 12138 item 4)    -> (b) AND (d)
  M-7 mint-only-without-set  the mint goes back inside the capital-set guard - the
                             exact shape frodo bounced at 12159 s6                     -> (f2)

M-7 is the bounce's own regression: it restores the guard that gave a room with capitals and no seed
no seed at all. (f) cannot see it - (f) deletes the capital set too, so the guard is satisfied - and
that is precisely why (f2) exists.

M-6 is the point of the six: it is ONE seam - the accessor every stream reads - and it must red the
air draw AND the capital roll together. The node collects its failures instead of stopping at the
first one, so a single run under M-6 reports both arms; a stop-at-first node could only ever show
whichever arm ran first.

"red as required" means rc != 0 AND the output carries EVERY arm listed for that mutant. The clean
tree is graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb486_match_seed_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb486_match_seed_mutants", env_prefix="PB486")

NODE = "pb486_match_seed.mjs"
RUNNER = "web/test/run-one-node.mjs"
MATCH = "web/server/match.mjs"
AIR = "web/server/air.mjs"
ECON = "web/server/economy.mjs"
AFTER = "web/server/aftermath.mjs"
ROOMS = "web/server/rooms.mjs"
RNG = "web/server/rng.mjs"

MUTANTS = [
    (
        "M-1-air-back-to-era", AIR,
        'box.state = seedOf("air:" + String(matchSeedOf(match) ?? "")) >>> 0;',
        'box.state = seedOf("air:" + String(match && match.era)) >>> 0;  // MUTANT M-1',
        ("pb486: (b)",),
    ),
    (
        "M-2-match-seed-is-era", MATCH,
        "    ? randomBytes(4).readUInt32BE(0)",
        "    ? String(year)  // MUTANT M-2: the era string, as the lobby used to leave it",
        ("pb486: (a)",),
    ),
    (
        "M-3-concealed-capital-era", ECON,
        "    const seed = matchSeedOf(match);\n"
        "    match.capitalSet = capitalSetFor(match.era, match.sites, seed);",
        "    const seed = match && match.era;  // MUTANT M-3\n"
        "    match.capitalSet = capitalSetFor(match.era, match.sites, seed);",
        ("pb486: (d)",),
    ),
    (
        "M-4-aftermath-shared", AFTER,
        'state.aftermathState = seedOf("aftermath:" + String(seed ?? "")) >>> 0;',
        'state.aftermathState = seedOf(seed) >>> 0;  // MUTANT M-4',
        ("pb486: (e)",),
    ),
    (
        "M-5-legacy-not-stored", ROOMS,
        "    match.capitalSeed = randomBytes(4).readUInt32BE(0);",
        "    match.capitalSeed = undefined;  // MUTANT M-5",
        ("pb486: (f)", "pb486: (f2)"),
    ),
    # frodo 12138 item 4: the accessor itself, not one call site. `match.era` is what every stream
    # read before PB-486, so this is the seam the whole card exists to close - and one run must red
    # the air arm and the capital arm together.
    (
        "M-6-matchSeedOf-is-era", RNG,
        "  return match && match.capitalSeed !== undefined && match.capitalSeed !== null\n"
        "    ? match.capitalSeed\n"
        "    : undefined;",
        "  return match && match.era;  // MUTANT M-6: the accessor back to the era",
        ("pb486: (b)", "pb486: (d)"),
    ),
    # frodo 12159 s6, the bounce: the mint back inside the capital-set guard, which is the exact
    # shape that shipped and the exact shape (f) cannot see. A row with capitals and no seed gets no
    # seed, so it streams on the fixture constant for the rest of its life.
    (
        "M-7-mint-only-without-set", ROOMS,
        '  if (match.capitalSeed === undefined || match.capitalSeed === null || match.capitalSeed === "") {',
        '  if ((!match.capitalSet || !Array.isArray(match.capitalSet.list))'
        ' && (match.capitalSeed === undefined || match.capitalSeed === null'
        ' || match.capitalSeed === "")) {  // MUTANT M-7: the mint back inside the guard',
        ("pb486: (f2)",),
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
    print("\nPB486_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())