// pb1022_parked_aircraft_terrain_attrition_characterization — PB-1022: what the remake does
// today to the strength of an aircraft that SITS (based or parked, not flying a mission) on
// each terrain class, characterized as the code does it. Card queued 2026-12-27 10:35 ET,
// assigned #19960, base 2641689. Source: PM open RE note 2026-12-09, PB-676 C: do aircraft
// parked on desert, jungle or polar cells lose strength each pass in the original? Open —
// the DOSBox read (park a plane on each terrain, watch strength over several rounds) is still
// owed. This pin is the remake characterization, not the exe answer; when the DOSBox answer
// lands and the product moves, the pin reds on its named arm and the card says which read moved.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-676 C open, not confirmed from the exe"
// rendered token-free per the standing rule (PM ruling #19893): the ledger scan
// (tools/pb719-ledger.py:300, the two scanner tokens over web/test/**) must stay at the
// counted hits, so neither token appears in this file or its battery.
//
// Code read at base 2641689 (AC1 census — every place a sitting plane's strength can move):
//   round order: tick.mjs:156-203 tickMatch — :163 round++, :179-182 [advance, tickSatellites],
//     :190-191 the wasteland lookup seam + attritionStep call site, :200 the step list
//     [resolve, tickEntrench, repairStep, occupy, tickAir, upkeep, pay]. Of that whole list only
//     three steps can touch a sitting plane's strength, and all three skip the air layer:
//   terrain attrition: move.mjs:1040-1113 attritionStep — :1050 `if (!piece || isAircraft(piece))
//     continue;` the air-layer skip, unconditional, before any terrain or site read; :1061 the rate
//     is combat.attritionPerRound[name] (terrain NAME key); :1063-1073 the site branch (isSite
//     list city/base/dock/docks/oilfield/capital; the ownership exemption :1072 charges only a
//     piece that does not own the site it stands on); :1083-1090 the floor arithmetic (the 0x80
//     bit off the measured table byte; floor = combat.attritionFloor * max; wasteland no floor).
//   base repair: move.mjs:982-1035 repairStep — :992 `if (isAircraft(piece)) continue;` the air
//     skip, unconditional: a parked OR based plane never repairs, damaged or not; :995 the
//     full-bar early exit; :1005-1016 moving/fighting/dry gates; :1008 friendly = the site the
//     piece stands on is owned by its side and repairSite() accepts it; :941-946 repairSite
//     (LAND_REPAIR_KINDS city/capital/base or an oil field; sea domain -> dock only); :1018
//     strength = min(max, before + combat.repairPerRound).
//   ready announcement: air.mjs:1363-1377 tickAir — announces "ready" once when inactiveUntil
//     elapses and NEVER touches strength; a starting plane (no inactiveUntil, air.mjs:116-118
//     isAircraft = layerOf === "air"; placement.mjs:117-121 layerOf = kind "aircraft" OR domain
//     "air") is skipped at air.mjs:1369 (NaN guard), so it announces nothing.
//   supply/oil: economy.mjs:1039-1066 upkeep — oil-field capture and meter settlement, no
//     strength; air.mjs:977-978 fuel.airMission — a mission resource cost, not a strength drain.
//     The per-piece oil bill excluding aircraft is pinned on the sibling branch
//     pb1016-per-piece-oil-bill-excludes-aircraft-characterization-guard (both remotes), cited
//     not re-owned.
//   config keys (quoted; the pin reads them through combatRules() at runtime and computes every
//     expectation from them, so the pin grades the key, never a hardcoded rate):
//     combat.attritionPerRound (config/game.json:480-483; desert/jungle/polar 0.5 stand-ins),
//     combat.attritionFloor (:484, 0.2), combat.repairPerRound (5), combat.maxStrength (100).
//
// Existing guards — cited, NOT re-owned (the PB-803 drift rule):
//   pb723_parked_aircraft.mjs (PB-723/PB-727) owns the UNIT-LEVEL terrain exemption: the air
//     layer on desert/jungle/polar and on an enemy city emits nothing and moves no strength,
//     with the land arm of the same terrain draining and flooring at 20. Its header names the
//     reds: dropping the isAircraft skip, a kind-test instead of the layer test, a floor
//     regression. pb676_attrition.mjs :184-194 (section 5) is the coarse exemption check and
//     the site/floor arithmetic; pb692_site_row_attrition.mjs owns the site rows.
//   The REPAIR pins pb447_base_repair, pb439_repairs, pb373_repair_cue, pb677_repair_sites,
//     pb945_repair_over_gate, pb959_repair_order_door carry ZERO aircraft mentions (grep
//     isAircraft|aircraft|"air"|layerOf = 0 hits each, measured at base): the air-layer repair
//     exemption at move.mjs:992 is graded by NOTHING in the tree. That is the dark seam this
//     pin's arm B grades (darkness probe R-1 below).
//   t033_oil/pb194_oil/pb224_ac4_fuel read the oil/fuel seams; pb1021 (sibling branch) owns
//     the round-0 ready+strength characterization; the ledger row tools/pb719-ledger.py:137
//     records "Aircraft are exempt - VERIFIED (PB-723, room 15185)" for the ATTRITION side.
//
// DARKNESS (probe at base, pb1022-darkness-probe.py, 12-file census over the attrition,
// repair, air and oil pins through the suite's own single-node runner; log
// /mnt/nas/host-ops/openchq/pb1022/darkness-probe.stdout):
//   R-1 repair-skip-off (move.mjs:992 removed): NOTHING in the census reds — the repair
//     exemption is dark; the gap arm B closes.
//   R-2 attrition-skip-off (move.mjs:1050 skip removed): pb723 + pb676 red — corroborated;
//     arm A is the round-level characterization of the same skip, cited not re-owned.
//
// Arms (the pin collects failures, so the battery grades the EXACT arm set through both legs,
// pb416/pb1021's pattern; the probe pieces are synthetic — pb723's park() shape — so the pin
// makes no claim about any real scenario table):
//   A  parked attrition: a plane on desert, on jungle and on polar, ROUNDS attrition steps:
//      strength unmoved after every round, zero events (the measured answer to PB-676 C for
//      the remake: nothing drains a sitting plane, on any terrain).
//   B  the control, damaged and based: the same plane at 60 — on plain (rate 0: unmoved), on
//      its own city (the site branch never reaches a plane: unmoved), through ROUNDS repair
//      steps at that own city (the :992 skip: unmoved — a based plane never repairs), and
//      through ROUNDS tickAir passes (no inactiveUntil: announces nothing).
//   C  what decides the difference, pinned as coded: the census finds NO based-vs-parked split
//      and NO terrain effect for the air layer — the difference is the layer itself. The same
//      steps on the same config move LAND: a land unit on desert drains by the config rate with
//      the config floor, a damaged land unit at an own city repairs by the config rate, and a
//      land unit at an own city is NOT drained by the site branch (the ownership exemption).
//      Arms A+B hold the air half of that contrast; this arm holds the land half.
//
// Harness note: a PURE pin — no requiresCtx, no ctx reads at all (rates come from combatRules(),
// the same accessor the server reads, configPath() rules.mjs:22-26 = OPENCHQ_CONFIG || shipped).
// So it goes ONE_OK on both harness generations: base 2641689 hands pure pins the bare {} census
// ctx, and after PB-1020 merges makeHelperCtx hands { fail } — this pin reads neither. The
// in-suite leg (OPENCHQ_NODES_ONLY) uses run.mjs's full ctx and its suite config, which copies
// the shipped combat keys verbatim (ensureSuiteConfig, run.mjs:499-506), so both legs grade the
// same rates; every expectation is computed from the runtime rules anyway.
//
// Mutants: web/test/mutants/pb1022_parked_aircraft_terrain_attrition_characterization_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1022_parked_aircraft_terrain_attrition_characterization.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1022_parked_aircraft_terrain_attrition_characterization.mjs node web/test/run.mjs

import { attritionStep, repairStep } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";
import { tickAir } from "../../server/air.mjs";

export const name = "pb1022_parked_aircraft_terrain_attrition_characterization";

const LABEL = "remake characterization; PB-676 C open, not confirmed from the exe";
const ROUNDS = 5;
const DAMAGED = 60; // below max, above the 20 floor: the repair and drain questions are observable

const failures = [];
function armFail(arm, message) { failures.push(arm + ": " + message); }
function must(arm, ok, message) { if (!ok) armFail(arm, message); }

// pb723's probe shape: a synthetic room, one piece, the lookup seam for the terrain name.
function room(pieces, sites) {
  return { round: 1, sites: sites || [], pieces: pieces };
}
function airPiece(strength) {
  return { id: "probe:air", side: "red", kind: "aircraft", domain: "land", x: 10, y: 10, strength: strength };
}
function landPiece(strength) {
  return { id: "probe:land", side: "red", kind: "infantry", domain: "land", x: 10, y: 10, strength: strength };
}
function ownCity() {
  return { id: 62, name: "Probe City", x: 10, y: 10, kind: "city", owner: "red" };
}

// Arm A — parked attrition: the three terrains the DOSBox card named, ROUNDS steps each.
function armA(rules, max) {
  for (const terrain of ["desert", "jungle", "polar"]) {
    const match = room([airPiece(max)]);
    let events = 0;
    const strengths = [];
    for (let round = 1; round <= ROUNDS; round += 1) {
      match.round = round;
      events += attritionStep(match, () => terrain).length;
      strengths.push(Number(match.pieces[0].strength));
    }
    must("A", events === 0,
      `${terrain}: a sitting plane produced ${events} attrition events in ${ROUNDS} rounds - ${LABEL}`);
    must("A", strengths.every((s) => s === max),
      `${terrain}: a sitting plane's strength moved to ${strengths.join(",")} (start ${max}) - ${LABEL}`);
  }
}

// Arm B — the control, damaged and based: plain, own city, repair, tickAir.
function armB(rules, max) {
  // (i) plain: the config carries no rate, so the rate <= 0 guard exits before any drain.
  const plain = room([airPiece(DAMAGED)]);
  let events = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    plain.round = round;
    events += attritionStep(plain, () => "plain").length;
  }
  must("B", events === 0 && Number(plain.pieces[0].strength) === DAMAGED,
    `plain: a sitting damaged plane moved (${events} events, strength ${plain.pieces[0].strength}) - ${LABEL}`);
  // (ii) own city, attrition: the site branch's ownership exemption would spare an OWNER; the
  //      air skip at move.mjs:1050 spares a plane before the branch is even reached.
  const cityA = room([airPiece(DAMAGED)], [ownCity()]);
  events = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    cityA.round = round;
    events += attritionStep(cityA, () => "city").length;
  }
  must("B", events === 0 && Number(cityA.pieces[0].strength) === DAMAGED,
    `own city: a sitting damaged plane moved (${events} events, strength ${cityA.pieces[0].strength}) - ${LABEL}`);
  // (iii) own city, repair: THE DARK SEAM. move.mjs:992 skips the air layer unconditionally,
  //      so a based plane never repairs - the repair pins never mention a plane (census above).
  const cityR = room([airPiece(DAMAGED)], [ownCity()]);
  events = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    cityR.round = round;
    events += repairStep(cityR).length;
  }
  must("B", events === 0 && Number(cityR.pieces[0].strength) === DAMAGED,
    `own city repair: a based damaged plane moved (${events} repair events, strength ${cityR.pieces[0].strength}, start ${DAMAGED}) - the :992 air skip - ${LABEL}`);
  // (iv) tickAir: a starting plane has no inactiveUntil, so it announces nothing and never moves.
  const air = room([airPiece(DAMAGED)]);
  events = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    air.round = round;
    events += tickAir(air).length;
  }
  must("B", events === 0,
    `tickAir: a sitting plane announced ${events} events in ${ROUNDS} rounds - ${LABEL}`);
}

// Arm C — the census verdict, pinned as coded: the layer is the difference, and the machinery
// is live on land. Every expectation computed from the runtime rules, never hardcoded.
function armC(rules, max) {
  const rate = Number((rules.attritionPerRound || {}).desert || 0);
  const floor = Number(rules.attritionFloor || 0) * max;
  const repairRate = Number(rules.repairPerRound || 0);
  // (i) a land unit on desert drains, by the config rate, with the config floor.
  const drain = room([landPiece(max)]);
  let events = 0;
  let expected = max;
  for (let round = 1; round <= ROUNDS; round += 1) {
    drain.round = round;
    events += attritionStep(drain, () => "desert").length;
    expected = Math.max(floor, expected - rate);
  }
  must("C", rate > 0,
    `the config carries no desert attrition rate, so the land arm proves nothing: ${JSON.stringify(rate)} - ${LABEL}`);
  must("C", events === ROUNDS && Number(drain.pieces[0].strength) === expected,
    `desert land: ${events} events / strength ${drain.pieces[0].strength}, expected ${ROUNDS} events / ${expected} (rate ${rate}, floor ${floor}) - ${LABEL}`);
  // (ii) a damaged land unit at an own city repairs, by the config rate (the repair machinery
  //      is live on land - which is exactly what makes the air skip a choice, not a dead step).
  const repair = room([landPiece(DAMAGED)], [ownCity()]);
  events = 0;
  let expectedR = DAMAGED;
  for (let round = 1; round <= ROUNDS; round += 1) {
    repair.round = round;
    events += repairStep(repair).length;
    expectedR = Math.min(max, expectedR + repairRate);
  }
  must("C", repairRate > 0,
    `the config carries no repair rate, so the repair arm proves nothing: ${JSON.stringify(repairRate)} - ${LABEL}`);
  must("C", events === ROUNDS && Number(repair.pieces[0].strength) === expectedR,
    `own city repair (land): ${events} events / strength ${repair.pieces[0].strength}, expected ${ROUNDS} events / ${expectedR} (rate ${repairRate}) - ${LABEL}`);
  // (iii) a land unit at an own city is NOT drained by the site branch: the ownership
  //      exemption (move.mjs:1072) - the same cell that drains an enemy's unit spares the owner.
  const spared = room([landPiece(max)], [ownCity()]);
  events = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    spared.round = round;
    events += attritionStep(spared, () => "city").length;
  }
  must("C", events === 0 && Number(spared.pieces[0].strength) === max,
    `own city (land): the owner was drained (${events} events, strength ${spared.pieces[0].strength}) - ${LABEL}`);
}

export async function run() {
  const rules = combatRules();
  const max = Number(rules.maxStrength);
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error("(boot) combat.maxStrength is not a positive integer: " + JSON.stringify(max));
  }
  armA(rules, max);
  armB(rules, max);
  armC(rules, max);
  if (failures.length) {
    throw new Error(failures.join(" | "));
  }
  const rate = Number((rules.attritionPerRound || {}).desert || 0);
  const repairRate = Number(rules.repairPerRound || 0);
  const report = [
    `A parked on desert/jungle/polar: ${ROUNDS} rounds each, strength unmoved at ${max}, zero attrition events - ${LABEL}`,
    `B control: plain rate 0; own city never reached for a plane; a based damaged plane never repairs (:992); tickAir announces nothing - ${LABEL}`,
    `C the difference is the air layer: land drains (rate ${rate}) and repairs (rate ${repairRate}) on the same steps and config, air never; no based-vs-parked split - ${LABEL}`,
  ];
  for (const line of report) console.log("pb1022 " + line);
  console.log("PB1022_PARKED_AIR_TERRAIN_OK rounds=" + ROUNDS
    + " desertRate=" + rate + " repairRate=" + repairRate + " maxStrength=" + max);
  return report;
}