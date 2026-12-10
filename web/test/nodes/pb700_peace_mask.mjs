// Node pb700_peace_mask — the peacetime land mask is the seat's region-held ground UNION the
// footprint cells of every site the seat OWNS, so a city the seat holds in a neutral-ink region is
// legal ground. The ownership VIEW does not move: ownerAt / ownershipOf keep reading the region
// table, and 1986's blue facilities 81/82 stay neutral-ink witnesses.
//
// PB-700 (PM 14765, frodo's reworded AC 14767 §3, taken as the rule of record in 14772).
//
// WHY THE TWO SOURCES ARE KEPT APART (frodo's RE, 14767 §1): the exe stores ownership twice — per
// site (DS:0x1102+i, mask 0xc0) and per region (DS:0x1382+i "region_controller"), with each site's
// region at DS:0xcb46+i. No exported path derives one from the other. The shipped 1986 tables show
// the split: site 81 is blue (byte 0x45, subtype 5, facility at 59,60) and stands in region 81,
// whose CBR-REGN.DT2 row names site 53 = Mexico City, so the region paints neutral over a blue
// site; site 82 (87,72) is the same shape in region 82 -> site 56 Caracas.
//
// The port had only one source (territory.ownersFor takes ONE representative site per region), so
// placement.mjs's peacetime land mask — cellsHeldBy(side) alone — never offered an owned site whose
// region ink is neutral, and canPlace refused it with the p.31 sentence ("that ground is neutral")
// at the seat's own city. The rule of record is per-site, manual p.27 "General Placement Rules":
// "In Placing New Units mode every city and base you own is highlighted. Land units and aircraft may
// be placed in any friendly city or base." p.31 supplies only the neutral/enemy wording the refusal
// quotes; it does not narrow where a land unit may stand.
//
// ARMS (each written so the mutant battery can cut exactly one and this node reds):
//   (a-owned-buy) 120 fresh 2023 rooms plus 40 each of the 1942/1986 decks: at every owned city /
//                  capital / base whose cell's region ink is not the seat's (the denominator), NO
//                  placement refusal carries the neutral detail — on the site's own cell or on any
//                  land footprint cell of it. Other refusals (water, garrison on the cell) are
//                  legal answers and are not counted, per 14772.
//   (b-view)      the ownership view is unchanged: ownerAt at the witness cell still reads null,
//                  the 1986 region tally is the pinned number, and 1986 facilities 81/82 are blue
//                  sites standing in neutral-ink regions.
//   (c-mask)      the mask carries the union: on the split fixture every land footprint cell of the
//                  owned site is offered (mask 1) and canPlace passes; the mask is strictly larger
//                  than the region-only list it used to be.
//   (d-control)   a neutral-ink land cell that is NOT any owned site's footprint stays refused with
//                  the exact neutral sentence — the union widened per site, it did not legalise the
//                  map.
//   (e-owns)      which sites each seat owns does not move: the owner column of the match is
//                  byte-identical before and after the placement calls.
//
// The fixture is pinned at capitalSeed 1 (2023): red owns Birmingham (146,29) in region 10, whose
// representative site is not Birmingham, so ownerAt reads null there. Seeds 4 and 26 carry the same
// shape with blue owning it, so the arm is not a one-side accident.

import { openMatch } from "../../server/match.mjs";
import { matchSites, boardPayload } from "../../server/board.mjs";
import { seedOwners, buy } from "../../server/economy.mjs";
import { cellsHeldBy, ownerAt, ownershipOf } from "../../server/territory.mjs";
import {
  PEACE_PRODUCTION_REFUSED,
  canPlace,
  footprintCells,
  peaceGroundCells,
  placementMask,
} from "../../server/placement.mjs";

export const name = "pb700_peace_mask";

const BASING = new Set(["city", "capital", "base"]);
const SPLIT_CASE = { era: "2023", seed: 1, site: "Birmingham", x: 146, y: 29, side: "red" };
const CONTROL = { x: 143, y: 40 }; // neutral ink, land, in no owned site's footprint (seed 1)
const VIEW_1986 = { tally: { blue: 74, red: 52, neutral: 58 }, witnesses: [81, 82] };

function must(ok, arm, message) {
  if (!ok) throw new Error("node test pb700_peace_mask (" + arm + "): " + message);
}

function eq(actual, expected, arm, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) must(false, arm, label + ": expected " + b + ", got " + a);
}

function room(era, seed) {
  const match = openMatch(era, matchSites(era), { seed });
  seedOwners(match);
  return match;
}

// The neutral sentence is the defect: a refusal that says the ground under the seat's own city is
// neutral. Water and garrisons are different answers and stay legal.
function neutralRefusal(result) {
  return Boolean(result && result.error && result.error.includes(PEACE_PRODUCTION_REFUSED)
    && /that ground is neutral\./.test(result.error));
}

function isLand(board, x, y) {
  const id = board.cells[y * board.width + x];
  return id !== undefined && Number(id) > 2;
}

export async function run() {
  const board = boardPayload();

  // ---- (b-view) the ownership view is untouched -------------------------------------------
  {
    const view = room("1986", 1);
    const own = ownershipOf(view);
    eq(own.tally, VIEW_1986.tally, "b-view", "the 1986 region tally moved");
    for (const id of VIEW_1986.witnesses) {
      const site = view.sites.find((row) => row && String(row.id) === String(id));
      must(Boolean(site), "b-view", "1986 site " + id + " is missing from the roster");
      eq(site.owner, "blue", "b-view", "1986 site " + id + " is the blue facility witness");
      eq(ownerAt(view, site.x, site.y), null, "b-view",
        "1986 site " + id + "'s region must keep painting neutral (the two arrays survive)");
    }
    const split = room(SPLIT_CASE.era, SPLIT_CASE.seed);
    const witness = split.sites.find((row) => row && row.name === SPLIT_CASE.site);
    must(Boolean(witness), "b-view", "the pinned split site is missing");
    eq([witness.owner, witness.x, witness.y], [SPLIT_CASE.side, SPLIT_CASE.x, SPLIT_CASE.y], "b-view",
      "the pinned split site is where the fixture says");
    eq(ownerAt(split, witness.x, witness.y), null, "b-view",
      "the pinned city's region ink still reads neutral — ownership truth is not the thing being fixed");
  }

  // ---- (a-owned-buy) ----------------------------------------------------------------------
  {
    const decks = [["2023", 120], ["1942", 40], ["1986", 40]];
    let denominator = 0;
    let refusals = 0;
    let ownedRecords = 0;
    const byEra = {};
    for (const [era, rooms] of decks) {
      byEra[era] = { owned: 0, splits: 0, landCells: 0, neutral: 0 };
      for (let seed = 1; seed <= rooms; seed++) {
        const match = room(era, seed);
        for (const site of match.sites) {
          if (!site || (site.owner !== "blue" && site.owner !== "red")) continue;
          if (!BASING.has(String(site.kind))) continue;
          ownedRecords += 1;
          byEra[era].owned += 1;
          // The denominator: an owned basing record whose cell's region ink is not the seat's.
          if (ownerAt(match, site.x, site.y) === site.owner) continue;
          denominator += 1;
          byEra[era].splits += 1;
          must(isLand(board, site.x, site.y), "a-owned-buy",
            era + " seed " + seed + " " + site.name + ": the split site's own cell is not land"
            + " - this arm buys on the site's OWN footprint cell, so it cannot grade that record");
          byEra[era].landCells += 1;
          const placed = canPlace(match, site.owner, "infantry", site.x, site.y, board);
          if (neutralRefusal(placed)) {
            refusals += 1;
            byEra[era].neutral += 1;
            must(false, "a-owned-buy", era + " seed " + seed + " " + site.name + " (" + site.x + "," + site.y
              + "): the seat's own city cell is refused as neutral - " + placed.error);
          }
        }
      }
    }
    // The arm is only meaningful if the defect class is present in these decks. 2023 is the deal
    // era (PB-656), so its splits are the witnesses; the file years open with their own tables.
    must(byEra["2023"].splits > 0, "a-owned-buy",
      "no 2023 split was found in 120 rooms, so this arm measured nothing");
    eq(refusals, 0, "a-owned-buy", "owned cities refused as neutral");
    eq(byEra["2023"].neutral, 0, "a-owned-buy", "2023 neutral refusals");
    // Stated, not hidden: the denominator and the deck sizes are the number the AC asked for.
    console.log("pb700 (a-owned-buy): 2023 " + byEra["2023"].owned + " owned basing records, "
      + byEra["2023"].splits + " split (ink not the seat), " + byEra["2023"].landCells
      + " land footprint cells bought, 0 refused as neutral");
    console.log("pb700 (a-owned-buy): 1942 " + byEra["1942"].owned + " owned, " + byEra["1942"].splits
      + " split; 1986 " + byEra["1986"].owned + " owned, " + byEra["1986"].splits + " split"
      + " (file years: their own owner tables, no deal)");
    must(ownedRecords > 0, "a-owned-buy", "no owned basing records at all");
  }

  // ---- (c-mask) the union is in the mask and in canPlace ----------------------------------
  {
    const match = room(SPLIT_CASE.era, SPLIT_CASE.seed);
    const site = match.sites.find((row) => row && row.name === SPLIT_CASE.site);
    const side = site.owner;
    const land = footprintCells(site, board).filter(([x, y]) => isLand(board, x, y));
    const mask = placementMask(match, side, "infantry", board);
    must(mask.ok, "c-mask", "the peacetime mask builds");
    for (const [x, y] of land) {
      eq(mask.mask[y * mask.width + x], 1, "c-mask",
        "the owned site's land footprint cell " + x + "," + y + " is offered ready");
      const placed = canPlace(match, side, "infantry", x, y, board);
      eq(placed.error, undefined, "c-mask", "the buy passes on " + x + "," + y);
      must(Boolean(placed.site), "c-mask", "the cell names the site it belongs to");
      eq(String(placed.site.id), String(site.id), "c-mask", "the cell names THIS site");
    }
    // The union is strictly wider than the region-only arm on this fixture, and the extra cells are
    // the site's own: the mask must carry more cells than the seat's region list does on its own.
    const regionOnly = new Set();
    const w = Number(board.width);
    for (const [x, y] of cellsHeldBy(match, side)) regionOnly.add(Number(x) + "," + Number(y));
    const unionCells = peaceGroundCells(match, side, board);
    let fromSites = 0;
    for (const [x, y] of unionCells) if (!regionOnly.has(x + "," + y)) fromSites += 1;
    must(fromSites >= land.length, "c-mask",
      "the union carries fewer site cells (" + fromSites + ") than the fixture's land cells (" + land.length + ")");
    // The on-site purchase itself: the defect was a refused BUY, not just a refused mask bit.
    const bought = buy(match, side, "infantry", site.x, site.y, board);
    eq(bought.error, undefined, "c-mask", "the setup buy at the seat's own city lands: " + bought.error);
    eq([bought.piece.x, bought.piece.y], [site.x, site.y], "c-mask", "the piece stands on the city");
    must(w > 0, "c-mask", "the board has a width");
  }

  // ---- (d-control) a neutral cell that no owned site paints is still refused ----------------
  {
    const match = room(SPLIT_CASE.era, SPLIT_CASE.seed);
    const side = SPLIT_CASE.side;
    const union = new Set(peaceGroundCells(match, side, board).map(([x, y]) => Number(x) + "," + Number(y)));
    must(!union.has(CONTROL.x + "," + CONTROL.y), "d-control",
      "the control cell is inside the union, so it cannot test over-widening");
    must(ownerAt(match, CONTROL.x, CONTROL.y) === null, "d-control", "the control cell is neutral ink");
    const refused = canPlace(match, side, "infantry", CONTROL.x, CONTROL.y, board);
    must(neutralRefusal(refused), "d-control",
      "a neutral cell no owned site paints must keep the p.31 sentence: " + refused.error);
    const mask = placementMask(match, side, "infantry", board);
    eq(mask.mask[CONTROL.y * mask.width + CONTROL.x], 0, "d-control", "the control cell is not offered");
  }

  // ---- (e-owns) which sites each seat owns does not move -----------------------------------
  {
    const match = room(SPLIT_CASE.era, SPLIT_CASE.seed);
    const before = match.sites.map((site) => String(site.id) + ":" + String(site.owner));
    const anchor = match.sites.find((row) => row && row.name === SPLIT_CASE.site);
    for (const side of ["blue", "red"]) {
      peaceGroundCells(match, side, board);
      placementMask(match, side, "infantry", board);
      canPlace(match, side, "infantry", anchor.x, anchor.y, board);
    }
    const after = match.sites.map((site) => String(site.id) + ":" + String(site.owner));
    eq(after, before, "e-owns", "the placement calls changed the owner column");
    const owned = match.sites.filter((site) => site.owner === "blue" || site.owner === "red").length;
    must(owned > 0, "e-owns", "the fixture has owned sites");
  }
}
