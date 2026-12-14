// PB-633 (c): each era opens on the army the original's layout file places.
//
// 1942 has been graded cell-for-cell since T-013b. 1918 and 1986 had no capture and opened on the
// four-piece fallback (one land piece per seat, one ship per side, labelled UNMEASURED since 13 Nov).
// The original's HQLAYOUT files are static, so tools/pb633_layout.py reads them directly and proves
// its own reader against the 1942 capture first (60/60 records, same order, every cell and kind).
// This node then grades the PORT against those rows, per era:
//
//   1. count and kinds. The spawned pieces are the roster, side for side, cell for cell - no extra,
//      no missing, no different kind.
//   2. legal ground. A sea kind stands on water; a land kind on water is cargo at placement
//      (PB-625's transport bit), and a land kind on land is not cargo.
//   3. the garrison. Every capital the layout puts a piece on has THAT piece, of that side and kind,
//      standing there after openMatch; a capital the layout leaves bare stays bare.
//   4. empty eras. 2023 and 9999 carry no layout file and must open with nothing - a fallback army
//      appearing there would be an invented force, not a measured one. The original's own answer is
//      cited at 20b1:1679e..20b1:16b03 (docs/re/ERA_SETUP.md §9): with no HQLAYOUT the loader returns
//      success and places nothing, so this arm grades the branch, not a guess.
//
// The mutant that removes an era's rows (so the four-piece fallback answers instead) is
// web/test/mutants/pb633_fallback_mutants.py; it requires this node to go red on that arm.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { matchSites, boardPayload, CELL_W } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { DOMAIN_BY_KIND } from "../../server/shop.mjs";
import { layerOf } from "../../server/placement.mjs";

export const name = "pb633_openings";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MEASURED = ["1918", "1986"];
const EMPTY = ["2023", "9999"];

function fail(message) {
  throw new Error("node test pb633_openings: " + message);
}

function table() {
  return JSON.parse(readFileSync(path.join(root, "web", "data", "dispositions.json"), "utf8"));
}

// One board for the spawn and the grade: openMatch stamps cargo against the board it is given, so
// asking the question against a different grid (the RAW terrain, before the site painter turns a
// coastal site's water cells into land) reds a piece that is standing on dry painted ground.
function fresh(era, board) {
  const sites = JSON.parse(JSON.stringify(matchSites(era, board)));
  const match = openMatch(era, sites, { handicapSide: "red", board });
  seedOwners(match);
  return match;
}

function board() {
  const payload = boardPayload();
  if (!payload || !Array.isArray(payload.cells) || payload.cells.length !== 320 * 136) {
    fail("no usable board (" + (payload && payload.cells ? payload.cells.length : "null") + " cells)");
  }
  return payload;
}

const key = (side, kind, x, y) => `${side}|${kind}|${x},${y}`;

function gradeEra(era, sheet, board) {
  const rows = sheet[era];
  if (!rows || !Array.isArray(rows.blue) || !Array.isArray(rows.red)) fail(`${era}: dispositions.json has no army`);
  const terrain = board.cells;
  const match = fresh(era, board);
  const pieces = match.pieces || [];
  const want = [];
  for (const side of ["blue", "red"]) {
    for (const row of rows[side]) {
      if (!row || !row.kind || !Number.isInteger(Number(row.x)) || !Number.isInteger(Number(row.y))) {
        fail(`${era}: ${side} has a malformed disposition row ${JSON.stringify(row)}`);
      }
      want.push({ side, kind: String(row.kind), x: Number(row.x), y: Number(row.y) });
    }
  }
  // 1. count and kinds, both directions.
  const have = new Map();
  for (const unit of pieces) {
    const k = key(unit.side, unit.kind, unit.x, unit.y);
    if (have.has(k)) fail(`${era}: two opening pieces share ${k}`);
    have.set(k, unit);
  }
  const missing = want.filter((row) => !have.has(key(row.side, row.kind, row.x, row.y)));
  const extra = new Map(have);
  for (const row of want) extra.delete(key(row.side, row.kind, row.x, row.y));
  if (missing.length) fail(`${era}: ${missing.length} disposed pieces missing: ${missing.slice(0, 4).map((r) => key(r.side, r.kind, r.x, r.y)).join(" ")}`);
  if (extra.size) fail(`${era}: ${extra.size} pieces have no disposition record: ${[...extra.keys()].slice(0, 4).join(" ")}`);
  if (pieces.length !== want.length) fail(`${era}: spawned ${pieces.length} pieces, the layout holds ${want.length}`);
  if (pieces.length === 4) fail(`${era}: opened on the four-piece fallback, the layout holds ${want.length}`);

  // 2. legal ground, and cargo exactly where PB-625 says. A SEA kind is NOT required to stand on
  // water: the original's layout puts hulls in port on land cells in every era, including the
  // captured 1942 file (red submarine 165,23 and cruiser 160,25), so the rule grades the LAND side
  // of PB-625 and only counts the hulls-in-port as a fact.
  //
  // Aircraft (PB-792) are their own layer and answer their own rule: a plane based on water must
  // stand on one of its OWN side's carriers in the same file, and a plane on dry ground must stand
  // on a site cell. A plane is never cargo and never occupies the ground under it.
  let inPort = 0;
  let onCarrier = 0;
  const carriers = new Set(pieces.filter((unit) => unit.kind === "carrier")
    .map((unit) => `${unit.side}|${unit.x},${unit.y}`));
  // A site's painted footprint is its 3x3 block (D-026), so a berth is a site within one cell of
  // the plane - 22 of PB-792's 28 cells are the record cell itself, 3 are one cell off.
  const berthed = (unit) => (match.sites || []).some((site) => site.kind === "city"
    || site.kind === "capital" || site.kind === "base")
    && (match.sites || []).some((site) => Math.abs(Number(site.x) - unit.x) <= 1
      && Math.abs(Number(site.y) - unit.y) <= 1);
  for (const unit of pieces) {
    const water = Number(terrain[unit.y * CELL_W + unit.x]) <= 2;
    if (layerOf(unit) === "air") {
      if (water) {
        if (!carriers.has(`${unit.side}|${unit.x},${unit.y}`)) {
          fail(`${era}: ${unit.side} aircraft at ${unit.x},${unit.y} is on water with no own carrier there`);
        }
        onCarrier += 1;
      } else if (!berthed(unit)) {
        fail(`${era}: ${unit.side} aircraft at ${unit.x},${unit.y} is on dry ground with no site footprint to base at`);
      }
      if (unit.transport === true) fail(`${era}: ${unit.side} aircraft at ${unit.x},${unit.y} was stamped cargo`);
      continue;
    }
    const domain = DOMAIN_BY_KIND[unit.kind] || unit.domain;
    if (domain === "sea") {
      if (!water) inPort += 1;
      continue;
    }
    if (water && unit.transport !== true) fail(`${era}: ${unit.side} ${unit.kind} at ${unit.x},${unit.y} is on water and not cargo`);
    if (!water && unit.transport === true) fail(`${era}: ${unit.side} ${unit.kind} at ${unit.x},${unit.y} is cargo on dry ground`);
  }

  // 3. the garrison: every capital cell, against the rows the layout puts there.
  const bySite = new Map((match.sites || []).map((site) => [Number(site.id), site]));
  const capitals = (match.capitalSet && Array.isArray(match.capitalSet.list)) ? match.capitalSet.list : [];
  if (!capitals.length) fail(`${era}: the match names no capitals`);
  const garrison = [];
  for (const capital of capitals) {
    const site = bySite.get(Number(capital.siteId));
    if (!site) continue;
    const roster = want.filter((row) => row.x === Number(site.x) && row.y === Number(site.y));
    const standing = pieces.filter((unit) => layerOf(unit) !== "air"
      && unit.x === Number(site.x) && unit.y === Number(site.y));
    if (roster.length) {
      const ok = roster.some((row) => standing.some((unit) => unit.side === row.side && unit.kind === row.kind));
      if (!ok) fail(`${era}: capital ${capital.name} at ${site.x},${site.y} has no ${roster.map((r) => r.side + " " + r.kind).join(" + ")} garrison`);
      garrison.push(`${capital.name} ${site.x},${site.y} ${standing.map((unit) => unit.side + ":" + unit.kind).join("+")}`);
    } else {
      if (standing.length) fail(`${era}: capital ${capital.name} at ${site.x},${site.y} carries a piece the layout does not place there`);
      garrison.push(`${capital.name} ${site.x},${site.y} bare`);
    }
  }

  const kinds = {};
  for (const unit of pieces) kinds[unit.side + ":" + unit.kind] = (kinds[unit.side + ":" + unit.kind] || 0) + 1;
  return {
    era,
    pieces: pieces.length,
    blue: pieces.filter((unit) => unit.side === "blue").length,
    red: pieces.filter((unit) => unit.side === "red").length,
    cargo: pieces.filter((unit) => unit.transport === true).length,
    inPort,
    onCarrier,
    kinds,
    garrison,
  };
}

export async function run() {
  const sheet = table();
  const grid = board();
  const report = [];
  for (const era of MEASURED) report.push(gradeEra(era, sheet, grid));
  for (const era of EMPTY) {
    if (sheet[era]) fail(`${era}: dispositions.json carries an army for an era with no layout file`);
    const match = fresh(era, grid);
    if ((match.pieces || []).length !== 0) {
      fail(`${era}: opened with ${match.pieces.length} pieces but has no layout file`);
    }
    report.push({ era, pieces: 0, note: "no layout file; opens empty" });
  }
  for (const row of report) console.log("pb633 " + JSON.stringify(row));
  console.log("PB633_OPENINGS_OK " + report.map((row) => row.era + "=" + row.pieces).join(" "));
  return report;
}
