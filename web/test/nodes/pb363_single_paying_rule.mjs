// Node test: PB-363 - the paying count has one source, and both readouts read it.
//
// PB-150's rule (FUN_2dfc_1246 @ 2dfc:1246) is
//     count(type 4) + max(0, count(type 1) + count(type 2) - 1)
// and before this ticket it was written out twice: economy.mjs's incomeCounts (the purse chip,
// via payoutFor) and resources.mjs's buildOilSummary / sitetype.payingCount (the oil dialog).
// Two copies of one expression are two chances to drift, and a drift would show a player a purse
// chip that disagrees with the Economy dialogue about the same board.
//
// What this pins:
//   1. One expression exists - sitetype.payingFromCounts - and no module outside sitetype.mjs
//      carries a second copy of it or a second subtype-4/1/2 test for paying (source-level pin,
//      so a future copy reds here instead of drifting silently).
//   2. On the real 1942 board the purse chip's count and the oil summary's count agree, for both
//      sides, and both equal a count derived in this file straight from the site subtypes.
//   3. The served numbers do not move: Blue 31 paying / 1.550 b/rd, Red 18 / 0.900 b/rd.
//   4. A type-3 base (Sevastopol, id 21) contributes nothing to either readout.

import { readFileSync } from "node:fs";
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { atWar } from "../wartime.mjs";
import { payoutFor, seedOwners } from "../../server/economy.mjs";
import { buildOilSummary } from "../../server/resources.mjs";
import { cityIncome } from "../../server/rules.mjs";
import { payingBucket, payingCount, siteTypeOf } from "../../server/sitetype.mjs";

export const name = "pb363_single_paying_rule";

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function must(cond, message, fail) {
  if (!cond) fail(message);
}

// The paying count, written here the long way from the subtype bytes so the assertion does not
// simply call the function under test. This is the ticket's own arithmetic, not a mirror of the
// implementation: type 4 pays one, type 1/2 pay one each after the side's first.
function countFromSubtypes(sites, side) {
  let cities = 0;
  let capitals = 0;
  for (const site of sites) {
    if (!site || site.owner !== side) continue;
    const type = site.type;
    if (type === 4) cities += 1;
    else if (type === 1 || type === 2) capitals += 1;
  }
  return cities + Math.max(0, capitals - 1);
}

function source(rel) {
  return readFileSync(new URL("../../server/" + rel, import.meta.url), "utf8");
}

export async function run(ctx) {
  const { fail } = ctx;

  // ---- 1. one expression, one place -------------------------------------------------------
  {
    const economy = source("economy.mjs");
    const resources = source("resources.mjs");
    const sitetype = source("sitetype.mjs");

    must(sitetype.includes("export function payingFromCounts("),
      "sitetype.mjs exports the shared paying expression", fail);
    must(sitetype.includes("export function payingBucket("),
      "sitetype.mjs exports the shared subtype-to-paying mapping", fail);

    must(economy.includes("payingFromCounts("),
      "the purse chip's module calls payingFromCounts", fail);
    must(resources.includes("payingFromCounts("),
      "the oil summary's module calls payingFromCounts", fail);

    const secondArithmetic = /\.(cities|type4) \+ Math\.max\(0, \.[a-z]+ - 1\)|\.capitals - 1\)/;
    must(!secondArithmetic.test(economy),
      "economy.mjs carries no second copy of the paying expression", fail);
    must(!secondArithmetic.test(resources),
      "resources.mjs carries no second copy of the paying expression", fail);

    const secondSubtypeTest = /type === 4\) row\.(cities|type4) \+= 1|type === 4\) rows\.push/;
    must(!secondSubtypeTest.test(economy),
      "economy.mjs decides paying by subtype only through payingBucket", fail);
    must(!secondSubtypeTest.test(resources),
      "resources.mjs decides paying by subtype only through payingBucket", fail);
  }

  // ---- 2-4. the real 1942 board -----------------------------------------------------------
  const perCity = Number(cityIncome());
  const match = atWar(openMatch("1942", matchSites("1942")));
  seedOwners(match);
  match.sides.blue.cash = 50_000;
  match.sides.red.cash = 50_000;

  const summary = buildOilSummary(match);
  for (const side of ["blue", "red"]) {
    const chip = payoutFor(match, side);
    const oil = summary[side];
    const hand = countFromSubtypes(match.sites, side);
    eq(chip.cities, oil.cities, `1942 ${side}: the purse chip and the oil summary count the same sites`, fail);
    eq(chip.cities, hand, `1942 ${side}: the shared count equals this file's own subtype count`, fail);
    eq(chip.cities, payingCount(match.sites.filter((site) => site && site.owner === side)),
      `1942 ${side}: sitetype.payingCount agrees with the chip`, fail);
  }

  // The served numbers, unchanged by the refactor (AC e).
  const blue = payoutFor(match, "blue");
  eq(blue.cities, 31, "1942 Blue opens on 31 paying sites", fail);
  eq(blue.amount, 31 * perCity, "1942 Blue opens on 31 x the per-city rate", fail);
  eq(blue.amount, 1550, "1942 Blue opens on 1.550 b/rd", fail);

  const red = payoutFor(match, "red");
  eq(red.cities, 18, "1942 Red opens on 18 paying sites", fail);
  eq(red.amount, 900, "1942 Red opens on 900 M = 0.900 b/rd", fail);
  eq(Number((red.amount / 1000).toFixed(3)), 0.9, "1942 Red income reads 0.900", fail);

  // ---- 4. a type-3 base is not a payer, in either readout ----------------------------------
  {
    const sevastopol = match.sites.find((site) => site && Number(site.id) === 21);
    must(sevastopol, "the 1942 board carries Sevastopol as id 21", fail);
    eq(siteTypeOf(sevastopol), 3, "1942 Sevastopol's subtype is 3 (a base)", fail);
    eq(payingBucket(siteTypeOf(sevastopol)), "", "the shared mapping gives a type-3 base no paying bucket", fail);
    eq(payingCount([sevastopol]), 0, "a type-3 base alone pays nothing", fail);
    const asPaying = { ...sevastopol, owner: "blue" };
    const withBase = match.sites.filter((site) => site && site.owner === "blue").concat([asPaying]);
    eq(payingCount(withBase), payingCount(match.sites.filter((site) => site && site.owner === "blue")),
      "owning a type-3 base does not move the paying count", fail);
  }
}
