// pb480_lake_pace — a lake cell is ordinary ground for the walker (PB-480).
//
// The exe: FUN_16ee_0728 :5425-5570 (mode 5) has no class ceiling and no embark/cargo field, the
// cell is counted in 0xe7fb (class > 2 = land), never in 0xe7fa (class <= 2 = water), and the route
// byte at DS:0x011C is 0 for class 3 -
// the same as plain. So a tank walks a lake at one beat and is never cargo. The port charged it
// two beats because config.terrain.crawlPace.transport listed "lake" (a port decision wearing a
// measured tag; the measured transport legs only ever ran on ocean). PB-480 drops that entry.
//
// What fails if this is removed:
//   - "lake" creeps back into crawlPace.transport                     -> a lake cell costs 2 beats
//     again and every inland lake slows a crossing by a round
//   - a per-terrain beat row for lake is added under crawlPace.beats  -> same 2-beat regression
//     through a different door
//   - move.mjs isWater widens to class 3                              -> a tank on a lake becomes
//     cargo and cannot fight, though the exe's walker never embarks anything
//   - ocean loses its transport pace                                  -> sea crossings stop being
//     slower, the one measured transport leg
//
// The map cell is read from the real board, so the pin is anchored to (78,41) and not to a
// synthetic id. The synthetic ids below are board.TERRAIN classes, not a copy of the code.

import { CELL_W, boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder, walkLine } from "../../server/move.mjs";
import { landPace } from "../../server/rules.mjs";

export const name = "pb480_lake_pace";

const LAKE = { x: 78, y: 41 }; // the one-cell landlocked lake (PB-476)

function piece(id, side, x, y, kind = "tank") {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, meter: 80,
  };
}

// Depth-first: `yield` expression form so the sink is one object keyed by cell. `advance` returns
// events; every call is one running round.
function roundsUntil(match, unit, limit = 8) {
  for (let i = 0; i < limit; i += 1) {
    advance(match);
    if (unit.path.length === 0) return i + 1;
  }
  return null;
}

export async function run(ctx) {
  const { fail } = ctx;
  const board = boardPayload();
  if (!Array.isArray(board.cells)) fail("pb480: (a) the map extract is missing, so (78,41) cannot be read");
  const cellAt = (x, y) => Number(board.cells[y * CELL_W + ((x % CELL_W) + CELL_W) % CELL_W]);

  // ---- (a) the anchor cell is the class-3 lake, and class 3 is plain pace --------------------
  if (cellAt(LAKE.x, LAKE.y) !== 3) {
    fail(`pb480: (a) (78,41) is terrain ${cellAt(LAKE.x, LAKE.y)}, not class 3 lake`);
  }
  if (landPace(3) !== 1) fail(`pb480: (a) landPace(3) is ${landPace(3)}, not the plain 1 beat`);
  if (landPace(8) !== 1) fail(`pb480: (a) plain pace moved to ${landPace(8)}`);

  // ---- (b) the lake never made the tank cargo - the parked half runs first (PB-1057) ----------
  // ORDER IS LOAD-BEARING: ctx.fail throws on the first failure, and the battery's M-3 (widened
  // isWater in syncTransport) stamps a cargo tank mid-crossing, which also changes the crossing's
  // round count - arm (a)'s rounds check below would fire first and (b)'s own label would never
  // render (measured at base: the row scored "red without the arm", #20176 / PM #20242). The
  // parked-tank flag check is (b)'s teeth for M-3, so it runs before the crossing block. What the
  // pin grades is unchanged: same assertions, same messages; the clean tree runs all of them.
  // A tank that STOPS on the lake is still not cargo - the flag follows the cell, so this is the
  // arm that a widened isWater would break even if the pace were right.
  const stopMatch = openMatch("1986", []);
  stopMatch.clock = "running";
  const stopper = piece("blue:stopper", "blue", LAKE.x - 1, LAKE.y);
  stopMatch.pieces = [stopper];
  const stopOrder = issueOrder(stopMatch, "blue", stopper.id, LAKE.x, LAKE.y);
  if (stopOrder.error) fail("pb480: (b) a one-cell order onto the lake was refused: " + stopOrder.error);
  const stopRounds = roundsUntil(stopMatch, stopper);
  if (stopRounds !== 1) fail(`pb480: (b) a one-cell lake step took ${stopRounds} rounds, not 1`);
  if (stopper.x !== LAKE.x || stopper.y !== LAKE.y) {
    fail(`pb480: (b) the stopper is at (${stopper.x},${stopper.y}), not on the lake`);
  }
  if (stopper.transport === true) fail("pb480: (b) a tank standing on the lake is flagged as a transport");

  // ---- (a) a tank crosses (78,41) at plain pace, one round for two cells ---------------------
  // A tank carries 2 credit a round (manual p.9/p.21). Plain lake ground costs 1 a cell, so the
  // three-cell order (77,41) -> (80,41) finishes in 2 rounds; the shipped 2-beat lake made it 3.
  const match = openMatch("1986", []);
  match.clock = "running";
  const tank = piece("blue:tank", "blue", LAKE.x - 1, LAKE.y);
  match.pieces = [tank];
  const order = issueOrder(match, "blue", tank.id, LAKE.x + 2, LAKE.y);
  if (order.error) fail("pb480: (a) the tank was refused a plain-ground order over the lake: " + order.error);
  if (tank.path.length === 0) fail("pb480: (a) the order produced no path");
  if (Number(tank.path[0].pace) !== 1) {
    fail(`pb480: (a) the first step onto the lake is pace ${tank.path[0].pace}, not 1`);
  }
  const lakeStep = tank.path.find((step) => step.x === LAKE.x && step.y === LAKE.y);
  if (!lakeStep) fail("pb480: (a) the order's path does not cross (78,41): " + JSON.stringify(tank.path));
  if (Number(lakeStep.pace) !== 1) fail(`pb480: (a) the lake step is pace ${lakeStep.pace}, not 1`);

  const rounds = roundsUntil(match, tank);
  // PB-670: a land kind takes one step per pass whatever its meter holds, so three cells are three
  // passes. Before the meter this read 2 (the cellsPerRound stand-in).
  if (rounds !== 3) {
    fail(`pb480: (a) a tank took ${rounds} rounds to cover 3 plain-pace cells (one step a pass), not 3`);
  }
  if (tank.x !== LAKE.x + 2 || tank.y !== LAKE.y) {
    fail(`pb480: (a) the tank stopped at (${tank.x},${tank.y}), not (${LAKE.x + 2},${LAKE.y})`);
  }
  // ---- (b) the crossed half: the tank ends on plain ground, so the flag is clear ---------------
  if (tank.transport === true) fail("pb480: (b) a tank that crossed the lake is carrying the transport flag");

  // ---- (c) the ocean transport legs are unchanged -------------------------------------------
  if (landPace(0) !== 2) fail(`pb480: (c) ocean pace is ${landPace(0)}, not the measured 2 beats`);
  // Shallows (2) is water a land unit never walks on - T-004 removed it from `slow`, so it is 1.
  // Asserted so the ocean leg below is not confused with it.
  if (landPace(2) !== 1) fail(`pb480: (c) shallows pace is ${landPace(2)}, not 1`);
  const coast = (() => {
    const cells = board.cells;
    for (let y = 0; y < 136; y += 1) {
      for (let x = 0; x < CELL_W - 2; x += 1) {
        if (Number(cells[y * CELL_W + x]) >= 4 && Number(cells[y * CELL_W + x + 1]) <= 2 &&
            Number(cells[y * CELL_W + x + 2]) <= 2) {
          return { land: { x, y }, water: { x: x + 1, y } };
        }
      }
    }
    return null;
  })();
  if (!coast) fail("pb480: (c) no coastal land cell was found, so the ocean leg cannot be run");
  const seaMatch = openMatch("1986", []);
  seaMatch.clock = "running";
  const wader = piece("blue:wader", "blue", coast.land.x, coast.land.y);
  seaMatch.pieces = [wader];
  const seaOrder = issueOrder(seaMatch, "blue", wader.id, coast.water.x, coast.water.y);
  if (seaOrder.error) fail("pb480: (c) a land piece was refused the water: " + seaOrder.error);
  const seaRounds = roundsUntil(seaMatch, wader);
  if (seaRounds !== 1) {
    fail(`pb480: (c) a tank's single ocean step took ${seaRounds} rounds, not the pace-2 1 round`);
  }
  if (wader.transport !== true) fail("pb480: (c) a land piece in the ocean is no longer a transport");

  // The walkLine cost sum is a different table (DS:0x011C) and must also read 0 for the lake,
  // so the two port tables agree about the same cell.
  const overLake = walkLine({ x: LAKE.x - 1, y: LAKE.y }, { x: LAKE.x + 1, y: LAKE.y }, 3,
    (x) => (x === LAKE.x ? 3 : 8));
  if (!overLake.ok) fail("pb480: (a) a class-3 walk over the lake was refused: " + JSON.stringify(overLake));
  if (Number(overLake.cost) !== 0) {
    fail(`pb480: (a) the lake's path-cost sum is ${overLake.cost}, not 0 like plain ground`);
  }
}
