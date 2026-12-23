// PB-933 - the Economy panel's opponent tab reads one side's purse through the wire,
// the dialog model and the page, and prints three rows: the foe's income, the foe's
// cities paid, and a balance that is never a number (MANUAL p.18/p.27; playtest
// 2026-12-23 11:06 ET on 91b5a64, 1942: opponent 0.9b/rd, 18 paid, balance ???).
//
// Six arms, one per link of that chain, in the order the data flows:
//   (a) wire     - view.mjs's opponent block carries the trio's numbers and no purse:
//                  the foe's seat-cash sentinel (987654321, PB-367's) never appears in
//                  view.opponent's JSON, and the paying count is the table's own
//                  formula - cities + capitals - 1, the free capital (MANUAL p.27):
//                  1942 Red holds 16 cities + 3 capitals = 18 paying, 900M, which is
//                  the playtest's 0.9b/rd. pb367 owns this wire as a security
//                  boundary; this arm grades it as the trio's input and proves the
//                  -1 term bites (18, not 19).
//   (b) model    - dialogs.mjs's economyModel() copies the same numbers into
//                  model.opponent.income and drops the purse (sentinel absent).
//   (c) readout  - dialogs.mjs's foeIncomeValue() prints the playtest's exact string,
//                  "0.9b per round". pb268 pins this function against a hand-built
//                  fixture; this arm pins it against the live 1942 table.
//   (d) balance  - app.js's opponent view prints the balance row as the literal
//                  "???": the exact source line, once, and no line that formats a
//                  number into that row (pb152's regex, re-graded here as the trio's
//                  third row).
//   (e) cities   - app.js's "Opponent cities paid" row reads
//                  model.opponent.income.cities (the row no pin watched before
//                  PB-933), exactly once, and the model carries 18.
//   (f) era contrast - the same chain reads 1986 differently: 10 cities, 500M,
//                  "0.5b per round". One expression, two eras, different numbers -
//                  a formatter that hard-codes one era fails here and at (c).
//
// Mutant battery: web/test/mutants/pb933_opponent_tab_redaction_trio_mutants.py.
// A mutant that moves the wire (view.mjs) reddens (a) alone; a mutant that moves the
// model (dialogs.mjs) cascades (b,c,f); a mutant that moves a row (app.js) reddens
// that row's arm. The battery's declared sets are exact.
//
// This file adds no ledger marks of its own, so the ledger check must read the same
// counts as the base.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { cityIncome } from "../../server/rules.mjs";
import { economyModel, foeIncomeValue } from "../../public/dialogs.mjs";

// PB-367's sentinels (pb850 carries the same pair): purses on the table that must
// never reach the opponent block. Those pins keep them module-private, so this pin
// carries its own copy - same values, same meaning.
const RED_CASH_SENTINEL = 987654321;
const BLUE_CASH_SENTINEL = 123456789;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// PB-152's pattern, re-graded: no line may format a number into the balance row.
const BALANCE_ROW_FORMAT_RE = /Opponent balance", [^?]*formatWholeBillions/;

const BALANCE_ROW_LINE = '      definition(foe, "Opponent balance", "???");';
const CITIES_ROW_LINE =
  '      definition(foe, "Opponent cities paid", String(model.opponent.income.cities));';

function occurrences(src, needle) {
  return src.split(needle).length - 1;
}

// The trio's input, graded from the board's own census: a side's paying count is
// its type-4 cities plus its capitals minus one free capital (MANUAL p.27), and
// each paying city is worth cityIncome() millions.
function payingCensus(match, side) {
  let cities = 0;
  let capitals = 0;
  for (const s of match.sites) {
    if (!s || s.owner !== side) continue;
    const type = Number(s.type);
    if (type === 4) cities += 1;
    else if (type === 1 || type === 2) capitals += 1;
  }
  return { cities, capitals, paying: cities + Math.max(0, capitals - 1) };
}

function warBoard(era, viewer) {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  // PB-367's sentinels: purses on the table that must never reach the opponent
  // block, the model, or a printed row.
  match.sides.red.cash = RED_CASH_SENTINEL;
  match.sides.blue.cash = BLUE_CASH_SENTINEL;
  match.peace = null;
  match.round = 4;
  return { match, view: forSeat(match, viewer) };
}

function modelFor(view, you) {
  return economyModel({
    you,
    sites: view.sites,
    seat: view.seat,
    pieces: view.pieces,
    opponent: view.opponent,
    peace: { active: false },
  });
}

export function run() {
  const failures = [];
  const arm = (token, what, fn) => {
    try {
      fn();
    } catch (err) {
      failures.push({
        token,
        text: "(" + token + " " + what + ") " + (err && err.message ? err.message : String(err)),
      });
    }
  };
  const eq = (actual, want, label) => {
    const a = JSON.stringify(actual);
    const w = JSON.stringify(want);
    if (a !== w) throw new Error(label + " = " + a + ", expected " + w);
  };
  const appSource = () => readFileSync(path.join(ROOT, "public", "app.js"), "utf8");

  // (a) wire: the opponent block carries the trio's numbers, no purse, and the
  //     free-capital deduction bites.
  arm("a", "wire", () => {
    const { match, view } = warBoard("1942", "blue");
    // The planted purse must actually be on the table, or a wire-leak check would
    // be vacuous: the seat block carries the viewer's own cash, the opponent block
    // must not carry the foe's.
    if (view.seat.cash !== BLUE_CASH_SENTINEL) {
      throw new Error(
        "the seat block does not carry the planted purse (" + view.seat.cash +
        "), the leak test would be vacuous",
      );
    }
    const census = payingCensus(match, "red");
    if (census.capitals < 1) {
      throw new Error(
        "vacuous arm: 1942 Red holds " + census.capitals +
        " capitals, so the free-capital deduction would not bite",
      );
    }
    eq(
      view.opponent,
      { income: { cities: census.paying, amount: census.paying * cityIncome() } },
      "view.opponent",
    );
    if (view.opponent.income.cities === census.cities + census.capitals) {
      throw new Error(
        "the free-capital deduction did not bite: " + view.opponent.income.cities +
        " paying for " + census.cities + " cities + " + census.capitals + " capitals",
      );
    }
    if (JSON.stringify(view.opponent).includes(String(RED_CASH_SENTINEL))) {
      throw new Error("the foe's purse (" + RED_CASH_SENTINEL + ") rides the opponent block");
    }
    // The playtest's figures, as a cross-check on the census itself: 18 paid, 900M.
    if (census.paying !== 18 || census.paying * cityIncome() !== 900) {
      throw new Error(
        "1942 Red census = " + JSON.stringify(census) + ", playtest = 18 paying / 900M",
      );
    }
  });

  // (b) model: economyModel() copies the numbers and drops the purse.
  arm("b", "model", () => {
    const { view } = warBoard("1942", "blue");
    const model = modelFor(view, "blue");
    eq(model.opponent.income, { cities: 18, amount: 900 }, "model.opponent.income");
    if (JSON.stringify(model).includes(String(RED_CASH_SENTINEL))) {
      throw new Error("the foe's purse (" + RED_CASH_SENTINEL + ") reaches the dialog model");
    }
  });

  // (c) readout: the foe income row prints the playtest's exact string.
  arm("c", "readout", () => {
    const { view } = warBoard("1942", "blue");
    const line = foeIncomeValue(modelFor(view, "blue"));
    if (line !== "0.9b per round") {
      throw new Error(
        'the foe income row reads "' + line + '", the playtest read "0.9b per round"',
      );
    }
  });

  // (d) balance: the balance row is the literal "???", once, never a number.
  arm("d", "balance row", () => {
    const src = appSource();
    const hits = occurrences(src, BALANCE_ROW_LINE);
    if (hits !== 1) {
      throw new Error(
        "the balance row source line appears " + hits + " times, expected exactly 1",
      );
    }
    if (BALANCE_ROW_FORMAT_RE.test(src)) {
      throw new Error("a line formats a number into the Opponent balance row");
    }
  });

  // (e) cities: the cities-paid row reads model.opponent.income.cities, once, and
  //     the model carries the playtest's 18.
  arm("e", "cities row", () => {
    const src = appSource();
    const hits = occurrences(src, CITIES_ROW_LINE);
    if (hits !== 1) {
      throw new Error(
        "the cities row source line appears " + hits + " times, expected exactly 1",
      );
    }
    const { view } = warBoard("1942", "blue");
    const model = modelFor(view, "blue");
    if (model.opponent.income.cities !== 18) {
      throw new Error(
        "model carries " + model.opponent.income.cities + " opponent cities, playtest read 18",
      );
    }
  });

  // (f) era contrast: the same chain reads 1986 differently.
  arm("f", "era contrast", () => {
    const { view } = warBoard("1986", "blue");
    const model = modelFor(view, "blue");
    eq(model.opponent.income, { cities: 10, amount: 500 }, "1986 model.opponent.income");
    const line = foeIncomeValue(model);
    if (line !== "0.5b per round") {
      throw new Error(
        '1986 foe income reads "' + line + '", expected "0.5b per round"',
      );
    }
  });

  if (failures.length > 0) {
    throw new Error(
      "node test pb933_opponent_tab_redaction_trio: arms red (" +
      failures.map((f) => f.token).join(",") +
      "): " + failures.map((f) => f.text).join(" | "),
    );
  }
}