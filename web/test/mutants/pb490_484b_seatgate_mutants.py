#!/usr/bin/env python3
"""PB-490 + PB-484b mutant battery - every seam the per-seat site/capital gate stands on has a bite.

One lane, two cards (PM 12214 §3):

  PB-484b  the exe gates each SITE row on that seat's own known bit
           (`site[0x1102] & (side*8+8)`, decompiled.c:31820-31828 and :8409), not on a set-wide
           "the enemy capital is unfound" flag;
  PB-490   a seat's payload never names or locates the ENEMY capital until that seat has found it.

web/test/nodes/pb484b_seat_sites.mjs and web/test/nodes/pb490_capital_conceal.mjs grade the arms:

  484b (a) discovered enemy row on the finder's map from that round on; (b) undiscovered rows absent
       from frame/delta, no mask on the wire; (c) each seat gates on its OWN bit; (d) outside the
       concealed start nothing is gated; (e) a finished film is FOG-OFF - no row and no capital is
       projected for the reader (PM 12237 §2, T-035).
  490  (a) the raw list does carry red's capital; (b) frame names/locates nothing until found;
       (c) the other seat's frame is the mirror; (d) the delta is gated; (e) the round-0 Log is
       silent; (f) the end result and the film never name an unfound capital; (g) 1986 unchanged.

Nine mutants, one per door:
  M-1 site-gate-dropped        the old wholesale enemy filter returns        -> 484b (a)
  M-2 site-gate-other-seat     the gate reads the ENEMY's bit                -> 484b (a)
  M-3 site-gate-every-era      the era clause is gone (all years gated)      -> 484b (d)
  M-4 film-sites-gated         the film is projected per seat again          -> 484b (e)
  M-5 capital-list-ungated     capitalListOf ignores the seat                 -> 490 (b)
  M-6 capital-point-ungated    the frame always ships both capital points    -> 490 (b)
  M-7 film-capitals-gated      filmFor withholds the enemy capital          -> 490 (f)
  M-9 film-header-sites-gated  filmFor drops the enemy's undiscovered rows  -> 484b (e)
  M-8 result-ungated           the end screen ships the raw list             -> 490 (f)

PB-883 re-anchored M-1, M-2 and M-3 to the live text: the site gate is now the block predicate
in forSeat (PB-502's per-row form) where the old one-line filter used to be. Row names, mutant
intents and named arms are unchanged.

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb490_484b_seatgate_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb490_484b_seatgate_mutants", env_prefix="PB490")

SITES_NODE = "pb484b_seat_sites.mjs"
CAPS_NODE = "pb490_capital_conceal.mjs"
RUNNER = "web/test/run-one-node.mjs"
VIEW = "web/server/view.mjs"
HIST = "web/server/history.mjs"

MUTANTS = [
    (
        "M-1-site-gate-dropped", VIEW,
        "    .filter((site) => {\n"
        "      if (!concealed) return true;\n"
        "      if (site.owner === side) return true;\n"
        "      return siteKnownTo(site, side);\n"
        "    })",
        "    .filter((site) => !(hidden && site.owner === enemySide))  // MUTANT M-1: the set-wide filter is back",
        SITES_NODE, "pb484b: (a)",
    ),
    (
        "M-2-site-gate-other-seat", VIEW,
        "    .filter((site) => {\n"
        "      if (!concealed) return true;\n"
        "      if (site.owner === side) return true;\n"
        "      return siteKnownTo(site, side);\n"
        "    })",
        "    .filter((site) => {\n"
        "      if (!concealed) return true;\n"
        "      if (site.owner === side) return true;\n"
        "      return siteKnownTo(site, enemySide);  // MUTANT M-2: the gate reads the enemy's bit\n"
        "    })",
        SITES_NODE, "pb484b: (a)",
    ),
    (
        "M-3-site-gate-every-era", VIEW,
        "    .filter((site) => {\n"
        "      if (!concealed) return true;\n"
        "      if (site.owner === side) return true;\n"
        "      return siteKnownTo(site, side);\n"
        "    })",
        "    .filter((site) => {\n"
        "      if (site.owner === side) return true;\n"
        "      return siteKnownTo(site, side);  // MUTANT M-3: every era gated\n"
        "    })",
        SITES_NODE, "pb484b: (d)",
    ),
    (
        "M-4-film-sites-gated", HIST,
        "  return framesOf(roomId, handle, lo, capped).map((row) => {\n"
        "    const frame = row && row.frame;\n"
        "    if (!frame || !Array.isArray(frame.events)) return row;\n"
        "    const events = missionEventsForSeat(frame.events, seat);\n"
        "    if (events.every((event, index) => event === frame.events[index])) return row;\n"
        "    return { ...row, frame: { ...frame, events } };",
        "  const gateState = (state) => {  // MUTANT M-4: the film is a seat payload again\n"
        "    if (!state || String(film.era) !== \"9999\" || !Array.isArray(state.sites)) return state;\n"
        "    const enemy = seat === \"blue\" ? \"red\" : \"blue\";\n"
        "    const bit = seat === \"blue\" ? 8 : 16;\n"
        "    return { ...state, sites: state.sites.filter((s) => !s || s.owner !== enemy || (s.known & bit) !== 0) };\n"
        "  };\n"
        "  return framesOf(roomId, handle, lo, capped).map((row) => {\n"
        "    const frame = row && row.frame;\n"
        "    if (!frame) return row;\n"
        "    const events = Array.isArray(frame.events) ? missionEventsForSeat(frame.events, seat) : frame.events;\n"
        "    const eventsMoved = Array.isArray(frame.events)\n"
        "      && events.some((event, index) => event !== frame.events[index]);\n"
        "    const state = gateState(frame.state);\n"
        "    if (!eventsMoved && state === frame.state) return row;\n"
        "    return { ...row, frame: { ...frame, events, state } };",
        SITES_NODE, "pb484b: (e)",
    ),
    (
        "M-5-capital-list-ungated", VIEW,
        "    .filter((entry) => !(enemy && entry.owner === enemy));",
        "    .filter(() => true);  // MUTANT M-5: the list ignores the seat",
        CAPS_NODE, "pb490: (b)",
    ),
    (
        "M-6-capital-point-ungated", VIEW,
        "    if (name === enemySide && hidden) continue;",
        "    // MUTANT M-6: both capital points always ride the frame",
        CAPS_NODE, "pb490: (b)",
    ),
    (
        "M-7-film-capitals-gated", HIST,
        "  const { start_state: blob, ...meta } = row;\n"
        "  return { ...meta, stored_bytes: Number(meta.stored_bytes || 0), start: ungz(blob) };",
        "  const { start_state: blob, ...meta } = row;\n"
        "  const start = ungz(blob);  // MUTANT M-7: filmFor withholds the enemy capital\n"
        "  const seat = String(row.blue_user) === name ? \"blue\" : \"red\";\n"
        "  if (start && start.capitals) delete start.capitals[seat === \"blue\" ? \"red\" : \"blue\"];\n"
        "  return { ...meta, stored_bytes: Number(meta.stored_bytes || 0), start };",
        CAPS_NODE, "pb490: (f)",
    ),
    (
        "M-9-film-header-sites-gated", HIST,
        "  const { start_state: blob, ...meta } = row;\n"
        "  return { ...meta, stored_bytes: Number(meta.stored_bytes || 0), start: ungz(blob) };",
        "  const { start_state: blob, ...meta } = row;\n"
        "  const start = ungz(blob);  // MUTANT M-9: the film header is a seat payload again\n"
        "  const seat = String(row.blue_user) === name ? \"blue\" : \"red\";\n"
        "  const enemy = seat === \"blue\" ? \"red\" : \"blue\";\n"
        "  const bit = seat === \"blue\" ? 8 : 16;\n"
        "  if (String(row.era) === \"9999\" && Array.isArray(start.sites)) {\n"
        "    start.sites = start.sites.filter((s) => !s || s.owner !== enemy || (s.known & bit) !== 0);\n"
        "  }\n"
        "  return { ...meta, stored_bytes: Number(meta.stored_bytes || 0), start };",
        SITES_NODE, "pb484b: (e)",
    ),
    (
        "M-8-result-ungated", VIEW,
        "    capitals: capitalListOf(match, side, concealedForSeat(match, side)),",
        "    capitals: capitalListOf(match),  // MUTANT M-8: the end screen ships the raw list",
        CAPS_NODE, "pb490: (f)",
    ),
]


def run_node(node):
    proc = subprocess.run(["node", RUNNER, str(WT), node], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    for node in (SITES_NODE, CAPS_NODE):
        rc, out = run_node(node)
        rows.append((node + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
        if rc != 0:
            print("the clean tree is already red for %s - the mutant proves nothing" % node)
        logs.append("===== " + node + " clean (rc=" + str(rc) + ")\n" + out)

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
    print("\nPB490_484B_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
