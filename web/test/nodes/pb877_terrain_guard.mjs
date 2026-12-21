// pb877_terrain_guard — manual p.7/p.21 terrain attrition, defense and repair against the port,
// graded on the ground the older pins do not cover.
//
// PB-877 (PM 17931). Tests-only, zero product bytes. The terrain rows the older nodes already pin
// are CITED, not re-graded here (verify-first survey at the shipped stack):
//   - t016_terrain: cover arithmetic per FUN_194c_000e (city/mountain rows, tank and infantry),
//     path cost DS:0x011C, dig-in bit 0x20, the per-PASS attrition reference table, shore fire.
//   - pb676_attrition: the drain set (desert/jungle/lake/polar both sides), the 20% floor split
//     (0x80-clear rows hold, 0xF4 site rows and wasteland can kill), the wasteland destroy
//     branch, own-site exemption, aircraft exemption.
//   - pb692_site_row_attrition: the real-board site-vs-land split (oil-field cell holds, the
//     drawn well drains) and the desert 0.5/round literal.
//   - pb127_capital_attrition: capital parity with city on enemy-held sites; the owner guard,
//     not the key, spares a friendly cell.
//   - pb677_repair_sites: the repair rows (own city/base/capital/oil field, dock for ships,
//     moving/enemy/full-strength repair nothing); pb439_repairs and pb447_base_repair grade the
//     same rule through a running match and a real type-3 site.
//   - pb678_terrain_defense: the defense comparison rows (plain/mountain/city/capital plus the
//     forest/jungle negatives) through damageFor, and the config cover-set membership.
//   - pb608_land_damage: the exchange's order of operations (cover inside FUN_194c_000e);
//     pb613_move_loss: the exchange's move-point bill. Neither touches terrain attrition.
//   - PB-859 (pb859-move-pace-entrench, a sibling lane off 91b5a64e, not in this stack) grades
//     movement pace and entrenchment; no terrain attrition/defense/repair rows to defer to it.
//
// What this node adds — the unguarded ground:
//   PB877-round-table      the shipped per-round stand-in table, literal, every key (AC1). The
//                          manual p.21 amounts are per PASS (pb676 s0 pins 3/3/5/3 and the 20s);
//                          the runtime is per round as a labelled STAND-IN until D-017/D-024
//                          rule the conversion. pb676's rows read the config, so a silent rate
//                          edit stays green there; the literal lands here instead.
//   PB877-leave            manual p.7 "lose part of their strength each round UNTIL THEY LEAVE
//                          that terrain": the grid read is per round, so a unit that walks out of
//                          desert/polar/jungle stops draining and walking back in resumes it.
//                          Every older attrition pin holds the terrain fixed through the lookup
//                          seam; no node moves a piece. Graded through the real board grid.
//   PB877-base-defends     the base row of the manual p.21 defense set at coverFor itself: t016
//                          pins the city and mountain rows, pb678 pins city/capital through
//                          damageFor and names base in the config set, but coverFor(20, base)
//                          was never asserted. No base terrain cell exists on the shipped board
//                          (base is a site kind there), so the row grades at the function — the
//                          shape t016 uses for its cover rows.
//   PB877-own-city-round   the p.21 footnotes as ONE round, both steps, one cell: a friendly unit
//                          on its own city takes NO attrition (the dagger rows: site terrain
//                          drains enemy and ownerless units only, PB-356/PB-676) AND repairs
//                          (+repairPerRound); an enemy unit on the same cell pays attrition and
//                          repairs nothing. The halves were pinned separately; the interaction
//                          was not.
//
// Manual-vs-product marks (pin the product, say the difference — no product code changes here):
//   - p.7 names desert, polar and jungle; the p.21 table also gives LAKE an attrition row and
//     the product drains lake too (pb676 AC-a). The table governs; the tutorial line is
//     incomplete. Marked, not changed.
//   - p.7 "a unit cannot be killed by terrain attrition" holds on the floored rows only: the
//     0xF4 site rows and wasteland destroy (pb676 rulings B / s4, PB-356). Marked, not changed.
//   - The per-round rates are STAND-INS (D-017/D-024): the exe charges per pass (desert/jungle
//     3, polar 5, lake 3, sites 20, wasteland 31 in the dumped byte vs 34 in the prose — T016
//     s3). Pinned as shipped here; the conversion stays an open decision, not a pin.
//   - Capital repairs in the product though the manual's asterisk omits it (pb677: the exe's
//     0x1986[4] = 1 governs). The dagger footnote's terrain set is the site rows per the exe's
//     owner test; natural terrains drain both sides.
//   - The unverified config tags this card's scope touches (jungle/polar crawl-pace beats, the
//     wasteland byte-vs-prose conflict) stay where they are tagged — config terrain tags and
//     T016 s8 open questions; this card adds no new open row and moves no ledger census.
//
// What fails if this is removed:
//   - a per-round rate edit (pb676's rows read the config and stay green)      -> PB877-round-table
//   - the grid read stops being per round (attrition follows the first cell)    -> PB877-leave-*
//   - the base row of the cover set drops out of coverFor                       -> PB877-base-defends
//   - repair stops being ownership-gated (an enemy city mends the enemy)        -> PB877-own-city-round

import { boardPayload, matchSites, CELL_W, CELL_H, TERRAIN } from "../../server/board.mjs";
import { attritionStep, repairStep } from "../../server/move.mjs";
import { combatRules, terrainTables } from "../../server/rules.mjs";
import { coverFor } from "../../server/combat.mjs";

export const name = "pb877_terrain_guard";

const must = (ok, message) => {
  if (!ok) throw new Error("node test pb877_terrain_guard: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("node test pb877_terrain_guard: " + message + ": " + a + " !== " + b);
};

// Real 1986-board cells, measured site-free by the scan this node was written against (terrain
// counts: desert 2197, polar 4404, jungle 655, lake 60, plain 4368; no base or capital terrain
// cell exists on the board — base/capital are site kinds there).
const DESERT = { x: 255, y: 31 };
const POLAR = { x: 40, y: 0 };
const JUNGLE = { x: 230, y: 53 };
const PLAIN = { x: 168, y: 5 };

function terrainNameAt(cells, x, y) {
  const id = cells[y * CELL_W + x];
  return id === undefined || id === null ? null : (TERRAIN[Number(id)] ?? null);
}

export async function run() {
  const rules = combatRules();
  const rates = rules.attritionPerRound || {};
  const repairRate = Number(rules.repairPerRound);
  must(repairRate > 0, "repairPerRound is " + repairRate + ", so the own-city repair row would pass vacuously");

  // ---- PB877-round-table: the shipped per-round stand-in table, literal ----------------------
  // The manual p.21 amounts are per pass and pinned by pb676 s0; these are the runtime's
  // per-round numbers, which exist only as the D-017/D-024 stand-in. Literal on purpose: a rate
  // edit must name itself here instead of sliding through pb676's config-relative rows.
  eq([rates.desert, rates.jungle, rates.polar, rates.lake], [0.5, 0.5, 0.5, 0.5],
    "PB877-round-table: the natural-terrain per-round stand-ins are desert/jungle/polar/lake 0.5 (the p.21 per-pass amounts 3/3/5/3 are pb676 s0's reference; D-017/D-024 keep the runtime per round)");
  eq(rates.wasteland, 1,
    "PB877-round-table: the wasteland stand-in is 1/round (its own no-floor destroy branch is pb676 s4)");
  for (const key of ["city", "capital", "base", "dock", "docks"]) {
    eq(rates[key], 0.5,
      "PB877-round-table: the site-row stand-in " + key + " is 0.5 (pb127 parity; PB-349b's terrain-name spelling)");
  }
  must(!Object.prototype.hasOwnProperty.call(rates, "oilfield"),
    "PB877-round-table: an oilfield rate is back (pb676 ruling A removed it: byte 0xE0, amount 0)");
  must(!Object.prototype.hasOwnProperty.call(rates, "facility"),
    "PB877-round-table: a facility rate is back (pb692: the field cell's row emits nothing)");
  // The floor's membership rule, structural: a draining row floors exactly when its 0x1996 byte
  // is 0x80-clear and it is not wasteland. The arithmetic rows are pb676 s3; the byte table here
  // keeps the SET honest next to the literal rates above.
  const bytes = rules.attritionTableBytes || [];
  eq(bytes.length, 15, "PB877-round-table: the 0x1996 table is the dumped 15 bytes");
  for (const [terrain, id] of [["desert", 11], ["jungle", 12], ["polar", 13], ["lake", 3]]) {
    must((Number(bytes[id]) & 0x80) === 0,
      "PB877-round-table: row " + id + " (" + terrain + ") lost its 0x80-clear bit, so the floor split moved");
  }
  must((Number(bytes[4]) & 0x80) !== 0 && (Number(bytes[5]) & 0x80) !== 0
    && (Number(bytes[6]) & 0x80) !== 0 && (Number(bytes[1]) & 0x80) !== 0,
    "PB877-round-table: a site row (capital/base/city/docks) lost bit 0x80, so the kill branch moved");

  // ---- PB877-leave: p.7 "each round ... until they leave that terrain" -----------------------
  // Graded through the real board grid (attritionStep with NO lookup), the way tick.mjs drives
  // it: the terrain is re-read from the piece's current cell every round, so leaving stops the
  // drain. Moving the piece by its coordinates is the honest minimal proxy for the walk — the
  // step re-reads x,y on every call and nothing else about the piece changes.
  const board = boardPayload();
  const cells = board && Array.isArray(board.cells) ? board.cells : null;
  must(cells && cells.length === CELL_W * CELL_H, "the board must carry the full cell grid");
  // The site list is not consulted by this arm, but loading it proves the cells are the shipped
  // board's, not a stub: the probe cells must not carry a site row of their own.
  const sites = matchSites("1986", board);
  must(Array.isArray(sites) && sites.length > 0, "matchSites(1986) must return the shipped site list");
  eq(terrainNameAt(cells, PLAIN.x, PLAIN.y), "plain",
    "PB877-leave: the stop cell " + PLAIN.x + "," + PLAIN.y + " must be plain on the shipped board");
  for (const [terrainName, at] of [["desert", DESERT], ["polar", POLAR], ["jungle", JUNGLE]]) {
    eq(terrainNameAt(cells, at.x, at.y), terrainName,
      "PB877-leave: the probe cell " + at.x + "," + at.y + " is not " + terrainName + " on the shipped board");
    const rate = Number(rates[terrainName]);
    must(rate > 0, "PB877-leave: " + terrainName + " carries no per-round rate, so the drain row would pass vacuously");
    const match = {
      round: 1,
      sites: [],
      pieces: [{ id: "blue:leave:" + terrainName, side: "blue", domain: "land", kind: "infantry", x: at.x, y: at.y, strength: 100 }],
    };
    // Phase A: one round on the terrain drains.
    let events = attritionStep(match);
    eq(events.length, 1, "PB877-leave-drains: a round in " + terrainName + " must emit one attrition event");
    eq(match.pieces[0].strength, 100 - rate,
      "PB877-leave-drains: " + terrainName + " must drain by the per-round rate");
    // Phase B: the same unit, now standing on plain, drains nothing (p.7 "until they leave").
    match.round = 2;
    match.pieces[0].x = PLAIN.x;
    match.pieces[0].y = PLAIN.y;
    events = attritionStep(match);
    eq(events.length, 0,
      "PB877-leave-stops: a unit that left " + terrainName + " for plain must stop draining (manual p.7)");
    eq(match.pieces[0].strength, 100 - rate,
      "PB877-leave-stops: the bar must hold while the unit is out of the terrain");
    // Phase C: walking back in resumes the drain — the rule is terrain-keyed, not one-shot.
    match.round = 3;
    match.pieces[0].x = at.x;
    match.pieces[0].y = at.y;
    events = attritionStep(match);
    eq(events.length, 1, "PB877-leave-resumes: walking back into " + terrainName + " must drain again");
    eq(match.pieces[0].strength, 100 - 2 * rate,
      "PB877-leave-resumes: the resumed drain stacks on the first");
  }

  // ---- PB877-base-defends: the base row of the p.21 defense set, at coverFor ------------------
  // base is id 5 (t016's header names the id set: capital 4, base 5, city 6, mountain 10). The
  // board carries no base terrain cell, so this grades the function row t016's city/mountain rows
  // leave open; the config-set membership itself is pb678's.
  eq(coverFor(20, 5, "infantry"), 13,
    "PB877-base-defends: base must cover like city/capital for infantry kinds (20 - (20+1)/3 = 13)");
  eq(coverFor(20, 5, "tank"), 16,
    "PB877-base-defends: base must cover like city/capital for tanks (20 - 20/5 = 16)");
  const cityLike = terrainTables().cityLike;
  must(cityLike.has(5) && cityLike.has(6) && cityLike.has(4),
    "PB877-base-defends: the config cover set is not exactly capital/base/city");

  // ---- PB877-own-city-round: the p.21 footnotes as one round, both steps, one cell -------------
  // The dagger rows (site terrain drains enemy and ownerless units only) and the repair asterisk
  // (friendly resting units repair) are pb676 s3 and pb677's rows; what was never graded is the
  // two halves meeting on one cell in one round: the friendly unit is spared AND mended, the
  // enemy unit is charged AND refused repair.
  const site = { id: 90, name: "Probe City", x: 10, y: 10, kind: "city", owner: "blue" };
  // Friendly: no attrition, then repair.
  let match = {
    round: 1,
    sites: [site],
    pieces: [{ id: "blue:home", side: "blue", domain: "land", kind: "infantry", x: 10, y: 10, strength: 90, path: [], fighting: null }],
  };
  let attrition = attritionStep(match, () => "city");
  eq(attrition.length, 0,
    "PB877-own-city-round: a unit on its OWN city must take no attrition (the dagger rows drain enemy and ownerless units only)");
  eq(match.pieces[0].strength, 90,
    "PB877-own-city-round: the friendly bar must hold before the repair step");
  let repairs = repairStep(match);
  eq(repairs.length, 1,
    "PB877-own-city-round: a resting friendly unit on its own city must repair (manual p.21 asterisk)");
  eq(match.pieces[0].strength, 90 + repairRate,
    "PB877-own-city-round: the repair must pay repairPerRound");
  eq(match.pieces[0].repairing, true,
    "PB877-own-city-round: the repairing cue must be set while the bar rises");
  // Enemy: attrition charges, repair does not.
  match = {
    round: 1,
    sites: [site],
    pieces: [{ id: "red:invader", side: "red", domain: "land", kind: "infantry", x: 10, y: 10, strength: 90, path: [], fighting: null }],
  };
  attrition = attritionStep(match, () => "city");
  eq(attrition.length, 1,
    "PB877-own-city-round: an enemy unit on the city must pay attrition");
  eq(match.pieces[0].strength, 90 - Number(rates.city),
    "PB877-own-city-round: the enemy bar must drop by the site stand-in");
  repairs = repairStep(match);
  eq(repairs.length, 0,
    "PB877-own-city-round: an enemy city must not repair the enemy standing on it");
  eq(match.pieces[0].strength, 90 - Number(rates.city),
    "PB877-own-city-round: the enemy bar must hold after the no-repair row");

  console.log("pb877_terrain_guard ok: per-round stand-in table literal (natural + site rows 0.5, " +
    "wasteland 1, no oilfield/facility key) with the 0x80 floor split; desert/polar/jungle drain on " +
    "the real grid, stop on leaving to plain and resume on return; base covers 20 -> 13/16 at " +
    "coverFor; own city one round = no attrition + repair, enemy city one round = attrition + no " +
    "repair. Cited, not re-graded: t016 + pb678 + pb608 (cover rows), pb676 (drain set, floor, kill " +
    "rows), pb692 (site-vs-land split), pb127 (capital parity), pb677 + pb439 + pb447 (repair rows), " +
    "pb613 (move-point bill); PB-859's lane grades pace/entrenchment and shares no row.");
}