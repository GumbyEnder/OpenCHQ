// Node test: PB-940 — the AI buy's GATE ORDER: the money gate (a silent refusal), the
// free-unit-slot gate (the bot_skip diagnostic), and the order the two run in — money read
// first, slot second, a full board refusing the buy outright.
// Manual p.17: "For all scenarios, you are allowed to adjust the amount of money with which
// your opponent begins the game. This can be useful as a handicapping device." The opponent's
// pool is the player's knob; the AI must respect whatever pool it is given — a cash-short bot
// buys nothing, and the record table full refuses the buy instead of queueing it.
//
// Seam (a) of PB-940 ("computer opponent unit purchases respecting pool funds and city
// readiness"), the slice NO existing guard or battery touches:
//   - t032_buy_draw_site (PB-262) pins the readiness/level/anchor axis of the same call: L4
//     refuses an unready site, level 5 plus the intent flag buys there, the callers arm refuses
//     a non-bot level-5 caller, and botBuy's L5 anchor wiring. Its fixtures are always cash-rich
//     and far from the record cap, so the money and slot gates never run under test there.
//   - pb481_bot_cash_floor pins botCashFloor, the ai_turn_process purchase-loop floor
//     (PB-791/797, docs/re/AI.md 11a) — a different function on a different pass.
//   - pb499_unit_cap / pb902_buy_panel_guards / pb934 pin buy()'s own pool refusal and the
//     record cap on the player-facing path; the economy-side pool gate is owned by that line.
//   - ordersFor's node guards pin the wiring around the buy; none of them arms botBuy's own
//     gates. hasFreeUnitSlot is referenced by ZERO node files tree-wide before this one, and
//     UNIT_RECORDS carries zero mutants.
// This pin grades botBuy's own gate cluster, in the original's order. bot.mjs cites the order at
// the gate: "1629, in the original's order: paused/film (1620), money on the 40-divisor scale
// (1621-1627), the price byte (1628), then the free slot. A full board refuses the buy
// outright." economy.mjs's buy() carries the same order for the player path ("PB-499: money
// first, then the shared record table - the exe's confirm posts 0x003 before it asks the finder
// for a slot (:25079 then :25086)").
//
// Double-enforcement note: buy() re-checks the pool (economy.mjs) and the record cap
// (unitCapRefusal), so deleting botBuy's money gate alone is INVISIBLE to a cash-short,
// not-full fixture — buy() refuses identically and silently. Arm (e) is the witness: on a FULL
// board a cash-short bot must still be silent, because the money gate runs before the slot
// gate; with botBuy's money gate gone, the slot skip surfaces and (e) reds. The battery's M-4
// drops that gate and reds (e). A gates-SWAPPED defect reds the same arm through the same
// fixture — deletion and swap are observationally equivalent on every fixture this node
// builds, so the battery carries the deletion edit only.
//
// What fails if this node is removed:
//   - the money boundary can drift to a cash<=price refusal: a bot that can JUST afford
//     infantry stops buying, and the manual's handicap knob silently starves the AI;
//   - the slot gate can go: a full-board bot keeps filing buy attempts every pass with no
//     bot_skip diagnostic, where the original refuses outright at 1629;
//   - the record-table constant can drift: the 100th record overflows the table, or the
//     boundary one-below-the-cap starts refusing;
//   - the two gates can swap order: a cash-short bot on a full board emits a skip the
//     original's order (money 1621-1628, then slot 1629) never emits;
//   - the silent shape of the money refusal can gain an event (a skip the original does not
//     have) — arm (a) pins the silence.
//
// Arms (each fails with its own letter; the battery declares the first-failing letter):
//   (a) the money-short silence: cash = price - 1 buys nothing, emits NOTHING (no bot_buy, no
//       bot_skip), and charges no pool;
//   (b) the money boundary: cash = price exactly BUYS — one bot_buy for infantry, the pool
//       charged exactly the price, one piece filed, allowUnreadySite false on the event;
//   (c) the slot-full refusal: at 100 pieces the buy refuses with EXACTLY one bot_skip naming
//       "no free unit slot", cash untouched, nothing filed;
//   (d) the slot boundary: at 99 pieces the slot gate passes — no "no free unit slot" skip;
//   (e) the order: cash = price - 1 AND a full board buys nothing and emits NOTHING — the
//       money gate's silence precedes the slot gate's skip.
// The fixture sizes 100/99 are hardcoded on purpose: deriving them from the imported
// UNIT_RECORDS would let a mutant of the constant move the fixture with it (a false green).
// Battery: web/test/mutants/pb940_buy_gate_order_mutants.py
// No new ledger marks: every gate above is cited to the original's order (1620-1629) or to the
// port's established pool rule, and the event shapes are plumbing with t032 precedent. This
// file and its battery add zero hits for the ledger scanner's two tokens, so the pb743 split
// is not owed.
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { botBuy } from "../../server/bot.mjs";
import { priceOf } from "../../server/rules.mjs";

export const name = "pb940_buy_gate_order";

function fail(message) {
  throw new Error(message);
}

// A fresh 1942 match, the t032 fixture shape: both seats bots, clock running. botBuy reads
// match.sides[side].cash and files through economy's buy(); nothing here needs the wire.
function fixture() {
  const board = boardPayload();
  const match = openMatch("1942", matchSites("1942", board));
  match.seats = { blue: { username: "A", kind: "bot" }, red: { username: "B", kind: "bot" } };
  match.clock = "running";
  return { board, match };
}

// Filler records stacked on the opening's first piece. The slot gate reads pieces.length only;
// arm (d) is the one arm whose buy path runs with fillers present, and its contract is the
// ABSENCE of the slot skip, so a filler cell cannot fake or hide the verdict.
function fillTo(match, count, letter) {
  const template = match.pieces[0];
  if (!template) fail("(" + letter + ") the 1942 opening filed no pieces to fill the table with");
  let id = 90000;
  while (match.pieces.length < count) {
    match.pieces.push({ ...template, id: id++ });
  }
  if (match.pieces.length !== count) {
    fail("(" + letter + ") the fixture could not reach " + count + " pieces");
  }
}

export async function run(ctx) {
  const price = priceOf("infantry");
  if (!Number.isFinite(price)) fail("(a) the fixture has no infantry price");

  // (a) THE MONEY-SHORT SILENCE. The original reads the money (1621-1627) and the price byte
  // (1628) before the slot check (1629) and simply does not buy: no event channel exists in
  // the original, and the port's silence is the shape this arm pins.
  {
    const { match } = fixture();
    const cash = price - 1;
    match.sides.blue.cash = cash;
    const events = [];
    const pieces = match.pieces.length;
    const result = botBuy(match, "blue", events);
    if (result !== false) fail("(a) a cash-short bot bought: " + JSON.stringify(result));
    if (events.length !== 0) fail("(a) the money-short refusal emitted " + JSON.stringify(events));
    if (match.sides.blue.cash !== cash) fail("(a) the money-short refusal charged the pool");
    if (match.pieces.length !== pieces) fail("(a) the money-short refusal filed a piece");
  }

  // (b) THE MONEY BOUNDARY. "Covers the price" buys: cash exactly equal to the price is not
  // short. The event carries the replay record's flag, false on a ready-site buy.
  {
    const { match } = fixture();
    match.sides.blue.cash = price;
    const events = [];
    const pieces = match.pieces.length;
    const result = botBuy(match, "blue", events);
    if (result !== true) fail("(b) a bot with exactly the price could not buy: " + JSON.stringify(result));
    const buys = events.filter((event) => event.type === "bot_buy");
    if (buys.length !== 1) fail("(b) the boundary buy emitted " + JSON.stringify(events));
    if (buys[0].side !== "blue" || buys[0].kind !== "infantry") {
      fail("(b) the boundary buy is not the blue infantry: " + JSON.stringify(buys[0]));
    }
    if (buys[0].allowUnreadySite !== false) {
      fail("(b) the boundary buy carries the unready-site flag: " + JSON.stringify(buys[0]));
    }
    if (match.sides.blue.cash !== 0) {
      fail("(b) the boundary buy charged " + (price - match.sides.blue.cash) + ", not the price");
    }
    if (match.pieces.length !== pieces + 1) fail("(b) the boundary buy did not file exactly one piece");
  }

  // (c) THE SLOT-FULL REFUSAL. 100 records is the table (FUN_1ac5_0008(0) == 0xff,
  // decompiled.c 1629; table 8115-8133): the buy refuses outright with the one diagnostic.
  {
    const { match } = fixture();
    match.sides.blue.cash = price * 3;
    fillTo(match, 100, "c");
    const cash = match.sides.blue.cash;
    const pieces = match.pieces.length;
    const events = [];
    const result = botBuy(match, "blue", events);
    if (result !== false) fail("(c) a full-table bot bought: " + JSON.stringify(result));
    if (events.length !== 1 || events[0].type !== "bot_skip") {
      fail("(c) the slot-full refusal emitted " + JSON.stringify(events));
    }
    if (!/no free unit slot/.test(String(events[0] && events[0].reason))) {
      fail("(c) the skip does not name the slot: " + JSON.stringify(events[0]));
    }
    if (match.sides.blue.cash !== cash) fail("(c) the slot-full refusal charged the pool");
    if (match.pieces.length !== pieces) fail("(c) the slot-full refusal filed a piece");
  }

  // (d) THE SLOT BOUNDARY. One record below the cap the gate passes: whatever the buy then
  // does, the slot skip must NOT appear.
  {
    const { match } = fixture();
    match.sides.blue.cash = price * 3;
    fillTo(match, 99, "d");
    const events = [];
    botBuy(match, "blue", events);
    const skip = events.find((event) => event.type === "bot_skip"
      && /no free unit slot/.test(String(event.reason)));
    if (skip) fail("(d) the slot gate fired one record below the cap: " + JSON.stringify(skip));
  }

  // (e) THE ORDER. Cash-short AND full: the money gate reads first (1621-1628) and refuses
  // silently, so the slot skip never surfaces. This is the witness that botBuy's money gate
  // exists and runs before the slot gate — buy()'s own pool gate cannot speak for it here.
  {
    const { match } = fixture();
    match.sides.blue.cash = price - 1;
    fillTo(match, 100, "e");
    const events = [];
    const result = botBuy(match, "blue", events);
    if (result !== false) fail("(e) a cash-short bot on a full table bought: " + JSON.stringify(result));
    if (events.length !== 0) {
      fail("(e) the money gate did not run first — the slot skip surfaced on a cash-short bot: "
        + JSON.stringify(events));
    }
  }
}
