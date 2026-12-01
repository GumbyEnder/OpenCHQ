// t034_finish - the rating's finish hook and its boot reconcile (T-034 step 2, card §4 and §9.2).
// Owner: game.
//
// What breaks if this is removed:
//   - the finish seam stops rating a war                                        -> (a) red;
//   - the boot reconcile does not run, so a crash between T-031's commit and the hook loses the
//     rating for ever                                                          -> (g) red (real restart);
//   - a replay (a restore, a second boot) moves a rating twice                  -> (b), (c), (g) red;
//   - a crash INSIDE the pair update leaves one seat moved and the other not    -> (d) red;
//   - a bot war, a nuclear winter or a no-contest gets rated                    -> (e) red;
//   - a match whose account was deleted is rated for whoever holds that handle
//     later, or is re-attempted on every boot                                  -> (f) red;
//   - the ledger stops carrying the era, the reason, K or the ended-at          -> (a) red;
//   - the lobby's finish seam stops calling the rating                          -> (b) red.
//
// The store arms run on a real SQLite FILE, not :memory:, because the savepoint and the primary-key
// idempotency are what is being graded and a stub would have to reimplement both. The restart arm
// spawns web/server/main.mjs twice against a throwaway root: it is the only way to grade "booting
// twice moves nothing" against the code path that actually runs at boot.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const name = "t034_finish";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const USERS_DDL = `CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
  pass_salt TEXT NOT NULL DEFAULT '', pass_hash TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT ''
)`;

function human(username) {
  return { username, kind: "human" };
}

// A finished room in the shape the lobby owns. `end` carries the match's own end fields.
function room(id, era, seats, end = {}) {
  return {
    id,
    era,
    seats,
    match: {
      over: true,
      round: Number.isInteger(end.round) ? end.round : 9,
      winner: end.winner ?? null,
      winReason: end.reason ?? null,
      endReason: end.endReason,
      mode: end.mode || "human",
    },
  };
}

function addUser(handle, id, username) {
  handle.prepare(
    "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, '', '', '2026-12-01T00:00:00.000Z')"
  ).run(id, username, username.toLowerCase());
}

function ratingOf(handle, userId) {
  const row = handle.prepare("SELECT rating, rated, wins, losses FROM ratings WHERE user_id = ?").get(userId);
  return row ? { rating: Number(row.rating), rated: Number(row.rated), wins: Number(row.wins), losses: Number(row.losses) } : null;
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

// Booting the real server: resolve on its listen line, so the boot reconcile has provably finished
// before the store is read back. SIGTERM follows main.mjs's own drain path.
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
  return server.output();
}

export async function run({ fail }) {
  const say = (what, actual) => fail(what + ": " + JSON.stringify(actual));

  // The modules read OPENCHQ_WEB_DATA at import (db.mjs opens the store then). One throwaway root for
  // the imports; the store arms then use their OWN file so a suite that imported db.mjs earlier cannot
  // decide where this node's fixtures live.
  const saved = process.env.OPENCHQ_WEB_DATA;
  const importRoot = mkdtempSync(path.join(tmpdir(), "openchq-t034imp-"));
  process.env.OPENCHQ_WEB_DATA = importRoot;
  let results;
  let ratingMod;
  let finishMod;
  let lobbyMod;
  let storeMod;
  try {
    results = await import("../../server/results.mjs");
    ratingMod = await import("../../server/rating.mjs");
    finishMod = await import("../../server/ratingfinish.mjs");
    lobbyMod = await import("../../server/lobby.mjs");
    storeMod = await import("../../server/db.mjs");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
  }
  const { recordResults, endReasonOf } = results;
  const { finishRating, reconcileRatings, pendingRatings, ratedShape } = finishMod;
  const { ratePair, ratingConfig } = ratingMod;
  const config = ratingConfig();

  const workRoot = mkdtempSync(path.join(tmpdir(), "openchq-t034fin-"));
  const store = new DatabaseSync(path.join(workRoot, "finish.sqlite"));
  store.exec(USERS_DDL);

  const reset = (users) => {
    for (const table of ["rating_ledger", "match_stats", "bot_results", "ratings", "match_results"]) {
      try {
        store.exec("DELETE FROM " + table);
      } catch {
        // Created lazily by the first write; absent is empty here.
      }
    }
    store.exec("DELETE FROM users");
    for (const [id, username] of users) addUser(store, id, username);
  };

  // ---- (a) the finish seam rates the war once, and the ledger records it ---------------------
  reset([[1, "Alice"], [2, "Bob"], [3, "Cara"]]);
  const capital = room("m-a", "1986", { blue: human("Alice"), red: human("Bob") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 9 }, round: 9 });
  const wrote = recordResults(capital, store, new Date("2026-12-01T12:00:00.000Z"));
  if (wrote.inserted !== 2) say("(a): the finished war must write two result rows before the rating", wrote);
  const applied = finishRating("m-a", store, new Date("2026-12-01T12:00:01.000Z"));
  if (applied.status !== "applied") say("(a): the finish hook did not apply the rating", applied);
  const aliceA = ratingOf(store, 1);
  const bobA = ratingOf(store, 2);
  if (!aliceA || aliceA.rating !== 1216 || aliceA.rated !== 1 || aliceA.wins !== 1 || aliceA.losses !== 0) {
    say("(a): a 1200-vs-1200 blue win must leave the winner 1216 with one rated win", aliceA);
  }
  if (!bobA || bobA.rating !== 1184 || bobA.rated !== 1 || bobA.wins !== 0 || bobA.losses !== 1) {
    say("(a): the loser must be 1184 with one rated loss", bobA);
  }
  const ledger = store.prepare("SELECT * FROM rating_ledger WHERE match_id = 'm-a'").get();
  if (!ledger) fail("(a): no ledger row was written");
  if (ledger.era !== "1986" || ledger.winner !== "blue" || ledger.end_reason !== "capitals") {
    say("(a): the ledger must carry the era, the winner and the stored end reason", ledger);
  }
  if (Number(ledger.blue_user) !== 1 || Number(ledger.red_user) !== 2) say("(a): the ledger is keyed on users.id", ledger);
  if (Number(ledger.blue_before) !== 1200 || Number(ledger.blue_after) !== 1216
      || Number(ledger.red_before) !== 1200 || Number(ledger.red_after) !== 1184) {
    say("(a): the ledger must keep the before/after pair the maths produced", ledger);
  }
  if (Number(ledger.k) !== config.k) say("(a): the ledger must keep K from config", ledger.k);
  if (String(ledger.ended_at) !== "2026-12-01T12:00:00.000Z") say("(a): the ledger must keep when the war ended", ledger.ended_at);
  if ((Number(ledger.blue_after) - Number(ledger.blue_before)) !== -(Number(ledger.red_after) - Number(ledger.red_before))) {
    say("(a): the stored pair is not zero-sum", ledger);
  }

  // ---- (b) a replay moves nothing, and the lobby's own seam is wired ------------------------
  const replay = finishRating("m-a", store, new Date("2026-12-01T12:05:00.000Z"));
  if (replay.status !== "already") say("(b): a second call must be 'already'", replay);
  if (ratingOf(store, 1).rating !== 1216 || ratingOf(store, 2).rating !== 1184) {
    say("(b): a replay moved a rating", [ratingOf(store, 1), ratingOf(store, 2)]);
  }
  const ledgerCount = store.prepare("SELECT COUNT(*) AS n FROM rating_ledger WHERE match_id = 'm-a'").get().n;
  if (Number(ledgerCount) !== 1) say("(b): the replay wrote a second ledger row", ledgerCount);

  // recordFinishedResult is the function the resign, tool-end and tick paths call; it must write the
  // result row AND the rating. It uses db.mjs's shared handle, so this arm reads that handle back.
  const hook = storeMod.db;
  // The rating tables may not exist yet on the shared handle (nothing has rated there). Create them
  // through the module's own lazy initialiser, so a seam that never rates reads as "no ledger row"
  // instead of dying on a missing table.
  ratingMod.ensureRatingSchema(hook);
  const hookUser = hook.prepare(
    "INSERT OR IGNORE INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, '', '', '2026-12-01T00:00:00.000Z')"
  );
  hookUser.run(9001, "t034hook", "t034hook");
  hookUser.run(9002, "t034peer", "t034peer");
  if (!hook.prepare("SELECT 1 AS one FROM users WHERE username_key = 't034hook'").get()) {
    fail("(b): the hook arm could not seed its accounts");
  }
  const resign = room("m-hook-t034", "1942", { blue: human("t034hook"), red: human("t034peer") },
    { winner: "red", reason: { kind: "resignation", side: "blue", round: 4 }, round: 4 });
  lobbyMod.recordFinishedResult(resign);
  const resignLedger = hook.prepare("SELECT * FROM rating_ledger WHERE match_id = 'm-hook-t034'").get();
  if (!resignLedger) fail("(b): the lobby's finish seam did not rate the resigned war");
  if (resignLedger.end_reason !== "resign") say("(b): a resignation's ledger reason must be 'resign'", resignLedger.end_reason);
  const hookBlue = ratingOf(hook, 9001);
  const hookRed = ratingOf(hook, 9002);
  if (!hookBlue || !hookRed || hookBlue.losses !== 1 || hookRed.wins !== 1) {
    say("(b): the resigning seat must take the rated loss and the other the win", { hookBlue, hookRed });
  }
  if (hookBlue.rating + hookRed.rating !== 2400) {
    say("(b): a single rated war between two fresh accounts must keep the pair's total at 2400", { hookBlue, hookRed });
  }

  // ---- (c) the crash window and the boot reconcile -------------------------------------------
  reset([[1, "Alice"], [2, "Bob"], [3, "Cara"], [4, "Dan"]]);
  // The state a crash between T-031's commit and the hook leaves: stored rows, no ledger row. Two wars
  // between the same pair, oldest first, so the order is a decision the reconcile makes.
  recordResults(room("m-c1", "1986", { blue: human("Alice"), red: human("Bob") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 6 }, round: 6 }), store, new Date("2026-12-01T12:00:00.000Z"));
  recordResults(room("m-c2", "1986", { blue: human("Bob"), red: human("Alice") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 8 }, round: 8 }), store, new Date("2026-12-01T12:10:00.000Z"));
  const pending = pendingRatings(store);
  if (pending.length !== 2 || pending[0].matchId !== "m-c1" || pending[1].matchId !== "m-c2") {
    say("(c): the reconcile must select both unrated wars oldest first", pending);
  }
  const first = reconcileRatings(store, new Date("2026-12-01T13:00:00.000Z"));
  if (first.scanned !== 2 || first.applied !== 2 || first.failed !== 0) say("(c): the first boot must apply both wars", first);
  const one = ratePair(1200, 1200, "blue");
  const two = ratePair(one.red.after, one.blue.after, "blue");
  const aliceC = ratingOf(store, 1);
  const bobC = ratingOf(store, 2);
  if (aliceC.rating !== two.red.after || bobC.rating !== two.blue.after) {
    say("(c): the reconcile must apply the wars in ended_at order, once each",
      { expected: { alice: two.red.after, bob: two.blue.after }, got: { alice: aliceC.rating, bob: bobC.rating } });
  }
  if (aliceC.rated !== 2 || bobC.rated !== 2) say("(c): both seats must count two rated wars", { aliceC, bobC });
  const second = reconcileRatings(store, new Date("2026-12-01T13:05:00.000Z"));
  if (second.scanned !== 0 || second.applied !== 0) say("(c): a second boot must find nothing pending", second);
  if (ratingOf(store, 1).rating !== aliceC.rating || ratingOf(store, 2).rating !== bobC.rating) {
    say("(c): a second boot moved a rating", { alice: ratingOf(store, 1), bob: ratingOf(store, 2) });
  }
  if (pendingRatings(store).length !== 0) say("(c): the second boot still sees a pending war", pendingRatings(store));

  // ---- (d) a crash inside the pair update leaves nothing half-applied ------------------------
  reset([[1, "Alice"], [2, "Bob"]]);
  recordResults(room("m-d", "2023", { blue: human("Alice"), red: human("Bob") },
    { winner: "red", reason: { kind: "capitals", side: "red", round: 5 }, round: 5 }), store, new Date("2026-12-01T14:00:00.000Z"));
  const crashy = {
    prepare: (sql) => store.prepare(sql),
    exec: (sql) => {
      if (/^RELEASE rating_finish\b/.test(String(sql))) throw new Error("stub: the process died before RELEASE");
      return store.exec(sql);
    },
  };
  let threw = false;
  try {
    finishRating("m-d", crashy, new Date("2026-12-01T14:00:01.000Z"));
  } catch {
    threw = true;
  }
  if (!threw) fail("(d): the injected crash did not surface");
  if (ratingOf(store, 1) !== null || ratingOf(store, 2) !== null) {
    say("(d): a crash inside the update must leave NEITHER seat rated", { alice: ratingOf(store, 1), bob: ratingOf(store, 2) });
  }
  const partial = store.prepare("SELECT COUNT(*) AS n FROM rating_ledger WHERE match_id = 'm-d'").get().n;
  if (Number(partial) !== 0) say("(d): a crashed apply left a ledger row behind", partial);
  const retried = finishRating("m-d", store, new Date("2026-12-01T14:01:00.000Z"));
  if (retried.status !== "applied") say("(d): the retry after the crash must apply cleanly", retried);
  if (ratingOf(store, 1).rating !== 1184 || ratingOf(store, 2).rating !== 1216) {
    say("(d): the retried pair is not the red win from 1200/1200", { alice: ratingOf(store, 1), bob: ratingOf(store, 2) });
  }

  // ---- (e) what must never rate ---------------------------------------------------------------
  reset([[1, "Alice"], [3, "Cara"]]);
  recordResults(room("m-e1", "1986", { blue: human("Cara"), red: { username: "Bot", kind: "bot" } },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 15 }, round: 15 }, { mode: "bot" }), store);
  recordResults(room("m-e2", "2023", { blue: human("Alice"), red: human("Cara") },
    { winner: null, reason: { kind: "nuclear_winter", side: null, round: 12 }, round: 12 }), store);
  const seen = pendingRatings(store);
  if (seen.length !== 0) say("(e): a bot war or a nuclear winter must not be selected", seen);
  if (finishRating("m-e1", store).status !== "unrated") say("(e): a bot war must not rate", "applied");
  if (finishRating("m-e2", store).status !== "unrated") say("(e): a nuclear winter must not rate", "applied");
  const never = store.prepare("SELECT COUNT(*) AS n FROM rating_ledger").get().n;
  if (Number(never) !== 0) say("(e): an unrateable war was given a ledger row", never);
  const same = ratedShape([
    { user_key: "alice", side: "blue", opponent: "human", outcome: "win" },
    { user_key: "alice", side: "red", opponent: "human", outcome: "loss" },
  ]);
  if (same.status !== "unrated") say("(e): two seats on one account must not rate", same);
  // The reader refuses a stored pair that names a bot seat. Today results.mjs writes no row for a bot
  // seat, so this input can only come from a future writer - which is exactly why the refusal belongs
  // to this reader and is pinned here, not left to the writer's good behaviour.
  const botPair = ratedShape([
    { user_key: "cara", side: "blue", opponent: "human", outcome: "win" },
    { user_key: "bot", side: "red", opponent: "bot:3", outcome: "loss" },
  ]);
  if (botPair.status !== "unrated") say("(e): a stored pair naming a bot seat must not rate", botPair);
  // A seat whose handle never resolved to an account writes ONE row, so the scan cannot select it and
  // nothing is owed: the row count is the filter, not a special case.
  recordResults(room("m-e3", "1986", { blue: human("Alice"), red: human("Ghost") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 3 }, round: 3 }), store);
  if (pendingRatings(store).length !== 0) say("(e): a guest seat must not be selected", pendingRatings(store));
  if (finishRating("m-e3", store).status !== "unrated") say("(e): a guest seat must not rate", "applied");

  // ---- (f) an account deleted after the rows were written is refused ONCE ---------------------
  // The two stored rows resolve to accounts when they are written; the account is gone by the time the
  // rating runs, so the shape rates but the seat cannot be keyed. One NULL ledger row, no rating, and
  // a handle that appears later must not collect the old war.
  reset([[1, "Alice"], [2, "Bob"]]);
  recordResults(room("m-f", "1918", { blue: human("Alice"), red: human("Bob") },
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 3 }, round: 3 }), store);
  store.prepare("DELETE FROM users WHERE id = 2").run();
  if (pendingRatings(store).length !== 1) say("(f): the deleted account's war should be pending once", pendingRatings(store));
  const refused = reconcileRatings(store, new Date("2026-12-01T15:00:00.000Z"));
  if (refused.refused !== 1) say("(f): the reconcile must refuse the deleted seat, not fail", refused);
  if (ratingOf(store, 1) !== null) say("(f): a refused war must not rate the seat that did resolve", ratingOf(store, 1));
  const refusal = store.prepare("SELECT * FROM rating_ledger WHERE match_id = 'm-f'").get();
  if (!refusal) fail("(f): the refusal must be recorded in the ledger");
  if (refusal.end_reason !== "unrated" || refusal.blue_before !== null || refusal.blue_after !== null
      || refusal.red_before !== null || refusal.red_after !== null) {
    say("(f): the refusal row must be 'unrated' with no before/after values", refusal);
  }
  addUser(store, 7, "Bob");
  const third = reconcileRatings(store, new Date("2026-12-01T15:05:00.000Z"));
  if (third.scanned !== 0 || third.applied !== 0) say("(f): a re-registered handle re-opened the refused war", third);
  if (ratingOf(store, 7) !== null) say("(f): a later account was rated for an old war", ratingOf(store, 7));

  // ---- (g) a real restart: boot twice, rate once ---------------------------------------------
  const bootRoot = mkdtempSync(path.join(tmpdir(), "openchq-t034boot-"));
  let server = null;
  try {
    const seed = new DatabaseSync(path.join(bootRoot, "openchq.sqlite"));
    seed.exec(USERS_DDL);
    addUser(seed, 1, "Alice");
    addUser(seed, 2, "Bob");
    // The crash window, written by the same writer the server uses: rows in, no ledger row.
    recordResults(room("m-g", "1986", { blue: human("Alice"), red: human("Bob") },
      { winner: "blue", reason: { kind: "capitals", side: "blue", round: 7 }, round: 7 }),
    seed, new Date("2026-12-01T16:00:00.000Z"));
    // The rating tables do not exist yet in a store only results ever wrote to; pendingRatings()
    // creates them (the way every read path may) and is the honest check that the crash state is
    // exactly one stored war with no ledger row.
    const seeded = pendingRatings(seed);
    if (seeded.length !== 1 || seeded[0].matchId !== "m-g") {
      fail("(g): the seeded store must have exactly one pending war: " + JSON.stringify(seeded));
    }
    seed.close();

    const port = await freePort();
    server = await bootServer(bootRoot, port);
    const bootOne = await stopServer(server);
    server = null;
    if (!/\[rating\] boot reconcile: 1 pending, 1 applied/.test(bootOne)) {
      fail("(g): the first boot did not report the reconcile: " + bootOne.split("\n").slice(-8).join(" | "));
    }
    const read = new DatabaseSync(path.join(bootRoot, "openchq.sqlite"));
    const afterOne = read.prepare("SELECT user_id, rating, rated FROM ratings ORDER BY user_id").all()
      .map((row) => ({ id: Number(row.user_id), rating: Number(row.rating), rated: Number(row.rated) }));
    const ledgersOne = Number(read.prepare("SELECT COUNT(*) AS n FROM rating_ledger").get().n);
    read.close();
    if (afterOne.length !== 2) fail("(g): the first boot must rate both seats: " + JSON.stringify(afterOne));
    if (afterOne[0].rating !== 1216 || afterOne[1].rating !== 1184) {
      say("(g): the first boot's pair is not 1216/1184", afterOne);
    }
    if (ledgersOne !== 1) say("(g): the first boot must write one ledger row", ledgersOne);

    server = await bootServer(bootRoot, port);
    const bootTwo = await stopServer(server);
    server = null;
    if (/\[rating\] boot reconcile/.test(bootTwo)) {
      fail("(g): the second boot must find nothing pending: " + bootTwo.split("\n").slice(-8).join(" | "));
    }
    const readAgain = new DatabaseSync(path.join(bootRoot, "openchq.sqlite"));
    const afterTwo = readAgain.prepare("SELECT user_id, rating, rated FROM ratings ORDER BY user_id").all()
      .map((row) => ({ id: Number(row.user_id), rating: Number(row.rating), rated: Number(row.rated) }));
    const ledgersTwo = Number(readAgain.prepare("SELECT COUNT(*) AS n FROM rating_ledger").get().n);
    readAgain.close();
    if (JSON.stringify(afterTwo) !== JSON.stringify(afterOne)) {
      say("(g): the second boot moved a rating", { first: afterOne, second: afterTwo });
    }
    if (ledgersTwo !== 1) say("(g): the second boot wrote a second ledger row", ledgersTwo);
  } finally {
    if (server) await stopServer(server);
    rmSync(bootRoot, { recursive: true, force: true });
  }

  // ---- (h) the end-reason reader ---------------------------------------------------------------
  if (endReasonOf({ winReason: { kind: "resignation" } }) !== "resign") {
    say("(h): a resignation must normalise to 'resign'", endReasonOf({ winReason: { kind: "resignation" } }));
  }
  if (endReasonOf({ winReason: { kind: "capitals" }, endReason: "abandon" }) !== "abandon") {
    say("(h): an explicit endReason must win", endReasonOf({ winReason: { kind: "capitals" }, endReason: "abandon" }));
  }
  if (endReasonOf({}) !== null) say("(h): a match with no reason must read null", endReasonOf({}));

  store.close();
  rmSync(workRoot, { recursive: true, force: true });
}
