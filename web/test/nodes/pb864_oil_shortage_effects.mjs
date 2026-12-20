// Node pin: PB-864 - the oil SHORTAGE EFFECTS on ground the existing oil pins leave open.
//
// Sources: Manual p.27 ("Economics and Oil": a shortage stops units moving, grounds planes and
// stops cities producing income) and ECONOMY_AUDIT row 20 (a PM desk artifact, PB-362; the
// DECODED text is quoted on the PB-864 card): "shortage removes paying cities in proportion to
// the deficit (lost = deficit x cities / demand, x1.5 in ????); land pieces that cannot pay get
// no movement budget; air grounding not visible in that function (UNVERIFIED)."
//
// Verified against the product FIRST (verify-first): every figure below was probed off the
// running settlement (warMatch 1986 -> upkeepResources -> settleOil/billPieceMeters in
// resources.mjs, sendMission in air.mjs) before being written as an assertion, and every rate is
// read through config or the module under test - no literal repeats a number the spec owns.
//
// What the existing pins already hold, and what this one adds (the verify-first survey):
//   * pb366_oil_crunch: the crunch trio at PEACE - income DIRECTION, the spendOil-layer refusal,
//     the dry log line, the 1942 control. Its "units stop moving" arm drives ONE advance with no
//     settle between order and walk: the order write zeroes the meter, so its stop is the meter-0
//     gate, not the oil bill - a fuelled side stops the same way. pb670 grades the wartime METER.
//   * pb479_concealed_oil_scale: the ???? 3/2 scale, its config key and the clamp - product vs
//     product, never an independent recompute of the base cut.
//   * pb670_meter: the wartime meter mechanism (bit 0, no fill, kinds 5-9 never flag, reset, step
//     gate, landcap) at the meter level, per piece - not the walked outcome, and no battery row
//     stops a hull while short.
//   * pb861_oil_reserve (branch pb861-oil-reserve-guard): the LEDGER, the seat wire, the free-era
//     reset, the UNVERIFIED floor.
//   * pb806_tail_air: the air refusal on the BOT tail. pb812/t033: the free-era control.
// PB-864 grades what nothing else grades: the BASE income cut recomputed independently, the
// metered-era covered branch, the WAR end-to-end movement split (land rooted vs hull walking on
// one dry side), and the player's mission door.
//
// Arms (the letter is the mutant battery's contract):
//   (a) the shortage income cut: lost = floor(deficit x cities / lastOut) recomputed
//       INDEPENDENTLY from the observed flow and the config's own scale table (row 20; Manual
//       p.27), for five city counts on a war-short 1986 side; and the metered-era covered side
//       pays all with penalty 0 - the `!short` branch, distinct from the free-era early return
//       pb366 grades. [M-1 bites]
//   (b) land grounding at war: on a dry side at war, an ordered land piece is flagged (bit 0),
//       takes no fill, stays rooted and KEEPS its order through the pass (row 20: "land pieces
//       that cannot pay get no movement budget"; Manual p.27: "units to stop moving"). [M-2 bites]
//   (c) hulls keep moving: the same dry side's ordered hull pays the 5, is never flagged, fills
//       and walks its whole lane-routed path (Manual p.27 "ships use none" is contradicted by
//       the running code and the code wins - config _shipNote, 7668; shipKinds is empty on
//       purpose). [M-3 bites]
//   (d) UNVERIFIED: the air mission door. The player's sendMission refuses a dry side with the
//       mission-cost error and the plane stays (Manual p.27 "planes can't fly"; the 20 charge is
//       settled: ECONOMY.md step 4, 4839 calls 0d7e(0x14)). Row 20 marks the grounding DECISION
//       POINT unverified - it is not visible in FUN_15f4_0664 - and pb806 calls the refusal
//       return "a port gate the exe does not have, said here rather than smoothed". The observed
//       port behaviour is pinned; the original's decision point stays UNVERIFIED. [M-4 bites]
//
// UNVERIFIED carried, not re-graded: the non-shortage floor (reserveFloor 40) - asserted and
// marked by pb861 arm (d); this node does not re-assert it (PB-861 carry-forward).
//
// What fails if this node is removed:
//   - oilIncome's base cut can stop reading the deficit (a short side keeps every city paying)
//     and only pb479's deficit requirement notices, indirectly and without naming the formula;
//   - the metered-era covered branch can drift from full pay and nothing reds (pb366's full-pay
//     check is the 1942 free-era early return, a different branch);
//   - billPieceMeters's war dry gate can stop rooting an ordered land piece end to end (pb670's
//     battery reds the METER pin, not the walked outcome);
//   - the kinds 5-9 exemption can close and hulls can stop while short - no battery row bites it;
//   - air.mjs's mission-door oil gate can be dropped (a plane flies on credit) and only pb366's
//     spendOil layer and pb806's bot tail would notice, not the player door.
import { boardPayload, matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { warMatch } from "../wartime.mjs";
import { meterOf, movementBlocked, oilFlow, oilIncome, oilSpec, upkeepResources } from "../../server/resources.mjs";
import { issueOrder, advance } from "../../server/move.mjs";
import { kindCodeOf, kindAllowance } from "../../server/rules.mjs";
import { sendMission, AIRSTRIP_KINDS } from "../../server/air.mjs";

export const name = "pb864_oil_shortage_effects";

const ERA = "1986";
const spec = oilSpec();

function fail(message) {
  throw new Error(message);
}

function must(cond, message) {
  if (!cond) fail(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// The rates are the spec's, never literals here (AC1). A retune that moves them moves the fixture
// with it; a retune that removes one reds the pin by name instead of silently changing meaning.
if (!spec) fail("PB-864: no fuel spec in config - the guard has no rates to read");
const cap = Number(spec.meterCap);
if (!Number.isFinite(cap) || cap <= 0) fail("PB-864: config resources.fuel.meterCap is not a positive number");
const missionOil = Number(spec.airMission);
if (!Number.isFinite(missionOil) || missionOil <= 0) {
  fail("PB-864: config resources.fuel.airMission is not a positive number");
}
const oilFieldType = Number(spec.oilFieldType);
if (!Number.isFinite(oilFieldType)) fail("PB-864: config resources.fuel.oilFieldType is not a number");

// pb366's dryRoom shape, but at WAR: the grounding is a wartime rule (billPieceMeters flags only
// when atWar), and pb366's peace fixture cannot grade it. Blue's oil fields go to red so In is
// the minimum well and the first settlement is a genuine deficit (pb366's premise and comment).
function shortageRoom(held) {
  const board = boardPayload();
  const match = warMatch(ERA, matchSites(ERA, board));
  seedOwners(match);
  match.clock = "running";
  match.round = 1;
  for (const site of match.sites) {
    if (!site) continue;
    if (site.owner === "blue" && Number(site.type) === oilFieldType) site.owner = "red";
  }
  // seat.fuel/seat.dry are the copy of record for fuel: meterOf re-syncs from them, so a write
  // that skips them is reverted on the next read (pb861 arm (d) writes both, same reason).
  const meter = meterOf(match, "blue", "fuel");
  meter.held = held;
  meter.dry = false;
  const seat = match.sides.blue;
  seat.fuel = held;
  seat.dry = false;
  return { match, board };
}

// A land cell next to the piece, so the walk is legal terrain and the only reason it can fail is
// the oil block (pb366's landStep: water ids and the coastline skipped, as placement skips them).
function landStep(board, piece, match) {
  const held = new Set(match.pieces.filter(Boolean).map((unit) => unit.x + "," + unit.y));
  for (let r = 1; r <= 3; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = ((piece.x + dx) % CELL_W + CELL_W) % CELL_W;
        const y = piece.y + dy;
        if (y < 0 || y >= board.height) continue;
        if (held.has(x + "," + y)) continue;
        const id = board.cells[y * CELL_W + x];
        if (typeof id === "number" && id > 2 && id !== 3 && id !== 14) return { x, y };
      }
    }
  }
  return null;
}

export async function run() {
  // ---- the fixture: a 1986 side at war, stripped of oil fields, driven into the crunch --------
  const { match, board } = shortageRoom(0);
  for (let round = 0; round < 5; round += 1) {
    upkeepResources(match);
    if (meterOf(match, "blue", "fuel").dry === true) break;
  }
  const meter = meterOf(match, "blue", "fuel");
  eq(meter.held, 0, "(a) the fixture: the short side's reserve empties");
  eq(meter.dry, true, "(a) the fixture: the side goes dry");
  eq(movementBlocked(match, "blue"), "fuel", "(b) the fixture: movement is blocked by fuel");

  // ---- (a) the shortage income cut, recomputed independently ----------------------------------
  {
    // Row 20: "lost = deficit x cities / demand" (the ???? x1.5 is pb479's, not this arm's). The
    // recompute reads the observed flow and the config's own scale table - no literal count,
    // deficit or divisor may appear here (AC1: rates from config, never a literal).
    const flow = oilFlow(match, "blue");
    const out = Number(flow.out);
    const lastOut = Number(meter.lastOut) > 0 ? Number(meter.lastOut) : out;
    const deficit = out - (Number(meter.held) + Number(flow.in));
    must(deficit > 0, `(a) the fixture must be short: deficit ${deficit}`, fail);
    const scaleRaw = (spec.incomePenaltyEraScale || {})[ERA];
    const scale = Number.isFinite(Number(scaleRaw)) ? Number(scaleRaw) : 1;
    for (const count of [1, 7, 20, 35, 100]) {
      let lost = Math.floor((deficit * count) / lastOut);
      if (scale !== 1) lost = Math.floor(lost * scale);
      if (lost > count) lost = count;
      const expected = { cities: Math.max(0, count - lost), penalty: deficit / out };
      const actual = oilIncome(match, "blue", count);
      eq(actual.cities, expected.cities,
        `(a) oilIncome(${count}) on the short side: the unpaid share comes off the city count `
        + `(deficit ${deficit}, lastOut ${lastOut}, scale ${scale})`);
      must(Math.abs(actual.penalty - expected.penalty) < 1e-9,
        `(a) oilIncome(${count}): penalty ${actual.penalty} != deficit/out ${expected.penalty}`, fail);
    }
  }
  {
    // The metered era's COVERED branch: a 1986 side whose reserve plus this round's production
    // covers the bill pays all and reports penalty 0. This is the `!short` return inside the
    // metered formula - a different branch from the free-era early return pb366's 1942 arm
    // grades. Read BEFORE a settlement: a settlement pays this round's bill out of the reserve
    // and leaves a residual that the NEXT round's short test reads, so a side that merely paid
    // its bill is not the covered state this branch pins. The seed is the spec's own setup
    // reserve (AC1); the premise (held + In >= Out) is asserted, not assumed.
    const covered = shortageRoom(Number(spec.reserve));
    const cflow = oilFlow(covered.match, "blue");
    const cheld = Number(meterOf(covered.match, "blue", "fuel").held);
    must(cheld + Number(cflow.in) >= Number(cflow.out),
      `(a) the covered fixture must cover the bill: held ${cheld} + In ${cflow.in} vs Out ${cflow.out}`, fail);
    const fullPay = oilIncome(covered.match, "blue", 20);
    eq(fullPay.cities, 20, "(a) the covered metered-era side pays every city");
    eq(fullPay.penalty, 0, "(a) the covered metered-era side reports no penalty");
  }

  // ---- order a land piece AND a hull, then ONE settlement bills both ---------------------------
  const walker = match.pieces.find((p) => p && p.side === "blue" && p.domain === "land");
  must(Boolean(walker), "(b) the 1986 board has no blue land piece to walk", fail);
  const step = landStep(board, walker, match);
  must(Boolean(step), "(b) no land cell next to the blue walker", fail);
  const from = { x: walker.x, y: walker.y };
  const order = issueOrder(match, "blue", walker.id, step.x, step.y);
  must(order && order.ok === true, `(b) the dry side's order was refused: ${JSON.stringify(order)}`, fail);

  const ship = match.pieces.find((p) => p && p.side === "blue" && p.domain === "sea");
  must(Boolean(ship), "(c) the 1986 board has no blue hull to walk", fail);
  const shipAllow = kindAllowance(kindCodeOf(ship));
  const shipMeter0 = Number(ship.meter); // the unordered reset left the allowance on the hull
  const sailed = issueOrder(match, "blue", ship.id, ship.x + 4, ship.y);
  must(sailed && sailed.ok === true, `(c) the hull's order was refused: ${JSON.stringify(sailed)}`, fail);
  const shipPath = Array.isArray(ship.path) ? ship.path.slice() : [];
  must(shipPath.length >= 2, `(c) the lane router gave the hull ${shipPath.length} steps`, fail);

  // The settlement that bills the ordered pieces: PB-670 runs the ordered-piece bill per settle.
  upkeepResources(match);

  // (b) the land half of the bill: the wallet is empty on arrival, so the dry gate sets bit 0 and
  // skips the fill (15f4:4803-4809).
  eq(walker.meterDry, true, "(b) the ordered land piece on a dry war side is flagged (bit 0)");
  eq(Number(walker.meter), 0, "(b) the dry land piece takes no fill");
  // (c) the hull half: kinds 5-9 pay the 5 and never flag (no 4803 allowance charge), so the hull
  // fills by its allowance to the cap even on an empty wallet (15f4:4798).
  eq(ship.meterDry, false, "(c) a hull is never flagged, even on an empty wallet");
  eq(Number(ship.meter), Math.min(cap, shipMeter0 + shipAllow),
    "(c) the hull fills by its allowance to the cap");

  // ---- ONE pass walks both ---------------------------------------------------------------------
  const moved = advance(match);
  const moveEvents = (moved || []).filter((event) => event && event.type === "move");
  // (b) rooted, order kept, no move event.
  must(walker.x === from.x && walker.y === from.y,
    `(b) the dry side's land piece moved from ${from.x},${from.y} to ${walker.x},${walker.y}`, fail);
  must(Array.isArray(walker.path) && walker.path.length > 0,
    "(b) the rooted piece lost its order", fail);
  must(!moveEvents.some((event) => event.pieceId === walker.id),
    "(b) the rooted piece produced a move event", fail);
  // (c) the hull walks its whole path: the fill bought the allowance, the pass spends it.
  const last = shipPath[shipPath.length - 1];
  must(ship.x === last.x && ship.y === last.y,
    `(c) the hull stopped at ${ship.x},${ship.y} instead of its path end ${last.x},${last.y}`, fail);
  eq(Array.isArray(ship.path) ? ship.path.length : -1, 0, "(c) the hull's path is walked down to the end");
  must(moveEvents.some((event) => event.pieceId === ship.id), "(c) the hull produced no move event", fail);

  // ---- (d) UNVERIFIED: the player's mission door refuses the dry side --------------------------
  {
    const strip = match.sites.find(
      (site) => site && site.owner === "blue" && AIRSTRIP_KINDS.has(String(site.kind)));
    must(Boolean(strip), "(d) the board has no blue strip for the fixture plane", fail);
    const plane = {
      id: "blue:plane:pb864", side: "blue", domain: "air", kind: "aircraft",
      x: strip.x, y: strip.y, path: [], pace: 1, facing: null, fighting: null,
      shots: 0, strength: 100, maxStrength: 100, inactiveUntil: 0,
    };
    match.pieces.push(plane);
    const res = sendMission(match, "blue", plane.id, "strike", { x: strip.x + 3, y: strip.y + 3 });
    const expected = `Not enough oil to fly a mission: ${missionOil} needed, 0 in reserve.`;
    must(res && res.error === expected,
      `(d) UNVERIFIED: the mission door returned ${JSON.stringify(res)}, expected the oil refusal `
      + `${JSON.stringify(expected)}`, fail);
    eq(plane.inactiveUntil, 0, "(d) the refused plane was never launched");
    must(plane.x === strip.x && plane.y === strip.y, "(d) the refused plane moved anyway", fail);
  }

  console.log("pb864 arms ok: independent income cut + covered branch, war grounding, hull contrast, UNVERIFIED air door");
}