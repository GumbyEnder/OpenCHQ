// PB-755 node leg: a forked ROLLED-era film opens on the pair and the pay rate it keeps after a reload.
//
// What breaks without this file: a film row carries no `siteOwners`, so rooms.unpackMatch takes its early
// return and never applies the drawn capital's subtype. The capital set is rolled at open (source
// "rolled"), so a 2023 or concealed-9999 film forked with both capitals type-less: capitalDivisor read
// 1/1, and the FIRST reload re-applied the marks from the row's own set and read 2/2. The set, checkWin
// and the board never moved - only the divisor, i.e. the side's pay rate doubled across a save.
//
// The rule (PM 15581): lobby.forkFilmOp calls capitals.applyCapitalSubtypes(match) once after
// unpackMatch, before the room is registered. Same function that writes the marks at creation and
// re-applies them on a reload; the fork door is the third caller.
//
// The arms, over the live read in web/test/fixtures/pb755_fork_caps.json (every rolled row, every
// 2023 board-set row that carries a frame, the whole 9999 84-site group, every refused row):
//   a. every rolled row, THROUGH THE DOOR, one fork per seat (the concealed era hides the enemy's
//      capital from a seat, so each side's own capital is read from that side's own frame): the pair
//      cell the side can see carries subtype 1/2, capitalDivisor and poolReadiness at open equal what
//      the room row reloads to, and both read 2/2 / the same rounds. The base build's open numbers are
//      in the fixture so the change is measured, not assumed.
//   b. the door's reload side did not move: divisor, pair, marks, checkWin and the capital list equal
//      the base bake's for every row it opened.
//   c. controls - the 2023 board-set rows and the 9999 84-site group - save a room row BYTE-IDENTICAL
//      to the base build (md5 of the packed state, filmStartedAt excluded), and the 84-site world stays.
//   d. unchanged-ness: capitalSet, capitalListOf and checkWin are what the base had on all forkable
//      rows; the pair is split one side each, so a round-0 fork decides nothing; the film blob is
//      byte-identical after every fork; the refused rows refuse with the same sentence and no room.
//
// Mutants this is built to red (battery beside it):
//   M-1-no-subtype-call        the door never calls applyCapitalSubtypes            -> arm a
//   M-2-call-after-register    the call lands after the room row is written         -> arm a

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb755_fork_caps";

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
  const fixturePath = path.join(repoRoot, "web", "test", "fixtures", "pb755_fork_caps.json");
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
  const serverUrl = pathToFileURL(path.join(repoRoot, "web", "server")).href;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb755-caps-"));

  const childSource = `
const u = (name) => ${JSON.stringify(serverUrl)} + "/" + name;
const { readFileSync } = await import("node:fs");
const { gunzipSync, gzipSync } = await import("node:zlib");
const { createHash } = await import("node:crypto");
const history = await import(u("history.mjs"));
const rooms = await import(u("rooms.mjs"));
const { capitalDivisor, poolReadiness } = await import(u("readiness.mjs"));
const { capitalListOf } = await import(u("view.mjs"));
const { checkWin } = await import(u("tick.mjs"));
const { db } = await import(u("db.mjs"));
const { createLobby } = await import(u("lobby.mjs"));

const fixture = JSON.parse(readFileSync(${JSON.stringify(fixturePath)}, "utf8"));
const rows = fixture.rows;
const byId = (id) => rows[id];
const stateOf = (blob) => JSON.parse(gunzipSync(Buffer.from(blob, "base64")).toString("utf8"));
const md5 = (value) => createHash("md5").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const canonical = (value) => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((k) => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  }
  return JSON.stringify(value === undefined ? null : value);
};
const saveMd5 = (state) => { const copy = JSON.parse(JSON.stringify(state)); if (copy.match) delete copy.match.filmStartedAt; return md5(canonical(copy)); };

// ---- the row, planted exactly as the read carried it ---------------------------------------------
// The bake planted its rows for this same account, and the saved room row carries the seat names:
// one name on both sides is what makes "byte-identical to base" comparable at all.
const USER = "pb755_bake";
history.ensureHistorySchema(db);
const lobby = createLobby();
const peer = { sent: [], send(value) { this.sent.push(value); }, onclose: null };
lobby.join(USER, peer);

function frameOf(row) {
  if (row.frame && !row.syntheticFrame) return stateOf(row.frame.blob);
  const state = stateOf(row.blob);
  return { round: 0, clock: "held", events: [], strengths: {}, owners: (state.sites || []).map((s) => [s.id, s.owner ?? null]) };
}
// PB-754's grading shape, one level down: a row with no playable round-0 frame gets ONE synthetic
// round-0 OWNERS frame so the door reaches the fork. The film's own bytes are untouched.
function plant(row, side) {
  const packed = stateOf(row.blob);
  const blue = side === "red" ? "Bot" : USER;
  const red = side === "red" ? USER : "Bot";
  db.prepare(
    "INSERT OR REPLACE INTO matches (id, era, mode, blue_user, red_user, started_at, ended_at, winner, rounds, schema, start_state, final_state, final_digest, stored_bytes)" +
    " VALUES (?, ?, 'bot', ?, ?, ?, ?, NULL, 0, ?, ?, NULL, NULL, 0)",
  ).run(String(row.id), String(packed.era || row.era), blue, red, "2026-12-01T00:00:00.000Z",
    "2026-12-01T01:00:00.000Z", Number(packed.schema) || 1, Buffer.from(row.blob, "base64"));
  const own = row.frame && !row.syntheticFrame;
  const frame = own ? null : frameOf(row);
  const round = own ? Number(row.frame.round) : 0;
  const payload = own ? Buffer.from(row.frame.blob, "base64")
    : gzipSync(Buffer.from(history.canonicalJson(frame), "utf8"));
  db.prepare("INSERT OR REPLACE INTO match_rounds (match_id, round, payload) VALUES (?, ?, ?)")
    .run(String(row.id), Number(round), payload);
  return packed;
}
const blobOf = (id) => {
  const row = db.prepare("SELECT start_state FROM matches WHERE id = ?").get(String(id));
  return row && row.start_state ? Buffer.from(row.start_state).toString("base64") : null;
};
const roomState = (roomId) => JSON.parse(db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(roomId)).state);
const roomCount = () => Number(db.prepare("SELECT COUNT(*) AS n FROM rooms").get().n);
const pairOf = (match) => (match && match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list : [])
  .map((entry) => [Number(entry.siteId), entry.drawnBy ?? null]);
const probeOf = (frame, side) => (frame.sites || []).find((site) => site && site.owner === side && Number(site.id) < 64) || null;
function readiness(match, side, site) {
  if (!site) return null;
  const out = poolReadiness(match, side, site, "infantry");
  return { id: Number(site.id), rounds: out.rounds, peace: out.peace === true };
}

// The only entry point a player has: a planted film row, then the fork door, then the SEAT FRAME the
// door sent and the ROOM ROW it wrote. The frame is graded as the wire the player got; the row is
// graded as what the next request loads.
function doorFork(row, side = "blue", round = 0) {
  plant(row, side);
  const before = peer.sent.length;
  const result = lobby.forkFilmOp(USER, row.id, round);
  const frames = peer.sent.slice(before).filter((message) => message && message.room);
  const frame = frames.length ? frames[frames.length - 1].room : null;
  if (!result || !result.ok) return { result, frame: null, state: null };
  const state = roomState(result.id);
  lobby.handle(USER, { op: "leave" });
  return { result, frame, state };
}

const groups = fixture.groups;
const openable = (id) => Boolean(rows[id]) && !(fixture.bake[id] && fixture.bake[id].refused);
const rolled = (groups.rolled || []).filter((id) => rows[id] && fixture.bake[id] && !fixture.bake[id].refused);
const board2023 = (groups.board2023 || []).filter((id) => rows[id] && fixture.bake[id] && !fixture.bake[id].refused);
const g84 = (groups.g84 || []).filter((id) => rows[id] && fixture.bake[id] && !fixture.bake[id].refused);
const refused = (groups.refused || []).filter((id) => rows[id]);

const report = { read: fixture.read, census: fixture.census, arms: {}, door: {} };

// ---- (a) every rolled row, both seats, at open vs after the room save ----------------------------
const a = { rows: 0, marks: [], divisor: [], readiness: [], framesMissing: [], baseWasOpenWrong: 0, baseAlreadyRight: 0 };
for (const id of rolled) {
  const row = byId(id);
  const pair = fixture.bake[id].pair;
  a.rows += 1;
  if (JSON.stringify(fixture.bake[id].openDivisor) !== JSON.stringify(fixture.bake[id].divisor)) a.baseWasOpenWrong += 1;
  else a.baseAlreadyRight += 1;
  for (const side of ["blue", "red"]) {
    const { result, frame, state } = doorFork(row, side);
    if (!result || !result.ok) { a.marks.push(id + "/" + side + " door: " + (result && result.error)); continue; }
    if (!frame) { a.framesMissing.push(id + "/" + side); continue; }
    const reloaded = rooms.unpackMatch(JSON.parse(JSON.stringify(state.match)));
    const cell = pair.find((entry) => entry[1] === side);
    const wire = cell ? (frame.sites || []).find((site) => Number(site.id) === Number(cell[0])) : null;
    const want = side === "blue" ? 1 : 2;
    if (!wire) a.marks.push(id + "/" + side + " pair site " + (cell ? cell[0] : "?") + " is not in the seat frame");
    else if (Number(wire.type) !== want || wire.owner !== side) a.marks.push(id + "/" + side + " site " + cell[0] + " type " + wire.type + " owner " + wire.owner + " (want " + want + "/" + side + ")");
    // The seat's own frame carries every one of its own sites, which is all capitalDivisor counts.
    const openMatch = { ...reloaded, sites: frame.sites || [] };
    const openDiv = capitalDivisor(openMatch, side);
    const reloadDiv = capitalDivisor(reloaded, side);
    if (openDiv !== reloadDiv) a.divisor.push(id + "/" + side + " " + openDiv + " -> " + reloadDiv);
    if (openDiv !== 2) a.divisor.push(id + "/" + side + " open divisor " + openDiv + " (want 2)");
    const openReady = readiness(openMatch, side, probeOf(frame, side));
    const reloadReady = readiness(reloaded, side, probeOf({ sites: reloaded.sites || [] }, side));
    if (JSON.stringify(openReady) !== JSON.stringify(reloadReady)) a.readiness.push(id + "/" + side + " " + JSON.stringify(openReady) + " -> " + JSON.stringify(reloadReady));
  }
}
report.arms.a = a;

// ---- (b) the reload side did not move, row by row ------------------------------------------------
const b = { rows: 0, differ: [] };
for (const id of [...rolled, ...board2023, ...g84]) {
  const row = byId(id);
  const { result, state } = doorFork(row, "blue");
  if (!result || !result.ok) { b.differ.push(id + " door: " + (result && result.error)); continue; }
  b.rows += 1;
  const reloaded = rooms.unpackMatch(JSON.parse(JSON.stringify(state.match)));
  const base = fixture.bake[id];
  if (JSON.stringify([capitalDivisor(reloaded, "blue"), capitalDivisor(reloaded, "red")]) !== JSON.stringify(base.divisor)) b.differ.push(id + " divisor");
  if (JSON.stringify(pairOf(reloaded)) !== JSON.stringify(base.pair)) b.differ.push(id + " pair");
  if (JSON.stringify(checkWin(reloaded)) !== JSON.stringify(base.checkWin)) b.differ.push(id + " checkWin");
  if (JSON.stringify(capitalListOf(reloaded, null, false)) !== JSON.stringify(base.capitalList)) b.differ.push(id + " capitalList");
  const marks = (reloaded.sites || []).filter((site) => site.type === 1 || site.type === 2).map((site) => [Number(site.id), Number(site.type), site.owner ?? null]);
  if (JSON.stringify(marks) !== JSON.stringify(base.marks)) b.differ.push(id + " marks");
}
report.arms.b = b;

// ---- (c) the controls: byte-identical to the base build ------------------------------------------
const c = { board2023: { rows: 0, differ: [] }, g84: { rows: 0, differ: [] } };
for (const [group, ids] of [["board2023", board2023], ["g84", g84]]) {
  for (const id of ids) {
    const row = byId(id);
    const { result, state } = doorFork(row, "blue");
    if (!result || !result.ok) { c[group].differ.push(id + " door: " + (result && result.error)); continue; }
    c[group].rows += 1;
    const got = saveMd5(state);
    if (got !== fixture.bake[id].save) c[group].differ.push(id + " save " + fixture.bake[id].save + " -> " + got);
    if (group === "g84" && (state.match.world ? state.match.world.length : null) !== fixture.bake[id].worldSites) c[group].differ.push(id + " world " + fixture.bake[id].worldSites + " -> " + (state.match.world ? state.match.world.length : null));
  }
}
report.arms.c = c;

// ---- (d) unchanged-ness on every forkable row ----------------------------------------------------
const d = { rows: 0, setDiffs: [], listDiffs: [], splitMissing: [], blobDiffs: [], refusedRows: 0, refusedDiffer: [], roomLeaks: [] };
const roomsBefore = roomCount();
for (const id of [...rolled, ...board2023, ...g84]) {
  const row = byId(id);
  const blobBefore = blobOf(id);
  const { result, frame, state } = doorFork(row, "blue");
  if (!result || !result.ok) { d.setDiffs.push(id + " door: " + (result && result.error)); continue; }
  d.rows += 1;
  const reloaded = rooms.unpackMatch(JSON.parse(JSON.stringify(state.match)));
  // (d1) the set the row saved is the set the room reloads with, and the base build's own pair.
  if (JSON.stringify(pairOf({ capitalSet: state.match.capitalSet })) !== JSON.stringify(pairOf(reloaded))) d.setDiffs.push(id + " saved vs reloaded");
  if (JSON.stringify(pairOf(reloaded)) !== JSON.stringify(fixture.bake[id].pair)) d.setDiffs.push(id + " vs base");
  // (d2) every capital the seat frame named at open is the same capital the room row names after the
  // save (id, word and holder). The frame can name fewer entries than the server's full list - the
  // concealed era hides the enemy's - so this is a subset read, not a length claim; arm b pins the
  // full list to the base build's.
  const wireList = (frame && frame.capitalList) || [];
  const reloadList = capitalListOf(reloaded, null, false);
  for (const entry of wireList) {
    const same = reloadList.find((row) => Number(row.siteId) === Number(entry.siteId));
    if (!same || same.name !== entry.name || same.owner !== entry.owner) {
      d.listDiffs.push(id + " " + JSON.stringify(entry) + " -> " + JSON.stringify(same || null));
    }
  }
  // (d3) the pair is split one side each, so a round-0 fork cannot decide anything.
  const sides = pairOf(reloaded).map((entry) => entry[1]);
  if (!(sides.includes("blue") && sides.includes("red"))) d.splitMissing.push(id + " " + JSON.stringify(pairOf(reloaded)));
  // (d4) the film row's blob is byte-identical after the fork.
  if (blobBefore !== blobOf(id)) d.blobDiffs.push(id);
}
for (const id of refused) {
  const row = byId(id);
  const before = roomCount();
  plant(row, "blue");
  const result = lobby.forkFilmOp(USER, id, 0);
  lobby.handle(USER, { op: "leave" });
  d.refusedRows += 1;
  if (!result || !result.error) d.refusedDiffer.push(id + " was not refused");
  else if (String(result.error) !== String(fixture.bake[id].refused)) d.refusedDiffer.push(id + " " + JSON.stringify(result.error));
  if (roomCount() !== before) d.roomLeaks.push(id);
}
report.arms.d = d;
report.door.roomsBefore = roomsBefore;
report.door.roomsAfter = roomCount();

lobby.flushAll();
db.close();
console.log("PB755_REPORT " + JSON.stringify(report));
`;

  const childRun = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], {
    cwd: repoRoot,
    env: { ...process.env, OPENCHQ_WEB_DATA: dir },
    encoding: "utf8",
    timeout: 900000,
  });
  if (childRun.status !== 0) {
    fail("the pb755 child exited " + childRun.status + ": " + String(childRun.stderr || childRun.stdout).slice(-2000));
  }
  const line = String(childRun.stdout || "").split("\n").find((row) => row.startsWith("PB755_REPORT "));
  if (!line) fail("the pb755 child printed no report: " + String(childRun.stdout).slice(-1500) + String(childRun.stderr).slice(-1500));
  const report = JSON.parse(line.slice("PB755_REPORT ".length));

  // ---- the fixture is the live read ------------------------------------------------------------
  // Counts are the fixture's own, stamped with the read they came from: the store churns and
  // history.prune keeps eating abandoned rows, so a frozen census is a lie within a day.
  const census = report.census || {};
  must(census.rolled > 0, "the read classified no rolled row");
  must(census.g84 > 0 && census.refused > 0, "the read is missing its 84-site or refused group");

  // ---- (a) every rolled row --------------------------------------------------------------------
  const a = report.arms.a || {};
  eq(a.rows, census.rolled, "arm a: every rolled row in the read was graded");
  eq(a.marks || [], [], "arm a: rolled rows whose own capital cell does not carry its subtype 1/2 at open");
  eq(a.framesMissing || [], [], "arm a: rolled rows whose door sent no seat frame");
  eq(a.divisor || [], [], "arm a: rolled rows/sides whose divisor at open differs from the reload");
  eq(a.readiness || [], [], "arm a: rolled rows/sides whose poolReadiness at open differs from the reload");
  must(a.baseWasOpenWrong > 0, "arm a: the base build did not have the defect on any graded row - the fixture is not measuring it");
  must(a.baseWasOpenWrong + a.baseAlreadyRight === census.rolled, "arm a: the base comparison did not cover every rolled row");

  // ---- (b) the reload side ---------------------------------------------------------------------
  const b = report.arms.b || {};
  eq(b.differ || [], [], "arm b: rows whose reloaded numbers moved against the base build");
  must(b.rows > 0, "arm b: no row was graded");

  // ---- (c) the controls ------------------------------------------------------------------------
  const c = report.arms.c || {};
  eq((c.board2023 && c.board2023.differ) || [], [], "arm c: 2023 board-set rows whose saved room is not byte-identical to base");
  eq((c.g84 && c.g84.differ) || [], [], "arm c: 84-site rows whose saved room is not byte-identical to base");
  must(c.board2023 && c.board2023.rows > 0, "arm c: no 2023 board-set row carried a frame to grade");
  eq(c.g84 && c.g84.rows, (census.g84 || 0), "arm c: every 84-site row in the read was graded");

  // ---- (d) unchanged-ness ----------------------------------------------------------------------
  const d = report.arms.d || {};
  eq(d.setDiffs || [], [], "arm d: rows whose capitalSet moved");
  eq(d.listDiffs || [], [], "arm d: rows whose seat capital list differs at open and after the save");
  eq(d.splitMissing || [], [], "arm d: rolled rows whose pair is not one capital each side");
  eq(d.blobDiffs || [], [], "arm d: film rows whose blob moved");
  eq(d.refusedDiffer || [], [], "arm d: refused rows that answered a different sentence");
  eq(d.roomLeaks || [], [], "arm d: refused rows that opened a room");
  eq(d.refusedRows, (census.refused || 0), "arm d: every refused row in the read was graded");

  console.log("pb755 fork caps: rolled " + a.rows + " (" + a.baseWasOpenWrong + " open 1/1 at base, "
    + a.baseAlreadyRight + " already right) marks " + (a.marks || []).length + " divisor " + (a.divisor || []).length
    + " readiness " + (a.readiness || []).length + ", reload-vs-base differ " + (b.differ || []).length
    + ", controls " + (c.board2023 ? c.board2023.rows : 0) + "+" + (c.g84 ? c.g84.rows : 0) + " differ "
    + ((c.board2023 ? c.board2023.differ.length : 0) + (c.g84 ? c.g84.differ.length : 0))
    + ", unchanged rows " + d.rows + " refused " + d.refusedRows + "/" + d.refusedRows + " blob " + (d.blobDiffs || []).length
    + ", read " + report.read);
}
