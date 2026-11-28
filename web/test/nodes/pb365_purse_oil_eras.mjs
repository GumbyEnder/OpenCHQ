// Node test: PB-365 - the purse prints oil figures only where the era spends a reserve.
//
// 1918 and 1942 rewrite the stock (`resources.oil.freeEras` in config/game.json, read by
// resources.oilUsesReserve), so their reserve is not a resource a player manages. The purse still
// received an oil READOUT - the payload carries it so the warning can name the flow - and printed
// "oil in / out / reserve" figures for a budget nothing spends: measured at served 182032e, four of
// six arms (1918 own/foe, 1942 own/foe) printed figures, 1986 own/foe were correct (frodo 10755 s1).
//
// Arms:
//   1. the producer: real `oilReadout` budgets (finite in/out/held/cap/divisor - never null, or
//      "no figures" would pass vacuously), own and foe, for every era the config lists as free and
//      for every era it does not. The free set comes from `resourceSpec().freeEras`, never from an
//      era name written here.
//   2. the guard's shape: exactly one `oilText(` call in command.mjs and it sits behind
//      `budget.uses !== false`, so a mutant that makes the call unconditional is a source red as
//      well as a text red.
//   3. the 1986 arms still carry the figures, so the guard cannot be satisfied by printing nothing.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { purseText } from "../../public/command.mjs";
import { oilReadout, oilSpec } from "../../server/resources.mjs";
import { openMatch } from "../../server/match.mjs";

export const name = "pb365_purse_oil_eras";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error("node test pb365_purse_oil_eras: " + message);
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

// A room with an exact count of wells and cities per side and no pieces, so the flow is the fixture
// (the opening roster would add wells and cities nobody counted). Same shape pb239_oil_warning uses.
function room(era) {
  const match = openMatch(era, []);
  match.sites = [];
  match.pieces = [];
  match.round = 1;
  match.clock = "running";
  let id = 100;
  const add = (owner, wells, cities, held) => {
    for (let i = 0; i < wells; i += 1) {
      match.sites.push({ id: id += 1, name: "well " + id, kind: "facility", type: 5, owner, x: 10 + i, y: 10 });
    }
    for (let i = 0; i < cities; i += 1) {
      match.sites.push({ id: id += 1, name: "city " + id, kind: "city", type: 4, owner, x: 20 + (i % 20), y: 30 + Math.floor(i / 20) });
    }
    match.sides[owner].resources = { fuel: { held, dry: false } };
    match.sides[owner].fuel = held;
    match.sides[owner].dry = false;
  };
  // 3 wells at 200 = 600 in; 13 cities at 50 plus the 200 base = 850 out - the PM's live repro.
  add("blue", 3, 13, 4000);
  add("red", 2, 6, 1200);
  return match;
}

export async function run() {
  // The original's oil lives in the config's `fuel` row; oilSpec() is the server's reader of it.
  const spec = oilSpec();
  if (!spec || !Array.isArray(spec.freeEras)) fail("config carries no oil spec with freeEras");
  const freeEras = spec.freeEras.map(String);
  if (!freeEras.length) fail("the free-era list is empty; the no-oil arms would be vacuous");
  // Every OTHER era the baked table knows is an era that spends a reserve. Derived, not named.
  const table = JSON.parse(readFileSync(path.join(root, "web", "data", "eras.json"), "utf8"));
  const known = Object.keys((table && table.eras) || {});
  const oilEras = known.filter((era) => !freeEras.includes(era));
  if (!oilEras.length) fail("no era outside freeEras; the figures arm would be vacuous");
  // Precondition, not the rule: the shipped main era is one of the figures arms.
  if (!oilEras.includes("1986")) fail("1986 no longer spends a reserve, so the live leg's era is not graded here");

  const seatFor = (era) => {
    const match = room(era);
    const own = oilReadout(match, "blue");
    const foe = oilReadout(match, "red");
    if (!own || !foe) fail(era + ": oilReadout returned null; the arm would pass vacuously");
    return { own, foe, seat: { cash: 1500, fuel: 40, payIn: 4, oil: own, foeOil: foe } };
  };

  // ---- 1. the free eras: a real budget, and no figures in either mode ---------------------
  // Every arm is graded, not just the first: the mutant has to name all four (1918 own/foe,
  // 1942 own/foe), so the failures are collected and thrown together.
  const leaked = [];
  for (const era of freeEras) {
    const { own, foe, seat } = seatFor(era);
    eq(own.uses, false, era + ": a free era's own budget must say uses false");
    eq(foe.uses, false, era + ": a free era's foe budget must say uses false");
    // The precondition that makes the arm non-vacuous: this IS a full readout, not a null.
    for (const [label, read] of [["own", own], ["foe", foe]]) {
      if (!Number.isFinite(read.in) || !Number.isFinite(read.out) || !Number.isFinite(read.held) || !Number.isFinite(read.cap)) {
        fail(era + ": the " + label + " budget is not a real oilReadout: " + JSON.stringify(read));
      }
    }
    const mine = purseText(seat, false);
    const theirs = purseText(seat, true);
    const broke = (text, pattern) => pattern.test(String(text));
    if (broke(mine, /\boil\b/i) || broke(mine, /reserve/i)) leaked.push(era + " own: " + JSON.stringify(mine));
    if (broke(theirs, /foe oil/i) || broke(theirs, /reserve/i)) leaked.push(era + " foe: " + JSON.stringify(theirs));
    // The rest of the purse still draws, so "nothing printed" is not the reason the arm passes.
    has(mine, /pool 1\.5b/, era + " own purse still draws the pool");
    has(theirs, /pool 1\.5b/, era + " foe purse still draws the pool");
  }

  if (leaked.length) fail("an era with no reserve still prints oil figures - " + leaked.join(" | "));

  // ---- 2. the eras that spend a reserve: the figures are still there ----------------------
  for (const era of oilEras) {
    const { own, seat } = seatFor(era);
    eq(own.uses, true, era + ": an era that spends a reserve must say uses true");
    const mine = purseText(seat, false);
    const theirs = purseText(seat, true);
    has(mine, /oil in 600 \/ out 850 \/ reserve 4000( of \d+)?/, era + " own purse carries in/out/reserve");
    has(theirs, /foe oil in \d+ \/ out \d+ \/ reserve \d+/, era + " foe purse carries the opponent's figures");
  }

  // ---- 3. the guard's shape --------------------------------------------------------------
  const source = readFileSync(path.join(root, "web", "public", "command.mjs"), "utf8");
  const calls = source.match(/oilText\(/g) || [];
  // One definition and one call. A second call site is a second place the rule can drift.
  eq(calls.length, 2, "command.mjs has exactly one oilText call beside its definition");
  const guard = source.match(/if \(budget && budget\.uses !== false\) parts\.push\(oilText\(budget, showFoe === true\)\);/);
  if (!guard) fail("the oilText call is not behind the uses guard at command.mjs");
}
