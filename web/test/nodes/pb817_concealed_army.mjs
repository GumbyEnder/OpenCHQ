// pb817_concealed_army — PB-817: the concealed (9999) room's army comes out of the ARMY PASS's
// kind-0 fallback, at 3389, not out of the defender buy.
//
// THE BYTE (`ai_turn_process @ 107e:3bd0`, decompiled.c 3230-3424, md5 547f99f9):
//   3260  `if ((0x1e < *(uint *)0x1476) || (*(int *)0x19e != 4))` - the FORCE arm (kinds 2..4) is
//         skipped whole while era index 4 (the concealed year) and round <= 0x1e.
//   3286  satellites/killers (kinds 6/7): era 2/3 only.
//   3386  tank (kind 1): `(0x1e < *(uint *)0x1476) || (*(int *)0x1478 != 0)`.
//   3379-3384  aircraft (kind 5): gated on the contact latch `0xe488`, which setup leaves CLEAR in
//         the concealed era (`0x19e != 4` at 516), and which nothing on an EMPTY board can set
//         (821 needs a spotted enemy piece, 1008 needs > 0x14 own records).
//   3389  `iVar3 = FUN_1ac5_0008(local_6);` - FUN_1ac5_0008 (8105-8133) reads its argument only to
//         choose a TABLE, so with local_6 still 0 this asks the 100-record army table for a free
//         slot and 0 IS the infantry. 3402 finds the cell in the mustering site's ring
//         (`calculate_movement_cost(..., kind, 2, 0xc350)`) and 3408 creates kind 0 through
//         FUN_107e_40a8, which charges `byte[0x2e16 + 0] * -0x28` at 3441 - the infantry price.
//   3357-3360  the queue that supplies the site is filled from SITES (own owner byte 0x1102, the
//         `0xe814 & 1` has-a-piece filter skipped while local_6 == 0) and requires the site's
//         readiness countdown `0x10ae == 0` (or a film), so an empty board still queues its own
//         site and the purchase fires on the first AI turn.
//
// Why the port froze without it: 0bd6's defender buy (1612) only fires at a site whose score is
// negative (the pick is `0xea6e < 0`, 1178/1181, and the loop leaves at 1183 when none is), and
// FUN_107e_0fa4 returns 0 for an own site with no records in radius (1462's `return local_1c` with
// local_1c = 0). So on a board where BOTH seats start empty - the concealed year's own opening -
// the site loop is a `no-site` pass and nothing bought kind 0.
//
// GRADES
//   (a) the path: a fresh 9999 board, one AI pass per seat -> each seat owns >= 1 piece and every
//       one of them was filed by the army pass's kind-0 arm (not by 1612, not by a setup buy);
//   (b) the window: the fallback is not claimed past round 0x1e (3260/3386 put the force and tank
//       arms back in play there and this port does not model their gates);
//   (c) the room's window: 9999 played as a room does - both seats botting, one pass each per round
//       at speed 6 (6 s a round, 60 ticks = 10 rounds) - places pieces in round 1 and still holds
//       them at round 10; the round is the assertion, not a wall clock;
//   (d) calm 1942/1986 keep PB-807's faithful ZERO calm buys: no 0bd6 defender buy and no army-pass
//       kind-0 buy on a calm board - the fallback is the concealed year's own, and opening a window
//       on the other eras would red this.
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { buy, seedOwners } from "../../server/economy.mjs";
import { issueOrder } from "../../server/move.mjs";
import { millionsPerBillion } from "../../server/rules.mjs";
import { warMatch } from "../wartime.mjs";
import { ordersFor, armyInfantryBuy, seatAirBuyGate } from "../../server/bot.mjs";

export const name = "pb817_concealed_army";

const SEED = 32;
const LEVEL = 3;
const ROUNDS = 10;              // 60 ticks at speed 6 (6 s a round)

const clone = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
const alive = (match, side) => (match.pieces || []).filter((piece) => piece && piece.side === side && Number(piece.strength) > 0);

// The two arm tags a mutant battery matches on. The failure sentence must START with one of them:
// a mutant is "red as required" only when the pin goes red BY NAME, not merely red.
const TAG_CONCEALED = "PB817-concealed-army";
const TAG_CALM = "PB817-calm-buy";
let TAG = TAG_CONCEALED;

function fail(message) {
  throw new Error(TAG + ": " + message);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function dealt(era) {
  const sites = matchSites(era);
  const match = openMatch(era, sites, { seed: SEED });
  match.opponentLevel = LEVEL;
  if (!match.sides || !match.sides.blue || !match.sides.red) {
    fail("the " + era + " deal did not carry two seats");
  }
  return match;
}

// One seat's pass, filed on a clone and applied to the real match - the rule the room's tickRooms
// keeps (orders are decided against a snapshot, then bought and ordered).
function pass(match, side) {
  const rows = ordersFor(clone(match), side, {}) || [];
  const buys = [];
  for (const row of rows) {
    if (!row) continue;
    if (row.type === "bot_buy") {
      const at = row.at || {};
      const result = buy(match, side, row.kind || "infantry", at.x, at.y, boardPayload(), LEVEL);
      if (result && result.ok) buys.push(row);
    } else if (row.type === "bot_order" || row.type === "bot_defend") {
      const to = row.to || {};
      try {
        issueOrder(match, side, row.pieceId, to.x, to.y);
      } catch {
        // a refused order is not this node's subject
      }
    }
  }
  return { rows, buys };
}

export function run() {
  const report = [];

  // (a) the path fires on the empty board, and it is the ARMY PASS's kind-0 arm that bought.
  {
    const match = dealt("9999");
    must(alive(match, "blue").length === 0 && alive(match, "red").length === 0,
      "(a) the concealed deal did not open empty (blue " + alive(match, "blue").length
      + ", red " + alive(match, "red").length + "); this node grades the EMPTY board");
    for (const side of ["blue", "red"]) {
      const { buys, rows } = pass(match, side);
      const army = buys.filter((row) => row.arm === "army-pass-kind0");
      must(army.length > 0, "(a) " + side + " bought no piece from the army pass's kind-0 arm on an"
        + " empty concealed board; 3389's create is the only arm the bytes leave open there"
        + " (events: " + rows.map((row) => row.type + ":" + (row.arm || row.reason || "")).join(" | ") + ")");
      const kinds = new Set(army.map((row) => String(row.kind)));
      must(kinds.size === 1 && kinds.has("infantry"),
        "(a) the army pass bought " + [...kinds].join(",") + " on the empty board; local_6 is 0 at"
        + " 3389, and 0 is the infantry slot (0x2e16 + 0 at 3441)");
      // The event's stamp is the port's own word; grade the PIECES the buys created, so a fallback
      // that reaches for a different kind's price byte cannot pass on its own label.
      const made = army.map((row) => (match.pieces || []).find((piece) => piece && piece.id === row.pieceId))
        .filter(Boolean);
      must(made.length === army.length,
        "(a) " + side + " filed " + army.length + " kind-0 buys but " + made.length + " piece(s)"
        + " exist on the board; the creates did not land");
      const madeKinds = new Set(made.map((piece) => String(piece.kind)));
      must(madeKinds.size === 1 && madeKinds.has("infantry"),
        "(a) the kind-0 fallback created " + [...madeKinds].join(",") + " for " + side + "; 3389's"
        + " local_6 is 0 and 0 is the infantry slot, so a create of any other kind is a wrong buy");
      must(alive(match, side).length >= army.length,
        "(a) " + side + " filed " + army.length + " kind-0 buys but owns " + alive(match, side).length
        + " pieces; the creates did not land");
      report.push("(a) " + side + " " + army.length + " kind-0 buy(s), own pieces "
        + alive(match, side).length);
    }
    const defenders = (ordersFor(clone(match), "blue", {}) || []).filter((row) => row.type === "bot_defend");
    must(defenders.length === 0, "(a) the site loop answered a site on the still-calm concealed board;"
      + " 0fa4 scores an own site with no records in radius 0, and 1181 wants < 0");
  }

  // (b) the window: the fallback is era-9999 and round <= 0x1e only. Past round 30 the force and
  //     tank arms are live (3260/3386) and this port does not model their gates, so it claims no
  //     kind-0 buy there rather than inventing one.
  {
    const late = dealt("9999");
    late.round = 0x1f;
    const rows = [];
    const fired = armyInfantryBuy(late, "blue", rows, LEVEL, null);
    must(fired === false, "(b) the kind-0 fallback fired at round " + late.round
      + "; 3260 and 3386 put the force and tank arms back in play there and the port cannot say they"
      + " declined");
    const early = dealt("9999");
    early.round = 0x1e;
    const sink = [];
    must(armyInfantryBuy(early, "blue", sink, LEVEL, null) === true,
      "(b) the same board at round 0x1e did not buy; the window's own edge is round 30 inclusive");
    report.push("(b) window closed at round 31, open at round 30");
  }

  // (c) the room's window: both seats botting, one pass each per round, 10 rounds = 60 ticks at
  //     speed 6. The pieces must be there in round 1 and still there at round 10.
  {
    const match = dealt("9999");
    // A dealt room starts with its clock HELD; this pin runs it, because a held room is the room's
    // own state, not the AI's.
    match.clock = "running";
    let firstRound = null;
    for (let step = 0; step < ROUNDS; step++) {
      for (const side of ["blue", "red"]) pass(match, side);
      tickMatch(match);
      const round = Number(match.round) || 0;
      const both = alive(match, "blue").length > 0 && alive(match, "red").length > 0;
      if (both && firstRound === null) firstRound = round;
      if (round >= ROUNDS) break;
    }
    const blue = alive(match, "blue").length;
    const red = alive(match, "red").length;
    must(blue > 0 && red > 0, "(c) the concealed room is still empty after " + ROUNDS + " rounds"
      + " (blue " + blue + ", red " + red + "); that is the freeze the card opened on");
    must(firstRound !== null && firstRound <= 1,
      "(c) both seats were not placed by round 1 (first round with both: " + firstRound + "); 3389's"
      + " create fires on the first AI turn, which is round 1");
    report.push("(c) both seats placed by round " + firstRound + "; round " + (Number(match.round) || 0)
      + " holds blue " + blue + " / red " + red);
  }

  // (d) calm 1942/1986 keep PB-807's zero calm buys: no defender buy (1183's exit) and no army-pass
  //     kind-0 buy (the fallback is the concealed year's). The fixture is PB-807's own: the board
  //     carries own garrisons only, nothing of the foe anywhere, so no own site scores negative.
  TAG = TAG_CALM;
  for (const era of ["1942", "1986"]) {
    for (const graded of ["blue", "red"]) {
      const match = warMatch(era, matchSites(era), { seed: 32 });
      match.pieces = [];
      seedOwners(match);
      // PB-807's calm shape: the graded seat's own producing sites carry garrisons and nothing of
      // the foe is anywhere, so no own site scores negative. The other seat is left empty on
      // purpose - it is not being graded, and a garrison of its own would put a foe in radius.
      let n = 0;
      const homes = (match.sites || []).filter((site) => site && site.owner === graded
        && ["city", "capital"].includes(String(site.kind)));
      must(homes.length > 4, "(d) " + era + " gives " + graded + " only " + homes.length + " own cities");
      for (const site of homes) {
        n += 1;
        match.pieces.push({
          id: graded + ":garrison:" + n, side: graded, domain: "land", kind: "infantry",
          x: Number(site.x), y: Number(site.y), path: [], pace: 1, facing: null, fighting: null,
          shots: 0, strength: 100, maxStrength: 100,
        });
      }
      match.round = 5;
      match.clock = "running";
      match.opponentLevel = LEVEL;
      for (const side of ["blue", "red"]) match.sides[side].cash = Math.round(millionsPerBillion() * 100);
      const sink = [];
      const direct = armyInfantryBuy(match, graded, sink, LEVEL, null);
      const rows = ordersFor(clone(match), graded, {}) || [];
      // PB-791's aircraft arm is `arm: "army-pass"` and is outside this card; the rows (d) grades are
      // 0bd6's defender buy (1612, no arm stamp) and PB-817's kind-0 fallback.
      const calmBuys = rows.filter((row) => row.type === "bot_buy" && row.arm !== "army-pass"
        && row.arm !== "army-pass-kind0").length;
      const armyBuys = rows.filter((row) => row.type === "bot_buy" && row.arm === "army-pass-kind0").length;
      must(calmBuys === 0, "(d) a calm " + era + " board bought " + calmBuys + " piece(s) for "
        + graded + " at round " + match.round + "; PB-807 pinned the calm buys at zero (1183 leaves"
        + " before 1185)");
      must(!direct && armyBuys === 0, "(d) the concealed year's kind-0 fallback fired on a " + era
        + " board for " + graded);
      report.push("(d) calm " + era + " " + graded + ": 0 buys at round " + match.round);
    }
  }

  for (const line of report) console.log("pb817 " + line);
  console.log("PB817_CONCEALED_ARMY_OK - the concealed army is the army pass's kind-0 buy at 3389");
  return report;
}
