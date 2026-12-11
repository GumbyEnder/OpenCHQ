// Node pb676_attrition — manual p.21's Terrain Effects table against the exe's 0x1996 bytes.
//
// PB-676 (PM 14645 AC; PM 14682 rulings A/B/C/D). Four deltas were reported on the verify-first
// pass and this node is the grading, not the report:
//   A. `oilfield` drained 0.5/round. The exe's byte for terrain 7 is 224 = 0xE0 - bit 0x80 set,
//      amount 0 - at FUN_1c0d_00b4 table 0x1996, and manual p.21 lists no attrition there. The
//      config key is gone; this node reds at the pre-fix tree on the oilfield row.
//   B. The 20% floor was applied to the 0xF4 site rows too. 9089-9093 is the 0x80-CLEAR branch
//      (PB-356): an enemy or ownerless city/base/dock/capital drains through the combat path and
//      CAN kill a weakened unit (DOSBox 25 -> 5 -> 0). This node reds at the pre-fix tree on the
//      site row, and grades the floor still holding on desert/jungle/lake/polar.
//   C. Aircraft stay exempt, and the exemption is VERIFIED (PB-723, room 15185; PB-727 flips this
//      label). The routine has no aircraft arm: FUN_1c0d_00b4 reads kind `0x906 & 0xf` at :9054
//      and uses it only in three `bVar1 < 7` gates (:9061, :9073, :9074). The reason is the record
//      split - FUN_1ac5_0008 keeps kinds <5 in the 100 unit slots (0x906), kind 5 in the 30 air
//      slots, kinds >5 in the nuke slots, and the pass loop at :4507 walks the 0x906 array only.
//      The row below stays as the coarse check; node pb723_parked_aircraft grades the exemption
//      directly (three terrains, an enemy city, and both arms of the layer test).
//   D. The per-round amount is a labelled STAND-IN. This node pins the PER-PASS table, the floor
//      arithmetic and the destroy branch. It does not claim a pass-to-round rate: D-017/D-024.
//
// Rate source is `combat.attritionPerRound` (terrain NAME -> per-round stand-in); the floor's
// membership is read off `measured.combat.attritionTable.bytes` (the dumped 15 bytes), so a floor
// row that drifts off the 0x80 bit reds here rather than in a live room.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { attritionStep } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb676_attrition";

const here = path.dirname(fileURLToPath(import.meta.url));

const ALL_UNIT_TERRAINS = ["desert", "jungle", "lake", "polar"];
const NO_ATTRITION_TERRAINS = ["forest", "mountain", "ocean", "plain"];
const SITE_TERRAINS = ["city", "base", "dock", "capital"];

function must(ok, message) {
  if (!ok) throw new Error("node test pb676_attrition: " + message);
}

function eq(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("node test pb676_attrition: " + message + ": " + a + " !== " + b);
}

// One round on `terrain`. `sites` carries a row when the terrain is a site row; `owner` is the
// site's owner and `side` is the piece's.
function probe(terrain, { side = "red", owner = null, strength = 100, site = true, kind = "infantry" } = {}) {
  const match = {
    round: 1,
    sites: site ? [{ id: 62, name: "Probe", x: 10, y: 10, kind: terrain, owner }] : [],
    pieces: [{ id: side + ":probe:1", side, domain: "land", kind, x: 10, y: 10, strength }],
  };
  const events = attritionStep(match, () => terrain);
  const drain = events.find((event) => event.type === "attrition");
  const destroyed = events.find((event) => event.type === "destroyed");
  return { piece: match.pieces[0] || null, strength: match.pieces[0] ? match.pieces[0].strength : 0, events, drain, destroyed };
}

export async function run() {
  const rules = combatRules();
  const rates = rules.attritionPerRound || {};
  const bytes = rules.attritionTableBytes || [];

  // ---- 0. The reference table this node grades against (PB-676 AC d, ruling D) ----------------
  const config = JSON.parse(readFileSync(path.join(here, "..", "..", "..", "config", "game.json"), "utf8"));
  const perPass = config.combat.measured.value.attritionPerPass;
  eq([perPass.desert, perPass.jungle, perPass.polar, perPass.lake], [3, 3, 5, 3],
    "the per-PASS table (manual p.21 row, FUN_1c0d_00b4 0x1996) is desert/jungle 3, polar 5, lake 3");
  eq([perPass.city, perPass.base, perPass.capital, perPass.dock], [20, 20, 20, 20],
    "every 0xF4 site row is 20 per pass through the combat path");
  eq(Number(perPass.oilfield || 0), 0, "the per-pass table must carry oilfield 0 (byte 0xE0, amount 0)");
  must(rules.attritionFloor * rules.maxStrength === 20, "attritionFloor x maxStrength is not the 20-point term");

  // ---- A. Oil field: no drain, own or enemy (ruling A) ---------------------------------------
  must(!Object.prototype.hasOwnProperty.call(rates, "oilfield"),
    "PB676-oilfield: attritionPerRound still carries an `oilfield` key, so the port invents a drain the exe and manual both refuse (keys: " + JSON.stringify(Object.keys(rates)) + ")");
  for (const owner of [null, "blue"]) {
    const row = probe("oilfield", { owner });
    eq(row.events.length, 0, "oilfield with site owner " + JSON.stringify(owner) + " must emit no attrition event");
    eq(row.strength, 100, "oilfield with site owner " + JSON.stringify(owner) + " must not drain");
  }

  // ---- 1. no-attrition terrains, own and enemy (AC a) ----------------------------------------
  for (const terrain of NO_ATTRITION_TERRAINS) {
    for (const side of ["blue", "red"]) {
      const row = probe(terrain, { side });
      eq(row.events.length, 0, terrain + " must not drain " + side);
      eq(row.strength, 100, terrain + " must leave " + side + " at 100");
    }
  }

  // ---- 2. attrition for all units, own and enemy (AC a) --------------------------------------
  for (const terrain of ALL_UNIT_TERRAINS) {
    for (const side of ["blue", "red"]) {
      const row = probe(terrain, { side });
      eq(row.events.length, 1, terrain + " must emit one attrition event for " + side);
      eq(row.strength, 100 - rates[terrain], terrain + " must drain " + side + " by the configured rate");
      eq(row.drain.terrain, terrain, "the event names the terrain it charged");
    }
  }

  // ---- 3. floors: which rows hold, and which do not -----------------------------------------
  // Structural: a draining terrain floors exactly when its 0x1996 byte is 0x80-CLEAR and it is
  // not wasteland (its own destroy branch). This is the ruling-B set, read off the dumped bytes.
  for (const [terrain, rate] of Object.entries(rates)) {
    if (!(rate > 0)) continue;
    const id = ["ocean", "docks", "shallows", "lake", "capital", "base", "city", "oilfield",
      "plain", "forest", "mountain", "desert", "jungle", "polar", "wasteland"].indexOf(terrain === "dock" ? "docks" : terrain);
    must(id >= 0, "rate key " + terrain + " is not a board terrain name (and not the site-kind spelling `dock`)");
    const byte = Number(bytes[id] || 0);
    const shouldFloor = terrain !== "wasteland" && (byte & 0x80) === 0;
    const row = probe(terrain, { owner: "blue", side: "red", strength: 10.5 });
    if (shouldFloor) {
      eq(row.strength, 10.5, "PB676-floor: " + terrain + " byte " + byte + " is 0x80-CLEAR, so strength 10.5 must hold at the 20 floor");
    } else if (terrain !== "wasteland") {
      must(row.strength < 10.5, "PB676-site-floor: " + terrain + " byte " + byte + " carries 0x80, so a site row must not floor");
    }
  }

  // The measured leg: desert 22 -> 20 over four 0.5 steps, then flat with no event.
  let desert = { round: 1, sites: [], pieces: [{ id: "red:foot", side: "red", domain: "land", kind: "infantry", x: 10, y: 10, strength: 22 }] };
  const steps = [];
  for (let round = 0; round < 5; round += 1) {
    attritionStep(desert, () => "desert");
    steps.push(desert.pieces[0].strength);
  }
  eq(steps, [21.5, 21, 20.5, 20, 20], "PB676-floor: desert 22 must walk down to the 20 floor and then stay flat");

  // ---- B. 0xF4 site rows have no floor: an enemy or ownerless site can kill -------------------
  for (const terrain of SITE_TERRAINS) {
    // Enemy site: the pre-PB-676 port clamped every step at 20, so the unit stuck at 20 forever.
    // Here it must walk straight through 20 and be removed. (The stand-in is 0.5/round, so the
    // DOSBox 25 -> 5 -> 0 leg is graded as "crosses 20 alive, then dies", not as its per-pass 20.)
    let match = { round: 1, sites: [{ id: 7, name: "Site", x: 10, y: 10, kind: terrain, owner: "blue" }],
      pieces: [{ id: "red:foot", side: "red", domain: "land", kind: "infantry", x: 10, y: 10, strength: 25 }] };
    const track = [];
    for (let round = 0; round < 80 && match.pieces.length > 0; round += 1) {
      attritionStep(match, () => terrain);
      track.push(match.pieces[0] ? match.pieces[0].strength : 0);
    }
    eq(track[0], 25 - rates[terrain], "an enemy " + terrain + " charges its own rate on the first step");
    must(track.some((s) => s < 20 && s > 0), "PB676-site-floor: an enemy " + terrain + " must carry a unit BELOW 20 alive (the 0xF4 row has no floor); track " + JSON.stringify(track.slice(-6)));
    eq(match.pieces.length, 0, "an enemy " + terrain + " must kill a weakened unit (no floor on 0xF4)");

    // Ownerless site row (no row at all is the same branch): it must cross 20 and die too.
    match = { round: 1, sites: [], pieces: [{ id: "red:foot", side: "red", domain: "land", kind: "infantry", x: 10, y: 10, strength: 25 }] };
    const unowned = [];
    for (let round = 0; round < 80 && match.pieces.length > 0; round += 1) {
      attritionStep(match, () => terrain);
      unowned.push(match.pieces[0] ? match.pieces[0].strength : 0);
    }
    must(unowned.some((s) => s < 20 && s > 0), "PB676-site-floor: an ownerless " + terrain + " must carry a unit BELOW 20 alive");
    eq(match.pieces.length, 0, "an ownerless " + terrain + " must kill a weakened unit");

    // own site: nothing at all, even at 0.5 strength.
    const own = probe(terrain, { side: "red", owner: "red", strength: 0.5 });
    eq(own.events.length, 0, "own " + terrain + " must not drain its owner");
    eq(own.strength, 0.5, "own " + terrain + " must leave the owner at 0.5");
  }

  // ---- 4. Wasteland: no floor, below 20, and it destroys (AC b) ------------------------------
  const wasteland = probe("wasteland", { strength: 100 });
  eq(wasteland.events.length, 1, "wasteland must emit one attrition event at 100");
  eq(wasteland.strength, 100 - rates.wasteland, "wasteland drains by the configured stand-in at full strength");
  const below = probe("wasteland", { strength: 19 });
  eq(below.strength, 19 - rates.wasteland, "wasteland must keep draining BELOW 20, unlike the floored rows");
  must(below.strength < 20, "the wasteland row must end below 20%");

  let burn = { round: 1, sites: [], pieces: [{ id: "red:foot", side: "red", domain: "land", kind: "infantry", x: 10, y: 10, strength: 3 }] };
  const burnEvents = [];
  for (let round = 0; round < 10 && burn.pieces.length > 0; round += 1) {
    for (const event of attritionStep(burn, () => "wasteland")) burnEvents.push(event);
  }
  eq(burn.pieces.length, 0, "wasteland must remove a unit that reaches 0");
  must(burnEvents.some((event) => event.type === "destroyed" && event.by === "attrition"),
    "the removal must be a `destroyed` event with by=attrition");

  // ---- 5. C: aircraft exemption, VERIFIED by the record split (PB-723 / PB-727) ---------------
  const plane = probe("desert", { kind: "aircraft", side: "blue", strength: 100 });
  eq(plane.events.length, 0, "the port exempts aircraft from attrition (the graded rule)");
  eq(plane.strength, 100, "the exempt plane must keep its strength");

  console.log("pb676_attrition ok: " + ALL_UNIT_TERRAINS.join("/") + " drain both sides at " + rates.desert + "/round; " +
    NO_ATTRITION_TERRAINS.join("/") + " and oilfield none; desert 22 -> 20 then flat; enemy/ownerless " +
    SITE_TERRAINS.join("/") + " cross 20 alive and then die (no floor); wasteland 19 -> " + below.strength + " and destroys; " +
    "own sites exempt; aircraft exempt - PB676-aircraft VERIFIED (PB-723, room 15185): FUN_1c0d_00b4 has no " +
    "aircraft arm (kind read :9054, only bVar1<7 gates :9061/:9073/:9074) and FUN_1ac5_0008 keeps kind 5 in the " +
    "30 air slots, so the pass loop at :4507 never reaches a plane; node pb723_parked_aircraft grades it on " +
    "desert/jungle/polar and over an enemy city. The earlier DOSBox UNVERIFIED label is RETIRED.");
}
