// PB-481 RE-CUT to PB-797: the era cash floor is a BUY gate, not a pass gate.
//
// This node shipped asserting PB-481's reading - "a seat under its era's cash floor takes no action
// at all this turn". PB-797 (PM 16134 item 1) ruled that reading superseded, on the same
// instructions: inside `ai_turn_process @ 107e:3bd0` the floor's ONLY return is `return local_4`
// (decompiled.c :3266, the test at :3257) - the count of units bought, which 0bd6:1218 adds back
// into `local_c`. So a floor hit ends the BUYING and the pass runs: the threatened-site defence, the
// air tail and the march still issue.
//
// What survives from PB-481 and is still graded here:
//   (i)  a seat under the floor takes no BUY - and the pass is not truncated: it still files orders,
//        it still carries the floor note, and it cancels none of the paths the seat already had;
//   (ii) the floor per era row (1918 = 10 all game; 9999 = 10 before round 30 then 20 while the
//        other capital is unfound, 30 once found; every other era 30), the exe's strict `<`
//        boundary at 29.999b vs 30b, and the per-seat gate on the exported capitalVisible;
//   (iii) a 1918 bot-vs-bot leg still progresses with one seat broke - and the broke seat now keeps
//        acting (it marches) while buying nothing;
//   (iv) units already under orders keep moving.
//
// Changed pins, and why (the re-cut this node owes PB-797):
//   * "(i) a broke seat's pass carries one event / the guard issues no order" -> a broke seat's pass
//     carries the floor note AND orders; the withdrawn pin is the empty pass, and what replaces it
//     is "no bot_buy and no path cleared".
//   * "(ii) the skip names the floor and the cash" -> the note is a buy note now (buysFloored).
//   * "(ii) the skip does not cite :3257" -> it cites :3266, the return, and not the retired
//     pass-level sentence.
//   * "(iii) a broke seat took no action at all" -> a broke seat took no BUY (brokerBuys === 0) and
//     its actions are counted, not required to be zero.
//   * "(iv) the broke pass is the guard alone" -> the broke pass carries the note and no buy.
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { botCashBillions, botCashFloor, ordersFor } from "../../server/bot.mjs";
import { tickMatch } from "../../server/tick.mjs";

export const name = "pb481_bot_cash_floor";

const PER_BILLION = 1000; // config money.perBillion

function fail(message) {
  throw new Error("pb481: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": expected " + b + ", got " + a);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function room(era, round = 0, options = {}) {
  const match = openMatch(era, matchSites(era), options);
  seedOwners(match);
  match.seats = { blue: { username: "Bot", kind: "bot" }, red: { username: "Bot", kind: "bot" } };
  match.clock = "running";
  match.round = round;
  return match;
}

const isNote = (event) => event && event.type === "bot_skip" && event.buysFloored === true;
const notes = (events) => (events || []).filter(isNote);
const buys = (events) => (events || []).filter((event) => event && event.type === "bot_buy");
const acts = (events) => (events || []).filter((event) => event && !isNote(event));

export async function run() {
  let leg = null;
  // ---- (i) the floor ends the buying; the pass still acts ----------------------------------------
  {
    const match = room("1986", 12);
    match.sides.blue.cash = 5 * PER_BILLION;
    const before = match.pieces.filter((piece) => piece.side === "blue")
      .map((piece) => JSON.stringify({ id: piece.id, path: piece.path || [], hold: piece.holdRounds || 0 }));
    const events = ordersFor(match, "blue");
    eq("(i) a seat under the floor bought nothing", buys(events).length, 0);
    eq("(i) and it says why, once", notes(events).length, 1);
    const note = notes(events)[0];
    eq("(i) the note carries the seat", note.side, "blue");
    must(Number.isInteger(note.floor) && Number.isInteger(note.billions),
      "(i) the note does not carry floor/billions: " + JSON.stringify(note));
    must(/:3266/.test(String(note.reason)),
      "(i) the note does not cite the balance return at :3266: " + note.reason);
    must(!/:3257 returns the pass|the pass returns at :3257/.test(String(note.reason)),
      "(i) the note still carries PB-481's retired pass-level sentence: " + note.reason);
    must(acts(events).length >= 1,
      "(i) the pass was truncated: a floored seat's only event is the note (" + JSON.stringify(events) + ")");
    // The pass issues orders; it never CANCELS one. Every path the seat held before is still held.
    for (const row of before) {
      const piece = JSON.parse(row);
      const now = match.pieces.find((unit) => unit.id === piece.id);
      must(now, "(i) the pass removed piece " + piece.id);
      if (piece.path.length) {
        eq("(i) the pass cleared the path of " + piece.id, JSON.stringify(now.path || []), JSON.stringify(piece.path));
      }
    }

    // The same seat with money buys, so the silence above is the floor and not an empty board.
    const rich = room("1986", 12);
    rich.sides.blue.cash = 500 * PER_BILLION;
    must(buys(ordersFor(rich, "blue")).length >= 1, "(i) the rich twin of the same room bought nothing either");
    must(notes(ordersFor(rich, "blue")).length === 0, "(i) the rich twin filed a floor note");

    // A human seat is answered before the floor (its reason is the seat's, not the cash word).
    const human = room("1986", 12);
    human.seats.blue = { username: "Ada", kind: "human" };
    human.sides.blue.cash = 0;
    const said = ordersFor(human, "blue");
    eq("(i) a human seat still reads the human reason", said[0].reason, "seat is human; the caller sends its orders");

    // A row with no cash figure at all abstains: a hand-built fixture is not a broke admiral.
    const bare = room("1986", 12);
    delete bare.sides.blue.cash;
    eq("(i) an absent cash figure is not read as zero", botCashBillions(bare, "blue"), null);
    must(notes(ordersFor(bare, "blue")).length === 0, "(i) a fixture with no cash figure was floored");
  }

  // ---- (ii) the floor per era row ----------------------------------------------------------------
  const ROWS = [
    // era, round, expected floor
    ["1918", 0, 10], ["1918", 29, 10], ["1918", 30, 10], ["1918", 100, 10],
    ["1942", 0, 30], ["1942", 40, 30],
    ["1986", 0, 30], ["1986", 40, 30],
    ["2023", 0, 30], ["2023", 40, 30],
    ["9999", 0, 10], ["9999", 29, 10], ["9999", 30, 20], ["9999", 100, 20],
  ];
  const seen = ROWS.map(([era, round]) => {
    const match = room(era, round);
    const floor = botCashFloor(match, "blue");
    eq("(ii) " + era + " round " + round + " floor", floor, ROWS.find((row) => row[0] === era && row[1] === round)[2]);
    return floor;
  });
  must(seen.length === ROWS.length, "(ii) a row did not run");

  // The concealed row is PER SEAT on the exported predicate: the seat that has found the other
  // capital is on the full 30 from round 0, the seat that has not is on 10.
  {
    const match = room("9999", 0);
    eq("(ii) an unfound capital is on the concealed row", botCashFloor(match, "blue"), 10);
    match.seen = { blue: true };
    eq("(ii) the seat that found the capital takes the default row", botCashFloor(match, "blue"), 30);
    eq("(ii) the other seat is still on the concealed row", botCashFloor(match, "red"), 10);
    match.seen = { blue: true, red: true };
    match.round = 40;
    eq("(ii) both seats found: both rows are 30 past round 30", [botCashFloor(match, "blue"), botCashFloor(match, "red")], [30, 30]);
  }

  // The boundary is the exe's `uVar2 < local_a`: under the floor buys nothing, equal to it buys.
  {
    const match = room("1942");
    match.sides.blue.cash = 30 * PER_BILLION - 1;
    eq("(ii) 29.999b reads as 29", botCashBillions(match, "blue"), 29);
    const under = ordersFor(match, "blue");
    eq("(ii) 29.999b bought nothing", buys(under).length, 0);
    eq("(ii) the note names the floor and the cash", [notes(under)[0].floor, notes(under)[0].billions], [30, 29]);

    match.sides.blue.cash = 30 * PER_BILLION;
    // ONE pass: the first buy already drops the bank to 20b, so a second read would be floored.
    const at = ordersFor(match, "blue");
    eq("(ii) 30b is not under a 30b floor: no note", notes(at).length, 0);
    must(buys(at).length >= 1, "(ii) 30b on a 30b floor bought nothing");
  }

  // ---- (iv) units already under orders keep moving ------------------------------------------------
  {
    const match = room("1942", 20);
    // Order while solvent, then break the seat and tick. The pass spends its first action on the
    // buy and the defence, so take the piece it actually put on a path.
    const first = ordersFor(match, "blue");
    must(acts(first).length > 0, "(iv) the solvent pass issued nothing to march");
    const ordered = match.pieces.find((piece) => piece.side === "blue" && Array.isArray(piece.path) && piece.path.length > 0);
    must(Boolean(ordered), "(iv) the solvent pass left no blue piece on a path");
    const start = { x: ordered.x, y: ordered.y };
    ordered.meter = 80; // PB-670: the piece's own meter, so a broke seat's order still walks
    const keptPath = JSON.stringify(ordered.path);

    match.sides.blue.cash = 0;
    const broke = ordersFor(match, "blue");
    eq("(iv) the broke pass bought nothing", buys(broke).length, 0);
    eq("(iv) and the broke pass carries its note", notes(broke).length, 1);
    eq("(iv) the path is still there after the pass", JSON.stringify(ordered.path), keptPath);
    tickMatch(match);
    must(ordered.x !== start.x || ordered.y !== start.y,
      "(iv) the ordered unit did not move while its seat was broke: " + JSON.stringify([start, { x: ordered.x, y: ordered.y }]));
  }

  // ---- (iii) a bot-vs-bot match still progresses with a broke seat ---------------------------------
  {
    const match = room("1918", 0, { seed: "pb481-cash-leg" });
    match.clock = "running";
    const track = new Map();
    for (const piece of match.pieces) track.set(piece.id, { x: piece.x, y: piece.y });
    let brokeRounds = 0;
    let brokeBuys = 0;
    let brokeActs = 0;
    let otherActs = 0;
    let movedWhileBroke = 0;
    let ended = -1;

    for (let round = 1; round <= 1500 && ended < 0; round++) {
      // One break, not a permanent one: blue's pool is emptied at round 2 and then left alone, so
      // the seat is broke for as long as its income takes to climb back over the 10b floor - which
      // is the case the floor exists for, and the case that must not stall the match.
      if (round === 2) match.sides.blue.cash = 0;
      const broke = botCashBillions(match, "blue") < botCashFloor(match, "blue");
      const blueEvents = ordersFor(match, "blue");
      const redEvents = ordersFor(match, "red");
      if (broke) {
        brokeRounds += 1;
        brokeBuys += buys(blueEvents).length;
        brokeActs += acts(blueEvents).length;
        otherActs += acts(redEvents).length;
        must(notes(blueEvents).length === 1,
          "(iii) round " + round + ": the broke seat did not report one floor note");
      }
      // Positions before the tick, so a move is attributed to this round.
      const before = new Map(match.pieces.map((piece) => [piece.id, { x: piece.x, y: piece.y }]));
      tickMatch(match);
      if (broke) {
        for (const piece of match.pieces) {
          if (piece.side !== "blue") continue;
          const was = before.get(piece.id);
          if (!was) continue;
          if (was.x !== piece.x || was.y !== piece.y) movedWhileBroke += 1;
        }
      }
      if (match.over) ended = round;
    }

    must(brokeRounds >= 1, "(iii) the leg never actually broke a seat");
    eq("(iii) a broke seat bought nothing", brokeBuys, 0);
    must(otherActs > 0, "(iii) the solvent seat took no action while the other was broke");
    must(movedWhileBroke > 0,
      "(iii) no unit of the broke seat ever moved after the floor fired (the match stalled)");
    // PB-633: on the original's 1918 army (21 blue / 23 red) a bot-vs-bot match no longer resolves
    // inside a sane round budget - two armies trade without taking all three capitals - so the
    // card's subject is the STALL, not the victory.
    must(ended > 0 || (Number(match.round) >= 60 && movedWhileBroke > 0),
      "(iii) the match stalled after one seat broke (round " + match.round + ", ended " + ended + ")");
    if (ended > 0) must(Boolean(match.winner), "(iii) the match ended with no winner: " + JSON.stringify(match.winner));
    leg = { ended, brokeRounds, brokeBuys, brokeActs, otherActs, movedWhileBroke, winner: match.winner };
  }

  console.log("pb481_bot_cash_floor: floors 1918=10 all game, 9999=10 before round 30 then 20 while the " +
    "other capital is unfound (30 once found), every other era 30; the floor ends BUYING only (PB-797): " +
    "a seat under it buys nothing, cites :3266 and still marches, defends and flies; the 1918 bot-vs-bot " +
    "leg broke blue at round 2, was broke for " + leg.brokeRounds + " rounds (" + leg.brokeBuys + " buys, " +
    leg.brokeActs + " actions by the broke seat), " + leg.movedWhileBroke + " piece moves by it, the other " +
    "seat took " + leg.otherActs + " actions, and the match ended at round " + leg.ended + " with winner " +
    leg.winner);
}
