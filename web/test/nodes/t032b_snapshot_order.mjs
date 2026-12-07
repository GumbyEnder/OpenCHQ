// T-032 part C follow-up, PB-261b (PM 9468 §3, AC per frodo 9471 §4 / PM 9473 §2): the start
// snapshot must be taken AFTER the era's ownership is seeded, not before.
//
// The defect this pins: tools/t032-bot-vs-bot.mjs read `const start = cityCount(...)` at :247
// while `seedOwners` only ran lazily on the first buy. The file years (1918/1942/1986) arrive with
// their opening owners already on the site rows, so pre-seed and post-seed agreed there. 2023 rolls
// its owners, so its pre-seed board is ownerless: start 0/0, and every 2023 row's "cities taken"
// was measured against an empty board (rung 2 read 13/10 as 13/10 taken).
//
// Two arms, both required:
//   1. ORDER (static, over the harness source): `seedOwners(match);` appears before
//      `openingCapitals(match)` and before the `const start = {` snapshot inside playMatch.
//   2. BOARD (behavioural, over the engine): for each era, the pre-seed count vs the post-seed count.
//      2023 seed 2023 must read 0/0 before and 10/10 after (PB-656 deals 9 cities + a capital a seat);
//      a second seedOwners call must not move a
//      single owner (the engine seeds once per match object, WeakSet-guarded). The three file eras
//      are the negative control: their counts must be identical on both sides of the seed.
//
// Lives under web/test/nodes because that is where npm test (`web/test/run.mjs`) discovers node
// tests; a test in tools/ is not run by the suite.
export const name = "t032b_snapshot_order";

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const HARNESS = path.join(root, "tools", "t032-bot-vs-bot.mjs");

const CITY_KINDS = new Set(["city", "capital"]);
const cityCount = (match, side) =>
  match.sites.filter((site) => site && site.owner === side && CITY_KINDS.has(String(site.kind))).length;
const counts = (match) => ({ blue: cityCount(match, "blue"), red: cityCount(match, "red") });
const labels = (c) => c.blue + "/" + c.red;
const pairText = (pair) => "[" + pair.map((row) => row[0] + ":" + (row[1] || "null")).join(", ") + "]";
const capitalPair = (match) => (match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list : [])
  .map((capital) => {
    const site = match.sites.find((row) => String(row.id) === String(capital.siteId));
    return [String(capital.siteId), site ? site.owner : "(missing)"];
  });

export async function run(ctx) {
  const { fail } = ctx;
  const failures = [];
  const check = (ok, message) => {
    if (!ok) failures.push(message);
    return ok;
  };

  // ---- arm 1: the harness must seed before it snapshots ------------------------------------------
  let source = "";
  try {
    source = readFileSync(HARNESS, "utf8");
  } catch {
    fail("tools/t032-bot-vs-bot.mjs is missing; the snapshot-order arm has nothing to read");
  }
  const body = source.slice(source.indexOf("function playMatch("));
  const atSeed = body.indexOf("seedOwners(match);");
  const atCapitals = body.indexOf("const opening = openingCapitals(match);");
  const atStart = body.indexOf("const start = { blue: cityCount(match, \"blue\")");
  console.log("arm 1 (order, tools/t032-bot-vs-bot.mjs playMatch):");
  console.log("  seedOwners(match) at +" + atSeed + ", openingCapitals at +" + atCapitals +
    ", start snapshot at +" + atStart);
  check(atSeed >= 0, "playMatch never calls seedOwners");
  check(atCapitals > atSeed && atStart > atSeed,
    "seedOwners(match) must precede openingCapitals and the start snapshot (seed +" + atSeed +
    ", capitals +" + atCapitals + ", start +" + atStart + ")");
  check(atSeed < atCapitals, "the capital-set baseline is read before ownership is seeded");

  // ---- arm 2: what the two orders actually read, per era -----------------------------------------
  const board = boardPayload();
  const ERAS = ["1918", "1942", "1986", "2023"];
  const SEED = 2023; // the seed the PB-261 census used for 2023's rolled board
  const measured = {};
  console.log("arm 2 (board, pre-seed vs post-seed city counts, seed " + SEED + "):");
  for (const era of ERAS) {
    const match = openMatch(era, matchSites(era, board), { seed: SEED, opponentLevel: 3 });
    const before = counts(match);
    const capitalsBefore = capitalPair(match);
    seedOwners(match);
    const after = counts(match);
    const capitalsAfter = capitalPair(match);
    const again = (seedOwners(match), counts(match));
    const owners = match.sites.filter((site) => site && (site.owner === "blue" || site.owner === "red")).length;
    const capitals = match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list.length : 0;
    measured[era] = { before, after, again, owners, capitals, capitalsBefore, capitalsAfter,
      source: match.capitalSet && match.capitalSet.source };
    console.log("  " + era + " pre-seed " + labels(before) + " -> post-seed " + labels(after) +
      " (re-seed " + labels(again) + "), owned sites " + owners + ", capitals " + capitals +
      " (" + (measured[era].source || "?") + "), pair " + pairText(capitalsBefore) + " -> " +
      pairText(capitalsAfter));
    check(measured[era].after.blue + measured[era].after.red > 0,
      era + " still has no owned city after seeding");
    check(labels(after) === labels(again),
      era + " re-seed moved an owner: " + labels(after) + " -> " + labels(again));
  }

  // The AC's literal figure: 2023's seeded opening is 10/10, and the pre-seed reading is the 0/0
  // defect. (It was 13/10 while 2023 seeded from world.json's country map; PB-656 deals the opening
  // instead - 9 city-kind records + the seat's drawn capital, kind "capital", which this count
  // includes - so each seat reads 10 and the literal moves with the deal, not with the rule.) The
  // pre-seed reading is untouched: 2023's era row still ships no owners, so it must read 0/0.
  const y2023 = measured["2023"];
  check(labels(y2023.before) === "0/0",
    "2023 pre-seed must read 0/0 (the defect this ticket fixes), read " + labels(y2023.before));
  check(labels(y2023.after) === "10/10",
    "2023 seeded opening must read 10/10 (9 dealt cities + the drawn capital), read " + labels(y2023.after));
  // The capital pair is the second pre-seed read (frodo 9475 §3a): pre-seed it is the pair rolled on an
  // ownerless board (24/32, both null); post-seed it is the pair the match actually uses (28 blue, 8 red).
  // Seeding between openingCapitals and the start snapshot would fix citiesStart and leave this wrong.
  //
  // PB-607 moved red's id: rollCapitals' pool is now subtype 4 only (the exe's picker retries until it
  // gets subtype 4), so the same seed's index lands on a different member of a smaller pool. The pin's
  // JOB - the post-seed pair differs from the pre-seed pair - is unchanged; only the literal moved.
  const pairIds = (pair) => pair.map((row) => row[0]).join(",");
  const pairOwners = (pair) =>
    pair.map((row) => (row[1] === null || row[1] === undefined ? "null" : row[1])).join(",");
  check(pairIds(y2023.capitalsAfter) === "28,8" && pairOwners(y2023.capitalsAfter) === "blue,red",
    "2023 post-seed capital pair must be 28 blue / 8 red, read " + pairIds(y2023.capitalsAfter) +
    " (" + pairOwners(y2023.capitalsAfter) + ")");
  check(pairIds(y2023.capitalsBefore) !== pairIds(y2023.capitalsAfter),
    "2023 pre-seed capital PAIR equals the post-seed pair, so this arm would not discriminate order");
  check(pairOwners(y2023.capitalsBefore) === "null,null",
    "2023 pre-seed capital owners must both be null, read " + pairOwners(y2023.capitalsBefore));
  // The file years must be untouched by the move: their owners are on the site rows before seeding.
  // PM 9473 §2's other observable: 1918/1942/1986 start counts unchanged (14/9, 40/23, 38/17).
  for (const era of ["1918", "1942", "1986"]) {
    check(labels(measured[era].before) === labels(measured[era].after),
      era + " pre-seed and post-seed disagree (" + labels(measured[era].before) + " vs " +
      labels(measured[era].after) + "): the move changes a file year's baseline");
  }
  check(labels(measured["1918"].after) === "14/9", "1918 start count must be 14/9, read " + labels(measured["1918"].after));
  check(labels(measured["1942"].after) === "40/23", "1942 start count must be 40/23, read " + labels(measured["1942"].after));
  check(labels(measured["1986"].after) === "38/17", "1986 start count must be 38/17, read " + labels(measured["1986"].after));

  if (failures.length) {
    for (const row of failures) fail(row);
    return;
  }
  console.log("PASS 2/2 arms");
}
