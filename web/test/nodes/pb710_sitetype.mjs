// Node test: PB-710 - a save/load never changes the site table, so it never changes the pay.
//
// THE DEFECT (PM 14929, filed from game 14927's disclosure). `type` is the era table's subtype and
// the ONLY field the income rule reads (sitetype.mjs: payingBucket(siteTypeOf(site))). A room is
// packed without its static half and rebuilt on load from `rooms.siteStatics` -> `board.matchSites`,
// which applies era.applyEra. `match.openMatch` did NOT: it copied whatever roster its caller held.
// Two faces, both measured at a01d6e6 with the same instrument this node uses:
//   - a match opened from the 84-row asset list (no `type` at all) pays by the KIND fallback before
//     the save and by the era SUBTYPE after it. 1942: 66 of the 84 table rows change class and the
//     first round after the reload pays blue 37400 instead of 37550, red 43650 instead of 43800.
//   - a 2023 room (the dealt era) loses the drawn capitals' subtype 1/2 on load, because
//     capitals.applyCapitalSubtypes runs in seedOwners at creation and never on the reload, so
//     capitalDivisor moves: money 590250 -> 590300 after one round.
//
// THE FIX, one point named: the subtype is the era table's and CREATION is where a match takes it,
// through era.applyEraOpening - the same table the reload reads (rooms.unpackMatch: siteStatics(era)
// -> board.matchSites -> applyEra). It takes exactly two fields, `type` and the PB-364 word derived
// from it, and nothing else: membership is the pack row's `siteIds`, ownership its `siteOwners`, and
// both stay exactly as the caller (or the pack) had them. A row the table does not name, or names
// subtype 0 (absent that year), keeps no subtype - the reload's asset-list fallback hands the same
// row back, so the two sides agree by construction instead of by a second rule. The drawn capital's
// subtype rides the row's own capital set, and rooms.unpackMatch re-applies it with the same
// capitals.applyCapitalSubtypes seedOwners calls.
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB710-create-type    a board opened from the type-less asset list carries the era table's subtype
//                        on every table row it holds, AND the roster really was type-less (else the
//                        arm proves nothing)
//   PB710-save-equal     3 eras x save at K = 0, 10, 50 x both rosters (the lobby's matchSites and the
//                        bare asset list): the reloaded row equals the unsaved run at the save, and
//                        for 20 rounds after, on the site table (type included), owners, cash and
//                        the per-round tally
//   PB710-drawn-capital  2023's two drawn capitals read 1/2 on the fresh board AND after the reload
//   PB710-pre710-save    a row saved by the pre-710 build (fixture, a01d6e6, asset-list 1942, 10
//                        rounds) still loads, keeps the owners it recorded (no re-seed), pays by the
//                        era subtype, and plays on
//   PB710-pre710-product a SECOND pre-710 row, this one from the PRODUCT roster the lobby uses
//                        (fixture, 3ecd897, matchSites(2023) -> openMatch + seedOwners, 10 rounds):
//                        under 710 it loads, keeps its owners, restores the drawn capitals' 1/2, and
//                        reproduces the unsaved build's own 20 rounds line for line (payday/upkeep
//                        events, cash, site table) - the AC(d) arm a live match can actually hit
//
// Mutants that must red this file: web/test/mutants/pb710_sitetype_mutants.py
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { ordersFor } from "../../server/bot.mjs";
import { peaceActive, resumeWar } from "../../server/peace.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { eraTable } from "../../server/era.mjs";
import { payingFromCounts, siteKindOf, siteTypeOf } from "../../server/sitetype.mjs";

export const name = "pb710_sitetype";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAVE_ROOT = path.resolve(HERE, "..", "..", "..");

function must(ok, why) {
  if (!ok) throw new Error(why);
}

// The board's two doors, exactly as the shipped code reaches them: the lobby hands openMatch
// board.matchSites() (`sitesForMatch`), and every fixture hands it the bare asset list.
const ROSTERS = {
  product: (era) => matchSites(era),
  assetlist: () => (boardPayload() || {}).sites || [],
};

function fresh(era, roster, seed = 1) {
  const match = openMatch(era, roster(era), { seed });
  seedOwners(match); // lobby's opened(): openMatch + seedOwners
  if (peaceActive(match)) {
    match.peace.units = 0;
    const until = Math.max(Number(match.round) || 0, 0);
    const out = resumeWar(match, "blue", until);
    if (out && out.error) throw new Error("pb710: could not leave the cold war: " + out.error);
    match.round = until;
  }
  match.clock = "running";
  return match;
}

function round(match) {
  for (const side of ["blue", "red"]) {
    try {
      ordersFor(match, side);
    } catch {
      // a quiet round is not a fixture failure
    }
  }
  const out = tickMatch(match);
  return (out && out.events) || [];
}

// The round's MONEY, as the events report it: a payday's cities/wells/amount per side, and the
// upkeep/fuel lines that move cash the other way. Payday rounds are sparse (payEvery), so a check
// that only read incomeSummary would grade nothing on most rounds.
function payKey(events) {
  return (events || [])
    .filter((event) => event && (event.type === "income" || event.type === "income_skipped" || event.type === "upkeep"))
    .map((event) => [event.type, String(event.side), String(event.round), String(event.cities),
      String(event.wells), String(event.amount), String(event.reason || "")].join(":"))
    .join("|");
}

// The site table as the income rule sees it: id, the subtype, the word the page shows, the holder
// and the ready round. `type` is in the key ON PURPOSE - it is the field the defect moved.
function siteTable(match) {
  return (match.sites || [])
    .filter(Boolean)
    .map((site) => [String(site.id), String(site.kind), String(site.siteKind), String(site.type),
      String(site.owner), String(site.readyRound)].join(":"))
    .sort()
    .join("|");
}

function money(match) {
  return ["blue", "red"].map((side) => side + "=" + String(match.sides && match.sides[side] ? match.sides[side].cash : "?")).join(",");
}

function tally(match) {
  const summary = match.incomeSummary || {};
  return ["blue", "red"].map((side) => {
    const row = summary[side] || {};
    return side + "=" + [row.cities, row.capitals, row.wells].join("/");
  }).join(",");
}

// ---- PB710-create-type -------------------------------------------------------------------------
function createTypeArm() {
  let graded = 0;
  let absent = 0;
  const rows = [];
  for (const era of ["1942", "1986", "2023"]) {
    const roster = ROSTERS.assetlist(era);
    const table = eraTable(era);
    must(table && Array.isArray(table.sites), "(PB710-create-type) era " + era + " has no baked table");
    const typedIn = roster.filter((site) => site && site.type !== undefined).length;
    must(typedIn === 0, "(PB710-create-type) the asset list already carries " + typedIn +
      " subtypes at " + era + ", so this arm no longer grades creation");
    // Creation is the point being graded, so this arm reads openMatch alone: seedOwners would layer
    // the 2023 capital draw's subtype 1/2 on top, and that write is graded by PB710-drawn-capital.
    const match = openMatch(era, ROSTERS.assetlist(era), { seed: 1 });
    const byId = new Map();
    for (const site of match.sites || []) {
      if (site && site.id !== undefined) byId.set(String(site.id), site);
    }
    for (const row of table.sites) {
      const site = byId.get(String(row.id));
      if (!site) continue; // a row the asset list does not hold
      // A row the year DROPS (subtype 0) has no subtype that year, and the reload hands it back from
      // the asset list (rooms.unpackMatch's rawMap fallback). Creation must therefore leave it exactly
      // as the caller built it - no `type`, no word. Demanding "the table says 0" here would require a
      // SECOND write on the reload side, which is the duplicate rule this card removes.
      if (Number(row.type) === 0) {
        must(site.type === undefined, "(PB710-create-type) " + era + " site " + row.id +
          " is absent that year (subtype 0) and opened as type " + String(site.type) +
          "; a dropped row keeps no subtype, which is what the reload's asset-list fallback hands back");
        absent += 1;
        continue;
      }
      must(site.type === row.type, "(PB710-create-type) " + era + " site " + row.id + " opened as type " +
        String(site.type) + " (" + site.kind + "), the era table says " + row.type +
        " - openMatch did not apply the table");
      // The page's word comes from the same subtype (PB-364), so it moves with it: the asset list
      // calls 1942's sites 11 and 17 "city" and the table makes them subtype 2 and 1.
      must(site.siteKind === siteKindOf(row), "(PB710-create-type) " + era + " site " + row.id +
        " opened with the word " + JSON.stringify(site.siteKind) + ", the subtype " + row.type +
        " reads " + JSON.stringify(siteKindOf(row)));
      graded += 1;
    }
    const site0 = byId.get("0");
    rows.push(era + ": " + (match.sites || []).length + " sites, site0 " +
      String(site0 && site0.type) + "/" + siteTypeOf(site0 || {}));
  }
  must(graded >= 150, "(PB710-create-type) only " + graded + " table rows were graded, the arm is too thin");
  must(absent > 0, "(PB710-create-type) no dropped (subtype 0) row was held by the board, so the " +
    "absent-row half of the rule was never exercised");
  return { graded, absent, rows };
}

// ---- PB710-save-equal ---------------------------------------------------------------------------
function saveEqualArm() {
  const cells = [];
  let paydays = 0;
  for (const era of ["1942", "1986", "2023"]) {
    for (const rosterName of ["product", "assetlist"]) {
      const roster = ROSTERS[rosterName];
      for (const K of [0, 10, 50]) {
        const live = fresh(era, roster);
        for (let i = 0; i < K; i++) round(live);
        const row = JSON.parse(JSON.stringify(packMatch(live)));
        const back = unpackMatch(row);
        must(back, "(PB710-save-equal) " + era + "/" + rosterName + "/K" + K + ": the row did not reload");
        const label = era + "/" + rosterName + "/K" + K;
        must(siteTable(live) === siteTable(back),
          "(PB710-save-equal) " + label + ": the reloaded site table differs from the saved one");
        must(money(live) === money(back), "(PB710-save-equal) " + label + ": cash moved across the save: " +
          money(live) + " vs " + money(back));
        must(tally(live) === tally(back), "(PB710-save-equal) " + label + ": the per-round tally moved across the save: " +
          tally(live) + " vs " + tally(back));
        let played = 0;
        for (let i = 1; i <= 20 && !live.over && !back.over; i++) {
          const liveEvents = round(live);
          const backEvents = round(back);
          played = i;
          must(siteTable(live) === siteTable(back),
            "(PB710-save-equal) " + label + ": the site table diverged " + i + " round(s) after the reload");
          must(money(live) === money(back), "(PB710-save-equal) " + label + ": cash diverged " + i +
            " round(s) after the reload: " + money(live) + " vs " + money(back));
          must(payKey(liveEvents) === payKey(backEvents), "(PB710-save-equal) " + label +
            ": the round's payday/upkeep lines diverged " + i + " round(s) after the reload: " +
            payKey(liveEvents) + " vs " + payKey(backEvents));
          must(tally(live) === tally(back), "(PB710-save-equal) " + label + ": the tally diverged " + i +
            " round(s) after the reload: " + tally(live) + " vs " + tally(back));
          if (payKey(liveEvents)) paydays += 1;
        }
        must(played === 20, "(PB710-save-equal) " + label + ": the match ended after " + played +
          " of the 20 rounds, so the tail of the arm graded nothing");
        cells.push(label);
      }
    }
  }
  must(paydays > 0, "(PB710-save-equal) no cell carried a payday line, so the money arm graded nothing");
  return { cells: cells.length, paydays };
}

// ---- PB710-drawn-capital ------------------------------------------------------------------------
function drawnCapitalArm() {
  const live = fresh("2023", ROSTERS.assetlist);
  const list = (live.capitalSet && live.capitalSet.list) || [];
  must(live.capitalSet && live.capitalSet.source === "rolled",
    "(PB710-drawn-capital) the 2023 opening is not the drawn set: " + JSON.stringify(live.capitalSet && live.capitalSet.source));
  must(list.length === 2, "(PB710-drawn-capital) 2023 drew " + list.length + " capitals, not 2");
  const back = unpackMatch(JSON.parse(JSON.stringify(packMatch(live))));
  const read = (match) => list.map((row) => {
    const site = (match.sites || []).find((place) => place && String(place.id) === String(row.siteId));
    return row.drawnBy + ":" + String(site && site.type);
  }).join(",");
  must(read(live) === "blue:1,red:2", "(PB710-drawn-capital) the fresh board does not read the drawn subtypes: " + read(live));
  must(read(back) === read(live), "(PB710-drawn-capital) the reload lost the drawn capital's subtype: " +
    read(back) + " vs " + read(live));
  return { capitals: read(back) };
}

// ---- PB710-pre710-save --------------------------------------------------------------------------
function pre710Arm() {
  const file = path.join(SAVE_ROOT, "web", "test", "fixtures", "pb710_pre710_1942.json");
  must(fs.existsSync(file), "(PB710-pre710-save) the fixture is missing: " + file);
  const fixture = JSON.parse(fs.readFileSync(file, "utf8"));
  must(fixture && fixture.pack, "(PB710-pre710-save) the fixture carries no pack row");
  const match = unpackMatch(fixture.pack);
  must(match, "(PB710-pre710-save) the pre-710 row did not load");

  // The owners the row recorded are the row's decision: the load may not re-seed them.
  const recorded = (side) => ((fixture.pack.siteOwners && fixture.pack.siteOwners[side]) || []).map(String).sort().join(",");
  for (const side of ["blue", "red"]) {
    const now = (match.sites || []).filter((site) => site && site.owner === side).map((site) => String(site.id)).sort().join(",");
    must(now === recorded(side), "(PB710-pre710-save) the load re-owned " + side + "'s sites: " + now + " vs " + recorded(side));
  }

  // And it pays by the era subtype, not by the kind fallback the build that saved it used: on the
  // first payday after the load, the cities the payday reports are the loaded table's own type-4
  // cities (the rule reads payingBucket(siteTypeOf(site))), not the asset list's "city" kinds.
  const table = eraTable(fixture.era);
  const byId = new Map((table && table.sites ? table.sites : []).map((row) => [String(row.id), row]));
  let reTyped = 0;
  for (const site of match.sites || []) {
    if (!site) continue;
    const row = byId.get(String(site.id));
    // row.type === 0 is the "absent that year" bit: applyEra drops those rows, so a site carrying the
    // id is a dock or a well, not a table row.
    if (!row || row.type === 0) continue;
    must(site.type === row.type, "(PB710-pre710-save) the loaded " + fixture.era + " row carries type " +
      String(site.type) + " on site " + site.id + ", the era table says " + row.type);
    reTyped += 1;
  }
  must(reTyped >= 60, "(PB710-pre710-save) only " + reTyped + " table rows were graded");

  // Play with NO orders until the first payday, snapshotting the loaded table's own counts each
  // round: the payday's `cities` must be the count the subtype rule gives, not the kind fallback's.
  const countOf = (match, side, type) => (match.sites || [])
    .filter((site) => site && site.owner === side && siteTypeOf(site) === type).length;
  const before = { blue: match.sides.blue.cash, red: match.sides.red.cash };
  let payday = null;
  let expected = null;
  let played = 0;
  for (let i = 0; i < 30 && !match.over && !payday; i++) {
    const snap = {
      blue: { cities: countOf(match, "blue", 4), capitals: countOf(match, "blue", 1) + countOf(match, "blue", 2) },
      red: { cities: countOf(match, "red", 4), capitals: countOf(match, "red", 1) + countOf(match, "red", 2) },
    };
    const events = tickMatch(match).events || [];
    played += 1;
    const row = events.find((event) => event && event.type === "income");
    if (row) {
      payday = row;
      // The payday's `cities` is the PB-150 expression - type-4 sites plus every capital after the
      // first - so the expectation is the same expression over the loaded table, not a bare count.
      expected = { cities: payingFromCounts(snap[row.side].cities, snap[row.side].capitals) };
    }
  }
  must(payday, "(PB710-pre710-save) the loaded row ran " + played +
    " rounds with no payday, so the pay arm graded nothing");
  const paidCities = Number.isFinite(Number(payday.citiesBeforeOil)) ? Number(payday.citiesBeforeOil) : Number(payday.cities);
  must(paidCities === expected.cities,
    "(PB710-pre710-save) the payday counted " + paidCities + " paying cities for " + payday.side +
    ", the loaded table has " + expected.cities + " type-4 sites owned by that side (the pay is reading " +
    "the kind fallback, not the subtype)");
  const paid = { blue: match.sides.blue.cash - before.blue, red: match.sides.red.cash - before.red };
  // It also has to keep PLAYING: ten more rounds advance the clock and leave both purses numeric.
  const round0 = Number(match.round);
  for (let i = 0; i < 10 && !match.over; i++) round(match);
  must(Number(match.round) === round0 + 10,
    "(PB710-pre710-save) the loaded row advanced " + (Number(match.round) - round0) + " rounds, not 10");
  for (const side of ["blue", "red"]) {
    must(Number.isFinite(match.sides[side].cash), "(PB710-pre710-save) " + side + "'s purse stopped being a number");
  }
  return {
    savedAt: fixture.savedAt,
    pre710: fixture.pre710,
    paidNow: paid,
    paydayRound: payday.round,
    paydayCities: paidCities,
  };
}

/// ---- PB710-pre710-product ------------------------------------------------------------------------
// AC(d)'s live shape. The asset-list fixture above proves the bare-board path; no live match opens
// that way. This one is the row a real room writes: 2023, `sitesForMatch(era)` (board.matchSites),
// openMatch + seedOwners, saved at K=10 by the pre-710 literal 3ecd897. The fixture also carries that
// build's own UNSAVED continuation - 20 rounds driven on the live object after the pack - so the
// statement graded here is not "the reload looks plausible" but "the reload pays exactly what the
// build paid when nothing was reloaded", round for round.
function pre710ProductArm() {
  const file = path.join(SAVE_ROOT, "web", "test", "fixtures", "pb710_pre710_2023_product.json");
  must(fs.existsSync(file), "(PB710-pre710-product) the fixture is missing: " + file);
  const fixture = JSON.parse(fs.readFileSync(file, "utf8"));
  must(fixture && fixture.pack, "(PB710-pre710-product) the fixture carries no pack row");
  must(fixture.roster === "product" && fixture.era === "2023",
    "(PB710-pre710-product) the fixture is not the product-roster 2023 row: " +
    String(fixture.roster) + "/" + String(fixture.era));
  const match = unpackMatch(fixture.pack);
  must(match, "(PB710-pre710-product) the pre-710 product row did not load");

  // 1. The owners the row recorded are the row's decision: the load may not re-seed them.
  for (const side of ["blue", "red"]) {
    const recorded = ((fixture.pack.siteOwners && fixture.pack.siteOwners[side]) || []).map(String).sort().join(",");
    const now = (match.sites || []).filter((site) => site && site.owner === side).map((site) => String(site.id)).sort().join(",");
    must(now === recorded, "(PB710-pre710-product) the load re-owned " + side + "'s sites: " + now +
      " vs the row's " + recorded);
  }

  // 2. The drawn capitals come back as the draw wrote them (1/2), not the era table's 4 (both candidates are plain
  // cities in 2023's table, so the drop reads blue:4,red:4 and both stop counting as capitals).
  const list = (match.capitalSet && match.capitalSet.list) || [];
  must(list.length === 2, "(PB710-pre710-product) the loaded row holds " + list.length +
    " capitals, not the 2 the draw wrote");
  const drawn = list.map((row) => {
    const site = (match.sites || []).find((place) => place && String(place.id) === String(row.siteId));
    return row.drawnBy + ":" + String(site && site.type);
  }).join(",");
  must(drawn === "blue:1,red:2", "(PB710-pre710-product) the reload lost the drawn capital's subtype: " +
    drawn + " (the draw wrote blue:1,red:2; 2023's table rows read 4/4)");

  // 3. The loaded table is the table the build packed - type, word, holder, ready round.
  must(siteTable(match) === fixture.live.siteTable, "(PB710-pre710-product) the loaded site table " +
    "differs from the one " + fixture.savedAt + " packed (type/word/holder/ready round)");
  must(money(match) === fixture.live.money, "(PB710-pre710-product) cash moved across the load: " +
    money(match) + " vs the packed " + fixture.live.money);

  // 4. Round for round against the build's own unsaved run: the same events, cash and table.
  const ref = fixture.reference || [];
  must(ref.length === 20, "(PB710-pre710-product) the fixture carries " + ref.length +
    " reference rounds, not 20");
  let paid = 0;
  for (let i = 0; i < ref.length; i++) {
    const events = round(match);
    const want = ref[i];
    must(Number(match.round) === Number(want.round), "(PB710-pre710-product) round " + (i + 1) +
      " after the load is r" + String(match.round) + ", the unsaved run's is r" + String(want.round));
    must(payKey(events) === want.payKey, "(PB710-pre710-product) the payday/upkeep lines diverged " +
      (i + 1) + " round(s) after the load: " + payKey(events) + " vs the unsaved run's " + want.payKey);
    must(money(match) === want.money, "(PB710-pre710-product) cash diverged " + (i + 1) +
      " round(s) after the load: " + money(match) + " vs the unsaved run's " + want.money);
    must(siteTable(match) === want.siteTable, "(PB710-pre710-product) the site table diverged " +
      (i + 1) + " round(s) after the load");
    if (want.payKey) paid += 1;
  }
  must(paid === 20, "(PB710-pre710-product) only " + paid + " of the 20 reference rounds carried a " +
    "payday/upkeep line, so the money arm graded too little");
  return {
    savedAt: fixture.savedAt,
    capitals: drawn,
    startingCash: fixture.live.money,
    endingCash: money(match),
    paidRounds: paid,
    sites: (match.sites || []).filter(Boolean).length,
  };
}

export async function run() {
  const creation = createTypeArm();
  // The drawn-capital arm runs BEFORE save-equal: a reload that drops the drawn subtype reds both,
  // and the mutant that owns that rule must be attributed to the arm that names it (M-3).
  const cap = drawnCapitalArm();
  const equal = saveEqualArm();
  const pre = pre710Arm();
  const prod = pre710ProductArm();
  console.log("pb710_sitetype: creation graded " + creation.graded + " table rows (" +
    creation.rows.join("; ") + "); save-equal " + equal.cells + " cells x 20 rounds (" +
    equal.paydays + " payday rounds compared); 2023 drawn capitals " + cap.capitals +
    "; pre-710 row " + pre.savedAt + " loads, first payday r" + pre.paydayRound + " counts " +
    pre.paydayCities + " cities by subtype, paid " + JSON.stringify(pre.paidNow) + " where that build paid " +
    JSON.stringify(pre.pre710.paidNextRound) + " (its kind fallback); pre-710 product row " +
    prod.savedAt + " loads (" + prod.sites + " sites, capitals " + prod.capitals + ", " +
    prod.startingCash + ") and pays its own unsaved run for 20/20 rounds (" + prod.paidRounds +
    " paydays, " + prod.endingCash + ")");
}
