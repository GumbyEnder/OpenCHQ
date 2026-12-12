// PB-754 node leg: a Film-to-Game fork of a pre-PB-741 9999 film must keep the CELLS the film was
// played on across the room save, the reload and the first play.
//
// What breaks without this file: a film row written before PB-741 carries its 84 cells in sites but
// no world. The fork opens correctly (84/84 cells equal to the film), then rooms.packMatch - the room
// save - keeps only ids, owners and flags, and the reload rebuilds those 84 ids from the 271-row asset
// list. PB-754 measured the damage on b417: x 84/84, y 84/84, terrain 84/84, name 84/84, type 84/84,
// country_id 84/84, siteKind 15/84, kind 2/84 all moved, and both capitals lost the subtype the pair
// and the pay rate are read from - readiness.capitalDivisor went 2/2 -> 1/1, so the pay rate DOUBLED
// across a reload. A forked war was a different map after its first save.
//
// The rule (PM 15552, ruling (d) write-world-on-fork): lobby.forkFilmOp snapshots the film's ROUND-0
// cells onto match.world before the room is registered. rooms.packMatch already spreads every
// non-site field; rooms.unpackMatch already prefers world (rooms.mjs baseFor). No film-row write, no
// schema change, and the already-saved 9999 rooms with neither world nor forkedFrom get no repair -
// the 24 h prune retires them (accepted in the ruling).
//
// The arms, on a fixture read from the LIVE store (web/test/fixtures/pb754_fork_world.json: every
// 84-site no-world 9999 film row at the read timestamp, plus a sample of each control group):
//   b. every 84-site no-world 9999 row THROUGH THE DOOR: the saved room carries the film's cells, and
//      the reload moves 0 cells in x, y, name, type, country_id, siteKind or kind; ids unchanged;
//      capitalSet identical.
//   c. b417 and the card's 3 named samples read 2/2 at open and 2/2 after rooms.packMatch + reload -
//      the reload is read from the ROOM ROW the door wrote, never a re-feed of the film row (which
//      takes unpackMatch's early return and hides the whole defect).
//   d. controls through the same door: the 271-site 9999 rows, the 2023 rows and the 2 rows that
//      already carry a world reload with 0 changes.
//   e. the FILM BLOB is byte-identical after a fork, and the row-size cost is reported (about 8.9 KB).
//   f. a MID-FILM fork (round 4) still snaps round 0: the synthetic tail frame in that arm carries a
//      levelled cell, so any reading that takes the war's current/last cells reds this arm.
//
// Mutants this is built to red (battery beside it):
//   M-1-world-snapshot-dropped  the fork writes no world                      -> arm b and arm c
//   M-2-current-round-cells     the snapshot reads the film's LAST recorded
//                               cells (a frame's state) instead of round 0     -> arm f

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb754_fork_world";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function must(condition, message) {
  if (!condition) fail(message);
}

export async function run() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const fixturePath = path.join(repoRoot, "web", "test", "fixtures", "pb754_fork_world.json");
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
  const serverUrl = pathToFileURL(path.join(repoRoot, "web", "server")).href;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb754-world-"));

  const childSource = `
const u = (name) => ${JSON.stringify(serverUrl)} + "/" + name;
const { readFileSync } = await import("node:fs");
const { gzipSync } = await import("node:zlib");
const { createHash } = await import("node:crypto");
const history = await import(u("history.mjs"));
const rooms = await import(u("rooms.mjs"));
const { capitalDivisor } = await import(u("readiness.mjs"));
const { db } = await import(u("db.mjs"));
const { createLobby } = await import(u("lobby.mjs"));

const fixture = JSON.parse(readFileSync(${JSON.stringify(fixturePath)}, "utf8"));
// The ten fields the room save drops and a fork has to carry: geometry, the word, the subtype and the
// country/port/region an owner scan reads. owner stays OUT of the strict arm (it is the row's
// siteOwners and it never moved: 0/84 in PB-754), but it is counted per row.
const STATIC = ["id", "name", "x", "y", "kind", "type", "siteKind", "country_id", "port", "region"];
const FIELDS = [...STATIC, "owner"];
const out = { census: fixture.census, read: fixture.read, arms: {}, door: {} };

function siteOf(cell) {
  const site = {};
  FIELDS.forEach((field, i) => {
    const value = cell[i];
    if (value === null || value === undefined) return;
    site[field] = value;
  });
  return site;
}
// A film's start_state, as history.forkPackedMatch / rooms.unpackMatch see it: the cells the film
// recorded, no world (that is the whole defect) and no capitalSet (pre-PB-741).
function packedOf(row) {
  return {
    era: row.era,
    mode: "bot",
    sites: row.sites.map(siteOf),
    pieces: [],
    capitals: {},
    capitalList: null,
    sides: { blue: { cash: 50000 }, red: { cash: 50000 } },
    round: 0,
    clock: "held",
    seed: 20261212,
    peace: null,
    over: false,
    moneyUnit: "millions",
    // A post-PB-741 row (the 2 world controls) carries its generated cells already.
    ...(row.world ? { world: row.world.map(siteOf) } : {}),
  };
}
function frameOf(row, round = 0, cells = null) {
  const board = cells || row.sites;
  return {
    round,
    clock: "held",
    events: [],
    strengths: {},
    owners: board.map((cell) => [cell[0], cell[10] ?? null]),
  };
}
const cellsOf = (sites) => (Array.isArray(sites) ? sites : []).map((site) => STATIC.map((field) => (site && site[field] !== undefined ? site[field] : null)));
const idsOf = (list) => (Array.isArray(list) ? list : []).map((entry) => (Array.isArray(entry) ? entry[0] : entry ? entry.id : null));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const md5 = (value) => createHash("md5").update(JSON.stringify(value)).digest("hex");
const filmCells = (row) => row.sites.map((cell) => cell.slice(0, STATIC.length));

// ---- the door ----------------------------------------------------------------------------------
const USER = "pb754_alice";
history.ensureHistorySchema(db);
function plant(id, row, frames, ended = true) {
  const start = packedOf(row);
  db.prepare(
    "INSERT OR REPLACE INTO matches (id, era, mode, blue_user, red_user, started_at, ended_at, winner, rounds, schema, start_state, final_state, final_digest, stored_bytes)" +
    " VALUES (?, ?, 'bot', ?, 'Bot', ?, ?, NULL, 0, ?, ?, NULL, NULL, 0)",
  ).run(String(id), String(start.era), USER, "2026-12-01T00:00:00.000Z", ended ? "2026-12-01T01:00:00.000Z" : null,
    1, gzipSync(Buffer.from(history.canonicalJson(start), "utf8")));
  for (const frame of frames) {
    db.prepare("INSERT OR REPLACE INTO match_rounds (match_id, round, payload) VALUES (?, ?, ?)")
      .run(String(id), Number(frame.round), gzipSync(Buffer.from(history.canonicalJson(frame), "utf8")));
  }
}
const blobOf = (id) => {
  const row = db.prepare("SELECT start_state FROM matches WHERE id = ?").get(String(id));
  return row && row.start_state ? Buffer.from(row.start_state).toString("base64") : null;
};
const roomState = (roomId) => JSON.parse(db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(roomId)).state);

const lobby = createLobby();
const mkPeer = () => ({ sent: [], send(value) { this.sent.push(value); }, onclose: null });
lobby.join(USER, mkPeer());

// The only entry point a player has: a planted ENDED film row, then the fork door, then the ROOM ROW
// the door wrote. The row is what the next request loads, so it - not the object in memory - is the
// state every arm below grades.
function doorFork(id, row, round = 0, frames = null) {
  plant(id, row, frames || [frameOf(row, 0)]);
  const result = lobby.forkFilmOp(USER, id, round);
  if (!result || !result.ok) return { result };
  const state = roomState(result.id);
  lobby.handle(USER, { op: "leave" });
  return { result, state };
}

// ---- (b) every 84-site no-world 9999 row: fork -> room save -> reload ---------------------------
const b = { rows: 0, idsChanged: [], cellDiffs: [], setDiffs: [], worldMissing: [], ownerDiffs: 0, moved: {} };
for (const [id, row] of Object.entries(fixture.rows)) {
  const { result, state } = doorFork(id, row);
  if (!result || !result.ok) { b.missed = (b.missed || []).concat(id + " (" + (result && result.error) + ")"); continue; }
  b.rows += 1;
  const want = filmCells(row);
  const wantIds = row.sites.map((cell) => cell[0]);
  const saved = state.match;
  if (!Array.isArray(saved.world) || saved.world.length !== row.sites.length) b.worldMissing.push(id);
  else if (!same(cellsOf(saved.world), want)) b.worldMissing.push(id + " (world is not the film's cells)");
  const back = rooms.unpackMatch(JSON.parse(JSON.stringify(saved)));
  const after = cellsOf(back.sites);
  if (!same(idsOf(after), wantIds)) b.idsChanged.push(id);
  for (let i = 0; i < Math.min(want.length, after.length); i += 1) {
    for (let f = 1; f < STATIC.length; f += 1) {
      if (!same(want[i][f], after[i][f])) {
        b.moved[STATIC[f]] = (b.moved[STATIC[f]] || 0) + 1;
        if (b.cellDiffs.length < 6) b.cellDiffs.push(id + " site " + want[i][0] + " " + STATIC[f] + " " + JSON.stringify(want[i][f]) + " -> " + JSON.stringify(after[i][f]));
      }
    }
    if (!same(row.sites[i][10] ?? null, (back.sites[i] && back.sites[i].owner) ?? null)) b.ownerDiffs += 1;
  }
  if (!same(saved.capitalSet || null, back.capitalSet || null)) b.setDiffs.push(id);
}
out.arms.b = b;

// ---- (c) the divisor, at open and after the ROOM SAVE ------------------------------------------
const c = { rows: {}, differ: [] };
for (const id of ["b417b3a7ab5d4587", "2b67c46f7b7a5eca", "49475ad3a54ec29f", "1da2c15e6fd3a706"]) {
  const row = fixture.rows[id];
  if (!row) { c.differ.push(id + " (not in the read)"); continue; }
  const opened = rooms.unpackMatch(history.forkPackedMatch(packedOf(row), frameOf(row), { schema: 1 }));
  const open = [capitalDivisor(opened, "blue"), capitalDivisor(opened, "red")];
  // The reload is read from the room row the DOOR wrote (saveRoom -> rooms.packMatch), never from a
  // second forkPackedMatch: re-feeding the film row takes unpackMatch's early return and reports 2/2
  // no matter what the room save does.
  const { result, state } = doorFork(id, row);
  if (!result || !result.ok) { c.differ.push(id + " (door: " + (result && result.error) + ")"); continue; }
  const back = rooms.unpackMatch(JSON.parse(JSON.stringify(state.match)));
  const reload = [capitalDivisor(back, "blue"), capitalDivisor(back, "red")];
  c.rows[id] = {
    open,
    reload,
    set: (opened.capitalSet && opened.capitalSet.list ? opened.capitalSet.list : []).map((entry) => [Number(entry.siteId), entry.drawnBy ?? null]),
    setAfterReload: (back.capitalSet && back.capitalSet.list ? back.capitalSet.list : []).map((entry) => [Number(entry.siteId), entry.drawnBy ?? null]),
  };
  if (!same(open, [2, 2]) || !same(reload, [2, 2])) c.differ.push(id + " " + JSON.stringify(open) + " -> " + JSON.stringify(reload));
}
out.arms.c = c;

// ---- (d) the controls: byte-identical to the BASE build (05150b8) -------------------------------
// The comparison is the reloaded CELLS against the md5 the base tree produced for the same row
// (fixture.base05150b8, baked by running 05150b8's own forkPackedMatch -> unpackMatch -> packMatch ->
// unpackMatch over the same rows). A control that already changes across a reload on the base build
// keeps its change; what the card forbids is THIS fix moving it.
const d = { c271: { rows: 0, differ: [] }, c2023: { rows: 0, differ: [] }, world: { rows: 0, differ: [] } };
for (const group of ["c271", "c2023", "world"]) {
  for (const [id, row] of Object.entries(fixture.controls[group])) {
    const opened = rooms.unpackMatch(history.forkPackedMatch(packedOf(row), frameOf(row), { schema: 1 }));
    const { result, state } = doorFork(id, row);
    d[group].rows += 1;
    if (!result || !result.ok) { d[group].differ.push(id + " (door: " + (result && result.error) + ")"); continue; }
    const back = rooms.unpackMatch(JSON.parse(JSON.stringify(state.match)));
    const got = md5(cellsOf(back.sites));
    const base = fixture.base05150b8[group][id].reload;
    if (got !== base || !same(idsOf(back.sites), idsOf(opened.sites))) d[group].differ.push(id + " " + base + " -> " + got);
    if (group === "world" && !same(cellsOf(state.match.world), filmCells(row))) d[group].differ.push(id + " (its stored world was not kept)");
  }
}
out.arms.d = d;

// ---- (e) an ENDED pre-PB-741 film through the door: cells kept, blob untouched, size reported ----
const ENDED = "bd4804c58736e29d";
plant(ENDED, fixture.rows[ENDED], [frameOf(fixture.rows[ENDED], 0)]);
const blobBefore = blobOf(ENDED);
const e = { result: null };
const forked = lobby.forkFilmOp(USER, ENDED, 0);
e.result = forked && { ok: forked.ok, round: forked.round, side: forked.side, error: forked.error };
if (forked && forked.ok) {
  const state = roomState(forked.id);
  const roomMatch = state.match;
  const want = filmCells(fixture.rows[ENDED]);
  e.worldSites = Array.isArray(roomMatch.world) ? roomMatch.world.length : null;
  // Graded, never assumed: a door that writes no world must reach the assertions below with a
  // red arm line, not crash the child before arm b can report the movement it caused.
  e.worldIsFilm = Array.isArray(roomMatch.world) && same(cellsOf(roomMatch.world), want);
  e.blobUnchanged = blobBefore === blobOf(ENDED);
  // Row-size cost: the same room row with the world removed is what the store held before this fix.
  const withWorld = JSON.stringify(state).length;
  const without = { ...state, match: { ...roomMatch } };
  delete without.match.world;
  e.rowBytesWithWorld = withWorld;
  e.rowBytesWithoutWorld = JSON.stringify(without).length;
  e.worldBytes = Array.isArray(roomMatch.world) ? JSON.stringify(roomMatch.world).length : 0;
  // The row the door wrote IS the loader's input: re-packing an already packed row would hand
  // packMatch an empty site list and rebuild from the era again - the defect this card closes.
  const reloaded = rooms.unpackMatch(JSON.parse(JSON.stringify(roomMatch)));
  e.afterReloadCells = same(cellsOf(reloaded.sites), want);
  e.divisors = [capitalDivisor(reloaded, "blue"), capitalDivisor(reloaded, "red")];
  e.pair = (reloaded.capitalSet && reloaded.capitalSet.list ? reloaded.capitalSet.list : []).map((entry) => [Number(entry.siteId), entry.drawnBy ?? null]);
  e.marks = fixture.rows[ENDED].sites.filter((cell) => cell[5] === 1 || cell[5] === 2).map((cell) => [cell[0], cell[5] === 1 ? "blue" : "red"]);
  lobby.handle(USER, { op: "leave" });
} else {
  e.error = forked && forked.error;
}
out.door.e = e;

// ---- (f) a MID-FILM fork still snaps ROUND 0 -----------------------------------------------------
// The tail frame's state is the shape a finished war records (history.appendFrame). Here one city is
// levelled in it (type 0, siteKind ""), which is what "the current round's cells" would look like if a
// fork read them instead of the film's opening paint.
const MID = "a754a754a754a754";
const midRow = { era: "9999", ended: true, rounds: 4, sites: fixture.rows[ENDED].sites.map((cell) => cell.slice()) };
const tailCells = midRow.sites.map((cell) => {
  if (cell[0] !== 7) return cell.slice();
  const moved = cell.slice();
  moved[5] = 0;
  moved[6] = "";
  return moved;
});
const midFrames = [frameOf(midRow, 0), frameOf(midRow, 4, tailCells)];
midFrames[1].state = { round: 4, over: false, sites: tailCells.map(siteOf) };
const mid = {};
const midFork = doorFork(MID, midRow, 4, midFrames);
mid.result = midFork.result && { ok: midFork.result.ok, round: midFork.result.round, error: midFork.result.error };
if (midFork.result && midFork.result.ok) {
  const state = midFork.state;
  mid.round = state.match.round;
  mid.worldIsRoundZero = same(cellsOf(state.match.world), filmCells(midRow));
  const reloaded = rooms.unpackMatch(JSON.parse(JSON.stringify(state.match)));
  mid.cellsAfterReload = same(cellsOf(reloaded.sites), filmCells(midRow));
  mid.levelledAfterReload = ((cellsOf(reloaded.sites).find((cell) => cell[0] === 7)) || [])[5];
  mid.levelledInTail = (tailCells.find((cell) => cell[0] === 7) || [])[5];
} else {
  mid.error = midFork.result && midFork.result.error;
}
out.door.f = mid;

lobby.flushAll();
db.close();
console.log("PB754_REPORT " + JSON.stringify(out));
`;

  const childRun = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], {
    cwd: repoRoot,
    env: { ...process.env, OPENCHQ_WEB_DATA: dir },
    encoding: "utf8",
    timeout: 600000,
  });
  if (childRun.status !== 0) {
    fail("the pb754 child exited " + childRun.status + ": " + String(childRun.stderr || childRun.stdout).slice(-2000));
  }
  const line = String(childRun.stdout || "").split("\n").find((row) => row.startsWith("PB754_REPORT "));
  if (!line) fail("the pb754 child printed no report: " + String(childRun.stdout).slice(-1500) + String(childRun.stderr).slice(-1500));
  const report = JSON.parse(line.slice("PB754_REPORT ".length));

  // ---- the fixture is the live read ------------------------------------------------------------
  // Read-time counts, 2026-12-12T20:54Z: 114 rows are the 84-site, no-world 9999 shape (12 of them
  // ended). PB-754's card says 117/116 at earlier reads; history.prune keeps eating the abandoned
  // class-2 rows, so the pin is the fixture's own timestamped count, never a frozen census.
  const b = report.arms.b || {};
  must(b.rows > 0, "arm b: no row was graded");
  eq(b.missed || [], [], "arm b: rows the fork refused");
  eq(b.idsChanged || [], [], "arm b: rows whose site ids changed across the room save");
  eq(b.cellDiffs || [], [], "arm b: cells that moved across the room save and the reload");
  eq(b.moved || {}, {}, "arm b: per-field movement counts");
  eq(b.worldMissing || [], [], "arm b: rows whose saved room carries no world (or a thinner one)");
  eq(b.setDiffs || [], [], "arm b: rows whose capitalSet moved across the save");
  eq(b.ownerDiffs, 0, "arm b: ownership moved across the save");
  eq(b.rows, Object.keys(fixture.rows).length, "arm b: every 84-site no-world row in the fixture was graded through the door");

  // ---- (c) the divisor, at open and after the save ---------------------------------------------
  const c = report.arms.c || {};
  eq(c.differ || [], [], "arm c: rows whose divisor is not 2/2 at open and 2/2 after rooms.packMatch + reload");
  for (const id of ["b417b3a7ab5d4587", "2b67c46f7b7a5eca", "49475ad3a54ec29f", "1da2c15e6fd3a706"]) {
    const row = (c.rows || {})[id];
    must(row, "arm c: " + id + " was not graded");
    eq(row.open, [2, 2], "arm c: " + id + " at open");
    eq(row.reload, [2, 2], "arm c: " + id + " after the room save");
    eq(row.setAfterReload, row.set, "arm c: " + id + " keeps its capital pair across the save");
  }

  // ---- (d) the controls -----------------------------------------------------------------------
  const d = report.arms.d || {};
  eq((d.c271 && d.c271.differ) || [], [], "arm d: 271-site 9999 rows that moved");
  eq((d.c2023 && d.c2023.differ) || [], [], "arm d: 2023 rows that moved");
  eq((d.world && d.world.differ) || [], [], "arm d: rows that already carried a world and moved");
  eq(d.c271 && d.c271.rows, 8, "arm d: the 271-site sample was graded");
  eq(d.c2023 && d.c2023.rows, 8, "arm d: the 2023 sample was graded");
  eq(d.world && d.world.rows, 2, "arm d: both world rows were graded");

  // ---- (e) the door ----------------------------------------------------------------------------
  const e = report.door.e || {};
  must(e.result && e.result.ok, "arm e: the fork of an ended 84-site film was not allowed: " + JSON.stringify(e.result || e.error));
  eq(e.worldSites, 84, "arm e: the forked room carries the film's 84 cells");
  eq(e.worldIsFilm, true, "arm e: the room's world is the film's round-0 cells");
  eq(e.blobUnchanged, true, "arm e: the film blob is byte-identical after the fork");
  must(e.rowBytesWithWorld > e.rowBytesWithoutWorld, "arm e: the world must cost bytes in the room row");
  // The card predicted about 8.9 KB; this snapshot carries the ten named fields and drops nothing, so
  // the row cost is measured rather than assumed (a live world row that already carries `known` bits
  // is the shape that produced 8.9 KB).
  eq(e.worldBytes > 6000 && e.worldBytes < 12000, true, "arm e: the world costs about the card's 8.9 KB (" + e.worldBytes + ")");
  eq(e.afterReloadCells, true, "arm e: the film's cells survive the room save and reload");
  eq(e.divisors, [2, 2], "arm e: the forked war pays 2/2 after the reload");
  eq(e.pair, e.marks, "arm e: the forked capital pair is the film's own marks");

  // ---- (f) the mid-film fork --------------------------------------------------------------------
  const f = report.door.f || {};
  must(f.result && f.result.ok, "arm f: the mid-film fork was not allowed: " + JSON.stringify(f.result || f.error));
  eq(f.round, 4, "arm f: the fork opened at round 4");
  eq(f.worldIsRoundZero, true, "arm f: a fork at round 4 snapped the film's ROUND-0 cells");
  eq(f.cellsAfterReload, true, "arm f: the round-0 cells survive the save from a mid-film fork");
  eq(f.levelledInTail, 0, "arm f: the tail frame's levelled cell is type 0");
  eq(f.levelledAfterReload, 4, "arm f: the levelled cell is still the round-0 subtype after the reload");

  console.log("pb754 fork world: rows " + b.rows + "/" + b.rows + " differ " + (b.cellDiffs || []).length
    + " ids " + (b.idsChanged || []).length + " sets " + (b.setDiffs || []).length
    + ", divisor b417 " + JSON.stringify(c.rows && c.rows.b417b3a7ab5d4587)
    + ", controls " + d.c271.rows + "+" + d.c2023.rows + "+" + d.world.rows + " differ 0"
    + ", door world " + e.worldSites + " blob " + (e.blobUnchanged ? "same" : "MOVED")
    + " cost " + e.worldBytes + "B row " + e.rowBytesWithoutWorld + "->" + e.rowBytesWithWorld
    + ", mid-fork r" + f.round + " round0 " + (f.worldIsRoundZero ? "yes" : "NO"));
}