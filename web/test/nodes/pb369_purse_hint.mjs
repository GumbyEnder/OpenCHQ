// Node test: PB-369 - the purse's hint names the readout the Alternate Function actually shows.
//
// Manual p.27: Monitor Four's alternate function shows your money in whole billions and your income
// per round, and pressing again shows the OPPONENT's income ("the opponent's available funds are
// secret"). The chip's title text still promised "the opponent's oil" in every era, so in 1918 and
// 1942 - the eras whose reserve is REWRITTEN, `resources.fuel.freeEras` in config/game.json, read
// by oilSpec() -> resourceSpec("fuel") - the hint named a number the chip no longer carries. The
// click there shows the opponent's income. Measured on served 17bad76, 1942 own chip title ended
// "Click, or press Ctrl+V, for the opponent's oil (manual p.27 Alternate Function)" while the same
// title carried no oil figures (PM 10775).
//
// Arms:
//   1. the free eras (derived from the config's fuel spec, never named here): a real `oilReadout`
//      with `uses: false` - own and foe - makes the hint say INCOME, and it must not say oil.
//   2. the eras that spend a reserve: the hint is byte-identical to the strings it had before this
//      ticket, own and foe, so "1986 is unchanged" is graded, not assumed.
//   3. the older-host fallback: a budget with no `uses` field keeps the oil wording, the same
//      fallback PB-365's figure guard takes.
//   4. the source shape: app.js calls purseHint and carries no hint literal of its own, so a second
//      hardcoded sentence cannot sit beside the helper and drift from it.
//   5. the comment path: config carries `resources.fuel.freeEras` and no `resources.oil`, and no
//      source or pin still cites the wrong path. This is the fold frodo's 10774 correction asked
//      for - it lands with the commit that touches command.mjs for this ticket.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { purseHint } from "../../public/command.mjs";
import { oilReadout, oilSpec } from "../../server/resources.mjs";
import { openMatch } from "../../server/match.mjs";

export const name = "pb369_purse_hint";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error("node test pb369_purse_hint: " + message);
}

function eq(actual, expected, label) {
  if (actual !== expected) fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

function has(text, pattern, label) {
  if (!pattern.test(String(text))) fail(label + ": " + excerpt(text) + " does not match " + pattern);
}

function hasNot(text, pattern, label) {
  if (pattern.test(String(text))) fail(label + ": " + excerpt(text) + " still matches " + pattern);
}

// A red on a whole file must not dump the file: the m3 arm hands these helpers all of app.js, and a
// 550 KB single failure line is not evidence a reader can use.
function excerpt(text) {
  const s = String(text);
  return JSON.stringify(s.length > 200 ? s.slice(0, 200) + "… (" + s.length + " chars)" : s);
}

// The two sentences this ticket must NOT change (1986 and every other era that spends a reserve).
// PB-427 dropped the manual page cite from both while keeping every other word.
const OIL_OWN = "Click, or press Ctrl+V, for the opponent's oil (Alternate Function).";
const OIL_FOE = "Alternate Function: the opponent's oil. Click or Ctrl+V to show your own.";

// Same fixture shape pb365_purse_oil_eras uses: an exact count of wells and cities per side, no
// pieces, so the budget is the fixture's flow and not the opening roster's.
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
  add("blue", 3, 13, 4000);
  add("red", 2, 6, 1200);
  return match;
}

export async function run() {
  const spec = oilSpec();
  if (!spec || !Array.isArray(spec.freeEras)) fail("config carries no fuel spec with freeEras");
  const freeEras = spec.freeEras.map(String);
  if (!freeEras.length) fail("the free-era list is empty; the income arms would be vacuous");
  const table = JSON.parse(readFileSync(path.join(root, "web", "data", "eras.json"), "utf8"));
  const known = Object.keys((table && table.eras) || {});
  const oilEras = known.filter((era) => !freeEras.includes(era));
  if (!oilEras.length) fail("no era outside freeEras; the unchanged-string arms would be vacuous");
  // Precondition, not the rule: the live leg grades 1942 and 1986, so both classes must be present.
  if (!freeEras.includes("1942")) fail("1942 is no longer a free era, so the live leg's income arm is not graded here");
  if (!oilEras.includes("1986")) fail("1986 no longer spends a reserve, so the live leg's unchanged arm is not graded here");

  const budgets = (era) => {
    const match = room(era);
    const own = oilReadout(match, "blue");
    const foe = oilReadout(match, "red");
    if (!own || !foe) fail(era + ": oilReadout returned null; the arm would pass vacuously");
    return { own, foe };
  };

  // ---- 1. the free eras: the hint promises INCOME, in both directions -----------------------
  const wrong = [];
  for (const era of freeEras) {
    const { own, foe } = budgets(era);
    eq(own.uses, false, era + ": a free era's own budget must say uses false");
    eq(foe.uses, false, era + ": a free era's foe budget must say uses false");
    // Preconditions that make the arm non-vacuous: a real readout, not a null standing in for it.
    for (const [label, read] of [["own", own], ["foe", foe]]) {
      if (!Number.isFinite(read.in) || !Number.isFinite(read.out) || !Number.isFinite(read.held) || !Number.isFinite(read.cap)) {
        fail(era + ": the " + label + " budget is not a real oilReadout: " + JSON.stringify(read));
      }
    }
    const mine = purseHint(own, false);
    const theirs = purseHint(foe, true);
    for (const [label, text] of [["own", mine], ["foe", theirs]]) {
      if (!/\bincome\b/.test(text) || /oil/.test(text)) wrong.push(era + " " + label + ": " + JSON.stringify(text));
    }
  }
  if (wrong.length) fail("a free era's hint does not name the income readout - " + wrong.join(" | "));

  // ---- 2. the eras that spend a reserve: byte-identical to the sentences before this ticket ---
  for (const era of oilEras) {
    const { own, foe } = budgets(era);
    eq(own.uses, true, era + ": an era that spends a reserve must say uses true");
    eq(purseHint(own, false), OIL_OWN, era + " own hint is unchanged");
    eq(purseHint(foe, true), OIL_FOE, era + " foe hint is unchanged");
  }

  // ---- 3. the older-host fallback: no `uses` field keeps the oil wording ----------------------
  eq(purseHint({ in: 1, out: 2, held: 3, cap: 4 }, false), OIL_OWN, "a budget with no uses field keeps the oil own hint");
  eq(purseHint({ in: 1, out: 2, held: 3, cap: 4 }, true), OIL_FOE, "a budget with no uses field keeps the oil foe hint");
  eq(purseHint(null, false), OIL_OWN, "no budget at all keeps the oil own hint");

  // ---- 4. the source shape: one helper, and no hint literal left in app.js --------------------
  const app = readFileSync(path.join(root, "web", "public", "app.js"), "utf8");
  has(app, /const hint = purseHint\(budget, oilFoe\);/, "app.js builds the hint from the helper");
  has(app, /^  purseHint,$/m, "app.js imports the helper from command.mjs");
  const calls = app.match(/purseHint\(/g) || [];
  eq(calls.length, 1, "app.js has exactly one purseHint call");
  hasNot(app, /the opponent's oil \(Alternate Function\)/, "app.js carries no hardcoded own-side hint");
  hasNot(app, /the opponent's oil\. Click or Ctrl\+V/, "app.js carries no hardcoded foe-side hint");

  // ---- 5. the comment path: `resources.fuel.freeEras`, read by oilSpec() ---------------------
  const config = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const resources = (config && config.resources) || {};
  if (!resources.fuel || !Array.isArray(resources.fuel.freeEras)) fail("config has no resources.fuel.freeEras list");
  if (resources.oil !== undefined) fail("config grew a resources.oil block; the fuel row is the oil spec and two rows would drift");
  // Built, not written: this pin must not carry the token it forbids.
  const wrongPath = "resources." + "oil.freeEras";
  for (const file of [path.join("web", "public", "command.mjs"), path.join("web", "test", "nodes", "pb365_purse_oil_eras.mjs")]) {
    const text = readFileSync(path.join(root, file), "utf8");
    if (text.includes(wrongPath)) fail(file + " still cites " + wrongPath);
    hasNot(text, /resourceSpec\(\)\.freeEras/, file + " does not call resourceSpec bare for the free list");
  }
}
