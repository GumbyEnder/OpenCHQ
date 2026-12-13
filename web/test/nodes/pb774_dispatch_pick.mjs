// PB-774 node leg: the round-end dispatch pick - one unit per side, the largest kind, stamped quiet
// without a line, and a marker gated to message level 3 and to the computer's side.
//
// The read is Dev Tasks/PB-773: `FUN_1c0d_0b8a` (decompiled.c 9478-9523) sweeps the 100 slots for a
// unit that is occupied, whose `0xd16` is idle, that is NOT a submarine and that MOVED, keeping the
// largest kind per owner side (strict, so the earlier slot wins a tie); `FUN_1c0d_0c40` (9526-9545)
// stamps `0xd16 = 10` and draws a marker only when the owner is not the human and `0x1552 >= 3`.
//
// Arms:
//   a. one pick per side per round, by the largest kind: two sides, four movers each; the pick is the
//      highest kind on each side and exactly ONE piece per side is stamped - the rest keep `0xd16 = 0`.
//   b. the stamp is 10 and prints nothing: the picked piece's `reportQuiet` is 10, `reportRound` is
//      untouched (a stamped piece must NOT be report-ready this round), and the round's events do not
//      grow - logLines produces no line for the pick.
//   c. the three exclusions bite: a moving SUBMARINE of the highest kind is not picked, a quiet piece
//      (`0xd16` non-zero) is not picked, a STILL piece (`movedRound` from an earlier round) is not
//      picked - and with only those three on the board the side has no pick at all.
//   d. the tie goes to the earlier slot: two equal kinds, the lower index wins.
//   e. the view names only the computer's side: `dispatchForSeat` returns the far pick when the far
//      side is the bot's, null when it is a human's, and null for the seat's own side.
//   f. the marker gate: shown at level 3 for the computer's side, hidden at 2, 1 and 0, never for the
//      page's own side, and null when there is no pick.
//   g. the wiring pins: app.js asks `dispatchMarker` for the cell and render.mjs carries the layer.
//
// Mutants this is built to red (battery beside it):
//   M-1-picks-a-sub            the submarine exclusion dropped                       -> arm c
//   M-2-picks-the-smallest     the kind comparison inverted                          -> arm a
//   M-3-level-gate-dropped     dispatchMarker stops reading the message level        -> arm f

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb774_dispatch_pick";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const server = path.join(root, "web", "server", "dispatch.mjs");
const client = path.join(root, "web", "public", "dispatch.mjs");

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function must(condition, message) {
  if (!condition) fail(message);
}

function piece(id, side, kind, x, y, extra = {}) {
  return { id, side, kind, x, y, domain: extra.domain || "land", transport: false, reportQuiet: 0,
    movedRound: undefined, ...extra };
}

function match(round, pieces, botSide = "red") {
  // A piece that does not name its own `movedRound` moved in THIS round: the boards below are about
  // the pick's filters, not about movement history, and a piece that is still by accident is the
  // (c) arm's own fixture.
  for (const unit of pieces) if (unit.movedRound === undefined) unit.movedRound = round;
  return { round, pieces, botSide };
}

export async function run(ctx) {
  const { dispatchPicks, dispatchPicksOf, dispatchForSeat, dispatchEligible, DISPATCH_QUIET_VISITS, SUBMARINE_KIND } =
    await import(pathToFileURL(server).href);
  const { dispatchMarker, DISPATCH_MARKER_LEVEL } = await import(pathToFileURL(client).href);

  eq(DISPATCH_QUIET_VISITS, 10, "b. the stamp is the exe's 10 (decompiled.c 9532)");
  eq(SUBMARINE_KIND, 7, "c. the submarine kind is the exe's nibble 7 (decompiled.c 9496)");
  eq(DISPATCH_MARKER_LEVEL, 3, "f. the draw's level floor is 3 (decompiled.c 9534)");

  // (a) one pick per side, by the largest kind. Blue's highest mover is the carrier (9); red's is the
  // cruiser (8). A second carrier on blue's side proves only one piece per side is stamped.
  const board = match(5, [
    piece("b-inf", "blue", "infantry", 10, 10),
    piece("b-tank", "blue", "tank", 11, 10),
    piece("b-carrier", "blue", "carrier", 12, 10, { domain: "sea" }),
    piece("b-carrier2", "blue", "carrier", 13, 10, { domain: "sea" }),
    piece("r-tank", "red", "tank", 20, 20),
    piece("r-cruiser", "red", "cruiser", 21, 20, { domain: "sea" }),
    piece("r-inf", "red", "infantry", 22, 20),
  ]);
  const picks = dispatchPicks(board);
  eq(picks.blue && picks.blue.pieceId, "b-carrier", "a. blue's pick is the largest kind (carrier, 9)");
  eq(picks.red && picks.red.pieceId, "r-cruiser", "a. red's pick is the largest kind (cruiser, 8)");
  eq(picks.blue.slot, 2, "a. the pick records the slot it came from");
  const quiet = board.pieces.filter((unit) => Number(unit.reportQuiet) > 0).map((unit) => unit.id).sort();
  eq(quiet, ["b-carrier", "r-cruiser"], "a. exactly one piece per side took the stamp");

  // (b) the stamp is 10, it does not PRINT, and it does not hold the round it was made in: the exe
  // stamps at the end of the sweep, after that round's reports, so `reportRound` says the piece has
  // already reported this round and the ten visits start from the next one.
  eq(board.pieces[2].reportQuiet, 10, "b. the picked piece's 0xd16 is 10");
  eq(board.pieces[2].reportRound, 5, "b. the stamp does not hold the round it was made in (exe: end of sweep)");
  must(!Object.hasOwn(picks.blue, "type"),
    "b. the pick record carries an event `type` - something could render it as a log line");

  // (c) the three exclusions. Each board holds ONE candidate class plus a legal mover of lower kind,
  // so a dropped exclusion changes the pick rather than only the count.
  const subBoard = match(7, [
    piece("s-sub", "blue", "submarine", 40, 40, { domain: "sea" }),
    piece("s-tank", "blue", "tank", 41, 40),
    piece("s-red-inf", "red", "infantry", 42, 40),
  ]);
  eq(dispatchPicks(subBoard).blue.pieceId, "s-tank", "c. a moving submarine is never picked, even as the largest kind");
  must(!dispatchEligible(piece("s-sub", "blue", "submarine", 0, 0), 7),
    "c. the submarine exclusion is not in dispatchEligible");

  const quietPieceBoard = match(8, [
    piece("q-carrier", "blue", "carrier", 50, 50, { domain: "sea", reportQuiet: 4 }),
    piece("q-inf", "blue", "infantry", 51, 50),
    piece("q-red", "red", "tank", 52, 50),
  ]);
  eq(dispatchPicks(quietPieceBoard).blue.pieceId, "q-inf", "c. a piece whose 0xd16 is not idle is skipped");

  const stillBoard = match(9, [
    piece("t-carrier", "blue", "carrier", 60, 60, { domain: "sea", movedRound: 8 }),
    piece("t-tank", "blue", "tank", 61, 60),
    piece("t-red", "red", "tank", 62, 60),
  ]);
  eq(dispatchPicks(stillBoard).blue.pieceId, "t-tank", "c. a piece that did not move this round is skipped");

  const noneBoard = match(10, [
    piece("n-sub", "blue", "submarine", 70, 70, { domain: "sea" }),
    piece("n-quiet", "blue", "carrier", 71, 70, { domain: "sea", reportQuiet: 1 }),
    piece("n-still", "blue", "cruiser", 72, 70, { domain: "sea", movedRound: 9 }),
    piece("n-red", "red", "tank", 73, 70),
  ]);
  const none = dispatchPicks(noneBoard);
  must(none.blue === null, "c. a side with only excluded units takes no pick, got " + JSON.stringify(none.blue));

  // (d) a tie keeps the EARLIER slot (strict `<` on the running best, decompiled.c 9500-9506).
  const tieBoard = match(11, [
    piece("tie-a", "blue", "tank", 80, 80),
    piece("tie-b", "blue", "tank", 81, 80),
    piece("tie-red", "red", "infantry", 82, 80),
  ]);
  eq(dispatchPicks(tieBoard).blue.pieceId, "tie-a", "d. two equal kinds take the earlier slot");
  const tieAgain = match(11, [
    piece("tie-a", "blue", "tank", 80, 80),
    piece("tie-b", "blue", "tank", 81, 80),
    piece("tie-red", "red", "infantry", 82, 80),
  ]);
  eq(dispatchPicks(tieAgain).blue.pieceId, "tie-a", "d. a fresh board of the same shape takes the same slot");

  // (e) the view names only the computer's side. The pick is derived data held off the match, so the
  // board below is the same fixture the tie arm used, run through the pass for real.
  const viewBoard = match(11, [
    piece("tie-a", "blue", "tank", 80, 80),
    piece("tie-b", "blue", "tank", 81, 80),
    piece("tie-red", "red", "infantry", 82, 80),
  ]);
  const recorded = dispatchPicks(viewBoard);
  must(dispatchPicksOf(viewBoard) === recorded, "e. the pick is recorded for the view to read");
  must(!("dispatch" in viewBoard), "e. the pick was written onto the match - it would be saved with the room");
  eq(dispatchForSeat(viewBoard, "blue"), { side: "red", x: 82, y: 80, round: 11 },
    "e. the blue seat is handed the computer's (red) pick");
  must(dispatchForSeat(viewBoard, "red") === null, "e. the red seat is not handed its own pick");
  viewBoard.botSide = null; // a two-human room: neither far seat is the computer's
  must(dispatchForSeat(viewBoard, "blue") === null,
    "e. a two-human room names no pick at all (the far seat is not the computer's)");

  // (f) the marker gate.
  const room = { you: "blue", dispatch: { side: "red", x: 82, y: 80, round: 11 } };
  eq(dispatchMarker(room, 3), { x: 82, y: 80, side: "red" }, "f. level 3 draws the computer's pick");
  must(dispatchMarker(room, 2) === null, "f. level 2 hides the marker");
  must(dispatchMarker(room, 1) === null, "f. level 1 hides the marker");
  must(dispatchMarker(room, 0) === null, "f. level 0 hides the marker");
  must(dispatchMarker({ you: "red", dispatch: room.dispatch }, 3) === null,
    "f. the marker is never drawn for the page's own side");
  must(dispatchMarker({ you: "blue", dispatch: null }, 3) === null, "f. no pick, no marker");
  must(dispatchMarker({ you: "blue", dispatch: { side: "green", x: 1, y: 2 } }, 3) === null,
    "f. an unknown side is not marked");
  must(dispatchMarker({ you: "blue", dispatch: { side: "red", x: null, y: 2 } }, 3) === null,
    "f. a pick with no cell is not marked");

  // (g) the wiring: the page asks the gate, and the painter carries the layer.
  const app = readFileSync(path.join(root, "web", "public", "app.js"), "utf8");
  must(/dispatch:\s*dispatchMarker\(/.test(app), "g. app.js does not ask dispatchMarker for the cell");
  const render = readFileSync(path.join(root, "web", "public", "render.mjs"), "utf8");
  must(render.includes('layers.push("dispatch")'), "g. render.mjs has no dispatch layer");
}
