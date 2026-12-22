#!/usr/bin/env python3
"""PB-374 mutant battery - one mutant per manual rule, each of which must RED pb374_aid_rules.

The claim this table makes is narrow: for every rule (a)-(f) of manual p.30-31 that PB-374 pins,
there is a code defect that puts the rule back and the pin notices it. A mutant that stays green
means the arm it targets does not exist, whatever the arm is called.

  M-a  (a) the gift count stops following the nation's size (constant per step)
  M-b  (b) a city inside the opponent's home country accepts aid
  M-c  (c) the other side's gift no longer cancels a banked one
  M-d  (d) every nation announces its gift, not only a large one
  M-e  (e) the first threshold jumps a hostile nation straight to allied
  M-f1 (f) the price break is not applied (the broken nation still costs its city count)
  M-f2 (f) the price break is applied to the CAPTURER too, not only to the side it was taken from
  M-g  H1 the home set is read off the live board, so taking the enemy capital opens its home country
  M-h  H2 "neutral" needs every city unheld again, so a half-held nation reads hostile forever
  M-i  (i) an empty targetable list reads allied by vacuity
  M-j  H3 the ordinary price counts the raw nation, not the targetable list
  M-k  the step moves the raw nation, so it can take ground aid can never target
  M-l  RETIRED under PB-374 R1 - the (f) foothold is class 3, so the shape is unreachable; M-o covers it
  M-m  the neutral sentence claims the whole nation while the payer holds a city in it
  M-n  an allied nation takes a gift for an enemy foothold the step can never move
  M-o  (r1-flip) a city taken by force is swayable again
  M-p  (r1-zero-move) a step that moves nothing is charged and announced
  M-q  (r1-recapture) a force re-capture keeps the stale aid mark
  M-r  (r1-save) the room save drops the class ledger
  M-s  (r1-flip) the sentence claims the whole nation while a force-held city stays red
  M-t  (r1-zero-move) the force refusal has no sentence
  M-u  (r1-zero-move) the refusal announces the step it never took
  M-v  (r1-aftermath) the aftermath switch marks nothing
  M-w  (r1-sway-back) only the allied branch marks class 2, so the hostile branch's cities read opening-held
  M-x  (r1-aftermath) the switch also marks the city it unseats, so aid can never reach it (PM 10898)

Usage:  python3 pb374_aid_rules_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb374_aid_rules_mutants", env_prefix="PB374")
LATE = WT / "web/server/late.mjs"
ECON = WT / "web/server/economy.mjs"
ROOMS = WT / "web/server/rooms.mjs"
AFTER = WT / "web/server/aftermath.mjs"
PROV = WT / "web/server/provenance.mjs"
LOG_SRC = WT / "web/server/log.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-a-gifts-ignore-size", LATE,
     "  return Math.max(1, list.length) * giftsPerCity();",
     "  return giftsPerCity(); // MUTANT M-a: the nation's size stops pricing the step",
     "(a)"),
    ("M-b-home-country-open", LATE,
     "    return { error: AID_HOME_COUNTRY };",
     "    // MUTANT M-b: the home country is no longer closed\n    void AID_HOME_COUNTRY;",
     "(b)"),
    ("M-c-counter-aid-off", LATE,
     "  return cfg.counterAid !== false;",
     "  return false; // MUTANT M-c: the other side's gift cancels nothing",
     "(c)"),
    ("M-d-announce-everyone", LOG_SRC,
     "  const cut = announceFromCities();",
     "  const cut = 1; // MUTANT M-d: every nation announces",
     "(d)"),
    ("M-e-skip-the-neutral-step", LATE,
     '      turned = standing === "hostile" ? "neutral" : "allied";',
     '      turned = "allied"; // MUTANT M-e: hostile jumps straight to allied',
     "(e)"),
    ("M-f1-no-sway-discount", LATE,
     "    const sway = nationSway(match, nation, side);\n    const needed = sway ? swayGifts() : giftsNeeded(match, nation, side);",
     "    const sway = null; // MUTANT M-f1: the broken neutrality buys nothing\n    const needed = giftsNeeded(match, nation, side);",
     "(f)"),
    ("M-f2-discount-to-the-capturer", LATE,
     "  return record.by === side ? null : record;",
     "  return record; // MUTANT M-f2: the capturer gets the price break too",
     "(f)"),
    ("M-g-home-read-off-the-board", LATE,
     '    const declared = row.owner === "blue" || row.owner === "red" ? row.owner : null;\n    if (declared !== side) continue;',
     '    const live = sites.find((place) => place && Number(place.id) === Number(row.siteId));\n'
     '    const declared = live && (live.owner === "blue" || live.owner === "red") ? live.owner : null;\n'
     '    if (declared !== side) continue; // MUTANT M-g: home is read off the live board',
     "(g)"),
    ("M-h-neutral-needs-all-unheld", LATE,
     '  const list = targetableCities(match, nation, side);\n'
     '  const rival = side === "blue" ? "red" : "blue";\n'
     '  const remainder = list.filter((site) => site.owner !== rival);\n'
     '  if (remainder.length === 0) return "hostile";\n'
     '  const mine = remainder.filter((site) => site.owner === side).length;\n'
     '  if (mine === remainder.length) return "allied";\n'
     '  return "neutral";',
     '  const list = targetableCities(match, nation, side);\n'
     '  const mine = list.filter((site) => site.owner === side).length;\n'
     '  if (mine === list.length) return "allied"; // MUTANT M-h: a half-held nation never allies\n'
     '  const unheld = list.filter((site) => site.owner !== "blue" && site.owner !== "red").length;\n'
     '  if (unheld === list.length) return "neutral";\n'
     '  return "hostile";',
     "(g)"),
    ("M-i-allied-by-vacuity", LATE,
     '  const remainder = list.filter((site) => site.owner !== rival);\n  if (remainder.length === 0) return "hostile";',
     '  const remainder = list.filter((site) => site.owner !== rival);\n'
     '  if (list.length === 0) return "allied"; // MUTANT M-i: empty targetable reads allied by vacuity\n'
     '  if (remainder.length === 0) return "hostile";',
     "(g)"),
    ("M-j-price-counts-the-raw-nation", LATE,
     "  return Math.max(1, list.length) * giftsPerCity();",
     "  return Math.max(1, nation.cities.length) * giftsPerCity(); // MUTANT M-j: the unreachable cities still price it",
     "(g)"),
    ("M-k-step-moves-the-raw-nation", LATE,
     '  const { moves } = aidStepTargets(match, nation, side, standing);',
     '  const { moves } = { moves: nation.cities }; // MUTANT M-k: the step moves ground aid cannot target',
     "(g)"),
    # M-l-allied-takes-the-foothold IS RETIRED (PB-374 R1): the (f) foothold is now class 3, so
    # "the allied step takes the enemy's foothold" can no longer be reached from a board state - the
    # swayability guard rejects it first, and this mutant went green for that reason rather than
    # because the arm vanished. M-o grades the same ground (a force-held city is swayable again).
    ("M-m-neutral-claims-whole-nation", LATE,
     "    const what = Number(payerHeld) > 0 || partial ? `${label}'s remaining cities are neutral now` : `${label} has gone neutral`;",
     "    const what = `${label} has gone neutral`; // MUTANT M-m: claims the whole nation while the payer holds a city",
     "(g)"),
    ("M-n-charge-for-an-allied-nation", LATE,
     '    if (standing === "allied") return { error: AID_ALREADY_ALLIED };',
     '    // MUTANT M-n: an allied nation still takes the gift, and moves nothing',
     "(g)"),
    # --- PB-374 R1 (PM 10877 rider, posed under the PM 10881 scope ruling) ----------------------
    # Force-captured cities are never swayable, a zero-move step is refused above charge(), the
    # force mark is re-set on a re-capture, and the class ledger rides the room save.
    # One mutant per R1 arm, named as frodo 10888 §3 names them (PM 10902): (r1-flip),
    # (r1-zero-move), (r1-sway-back), (r1-recapture), (r1-save), (r1-aftermath). The (a)-(g) arms
    # above keep their labels; the scorer reads either form.
    ("M-o-force-city-is-swayable", LATE,
     '    if (!siteSwayable(match, site)) {',
     '    if (false) { // MUTANT M-o: a city taken by force is swayable again',
     "(r1-flip)"),
    ("M-p-charge-a-zero-move-step", LATE,
     '    if (step.moves.length === 0) {',
     '    if (false) { // MUTANT M-p: a step that moves nothing is charged and announced',
     "(r1-zero-move)"),
    ("M-q-keep-the-aid-mark-on-recapture", PROV,
     '  match.siteProvenance[key] = how;',
     '  if (how === SITE_TAKEN_BY_FORCE && match.siteProvenance[key] === SITE_TAKEN_BY_AID) return how; // MUTANT M-q: the aid mark outlives the re-capture\n  match.siteProvenance[key] = how;',
     "(r1-recapture)"),
    ("M-r-save-drops-the-ledger", ROOMS,
     '  const { sites, ...rest } = match;',
     '  const { sites, siteProvenance, ...rest } = match; // MUTANT M-r: the save drops the class ledger',
     "(r1-save)"),
    ("M-s-sentence-claims-whole-nation", LATE,
     "    const what = Number(payerHeld) > 0 || partial ?",
     "    const what = Number(payerHeld) > 0 || false ?",
     "(r1-flip)"),
    ("M-t-force-refusal-has-no-sentence", LATE,
     'export const AID_FORCE_HELD = "Those cities are held by force; foreign aid cannot sway them.";',
     'export const AID_FORCE_HELD = ""; // MUTANT M-t: the force refusal has no sentence',
     "(r1-zero-move)"),
    ("M-u-refusal-announces-first", LATE,
     '    if (step.moves.length === 0) {\n'
     '      return { error: step.held > 0 ? AID_FORCE_HELD : AID_NOTHING_TO_SWAY };\n'
     '    }',
     '    if (step.moves.length === 0) {\n'
     '      // MUTANT M-u: the refusal announces the step it never took\n'
     '      events.push({ type: "aid", side, site: city.id, round, stance: standing, cities: 0, note: aidNote(city.name, nation, standing === "hostile" ? "neutral" : "allied", 0, 1) });\n'
     '      return { error: step.held > 0 ? AID_FORCE_HELD : AID_NOTHING_TO_SWAY, events };\n'
     '    }',
     "(r1-zero-move)"),
    ("M-v-aftermath-leaves-the-city-unmarked", AFTER,
     '    if (to === enemy) recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE);',
     '    // MUTANT M-v: the aftermath switch does not mark what it gives the enemy',
     "(r1-aftermath)"),
    # PB-909 batch-5 re-anchor: PB-707 routed the owner write through setOwner() and PB-483
    # added the movedOut out-parameter line. The anchor follows the live stepNation body; the
    # mutation still marks provenance on the allied branch only.
    ("M-w-mark-only-the-allied-branch", LATE,
     '  for (const site of moves) {\n    setOwner(match, site, allied ? side : null);\n    recordSiteProvenance(match, site, SITE_TAKEN_BY_AID);',
     '  for (const site of moves) {\n    setOwner(match, site, allied ? side : null);\n    if (allied) recordSiteProvenance(match, site, SITE_TAKEN_BY_AID); // MUTANT M-w',
     "(r1-sway-back)"),
    # PM 10898: the ->null arm is UNMARKED and aid can reach it. This mutant marks it, which is the
    # shape the pin exists to refuse (a mark there reads class 3 and refuses the enemy's gift).
    ("M-x-aftermath-marks-the-unseated-arm", AFTER,
     '    if (to === enemy) recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE);',
     '    recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE); // MUTANT M-x: the ->null arm is marked too',
     "(r1-aftermath)"),
]

def run_pin():
    proc = subprocess.run(
        ["node", PIN, "pb374_aid_rules.mjs"], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout

def main():
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        reds = re.search(r"Error: (\([a-g]\)|\(r1-[a-z0-9-]+\))", out)
        hit = bool(reds) and reds.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and hit) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = os.environ.get("PB374_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-32s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main())
