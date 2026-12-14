// PB-792: each era opens with the original's own starting aircraft.
//
// PB-633 read the ARMY out of HQLAYOUT.<era><side> and proved the reader against the 1942 capture.
// The same files carry a second section the loader reads immediately after the army - FUN_20b1_2688
// (decompiled.c 14411-14505): a count byte at 0x1f, then per record THREE bytes handed to
// `FUN_1eb5_000c(5, 5, x hi, x lo, y)`. Verb 5 is "new unit" and the literal 5 is the aircraft row
// of the 0x906 table (the buy order config/game.json carries: 0 infantry, 1 tank, 2 submarine,
// 3 cruiser, 4 carrier, 5 aircraft), so the frame is [x hi][x lo][y] with no kind byte and no
// second cell copy - unlike the army's 7 bytes.
//
// What this node grades, per era:
//   (a) COUNTS. The table holds exactly the aircraft the files hold: 1918 none, 1942 7 blue / 9 red,
//       1986 6 / 6. Pinned as literals (the read is static, the files do not change) AND equal to
//       the per-file provenance block, so a row dropped from the data file or from the block reds.
//   (b) SHAPE. Every air row is kind `aircraft`, domain `land` - the exact shape a purchase gives a
//       plane (economy's DOMAIN_BY_KIND) - on integer cells.
//   (c) SPAWN. openMatch places them as aircraft: layerOf() == "air", inactiveRounds() == 0 at
//       round 0 (the original's layout has no readiness byte), ids inside the `:open:` namespace,
//       and the plane does not occupy the ground: a ground piece stands on the same cell where the
//       file puts both.
//   (d) BERTH. Every cell is a berth the board can actually base a plane at: that side's own
//       carrier on the cell, or a city/capital/base site within one cell (a site paints a 3x3
//       block, D-026). 22 of the 28 cells are the site's record cell, 3 are one cell off, 3 are
//       carriers. A plane in the middle of the ocean reds.
//   (e) EMPTY ERAS. 1918's files carry no air section and 2023/9999 have no layout file at all, so
//       they carry no rows and spawn no aircraft. A row appearing there would be an invented force.
//   (f) THE FILES, when the licensed tree is present. Re-decodes the count at 0x1f and the 3-byte
//       records straight from the bytes - independently of the python tool - and requires the
//       committed md5s to match. Off a licensed host this arm reports SKIPPED and does not pass.
//
// Mutants: web/test/mutants/pb792_starting_air_mutants.py (drop a side's rows, move a cell off every
// berth, relabel a plane as a tank, and make the PORT skip aircraft rows).
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { matchSites, boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { isAircraft, inactiveRounds } from "../../server/air.mjs";
import { layerOf } from "../../server/placement.mjs";

export const name = "pb792_starting_air";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DATA = path.join(root, "web", "data", "dispositions.json");
const COUNT = { 1942: { blue: 7, red: 9 }, 1986: { blue: 6, red: 6 } };
const FILES = {
  1942: { blue: "HQLAYOUT.100", red: "HQLAYOUT.110" },
  1986: { blue: "HQLAYOUT.200", red: "HQLAYOUT.210" },
};
const LAYOUT_DIR = process.env.OPENCHQ_LAYOUT_DIR || "/mnt/nas/Projects/Command HQ/COMMAND";
const BERTH_KINDS = new Set(["city", "capital", "base"]);

function fail(message) {
  throw new Error("node test pb792_starting_air: " + message);
}

function table() {
  return JSON.parse(readFileSync(DATA, "utf8"));
}

function airRows(sheet, era, side) {
  const rows = sheet[era] && Array.isArray(sheet[era][side]) ? sheet[era][side] : [];
  return rows.filter((row) => row && String(row.kind) === "aircraft");
}

function world() {
  return JSON.parse(readFileSync(path.join(root, "web", "data", "world.json"), "utf8"));
}

function board() {
  const payload = boardPayload();
  if (!payload || !Array.isArray(payload.cells) || payload.cells.length !== 320 * 136) {
    fail("(boot) no usable board (" + (payload && payload.cells ? payload.cells.length : "null") + " cells)");
  }
  return payload;
}

function fresh(era, grid) {
  const sites = JSON.parse(JSON.stringify(matchSites(era, grid)));
  const match = openMatch(era, sites, { board: grid });
  seedOwners(match);
  return match;
}

// (b) every air row is a plane on whole cells, in the shape a purchase gives one.
function gradeShape(sheet, era, report) {
  for (const side of ["blue", "red"]) {
    for (const row of airRows(sheet, era, side)) {
      if (row.domain !== "land") {
        fail(`${era} ${side}: aircraft row at ${row.x},${row.y} has domain ${row.domain}, a purchase gives "land"`);
      }
      if (!Number.isInteger(row.x) || !Number.isInteger(row.y)) {
        fail(`${era} ${side}: aircraft row has a non-integer cell ${row.x},${row.y}`);
      }
      if (row.x < 0 || row.x >= 320 || row.y < 0 || row.y >= 136) {
        fail(`${era} ${side}: aircraft row ${row.x},${row.y} is off the board`);
      }
    }
    report.push(`${era} ${side} ${airRows(sheet, era, side).length} rows, kind/domain shaped like a purchase`);
  }
}

// (c) the port spawns them as aircraft, ready, and on their own layer.
function gradeSpawn(sheet, era, grid) {
  const match = fresh(era, grid);
  const planes = (match.pieces || []).filter((unit) => isAircraft(unit));
  const want = [];
  for (const side of ["blue", "red"]) {
    for (const row of airRows(sheet, era, side)) want.push(`${side}|${row.x},${row.y}`);
  }
  const have = planes.map((unit) => `${unit.side}|${unit.x},${unit.y}`);
  if (have.length !== want.length) {
    fail(`(c) ${era} spawned ${have.length} aircraft, the table holds ${want.length}`);
  }
  for (const key of want) {
    if (!have.includes(key)) fail(`(c) ${era}: the table's plane at ${key} did not spawn`);
  }
  for (const plane of planes) {
    if (layerOf(plane) !== "air") fail(`(c) ${era}: ${plane.id} is not on the air layer`);
    if (!String(plane.id).includes(":open:")) fail(`(c) ${era}: ${plane.id} is outside the opening namespace`);
    if (inactiveRounds(plane, 0) !== 0) fail(`(c) ${era}: ${plane.id} opens unready (${inactiveRounds(plane, 0)} rounds)`);
    if (plane.transport === true) fail(`(c) ${era}: ${plane.id} was stamped cargo`);
    if (plane.kind !== "aircraft") fail(`(c) ${era}: ${plane.id} spawned as kind ${plane.kind}`);
  }
  return { match, planes };
}

// (c) the plane does not take the ground under it: the file puts both on the same cell.
function gradeTwoLayers(era) {
  const match = fresh(era, board());
  const planes = (match.pieces || []).filter((unit) => isAircraft(unit));
  let shared = 0;
  for (const plane of planes) {
    const ground = (match.pieces || []).find((unit) => unit.side === plane.side
      && layerOf(unit) !== "air" && unit.x === plane.x && unit.y === plane.y);
    if (ground) shared += 1;
  }
  if (shared === 0) fail(`(c) ${era}: no plane shares a cell with its own ground piece, so the layers are not proven`);
  return shared;
}

// (d) every cell is a berth the board can base a plane at.
function gradeBerths(sheet, era, grid) {
  const match = fresh(era, grid);
  const sites = (match.sites || []).filter((site) => BERTH_KINDS.has(String(site.kind)));
  const carriers = new Set((match.pieces || []).filter((unit) => unit.kind === "carrier")
    .map((unit) => `${unit.side}|${unit.x},${unit.y}`));
  for (const side of ["blue", "red"]) {
    for (const row of airRows(sheet, era, side)) {
      if (carriers.has(`${side}|${row.x},${row.y}`)) continue;
      const near = sites.some((site) => Math.abs(Number(site.x) - row.x) <= 1
        && Math.abs(Number(site.y) - row.y) <= 1);
      if (!near) fail(`(d) ${era} ${side}: aircraft at ${row.x},${row.y} has no berth (no own carrier, no site footprint)`);
    }
  }
}

// (e) an era with no air section carries no rows and spawns no planes.
function gradeEmpty(sheet, era, grid) {
  const planes = airRows(sheet, era, "blue").length + airRows(sheet, era, "red").length;
  if (planes !== 0) fail(`(e) ${era} carries ${planes} aircraft rows but its files have no air section`);
  if ((era === "2023" || era === "9999") && sheet[era]) {
    fail(`(e) ${era} has a dispositions entry but no layout file at all`);
  }
  const match = fresh(era, grid);
  const spawned = (match.pieces || []).filter((unit) => isAircraft(unit));
  if (spawned.length) fail(`(e) ${era} spawned ${spawned.length} aircraft with no layout file`);
}

// (f) the licensed files, when they are on this host: re-decode the air section from the bytes.
function gradeFiles(ctx, sheet) {
  if (!existsSync(path.join(LAYOUT_DIR, "HQLAYOUT.100"))) {
    return "SKIPPED (no licensed tree at " + LAYOUT_DIR + ")";
  }
  const lines = [];
  for (const era of Object.keys(FILES)) {
    for (const side of ["blue", "red"]) {
      const file = FILES[era][side];
      const full = path.join(LAYOUT_DIR, file);
      if (!existsSync(full)) fail(`(f) ${file} is missing from ${LAYOUT_DIR}`);
      const data = readFileSync(full);
      const md5 = createHash("md5").update(data).digest("hex");
      const meta = sheet._meta && sheet._meta.source && sheet._meta.source[era]
        && sheet._meta.source[era].air && sheet._meta.source[era].air[side];
      if (!meta) fail(`(f) ${era} ${side}: dispositions.json carries no air provenance block`);
      if (meta.md5 !== md5) fail(`(f) ${file}: md5 ${md5} is not the committed ${meta.md5}`);
      const armyCount = data[0x1e];
      const airCount = data[0x1f];
      const tailCount = data[0x20];
      let off = 0x21 + 7 * armyCount;
      const decoded = [];
      for (let i = 0; i < airCount; i += 1) {
        decoded.push({ x: (data[off] << 8) | data[off + 1], y: data[off + 2] });
        off += 3;
      }
      off += 2 * tailCount;
      if (off !== data.length) {
        fail(`(f) ${file}: header + army + air + tail is ${off} bytes, the file is ${data.length}`);
      }
      const rows = airRows(sheet, era, side);
      if (decoded.length !== rows.length) {
        fail(`(f) ${file}: ${decoded.length} air records, the table holds ${rows.length}`);
      }
      for (let i = 0; i < decoded.length; i += 1) {
        if (decoded[i].x !== rows[i].x || decoded[i].y !== rows[i].y) {
          fail(`(f) ${file}: record ${i} is ${decoded[i].x},${decoded[i].y}, the table says ${rows[i].x},${rows[i].y}`);
        }
      }
      lines.push(`${file} ${airCount} air / ${armyCount} army / ${tailCount} tail, ${md5.slice(0, 8)}`);
    }
  }
  return lines.join("; ");
}

export async function run(ctx) {
  const sheet = table();
  const grid = board();
  const report = [];

  // (a) counts, pinned and cross-checked against the file block.
  for (const era of ["1942", "1986"]) {
    for (const side of ["blue", "red"]) {
      const rows = airRows(sheet, era, side);
      const want = COUNT[era][side];
      if (rows.length !== want) fail(`(a) ${era} ${side} carries ${rows.length} aircraft rows, the files hold ${want}`);
      const meta = sheet._meta && sheet._meta.source && sheet._meta.source[era]
        && sheet._meta.source[era].air && sheet._meta.source[era].air[side];
      if (!meta) fail(`(a) ${era} ${side}: no air provenance block`);
      if (Number(meta.count) !== want) fail(`(a) ${era} ${side}: the provenance block says ${meta.count}, the files hold ${want}`);
    }
  }

  for (const era of ["1942", "1986"]) {
    gradeShape(sheet, era, report);
    gradeSpawn(sheet, era, grid);
    gradeBerths(sheet, era, grid);
    report.push(`${era} ${COUNT[era].blue + COUNT[era].red} aircraft spawned as air, every cell on a berth`);
  }
  const shared = gradeTwoLayers("1942") + gradeTwoLayers("1986");
  report.push(`two layers: ${shared} plane(s) stand on their own ground piece's cell`);

  for (const era of ["1918", "2023", "9999"]) {
    if (airRows(sheet, era, "blue").length || airRows(sheet, era, "red").length) {
      fail(`(e) ${era} carries aircraft rows it has no file for`);
    }
    gradeEmpty(sheet, era, grid);
  }
  report.push("1918/2023/9999 carry no aircraft");

  const terrain = world();
  if (!terrain.sites || !Array.isArray(terrain.sites)) fail("(d) world.json carries no sites to grade berths against");
  const files = gradeFiles(ctx, sheet);
  if (files.startsWith("SKIPPED")) {
    report.push("(f) " + files);
    if (ctx && typeof ctx.skip === "function") ctx.skip("PB-792's file arm needs the licensed HQLAYOUT tree");
  } else {
    report.push("(f) re-decoded from the licensed files: " + files);
  }

  for (const line of report) console.log("pb792 " + line);
  console.log("PB792_STARTING_AIR_OK 1918=0 1942=" + (COUNT[1942].blue + COUNT[1942].red)
    + " 1986=" + (COUNT[1986].blue + COUNT[1986].red));
  return report;
}
