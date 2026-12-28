// t034_leaderboard - the rated table, the versus-the-computer table and the profile (T-034 step 5,
// card §5/§6/§7.4-5).
// Owner: game.
//
// What breaks if this is removed:
//   - a test account, or a player with no rated war, appears on the rated table      -> (a) red;
//   - the table stops ordering by rating (or the public shape grows a column)        -> (a) red;
//   - the bot table hardcodes four levels instead of reading the levels present      -> (b) red;
//   - the "fastest win" counts a fast LOSS as a fast win                            -> (b) red;
//   - an era filter reads the whole ledger, or an unknown era 500s                   -> (c) red;
//   - a no-contest (winner NULL) is counted as a rated war                          -> (c) red;
//   - the profile sums the wrong seat, or invents zeros for a filmless war           -> (d) red;
//   - the favourite era counts games instead of most games (tie -> most recent)      -> (d) red;
//   - a film the ledger never graded, or one with no film row, is linked             -> (d) red;
//   - the page is an error instead of the empty state with zero matches              -> (e) red;
//   - an account id, username_key, created_at or an email-shaped handle leaves        -> (f) red.
//
// The store arms run on an in-memory SQLite database (the module takes a handle). The empty-state arm
// spawns web/server/main.mjs against a throwaway root: it is the only way to grade "the page is 200
// with no matches" on the code path that actually serves it. The HTTP arm at the end runs only in a
// full suite, where run.mjs starts a server; run-one-node has none and says so.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const name = "t034_leaderboard";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// The six keys PB-421 shipped. Step 5 adds siblings, never a column to this row.
const LEGACY_KEYS = ["losses", "played", "rank", "resigns", "username", "wins"];

function store() {
  const handle = new DatabaseSync(":memory:");
  handle.exec(`CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL,
    username_key TEXT UNIQUE NOT NULL,
    pass_salt TEXT NOT NULL DEFAULT '',
    pass_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '',
    is_test INTEGER NOT NULL DEFAULT 0
  )`);
  return handle;
}

function addUser(handle, id, username, test = 0) {
  handle.prepare(
    "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at, is_test) VALUES (?, ?, ?, '', '', '2026-12-01T00:00:00.000Z', ?)"
  ).run(id, username, String(username).toLowerCase(), test);
}

function addRating(handle, id, rating, rated, wins, losses) {
  handle.prepare(
    "INSERT INTO ratings (user_id, rating, rated, wins, losses, updated_at) VALUES (?, ?, ?, ?, ?, '2026-12-01T00:00:00.000Z')"
  ).run(id, rating, rated, wins, losses);
}

function addLedger(handle, id, era, endedAt, winner, blue, red, reason = "capitals") {
  handle.prepare(
    `INSERT INTO rating_ledger (match_id, era, ended_at, end_reason, blue_user, red_user, winner,
       blue_before, blue_after, red_before, red_after, k, applied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1200, 1200, 1200, 1200, 32, '2026-12-01T00:00:00.000Z')`
  ).run(id, era, endedAt, reason, blue, red, winner);
}

function addBot(handle, id, userId, era, level, result, rounds) {
  handle.prepare(
    "INSERT INTO bot_results (match_id, user_id, era, level, result, rounds, ended_at) VALUES (?, ?, ?, ?, ?, ?, '2026-12-01T00:00:00.000Z')"
  ).run(id, userId, era, level, result, rounds);
}

function addStats(handle, id, userId, side, cities, lost, killed) {
  handle.prepare(
    "INSERT INTO match_stats (match_id, user_id, side, cities_captured, units_lost, units_killed) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, userId, side, cities, lost, killed);
}

function addResult(handle, id, userKey, username, side, era, outcome, rounds, endedAt) {
  handle.prepare(
    "INSERT INTO match_results (match_id, user_key, username, side, era, opponent, outcome, rounds, ended_at) VALUES (?, ?, ?, ?, ?, 'human', ?, ?, ?)"
  ).run(id, userKey, username, side, era, outcome, rounds, endedAt);
}

function addFilm(handle, id, era, blueUser, redUser, endedAt, winner, rounds) {
  handle.prepare(
    `INSERT INTO matches (id, era, mode, blue_user, red_user, started_at, ended_at, winner, rounds, schema)
     VALUES (?, ?, 'human', ?, ?, '2026-12-01T00:00:00.000Z', ?, ?, ?, 1)`
  ).run(id, era, blueUser, redUser, endedAt, winner, rounds);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function bootServer(dir, port) {
  const child = spawn(process.execPath, [path.join(ROOT, "web", "server", "main.mjs")], {
    cwd: ROOT,
    env: { ...process.env, OPENCHQ_WEB_DATA: dir, PORT: String(port), OPENCHQ_WEB_HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not listen in 20 s: " + out.slice(-800))), 20000);
    const onData = (chunk) => {
      out += chunk.toString();
      if (out.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (!out.includes("OpenCHQ web shell")) reject(new Error("server exited " + code + ": " + out.slice(-800)));
    });
  });
  return ready.then(() => ({ child, exited, output: () => out }));
}

async function stopServer(server) {
  server.child.kill("SIGTERM");
  const done = await Promise.race([server.exited, new Promise((resolve) => setTimeout(() => resolve(null), 8000))]);
  if (done === null) {
    server.child.kill("SIGKILL");
    await server.exited;
  }
}

function keysAre(row, wanted) {
  return Object.keys(row).sort().join(",") === wanted.slice().sort().join(",");
}

export async function run(ctx) {
  const { fail } = ctx;
  const say = (what, actual) => fail(what + ": " + JSON.stringify(actual));

  const savedData = process.env.OPENCHQ_WEB_DATA;
  const root = mkdtempSync(path.join(tmpdir(), "openchq-t034lb-"));
  process.env.OPENCHQ_WEB_DATA = root;
  try {
    const ranking = await import("../../server/ranking.mjs");
    const results = await import("../../server/results.mjs");
    const pages = await import("../../server/pages.mjs");
    const { ensureRatingSchema } = await import("../../server/rating.mjs");
    const { ensureHistorySchema } = await import("../../server/history.mjs");
    const { rankedTable, botTable, playerProfile, RATED_KEYS, BOT_KEYS, BOT_LEVEL_KEYS, PROFILE_KEYS } = ranking;

    const handle = store();
    ensureRatingSchema(handle);
    results.ensureResultsSchema(handle);
    ensureHistorySchema(handle);

    addUser(handle, 1, "Alice");
    addUser(handle, 2, "bob@example.com");
    addUser(handle, 3, "leg", 1);
    addUser(handle, 4, "Cara");
    addUser(handle, 5, "Dan");
    addRating(handle, 1, 1240, 6, 4, 2);
    addRating(handle, 2, 1210, 2, 1, 1);
    addRating(handle, 3, 1900, 9, 9, 0);
    addRating(handle, 4, 1200, 0, 0, 0);

    // The graded wars: 1986 and 1942 between the same pair, a 2023 win for bob, and a NO-CONTEST in
    // 1942 (winner NULL) that must never be counted.
    addLedger(handle, "m1", "1986", "2026-12-01T10:00:00.000Z", "blue", 1, 2);
    addLedger(handle, "m2", "1942", "2026-12-01T12:00:00.000Z", "red", 1, 2, "abandon");
    addLedger(handle, "m3", "1942", "2026-12-01T13:00:00.000Z", null, 1, 2, "no-contest");
    addLedger(handle, "m4", "2023", "2026-12-01T14:00:00.000Z", "red", 1, 2);

    // Alice: 3 wins and 1 loss against the computer, at two levels (3 and 5); the level-3 loss is the
    // FASTEST game she played, so a "fastest" taken over all results would read 1, not 9.
    addBot(handle, "b1", 1, "1986", 3, "win", 12);
    addBot(handle, "b2", 1, "1986", 3, "win", 9);
    addBot(handle, "b3", 1, "1986", 3, "loss", 1);
    addBot(handle, "b4", 1, "1986", 5, "win", 7);
    addBot(handle, "b5", 2, "1942", 3, "loss", 30);

    addStats(handle, "m1", 1, "blue", 3, 4, 6);
    addStats(handle, "m2", 1, "blue", 2, 1, 0);

    // Alice's finished wars: two in 1986, one in 1942. The COUNT wins the favourite era (1986) even
    // though the most recent end is the 1942 one.
    addResult(handle, "m1", "alice", "Alice", "blue", "1986", "win", 9, "2026-12-01T10:00:00.000Z");
    addResult(handle, "m5", "alice", "Alice", "red", "1986", "loss", 11, "2026-12-01T09:00:00.000Z");
    addResult(handle, "m2", "alice", "Alice", "blue", "1942", "loss", 7, "2026-12-01T12:00:00.000Z");

    addFilm(handle, "m1", "1986", "Alice", "bob@example.com", "2026-12-01T10:00:00.000Z", "blue", 9);
    addFilm(handle, "m2", "1942", "Alice", "bob@example.com", "2026-12-01T12:00:00.000Z", "red", 7);
    // A film the ledger never graded, and a graded no-contest with no film: neither is a link.
    addFilm(handle, "m5", "1986", "Alice", "Cara", "2026-12-01T09:00:00.000Z", "red", 11);

    // ---- (a) the rated table ------------------------------------------------------------
    const board = rankedTable({}, handle);
    const names = board.rows.map((row) => row.username);
    if (names.join(",") !== "Alice,bob") say("(a) the rated table is the ranked accounts, by rating", names);
    if (board.rows.map((row) => row.rank).join(",") !== "1,2") say("(a) ranks are 1..n", board.rows);
    if (board.rows[0].rating !== 1240 || board.rows[0].rated !== 6 || board.rows[0].wins !== 4 || board.rows[0].losses !== 2) {
      say("(a) the row carries the stored rating and counters", board.rows[0]);
    }
    for (const row of board.rows) {
      if (!keysAre(row, RATED_KEYS)) say("(a) the rated row is exactly " + RATED_KEYS.join("/"), row);
    }
    if (board.total !== 2) say("(a) total is the visible row count", board.total);
    const mine = rankedTable({ you: "alice" }, handle);
    if (!mine.you || mine.you.rank !== 1 || mine.you.username !== "Alice") say("(a) `you` names the caller's row", mine.you);
    const unranked = rankedTable({ you: "cara" }, handle);
    if (!unranked.you || unranked.you.rank !== null || unranked.you.rated !== 0) {
      say("(a) a player under minRated still sees its own record with rank null", unranked.you);
    }
    if (rankedTable({ you: "nobody" }, handle).you !== null) say("(a) an unknown caller has no row", "fabricated");
    if (board.rows.some((row) => row.username === "leg")) say("(a) a test account is not ranked", board.rows);

    // ---- (b) the versus-the-computer table ----------------------------------------------
    const botBoard = botTable({}, handle);
    if (botBoard.levels.join(",") !== "3,5") say("(b) the level columns are the levels present", botBoard.levels);
    const aliceBot = botBoard.rows.find((row) => row.username === "Alice");
    const bobBot = botBoard.rows.find((row) => row.username === "bob");
    if (!aliceBot || aliceBot.wins !== 3 || aliceBot.losses !== 1) say("(b) Alice's bot record", aliceBot);
    if (!aliceBot || !aliceBot.levels["3"] || aliceBot.levels["3"].fastest !== 9) {
      say("(b) fastest is MIN(rounds) over WINS, never a fast loss", aliceBot && aliceBot.levels);
    }
    if (!aliceBot || !aliceBot.levels["5"] || aliceBot.levels["5"].wins !== 1 || aliceBot.levels["5"].fastest !== 7) {
      say("(b) the second level is its own column", aliceBot && aliceBot.levels);
    }
    if (!bobBot || bobBot.levels["3"].fastest !== null || bobBot.levels["5"] !== undefined) {
      say("(b) a level with no win has a null fastest and no invented column", bobBot);
    }
    for (const row of botBoard.rows) {
      if (!keysAre(row, BOT_KEYS)) say("(b) the bot row is exactly " + BOT_KEYS.join("/"), row);
      for (const level of Object.values(row.levels)) {
        if (!keysAre(level, BOT_LEVEL_KEYS)) say("(b) each level cell is exactly " + BOT_LEVEL_KEYS.join("/"), level);
      }
    }

    // ---- (c) the era filter ------------------------------------------------------------
    const y1986 = rankedTable({ era: "1986" }, handle);
    const y1942 = rankedTable({ era: "1942" }, handle);
    const y2023 = rankedTable({ era: "2023" }, handle);
    if (y1986.era !== "1986" || y1942.era !== "1942") say("(c) the era is echoed back", [y1986.era, y1942.era]);
    const a86 = y1986.rows.find((row) => row.username === "Alice");
    const b42 = y1942.rows.find((row) => row.username === "bob");
    if (!a86 || a86.rated !== 1 || a86.wins !== 1 || a86.losses !== 0) say("(c) 1986 counts only its own war", a86);
    if (!b42 || b42.rated !== 1 || b42.wins !== 1) say("(c) 1942 counts bob's win", b42);
    if (a86 && a86.rating !== 1240) say("(c) the era table shows the current rating, not a replay", a86 && a86.rating);
    const a42 = y1942.rows.find((row) => row.username === "Alice");
    if (!a42 || a42.rated !== 1 || a42.losses !== 1) say("(c) the no-contest adds no rated war", a42);
    const b23 = y2023.rows.find((row) => row.username === "bob");
    if (!b23 || b23.wins !== 1) say("(c) the 2023 war lands in 2023", b23);
    const unknown = rankedTable({ era: "1899" }, handle);
    if (unknown.era !== null || unknown.total !== board.total) say("(c) an unknown era is ignored", unknown.era);
    const bot1942 = botTable({ era: "1942" }, handle);
    if (bot1942.rows.length !== 1 || bot1942.rows[0].username !== "bob") say("(c) the bot table filters by era", bot1942.rows);
    // PB-429 overturns the old rule here: the columns are the levels THIS era's shown rows carry,
    // not the whole store's. 1942 holds bob's level-3 row only, so its table has one level column.
    if (bot1942.levels.join(",") !== "3") say("(c) the level columns are this era's own levels", bot1942.levels);
    const noContest = handle.prepare("SELECT COUNT(*) AS n FROM rating_ledger WHERE winner IS NULL").get();
    if (Number(noContest.n) !== 1) say("(c) fixture: the no-contest row exists", noContest);

    // ---- (d) the profile ---------------------------------------------------------------
    const alice = playerProfile("alice", handle);
    if (!alice) fail("(d) the profile of an existing account must exist");
    if (alice.cities !== 5 || alice.unitsLost !== 5 || alice.unitsKilled !== 6) {
      say("(d) the profile sums this account's match_stats", { cities: alice.cities, lost: alice.unitsLost, killed: alice.unitsKilled });
    }
    if (alice.rated !== 6 || alice.wins !== 4 || alice.losses !== 2 || alice.rating !== 1240) {
      say("(d) the profile carries the rating row", alice);
    }
    if (alice.favouriteEra !== "1986") say("(d) favourite era is MOST GAMES, tie -> most recent end", alice.favouriteEra);
    if (alice.films.map((film) => film.id).join(",") !== "m2,m1") {
      say("(d) films are the graded wars with a film row, newest first", alice.films.map((film) => film.id));
    }
    if (alice.bot.wins !== 3 || alice.bot.losses !== 1) say("(d) the profile carries the bot record", alice.bot);
    if (!keysAre(alice, PROFILE_KEYS)) say("(d) the profile is exactly " + PROFILE_KEYS.join("/"), Object.keys(alice));
    const cara = playerProfile("cara", handle);
    if (!cara) fail("(d) a registered account with no finished war still has a profile");
    if (cara.cities !== null || cara.unitsLost !== null || cara.unitsKilled !== null) {
      say("(d) no match_stats row is UNKNOWN, not zero", { cities: cara.cities, lost: cara.unitsLost, killed: cara.unitsKilled });
    }
    if (playerProfile("nobody", handle) !== null) say("(d) an unknown name is null, never a fabricated profile", "row");
    const bob = playerProfile("bob", handle);
    if (!bob || bob.username !== "bob") say("(d) an email-shaped handle is shown as its public name", bob && bob.username);

    // ---- (f) privacy -------------------------------------------------------------------
    const shaped = JSON.stringify({ rated: board, bot: botBoard, profile: alice });
    for (const forbidden of ["username_key", "user_id", "created_at", "is_test", "pass_hash", "@example.com"]) {
      if (shaped.includes(forbidden)) say("(f) a private column reached a public shape: " + forbidden, shaped.slice(0, 400));
    }
    const rendered = pages.leaderboardPage({ rated: board, bot: botBoard }) + pages.playerPage(alice, { viewer: "Alice" }) +
      pages.playerPage(bob, { viewer: null });
    if (rendered.includes("@example.com")) say("(f) the page printed an email-shaped handle", "leak");
    if (pages.escapeHtml('"<x>&') !== "&quot;&lt;x&gt;&amp;") say("(f) a handle is escaped on the way into the page", "unescaped");
    const legacy = results.leaderboard({}, handle);
    for (const row of legacy.rows) {
      if (!keysAre(row, LEGACY_KEYS)) say("(f) PB-421's board row is still its six keys", row);
    }

    // ---- (h) PB-429: no column without a cell under it ---------------------------------
    // The fixture's bot rows are 1986 only, and the marked account "leg" has none at all. 2023 asks
    // for a table with no rows: it must carry no level column, because a header with nothing under
    // it is a claim the page cannot keep.
    const empty2023 = botTable({ era: "2023" }, handle);
    if (!Array.isArray(empty2023.rows) || empty2023.rows.length !== 0) say("(h) 2023 has no bot rows in the fixture", empty2023.rows);
    if (empty2023.levels.length !== 0) say("(h) an empty table has no level columns", empty2023.levels);
    const y1986b = botTable({ era: "1986" }, handle);
    if (y1986b.levels.join(",") !== "3,5") say("(h) the columns are the levels the shown rows carry", y1986b.levels);

    // ---- (g) PB-428: an era ID is not a player's word for it -----------------------------
    // 9999 is the concealed scenario. The lobby calls it "Concealed (fog of war)"; the profile, the
    // chip and the ?era= subtitle must print that name while the ID stays in the href and the JSON.
    const concealedProfile = {
      username: "cara", favouriteEra: "9999", rating: 1216, rated: 1, wins: 1, losses: 0,
      cities: null, unitsLost: null, unitsKilled: null, bot: { wins: 0, losses: 0 }, films: [],
    };
    const profileHtml = pages.playerPage(concealedProfile);
    if (!profileHtml.includes("Favourite era: Concealed (fog of war).")) {
      say("(g) the profile names the concealed era", profileHtml.slice(0, 300));
    }
    if (profileHtml.includes(">9999<") || /favourite era:[^<]*\b9999\b/i.test(profileHtml)) {
      say("(g) the profile shows no bare 9999", "bare");
    }
    const lobby = readFileSync(path.join(ROOT, "web/public/index.html"), "utf8");
    const option = lobby.match(/<option value="9999">([^<]+)<\/option>/);
    if (!option) say("(g) the lobby still names the concealed era in its select", "no option");
    else if (option[1].trim() !== pages.eraLabel("9999")) {
      say("(g) the page's name for 9999 is the lobby's name", { lobby: option[1].trim(), page: pages.eraLabel("9999") });
    }

    // ---- (e) the empty state, on a real boot -------------------------------------------
    const emptyDir = mkdtempSync(path.join(tmpdir(), "openchq-t034empty-"));
    const port = await freePort();
    const server = await bootServer(emptyDir, port);
    try {
      const base = "http://127.0.0.1:" + port;
      const pageRes = await fetch(base + "/leaderboard");
      const html = await pageRes.text();
      if (pageRes.status !== 200) say("(e) /leaderboard with no matches is 200", pageRes.status);
      if (!html.includes("No ranked matches yet")) say("(e) the empty state says so", html.slice(0, 300));
      // PB-428: the store's eras include 9999, so the served empty page already carries the chip.
      if (!html.includes(">Concealed (fog of war)</a>")) say("(g) the served chip carries the player's name", "chip");
      if (html.includes(">9999<")) say("(g) no served chip shows a bare 9999", "bare");
      if (!html.includes('href="/leaderboard?era=9999"')) say("(g) the chip's href keeps the ID", "href");
      const concealedRes = await fetch(base + "/leaderboard?era=9999");
      const concealedHtml = await concealedRes.text();
      if (concealedRes.status !== 200) say("(g) ?era=9999 is a 200 page", concealedRes.status);
      if (!concealedHtml.includes("Wars in Concealed (fog of war).")) say("(g) the ?era= subtitle names the era", concealedHtml.slice(0, 400));
      const concealedApi = await (await fetch(base + "/api/leaderboard?era=9999")).json();
      if (concealedApi.era !== "9999") say("(g) the JSON keeps the ID", concealedApi.era);
      if (!html.includes('id="vsbot"') || !html.includes("<th>Player</th>")) {
        say("(e) the vs-bot table header is still painted", html.slice(0, 300));
      }
      const api = await (await fetch(base + "/api/leaderboard")).json();
      if (!api.rated || api.rated.total !== 0 || api.rated.rows.length !== 0) say("(e) the JSON rated table is empty, not absent", api.rated);
      if (!api.vsBot || api.vsBot.total !== 0 || !Array.isArray(api.vsBot.rows)) say("(e) the JSON bot table is empty, not absent", api.vsBot);
      // PB-429: an empty store must not print a level header over an empty table.
      if (Array.isArray(api.vsBot && api.vsBot.levels) && api.vsBot.levels.length !== 0) {
        say("(h) the empty JSON carries no level", api.vsBot.levels);
      }
      if (/Lv \d/.test(html)) say("(h) the served empty table prints no level column", (html.match(/Lv \d[^<]*/) || [""])[0]);
      if (!Array.isArray(api.rows) || !Array.isArray(api.eras)) say("(e) PB-421's board keys are still there", Object.keys(api));
      const missing = await fetch(base + "/player/nobody");
      if (missing.status !== 404) say("(e) an unknown player is 404", missing.status);
      if (!(await missing.text()).includes("No such player")) say("(e) the 404 page says which name is missing", "body");
    } finally {
      await stopServer(server);
      rmSync(emptyDir, { recursive: true, force: true });
    }

    // ---- (g) the wire, only where a server exists --------------------------------------
    if (ctx.base) {
      const res = await fetch(ctx.base + "/api/leaderboard?era=1986");
      if (res.status !== 200) say("(g) the extended route answers 200", res.status);
      const body = await res.json();
      for (const key of ["rows", "overall", "byEra", "rated", "vsBot"]) {
        if (!(key in body)) say("(g) the payload carries " + key, Object.keys(body));
      }
      for (const row of body.rated.rows) {
        if (!keysAre(row, RATED_KEYS)) say("(g) the wire rated row is the whitelist", row);
      }
      for (const row of body.vsBot.rows) {
        if (!keysAre(row, BOT_KEYS)) say("(g) the wire bot row is the whitelist", row);
      }
    }
  } finally {
    if (savedData === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = savedData;
    rmSync(root, { recursive: true, force: true });
  }
}

// PB-1025: wire-class node (census #19953, re-measured at base 3368367). First wire reach
// t034_leaderboard.mjs:384 (base); standalone under _only.mjs at base: ONE_OK at base only because the wire arm is conditional; the declaration pins the standalone verdict to the in-suite one. Class: server-wire.
// Declared at END-OF-FILE on purpose: a line inserted above any checked-in ledger anchor in
// this file would shift the anchor and stale the ledger (the PB-1020 EOF rule). The export is
// inert in-suite - runNodeTests never reads it - so in-suite counts cannot move; standalone,
// _only.mjs routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam) instead
// of the raw wire error.
export const requiresWire = true;
