// Node test: PB-856 — the 1942 payday ledger (Manual p.27, city-count payroll).
//
// What the original pays, from the trail this tree already carries:
//   - the paying count is FUN_2dfc_1246 @ 2dfc:1246 (pb150_income pins the expression):
//     subtype-4 cities plus one per extra capital, a side's first capital free;
//   - the per-city figure is 50 units: money.cityIncome in config/game.json, and the
//     2023 setup note's disassembly line "Out = paying x 50 + 100" (FUN_20b1_01b6)
//     names the same 50;
//   - the purse strip carries the next payday as "+X.XXb/rd" (Monitor Four, Manual p.27).
//
// VERIFY-FIRST (what already guards this ground, and why this file still adds):
//   - pb150_income pins the payoutFor EXPRESSION and the measured opening counts
//     (1942 Blue 31 / Red 18) - it never moves a purse through pay();
//   - pb180_purse_summary pins the strip's FORMAT from a synthetic seat - it never
//     ties the seat's income leg to a real credit;
//   - pb151 pins the credit cap, pb483 the oil-short sentence, pb556/pb815 the
//     capture TIMER. None of them grades the LEDGER: cash moving by exactly
//     payingCities x 50 on consecutive 1942 paydays, the strip's "/rd" leg equalling
//     the credit the ledger actually paid, and a captured or lost city repricing the
//     NEXT payday through pay() itself.
//
// Arms, one block per acceptance criterion:
//   1. three consecutive 1942 paydays on the real board credit exactly the measured
//      payingCities x 50 (31/18 -> 1550/900), the cash lands on the seat, one income
//      event per side per payday, nothing skipped;
//   2. the purse strip's income leg (forSeat + purseSummaryParts) is the real credit:
//      seat.income equals the payday event and the "/rd" text is that credit;
//   3. capture and loss reprice the next payday through the ledger: a red infantry
//      take drops blue's credit by 50 and raises red's by 50 in the same round, a
//      blue take raises blue's next credit and empties red's, and the first capital
//      stays free while an extra capital pays.
//
// The 50 and the 31/18 are pinned as literals ON PURPOSE: the guard must disagree
// with a retuned product, not follow it. tests/e2e/pb856_payday_mutants.mjs turns
// this guard red with three economy.mjs mutants (formula, city count, strip leg).

import { matchSites } from "../../server/board.mjs";
import { warMatch } from "../wartime.mjs";
import { seedOwners, pay, occupy } from "../../server/economy.mjs";
import { captureReward } from "../../server/rules.mjs";
import { forSeat } from "../../server/view.mjs";
import { formatBillions, purseSummaryParts } from "../../public/command.mjs";

export const name = "pb856_payday_ledger";

const PER_CITY = 50; // money.cityIncome; Manual p.27 / FUN_20b1_01b6 "paying x 50"
const MEASURED_1942 = { blue: 31, red: 18 }; // pb150 criterion 1, FUN_2dfc_1246

function must(cond, message, fail) {
  if (!cond) fail(message);
}

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function site(id, type, owner, x, y) {
  const kind = type === 3 ? "base" : type === 1 || type === 2 ? "capital" : "city";
  return { id, name: `${kind} ${id}`, kind, type, owner, x, y };
}

// A synthetic 1942 room with the purse zeroed: every count below comes from the
// sites the test wrote, and every cash figure is a credit the ledger itself moved.
function ledgerRoom(sites) {
  const match = warMatch("1942", []);
  match.sites = sites;
  match.pieces = [];
  match.over = false;
  match.sides.blue.cash = 0;
  match.sides.red.cash = 0;
  match.round = 0;
  return match;
}

export async function run(ctx) {
  const { fail } = ctx;

  // ---- 1. three consecutive 1942 paydays on the real board --------------------------
  {
    const match = warMatch("1942", matchSites("1942"));
    seedOwners(match);
    match.sides.blue.cash = 0;
    match.sides.red.cash = 0;
    for (let payday = 1; payday <= 3; payday += 1) {
      match.round = payday;
      const events = pay(match);
      eq(events.filter((e) => e.type === "income").length, 2,
        `pb856 ledger: payday ${payday} pays exactly one income event per side`, fail);
      must(!events.some((e) => e.type === "income_skipped"),
        `pb856 ledger: payday ${payday} must not skip a side (zero detonations, the sky gate is open)`, fail);
      for (const side of ["blue", "red"]) {
        const ev = events.find((e) => e.type === "income" && e.side === side);
        must(ev, `pb856 ledger: ${side} must receive an income event on payday ${payday}`, fail);
        eq(ev.cities, MEASURED_1942[side],
          `pb856 ledger: ${side} payingCities on payday ${payday} must be the measured ${MEASURED_1942[side]}`, fail);
        const want = MEASURED_1942[side] * PER_CITY;
        eq(ev.amount, want,
          `pb856 ledger: ${side} payday ${payday} credit must be payingCities x 50 (${want})`, fail);
        eq(ev.gross, want,
          `pb856 ledger: ${side} payday ${payday} gross must be payingCities x 50 (${want})`, fail);
        eq(match.sides[side].cash, want * payday,
          `pb856 ledger: ${side} cash after ${payday} paydays must be the accumulated credits`, fail);
      }
    }
    console.log("pb856 arm 1 ok: 1942 pays 31/18 x 50 = 1550/900 on three consecutive paydays, cash accumulates exactly");
  }

  // ---- 2. the purse strip's income/rd leg is the real credit ------------------------
  {
    // A fresh board, one payday, then read the seat the page builds from it.
    const match = warMatch("1942", matchSites("1942"));
    seedOwners(match);
    match.sides.blue.cash = 0;
    match.sides.red.cash = 0;
    match.round = 1;
    const events = pay(match);
    const credit = events.find((e) => e.type === "income" && e.side === "blue").amount;
    const view = forSeat(match, "blue");
    const seat = view.seat;
    eq(seat.income.cities, MEASURED_1942.blue,
      "pb856 purse strip: the seat's paying count is the measured 31", fail);
    eq(seat.income.amount, credit,
      "pb856 purse strip: the seat income amount must equal the actual payday credit", fail);
    const parts = purseSummaryParts(seat);
    // The war-path leg is " +X.XXb/rd": a leading space separates it from the cash leg.
    eq(parts.income, " +" + formatBillions(credit) + "b/rd",
      "pb856 purse strip: the /rd leg must print the actual payday credit", fail);
    eq(parts.income, " +1.55b/rd",
      "pb856 purse strip: 1550 units format as +1.55b/rd (formatBillions strips trailing zeros)", fail);
    // The opponent's payday is public arithmetic on the board (Manual p.27): the view's
    // opponent row carries the same two numbers the ledger paid red.
    eq(view.opponent.income.cities, MEASURED_1942.red,
      "pb856 purse strip: the opponent row's paying count is the measured 18", fail);
    eq(view.opponent.income.amount, MEASURED_1942.red * PER_CITY,
      "pb856 purse strip: the opponent row's amount is the red credit 18 x 50", fail);
    console.log("pb856 arm 2 ok: the strip's income/rd leg equals the credit the ledger paid (+1.55b/rd)");
  }

  // ---- 3. capture and loss reprice the next payday through the ledger ---------------
  {
    // 3a. one red infantry take: blue loses a city, red gains the same one, and the
    //     next payday prices both from the new count (occupy's fresh tally).
    const match = ledgerRoom([
      site(1, 4, "blue", 10, 10), site(2, 4, "blue", 20, 20), site(3, 4, "red", 30, 30),
    ]);
    match.round = 1;
    pay(match);
    eq(match.sides.blue.cash, 100, "pb856 ledger: two blue cities pay 100 before the capture", fail);
    eq(match.sides.red.cash, 50, "pb856 ledger: one red city pays 50 before the capture", fail);
    match.pieces = [{ id: "r1", side: "red", kind: "infantry", domain: "land", x: 10, y: 10, path: [] }];
    occupy(match);
    eq(match.sites[0].owner, "red", "pb856 ledger: the red infantry must take the blue city", fail);
    match.round = 2;
    const events = pay(match);
    const blue = events.find((e) => e.type === "income" && e.side === "blue");
    const red = events.find((e) => e.type === "income" && e.side === "red");
    eq(blue.cities, 1, "pb856 ledger: blue's next payingCities must drop to 1 after losing the city", fail);
    eq(blue.amount, 50, "pb856 ledger: blue's next credit must be 1 x 50 after the loss", fail);
    eq(red.cities, 2, "pb856 ledger: red's next payingCities must rise to 2 after the capture", fail);
    eq(red.amount, 100, "pb856 ledger: red's next credit must be 2 x 50 after the capture", fail);
    eq(match.sides.blue.cash, 150, "pb856 ledger: blue cash after the loss payday", fail);
    // Red's purse also carries the capture reward occupy() credits (money.captureReward,
    // PB-852 territory) - the reward is that card's number, pinned here as the product's
    // own getter so this guard grades the payday relationship, not the reward figure.
    eq(match.sides.red.cash, 50 + captureReward() + 100,
      "pb856 ledger: red cash after the capture payday = opening credit + capture reward + repriced credit", fail);
    // The strip follows the ownership before the next payday is paid.
    eq(forSeat(match, "blue").seat.income.amount, 50,
      "pb856 purse strip: blue's income leg reprices the round the city is lost", fail);
    eq(forSeat(match, "red").seat.income.amount, 100,
      "pb856 purse strip: red's income leg reprices the round the city is taken", fail);

    // 3b. a blue take raises blue's next credit and empties red's.
    const take = ledgerRoom([site(10, 4, "blue", 10, 10), site(11, 4, "red", 20, 20)]);
    take.pieces = [{ id: "b1", side: "blue", kind: "infantry", domain: "land", x: 20, y: 20, path: [] }];
    occupy(take);
    take.round = 1;
    const taken = pay(take);
    const tb = taken.find((e) => e.type === "income" && e.side === "blue");
    const tr = taken.find((e) => e.type === "income" && e.side === "red");
    eq(tb.cities, 2, "pb856 ledger: blue's payingCities rises to 2 after the take", fail);
    eq(tb.amount, 100, "pb856 ledger: blue's credit after the take is 2 x 50", fail);
    eq(tr.cities, 0, "pb856 ledger: red's payingCities empties after losing its city", fail);
    eq(tr.amount, 0, "pb856 ledger: red's credit after the loss is 0", fail);

    // 3c. the first capital is free; an extra capital pays (pb150 pins this through
    //     payoutFor - here through the ledger's cash).
    const caps = ledgerRoom([site(20, 1, "blue", 10, 10), site(21, 4, "blue", 20, 20)]);
    caps.round = 1;
    pay(caps);
    eq(caps.sides.blue.cash, 50,
      "pb856 ledger: a capital plus a city pays ONE city's 50 (the first capital is free)", fail);
    caps.sites.push(site(22, 1, "blue", 30, 30));
    caps.round = 2;
    pay(caps);
    eq(caps.sides.blue.cash, 150,
      "pb856 ledger: an extra capital pays, so the next credit is 2 x 50", fail);
    console.log("pb856 arm 3 ok: capture and loss reprice the next payday through pay(); the first capital stays free");
  }

  console.log("pb856_payday_ledger ok: 1942 payday ledger, purse-strip parity, ownership repricing");
}