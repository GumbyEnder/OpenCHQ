// t034_rating - the rating maths, the shipped tunables and the additive schema.
// Owner: game. T-034 step 1 (card §9.1: "rating.mjs + schema + tests, pure maths first, no HTTP").
//
// What breaks if this is removed: the four reference rows go back to prose, and two classes of silent
// defect become invisible - (1) a rounding applied per player instead of once per match, which breaks
// zero-sum by one point on half the pairs, and (2) a ledger without a primary key on match_id, which
// lets a restart or a replay move a rating twice. Both are asserted as PROPERTIES over a spread of
// pairs, not only at the four numbers the card prints.
//
// The store arms run on an in-memory SQLite database through the module's own ensureRatingSchema();
// nothing here reads the runner's server, and no HTTP route exists yet (card §9).

import { DatabaseSync } from "node:sqlite";
import { ensureRatingSchema, expected, ratePair, ratingConfig } from "../../server/rating.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "t034_rating";

// The card's §2 table, verbatim: rated pair, result, winner after, loser after.
const REFERENCE = [
  { blue: 1200, red: 1200, winner: "blue", blueAfter: 1216, redAfter: 1184 },
  { blue: 1200, red: 1400, winner: "blue", blueAfter: 1224, redAfter: 1376 },
  { blue: 1400, red: 1200, winner: "blue", blueAfter: 1408, redAfter: 1192 },
  { blue: 1000, red: 1600, winner: "blue", blueAfter: 1031, redAfter: 1569 },
];

export async function run(ctx) {
  const { fail } = ctx;
  const say = (what, actual) => fail(what + ": " + JSON.stringify(actual));

  // ---- A. the four reference rows, exactly ------------------------------------------------
  for (const row of REFERENCE) {
    const got = ratePair(row.blue, row.red, row.winner);
    if (got.blue.after !== row.blueAfter || got.red.after !== row.redAfter) {
      say("the card's row " + row.blue + " vs " + row.red + " (" + row.winner + ") does not reproduce", got);
    }
    if (got.blue.before !== row.blue || got.red.before !== row.red) {
      say("a before-value was rewritten by the maths", got);
    }
  }

  // ---- B. zero-sum and integers over the whole plausible range ----------------------------
  // The card says "zerosum holds for every pair (±d)". Rounding each player's delta separately
  // COULD break that (Math.round(16.5) = 17 but Math.round(-16.5) = -16), so the loser's delta is the
  // negation of the winner's - one rounding per match. Measured, that half-case does not arise for
  // integer inputs at K=32: over d = -3000..3000 no k*(1-e) lands on a .5 fraction, so this arm
  // pins the contract (zero-sum, integers, after = before + delta, winner rounded canonically)
  // rather than pretending to reproduce a defect that integer ratings cannot reach.
  let nearestHalf = null;
  for (let ra = 800; ra <= 2200; ra += 25) {
    for (let rb = 800; rb <= 2200; rb += 25) {
      for (const winner of ["blue", "red"]) {
        const got = ratePair(ra, rb, winner);
        if (got.blue.delta !== -got.red.delta) say("the pair is not zero-sum at " + ra + "/" + rb + " " + winner, got);
        if (!Number.isInteger(got.blue.after) || !Number.isInteger(got.red.after)) say("a rating is not an integer", got);
        if (got.blue.after !== got.blue.before + got.blue.delta) say("after is not before + delta", got);
        if (got.red.after !== got.red.before + got.red.delta) say("after is not before + delta (red)", got);
        const e = expected(ra, rb);
        const score = winner === "blue" ? 1 : 0;
        if (got.blue.delta !== Math.round(got.k * (score - e))) {
          say("the winner's delta is not the canonical rounded figure at " + ra + "/" + rb, got);
        }
        const fraction = Math.abs((got.k * (score - e)) % 1);
        if (nearestHalf === null || Math.abs(fraction - 0.5) < Math.abs(nearestHalf.fraction - 0.5)) {
          nearestHalf = { fraction, ra, rb, winner };
        }
      }
    }
  }
  console.log("t034_rating: zero-sum over the grid; closest approach to a .5 fraction was " +
    nearestHalf.fraction.toFixed(4) + " at " + nearestHalf.ra + "/" + nearestHalf.rb + " " + nearestHalf.winner);

  // ---- C. the tunables are the shipped ones, and the module takes them from config --------
  const config = ratingConfig();
  if (config.start !== 1200) say("the starting rating is not 1200", config.start);
  if (config.k !== 32) say("K is not 32", config.k);
  if (config.disconnectGraceMs !== 120000) say("the disconnect grace is not 120000 ms", config.disconnectGraceMs);
  const block = rules().rating || {};
  if (typeof block.source !== "string" || !/deliberate addition/i.test(block.source)) {
    say("config.game.rating carries no DELIBERATE ADDITION source line", block.source || null);
  }
  const withConfig = ratePair(1200, 1400, "blue", config.k);
  if (withConfig.blue.after !== 1224) say("passing config.k explicitly changes the result", withConfig);

  // ---- D. a winner is required: an unrated end state must not reach the maths -------------
  for (const bad of [null, undefined, "blue ", "Blue", "draw"]) {
    let threw = false;
    try { ratePair(1200, 1200, bad); } catch { threw = true; }
    if (!threw) say("ratePair accepted a non-side winner: " + JSON.stringify(bad), bad);
  }

  // ---- E. the additive schema, and the ledger's idempotency key --------------------------
  const handle = new DatabaseSync(":memory:");
  ensureRatingSchema(handle);
  ensureRatingSchema(handle); // a second call must not throw: every read path may call it
  const tables = handle.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name);
  for (const want of ["bot_results", "match_stats", "rating_ledger", "ratings"]) {
    if (!tables.includes(want)) say("ensureRatingSchema did not create " + want, tables);
  }
  const indexes = handle.prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").all().map((row) => row.name);
  for (const want of ["bot_results_player", "ratings_rank"]) {
    if (!indexes.includes(want)) say("ensureRatingSchema did not create the index " + want, indexes);
  }
  const ratingColumns = handle.prepare("PRAGMA table_info(ratings)").all();
  const ratingType = (ratingColumns.find((col) => col.name === "rating") || {}).type;
  if (String(ratingType).toUpperCase() !== "INTEGER") say("ratings.rating is not INTEGER", ratingType);

  // The ledger row the finish hook will write, stored and read back with the maths' own figures.
  const pair = ratePair(1200, 1400, "blue");
  const insert = handle.prepare(`INSERT INTO rating_ledger
    (match_id, era, ended_at, end_reason, blue_user, red_user, winner, blue_before, blue_after, red_before, red_after, k, applied_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  insert.run("m-1", "1942", "2026-12-01T00:00:00.000Z", "resign", 1, 2, "blue",
    pair.blue.before, pair.blue.after, pair.red.before, pair.red.after, pair.k, "2026-12-01T00:00:01.000Z");
  const stored = handle.prepare("SELECT * FROM rating_ledger WHERE match_id = ?").get("m-1");
  if (stored.blue_after !== 1224 || stored.red_after !== 1376) say("the ledger did not keep the rated pair", stored);
  let replayed = false;
  try {
    insert.run("m-1", "1942", "2026-12-01T00:00:00.000Z", "resign", 1, 2, "blue",
      pair.blue.before, pair.blue.after, pair.red.before, pair.red.after, pair.k, "2026-12-01T00:00:02.000Z");
  } catch (error) {
    replayed = /CONSTRAINT/i.test(String(error && error.message));
  }
  if (!replayed) say("a second ledger row for the same match_id was accepted, so a replay could move a rating twice", replayed);

  // match_stats is keyed per (match, user) for the same reason: a profile sums rows, never a blob.
  const stats = handle.prepare("INSERT INTO match_stats (match_id, user_id, side, cities_captured, units_lost, units_killed) VALUES (?, ?, ?, ?, ?, ?)");
  stats.run("m-1", 1, "blue", 3, 1, 2);
  let doubleStats = false;
  try { stats.run("m-1", 1, "blue", 3, 1, 2); } catch (error) { doubleStats = /CONSTRAINT/i.test(String(error && error.message)); }
  if (!doubleStats) say("match_stats accepted two rows for one (match, user)", doubleStats);
  handle.close();
}
