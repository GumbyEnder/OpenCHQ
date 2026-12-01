// Node test: PB-438 — the OIL flash is the BLEED state: In < Out AND a reserve that is still there
// to fall.
//
// Manual tutorial l.117-118 (page UNVERIFIED in manual_pages.txt): when a side's oil income is less
// than what it is using and its reserves are going down, "the word 'oil' flashes red"; l.171: once
// the reserves are gone, a small bar in the Out column shows the oil the side still needs.
//
// PB-239 shipped the first clause (in < out) and PB-368 the second bar (unmet). The gap this node
// pins is the joint: at held 0 the reserve cannot fall, so the flash must stop and the demand bar is
// the state the manual gives instead.
//
// What fails if this node is removed:
//   - the flag goes back to in < out alone, and a side with an empty reserve keeps flashing a loss
//     it can no longer take (the state the PM's card read out of the manual);
//   - the falling half is written as `held >= 0`, a no-op, or is moved into the page (a second copy
//     of the predicate), instead of living in oilReadout;
//   - `unmet` is gated on `short`, which would delete the small bar exactly when the flash stops -
//     the two states are complements, not a fallback chain;
//   - the page stops toggling the chip from the server's own `short`, or the flash loses its red.
//
// The live page half (a real 2023 side bleeding and then drained, chip measured both ways) is the
// e2e leg beside this file: tests/e2e/pb438-oil-warning.mjs.

import { openMatch } from "../../server/match.mjs";
import { meterOf, oilReadout, upkeepResources } from "../../server/resources.mjs";
import { forSeat } from "../../server/view.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const name = "pb438_oil_bleed";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// A room with an exact count of blue wells and blue cities, no pieces (the opening roster would add
// wells and cities nobody counted). `held` is the reserve the side carries into the round.
function room({ wells, cities, held, era = "2023" }) {
  const match = openMatch(era, []);
  match.sites = [];
  match.pieces = [];
  match.round = 1;
  match.clock = "running";
  let id = 100;
  for (let i = 0; i < wells; i += 1) {
    match.sites.push({ id: id += 1, name: "well " + id, kind: "facility", type: 5, owner: "blue", x: 10 + i, y: 10 });
  }
  for (let i = 0; i < cities; i += 1) {
    match.sites.push({ id: id += 1, name: "city " + id, kind: "city", owner: "blue", x: 20 + (i % 20), y: 30 + Math.floor(i / 20) });
  }
  match.sides.blue.resources = { fuel: { held, dry: held === 0 } };
  match.sides.blue.fuel = held;
  match.sides.blue.dry = held === 0;
  return match;
}

export async function run() {
  // ---- the bleed: in 600 < out 850 with a pile in hand — the flash's own state ----------------
  // 3 wells at 200 a round = 600; 13 cities at 50 plus the 200 base = 850.
  const bleeding = room({ wells: 3, cities: 13, held: 4000 });
  const readBleeding = oilReadout(bleeding, "blue");
  eq([readBleeding.in, readBleeding.out], [600, 850], "the bleed's flow");
  eq(readBleeding.short, true, "in < out with a reserve in hand is the warning state");

  // and the reserve really falls: the settlement, not this node's arithmetic, decides that.
  const beforeBleed = Number(meterOf(bleeding, "blue", "fuel").held);
  upkeepResources(bleeding);
  const afterBleed = Number(meterOf(bleeding, "blue", "fuel").held);
  eq(afterBleed < beforeBleed, true, "the reserve goes down while the flash is on (" + beforeBleed + " -> " + afterBleed + ")");
  eq(afterBleed, 3750, "4000 + 600 - 850 = 3750, the covered bill paid in full");

  // ---- the drained side: same flow, nothing left to lose — the flash's OFF state --------------
  const drained = room({ wells: 3, cities: 13, held: 0 });
  const readDrained = oilReadout(drained, "blue");
  eq([readDrained.in, readDrained.out, readDrained.demand], [600, 600, 850],
    "at held 0 the reserve pays 600 of an 850 bill");
  eq(readDrained.short, false, "in < out with no reserve is NOT the flash state (PB-438)");
  eq(readDrained.unmet, true, "the small demand bar is what that side reads instead (l.171)");

  const beforeDrained = Number(meterOf(drained, "blue", "fuel").held);
  upkeepResources(drained);
  const afterDrained = Number(meterOf(drained, "blue", "fuel").held);
  eq([beforeDrained, afterDrained], [0, 0], "a reserve at 0 cannot fall, so there is no bleed to warn about");

  // ---- the two quiet states that were already quiet -------------------------------------------
  const covered = room({ wells: 6, cities: 12, held: 500 });
  const readCovered = oilReadout(covered, "blue");
  eq([readCovered.in, readCovered.out], [1200, 800], "six wells pay a twelve-city bill: in > out");
  eq(readCovered.short, false, "in > out is not the warning, whatever the reserve");

  // Exactly level flow with a reserve in hand: three wells (600) pay eight cities (8 x 50 + 200).
  // Nothing is falling, so nothing warns — this is the row a `in <= out` mutant reds.
  const level = room({ wells: 3, cities: 8, held: 500 });
  const readLevel = oilReadout(level, "blue");
  eq([readLevel.in, readLevel.out], [600, 600], "three wells pay exactly an eight-city bill");
  eq(readLevel.short, false, "in == out is not the warning, even with a reserve in hand");

  const emptyButFed = room({ wells: 6, cities: 12, held: 0 });
  eq(oilReadout(emptyButFed, "blue").short, false, "an empty reserve with in > out is still not the warning");

  // ---- 1942 carries no oil use at all (PB-365): no warning state to enter ----------------------
  const early = room({ wells: 0, cities: 13, held: 900, era: "1942" });
  const readEarly = oilReadout(early, "blue");
  eq(readEarly.uses, false, "1942 carries no oil use");
  eq(readEarly.short, false, "1942 never enters the warning, even with held > 0 and in < out");

  // ---- the seat payload the page reads carries the same flag ----------------------------------
  const seatBleeding = forSeat(bleeding, "blue").seat;
  if (!seatBleeding || !seatBleeding.oil) fail("the seat carries no oil readout");
  eq(seatBleeding.oil.short, true, "the seat payload is short for the bleeding side");
  eq(forSeat(drained, "blue").seat.oil.short, false, "and not short for the drained one");

  // ---- the page's half: the chip is drawn from the server's flag, and it flashes red -----------
  const app = readFileSync(fileURLToPath(new URL("../../public/app.js", import.meta.url)), "utf8");
  if (!/el\.classList\.toggle\("oilshort", Boolean\(budget && budget\.short === true\)\)/.test(app)) {
    fail("app.js no longer toggles oilshort from the server's own short flag");
  }
  const css = readFileSync(fileURLToPath(new URL("../../public/app.css", import.meta.url)), "utf8");
  const rule = css.slice(css.indexOf(".pursechip.oilshort"));
  if (!/animation:\s*oilblink/.test(rule.slice(0, 400))) fail("the oilshort rule lost its oilblink");
  if (!/color:\s*var\(--red|color:\s*#/.test(rule.slice(0, 400))) fail("the oilshort rule lost its red");

  // ---- and the flag's own source keeps the falling term, in the server ------------------------
  const src = readFileSync(fileURLToPath(new URL("../../server/resources.mjs", import.meta.url)), "utf8");
  const flag = src.slice(src.indexOf("const short = uses &&"), src.indexOf("const bill ="));
  if (!/held > 0/.test(flag)) fail("oilReadout's short lost the reserve-falling term (held > 0)");
  if (!/flow\.in < flow\.out/.test(flag)) fail("oilReadout's short lost the flow term (in < out)");
}
