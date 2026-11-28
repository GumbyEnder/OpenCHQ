// Node test: PB-360 — the 1942 board's Sevastopol is a base, not a paying city.
//
// The ticket read a playtest (1942, match bd258844d6fe1f95) where Sevastopol at 178,37 was taken
// at round 8 - log "took Sevastopol", "capture reward +2b" - and the purse chip stayed at
// 1.55 b/rd. The premise was that Sevastopol is a type-4 paying city, so the count owed 1.60.
//
// The board says otherwise. Sevastopol is site 21 and the 1942 era table gives it subtype 3 - a
// base - while the asset list's `kind` calls it a city. PB-150 (AC2) pays for subtype 4 cities and
// every capital after the first; a type-3 base never pays round income, and PB-155 gives it the
// 2 b capture reward. 2 b and no income is exactly what the playtest saw, so the playtest was
// reading a correct board, not a broken purse.
//
// What this pins, on the real board rather than a hand-built one:
//   1. 1942 opens Blue at 31 paying sites / 1.550 b/rd (PB-150 criterion 1), so the 1.55 the
//      playtest read is the opening's own number;
//   2. Sevastopol is kind "city" with subtype 3 on 1942, the mismatch that made the ticket look
//      like a bug: the rule reads the subtype;
//   3. taking it at 178,37 pays 2 b, marks it unready to round 23 (PB-155) and leaves the paying
//      count where it was - the purse chip's own text still reads "1.55b/rd";
//   4. a real type-4 capture on the same board moves 31 -> 32 and the chip to "1.6b/rd", so the
//      arithmetic under the ticket is alive and this is a data reading, not a dead code path.

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { atWar } from "../wartime.mjs";
import { occupy, payoutFor, seedOwners } from "../../server/economy.mjs";
import { captureReward, cityIncome } from "../../server/rules.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { purseSummaryParts } from "../../public/command.mjs";

export const name = "pb360_capture_income_board";

function must(cond, message, fail) {
  if (!cond) fail(message);
}

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// The seat shape the page paints from (view.mjs `seatStatus` -> `income: payoutFor(...)`), so the
// chip's text is checked through the same function the strip calls.
function seatOf(match, side) {
  const income = payoutFor(match, side);
  return { cash: Number(match.sides[side].cash) || 0, income };
}

function chip(match, side) {
  return purseSummaryParts(seatOf(match, side));
}

export async function run(ctx) {
  const { fail } = ctx;
  const perCity = Number(cityIncome());
  const reward = Number(captureReward());

  const match = atWar(openMatch("1942", matchSites("1942")));
  seedOwners(match);
  match.sides.blue.cash = 50_000;
  match.sides.red.cash = 50_000;

  // ---- 1. the opening the playtest started from ------------------------------------------
  {
    const blue = payoutFor(match, "blue");
    eq(blue.cities, 31, "1942 Blue opens on 31 paying sites (PB-150 criterion 1)", fail);
    eq(blue.amount, 1550, "1942 Blue opens on 1.550 b/rd", fail);
    eq(chip(match, "blue").income, " +1.55b/rd", "the purse chip opens on 1.55b/rd", fail);
  }

  // ---- 2. Sevastopol's own row ------------------------------------------------------------
  const sev = match.sites.find((site) => site && site.name === "Sevastopol");
  {
    must(sev, "the 1942 board must carry Sevastopol", fail);
    eq([Number(sev.x), Number(sev.y)], [178, 37], "Sevastopol sits at 178,37 (the playtest cell)", fail);
    eq(sev.kind, "city", "Sevastopol's asset kind is a city — the word that made the ticket look like a bug", fail);
    eq(siteTypeOf(sev), 3, "the 1942 era table gives Sevastopol subtype 3 (a base); the rule reads the subtype", fail);
    eq(sev.owner, "red", "Sevastopol opens red on 1942", fail);
  }

  // ---- 3. the playtest's capture: 2 b, no income ------------------------------------------
  {
    match.round = 8;
    match.pieces = [{ id: "b1", side: "blue", kind: "infantry", domain: "land", x: sev.x, y: sev.y, path: [] }];
    const events = occupy(match);
    const took = events.find((event) => event.type === "capture" && event.site === sev.id);
    const paid = events.find((event) => event.type === "capture_reward" && event.site === sev.id);
    must(took, "a blue piece standing on Sevastopol must take it", fail);
    eq([took.side, took.from, took.name], ["blue", "red", "Sevastopol"], "the capture names the site and the sides", fail);
    must(paid, "a type-3 base capture must pay the PB-155 reward", fail);
    eq(paid.amount, reward, "the capture reward is the shipped 2 b", fail);
    eq(paid.amount, 2000, "the playtest's 'capture reward +2b' is 2000 million", fail);
    eq(paid.readyRound, 23, "a captured base is unready to round 8+15 = 23", fail);
    eq(sev.readyRound, 23, "the unready mark lands on the site", fail);
    eq(payoutFor(match, "blue").cities, 31, "taking a type-3 base must not add a paying site", fail);
    eq(chip(match, "blue").income, " +1.55b/rd", "after the capture the chip still reads 1.55b/rd — the playtest's observation, from a correct board", fail);

    // The 15-round window the ticket waited out changes nothing: the site was never a payer.
    match.round = 23;
    eq(payoutFor(match, "blue").cities, 31, "at round 23 the base is ready again and still pays no income", fail);
    eq(chip(match, "blue").income, " +1.55b/rd", "round 23's chip still reads 1.55b/rd", fail);
  }

  // ---- 4. control: a type-4 capture does move the number ----------------------------------
  {
    const city = match.sites.find((site) => site && site.owner === "red" && siteTypeOf(site) === 4);
    must(city, "the 1942 board must carry a red type-4 city to test the control", fail);
    match.round = 24;
    match.pieces = [{ id: "b2", side: "blue", kind: "infantry", domain: "land", x: city.x, y: city.y, path: [] }];
    occupy(match);
    eq(city.owner, "blue", "the blue piece must take the type-4 city " + city.name, fail);
    eq(payoutFor(match, "blue").cities, 32, "capturing a type-4 city adds one paying site", fail);
    eq(payoutFor(match, "blue").amount, 31 * perCity + perCity, "32 paying sites pay 1.600 b/rd", fail);
    eq(chip(match, "blue").income, " +1.6b/rd", "the chip reads 1.6b/rd after a paying city, so the path is alive", fail);
  }

  console.log(
    "pb360 ok: Sevastopol (site 21) is subtype 3 on 1942 — capture pays 2 b and adds no income; " +
      "a type-4 capture moves the chip 1.55 -> 1.6 b/rd"
  );
}
