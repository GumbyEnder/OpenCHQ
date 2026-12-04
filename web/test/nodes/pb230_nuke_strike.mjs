// Node test for PB-229 + PB-230: the nuke as an ORDER that changes the board.
//
// What breaks if this node is removed: a launch is a 10b event that paints nothing and damages
// nothing (the old stand-in), the kill zone loses its geometry, both sides' units inside the blast
// survive, cities/bases/oil fields are never levelled, wasteland is never painted, attrition never
// reads it, and the three refusals each lose their own sentence.
//
// Rules, from the card (Manual p.28/p.30, PM 8854 §3):
//   a. 10b a launch; Escape before placing refunds (the charge is server-side at LAUNCH, so an
//      unplaced aim never spends - web/public/app.js clears `pendingTool` on Escape, line 1324).
//   b. three refusals, each its own sentence, each charging 0: capital ring (SDI/ABM, size a
//      STAND-IN), the FIRER's own home country ("even if it's been invaded"), and the three-nuke
//      lead (PB-156).
//   c. kill zone: everything within 3 spaces, both sides, land/sea/air units plus cities, bases and
//      oil fields. 3 and its square shape are a PORT DECISION, UNVERIFIED.
//   d. wasteland on every land cell in the blast; attrition there goes below the 20% floor.
//
// The fixture is the real 1986 board, so the home-country predicate runs through the era's own
// region -> site rows instead of a hand-written country map.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { priceOf, resetRules, rules } from "../../server/rules.mjs";
import { kitBriefing, useTool } from "../../server/late.mjs";
import { attritionStep, issueOrder } from "../../server/move.mjs";
import {
  CAPITAL_SHIELD_DIST2, CAPITAL_SHIELD_TEXT,
  NUKE_HOME_COUNTRY, NUKE_HOME_UNKNOWN, NUKE_NEEDS_CELL, NUKE_OFF_MAP, NUKE_RADIUS_UNKNOWN,
  blastDist2, cellCountry, homeCountriesOf, killRadius, nukeTarget, resolvedCapitals, shieldedCapital,
  wastelandCells, wastelandTerrain,
} from "../../server/nukestrike.mjs";
import { discCells, inDisc } from "../../server/blast.mjs";
import { distanceSquared } from "../../server/worldgen.mjs";
import { blastRadius, STAND_IN } from "../../server/blast.mjs";
import { forSeat } from "../../server/view.mjs";
import { NO_REGION, regionAt, regionSites } from "../../server/territory.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";

export const name = "pb230_nuke_strike";

const WATER = new Set(["ocean", "docks", "shallows"]);

function fail(message) {
  throw new Error(message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// The same config swap pb156_nuke uses: the shipped file keeps nukes off, so a test that fires one
// has to turn the block on and must put the file back.
function withNukes(on, patch = {}) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: on };
  // A null in the patch DELETES the key, so "the config lost killRadius" is testable.
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete custom.nukes[key];
    else custom.nukes[key] = value;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "pb230-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(custom, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  return () => {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
    rmSync(dir, { recursive: true, force: true });
  };
}

function terrainAt(grid, x, y) {
  return TERRAIN[grid[Number(y) * 320 + ((Number(x) % 320) + 320) % 320]];
}

function fixture() {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  return { match, payload };
}

// A land cell, in a country, far enough from both capitals for a full 7x7 blast, and not inside
// Blue's own home country. Scanned from the board rather than typed in, so a board change moves the
// target with it.
function pickTarget(match, payload, { excludeHome = true, margin = 3, dist2 = blastDist2() ?? 8 } = {}) {
  const home = homeCountriesOf(match, "blue") || new Set();
  for (let y = margin; y < 136 - margin; y += 1) {
    for (let x = margin; x < 320 - margin; x += 1) {
      const t = terrainAt(payload.cells, x, y);
      if (!t || WATER.has(t)) continue;
      // PB-514: the shield is the exe's squared tile distance, not a box around a margin.
      if (shieldedCapital(match, { x, y })) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null) continue;
      if (excludeHome && home.has(here.country)) continue;
      // PB-537: the paint is a disc of 21 cells at most, so the scan asks for a target that
      // can burn 18 of them rather than the 45 the retired 7x7 square required.
      if (wastelandCells(match, { x, y }, dist2).length < 18) continue;
      return { x, y, terrain: t, country: here.country };
    }
  }
  return null;
}

function piece(id, side, kind, x, y, strength = 100) {
  return { id, side, kind, x, y, domain: "land", path: [], pace: 1, strength };
}

export async function run(ctx) {
  // PB-233 (f): the shipped default is ARMED; a forced-off config still refuses at nukeStatus.
  assertShippedNukesArmed();

  const radius = killRadius();
  must(Number.isInteger(radius) && radius >= 1, "config nukes.killRadius must be an integer >= 1, got " + radius);
  eq("killRadius reads config, not a literal", radius, Number(rules().nukes.killRadius));
  // PB-537: the manual's count stayed, the SHAPE moved out of it. The source now has to say both.
  must(/manual/i.test(String(rules().nukes.killRadiusSource)) && /blastDist2Source/.test(String(rules().nukes.killRadiusSource)),
    "config nukes.killRadiusSource must name the count and point at the decoded shape");
  eq("the manual's count is stored", Number(rules().nukes.killRadius), 3);
  eq("the decoded shape is 8", blastDist2(), 8);
  eq("the disc is 21 cells", discCells(8), 21);

  // Both directions (PM 8963, from frodo 8962 §2b): the nuke's zone is its own decoded threshold
  // while the satellite blast is still blast.radius 6. A nuke arm that compared against
  // blastRadius() would go green with the wrong number, so both are pinned and they must differ.
  eq("the satellite blast keeps its own 6", blastRadius(), 6);
  eq("the nuke's zone is its own config threshold", blastDist2(), 8);
  must(blastRadius() !== blastDist2(), "the nuke and the satellite blast read one number");

  const restore = withNukes(true);
  try {
    let payload;
    try {
      payload = boardPayload();
      must(Boolean(payload && payload.cells), "the board has no terrain grid");
    } catch (err) {
      ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
    }

    // --- a(ii). both directions, with the config MOVED ---------------------------------------
    // frodo's PB-230 card finding 2, re-pointed by PB-537: a hardcoded 8 is invisible while config
    // says 8. Move nukes.blastDist2 to 10 (which admits d^2 9 at (3,0) and refuses d^2 10 at (3,1))
    // and blast.radius stays 6: the nuke must follow its own key, the satellite must not.
    {
      const restoreOverlay = withNukes(true, { blastDist2: 10 });
      try {
        eq("the nuke's threshold follows config", blastDist2(), 10);
        eq("the satellite radius does not move with it", blastRadius(), 6);
        const { match } = fixture();
        const target = pickTarget(match, payload, { margin: 3, dist2: 10 });
        must(Boolean(target), "no target cell for the overlay arm");
        const at = { x: target.x, y: target.y };
        match.pieces = [
          piece("in-9", "red", "tank", at.x + 3, at.y),       // d^2 9: inside at threshold 10
          piece("out-10", "red", "tank", at.x + 3, at.y + 1), // d^2 10: outside it
        ];
        const result = useTool(match, "blue", "nuke", at);
        if (result.error) fail("the overlay launch was refused: " + result.error);
        eq("a threshold-10 blast kills d^2 9 and spares d^2 10", match.pieces.map((p) => p.id), ["out-10"]);
        const event = (result.events || []).find((e) => e.type === "nuke");
        eq("the event carries the config threshold, not the shipped 8", event.blastDist2, 10);
        const wasteland = match.wasteland || [];
        // The paint must reach 3 rows out (and no further): the spent 21-cell disc stops at 2.
        const maxDy = Math.max(...wasteland.map((key) => Math.abs(Number(key.split(",")[1]) - at.y)));
        eq("the threshold-10 blast painted out to 3 rows", maxDy, 3);
      } finally {
        restoreOverlay();
      }
    }

    // --- a(iii). a config that lost its nuke radius refuses instead of guessing 3 --------------
    // frodo's PB-230 card finding 9: "refuses rather than picking a number" sat above code that
    // picked one. With the key gone the tool must refuse and charge 0.
    {
      const restoreGone = withNukes(true, { killRadius: null });
      try {
        eq("a missing nuke radius answers null", killRadius(), null);
        const { match } = fixture();
        const target = pickTarget(match, payload);
        const cash = match.sides.blue.cash;
        const refused = useTool(match, "blue", "nuke", target);
        eq("a missing nuke radius refuses", refused.error, NUKE_RADIUS_UNKNOWN);
        eq("a missing-radius refusal costs nothing", match.sides.blue.cash, cash);
      } finally {
        restoreGone();
      }
    }

    // --- a. the price, and a refusal that costs nothing ------------------------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      must(Boolean(target), "no land cell outside Blue's home country could be found on this board");
      const before = match.sides.blue.cash;
      const fired = useTool(match, "blue", "nuke", { x: target.x, y: target.y });
      if (fired.error) fail("a legal launch was refused: " + fired.error);
      const spent = before - match.sides.blue.cash;
      eq("a launch costs the manual's 10b", spent, priceOf("nuke"));
      eq("the event carries the price it charged", (fired.events || []).find((e) => e.type === "nuke").cost, priceOf("nuke"));

      const refusedMatch = fixture().match;
      const cash = refusedMatch.sides.blue.cash;
      const bad = useTool(refusedMatch, "blue", "nuke", { x: 5, y: 200 });
      must(Boolean(bad.error), "an off-map aim was allowed");
      eq("a refused aim costs nothing", refusedMatch.sides.blue.cash, cash);
    }

    // --- b(0). the aim itself ----------------------------------------------------------------
    {
      const { match } = fixture();
      eq("an aim with no cell is refused", nukeTarget(match, "blue", null).error, NUKE_NEEDS_CELL);
      eq("an off-map aim is refused", nukeTarget(match, "blue", { x: 40, y: 200 }).error, NUKE_OFF_MAP);
      eq("a non-integer aim is refused", nukeTarget(match, "blue", { x: 40.5, y: 40 }).error, NUKE_OFF_MAP);
      const cash = match.sides.blue.cash;
      useTool(match, "blue", "nuke", null);
      eq("an aim with no cell costs nothing", match.sides.blue.cash, cash);
    }

    // --- b(i). the missile capital shield (PB-514): five tiles, strict, both owners ------------
    // FUN_2dfc_13b4 @ 2dfc:13b4 (decompiled.c 25660-25683): a capital is `subtype & 7` != 0 and
    // < 3, the cell metric is FUN_188b_0216 (PB-511's distanceSquared) and the compare is
    // `uVar2 < 0x19`. No owner test, so a capital shields itself and both sides' capitals shield.
    // The sentence is the archive's own catalogue line (id 0xDC), not a port phrase.
    {
      const { match } = fixture();
      eq("the shield stands on the archive's 0x19", CAPITAL_SHIELD_DIST2, 0x19);
      // The metric boundary. No pair of integer cells sums to 24 (24 is not a sum of two squares),
      // so d^2 = 24 is proven on the metric and the board is proven on the nearest lattice pairs:
      // (4,2) = 20 is inside, (5,0) and (4,3) = 25 are exactly the threshold and must be legal.
      const origin = { x: 100, y: 100 };
      must(distanceSquared(origin, { x: 100 + Math.sqrt(24), y: 100 }) < CAPITAL_SHIELD_DIST2,
        "d^2 = 24 must sit inside the shield");
      eq("d^2 = 25 is exactly the threshold", distanceSquared(origin, { x: 105, y: 100 }), 25);
      must(!(distanceSquared(origin, { x: 105, y: 100 }) < CAPITAL_SHIELD_DIST2),
        "d^2 = 25 must be legal: the exe's compare is strict");

      const enemy = match.capitals.red;
      const own = match.capitals.blue;
      eq("the enemy capital shields its own cell",
        nukeTarget(match, "blue", { x: enemy.x, y: enemy.y }).error, CAPITAL_SHIELD_TEXT);
      // PB-516: the firer's own capital still SHIELDS its own cell, but an aim on that cell now
      // reads the HOME sentence first - the exe grades 0xDB before 0xDC (FUN_2dfc_0d6e). The
      // shield's own coverage is proven on the helper, which is where the rule lives.
      must(shieldedCapital(match, { x: own.x, y: own.y }) !== null,
        "the firer's own capital is not shielded at its own cell");
      eq("the firer's OWN capital is refused by home ground first (PB-516)",
        nukeTarget(match, "blue", { x: own.x, y: own.y }).error, NUKE_HOME_COUNTRY);
      eq("a cell at d^2 = 20 is refused", nukeTarget(match, "blue", { x: enemy.x + 4, y: enemy.y + 2 }).error, CAPITAL_SHIELD_TEXT);
      must(shieldedCapital(match, { x: enemy.x + 4, y: enemy.y + 2 }) !== null, "the shield lost a d^2 = 20 cell");
      eq("the shield does NOT cover (5,0) = d^2 25", shieldedCapital(match, { x: enemy.x + 5, y: enemy.y }), null);
      eq("the shield does NOT cover (4,3) = d^2 25", shieldedCapital(match, { x: enemy.x + 4, y: enemy.y + 3 }), null);
      // A real aim at 25 is not refused by the shield. The offsets are scanned so "allowed" is
      // measured: an edge cell can still be refused by home ground, which is a different rule.
      let allowed = null;
      for (const [dx, dy] of [[5, 0], [-5, 0], [0, 5], [0, -5], [4, 3], [3, 4], [-4, -3], [-3, -4]]) {
        const aim = nukeTarget(match, "blue", { x: enemy.x + dx, y: enemy.y + dy });
        if (!aim.error) { allowed = { dx, dy }; break; }
        must(aim.error !== CAPITAL_SHIELD_TEXT, "a d^2 = 25 aim was refused by the shield: " + dx + "," + dy);
      }
      must(Boolean(allowed), "no d^2 = 25 offset was a legal aim, so the boundary is not measurable");
      // PM 8963: every refusal arm also proves the refusal charged nothing.
      const cash = match.sides.blue.cash;
      const throughTool = useTool(match, "blue", "nuke", { x: enemy.x + 4, y: enemy.y + 2 });
      eq("the shield is the same sentence through useTool", throughTool.error, CAPITAL_SHIELD_TEXT);
      eq("a shield refusal costs nothing", match.sides.blue.cash, cash);
    }

    // --- b(i) reads the RESOLVED set, not just the seat pair ----------------------------------
    // frodo 8962 §4: with the shield on `match.capitals[side]` and the home country on the capital
    // set, a set that lost a capital moves one refusal and not the other. 1986 Blue holds London,
    // Tokyo and Washington; only Washington is the seat pair, so London is the discriminating arm.
    {
      const { match } = fixture();
      const capitals = resolvedCapitals(match);
      eq("the resolved set is the era's whole capital list", capitals.list.map((c) => c.siteId).sort((a, b) => a - b),
        [10, 35, 62, 63]);
      must(capitals.complete, "the 1986 capital set did not resolve completely");
      const london = capitals.list.find((c) => c.siteId === 10);
      const seat = match.capitals.blue;
      must(Math.abs(london.x - seat.x) > 5 || Math.abs(london.y - seat.y) > 5,
        "London sits on the seat capital, so this arm would prove nothing");
      // Red fires: London is BLUE's capital, so b(ii) (the FIRER's home country) cannot be what
      // refuses this cell - only the shield can.
      eq("a non-seat capital's shield still refuses", nukeTarget(match, "red", { x: london.x + 4, y: london.y + 2 }).error, CAPITAL_SHIELD_TEXT);
      const cash = match.sides.red.cash;
      const throughTool = useTool(match, "red", "nuke", { x: london.x + 4, y: london.y + 2 });
      eq("the non-seat shield refuses through useTool too", throughTool.error, CAPITAL_SHIELD_TEXT);
      eq("a non-seat shield refusal costs nothing", match.sides.red.cash, cash);
      // The one-past direction on the same capital, at the shield's own predicate.
      eq("the shield ends at five tiles on London", shieldedCapital(match, { x: london.x + 5, y: london.y }), null);
    }


    // --- b(ii). the firer's own home country, even when it has been invaded --------------------
    {
      const { match } = fixture();
      const home = homeCountriesOf(match, "blue");
      must(home && home.size, "Blue's home country did not resolve from the capital set");
      // frodo 8962 §4: home ground is EVERY country Blue's capitals stand in, not just the seat.
      const blueCapitals = resolvedCapitals(match).list.filter((c) => c.side === "blue");
      eq("Blue's home ground is every country its capitals stand in",
        [...home].sort((a, b) => a - b), blueCapitals.map((c) => c.country).sort((a, b) => a - b));
      must(home.size >= 2, "1986 Blue answered one home country; London and Tokyo were dropped");
      const capitals = resolvedCapitals(match).list;
      let homeCell = null;
      for (let y = 3; y < 133 && !homeCell; y += 1) {
        for (let x = 3; x < 317 && !homeCell; x += 1) {
          const t = terrainAt(payload.cells, x, y);
          if (!t || WATER.has(t)) continue;
          let near = false;
          for (const cap of capitals) {
            if (Math.abs(cap.x - x) <= 3 && Math.abs(cap.y - y) <= 3) near = true;
          }
          if (near) continue;
          const here = cellCountry(match, x, y);
          if (here && here.country !== null && home.has(here.country)) homeCell = { x, y };
        }
      }
      must(Boolean(homeCell), "no home-country cell outside a capital ring could be found");
      const aim = nukeTarget(match, "blue", homeCell);
      eq("the firer's home country is refused", aim.error, NUKE_HOME_COUNTRY);
      const cash = match.sides.blue.cash;
      const refused = useTool(match, "blue", "nuke", homeCell);
      eq("the refusal is the same sentence through useTool", refused.error, NUKE_HOME_COUNTRY);
      eq("a home-country refusal costs nothing", match.sides.blue.cash, cash);

      // "even if it's been invaded": hand the capital to the other side and ask again. The predicate
      // reads the country the capital STANDS IN, not who holds it.
      const row = (match.capitalSet.list || []).find((entry) => Number(entry.x) === Number(match.capitals.blue.x)
        && Number(entry.y) === Number(match.capitals.blue.y));
      const site = row && match.sites.find((place) => Number(place.id) === Number(row.siteId));
      must(Boolean(site), "Blue's capital site did not resolve");
      site.owner = "red";
      const invaded = nukeTarget(match, "blue", homeCell);
      eq("an invaded home country is still refused", invaded.error, NUKE_HOME_COUNTRY);

      // The opponent's home country is NOT refused: the rule is about the firer's own ground.
      const other = homeCountriesOf(fixture().match, "red");
      let enemy = null;
      for (let y = 3; y < 133 && !enemy; y += 1) {
        for (let x = 3; x < 317 && !enemy; x += 1) {
          const t = terrainAt(payload.cells, x, y);
          if (!t || WATER.has(t)) continue;
          const here = cellCountry(match, x, y);
          if (here && here.country !== null && other.has(here.country)
            && Math.abs(match.capitals.red.x - x) > 3 && Math.abs(match.capitals.red.y - y) > 3) enemy = { x, y };
        }
      }
      if (enemy) {
        const at = nukeTarget(match, "blue", enemy);
        must(!at.error, "the opponent's home country was refused: " + at.error);
      }
    }

    // --- b(ii) fails closed: an unnameable map never becomes foreign ground -------------------
    // PM 8963: the region, the country or the capital set missing must refuse and charge 0. Each arm
    // below removes ONE answer and checks both the sentence and the wallet.
    {
      // (1) a set that reported a missing row (the PB-228 shape).
      const incomplete = fixture().match;
      incomplete.capitalSet = { ...incomplete.capitalSet, missing: [63] };
      const cashIncomplete = incomplete.sides.blue.cash;
      const refusedIncomplete = useTool(incomplete, "blue", "nuke", { x: 100, y: 100 });
      eq("an incomplete capital set refuses", refusedIncomplete.error, NUKE_HOME_UNKNOWN);
      eq("an incomplete-set refusal costs nothing", incomplete.sides.blue.cash, cashIncomplete);

      // (2) no capital set at all: the seat pair cannot name a home country on its own.
      const absent = fixture().match;
      absent.capitalSet = null;
      const cashAbsent = absent.sides.blue.cash;
      const refusedAbsent = useTool(absent, "blue", "nuke", { x: 100, y: 100 });
      eq("a missing capital set refuses", refusedAbsent.error, NUKE_HOME_UNKNOWN);
      eq("a missing-set refusal costs nothing", absent.sides.blue.cash, cashAbsent);

      // (3) a cell the territory map leaves unassigned (NO_REGION) and that is LAND.
      // PB-242 (frodo 8985 §1) makes NO_REGION + water a legal aim, so the residue that still
      // refuses is the land one - every such cell on this board is lake. The arm keeps its subject
      // (an unnameable cell still refuses instead of reading as foreign ground); only the class it
      // samples moved, because the ruling moved that class. Without the terrain filter this arm now
      // samples an ocean cell and fails for the right reason: see pb242_sea_aim for the other side.
      const noRegion = fixture().match;
      let blank = null;
      for (let y = 3; y < 133 && !blank; y += 1) {
        for (let x = 3; x < 317 && !blank; x += 1) {
          if (regionAt(x, y) !== NO_REGION) continue;
          const terrain = terrainAt(payload.cells, x, y);
          if (terrain && WATER.has(terrain)) continue;
          // PB-514: "outside every capital" is the shield's own predicate, not a box.
          if (!shieldedCapital(noRegion, { x, y })) blank = { x, y };
        }
      }
      must(Boolean(blank), "the board has no unassigned cell outside every capital ring");
      const cashBlank = noRegion.sides.blue.cash;
      const refusedBlank = useTool(noRegion, "blue", "nuke", blank);
      eq("an unassigned cell refuses instead of reading as foreign ground", refusedBlank.error, NUKE_HOME_UNKNOWN);
      eq("an unassigned-cell refusal costs nothing", noRegion.sides.blue.cash, cashBlank);

      // (4) a resolved region whose site carries no country byte.
      const noCountry = fixture().match;
      const spot = pickTarget(noCountry, payload);
      must(Boolean(spot), "no target cell for the no-country arm");
      const region = regionAt(spot.x, spot.y);
      const wantedId = regionSites("1986")[region];
      let site = (noCountry.sites || []).find((place) => String(place.id) === String(wantedId));
      if (!site) {
        site = { id: wantedId, kind: "city", name: "no-country fixture", x: spot.x, y: spot.y, owner: "red", country_id: null };
        noCountry.sites.push(site);
      } else {
        site.country_id = null;
      }
      must(cellCountry(noCountry, spot.x, spot.y).country === null, "the no-country fixture still answers a country");
      const cashNoCountry = noCountry.sides.blue.cash;
      const refusedNoCountry = useTool(noCountry, "blue", "nuke", spot);
      eq("a site with no country byte refuses", refusedNoCountry.error, NUKE_HOME_UNKNOWN);
      eq("a no-country refusal costs nothing", noCountry.sides.blue.cash, cashNoCountry);

      // (5) a FIRER'S capital whose country byte is gone: the home set is unknowable, not smaller.
      const unnamed = fixture().match;
      must(homeCountriesOf(unnamed, "blue") !== null, "the control home set did not resolve");
      const wash = (unnamed.sites || []).find((place) => Number(place.x) === Number(unnamed.capitals.blue.x)
        && Number(place.y) === Number(unnamed.capitals.blue.y));
      must(Boolean(wash), "Blue's capital site did not resolve");
      wash.country_id = null;
      eq("one unnamed capital makes the home set unknowable", homeCountriesOf(unnamed, "blue"), null);
      const cashUnnamed = unnamed.sides.blue.cash;
      const refusedUnnamed = useTool(unnamed, "blue", "nuke", { x: 100, y: 100 });
      eq("an unnamed capital refuses the launch", refusedUnnamed.error, NUKE_HOME_UNKNOWN);
      eq("an unnamed-capital refusal costs nothing", unnamed.sides.blue.cash, cashUnnamed);
    }

    // --- b(iii). the three-nuke lead keeps its own sentence -----------------------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      match.late = { launched: { blue: { fired: 3 }, red: { fired: 0 } } };
      const cash = match.sides.blue.cash;
      const refused = useTool(match, "blue", "nuke", target);
      must(/3 more launches/.test(String(refused.error)), "the lead refusal does not name the rule: " + refused.error);
      eq("the lead refusal costs nothing", match.sides.blue.cash, cash);
    }

    // --- c. the kill zone: the decoded DISC, both sides, and nothing past it ------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      const at = { x: target.x, y: target.y };
      match.pieces = [
        piece("pair", "red", "tank", at.x + 1, at.y + 2),      // d^2 5: inside
        piece("corner-e", "red", "tank", at.x + 2, at.y + 2),  // d^2 8: the old square's corner, outside
        piece("corner-w", "red", "tank", at.x - 2, at.y + 2),  // d^2 8
        piece("own", "blue", "infantry", at.x, at.y - 2),      // d^2 4, the firer's own side
        piece("edge-far", "red", "tank", at.x + 3, at.y),      // d^2 9
        piece("far", "red", "tank", at.x + 20, at.y),
      ];
      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("the launch was refused: " + result.error);
      const left = match.pieces.map((p) => p.id).sort();
      eq("the disc kills the pair and the firer's own unit, and spares d^2 8 and past", left,
        ["corner-e", "corner-w", "edge-far", "far"]);
      const event = (result.events || []).find((e) => e.type === "nuke");
      eq("the event lists what died", event.killed.map((p) => p.id).sort(), ["own", "pair"]);
      eq("the event names the manual's count", event.radius, radius);
      eq("the event names the decoded threshold", event.blastDist2, blastDist2());
      // PB-244: the launch line prints the shape; no tag.
      must(!String(event.note).includes(STAND_IN), "the launch line hands the player a developer tag");
      must(new RegExp(discCells(blastDist2()) + " cells").test(String(event.note)),
        "the launch line does not print the disc's cell count: " + event.note);
      must(/wasteland/.test(String(event.note)), "the launch line does not say what it leaves");
      // PM 8963 / frodo 8962 §6: the retired sentence must not survive anywhere in the events.
      must(!(result.events || []).some((e) => /paints nothing|deals no damage/.test(String(e.note || ""))),
        "an event still carries the retired 'paints nothing and deals no damage' note");
      must(!(result.events || []).some((e) => String(e.note || "") === "Stand-in nuke. It paints nothing and deals no damage."),
        "an event still carries the retired stand-in nuke note verbatim");

      // Every unit death gets its own line, so the round log can speak for it.
      const destroyed = (result.events || []).filter((e) => e.type === "destroyed").map((e) => e.pieceId).sort();
      eq("every unit killed in the blast is reported", destroyed, ["own", "pair"]);
    }

    // --- c(ii). sites: cities, bases and oil fields are levelled; a capital and a dock stand ---
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      const at = { x: target.x, y: target.y };
      const synth = (id, kind, dx, dy) => {
        const x = at.x + dx;
        const y = at.y + dy;
        match.sites.push({ id, kind, x, y, owner: "red", country_id: 22, name: kind + "-" + id });
        return { id, x, y };
      };
      const city = synth(9001, "city", 1, 1);
      const base = synth(9002, "base", -2, 0);
      const oil = synth(9003, "oilfield", 0, 2);
      const capital = synth(9004, "capital", 1, -1); // inside the disc, not one of the seat capitals
      const dock = synth(9005, "docks", -1, -1);
      const outside = synth(9006, "city", 30, 30);
      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("the launch was refused: " + result.error);
      const ids = new Set(match.sites.map((site) => site.id));
      const rowOf = (id) => match.sites.find((site) => site.id === id);
      // PB-546: the slot stays and only its type byte clears (decompiled.c 12056-12057).
      for (const [label, site] of [["city", city], ["base", base], ["oil field", oil]]) {
        must(ids.has(site.id), "the " + label + " in the blast lost its row (PB-546 keeps it)");
        eq("the " + label + " in the blast reads the cleared type", siteTypeOf(rowOf(site.id)), 0);
      }
      must(ids.has(capital.id), "a capital site lost its row");
      must(rowOf(capital.id).type === undefined, "a capital site was levelled by the blast");
      must(ids.has(dock.id), "a dock lost its row");
      must(rowOf(dock.id).type === undefined, "a dock was levelled; the manual's list is cities, bases and oil fields");
      must(ids.has(outside.id), "a site outside the blast was levelled");
    }

    // --- c(iii). satellites are above the board --------------------------------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      match.satellites = [
        { id: "sat-blue", side: "blue", x: target.x, y: target.y, fuel: 2 },
        { id: "sat-red", side: "red", x: target.x + 1, y: target.y },
      ];
      // PM 8963 / frodo 8962 §6: "satellites unaffected" is free only by construction today. Pin the
      // whole view.satellites array (fuel and position included) so the day a satellite becomes a
      // piece, this reds instead of the AC inverting silently. frodo's PB-230 finding 8: the SOURCE
      // array is not enough - the seat frame is what a player reads, so compare forSeat().
      const sourceBefore = JSON.stringify(match.satellites);
      const frameBefore = JSON.stringify(forSeat(match, "blue").satellites);
      const result = useTool(match, "blue", "nuke", { x: target.x, y: target.y });
      if (result.error) fail("the launch was refused: " + result.error);
      eq("satellites are untouched by a launch", match.satellites.map((s) => s.id), ["sat-blue", "sat-red"]);
      eq("view.satellites is byte-identical across a blast", JSON.stringify(match.satellites), sourceBefore);
      eq("the blue seat frame's satellites are unchanged", JSON.stringify(forSeat(match, "blue").satellites), frameBefore);
      must(!(match.pieces || []).some((p) => p.id === "sat-blue" || p.id === "sat-red"),
        "a satellite appeared in the piece list after a blast");
    }

    // --- d. wasteland: every land cell in the square, water untouched -----------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      const at = { x: target.x, y: target.y };
      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("the launch was refused: " + result.error);
      const painted = match.wasteland || [];
      // The expected set, computed here from the board rather than from the module's own answer.
      const want = new Set();
      let water = 0;
      const span = Math.floor(Math.sqrt(blastDist2()));
      for (let dy = -span; dy <= span; dy += 1) {
        for (let dx = -span; dx <= span; dx += 1) {
          if (dx * dx + dy * dy >= blastDist2()) continue;
          const x = ((at.x + dx) % 320 + 320) % 320;
          const y = at.y + dy;
          const t = terrainAt(payload.cells, x, y);
          if (WATER.has(t)) { water += 1; continue; }
          want.add(x + "," + y);
        }
      }
      eq("every land cell in the blast is wasteland", painted.length, want.size);
      must(painted.every((key) => want.has(key)), "a painted cell is outside the blast or is water");
      must(painted.every((key) => !WATER.has(terrainAt(payload.cells, ...key.split(",").map(Number)))),
        "a water cell was painted");
      eq("the list is sorted and unique", painted, [...new Set(painted)].sort());
      must(water > 0 ? !painted.some((key) => {
        const [x, y] = key.split(",").map(Number);
        return WATER.has(terrainAt(payload.cells, x, y));
      }) : true, "a water cell in the square was painted");

      // The attrition seam: the cell reads as wasteland, and the floor does not apply there.
      const [wx, wy] = painted[0].split(",").map(Number);
      const lookup = wastelandTerrain(match);
      eq("the attrition lookup reads the painted cell as wasteland", lookup({ x: wx, y: wy }), "wasteland");
      const adjacent = { x: wx + 60, y: wy };
      must(lookup({ x: adjacent.x, y: adjacent.y }) !== "wasteland", "an unpainted cell read as wasteland");

      match.round = 5;
      match.pieces = [piece("b18", "red", "tank", wx, wy, 19), piece("b1", "red", "tank", wx, wy + 40, 19)];
      const before = match.pieces.map((p) => p.strength);
      attritionStep(match, lookup);
      const drained = match.pieces.find((p) => p.id === "b18");
      if (!drained) fail("the unit on wasteland was destroyed from 19 in one round");
      must(drained.strength < 20, "wasteland attrition stopped at the 20% floor: " + drained.strength);
      must(drained.strength < before[0], "wasteland attrition drained nothing");

      // And it can kill: the floor for wasteland is 0, so one point of strength left is one point.
      match.pieces = [piece("last", "red", "tank", wx, wy, 1)];
      attritionStep(match, lookup);
      eq("a unit on wasteland can be killed by attrition", match.pieces.length, 0);
    }

    // --- d(ii). no wasteland means attrition keeps its own path ----------------------------
    {
      const { match } = fixture();
      eq("a room with no blast hands attrition its grid path back", wastelandTerrain(match), null);
    }

    // --- e. an order onto wasteland is refused, the same as the board's own cells ----------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      const at = { x: target.x, y: target.y };
      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("the launch was refused: " + result.error);
      const [wx, wy] = match.wasteland[0].split(",").map(Number);
      // A blue infantry next door, with a clear cell between it and the wasteland.
      match.pieces = [piece("mover", "blue", "infantry", wx + 2, wy)];
      const order = issueOrder(match, "blue", "mover", wx, wy);
      eq("an order onto wasteland is refused", order.error, "Wasteland is refused.");
    }

    // --- e(ii). the page ARMS a picker for the nuke instead of spending blind ---------------
    // PB-229's door: before this the Nuke button sent {op:"tool",tool:"nuke"} with no cell, so the
    // server answered "A nuke needs a target cell" every time and the tool was unreachable from the
    // page. The pin reads the page source because the flow itself is a click (the live leg is owed
    // at the deployed literal, the same shape PB-224 used).
    {
      const src = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
      must(/TOOL_PICKERS = new Set\(\["aid", "nuke"\]\)/.test(src),
        "the Kit/Buy row does not arm a picker for the nuke");
      must(/NUKE_PICK_HINT/.test(src), "the page has no aiming sentence for a nuke");
      must(/send\(\{ op: "tool", tool, to: \{ x: cell\.x, y: cell\.y \} \}\)/.test(src),
        "the armed click no longer sends the cell it was given");
      must(/if \(event\.key === "Escape" && pendingTool\)/.test(src),
        "Escape no longer disarms an armed tool");
    }

    // --- f. the briefing stops promising "no damage" ---------------------------------------
    {
      const { match } = fixture();
      const briefing = kitBriefing(match, "blue").find((entry) => entry.name === "nuke");
      must(Boolean(briefing), "the kit has no nuke row");
      must(!/no damage/.test(briefing.text), "the briefing still promises no damage");
      must(/wasteland/.test(briefing.text), "the briefing does not mention wasteland");
      must(/home country/.test(briefing.text), "the briefing does not name the home-country refusal");
      must(briefing.text.includes(String(radius)), "the briefing does not print the manual's count");
    must(/disc/.test(briefing.text), "the briefing does not name the decoded disc");
    must(briefing.text.includes(String(discCells(blastDist2()))), "the briefing does not print the disc's cell count");
    }
  } finally {
    restore();
  }
}
