// pb656_deal — the 2023 opening deal (PB-656, PM 14220 §2).
//
// The original's 2023 has no fixed owner table: frodo's two DOSBox legs (14215/14216) read round 0
// twice, identical both times, and the manual calls the year "a balanced but randomly selected mix
// of cities and oil fields ... millions of possible starting setups" (p.16). The port shipped the
// opposite - economy's HOME_SIDE fallback (USA blue, USSR red, everything else neutral) - so a 2023
// room opened on a country-shaped board the original never deals.
//
// web/server/deal.mjs now deals it from the match seed: each seat keeps the capital the existing
// seeded pick gives it (capitals.mjs is NOT changed - how capitals are picked is a separate
// question), plus 5 coastal cities, 4 inland cities and 6 subtype-5 facilities. The two sets do not
// overlap and the 52 sites left over are neutral (84 typed records - 2 capitals - 30 dealt).
//
// Arms:
//   (a) composition, over 20 seeds: 5 coastal / 4 inland / 6 facilities per seat, no overlap, 52
//       neutral, and both capitals owned by the side that drew them. The class is the ORIGINAL
//       record's kind code (PM 14229 §2(i)): in the 2023 era table subtype 4 = coastal city and
//       subtype 3 = inland city, and this arm pins every dealt row's class against that code. The
//       painted dock is a REPORT row only (dockKindDisagreements), listed and never failed on -
//       on this board the two disagree on 41 records.
//   (b) determinism: the same seed gives the same board, and different seeds change it.
//   (c) round-0 In = 1200 on each seat (6 x 200), with Out and cash REPORTED for the 2023 and the
//       concealed (9999) boards. Out is checked as the arithmetic the round uses (paying cities x
//       50 + base), so PB-654's setup base cannot make this arm lie either way. Which of the nine
//       dealt cities pay the per-city term is OPEN RE (PB-657), so this arm reports the port's
//       paying count rather than asserting the deal's nine all pay.
//   (e) 1918/1942/1986/9999 round-0 owner tables are BYTE-IDENTICAL to the base commit's (pinned
//       hashes measured on e178e8d), and the concealed year's In/Out did not move.
//
// Product bytes: this fixture is a test. The behaviour it grades is web/server/deal.mjs plus the
// one call in economy.seedOwners.

import { createHash } from "node:crypto";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { oilFlow } from "../../server/resources.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { dockKindDisagreements, openingDealSpec } from "../../server/deal.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "pb656_deal";

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const QUOTA = { coastal: 5, inland: 4, facilities: 6 };
// Measured on origin/web e178e8d (the base this card rebases to): openMatch(era, matchSites(era),
// {seed}) + seedOwners, rows "id:owner:subtype" sorted, sha256, first 16 hex. Two seeds each, equal
// where the era ignores the seed (the file years), different for the generated year by design.
const BASE_OWNERS = {
  1918: { rows: 25, neutral: 2, hash: "2a054c29e70da0ae", in: [200, 200], out: [892, 646] },
  1942: { rows: 64, neutral: 1, hash: "147892d88f84ef7a", in: [200, 200], out: [1808, 1162] },
  1986: { rows: 84, neutral: 10, hash: "7efb41dd4f33f8d2", in: [2200, 1600], out: [1812, 770] },
  9999: {
    seeds: {
      1: { hash: "15861a9c49785817", neutral: 82 },
      7: { hash: "19a9b0b5ca375ccf", neutral: 82 },
    },
    in: [200, 200],
    out: [200, 200],
  },
};

function fail(message) {
  throw new Error(message);
}

function build(era, seed) {
  const match = openMatch(era, matchSites(era), { seed });
  seedOwners(match);
  return match;
}

function ownerRows(match) {
  return match.sites
    .filter((site) => site && site.type !== undefined)
    .map((site) => site.id + ":" + (site.owner || "-") + ":" + siteTypeOf(site))
    .sort();
}

function ownerHash(match) {
  return createHash("sha256").update(ownerRows(match).join("|")).digest("hex").slice(0, 16);
}

// The class a site belongs to, computed the way the deal says it is: the record's own kind code.
// In the 2023 era table subtype 5 is a facility, 4 a coastal city and 3 an inland city.
function classOf(site) {
  const type = siteTypeOf(site);
  if (type === 5) return "facilities";
  if (type === 4) return "coastal";
  if (type === 3) return "inland";
  return null;
}

export async function run() {
  const quota = openingDealSpec("2023");
  if (!quota) fail("(a) the tunables file no longer carries a 2023 openingDeal block, so nothing is dealt");
  for (const key of ["coastal", "inland", "facilities"]) {
    if (quota[key] !== QUOTA[key]) fail("(a) the 2023 quota names " + key + "=" + quota[key] + ", the card says " + QUOTA[key]);
  }

  // --- (a) composition, 20 seeds -------------------------------------------------------------
  const table = [];
  for (const seed of SEEDS) {
    const match = build("2023", seed);
    const counts = { blue: { coastal: 0, inland: 0, facilities: 0 }, red: { coastal: 0, inland: 0, facilities: 0 } };
    const owned = { blue: new Set(), red: new Set() };
    for (const site of match.sites) {
      if (!site || site.owner !== "blue" && site.owner !== "red") continue;
      const cls = classOf(site);
      if (!cls) continue; // the capital: subtype 1/2, not a dealt class
      counts[site.owner][cls] += 1;
      owned[site.owner].add(Number(site.id));
    }
    for (const side of ["blue", "red"]) {
      for (const cls of ["coastal", "inland", "facilities"]) {
        if (counts[side][cls] !== QUOTA[cls]) {
          fail("(a) seed " + seed + " " + side + " dealt " + counts[side][cls] + " " + cls + ", the card says " + QUOTA[cls]);
        }
      }
    }
    const overlap = [...owned.blue].filter((id) => owned.red.has(id));
    if (overlap.length) fail("(a) seed " + seed + " deals the same site to both seats: " + overlap.join(","));
    const neutral = match.sites.filter((site) => site && site.type !== undefined && !site.owner).length;
    if (neutral !== 52) fail("(a) seed " + seed + " leaves " + neutral + " typed sites neutral, the card says 52");
    const capitals = (match.capitalSet && match.capitalSet.list) || [];
    if (capitals.length !== 2) fail("(a) seed " + seed + " drew " + capitals.length + " capitals");
    for (const row of capitals) {
      const site = match.sites.find((place) => place && Number(place.id) === Number(row.siteId));
      if (!site) fail("(a) seed " + seed + " drew a capital that is not on the board: " + row.siteId);
      if (site.owner !== row.drawnBy) fail("(a) seed " + seed + " capital " + row.name + " is held by " + site.owner + ", drawn by " + row.drawnBy);
      if (![1, 2].includes(siteTypeOf(site))) fail("(a) seed " + seed + " capital " + row.name + " is subtype " + siteTypeOf(site));
    }
    // The deal ROW's own class, pinned against the record's kind code. This is the (i) rule at its
    // source: a row may not be called inland because it has no dock, nor coastal because it does.
    const deal = match.openingDeal;
    if (!deal) fail("(a) seed " + seed + " seeded owners but left no match.openingDeal for the class pin");
    for (const side of ["blue", "red"]) {
      for (const row of deal[side]) {
        const site = match.sites.find((place) => place && Number(place.id) === row.siteId);
        if (!site) fail("(a) seed " + seed + " dealt a site that is not on the board: " + row.siteId);
        const kindClass = classOf(site);
        if (row.class !== kindClass) {
          fail("(a) seed " + seed + " " + side + " deals " + row.name + " as " + row.class + ", its record kind says " + kindClass);
        }
      }
    }
    table.push({ seed, counts, neutral, hash: ownerHash(match), capitals: capitals.map((row) => row.name).join("/") });
  }

  // REPORT ONLY, from PM 14229 §2(i): every typed city record where the painted dock and the record
  // kind disagree. Listed, never failed on - the kind is the rule, the dock is the terrain.
  const probe = build("2023", 1);
  const disagreements = dockKindDisagreements(probe.sites);
  const noDockCoastal = disagreements.filter((row) => row.class === "coastal").length;
  const dockInland = disagreements.filter((row) => row.class === "inland").length;

  // --- (b) determinism ------------------------------------------------------------------------
  for (const seed of [1, 7, 20]) {
    const again = build("2023", seed);
    if (ownerHash(again) !== table[seed - 1].hash) fail("(b) seed " + seed + " dealt a different board on the second open");
  }
  const distinct = new Set(table.map((row) => row.hash));
  if (distinct.size < 10) fail("(b) 20 seeds produced only " + distinct.size + " distinct boards");
  for (let i = 1; i < table.length; i += 1) {
    if (table[i].hash === table[i - 1].hash) fail("(b) seeds " + table[i - 1].seed + " and " + table[i].seed + " deal the same board");
  }

  // --- (c) the opening economy ----------------------------------------------------------------
  const spec = rules().resources && rules().resources.fuel ? rules().resources.fuel : {};
  const perWell = Number(spec.inPerWell);
  const outPerCity = Number(spec.outPerCity);
  const outBase = Number(spec.outBase);
  const rows0 = {};
  for (const era of ["2023", "9999"]) {
    const match = build(era, 1);
    const flow = { blue: oilFlow(match, "blue"), red: oilFlow(match, "red") };
    const cash = { blue: match.sides.blue.cash, red: match.sides.red.cash };
    rows0[era] = { flow, cash };
    for (const side of ["blue", "red"]) {
      if (era !== "2023") continue;
      if (flow[side].fields !== QUOTA.facilities) fail("(c) " + side + " owns " + flow[side].fields + " facilities, the deal says " + QUOTA.facilities);
      if (flow[side].in !== QUOTA.facilities * perWell) {
        fail("(c) " + side + " In is " + flow[side].in + ", the card says " + QUOTA.facilities * perWell + " (" + QUOTA.facilities + " x " + perWell + ")");
      }
      // Which of the nine dealt cities pay the per-city term at round 0 is OPEN RE (PB-657). So this
      // arm does NOT assert that all nine pay: it grades the round's own arithmetic from the port's
      // paying count and REPORTS that count beside the dealt composition (card clause (c)).
      const dealtCities = QUOTA.coastal + QUOTA.inland;
      const expectedOut = flow[side].cities * outPerCity + outBase;
      if (flow[side].out !== expectedOut) {
        fail("(c) " + side + " Out is " + flow[side].out + ", the round's arithmetic from " + flow[side].cities + " paying cities is " + expectedOut);
      }
      if (flow[side].cities > dealtCities) {
        fail("(c) " + side + " pays on " + flow[side].cities + " cities but the deal only deals " + dealtCities);
      }
    }
  }

  // --- (e) every other year is untouched ------------------------------------------------------
  for (const era of ["1918", "1942", "1986"]) {
    const want = BASE_OWNERS[era];
    const match = build(era, 1);
    if (ownerHash(match) !== want.hash) fail("(e) " + era + "'s round-0 owner table moved (hash " + ownerHash(match) + ", base " + want.hash + ")");
    if (ownerRows(match).length !== want.rows) fail("(e) " + era + " now has " + ownerRows(match).length + " typed rows, base " + want.rows);
    const neutral = match.sites.filter((site) => site && site.type !== undefined && !site.owner).length;
    if (neutral !== want.neutral) fail("(e) " + era + " leaves " + neutral + " neutral, base " + want.neutral);
    for (const [i, side] of ["blue", "red"].entries()) {
      const flow = oilFlow(match, side);
      if (flow.in !== want.in[i] || flow.out !== want.out[i]) {
        fail("(e) " + side + " on " + era + " reads In " + flow.in + " Out " + flow.out + ", base " + want.in[i] + "/" + want.out[i]);
      }
    }
    const bySeed = build(era, 7);
    if (ownerHash(bySeed) !== want.hash) fail("(e) " + era + " moved under seed 7 as well");
  }
  for (const [seedText, want] of Object.entries(BASE_OWNERS[9999].seeds)) {
    const match = build("9999", Number(seedText));
    if (ownerHash(match) !== want.hash) fail("(e) 9999 seed " + seedText + " moved (hash " + ownerHash(match) + ", base " + want.hash + ")");
    for (const [i, side] of ["blue", "red"].entries()) {
      const flow = oilFlow(match, side);
      if (flow.in !== BASE_OWNERS[9999].in[i] || flow.out !== BASE_OWNERS[9999].out[i]) {
        fail("(e) " + side + " on 9999 reads In " + flow.in + " Out " + flow.out + ", base " + BASE_OWNERS[9999].in[i] + "/" + BASE_OWNERS[9999].out[i]);
      }
    }
  }

  // The report the card asks for: a round-0 owner table for two seeds, and the In/Out/cash rows.
  for (const seed of [1, 7]) {
    const match = build("2023", seed);
    for (const side of ["blue", "red"]) {
      const groups = { coastal: [], inland: [], facilities: [] };
      for (const row of (match.openingDeal && match.openingDeal[side]) || []) groups[row.class].push(row.name);
      const capital = ((match.capitalSet && match.capitalSet.list) || []).find((row) => row.drawnBy === side);
      console.log("seed " + seed + " " + side + " capital " + (capital ? capital.name : "?") +
        " | coastal(" + groups.coastal.length + ") " + groups.coastal.join(", ") +
        " | inland(" + groups.inland.length + ") " + groups.inland.join(", ") +
        " | facilities(" + groups.facilities.length + ") " + groups.facilities.join(", "));
    }
  }
  for (const row of table.slice(0, 2)) {
    console.log("seed " + row.seed + " " + JSON.stringify(row.counts.blue) + " / " + JSON.stringify(row.counts.red) + " neutral " + row.neutral + " capitals " + row.capitals);
  }
  console.log("dock/kind REPORT (never a fail): " + disagreements.length + " typed records disagree" +
    " | kind-4 without a dock (" + noDockCoastal + "): " + disagreements.filter((row) => row.class === "coastal").map((row) => row.name).join(", ") +
    " | kind-3 with a dock (" + dockInland + "): " + disagreements.filter((row) => row.class === "inland").map((row) => row.name).join(", "));
  for (const era of ["2023", "9999"]) {
    console.log(era + " r0 In " + rows0[era].flow.blue.in + "/" + rows0[era].flow.red.in +
      " Out " + rows0[era].flow.blue.out + "/" + rows0[era].flow.red.out +
      " paying cities " + rows0[era].flow.blue.cities + "/" + rows0[era].flow.red.cities + " of " + (QUOTA.coastal + QUOTA.inland) + " dealt" +
      " (setup base " + (Number(spec.outBaseSetup) || outBase) + " would read " +
      (rows0[era].flow.blue.cities * outPerCity + (Number(spec.outBaseSetup) || outBase)) + ")" +
      " cash " + rows0[era].cash.blue + "/" + rows0[era].cash.red);
  }
}
