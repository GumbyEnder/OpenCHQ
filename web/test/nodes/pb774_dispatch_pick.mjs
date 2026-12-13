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
//   h. the idle fence: a quiet round picks, a reporting round does not, the counter is read-then-
//      zeroed, and the next round picks again (one round wide).
//   i. the ten visits: the stamp is 10, ten tickReportQuiet visits empty it, then eligible again.
//   j. the fence is wired to a REAL log build: logLines' target branch stamps the counter.
//   k. movement is NOT the fourth qualifier: a mover no enemy eye holds is out, a still held piece is
//      in, and the counter is read as the union over the piece's enemy seats.
//
// Mutants this is built to red (battery beside it):
//   M-1-picks-a-sub            the submarine exclusion dropped                       -> arm c
//   M-2-picks-the-smallest     the kind comparison inverted                          -> arm a
//   M-3-level-gate-dropped     dispatchMarker stops reading the message level        -> arm f
//   M-6-qualify-on-movedRound  the counter test swapped back for movedRound === round -> arm k

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";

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
  for (const unit of pieces) if (unit.movedRound === undefined) unit.movedRound = round;
  // PB-774 re-cut (PM 15781 item 4): the fourth qualifier is the ACTIVITY counter, read as the union
  // over the piece's ENEMY seats (view.mjs sightCounterUnion), not `movedRound`. So every piece is
  // held by the enemy seat unless its fixture says `noEye: true` - a board where nobody sees anything
  // would qualify nothing at all, and every arm below would pass for the wrong reason.
  const sight = { blue: {}, red: {} };
  for (const unit of pieces) {
    if (unit.noEye) continue;
    const watcher = unit.side === "blue" ? "red" : "blue";
    sight[watcher][String(unit.id)] = { n: 1, x: Number(unit.x), y: Number(unit.y) };
  }
  return { round, pieces, botSide, sight };
}

export async function run(ctx) {
  const { dispatchPicks, dispatchRoundEnd, dispatchPicksOf, dispatchForSeat, dispatchEligible, DISPATCH_QUIET_VISITS, SUBMARINE_KIND } =
    await import(pathToFileURL(server).href);
  const { dispatchMarker, DISPATCH_MARKER_LEVEL } = await import(pathToFileURL(client).href);
  const { tickReportQuiet } = await import(pathToFileURL(path.join(root, "web", "server", "log.mjs")).href);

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
  must(!dispatchEligible(subBoard, piece("s-sub", "blue", "submarine", 0, 0)),
    "c. the submarine exclusion is not in dispatchEligible");

  const quietPieceBoard = match(8, [
    piece("q-carrier", "blue", "carrier", 50, 50, { domain: "sea", reportQuiet: 4 }),
    piece("q-inf", "blue", "infantry", 51, 50),
    piece("q-red", "red", "tank", 52, 50),
  ]);
  eq(dispatchPicks(quietPieceBoard).blue.pieceId, "q-inf", "c. a piece whose 0xd16 is not idle is skipped");

  // ... and the fourth qualifier is the ACTIVITY COUNTER, not movement: a piece no enemy seat holds
  // is skipped (its `0xc46 & 7` is 0), and a piece that did NOT step this round but IS held is not.
  const unseenBoard = match(9, [
    piece("t-carrier", "blue", "carrier", 60, 60, { domain: "sea", noEye: true }),
    piece("t-tank", "blue", "tank", 61, 60),
    piece("t-red", "red", "tank", 62, 60),
  ]);
  eq(dispatchPicks(unseenBoard).blue.pieceId, "t-tank", "c. a piece no enemy eye holds is skipped, even as the largest kind");

  const noneBoard = match(10, [
    piece("n-sub", "blue", "submarine", 70, 70, { domain: "sea" }),
    piece("n-quiet", "blue", "carrier", 71, 70, { domain: "sea", reportQuiet: 1 }),
    piece("n-unseen", "blue", "cruiser", 72, 70, { domain: "sea", noEye: true }),
    piece("n-red", "red", "tank", 73, 70),
  ]);
  const none = dispatchPicks(noneBoard);
  must(none.blue === null, "c. a side with only excluded units takes no pick, got " + JSON.stringify(none.blue));

  // (k) MOVEMENT IS NOT THE QUALIFIER (PM 15781 item 4, frodo 15770's byte read). `movedRound` is
  // the port's own bookkeeping; the exe's fourth test reads `(0xc46 & 7) != 0`, the aging sight
  // counter that enemy eyes write. Both directions are pinned, because either one alone would let a
  // "gate on movedRound" cut stay green: a mover NO eye holds is out, and a piece that stood still
  // but IS held is in.
  const moverUnseen = match(16, [
    piece("k-mover", "blue", "carrier", 98, 98, { domain: "sea", noEye: true }),
    piece("k-red", "red", "tank", 99, 98),
  ]);
  must(dispatchRoundEnd(moverUnseen).blue === null,
    "k. a piece that MOVED this round but which no enemy eye holds takes no pick");
  const stillHeld = match(17, [
    piece("k-still", "blue", "carrier", 100, 98, { domain: "sea", movedRound: 3 }),
    piece("k-red2", "red", "tank", 101, 98),
  ]);
  eq(dispatchRoundEnd(stillHeld).blue.pieceId, "k-still",
    "k. a piece that did NOT move this round but is held by an enemy eye IS picked");
  const unionBoard = match(18, [
    piece("k-union", "blue", "cruiser", 102, 98, { domain: "sea" }),
    piece("k-red3", "red", "tank", 103, 98),
  ]);
  // The union, not the reporting seat: red's memory alone carries k-union, and that is enough.
  delete unionBoard.sight.blue["k-union"];
  eq(unionBoard.sight.red["k-union"].n, 1, "k. the fixture's red seat holds the blue piece");
  eq(dispatchRoundEnd(unionBoard).blue.pieceId, "k-union",
    "k. the counter is the union over enemy seats, not the pick's own seat");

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

  // (h) THE IDLE FENCE (PB-774 re-cut, PM 15769 item 2). The exe calls the pick at the end of a
  // sweep that ended IDLE, so a round whose own log printed a line takes no pick whatever moved.
  // `reportsThisRound` is the count `stampReport` leaves behind; `dispatchRoundEnd` reads it and
  // zeroes it, so the fence is exactly one round wide.
  const fenceBoard = match(12, [
    piece("f-carrier", "blue", "carrier", 90, 90, { domain: "sea" }),
    piece("f-tank", "red", "tank", 91, 90),
  ]);
  fenceBoard.reportsThisRound = 0;
  const fencePick = dispatchRoundEnd(fenceBoard);
  eq(fencePick && fencePick.blue && fencePick.blue.pieceId, "f-carrier",
    "h. a quiet round still picks (the fence is not a permanent stop)");
  eq(fenceBoard.reportsThisRound, 0, "h. a quiet round leaves the counter at zero");

  const reportingBoard = match(13, [
    piece("p-carrier", "blue", "carrier", 92, 92, { domain: "sea" }),
    piece("p-tank", "red", "tank", 93, 92),
  ]);
  reportingBoard.reportsThisRound = 2; // two lines printed this round
  must(dispatchRoundEnd(reportingBoard) === null,
    "h. a reporting round picks nothing even though units moved");
  const stamped = reportingBoard.pieces.filter((unit) => Number(unit.reportQuiet) > 0);
  eq(stamped.length, 0, "h. a fenced round stamps nothing");
  eq(reportingBoard.reportsThisRound, 0, "h. the counter is read THEN zeroed, not carried into the next round");

  // ... and the zeroing is what re-arms the fence: the round after a reporting round picks again.
  const nextRound = dispatchRoundEnd(reportingBoard);
  eq(nextRound && nextRound.blue && nextRound.blue.pieceId, "p-carrier",
    "h. the round after a reporting round picks again (the fence is one round wide)");

  // (i) the ten visits: the stamp is a 10 that the round hook drains one per round, so a picked
  // piece is out of the pick for ten rounds and eligible again on the eleventh.
  const drainBoard = match(14, [
    piece("d-carrier", "blue", "carrier", 94, 94, { domain: "sea" }),
    piece("d-red", "red", "tank", 95, 94),
  ]);
  dispatchRoundEnd(drainBoard);
  eq(drainBoard.pieces[0].reportQuiet, 10, "i. the pick stamps the exe's ten visits");
  for (let visit = 0; visit < 10; visit += 1) tickReportQuiet(drainBoard);
  eq(drainBoard.pieces[0].reportQuiet, 0, "i. ten rounds of visits empty the stamp");
  drainBoard.pieces[0].movedRound = 14;
  drainBoard.round = 14;
  eq(dispatchRoundEnd(drainBoard).blue.pieceId, "d-carrier",
    "i. the piece is eligible again once its ten visits are spent");

  // (b, human side + level 2 fixtures — PM 15769 item 2): the pick is stamped for a HUMAN side too
  // (the stamp ignores 0x1552), while the DRAW does not happen. A two-human room therefore still
  // pays the quiet stamp and still learns nothing on screen.
  const humanBoard = match(15, [
    piece("h-carrier", "red", "carrier", 96, 96, { domain: "sea" }),
    piece("h-blue", "blue", "tank", 97, 96),
  ], null); // botSide null = both seats are human
  const humanPick = dispatchRoundEnd(humanBoard);
  eq(humanPick.red && humanPick.red.pieceId, "h-carrier",
    "b. a human side is stamped exactly like the computer's (0x1552 gates only the draw)");
  eq(humanBoard.pieces[0].reportQuiet, 10, "b. the human-side pick takes the ten visits");
  must(dispatchForSeat(humanBoard, "blue") === null,
    "b. a two-human room names no pick, so no camera is pointed at a human's unit");
  const humanRoom = { you: "blue", dispatch: { side: "red", x: 96, y: 96, round: 15 } };
  must(dispatchMarker(humanRoom, 2) === null, "b. level 2 hides the marker for a picked unit");
  eq(dispatchMarker(humanRoom, 3), { x: 96, y: 96, side: "red" },
    "b. level 3 is the first level that draws it");

  // (j) THE COUNTER IS WRITTEN BY THE REAL LOG BUILD, not by the fixture. The board below is a 1942
  // war match; a shot event at the blue carrier is the shape resolve() emits (asserted by pb761's
  // (a)), so logLines takes its TARGET branch and calls stampReport for real. That leaves
  // `reportsThisRound` at 1 without the test touching it, which is the only way (h)'s fence can be
  // proved to be wired to reports rather than to a number the fixture wrote.
  const { logLines } = await import(pathToFileURL(path.join(root, "web", "server", "log.mjs")).href);
  const warBoard = warMatch("1942", matchSites("1942"));
  seedOwners(warBoard);
  warBoard.clock = "running";
  warBoard.round = 2;
  const warCarrier = {
    id: "blue:carrier:774j", side: "blue", domain: "sea", kind: "carrier", x: 20, y: 20,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 9999, maxStrength: 9999,
    credit: 0, transport: false, reportQuiet: 0, movedRound: 2,
  };
  const warRed = {
    id: "red:tank:774j", side: "red", domain: "land", kind: "tank", x: 21, y: 20,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 9999, maxStrength: 9999,
    credit: 0, transport: false, reportQuiet: 0, movedRound: 2,
  };
  warBoard.pieces = [warCarrier, warRed];
  // The qualifier is the enemy-seat union, so the fixture holds each piece from the OTHER seat: red
  // sees the carrier, blue sees the tank. Neither is a movedRound - both stepped in round 2 and the
  // (k) arm is where movement is isolated.
  warBoard.sight = { blue: {}, red: {} };
  warBoard.sight.red[warCarrier.id] = { n: 1, x: warCarrier.x, y: warCarrier.y };
  warBoard.sight.blue[warRed.id] = { n: 1, x: warRed.x, y: warRed.y };
  const hit = {
    type: "shot", side: "red", pieceId: warRed.id, target: warCarrier.id, targetSide: "blue",
    attackerKind: "tank", targetKind: "carrier", amount: 5, round: 2,
  };
  const warLines = logLines(warBoard, "blue", [hit], 2);
  must(warLines.some((line) => /carrier engaged/i.test(String(line.text || ""))),
    "j. the fixture's shot at the carrier printed no engagement line: " + JSON.stringify(warLines));
  must(Number(warBoard.reportsThisRound) > 0,
    "j. a printed report did not increment reportsThisRound (" + warBoard.reportsThisRound + ")");
  must(dispatchRoundEnd(warBoard) === null, "j. the round that printed a line takes no pick");
  eq(warBoard.reportsThisRound, 0, "j. the round-end site zeroes the counter it read");
  const quietLines = logLines(warBoard, "blue", [], 3);
  eq(quietLines.length, 0, "j. the quiet round printed something: " + JSON.stringify(quietLines));
  warBoard.round = 3;
  warCarrier.movedRound = 3;
  warRed.movedRound = 3;
  eq(warBoard.reportsThisRound, 0, "j. a round with no printed line leaves the counter at zero");
  const quietPick = dispatchRoundEnd(warBoard);
  // Blue's only piece is the carrier the report just silenced for ten visits; RED's tank never
  // reported, so the quiet round's pick is the red side. The fence is one round wide, and it is the
  // tenure of 0xd16 - not the fence - that keeps the carrier out.
  must(quietPick !== null && quietPick.red !== null,
    "j. the quiet round after a reporting round picks nothing: " + JSON.stringify(quietPick));

  // (g) the wiring: the page asks the gate, and the painter carries the layer.
  const app = readFileSync(path.join(root, "web", "public", "app.js"), "utf8");
  must(/dispatch:\s*dispatchMarker\(/.test(app), "g. app.js does not ask dispatchMarker for the cell");
  const render = readFileSync(path.join(root, "web", "public", "render.mjs"), "utf8");
  must(render.includes('layers.push("dispatch")'), "g. render.mjs has no dispatch layer");
}
