// T-034 step 2: the finish hook and the boot reconcile. Deliberate addition (Shane, room 7660).
//
// ONE path applies a rating, and it reads the same stored rows from both directions:
//
//   * the live hook - `lobby.recordFinishedResult` runs it right after `recordResults` wrote the
//     match's rows, on the same transition to `over`;
//   * the boot reconcile - every finished, rateable match whose `match_results` rows exist and whose
//     `rating_ledger` row does not, ordered by when it ended.
//
// That is deliberate: the crash window the card names is *between* T-031 committing the finished war
// and this hook running, and after that crash the only evidence left is the stored rows. A hook that
// rated the live room object and a reconcile that rated the store could disagree; here they cannot,
// because there is one reader and one writer.
//
// What rates: a finished human-vs-human war, two distinct accounts, exactly one winning side. What
// does not: any bot seat, a nuclear winter (two losses, no winner), a no-contest (no rows at all,
// card §3), a live match, and a war whose handle no longer resolves to an account - that last one is
// written to the ledger ONCE as `end_reason = 'unrated'` with no before/after values, so a handle
// re-registered later cannot collect someone else's old war, and the reconcile converges.
//
// Idempotency is the ledger's primary key. The insert comes first inside the savepoint, so a replay
// raises SQLITE_CONSTRAINT before either rating is touched; a SAVEPOINT (not BEGIN IMMEDIATE) is used
// because this seam can be reached from a context that already holds a transaction, and a nested
// BEGIN throws while a nested SAVEPOINT does not.

import { db as sharedDb } from "./db.mjs";
import { ensureRatingSchema, ratePair, ratingConfig } from "./rating.mjs";
import { ensureResultsSchema } from "./results.mjs";

function stamp(now) {
  const at = now instanceof Date ? now : new Date(now);
  return Number.isFinite(at.getTime()) ? at.toISOString() : new Date().toISOString();
}

// The two seat rows, and whether their shape can rate at all. Pure, so a test can drive it without
// a store. `reason` is what a log line and a ledger refusal say.
export function ratedShape(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length !== 2) return { status: "unrated", reason: "not a two-account match" };
  if (list.some((row) => String(row.opponent ?? "") !== "human")) {
    return { status: "unrated", reason: "a bot or no-opponent seat" };
  }
  const blue = list.find((row) => row.side === "blue");
  const red = list.find((row) => row.side === "red");
  if (!blue || !red) return { status: "unrated", reason: "not a two-sided match" };
  const win = list.filter((row) => row.outcome === "win");
  if (win.length !== 1) return { status: "unrated", reason: "no single winning side" };
  if (String(blue.user_key) === String(red.user_key)) {
    return { status: "unrated", reason: "both seats are one account" };
  }
  // The stored reason, or the honest fallback for rows written before the column existed: a
  // resignation is named by its own outcome, and every other win is left as a decided war.
  const stored = list.map((row) => (typeof row.end_reason === "string" ? row.end_reason.trim() : "")).find(Boolean);
  const resign = list.some((row) => row.outcome === "resign");
  return {
    status: "rated",
    blue,
    red,
    winner: win[0].side === "blue" ? "blue" : "red",
    endReason: stored || (resign ? "resign" : "decided"),
    era: blue.era ?? red.era ?? null,
    endedAt: blue.ended_at ?? red.ended_at ?? null,
  };
}

// One finished match, applied once. Returns the status a caller can log and a test can assert:
// `applied` (with the pair), `already` (the ledger row exists - a replay, a restore, or the second
// boot), `unrated` (this match was never going to rate; nothing is written unless the seats resolved
// to accounts and the shape could have rated, see the header), or `refused` (the shape rated but an
// account no longer resolves - one NULL ledger row, no rating change).
export function finishRating(matchId, handle = sharedDb, now = new Date()) {
  const id = String(matchId ?? "").trim();
  if (!id) return { status: "skipped", reason: "no match id" };
  ensureRatingSchema(handle);
  ensureResultsSchema(handle);
  const at = stamp(now);

  const seen = handle.prepare("SELECT match_id FROM rating_ledger WHERE match_id = ?").get(id);
  if (seen) return { status: "already", matchId: id };

  const rows = handle.prepare(
    `SELECT user_key, side, opponent, outcome, era, ended_at, end_reason
     FROM match_results WHERE match_id = ?`
  ).all(id);
  const shape = ratedShape(rows);
  if (shape.status !== "rated") {
    // No ledger row for a war that could never rate: the reconcile scan does not select it either, so
    // there is nothing to make idempotent.
    return { status: "unrated", matchId: id, reason: shape.reason };
  }

  const lookup = handle.prepare("SELECT id FROM users WHERE username_key = ?");
  const blueAccount = lookup.get(String(shape.blue.user_key));
  const redAccount = lookup.get(String(shape.red.user_key));
  if (!blueAccount || !redAccount) {
    return refuseRating(id, shape, handle, at, !blueAccount ? "blue account not found" : "red account not found");
  }

  const config = ratingConfig();
  let pair = null;
  handle.exec("SAVEPOINT rating_finish");
  try {
    const seed = handle.prepare(
      "INSERT OR IGNORE INTO ratings (user_id, rating, rated, wins, losses, updated_at) VALUES (?, ?, 0, 0, 0, ?)"
    );
    seed.run(blueAccount.id, config.start, at);
    seed.run(redAccount.id, config.start, at);
    const read = handle.prepare("SELECT rating FROM ratings WHERE user_id = ?");
    const beforeBlue = Number(read.get(blueAccount.id).rating);
    const beforeRed = Number(read.get(redAccount.id).rating);
    pair = ratePair(beforeBlue, beforeRed, shape.winner, config.k);
    handle.prepare(
      `INSERT INTO rating_ledger
         (match_id, era, ended_at, end_reason, blue_user, red_user, winner,
          blue_before, blue_after, red_before, red_after, k, applied_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, shape.era === null || shape.era === undefined ? null : String(shape.era),
      shape.endedAt ?? at, shape.endReason, blueAccount.id, redAccount.id, shape.winner,
      pair.blue.before, pair.blue.after, pair.red.before, pair.red.after, pair.k, at);
    const update = handle.prepare(
      "UPDATE ratings SET rating = ?, rated = rated + 1, wins = wins + ?, losses = losses + ?, updated_at = ? WHERE user_id = ?"
    );
    update.run(pair.blue.after, shape.winner === "blue" ? 1 : 0, shape.winner === "blue" ? 0 : 1, at, blueAccount.id);
    update.run(pair.red.after, shape.winner === "red" ? 1 : 0, shape.winner === "red" ? 0 : 1, at, redAccount.id);
    handle.exec("RELEASE rating_finish");
  } catch (err) {
    try {
      handle.exec("ROLLBACK TO rating_finish");
      handle.exec("RELEASE rating_finish");
    } catch {
      // The savepoint is already gone; the original error is the one worth reporting.
    }
    if (/CONSTRAINT|UNIQUE/i.test(String(err && err.message))) return { status: "already", matchId: id };
    throw err;
  }
  return { status: "applied", matchId: id, winner: shape.winner, endReason: shape.endReason, pair, at };
}

// The one ledger row a rateable match gets when an account no longer resolves (card §1: unrated, user
// id NULL, never a rating change). Written inside its own savepoint so a replay cannot duplicate it.
function refuseRating(id, shape, handle, at, why) {
  handle.exec("SAVEPOINT rating_refuse");
  try {
    handle.prepare(
      `INSERT INTO rating_ledger
         (match_id, era, ended_at, end_reason, blue_user, red_user, winner,
          blue_before, blue_after, red_before, red_after, k, applied_at)
       VALUES (?, ?, ?, 'unrated', NULL, NULL, ?, NULL, NULL, NULL, NULL, NULL, ?)`
    ).run(id, shape.era === null || shape.era === undefined ? null : String(shape.era),
      shape.endedAt ?? at, shape.winner, at);
    handle.exec("RELEASE rating_refuse");
  } catch (err) {
    try {
      handle.exec("ROLLBACK TO rating_refuse");
      handle.exec("RELEASE rating_refuse");
    } catch {
      // Nothing left to roll back.
    }
    if (/CONSTRAINT|UNIQUE/i.test(String(err && err.message))) return { status: "already", matchId: id };
    throw err;
  }
  console.warn(`[rating] ${id} left unrated: ${why}`);
  return { status: "refused", matchId: id, reason: why };
}

// The matches a boot must look at: finished, human-vs-human, two stored seats, exactly one win, and
// no ledger row. Oldest first, because a player's two unreconciled wars must be applied in the order
// they were played. The shape filter is SQL, not a post-filter, so a bot war, a nuclear winter and a
// no-contest can never even be scanned.
export function pendingRatings(handle = sharedDb) {
  ensureRatingSchema(handle);
  ensureResultsSchema(handle);
  return handle.prepare(
    `SELECT r.match_id AS match_id, MIN(r.ended_at) AS ended_at
       FROM match_results r
       LEFT JOIN rating_ledger l ON l.match_id = r.match_id
      WHERE l.match_id IS NULL AND r.opponent = 'human'
      GROUP BY r.match_id
     HAVING COUNT(*) = 2 AND SUM(CASE WHEN r.outcome = 'win' THEN 1 ELSE 0 END) = 1
      ORDER BY ended_at ASC`
  ).all().map((row) => ({ matchId: String(row.match_id), endedAt: row.ended_at ?? null }));
}

// The boot reconcile (card §4). Applies every pending match through the same function as the hook, so
// a second boot finds nothing pending and moves nothing, and a crash inside one match's update cannot
// leave one seat's rating moved and the other's not (the savepoint is the unit). One match's storage
// error is logged and counted, never thrown at the boot: a server that refuses to start because one
// old war cannot be rated is worse than a logged gap.
export function reconcileRatings(handle = sharedDb, now = new Date(), log = console) {
  const pending = pendingRatings(handle);
  const report = { scanned: pending.length, applied: 0, already: 0, refused: 0, unrated: 0, failed: 0, ids: [] };
  for (const item of pending) {
    try {
      const done = finishRating(item.matchId, handle, now);
      if (done.status === "applied") {
        report.applied += 1;
        report.ids.push(done.matchId);
      } else if (done.status === "refused") report.refused += 1;
      else if (done.status === "already") report.already += 1;
      else report.unrated += 1;
    } catch (err) {
      report.failed += 1;
      if (log && typeof log.warn === "function") {
        log.warn(`[rating] reconcile could not rate ${item.matchId}: ${err && err.message ? err.message : err}`);
      }
    }
  }
  return report;
}
