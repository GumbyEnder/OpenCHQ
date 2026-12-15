// Node pin: PB-812 - the 1942 seat view names no oil stock, because 1942 spends none.
//
// Verified against the manual FIRST (PM 16574 "verify against the manual first, then fix"):
//   * Manual p.27, the oil page: "In the 1986 and later scenarios, however, oil becomes a major
//     consideration. You can have economic might and still lose if your oil situation is not taken
//     care of." The same page describes Monitor One's In/Out columns, and the manual's own layout
//     copy conditions that monitor on the scenario: "Monitor One initially shows you your oil
//     status, in games that use oil" (chq-manual-layout.txt l.153).
//   * Era config: `resources.fuel.freeEras` = ["1918","1942"] in config/game.json, read by
//     resources.oilUsesReserve(); FUN_15f4_0664 :4699-4701 rewrites a free era's reserve to 10000 at
//     the top of every round, so nothing a 1942 side does can run it short.
//   * Disassembly, the settled R-15 row in docs/re (the era-gating read): FUN_3711_031a :30855
//     takes the text-only branch for scenario index < 2 and "draws no In/Out columns".
// Answer: 1942 is NOT meant to show oil. (a) of the card.
//
// So the defect the PB-792 hand-check saw is not a missing Out figure - it is the one surface that
// still implied an oil budget. The seat frame carries a REAL flow in 1942 (Blue r1: In 200 / Out
// 1808, measured on the branch and identical to LIVE c95c2e3), the purse correctly withholds it
// (PB-365), the Economy panel correctly says "oil: no oil use in this scenario" (dialogs.mjs oilLine,
// PB-162) - and the purse chip between them printed a bare `fuel 3000` with no In/Out beside it,
// which is exactly what reads as a missing figure. PB-812 gates that leg on the same `uses` field the
// oil line is gated on, so both surfaces of the seat view agree.
//
// Arms (the letter is the mutant battery's contract):
//   (a) every config free era: the readout is a REAL one (finite in/out/held/cap) and says uses
//       false. Without this the no-words arms could pass on a null readout.
//   (b) every config free era, own AND foe: the purse text prints no `fuel`, no `oil`, no `reserve`,
//       and still prints the pool - so "nothing printed" is never the reason it passes.
//   (c) an era that spends the reserve (derived from the baked era table minus freeEras, never a
//       name written here; 1986 must be one of them): both legs still print - `fuel N` and
//       in/out/reserve - so the guard cannot be satisfied by printing nothing anywhere.
//   (d) the Economy panel's own line agrees with the purse on both sides of the gate.
//   (e) the shape: exactly one `"fuel " +` push in command.mjs and it sits behind spendsOil.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { purseText } from "../../public/command.mjs";
import { oilLine } from "../../public/dialogs.mjs";
import { oilReadout, oilSpec } from "../../server/resources.mjs";
import { openMatch } from "../../server/match.mjs";

export const name = "pb812_free_era_oil";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error("node test pb812_free_era_oil: " + message);
}

function eq(actual, expected, label) {
  if (actual !== expected) fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

function has(text, pattern, label) {
  if (!pattern.test(String(text))) fail(label + ": " + JSON.stringify(text) + " does not match " + pattern);
}

function hasNot(text, pattern, label) {
  if (pattern.test(String(text))) fail(label + ": " + JSON.stringify(text) + " still matches " + pattern);
}

// A room with an exact count of wells, cities and pieces per side, so the flow is the fixture and
// not the opening roster. Same shape pb365_purse_oil_eras / pb239_oil_warning use.
function room(era) {
  const match = openMatch(era, []);
  match.sites = [];
  match.pieces = [];
  match.round = 1;
  match.clock = "running";
  let id = 100;
  const add = (owner, wells, cities, held, pieces) => {
    for (let i = 0; i < wells; i += 1) {
      match.sites.push({ id: id += 1, name: "well " + id, kind: "facility", type: 5, owner, x: 10 + i, y: 10 });
    }
    for (let i = 0; i < cities; i += 1) {
      match.sites.push({ id: id += 1, name: "city " + id, kind: "city", type: 4, owner, x: 20 + (i % 20), y: 30 + Math.floor(i / 20) });
    }
    for (let i = 0; i < pieces; i += 1) {
      match.pieces.push({ id: id += 1, kind: "infantry", side: owner, x: 40 + (i % 10), y: 50 + Math.floor(i / 10) });
    }
    match.sides[owner].resources = { fuel: { held, dry: false } };
    match.sides[owner].fuel = held;
    match.sides[owner].dry = false;
  };
  // 1942's own r1 shape scaled down: wells pay, cities and the piece term bill far more.
  add("blue", 3, 13, 4000, 6);
  add("red", 2, 6, 1200, 4);
  return match;
}

function seatFor(era) {
  const match = room(era);
  const own = oilReadout(match, "blue");
  const foe = oilReadout(match, "red");
  if (!own || !foe) fail(era + ": oilReadout returned null; the arm would pass vacuously");
  return { match, own, foe, seat: { cash: 1500, fuel: 40, payIn: 4, oil: own, foeOil: foe } };
}

export async function run() {
  const spec = oilSpec();
  if (!spec || !Array.isArray(spec.freeEras)) fail("config carries no oil spec with freeEras");
  const freeEras = spec.freeEras.map(String);
  if (!freeEras.length) fail("the free-era list is empty; the no-oil arms would be vacuous");
  const table = JSON.parse(readFileSync(path.join(root, "web", "data", "eras.json"), "utf8"));
  const known = Object.keys((table && table.eras) || {});
  const oilEras = known.filter((era) => !freeEras.includes(era));
  if (!oilEras.length) fail("no era outside freeEras; the figures arm would be vacuous");
  if (!oilEras.includes("1986")) fail("1986 no longer spends a reserve, so the contrast arm is not graded here");

  // ---- (a) the free eras carry a real flow, and the readout says it is not spent -----------------
  for (const era of freeEras) {
    const { own, foe } = seatFor(era);
    eq(own.uses, false, "(a) " + era + ": the own budget must say uses false");
    eq(foe.uses, false, "(a) " + era + ": the foe budget must say uses false");
    for (const [label, read] of [["own", own], ["foe", foe]]) {
      if (!Number.isFinite(read.in) || !Number.isFinite(read.out) || !Number.isFinite(read.held) || !Number.isFinite(read.cap)) {
        fail("(a) " + era + ": the " + label + " budget is not a real oilReadout: " + JSON.stringify(read));
      }
      if (!(read.out > 0)) fail("(a) " + era + ": the " + label + " flow bills nothing, so the arm is empty: " + JSON.stringify(read));
    }
  }

  // ---- (b) neither surface names a stock in a free era ------------------------------------------
  const leaked = [];
  for (const era of freeEras) {
    const { seat } = seatFor(era);
    for (const [mode, mine] of [["own", purseText(seat, false)], ["foe", purseText(seat, true)]]) {
      if (/\bfuel\b/i.test(mine) || /\boil\b/i.test(mine) || /reserve/i.test(mine) || /OIL SHORT/.test(mine)) {
        leaked.push("(" + "b" + ") " + era + " " + mode + ": " + JSON.stringify(mine));
      }
      has(mine, /pool 1\.5b/, "(b) " + era + " " + mode + " purse still draws the pool");
      has(mine, /payment in 4 rounds/, "(b) " + era + " " + mode + " purse still draws the payday");
    }
  }
  if (leaked.length) fail(leaked.join(" | "));

  // ---- (c) an era that spends the reserve keeps both legs ---------------------------------------
  for (const era of oilEras) {
    const { own, seat } = seatFor(era);
    eq(own.uses, true, "(c) " + era + ": an era that spends a reserve must say uses true");
    const mine = purseText(seat, false);
    const theirs = purseText(seat, true);
    has(mine, /fuel 40/, "(c) " + era + " own purse still carries the seat's stock");
    has(mine, /oil in \d+ \/ out \d+ \/ reserve \d+/, "(c) " + era + " own purse carries in/out/reserve");
    has(theirs, /foe oil in \d+ \/ out \d+ \/ reserve \d+/, "(c) " + era + " foe purse carries the opponent's figures");
  }

  // ---- (d) the Economy panel's line agrees with the purse on both sides of the gate -------------
  for (const era of freeEras) {
    const { own } = seatFor(era);
    eq(oilLine(own), "oil: no oil use in this scenario", "(d) " + era + ": the panel must say the scenario uses no oil");
  }
  for (const era of oilEras) {
    const { own } = seatFor(era);
    const line = oilLine(own);
    has(line, /^oil: \d+( of \d+)? held · In \d+ \/ Out \d+ a round/, "(d) " + era + ": the panel prints the budget it spends");
  }

  // ---- (e) the shape: one fuel push, behind the guard -------------------------------------------
  const source = readFileSync(path.join(root, "web", "public", "command.mjs"), "utf8");
  const pushes = source.match(/"fuel " \+/g) || [];
  eq(pushes.length, 1, "(e) command.mjs has exactly one fuel push");
  if (!/if \(spendsOil && Number\.isFinite\(seat\.fuel\)\) parts\.push\("fuel " \+ seat\.fuel\);/.test(source)) {
    fail("(e) the fuel leg is not behind the spendsOil guard at command.mjs");
  }
  if (!/const spendsOil = !budget \|\| budget\.uses !== false;/.test(source)) {
    fail("(e) the spendsOil guard is not the oil readout's own `uses` field");
  }
}
