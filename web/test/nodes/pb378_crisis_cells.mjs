// PB-378 - the crisis line carries its cell (AC e).
//
// The manual's crisis messages ("Crisis Messages", manual_pages L350-354) are three classes: a first
// engagement, an enemy spotted, a unit destroyed. Monitor Three shows the area and Zoom goes there,
// so the seat's log payload has to carry the CELL for exactly those three - and nothing else. This
// pin grades the payload producer, not the page: a mutant that drops one class's cell reds here
// without a browser.
//
// Payday is the control in the other direction: money has no place on the map, so an income line that
// grew a cell would be a jump that lies about where the news is.
import { warMatch } from "../wartime.mjs";
import { logLines } from "../../server/log.mjs";
import { stampFirstFights } from "../../server/tick.mjs";
import { boardPayload } from "../../server/board.mjs";

export const name = "pb378-crisis-cells";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

function hasCell(line) {
  return line && Number.isFinite(Number(line.x)) && Number.isFinite(Number(line.y));
}

function brief(lines) {
  return JSON.stringify((lines || []).map((line) => ({ text: line.text, x: line.x, y: line.y, tag: line.tag })));
}

// PB-633: 1986 opens on the original's 66-piece army, and any enemy inside sight raises contact
// lines the two-piece opening never produced. A leg that grades one line opens on an empty board
// and plants exactly the pieces it names.
function fresh(era, sites) {
  const match = warMatch(era, sites);
  match.pieces = [];
  return match;
}

function plant(match, side, x, y, id) {
  const piece = { id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    facing: null, fighting: null, strength: 100, maxStrength: 100 };
  match.pieces.push(piece);
  return piece;
}

export async function run() {
  const sites = boardPayload().sites || [];

  // ---- 1. payday carries no cell ------------------------------------------------------------
  const payMatch = fresh("1986", sites);
  const payAll = logLines(payMatch, "blue", [{ type: "income", side: "blue", amount: 650, cities: 13 }], 5);
  // PB-633: the 1986 opening puts enemies in sight, so the frame carries contact lines too; the
  // payday is read out of the frame by content.
  const pay = payAll.filter((line) => /paid 0\.65b/.test(line.text));
  must(pay.length === 1 && /paid 0\.65b/.test(pay[0].text), "the payday line must still be the payday line: " + brief(payAll));
  must(!hasCell(pay[0]), "a payday must carry no cell - money is not a place on the map: " + brief(pay));

  // ---- 2. a unit destroyed carries the cell it happened on -----------------------------------
  const lossMatch = fresh("1986", sites);
  plant(lossMatch, "blue", 40, 60, "blue:pb378-loss");
  const loss = logLines(lossMatch, "blue", [{ type: "destroyed", side: "blue", kind: "infantry", x: 40, y: 60 }], 6);
  const ownLosses = loss.filter((line) => /lost /.test(line.text));
  must(ownLosses.length === 1, "your own loss must produce one line: " + brief(loss));
  must(hasCell(loss[0]) && Number(loss[0].x) === 40 && Number(loss[0].y) === 60,
    "a unit destroyed must carry the cell it died on: " + brief(loss));

  // An enemy loss the seat can see is the same crisis class, and the same cell.
  const bluePiece = lossMatch.pieces.find((piece) => piece.side === "blue" && piece.domain === "land");
  must(bluePiece, "the fixture has no blue land piece to see an enemy die");
  const seenLoss = logLines(lossMatch, "blue",
    [{ type: "destroyed", side: "red", kind: "infantry", x: Number(bluePiece.x) + 1, y: Number(bluePiece.y) }], 7);
  must(seenLoss.length === 1, "an enemy loss inside sight must be reported: " + brief(seenLoss));
  must(hasCell(seenLoss[0]) && Number(seenLoss[0].x) === Number(bluePiece.x) + 1,
    "an enemy unit destroyed inside sight must carry its cell: " + brief(seenLoss));

  // ---- 3. an enemy spotted carries the SIGHTING cell, not a step past it ---------------------
  const sightMatch = fresh("1986", sites);
  const scout = plant(sightMatch, "blue", 150, 60, "blue:pb378-scout");
  const spotX = (Number(scout.x) + 1) % 320;
  const spotY = Number(scout.y);
  sightMatch.pieces.push({ id: "red:pb378-scout", side: "red", kind: "infantry", domain: "land", x: spotX, y: spotY });
  const sightLines = logLines(sightMatch, "blue", [], 8).filter((line) => /in sight/.test(line.text));
  const spot = sightLines.find((line) => Number(line.x) === spotX && Number(line.y) === spotY);
  must(spot, "a spotted enemy must carry the cell it is standing on (" + spotX + "," + spotY + "): " + brief(sightLines));
  must(spot.tag === "spotted", "the sighting keeps its warning tag: " + brief([spot]));

  // ---- 4. PD-4: THE FIRST FIGHT IS PER PIECE (PM 11032/11038, frodo 11037 a-e) ---------------
  // "whenever your units engage for the first time" (manual L351) is per unit, not once per match.
  // Three arms tell the two readings apart: A's first fight (cell), A's later fight (none), and B's
  // first fight IN THE SAME ROUND as A's (cell) - a once-per-match reading reds only the B arm.
  const engageMatch = fresh("1986", sites);
  engageMatch.pieces.push({ id: "blue:pb378-a", side: "blue", kind: "infantry", domain: "land", x: 100, y: 50 });
  engageMatch.pieces.push({ id: "blue:pb378-b", side: "blue", kind: "infantry", domain: "land", x: 120, y: 50 });
  engageMatch.round = 12;
  engageMatch.firstFight = { "blue:pb378-a": 12, "blue:pb378-b": 12 };
  const engageA = { type: "engage", side: "blue", pieceId: "blue:pb378-a", kind: "infantry", targetKind: "infantry", x: 100, y: 50, round: 12 };
  const engageB = { ...engageA, pieceId: "blue:pb378-b", x: 120, y: 50 };
  const round12 = logLines(engageMatch, "blue", [engageA, engageB], 12).filter((line) => /engaged/.test(line.text));
  must(round12.length === 2, "two pieces' first engagements are two lines: " + brief(round12));
  must(round12.every((line) => hasCell(line)),
    "BOTH pieces' first fights carry their cell, B's in the SAME round as A's (a once-per-match reading reds here): " + brief(round12));
  must(Number(round12[0].x) === 100 && Number(round12[1].x) === 120,
    "each piece's own first-fight cell is its own: " + brief(round12));

  engageMatch.round = 13;
  const laterA = logLines(engageMatch, "blue", [{ ...engageA, at: { x: 110, y: 50 }, round: 13 }], 13)
    .filter((line) => /engaged/.test(line.text));
  must(laterA.length === 1, "A's later engagement is still reported: " + brief(laterA));
  must(!hasCell(laterA[0]), "A's SECOND fight is not a crisis and carries no cell: " + brief(laterA));

  // One piece's engage and shot in one round are ONE crisis row, not two rows at the same cell.
  const sameRound = logLines(engageMatch, "blue", [
    { ...engageA, round: 12 },
    { type: "shot", side: "blue", pieceId: "blue:pb378-a", target: "red:pb378", attackerKind: "infantry",
      targetKind: "infantry", amount: 2, strength: 8, round: 12, at: { x: 100, y: 50 } },
  ], 12).filter((line) => /engaged|landed/.test(line.text));
  must(sameRound.filter((line) => hasCell(line)).length === 1,
    "one piece's engage + shot in one round is ONE crisis line: " + brief(sameRound));

  // PD-4 (f): a city's militia is not a board piece, so it never raises a first-engagement crisis.
  const militiaEvent = { type: "shot", side: "red", pieceId: "militia:site-4", target: "blue:pb378-a",
    attackerKind: "infantry", targetKind: "infantry", amount: 1, strength: 7, round: 12, at: { x: 4, y: 4 } };
  const militiaLines = logLines(engageMatch, "blue", [militiaEvent], 12);
  must(militiaLines.every((line) => !hasCell(line)),
    "a militia shot is not a first engagement and carries no cell: " + brief(militiaLines));

  const stamped = { round: 12, pieces: engageMatch.pieces, firstFight: {} };
  stampFirstFights(stamped, [engageA, militiaEvent]);
  must(stamped.firstFight["blue:pb378-a"] === 12, "a board piece's first fight is stamped: " + JSON.stringify(stamped.firstFight));
  must(stamped.firstFight["militia:site-4"] === undefined, "a militia id is never stamped (PD-4 f): " + JSON.stringify(stamped.firstFight));
  // A match is round-tripped through slots.mjs packMatch/unpackMatch (JSON): the stamp must survive
  // it. A Set would come back {} - the reason the map is a plain object.
  const reloaded = JSON.parse(JSON.stringify(stamped.firstFight));
  must(reloaded["blue:pb378-a"] === 12, "the per-piece stamp survives a save/resume: " + JSON.stringify(reloaded));

  // The first shot is the same class. One line for the round's exchange, and it carries the cell.
  const shotMatch = fresh("1986", sites);
  shotMatch.firstFight = { "blue:pb378": 20 };
  const shot = {
    type: "shot", side: "blue", pieceId: "blue:pb378", target: "red:pb378",
    attackerKind: "infantry", targetKind: "infantry", amount: 2, strength: 8, round: 20, at: { x: 101, y: 51 },
  };
  const firstShot = logLines(shotMatch, "blue", [shot], 20).filter((line) => /landed/.test(line.text));
  must(firstShot.length === 1, "the first shot must produce one line: " + brief(firstShot));
  must(hasCell(firstShot[0]) && Number(firstShot[0].x) === 101 && Number(firstShot[0].y) === 51,
    "the first shot must carry its own cell: " + brief(firstShot));

  // ---- 5. the rest of the log stays jump-free -----------------------------------------------
  const quietMatch = fresh("1986", sites);
  const transfer = logLines(quietMatch, "blue", [{ type: "transfer", side: "blue", kind: "infantry", x: 10, y: 10 }], 9);
  must(transfer.length === 1, "a transfer must still be reported: " + brief(transfer));
  must(!hasCell(transfer[0]), "a transfer is not a crisis and must carry no cell: " + brief(transfer));

  const ceasefire = logLines(quietMatch, "blue", [{ type: "ceasefire", side: "blue" }], 10);
  must(ceasefire.every((line) => !hasCell(line)), "peace text must carry no cell: " + brief(ceasefire));
}
