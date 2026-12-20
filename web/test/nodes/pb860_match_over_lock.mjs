// PB-860: a finished match stays finished, and a capital win ends it for BOTH seats.
//
// Manual p.6/p.18: "The object of any scenario of Command HQ is to capture all of the Capital
// Cities on the map". capital_win.mjs already grades the victory rule in depth (seeded holders,
// one capture at a time, the driven 1942 march, the result and its sentences). pb303_endgame
// grades the loser's seat, the frozen tick and the save/reload round trip. pb465 grades the end
// sentences. pb414 grades the order frame refused after a RESIGN, and pb145/pb147 pin the page's
// over-guard as shipped source strings.
//
// What nobody grades behaviourally is the server-side match-over LOCK on the capital-win path
// and the loser's seat on a RED capital win:
//
//   (1) the victory check itself, re-pinned for the mutants: all-but-one capitals do not end the
//       match; the last capital does, with a capital reason. Blue wins and red wins.
//   (2) the lock: on a finished match, issueOrder / transferPiece / setStartingDestination /
//       entrench / buy are each refused with their exact sentence, the clock does not advance,
//       and the board, the sites, the purses and the winner are byte-identical afterwards.
//   (3) seat symmetry: both seats of a finished match read over=true, the same winner and the
//       same last capital - the losing seat is told the same fact the winner is.
//
// UNVERIFIED (manual silent, product rule observed): a capital with no holder, or a missing
// entry in the capital set, blocks the win (checkWin returns null on both). Multi-capital sides
// and neutral capitals are not settled by p.6/p.18; this node pins the product's behaviour, not
// a manual claim.
//
// Save/resume persistence of a finished capital win is graded by pb303_endgame (saveRoom ->
// loadRooms -> same reason, same last capital, same end sentence); not repeated here.

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { issueOrder, transferPiece, setStartingDestination, entrench } from "../../server/move.mjs";
import { buy } from "../../server/economy.mjs";
import { checkWin, tickMatch } from "../../server/tick.mjs";
import { forSeat, resultOf } from "../../server/view.mjs";

export const name = "pb860_match_over_lock";

function siteId(match, id) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(id));
  if (!site) throw new Error("node test pb860: the match has no site " + id);
  return site;
}

function probe(id, side, site) {
  return { id, side, domain: "land", kind: null, x: site.x, y: site.y, path: [] };
}

// One land piece takes one capital by standing on it - capital_win's own write path, kept
// identical so the two nodes cannot drift on what a capture is.
function take(match, side, id) {
  const site = siteId(match, id);
  const piece = probe(side + ":probe:" + id, side, site);
  const kept = match.pieces;
  match.pieces = [piece];
  const { events } = tickMatch(match);
  match.pieces = kept;
  const capture = (events || []).find((event) => event.type === "capture" && Number(event.site) === Number(id));
  if (!capture) {
    throw new Error("node test pb860: standing a " + side + " piece on capital " + id +
      " produced no capture: " + JSON.stringify(events));
  }
  return capture;
}

// The whole board a player could see: every piece and where it stands, every site's holder,
// both purses, and the match's own verdict fields. The lock is real only if none of it moves.
function snapshot(match) {
  return JSON.stringify({
    round: match.round,
    over: match.over,
    winner: match.winner ?? null,
    pieces: (match.pieces || []).map((unit) => [unit.id, unit.side, unit.kind, unit.x, unit.y]),
    sites: (match.sites || []).map((site) => [site.id, site.owner ?? null]),
    sides: match.sides ?? null,
  });
}

// A command is tried behind a catch so a mutant that lets it run wild dies on THIS arm's
// sentence, not on a stack trace before any assertion prints.
function attempt(fail, arm, label, call) {
  try {
    return call();
  } catch (error) {
    fail("PB860" + arm + ": " + label + " threw instead of being refused: " + (error && error.message));
    return null;
  }
}

export async function run(ctx) {
  const { fail } = ctx;

  // ---- (1) the victory check: all-but-one holds nothing, the last capital decides -----------
  const blue = openMatch("1942", matchSites("1942"));
  blue.clock = "running";
  take(blue, "blue", 11);
  if (blue.over) fail("PB860(1): the first capital taken ended the match");
  take(blue, "blue", 17);
  if (blue.over) fail("PB860(1): two of red's three capitals ended the match");
  if (checkWin(blue) !== null) {
    fail("PB860(1): blue holds five of six capitals and checkWin says " + checkWin(blue) + " won");
  }
  const third = take(blue, "blue", 35);
  if (!blue.over) fail("PB860(1): blue holds every capital and the match is not over");
  if (blue.winner !== "blue") fail("PB860(1): blue holds every capital, winner reads " + blue.winner);
  if (!blue.winReason || blue.winReason.kind !== "capitals") {
    fail("PB860(1): no capital reason on the match: " + JSON.stringify(blue.winReason));
  }
  if (Number(blue.winReason.siteId) !== Number(third.site)) {
    fail("PB860(1): the reason names capital " + blue.winReason.siteId + ", the last capture was " + third.site);
  }

  // The same rule, red side: blue's three capitals, two and still running, then the third.
  const red = openMatch("1942", matchSites("1942"));
  red.clock = "running";
  take(red, "red", 10);
  if (red.over) fail("PB860(1r): the first capital taken ended the match");
  take(red, "red", 62);
  if (red.over) fail("PB860(1r): two of blue's three capitals ended the match");
  if (checkWin(red) !== null) fail("PB860(1r): red holds five of six and checkWin says " + checkWin(red) + " won");
  take(red, "red", 63);
  if (!red.over) fail("PB860(1r): red holds every capital and the match is not over");
  if (red.winner !== "red") fail("PB860(1r): red holds every capital, winner reads " + red.winner);
  if (!red.winReason || red.winReason.kind !== "capitals") {
    fail("PB860(1r): no capital reason on the match: " + JSON.stringify(red.winReason));
  }

  // ---- (2) the lock: nothing moves, nothing is spent, the clock does not run -----------------
  const before = snapshot(blue);
  const anyPiece = (blue.pieces || [])[0];
  if (!anyPiece) fail("PB860(2): the finished match has no pieces to lock against");

  const order = attempt(fail, "(2)", "issueOrder",
    () => issueOrder(blue, "blue", anyPiece.id, anyPiece.x + 1, anyPiece.y));
  if (!order || order.error !== "This match is over.") {
    fail("PB860(2): an order after the end reads " + JSON.stringify(order));
  }

  const transfer = attempt(fail, "(2)", "transferPiece",
    () => transferPiece(blue, "blue", anyPiece.id, anyPiece.x + 1, anyPiece.y));
  if (!transfer || transfer.error !== "This match is over.") {
    fail("PB860(2): a transfer after the end reads " + JSON.stringify(transfer));
  }

  const destination = attempt(fail, "(2)", "setStartingDestination",
    () => setStartingDestination(blue, "blue", anyPiece.id, anyPiece.x + 1, anyPiece.y));
  if (!destination || destination.error !== "This match is over.") {
    fail("PB860(2): a destination after the end reads " + JSON.stringify(destination));
  }

  const dug = attempt(fail, "(2)", "entrench", () => entrench(blue, "blue", anyPiece.id));
  if (!dug || dug.error !== "The match is over.") {
    fail("PB860(2): an entrench after the end reads " + JSON.stringify(dug));
  }

  const cashBefore = blue.sides && blue.sides.blue ? blue.sides.blue.cash : null;
  const purchase = attempt(fail, "(2)", "buy", () => buy(blue, "blue", "tank", anyPiece.x, anyPiece.y));
  if (!purchase || purchase.error !== "The match is over.") {
    fail("PB860(2): a buy after the end reads " + JSON.stringify(purchase));
  }
  const cashAfter = blue.sides && blue.sides.blue ? blue.sides.blue.cash : null;
  if (cashBefore !== cashAfter) {
    fail("PB860(2): a refused buy moved the purse " + cashBefore + " -> " + cashAfter);
  }

  const frozenRound = blue.round;
  const tick = attempt(fail, "(2)", "tickMatch", () => tickMatch(blue));
  if (tick && (tick.events || []).length) {
    fail("PB860(2): a finished match still ran " + (tick.events || []).length + " events");
  }
  if (blue.round !== frozenRound) {
    fail("PB860(2): a finished match advanced the clock " + frozenRound + " -> " + blue.round);
  }
  if (blue.winner !== "blue") fail("PB860(2): the locked match renamed its winner " + blue.winner);

  const after = snapshot(blue);
  if (after !== before) {
    fail("PB860(2): the board moved after the end:\n  before " + before + "\n  after  " + after);
  }

  // ---- (3) seat symmetry: both seats, both winners, the same last capital -------------------
  for (const [match, winner, loser] of [[blue, "blue", "red"], [red, "red", "blue"]]) {
    const home = forSeat(match, winner);
    const away = forSeat(match, loser);
    if (home.over !== true || away.over !== true) {
      fail("PB860(3): the finished match reads over " + JSON.stringify(home.over) + "/" + JSON.stringify(away.over));
    }
    if (home.winner !== winner || away.winner !== winner) {
      fail("PB860(3): the seats disagree on the winner: " + JSON.stringify(home.winner) + " / " + JSON.stringify(away.winner));
    }
    const homeResult = resultOf(match);
    if (!homeResult || homeResult.reason !== "capitals") {
      fail("PB860(3): the result has no capital reason: " + JSON.stringify(homeResult));
    }
    if (!away.result || away.result.reason !== "capitals") {
      fail("PB860(3): the losing seat is not told the cause: " + JSON.stringify(away.result));
    }
    if (!away.result || !away.result.lastCapital ||
        String(away.result.lastCapital.name) !== String(homeResult.lastCapital && homeResult.lastCapital.name)) {
      fail("PB860(3): the losing seat's last capital differs from the winner's: " +
        JSON.stringify(away.result && away.result.lastCapital) + " vs " +
        JSON.stringify(homeResult.lastCapital));
    }
  }

  console.log("pb860_match_over_lock: all-but-one holds nothing, the last capital decides for both sides, " +
    "the finished match locks its board and its clock, and both seats read the same winner");
}