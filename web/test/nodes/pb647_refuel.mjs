// PB-647: a re-order the reserve cannot fund parks as fuelShort, and standing still on a re-order
// does not buy a reset of the stall clock. Frames, no browser.
//
// What fails if this is removed:
//   the 2023 seed-1 leg on 5bdbde5 (pb644-dx/2023) re-ordered blue:tank:14 toward Leningrad every
//   round r529-r558: paths 3, 8, 10, 11, 12, 13, 25, 26 cells, every order accepted (685/0), the
//   seat's own oil readout at `held` 80 for the whole window, and a tank cell priced 29 by
//   config/game.json (resources.fuel.moveCostByKind). Cheapest possible hop 3 cells = 87 > 80, so
//   no rung the harness could ask for was funded - yet the order was sent, PB-492 replaced the
//   stored path, and the piece only advanced one cell (29, funded out of 80) on the rounds the
//   5-round stall gap left it alone: r515, r532, r549. The leg then closed on a stall that the
//   harness itself had manufactured.
//
// Arms (PM 14065 §4b-d):
//   (a) the measurement: 80 held against the 87 cheapest hop, from the frame's own readout
//   (b) a re-order that cannot fund its cheapest hop comes back park: true / why "fuelShort", is
//       counted separately from a bill-park, and leaves the stall clock's watch pool - while a
//       funded re-order still orders and a FIRST order still spends the reserve
//   (c) a re-order that moves no cell does not reset the stall clock (the clock resets on a cell
//       change, never on an order)
//
// The policy lives in tests/e2e/soak-policy.mjs; the mutant battery
// (web/test/mutants/pb647_refuel_mutants.py) takes each arm away and expects the named line here.

import {
  cheb,
  hopCells,
  MOVE_COST,
  pickOrders,
  reorderBill,
  stallWatches,
  stalledFor,
  STALL_ROUNDS,
} from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb647 unfunded re-order parks, and a re-order does not reset the stall clock";

function frame({ round = 0, pieces = [], sites = [], capitals = [], oil = null, you = "blue" } = {}) {
  return { round, you, pieces, sites, capitals, oil };
}

// [id, side, domain, kind, x, y, transport, pathLength, fighting, strength]
const tank = (id, x, y, pathLen = 0) => [id, "blue", "land", "tank", x, y, false, pathLen, false, 100];
// [id, kind, type, owner, name, x, y] - type 1 is a capital, 5 an oil field
const LENINGRAD = [3, "capital", 1, "red", "Leningrad", 175, 20];
// 2023 at the stall: In 1000, one tank on the field, so fixed = demand - 2 = 856, and held 80.
const OIL_STALLED = { in: 1000, demand: 858, held: 80, out: 858, wells: 5 };
const OIL_FUNDED = { in: 1000, demand: 858, held: 300, out: 858, wells: 5 };

export async function run(ctx) {
  const { fail } = ctx;

  // ---- (a) the measurement, on the fixture that reproduces the leg -------------------------
  const atStall = frame({
    round: 530,
    sites: [LENINGRAD],
    capitals: [[3, "Leningrad", "red"]],
    pieces: [tank("blue:tank:14", 88, 41, 11)],
    oil: OIL_STALLED,
  });
  const piece = atStall.pieces[0];
  const target = { id: 3, name: "Leningrad", x: 175, y: 20 };
  const bill = reorderBill(atStall, piece, target);
  if (!bill) fail("PB-647: the 2023 stall frame has no re-order bill at all (no fuel readout)");
  if (bill.held !== 80) fail("PB-647: the stall frame's reserve is not the leg's 80: " + JSON.stringify(bill));
  if (MOVE_COST("tank") !== 29) fail("PB-647: a tank cell is not 29 in config/game.json: " + MOVE_COST("tank"));
  if (bill.cells !== 3 || bill.cost !== 87) {
    fail("PB-647: the cheapest hop at the stall is not 3 cells / 87: " + JSON.stringify(bill));
  }
  if (!bill.short) fail("PB-647: 80 held against an 87 hop did not read as short: " + JSON.stringify(bill));

  // ---- (b) an unfunded re-order parks as fuelShort, and leaves the stall watch pool ---------
  const rows = pickOrders(atStall, new Map([["blue:tank:14", { key: "88,41", round: 524 }]]));
  const parked = rows.find((row) => row.piece[0] === "blue:tank:14");
  if (!parked) fail("PB-647: the unfunded re-order came back with no row at all");
  if (parked.park !== true) {
    fail("PB-647: a re-order whose cheapest hop is 87 against 80 was sent as an order: " + JSON.stringify({ park: parked.park, again: parked.again }));
  }
  if (parked.why !== "fuelShort") {
    fail("PB-647: the unfunded re-order parked for the wrong reason (" + parked.why + "), so the report cannot count it as fuelShort");
  }
  if (!parked.bill || parked.bill.cost !== 87) {
    fail("PB-647: the parked re-order does not carry the bill it was parked on: " + JSON.stringify(parked.bill));
  }
  const watched = stallWatches(atStall, new Map([["blue:tank:14", { key: "88,41", round: 524 }]]));
  if (watched.some((p) => p[0] === "blue:tank:14")) {
    fail("PB-647: a fuelShort re-order stayed in the stall clock's watch pool");
  }

  // The same piece with a reserve that pays the cheapest hop must still be re-ordered: the gate is
  // the bill for THIS hop, not a standing ban on re-orders.
  const funded = frame({
    round: 530,
    sites: [LENINGRAD],
    capitals: [[3, "Leningrad", "red"]],
    pieces: [tank("blue:tank:14", 88, 41, 11)],
    oil: OIL_FUNDED,
  });
  const fundedRows = pickOrders(funded, new Map([["blue:tank:14", { key: "88,41", round: 524 }]]));
  const fundedRow = fundedRows.find((row) => row.piece[0] === "blue:tank:14");
  if (!fundedRow) fail("PB-647: a funded re-order came back with no row at all");
  if (fundedRow.park === true) {
    fail("PB-647: a re-order the reserve can pay (300 held, 87 hop) was parked: " + JSON.stringify(fundedRow.bill));
  }
  if (fundedRow.again !== true) fail("PB-647: a funded re-order was not marked as a re-order");

  // A FIRST order is not a re-order: held 80 still spends the reserve to put a piece on the board,
  // because the meter pays per cell entered and one cell is 29.
  const firstOrder = frame({
    round: 4,
    sites: [LENINGRAD],
    capitals: [[3, "Leningrad", "red"]],
    pieces: [tank("blue:tank:1", 88, 41, 0)],
    oil: OIL_STALLED,
  });
  const firstRows = pickOrders(firstOrder, new Map());
  const firstRow = firstRows.find((row) => row.piece[0] === "blue:tank:1");
  if (!firstRow) fail("PB-647: a first order at held 80 came back with no row at all");
  if (firstRow.park === true) {
    fail("PB-647: the gate parked a FIRST order, so a short side could never put a piece on the board");
  }

  // ---- (c) a re-order that moves no cell does not reset the stall clock --------------------
  const clock = new Map();
  stalledFor(tank("blue:tank:14", 88, 41, 11), 530, clock);
  const standing = stalledFor(tank("blue:tank:14", 88, 41, 11), 560, clock);
  if (standing !== 30) {
    fail("PB-647: 30 rounds in the same cell read " + standing + " stalled rounds, so an order reset the clock");
  }
  // A re-order is an ORDER, not movement: two consecutive rounds of re-orders on the same cell must
  // read 6 then 7, never 6 then 0. The clock is the piece's, not the round's.
  const warFrame = (round) => frame({ round, sites: [LENINGRAD], capitals: [[3, "Leningrad", "red"]], pieces: [tank("blue:tank:14", 88, 41, 11)], oil: OIL_FUNDED });
  const clockSeen = new Map([["blue:tank:14", { key: "88,41", round: 530 }]]);
  const r536 = pickOrders(warFrame(536), clockSeen).find((row) => row.piece[0] === "blue:tank:14");
  if (!r536 || r536.stalled !== 6) {
    fail("PB-647: a re-order 6 rounds after the last cell change reported " + (r536 && r536.stalled) + " stalled rounds, not 6");
  }
  const r537 = pickOrders(warFrame(537), clockSeen).find((row) => row.piece[0] === "blue:tank:14");
  if (!r537) {
    fail("PB-647: a re-order that moved no cell reset the stall clock: the next round's re-order was not even orderable");
  }
  if (r537.stalled !== 7) {
    fail("PB-647: a re-order that moved no cell reset the stall clock: 7 rounds read " + r537.stalled);
  }
  const moved = stalledFor(tank("blue:tank:14", 89, 41, 3), 537, clock);
  if (moved !== 0) fail("PB-647: a piece that changed cell did not reset the stall clock: " + moved);
  if (!Number.isFinite(STALL_ROUNDS) || STALL_ROUNDS < 1) fail("PB-647: STALL_ROUNDS is not a usable clock");

  // The cheapest hop is the FIRST cell the march can ask for, so the gate prices what the harness
  // can actually send: no rung is cheaper than cheb(from, hop).
  const from = { x: 88, y: 41 };
  const hops = hopCells(from, target);
  const cheapest = Math.min(...hops.map((hop) => cheb(from, hop)));
  if (cheapest !== bill.cells) {
    fail("PB-647: the ladder's cheapest rung (" + cheapest + ") is not the priced hop (" + bill.cells + ")");
  }
}
