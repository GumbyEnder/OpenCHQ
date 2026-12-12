// PB-502: the concealed era's board is GENERATED, not the asset list's 84 named sites.
//
// Measured on the original (PB-498(d), three launches of PB-496's DOSBox driver + one control):
// FUN_23aa_054c @ 23aa:054c builds it fresh every launch —
//   16808-16815  type by id: ids 0..0x3f are cities (4), 0x40..0x53 oil fields (5)
//   16818-16833  one random LAND tile per site, written to 0x1252, x -> 0xf5e+2i, y -> 0x1006+i;
//                a city re-draws while get_terrain_type() == 0xd
//   16871-16892  twelve passes: take the lowest-scored remaining city, set its subtype to 3, and
//                OR 0x18 on every site within 900 units (FUN_188b_0216) of it. The OR is what
//                keeps the next pass from picking a near neighbour (the pick tests `== 4`), and
//                16895's `& 7` wipes the mark again, so the rule is exactly: twelve centres, each
//                at least 900 squared units from every earlier one
//   16900-16923  blue draws a random city (0b18); red draws a random city more than 0x5db from
//                blue's, preferring a similar score, and gives up after 0x15 restarts. PB-504:
//                0x5db = 1499 is a SQUARED distance, about 38.7 tiles, not 1499 linear units -
//                see the DISTANCE note below.
//   PB-504 NOTES on 16900-16923, both read off the disassembly and neither one copied by the port:
//     - SCORE CHECK (<0x10, 16913-16917). Once a candidate is drawn the exe compares the two
//       capitals' scores and re-draws while the difference is under 0x10. The port has no
//       equivalent score function (see CENTRE ORDER), so the check is simply not implemented.
//     - MAP RESTART (0x15, 16927/16930). The bound always holds: after 0x40 draws the loop falls
//       through at 16921 and takes the last draw (uVar8 < 0x40 always, 17064-17079), so the
//       restart at 16930 is UNREACHABLE and the port carries the constant as documentation only
//       (game 12325 s2).
//   16895        `& 7` on all 84: neutral by construction
//   0b46         writes owner AND subtype for the two capitals: blue 0x49, red 0x92; 10000 money
// The measured outputs (two launches, r0): 0x00=82 / 0x40=1 / 0x80=1, byte multiset
// {0x04:50, 0x05:20, 0x03:12, 0x49:1, 0x92:1}, no 0x18 on any neutral, zero units, capitals
// 85-134 tiles apart with ids and cells rolling fresh every launch.
//
// SPECIFICATION CHOICES, all marked because the exe does not settle them:
//  - DISTANCE. FUN_188b_0216 (decompiled.c 6496-6519) returns dx*dx + dy*dy in TILE coordinates, with
//    one horizontal wrap: when |dx| > 0xa0 (160) it adds 0x140 (320 = the map's width) to one x before
//    squaring (6503-6516), so both constants read as SQUARED distances: the centre rule tests
//    `uVar7 < 900` (16888) and the capital rule tests `0x5db < uVar9` (16912). 900 is exactly 30^2,
//    so the centre bound is 30 tiles in either spelling and this module keeps its linear 30-unit test
//    there (the wrap seam is the only place the two spellings can differ, and the centre rule is not
//    this card). 1499 is NOT a round tile count: sqrt(1499) = 38.7 tiles, so the capital rule now uses
//    the exe's own squared metric (distanceSquared) instead of the old linear 1499/30 = 50-tile bound
//    (PB-511).
//  - CENTRE ORDER. 054c picks the lowest score from FUN_23aa_088a, which needs the original's
//    movement-cost function; the port has no equivalent, so the twelve centres are chosen by
//    farthest-point sampling from a seeded first city under the measured >=900 separation. The
//    composition and the separation are measured; which of two eligible cities goes first is a
//    port decision, recorded in docs/re/ERA_PHASE_B_SPEC.md.
//  - NAMES. The exe has no name FIELD on a generated site, but it names every site it prints by
//    id: catalogue token 0x02e + id, the 64-entry table at DS:0x4400 (PB-503, frodo 12368 s2). So
//    ids 0..63 take that table's name - "Archangel".."Moscow", the exe's own "Orland" included -
//    and ids 64..83, which the table does not cover, take the exe's oil-field sentence "An
//    oilfield in <country>" with no ordinal and no "Oil N"/"City N"/site_NN anywhere. The nation is
//    read off the ground under the cell (placecountry.mjs), never invented.
//  - DOCKS. 054c places no docks and the port paints docks only beside asset-list port towns, so a
//    generated board has none. Berths at sea are therefore absent in 9999 (follow-up, PB-502 note).
import { CELL_W, CELL_H, boardPayload } from "./board.mjs";
import { mulberry32, seedOf } from "./rng.mjs";
import { siteKindOf } from "./sitetype.mjs";
import { oilSiteName, siteNameOf } from "./sitenames.mjs";
import { countryAtCell } from "./placecountry.mjs";

export const CONCEALED_ERA = "9999";

// 054c:16808 — the id split. 0x54 sites, the first 0x40 cities, the rest oil fields.
export const SITE_COUNT = 0x54;
export const CITY_IDS = 0x40;
export const OIL_FIRST_ID = 0x40;

// FUN_188b_0216 units per map tile (see the header note on DISTANCE): the centre rule's linear
// spelling. sqrt(900) = 30 exactly, so this is the exe's bound absent the wrap seam.
export const UNITS_PER_TILE = 30;
export const CENTRE_RADIUS_UNITS = 900;   // 054c:16888, compared as a SQUARED distance
// PB-511: the capital rule uses the exe's own metric, not a converted one. 0x5db = 1499 is a squared
// tile distance (sqrt = 38.717 tiles), and FUN_188b_0216 wraps x by the map width past half of it.
export const CAPITAL_MIN_DIST2 = 0x5db;   // 054c:16912 (1499)
export const MAP_WIDTH_TILES = 0x140;     // FUN_188b_0216:6510-6513 (320)
export const MAP_WRAP_THRESHOLD = 0xa0;   // FUN_188b_0216:6508 (160 = half the width)
export const CENTRE_COUNT = 12;           // 054c:16871 (0xc)
export const CAPITAL_DRAWS = 0x40;        // 054c:16907 (0x40 draws before red settles)
export const CAPITAL_RESTARTS = 0x15;     // 054c:16927 (0x15 map restarts)

// Terrain ids a site may not sit on: ocean, shallows, lake (board.TERRAIN[0,2,3]). "On land" is
// the measured half of the rule; the exe's 0xd re-draw is a get_terrain_type value this build has
// no table for, so it is not applied (PB-502 report, UNVERIFIED mapping).
const WATER = new Set([0, 2, 3]);

export function distanceUnits(a, b) {
  const dx = Number(a.x) - Number(b.x);
  const dy = Number(a.y) - Number(b.y);
  return Math.hypot(dx, dy) * UNITS_PER_TILE;
}

// FUN_188b_0216 @ 188b:0216, verbatim: dx*dx + dy*dy in tiles, after one horizontal wrap. The exe
// compares the RAW result to 900 (16888) and 0x5db (16912); it never takes a square root.
export function distanceSquared(a, b) {
  let ax = Number(a.x);
  let bx = Number(b.x);
  const ay = Number(a.y);
  const by = Number(b.y);
  if (Math.abs(bx - ax) > MAP_WRAP_THRESHOLD) {
    if (ax < bx) ax += MAP_WIDTH_TILES;
    else bx += MAP_WIDTH_TILES;
  }
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function cellAt(board, x, y) {
  const cells = board && board.cells;
  if (!Array.isArray(cells)) return null;
  const width = Number(board.width) > 0 ? Number(board.width) : CELL_W;
  const height = Number(board.height) > 0 ? Number(board.height) : CELL_H;
  if (y < 0 || y >= height || x < 0 || x >= width) return null;
  const value = cells[y * width + x];
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function isLand(board, x, y) {
  const cell = cellAt(board, x, y);
  return cell !== null && !WATER.has(cell);
}

// One tile per site, drawn from the seeded stream and stepped forward to the next free land cell.
// 054c draws until it hits a land tile and writes the site id into the tile, so two sites never
// share a cell; the forward step keeps that property without an unbounded retry loop.
function takeCell(random, board, used) {
  const width = Number(board.width) > 0 ? Number(board.width) : CELL_W;
  const height = Number(board.height) > 0 ? Number(board.height) : CELL_H;
  const total = width * height;
  let index = Math.floor(random() * total) % total;
  for (let step = 0; step < total; step++) {
    const key = (index + step) % total;
    const x = key % width;
    const y = Math.floor(key / width);
    if (!used.has(key) && isLand(board, x, y)) {
      used.add(key);
      return { x, y };
    }
  }
  return null;
}

function record(id, x, y, type, board) {
  const city = id < CITY_IDS;
  const site = {
    id,
    // PB-503: the id's own name from the exe's table, or the exe's oil-field sentence with the
    // nation under the cell. Nothing here keys on the string; it is what the original prints.
    name: city ? siteNameOf(id) : oilSiteName(countryAtCell(x, y, board)),
    x,
    y,
    kind: city ? "city" : "facility",
    type,
    owner: null,
    // 054c:16895 `& 7` clears the owner bits on all 84; the neutral sites carry no 0x18 known bits
    // either (the era<4 loader at 20b1:0c13 sets those; era 4 never reaches it). Measured, PB-498(d):
    // the whole-byte multiset on three launches is {0x04:50, 0x05:20, 0x03:12, 0x49:1, 0x92:1}.
    known: 0,
  };
  site.siteKind = siteKindOf(site);
  return site;
}

// The concealed era's whole board. Pure: same seed + same terrain -> same 84 sites, byte for byte.
// Returns { sites, capitals, centres, seed } where sites are ready for openMatch (an owner of
// "blue"/"red" only on the two capitals) and capitals is the list capitals.mjs reads.
export function generateWorld(seed, board = boardPayload()) {
  const sites = [];
  const capitals = [];
  const centres = [];
  const cells = board && Array.isArray(board.cells) ? board : null;
  if (!cells) return { sites, capitals, centres, seed, error: "no terrain" };

  const random = mulberry32(seedOf(seed));
  const used = new Set();

  // 054c:16818 — one land cell per site, in id order, types already fixed by the id split.
  for (let id = 0; id < SITE_COUNT; id++) {
    const cell = takeCell(random, board, used);
    if (!cell) return { sites, capitals, centres, seed, error: "no land" };
    sites.push(record(id, cell.x, cell.y, id < CITY_IDS ? 4 : 5, board));
  }

  const cities = sites.filter((site) => site.type === 4);

  // 054c:16871-16892 — twelve centres, each >=900 units (30 tiles) from every earlier one.
  const chosen = [];
  if (cities.length) {
    const first = cities[Math.floor(random() * cities.length) % cities.length];
    chosen.push(first);
    while (chosen.length < CENTRE_COUNT) {
      let best = null;
      let bestGap = -1;
      for (const site of cities) {
        if (chosen.includes(site)) continue;
        const gap = Math.min(...chosen.map((centre) => distanceUnits(site, centre)));
        if (gap < CENTRE_RADIUS_UNITS) continue;
        if (gap > bestGap) {
          best = site;
          bestGap = gap;
        }
      }
      if (!best) break; // terrain too tight for another legal centre; keep the count honest
      chosen.push(best);
    }
  }
  for (const site of chosen) {
    site.type = 3;
    site.siteKind = siteKindOf(site);
    centres.push(site.id);
  }

  // 054c:16900-16923 — blue draws a city, red a city more than 0x5db SQUARED tiles away (16912:
  // `0x5db < uVar9` where uVar9 is FUN_188b_0216's dx*dx+dy*dy, wrap included).
  const pool = sites.filter((site) => site.type === 4);
  const blue = pool[Math.floor(random() * pool.length) % pool.length] || null;
  let red = null;
  if (blue) {
    for (let n = 0; n < CAPITAL_DRAWS && n < pool.length * 4; n++) {
      const pick = pool[Math.floor(random() * pool.length) % pool.length];
      if (pick === blue) continue;
      if (distanceSquared(pick, blue) <= CAPITAL_MIN_DIST2) continue;
      red = pick;
      break;
    }
    if (!red) {
      // 16927: the exe restarts the map when red cannot be placed. The caller can re-seed; here
      // the farthest legal city is the deterministic fallback rather than an empty seat.
      red = pool
        .filter((site) => site !== blue)
        .sort((a, b) => distanceSquared(b, blue) - distanceSquared(a, blue))[0] || null;
    }
  }
  if (blue) {
    blue.type = 1;
    blue.owner = "blue";
    // 0b46:17091-17092 writes the whole byte: owner bits 0x40/0x80, subtype 1/2, and the side's OWN
    // known bit - 0x49 / 0x92. Measured in every PB-498(d) launch: known_blue true / known_red false
    // on Blue's capital and the mirror on Red's, with no neutral carrying either bit.
    blue.known = 0x08;
    blue.siteKind = siteKindOf(blue);
    capitals.push({ siteId: blue.id, name: blue.name, x: blue.x, y: blue.y, owner: "blue", drawnBy: "blue" });
  }
  if (red) {
    red.type = 2;
    red.owner = "red";
    red.known = 0x10;
    red.siteKind = siteKindOf(red);
    capitals.push({ siteId: red.id, name: red.name, x: red.x, y: red.y, owner: "red", drawnBy: "red" });
  }

  return { sites, capitals, centres, seed };
}

// PB-754: the generated roster's size is FIXED - 054c:16808-16815 writes ids 0..0x53 (84 cells).
// A concealed-era row is one of two shapes: this generated board (84 cells, PB-502's `world`) or the
// 271-site asset board every concealed film recorded before PB-502. Only the generated shape has a
// `world` to write; the 271-site boards rebuild from the asset list exactly as they always did.
export const CONCEALED_SITE_COUNT = 84;

export function isConcealedEra(era) {
  return String(era) === CONCEALED_ERA;
}
