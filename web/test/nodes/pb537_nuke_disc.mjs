// PB-537 R1a node: the nuke's kill zone is the exe's DISC, not the 7x7 square.
//
// The ruling (PM 12783 R1a) is a decode, not a preference. FUN_1eb5_0eae walks a fixed +-2 box around
// the aim and keeps each cell whose FUN_188b_0216(cell, aim) < 8 (decompiled.c 12044-12053). 8 is a
// SQUARED, wrapped tile distance, so the zone is 21 cells: every cell within two tiles on an axis,
// plus the (1,2)/(2,1) cells, and NOT the four (2,2) corners the old square admitted. Pieces, sites
// and wasteland all read that one predicate, and the manual's p.30 "within three spaces" keeps its
// own number (killRadius 3) for the sentences.
//
// What breaks if this node is removed: the port goes back to a 7x7 CHEBYSHEV square (49 cells, and a
// unit standing at the diagonal corner dies), a site arm keeps its own copy of the shape and drifts
// from the piece arm, the X seam stops wrapping in the disc, or wasteland paints the corners the
// blast did not cover.
//
// The unit kill has NO terrain filter on purpose: the manual (p.13) tells the player to keep friendly
// troops away from ground zero, so a unit in the disc dies whatever it stands on. The terrain filter
// is a separate, UNVERIFIED question (PB-547).
//
// Mutants that must red this file: web/test/mutants/pb537_nuke_disc_mutants.py
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { priceOf, resetRules, rules } from "../../server/rules.mjs";
import { useTool } from "../../server/late.mjs";
import {
  NUKE_RADIUS_UNKNOWN, blastDist2, cellCountry, homeCountriesOf, killRadius, nukeStrike, nukeTarget,
  shieldedCapital, wastelandCells,
} from "../../server/nukestrike.mjs";
import { blastHits, blastRadius, discCells, discSpan, inDisc, inSquare } from "../../server/blast.mjs";
import { distanceSquared } from "../../server/worldgen.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb537_nuke_disc";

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

function withNukes(on, patch = {}) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: on };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete custom.nukes[key];
    else custom.nukes[key] = value;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "pb537-"));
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

// A legal aim: land, in a country, outside Blue's home country and outside every capital shield.
// The disc's 21 cells mean the old "45 land cells" floor is now a 21-cell ceiling, so the scan asks
// for a target that can paint at least 18 of them - the corner cells a coastline eats are not the
// point of the arms below.
function pickTarget(match, payload) {
  const home = homeCountriesOf(match, "blue") || new Set();
  const dist2 = blastDist2();
  for (let y = 3; y < 133; y += 1) {
    for (let x = 3; x < 317; x += 1) {
      const t = terrainAt(payload.cells, x, y);
      if (!t || WATER.has(t)) continue;
      if (shieldedCapital(match, { x, y })) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null) continue;
      if (home.has(here.country)) continue;
      if (wastelandCells(match, { x, y }, dist2).length < 18) continue;
      return { x, y, terrain: t, country: here.country };
    }
  }
  return null;
}

function piece(id, side, kind, x, y, strength = 100) {
  return { id, side, kind, x, y, domain: "land", path: [], pace: 1, strength };
}

// The 21 lattice offsets the exe's box-and-compare keeps, computed here from first principles: the
// node must not ask the module what its own answer is.
function expectedOffsets(dist2) {
  const span = Math.floor(Math.sqrt(dist2));
  const out = [];
  for (let dy = -span; dy <= span; dy += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      if (dx * dx + dy * dy < dist2) out.push(dx + "," + dy);
    }
  }
  return out.sort();
}

export async function run(ctx) {
  assertShippedNukesArmed();

  // ---- the config: a decoded threshold, and the manual's count kept apart ----------------------
  eq("the decoded threshold is stored", Number(rules().nukes.blastDist2), 8);
  eq("blastDist2 reads config, not a literal", blastDist2(), Number(rules().nukes.blastDist2));
  must(/DECODED/.test(String(rules().nukes.blastDist2Source)),
    "config nukes.blastDist2Source must claim what it is");
  must(/12053/.test(String(rules().nukes.blastDist2Source)),
    "config nukes.blastDist2Source must name the compare's line (decompiled.c 12053)");
  must(/FUN_188b_0216/.test(String(rules().nukes.blastDist2Source)),
    "config nukes.blastDist2Source must name the distance function it is squared against");
  // The manual's count is still stored, and it is NOT the geometry: the two keys have different
  // jobs, and a future edit that points the shape back at killRadius reds the arm below.
  eq("the manual's count is still stored", Number(rules().nukes.killRadius), 3);
  eq("killRadius is 3 while the shape threshold is 8", [killRadius(), blastDist2()], [3, 8]);
  must(!String(rules().nukes.killRadiusSource || "").includes("CHEBYSHEV distance (a square)"),
    "killRadiusSource still describes the retired 7x7 square as the rule");

  // ---- the satellite keeps its own square ------------------------------------------------------
  // blast.radius 6 and blastHits' default shape are untouched by this card: a square for the killer
  // satellite, a disc for the nuke, one primitive with two shapes.
  eq("the satellite blast keeps its 6", blastRadius(), 6);
  const square = blastHits([piece("corner", "red", "sat", 106, 106)], { x: 100, y: 100 },
    { radius: 6, kinds: ["sat"] });
  must(square.ok && square.killed.length === 1 && square.shape === "square",
    "the satellite's blast stopped reading as a square");
  must(inSquare({ x: 100, y: 100 }, { x: 106, y: 106 }, 6), "inSquare lost its corner");

  const restore = withNukes(true);
  try {
    let payload;
    try {
      payload = boardPayload();
      must(Boolean(payload && payload.cells), "the board has no terrain grid");
    } catch {
      ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
    }

    // ---- the shape, at the exact anchor --------------------------------------------------------
    // The exe's own numbers, on the metric: the bounding box is +-2 (discSpan(8)), the disc has 21
    // cells (discCells(8)), and the strict compare is the boundary - (2,2) is d^2 = 8 and is OUT.
    {
      eq("the exe's box is +-2", discSpan(8), 2);
      eq("the disc is 21 cells", discCells(8), 21);
      eq("the offset set is the decoder's", expectedOffsets(8),
        ["-1,-1", "-1,-2", "-1,0", "-1,1", "-1,2", "-2,-1", "-2,0", "-2,1",
          "0,-1", "0,-2", "0,0", "0,1", "0,2",
          "1,-1", "1,-2", "1,0", "1,1", "1,2", "2,-1", "2,0", "2,1"]);
      const origin = { x: 100, y: 100 };
      for (const key of expectedOffsets(8)) {
        const [dx, dy] = key.split(",").map(Number);
        must(inDisc(origin, { x: 100 + dx, y: 100 + dy }, 8), "the disc dropped " + key);
      }
      // The four corners are the difference between the old square and the decoded disc.
      for (const [dx, dy] of [[2, 2], [-2, 2], [2, -2], [-2, -2]]) {
        must(!inDisc(origin, { x: 100 + dx, y: 100 + dy }, 8),
          "the disc admits the (" + dx + "," + dy + ") corner: d^2 = 8 is not < 8");
        must(inSquare(origin, { x: 100 + dx, y: 100 + dy }, 3),
          "inSquare no longer holds the corner, so this arm proves nothing");
        eq("the metric agrees the corner is exactly 8", distanceSquared(origin, { x: 100 + dx, y: 100 + dy }), 8);
      }
      // One past the box, and the seam: X wraps, Y does not.
      must(!inDisc(origin, { x: 103, y: 100 }, 8), "d^2 = 9 is inside the disc");
      must(!inDisc({ x: 2, y: 60 }, { x: 315, y: 60 }, 8), "the seam read 7 cells as inside");
      must(inDisc({ x: 2, y: 60 }, { x: 0, y: 60 }, 8), "x=0 is 2 cells across the seam and must be inside");
      must(inDisc({ x: 0, y: 60 }, { x: 318, y: 60 }, 8), "x=318 is 2 cells across the seam and must be inside");
      must(!inDisc({ x: 2, y: 2 }, { x: 2, y: 136 }, 8), "Y is not a cylinder: y=2 vs 136 is out");
    }

    // ---- the pieces: a disc, both sides, no terrain filter -------------------------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      must(Boolean(target), "no legal aim with a 21-cell land disc could be found on this board");
      const at = { x: target.x, y: target.y };
      match.pieces = [
        piece("aim", "red", "tank", at.x, at.y),
        piece("edge-x", "red", "tank", at.x + 2, at.y),          // d^2 4
        piece("pair", "red", "infantry", at.x + 1, at.y + 2),    // d^2 5
        piece("own", "blue", "tank", at.x - 2, at.y - 1),        // d^2 5, the firer's own side
        piece("corner", "red", "tank", at.x + 2, at.y + 2),      // d^2 8 - the old square killed it
        piece("corner-w", "red", "submarine", at.x - 2, at.y + 2), // d^2 8
        piece("past", "red", "tank", at.x + 3, at.y),            // d^2 9
        piece("far", "red", "tank", at.x + 12, at.y),
      ];
      const hits = blastHits(match.pieces, at, { shape: "disc", dist2: blastDist2() });
      must(hits.ok, "the disc blast refused a legal cell: " + hits.error);
      eq("the disc kills the pairs and spares every d^2 >= 8", hits.killed.map((p) => p.id).sort(),
        ["aim", "edge-x", "own", "pair"]);
      // A unit standing on water dies too: the manual's kill list is units, and p.13 asks the player
      // to keep friendly troops away from ground zero - no terrain filter rides this arm (PB-547).
      const wet = match.pieces.find((p) => p.id === "edge-x");
      wet.x = at.x + 2;
      wet.y = at.y;
      const again = blastHits([wet], at, { shape: "disc", dist2: blastDist2() });
      eq("a unit in the disc dies whatever it stands on", again.killed.map((p) => p.id), ["edge-x"]);

      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("a legal launch was refused: " + result.error);
      const event = (result.events || []).find((e) => e.type === "nuke");
      eq("the launch event names both thresholds", [event.radius, event.blastDist2], [3, 8]);
      must(!/(square)/i.test(String(event.note)), "the launch line still calls the zone a square: " + event.note);
      must(new RegExp("21 cells").test(String(event.note)), "the launch line does not print the 21-cell disc: " + event.note);
      eq("the board lost exactly the disc's units",
        match.pieces.map((p) => p.id).sort(), ["corner", "corner-w", "far", "past"]);
    }

    // ---- the sites: the SAME predicate, and the standing kinds ---------------------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      const at = { x: target.x, y: target.y };
      const synth = (id, kind, dx, dy) => {
        match.sites.push({ id, kind, x: at.x + dx, y: at.y + dy, owner: "red", country_id: 22, name: kind + "-" + id });
        return { id, dx, dy };
      };
      const city = synth(9001, "city", 1, 1);       // d^2 2
      const base = synth(9002, "base", -2, 0);      // d^2 4
      const oil = synth(9003, "oilfield", 0, 2);    // d^2 4
      const cornerCity = synth(9007, "city", 2, 2); // d^2 8 - survives now, died in the 7x7
      const capital = synth(9004, "capital", 1, 0);
      const dock = synth(9005, "docks", 0, 1);
      const outside = synth(9006, "city", 30, 30);
      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("the launch was refused: " + result.error);
      const ids = new Set(match.sites.map((site) => site.id));
      const rowOf = (id) => match.sites.find((site) => site.id === id);
      // PB-546: the exe clears the type byte and KEEPS the slot (decompiled.c 12056-12057), so a
      // levelled site is still a row - it is a row that reads subtype 0.
      for (const [label, site] of [["city", city], ["base", base], ["oil field", oil]]) {
        must(ids.has(site.id), "the " + label + " inside the disc lost its row (PB-546 keeps it)");
        eq("the " + label + " inside the disc reads the cleared type", siteTypeOf(rowOf(site.id)), 0);
      }
      must(ids.has(cornerCity.id), "a city on a (2,2) corner was levelled: d^2 = 8 is outside the disc");
      must(ids.has(capital.id), "a capital inside the disc lost its row");
      must(rowOf(capital.id).type === undefined, "a capital inside the disc had its type cleared (the exemption is held until PB-547)");
      must(ids.has(dock.id), "a dock inside the disc lost its row");
      must(rowOf(dock.id).type === undefined, "a dock inside the disc had its type cleared (the exemption is held until PB-547)");
      must(ids.has(outside.id), "a site outside the disc was levelled");
    }

    // ---- the wasteland: the disc's land cells, and no corner -----------------------------------
    {
      const { match } = fixture();
      const target = pickTarget(match, payload);
      const at = { x: target.x, y: target.y };
      const before = new Set(match.wasteland || []);
      const strike = nukeStrike(match, "blue", at);
      must(!strike.error, "the direct strike was refused: " + strike.error);
      const want = [];
      for (const key of expectedOffsets(8)) {
        const [dx, dy] = key.split(",").map(Number);
        const x = ((at.x + dx) % 320 + 320) % 320;
        const y = at.y + dy;
        const t = terrainAt(payload.cells, x, y);
        if (!t || WATER.has(t)) continue;
        const name = x + "," + y;
        if (!before.has(name)) want.push(name);
      }
      eq("the paint is exactly the disc's land cells", strike.wasteland, [...new Set(want)].sort());
      eq("the paint equals the module's own list", strike.wasteland, wastelandCells(match, at, blastDist2()).filter((key) => !before.has(key)));
      // The corner is the whole point: a 7x7 paint puts it in.
      const cornerKey = ((at.x + 2) % 320) + "," + (at.y + 2);
      must(!(match.wasteland || []).includes(cornerKey), "the (2,2) corner was painted as wasteland: " + cornerKey);
      must((match.wasteland || []).length <= 21, "the paint covers more than the disc's 21 cells");
    }

    // ---- a config that lost the shape refuses instead of falling back -------------------------
    {
      // Chosen BEFORE the key is removed: with no threshold the target scan cannot measure a disc.
      const legal = pickTarget(fixture().match, payload);
      must(Boolean(legal), "no legal aim for the missing-threshold arm");
      const restoreGone = withNukes(true, { blastDist2: null });
      try {
        eq("a missing shape threshold answers null", blastDist2(), null);
        const { match } = fixture();
        const cash = match.sides.blue.cash;
        const refused = useTool(match, "blue", "nuke", { x: legal.x, y: legal.y });
        eq("a missing shape threshold refuses the launch", refused.error, NUKE_RADIUS_UNKNOWN);
        eq("the refusal costs nothing", match.sides.blue.cash, cash);
        eq("a direct strike refuses too", nukeStrike(match, "blue", { x: legal.x, y: legal.y }).error, NUKE_RADIUS_UNKNOWN);
        eq("the aim refuses before the charge", nukeTarget(match, "blue", { x: legal.x, y: legal.y }).error, NUKE_RADIUS_UNKNOWN);
        must(priceOf("nuke") > 0, "the nuke has no price configured");
      } finally {
        restoreGone();
      }
    }

    // ---- the shape follows config, not the manual's 3 ------------------------------------------
    // A hardcoded 8 is invisible while config says 8: move the threshold to 10 (which admits d^2 9
    // at (3,0) and refuses d^2 10 at (3,1)) and the blast must move with it.
    {
      const restoreOverlay = withNukes(true, { blastDist2: 10 });
      try {
        eq("the shape follows config", blastDist2(), 10);
        const { match } = fixture();
        const target = pickTarget(match, payload);
        const at = { x: target.x, y: target.y };
        match.pieces = [
          piece("d9", "red", "tank", at.x + 3, at.y),
          piece("d10", "red", "tank", at.x + 3, at.y + 1),
        ];
        const hits = blastHits(match.pieces, at, { shape: "disc", dist2: blastDist2() });
        eq("d^2 9 dies and d^2 10 lives at threshold 10", hits.killed.map((p) => p.id), ["d9"]);
        const event = useTool(match, "blue", "nuke", at);
        if (event.error) fail("the overlay launch was refused: " + event.error);
        eq("the strike reports the config's own threshold", (event.events || []).find((e) => e.type === "nuke").blastDist2, 10);
        must(/\b29 cells\b/.test(String((event.events || []).find((e) => e.type === "nuke").note)),
          "the launch line does not count the config's disc");
      } finally {
        restoreOverlay();
      }
    }

    console.log("pb537: the nuke's kill zone is the decoded disc (d^2 < 8, 21 cells) for pieces, sites and wasteland, with the seam wrapped and the corners outside");
  } finally {
    restore();
  }
}
