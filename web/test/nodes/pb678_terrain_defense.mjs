// Node pb678_terrain_defense — manual p.21: "units on Base, Capital, City or Mountain suffer
// less damage in combat"; no other terrain gives defense.
//
// PB-678 (PM 14645 AC). The exe's rule is FUN_194c_000e's defender-cover block (decompiled.c
// 7039-7062): the DEFENDER's terrain byte decides, before flank/rear -
//     mountain (10):        infantry kinds 1/3 lose dmg>>2, tanks dmg/6
//     capital/base/city:    infantry kinds 1/3 lose (dmg+1)/3, tanks dmg/5
// and nothing else is in the set. That matches the manual's four rows exactly, and it is already
// wired as `coverFor()` (config `terrain.cover`, pinned by pb282_damage_cover). What this node adds
// is the AC's own comparison: the SAME attacker against the SAME defender on Plains, Mountain,
// City and Capital, plus the two negative rows (Forest, Jungle) the manual denies.
//
// What fails if this is removed: coverFor stops reading the cell (every row returns 20), the
// negative rows grow a bonus, or the set drifts and a forest starts defending.

import { CELL_W, boardPayload } from "../../server/board.mjs";
import { baseDamageFor, damageFor } from "../../server/combat.mjs";
import { terrainTables } from "../../server/rules.mjs";

export const name = "pb678_terrain_defense";

const PLAIN = 8;
const FOREST = 9;
const MOUNTAIN = 10;
const JUNGLE = 12;
const CITY = 6;
const CAPITAL = 4;

function unit(id, side, kind, x, y) {
  return { id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100 };
}

function cellsOf(wanted) {
  const board = boardPayload();
  if (!Array.isArray(board.cells)) throw new Error("node test pb678_terrain_defense: the board has no cell array");
  const byId = {};
  for (const [name, id] of Object.entries(wanted)) byId[id] = name;
  const found = {};
  for (let index = 0; index < board.cells.length && Object.keys(found).length < Object.keys(wanted).length; index += 1) {
    const name = byId[board.cells[index]];
    if (name && !found[name]) found[name] = { x: index % CELL_W, y: Math.floor(index / CELL_W) };
  }
  for (const name of Object.keys(wanted)) {
    if (!found[name]) throw new Error("node test pb678_terrain_defense: the board carries no " + name + " cell to grade");
  }
  return found;
}

export async function run() {
  const cells = cellsOf({ plain: PLAIN, forest: FOREST, mountain: MOUNTAIN, jungle: JUNGLE, city: CITY, capital: CAPITAL });
  const attacker = unit("blue:inf", "blue", "infantry", cells.plain.x - 1, cells.plain.y);

  // Base is the pairing cell, not a terrain term: it must read 20 on every row.
  const base = Number(baseDamageFor("infantry", unit("red:inf", "red", "infantry", cells.plain.x, cells.plain.y)));
  if (base !== 20) throw new Error("node test pb678_terrain_defense: infantry->infantry base is " + base + ", not 20");

  const rows = [
    ["plain", 20],
    ["mountain", 15],
    ["city", 13],
    ["capital", 13],
    ["forest", 20],
    ["jungle", 20],
  ];
  const seen = {};
  for (const [name, expected] of rows) {
    const cell = cells[name];
    const shot = damageFor(attacker, unit("red:inf", "red", "infantry", cell.x, cell.y));
    if (Number(shot.base) !== base) {
      throw new Error("node test pb678_terrain_defense: PB678-same-attacker: " + name + " base is " + shot.base + ", not " + base + " - the comparison must use one attacker and one pairing");
    }
    if (Number(shot.amount) !== expected) {
      throw new Error("node test pb678_terrain_defense: " + name + " at " + cell.x + "," + cell.y + " takes " + shot.amount +
        " per hit, expected " + expected + " (base " + shot.base + ", covered " + shot.covered + ")");
    }
    seen[name] = Number(shot.amount);
  }

  // The two negative rows are the manual's "no other terrain" and the config's own set, both.
  const tables = terrainTables();
  const cityLike = tables.cityLike;
  const mountainSet = tables.mountain;
  for (const [name, id] of [["forest", FOREST], ["jungle", JUNGLE], ["lake", 3], ["desert", 11], ["polar", 13], ["plain", PLAIN]]) {
    if (cityLike.has(id) || mountainSet.has(id)) {
      throw new Error("node test pb678_terrain_defense: PB678-no-defense: config terrain.cover names " + name + " (" + id + ") as cover, but manual p.21 gives it none");
    }
  }
  for (const [name, id] of [["city", CITY], ["capital", CAPITAL], ["base", 5]]) {
    if (!cityLike.has(id)) throw new Error("node test pb678_terrain_defense: config terrain.cover lost " + name + " (" + id + ")");
  }
  if (!mountainSet.has(MOUNTAIN)) throw new Error("node test pb678_terrain_defense: config terrain.cover lost mountain (" + MOUNTAIN + ")");

  // The factor is integer arithmetic, not a percentage: 20 - (20+1)/3 = 13 and 20 - 20/4 = 15.
  if (20 - Math.floor((20 + 1) / 3) !== seen.city) throw new Error("node test pb678_terrain_defense: the city factor is not (dmg+1)/3");
  if (20 - Math.floor(20 / 4) !== seen.mountain) throw new Error("node test pb678_terrain_defense: the mountain factor is not dmg>>2");

  console.log("pb678_terrain_defense ok: same infantry attacker, 20 on plain / 15 mountain / 13 city / 13 capital, " +
    "forest and jungle still 20 - manual p.21's four rows and FUN_194c_000e 7039-7062 agree.");
}
