// PB-753 node leg: a Film-to-Game fork of a ROLLED-ERA (2023 / concealed 9999) film must open on the
// pair of capitals the ROOM actually played with, and a film that records no capitals at all must be
// refused instead of guessed at.
//
// What breaks without this file: `rooms.withCapitalSet` rebuilt a missing capital set by RE-ROLLING
// `capitals.rollCapitals`, and that draw admits only subtype-4 sites. The room's own two capitals were
// turned into subtype 1/2 by the launch write (`capitals.applyCapitalSubtypes`, the exe's FUN_23aa_0b46),
// so the re-roll was excluded from its own draw BY CONSTRUCTION and always returned two other cities.
// The forked war was then won by taking a random neutral city, the capital panel named two cities the
// room never had, and the income rule (readiness.capitalDivisor, which reads the BOARD's subtypes) kept
// paying for the real pair while the win rule read the invented one. PB-749 measured 12 of 12 marked
// 9999 films forking onto a disjoint pair, and the live census is 457 rolled-era film rows.
//
// The rule (PM 15525 rulings 1 and 2, both approved):
//   1. a row with no capitalSet whose BOARD carries subtype 1/2 sites gets its set BUILT from those
//      sites - drawnBy from the subtype (1 blue, 2 red), owner from the site - before any roll;
//   2. a row with no set, no subtype and no seed is REFUSED with a sentence, before the loader runs,
//      so no seed is minted and no room opens;
//   3. the seeded rows of the same vintage keep the old deterministic roll, and a row that carries a
//      set keeps it, byte for byte as on 647b16c.
//
// The arms, all on a fixture read from the LIVE store (web/test/fixtures/pb753_fork_capitals.json:
// every 9999 and 2023 film row, read-only, the sites a capital rule reads):
//   a. 117 9999 + 218 2023 recoverable rows: the fork's set IS the room's pair, per row, owner included.
//      differ must be 0. The card's three named ids are pinned by hand as well (b417: 0 blue / 38 red).
//   b. on b417, through the real door (lobby.forkFilmOp): checkWin, view.capitalListOf and
//      readiness.capitalDivisor agree on that one set at the fork AND after a save + reload.
//   c. 93 seedless unmarked rows are refused with the sentence, no room opens, no seed is minted onto
//      the film row, and the sentence names no id.
//   d. the 6 rows that carry a set and the 23 seeded rows fork exactly as 647b16c did: the base
//      build's own answers are baked in the fixture (`base647b16c`, produced by running the base tree's
//      forkPackedMatch + unpackMatch over the same fixture rows).
//
// Mutants this is built to red (battery beside it):
//   M-1-board-read-dropped     the board read is removed, the roll returns  -> arm a
//   M-2-refusal-dropped        a seedless unmarked row is no longer refused  -> arm c
//   M-3-source-mislabelled     the built set says "rolled", so seedOwners'
//                              re-draw replaces it on the first purchase    -> arm b (seedOwners)
//   M-4-subtype-write-dropped  a reload stops re-writing the subtypes the
//                              rebuilt board dropped                         -> arm b (divisor)

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb753_fork_capitals";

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
  const fixturePath = path.join(repoRoot, "web", "test", "fixtures", "pb753_fork_capitals.json");
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
  const serverUrl = pathToFileURL(path.join(repoRoot, "web", "server")).href;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb753-fork-"));

  const childSource = `
const u = (name) => ${JSON.stringify(serverUrl)} + "/" + name;
const { readFileSync } = await import("node:fs");
const { gzipSync, gunzipSync } = await import("node:zlib");
const history = await import(u("history.mjs"));
const rooms = await import(u("rooms.mjs"));
const { checkWin } = await import(u("tick.mjs"));
const { capitalListOf } = await import(u("view.mjs"));
const { capitalDivisor } = await import(u("readiness.mjs"));
const { seedOwners } = await import(u("economy.mjs"));
const { db } = await import(u("db.mjs"));
const { createLobby } = await import(u("lobby.mjs"));

const fixture = JSON.parse(readFileSync(${JSON.stringify(fixturePath)}, "utf8"));
const report = { census: fixture.census, groups: {}, arms: {}, door: {} };

// ---- the row as the fork hands it to the loader ------------------------------------------------
// Only the sites a capital rule reads are in the fixture board: subtype 1/2 (the launch write) and
// subtype 4 (the pool a re-roll draws from), plus the 271-site world's kind-only "capital" pair so
// the refusal arm carries the real trap it must not read.
function packedOf(row) {
  return {
    era: row.era,
    mode: "bot",
    sites: (row.board || []).map((s) => ({
      id: s[0],
      ...(s[1] === null ? {} : { type: s[1] }),
      owner: s[2],
      x: s[3],
      y: s[4],
      name: s[5],
      ...(s[6] ? { kind: s[6] } : {}),
    })),
    pieces: [],
    capitals: {},
    capitalList: null,
    sides: { blue: { cash: 50000 }, red: { cash: 50000 } },
    round: 0,
    clock: "held",
    seed: row.seed,
    // A row that records no seed carries no key at all - the store's JSON drops it (PB-486).
    ...(row.capitalSeed === null || row.capitalSeed === undefined ? {} : { capitalSeed: row.capitalSeed }),
    peace: null,
    over: false,
    moneyUnit: "millions",
    ...(row.set ? { capitalSet: row.set } : {}),
  };
}

function frameOf(row) {
  return {
    round: 0,
    clock: "held",
    events: [],
    strengths: {},
    owners: (row.board || []).map((s) => [s[0], s[2] ?? null]),
  };
}

const byId = new Map(fixture.rows.map((row) => [row.id, row]));
const idsOf = (group) => fixture.groups[group].map((row) => row.id);
const setKey = (list) => (list || []).map((c) => [Number(c.siteId), c.drawnBy ?? null, c.owner ?? null]);

// ---- (a) every recoverable row: the fork's set IS the room's pair -------------------------------
// The room's pair is the board's subtype write (marks: [siteId, subtype, owner]). The loader's set
// must name the same ids, the same side from the same subtype, and the same owners.
function recoverableArm(era) {
  const arm = { checked: 0, match: 0, differ: [], wrongSource: [] };
  for (const id of idsOf("recoverable")) {
    const row = byId.get(id);
    if (row.era !== era) continue;
    const packed = history.forkPackedMatch(packedOf(row), frameOf(row), { schema: 1 });
    if (!packed) { arm.differ.push(id + " (refused)"); continue; }
    const match = rooms.unpackMatch(packed);
    const set = match && match.capitalSet;
    if (!set) { arm.differ.push(id + " (no set)"); continue; }
    if (set.source !== "board") arm.wrongSource.push(id + ":" + String(set.source));
    const want = row.marks.map((m) => [Number(m[0]), m[1] === 1 ? "blue" : "red", m[2] ?? null]).sort();
    const got = setKey(set.list).sort();
    // Why a roll can never be the answer: the draw's pool is subtype 4, and the launch write turned
    // this room's two capitals into 1/2, so they are EXCLUDED from their own draw (PB-749: disjoint
    // 12/12). The fixture carries the pool, so this is measured, not asserted from the comment.
    const poolIds = new Set((row.board || []).filter((site) => site[1] === 4).map((site) => Number(site[0])));
    if (row.marks.every((m) => !poolIds.has(Number(m[0])))) arm.poolExcludes = (arm.poolExcludes || 0) + 1;
    arm.checked += 1;
    if (JSON.stringify(got) === JSON.stringify(want)) arm.match += 1;
    else arm.differ.push(id + " want " + JSON.stringify(want) + " got " + JSON.stringify(got));
  }
  return arm;
}

report.arms.a9999 = recoverableArm("9999");
report.arms.a2023 = recoverableArm("2023");

// The card's three named ids, by hand.
report.arms.named = {};
for (const id of ["b417b3a7ab5d4587", "d416614c621e7c25", "1c9f91d4ad2958cd"]) {
  const row = byId.get(id);
  const packed = history.forkPackedMatch(packedOf(row), frameOf(row), { schema: 1 });
  const match = rooms.unpackMatch(packed);
  report.arms.named[id] = {
    room: row.marks.map((m) => [Number(m[0]), m[1] === 1 ? "blue" : "red", m[2] ?? null]),
    fork: setKey(match.capitalSet.list),
    source: match.capitalSet.source,
  };
}

// ---- (b) the three reads agree on ONE set, at the fork and after a save + reload -----------------
const USER = "pb753_alice";
history.ensureHistorySchema(db);

function plant(id, row, schema) {
  const start = packedOf(row);
  db.prepare(
    "INSERT INTO matches (id, era, mode, blue_user, red_user, started_at, ended_at, winner, rounds, schema, start_state, final_state, final_digest, stored_bytes)" +
    " VALUES (?, ?, 'bot', ?, 'Bot', ?, ?, NULL, 0, ?, ?, NULL, NULL, 0)",
  ).run(String(id), String(start.era), USER, "2026-12-01T00:00:00.000Z", "2026-12-01T01:00:00.000Z",
    schema, gzipSync(Buffer.from(history.canonicalJson(start), "utf8")));
  db.prepare("INSERT OR REPLACE INTO match_rounds (match_id, round, payload) VALUES (?, 0, ?)")
    .run(String(id), gzipSync(Buffer.from(history.canonicalJson(frameOf(row)), "utf8")));
}

const roomCount = () => Number(db.prepare("SELECT COUNT(*) AS n FROM rooms").get().n);
const storedRow = (id) => db.prepare("SELECT start_state FROM matches WHERE id = ?").get(String(id));

function readsOf(match) {
  const set = match.capitalSet || { list: [] };
  return {
    set: setKey(set.list),
    source: set.source ?? null,
    list: capitalListOf(match).map((entry) => [Number(entry.siteId), entry.owner ?? null]),
    divisorBlue: capitalDivisor(match, "blue"),
    divisorRed: capitalDivisor(match, "red"),
    win: checkWin(match),
    subtypes: (match.sites || [])
      .filter((site) => site && (Number(site.type) === 1 || Number(site.type) === 2))
      .map((site) => [Number(site.id), Number(site.type), site.owner ?? null])
      .sort(),
  };
}

const lobby = createLobby();
const mkPeer = () => ({ sent: [], send(value) { this.sent.push(value); }, onclose: null });
const peer = mkPeer();
lobby.join(USER, peer);

// ---- (c) FIRST, on an empty lobby: the refusal creates nothing ---------------------------------
report.arms.c = { refused: [], roomsBefore: roomCount(), sentence: history.FILM_FORK_NO_CAPITALS };
const refusedIds = idsOf("refused");
// The predicate, by itself, over every refused row (no DB, no door).
report.arms.c.predicateAllRefused = refusedIds.filter((id) => history.capitalForkRefusal(packedOf(byId.get(id))) === history.FILM_FORK_NO_CAPITALS).length;
// And it must NOT refuse any row the other three groups can read.
const readable = [...idsOf("recoverable"), ...idsOf("carried"), ...idsOf("seeded")];
report.arms.c.predicateNoFalseRefusal = readable.filter((id) => history.capitalForkRefusal(packedOf(byId.get(id))) === null).length;
report.arms.c.predicateReadable = readable.length;
// The card's named seedless row, through the DOOR: a sentence, no room, and no seed minted onto it.
plant("6cbbee48cf2725be", byId.get("6cbbee48cf2725be"), 1);
const cBefore = storedRow("6cbbee48cf2725be");
const cResult = lobby.forkFilmOp(USER, "6cbbee48cf2725be", 0);
report.arms.c.door = { result: cResult, roomsAfter: roomCount(), seatFree: !(cResult && cResult.ok) };
const cAfter = storedRow("6cbbee48cf2725be");
// The row is the record: a refusal must not mint a seed into it, and must not write anything back.
const blobOf = (row) => (row && row.start_state ? Buffer.from(row.start_state).toString("base64") : null);
const afterStart = cAfter && cAfter.start_state ? JSON.parse(gunzipSync(Buffer.from(cAfter.start_state)).toString("utf8")) : null;
report.arms.c.rowUntouched = Boolean(afterStart) && afterStart.capitalSeed === undefined && blobOf(cBefore) === blobOf(cAfter);
report.arms.c.rowHasNoIds = !/[0-9a-f]{16}/i.test(history.FILM_FORK_NO_CAPITALS) && !/[0-9]/.test(history.FILM_FORK_NO_CAPITALS);

// ---- (b) b417 through the door ----------------------------------------------------------------
plant("b417b3a7ab5d4587", byId.get("b417b3a7ab5d4587"), 1);
const fork = lobby.forkFilmOp(USER, "b417b3a7ab5d4587", 0);
report.door.b417 = { result: fork };
if (fork && fork.ok) {
  // The ROOM STORE is the state the game opens on (saveRoom writes rooms.packMatch), so the fork is
  // read back from there and not from a live object this turn happens to hold.
  const roomRow = db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(fork.id));
  const state = JSON.parse(roomRow.state);
  const match = rooms.unpackMatch(state.match);
  report.door.b417.atFork = readsOf(match);
  // The win rule really has to be satisfied by THAT pair: hand the second capital to blue and the
  // war must end on it, then put it back.
  const red = (match.sites || []).find((site) => site && Number(site.id) === 38);
  const before = red ? red.owner : null;
  if (red) red.owner = "blue";
  report.door.b417.winAfterTakingSecond = checkWin(match);
  if (red) red.owner = before;
  // A purchase's first act is economy.seedOwners (a forked room is not marked seeded). A set read off
  // the board must SURVIVE that: a "rolled" label would re-draw it here, on a board whose two capitals
  // are subtype 1/2 and therefore outside the pool.
  delete match.ownersSeeded;
  seedOwners(match);
  report.door.b417.afterSeedOwners = readsOf(match);
  // Save and reload, exactly as rooms.saveRoom/loadRoom do it.
  const packed = rooms.packMatch(match);
  const back = rooms.unpackMatch(JSON.parse(JSON.stringify(packed)));
  report.door.b417.afterReload = readsOf(back);
  // The cells the set names are the SET's own (a film row's names travel on the set, not on the
  // rebuilt board: this row predates PB-502's "world", so the reload rebuilds its 84 cells from the
  // asset list - a separate, older gap that this card does not touch).
  report.door.b417.cellsAtFork = (match.capitalSet.list || []).map((c) => [Number(c.siteId), Number(c.x), Number(c.y)]);
  report.door.b417.cellsAfterReload = (back.capitalSet.list || []).map((c) => [Number(c.siteId), Number(c.x), Number(c.y)]);
  lobby.handle(USER, { op: "leave" });
} else {
  report.door.b417.error = "the fork of b417 was not allowed";
}

// ---- (d) the carried and seeded rows fork exactly as on 647b16c --------------------------------
report.arms.d = { checked: 0, differ: [] };
for (const group of ["carried", "seeded"]) {
  for (const id of idsOf(group)) {
    const row = byId.get(id);
    const want = fixture.base647b16c[id];
    const packed = history.forkPackedMatch(packedOf(row), frameOf(row), { schema: 1 });
    const match = packed ? rooms.unpackMatch(packed) : null;
    if (!match) {
      report.arms.d.differ.push(id + " (refused, base kept it)");
      continue;
    }
    const got = { source: match.capitalSet.source, missing: (match.capitalSet.missing || []).length, list: setKey(match.capitalSet.list) };
    const base = { source: want.source, missing: want.missing, list: want.list };
    report.arms.d.checked += 1;
    if (JSON.stringify(got) !== JSON.stringify(base)) {
      report.arms.d.differ.push(id + " want " + JSON.stringify(want) + " got " + JSON.stringify(got));
    }
  }
}
// ... and through the door for the two post-PB-741 rows, so the row a player actually loads is graded
// and not only the loader.
report.arms.dDoor = { checked: 0, differ: [] };
for (const id of idsOf("carried")) {
  plant(id, byId.get(id), 1);
  const result = lobby.forkFilmOp(USER, id, 0);
  if (!result || !result.ok) {
    report.arms.dDoor.differ.push(id + " (refused)");
    continue;
  }
  const stored = JSON.parse(db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(result.id)).state);
  const got = { source: stored.match.capitalSet.source, missing: (stored.match.capitalSet.missing || []).length, list: setKey(stored.match.capitalSet.list) };
  const base = fixture.base647b16c[id];
  report.arms.dDoor.checked += 1;
  if (JSON.stringify(got) !== JSON.stringify({ source: base.source, missing: base.missing, list: base.list })) {
    report.arms.dDoor.differ.push(id + " want " + JSON.stringify(fixture.base647b16c[id]) + " got " + JSON.stringify(got));
  }
  lobby.handle(USER, { op: "leave" });
}

lobby.flushAll();
db.close();
console.log("PB753_REPORT " + JSON.stringify(report));
`;

  const childRun = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], {
    cwd: repoRoot,
    env: { ...process.env, OPENCHQ_WEB_DATA: dir },
    encoding: "utf8",
    timeout: 600000,
  });
  if (childRun.status !== 0) {
    fail("the pb753 child exited " + childRun.status + ": " + String(childRun.stderr || childRun.stdout).slice(-2000));
  }
  const line = String(childRun.stdout || "").split("\n").find((row) => row.startsWith("PB753_REPORT "));
  if (!line) fail("the pb753 child printed no report: " + String(childRun.stdout).slice(-1500) + String(childRun.stderr).slice(-1500));
  const report = JSON.parse(line.slice("PB753_REPORT ".length));

  // ---- the fixture is the live census ---------------------------------------------------------
  // PB-753 counts, measured on the live store 2026-12-12 (all 185 9999 film rows and all 272 2023
  // rows): 119 9999 rows carry the launch subtype write, and 2 of those already carry a stored set
  // (the post-PB-741 pair), so 117 are recoverable from the board; the other 66 are the 271-site
  // pre-PB-607 boards with no subtype at all - 15 with a seed, 51 without. 117 + 2 + 15 + 51 = 185.
  // The card says 118; the store holds 117, and this is the arithmetic that says so.
  const recoverable9999 = fixture.groups.recoverable.filter((row) => row.era === "9999").length;
  const recoverable2023 = fixture.groups.recoverable.filter((row) => row.era === "2023").length;
  eq(recoverable9999, 117, "the fixture carries the 117 recoverable 9999 ids (119 marked - 2 that carry a set)");
  must(recoverable2023 === 218, "the fixture must carry the card's 218 marked 2023 rows, it carries " + recoverable2023);

  // ---- (a) the room's own pair, every row ------------------------------------------------------
  const a9999 = report.arms.a9999 || {};
  const a2023 = report.arms.a2023 || {};
  eq(a9999.differ || [], [], "arm a: 9999 rows whose fork is not the room's pair");
  eq(a9999.poolExcludes, a9999.checked, "arm a: every recoverable 9999 row's own pair sits outside the re-roll's pool");
  eq(a9999.checked, recoverable9999, "arm a: every recoverable 9999 row was graded");
  eq(a9999.match, recoverable9999, "arm a: 9999 rows matching the room's pair");
  eq(a2023.differ || [], [], "arm a: 2023 rows whose fork is not the room's pair");
  eq(a2023.poolExcludes, a2023.checked, "arm a: every marked 2023 row's own pair sits outside the re-roll's pool");
  eq(a2023.checked, 218, "arm a: every marked 2023 row was graded");
  eq(a2023.match, 218, "arm a: 2023 rows matching the room's pair");

  const named = report.arms.named || {};
  eq(named["b417b3a7ab5d4587"] && named["b417b3a7ab5d4587"].fork, [[0, "blue", "blue"], [38, "red", "red"]],
    "arm a: b417's fork is 0 blue / 38 red with the room's owners");
  eq(named["d416614c621e7c25"] && named["d416614c621e7c25"].fork, [[0, "blue", "blue"], [18, "red", "red"]],
    "arm a: d416's fork is 0 blue / 18 red");
  eq(named["1c9f91d4ad2958cd"] && named["1c9f91d4ad2958cd"].fork, [[40, "blue", "blue"], [46, "red", "red"]],
    "arm a: 1c9f's fork is 40 blue / 46 red");

  // ---- (c) the refusal: a sentence, no room, no mint -------------------------------------------------
  const c = report.arms.c || {};
  // The door first: it is the arm a player meets, and the one a dropped refusal defeats.
  eq((c.door && c.door.result && c.door.result.error) || "", c.sentence || "x", "arm c: the fork of 6cbbee48 is refused with the card's sentence");
  eq(c.door && c.door.roomsAfter, c.roomsBefore, "arm c: the refused fork opened no room");
  eq(c.door && c.door.seatFree, true, "arm c: the refused fork did not seat the caller");
  eq(c.rowUntouched, true, "arm c: the refused fork minted no seed onto the film row");
  eq(c.rowHasNoIds, true, "arm c: the refusal text names no internal id and no number");
  eq(c.predicateAllRefused, fixture.groups.refused.length, "arm c: every seedless unmarked row is refused by the predicate");
  eq(c.predicateNoFalseRefusal, c.predicateReadable, "arm c: no readable row is refused (" + JSON.stringify((report.arms.c || {}).predicateNoFalseRefusal) + "/" + JSON.stringify((report.arms.c || {}).predicateReadable) + ")");

  // ---- (b) the three reads agree, at the fork and after a reload -------------------------------------
  const b = report.door.b417 || {};
  must(b.result && b.result.ok, "arm b: the fork of b417 was not allowed: " + JSON.stringify(b.result || b.error));
  const atFork = b.atFork || {};
  const afterReload = b.afterReload || {};
  const afterSeed = b.afterSeedOwners || {};
  eq(atFork.set, [[0, "blue", "blue"], [38, "red", "red"]], "arm b: the forked set is the room's pair");
  eq(atFork.list, [[0, "blue"], [38, "red"]], "arm b: capitalListOf names the same two ids, with the room's owners");
  eq([atFork.divisorBlue, atFork.divisorRed], [2, 2], "arm b: capitalDivisor counts one owned capital per side (1+Cap)");
  eq(atFork.subtypes, [[0, 1, "blue"], [38, 2, "red"]], "arm b: the board's subtypes are the pair's");
  eq(atFork.win, null, "arm b: a set split between the sides is no win");
  eq(b.winAfterTakingSecond, "blue", "arm b: taking the second capital ends the war on THAT set");
  eq(afterSeed.set, atFork.set, "arm b: the first purchase's seedOwners re-draw must not move the set");
  eq(afterSeed.source, atFork.source, "arm b: seedOwners must not relabel the set");
  eq(afterReload.set, atFork.set, "arm b: the set survives a save and a reload");
  eq(afterReload.list, atFork.list, "arm b: capitalListOf agrees after the reload");
  eq([afterReload.divisorBlue, afterReload.divisorRed], [atFork.divisorBlue, atFork.divisorRed],
    "arm b: capitalDivisor agrees after the reload (the rebuilt board's subtypes came back from the set)");
  eq(afterReload.win, null, "arm b: checkWin agrees after the reload");
  eq(afterReload.subtypes, atFork.subtypes, "arm b: the board's subtypes survive the reload");

  // ---- (d) the rows the card says must not move ---------------------------------------------------
  const d = report.arms.d || {};
  eq(d.differ || [], [], "arm d: rows that no longer fork as on 647b16c");
  eq(d.checked, fixture.groups.carried.length + fixture.groups.seeded.length, "arm d: every carried and seeded row was graded");
  const dDoor = report.arms.dDoor || {};
  eq(dDoor.differ || [], [], "arm d: carried rows whose fork through the door differs from 647b16c");
  eq(dDoor.checked, fixture.groups.carried.length, "arm d: every carried row was graded through the door");

  console.log("pb753 fork capitals: 9999 " + a9999.match + "/" + a9999.checked + " differ " + (a9999.differ || []).length
    + " (own pair outside the pool " + a9999.poolExcludes + "/" + a9999.checked + ")"
    + ", 2023 " + a2023.match + "/" + a2023.checked + " differ " + (a2023.differ || []).length
    + " (outside the pool " + a2023.poolExcludes + "/" + a2023.checked + ")"
    + ", refused " + fixture.groups.refused.length + " (sentence, no room, no mint)"
    + ", base-identical " + d.checked + "+" + (dDoor.checked || 0)
    + ", b417 " + JSON.stringify(atFork.set) + " src=" + String(atFork.source) + " afterSeedSrc=" + String(afterSeed.source)
    + " win=" + String(atFork.win) + " divisors=" + atFork.divisorBlue + "/" + atFork.divisorRed
    + " afterReload " + JSON.stringify(afterReload.set) + " divisors=" + afterReload.divisorBlue + "/" + afterReload.divisorRed);
}
