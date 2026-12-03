// Node test: PB-503 - the concealed board's NAMES and its MAP.
//
// The card (PM 12374 s2, frodo 12368) has two halves and one parity rule:
//   * names: the exe names a site by its ID (token 0x02e + id) from the 64-entry table at DS:0x4400
//     / file 0x36CB0. ids 64..83, the oil fields, are NOT in that table; the exe prints "An oilfield
//     in <country>" (token 0x02d) and no ordinal, so no "City N" / "Oil N" / site_NN may reach any
//     surface. The fixture is the exe's own byte range, hash-pinned - world.json agrees 64/64 but it
//     is a COPY downstream of tools/extract_all.py, never the source.
//   * map: the 9999 grid is built from the room's generated sites on the archive's bare terrain
//     (baseCells / world.baseRuns), not from the classic board's 407 painted city cells - the ~80
//     grey squares at real-world spots were the bundled city layer, at cells that are not this
//     launch's sites. The marker is the exe's neutral grey and is drawn only at sites the seat KNOWS
//     (PB-502 h), so a seat at r0 sees its own capital and nothing else.
//
// Arms (a)-(f); each failure names its own letter:
//   (a) the 9999 board is generateWorld(room seed): match.sites == the generator's rows exactly,
//       same seed -> same board, a different seed -> a different board; the payload's baseCells
//       carry NO site ink while the classic grid still carries its 407 cities + 2 capitals.
//   (b) ids 0..63 take the exe's table name, and the shipped table equals the hash-pinned bytes
//       0x36CB0..0x36EE9 of CHQ_unpacked.EXE (64/64, "Orland" kept).
//   (c) ids 64..83 carry only the exe's oil-field sentence - no digits, no "City N"/"Oil N"/
//       site_NN - on the site record, the seat payload and placement's siteLabel.
//   (d) markers are painted only at sites the seat knows: one at r0 (its capital), two once a
//       neutral is swept into knowledge, in the measured inks (grey 85,85,85 / blue 00,00,aa).
//   (e) parity: the cells the painter marks == the payload's own site cells, exact; a spectator's
//       payload is the generator's 84 rows, cell for cell.
//   (f) control: 1942/1986/2023 are untouched - eraGround hands the same classic grid back and the
//       concealed branch is off for them.
//
// Mutant battery: web/test/mutants/pb503_sitenames_mutants.py (drop Washington, rename Orlando,
// re-add a bundled city cell).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { boardPayload, matchSites, resolveDataRoot } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { siteLabel } from "../../server/placement.mjs";
import { forSeat } from "../../server/view.mjs";
import { generateWorld } from "../../server/worldgen.mjs";
import {
  EXE_BYTES,
  EXE_SHA256,
  NAME_COUNT,
  NAME_TABLE_END,
  NAME_TABLE_OFFSET,
  SITE_NAMES,
  siteNameOf,
} from "../../server/sitenames.mjs";
import { concealedRoom, eraGround, fitViewport, paintConcealedSites, SITE_MARKER_GREY } from "../../public/render.mjs";

export const name = "pb503_sitenames";

const CONCEALED = "9999";
const BLUE_BIT = 0x08;
const SEED = 424242;
const SITE_INK = new Set([1, 4, 5, 6, 15]);

function fail(message) {
  throw new Error("pb503: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail("(" + label + ") expected " + b + ", got " + a);
}

function boardOf() {
  const board = boardPayload();
  must("a", board && Array.isArray(board.cells), "the board payload carries no cells (OPENCHQ_DATA?)");
  must("a", Array.isArray(board.baseCells), "the board payload carries no baseCells (PB-503)");
  return board;
}

function concealedRoom_(board, seed) {
  const match = openMatch(CONCEALED, matchSites(CONCEALED), { seed, board });
  seedOwners(match);
  return match;
}

function cellKey(x, y) {
  return Number(x) + ":" + Number(y);
}

function fingerprint(sites) {
  return sites
    .map((site) => [site.id, site.name, site.x, site.y, site.type, site.owner, Number(site.known) || 0].join("|"))
    .join(";");
}

// The exe's table, read from the extract. The whole node is extract-gated: the fixture IS the byte
// range, so a host without it cannot grade arm (b) and says so instead of passing silently.
function exeNames(ctx) {
  const root = resolveDataRoot();
  const file = root ? path.join(root, "exe", "CHQ_unpacked.EXE") : "";
  if (!root || !file || !existsSync(file)) {
    return ctx.skip("no CHQ_unpacked.EXE on this host; the PB-503 name fixture cannot be read");
  }
  const bytes = readFileSync(file);
  eq("b", bytes.length, EXE_BYTES);
  eq("b", createHash("sha256").update(bytes).digest("hex"), EXE_SHA256);
  const range = bytes.subarray(NAME_TABLE_OFFSET, NAME_TABLE_END);
  const names = range.toString("latin1").split("\u0000");
  eq("b", names.length, NAME_COUNT);
  return names;
}

// A canvas stand-in: every fillRect is recorded with the ink that was live when it ran, so the
// painter's own output is what gets graded rather than a second copy of its arithmetic.
function paintRecorder() {
  const fills = [];
  const ctx = {
    fillStyle: "",
    fillRect(x, y, w, h) {
      fills.push({ ink: String(this.fillStyle), x: Number(x), y: Number(y), w: Number(w), h: Number(h) });
    },
  };
  return { ctx, fills };
}

function paintedCells(fills, view) {
  return fills.map((fill) => {
    const cell = {
      x: Math.floor((fill.x - view.left) / view.scale),
      y: Math.floor((fill.y - view.top) / view.scale),
    };
    return cellKey(cell.x, cell.y);
  }).sort();
}

export async function run(ctx) {
  const board = boardOf();

  // ---- (a) the board is generateWorld(room seed) ------------------------------------------------
  const match = concealedRoom_(board, SEED);
  const world = generateWorld(SEED, board);
  eq("a", fingerprint(match.sites), fingerprint(world.sites));
  eq("a", match.sites.length, 84);
  const again = concealedRoom_(board, SEED);
  eq("a", fingerprint(again.sites), fingerprint(match.sites));
  const other = concealedRoom_(board, SEED + 1);
  must("a", fingerprint(other.sites) !== fingerprint(match.sites), "a different seed rolled the same board");

  // The payload's bare grid: no site ink at all, and NOT the classic grid (which still has its own).
  const baseInk = board.baseCells.filter((cell) => SITE_INK.has(Number(cell))).length;
  eq("a", baseInk, 0);
  const classicCities = board.cells.filter((cell) => Number(cell) === 6).length;
  const classicCapitals = board.cells.filter((cell) => Number(cell) === 4).length;
  eq("a", [classicCities, classicCapitals], [407, 2]);
  must("a", board.baseCells !== board.cells, "baseCells and cells are the same array");

  // ---- (b) names 0..63 are the exe's table ------------------------------------------------------
  const exeTable = exeNames(ctx);
  eq("b", SITE_NAMES.slice(), exeTable);
  eq("b", SITE_NAMES.length, 64);
  eq("b", SITE_NAMES[2], "Orland"); // the exe's own spelling, not Orlando
  const generated = generateWorld(SEED, board);
  for (const site of generated.sites) {
    if (Number(site.id) >= 64) continue;
    eq("b", site.name, SITE_NAMES[Number(site.id)]);
    eq("b", siteNameOf(site.id), SITE_NAMES[Number(site.id)]);
  }
  // world.json agrees, but it is a copy: the arm above is the byte range, this only records it.
  const bundled = JSON.parse(readFileSync(fileURLToPath(new URL("../../data/world.json", import.meta.url)), "utf8"));
  eq("b", (bundled.sites || []).slice(0, 64).map((site) => site.name), SITE_NAMES.slice());

  // ---- (c) oil fields carry the exe's sentence and nothing numbered -----------------------------
  const oilSites = generated.sites.filter((site) => Number(site.id) >= 64);
  eq("c", oilSites.length, 20);
  for (const site of oilSites) {
    must("c", /^An oilfield( in .+)?$/.test(site.name), "id " + site.id + " is named " + JSON.stringify(site.name));
    must("c", !/\d/.test(site.name), "id " + site.id + " carries a number: " + JSON.stringify(site.name));
    must("c", !/site_|^City |^Oil /.test(site.name), "id " + site.id + " carries a placeholder: " + JSON.stringify(site.name));
  }
  must("c", oilSites.some((site) => site.name.startsWith("An oilfield in ")),
    "no generated oil field named its country at all - the derivation is dead, not just sparse");
  // The player-facing surfaces read the same string.
  const blue = forSeat(match, "blue");
  eq("c", blue.sites.length, 1); // its own capital only (PB-502 h)
  const owned = match.sites.find((site) => site.owner === "blue");
  eq("c", siteLabel(match, owned), String(owned.name));
  const oil = match.sites.find((site) => Number(site.id) >= 64);
  oil.known = Number(oil.known) | BLUE_BIT;
  const withOil = forSeat(match, "blue").sites.find((site) => Number(site.id) === Number(oil.id));
  must("c", Boolean(withOil), "a swept oil field did not reach the seat's site rows");
  eq("c", withOil.name, oil.name);
  eq("c", siteLabel(match, oil), oil.name);
  oil.known = 0;

  // ---- (d) markers only at sites the seat knows -------------------------------------------------
  const view = fitViewport(640, 272, board.width, board.height, 4);
  const at0 = paintRecorder();
  const drawn0 = paintConcealedSites(at0.ctx, blue.sites, view);
  eq("d", drawn0, 1);
  eq("d", paintedCells(at0.fills, view), [cellKey(owned.x, owned.y)]);
  // A capital paints in the theme's capital ink, not the neutral marker.
  must("d", at0.fills[0].ink === "#ffff55", "the capital marker ink is " + at0.fills[0].ink);

  const neutral = match.sites.find((site) => !site.owner && Number(site.id) < 64 && Number(site.id) !== Number(owned.id));
  neutral.known = Number(neutral.known) | BLUE_BIT;
  const swept = forSeat(match, "blue");
  eq("d", swept.sites.length, 2);
  const sweptPaint = paintRecorder();
  eq("d", paintConcealedSites(sweptPaint.ctx, swept.sites, view), 2);
  const neutralFill = sweptPaint.fills.find((fill) => fill.ink === SITE_MARKER_GREY);
  must("d", Boolean(neutralFill), "the swept neutral did not paint in the exe's grey (" + SITE_MARKER_GREY + ")");
  eq("d", paintedCells(sweptPaint.fills, view).sort(), [cellKey(owned.x, owned.y), cellKey(neutral.x, neutral.y)].sort());
  neutral.known = 0;

  // ---- (e) parity: painted cells == payload site cells, exact ------------------------------------
  const scored = forSeat(match, null); // a spectator/harness: no seat filter
  eq("e", scored.sites.length, 84);
  eq("e", scored.sites.map((site) => cellKey(site.x, site.y)).sort(), match.sites.map((site) => cellKey(site.x, site.y)).sort());
  const painted = paintRecorder();
  eq("e", paintConcealedSites(painted.ctx, scored.sites, view), 84);
  eq("e", [...new Set(paintedCells(painted.fills, view))].sort(), scored.sites.map((site) => cellKey(site.x, site.y)).sort());
  // And the grid the seat is painted from carries none of them - the cells come from the rows.
  const ground = eraGround(board, match);
  eq("e", ground.cells, board.baseCells);
  eq("e", ground.cells.filter((cell) => SITE_INK.has(Number(cell))).length, 0);
  must("e", concealedRoom(board, match), "the concealed branch did not arm for a 9999 room");

  // ---- (f) the file eras are untouched ----------------------------------------------------------
  // "Untouched" means the CLASSIC grid path, not object identity: eraGround already corrects the
  // 2023 capital set (PB-376) and must keep doing so. What (f) forbids is the concealed branch
  // leaking into a file era - baseCells swapped in, `concealed` set, or site ink invented.
  const classicCells = board.cells;
  const cityId = board.terrain.indexOf("city");
  const capitalId = board.terrain.indexOf("capital");
  for (const era of ["1942", "1986", "2023"]) {
    const room = { era };
    must("f", !concealedRoom(board, room), era + " armed the concealed branch");
    const ground = eraGround(board, room);
    must("f", !ground.concealed, era + " came back with the concealed flag set");
    must("f", ground.cells !== board.baseCells, era + " was painted from the concealed base grid");
    // Every cell that differs from the classic grid is a capital->city downgrade at a cell the
    // era's own capital set excludes, and nothing else moved.
    let downgrades = 0;
    let other = 0;
    for (let i = 0; i < ground.cells.length; i += 1) {
      if (ground.cells[i] === classicCells[i]) continue;
      if (classicCells[i] === capitalId && ground.cells[i] === cityId) downgrades += 1;
      else other += 1;
    }
    eq("f", other, 0);
    eq("f", downgrades, Number(ground.eraCorrected) || 0);
    must("f", downgrades <= 2, era + " moved " + downgrades + " capitals - more than the classic set holds");
  }
  must("f", !concealedRoom(board, null), "a room-less frame armed the concealed branch");
  must("f", eraGround(board, null) === board, "a room-less frame was repainted");
  // No classic-era room paints site cells from the concealed pass.
  const classic = openMatch("1942", matchSites("1942", board), { seed: SEED, board });
  must("f", classic.sites.length > 84, "the 1942 control board is not the classic one");
}
