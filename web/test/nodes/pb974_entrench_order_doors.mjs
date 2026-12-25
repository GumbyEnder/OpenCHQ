// PB-974: the entrench ORDER-door refusals - the command-level chain in entrench() (move.mjs:883)
// that stands between a dig-in order and a piece the manual does not let dig. Manual p.9, p.21-23
// (pb906's own cite: "an infantry entrenches on arrival; armor does not entrench") and p.22's
// stillness rule ("an infantry that has not moved or fought", quoted at combat.mjs's tickEntrench
// header, :1050). The three refusals graded here had ZERO test references under web/test at cut
// time (grep-measured, all three sentences):
//   "A transport cannot dig in."        move.mjs:890 - the cargo-bit door
//   "That piece is still moving."       move.mjs:891 - the stillness door (the SAME sentence is
//                                       pinned on repair()'s copy at pb959's moving door; this
//                                       grades entrench()'s own copy, a different door)
//   "That ground cannot be dug in."     move.mjs:897-900 - the T-016 ground door
//
// Cited, not re-graded (the verify-first census): the kind door ("Only infantry can entrench.")
// and the side door are combat_depth.mjs's; the success basics (entrenched set, state word
// "digging", the entrench event carrying ENTRENCH_NOTE) are combat_depth.mjs's; the over-door
// ("The match is over.") is pb941's; the tick path's terrain gate (stillRounds reset on a
// non-dig-in cell) is pb906's and the painted-facility row is pb694's; the move-order CLEAR of
// digging is combat_depth/combat_rules AC7's. The inactive door (move.mjs:892) is NOT graded:
// inactiveUntil is stamped only on aircraft (air.mjs:514/699/991/1342), so for the infantry kind
// the kind door answers first and that rung is unreachable - recorded here so the census shows
// it was measured, not missed.
//
// The cargo-bit door's state is the product's own: "A LAND piece in the water is a transport, and
// a transport is cargo" (move.mjs's syncTransport comment, :112-118), stamped at placement on
// every opening piece the layout puts on water (match.mjs:403, economy.mjs:417, PB-625's cargo
// bit) and kept in sync with the cell afterwards. The ground list is T-016's: DS:0x1996 bit 0x20
// marks the dig-in terrains (plain, forest, mountain, oilfield, desert, jungle); a city, base,
// capital, lake, polar or wasteland cell carries no bit, so infantry standing there does not dig
// (the door's own comment at move.mjs:893-896; tickEntrench applies the same list).
//
// The sentences are graded as the shipped code produces them - the shape pb902/pb973 set for
// command-level refusal doors. No new ledger marks of either kind: every arm asserts a string
// the shipped code already produces, and nothing here is an open question or a deviation.
//
// Arms (all through the real entrench() on openMatch fixtures - no lobby, no tick, no server;
// cells FOUND by scanning the served board, the discipline pb906 sets, so the guard follows the
// extract on this host):
//   (p974-transport-door)      infantry carrying the cargo bit on a water cell -> the transport
//                              sentence, entrenched untouched, no dugRound stamp
//   (p974-moving-door)         infantry on dig-in ground with a live route (the shape
//                              issueOrder leaves; the door reads only path.length) -> the
//                              stillness sentence, entrenched untouched, no stamp
//   (p974-ground-door)         infantry on a served cell outside T-016's dig-in list -> the
//                              ground sentence, entrenched untouched, no stamp
//   (p974-order-door-control)  infantry on dig-in ground, no route, repairing cleared -> the
//                              same call shape is ACCEPTED: entrenched set, repairing cleared,
//                              dugRound stamped to the round, state "digging", exactly one
//                              entrench event carrying ENTRENCH_NOTE - so the three doors are
//                              scoped refusals, not a globally shut door
//
// What breaks if this node is removed: a cargo piece, a moving piece or a piece on non-dig-in
// ground could silently enter the digging state the manual refuses the order for - the PB-945/
// pb959 door-guard lineage - and the control rung could drift (dugRound unstamped, repairing
// left set) without any pin noticing.

import { boardPayload, matchSites, CELL_W, CELL_H } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { digInIds, terrainRowId } from "../../server/rules.mjs";
import { entrench, isWater, pieceState, ENTRENCH_NOTE } from "../../server/move.mjs";

export const name = "pb974_entrench_order_doors";

const TRANSPORT_DOOR = "A transport cannot dig in.";
const MOVING_DOOR = "That piece is still moving.";
const GROUND_DOOR = "That ground cannot be dug in.";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

// One scan pass, three cells, in board order (the pb906 discipline): the first dig-in terrain
// cell, the first water cell, the first non-water cell outside the dig-in list. terrainAt reads
// the same grid (cells[y * CELL_W + x]), and isWater is the product's own water predicate
// (move.mjs:108, ids 0-2 = ocean/docks/shallows), so a cell found here is a cell entrench()
// reads the same way.
function findCells() {
  const board = boardPayload();
  const cells = board && board.cells;
  must(
    cells && cells.length === CELL_W * CELL_H,
    "(p974-board) the served board must carry a full cell grid for the door guard to grade",
  );
  const dug = digInIds();
  let digCell = null;
  let waterCell = null;
  let groundCell = null;
  for (let y = 0; y < CELL_H; y += 1) {
    for (let x = 0; x < CELL_W; x += 1) {
      const raw = cells[y * CELL_W + x];
      if (raw === null || raw === undefined) continue;
      const isDig = dug.has(Number(terrainRowId(raw)));
      if (digCell === null && isDig) digCell = { x, y };
      if (waterCell === null && isWater(x, y)) waterCell = { x, y };
      if (groundCell === null && !isDig && !isWater(x, y)) groundCell = { x, y, terrain: Number(raw) };
    }
  }
  must(digCell !== null, "(p974-board) the served board carries no dig-in terrain cell to grade on");
  must(waterCell !== null, "(p974-board) the served board carries no water cell to grade on");
  must(groundCell !== null, "(p974-board) the served board carries no non-dig-in land cell to grade on");
  return { digCell, waterCell, groundCell };
}

function unit(id, side, kind, x, y, extra = {}) {
  return {
    id,
    side,
    domain: "land",
    kind,
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    meter: 80,
    ...extra,
  };
}

function fixture(piece) {
  const match = openMatch("1986", matchSites("1986"));
  match.over = false;
  match.clock = "running";
  match.round = 3;
  match.pieces = [piece];
  return match;
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };
  const { digCell, waterCell, groundCell } = findCells();

  // ---- A. the cargo-bit door: a transport piece is refused its own sentence ------------------
  const cargo = unit("blue:infantry:1", "blue", "infantry", waterCell.x, waterCell.y, { transport: true });
  const aMatch = fixture(cargo);
  aMatch.pieces = [cargo];
  const a = entrench(aMatch, "blue", "blue:infantry:1");
  want(a && a.error === TRANSPORT_DOOR, "p974-transport-door",
    "a cargo-bit infantry on water must be refused with the transport sentence, got: " + JSON.stringify(a && a.error));
  want(cargo.entrenched !== true, "p974-transport-door",
    "the refused cargo piece entered the digging state: " + JSON.stringify(cargo.entrenched));
  want(cargo.dugRound === undefined, "p974-transport-door",
    "the refused cargo piece was stamped as dug: " + JSON.stringify(cargo.dugRound));

  // ---- B. the stillness door: a piece with a live route cannot dig ---------------------------
  const walker = unit("blue:infantry:2", "blue", "infantry", digCell.x, digCell.y,
    { path: [{ x: digCell.x, y: digCell.y + 1 }] });
  const bMatch = fixture(walker);
  bMatch.pieces = [walker];
  const b = entrench(bMatch, "blue", "blue:infantry:2");
  want(b && b.error === MOVING_DOOR, "p974-moving-door",
    "an infantry with a live route must be refused with the stillness sentence, got: " + JSON.stringify(b && b.error));
  want(walker.entrenched !== true, "p974-moving-door",
    "the refused moving piece entered the digging state: " + JSON.stringify(walker.entrenched));
  want(walker.dugRound === undefined, "p974-moving-door",
    "the refused moving piece was stamped as dug: " + JSON.stringify(walker.dugRound));

  // ---- C. the ground door: T-016's list gates the ORDER path, not just the tick ---------------
  const sitter = unit("blue:infantry:3", "blue", "infantry", groundCell.x, groundCell.y);
  const cMatch = fixture(sitter);
  cMatch.pieces = [sitter];
  const c = entrench(cMatch, "blue", "blue:infantry:3");
  want(c && c.error === GROUND_DOOR, "p974-ground-door",
    "an infantry on a cell outside the dig-in list (terrain " + groundCell.terrain + ") must be refused with the ground sentence, got: " + JSON.stringify(c && c.error));
  want(sitter.entrenched !== true, "p974-ground-door",
    "the refused non-dig-in piece entered the digging state: " + JSON.stringify(sitter.entrenched));
  want(sitter.dugRound === undefined, "p974-ground-door",
    "the refused non-dig-in piece was stamped as dug: " + JSON.stringify(sitter.dugRound));

  // ---- D. control: the same call shape on dig-in ground is accepted, completely ---------------
  const digger = unit("blue:infantry:4", "blue", "infantry", digCell.x, digCell.y, { repairing: true });
  const dMatch = fixture(digger);
  dMatch.pieces = [digger];
  const d = entrench(dMatch, "blue", "blue:infantry:4");
  want(d && !d.error && d.ok === true, "p974-order-door-control",
    "the same call shape on dig-in ground must be accepted (the doors are scoped, not globally shut): " + JSON.stringify(d && d.error));
  want(digger.entrenched === true, "p974-order-door-control",
    "the accepted entrench did not set the state: " + JSON.stringify(digger.entrenched));
  want(digger.repairing === false, "p974-order-door-control",
    "the accepted entrench left repairing set: " + JSON.stringify(digger.repairing));
  want(Number(digger.dugRound) === 3, "p974-order-door-control",
    "the accepted entrench must stamp dugRound to the round, got: " + JSON.stringify(digger.dugRound));
  want(pieceState(digger, dMatch) === "digging", "p974-order-door-control",
    "the state word is not digging: " + JSON.stringify(pieceState(digger, dMatch)));
  const events = (d && d.events) || [];
  want(events.length === 1 && events[0].type === "entrench" && events[0].note === ENTRENCH_NOTE,
    "p974-order-door-control",
    "the accepted entrench must carry exactly one entrench event with the note, got: " + JSON.stringify(events));

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb974 ok: the entrench order door refuses the cargo-bit piece (" + JSON.stringify(TRANSPORT_DOOR)
    + "), the piece with a live route (" + JSON.stringify(MOVING_DOOR) + ") and the piece off T-016's dig-in list ("
    + JSON.stringify(GROUND_DOOR) + ") with the state untouched, and accepts the dig-in-ground control");
}