// PB-376 - the nuke's three effects, pinned against the shipped 1986 board.
//
// Manual p.30 (chq-manual-layout.txt L1207-1230):
//   (a) "Kill Zone: A nuclear strike destroys all units and all terrain within three spaces of
//       ground zero. This includes all land units, sea units, air units, cities, bases, and oil
//       fields." / "Wasteland: all land area covered by the blast radius is converted to wasteland,
//       including cities, bases, and oil fields."
//   (b) "Wasteland is radioactive, and causes extreme attrition that can destroy a unit."
//   (c) "whenever a nuke is used, some number of cities in the world will shift their allegiance,
//       either becoming neutral if part of the offending alliance, or shifting to the enemy if
//       already neutral."
//
// What breaks if this node is removed:
//   (a-blast)    a launch stops levelling cities/bases/oil fields, stops painting their cells, or a
//                levelled site comes back when the room is reloaded;
//   (b-attrition) a painted cell stops reading as wasteland, or wasteland stops being able to kill;
//   (c-switch)   a launch stops moving cities, moves them the wrong way, moves an enemy-held city,
//                or stays inside the ground the blast covered (PB-384 closed that gap: the switch
//                is worldwide, per p.30 "some number of cities in the world").
//
// MEASURED AT b7f92ae (PB-376 verify-first): all three rules are already implemented by PB-230
// (nukestrike.mjs), PB-231 (blast.mjs) and PB-233 (aftermath.mjs); this node is the per-rule pin the
// PM's brief asks for. Two things it names rather than fixes:
//   * the kill zone is the exe's DISC (PB-537): d^2 < 8, 21 cells, pieces/sites/wasteland on one
//     predicate. nukes.killRadius 3 is the manual's count in the sentences, not the geometry.
//   * the switch's eligible set is the WORLD (p.30 "cities in the world"). PB-376 shipped it
//     restricted to the countries the blast touched and named that as a deviation; PB-384 removed
//     the filter and flipped every pin that had encoded it.
// The count rule itself is a named PORT DECISION: one city on a 50% roll + 1 per city levelled +
// 1 per friendly unit lost + 2 on the first side to fire (config nukes.switch*Source).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, matchSites, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules, combatRules } from "../../server/rules.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { useTool } from "../../server/late.mjs";
import { attritionStep } from "../../server/move.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import { forSeat } from "../../server/view.mjs";
import { siteProvenance, SITE_TAKEN_BY_FORCE } from "../../server/provenance.mjs";
import { eraGround } from "../../public/render.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import {
  blastCountries, blastDist2, homeCountriesOf, killRadius, nukeStrike, nukeTarget, wastelandTerrain,
} from "../../server/nukestrike.mjs";
import { discSpan, inDisc } from "../../server/blast.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb376_nuke_effects";

const WATER = new Set(["ocean", "docks", "shallows"]);
const DESTROYABLE = new Set(["city", "base", "oilfield"]);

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

function withNukes(on, patch = {}) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: on };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete custom.nukes[key];
    else custom.nukes[key] = value;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "pb376-"));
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
  const id = grid[Number(y) * 320 + ((Number(x) % 320) + 320) % 320];
  return id === undefined || id === null ? null : TERRAIN[Number(id)] || null;
}

// The real 1986 board, seeded at the bell, with a full purse and no pieces.
function fixture() {
  const match = openMatch("1986", matchSites("1986"), {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  seedOwners(match);
  return match;
}

// A legal aim that catches at least one destroyable site inside the square, scanned so a board
// change moves the target with it.
function pickTarget(match) {
  const home = homeCountriesOf(match, "blue") || new Set();
  for (const site of match.sites) {
    if (!site || !DESTROYABLE.has(String(site.kind))) continue;
    const country = site.country_id === undefined || site.country_id === null ? null : Number(site.country_id);
    if (country === null || home.has(country)) continue;
    const aim = nukeTarget(match, "blue", { x: site.x, y: site.y });
    if (aim.error) continue;
    return { at: aim.cell, site };
  }
  return null;
}

function piece(id, side, x, y, strength = 100) {
  return { id, side, kind: "tank", domain: "land", x, y, path: [], pace: 1, strength, fighting: null, shots: 0 };
}

function inside(at, other, dist2) {
  return inDisc(at, other, dist2);
}

export async function run(ctx) {
  assertShippedNukesArmed();
  const radius = killRadius();
  must(Number.isInteger(radius) && radius >= 1, "config nukes.killRadius must be an integer >= 1");

  let payload;
  try {
    payload = boardPayload();
    must(Boolean(payload && Array.isArray(payload.cells)), "the board has no terrain grid");
  } catch {
    ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
  }
  eq("the manual's count is stored", Number(rules().nukes.killRadius), 3);

  const restore = withNukes(true);
  try {
    // ---- (seam) PB-391: the kill disc follows the port's cylinder in X --------------------------
    // PB-537: the disc reaches two tiles, so a strike at x=2 keeps x=0 (2 cells the short way, d^2 4)
    // and loses x=319 (3 cells, d^2 9) and x=316 (6). board.mjs header: "Cell grid. X wraps, Y does
    // not." Without the wrap the seam would be 317 cells wide and neither arm below would be true.
    {
      const match = fixture();
      match.pieces = [
        piece("seam-in", "red", 0, 60), piece("seam-edge", "red", 319, 60),
        piece("seam-out", "red", 316, 60),
      ];
      match.sites.push(
        { id: 99101, name: "Seam city", x: 0, y: 61, kind: "city", country_id: 1, owner: "red" },
        { id: 99102, name: "Past the seam", x: 319, y: 61, kind: "city", country_id: 1, owner: "red" },
      );
      const strike = nukeStrike(match, "blue", { x: 2, y: 60 });
      must(!strike.error, "(seam) the seam strike was refused: " + strike.error);
      must(!match.pieces.some((unit) => unit.id === "seam-in"),
        "(seam) a unit 2 cells across the seam survived the nuke");
      must(match.pieces.some((unit) => unit.id === "seam-edge"),
        "(seam) a unit 3 cells across the seam was destroyed (d^2 = 9 is outside the disc)");
      must(match.pieces.some((unit) => unit.id === "seam-out"),
        "(seam) a unit 6 cells across the seam was destroyed");
      const doomed = strike.sites.map((site) => String(site.id));
      must(doomed.includes("99101"),
        "(seam) a city 2 cells across the seam survived the nuke: " + JSON.stringify(doomed));
      must(!doomed.includes("99102"),
        "(seam) a city 3 cells across the seam was destroyed: " + JSON.stringify(doomed));
    }

    // ---- (a-blast): one launch levels the sites in the square and burns their ground ----------
    {
      const match = fixture();
      const target = pickTarget(match);
      must(Boolean(target), "no legal aim on a destroyable site was found on this board");
      const at = target.at;
      const dist2 = blastDist2();
      const doomedBefore = match.sites
        .filter((site) => DESTROYABLE.has(String(site.kind)) && inside(at, site, dist2))
        .map((site) => String(site.id));
      must(doomedBefore.length > 0, "the chosen aim catches no destroyable site");

      // Controls: a base and a unit one cell past the disc's edge (d^2 9), both survive.
      const outsideBase = { id: 99001, name: "Outside base", x: at.x + 3, y: at.y, kind: "base", country_id: 1, owner: "red" };
      match.sites.push(outsideBase);
      match.pieces = [
        piece("in-red", "red", at.x, at.y),
        piece("in-blue", "blue", at.x + 1, at.y),
        piece("out-red", "red", at.x + 3, at.y),
      ];
      const sitesBefore = match.sites.length;
      const ownerBefore = new Map(match.sites.map((site) => [String(site.id), site.owner]));
      const cashBefore = match.sides.blue.cash;
      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("(a-blast) the launch was refused: " + result.error);
      must(cashBefore > match.sides.blue.cash, "(a-blast) the launch was not charged");

      const event = (result.events || []).find((entry) => entry.type === "nuke");
      must(Boolean(event), "(a-blast) the launch emitted no nuke event");
      const levelled = event.sites.map((site) => String(site.id)).sort();
      eq("(a-blast) exactly the destroyable sites in the disc were levelled", levelled, [...doomedBefore].sort());
      must(event.sites.every((site) => DESTROYABLE.has(String(site.kind))),
        "(a-blast) a site outside the manual's list was levelled: " + JSON.stringify(event.sites.map((s) => s.kind)));
      must(event.sites.every((site) => inside(at, site, dist2)),
        "(a-blast) a site outside the disc was levelled: " + JSON.stringify(event.sites));
      // PB-546: the exe clears the record's type byte and keeps the slot (decompiled.c 12056-12057),
      // so the board KEEPS every row. What changes is the subtype: a levelled site reads type 0
      // through siteTypeOf (the reader the purse, readiness and paint already use) and pays nothing.
      // PB-568 (PM 13148): that same zeroed byte carries the OWNER in bits 7:6 (decompiled.c 2693),
      // so the levelled row is also OWNERLESS - the owner-kept shape this arm used to pin was the
      // deviation the ruling removed.
      eq("(a-blast) the board kept every row; the levelled ones read type 0",
        match.sites.length, sitesBefore);
      for (const id of doomedBefore) {
        const site = match.sites.find((row) => String(row.id) === String(id));
        must(Boolean(site), "(a-blast) a levelled row left the board: " + id);
        eq("(a-blast) the levelled row's type is the exe's cleared byte", siteTypeOf(site), 0);
        eq("(a-blast) the levelled row's owner is null (PB-568)", site.owner, null);
      }
      must(match.sites.some((site) => String(site.id) === "99001"), "(a-blast) a base outside the square was levelled");

      for (const site of event.sites) {
        must((match.wasteland || []).includes(site.x + "," + site.y),
          "(a-blast) a levelled site's cell was not turned to wasteland: " + site.x + "," + site.y);
      }
      // The disc's own count, computed from the board: 21 cells at most, minus the water it covers.
      let landInDisc = 0;
      const span = discSpan(dist2);
      for (let dy = -span; dy <= span; dy += 1) {
        for (let dx = -span; dx <= span; dx += 1) {
          if (dx * dx + dy * dy >= dist2) continue;
          const x = ((at.x + dx) % 320 + 320) % 320;
          const terrain = terrainAt(payload.cells, x, at.y + dy);
          if (terrain && !WATER.has(terrain)) landInDisc += 1;
        }
      }
      eq("(a-blast) the blast painted exactly the disc's land cells", event.wasteland.length, landInDisc);
      for (const key of event.wasteland) {
        const [x, y] = key.split(",").map(Number);
        const terrain = terrainAt(payload.cells, x, y);
        must(terrain && !WATER.has(terrain), "(a-blast) a water cell was painted: " + key + " " + terrain);
        must(inside(at, { x, y }, dist2), "(a-blast) a cell outside the disc was painted: " + key);
      }

      eq("(a-blast) both sides' units inside the disc died, the one outside lived",
        match.pieces.map((p) => p.id), ["out-red"]);

      // Membership and the burned ground survive the room's own writer/reader pair. PB-546: the
      // levelled rows are RESTORED as rows - packed, saved and unpacked - and arrive still cleared.
      const back = unpackMatch(JSON.parse(JSON.stringify(packMatch(match))));
      const backById = new Map(back.sites.map((site) => [String(site.id), site]));
      eq("(a-blast) every levelled row comes back on reload",
        [...doomedBefore].filter((id) => !backById.has(id)), []);
      for (const id of doomedBefore) {
        eq("(a-blast) a reloaded levelled row still reads the cleared type", siteTypeOf(backById.get(id)), 0);
        eq("(a-blast) a reloaded levelled row is still ownerless (PB-568)", backById.get(id).owner, null);
      }
      eq("(a-blast) the burned ground survives the reload", back.wasteland, match.wasteland);
      const seat = forSeat(back, "blue");
      eq("(a-blast) the seat view carries the burned ground", seat.wasteland, match.wasteland);
    }

    // ---- (b-attrition): a burned cell is wasteland, and wasteland can destroy ------------------
    {
      const match = fixture();
      const target = pickTarget(match);
      const launched = useTool(match, "blue", "nuke", target.at);
      if (launched.error) fail("(b-attrition) the launch was refused: " + launched.error);
      const event = launched.events.find((entry) => entry.type === "nuke");
      const key = event.wasteland.find((entry) => {
        const [x, y] = entry.split(",").map(Number);
        return !match.pieces.some((p) => Number(p.x) === x && Number(p.y) === y);
      });
      must(Boolean(key), "(b-attrition) the blast painted no free cell");
      const [wx, wy] = key.split(",").map(Number);

      const plainCell = { x: target.at.x, y: Math.max(0, target.at.y - 40) };
      const lookup = wastelandTerrain(match);
      eq("(b-attrition) the burned cell reads wasteland", lookup({ x: wx, y: wy }, match), "wasteland");
      const plainName = lookup({ x: plainCell.x, y: plainCell.y }, match);
      must(plainName !== "wasteland", "(b-attrition) the control cell also reads wasteland");

      const combat = combatRules();
      const max = combat.maxStrength;
      const floor = combat.attritionFloor * max;
      const rate = Number(combat.attritionPerRound.wasteland);
      must(rate > 0, "config combat.attritionPerRound.wasteland is not positive");
      const wastelandRates = Object.entries(combat.attritionPerRound)
        .filter(([terrain]) => terrain !== "wasteland").map(([, value]) => Number(value));
      must(rate >= Math.max(...wastelandRates),
        "(b-attrition) wasteland is not the most severe terrain rate: " + rate + " vs " + Math.max(...wastelandRates));

      // A unit standing just above the floor drops THROUGH it (the 20% floor is every other
      // terrain's, not wasteland's), and a unit already under the rate is destroyed outright. A unit
      // on the control terrain takes nothing at all (plain has no attrition key).
      const through = piece("through", "red", wx, wy, floor + rate / 2);
      const doomed = piece("doomed", "red", wx, wy, rate / 2);
      const safe = piece("safe", "red", plainCell.x, plainCell.y, max);
      match.pieces = [through, doomed, safe];
      const burned = attritionStep(match, lookup);
      const hit = burned.find((entry) => entry.pieceId === "through" && entry.type === "attrition");
      must(Boolean(hit), "(b-attrition) the wasteland unit took no attrition");
      eq("(b-attrition) the terrain on the event is wasteland", hit.terrain, "wasteland");
      must(hit.strength < floor, "(b-attrition) wasteland did not pass the 20% floor: " + hit.strength);
      must(burned.some((entry) => entry.type === "destroyed" && entry.pieceId === "doomed"),
        "(b-attrition) the wasteland unit was not destroyed at zero");
      must(!burned.some((entry) => entry.pieceId === "safe"),
        "(b-attrition) the control unit took attrition on " + plainName);
    }

    // ---- (c-switch): every launch moves cities, by the named count rule, the right way ---------
    {
      const restoreCounts = withNukes(true, {
        switchChance: 100, switchPerCity: 500, switchPerLoss: 1, firstStrikePenalty: 2,
      });
      try {
        const match = fixture();
        const target = pickTarget(match);
        const countries = blastCountries(match, target.at, blastDist2(), []);
        must(countries.length > 0, "(c-switch) the chosen aim touched no country");
        // The census: six cities in an attacked country, alternating Blue-held (must go neutral) and
        // neutral (must go to Red), plus one Red-held control that must never move. Synthetic rows so
        // the count does not depend on how many of the real board's cities the blast caught.
        let synthetic = 99010;
        const made = [];
        for (let i = 0; i < 7; i += 1) {
          const site = {
            id: synthetic++, name: "Test city " + i, x: 10 + i, y: 10, kind: "city",
            country_id: countries[0], owner: i === 6 ? "red" : (i % 2 === 0 ? "blue" : null),
          };
          match.sites.push(site);
          made.push(site);
        }
        // One city in a country the blast does NOT cover (PB-384): the manual's rule is about the
        // world, so this row is eligible and must move once the rotation reaches it.
        const outsideCountry = [7, 6, 22, 15, 30].find((id) => !countries.includes(id));
        const outside = {
          id: synthetic++, name: "Test city outside", x: 30, y: 30, kind: "city",
          country_id: outsideCountry, owner: null,
        };
        match.sites.push(outside);
        // One enemy unit inside the square dies (a friendly loss is zero here: no Blue unit in it).
        match.pieces = [piece("in-red", "red", target.at.x, target.at.y)];
        // PB-384: the eligible set is worldwide, so the count rule can ask for more cities than
        // exist. The arm's claim is then "as many as the rule asked for, or every eligible city".
        const result = useTool(match, "blue", "nuke", target.at);
        if (result.error) fail("(c-switch) the launch was refused: " + result.error);
        const event = result.events.find((entry) => entry.type === "nuke_switch");
        must(Boolean(event), "(c-switch) the launch emitted no nuke_switch event");
        // PB-384 review (frodo 10989): the eligible count is read off the board the switch actually
        // saw - AFTER the blast - with the neutral rows the switch itself pushed to the enemy added
        // back (they were eligible by construction). Counting before the launch was equal only
        // because this fixture's target square happens to hold no city.
        // PB-546: the pool keeps its pre-card `kind` read and only excludes the cleared type - a
        // levelled row keeps `kind: "city"` but is no longer eligible.
        const eligibleCount = match.sites.filter((site) => String(site.kind) === "city" && site.type !== 0
          && site.country_id !== null && site.country_id !== undefined
          && (site.owner === "blue" || site.owner === null || site.owner === undefined)).length
          + event.switched.filter((row) => row.from === null).length;
        const cities = result.events.find((entry) => entry.type === "nuke").sites
          .filter((site) => String(site.kind) === "city").length;
        const losses = result.events.filter((entry) => entry.type === "destroyed" && entry.side === "blue").length;
        eq("(c-switch) the count is the named rule: random + per city + per loss + first strike",
          event.wanted, 1 + 500 * cities + losses + 2);
        eq("(c-switch) the launch is the first side to fire", event.first, true);
        eq("(c-switch) it moved as many cities as the rule asked for", event.switched.length,
          Math.min(event.wanted, eligibleCount));
        for (const row of event.switched) {
          eq("(c-switch) a city goes one of the manual's two ways",
            [row.from, row.to], row.from === "blue" ? ["blue", null] : [null, "red"]);
          must(row.from !== "red", "(c-switch) a city the enemy already held was switched: " + JSON.stringify(row));
          must(!made.some((site) => site.id === 99016 && String(site.id) === String(row.id)),
            "(c-switch) the Red-held control city moved: " + JSON.stringify(row));
          const site = match.sites.find((entry) => String(entry.id) === String(row.id));
          eq("(c-switch) the site row moved with the event", site.owner, row.to);
          if (row.to === "red") {
            eq("(c-switch) a city given to the enemy is force-captured provenance",
              siteProvenance(match, site), SITE_TAKEN_BY_FORCE);
          }
        }
        // PB-384 closes the named gap that stood here: the eligible set is the world, so a city in
        // an untouched country is eligible and the exhaustive rotation above reaches it.
        const movedOutside = event.switched.filter((row) => !countries.includes(Number(row.country)));
        must(movedOutside.length > 0,
          "(c-switch) no city outside the blast countries moved: " + JSON.stringify(event.switched));
        must(event.switched.some((row) => String(row.id) === String(outside.id)),
          "(c-switch) the seeded city in an untouched country did not move: " + JSON.stringify(event.switched));
      } finally {
        restoreCounts();
      }
    }

    // ---- (a-blast) the page paints the burned ground -------------------------------------------
    {
      const board = {
        width: 320,
        height: 136,
        terrain: TERRAIN.slice(),
        cells: new Array(320 * 136).fill(TERRAIN.indexOf("plain")),
      };
      const wastelandId = TERRAIN.indexOf("wasteland");
      const burned = ["10,10", "11,10", "320,10"];
      const ground = eraGround(board, { wasteland: burned });
      eq("(a-blast) the painter burned the room's cells", ground.eraScorched, 3);
      for (const key of burned) {
        const [x, y] = key.split(",").map(Number);
        const at = y * 320 + ((x % 320) + 320) % 320;
        eq("(a-blast) cell " + key + " paints as wasteland", ground.cells[at], wastelandId);
      }
      const untouched = eraGround(board, { wasteland: [] });
      eq("(a-blast) a room with no strike paints no burned cell", untouched.eraScorched, undefined);
      // A different room's list is a different overlay, not the cached one.
      const other = eraGround(board, { wasteland: ["12,10"] });
      eq("(a-blast) the overlay follows the room's own list", other.eraScorched, 1);
    }
    console.log(
      "pb376: one 1986 launch levelled the square's sites and burned their ground (view + overlay too), " +
        "a burned cell passed the 20% floor and destroyed a unit, and cities moved by the named count rule"
    );
  } finally {
    restore();
  }
}
