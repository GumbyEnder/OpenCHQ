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

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const name = "t031_leaderboard";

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
  try {
    results = await import("../../server/results.mjs");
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
  const wrote = recordResults(capital, handle, new Date("2026-11-30T12:00:00.000Z"));
  if (wrote.rows !== 2 || wrote.inserted !== 2) fail("(a): a finished human match must write one row per account: " + JSON.stringify(wrote));
  const rows = handle.prepare("SELECT * FROM match_results WHERE match_id = 'm-capital' ORDER BY user_key").all();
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
  const resigned = recordResults(resign, handle);
  if (resigned.rows !== 2) fail("(a): a resignation must write two rows: " + JSON.stringify(resigned));
  const resignRows = handle.prepare("SELECT user_key, outcome FROM match_results WHERE match_id = 'm-resign' ORDER BY user_key").all();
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
  recordResults(bot, handle);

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
  if (recordResults(live, handle).inserted !== 0) fail("(a): a live match must insert no row");

  // A replay/restore is idempotent: same key, no second row.
  const again = recordResults(capital, handle, new Date("2026-11-30T12:05:00.000Z"));
  if (again.inserted !== 0) fail("(a): a second close-time call must insert nothing: " + JSON.stringify(again));
  const countCapital = handle.prepare("SELECT COUNT(*) AS n FROM match_results WHERE match_id = 'm-capital'").get().n;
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
}
