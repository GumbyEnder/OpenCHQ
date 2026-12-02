// PB-479: the concealed year's fuel-shortage income penalty is scaled 3/2 - and it is the
// CONCEALED year, not 2023.
//
// THE LINE. FUN_15f4_0664 @ 15f4:0664 (decompiled.c 4735-4741), inside the per-admiral settlement:
//
//     uVar8 = FUN_39ca_2e88(uVar5 - local_12, ..., local_e, 0);      // (income - taken) x cities
//     local_14 = FUN_39ca_2dec(uVar8, uVar4, uVar3);                 // 32-bit divide
//     if ((3 < *(uint *)0x19e) && (local_14 = local_14 * 3 >> 1, local_e < local_14)) {
//       local_14 = local_e;                                          // clamp to the city count
//     }
//     local_e = local_e - local_14;                                  // paying cities, after the debt
//
// The scaled quantity is the UNPAID share taken off the city count (the fuel-shortage debt), not
// income: the settlement subtracts it. So "concealed income x1.5" is a misreading of the line -
// what is 1.5x in ???? is the shortfall.
//
// THE YEAR. 0x19e is the setup's scenario index, 0-based: the start-cash override two screens up
// reads `*(uint *)0x19e < 2` for 1918 and 1942 (:4690), and the port's own era order
// (match.mjs ERAS) is ["1918","1942","1986","2023","9999"], so `3 < 0x19e` names exactly 9999.
// The shipped config keyed the scale on "2023" - the index is 3, which is NOT > 3 - so the
// penalty landed a year early and the concealed year got none of it.
//
// Arms, all through the production door (resources.oilIncome, which economy.pay calls):
//   (a) the era order the exe's index addresses: 2023 is 3, 9999 is 4, so `> 3` is 9999 alone;
//   (b) the config carries the scale on 9999 and nowhere else;
//   (c) on ONE dry board, for city counts 1..20, the concealed year loses exactly
//       min(count, floor(lost2023 * 3 / 2)) cities while 2023 and 1986 each lose `lost2023` - the
//       exe's integer `* 3 >> 1`, not a float factor - and at least one count is non-zero;
//   (d) the clamp holds: a side is never charged more cities than it has.
import { readFileSync } from "node:fs";
import path from "node:path";

import { openMatch, ERAS } from "../../server/match.mjs";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { meterOf, oilFlow, oilIncome, oilSpec } from "../../server/resources.mjs";

export const name = "pb479_concealed_oil_scale";

function fail(message) {
  throw new Error("pb479: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// A 1986 board whose blue side owns no type-5 field and starts on an empty reserve, so the first
// settlement is a genuine deficit - the same fixture pb366_oil_crunch arms its penalty on.
function dryRoom() {
  const board = boardPayload();
  const match = openMatch("1986", matchSites("1986", board));
  seedOwners(match);
  match.clock = "running";
  match.round = 1;
  for (const site of match.sites) {
    if (!site) continue;
    if (site.owner === "blue" && Number(site.type) === 5) site.owner = "red";
  }
  const meter = meterOf(match, "blue", "fuel");
  meter.held = 0;
  meter.dry = false;
  // The divisor oilIncome divides by is `0x1452` as the settlement left it (meter.lastOut), i.e. a
  // PREVIOUS round's demand. The board's own Out leaves a deficit of ~0.9 of the demand, which the
  // clamp would swallow on every arm; storing a 4x demand - a year in which the side held four
  // times as many paying cities - keeps the shortfall a fraction the scale can actually move. The
  // field is production-read, never test-only.
  const flow = oilFlow(match, "blue");
  meter.lastOut = Math.max(1, Math.round(Number(flow && flow.out) * 4));
  if (match.sides.blue) {
    match.sides.blue.fuel = 0;
    match.sides.blue.dry = false;
  }
  return match;
}

const lostFor = (match, era, count) => {
  const before = { ...match, era };
  const result = oilIncome(before, "blue", count);
  return count - Number(result.cities);
};

export async function run() {
  // ---- (a) the index the exe tests, read from the port's own era order -------------------------
  eq("(a) the port's era order is the exe's index order", ERAS, ["1918", "1942", "1986", "2023", "9999"]);
  eq("(a) 2023 is index 3, which `3 < 0x19e` does NOT select", ERAS.indexOf("2023"), 3);
  eq("(a) 9999 is index 4, which `3 < 0x19e` selects", ERAS.indexOf("9999"), 4);

  // ---- (b) the config: the scale sits on the concealed year and nowhere else -------------------
  const spec = oilSpec();
  must(Boolean(spec), "(b) there is no fuel spec in config/game.json");
  const scale = spec.incomePenaltyEraScale || {};
  eq("(b) the concealed year carries the 3/2 scale", Number(scale["9999"]), 1.5);
  eq("(b) 2023 does NOT carry it (index 3 is not > 3)", Object.prototype.hasOwnProperty.call(scale, "2023"), false);

  // The config file itself, so a build that ships a different tunables path still fails here.
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..");
  const raw = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  eq("(b) config/game.json resources.fuel.incomePenaltyEraScale keys",
    Object.keys(raw.resources.fuel.incomePenaltyEraScale).filter((key) => !key.startsWith("_")), ["9999"]);

  // ---- (c) the arithmetic, on one board, across every city count the fixture can carry ---------
  const match = dryRoom();
  const rows = [];
  for (let count = 1; count <= 20; count += 1) {
    const base = lostFor(match, "2023", count);
    const older = lostFor(match, "1986", count);
    const concealed = lostFor(match, "9999", count);
    rows.push([count, base, concealed]);
    eq("(c) 1986 is not scaled (count " + count + ")", older, base);
    eq("(c) the concealed year takes the exe's `lost * 3 >> 1` for count " + count,
      concealed, Math.min(count, Math.floor((base * 3) / 2)));
  }
  const nonZero = rows.filter(([, base]) => base > 0);
  must(nonZero.length >= 5, "(c) the fixture never produced a deficit (rows " + JSON.stringify(rows) + ")");
  const differs = rows.filter(([count, base, concealed]) => concealed !== base && concealed < count);
  must(differs.length >= 3,
    "(c) no arm shows the scale actually changing the outcome (rows " + JSON.stringify(rows) + ")");

  // ---- (d) the clamp ---------------------------------------------------------------------------
  for (const [count, , concealed] of rows) {
    must(concealed <= count, "(d) count " + count + " lost " + concealed + " cities, more than it has");
  }

  console.log("pb479_concealed_oil_scale: the fuel-shortage debt is `lost * 3 >> 1` in ???? only " +
    "(the exe's `3 < 0x19e`, index 4 of [" + ERAS.join(",") + "]); rows " +
    JSON.stringify(rows.slice(0, 8)) + " (count, lost-2023, lost-9999)");
}
