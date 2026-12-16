// pb819_late_army — PB-819: the army pass above round 0x1e is a WITNESSED refusal, and the witness
// names the two arms that come back on, the two inputs still owed, and the counters both readings of
// FUN_107e_04ae's stride produce.
//
// THE BYTES (`ai_turn_process @ 107e:3bd0`, decompiled.c 3230-3424, md5 547f99f9):
//   3269  `if ((0x1e < *(uint *)0x1476) || (*(int *)0x19e != 4))` - a ROUND gate, not an era gate:
//         the force arm (kinds 2..4, 3270-3283) is live again from round 31 in the concealed year.
//   3270  `local_26 = *(byte *)0xc3b6; local_8 = local_26 + *(byte *)0xc3b7;` - the census pair.
//   3274  `*(byte *)0xe934 < (local_26*100)/local_8` - the seat's home-garrison percentage, written
//         once per pass by FUN_107e_065c :1013-1025 and NOT carried by this port.
//   3275  `(*(byte *)0xc3b7 << 2)/3 < *(byte *)0xc3ba` - the second limb, whose two bytes are the
//         census pair again (see the stride argument below).
//   3372  `(((0x1e < *(uint *)0x1476) || (*(int *)0x1478 != 0)) && (0x13 < uVar2))` - the tank's
//         round gate plus the replay word. `0x1478` is 0 in live play, so the tank's first legal
//         round is also 31; `0x13 < uVar2` is cash/40 above 19.
//   3373  `(uVar2 & 0xff) < (local_26 << 9)/local_8` - the exposure draw, and `local_26/local_8` at
//         3359-3368 count enemy sites by the `0xc394` matrix's 0x80 bit, which this port does not
//         read either.
//
// WHY NEITHER ARM IS CLAIMED (AI.md 11b, ledger R-97): `0xe934` is a derived percentage, not a
// constant; the `0xc394` 0x80 bit's meaning is unread; the draw is the exe's own stream; and whose
// records `0xc3b6..0xc3bb` count is contradicted by FUN_107e_04ae's own +3 stride (:823, :830-832 -
// the acting seat lands at 0xc3b9/0xba/0xbb, while every reader inside 3bd0 names 0xc3b6..b8 as its
// own). A port may not pick a side of that contradiction, so the card's port is the WITNESS: the
// refusal is a row with the census in it, and the census prints BOTH readings.
//
// GRADES
//   (a) the witness: a 9999 board at round 0x1f returns false and files exactly ONE
//       `arm army-pass-late` row, whose sentence names 3269, 3372, 0xe934, 0xc394 and 0xc3b6 - a
//       refusal that names none of them is the silent hole this card closes;
//   (b) the edge: the same board at round 0x1e buys kind 0 and files no late row, so the window's
//       own boundary did not move;
//   (c) the census: on a board with a known mix, own/other and both byte readings come out exact -
//       `landShareReader` and `landShareStride` differ by which seat is called own, which is the
//       whole of the open question;
//   (d) the era: 1942 and 1986 at round 0x1f file NO late row and buy nothing here - the arm is the
//       concealed year's pass, not a general above-30 licence;
//   (e) the room: 9999 played 35 rounds with both seats botting files a late row on every pass above
//       round 30 and files no kind-0 buy there - the gap is visible in the trace, and it is still a
//       gap rather than an invented buy.
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { buy } from "../../server/economy.mjs";
import { issueOrder } from "../../server/move.mjs";
import { warMatch } from "../wartime.mjs";
import { ordersFor, armyInfantryBuy, armyCounterCensus, armyLateArmRow } from "../../server/bot.mjs";

export const name = "pb819_late_army";

const SEED = 32;
const LEVEL = 3;
const LATE_ARM = "army-pass-late";
const KIND0 = "army-pass-kind0";

const clone = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
const alive = (match, side) => (match.pieces || []).filter((piece) => piece && piece.side === side && Number(piece.strength) > 0);
const lateRows = (rows) => (rows || []).filter((row) => row && row.arm === LATE_ARM);
const kind0Rows = (rows) => (rows || []).filter((row) => row && row.arm === KIND0);

// The tags a mutant battery matches on: the failure sentence must START with one of these, so a
// mutant is "red as required" only when the pin reds BY NAME.
const TAG_WITNESS = "PB819-late-arm";
const TAG_EDGE = "PB819-late-edge";
const TAG_CENSUS = "PB819-late-census";
const TAG_ERA = "PB819-late-era";
const TAG_ROOM = "PB819-late-room";
let TAG = TAG_WITNESS;

function fail(message) {
  throw new Error(TAG + ": " + message);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function dealt(era) {
  const sites = matchSites(era);
  const match = era === "9999" ? openMatch(era, sites, { seed: SEED }) : warMatch(era, sites, { seed: SEED });
  match.opponentLevel = LEVEL;
  match.clock = "running";
  return match;
}

// One seat's pass over a snapshot, applied to the real match - the room's own order of work.
function pass(match, side) {
  const rows = ordersFor(clone(match), side, {}) || [];
  for (const row of rows) {
    if (!row) continue;
    if (row.type === "bot_buy") {
      const at = row.at || {};
      buy(match, side, row.kind || "infantry", at.x, at.y, boardPayload(), LEVEL);
    } else if (row.type === "bot_order" || row.type === "bot_defend") {
      const to = row.to || {};
      try {
        issueOrder(match, side, row.pieceId, to.x, to.y);
      } catch {
        // a refused order is not this node's subject
      }
    }
  }
  return rows;
}

export function run() {
  const report = [];

  // (a) the witness. The sentence is the deliverable here, so grade it token by token: the two arm
  //     cites, the two unpaid inputs, and the counter the contradiction is about.
  {
    const match = dealt("9999");
    match.round = 0x1f;
    const sink = [];
    const fired = armyInfantryBuy(match, "blue", sink, LEVEL, null);
    must(fired === false, "(a) the kind-0 fallback bought at round 0x1f; 3269/3372 put the force and"
      + " tank arms back in play there and neither is read by this port");
    const rows = lateRows(sink);
    must(rows.length === 1, "(a) the post-30 refusal filed " + rows.length + " witness row(s) instead"
      + " of one; a pass that refuses with nothing on the record is the hole this card closes");
    const row = rows[0];
    const text = String(row.reason || "");
    for (const token of ["3269", "3372", "0xe934", "0xc394", "0xc3b6", "0x1478"]) {
      must(text.includes(token), "(a) the witness sentence does not name " + token + "; a reader"
        + " cannot act on a refusal that hides the byte it is waiting for (sentence: " + text + ")");
    }
    must(row.type === "bot_skip" && row.side === "blue" && Number(row.round) === 0x1f,
      "(a) the witness row is not a bot_skip for blue at round 0x1f (got " + JSON.stringify({
        type: row.type, side: row.side, round: row.round,
      }) + ")");
    must(row.counters && row.counters.reader && row.counters.stride,
      "(a) the witness row carries no counter census; the runbook's read has nothing to compare to");
    report.push("(a) r0x1f: one witnessed refusal, names 3269/3372/0xe934/0xc394/0xc3b6/0x1478");
  }

  // (b) the edge: round 0x1e still buys, and files no late row. The window's boundary is unchanged
  //     by this card - only what the closed side records.
  TAG = TAG_EDGE;
  {
    const match = dealt("9999");
    match.round = 0x1e;
    if (match.sides && match.sides.blue) match.sides.blue.cash = 200000;
    const sink = [];
    const fired = armyInfantryBuy(match, "blue", sink, LEVEL, null);
    must(fired === true, "(b) the kind-0 fallback did not buy at round 0x1e; the window's own edge"
      + " is round 30 inclusive and this card does not move it");
    must(lateRows(sink).length === 0, "(b) the late witness fired at round 0x1e; 3269 and 3372 are"
      + " both false there, so the arms are off and there is nothing to witness");
    const buys = (sink || []).filter((row) => row && row.type === "bot_buy");
    must(buys.length > 0 && buys.every((row) => row.arm === KIND0),
      "(b) the round-0x1e buy is not stamped " + KIND0 + " (arms: "
      + buys.map((row) => row.arm).join(",") + ")");
    report.push("(b) r0x1e: kind-0 buys, no late row");
  }

  // (c) the census, on a board with a known mix. blue 3 land + 1 hull + 1 plane, red 2 land + 2 hull.
  TAG = TAG_CENSUS;
  {
    const match = dealt("9999");
    match.pieces = [];
    const add = (side, domain, kind, n) => {
      for (let i = 0; i < n; i++) {
        match.pieces.push({
          id: side + ":" + domain + ":" + kind + ":" + i, side, domain, kind,
          x: 10 + i, y: 12 + i, path: [], pace: 1, facing: null, fighting: null,
          shots: 0, strength: 100, maxStrength: 100,
        });
      }
    };
    add("blue", "land", "infantry", 3);
    add("blue", "sea", "cruiser", 1);
    add("blue", "air", "aircraft", 1);
    add("red", "land", "infantry", 2);
    add("red", "sea", "cruiser", 2);
    const census = armyCounterCensus(match, "blue");
    const flat = JSON.stringify(census);
    must(census.own.land === 3 && census.own.hull === 1 && census.own.air === 1,
      "(c) blue's own census is not 3/1/1 (" + flat + ")");
    must(census.other.land === 2 && census.other.hull === 2 && census.other.air === 0,
      "(c) red's census is not 2/2/0 (" + flat + ")");
    must(census.reader.c3b6 === 3 && census.reader.c3b7 === 1 && census.reader.c3b8 === 1,
      "(c) the `reader` reading does not put the acting seat at 0xc3b6..b8 (" + flat + ")");
    must(census.stride.c3b6 === 2 && census.stride.c3b7 === 2 && census.stride.c3b8 === 0,
      "(c) the `stride` reading does not put the OTHER seat at 0xc3b6..b8 (" + flat + ")");
    must(census.stride.c3b9 === 3 && census.stride.c3ba === 1 && census.stride.c3bb === 1,
      "(c) the `stride` reading does not put the acting seat at 0xc3b9..bb (" + flat + ")");
    const row = armyLateArmRow(match, "blue", 0x1f);
    must(row.counters.landShareReader === 75 && row.counters.landShareStride === 50,
      "(c) the land share 3274 compares is not 75 under the reader reading and 50 under the stride"
      + " reading (got " + row.counters.landShareReader + "/" + row.counters.landShareStride + ");"
      + " the two differ by WHICH seat is called own, and that is the open question");
    report.push("(c) census blue 3/1/1 vs red 2/2/0; land share 75 (reader) / 50 (stride)");
  }

  // (d) the era gate: 1942/1986 at round 0x1f file nothing here. Their own passes are elsewhere; the
  //     post-30 arms this card reads are the concealed year's.
  TAG = TAG_ERA;
  for (const era of ["1942", "1986"]) {
    const match = dealt(era);
    match.round = 0x1f;
    const sink = [];
    const fired = armyInfantryBuy(match, "blue", sink, LEVEL, null);
    must(fired === false, "(d) the concealed year's army pass bought on a " + era + " board at round 0x1f");
    must(lateRows(sink).length === 0, "(d) a " + era + " board at round 0x1f filed a post-30 witness row;"
      + " the arm belongs to era index 4's pass, and filing it here would name the wrong routine");
    report.push("(d) " + era + " r0x1f: no buy, no late row");
  }

  // (e) the room: 35 rounds, both seats botting, TWO states, because the pass above round 30 is
  //     stopped by two different gates and only one of them is this card's:
  //       e1 as dealt - the bank sits under 3260's 20b floor (0x14 above round 0x1e, PB-797), so the
  //          loop ends at the FLOOR before any arm is asked; no kind-0 buy is filed there either.
  //       e2 with the banks topped up - the loop reaches the arm, and there the witness lands on
  //          every pass above round 30 and still no kind-0 buy is claimed.
  TAG = TAG_ROOM;
  const roomRun = (fund) => {
    const match = dealt("9999");
    let late = 0;
    let lateBuys = 0;
    let before30 = 0;
    let floorRows = 0;
    let round30pies = null;
    for (let step = 0; step < 400; step++) {
      const round = Number(match.round) || 0;
      if (round >= 35) break;
      if (fund && round > 0x1e) {
        for (const side of ["blue", "red"]) match.sides[side].cash = 200000;
      }
      for (const side of ["blue", "red"]) {
        const rows = pass(match, side);
        if (round > 0x1e) {
          late += lateRows(rows).length;
          lateBuys += kind0Rows(rows).length;
          floorRows += rows.filter((row) => row && row.type === "bot_skip"
            && String(row.reason || "").startsWith("pb797")).length;
        } else {
          before30 += kind0Rows(rows).length;
        }
      }
      tickMatch(match);
      if ((Number(match.round) || 0) === 0x1f && round30pies === null) {
        round30pies = alive(match, "blue").length + "/" + alive(match, "red").length;
      }
    }
    return {
      round: Number(match.round) || 0, late, lateBuys, before30, floorRows, round30pies,
      blue: alive(match, "blue").length, red: alive(match, "red").length,
    };
  };
  {
    const plain = roomRun(false);
    must(plain.round >= 35, "(e) the room stopped at round " + plain.round + " before the window"
      + " could be graded");
    must(plain.before30 > 0, "(e) no kind-0 buy was filed at or below round 30; the window this card"
      + " widens has nothing on its open side either, so the run proves nothing");
    must(plain.lateBuys === 0, "(e) " + plain.lateBuys + " kind-0 buy(s) were filed above round 30;"
      + " 3269/3372 are live there and this port cannot say the force and tank arms declined");
    must(plain.floorRows > 0 || plain.late > 0,
      "(e) above round 30 the pass filed neither 3260's floor skip nor the late-arm witness;"
      + " something else is ending the buying and this card's window is not the one being reached");
    report.push("(e1) as dealt: " + plain.floorRows + " floor skip(s), " + plain.late + " witness(es)"
      + " above r30, 0 kind-0 buys; pieces " + plain.blue + "/" + plain.red
      + (plain.round30pies ? " (r0x1f " + plain.round30pies + ")" : ""));

    const funded = roomRun(true);
    must(funded.late > 0, "(e2) with the bank above the floor, 35 rounds of both seats botting filed"
      + " no post-30 witness row; the refusal is still silent, which is the defect this card closes");
    must(funded.lateBuys === 0, "(e2) " + funded.lateBuys + " kind-0 buy(s) were filed above round 30"
      + " on a funded seat; 3269/3372 are live there and this port cannot say the force and tank"
      + " arms declined");
    must(funded.blue + funded.red > 0, "(e2) both seats are empty at round " + funded.round
      + "; the room lost its army");
    report.push("(e2) funded: " + funded.late + " witnessed refusals above r30, "
      + funded.lateBuys + " kind-0 buys above r30, pieces " + funded.blue + "/" + funded.red);
  }

  for (const line of report) console.log("pb819 " + line);
  console.log("PB819_LATE_ARMY_OK - the post-30 window is a witnessed refusal with both counter readings named");
  return report;
}
