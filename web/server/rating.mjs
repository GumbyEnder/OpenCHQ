// T-034 step 1: the rating, and nothing else. Deliberate addition (Shane, room 7660).
//
// The original Command HQ has no ratings, no leaderboards and no per-player profile. Every number in
// this module is OURS: `start` 1200, `k` 32 and the disconnect grace are tunables in
// `config/game.json` under `rating`, each carrying a `source` line that says so, so a later reader
// cannot mistake them for a value recovered from the binary. Nothing here cites docs/re/.
//
// The maths is Elo, computed once per match from the two before-values read inside the finish
// transaction. One rounding per match, not per player: the winner's delta is rounded and the loser
// takes its negation, so the pair is exactly zero-sum (Math.round(-16.5) is -16 in JS while
// Math.round(16.5) is 17, so rounding both sides independently would silently break the invariant
// the card asks for). Ratings are stored as integers; the float64 lives only inside expected().
//
// Identity is a user id, never a handle: the caller resolves `users.username_key = lower(handle)`
// before it gets here, and a handle that no longer resolves is never given an account (T-034 §1).

import { db as sharedDb } from "./db.mjs";
import { rules } from "./rules.mjs";

export const RATING_SCHEMA = 1;

// The shipped numbers, with the card's own proposals as fallbacks so a config that predates the
// block still rates rather than throwing. The shipped values are in config/game.json.
export function ratingConfig() {
  const block = rules().rating || {};
  const start = Number(block.start);
  const k = Number(block.k);
  const grace = Number(block.disconnectGraceMs);
  return {
    start: Number.isFinite(start) && start > 0 ? start : 1200,
    k: Number.isFinite(k) && k > 0 ? k : 32,
    disconnectGraceMs: Number.isFinite(grace) && grace > 0 ? grace : 120000,
  };
}

// The classic logistic expectance. 400 is the scale constant of the formula, not a tunable.
export function expected(ra, rb) {
  return 1 / (1 + 10 ** ((Number(rb) - Number(ra)) / 400));
}

// One match, both sides. `winner` is "blue" | "red"; `score` is the blue side's result so an upset
// and a favourite both come out of the same expression. Returns the before/after pair the ledger
// stores, so a caller never recomputes a figure the row already holds.
export function ratePair(blueRating, redRating, winner, k = ratingConfig().k) {
  if (winner !== "blue" && winner !== "red") {
    throw new Error("ratePair needs a winner of 'blue' or 'red', got " + JSON.stringify(winner));
  }
  const blueBefore = Math.round(Number(blueRating));
  const redBefore = Math.round(Number(redRating));
  if (!Number.isFinite(blueBefore) || !Number.isFinite(redBefore)) {
    throw new Error("ratePair needs two finite ratings, got " + JSON.stringify([blueRating, redRating]));
  }
  const score = winner === "blue" ? 1 : 0;
  const blueDelta = Math.round(Number(k) * (score - expected(blueBefore, redBefore)));
  const redDelta = -blueDelta;
  return {
    blue: { before: blueBefore, delta: blueDelta, after: blueBefore + blueDelta },
    red: { before: redBefore, delta: redDelta, after: redBefore + redDelta },
    k: Number(k),
  };
}

// The additive schema, same database and same WAL as the rest of the game state (T-034 §1). Four
// tables: the running rating, the ledger that makes a finish idempotent (match_id is the primary
// key, so a replay raises SQLITE_CONSTRAINT), the per-match per-player totals a profile sums, and
// the bot table grouped by the level T-032 ships. Called lazily by the finish hook and the reads,
// exactly as results.mjs creates its own table, so a store that predates this commit heals on the
// first call rather than at a deployment nobody re-ran.
export function ensureRatingSchema(handle = sharedDb) {
  handle.exec(`
    CREATE TABLE IF NOT EXISTS ratings (
      user_id     INTEGER PRIMARY KEY,
      rating      INTEGER NOT NULL,
      rated       INTEGER NOT NULL DEFAULT 0,
      wins        INTEGER NOT NULL DEFAULT 0,
      losses      INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT,
      schema      INTEGER NOT NULL DEFAULT ${RATING_SCHEMA}
    );
    CREATE TABLE IF NOT EXISTS rating_ledger (
      match_id    TEXT PRIMARY KEY,
      era         TEXT,
      ended_at    TEXT,
      end_reason  TEXT,
      blue_user   INTEGER,
      red_user    INTEGER,
      winner      TEXT,
      blue_before INTEGER,
      blue_after  INTEGER,
      red_before  INTEGER,
      red_after   INTEGER,
      k           INTEGER,
      applied_at  TEXT
    );
    CREATE TABLE IF NOT EXISTS match_stats (
      match_id        TEXT NOT NULL,
      user_id         INTEGER NOT NULL,
      side            TEXT NOT NULL CHECK (side IN ('blue', 'red')),
      cities_captured INTEGER NOT NULL DEFAULT 0,
      units_lost      INTEGER NOT NULL DEFAULT 0,
      units_killed    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (match_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS bot_results (
      match_id  TEXT PRIMARY KEY,
      user_id   INTEGER NOT NULL,
      era       TEXT,
      level     INTEGER,
      result    TEXT NOT NULL CHECK (result IN ('win', 'loss')),
      rounds    INTEGER,
      ended_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS ratings_rank ON ratings(rating DESC, user_id);
    CREATE INDEX IF NOT EXISTS bot_results_player ON bot_results(user_id, level);
  `);
  return RATING_SCHEMA;
}
