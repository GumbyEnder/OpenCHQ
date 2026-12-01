// t031_leaderboard — the board's raw record and its one read (PM 11373 §4).
//
// What breaks if this is removed:
//   - a finished match writes no row, so a resigned war moves nothing        -> (a) red;
//   - a guest (the bot seat, the no-opponent seat, a handle with no account) is ranked -> (d) red;
//   - a resignation also counts as a loss, or a nuclear winter invents a winner -> (a) red;
//   - the board sorts by anything but wins (then fewer losses, resigns, handle)  -> (b) red;
//   - the API row carries a match id, a seat, an opponent or a key          -> (b) privacy red;
//   - a replay/restore writes the row twice                                  -> (a) red.
//
// The store arms run on an in-memory SQLite database; the HTTP arm reads the runner's own server.

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { CELL_W, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder } from "../../server/move.mjs";
import { tickMatch } from "../../server/tick.mjs";

export const name = "t031_leaderboard";

// A REAL capital end, built and driven by the engine's own order -> walk -> occupy path: three blue
// tanks beside 1942's three red capitals, re-ordered every round they are still enemy-held. This is
// capital_win.mjs's measured fixture, reused so the arm below is not a hand-set `over` flag.
function drivenCapitalMatch() {
  const match = openMatch("1942", matchSites("1942"));
  match.clock = "running";
  match.pieces = [];
  const siteOf = (id) => (match.sites || []).find((place) => place && Number(place.id) === Number(id));
  const tanks = [];
  for (const [n, id] of [[0, 11], [1, 17], [2, 35]]) {
    const capital = siteOf(id);
    const piece = {
      id: "blue:tank:" + n, side: "blue", domain: "land", kind: "tank",
      x: (capital.x + 1) % CELL_W, y: capital.y, path: [],
    };
    match.pieces.push(piece);
    tanks.push({ piece, capital });
  }
  for (let round = 1; round <= 60 && !match.over; round++) {
    for (const tank of tanks) {
      if ((siteOf(Number(tank.capital.id)) || {}).owner === "blue") continue;
      issueOrder(match, "blue", tank.piece.id, tank.capital.x, tank.capital.y);
    }
    tickMatch(match);
  }
  return match;
}

// A store whose FILM tables are down: every `matches` / `match_frames` statement throws, so
// closeFilm/finishFilm fail exactly the way a crash between `over` and the close leaves them. The
// account store and the result table still work, which is what lets the arm tell "the row survived the
// film's failure" from "the row was never written".
function storeWithFilmDown({ resultsDown = false } = {}) {
  const handle = new DatabaseSync(":memory:");
  handle.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
      pass_salt TEXT NOT NULL DEFAULT '', pass_hash TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT ''
    );
  `);
  const add = handle.prepare("INSERT INTO users (id, username, username_key) VALUES (?, ?, ?)");
  add.run(201, "Alice", "alice");
  add.run(202, "Bob", "bob");
  const real = handle.prepare.bind(handle);
  handle.prepare = (sql) => {
    const text = String(sql);
    if (/(^|\s)(matches|match_frames)\b/i.test(text)) throw new Error("stub: the film store is down");
    if (resultsDown && /match_results/i.test(text)) throw new Error("stub: the result store is down");
    return real(sql);
  };
  return handle;
}

const KEYS = ["losses", "played", "rank", "resigns", "username", "wins"];

function store() {
  const handle = new DatabaseSync(":memory:");
  handle.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
      pass_salt TEXT NOT NULL DEFAULT '', pass_hash TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT ''
    );
  `);
  return handle;
}

function addUser(handle, id, username) {
  handle.prepare("INSERT INTO users (id, username, username_key, created_at) VALUES (?, ?, ?, ?)").run(
    id, username, username.toLowerCase(), "2026-11-30T00:00:00.000Z");
}

function human(username) {
  return { username, kind: "human" };
}

// PB-423: one hardened read for every store arm. If the result table is absent - a store that
// predates the schema, or ensureResultsSchema made conditional - an arm must report its own
// sentence, not die in a harness throw at `prepare`. Returns [] so the length checks speak.
function readRows(handle, sql, ...params) {
  try { return handle.prepare(sql).all(...params); } catch { return []; }
}

// The write side of the same rule: a store too broken to accept the INSERT must surface as the arm's
// own "it did not write" sentence, or one stack trace hides every read pin behind it.
function attemptWrite(fn, shape) {
  try { return fn(); } catch { return shape; }
}

// A finished room in the shape the lobby owns: seats, era, and the match's own end fields.
function room(id, era, seats, end, extra = {}) {
  return {
    id,
    era,
    seats,
    match: {
      over: true,
      round: Number.isInteger(end.round) ? end.round : 7,
      winner: end.winner ?? null,
      winReason: end.reason ?? null,
      opponentLevel: extra.opponentLevel,
      mode: extra.mode || "human",
    },
  };
}

export async function run({ fail, base }) {
  // db.mjs reads OPENCHQ_WEB_DATA at import; point it at a throwaway before loading results.mjs so
  // the pin can never touch the account store of the host it runs on.
  const saved = process.env.OPENCHQ_WEB_DATA;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-t031lb-"));
  process.env.OPENCHQ_WEB_DATA = dir;
  let results;
  let lobbyMod;
  let historyMod;
  let storeMod;
  try {
    results = await import("../../server/results.mjs");
    // The lobby and the repair path are imported under the same throwaway data root: the filmless
    // capital arm and the repair arm both write through db.mjs's shared handle.
    lobbyMod = await import("../../server/lobby.mjs");
    historyMod = await import("../../server/history.mjs");
    storeMod = await import("../../server/db.mjs");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
  }
  const { ensureResultsSchema, recordResults, resultRowsFor, accountResolver, leaderboard, rankRows, outcomeFor } = results;

  const handle = store();
  ensureResultsSchema(handle);
  addUser(handle, 1, "Alice");
  addUser(handle, 2, "Bob");
  addUser(handle, 3, "Cara");
  addUser(handle, 4, "Dan");
  addUser(handle, 5, "Eve");

  // ---- (a) one row per account per finished match --------------------------------
  const capital = room("m-capital", "1986", { blue: human("Alice"), red: human("Bob") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 9 }, round: 9 });
  const wrote = attemptWrite(() => recordResults(capital, handle, new Date("2026-11-30T12:00:00.000Z")), { rows: 0, inserted: 0 });
  if (wrote.rows !== 2 || wrote.inserted !== 2) fail("(a): a finished human match must write one row per account: " + JSON.stringify(wrote));
  const rows = readRows(handle, "SELECT * FROM match_results WHERE match_id = 'm-capital' ORDER BY user_key");
  if (rows.length !== 2) fail("(a): expected two stored rows, got " + rows.length);
  const alice = rows.find((row) => row.user_key === "alice");
  const bob = rows.find((row) => row.user_key === "bob");
  if (!alice || !bob) fail("(a): the rows are keyed on the account, not the handle: " + JSON.stringify(rows));
  if ((alice || {}).outcome !== "win" || (bob || {}).outcome !== "loss") fail("(a): a capital win is a win for the winner and a loss for the other: " + JSON.stringify({ alice, bob }));
  if ((alice || {}).era !== "1986" || (alice || {}).rounds !== 9) fail("(a): the row carries the era and the round count: " + JSON.stringify(alice));
  if (String((alice || {}).ended_at) !== "2026-11-30T12:00:00.000Z") fail("(a): the row carries the date it ended: " + (alice || {}).ended_at);
  if ((alice || {}).opponent !== "human") fail("(a): a two-human match names the opponent kind 'human': " + (alice || {}).opponent);

  // A resignation is its own outcome, not a second loss.
  const resign = room("m-resign", "1942", { blue: human("Alice"), red: human("Bob") },
    { winner: "red", reason: { kind: "resignation", side: "blue", round: 4 }, round: 4 });
  const resigned = attemptWrite(() => recordResults(resign, handle), { rows: 0 });
  if (resigned.rows !== 2) fail("(a): a resignation must write two rows: " + JSON.stringify(resigned));
  const resignRows = readRows(handle, "SELECT user_key, outcome FROM match_results WHERE match_id = 'm-resign' ORDER BY user_key");
  if ((resignRows.find((row) => row.user_key === "alice") || {}).outcome !== "resign") fail("(a): the resigning account's outcome is 'resign': " + JSON.stringify(resignRows));
  if ((resignRows.find((row) => row.user_key === "bob") || {}).outcome !== "win") fail("(a): the other seat wins a resignation: " + JSON.stringify(resignRows));

  // A nuclear winter has no winner and both seats lose; nothing is invented.
  const winter = room("m-winter", "2023", { blue: human("Alice"), red: human("Bob") },
    { winner: null, reason: { kind: "nuclear_winter", side: null, round: 12 }, round: 12 });
  const winterRows = resultRowsFor(winter, accountResolver(handle));
  if (winterRows.length !== 2 || winterRows.some((row) => row.outcome !== "loss")) {
    fail("(a): a nuclear winter is a loss for both seats, with no winner invented: " + JSON.stringify(winterRows));
  }

  // A bot match: one account row, the opponent names the LEVEL.
  const bot = room("m-bot", "1986", { blue: human("Cara"), red: { username: "Bot", kind: "bot" } },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 15 }, round: 15 }, { opponentLevel: 3, mode: "bot" });
  const botRows = resultRowsFor(bot, accountResolver(handle));
  if (botRows.length !== 1) fail("(d): a bot seat is a guest and gets no row: " + JSON.stringify(botRows));
  if ((botRows[0] || {}).opponent !== "bot:3") fail("(a): the opponent kind carries the bot's level: " + (botRows[0] || {}).opponent);
  attemptWrite(() => recordResults(bot, handle), { inserted: -1 });

  // A human seat with no account (a handle that no longer resolves) is a guest too.
  const guest = room("m-guest", "1986", { blue: human("Alice"), red: human("Ghost") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 3 }, round: 3 });
  const guestRows = resultRowsFor(guest, accountResolver(handle));
  if (guestRows.length !== 1 || guestRows[0].userKey !== "alice") {
    fail("(d): an unresolved handle must not be ranked: " + JSON.stringify(guestRows));
  }

  // A match that never finished owes nothing.
  const live = room("m-live", "1986", { blue: human("Alice"), red: human("Bob") }, { round: 2 });
  live.match.over = false;
  if (resultRowsFor(live, accountResolver(handle)).length !== 0) fail("(a): a live match must write no row");
  if (attemptWrite(() => recordResults(live, handle), { inserted: -1 }).inserted !== 0) fail("(a): a live match must insert no row");

  // A replay/restore is idempotent: same key, no second row.
  const again = attemptWrite(() => recordResults(capital, handle, new Date("2026-11-30T12:05:00.000Z")), { inserted: -1 });
  if (again.inserted !== 0) fail("(a): a second close-time call must insert nothing: " + JSON.stringify(again));
  const countCapital = (readRows(handle, "SELECT COUNT(*) AS n FROM match_results WHERE match_id = 'm-capital'")[0] || {}).n;
  if (Number(countCapital) !== 2) fail("(a): a replay doubled the row count: " + countCapital);

  // ---- (b) per era and overall, sorted by wins -----------------------------------
  // Recorded so far: Alice 1W + 1 resign (1986 + 1942), Bob 1W + 1L, Cara 1W, Dan nothing. Three
  // synthetic rows then make the order a decision of the rule, not of insertion order:
  // Bob 3W/1L, Alice 2W/1L/2R, Cara 1W, Dan 0W/2L.
  const synthetic = [
    ["s1", "Bob", "win"], ["s2", "Bob", "win"],
    ["s3", "Alice", "loss"], ["s4", "Alice", "resign"], ["s5", "Alice", "win"],
    ["s6", "Dan", "loss"], ["s7", "Dan", "loss"],
  ];
  const insert = handle.prepare(
    "INSERT INTO match_results (match_id, user_key, username, side, era, opponent, outcome, rounds, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const [id, who, outcome] of synthetic) {
    insert.run(id, who.toLowerCase(), who, "blue", "1986", "human", outcome, 5, "2026-11-30T13:00:00.000Z");
  }
  const board = leaderboard({}, handle);
  const order = board.rows.map((row) => row.username);
  if (order[0] !== "Bob") fail("(b): Bob (3 wins) must lead the overall board: " + JSON.stringify(order));
  if (order.indexOf("Alice") > order.indexOf("Cara")) fail("(b): wins sort first: " + JSON.stringify(board.rows));
  if (order[order.length - 1] !== "Dan") fail("(b): the board runs from most to fewest wins: " + JSON.stringify(order));
  const bobRow = board.rows.find((row) => row.username === "Bob");
  const aliceRow = board.rows.find((row) => row.username === "Alice");
  if (!bobRow || bobRow.wins !== 3 || bobRow.losses !== 1 || bobRow.resigns !== 0) fail("(b): Bob's counters are wrong: " + JSON.stringify(bobRow));
  if (!aliceRow || aliceRow.wins !== 2 || aliceRow.losses !== 1 || aliceRow.resigns !== 2) fail("(b): Alice's counters are wrong: " + JSON.stringify(aliceRow));
  if (board.rows.map((row) => row.rank).join(",") !== board.rows.map((_, i) => i + 1).join(",")) fail("(b): ranks are 1..n in board order: " + JSON.stringify(board.rows));
  // Fewer losses beats more at equal wins, and the handle breaks the last tie.
  const tie = rankRows([
    { username: "Zed", wins: 2, losses: 0, resigns: 0 },
    { username: "Abe", wins: 2, losses: 1, resigns: 0 },
    { username: "Amy", wins: 2, losses: 0, resigns: 2 },
    { username: "Ann", wins: 2, losses: 0, resigns: 0 },
  ]).map((row) => row.username);
  if (tie.join(",") !== "Ann,Zed,Amy,Abe") fail("(b): the tiebreaks are losses, resigns, then the handle: " + JSON.stringify(tie));

  // Per era: the resignation war is 1942 and must not appear in the 1986 table.
  const era1986 = leaderboard({ era: "1986" }, handle);
  const era1942 = leaderboard({ era: "1942" }, handle);
  if (era1986.era !== "1986" || era1942.era !== "1942") fail("(b): the era filter is echoed back");
  if (!era1942.rows.length || era1942.rows.some((row) => row.username !== "Alice" && row.username !== "Bob")) {
    fail("(b): the 1942 table must hold exactly the resignation war's two accounts: " + JSON.stringify(era1942.rows));
  }
  if ((era1942.rows.find((row) => row.username === "Alice") || {}).resigns !== 1) fail("(b): the 1942 table counts the resignation: " + JSON.stringify(era1942.rows));
  if ((era1986.rows.find((row) => row.username === "Alice") || {}).resigns !== 1) fail("(b): the 1986 table counts only its own resignation: " + JSON.stringify(era1986.rows));
  if ((era1986.rows.find((row) => row.username === "Bob") || {}).wins !== 2) fail("(b): the 1986 table counts only its own wins: " + JSON.stringify(era1986.rows));
  const unknown = leaderboard({ era: "1899" }, handle);
  if (unknown.era !== null || !unknown.rows.length) fail("(b): an unknown era is ignored, not a 500: " + JSON.stringify(unknown.era));

  // The caller's own row, and a guest's absence from it.
  const mine = leaderboard({ you: "alice" }, handle);
  const mineRow = mine.rows.find((row) => row.username === "Alice");
  if (!mine.you || mine.you.username !== "Alice" || !mineRow || mine.you.rank !== mineRow.rank) {
    fail("(b): `you` must name the caller's own row: " + JSON.stringify(mine.you));
  }
  if (leaderboard({ you: "nobody" }, handle).you !== null) fail("(d): a caller with no row gets null, never a fabricated row");
  if (leaderboard({}, handle).you !== null) fail("(b): a visitor has no own row");

  // ---- (b) the public row is aggregates only -------------------------------------
  for (const row of board.rows) {
    const keys = Object.keys(row).sort();
    if (keys.join(",") !== KEYS.join(",")) fail("(b): the API row carries exactly the public counters: " + JSON.stringify(row));
    for (const value of Object.values(row)) {
      if (typeof value === "string" && /^[0-9a-f]{16}$/.test(value)) fail("(b): a match id leaked into the board: " + JSON.stringify(row));
    }
  }
  if (JSON.stringify(board).includes("m-capital") || JSON.stringify(board).includes("1986-11-30T12:00:00.000Z")) {
    fail("(b): the board leaks match state: " + JSON.stringify(board).slice(0, 300));
  }

  // ---- the HTTP read the page uses ------------------------------------------------
  const res = await fetch(base + "/api/leaderboard");
  if (res.status !== 200) fail("(b): /api/leaderboard must answer 200: " + res.status);
  const body = await res.json();
  if (!Array.isArray(body.rows) || !Array.isArray(body.eras) || !Array.isArray(body.eras.filter((era) => era))) {
    fail("(b): /api/leaderboard shape: " + JSON.stringify(body).slice(0, 300));
  }
  if (body.you !== null) fail("(b): an unauthenticated read has no own row: " + JSON.stringify(body.you));
  const eraRes = await fetch(base + "/api/leaderboard?era=1899");
  if (eraRes.status !== 200) fail("(b): an unknown era is not a server fault: " + eraRes.status);
  if ((await eraRes.json()).era !== null) fail("(b): an unknown era falls back to overall");

  // A guest's seat in a two-human room is the one case that could rank a bot: state the rule once.
  if (outcomeFor({ winner: null, winReason: { kind: "capitals" } }, "blue") !== null) {
    fail("(a): a match with no winner and no winter reason has no outcome");
  }

  // ---- (a) THE TICK'S OWN CAPITAL END, WITH NO FILM (frodo 11400 required 1) --------------
  //
  // The hole 11400 measured: `recordFilm` returns at its `!room.film` guard, so on the tick path
  // closeFilmNow (and the result write inside it) never ran, and a war decided by CAPITALS in a room
  // whose film never opened wrote NOTHING. The match below is not a hand-set `over`: it is a 1942
  // board driven to a capital end by the engine's own order -> walk -> occupy path, then handed to
  // the lobby's write seam with `film === false`, which is the state a failed open leaves behind.
  const { recordFinishedResult } = lobbyMod;
  if (typeof recordFinishedResult !== "function") fail("(a): lobby.mjs exports no recordFinishedResult seam");
  const { armRestoredFilm } = historyMod;

  const shared = storeMod.db;
  const putUser = shared.prepare(
    "INSERT OR IGNORE INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, '', '', '')");
  putUser.run(101, "Alice", "alice");
  putUser.run(102, "Bob", "bob");

  const capitalMatch = drivenCapitalMatch();
  if (!capitalMatch.over || !capitalMatch.winReason || capitalMatch.winReason.kind !== "capitals") {
    fail("(a): fixture - the driven 1942 war must end by capitals: " +
      JSON.stringify({ over: capitalMatch.over, reason: capitalMatch.winReason }));
  }
  const filmless = {
    id: "m-filmless-capital",
    era: "1942",
    film: false,
    seats: { blue: human("Alice"), red: human("Bob") },
    match: capitalMatch,
  };
  // A read that a mutant can make impossible (no table at all) must still FAIL on the arm it grades,
  // never as a harness throw: the module-level readRows() above closes that hole on every store arm.
  const filmlessRows = () => readRows(shared,
    "SELECT match_id, user_key, outcome FROM match_results WHERE match_id = 'm-filmless-capital' ORDER BY user_key");

  recordFinishedResult(filmless);
  const filmlessWrote = filmlessRows();
  if (filmlessWrote.length !== 2) {
    fail("(a): a filmless room over by capitals must write exactly one row per human seat (2), got " +
      filmlessWrote.length + ": " + JSON.stringify(filmlessWrote));
  }
  const wonBy = filmlessWrote.find((row) => row.user_key === "alice");
  const lostBy = filmlessWrote.find((row) => row.user_key === "bob");
  if (!wonBy || wonBy.outcome !== "win" || !lostBy || lostBy.outcome !== "loss") {
    fail("(a): the filmless capital end records the winner's win and the other seat's loss: " + JSON.stringify(filmlessWrote));
  }
  // The write is idempotent, so the filmed path (closeFilmNow first) and this one cannot double-count.
  recordFinishedResult(filmless);
  if (filmlessRows().length !== 2) fail("(a): the filmless end wrote a second row on a second call");

  // The tick's over block must still call that seam: the behaviour above pins the writer, this pins
  // the only call site a filmless capital end can reach (a source shape, like bot_activity.mjs's own
  // read of lobby.mjs). Two calls in the module and no more - one in closeFilmNow, one in the tick.
  const lobbySource = readFileSync(new URL("../../server/lobby.mjs", import.meta.url), "utf8");
  const seamCalls = [...lobbySource.matchAll(/recordFinishedResult\(room\);/g)].map((match) => match.index);
  const inTickBlock = seamCalls.filter((at) => {
    const before = lobbySource.slice(Math.max(0, at - 1200), at);
    // The tick's over block sets the clock and the note, then writes the row; nothing else in the
    // module has that pair in front of this call.
    return before.includes("room.note = resultNote(room.match);") && before.includes('room.clock = "held";');
  });
  if (seamCalls.length !== 2 || inTickBlock.length !== 1) {
    fail("(a): the tick's over block no longer writes the result row - recordFinishedResult call sites: " +
      seamCalls.length + ", of which in the tick's over block: " + inTickBlock.length);
  }

  // ---- (a) THE REPAIR PATH: a film that cannot close must not swallow the row (required 2) --
  //
  // history.mjs's restore arm used to put recordResults INSIDE the film's try, so a film failure
  // skipped the row and a result failure was logged as a film sentence. Both halves are graded here
  // on a store where the film tables throw: the row must still land, and the two failures must each
  // carry their own prefix.
  const restoredRoom = () => ({
    id: "m-restored-repair",
    era: "1942",
    film: true,
    seats: { blue: human("Alice"), red: human("Bob") },
    match: JSON.parse(JSON.stringify({ ...capitalMatch, pendingEvents: [] })),
  });

  const filmDown = storeWithFilmDown();
  const warns = [];
  const realWarn = console.warn;
  console.warn = (...args) => { warns.push(args.map((part) => String(part)).join(" ")); };
  let restored;
  try {
    restored = armRestoredFilm(restoredRoom(), filmDown);
  } finally {
    console.warn = realWarn;
  }
  if (restored !== false) fail("(a): a restored finished room must report no re-armed film: " + JSON.stringify(restored));
  const repairedRows = readRows(filmDown,
    "SELECT user_key, outcome FROM match_results WHERE match_id = 'm-restored-repair' ORDER BY user_key");
  if (repairedRows.length !== 2) {
    fail("(a): a film that cannot close must not swallow the row - the repair path wrote " +
      repairedRows.length + " rows: " + JSON.stringify(repairedRows));
  }
  const filmSentences = warns.filter((line) => line.startsWith("[history]"));
  const resultSentences = warns.filter((line) => line.startsWith("[results]"));
  if (filmSentences.length !== 1 || !/stranded film not closed/.test(filmSentences[0])) {
    fail("(a): the film's own failure must still read as a film sentence: " + JSON.stringify(warns));
  }
  if (resultSentences.length !== 0) {
    fail("(a): a repair that WROTE its row must not log a result failure: " + JSON.stringify(resultSentences));
  }

  const bothDown = storeWithFilmDown({ resultsDown: true });
  const warns2 = [];
  console.warn = (...args) => { warns2.push(args.map((part) => String(part)).join(" ")); };
  try {
    armRestoredFilm(restoredRoom(), bothDown);
  } finally {
    console.warn = realWarn;
  }
  const resultLines = warns2.filter((line) => line.startsWith("[results]"));
  if (resultLines.length !== 1 || !/row not written for room m-restored-repair/.test(resultLines[0])) {
    fail("(a): a result failure on the repair path must be logged as a result sentence: " + JSON.stringify(warns2));
  }
  if (warns2.some((line) => line.startsWith("[history]") && /results/.test(line))) {
    fail("(a): a result failure is still being logged as a film sentence: " + JSON.stringify(warns2));
  }
}
