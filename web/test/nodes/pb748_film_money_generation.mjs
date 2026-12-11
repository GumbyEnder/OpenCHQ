// PB-748 node leg: WHICH UNIT a pre-PB-741 film row's purses travel in, graded at the fork door.
//
// What breaks if this node is removed: a film row written before PB-741 carries no `moneyUnit`, and
// `migrate.mjs` reads a marker-less row as pre-T-001 WHOLE BILLIONS and scales it x1000. So every
// Film-to-Game fork of an old film opened with (startPool x 1000^2) - the live census is 249 of 251
// films, and the PM's own hand-check is the measure: an old 1942 film stored 50000 and forked to
// 50000000. Nothing reds today without this file; the fork is silent, and a player just gets a war
// 1000x too rich.
//
// The rule (PM 15404, approved): the row's GENERATION decides the unit, and the generation is the
// packer's `schema`, not the clock and not the purse. The film recorder is SCHEMA 1 and descends from
// the money flip, so a marker-less row with schema >= 1 counted millions. Schema 0 is the synthetic
// pre-flip shape and still takes x1000. A row with NO schema is refused, never guessed.
//
// The four arms, each driven through the REAL door (`lobby.forkFilmOp`, the same function main.mjs's
// POST /api/matches/<id>/to-game calls) against a planted film row, and read back from the ROOM STORE
// (the state the game actually opens on), not from a page's filtered view:
//
//   1. legacy shape    schema 1, no marker, purse 50000 (1942's pool in millions)
//                      -> forks at 50000 (= 50b). RED today at 50000000.
//   2. marked row      schema 1, moneyUnit "millions", purse 50000
//                      -> forks at 50000: ONE scale only (not 50000000, not 50).
//   3. schema 0        no marker, purse 50 (whole billions)
//                      -> forks at 50000: the legacy x1000 arm still exists and still scales.
//   4. no schema       marker-less AND no schema at all (NULL - a row no build ever wrote)
//                      -> REFUSED with the sentence, no room created, and the seat stays free.
//
// Mutants this is built to red (battery beside it):
//   M1 schema-cutoff-off   `schema >= 1` becomes `schema >= 0`      -> arm 3 (schema 0 stops scaling)
//   M2 stamp-dropped       the fork stops declaring "millions"      -> arm 1 (legacy row scales again)
//   M3 unknown-falls-thru  a missing schema stops refusing         -> arm 4 (no sentence, a room forks)
//
// Honest limit: the fixture's row is PLANTED into `matches` with a chosen `schema`; no build can
// write arm 4's shape (it is the "no readable generation" case) and no build can write arm 3's either
// (schema 0 predates the recorder). They are fixtures for the two ends of the cutoff, and the real
// rows they stand in for are named in the card: 249 live films are arm 1, this morning's two are M2's
// already-marked shape.

import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb748_film_money_generation";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

const UNKNOWN_SENTENCE =
  "That film is too old to open as a game: it does not record how its money was counted. It still plays as a film.";

export async function run() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const serverUrl = pathToFileURL(path.join(repoRoot, "web", "server")).href;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb748-film-"));
  const childSource = `
const u = (name) => ${JSON.stringify(serverUrl)} + "/" + name;
const history = await import(u("history.mjs"));
const { db } = await import(u("db.mjs"));
const { openMatch } = await import(u("match.mjs"));
const { matchSites } = await import(u("board.mjs"));
const { createLobby } = await import(u("lobby.mjs"));
const { startPool } = await import(u("rules.mjs"));
const { gzipSync } = await import("node:zlib");

history.ensureHistorySchema(db);

const USER = "pb748_alice";
const report = { pool: startPool("1942"), years: {}, arms: {}, unit: {} };

// A real 1942 opening state, packed by the SHIPPING packer: that is what a film row is made of. The
// arms then strip or keep the marker and set the purse, which is the one thing that differs between a
// pre-PB-741 row and a row written today.
const base = openMatch("1942", matchSites("1942"), { seed: 748 });
const packedBase = history.packMatch(base);
report.years.pieces = (packedBase.pieces || []).length;
report.years.sites = (packedBase.sites || []).length;
report.years.packedHasMarker = packedBase.moneyUnit === "millions";

function legacyStart(cash) {
  const start = JSON.parse(JSON.stringify(packedBase));
  delete start.moneyUnit;             // the pre-PB-741 row's shape: no marker at all
  for (const side of ["blue", "red"]) start.sides[side] = { cash };
  start.round = 0;
  start.clock = "held";
  start.peace = null;                 // a 1942 opening is at war; no cold war to carry
  return start;
}

function markedStart(cash) {
  const start = legacyStart(cash);
  start.moneyUnit = "millions";       // what PB-741's packMatch writes on every new row
  return start;
}

function frameOf(start) {
  const strengths = {};
  for (const piece of start.pieces || []) {
    if (piece && piece.id !== undefined) strengths[String(piece.id)] = piece.strength ?? 100;
  }
  const owners = (start.sites || []).map((site) => [site.id, site ? site.owner ?? null : null]);
  return { round: 0, clock: "held", events: [], strengths, owners };
}

// A film row exactly as the recorder writes it, except for the two columns the arms vary: the
// schema (the generation) and the start blob's marker/purse. NULL schema is passed through as SQL NULL.
function plant(id, start, schema) {
  db.prepare(
    "INSERT INTO matches (id, era, mode, blue_user, red_user, started_at, ended_at, winner, rounds, schema, start_state, final_state, final_digest, stored_bytes)" +
    " VALUES (?, ?, 'bot', ?, 'Bot', ?, ?, NULL, 0, ?, ?, NULL, NULL, 0)",
  ).run(id, String(start.era), USER, "2026-12-01T00:00:00.000Z", "2026-12-01T01:00:00.000Z",
    schema, gzipSync(Buffer.from(history.canonicalJson(start), "utf8")));
  db.prepare("INSERT OR REPLACE INTO match_rounds (match_id, round, payload) VALUES (?, 0, ?)")
    .run(id, gzipSync(Buffer.from(history.canonicalJson(frameOf(start)), "utf8")));
}

const A1 = legacyStart(report.pool);          // 50000 - millions, no marker (249 live films)
const A2 = markedStart(report.pool);          // 50000 - millions, declared (this morning's 2 films)
const A3 = legacyStart(50);                   // 50 - whole billions, no marker (schema 0)
const A4 = legacyStart(report.pool);          // 50000 - no marker and NO generation on record
plant("pb748-a1-legacy", A1, 1);
plant("pb748-a2-marked", A2, 1);
plant("pb748-a3-schema0", A3, 0);
plant("pb748-a4-unknown", A4, null);

// The predicate is graded by itself as well as through the door: a node that only read purses could
// not tell "refused" from "guessed", and the sentence lives in history.mjs for the lobby to name.
report.unit.a1 = history.moneyUnitOfFork(A1, { schema: 1 });
report.unit.a2 = history.moneyUnitOfFork(A2, { schema: 1 });
report.unit.a3 = history.moneyUnitOfFork(A3, { schema: 0 });
report.unit.a4 = history.moneyUnitOfFork(A4, { schema: null });
report.sentenceMatches = history.FILM_FORK_UNKNOWN_GENERATION;

const lobby = createLobby();
const mkPeer = () => ({ sent: [], send(value) { this.sent.push(value); }, onclose: null });
const peer = mkPeer();
lobby.join(USER, peer);
report.joined = peer.sent.some((row) => row && row.op === "welcome");

const roomCount = () => Number(db.prepare("SELECT COUNT(*) AS n FROM rooms").get().n);
const storedRoom = (id) => {
  const row = db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(id));
  if (!row) return null;
  const state = JSON.parse(row.state);
  const seats = state.seats || {};
  return {
    round: state.match && state.match.round,
    blueCash: state.match && state.match.sides && state.match.sides.blue ? state.match.sides.blue.cash : null,
    redCash: state.match && state.match.sides && state.match.sides.red ? state.match.sides.red.cash : null,
    moneyUnit: state.match ? (state.match.moneyUnit ?? null) : null,
    blueKind: seats.blue ? seats.blue.kind : null,
    redKind: seats.red ? seats.red.kind : null,
  };
};

// ---- arm 4 FIRST, so "nothing was created" is measured on an empty lobby -----------------------
const before4 = roomCount();
report.arms.a4 = { result: lobby.forkFilmOp(USER, "pb748-a4-unknown", 0) };
report.arms.a4.roomsBefore = before4;
report.arms.a4.roomsAfter = roomCount();
// A refusal must not seat the caller: if it had, this next fork would answer "Leave the current
// match first." and arm 1 would die for the wrong reason.
report.arms.a4.seatFree = !(report.arms.a4.result && report.arms.a4.result.ok);

// ---- arm 1: the legacy shape ------------------------------------------------------------------
const r1 = lobby.forkFilmOp(USER, "pb748-a1-legacy", 0);
report.arms.a1 = { result: r1, room: r1 && r1.ok ? storedRoom(r1.id) : null };
lobby.handle(USER, { op: "leave" });

// ---- arm 2: a marked row, one scale only ------------------------------------------------------
const r2 = lobby.forkFilmOp(USER, "pb748-a2-marked", 0);
report.arms.a2 = { result: r2, room: r2 && r2.ok ? storedRoom(r2.id) : null };
lobby.handle(USER, { op: "leave" });

// ---- arm 3: schema 0 still scales x1000 -------------------------------------------------------
const r3 = lobby.forkFilmOp(USER, "pb748-a3-schema0", 0);
report.arms.a3 = { result: r3, room: r3 && r3.ok ? storedRoom(r3.id) : null };
lobby.handle(USER, { op: "leave" });

lobby.flushAll();
db.close();
console.log("PB748_REPORT " + JSON.stringify(report));
`;

  const childRun = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], {
    cwd: repoRoot,
    env: { ...process.env, OPENCHQ_WEB_DATA: dir },
    encoding: "utf8",
    timeout: 180000,
  });
  if (childRun.status !== 0) {
    fail("the pb748 child exited " + childRun.status + ": " + String(childRun.stderr || childRun.stdout).slice(-1600));
  }
  const line = String(childRun.stdout || "").split("\n").find((row) => row.startsWith("PB748_REPORT "));
  if (!line) fail("the pb748 child printed no report: " + String(childRun.stdout).slice(-1200) + String(childRun.stderr).slice(-1200));
  const report = JSON.parse(line.slice("PB748_REPORT ".length));

  // The fixture is a real 1942 board, and the pool the arms use is the era's own.
  eq(report.years.packedHasMarker, true, "the shipping packer declares moneyUnit on new rows");
  eq(report.pool, 50000, "1942's start pool is 50 billions = 50000 millions");
  eq(report.years.pieces > 0 && report.years.sites > 0, true, "the fixture carries a real board");
  eq(report.joined, true, "the film's account joined the lobby");

  // The predicate, exactly: three readable generations and one that is not. Asserted per arm (not as
  // one object) so a battery's red names the arm whose generation moved.
  eq(report.unit && report.unit.a1, "millions", "arm 1: a marker-less schema-1 row is read in millions");
  eq(report.unit && report.unit.a2, "millions", "arm 2: a marked row is read by its marker");
  eq(report.unit && report.unit.a3, "billions", "arm 3: schema 0 is read in whole billions");
  eq(report.unit && report.unit.a4, "unknown", "arm 4: a row with no schema has no readable generation");

  // ---- arm 4: unknown generation is refused, with the sentence, creating nothing ------------------
  const a4 = report.arms.a4 || {};
  const a4Result = a4.result || {};
  eq(a4Result.ok === undefined || a4Result.ok === false, true, "arm 4: the fork was not allowed");
  eq(String(a4Result.error || ""), UNKNOWN_SENTENCE, "arm 4: the refusal is the card's sentence");
  eq(report.sentenceMatches, UNKNOWN_SENTENCE, "arm 4: the sentence is history's own constant, not a copy");
  eq(a4.roomsAfter, a4.roomsBefore, "arm 4: no room was created");
  eq(a4.seatFree, true, "arm 4: the refused fork did not seat the caller");

  // ---- arm 1: the legacy row forks at the purse it stored --------------------------------------
  const a1 = report.arms.a1 || {};
  const a1Room = a1.room || {};
  eq(Boolean(a1.result && a1.result.ok), true, "arm 1: a pre-PB-741 film forked (" + JSON.stringify(a1.result) + ")");
  eq(a1Room.blueCash, 50000, "arm 1: blue opens on 50000 (50b) - the row's own millions, no x1000");
  eq(a1Room.redCash, 50000, "arm 1: red opens on 50000 (50b)");
  eq(a1Room.moneyUnit, "millions", "arm 1: the forked room declares the unit it was read in");
  eq(a1Room.round, 0, "arm 1: the fork is at the round the page asked for");
  eq([a1Room.blueKind, a1Room.redKind], ["human", "bot"], "arm 1: the caller holds blue, the computer red");

  // ---- arm 2: a marked row is scaled ONCE, never twice, never zero -------------------------------
  const a2 = report.arms.a2 || {};
  const a2Room = a2.room || {};
  eq(Boolean(a2.result && a2.result.ok), true, "arm 2: a marked row forked (" + JSON.stringify(a2.result) + ")");
  eq(a2Room.blueCash, 50000, "arm 2: marked purse 50000 stays 50000 (one scale, not 50000000 and not 50)");
  eq(a2Room.redCash, 50000, "arm 2: marked red purse stays 50000");

  // ---- arm 3: the schema-0 fixture still takes the legacy x1000 ---------------------------------
  const a3 = report.arms.a3 || {};
  const a3Room = a3.room || {};
  eq(Boolean(a3.result && a3.result.ok), true, "arm 3: the schema-0 fixture forked (" + JSON.stringify(a3.result) + ")");
  eq(a3Room.blueCash, 50000, "arm 3: 50 whole billions forks to 50000 millions - the legacy arm still scales");
  eq(a3Room.redCash, 50000, "arm 3: the schema-0 red purse scales x1000 as well");
}
