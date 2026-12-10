// PB-714 arm — the lake cell's step PRICE, where PB-615's route pin and PB-696's table meet.
//
// Two tables price the same cell and they disagree at lake only:
//   DS:0x011C[3] = 0   the walker's PATH byte: may this ground be ROUTED through (PB-615's pin; a
//                      class 3/4 route summing to 100 is refused, FUN_16ee_0728)
//   DS:0x1976[3] = 0x14 = 20   the STEP PRICE: what the movement pass debits from 0x6FE, read off
//                      the painted byte at piece+0x836 (FUN_15f4_0002 4517-4519; measured vector at
//                      file 0x34226 `14 14 14 14 14 14 14 14 14 1e 28 14 3c 32 32 00`, PB-696)
// Lake is terrain id 3 and class 3, so the WATER test calls it land (pb615: the walker crosses it
// and never becomes cargo) while the price table charges it open-water 20. pb696 already pins the
// measured 0x1976 vector and its charge-site arms stand on desert (path 3 -> price 20) and the
// painted facility, so a port that billed routing bytes is caught there too - both mutants below red
// pb696 as well. What no pin joined is the LAKE as the one cell where the two tables are both
// defensible readings: pb615 records that the walker may ROUTE through it and prices the step not at
// all, and pb615 stays GREEN under both mutants below (measured, rc 0). So the lake's price, and the
// gate that price puts on a piece standing on it (19 stuck / 20 leaves), gets a pin beside the
// route pin that cannot see it.
//
// WHAT THIS ARM GRADES (each failure names its token)
//   PB714-table   stepCostFor(3) === 20 and pathCostFor(3) === 0 on the same cell: routing != pricing,
//                 and the lake is priced as open water (== stepCostFor(0)), not as free ground.
//   PB714-debit   the crossing at (77,41)->(78,41)->(79,41) with a meter above the foot allowance:
//                 the step INTO the lake is debited the plain 20 it left, and the step OFF the lake
//                 is debited 20 by the lake itself (move.mjs charges terrainAt(piece.x, piece.y)
//                 before the step). A path-byte charge would show 1.
//   PB714-gate    the price GATES the walk, and it gates it at exactly 20: a piece standing ON the
//                 lake with 19 points does not leave (a price-1 port moves it), and 20 points buys
//                 the step and leaves 0.
//
// Mutants that must red this file: web/test/mutants/pb714_lake_price_mutants.py
import { boardPayload, CELL_W, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, advance } from "../../server/move.mjs";
import { pathCostFor, stepCostFor } from "../../server/rules.mjs";
import { pieceMeterOf } from "../../server/resources.mjs";

export const name = "pb714_lake_price";

const WEST = { x: 77, y: 41 };
const LAKE = { x: 78, y: 41 };
const EAST = { x: 79, y: 41 };

const must = (ok, message) => {
  if (!ok) throw new Error("pb714: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb714: " + message + ": " + a + " !== " + b);
};

function cell(x, y) {
  return boardPayload().cells[y * CELL_W + (x % CELL_W)];
}

function match1986(seed) {
  return openMatch("1986", [], { seed });
}

function walker(match, x, y, meter, path = []) {
  const unit = match.pieces.find((entry) => entry.side === "blue" && entry.domain === "land");
  must(unit, "1986 has no blue land piece");
  unit.kind = "infantry";
  unit.x = x;
  unit.y = y;
  unit.path = path;
  unit.credit = 0;
  unit.meter = meter;
  unit.transport = false;
  return unit;
}

export async function run() {
  // ---- PB714-table: the two bytes on the same cell -------------------------------------------
  eq(TERRAIN.indexOf("lake"), 3, "PB714-table: lake is terrain id 3");
  eq(cell(LAKE.x, LAKE.y), 3, "PB714-table: (78,41) is painted lake");
  eq(pathCostFor(3), 0, "PB714-table: DS:0x011C[3] is 0 - the walker may route through a lake");
  eq(stepCostFor(3), 20, "PB714-table: DS:0x1976[3] is 0x14 = 20 - a lake step is priced open water");
  eq(stepCostFor(3), stepCostFor(0), "PB714-table: lake prices the same as ocean, so the water " +
    "class test (class 3 = land to the walker) does not make it free ground");
  must(stepCostFor(3) !== pathCostFor(3), "PB714-table: routing byte and step price must differ at " +
    "lake - if they do not, this arm has lost the cell it was built for");

  // ---- PB714-debit: what the two steps of the crossing actually cost --------------------------
  // Meter 80 is above the infantry allowance, so the round fill cannot mask a debit, and the
  // land kind takes one step a pass (the kind < 5 arm at 15f4:4581), so the crossing is two passes.
  const cross = match1986(615615);
  const unit = walker(cross, WEST.x, WEST.y, 80);
  const ordered = issueOrder(cross, "blue", unit.id, EAST.x, EAST.y);
  must(ordered.ok, "PB714-debit: a land order across the lake must be accepted: " +
    JSON.stringify(ordered));
  must(ordered.path.some((step) => step.x === LAKE.x && step.y === LAKE.y),
    "PB714-debit: the ordered line must pass through the lake cell: " + JSON.stringify(ordered.path));

  const seen = [];
  for (let i = 0; i < 3 && unit.path.length > 0; i++) {
    cross.round += 1;
    const from = { x: unit.x, y: unit.y, meter: pieceMeterOf(unit) };
    advance(cross);
    seen.push({ from, x: unit.x, y: unit.y, meter: pieceMeterOf(unit), transport: unit.transport === true });
  }

  const enter = seen.find((step) => step.x === LAKE.x && step.y === LAKE.y);
  must(enter, "PB714-debit: the unit never stood on the lake cell: " + JSON.stringify(seen));
  eq(enter.transport, false, "PB714-debit: it did not become cargo on the lake - class 3 is land");
  eq([unit.x, unit.y], [EAST.x, EAST.y], "PB714-debit: and it walked off the far side");
  eq(enter.from.meter - enter.meter, 20, "PB714-debit: the step ONTO the lake is priced by the " +
    "plain it left (20); meter " + enter.from.meter + " -> " + enter.meter);

  const leave = seen.find((step) => step.from.x === LAKE.x && step.from.y === LAKE.y);
  must(leave, "PB714-debit: the unit never stepped off the lake: " + JSON.stringify(seen));
  const lakeDebit = leave.from.meter - leave.meter;
  eq(lakeDebit, 20, "PB714-debit: the step OFF the lake is priced by the lake cell (20), not by its " +
    "path byte (0, which every reader floors to 1); meter " + leave.from.meter + " -> " + leave.meter);

  // ---- PB714-gate: the price gates the walk, and it gates at exactly 20 -----------------------
  // 19 vs 20 is the boundary pair: an integer price that lets 19 through is 19 or less, and one
  // that refuses 20 is 21 or more. Only 20 passes both, and a path-byte port (floor 1) fails the
  // first half by walking a 19-point piece off the lake.
  const pinnedMatch = match1986(714014);
  const pinned = walker(pinnedMatch, LAKE.x, LAKE.y, 19, [{ x: EAST.x, y: EAST.y }]);
  pinnedMatch.round += 1;
  advance(pinnedMatch);
  eq([pinned.x, pinned.y], [LAKE.x, LAKE.y], "PB714-gate: a 19-point piece standing on the lake " +
    "must NOT leave it (the lake sells a step at 20); it stood at " + pinned.x + "," + pinned.y);

  const paidMatch = match1986(714014);
  const paid = walker(paidMatch, LAKE.x, LAKE.y, 20, [{ x: EAST.x, y: EAST.y }]);
  paidMatch.round += 1;
  advance(paidMatch);
  eq([paid.x, paid.y], [EAST.x, EAST.y], "PB714-gate: 20 points buys the lake step; it stood at " +
    paid.x + "," + paid.y);
  eq(pieceMeterOf(paid), 0, "PB714-gate: and the step debits exactly 20, leaving 0 (got " +
    pieceMeterOf(paid) + ")");

  console.log("pb714 lake: path byte " + pathCostFor(3) + ", step price " + stepCostFor(3) +
    "; crossing meters " + JSON.stringify(seen.map((step) => step.from.meter + "->" + step.meter)) +
    "; gate 19 stuck / 20 leaves with " + pieceMeterOf(paid) + " left");
}
