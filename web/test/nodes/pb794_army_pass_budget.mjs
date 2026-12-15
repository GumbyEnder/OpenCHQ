// PB-794: the army pass is a PURCHASE LOOP, and every purchase it makes spends one of the pass's
// three shared actions before the march gets any.
//
// The literal (decompiled.c md5 547f99f9…, `ai_turn_process @ 107e:3bd0`, 3230-3424, dumped whole):
//   * :22  `local_4 = 0`          - units bought, the value the routine returns;
//   * :23  the loop head         - per ITERATION, not per pass;
//   * :33  `uVar2 = cash / 0x28` - billions, and :34 `if (uVar2 < local_a) return local_4` - the
//           routine's OWN cash floor, one row per era (10 / 20 / 30, :25-32), re-read every pass of
//           the loop because a purchase just lowered the bank;
//   * :117-119 `if (local_6 == 0) return local_4` - no arm picked a kind, so buying ends;
//   * :186-189 `local_4++` and `if (param_1 <= local_4) return local_4` - the cap is the SLOTS the
//           caller handed it (`param_1` = `3 - local_c` at 0bd6:1217), and each buy is one slot.
//   0bd6:1218 then adds the return into `local_c`, so the march below (:1216-1218 hands it the rest)
//   gets only what the buying left.
//
// What the shipped port did (PB-791): ONE purchase, then `budget - spent` to the march. Same counter,
// opposite bias: the exe can spend all three slots buying, the port always left at least two for the
// march.
//
// Arms:
//   (a) the loop buys a SECOND aircraft in one pass (the arm PB-791 could never reach), all of them
//       aircraft on the air layer, all distinct pieces, all charged once.
//   (b) the counter is shared: buys + march orders never exceed `spareActionPassCap()`, and the
//       march's order count FALLS by exactly the number of buys (same board, arm refused vs allowed).
//   (c) the per-iteration floor: at 55b of bank the pass buys ONE plane and stops at 25b (under the
//       30 floor, though over the 20 price); at 60b it buys TWO and stops at 10b. Both edges read.
//   (d) a rich bank does not break the ceiling: the loop stops at the cap, not at the cash.
//   (e) 1918 (era 0) picks no aircraft kind, so the loop exits with nothing bought and the march
//       still gets the whole allowance - the direction the port already had, now inside the loop.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { layerOf } from "../../server/placement.mjs";
import { millionsPerBillion, priceOf, spareActionPassCap } from "../../server/rules.mjs";
import { botCashFloor, ordersFor } from "../../server/bot.mjs";

export const name = "pb794_army_pass_budget";

const BOT = "red";
const FOE = "blue";
const CAP = spareActionPassCap();

function fail(message) {
  throw new Error("node test pb794_army_pass_budget: " + message);
}

function landPiece(id, side, kind, x, y) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100,
  };
}
function airPiece(id, side, x, y) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, inactive: 0,
  };
}

// A board with no contact and no threat: the enemy seat holds nothing, so nothing spends the pass on
// defence and every action the pass has left can only go to a purchase or a march.
function fixture(era, { cashBillions, planes = 0, surface = 30 }) {
  const match = warMatch(era, matchSites(era), { seed: 32 });
  match.pieces = [];
  const homes = (match.sites || []).filter((site) => site && site.owner === BOT
    && ["city", "base"].includes(String(site.kind)));
  if (!homes.length) fail(era + " gives the bot no own city or base to muster from");
  let n = 0;
  for (let i = 0; i < surface; i += 1) {
    const site = homes[i % homes.length];
    n += 1;
    match.pieces.push(landPiece(`${BOT}:synth:${n}`, BOT, "infantry", Number(site.x), Number(site.y)));
  }
  for (let i = 0; i < planes; i += 1) {
    const site = homes[i % homes.length];
    n += 1;
    match.pieces.push(airPiece(`${BOT}:synth:${n}`, BOT, Number(site.x), Number(site.y)));
  }
  seedOwners(match);
  match.sides[BOT].level = 3;
  match.sides[BOT].cash = Math.round(millionsPerBillion() * cashBillions);
  match.round = 5;
  match.clock = "running";
  return match;
}

function pass(match) {
  const events = ordersFor(match, BOT);
  const buys = events.filter((event) => event && event.type === "bot_buy");
  const aircraft = buys.filter((event) => event.kind === "aircraft");
  const orders = events.filter((event) => event && event.type === "bot_order");
  return { events, buys, aircraft, orders };
}

export async function run(ctx) {
  const report = [];
  const plane = priceOf("aircraft");
  const infantry = priceOf("infantry");
  const per = millionsPerBillion();
  // The two prices the arms below lean on, read from config rather than written down.
  if (Math.round(plane / per) !== 20) fail("the aircraft price is " + plane / per + "b; 3bd0:148 reads the byte 0x2e16[5] = 20");
  if (Math.round(infantry / per) !== 10) fail("the infantry price is " + infantry / per + "b; the arms below budget it at 10b");

  // (a) one pass, more than one aircraft.
  {
    const match = fixture("1986", { cashBillions: 100 });
    const { buys, aircraft, orders } = pass(match);
    if (aircraft.length < 2) {
      fail("(a) one pass bought " + aircraft.length + " aircraft; 3bd0 loops to `param_1` buys and the ratio allows them");
    }
    const ids = new Set(aircraft.map((event) => event.pieceId));
    if (ids.size !== aircraft.length) fail("(a) the pass filed the same piece twice: " + [...ids].join(","));
    const plane_ids = aircraft.map((event) => event.pieceId);
    for (const id of plane_ids) {
      const piece = (match.pieces || []).find((unit) => unit && unit.id === id);
      if (!piece) fail("(a) filed pieceId " + id + " names no piece");
      if (piece.kind !== "aircraft") fail("(a) " + id + " is a " + piece.kind);
      if (layerOf(piece) !== "air") fail("(a) " + id + " is not on the air layer");
    }
    if (buys.length + orders.length > CAP) {
      fail("(a) the pass spent " + (buys.length + orders.length) + " actions against a cap of " + CAP);
    }
    report.push("(a) one pass bought " + aircraft.length + " aircraft (" + [...ids].join(",") + ") plus " + (buys.length - aircraft.length) + " ground, " + orders.length + " march orders");
  }

  // (b) the shared counter: the march loses exactly what the buying spent.
  {
    // Arm allowed: no planes against 30 surface records is 'under a fifth', so the loop buys.
    const armed = fixture("1986", { cashBillions: 100 });
    const armedPass = pass(armed);
    // Arm refused: 6 planes against 30 records is AT a fifth (30/5 = 6, not under), so no aircraft.
    const refused = fixture("1986", { cashBillions: 100, planes: 6 });
    const refusedPass = pass(refused);
    if (refusedPass.aircraft.length !== 0) {
      fail("(b) the refused arm bought " + refusedPass.aircraft.length + " aircraft; 6 against 30 is not under a fifth");
    }
    if (armedPass.orders.length > refusedPass.orders.length) {
      fail("(b) the buying pass marched MORE (" + armedPass.orders.length + ") than the non-buying one (" + refusedPass.orders.length + ")");
    }
    const lost = refusedPass.orders.length - armedPass.orders.length;
    if (lost !== armedPass.aircraft.length) {
      fail("(b) " + armedPass.aircraft.length + " aircraft buys cost the march " + lost + " orders; each buy is one shared action");
    }
    if (armedPass.buys.length + armedPass.orders.length > CAP) {
      fail("(b) the armed pass spent " + (armedPass.buys.length + armedPass.orders.length) + " against " + CAP);
    }
    if (refusedPass.orders.length === 0) fail("(b) the refused fixture has no march to lose orders from");
    report.push("(b) march orders " + refusedPass.orders.length + " -> " + armedPass.orders.length + " for " + armedPass.aircraft.length + " buys; buys+orders " + armedPass.buys.length + "+" + armedPass.orders.length + " <= " + CAP);
  }

  // (c) the per-iteration floor, both edges. Aircraft at 20b, floor 30b, and the fixture holds no
  //     threat, so NO defender buy is on the counter (1183 exits the loop before 1185): the arm
  //     grades 3bd0's own `cash / 0x28 < local_a` (:33-34) and nothing else.
  //     49b: 49 -> 29 (buy), 29 < 30 stops -> 1 aircraft.
  //     50b: 50 -> 30 (buy), 30 is not < 30 so it buys again -> 10 -> 2 aircraft.
  //     PB-807 moved these banks from 55/60: those two only separated under the hoisted buy, which
  //     spent 10b before the loop and put the edges at 25/30.
  {
    const one = pass(fixture("1942", { cashBillions: 49 }));
    if (one.aircraft.length !== 1) {
      fail("(c) at a 49b bank the pass bought " + one.aircraft.length + " aircraft; :34 stops the loop at 29b < the 30b floor");
    }
    const two = pass(fixture("1942", { cashBillions: 50 }));
    if (two.aircraft.length !== 2) {
      fail("(c) at a 50b bank the pass bought " + two.aircraft.length + " aircraft; 30b is not under the floor, 10b is");
    }
    if (botCashFloor(fixture("1942", { cashBillions: 55 }), BOT) !== 30) {
      fail("(c) the 1942 floor is not 30b");
    }
    report.push("(c) 49b bank buys 1 aircraft (29b left, under the 30b floor), 50b buys 2 (30b left, then 10b)");
  }

  // (d) the ceiling is the cap, not the bank: a 200b seat still stops at three actions.
  {
    const rich = fixture("1986", { cashBillions: 200 });
    const { buys, aircraft, orders } = pass(rich);
    if (buys.length + orders.length > CAP) {
      fail("(d) a 200b seat spent " + (buys.length + orders.length) + " actions against a cap of " + CAP);
    }
    // PB-807: nothing on this fixture scores negative, so the defender buy at 1185 is never reached
    // (1183 exits first) and all three slots go to the army pass's own purchase loop.
    if (aircraft.length !== CAP) {
      fail("(d) a 200b seat bought " + aircraft.length + " aircraft; no site scores negative here, so no defender buy takes a slot (1183, 1185)");
    }
    if (orders.length !== 0) fail("(d) a 200b seat left " + orders.length + " orders; the three slots went to buying");
    report.push("(d) 200b bank: " + buys.length + " buys (" + aircraft.length + " aircraft) and " + orders.length + " orders, still inside " + CAP);
  }

  // (e) 1918 picks no aircraft, so the loop exits and the march keeps the allowance.
  {
    const match = fixture("1918", { cashBillions: 100 });
    const { aircraft, orders, buys } = pass(match);
    if (aircraft.length !== 0) fail("(e) 1918 bought " + aircraft.length + " aircraft; the arm is inside `0x19e != 0`");
    if (orders.length === 0) fail("(e) 1918 marched nothing; an armless loop must leave the whole allowance to the march");
    if (buys.length + orders.length > CAP) fail("(e) 1918 spent " + (buys.length + orders.length) + " against " + CAP);
    report.push("(e) 1918: 0 aircraft, " + buys.length + " ground buys, " + orders.length + " march orders - the loop exited and the march kept the rest");
  }

  for (const line of report) console.log("pb794 " + line);
  console.log("PB794_ARMY_PASS_BUDGET_OK cap=" + CAP + " aircraft=" + plane / per + "b infantry=" + infantry / per + "b");
  return report;
}
