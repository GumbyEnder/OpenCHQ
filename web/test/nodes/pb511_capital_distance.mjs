// Node test: PB-511 - the capital separation is the exe's SQUARED tile distance, not a linear one.
//
// THE FINDING (PM 12443 item 2, from PB-504 item 1): worldgen counted one tile as 30 units and
// compared the LINEAR distance to 0x5db = 1499, so two 9999 capitals had to be 1499/30 = 49.97 tiles
// apart. The exe does not: FUN_188b_0216 (decompiled.c 6496-6519) returns dx*dx + dy*dy in tile
// coordinates, after one horizontal wrap (when |dx| > 0xa0 it adds 0x140 to one x, 6503-6516), and
// 054c:16912 compares that RAW value: `0x5db < uVar9`. 1499 is a squared distance, so the real floor is
// sqrt(1499) = 38.7169 tiles - 11.3 tiles looser than the port's old bound. 900 at 16888 is the same
// shape and happens to be exactly 30^2, which is why the centre rule's linear spelling was never the
// defect this card names.
//
// Arms (each failure names its own letter):
//   (a) the metric is FUN_188b_0216, verbatim: CAPITAL_MIN_DIST2 is 0x5db, the value is squares (not
//       a root), the wrap flips at |dx| > 0xa0 by 0x140, and 160 is NOT wrapped.
//   (b) 100 seeds (1000..1099): every capital pair's squared separation is > 1499, and at least one
//       pair falls in (38.7169, 50) tiles - which the old 50-tile bound could not produce.
//   (c) the classic eras are untouched: the 1918/1942/1986/2023 site tables hash to their c70a3f9
//       values, byte for byte.
//
// Measured over those 100 seeds on c70a3f9 (old linear rule): min 50.6952 / median 118.9664 tiles,
// 0 pairs under 50. On this commit: min 41.0122 / median 117.9576 tiles, 4 pairs in the band
// (seeds 1038 41.01, 1049 46.49, 1069 46.17, 1070 43.42), smallest squared 1682.
//
// Mutant battery: web/test/mutants/pb511_capital_distance_mutants.py (restore the linear test -> b).
import { createHash } from "node:crypto";

import { boardPayload, matchSites } from "../../server/board.mjs";
import {
  CAPITAL_MIN_DIST2,
  distanceSquared,
  generateWorld,
} from "../../server/worldgen.mjs";

export const name = "pb511_capital_distance";

const MIN_DIST2 = 0x5db;
const MIN_TILES = Math.sqrt(MIN_DIST2);
const SEEDS = Array.from({ length: 100 }, (_, index) => 1000 + index);
const CLASSIC_SHA = {
  1918: "3468002cf7d053595c996d59d6584992627d688c8b49103ab544c29248151979",
  1942: "b00c45ab6d3facf9ef94a76a5d9efbb932ea3392754dcb13f0f2b7c95c1bdcf4",
  1986: "4cff344cf733991cd173a3e0b2347398518d131f27305c461aad04bd4a672229",
  2023: "8f508d6df9b2c06328cc137858187acfc5b1df53e7f0e697c01a747e8795bd99",
};

function fail(message) {
  throw new Error("pb511: " + message);
}

function must(label, ok, message) {
  if (!ok) fail("(" + label + ") " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) fail("(" + label + ") expected " + e + ", got " + a);
}

const median = (sorted) => sorted[Math.floor(sorted.length / 2)];

export async function run(ctx) {

  // ---- (a) the metric is the exe's, verbatim --------------------------------------------------------
  eq("a", MIN_DIST2, 1499);
  eq("a", CAPITAL_MIN_DIST2, MIN_DIST2);
  eq("a", distanceSquared({ x: 0, y: 0 }, { x: 38, y: 0 }), 1444);
  eq("a", distanceSquared({ x: 0, y: 0 }, { x: 39, y: 0 }), 1521);
  eq("a", distanceSquared({ x: 10, y: 20 }, { x: 13, y: 24 }), 25);
  eq("a", distanceSquared({ x: 0, y: 0 }, { x: 160, y: 0 }), 25600);   // 0xa0 is not wrapped
  eq("a", distanceSquared({ x: 0, y: 0 }, { x: 161, y: 0 }), 25281);   // 161 wraps to -159
  eq("a", distanceSquared({ x: 0, y: 10 }, { x: 319, y: 10 }), 1);     // 319 wraps to -1
  eq("a", distanceSquared({ x: 319, y: 0 }, { x: 1, y: 0 }), 4);       // first point moves +0x140
  must("a", distanceSquared({ x: 5, y: 5 }, { x: 5, y: 5 }) === 0, "a zero distance is not zero");

  // ---- (b) 100 seeds: the exe floor, and at least one pair the old cap forbade ----------------------
  const board = boardPayload();
  const tiles = [];
  const band = [];
  for (const seed of SEEDS) {
    const world = generateWorld(seed, board);
    const blue = world.capitals.find((capital) => capital.owner === "blue");
    const red = world.capitals.find((capital) => capital.owner === "red");
    must("b", blue && red, "seed " + seed + " is missing a capital: " + JSON.stringify(world.capitals));
    eq("b", world.sites.length, 84);
    const sq = distanceSquared(blue, red);
    must("b", sq > MIN_DIST2, "seed " + seed + " places the capitals " + sq +
      " squared tiles apart, not more than 0x5db = " + MIN_DIST2);
    const tile = Math.sqrt(sq);
    tiles.push(tile);
    if (tile < 50) band.push({ seed, tiles: Number(tile.toFixed(4)) });
  }
  tiles.sort((a, b) => a - b);
  must("b", tiles[0] > MIN_TILES - 1e-9, "the closest pair is " + tiles[0].toFixed(4) +
    " tiles, under sqrt(1499) = " + MIN_TILES.toFixed(4));
  must("b", band.length > 0, "no capital pair falls between 38.7169 and 50 tiles: the old 50-tile " +
    "bound is still in force (min " + tiles[0].toFixed(4) + ", median " + median(tiles).toFixed(4) + ")");
  console.log("pb511 (b) seeds=" + SEEDS.length + " min=" + tiles[0].toFixed(4) +
    " median=" + median(tiles).toFixed(4) + " max=" + tiles[tiles.length - 1].toFixed(4) +
    " band=" + JSON.stringify(band.slice(0, 6)));

  // ---- (c) the classic boards do not move -----------------------------------------------------------
  for (const [era, wanted] of Object.entries(CLASSIC_SHA)) {
    const got = createHash("sha256").update(JSON.stringify(matchSites(era, board))).digest("hex");
    eq("c", got, wanted);
  }
}
