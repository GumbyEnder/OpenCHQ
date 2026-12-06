// PB-618: end of game. One arm per ending the exe has, plus the capture-only rule.
//
// The exe (docs/re/ENDGAME.md):
//   capitals    FUN_1c0d_000c @ 1c0d:000c (decompiled.c 8980-8999): no site with
//               byte != 0 && subtype < 3 && owner != side. Called only from the capture handler
//               FUN_1c0d_02ce (:9223 / :9237), which writes 0x1550 = 2 (win) / 3 (loss).
//   winter      FUN_1eb5_0eae @ 1eb5:0eae (:12193): 9 < n && rnd < 100/(20-n), a loss for both.
//   resignation event 0x0f subcode 1 -> FUN_1eb5_18de (:12452-12470), 0x1550 = 4/5.
//
// What this file pins in the port:
//   a. the FILE predicate per era, read before any launch draw: 1918 [10,11,17],
//      1942 [10,11,17,35,62,63], 1986 [10,35,62,63], 2023 none; capitalRows agrees on every year
//      and no nonzero subtype-0 byte exists, so the exe's `(byte&7) < 3` and the port's 1/2 name
//      the same sites;
//   b. 2023's launch draw, with the seed pinned: the file stays empty before it, the draw names
//      [17,35] (blue 17, red 35), and the lobby's seeded re-roll (seedOwners, same seed, seeded
//      pool) lands [27,8] with subtypes 1/2 written on the match's sites - never on the file;
//   c. a board that already holds every capital but took none this round does NOT end - the check
//      is capture-driven, not a per-turn sweep; and a non-capital capture does not end it;
//   d. taking the last capital ends it, names the capture that completed the set, and the end
//      note names the same city;
//   e. a neutral capital blocks both sides;
//   f. n = 19 detonations end it by nuclear_winter with no winner;
//   g. a resignation carries reason "resignation", names the ender, and invents no capital
//      (the producer itself is pb199_endgame's arm);
//   h. n = 20 detonations do NOT end it: the exe's divisor is exactly 0 there (PB-622), so the
//      port's chance is 0, the strike itself still resolves, and nothing throws.
//
// Product bytes: none. This is RE + arms only.

import { TERRAIN, matchSites, boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { checkWin, tickMatch } from "../../server/tick.mjs";
import { capitalRows } from "../../server/capitals.mjs";
import { eraTable } from "../../server/era.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { resultOf, resultNote } from "../../server/view.mjs";
import { useTool } from "../../server/late.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { cellCountry, homeCountriesOf, resolvedCapitals } from "../../server/nukestrike.mjs";
import { detonatedCount, winterChancePercent } from "../../server/nukes.mjs";

export const name = "pb618_endgame";

function fail(message) {
  throw new Error("node test pb618_endgame: " + message);
}
function must(cond, message) {
  if (!cond) fail(message);
}
function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// Each arm carries its letter, so the mutant battery can name which arm went red.
function arm(letter, body) {
  try {
    body();
  } catch (err) {
    throw new Error(letter + ": " + (err && err.message ? err.message : String(err)));
  }
}

const EXE_ERAS = ["1918", "1942", "1986", "2023"];
// The exe predicate over the baked file, measured from the raw bytes.
const EXE_CAPITALS = {
  1918: [10, 11, 17],
  1942: [10, 11, 17, 35, 62, 63],
  1986: [10, 35, 62, 63],
  2023: [],
};
// The launch draw's seed and the pair it names (PB-618, PM 13741). Pinned so the arm grades the
// draw, not whichever pair a fresh random seed produced that run.
const DRAW_SEED = 7702;
const DRAW_PAIR = [17, 35];
// seedOwners re-rolls the rolled set with the same seed against the seeded pool (PB-607), so the
// room's served pair is the second draw, not the first. Both are measured and both are pinned.
const SERVED_PAIR = [27, 8];

function exeCapitals(era) {
  const table = eraTable(era);
  return ((table && table.sites) || [])
    .filter((row) => Number(row.byte) !== 0 && (Number(row.byte) & 7) < 3)
    .map((row) => Number(row.id))
    .sort((a, b) => a - b);
}

function capitalIds(rows) {
  return (rows || []).map((row) => Number(row.id)).sort((a, b) => a - b);
}

function siteId(match, id) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(id));
  if (!site) fail("the match has no site " + id);
  return site;
}

function probe(id, side, site) {
  return { id, side, domain: "land", kind: null, x: site.x, y: site.y, path: [] };
}

// Stand one land piece on a site and tick once. The same occupancy path a real capture uses.
function take(match, side, id) {
  const site = siteId(match, id);
  const kept = match.pieces;
  match.pieces = [probe(side + ":probe:" + id, side, site)];
  const { events } = tickMatch(match);
  match.pieces = kept;
  const capture = (events || []).find((event) => event.type === "capture" && Number(event.site) === Number(id));
  if (!capture) fail("standing a " + side + " piece on site " + id + " produced no capture: " + JSON.stringify(events));
  return capture;
}

function fresh(era) {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  match.pieces = [];
  return match;
}

// ---- a. the file predicate is the exe's, and it is read before any launch draw ---------------
function armFilePredicate() {
  for (const era of EXE_ERAS) {
    const exe = exeCapitals(era);
    eq(exe, EXE_CAPITALS[era], era + ": the baked bytes no longer match the exe predicate's set");
    // The port's file predicate (capitalRows) must name the same sites. For 2023 both are empty:
    // this read happens before any draw can write a subtype onto the match's sites.
    eq(capitalIds(capitalRows(era).rows), exe, era + ": capitalRows is not the exe predicate");
    const table = eraTable(era);
    const sub0 = ((table && table.sites) || [])
      .filter((row) => Number(row.byte) !== 0 && (Number(row.byte) & 7) === 0)
      .map((row) => Number(row.id));
    eq(sub0, [], era + ": a nonzero subtype-0 byte exists, so the exe predicate and type 1/2 differ");
  }
}

// ---- b. 2023: empty file, then the pinned draw [17,35], then the served re-roll -----------------
function armLaunchDraw() {
  const fileBefore = capitalIds(capitalRows("2023").rows);
  eq(fileBefore, [], "2023 opened with file capitals before the draw");
  eq(exeCapitals("2023"), [], "2023's raw bytes already carry a capital");

  const match = openMatch("2023", matchSites("2023"), { seed: DRAW_SEED });
  eq(match.capitalSet.source, "rolled", "2023's set is not the rolled set");
  eq(match.capitalSet.list.map((row) => Number(row.siteId)), DRAW_PAIR,
    "the launch draw at seed " + DRAW_SEED + " did not name " + JSON.stringify(DRAW_PAIR));
  eq(match.capitalSet.list.map((row) => row.drawnBy), ["blue", "red"], "draw order (blue draws first)");

  // The draw wrote nothing to the baked file: the predicate read after it is still empty.
  eq(exeCapitals("2023"), [], "the launch draw wrote a subtype into the era file");
  eq(capitalIds(capitalRows("2023").rows), [], "capitalRows gained rows after the launch draw");

  // The room serves the seeded re-roll, not the bare draw: seedOwners draws again with the same
  // seed against the now-seeded pool and writes subtype 1/2 on the match's sites.
  seedOwners(match);
  const served = match.capitalSet.list.map((row) => Number(row.siteId));
  eq(served, SERVED_PAIR, "the seeded re-roll at seed " + DRAW_SEED + " did not land " + JSON.stringify(SERVED_PAIR));
  eq(match.capitalSet.list.map((row) => row.drawnBy), ["blue", "red"], "the served pair's draw order");
  eq([siteTypeOf(siteId(match, served[0])), siteTypeOf(siteId(match, served[1]))], [1, 2],
    "the draw did not write subtype 1 (blue) / 2 (red) onto the served sites");
  eq(match.capitalSet.list.map((row) => row.siteId).map((id) => siteId(match, id).owner), ["blue", "red"],
    "a drawn capital is not in its own side's territory");
}

// ---- c. capture-driven: a full set with no capture this round does not end -------------------
function armCaptureOnly() {
  const match = fresh("1942");
  // Hand every capital to blue with no piece moving; no capture event is produced.
  for (const capital of match.capitalSet.list) siteId(match, capital.siteId).owner = "blue";
  eq(checkWin(match), "blue", "1942: checkWin does not read the full blue set");
  const { events } = tickMatch(match);
  must(!(events || []).some((event) => event.type === "win"), "a full set with no capture emitted a win event");
  must(!match.over, "a full set with no capture ended the match: the check is not capture-driven");

  // A non-capital capture (1942 site 2 is subtype 3) while blue already holds every capital:
  // the capture event happens, and the war still runs.
  const base = fresh("1942");
  for (const capital of base.capitalSet.list) siteId(base, capital.siteId).owner = "blue";
  take(base, "blue", 2);
  must(!base.over, "a subtype-3 capture ended the match");
  eq(resultOf(base), null, "a running match already has a result");
}

// ---- d. the last capital ends it and the reason names the decisive capture -------------------
function armLastCapital() {
  const match = fresh("1942");
  take(match, "blue", 11); // Berlin
  must(!match.over, "Berlin alone ended a 1942 match");
  // Paris and Tokyo fall in the SAME round; the second capture completes the set.
  const paris = siteId(match, 17);
  const tokyo = siteId(match, 35);
  match.pieces = [probe("blue:paris", "blue", paris), probe("blue:tokyo", "blue", tokyo)];
  const { events } = tickMatch(match);
  const captures = (events || []).filter((e) => e.type === "capture").map((e) => Number(e.site));
  eq(captures.slice(-2), [17, 35], "the two capitals did not both fall in the tested round");
  must(match.over, "blue holds all six and the match is not over");
  eq(match.winner, "blue", "the winner");
  eq(match.winReason && match.winReason.kind, "capitals", "the win reason kind");
  eq(Number(match.winReason.siteId), 35, "lastCapital must be the capture that completed the set");
  eq(match.winReason.name, tokyo.name, "lastCapital name");
  const result = resultOf(match);
  eq(result.reason, "capitals", "result.reason");
  eq(result.lastCapital && Number(result.lastCapital.siteId), 35, "result.lastCapital.siteId");
  eq(result.lastCapital && result.lastCapital.round, match.round, "result.lastCapital.round");
  must(new RegExp(tokyo.name + " fell at round").test(resultNote(match)), "the end note does not name the decisive capital: " + resultNote(match));
}

// ---- e. a neutral capital blocks both sides --------------------------------------------------
function armNeutral() {
  const match = fresh("1942");
  siteId(match, 17).owner = null; // Paris neutral
  take(match, "blue", 11);
  take(match, "blue", 35);
  eq(checkWin(match), null, "a neutral capital still let blue win");
  must(!match.over, "a neutral capital still ended the match");
}

// ---- f. winter at n = 19 (chance 100) ends it for both sides ---------------------------------
const WATER = new Set(["ocean", "docks", "shallows"]);

function terrainAt(grid, x, y) {
  const id = grid[Number(y) * 320 + ((Number(x) % 320) + 320) % 320];
  return id === undefined || id === null ? null : TERRAIN[Number(id)] || null;
}

function winterMatch() {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  match.nukes = { detonated: 18 };
  seedOwners(match);
  return { match, payload };
}

function winterTarget(match, payload) {
  const home = homeCountriesOf(match, "blue") || new Set();
  const capitals = resolvedCapitals(match).list;
  for (let y = 4; y < 132; y += 1) {
    for (let x = 4; x < 316; x += 1) {
      const terrain = terrainAt(payload.cells, x, y);
      if (!terrain || WATER.has(terrain)) continue;
      if (capitals.some((cap) => Math.abs(cap.x - x) <= 3 && Math.abs(cap.y - y) <= 3)) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null || home.has(here.country)) continue;
      return { x, y };
    }
  }
  return null;
}

function armWinter() {
  const { match, payload } = winterMatch();
  const at = winterTarget(match, payload);
  if (!at) fail("no legal winter target on the 1986 board");
  const launched = useTool(match, "blue", "nuke", at);
  if (launched.error) fail("a legal nuke at n=19 was refused: " + launched.error);
  must(match.over, "19 detonations did not end the war (chance is 100)");
  eq(match.winner, null, "a nuclear winter named a winner");
  eq(match.winReason && match.winReason.kind, "nuclear_winter", "the winter reason kind");
  const result = resultOf(match);
  eq(result.reason, "over", "a winnerless winter must not read as a capital win");
  eq(result.winner, null, "result.winner on a winter");
}

// ---- h. n = 20: the exe's divisor is 0, so the port's chance is 0 and nothing throws ----------
// PB-622: at exactly 20 detonations `sub cx` leaves 0 and `div cx` is a divide error; one later
// the 16-bit subtract wraps to 65536-(n-20) (65535 at n=21) and the quotient truncates to 0. The
// port does not reproduce a crash (PB-594's fix), so the twentieth strike must resolve, must not
// throw, and must not end the war on any seed.
function armWinterEdge() {
  eq(winterChancePercent(19), 100, "the chance at 19 is not the exe's quotient 100");
  eq(winterChancePercent(20), 0, "the chance at 20 is not 0: the exe's divisor is exactly zero there");
  eq(winterChancePercent(21), 0, "the chance at 21 is not 0: 65536-(n-20) is 65535 and the quotient is 0");
  for (let seed = 0; seed < 20; seed += 1) {
    const { match, payload } = winterMatch();
    match.nukes = { detonated: 19 };
    const at = winterTarget(match, payload);
    if (!at) fail("no legal winter target on the 1986 board");
    let launched = null;
    try {
      launched = useTool(match, "blue", "nuke", at);
    } catch (err) {
      fail("the 20th detonation threw on seed " + seed + ": " + (err && err.message ? err.message : String(err)));
    }
    if (!launched || launched.error) {
      fail("the 20th detonation was refused on seed " + seed + ": " + JSON.stringify(launched));
    }
    eq(detonatedCount(match), 20, "the arm did not reach detonation 20");
    must(!match.over, "the 20th detonation ended the war on seed " + seed + " (the chance is 0)");
    eq(match.winner, null, "a war that did not end still named a winner");
  }
}

// ---- g. resignation: a named ender, no capital -----------------------------------------------
function armResignation() {
  // The producer is pb199_endgame's arm (a real socket resign). Here: the match shape resignOp
  // writes (lobby.mjs:1038) must read back as a resignation that names the ender and no capital.
  const match = fresh("1942");
  match.over = true;
  match.clock = "held";
  match.winner = "red";
  match.winReason = { kind: "resignation", side: "blue", round: 7 };
  const result = resultOf(match);
  eq(result.reason, "resignation", "result.reason");
  eq(result.by, "blue", "result.by");
  eq(result.lastCapital, null, "a resignation invented a capital");
  must(/Red wins/.test(resultNote(match)), "the resignation note does not name the winner: " + resultNote(match));
}

export async function run() {
  arm("a", armFilePredicate);
  arm("b", armLaunchDraw);
  arm("c", armCaptureOnly);
  arm("d", armLastCapital);
  arm("e", armNeutral);
  arm("f", armWinter);
  arm("g", armResignation);
  arm("h", armWinterEdge);
}
