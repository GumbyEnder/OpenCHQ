// Node test: PB-535 (PM 12690) - on an 1986 fixture the oil chip flashes red in exactly the state
// the manual describes, and is quiet in the states it does not.
//
// Manual p.6 (Monitor One), manual_pages.txt l.117-118: when oil income is less than what the side
// is using AND the reserves are going down, "the word 'oil' flashes red to warn you". The rule has
// two clauses; a chip that flashes on either one alone is wrong in both directions - it warns a
// side whose wells still pay the bill, and it warns a side whose reserve is already empty and can
// no longer fall.
//
// What rides where:
//   - the predicate is the SERVER's, in resources.oilReadout (`short = uses && held > 0 && in < out`,
//     PB-438); the page must not own a second copy of it;
//   - the page's whole state is one class (`oilshort` -> red + blink) toggled from that flag, plus
//     the word "OIL" that only exists while the flag is on (PB-239 / PB-247);
//   - eras that do not spend a reserve (1918/1942, `uses: false`) never enter the state.
//
// Arms (each fails with its own sentence):
//   (a) the 1986 bleed: in 600 < out 850 with a reserve in hand -> short true, and the settlement
//       really takes the reserve down;
//   (b) 1986 at in == out with a reserve in hand -> short false (the row a `in <= out` mutant reds);
//   (c) 1986 with in > out, and the drained side at held 0 -> short false, unmet true;
//   (d) the 1986 opening board itself reads quiet: 2200 In vs 1754 Out (so the fixture in (a) is a
//       bleed a player can reach, not the shipped opening);
//   (e) 1942 carries no oil use -> never short;
//   (f) the seat payload the page reads carries the same flag;
//   (g) the page draws the flash from the flag and nothing else: the class toggle, the OIL word,
//       the red and the blink all still exist, each in one place.
//
// Mutants that must red this file: web/test/mutants/pb535_oil_flash_mutants.py
// Live page half: tests/e2e/pb535-oil-flash-live.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { openMatch } from "../../server/match.mjs";
import { meterOf, oilReadout, upkeepResources } from "../../server/resources.mjs";
import { forSeat } from "../../server/view.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";

export const name = "pb535_oil_flash_1986";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// A 1986 room with an exact count of blue wells and blue cities and no pieces. 1986 is the era the
// card names; the roster is cleared because the opening pieces add Out and cities nobody counted.
function room({ wells, cities, held, era = "1986" }) {
  const match = openMatch(era, []);
  match.sites = [];
  match.pieces = [];
  match.round = 1;
  match.clock = "running";
  let id = 500;
  for (let i = 0; i < wells; i += 1) {
    match.sites.push({ id: id += 1, name: "well " + id, kind: "facility", type: 5, owner: "blue", x: 10 + i, y: 10 });
  }
  for (let i = 0; i < cities; i += 1) {
    match.sites.push({ id: id += 1, name: "city " + id, kind: "city", owner: "blue", x: 20 + (i % 20), y: 40 + Math.floor(i / 20) });
  }
  match.sides.blue.resources = { fuel: { held, dry: held === 0 } };
  match.sides.blue.fuel = held;
  match.sides.blue.dry = held === 0;
  return match;
}

export async function run() {
  // ---- (a) the flash's own state: In < Out with a reserve still there to fall ------------------
  // 3 wells x 200 = 600 In; 13 paying cities x 50 + 200 Out = 850.
  const bleeding = room({ wells: 3, cities: 13, held: 3000 });
  const readBleeding = oilReadout(bleeding, "blue");
  eq([readBleeding.in, readBleeding.out], [600, 850], "(a) the 1986 bleed's flow");
  eq(readBleeding.short, true, "(a) 1986 in < out with a reserve in hand is the flash state");

  const before = Number(meterOf(bleeding, "blue", "fuel").held);
  upkeepResources(bleeding);
  const after = Number(meterOf(bleeding, "blue", "fuel").held);
  eq(after < before, true, "(a) the reserve goes down while the flash is on (" + before + " -> " + after + ")");
  eq(after, 2750, "(a) 3000 + 600 - 850 = 2750; the covered bill is paid in full");

  // ---- (b) In == Out with a reserve in hand is quiet: nothing is falling ----------------------
  // 3 wells (600) pay exactly an eight-city bill (8 x 50 + 200 = 600).
  const level = room({ wells: 3, cities: 8, held: 3000 });
  const readLevel = oilReadout(level, "blue");
  eq([readLevel.in, readLevel.out], [600, 600], "(b) 1986 at level flow");
  eq(readLevel.short, false, "1986 at in == out is quiet, even with a reserve in hand");

  // ---- (c) the other two quiet states ---------------------------------------------------------
  const covered = room({ wells: 6, cities: 13, held: 3000 });
  const readCovered = oilReadout(covered, "blue");
  eq([readCovered.in, readCovered.out], [1200, 850], "(c) 1986 six wells pay a thirteen-city bill");
  eq(readCovered.short, false, "1986 at in > out is not the warning, whatever the reserve");

  const drained = room({ wells: 3, cities: 13, held: 0 });
  const readDrained = oilReadout(drained, "blue");
  eq(readDrained.short, false, "1986 at held 0 is not the flash state: an empty reserve cannot fall");
  eq(readDrained.unmet, true, "the drained 1986 side reads the small demand bar instead (l.171)");

  // ---- (d) the shipped 1986 opening board is quiet -------------------------------------------
  const opened = openMatch("1986", matchSites("1986"));
  seedOwners(opened);
  const readOpened = oilReadout(opened, "blue");
  // PB-633: 1986 opens on the original's 31 blue pieces. PB-654: this is the OPENING frame, so the
  // Out base is SETUP's 100 -> 1650 + 62 = 1712; the war round's 1812 is pinned in
  // pb654_setup_out_base (round 1) and stays the reference the flash state is measured against.
  eq([readOpened.in, readOpened.out], [2200, 1712], "(d) the 1986 opening board's flow");
  eq(readOpened.short, false, "(d) 1986 Blue opens quiet; the flash is a state the player can reach");

  // ---- (e) an era with no oil use never enters the state -------------------------------------
  const early = room({ wells: 0, cities: 13, held: 900, era: "1942" });
  const readEarly = oilReadout(early, "blue");
  eq(readEarly.uses, false, "(e) 1942 carries no oil use");
  eq(readEarly.short, false, "(e) 1942 never flashes, even with held > 0 and in < out");

  // ---- (f) the seat payload the page reads carries the same flag ------------------------------
  const seatBleeding = forSeat(bleeding, "blue").seat;
  if (!seatBleeding || !seatBleeding.oil) fail("(f) the seat carries no oil readout");
  eq(seatBleeding.oil.short, true, "(f) the seat payload is short for the bleeding 1986 side");
  eq(forSeat(level, "blue").seat.oil.short, false, "(f) and quiet for the level one");

  // ---- (g) the page's half: one class, one word, one red, one blink --------------------------
  const app = readFileSync(fileURLToPath(new URL("../../public/app.js", import.meta.url)), "utf8");
  if (!/el\.classList\.toggle\("oilshort", Boolean\(budget && budget\.short === true\)\)/.test(app)) {
    fail("app.js no longer toggles oilshort from the server's own short flag");
  }
  if (!/if \(budget && budget\.short === true\) \{[^}]*word\.className = "oilword"/s.test(app)) {
    fail("app.js no longer builds the OIL word under the server's own short flag");
  }
  const css = readFileSync(fileURLToPath(new URL("../../public/app.css", import.meta.url)), "utf8");
  const rule = css.slice(css.indexOf(".pursechip.oilshort"));
  if (!/animation:\s*oilblink/.test(rule.slice(0, 400))) fail("the oilshort chip lost its oilblink");
  if (!/color:\s*(var\(--red|#)/.test(rule.slice(0, 400))) fail("the oilshort chip lost its warning red");
  if (/inherit|currentcolor/i.test((rule.slice(0, 400).match(/color:\s*([^;]+);/) || [])[1] || "")) {
    fail("the oilshort chip inherits its colour instead of carrying the warning red");
  }
}
