// pb1032_land_unit_repair_sites_and_repairs_indicator — PB-1032: the land repair SITES and the
// "Repairs" indicator, pinned so a later DOSBox answer (PB-256 lane: whether the original
// repaired on the painted city block or only on the site record's cell) shows up here as a
// deliberate red, not a silent drift. This node grades the remake as coded at base 3368367; no
// product code changes. Manual p.23 (manual_pages.txt ~l.700-703): "Repair happens at a friendly
// city or dock" — the remake's answer to WHICH CELLS count is what the dark rungs below grade.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; Manual p.23 repair sites"
//
// AC1 CENSUS — the land repair path at base 3368367 (web/server/move.mjs unless noted):
//   DOOR   repair() :915-934 — over-gate :917, piece find :918, side :920, moving :921,
//     site find by EXACT x/y :922, repairSite refusal :923-925 ("Repair happens at a friendly
//     city or dock (ships only on a dock)."), owner refusal :926 ("<name> is not <side>'s."),
//     repairing set :927, repair event :928-933.
//   SITES  repairSite() :941-946 — LAND_REPAIR_KINDS city/capital/base :941; !site guard :943;
//     sea -> dock/docks :944; land -> the kind set or isOilField (sitetype.mjs:39-41, type 5).
//   STEP   repairStep() :982-1035 — air skip :992; full-bar early exit :995-998 (cue cleared);
//     moving :999; fighting :1005; friendly term :1008 (site.owner === piece.side);
//     dryNoRepair :1012; gate :1013; !friendly clears the cue :1014; cap :1018
//     Math.min(max, before + rate); PB-373 cue + repairing flag :1019-1022; repair_tick event
//     :1023-1032 (amount, post-write strength, site id + name).
//   LOOKUP sitesByCell() :962-974 keys the site list by the SITE'S OWN CELL (:970);
//     siteAtCell() :976-978 is an exact-cell lookup. The repair path never consults the D-026
//     painted footprint (web/data/footprints.json, baked by tools/bake_footprints.mjs, PM ruling
//     2026-11-14 option (a); placement.mjs:304 footprintCellIndex is consulted by placement and
//     combat - combat.mjs:887 militia - never by repair).
//   NEUTRALS economy.mjs seedOwners: a file-era neutral site keeps owner null.
//   INDICATOR the indicator EXISTS: badges.mjs:517 — badgeHoverText pushes "Repairs" when
//     group.top.repairing === true; render.mjs:1055-1071 draws the bar garnish (pinned tick
//     #ff9d4c, repairing pale cross #e8f0d0); pieceState move.mjs:866-877 carries the state word
//     "repairing" (:874); REPAIR_NOTE :880 is the order-acceptance note. The map itself shows no
//     floating text — the manual's Monitor-Four message maps to the badge word + bar garnish.
//   CONFIG combat.repairPerRound (config/game.json:489; the STAND-IN block :567 records the exe
//     measurement — +10 per eligible call of FUN_1c0d_0656, 0xcae bit-3 toggle, ~59/round at
//     speed 1; the pin reads the configured rate via combatRules(), never a literal),
//     combat.maxStrength (the 100 band).
//
//   WHAT THE EXISTING PINS ALREADY COVER (citations; this pin does not re-grade them):
//     (a) own oil field repairs and caps at max: pb439-B (1986 board type-5 walk 60->max,
//         capped, silent after full), pb373 (field gain + cue), pb677 (type-5 row), pb290
//         (real-board field, capture + repair), sibling pb963-B (door accept).
//     (b) own base: pb447-A (real-board type-3 via tickMatch, event names site id + name),
//         pb439-C (fixture base walk), pb677 (base row), pb373 (base gain), sibling pb963-A
//         (door accept). Own city rise: pb373, pb677, pb439-A, pb959-D.
//     (c) enemy site: pb677 (enemy city/base/capital/facility at step), pb373 (enemy city),
//         pb447-B (real-board enemy-owned type-3), pb959-B (door refusal + name
//         interpolation). Open ground: pb439-D (tickMatch, inOpen silent).
//     (d) the "Repairs" indicator: pb373 (word present while repairing; absent full,
//         undamaged, off-dock hull), pb447-D (badge rise -> stop via badgeHoverText).
//     Air skip: pb1022 (lane). Over-gate: pb945 (lane). Order-door refusals: pb959 (lane).
//     meterDry bit-0 suppression: pb670 (lane). Kind list: pb290 (lane).
//   DARK RUNGS THIS PIN ADDS (the card's arms (b) non-center cell and (c) neutral, at the
//   levels nothing grades):
//     A. the footprint ring cell: a unit standing on a cell INSIDE the city/base painted
//        block but not the site record's cell neither repairs (step) nor may order repair
//        (door) — the lookup is the record cell, exact. No lane pin places a piece on a
//        non-site cell adjacent to a site.
//     B. the neutral site at STEP level: an owner-null site (file-era neutral) is silent in
//        repairStep — the friendly term requires site.owner === piece.side. Sibling pb963
//        grades the neutral rungs at the DOOR only (arms C/D); no lane pin and no sibling
//        grades owner-null at repairStep.
//
//   Sibling branches on both remotes (verified ls-remote): pb963-repair-accept-unowned-fighting-
//   guard @ af98ded (unmerged) — door-level base/oil accepts, neutral named + unnamed door
//   refusals, the fighting step gate; PB-1032 cites rather than re-owns those rungs (PB-803).
//   pb1027-sea-unit-repair-dock-only-characterization @ 3f184e9 (unmerged) — the sea-side half
//   (hull repairs only in a dock); no overlap with these land arms.
//   Darkness probe (AC1): /mnt/nas/host-ops/openchq/pb1032/pb1032-darkness-probe.py — both
//   rungs dark over the nine-pin repair family under the two battery mutants. The CRUDE
//   scan-before-exact lookup variant is incidentally caught on the real board by pb447-A and
//   pb290-c via site misidentification (darkness-probe-crude-scan.stdout) — recorded, and the
//   reason the battery's M-1 is the exact-miss-first variant.
//
//   Honest notes: whether the ORIGINAL repaired on the painted block or only on the record
//   cell is not confirmed from the exe (PB-256/DOSBox lane) — recorded, not fixed here
//   (tests-only card). The :1014 cue-clear on site loss (a capture flipping the site out from
//   under a repairing piece) is dark — no pin grades it and sibling pb963 explicitly declines
//   it as a port detail — outside the card's four arms, recorded only.
//
// Arms (all on a synthetic fixture match — no board extract, no server, no store):
//   A: own city + own base, each with a piece on the site record's cell and pieces on ring
//      cells (east/west of the city, west of the base). As coded the record-cell pieces rise
//      by the configured rate with one repair_tick each and carry the cue; every ring-cell
//      piece stays flat, carries no event, no repairing flag and no badge word; the door
//      refuses a ring-cell order with the kind sentence while the SAME site accepts at its
//      record cell (the refusal is about the cell, not the site).
//   B: a neutral city and a neutral type-5 field (owner null) each with a piece, plus an own
//      city control. As coded the control rises with the cue; both neutral pieces stay flat,
//      silent and flagless — the silence is the ownership term, the control proves the site,
//      kind and round mechanics are open.
//
// Mutants: web/test/mutants/pb1032_land_unit_repair_sites_and_repairs_indicator_mutants.py
//   M-1 footprint-widened lookup (exact-miss-first) -> {A}; M-2 neutral-is-friendly -> {B}.
//   standalone: node web/test/nodes/_only.mjs pb1032_land_unit_repair_sites_and_repairs_indicator.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1032_land_unit_repair_sites_and_repairs_indicator.mjs node web/test/run.mjs
import { repairStep, repair } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";
import { badgeGroups, badgeHoverText } from "../../public/badges.mjs";

export const name = "pb1032_land_unit_repair_sites_and_repairs_indicator";

const LABEL = "remake characterization; Manual p.23 repair sites";

const failures = [];
function armFail(arm, message) {
  failures.push(arm + ": " + message + " - " + LABEL);
}
function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}
function eq(arm, what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    armFail(arm, what + ", expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// The configured rate and band, read live (config/game.json combat.repairPerRound /
// combat.maxStrength); nothing below hardcodes a number the config owns.
const rules = combatRules();
const RATE = Number(rules.repairPerRound);
const MAX = Number(rules.maxStrength);

// A land infantry on a synthetic fixture. The lean shape pb677/pb959 grade with: the fields
// repairStep, repair and the badge read, nothing more. strength 50 is a synthetic starting
// value (damaged, below the band), not a config-owned number.
function infantry(id, x, y) {
  return {
    id, side: "blue", kind: "infantry", domain: "land", x, y,
    strength: 50, maxStrength: MAX, path: [], fighting: null,
  };
}
const hover = (piece) => badgeHoverText(badgeGroups([piece], 1, 0)[0]);
const ticksFor = (events, id) => events.filter((e) => e.pieceId === id);

export async function run() {
  // ---- arm A: the footprint ring cell — the record cell repairs, the painted block does not ---
  {
    const arm = "A";
    const sites = [
      { id: 10, name: "Fixture City", kind: "city", x: 80, y: 40, owner: "blue" },
      { id: 11, name: "Fixture Base", kind: "base", x: 90, y: 40, owner: "blue" },
    ];
    const ringCityE = infantry("blue:inf:1", 81, 40);  // city east ring cell
    const ringCityW = infantry("blue:inf:2", 79, 40);  // city west ring cell
    const ringBaseW = infantry("blue:inf:3", 89, 40);  // base west ring cell
    const centerCity = infantry("blue:inf:4", 80, 40); // city record cell
    const centerBase = infantry("blue:inf:5", 90, 40); // base record cell
    const match = {
      round: 3, over: false, sites,
      pieces: [ringCityE, ringCityW, ringBaseW, centerCity, centerBase],
    };
    const events = repairStep(match);
    // the record-cell pieces rise by the configured rate, one tick each, cue set.
    eq(arm, "exactly the two record-cell pieces repair in the step",
      events.map((e) => e.type + ":" + e.pieceId),
      ["repair_tick:blue:inf:4", "repair_tick:blue:inf:5"]);
    eq(arm, "the ticks name the site record each piece stands on",
      events.map((e) => e.site), [10, 11]);
    eq(arm, "each tick carries the configured rate and the post-write strength",
      events.map((e) => [e.amount, e.strength]), [[RATE, 50 + RATE], [RATE, 50 + RATE]]);
    eq(arm, "the city record-cell piece rises and carries the cue",
      [centerCity.strength, centerCity.repairing], [50 + RATE, true]);
    eq(arm, "the base record-cell piece rises and carries the cue",
      [centerBase.strength, centerBase.repairing], [50 + RATE, true]);
    // the ring-cell pieces: flat, silent, flagless.
    const rings = [
      [ringCityE, "east of the city"],
      [ringCityW, "west of the city"],
      [ringBaseW, "west of the base"],
    ];
    for (const [piece, where] of rings) {
      eq(arm, "the piece " + where + " (a painted-block cell, not the record cell) stays flat",
        piece.strength, 50);
      must(arm, piece.repairing !== true, "the piece " + where + " carries no repairing flag");
      eq(arm, "the piece " + where + " raises no repair event", ticksFor(events, piece.id).length, 0);
    }
    // the door: a ring-cell order is refused with the kind sentence; the SAME site accepts at
    // its record cell — the refusal is about the cell, not the site (non-vacuity).
    const doorRing = repair(match, "blue", ringCityE.id);
    must(arm, doorRing && doorRing.error === "Repair happens at a friendly city or dock (ships only on a dock).",
      "the door refuses the ring-cell order with the kind sentence, got: " + JSON.stringify(doorRing && doorRing.error));
    must(arm, ringCityE.repairing !== true, "the refused ring-cell order sets no repairing flag");
    const doorCenter = repair(match, "blue", centerCity.id);
    must(arm, doorCenter && doorCenter.ok === true, "the door accepts the same site at its record cell");
    eq(arm, "the accepted order reports the repairing state", doorCenter && doorCenter.state, "repairing");
    // the indicator on the new rung: the word rides the flag.
    must(arm, hover(centerCity).indexOf("Repairs") !== -1, "the record-cell piece carries the Repairs word");
    must(arm, hover(ringCityE).indexOf("Repairs") === -1, "the ring-cell piece carries no Repairs word");
  }

  // ---- arm B: the neutral site at step level — owner null is silent, the control proves why ---
  {
    const arm = "B";
    const sites = [
      { id: 12, name: "Neutral City", kind: "city", x: 50, y: 50, owner: null },
      { id: 13, name: "Neutral Field", kind: "facility", type: 5, x: 60, y: 60, owner: null },
      { id: 14, name: "Own City", kind: "city", x: 20, y: 20, owner: "blue" },
    ];
    const nCity = infantry("blue:inf:6", 50, 50);
    const nField = infantry("blue:inf:7", 60, 60);
    const ctrl = infantry("blue:inf:8", 20, 20);
    const match = { round: 3, over: false, sites, pieces: [nCity, nField, ctrl] };
    const events = repairStep(match);
    // the control rises: the site, kind and round mechanics are open — the silence below is the
    // ownership term, not a dead fixture (non-vacuity).
    eq(arm, "exactly the own-city control repairs in the step",
      events.map((e) => e.type + ":" + e.pieceId), ["repair_tick:blue:inf:8"]);
    eq(arm, "the control's tick names its site and carries the configured rate",
      [events[0] && events[0].site, events[0] && events[0].amount], [14, RATE]);
    eq(arm, "the own-city control rises and carries the cue", [ctrl.strength, ctrl.repairing], [50 + RATE, true]);
    // the neutral pieces: flat, silent, flagless — owner null fails the friendly term before the
    // kind term is ever reached (the type-5 field included).
    const neutrals = [
      [nCity, "the neutral city"],
      [nField, "the neutral type-5 field"],
    ];
    for (const [piece, what] of neutrals) {
      eq(arm, what + " piece stays flat (owner null is not friendly)", piece.strength, 50);
      must(arm, piece.repairing !== true, what + " piece carries no repairing flag");
      eq(arm, what + " piece raises no repair event", ticksFor(events, piece.id).length, 0);
    }
    // the indicator on the new rung: no flag, no word.
    must(arm, hover(ctrl).indexOf("Repairs") !== -1, "the control carries the Repairs word");
    must(arm, hover(nCity).indexOf("Repairs") === -1, "the neutral-city piece carries no Repairs word");
  }

  if (failures.length) throw new Error(failures.join(" | "));
}