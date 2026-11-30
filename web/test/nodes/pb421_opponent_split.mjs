// pb421_opponent_split - the board split by the opponent stored on each finished war.
//
// What breaks if this is removed:
//   - the board cannot tell a war against a machine from a war against a person  -> (a) red;
//   - the era tabs and the split stop composing (a 1942 table counts a 1986 war) -> (b) red;
//   - a member with only bot wars reads its bot record on the human side         -> (c) red;
//   - the split leaks the opponent, a seat, a match id or an account key         -> (d) red;
//   - `bot:N` stops being the key, so level 2 and level 4 read as one bucket      -> (e) red.
//
// Every fixture is a real finished room recorded through recordResults(), so the stored `opponent`
// column is written by the product and read by the split - not a hand-set flag on a row. The store
// arms run on an in-memory SQLite database; the HTTP arm reads the runner's own server.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const name = "pb421_opponent_split";

// The six keys publicRow() whitelists. A split row that gains a seventh (opponent, side, match id,
// user key) reds arm (d) before any of it can reach a page.
const KEYS = ["losses", "played", "rank", "resigns", "username", "wins"];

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

function find(rows, username) {
  return (rows || []).find((row) => row.username === username) || null;
}

function namesOf(rows) {
  return (rows || []).map((row) => row.username).sort().join(",");
}

export async function run({ fail, base }) {
  // db.mjs reads OPENCHQ_WEB_DATA at import; point it at a throwaway before loading results.mjs so the
  // pin can never touch the account store of the host it runs on (t031's rule, same reason).
  const saved = process.env.OPENCHQ_WEB_DATA;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb421-"));
  process.env.OPENCHQ_WEB_DATA = dir;
  let results;
  try {
    results = await import("../../server/results.mjs");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
  }
  const { ensureResultsSchema, recordResults, leaderboard } = results;

  const handle = store();
  ensureResultsSchema(handle);
  addUser(handle, 1, "Alice");
  addUser(handle, 2, "Bob");
  addUser(handle, 3, "Cara");
  addUser(handle, 4, "Dan");

  const at = new Date("2026-11-30T12:00:00.000Z");
  // Alice and Bob: a human war, Alice wins by capitals, 1986.
  recordResults(room("m-human-1986", "1986",
    { blue: human("Alice"), red: human("Bob") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 9 }, round: 9 }), handle, at);
  // Alice and the machine at level 2, twice: once in 1986, once in 1942.
  recordResults(room("m-bot2-1986", "1986",
    { blue: human("Alice"), red: { username: "Bot", kind: "bot" } },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 5 }, round: 5 },
    { opponentLevel: 2, mode: "bot" }), handle, at);
  recordResults(room("m-bot2-1942", "1942",
    { blue: human("Alice"), red: { username: "Bot", kind: "bot" } },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 6 }, round: 6 },
    { opponentLevel: 2, mode: "bot" }), handle, at);
  // Cara and the machine at level 4: the machine wins, 1986.
  recordResults(room("m-bot4-1986", "1986",
    { blue: human("Cara"), red: { username: "Bot", kind: "bot" } },
    { winner: "red", reason: { kind: "capitals", side: "red", round: 8 }, round: 8 },
    { opponentLevel: 4, mode: "bot" }), handle, at);

  // The stored column is the ONLY source the split may read. If a fixture wrote the wrong kind, say so
  // here instead of letting a downstream count look right for the wrong reason.
  const storedKinds = handle.prepare("SELECT DISTINCT opponent FROM match_results ORDER BY opponent").all()
    .map((row) => row.opponent);
  if (storedKinds.join(",") !== "bot:2,bot:4,human") {
    fail("(a): the stored opponent column is the split's only source: " + JSON.stringify(storedKinds));
  }

  // ---- (a) the two sides count the right war --------------------------------
  const all = leaderboard({}, handle);
  const humans = leaderboard({ opponent: "human" }, handle);
  const computers = leaderboard({ opponent: "computer" }, handle);

  if (all.opponent !== null) fail("(a): the whole board echoes no split: " + JSON.stringify(all.opponent));
  if (humans.opponent !== "human") fail("(a): the human read echoes the applied split: " + JSON.stringify(humans.opponent));
  if (computers.opponent !== "computer") fail("(a): the computer read echoes the applied split: " + JSON.stringify(computers.opponent));

  const hAlice = find(humans.rows, "Alice");
  const hBob = find(humans.rows, "Bob");
  if (!hAlice || hAlice.wins !== 1 || hAlice.losses !== 0) {
    fail("(a): the human side counts the human war for its winner: " + JSON.stringify(humans.rows));
  }
  if (!hBob || hBob.losses !== 1 || hBob.wins !== 0) {
    fail("(a): the human side counts the human war for the other seat: " + JSON.stringify(humans.rows));
  }
  if (find(humans.rows, "Cara")) {
    fail("(a): a bot war must not appear on the human side: " + JSON.stringify(humans.rows));
  }
  const cAlice = find(computers.rows, "Alice");
  const cCara = find(computers.rows, "Cara");
  if (!cAlice || cAlice.wins !== 2) {
    fail("(a): the computer side counts both bot wars: " + JSON.stringify(computers.rows));
  }
  if (!cCara || cCara.losses !== 1 || cCara.wins !== 0) {
    fail("(a): the computer side counts the machine's win: " + JSON.stringify(computers.rows));
  }
  if (find(computers.rows, "Bob")) {
    fail("(a): a human war must not appear on the computer side: " + JSON.stringify(computers.rows));
  }
  if (humans.total !== 2 || computers.total !== 2 || all.total !== 3) {
    fail("(a): each side counts only its own wars: human=" + humans.total +
      " computer=" + computers.total + " all=" + all.total);
  }
  const aAlice = find(all.rows, "Alice");
  if (!aAlice || aAlice.wins !== 3) {
    fail("(a): the whole board still sees every war: " + JSON.stringify(all.rows));
  }

  // ---- (b) the era table and the split compose ------------------------------
  const bot2_1942 = leaderboard({ era: "1942", opponent: "computer" }, handle);
  const bot2_1942_again = leaderboard({ era: "1942", opponent: "bot:2" }, handle);
  const human_1942 = leaderboard({ era: "1942", opponent: "human" }, handle);
  const comp1986 = leaderboard({ era: "1986", opponent: "computer" }, handle);
  if (bot2_1942.era !== "1942" || bot2_1942.opponent !== "computer") {
    fail("(b): era and split are both echoed: " + JSON.stringify({ era: bot2_1942.era, opponent: bot2_1942.opponent }));
  }
  if (bot2_1942.total !== 1 || !find(bot2_1942.rows, "Alice") || find(bot2_1942.rows, "Alice").wins !== 1) {
    fail("(b): the 1942 computer table holds Alice's level-2 win: " + JSON.stringify(bot2_1942.rows));
  }
  if (bot2_1942_again.total !== 1 || !find(bot2_1942_again.rows, "Alice")) {
    fail("(b): a level selector composes with an era: " + JSON.stringify(bot2_1942_again.rows));
  }
  if (human_1942.total !== 0 || human_1942.rows.length !== 0) {
    fail("(b): the 1942 human side is empty, not a fallback to another split: " + JSON.stringify(human_1942.rows));
  }
  if (comp1986.total !== 2 || namesOf(comp1986.rows) !== "Alice,Cara") {
    fail("(b): the 1986 computer table holds the level-2 win and the level-4 loss: " + namesOf(comp1986.rows));
  }
  if ((humans.byEra["1942"] || []).length !== 0) {
    fail("(b): the per-era table carries the same split: 1942 human = " + JSON.stringify(humans.byEra["1942"]));
  }
  if (namesOf(humans.byEra["1986"]) !== "Alice,Bob") {
    fail("(b): the 1986 human table is the human war's two seats: " + namesOf(humans.byEra["1986"]));
  }

  // ---- (c) a member reads 0 on the side it has not played --------------------
  const caraHuman = leaderboard({ opponent: "human", you: "cara" }, handle);
  if (!caraHuman.you || caraHuman.you.rank !== null || caraHuman.you.username !== "Cara" ||
      caraHuman.you.wins !== 0 || caraHuman.you.losses !== 0 || caraHuman.you.resigns !== 0 ||
      caraHuman.you.played !== 0) {
    fail("(c): a bot-only member reads 0/0/0 on the human side: " + JSON.stringify(caraHuman.you));
  }
  const bobComputer = leaderboard({ opponent: "computer", you: "bob" }, handle);
  if (!bobComputer.you || bobComputer.you.rank !== null || bobComputer.you.username !== "Bob" ||
      bobComputer.you.wins !== 0 || bobComputer.you.losses !== 0 || bobComputer.you.resigns !== 0) {
    fail("(c): a human-only member reads 0/0/0 on the computer side: " + JSON.stringify(bobComputer.you));
  }
  const aliceHuman = leaderboard({ opponent: "human", you: "alice" }, handle);
  if (!aliceHuman.you || aliceHuman.you.rank !== 1 || aliceHuman.you.wins !== 1 || aliceHuman.you.losses !== 0) {
    fail("(c): a mixed member reads the human side's own counters: " + JSON.stringify(aliceHuman.you));
  }
  const aliceComputer = leaderboard({ opponent: "computer", you: "alice" }, handle);
  if (!aliceComputer.you || aliceComputer.you.wins !== 2 || aliceComputer.you.losses !== 0) {
    fail("(c): a mixed member reads the computer side's own counters: " + JSON.stringify(aliceComputer.you));
  }
  if (leaderboard({ opponent: "human", you: "nobody" }, handle).you !== null) {
    fail("(c): an unknown caller gets null, never a fabricated 0");
  }
  if (leaderboard({ opponent: "human" }, handle).you !== null) {
    fail("(c): a visitor has no own row");
  }

  // ---- (d) the split keeps the public whitelist -----------------------------
  for (const board of [all, humans, computers]) {
    for (const row of board.rows) {
      const keys = Object.keys(row).sort();
      if (keys.join(",") !== KEYS.join(",")) {
        fail("(d): the split row carries exactly the public counters: " + JSON.stringify(row));
      }
      for (const [field, value] of Object.entries(row)) {
        if (field === "opponent" || field === "side" || field === "matchId" || field === "userKey") {
          fail("(d): the split row carries a private field: " + JSON.stringify(row));
        }
        if (typeof value === "string" && /^[0-9a-f]{16}$/.test(value)) {
          fail("(d): a match id leaked into the split: " + JSON.stringify(row));
        }
      }
    }
    const text = JSON.stringify(board);
    if (/m-human-1986|m-bot2-1986|m-bot2-1942|m-bot4-1986/.test(text)) {
      fail("(d): the split leaks a match id: " + text.slice(0, 240));
    }
    if (text.includes("2026-11-30T12:00:00.000Z")) {
      fail("(d): the split leaks the end date: " + text.slice(0, 240));
    }
    if (/"user_?key"/i.test(text)) {
      fail("(d): the split leaks an account key: " + text.slice(0, 240));
    }
  }

  // ---- (e) the bot's level is the key ---------------------------------------
  const lvl2 = leaderboard({ opponent: "bot:2" }, handle);
  const lvl4 = leaderboard({ opponent: "bot:4" }, handle);
  if (lvl2.opponent !== "bot:2" || lvl2.total !== 1) {
    fail("(e): bot:2 selects one level, echoed as its key: " + JSON.stringify({ opponent: lvl2.opponent, total: lvl2.total }));
  }
  if (!find(lvl2.rows, "Alice") || find(lvl2.rows, "Cara") || find(lvl2.rows, "Alice").wins !== 2) {
    fail("(e): bot:2 selects only the level-2 wars: " + JSON.stringify(lvl2.rows));
  }
  if (lvl4.opponent !== "bot:4" || lvl4.total !== 1 || !find(lvl4.rows, "Cara") || find(lvl4.rows, "Alice")) {
    fail("(e): bot:4 selects only the level-4 war: " + JSON.stringify(lvl4.rows));
  }
  if (leaderboard({ opponent: "bot" }, handle).opponent !== "computer") {
    fail("(e): 'bot' means the whole computer side, the same bucket as 'computer'");
  }

  // ---- the HTTP read the page uses ------------------------------------------
  const res = await fetch(base + "/api/leaderboard?opponent=human");
  if (res.status !== 200) fail("(a): /api/leaderboard?opponent=human must answer 200: " + res.status);
  const body = await res.json();
  if (body.opponent !== "human") fail("(a): the HTTP read echoes the split: " + JSON.stringify(body.opponent));
  if (!Array.isArray(body.rows)) fail("(a): the HTTP split carries rows: " + JSON.stringify(body).slice(0, 200));
  const bogus = await fetch(base + "/api/leaderboard?opponent=aliens");
  if (bogus.status !== 200) fail("(a): an unknown split is not a server fault: " + bogus.status);
  if ((await bogus.json()).opponent !== null) {
    fail("(a): an unknown split falls back to the whole board, like an unknown era");
  }
}
