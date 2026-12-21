#!/usr/bin/env python3
"""PB-874 mutant battery - the foreign aid guard's six load-bearing rules.

pb874_foreign_aid_guard.mjs grades them; this battery takes each away and requires the arm that
owns it to go red.

  M-1-ruin-still-reads-as-city   aidTarget's cleared-type test goes away, so a levelled city
                                 (kind city, type 0) reads as a legal target and the gift is
                                 taken -> "an aid at a levelled city is refused"
  M-2-kind-test-gone             aidTarget's kind test goes away, so capital/facility/oilfield
                                 rows read as cities and the gift is taken
                                 -> "an aid at a non-city site is refused"
  M-3-purse-door-open            charge()'s cash check goes away, so a poor seat's gift is
                                 accepted and the pool goes negative
                                 -> "an aid below the price is refused"
  M-4-era-gate-open              useTool's era gate goes away, so a hand-made 1942 POST is
                                 answered instead of refused -> "1942 refuses an aid POST"
  M-5-briefing-force-held-open   kitBriefing's force-held filter goes away, so a row whose every
                                 target is held by force stays open
                                 -> "the kit row closes when every target is force-held"
  M-6-y-bound-loose              aidTarget's y bound loosens to 999, so row 136 reads as an
                                 empty cell instead of off the map
                                 -> "the y bound is exact"

Specificity, by design: M-1 spares the non-city kinds (the kind test stays) and M-2 spares the
ruin (the type test stays); M-3 moves no loyalty the purse would not have paid for; M-4 spares
every aim test below the gate; M-5 spares the useTool door (pb374 R1's own pin) and the home-
country closure (pb228's); M-6 spares the x side of the bound and the site lookup.

Usage:  python3 web/test/mutants/pb874_foreign_aid_guard_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb874_foreign_aid_guard_mutants", env_prefix="PB874")

LATE_MJS = WT / "web/server/late.mjs"

CITY_TEST = '  if (!site || site.kind !== "city" || site.type === 0) return { error: AID_NO_CITY };'
RUIN_MUTANT = '  if (!site || site.kind !== "city") return { error: AID_NO_CITY }; // MUTANT M-1: a levelled city still reads as a city'
KIND_MUTANT = '  if (!site || site.type === 0) return { error: AID_NO_CITY }; // MUTANT M-2: the kind test is gone'

PURSE = "  if (!Number.isFinite(seat.cash) || seat.cash < price) {"
PURSE_MUTANT = "  if (false && (!Number.isFinite(seat.cash) || seat.cash < price)) { // MUTANT M-3: the purse door is open"

ERA_GATE = "  if (!eraHas(match.era, name)) {"
ERA_MUTANT = "  if (false && !eraHas(match.era, name)) { // MUTANT M-4: the era gate is open"

SWAY_FILTER = "      && siteSwayable(match, site)"
SWAY_MUTANT = "      // MUTANT M-5: the force-held filter is gone"

Y_BOUND = "  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || y > 135) {"
Y_MUTANT = "  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || y > 999) { // MUTANT M-6: the y bound is loose"

MUTANTS = [
    ("M-1-ruin-still-reads-as-city", LATE_MJS, CITY_TEST, RUIN_MUTANT,
     "an aid at a levelled city is refused"),
    ("M-2-kind-test-gone", LATE_MJS, CITY_TEST, KIND_MUTANT,
     "an aid at a non-city site is refused"),
    ("M-3-purse-door-open", LATE_MJS, PURSE, PURSE_MUTANT,
     "an aid below the price is refused"),
    ("M-4-era-gate-open", LATE_MJS, ERA_GATE, ERA_MUTANT,
     "1942 refuses an aid POST"),
    ("M-5-briefing-force-held-open", LATE_MJS, SWAY_FILTER, SWAY_MUTANT,
     "the kit row closes when every target is force-held"),
    ("M-6-y-bound-loose", LATE_MJS, Y_BOUND, Y_MUTANT,
     "the y bound is exact"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3", "MUTANT M-4", "MUTANT M-5", "MUTANT M-6")

NODE = "pb874_foreign_aid_guard.mjs"


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, needle in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for path in (LATE_MJS,):
        for marker in MARKERS:
            if marker in path.read_text(encoding="utf-8", errors="replace"):
                rows.append(("M-markers-gone", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())