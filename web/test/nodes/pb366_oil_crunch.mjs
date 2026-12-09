// Node test: PB-366 — a 1986 side that runs dry feels all three crunch effects, and the log
// says so in words. Manual p.27 ("Economics and Oil"): when the reserve is exhausted, units stop
// moving, planes cannot fly, the cities stop producing income, and messages report the crunch.
//
// Verified against the tree before this file was written: all three effects and the line already
// exist (resources.movementBlocked, resources.spendOil refused at air.mjs's mission bill,
// resources.oilIncome called from economy.pay, log.mjs's `dry` case). What was missing was a pin
// that drives ONE side into the crunch and grades the four together, plus the era control that
// says 1942 never sees any of it. This file is that pin.
//
// What fails if this node is removed:
//   - the income penalty can go back to reading only the reserve (a dry side with In >= Out keeps
//     every city paying) and nothing reds;
//   - movementBlocked can stop consulting the fuel spec's blocksMovement flag;
//   - the air bill can stop refusing on a short reserve, so a plane flies on credit;
//   - the crunch line can lose the resource name or the "units are not moving" clause;
//   - the era flag the purse reads (`oilReadout().uses`) can drift from the era the effect arms
//     grade, so the pin would pass on a flag the page never consults;
//   - the 1942 rewrite (settleOil sets held back to the cap and dry false) can stop happening.

import { openMatch } from "../../server/match.mjs";
import { boardPayload, matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import {
  meterOf, movementBlocked, oilIncome, spendOil, upkeepResources, oilUsesReserve, oilFlow,
  oilReadout, oilSpec,
} from "../../server/resources.mjs";
import { issueOrder, advance } from "../../server/move.mjs";
import { logLines } from "../../server/log.mjs";
import { forSeat } from "../../server/view.mjs";

export const name = "pb366_oil_crunch";

function fail(message) {
  throw new Error(message);
}

// A 1986 board whose blue side owns no oil field and starts with an empty reserve: In 200 against
// an Out of ~1,754, so the first settlement is a genuine deficit and the reserve goes to 0.
// (Holding the reserve at 0 while In still covered Out leaves the side merely empty, never short;
// oilIncome's deficit term is what the manual's income effect rides on.)
function dryRoom(era) {
  const board = boardPayload();
  const match = openMatch(era, matchSites(era, board));
  seedOwners(match);
  match.clock = "running";
  match.round = 1;
  for (const site of match.sites) {
    if (!site) continue;
    if (site.owner === "blue" && Number(site.type) === 5) site.owner = "red";
  }
  const meter = meterOf(match, "blue", "fuel");
  meter.held = 0;
  meter.dry = false;
  if (match.sides.blue) {
    match.sides.blue.fuel = 0;
    match.sides.blue.dry = false;
  }
  return match;
}

function landPiece(match) {
  return match.pieces.find(
    (piece) => piece && piece.side === "blue" && !/air/.test(String(piece.kind || "")) && piece.domain !== "air"
  );
}

// A land cell next to the piece, so the walk is legal terrain and the only reason it can fail is
// the oil block. Water ids (3) and coastline (14) are skipped, as the placement code does, and so
// is any cell another piece already holds (PB-633: 1986 opens on a 66-piece army).
function landStep(board, piece, match) {
  const held = new Set(((match && match.pieces) || []).map((unit) => unit.x + "," + unit.y));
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

// The era split is DERIVED, never assumed: `oilSpec()` is resourceSpec("fuel")
// (config/game.json resources.fuel) and its freeEras is the very list resources.oilUsesReserve
// builds its Set from, while `oilReadout(...).uses` is the field command.mjs's purse guard tests
// (`budget.uses !== false`). Both sides of this arm therefore read the producers the page reads; a
// literal era name here could grade a flag the purse never consults.
const CRUNCH_ERA = "1986";
const EARLY_ERA = "1942";
const freeEras = new Set(((oilSpec() || {}).freeEras || []).map(String));
if (freeEras.size === 0) fail("pb366: the config lists no free era - the control arm has no subject");
if (freeEras.has(CRUNCH_ERA)) {
  fail("pb366: the config lists " + CRUNCH_ERA + " as a free era - the crunch premise moved, re-derive this arm");
}
if (!freeEras.has(EARLY_ERA)) {
  fail("pb366: the config no longer lists " + EARLY_ERA + " as free - this control arm grades the wrong era");
}

export async function run() {
  // ---- 1986: one round of settlement takes the side into the crunch -------------------------
  const short = dryRoom(CRUNCH_ERA);
  const flow = oilFlow(short, "blue");
  if (!oilUsesReserve(CRUNCH_ERA)) fail("pb366: " + CRUNCH_ERA + " should use the reserve");
  const shortReadout = oilReadout(short, "blue");
  if (!shortReadout || shortReadout.uses !== true) {
    fail("pb366: the purse's own budget for " + CRUNCH_ERA + " does not read uses:true ("
      + JSON.stringify(shortReadout && shortReadout.uses) + ")");
  }
  // And the SEAT the page is handed, not just the producer: view.seatStatus assigns
  // `oil: oilReadout(match, side)` into the payload's `seat`, and command.mjs's purse guard tests
  // that field's `uses`.
  const shortSeat = forSeat(short, "blue").seat;
  if (!shortSeat.oil || shortSeat.oil.uses !== true) {
    fail("pb366: the seat payload's oil.uses for " + CRUNCH_ERA + " is not true ("
      + JSON.stringify(shortSeat.oil && shortSeat.oil.uses) + ")");
  }
  if (!shortSeat.foeOil || shortSeat.foeOil.uses !== true) {
    fail("pb366: the seat payload's foeOil.uses for " + CRUNCH_ERA + " is not true");
  }
  if (!(Number(flow.out) > Number(flow.in))) {
    fail("pb366: the fixture is not a deficit (out " + flow.out + " vs in " + flow.in + ")");
  }
  let events = [];
  for (let round = 0; round < 5; round += 1) {
    events = events.concat(upkeepResources(short));
    const meter = meterOf(short, "blue", "fuel");
    if (meter.dry === true) break;
  }
  const meter = meterOf(short, "blue", "fuel");
  if (meter.held !== 0) fail("pb366: the reserve did not empty, held " + meter.held);
  if (meter.dry !== true) fail("pb366: the side never went dry");
  const dryEvent = events.find((event) => event && event.type === "dry" && event.side === "blue");
  if (!dryEvent) fail("pb366: no dry event was emitted for the short side");

  // 1. units stop moving
  const blocked = movementBlocked(short, "blue");
  if (blocked !== "fuel") fail("pb366: movementBlocked should name fuel, got " + JSON.stringify(blocked));
  const walker = landPiece(short);
  if (!walker) fail("pb366: the 1986 board has no blue land piece to walk");
  const step = landStep(boardPayload(), walker, short);
  if (!step) fail("pb366: no land cell next to the blue walker");
  const from = { x: walker.x, y: walker.y };
  const order = issueOrder(short, "blue", walker.id, step.x, step.y);
  if (!order || order.ok !== true) {
    fail("pb366: the dry side's order was refused before movement (" + JSON.stringify(order) + ")");
  }
  const moved = advance(short);
  if (walker.x !== from.x || walker.y !== from.y) {
    fail("pb366: a dry side's land piece moved from " + JSON.stringify(from) + " to " + walker.x + "," + walker.y);
  }
  if (moved.some((event) => event && event.type === "move" && event.side === "blue")) {
    fail("pb366: a dry side's piece produced a move event");
  }

  // 2. planes cannot fly — the mission bill refuses instead of going on credit
  const bill = spendOil(short, "blue", 20);
  if (bill.ok !== false) fail("pb366: a dry side paid an air mission bill: " + JSON.stringify(bill));

  // 3. the cities stop producing income — the unpaid share comes off the city count
  const shortPay = oilIncome(short, "blue", 20);
  if (!(shortPay.cities < 20)) {
    fail("pb366: a short side still paid all 20 cities: " + JSON.stringify(shortPay));
  }
  if (!(shortPay.penalty > 0)) fail("pb366: no income penalty was reported on a short side");

  // 4. the log names the crunch
  const lines = logLines(short, "blue", [{ type: "dry", side: "blue", kind: "fuel" }]);
  const words = lines.filter((line) => /out of fuel: units are not moving/.test(line.text));
  if (words.length !== 1) {
    fail("pb366: expected one crunch line, got " + JSON.stringify(lines.map((line) => line.text)));
  }

  // ---- 1942: the same fixture shows none of it ---------------------------------------------
  const early = dryRoom(EARLY_ERA);
  if (oilUsesReserve(EARLY_ERA)) fail("pb366: " + EARLY_ERA + " should not use the reserve");
  const earlyReadout = oilReadout(early, "blue");
  if (!earlyReadout || earlyReadout.uses !== false) {
    fail("pb366: the purse's own budget for " + EARLY_ERA + " should read uses:false ("
      + JSON.stringify(earlyReadout && earlyReadout.uses) + ")");
  }
  const earlySeat = forSeat(early, "blue").seat;
  if (!earlySeat.oil || earlySeat.oil.uses !== false || !earlySeat.foeOil || earlySeat.foeOil.uses !== false) {
    fail("pb366: a " + EARLY_ERA + " seat payload should read oil.uses:false both sides ("
      + JSON.stringify([earlySeat.oil && earlySeat.oil.uses, earlySeat.foeOil && earlySeat.foeOil.uses]) + ")");
  }
  // 1942 is a deficit by construction too, but the original rewrites the reserve to the cap every
  // round, so the side is never short. Rounds of settlement must leave it full and dry=false.
  const earlyEvents = [];
  for (let round = 0; round < 3; round += 1) earlyEvents.push(...upkeepResources(early));
  const earlyMeter = meterOf(early, "blue", "fuel");
  if (earlyMeter.dry === true) fail("pb366: a 1942 side went dry");
  if (!(Number(earlyMeter.held) > 0)) fail("pb366: 1942's reserve was not rewritten, held " + earlyMeter.held);
  if (movementBlocked(early, "blue") !== null) fail("pb366: a 1942 side was blocked from moving");
  const earlyWalker = landPiece(early);
  const earlyStep = landStep(boardPayload(), earlyWalker);
  if (!earlyStep) fail("pb366: no land cell next to the 1942 walker");
  const earlyFrom = { x: earlyWalker.x, y: earlyWalker.y };
  const earlyOrder = issueOrder(early, "blue", earlyWalker.id, earlyStep.x, earlyStep.y);
  if (!earlyOrder || earlyOrder.ok !== true) {
    fail("pb366: the 1942 order was refused (" + JSON.stringify(earlyOrder) + ")");
  }
  // PB-670: the order write zeroes a land piece's meter, so its first pass is the fill and the
  // second carries the step. Faithful, not a workaround: one port round is one original pass.
  for (let pass = 0; pass < 4 && earlyWalker.x === earlyFrom.x && earlyWalker.y === earlyFrom.y; pass += 1) {
    advance(early);
    upkeepResources(early);
  }
  if (earlyWalker.x === earlyFrom.x && earlyWalker.y === earlyFrom.y) {
    fail("pb366: a 1942 piece did not walk");
  }
  const earlyPay = oilIncome(early, "blue", 20);
  if (earlyPay.penalty !== 0 || earlyPay.cities !== 20) {
    fail("pb366: a 1942 side lost income: " + JSON.stringify(earlyPay));
  }
  if (earlyEvents.some((event) => event && event.type === "dry")) {
    fail("pb366: 1942 emitted a dry event");
  }
}
