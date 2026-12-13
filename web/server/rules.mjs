// Rules the whole server shares: the tunables file, and the terrain facts that come from
// the archive rather than from tuning. Loaded once per process. No module may hard-code a
// round length, a price, a sight radius or a terrain cost; read it from here.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CELL_W, TERRAIN } from "./board.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG = path.resolve(here, "..", "..", "config", "game.json");

let cached = null;
let cachedPath = null;

// Resolved once per config load, not per read. `process.env` is a proxy and every read costs a few
// hundred nanoseconds: rules() is read tens of times per piece per round, and the 1000-room bench
// spent 12% of its samples inside this function. resetRules() clears the memo, so a test that
// switches OPENCHQ_CONFIG and calls it (web/test/nodes/resources.mjs) still reads the new file.
let resolvedPath = null;

export function configPath() {
  if (resolvedPath !== null) return resolvedPath;
  resolvedPath = process.env.OPENCHQ_CONFIG || DEFAULT_CONFIG;
  return resolvedPath;
}

export function rules() {
  // The memo is the same string object every call, so this is an identity compare on the fast path.
  if (cached && cachedPath === resolvedPath && resolvedPath !== null) return cached;
  const wanted = configPath();
  if (cached && cachedPath === wanted) return cached;
  cached = JSON.parse(readFileSync(wanted, "utf8"));
  cachedPath = wanted;
  return cached;
}

export function resetRules() {
  cached = null;
  cachedPath = null;
  resolvedPath = null;
}

export function roundSeconds() {
  return Number(rules().roundSeconds);
}

// --- speeds 0-6 (T-004) --------------------------------------------------------------------
//
// The original's game speed runs 0 through 6 (Manual p.34-35). Speed 0 accepts orders and air
// strikes but does not let time pass. The seven round lengths live in config.speeds as an array
// indexed by the speed; they are stand-ins, so only their ordering is binding.
//
// A missing or malformed slot falls back to the old single round length rather than inventing a
// clock: a room whose speed went bad plays at the same pace it always did.
export const SPEED_MIN = 0;
export const SPEED_MAX = 6;

export function speedTable() {
  const list = rules().speeds;
  if (!Array.isArray(list) || list.length < SPEED_MAX + 1) {
    const single = roundSeconds();
    return [0, single, single, single, single, single, single];
  }
  return list.slice(0, SPEED_MAX + 1).map((entry, index) => {
    const value = Number(entry);
    if (!Number.isFinite(value) || value < 0) return index === 0 ? 0 : roundSeconds();
    return value;
  });
}

export function clampSpeed(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const whole = Math.round(number);
  if (whole < SPEED_MIN || whole > SPEED_MAX) return null;
  return whole;
}

// Seconds per round at this speed. Speed 0 is 0: the room holds, nothing ticks.
export function speedSeconds(speed) {
  const table = speedTable();
  const index = clampSpeed(speed);
  return table[index === null ? 1 : index];
}

// Whether a room at this speed has a round to run after `elapsedMs`. Pure, so the clock rule is one
// function the server and the test both read: speed 0 never becomes due, whatever the elapsed time.
export function speedDue(speed, elapsedMs) {
  const seconds = speedSeconds(speed);
  if (!(seconds > 0)) return false;
  const ms = Math.max(1, Math.round(seconds * 1000));
  const elapsed = Number(elapsedMs);
  return Number.isFinite(elapsed) && elapsed >= ms;
}

// --- per-kind movement (T-004) --------------------------------------------------------------
//
// How many cells a kind may enter in one round. The numbers are stand-ins (config/game.json); the
// manual states only the orderings. `transport` is a land piece that is at sea: p.21 makes it a
// little slower than a warship, and it is still faster than the same piece on foot.
export function moveBlock() {
  return rules().move || {};
}

export function moveValue(key, fallback = null) {
  const entry = moveBlock()[key];
  const value = entry && typeof entry === "object" && Object.hasOwn(entry, "value") ? entry.value : entry;
  return value === undefined || value === null ? fallback : value;
}

export function moveSource(key) {
  const entry = moveBlock()[key];
  const source = entry && typeof entry === "object" ? entry.source : undefined;
  return typeof source === "string" ? source : "";
}

// The rate for a piece. A land unit at sea is a transport; a hull is a warship (the manual's "all
// sea units move at the same rate", p.21), and a submarine is named on its own row so a per-kind
// edit cannot silently give it a transport's pace. The row is called `warship`, not `ship`, because
// `ship` is the retired generic unit kind the repo refuses to let back in (test/nodes/prices.mjs).
export function cellsPerRound(piece) {
  const table = moveValue("cellsPerRound", {}) || {};
  const kind = String((piece && piece.kind) || "");
  let key;
  if (piece && piece.transport === true) key = "transport";
  else if (kind === "submarine") key = "submarine";
  else if (piece && piece.domain === "sea") key = "warship";
  else if (Object.hasOwn(table, kind)) key = kind;
  else key = "infantry";
  const raw = Number(table[key]);
  return Number.isFinite(raw) && raw > 0 ? Math.max(1, Math.floor(raw)) : 1;
}

// PB-613: the per-kind pass budget, DS:0x19a6, already dumped as a config table (PB-610/PB-609).
// The exchange's move-point bill is denominated in these points, and one cell costs half of the
// budget (`points -= byte[0x19a6+kind] >> 1`, decompiled.c 4589), so this is the ONE place the
// arithmetic turns points into the crawler's cells. Kinds 0/3/4 carry a zero byte and cannot move.
export function kindAllowance(kindCode) {
  const pieceTable = (rules().measured || {}).pieceTable || {};
  const table = Array.isArray(pieceTable.kindAllowance) ? pieceTable.kindAllowance : [];
  const code = Number(kindCode);
  if (!Number.isInteger(code) || code < 0 || code >= table.length) return 0;
  const value = Number(table[code]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

// --- terrain effects (T-016) ---------------------------------------------------------------
//
// Every terrain table the server applies lives in config.terrain, tagged measured / disassembly /
// unverified. Nothing here may carry a second copy of a number the config states: the ids are
// derived from the terrain names the config lists, so a config edit moves the runtime and a name
// the board does not know is dropped rather than silently treated as open ground.
//
// Ids are board.TERRAIN: 0 ocean, 1 docks, 2 shallows, 3 lake, 4 capital, 5 base, 6 city,
// 7 oilfield, 8 plain, 9 forest, 10 mountain, 11 desert, 12 jungle, 13 polar, 14 wasteland,
// 15 facility. The exe's own terrain map stops at 14: id 15 is the port's paint code for a
// subtype-5 site (terrainRowId below maps it onto the code the exe would have written).
let terrainCache = null;
let terrainCacheOf = null;

function entryValue(entry) {
  return entry && typeof entry === "object" && Object.hasOwn(entry, "value") ? entry.value : entry;
}

function idSet(names) {
  const out = new Set();
  for (const name of Array.isArray(names) ? names : []) {
    const id = TERRAIN.indexOf(String(name));
    if (id >= 0) out.add(id);
  }
  return out;
}

export function terrainTables() {
  const cfg = rules();
  if (terrainCache && terrainCacheOf === cfg) return terrainCache;
  const block = cfg.terrain || {};
  const cost = entryValue(block.pathCost) || {};
  const costById = new Array(TERRAIN.length).fill(0);
  for (const [name, value] of Object.entries(cost)) {
    const id = TERRAIN.indexOf(String(name));
    if (id >= 0) costById[id] = Number(value) || 0;
  }
  // PB-670: DS:0x1976, the per-terrain step cost the movement pass reads and debits. A terrain the
  // config does not name costs 0 (a missing class is not free ground, it is no step at all), and
  // the last id (15, facility) is the original's own 0.
  const step = entryValue(block.stepCost) || {};
  const stepById = new Array(TERRAIN.length).fill(0);
  for (const [name, value] of Object.entries(step)) {
    const id = TERRAIN.indexOf(String(name));
    if (id >= 0) stepById[id] = Number(value) || 0;
  }
  terrainCache = {
    crawl: entryValue(block.crawlPace) || {},
    beats: Object.fromEntries(Object.entries((block.crawlPace && block.crawlPace.beats) || {}).map(([name, value]) => [name, Math.max(1, Number(value) || 1)])),
    slow: idSet(block.crawlPace && block.crawlPace.slow),
    transport: idSet(block.crawlPace && block.crawlPace.transport),
    refused: idSet(block.crawlPace && block.crawlPace.refused),
    digIn: idSet(block.digIn && block.digIn.value),
    cityLike: idSet(block.cover && block.cover.value && block.cover.value.cityLike),
    mountain: idSet(block.cover && block.cover.value && block.cover.value.mountain),
    costById,
    stepById,
    costLimit: Number(block.pathCost && block.pathCost.limit) || 100,
    shoreFire: {
      enabled: Boolean(block.shoreFire && block.shoreFire.wired === true),
      range: Math.max(0, Number(block.shoreFire && block.shoreFire.range) || 0),
      // PB-347: the runtime gate is SQUARED distance (FUN_188b_0216, `2 < d^2`). `range2` is the
      // threshold; `range` is kept for readers and squares into range2 when range2 is absent.
      range2: block.shoreFire && block.shoreFire.range2 !== undefined
        ? Math.max(0, Number(block.shoreFire.range2) || 0)
        : Math.max(0, Number(block.shoreFire && block.shoreFire.range) || 0) ** 2,
      cap: Number(block.shoreFire && block.shoreFire.cap) || 30,
      halveBelow: Number(block.shoreFire && block.shoreFire.halveBelow) || 25,
    },
  };
  terrainCacheOf = cfg;
  return terrainCache;
}

export function terrainValue(key, fallback = null) {
  const entry = (rules().terrain || {})[key];
  const value = entryValue(entry);
  return value === undefined || value === null ? fallback : value;
}

export function terrainTag(key) {
  const entry = (rules().terrain || {})[key];
  const tag = entry && typeof entry === "object" ? entry.tag : undefined;
  return typeof tag === "string" ? tag : "";
}

export function terrainWired(key) {
  const entry = (rules().terrain || {})[key];
  return Boolean(entry && typeof entry === "object" && entry.wired === true);
}

// Terrain ids that take longer than open ground (config terrain.crawlPace.slow): forest, mountain,
// jungle, polar. T-004 removed shallows (2): it is water, and a land unit never walks on it - the
// walker boards a transport and follows the lanes instead.
//
// 1 open, 2 slow or transport, -1 refused. The ratio itself was never recovered and stays
// unnamed; this is the archive's own two-beat stand-in (Q5).
export function landPace(terrainId) {
  const id = Number(terrainId);
  const tables = terrainTables();
  if (tables.refused.has(id)) return Number(tables.crawl.refused) || -1;
  // A per-terrain beat count wins when config has one (T-016 Q5: forest 1, mountain 2 measured).
  const name = TERRAIN[id];
  if (name && Object.hasOwn(tables.beats, name)) return tables.beats[name];
  if (tables.slow.has(id) || tables.transport.has(id)) return Number(tables.crawl.slow) || 2;
  return Number(tables.crawl.open) || 1;
}

// The archive's path-cost byte for entering a terrain (DS:0x011C), and the sum that refuses a
// class-3/4 route. Both are read from config.terrain.pathCost.
export function pathCostFor(terrainId) {
  const id = Number(terrainId);
  return Number(terrainTables().costById[id]) || 0;
}

// PB-670: the terrain -> step cost the movement pass debits from a piece's own meter (DS:0x1976).
// 20 open water/port/town, forest 30, mountain 40, desert 20, jungle 60, polar/wasteland 50.
//
// PB-696: the step table is read with the SAME painted byte the 0x1996 rows are (FUN_15f4_0002
// 4517-4519: `bVar4 = *(byte *)(piece+0x836); uVar10 = *(byte *)(bVar4 + 0x1976);`), and that byte
// can never be 15 — FUN_20b1_1a24 paints a subtype-5 anchor as subtype+2 = 7 (PB-694). DS:0x1976
// byte 7 is 0x14 = 20; byte 15 in the image is 0x00 and is unreachable in the original. Reading the
// port id straight therefore charged a painted facility cell 0 (floored to 1 by every reader) where
// the exe charges 20. One lookup, here, is the only fold: the five move.mjs readers keep handing in
// the raw painted id.
export function stepCostFor(terrainId) {
  const id = Number(terrainRowId(terrainId));
  const cost = Number(terrainTables().stepById[id]);
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

// PB-670: the exe's kind code for a piece (0x906 & 0xf). Land kinds are 1 infantry, 2 tank,
// 3 entrenched infantry; cargo is 5/6 (+4 on boarding, PB-609); hulls 7/8/9. Aircraft are not in
// the 0x6FE meter system at all and read 0, so no bill and no step gate touches them.
//
// A kind 3 is a DIG-IN STATE, not a walking kind: the movement routine reverts it to 1 before the
// piece steps (15f4:4523-4525, PB-609), and 0x19a6[3] = 0 means it has no pass budget of its own.
// `onOrder` is that revert - true when the caller is planning or walking an order, where the path
// may not be stored on the piece yet (planOrder quotes before issueOrder writes it). Reading kind 3
// as kind 3 on that path is what made walkRounds loop forever on a dug-in unit.
export function kindCodeOf(piece, onOrder = null) {
  if (!piece) return 0;
  const kind = String(piece.kind || "");
  if (piece.transport === true) return kind === "tank" ? 6 : 5;
  const ordered = onOrder === null
    ? Array.isArray(piece.path) && piece.path.length > 0
    : onOrder === true;
  if (piece.entrenched === true && kind === "infantry" && !ordered) return 3;
  if (kind === "infantry") return 1;
  if (kind === "tank") return 2;
  if (kind === "submarine") return 7;
  if (kind === "carrier") return 9;
  if (kind === "cruiser" || kind === "destroyer" || kind === "battleship") return 8;
  return 0;
}

export function walkCostLimit() {
  return terrainTables().costLimit;
}

// PB-694: the exe's terrain map has no code 15. FUN_20b1_1a24 (file 0x15B52-0x15B7D) paints a site's
// anchor from its subtype byte (`site[0x1102] & 7`), clamps subtypes 1/2 to 2, and writes subtype+2
// through FUN_188b_0186 (`add WORD [bp-0x2],0x2` at 15b6d, `call 0x88b:0x186` at 15b71-15b7d), so a
// subtype-5 site - the port's `facility` kind, and sitetype.mjs's type 5 - paints CODE 7 at its
// cell. Every row the exe then reads for that cell is code 7's: DS:0x1996[7] = 0xE0, which carries
// bit 0x20 (dig in allowed: 8084 `byte[piece[0x836]]`-indexed and 9288 `iVar2+0x1996`, both tested
// `& 0x20`) and bit 0x80 (no 20-point floor and no militia pin: 1c0d:0197 `CMP [BX+0x1996],0x80`),
// while the defence test compares the painted byte only against 10 and 4..6 (decompiled.c 7043,
// 7048, 7056), where 7 and 15 both fall through to no cover. The port keeps id 15 for drawing and
// for the site's kind, so ONE helper folds it onto the row the exe would have indexed; every reader
// of a 0x1996 row indexes through this, never through the raw port id.
export function terrainRowId(terrainId) {
  const id = Number(terrainId);
  if (terrainId === null || terrainId === undefined || !Number.isFinite(id)) return terrainId;
  return id === TERRAIN.indexOf("facility") ? TERRAIN.indexOf("oilfield") : id;
}

// Terrains whose DS:0x1996 byte carries bit 0x20: infantry may dig in there (and only there). The
// list stays the six recovered exe rows; a painted facility cell is a member through
// terrainRowId(15) === 7, so both entrench paths test `digInIds().has(terrainRowId(cell))`.
export function digInIds() {
  return terrainTables().digIn;
}

export function terrainName(id) {
  return TERRAIN[Number(id)] || "unknown";
}

export function isRefused(id) {
  return terrainTables().refused.has(Number(id));
}

// Sea walker classes, recovered from the binary's path test.
// Class 0 (transports, land units at sea) may enter ocean, docks and shallows.
// Class 1 (warships) may enter ocean and docks only.
export function seaAccepts(classByte, terrainId) {
  const id = Number(terrainId);
  if (classByte === 0) return id <= 2;
  if (classByte === 1) return id <= 1;
  return false;
}

export function payEvery() {
  return Number(rules().payEvery);
}

// Money is integer millions inside the server. The manual prints billions; the multiplier is a
// tunable so no code file carries a bare 1000. A city pays `money.cityIncome` millions a round.
export function millionsPerBillion() {
  return Number(rules().money?.perBillion);
}

export function cityIncome() {
  return Number(rules().money?.cityIncome);
}

// PB-151: the original clamps a side's cash to 0..60000 units (FUN_23aa_0cba @ 23aa:0cba,
// decompiled.c 17186-17206). In millions that ceiling is `money.maxBillions` x perBillion =
// 1500 b. `null` when the tunable is missing, so a caller never reads a silent 0 as a cap.
export function maxCash() {
  const billions = Number(rules().money?.maxBillions);
  const per = millionsPerBillion();
  if (!Number.isFinite(billions) || !Number.isFinite(per)) return null;
  return billions * per;
}

// PB-150: income is paid on the original's expression (count(type 4) + max(0, count(type 1) +
// count(type 2) - 1)), so there is no per-kind "capital pays" flag to read. Retired with the rule.

// PB-155: when a type-3 base or a type-4 city changes hands, the capturing side is paid 80 raw
// units = 2 b (FUN_1c0d_02ce @ 1c0d:02ce, decompiled.c 9179-9182). The original's raw unit is a
// 25-million step (80 raw = 2000 million), so `money.captureReward` is stored in millions like
// every other credit. A capital or an oil field pays nothing.
export function captureReward() {
  const value = Number(rules().money?.captureReward);
  return Number.isFinite(value) && value >= 0 ? value : 2000;
}

// Whether an aircraft away on a mission survives the capture of its base. Q50(a), UNVERIFIED: the
// manual's p.10 "City Conquest" rule covers a plane BASED on the captured strip and says nothing
// about one already in the air, so this is the remake's choice and not a recovered rule. `false` is
// the remake's current behaviour (PM ruling, rooms 5031/5045): the engine has no airborne position -
// a plane on a mission keeps its base cell and `inactiveUntil` is its only marker - so it dies with
// the base. Flip it only when a DOSBox experiment shows the original spares the plane.
export function missionedSurvivesCapture() {
  return rules().air?.missionedSurvivesBaseCapture === true;
}

// A price in integer millions, converted from the manual's billions. A kind with no price has no
// entry at all: undefined, not null, so a caller cannot mistake "unknown" for a free unit.
export function priceOf(kind) {
  const table = rules().prices || {};
  if (!Object.hasOwn(table, kind)) return undefined;
  const billions = Number(table[kind]);
  const factor = millionsPerBillion();
  if (!Number.isFinite(billions) || !Number.isFinite(factor)) return undefined;
  return Math.round(billions * factor);
}

// What an era sells, in the config's order. An era with no roster entry sells nothing rather than
// falling back to a code-side list; the roster is data.
export function rosterFor(era) {
  const table = rules().rosters || {};
  const key = String(era ?? "");
  return Array.isArray(table[key]) ? table[key].map(String) : [];
}

export function sourceOf(path) {
  const sources = rules().sources || {};
  return path.split(".").reduce((node, key) => (node && Object.hasOwn(node, key) ? node[key] : undefined), sources);
}

// The readiness constants, DECODED from FUN_2dfc_1874 @ 2dfc:1874 (PB-154). The accessor keeps
// them in one place and defaults them only when the block is missing. There is no placement reach
// any more - D-019 puts land on a friendly city/base cell and ships on a friendly dock, both exact.
export function readinessRules() {
  const block = rules().readiness || {};
  const number = (value, fallback, min) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= min ? n : fallback;
  };
  return {
    // The original's Euclidean d^2 test against the build site: d^2 < 401 (radius 20 cells).
    radiusSq: Math.floor(number(block.radiusSq, 401, 1)),
    // floor(price_b * 80 / 3): a JSON number cannot hold 80/3 exactly, so the pair is carried.
    priceScaleNumerator: number(block.priceScaleNumerator, 80, 0),
    priceScaleDenominator: number(block.priceScaleDenominator, 3, 1),
    // caps = capitalBase + owned capitals (type 1/2). The original's `1 +` is this base.
    capitalBase: Math.floor(number(block.capitalBase, 1, 1)),
    // PB-155: a captured type-3/type-4 site is unready for 15 rounds (0x10ae[site] = 15 at
    // 1c0d:02ce, decompiled.c 9169). This is a timer write, not a pooled production.
    captureRounds: Math.floor(number(block.captureRounds, 15, 0)),
  };
}

// PB-245: peacetime (manual printed p.31-32). Two numbers the page never prints, and neither of
// them is invented here. PB-507 replaced the UNVERIFIED round count with the MEASURED wall clock:
// `mandatoryUnits` is keyed by scenario because the exe seeds DS:0x157E per scenario (7646 in 1986,
// 19115 in 2023, none in 1942), `unitsPerSecond` is the decrement measured live (59.17), and
// `displayUnitsPerSecond` is the readout's own divisor (63.717 = 59.17 / 0.926, the display's
// measured 0.926x rate). A scenario with no key has no window at all.
export function peaceRules() {
  const block = rules().peace || {};
  const raw = block.mandatoryUnits;
  const units = {};
  if (raw && typeof raw === "object") {
    for (const [scenario, value] of Object.entries(raw)) {
      if (String(scenario).startsWith("_")) continue;
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) continue;
      units[String(scenario)] = Math.floor(n);
    }
  }
  const positive = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  // T-035 (RE-E4 §2): peacetime income is a flat amount PER TICK at a fixed tick rate, measured in
  // the original - `FUN_15f4_0cdc @ 15f4:0cdc` pays a flat 10 money units per call, and capture A's
  // +20/s is two calls a second. It is NOT a multiplier over the wartime payday: the cold war runs
  // no round to multiply. A missing or non-positive value pays nothing rather than inventing a
  // rate; the shipped numbers live in config/game.json and carry their own source line.
  const perTick = Number(block.cashPerTick);
  const ticks = Number(block.ticksPerSecond);
  // `FUN_15f4_0cdc` pays the flat amount only while the side's money is under 20000 original units
  // (500,000 port units) - the cold-war tick has a ceiling, unlike the clamped payday.
  const cap = Number(block.cashPerTickCap);
  return {
    mandatoryUnits: units,
    unitsPerSecond: positive(block.unitsPerSecond),
    displayUnitsPerSecond: positive(block.displayUnitsPerSecond),
    cashPerTick: Number.isFinite(perTick) && perTick > 0 ? perTick : 0,
    ticksPerSecond: Number.isFinite(ticks) && ticks > 0 ? ticks : 0,
    cashPerTickCap: Number.isFinite(cap) && cap > 0 ? cap : null,
  };
}

// The placement forgiveness values (T-017). The rule itself is a site kind (D-019, placement.mjs);
// these two blocks only say how big the click target and the painted box are, so a page can be
// forgiving without inventing a rule the original never had. Defaults live here only so a config
// without the block still plays; the shipped values are in config/game.json.
export function placementRules() {
  const block = rules().placement || {};
  const number = (value, fallback, min) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= min ? n : fallback;
  };
  const snap = block.snap || {};
  const box = block.box || {};
  const footprint = block.footprint || {};
  return {
    rule: String(block.rule || "friendly-site"),
    // D-026: which site kinds carry a painted block. A list in the config, never a frozen array in
    // the placement code, so the painter's branch has one statement of record.
    footprintKinds: Array.isArray(footprint.kinds) && footprint.kinds.length
      ? footprint.kinds.map(String)
      : ["city", "capital", "base"],
    footprintRule: String(footprint.rule || "any-footprint-cell-counts-as-the-site"),
    footprintQ54: typeof footprint.q54 === "string" ? footprint.q54 : "",
    footprintQ45: typeof footprint.q45 === "string" ? footprint.q45 : "",
    footprintFrame: typeof footprint.frame === "string" ? footprint.frame : "",
    // D-026/Q45: the measured refusal, stated in words. The cell itself is subtracted by
    // footprintCells through footprintMeasuredNotCity below.
    footprintDeviation: typeof footprint.deviation === "string" ? footprint.deviation : "",
    footprintGate: typeof footprint.gate === "string" ? footprint.gate : "",
    // D-026/Q45: the cells the ORIGINAL's own placement check refused inside a painted block, keyed
    // by site id. Carried as measured data, not as a rule: one cell, Washington (80,44).
    footprintMeasuredNotCity: footprint.measuredNotCity && typeof footprint.measuredNotCity === "object"
      ? footprint.measuredNotCity
      : {},
    footprintMeasuredNotCitySource: typeof footprint.measuredNotCitySource === "string"
      ? footprint.measuredNotCitySource
      : "",
    snapPx: number(snap.px, 12, 0),
    snapCells: Math.max(0, Math.floor(number(snap.cells, 2, 0))),
    boxPx: number(box.px, 10, 0),
    snapSource: typeof snap.source === "string" ? snap.source : "",
    boxSource: typeof box.source === "string" ? box.source : "",
  };
}

export function sightCells() {
  return Number(rules().sightCells);
}

// --- PB-762: the sight radius is a per-class table, not one number ---------------------------
//
// The original reads it in FUN_194c_0832 (`194c:0832`, decompiled.c 7395-7550): the viewer's kind
// (`0x906 & 0xf`) indexes the class map at DS:0x194c, and the range is that class's byte in column 5
// of the 6x6 matrix at DS:0x1956 (`DS:[class*6 + 0x195b]`), read at `194c:7463` (site sweep) and
// `194c:7494` (piece sweep). The compare is `FUN_188b_0216` - a SQUARED distance - so a hit is
// `<=` and the numbers are dist2, not cells. The exe's bytes: 26, 10, 17, 26, 37, 20 for classes
// 0-5, with classes 0-4 reachable from the piece kinds (kind 5/6 is cargo, 7 submarine, 8 cruiser,
// 9 carrier). Class 5 has no reachable piece kind: it is the table's own sixth row.
//
// The six numbers are NOT copied into config: column 5 is a column of the same 6x6 matrix the combat
// table already carries (combat.measured.value.rangeMatrix.classes), so this reads it there. A second
// literal list would drift from the matrix the moment either one moved, and the byte is one byte.
//
// AIRCRAFT are not in the table and cannot be: planes live in their own array in the original (x
// word 0xf5e, y byte 0x1006, type/owner 0x1102) and no read site of this lane is reachable from one
// (PB-752, docs/re/DOSBOX_DERIVATIONS.md). An aircraft viewer therefore keeps `sightCells` (8,
// Chebyshev) as a labelled deviation until the DOSBox recon run settles it.
export function sightRadiusClasses() {
  const rows = combatRules().rangeMatrix;
  if (!Array.isArray(rows) || rows.length < 6) return null;
  const out = [];
  for (let cls = 0; cls < 6; cls += 1) {
    const row = rows[cls];
    if (!Array.isArray(row) || row.length < 6) return null;
    const value = Number(row[5]);
    if (!Number.isFinite(value) || value < 0) return null;
    out.push(value);
  }
  return out;
}

// The viewer's range class: the exe's own class map, with cargo folded in. A transport in this port
// is one piece carrying `transport` (PB-202, PB-625); the original's cargo is kinds 5/6, class 1.
// DS:0x194c is TEN bytes (file 0x341fc: 00 00 00 00 00 01 01 02 03 04), so kind 10 or 11 has no class
// here and gets null - not the >=5 fallback combat's engage table uses, which is a different read
// (PB-763). A kind the map does not name is a viewer with no table lane, and `insideSight` sends it
// down the aircraft stand-in rather than inventing a radius.
export function sightClassOf(piece) {
  if (!piece) return null;
  if (piece.transport === true) return 1;
  const spec = rules().sightRadius;
  const map = spec && spec.classOf;
  if (!map || typeof map !== "object") return null;
  const cls = Number(map[String(piece.kind)]);
  return Number.isInteger(cls) ? cls : null;
}

// The viewer's own radius in dist2, or null when the piece is not in the table (an aircraft).
export function sightRadius2(piece) {
  const classes = sightRadiusClasses();
  const cls = sightClassOf(piece);
  if (!classes || cls === null || cls < 0 || cls >= classes.length) return null;
  return classes[cls];
}

// FUN_188b_0216 (`188b:0216`, decompiled.c 6494-6519): |dx| > 0xa0 wraps by 0x140, then the squared
// distance, which the sweep compares with `<=`. The board is 320 wide, so the wrap is the shorter way
// round the cylinder - the same `min(dx, CELL_W - dx)` the port's Chebyshev helper uses in X.
export function distance2(a, b) {
  const rawX = Math.abs(Number(a && a.x) - Number(b && b.x));
  const dx = Math.min(rawX, CELL_W - rawX);
  const dy = Math.abs(Number(a && a.y) - Number(b && b.y));
  return dx * dx + dy * dy;
}

function sightGap(a, b) {
  const rawX = Math.abs(Number(a && a.x) - Number(b && b.x));
  const dx = Math.min(rawX, CELL_W - rawX);
  return Math.max(dx, Math.abs(Number(a && a.y) - Number(b && b.y)));
}

// The one sight predicate: `from` is the viewer, and its own kind decides the radius. Every writer
// and reader of sight (the seat view, the discovery sweep, the round log, escort screening) calls
// this, so a piece cannot see one distance on the map and another in the log.
export function insideSight(from, to) {
  const r2 = sightRadius2(from);
  if (r2 === null) return sightGap(from, to) <= sightCells();
  return distance2(from, to) <= r2;
}

export function enemyRouteSteps() {
  return Number(rules().enemyRouteSteps);
}

// PB-236: the size cut behind manual p.30's "only large countries make it known that they have
// received foreign aid". The manual prints no cut, so this is a STAND-IN in config
// (`loyalty.announceFromCities`) and not a constant here. A nation with AT LEAST this many cities
// is large and its gift is public; below it the gift is quiet.
//
// A cut that cannot be read returns null and the round log announces NOTHING: the log cannot tell a
// large nation from a small one, and inventing public knowledge is worse than staying silent. The
// suite pins the shipped value, so a deleted or non-integer key reds in the node suite rather than
// quietly muting the rule forever.
export function announceFromCities() {
  const cfg = rules().loyalty || {};
  const value = Number(cfg.announceFromCities);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : null;
}

// --- combat block (T-003) -------------------------------------------------------------------
//
// Every number the strength model uses lives in config.combat, and every key there carries its
// own `source` string. A key with a `{ value, source }` shape is read through `combatValue`;
// `combatSource` is what the AC that forbids an unsourced tunable reads back.
export function combatBlock() {
  return rules().combat || {};
}

export function combatKeys() {
  return Object.keys(combatBlock());
}

export function combatValue(key, fallback = null) {
  const entry = combatBlock()[key];
  const value = entry && typeof entry === "object" && Object.hasOwn(entry, "value") ? entry.value : entry;
  return value === undefined || value === null ? fallback : value;
}

export function combatSource(key) {
  const entry = combatBlock()[key];
  const source = entry && typeof entry === "object" ? entry.source : undefined;
  return typeof source === "string" ? source : "";
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

// One object per config load, cached against the config object itself. combatRules() is read in
// the hot paths - every piece's strength default, every engagement range - and rebuilding six
// objects per read was measurable in the 1000-room bench. resetRules() makes a new config object,
// so the cache follows an edit without a second key.
const combatCache = new WeakMap();

export function combatRules() {
  const config = rules();
  const cachedCombat = combatCache.get(config);
  if (cachedCombat) return cachedCombat;
  const damage = combatValue("baseDamage", {}) || {};
  const sea = combatValue("seaRangeCells", {}) || {};
  const attrition = combatValue("attritionPerRound", {}) || {};
  // The damage table the original actually indexes: 9x9, attacker*9 + target, read straight out of
  // measured.combat.damageMatrix.rows so there is only ever one copy of these 81 bytes. `damageKind`
  // maps the remake's kind names to the original kind byte; kind 3 is "entrenched infantry" and is
  // used as the DEFENDER's column when a land piece is dug in (the entrench discount lives in that
  // column, not in a multiplier).
  const measured = combatValue("measured", {}) || {};
  const matrixSpec = measured.damageMatrix || {};
  const damageMatrix = Array.from({ length: 10 }, () => new Array(10).fill(0));
  for (const [code, row] of Object.entries(matrixSpec.rows || {})) {
    const attacker = Number(code);
    if (!Number.isInteger(attacker) || attacker < 1) continue;
    if (!Array.isArray(row)) continue;
    for (let target = 1; target < 10 && target < row.length; target++) {
      damageMatrix[attacker][target] = Math.max(0, finiteNumber(row[target], 0));
    }
  }
  const damageKind = {};
  for (const [code, name] of Object.entries(matrixSpec.kinds || {})) {
    const id = Number(code);
    if (!Number.isInteger(id) || id < 1) continue;
    damageKind[String(name)] = id;
  }
  // Kind 9 (carrier) as a target has no column inside its row: the original reads a*9+9, which is
  // the next row's column 0. The dumped bytes are recorded in kindNineColumn; nothing is computed
  // from a row that does not contain them.
  const kindNine = {};
  for (const [code, value] of Object.entries(matrixSpec.kindNineColumn || {})) {
    const id = Number(code);
    if (Number.isInteger(id) && id > 0) kindNine[id] = Math.max(0, finiteNumber(value, 0));
  }
  // PB-348: the air strike's sea loss is chosen by the target's kind (decompiled.c 8795-8814), and
  // the per-kind table already lives in measured.combat.airStrike.shipDamage. It is read here, once,
  // so air.mjs indexes the same object the report cites instead of carrying a second copy of
  // 34/34/34/25/25. The two single-factor levers this replaced (airStrikeLandFactor for land,
  // airStrikeSeaAmount for every hull) are retired: one rounded 49 up to 50 and the other gave a
  // cruiser three-strike survivability it does not have (docs/re/COMBAT.md s6, s9 item 1).
  const airStrikeShipDamage = {};
  for (const [code, value] of Object.entries((measured.airStrike || {}).shipDamage || {})) {
    const kind = Number(code);
    if (!Number.isInteger(kind) || kind < 1) continue;
    airStrikeShipDamage[String(kind)] = Math.max(0, finiteNumber(value, 0));
  }
  // PB-349 (D11): the militia is two numbers, not one - 2 on an enemy-owned site and 20 on an
  // UNOWNED one until the capture lands (FUN_1c0d_00b4 9056-9077, docs/re/COMBAT.md s5 :228-231).
  // measured.combat.militia already records both (enemySite / neutralSite); they are read here so
  // the runtime carries no second copy of the pair. `militiaDamage` stays the enemy-site value the
  // rest of the config names, so a reader who looks for "the militia number" still finds it.
  const militiaNeutralDamage = Math.max(0, finiteNumber((measured.militia || {}).neutralSite,
    finiteNumber(combatValue("militiaDamage"), 0)));
  const maxStrength = Math.max(1, finiteNumber(combatValue("maxStrength"), 100));
  // PB-355 (b2): the 0x1996 per-terrain byte, unchanged. The militia's pin store tests it directly
  // (`CMP byte ptr [BX+0x1996],0x80`, 1c0d:0197, BX = the terrain the occupant stands on), so the
  // runtime reads the same dumped 15 bytes the attrition rows read instead of a second literal.
  const attritionTableBytes = Array.isArray((measured.attritionTable || {}).bytes)
    ? measured.attritionTable.bytes.map((value) => Math.max(0, Math.floor(finiteNumber(value, 0))))
    : [];
  // PB-613: the exchange's move-point bill. `0x6fe` holds the pass budget the crawler refills from
  // DS:0x19a6; a landed shot takes the RAW matrix byte off the attacker (halved when it is a tank)
  // and the same byte off the target, floored at -25. The runtime keeps the budget table at
  // measured.pieceTable.kindAllowance - one copy, read by kindAllowance() below - and this block
  // carries only the switches and the floor.
  const exchangeMoveLoss = (() => {
    const spec = combatValue("exchangeMoveLoss") || {};
    return {
      enabled: spec.enabled !== false,
      halveForTank: spec.halveForTank !== false,
      floorPoints: Math.max(0, Math.floor(finiteNumber(spec.floorPoints, 25))),
    };
  })();
  const built = {
    maxStrength,
    exchangeMoveLoss,
    shotEveryRounds: Math.max(1, Math.floor(finiteNumber(combatValue("shotEveryRounds"), 2))),
    baseDamage: Object.fromEntries(Object.entries(damage).map(([kind, value]) => [kind, Math.max(0, finiteNumber(value, 0))])),
    damageMatrix,
    damageKind,
    kindNine,
    // PB-202: the damage-table row a transport is read as. A land piece in water keeps its land
    // kind, and that kind's column in a submarine's row is 0, so the fight never fired. The sea
    // cargo class (0x194c class 1) is what the table has rows for.
    transportDamageKind: Math.max(0, Math.floor(finiteNumber(combatValue("transportDamageKind"), 5))),
    // PB-609: the cargo rows. The exe's land hull at sea carries kind 5 for INFANTRY cargo and 6 for
    // a TANK (boarding is a +4 on the nibble, landing a -4: FUN_16ee_0008 :5279/:5307), so the
    // damage row follows the cargo, not one constant. The base above stays for a cargo with no name.
    transportDamageKindByCargo: (() => {
      const map = combatValue("transportDamageKindByCargo") || {};
      const out = {};
      for (const [name, value] of Object.entries(map)) out[String(name)] = Math.max(0, Math.floor(finiteNumber(value, 0)));
      return out;
    })(),
    flankMultiplier: Math.max(1, finiteNumber(combatValue("flankMultiplier"), 1)),
    rearMultiplier: Math.max(1, finiteNumber(combatValue("rearMultiplier"), 1)),
    entrenchDamageFactor: finiteNumber(combatValue("entrenchDamageFactor"), 1),
    entrenchRounds: Math.max(0, Math.floor(finiteNumber(combatValue("entrenchRounds"), 0))),
    landEngageCells: Math.max(1, Math.floor(finiteNumber(combatValue("landEngageCells"), 1))),
    // PB-204: the 0x1956 range matrix, as measured (values are SQUARED distance thresholds, not
    // cell counts). Carried here so combat.mjs reads the one copy in config instead of holding a
    // second 5/10/17 literal that could drift from the table it came from.
    rangeMatrix: Array.isArray(measured.rangeMatrix && measured.rangeMatrix.classes)
      ? measured.rangeMatrix.classes.map((row) => (Array.isArray(row) ? row.map((v) => Math.max(0, finiteNumber(v, 0))) : []))
      : null,
    seaRangeCells: Object.fromEntries(Object.entries(sea).map(([kind, value]) => [kind, Math.max(0, Math.floor(finiteNumber(value, 0)))])),
    attritionPerRound: Object.fromEntries(Object.entries(attrition).map(([terrain, value]) => [terrain, Math.max(0, finiteNumber(value, 0))])),
    attritionFloor: Math.min(1, Math.max(0, finiteNumber(combatValue("attritionFloor"), 0))),
    repairPerRound: Math.max(0, finiteNumber(combatValue("repairPerRound"), 0)),
    airStrikeShipDamage,
    paradropLoss: Math.min(1, Math.max(0, finiteNumber(combatValue("paradropLoss"), 0))),
    bombardFloor: Math.min(1, Math.max(0, finiteNumber(combatValue("bombardFloor"), 0))),
    militiaDamage: Math.max(0, finiteNumber(combatValue("militiaDamage"), 0)),
    militiaNeutralDamage,
    // PB-355 (b2): the 0x1996 bytes, for the pin store's terrain guard (1c0d:0197).
    attritionTableBytes,
    pinRounds: Math.max(0, Math.floor(finiteNumber(combatValue("pinRounds"), 0))),
    // PB-380 (PM 14603 (3)): the militia pin is a METER store, not a flag. FUN_1c0d_00b4 writes
    // 0xfff6 (-10) into the occupant's 0x6FE word (decompiled.c 9061-9063); the walk then stands
    // only while the additive refill has not carried the store back over the terrain price. The
    // PINNED flag the port still sets is the manual's p.23 status word, never a movement veto.
    pinMovePoints: Math.floor(finiteNumber(combatValue("pinMovePoints"), -10)),
  };
  combatCache.set(config, built);
  return built;
}

// A ranged value for one sea kind. A 0 in the file means "never recovered"; the land range is
// then the floor, so a hull still fights at contact range instead of being unable to shoot.
export function seaRangeFor(kind, combat = null) {
  combat = combat || combatRules();
  const range = combat.seaRangeCells[String(kind)] || 0;
  return range > 0 ? range : combat.landEngageCells;
}

// How much of the config is a stand-in rather than a recovered figure, for the UI and for a
// report. README prose is not a source: this reads only the block.
export function combatUnmeasured() {
  const out = [];
  for (const key of combatKeys()) {
    if (/UNMEASURED|STAND-IN/i.test(combatSource(key))) out.push(key);
  }
  return out;
}


// Opening cash. `startPool[era]` is the player's own side, in billions, recovered from Monitor
// Four on the running original (docs/re/START_MONEY.md); it is not the p.28 "9", which is a
// mid-game snapshot. An era the original never let us read keeps a labelled stand-in in config
// rather than a number invented here, so this function has no fallback but 0.
export function startPool(era) {
  const table = rules().startPool || {};
  const billions = Number(table[String(era)]);
  const factor = millionsPerBillion();
  return Number.isFinite(billions) && Number.isFinite(factor) ? billions * factor : 0;
}

// The opponent's starting-money spinner (Manual p.17: "For all scenarios, you are allowed to
// adjust the amount of money with which your opponent begins the game"). It is a different number
// from the player's pool - 1942 starts the player at 50b with the spinner on 030 - so it is
// stored separately, per era, because the default is not constant (010 in 1918, 030 in 1942).
// Every era carries the spinner, 2023 included; 2023's 600 default is CAPTURED (PB-265:
// docs/captures/startmoney-2023-blue-spinner-default.png reads 6/0/0, two walks byte-identical)
// and keeps the opponent's p.16 large pool.
export function handicapSpec() {
  const block = rules().handicap || {};
  const min = Number(block.min);
  const max = Number(block.max);
  const step = Number(block.step);
  return {
    unit: String(block.unit || "billion"),
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 999,
    step: Number.isFinite(step) && step > 0 ? step : 1,
    defaults: { ...(block.default || {}) },
  };
}

// The era's spinner default in billions, or null where config records no spinner value.
export function handicapDefault(era) {
  const value = handicapSpec().defaults[String(era)];
  const number = Number(value);
  return value === null || value === undefined || !Number.isFinite(number) ? null : number;
}

// What the opponent's pool opens at. With a spinner value the opponent gets it; without one the
// opponent gets the same pool the player does.
export function opponentPool(era, spinnerBillions = null) {
  const factor = millionsPerBillion();
  if (spinnerBillions !== null && spinnerBillions !== undefined) {
    const value = Number(spinnerBillions);
    if (Number.isFinite(value) && Number.isFinite(factor)) return value * factor;
  }
  return startPool(era);
}

// --- opponent level and the bot's two levers (T-032 Part B) --------------------------------
//
// The original's setup lists five computer opponents in DS:0x4fea order, plus ANOTHER HUMAN as
// entry zero (T-032 Part A, docs/re/AI.md). The lobby, the server's validation and the node tests
// all read this one table; nothing types the names a second time.
export function botSpec() {
  const block = rules().bot || {};
  return block && typeof block === "object" ? block : {};
}

export function opponents() {
  const list = Array.isArray(botSpec().opponents) ? botSpec().opponents : [];
  return list
    .filter((row) => row && Number.isInteger(Number(row.level)))
    .map((row) => ({
      level: Number(row.level),
      name: String(row.name || ""),
      label: String(row.label || ""),
      order: Number.isFinite(Number(row.order)) ? Number(row.order) : Number(row.level),
    }))
    .sort((a, b) => a.order - b.order);
}

// The five playable computer levels, in the order the original's setup printed them. ANOTHER
// HUMAN is level 0 and is a two-human seat, not a computer opponent.
export function opponentLevels() {
  return opponents().filter((row) => row.level >= 1).map((row) => row.level);
}

export function defaultOpponentLevel() {
  const value = Number(botSpec().defaultLevel);
  const levels = opponentLevels();
  return Number.isInteger(value) && levels.includes(value) ? value : (levels[2] ?? 3);
}

// Normalises a requested level. Returns null for anything that is not one of the five computer
// levels; the caller decides whether null means "default" or "refuse".
export function opponentLevelOf(value) {
  const level = Number(value);
  return Number.isInteger(level) && opponentLevels().includes(level) ? level : null;
}

export function opponentName(level) {
  const row = opponents().find((entry) => entry.level === Number(level));
  return row ? row.name : null;
}

// PB-312 (manual p.35 l.1126-1137): the original's Switch Sides works "in a solo game or a game
// against 'no opponent'". A game against NO OPPONENT is a third setup choice, not the two-human
// entry zero (ANOTHER HUMAN, a linked second player) and not a level-1 computer: no seat at all is
// given to the machine, so neither side is ever ordered by it. The page types neither the sentinel
// nor the name; both come from config/game.json through /api/setup, so the lobby, the server's own
// validation and the node legs read one table.
export function noOpponentSpec() {
  const block = botSpec().none;
  if (!block || typeof block !== "object") return null;
  const value = String(block.value || "").trim();
  if (!value) return null;
  return {
    value,
    name: String(block.name || "NO OPPONENT"),
    label: String(block.label || ""),
  };
}

// A request names "no opponent" by the config's own sentinel - never by a level number, so the five
// computer levels and the two-human entry keep their meanings.
export function isNoOpponent(value) {
  const spec = noOpponentSpec();
  return Boolean(spec) && value !== undefined && value !== null && String(value) === spec.value;
}

// The seat the machine does NOT take in a no-opponent game. It is the layout sandbox's own kind
// (`none`): a side on the board with nobody holding it.
export function noOpponentSeatName() {
  return "No opponent";
}

// 0xe94c = level*2 - 4 (DECODED, T-032 Part A). Zero for level 2 by the bytes, not by omission.
export function spareActionBudget(level) {
  const spec = botSpec().spareActionBudget || {};
  const normalized = opponentLevelOf(level);
  if (normalized === null) return 0;
  const multiplier = Number.isFinite(Number(spec.multiplier)) ? Number(spec.multiplier) : 2;
  const offset = Number.isFinite(Number(spec.offset)) ? Number(spec.offset) : -4;
  return Math.max(0, normalized * multiplier + offset);
}

// FUN_107e_0bd6 allows at most THREE successful actions per pass, at EVERY level: local_c is
// incremented once per success (decompiled.c 1188, 1192, 1195, 1199) and the site loop exits on
// `(2 < local_c) || (9 < local_8)` (1202), with local_8 counting site visits (1203). The body
// reads neither 0xe94c nor 0x1a0, so the three is a constant, not a level budget.
export function spareActionPassCap() {
  const value = Number(botSpec().spareActionPassCap);
  return Number.isInteger(value) && value > 0 ? value : 3;
}

// 0xe94c = level*2 - 4, SET ONCE per game when `1 < 0x1a0` (decompiled.c 13231-13232, and the same
// routine decompiled a second time at 15157-15158), so level 1 never sets it and levels 2-5 start at
// 0/2/4/6. The setter's only caller is the new-game setup routine FUN_20b1_01b6, whose only caller
// is main_game_loop (23); the play loop it hands off to (FUN_1000_01da(7), 26-28) never writes
// 0xe94c, and nothing resets it on a turn boundary — the pool is match-long. It is the ARMY pass's repeat
// allowance, not the defence pass's: `ai_turn_process @ 107e:3bd0` (3230-3422) dispatches a mission
// and, on success, decrements 0xe94c while it is nonzero (3415) WITHOUT recording the destination
// cell; the cell is recorded only when the counter is already zero (3410-3412), and a recorded cell
// is struck out of the next iteration's candidate table (3392-3400, the 0xf at 3398). The buy
// spends the same counter and never refuses on it (1649-1651). `FUN_107e_0bd6` (1126-1268) reads
// neither 0xe94c nor 0x1a0, so the defence pass is the same at every level.
export function dispatchRepeatPool(level) {
  return spareActionBudget(level);
}

// How many dispatches one destination cell can take in a turn. The raw pool plus one is 1/3/5/7 at
// levels 2-5, but the pass itself ends at three: 1216-1218 enters the army pass only while
// `local_c < 3` and hands it `3 - local_c`, which already carries the buy and the defence pass, and
// every dispatch is added back (1218). The reachable figure is therefore
// `min(1 + pool, 3 - spent)` — 1/3/3/3 at levels 2-5 on a fresh pool with nothing else spent, fewer
// after a buy or a defence. `spent` is the number of pass actions already taken this turn, and
// `pool` is 0xe94c as it stands: seeded once at new-game setup and spent down over the match, NOT
// reset per turn (see dispatchRepeatPool). The old per-turn reset was a stand-in and is retired.
export function dispatchRepeatLimit(level, spent = 0, pool = dispatchRepeatPool(level)) {
  const taken = Math.max(0, Math.floor(Number(spent) || 0));
  const room = Math.max(0, spareActionPassCap() - taken);
  const left = Math.max(0, Math.floor(Number(pool) || 0));
  return Math.min(1 + left, room);
}

export function botAttackRangeCells() {
  const value = Number(botSpec().attackRangeCells);
  return Number.isFinite(value) && value > 0 ? value : 30;
}

export function forceAdvantageUnits() {
  const value = Number(botSpec().forceAdvantageUnits);
  return Number.isFinite(value) ? value : 11;
}

export function botThreatRadii() {
  const spec = botSpec();
  const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
  return {
    capital: positive(spec.capitalThreatRadius, 25),
    ownSite: positive(spec.ownSiteThreatRadius, 20),
    otherSite: positive(spec.otherSiteThreatRadius, 15),
  };
}

// Every value the remake chose rather than recovered. The T-032 card names the same list; a new
// tuning number must land here and there, not in a comment.
export function botDeviations() {
  const list = botSpec().deviations;
  return Array.isArray(list) ? list.map(String) : [];
}

export function botStandIns() {
  const list = botSpec().standIns;
  return Array.isArray(list) ? list.map(String) : [];
}
