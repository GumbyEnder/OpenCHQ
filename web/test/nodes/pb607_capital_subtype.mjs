// Node test: PB-607 — a rolled capital IS a capital: the draw writes subtype 1/2 into the site.
//
// PB-597 answered from the exe that a subtype-3 site is not a capital and that the original's picker
// retries until it gets subtype 4 (FUN_23aa_0b18 @ 23aa:0b18, :17064-17077). Two port defects sat
// behind that answer:
//
//   1. the draw never WROTE the subtype. 2023 therefore opened with no subtype-1/2 site at all, so
//      readiness.capitalDivisor read 1/1 (base 1 + zero capitals) and each drawn capital still paid
//      as a type-4 city: income 13/7. The exe hands each drawn site to FUN_23aa_0b46 (:17091-17092,
//      called for 2023 at :17346), which stores `side + 1`: blue 1, red 2. With the write, each side
//      owns exactly one capital, caps = 1 + 1 = 2 (pb154_readiness:85 pins that literal) and the
//      drawn site stops paying: income 12/6, the max-price term floor(533/2) = 266. (PB-656 then
//      dealt the 2023 opening - 9 cities a seat, 5 subtype-4 and 4 subtype-3 under PM 14229 §2(i) -
//      so C's counts are 5/5 now; the arm's job, that the capital does not pay as a city, is what
//      the 5 pins.)
//   2. rollCapitals' pool tested `kind`, not the subtype, so a base was drawable. `kind` calls site 0
//      at 182,13 a city; its subtype is 3. Measured 500 seeds on the pre-fix tree: red drew site 0 at
//      153 of them (30.6%) and red's income stayed 7, which is the flake frodo measured 9/30 on the
//      patched-but-unfiltered tree. The pool is now siteTypeOf(site) === 4 before the pick.
//
// Pinned here, every seed PINNED and DISTINCT (1..30), never one seed observed 30 times:
//   A. source rolled; two drawn ids, distinct; blue's site subtype 1 and red's 2;
//   B. each drawn site's PRE-write subtype, read from the era table, is 4 (the pool filter). At seed 1
//      the unfiltered draw hands red site 0, subtype 3 — this is M-4's pinned trigger;
//   C. caps 2/2 and pay 5/5 (250/250) at every seed - 5 subtype-4 cities a seat, the 4 subtype-3
//      inland cities of the deal paying nothing under PB-150 (PB-657 owns whether they should);
//   D. controls at the same seeds: 1942 file, caps 4/4, pay 31/18; 9999 generated, caps 2/2, pay 0/0
//      and its capitals already carry 1/2, so the rolled re-draw never runs over them;
//   E. the owner swap keeps the subtype: seed 1's blue capital (id 38, cell 68,47) taken by red stays
//      subtype 1, and caps goes 2/2 -> 1/3 because the capital changed sides, not identity;
//   F. the writer keys on `drawnBy`: a ONE-ROW red fixture gets subtype 2 (an index-keyed write gives
//      it 1 — M-5), and a non-rolled set writes nothing.

import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { eraTable } from "../../server/era.mjs";
import { seedOwners, occupy, payoutFor } from "../../server/economy.mjs";
import { capitalDivisor } from "../../server/readiness.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { applyCapitalSubtypes } from "../../server/capitals.mjs";

export const name = "pb607_capital_subtype";

function must(cond, message, fail) {
  if (!cond) fail(message);
}

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);

// The era table's own subtype for each 2023 site, read BEFORE the draw's write touches a site.
const PRE = (() => {
  const table = eraTable("2023");
  const map = new Map();
  for (const row of (table && table.sites) || []) map.set(Number(row.id), Number(row.type));
  return map;
})();

function opened2023(seed) {
  const match = openMatch("2023", matchSites("2023"), { seed });
  seedOwners(match);
  return match;
}

function drawnRows(match) {
  return (match.capitalSet && match.capitalSet.list) || [];
}

function siteOf(match, id) {
  return match.sites.find((place) => place && Number(place.id) === Number(id)) || null;
}

export async function run() {
  const fail = (message) => { throw new Error("node test " + name + ": " + message); };

  // A, B, C: 30 pinned, distinct seeds.
  for (const seed of SEEDS) {
    const match = opened2023(seed);
    const rows = drawnRows(match);
    eq(match.capitalSet.source, "rolled", "A seed " + seed + " source", fail);
    eq(rows.length, 2, "A seed " + seed + " draws two capitals", fail);
    const ids = rows.map((row) => Number(row.siteId));
    must(ids[0] !== ids[1], "A seed " + seed + " draws two distinct sites, got " + JSON.stringify(ids), fail);
    eq(rows.map((row) => row.drawnBy), ["blue", "red"], "A seed " + seed + " draw order", fail);
    const blueSite = siteOf(match, rows[0].siteId);
    const redSite = siteOf(match, rows[1].siteId);
    must(Boolean(blueSite) && Boolean(redSite), "A seed " + seed + " drawn sites are in the board", fail);
    eq(siteTypeOf(blueSite), 1, "A seed " + seed + " blue's drawn site is subtype 1", fail);
    eq(siteTypeOf(redSite), 2, "A seed " + seed + " red's drawn site is subtype 2", fail);
    eq(PRE.get(ids[0]), 4, "B seed " + seed + " blue drew a subtype-4 site", fail);
    eq(PRE.get(ids[1]), 4, "B seed " + seed + " red drew a subtype-4 site (a subtype-3 base is never drawn)", fail);
    eq([capitalDivisor(match, "blue"), capitalDivisor(match, "red")], [2, 2],
      "C seed " + seed + " caps 1 owned capital -> 2 per side", fail);
    // PB-656 + PM 14229 §2(i): the 2023 deal hands each seat 9 cities, 5 subtype-4 and 4 subtype-3.
    // PB-150 pays subtype 4 only, so the paying count is 5/5 and the cash is 5 x 50 = .250 a seat.
    // The ARM is unchanged - the drawn capital is subtype 1/2 and must not pay, so a missing subtype
    // write reads 6 on the drawn side and reds this line. Which of the 9 dealt cities pay in the
    // original (its round 0 reads 450 = 9 x 50) is PB-657, open RE; this line grades the port's rule.
    eq([payoutFor(match, "blue").cities, payoutFor(match, "red").cities], [5, 5],
      "C seed " + seed + " income 5/5 (5 subtype-4 cities a seat)", fail);
    eq([payoutFor(match, "blue").amount, payoutFor(match, "red").amount], [250, 250],
      "C seed " + seed + " pays 250/250", fail);

    const file = openMatch("1942", matchSites("1942"), { seed });
    seedOwners(file);
    eq(file.capitalSet.source, "file", "D seed " + seed + " 1942 stays the file's set", fail);
    eq([capitalDivisor(file, "blue"), capitalDivisor(file, "red")], [4, 4],
      "D seed " + seed + " 1942 caps unchanged 4/4", fail);
    eq([payoutFor(file, "blue").cities, payoutFor(file, "red").cities], [31, 18],
      "D seed " + seed + " 1942 income unchanged 31/18", fail);

    const concealed = openMatch("9999", [], { seed });
    seedOwners(concealed);
    eq(concealed.capitalSet.source, "generated", "D seed " + seed + " 9999 is generated, not rolled", fail);
    eq([capitalDivisor(concealed, "blue"), capitalDivisor(concealed, "red")], [2, 2],
      "D seed " + seed + " 9999 caps 2/2", fail);
    eq([payoutFor(concealed, "blue").cities, payoutFor(concealed, "red").cities], [0, 0],
      "D seed " + seed + " 9999 pays 0/0", fail);
    eq(drawnRows(concealed).map((row) => siteTypeOf(siteOf(concealed, row.siteId))).sort(), [1, 2],
      "D seed " + seed + " 9999's capitals already carry subtype 1/2", fail);
  }

  // E: the owner swap keeps the subtype. Seed 1's blue capital is id 38 at 68,47 (measured).
  {
    const match = opened2023(1);
    const rows = drawnRows(match);
    const blueRow = rows.find((row) => row.drawnBy === "blue");
    eq(Number(blueRow.siteId), 38, "E seed 1 blue capital id", fail);
    const capital = siteOf(match, 38);
    eq([capital.x, capital.y], [68, 47], "E seed 1 blue capital cell", fail);
    eq(siteTypeOf(capital), 1, "E seed 1 blue capital starts subtype 1", fail);
    eq([capitalDivisor(match, "blue"), capitalDivisor(match, "red")], [2, 2], "E caps before the swap", fail);
    match.pieces.push({ id: "red:probe:68:47", side: "red", domain: "land", kind: null, x: 68, y: 47, path: [] });
    occupy(match);
    eq(capital.owner, "red", "E the red probe takes the capital", fail);
    eq(siteTypeOf(capital), 1, "E the subtype stays 1 through the owner swap, never re-derived from the side", fail);
    eq([capitalDivisor(match, "blue"), capitalDivisor(match, "red")], [1, 3],
      "E caps 2/2 -> 1/3: the capital changed sides, not identity", fail);
  }

  // F (last: the writer's own unit arms, which need no board and must not mask a data arm).
  {
    const oneRed = { sites: [{ id: 7, type: 4 }], capitalSet: { source: "rolled", list: [{ siteId: 7, drawnBy: "red", type: 4 }] } };
    applyCapitalSubtypes(oneRed);
    eq(oneRed.sites[0].type, 2, "F a one-row RED set takes subtype 2, not index 0's 1", fail);
    const oneBlue = { sites: [{ id: 9, type: 4 }], capitalSet: { source: "rolled", list: [{ siteId: 9, drawnBy: "blue", type: 4 }] } };
    applyCapitalSubtypes(oneBlue);
    eq(oneBlue.sites[0].type, 1, "F a one-row BLUE set takes subtype 1", fail);
    const fileSet = { sites: [{ id: 10, type: 1 }], capitalSet: { source: "file", list: [{ siteId: 10, drawnBy: "blue" }] } };
    eq(applyCapitalSubtypes(fileSet), [], "F a file set writes nothing", fail);
    eq(fileSet.sites[0].type, 1, "F a file set keeps the file's subtype", fail);
    const generated = { sites: [{ id: 3, type: 1 }], capitalSet: { source: "generated", list: [{ siteId: 3, drawnBy: "blue" }] } };
    eq(applyCapitalSubtypes(generated), [], "F a generated set writes nothing (9999 out of scope)", fail);
  }

  console.log("pb607 criterion A-F ok: 30 pinned seeds 1..30, subtype 1/2 written from drawnBy, "
    + "caps 2/2, income 5/5 (5 subtype-4 of the 2023 deal's 9 cities), 1942 4/4 31/18 and 9999 generated 2/2 0/0 unchanged, "
    + "seed 1 id 38 survives the swap as 2/2 -> 1/3, one-row red fixture writes 2");
}
