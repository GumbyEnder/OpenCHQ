// PB-675 — planOrder's quoted rounds are the round the piece ARRIVES on: the fill at the bottom of
// a pass reads the kind the piece ends the pass with.
// Owner: game.
//
// What breaks if this is removed: walkRounds models the round as "walk with the meter you hold,
// then fill at the bottom" (the exe's order: move 15f4:4527, fire 194c:7096-7102, fill 4781-4818).
// The fill's 0x19A6 byte is read at the BOTTOM, so a land piece that BOARDS this pass fills at the
// cargo rate - on the 1942 opening that is 36 for kind 6 against 24 for kind 2. Reading the round's
// opening kind instead charged the boarding pass 12 points light and every later pass inherited the
// shortfall.
//
// History of the literal. PM 14643 filed this on d9116ff, where the card order 176,53 -> 173,42 was
// quoted 17 rounds for a walk that lands on r16 (26 cells, the untrimmed lane route). PB-674 (37bbef4,
// the base this branch sits on) trims that route to 18 cells, and on the trimmed route 12 == 12 - the
// two readings of the fill happen to agree there, so the card's own order no longer separates them.
// What still separates them, and what these rows grade, are two ordinary 1942 infantry orders of the
// same kind: 267,39 -> 79,44 was quoted 127 for a walk of 129, and 267,39 -> 38,43 was quoted 60 for
// a walk of 59 (one short, one long - the direction depends on which way the kind changes).
//
// Rows, each red on the pre-fix code by name:
//   PB675-fill-a    the card order: preview == quote == the round it arrives on (12) over 18 cells
//   PB675-fill-short an infantry walk that boards and lands quoted 127 for a 129-round walk
//   PB675-fill-long  an infantry walk quoted 60 for a 59-round walk
//   PB675-fill-fill the boarding pass fills at the kind it ENDS with: 24 -> 40 over a 20-cost step is
//                   kindAllowance(6) = 36, not kindAllowance(2) = 24
//   PB675-fill-land a land-only walk is untouched: tank 7 cells 16 rounds, infantry 5 cells 22, both
//                   equal to their arrival and neither ever boards
//   PB675-fill-sea  the sea arm is untouched: the recorded carrier 3 and submarine 7 quotes (68, 88)
//                   still equal the round they arrive on
import { boardPayload, CELL_W, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { planOrder, issueOrder, wrapX } from "../../server/move.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { kindAllowance, kindCodeOf, stepCostFor } from "../../server/rules.mjs";

export const name = "pb675_fill_after_pass";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const board = boardPayload();
must(board && Array.isArray(board.cells), "PB675-fill-a: the board cells are not loaded");
const terrainAt = (x, y) => board.cells[Number(y) * CELL_W + wrapX(x)];

// A fresh copy of an opening piece, ordered and then walked through tickMatch - the real round
// pipeline (advance, attrition, resolve, entrench, repair, capture, air, upkeep, pay), so the fill
// under test is the one the server actually runs, not a local re-statement of it.
function walkOpening(era, source, tx, ty) {
  const match = openMatch(era, matchSites(era), { seed: 1 });
  match.clock = "running";
  match.round = 0;
  const p = JSON.parse(JSON.stringify(source));
  p.path = [];
  p.meter = undefined;
  p.meterDry = false;
  p.transport = false;
  match.pieces = [p];
  const preview = planOrder(match, p.side, p.id, tx, ty);
  must(preview && preview.ok, "the preview for " + p.id + " was refused: " + (preview && preview.error));
  const ordered = issueOrder(match, p.side, p.id, tx, ty);
  must(ordered && ordered.ok, "the order for " + p.id + " was refused: " + (ordered && ordered.error));
  const w = match.pieces.find((q) => q.id === p.id);
  const trace = [];
  let arrived = 0;
  for (let round = 1; round <= 400; round++) {
    const meterBefore = w.meter;
    const from = { x: wrapX(w.x), y: Number(w.y) };
    const wasCargo = w.transport === true;
    tickMatch(match);
    trace.push({
      round, from, meterBefore, meterAfter: w.meter,
      x: wrapX(w.x), y: Number(w.y),
      wasCargo, isCargo: w.transport === true,
      code: kindCodeOf(w),
    });
    if (wrapX(w.x) === wrapX(tx) && Number(w.y) === Number(ty)) { arrived = round; break; }
  }
  must(arrived > 0, "PB675-fill-a: " + p.id + " never reached " + tx + "," + ty + " - the order was dropped");
  return { preview, ordered, arrived, trace, piece: w };
}

function openingPiece(era, id) {
  const match = openMatch(era, matchSites(era), { seed: 1 });
  const piece = (match.pieces || []).find((p) => p.id === id);
  must(piece, "the " + era + " opening has no " + id);
  return piece;
}

export async function run() {
// ---- A. the card order: 1942 tank 176,53 -> Istanbul 173,42 --------------------------------
// 18 cells over the dock at 176,52 (26 before PB-674 trimmed the lane route); the boarding pass
// is r2. On this base 12 == 12 - the two readings agree here, so this row states the card's own
// requirement and does not by itself separate the fix (see B, which does).
{
  const tank = openingPiece("1942", "blue:open:tank:2");
  must(Number(tank.x) === 176 && Number(tank.y) === 53,
    "PB675-fill-a: blue:open:tank:2 is at " + tank.x + "," + tank.y + ", not the 176,53 the card names");
  const walked = walkOpening("1942", tank, 173, 42);
  must(walked.ordered.path.length === 18,
    "PB675-fill-a: the card order plans " + walked.ordered.path.length + " cells, not the 18 measured");
  must(walked.preview.rounds === walked.ordered.rounds,
    "PB675-fill-a: the preview quotes " + walked.preview.rounds + " and the order " + walked.ordered.rounds);
  must(walked.ordered.rounds === 12,
    "PB675-fill-a: the card order quotes " + walked.ordered.rounds + " rounds, not 12");
  must(walked.ordered.rounds === walked.arrived,
    "PB675-fill-a: quoted " + walked.ordered.rounds + " rounds, arrived on r" + walked.arrived);
  console.log("pb675 fill: the card order quotes 12 rounds and lands on r12 over 18 cells");
}

// ---- B. the order that separates the two readings of the fill -------------------------------
// 1942 infantry 267,39 -> 79,44 (141 cells) boards and lands three times; pre-fix it was quoted
// 127 for a walk of 129. The sibling 267,39 -> 38,43 (102 cells) was quoted 60 for a walk of 59 -
// the other direction, because there the kind changes back to foot.
for (const [id, tx, ty, cells, rounds, before] of [
  ["blue:open:infantry:0", 79, 44, 141, 129, 127],
  ["blue:open:infantry:0", 38, 43, 102, 59, 60],
]) {
  const walker = openingPiece("1942", id);
  const walked = walkOpening("1942", walker, tx, ty);
  must(walked.ordered.path.length === cells,
    "PB675-fill-short: " + id + " -> " + tx + "," + ty + " plans " + walked.ordered.path.length + " cells, not " + cells);
  must(walked.ordered.rounds !== before,
    "PB675-fill-short: " + id + " -> " + tx + "," + ty + " quotes the pre-fix " + before +
    " - the fill is reading the kind the pass OPENED with");
  must(walked.ordered.rounds === rounds,
    "PB675-fill-short: " + id + " -> " + tx + "," + ty + " quotes " + walked.ordered.rounds + ", not " + rounds);
  must(walked.ordered.rounds === walked.arrived,
    "PB675-fill-short: " + id + " -> " + tx + "," + ty + " quotes " + walked.ordered.rounds +
    " and arrives on r" + walked.arrived);
  console.log("pb675 fill: " + id + " -> " + tx + "," + ty + " quotes " + rounds +
    " rounds and lands on r" + walked.arrived + " over " + cells + " cells (pre-fix " + before + ")");
}

// ---- C. the rule itself: the boarding pass fills at the kind it ends with --------------------
// r2 leaves 176,53 (terrain cost 20) and ends as kind 6. Meter 24 -> 40, so the fill is 36 -
// kindAllowance(6), the cargo allowance - and not 24, the foot allowance of the kind that opened it.
{
  const tank = openingPiece("1942", "blue:open:tank:2");
  const walked = walkOpening("1942", tank, 173, 42);
  const boarding = walked.trace.find((row) => !row.wasCargo && row.isCargo);
  must(boarding, "PB675-fill-fill: the card order never boards - the row grades nothing");
  const cost = stepCostFor(terrainAt(boarding.from.x, boarding.from.y));
  const impliedFill = boarding.meterAfter - boarding.meterBefore + cost;
  const cargo = kindAllowance(6);
  const foot = kindAllowance(2);
  must(cost > 0, "PB675-fill-fill: the cell the boarding pass leaves has no step cost");
  must(cargo > foot, "PB675-fill-fill: cargo (" + cargo + ") is not above foot (" + foot + ")");
  must(impliedFill === cargo,
    "PB675-fill-fill: the boarding pass (r" + boarding.round + ") filled " + impliedFill +
    " points over a " + cost + "-cost step, not the cargo allowance " + cargo +
    " - the opening kind's " + foot + " is back");
  console.log("pb675 fill: the boarding pass (r" + boarding.round + ") fills " + impliedFill +
    " = kindAllowance(6), not kindAllowance(2) = " + foot);
}

// ---- D. a land-only walk is untouched -------------------------------------------------------
// The kind never changes, so the two readings of the fill coincide; the fix must not move a walk
// that never boards. Geometry found on the board, not remembered.
{
  let run_ = null;
  for (let y = 2; y < 134 && !run_; y++) {
    for (let x = 2; x < 306 && !run_; x++) {
      let ok = true;
      for (let k = 0; k < 12; k++) {
        const id = terrainAt(x + k, y);
        if (id === null || Number(id) <= 3) { ok = false; break; }
      }
      if (ok) run_ = { x, y };
    }
  }
  must(run_, "PB675-fill-land: no open land run of twelve cells on this board");
  for (const [kind, cells, rounds] of [["tank", 7, 16], ["infantry", 5, 22]]) {
    const src = JSON.parse(JSON.stringify(openingPiece("1942", "blue:open:tank:2")));
    src.id = "blue:land:" + kind;
    src.kind = kind;
    src.x = run_.x;
    src.y = run_.y;
    const walked = walkOpening("1942", src, run_.x + cells, run_.y);
    must(walked.ordered.path.length === cells,
      "PB675-fill-land: the " + kind + " order plans " + walked.ordered.path.length + " cells, not " + cells);
    must(walked.ordered.rounds === rounds,
      "PB675-fill-land: the " + kind + " order quotes " + walked.ordered.rounds + " rounds, not the pre-fix " + rounds);
    must(walked.ordered.rounds === walked.arrived,
      "PB675-fill-land: the " + kind + " order quotes " + walked.ordered.rounds +
      " rounds and arrives on r" + walked.arrived);
    must(walked.trace.every((row) => !row.isCargo),
      "PB675-fill-land: the " + kind + " land run boarded water - the leg is not land-only");
  }
  console.log("pb675 fill: land-only walks are unmoved (tank 7 cells 16 rounds, infantry 5 cells 22)");
}

// ---- E. the sea arm is untouched ------------------------------------------------------------
// Recorded by PB-674 (its lane routes and quotes). A hull's kind never changes, so this leg is the
// control that the fix did not reach into the sea arithmetic.
{
  for (const [id, cells, rounds] of [["blue:open:carrier:3", 136, 68], ["blue:open:submarine:7", 175, 88]]) {
    const ship = openingPiece("1942", id);
    const walked = walkOpening("1942", ship, 173, 43);
    must(walked.ordered.path.length === cells,
      "PB675-fill-sea: " + id + " plans " + walked.ordered.path.length + " cells, not the recorded " + cells);
    must(walked.ordered.rounds === rounds,
      "PB675-fill-sea: " + id + " quotes " + walked.ordered.rounds + " rounds, not the recorded " + rounds);
    must(walked.ordered.rounds === walked.arrived,
      "PB675-fill-sea: " + id + " quotes " + walked.ordered.rounds + " and arrives on r" + walked.arrived);
  }
  console.log("pb675 fill: the recorded sea orders are unmoved (carrier 68, submarine 88)");
}

console.log("pb675_fill_after_pass: the quote is the arrival round on the card order and on land," +
  " the boarding pass fills at the kind it ends with, and the sea arm is unchanged");
}
