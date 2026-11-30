// pb422_test_accounts - a live leg's account is marked at registration and is not ranked.
//
// What breaks if this is removed:
//   - the register route stops honouring the verified token, so every leg account ranks  -> (a) red;
//   - a body field (or a name pattern) decides the marker instead of the server's secret -> (a) red;
//   - the board counts a flagged account in `rows`, in any era tab, or in `total`       -> (b) red;
//   - a flagged caller cannot read its own record, or `you` invents a rank for it        -> (c) red;
//   - flagging an account that already has rows does not remove it from the board        -> (d) red.
//
// (d) is the shape of the reviewed data step: the marker is read at query time, so flipping it hides
// history without deleting it. The account row and every match_results row survive.
//
// The store arms run on an in-memory SQLite database whose users table PREDATES the column (so the
// migration is graded too); the route arms read the runner's own server and the database it holds.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LOCAL_TEST_TOKEN } from "../localtoken.mjs";

export const name = "pb422_test_accounts";

const HEADER = "x-openchq-test-account";

function legacyStore() {
  const handle = new DatabaseSync(":memory:");
  // No is_test: exactly the shape a store has on a host that has not migrated yet.
  handle.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
      pass_salt TEXT NOT NULL DEFAULT '', pass_hash TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT ''
    );
  `);
  return handle;
}

function putUser(handle, id, username) {
  handle.prepare("INSERT INTO users (id, username, username_key, created_at) VALUES (?, ?, ?, ?)").run(
    id, username, username.toLowerCase(), "2026-11-30T00:00:00.000Z"
  );
}

function putResult(handle, matchId, username, era, outcome) {
  handle.prepare(
    `INSERT INTO match_results (match_id, user_key, username, side, era, opponent, outcome, rounds, ended_at)
     VALUES (?, ?, ?, 'blue', ?, 'bot:2', ?, 3, '2026-11-30T00:00:00.000Z')`
  ).run(matchId, username.toLowerCase(), username, era, outcome);
}

export async function run({ fail, base }) {
  // db.mjs reads OPENCHQ_WEB_DATA at import; point it at a throwaway before loading the modules so the
  // pin can never touch the account store of the host it runs on (t031's rule, same reason).
  const saved = process.env.OPENCHQ_WEB_DATA;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb422-"));
  process.env.OPENCHQ_WEB_DATA = dir;
  let results;
  let storeMod;
  try {
    results = await import("../../server/results.mjs");
    storeMod = await import("../../server/db.mjs");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
  }
  const { ensureResultsSchema, leaderboard } = results;
  const { register, testTokenAccepted } = storeMod;

  // ---- (a) the marker is written by the account store, and only when the caller proves the secret --
  const handle = legacyStore();
  ensureResultsSchema(handle);
  const cols = handle.prepare("PRAGMA table_info(users)").all().map((col) => col.name);
  if (!cols.includes("is_test")) fail("(a): the store must gain the is_test column, not fail to read: " + JSON.stringify(cols));

  const plain = register("PlayerOne", "hunter2hunter2", {}, handle);
  if (plain.error || plain.test !== false) fail("(a): an ordinary registration is not a test account: " + JSON.stringify(plain));
  const flagged = register("LegAcct", "hunter2hunter2", { test: true }, handle);
  if (flagged.error || flagged.test !== true) fail("(a): a verified test registration must write the marker: " + JSON.stringify(flagged));
  if (register("LegAcct", "hunter2hunter2", { test: true }, handle).error !== "That name is taken.") {
    fail("(a): the marker does not weaken the duplicate-name refusal");
  }
  const stored = handle.prepare("SELECT username_key, is_test FROM users ORDER BY username_key").all();
  if (JSON.stringify(stored) !== JSON.stringify([{ username_key: "legacct", is_test: 1 }, { username_key: "playerone", is_test: 0 }])) {
    fail("(a): the marker is a column on the account, 1 for the leg and 0 for the player: " + JSON.stringify(stored));
  }

  // The token is compared with the host's secret, and a short secret is not a secret.
  const secret = "0123456789abcdef0123";
  if (!testTokenAccepted(secret, secret)) fail("(a): the host's own token must be accepted");
  if (testTokenAccepted(secret + "x", secret)) fail("(a): a token that is not the host's must be refused");
  if (testTokenAccepted("", secret)) fail("(a): an empty token must be refused");
  if (testTokenAccepted(secret, "short")) fail("(a): a secret under 16 characters must be refused");
  if (testTokenAccepted(secret, "")) fail("(a): a host with no secret must refuse every token");

  // ---- (b) a flagged account's results stay out of every tab and out of the count ------------------
  putUser(handle, 11, "Spectator");
  putResult(handle, "m-1", "LegAcct", "1942", "resign");   // the leg's own finished war
  putResult(handle, "m-2", "PlayerOne", "1986", "win");    // a real player, same board
  putResult(handle, "m-3", "Spectator", "1986", "loss");

  const board = leaderboard({}, handle);
  const names = board.rows.map((row) => row.username);
  if (names.includes("LegAcct")) fail("(b): a flagged account must not be in the overall table: " + JSON.stringify(names));
  if (!names.includes("PlayerOne") || !names.includes("Spectator")) {
    fail("(b): the control accounts must still be ranked: " + JSON.stringify(names));
  }
  if (board.total !== 2) fail("(b): the count is the ranked accounts only, not the rows: " + board.total);
  for (const era of board.eras) {
    const tab = board.byEra[era] || [];
    if (tab.some((row) => row.username === "LegAcct")) fail("(b): the flagged account is in the " + era + " tab: " + JSON.stringify(tab));
  }
  if ((board.byEra["1942"] || []).length !== 0) {
    fail("(b): the 1942 table holds only the flagged account's war, so it must be empty: " + JSON.stringify(board.byEra["1942"]));
  }
  const era1942 = leaderboard({ era: "1942" }, handle);
  if (era1942.rows.length !== 0 || era1942.total !== 0) {
    fail("(b): a selected era applies the same filter: " + JSON.stringify({ rows: era1942.rows, total: era1942.total }));
  }

  // ---- (c) the caller still reads its own record, without a rank ----------------------------------
  const mine = leaderboard({ you: "legacct" }, handle);
  if (!mine.you || mine.you.username !== "LegAcct") {
    fail("(c): `you` must resolve for an unranked account: " + JSON.stringify(mine.you));
  } else {
    if (mine.you.rank !== null) fail("(c): an unranked row has no rank: " + JSON.stringify(mine.you));
    if (mine.you.wins !== 0 || mine.you.losses !== 0 || mine.you.resigns !== 1 || mine.you.played !== 1) {
      fail("(c): the unranked own row still carries the real counters: " + JSON.stringify(mine.you));
    }
  }
  if (mine.rows.some((row) => row.username === "LegAcct")) fail("(c): the own row must not be inserted into the table");
  const mineEra = leaderboard({ era: "1942", you: "legacct" }, handle);
  if (!mineEra.you || mineEra.you.rank !== null || mineEra.you.resigns !== 1) {
    fail("(c): the per-era own row is resolved the same way: " + JSON.stringify(mineEra.you));
  }
  if (mineEra.rows.length !== 0) fail("(c): the per-era table still leaves the flagged row out");
  const player = leaderboard({ you: "playerone" }, handle);
  const playerRow = player.rows.find((row) => row.username === "PlayerOne");
  if (!player.you || !playerRow || player.you.rank !== playerRow.rank || player.you.rank === null) {
    fail("(c): a ranked caller keeps its ranked own row: " + JSON.stringify({ you: player.you, row: playerRow }));
  }
  if (leaderboard({ you: "nobody" }, handle).you !== null) fail("(c): a caller with no rows still gets null");

  // ---- (d) the marker is read at query time: flagging history hides it without deleting it --------
  const before = handle.prepare("SELECT COUNT(*) AS n FROM match_results").get().n;
  handle.prepare("UPDATE users SET is_test = 1 WHERE username_key = ?").run("playerone");
  const after = leaderboard({}, handle);
  if (after.rows.some((row) => row.username === "PlayerOne")) {
    fail("(d): flagging an account that already has rows must remove it from every table: " + JSON.stringify(after.rows));
  }
  if (after.total !== 1) fail("(d): the count follows the marker: " + after.total);
  const afterMine = leaderboard({ you: "playerone" }, handle);
  if (!afterMine.you || afterMine.you.rank !== null || afterMine.you.wins !== 1) {
    fail("(d): the flagged account still reads its own 1 win: " + JSON.stringify(afterMine.you));
  }
  const afterCount = handle.prepare("SELECT COUNT(*) AS n FROM match_results").get().n;
  if (Number(afterCount) !== Number(before)) fail("(d): the data step must hide rows, not delete them: " + before + " -> " + afterCount);

  // ---- (a) the route: the header, verified against this host's secret, is what writes the marker ----
  if (typeof base !== "string" || !base) fail("(a): the route arms need the runner's server");
  const post = (body, headers = {}) => fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const plainRes = await post({ username: "HttpPlain", password: "pw-http-plain-1", test: true, is_test: 1 });
  if (plainRes.status !== 200) fail("(a): an ordinary registration with a test field in the body must still succeed: " + plainRes.status);
  const testRes = await post({ username: "HttpTest", password: "pw-http-test-1" }, { [HEADER]: LOCAL_TEST_TOKEN });
  if (testRes.status !== 200) fail("(a): the route must accept the host's token: " + testRes.status + " " + (await testRes.text()).slice(0, 120));
  const wrongRes = await post({ username: "HttpWrong", password: "pw-http-wrong-1" }, { [HEADER]: LOCAL_TEST_TOKEN + "x" });
  if (wrongRes.status !== 403) fail("(a): a token this host does not hold must be refused, not silently ranked: " + wrongRes.status);

  // The rows the route wrote, read from the database the runner's server holds (the runner publishes
  // the dir it spawned the server with; a probe that starts its own server publishes its own).
  const liveDir = process.env.OPENCHQ_SUITE_DATA;
  if (!liveDir) {
    fail("(a): the host running this pin must name its server's data dir in OPENCHQ_SUITE_DATA");
  } else {
    const live = new DatabaseSync(path.join(liveDir, "openchq.sqlite"));
    const marks = live.prepare("SELECT username_key, is_test FROM users WHERE username_key IN ('httpplain','httptest','httpwrong')").all();
    const markOf = (key) => {
      const row = marks.find((entry) => entry.username_key === key);
      return row ? Number(row.is_test) : null;
    };
    if (markOf("httptest") !== 1) fail("(a): the route did not mark the verified test account: " + JSON.stringify(marks));
    if (markOf("httpplain") !== 0) fail("(a): a body field must not set the marker: " + JSON.stringify(marks));
    if (markOf("httpwrong") !== null) fail("(a): a refused registration must write no account at all: " + JSON.stringify(marks));
    live.close();
  }

  // The refused token cannot have created a session either: the page would otherwise be signed in.
  if (wrongRes.headers.get("set-cookie")) fail("(a): a refused registration must not open a session");
}