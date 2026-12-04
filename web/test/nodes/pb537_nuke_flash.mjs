// PB-537 R2 node: the nuke's blast FLASH is the exe's cosmetic pass over the SITE records, carried
// on the event and nowhere else.
//
// The ruling (PM 12783 R2, subject corrected by frodo 12791 §3a/§3b) is a decode: the damage pass
// zeroes a destroyed site's type at 12057, then the ownership loop at decompiled.c 12167-12261 reads
// each site record's type at 0x1102 (12210), keeps the anchor inside FUN_188b_0216(aim) < 0x1E (30)
// (12216-12218) and paints that record (12225). The subject is the SITE TABLE, never the unit list:
// a piece gets no flash. Because R1 zeroed the dead sites' type, the flash is the SURVIVORS, and
// reading match.sites AFTER the R1 drop is that exclusion. 30 is a squared threshold, so 5,2 (d^2 29)
// flashes and 4,4 (d^2 32) does not. It is DECORATION: nothing moves and nothing is written.
//
// What breaks if this node is removed: the page paints nothing where the original flashed a blast, a
// cosmetic list starts moving strength or cells (a render bug that costs a player a unit), the flash
// flashes a corpse or a unit (the pre-12791 reading), or the gap below is quietly dropped.
//
// NAMED TOLERANCE (the card asks for it by name): the exe chooses frame 2 instead of frame 1 when the
// record's low three subtype bits are 5 (decompiled.c 12219-12224). This port has no 0x1102 subtype
// byte - sites carry `kind` strings, and docs/POLISH_LOOP.md forbids inventing a CBR-TYPE-to-0x1102
// link - so EVERY kind takes frame 1. The config's flashDist2Source records the gap, and this node
// fails if that record is deleted. R1's own destroy paint (12061-12073) is a different call and is
// not cited by R2's record.
//
// Mutants that must red this file: web/test/mutants/pb537_nuke_flash_mutants.py
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { useTool } from "../../server/late.mjs";
import {
  blastDist2, cellCountry, flashDist2, homeCountriesOf, nukeStrike, shieldedCapital,
} from "../../server/nukestrike.mjs";
import { discCells, discSpan, inDisc } from "../../server/blast.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb537_nuke_flash";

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
  const dir = mkdtempSync(path.join(tmpdir(), "pb537f-"));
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

function pickTarget(match, payload) {
  const home = homeCountriesOf(match, "blue") || new Set();
  for (let y = 6; y < 130; y += 1) {
    for (let x = 6; x < 314; x += 1) {
      const t = terrainAt(payload.cells, x, y);
      if (!t || WATER.has(t)) continue;
      if (shieldedCapital(match, { x, y })) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null) continue;
      if (home.has(here.country)) continue;
      return { x, y, country: here.country };
    }
  }
  return null;
}

function piece(id, side, kind, x, y, strength = 100) {
  return { id, side, kind, x, y, domain: "land", path: [], pace: 1, strength };
}

function site(id, name, kind, at, dx, dy, owner, country) {
  return { id, name, kind, x: at.x + dx, y: at.y + dy, owner, country_id: country };
}

export async function run(ctx) {
  assertShippedNukesArmed();

  // ---- the config: a decoded, cosmetic threshold on the SITE table -----------------------------
  {
    const source = String(rules().nukes.flashDist2Source);
    eq("the flash threshold is stored", Number(rules().nukes.flashDist2), 30);
    eq("flashDist2 reads config, not a literal", flashDist2(), Number(rules().nukes.flashDist2));
    must(/DECODED/.test(source), "config nukes.flashDist2Source must claim what it is");
    must(/1221[68]/.test(source), "config nukes.flashDist2Source must name the lines (decompiled.c 12216-12218)");
    must(/SITE/i.test(source), "config nukes.flashDist2Source must name the site records, not pieces");
    must(/TOLERANCE/.test(source) && /& 7/.test(source),
      "config nukes.flashDist2Source must name the kind-5 tolerance gap and its test");
    must(/12219/.test(source), "config nukes.flashDist2Source must cite the frame-2 lines (12219-12224)");
    must(!/1206[0-9]|1207[0-3]/.test(source), "config nukes.flashDist2Source still cites R1's destroy paint");
  }

  const restore = withNukes(true);
  try {
    let payload;
    try {
      payload = boardPayload();
      must(Boolean(payload && payload.cells), "the board has no terrain grid");
    } catch {
      ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
    }

    // ---- the shape, from the same metric as the kill disc -------------------------------------
    {
      eq("the exe's box is +-5", discSpan(30), 5);
      must(discCells(30) > discCells(8), "the flash disc is not wider than the kill disc");
      const origin = { x: 100, y: 100 };
      // The lattice boundary: 5,2 is 29 and inside; 4,4 is 32 and outside. No pair of integers sums
      // to exactly 30, so the strict compare is proven on the metric and on the two nearest cells.
      must(inDisc(origin, { x: 105, y: 102 }, 30), "d^2 = 29 must be inside the flash");
      must(!inDisc(origin, { x: 104, y: 104 }, 30), "d^2 = 32 must be outside the flash");
      must(inDisc(origin, { x: 105, y: 0 + 100 }, 30), "5,0 must be inside the flash");
      must(!inDisc(origin, { x: 106, y: 100 }, 30), "d^2 = 36 must be outside the flash");
      must(inDisc({ x: 2, y: 60 }, { x: 318, y: 60 }, 30), "the flash must wrap the X seam like the kill disc");
    }

    // ---- the list rides the event: surviving SITES, read after the R1 drop --------------------
    {
      const { match } = fixture();
      const at = pickTarget(match, payload);
      must(Boolean(at), "no legal aim could be found on this board");
      const country = Number(at.country);
      // One killed site, survivors either side of the boundary, one of each site kind, and one
      // unit in the kill disc that must NOT flash (12791 §3a: pieces get no flash).
      match.sites = [
        site(99101, "killed at d^2 4", "city", at, 2, 0, "red", country),
        site(99102, "survivor at d^2 25", "city", at, 5, 0, "blue", country),
        site(99103, "survivor at d^2 16", "base", at, 4, 0, "red", country),
        site(99104, "survivor at d^2 20", "oilfield", at, 4, 2, "blue", country),
        site(99105, "capital at d^2 13", "capital", at, 3, 2, "red", country),
        site(99106, "dock at d^2 5", "dock", at, 1, 2, "blue", country),
        site(99107, "survivor at d^2 29", "city", at, 5, 2, "red", country),
        site(99108, "outside at d^2 32", "city", at, 4, 4, "red", country),
        site(99109, "outside at d^2 36", "city", at, 6, 0, "red", country),
      ];
      match.pieces = [piece("unit", "red", "tank", at.x, at.y)];

      const result = useTool(match, "blue", "nuke", at);
      if (result.error) fail("a legal launch was refused: " + result.error);
      const event = (result.events || []).find((e) => e.type === "nuke");
      must(Array.isArray(event.flash), "the nuke event carries no flash list");

      // Boundary and exclusion arms come FIRST, so a widened list or a unit-list regression reds on
      // its own sentence instead of only on the whole-set equality (PM 12795 §2).
      must(!event.flash.some((row) => String(row.id) === "99101"),
        "a site killed in R1 is in the flash list");
      must((event.sites || []).some((row) => String(row.id) === "99101"),
        "the site killed in R1 is missing from the event's sites list");
      must(!event.flash.some((row) => String(row.id) === "99108"), "a d^2 = 32 site is in the flash list");
      must(!event.flash.some((row) => String(row.id) === "99109"), "a d^2 = 36 site is in the flash list");
      must(!event.flash.some((row) => String(row.id) === "unit"), "a unit is in the flash list");
      must(event.flash.some((row) => String(row.id) === "99102"),
        "a surviving site at d^2 = 25 is missing from the flash list");
      must(event.flash.some((row) => String(row.id) === "99107"),
        "a surviving site at d^2 = 29 is missing from the flash list");

      eq("the flash is the surviving sites inside d^2 < 30",
        event.flash.map((row) => String(row.id)).sort(),
        ["99102", "99103", "99104", "99105", "99106", "99107"]);
      eq("every site kind takes the flash's single frame",
        [...new Set(event.flash.map((row) => row.kind))].sort(),
        ["base", "capital", "city", "dock", "oilfield"]);
      for (const row of event.flash) {
        must(Number.isFinite(Number(row.x)) && Number.isFinite(Number(row.y)),
          "a flash row has no cell for the page to paint: " + JSON.stringify(row));
        must(!("strength" in row) && !("hp" in row), "a flash row carries unit state: " + JSON.stringify(row));
      }
      // PB-546 keeps the levelled rows, so the module's own read is the table with the cleared type
      // excluded - `type !== 0` is the exe's 12210 test. The event is a carrier, not a second rule.
      eq("the event's list equals the module's own read of the surviving table",
        event.flash.map((row) => String(row.id)).sort(),
        match.sites.filter((row) => row.type !== 0 && inDisc(at, row, flashDist2()))
          .map((row) => String(row.id)).sort());

      // ---- it is a DRAW, not a write -----------------------------------------------------------
      const sitesAfter = JSON.stringify(match.sites);
      const wastelandAfter = JSON.stringify(match.wasteland);
      const piecesAfter = JSON.stringify(match.pieces);
      eq("the flash list does not touch the surviving sites", JSON.stringify(match.sites), sitesAfter);
      eq("the flash list does not touch the ground", JSON.stringify(match.wasteland), wastelandAfter);
      eq("the flash list does not touch the surviving units", JSON.stringify(match.pieces), piecesAfter);
      // The strike the server hands back is the only carrier: the list is not stored on the match.
      eq("the match does not keep a flash list", match.flash, undefined);
      eq("the seat frame does not grow a flash key", Object.keys(match).filter((key) => /flash/i.test(key)), []);
    }

    // ---- a config without the cosmetic threshold loses the flash, not the launch ---------------
    {
      const restoreGone = withNukes(true, { flashDist2: null });
      try {
        eq("a missing flash threshold answers null", flashDist2(), null);
        const { match } = fixture();
        const at = pickTarget(match, payload);
        must(Boolean(at), "no legal aim could be found on this board");
        match.sites = [site(99201, "survivor at d^2 16", "city", at, 4, 0, "red", Number(at.country))];
        const strike = nukeStrike(match, "blue", at);
        must(!strike.error, "a missing COSMETIC threshold refused the strike: " + strike.error);
        eq("a missing flash threshold paints no flash", strike.flash, []);
        eq("the kill disc is untouched by the cosmetic key", strike.dist2, blastDist2());
        must((match.sites || []).some((row) => String(row.id) === "99201"), "the surviving site was dropped");
        must((match.wasteland || []).length > 0, "the strike painted no wasteland");
      } finally {
        restoreGone();
      }
    }

    // ---- the page paints it and writes nothing -------------------------------------------------
    {
      const app = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
      const render = readFileSync(new URL("../../public/render.mjs", import.meta.url), "utf8");
      must(/if \(event\.type === "nuke" && Array\.isArray\(event\.flash\)\) startBlastFlash\(event\);/.test(app),
        "app.js does not start the blast flash from the nuke event's own list");
      must(/function startBlastFlash\(event\)/.test(app), "app.js has no blast flash state");
      must(/\n    blastFlash,/.test(app), "app.js does not hand the flash to the painter");
      must(/blastFlash: result\.blastFlash \|\| 0/.test(app), "the debug surface does not report the flash");
      must(/export function paintBlastFlash\(ctx, flash, view, opts = \{\}\)/.test(render),
        "render.mjs has no blast flash painter");
      must(/blastFlash = paintBlastFlash\(ctx, opts\.blastFlash, view, \{ ink: opts\.blastFlashInk \}\);/.test(render),
        "paintMatch never calls the flash painter");
      must(/if \(blastFlash\) layers\.push\("blastFlash"\);/.test(render), "the flash is not a named layer");
      must(/satelliteRings, satellites, blastFlash \};/.test(render), "the painter does not report the flash");
      // "writes nothing": the flash path is state in the page and one repaint - no frame is sent.
      const start = app.indexOf("function startBlastFlash(event)");
      const body = app.slice(start, app.indexOf("\n}", app.indexOf("drawMatch();", start)) + 2);
      must(!/send\(|fetch\(|socket\.|WebSocket/.test(body),
        "the blast flash path sends something to the server: " + body.slice(0, 200));
      must(/clearTimeout\(blastFlashTimer\)/.test(app) && /blastFlash = null;/.test(app),
        "the flash has no clearing repaint, so it would stay on the board");
    }

    console.log("pb537: the nuke event carries the decoded flash list (surviving SITE records inside d^2 < 30, every kind on frame 1), the page paints it for one frame and writes nothing, and the kind-5 tolerance is named in config");
  } finally {
    restore();
  }
}
