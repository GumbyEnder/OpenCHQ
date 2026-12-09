// PB-615: DS:0x011C is the walker's terrain path-cost table, and lake is NOT water to it.
//
// The table at file 0x329cc (= 0x328b0 + 0x011C), read 2026-12-05 from CHQ_unpacked.EXE:
//   00 00 00 00 00 00 00 00 00 00 00 03 09 0d 4d 00
// terrain ids (board.TERRAIN): 0 ocean, 1 docks, 2 shallows, 3 lake, 4 capital, 5 base, 6 city,
// 7 oilfield, 8 plain, 9 forest, 10 mountain, 11 desert (3), 12 jungle (9), 13 polar (13),
// 14 wasteland (77), 15 facility (0). The walker refuses a class 3/4 route whose costs sum to 100
// (FUN_16ee_0728); every other terrain id costs 0.
//
// Manual p.21 lists lake as full sea ("units cross water by transport"). The exe disagrees twice:
// the path-cost byte for lake (id 3) is 0, and the walker's water test is the terrain CLASS
// (class <= 2 is water: ocean/docks/shallows) while lake is class 3 - so a land unit walks a lake
// cell as ordinary ground, pays one beat, and never becomes cargo. The 2026-11-23 play-test tank
// crossing the one-cell lake at (78,41) is therefore EXE-CORRECT, and the manual is the
// contradicted side. This pin records the table and the crossing, so the port cannot drift back to
// the "lake is sea" reading that config.terrain.crawlPace.manualConflict already names.
import { boardPayload, CELL_W, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, advance } from "../../server/move.mjs";
import { pathCostFor, walkCostLimit } from "../../server/rules.mjs";

export const name = "pb615_path_cost";

const must = (ok, message) => {
  if (!ok) throw new Error("pb615: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb615: " + message + ": " + a + " !== " + b);
};

// The bytes as dumped. Index is the terrain id the board stores in its cell array.
const TABLE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 9, 13, 77, 0];

export async function run() {
  must(Array.isArray(TERRAIN) && TERRAIN.length >= 16, "the board's terrain table is short");
  eq(TERRAIN.indexOf("lake"), 3, "lake is terrain id 3");
  eq(TERRAIN.indexOf("desert"), 11, "desert is id 11");
  eq(TERRAIN.indexOf("wasteland"), 14, "wasteland is id 14");

  // ---- the table, id by id -------------------------------------------------------------------
  for (let id = 0; id < TABLE.length; id++) {
    eq(pathCostFor(id), TABLE[id], "DS:0x011C[" + id + "] (" + TERRAIN[id] + ")");
  }
  eq(pathCostFor(3), 0, "lake costs nothing to enter: it is not water and not slow ground");
  eq(pathCostFor(8), 0, "plain costs nothing");
  eq(walkCostLimit(), 100, "a class 3/4 route summing to 100 is refused (FUN_16ee_0728)");
  // Nothing outside the 16-table may invent a cost.
  eq(pathCostFor(99), 0, "a terrain id past the table costs nothing");

  // ---- the crossing the play-test saw: a land tank walks the one-cell lake at (78,41) ---------
  const board = boardPayload();
  must(board && Array.isArray(board.cells), "the extract serves no board cells");
  const cell = (x, y) => board.cells[y * CELL_W + (x % CELL_W)];
  eq(cell(78, 41), 3, "(78,41) is the lake terrain");
  must(cell(77, 41) !== 0 && cell(79, 41) !== 0, "the cells either side of (78,41) must be dry ground");

  const match = openMatch("1986", [], { seed: 615615 });
  const unit = match.pieces.find((entry) => entry.side === "blue" && entry.domain === "land");
  must(unit, "1986 has no blue land piece");
  unit.kind = "infantry";
  unit.x = 77;
  unit.y = 41;
  unit.path = [];
  unit.credit = 0;
  unit.meter = 80; // PB-670: one plain step a pass, so this is a billed piece
  match.round = 10;

  const ordered = issueOrder(match, "blue", unit.id, 79, 41);
  must(ordered.ok, "a land order across the lake must be accepted: " + JSON.stringify(ordered));
  must(ordered.path.some((step) => step.x === 78 && step.y === 41),
    "the ordered line must pass through the lake cell: " + JSON.stringify(ordered.path));

  const seen = [];
  for (let i = 0; i < 3 && unit.path.length > 0; i++) {
    match.round += 1;
    advance(match);
    seen.push({ x: unit.x, y: unit.y, transport: unit.transport === true });
  }
  const onLake = seen.find((step) => step.x === 78 && step.y === 41);
  must(onLake, "the unit never stood on the lake cell: " + JSON.stringify(seen));
  eq(onLake.transport, false, "it did not become cargo on the lake: class 3 is land to the walker");
  eq([unit.x, unit.y], [79, 41], "and it walked off the far side");

  // The same order for a TANK: two cells a round, so it crosses in one round - the play-test's
  // shape - and still never carries the cargo flag.
  const tank = openMatch("1986", [], { seed: 615615 }).pieces.find((entry) => entry.side === "blue" && entry.domain === "land");
  tank.kind = "tank";
  tank.x = 77;
  tank.y = 41;
  tank.path = [];
  tank.credit = 0;
  tank.meter = 80;
  const tankMatch = { round: 10, pieces: [tank], sides: {}, sites: [] };
  const tankOrder = issueOrder(tankMatch, "blue", tank.id, 79, 41);
  must(tankOrder.ok, "the tank's lake order must be accepted: " + JSON.stringify(tankOrder));
  // PB-670: a land kind takes one step a pass, so a two-cell lake crossing is two passes for a
  // tank too (the old "two cells a round" was the retired cellsPerRound stand-in).
  tankMatch.round = 11;
  advance(tankMatch);
  tankMatch.round = 12;
  advance(tankMatch);
  eq([tank.x, tank.y], [79, 41], "a tank crosses the two-cell lake in two passes");
  eq(tank.transport === true, false, "and is not cargo at the end of it");
}
