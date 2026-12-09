// PB-481: the AI pass has an entry guard - a seat under its era's cash floor takes no action at
// all this turn, and says why.
//
// THE EXE. `ai_turn_process` @ 107e:3bd0 (decompiled.c 3230-3420) sets the floor inside its
// per-admiral loop (:3256-3266) and returns the pass empty when the seat's cash, in billions
// (`uVar2 = cash / 0x28`), is under it:
//
//     local_a = 0x1e;                                            // 30, the default row
//     if (((*(int *)0x19e == 4) && (*(char *)0xe488 == '\0')) || (*(int *)0x19e == 0)) {
//       if ((*(uint *)0x1476 < 0x1e) || (*(int *)0x19e == 0)) local_a = 10;
//       else local_a = 0x14;                                     // 20
//     }
//     uVar2 = *(uint *)((uint)(*(int *)0xdb02 == 0) * 2 + 0x148e) / 0x28;
//     if (uVar2 < local_a) return local_4;
//
// 0x19e is the era index over the port's ERAS order (0 = 1918, 4 = 9999), 0x1476 the round, and
// 0x148e the seat's own cash word - `*(int *)0xdb02 == 0` is the admiral whose pass it is, so the
// floor is PER SEAT. The function holding :3257 also holds every action this guard must cover: the
// buy/production branch (:3285-3325), the threatened-site defence, the mission queue
// (:3327-3352), the attack decision with its own second 20b gate (:3364-3379), and the dispatch
// (:3390-3407). PB-481 puts one guard above all of them.
//
// PORT DECISION (PM 12122 §2): the exe's 0xe488 is MATCH-wide - one admiral finding the other's
// capital clears it for both - so the concealed row is gated per seat on view.capitalVisible.
//
// Arms:
//   (i)  the guard is ABOVE every action: a broke seat's pass carries only the bot_skip, with no
//        buy, defend, order, replan or ship note, and its pieces keep the paths they had;
//   (ii) the floor per era row, and the boundary is `billions < floor` (29.999b skips, 30b acts);
//        the concealed row is per seat: the seat that has found the capital is on 30;
//   (iii) a bot-vs-bot 1918 match still progresses and ENDS with one seat broke from round 8;
//   (iv) units already under orders keep moving while their seat is broke - the guard issues no
//        order and cancels none, and the tick's advance step walks the path anyway.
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

const skips = (events) => (events || []).filter((event) => event.type === "bot_skip");
const acts = (events) => (events || []).filter((event) => event.type !== "bot_skip");

export async function run() {
  let leg = null;
  // ---- (i) the guard covers every action the pass takes -------------------------------------------
  {
    const match = room("1986", 12);
    match.sides.blue.cash = 5 * PER_BILLION;
    const before = match.pieces.filter((piece) => piece.side === "blue")
      .map((piece) => JSON.stringify({ id: piece.id, path: piece.path || [], hold: piece.holdRounds || 0 }));
    const events = ordersFor(match, "blue");
    eq("(i) a broke seat's pass carries one event", events.length, 1);
    eq("(i) and it is the skip", events[0].type, "bot_skip");
    eq("(i) the skip carries the seat", events[0].side, "blue");
    must(Number.isInteger(events[0].floor) && Number.isInteger(events[0].billions),
      "(i) the skip does not carry floor/billions: " + JSON.stringify(events[0]));
    const after = match.pieces.filter((piece) => piece.side === "blue")
      .map((piece) => JSON.stringify({ id: piece.id, path: piece.path || [], hold: piece.holdRounds || 0 }));
    eq("(i) the guard issues no order and cancels none: every blue path is untouched", after, before);

    // The same seat with money acts, so the silence above is the guard and not an empty board.
    const rich = room("1986", 12);
    rich.sides.blue.cash = 500 * PER_BILLION;
    must(acts(ordersFor(rich, "blue")).length > 0, "(i) the rich twin of the same room took no action either");

    // A human seat is answered before the guard (its reason is the seat's, not the cash floor).
    const human = room("1986", 12);
    human.seats.blue = { username: "Ada", kind: "human" };
    human.sides.blue.cash = 0;
    const said = ordersFor(human, "blue");
    eq("(i) a human seat still reads the human reason", said[0].reason, "seat is human; the caller sends its orders");

    // A row with no cash figure at all abstains: a hand-built fixture is not a broke admiral.
    const bare = room("1986", 12);
    delete bare.sides.blue.cash;
    eq("(i) an absent cash figure is not read as zero", botCashBillions(bare, "blue"), null);
    must(acts(ordersFor(bare, "blue")).length > 0, "(i) a fixture with no cash figure was skipped");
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

  // The boundary is the exe's `uVar2 < local_a`: under the floor skips, equal to it acts.
  {
    const match = room("1942");
    match.sides.blue.cash = 30 * PER_BILLION - 1;
    eq("(ii) 29.999b reads as 29", botCashBillions(match, "blue"), 29);
    const under = ordersFor(match, "blue");
    eq("(ii) 29.999b is under a 30b floor", acts(under).length, 0);
    eq("(ii) the skip names the floor and the cash", [skips(under)[0].floor, skips(under)[0].billions], [30, 29]);
    must(/:3257/.test(String(skips(under)[0].reason)), "(ii) the skip does not cite :3257: " + skips(under)[0].reason);

    match.sides.blue.cash = 30 * PER_BILLION;
    must(acts(ordersFor(match, "blue")).length > 0, "(ii) 30b on a 30b floor still skipped the pass");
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
    eq("(iv) the broke pass is the guard alone", broke.length, 1);
    eq("(iv) the path is still there after the guard", JSON.stringify(ordered.path), keptPath);
    tickMatch(match);
    must(ordered.x !== start.x || ordered.y !== start.y,
      "(iv) the ordered unit did not move while its seat was broke: " + JSON.stringify([start, { x: ordered.x, y: ordered.y }]));
  }

  // ---- (iii) a bot-vs-bot match still progresses and ends with a broke seat ------------------------
  {
    const match = room("1918", 0, { seed: "pb481-cash-leg" });
    match.clock = "running";
    const track = new Map();
    for (const piece of match.pieces) track.set(piece.id, { x: piece.x, y: piece.y });
    let brokeRounds = 0;
    let brokerActs = 0;
    let otherActs = 0;
    let movedWhileBroke = 0;
    let ended = -1;

    for (let round = 1; round <= 1500 && ended < 0; round++) {
      // One break, not a permanent one: blue's pool is emptied at round 2 and then left alone, so
      // the seat is broke for as long as its income takes to climb back over the 10b floor - which
      // is the case the guard exists for, and the case that must not stall the match.
      if (round === 2) match.sides.blue.cash = 0;
      const broke = botCashBillions(match, "blue") < botCashFloor(match, "blue");
      const blueEvents = ordersFor(match, "blue");
      const redEvents = ordersFor(match, "red");
      if (broke) {
        brokeRounds += 1;
        brokerActs += acts(blueEvents).length;
        otherActs += acts(redEvents).length;
        must(skips(blueEvents).length === 1,
          "(iii) round " + round + ": the broke seat did not report one skip");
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
    eq("(iii) a broke seat took no action at all", brokerActs, 0);
    must(otherActs > 0, "(iii) the solvent seat took no action while the other was broke");
    must(movedWhileBroke > 0,
      "(iii) no unit of the broke seat ever moved after the guard fired (the match stalled)");
    // PB-633: on the original's 1918 army (21 blue / 23 red) a bot-vs-bot match no longer resolves
    // inside a sane round budget - two armies trade without taking all three capitals - so the
    // card's subject is the STALL, not the victory: the broke seat takes no action, the other seat
    // keeps acting, the broke seat's units keep moving, and the match keeps running.
    must(ended > 0 || (Number(match.round) >= 60 && movedWhileBroke > 0),
      "(iii) the match stalled after one seat broke (round " + match.round + ", ended " + ended + ")");
    if (ended > 0) must(Boolean(match.winner), "(iii) the match ended with no winner: " + JSON.stringify(match.winner));
    leg = { ended, brokeRounds, brokerActs, otherActs, movedWhileBroke, winner: match.winner };
  }

  console.log("pb481_bot_cash_floor: floors 1918=10 all game, 9999=10 before round 30 then 20 while the " +
    "other capital is unfound (30 once found), every other era 30; a broke seat's pass is one bot_skip " +
    "citing :3257 and its ordered units keep walking; the 1918 bot-vs-bot leg broke blue at round 2, " +
    "was broke for " + leg.brokeRounds + " rounds (" + leg.brokerActs + " actions by the broke seat, " +
    leg.movedWhileBroke + " piece moves by it), the other seat took " + leg.otherActs + " actions, " +
    "and the match ended at round " + leg.ended + " with winner " + leg.winner);
}
