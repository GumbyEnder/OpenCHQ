// T-034 step 5: the two ranked tables and the public profile, read from what steps 1-4 write.
//
// The card's premise (PM 11510 §4): this is a JOIN of the store PB-421 already ships
// (`match_results`) with the ratings ledger, NOT a fresh table. So:
//
//   * the human rating table reads `ratings` (the current rating) and, for an era, the era's rows
//     out of `rating_ledger` - never a recomputation. A rating is only ever what the finish wrote;
//   * the versus-the-computer table reads `bot_results` (step 4), grouped by the levels the data
//     actually holds (card §7.5: no hardcoded four), with the fastest win as MIN(rounds) over WINS
//     only;
//   * the profile sums `match_stats` (step 4) and `ratings`, and lists the wars the ledger graded
//     that also have a film row in `matches`;
//   * the board PB-421 paints is untouched: `results.leaderboard()` still returns its six-key rows.
//     This module adds two siblings (`rated`, `vsBot`), so the in-game panel and its tests did not
//     have to move for a feature they never asked for.
//
// Privacy (card §6 AC): every shape that leaves here is an explicit whitelist, and the counters are
// keyed on `users.id` only inside SQL. No user id, username_key, created_at, is_test marker, email
// column or session value is ever placed in a returned object. A handle that is email-shaped is
// shown as `localName()` - the same public name every other surface uses.
//
// Two card items are RULED (PM 11566, PORT DECISION) and are built as ruled: a player appears after
// MIN_RATED = 1 rated war and is marked provisional until PROVISIONAL_UNDER = 5. Both are exported so
// a later ruling can change one number rather than a query, and both are stated in the room report.

import { db as sharedDb } from "./db.mjs";
import { ensureRatingSchema, ratingConfig } from "./rating.mjs";
import { ensureResultsSchema, ERAS } from "./results.mjs";
import { ensureHistorySchema } from "./history.mjs";
import { localName } from "./names.mjs";

// Card §7.4 as RULED (PM 11566, PORT DECISION): one rated war puts you on the board; the rating is
// marked provisional until five. A later ruling can move either number without touching a query.
export const MIN_RATED = 1;
export const PROVISIONAL_UNDER = 5;

// The public shapes. Tests assert these key lists, so a column added to a table later cannot leak by
// default: a new field has to be added here on purpose.
export const RATED_KEYS = Object.freeze(["rank", "username", "rating", "rated", "wins", "losses"]);
export const BOT_KEYS = Object.freeze(["username", "levels", "wins", "losses"]);
export const BOT_LEVEL_KEYS = Object.freeze(["wins", "losses", "fastest"]);
export const PROFILE_KEYS = Object.freeze([
  "username", "rating", "rated", "wins", "losses",
  "cities", "unitsLost", "unitsKilled", "favouriteEra", "films", "bot",
]);

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// The era whitelist the page offers: the four decades, the concealed scenario, and any era the store
// actually holds (an old row must not become unreachable because a list is behind the data). The
// order is the lobby's own, so two reads produce the same chips.
export function eraList(handle = sharedDb) {
  const eras = ERAS.slice();
  for (const sql of ["SELECT DISTINCT era FROM match_results", "SELECT DISTINCT era FROM rating_ledger", "SELECT DISTINCT era FROM bot_results"]) {
    let rows = [];
    try {
      rows = handle.prepare(sql).all();
    } catch {
      // A store that predates this table has no era to offer; the caller's ensure* call heals it.
      rows = [];
    }
    for (const row of rows) {
      const value = String(row.era ?? "");
      if (value && !eras.includes(value)) eras.push(value);
    }
  }
  return eras;
}

// An unknown era is ignored, exactly like an unknown `opponent` in PB-421: a stale bookmark is not a
// server fault, and an era nobody has played is the overall table.
function wantedEra(handle, era) {
  const value = String(era ?? "").trim();
  if (!value) return "";
  return eraList(handle).includes(value) ? value : "";
}

// ---- the rated table ---------------------------------------------------------
//
// Overall: the running rating (`ratings`) with the counters the finish hook keeps. Ranked by rating,
// then wins, then the key - the trailing two only so two reads of equal data sort the same way.
function overallRatedRows(handle, start) {
  const rows = handle.prepare(
    `SELECT u.username_key AS user_key, MAX(u.username) AS username,
            ra.rating AS rating, ra.rated AS rated, ra.wins AS wins, ra.losses AS losses
     FROM ratings ra
     JOIN users u ON u.id = ra.user_id
     WHERE COALESCE(u.is_test, 0) = 0 AND ra.rated >= ?
     GROUP BY ra.user_id
     ORDER BY ra.rating DESC, ra.wins DESC, u.username_key ASC`
  ).all(MIN_RATED);
  return rows.map((row) => ({
    userKey: String(row.user_key),
    username: localName(row.username),
    rating: num(row.rating) || start,
    rated: num(row.rated),
    wins: num(row.wins),
    losses: num(row.losses),
  }));
}

// One era: the era's wars out of the ledger, counted per account. The RATING shown is the current
// rating - the card asks for one number per player and the ledger deliberately does not replay
// history (card §4) - while W/L/rated are that era's own. A ledger row with no winner (a no-contest)
// never reaches `sides`.
function eraRatedRows(handle, era, start) {
  const rows = handle.prepare(
    `SELECT s.uid AS user_id, MAX(u.username) AS username, MAX(u.username_key) AS user_key,
            COALESCE(MAX(ra.rating), ?) AS rating,
            COUNT(*) AS rated,
            SUM(s.win) AS wins, SUM(s.loss) AS losses
     FROM (
       SELECT blue_user AS uid,
              CASE WHEN winner = 'blue' THEN 1 ELSE 0 END AS win,
              CASE WHEN winner = 'red' THEN 1 ELSE 0 END AS loss
       FROM rating_ledger
       WHERE era = ? AND winner IN ('blue', 'red') AND blue_user IS NOT NULL
       UNION ALL
       SELECT red_user,
              CASE WHEN winner = 'red' THEN 1 ELSE 0 END,
              CASE WHEN winner = 'blue' THEN 1 ELSE 0 END
       FROM rating_ledger
       WHERE era = ? AND winner IN ('blue', 'red') AND red_user IS NOT NULL
     ) s
     JOIN users u ON u.id = s.uid
     LEFT JOIN ratings ra ON ra.user_id = s.uid
     WHERE COALESCE(u.is_test, 0) = 0
     GROUP BY s.uid
     HAVING COUNT(*) >= ?
     ORDER BY rating DESC, wins DESC, user_key ASC`
  ).all(start, era, era, MIN_RATED);
  return rows.map((row) => ({
    userKey: String(row.user_key),
    username: localName(row.username),
    rating: num(row.rating) || start,
    rated: num(row.rated),
    wins: num(row.wins),
    losses: num(row.losses),
  }));
}

// The caller's own record, read BEFORE the ranking filter: an account below MIN_RATED, or one the
// era filter has nothing for, still sees its own numbers with `rank: null` - the T-031 rule the page
// already paints. `you` is a username_key from the session, never a caller-supplied id.
function ownRatedRow(handle, you, era, start) {
  // No aggregate here: `SELECT MAX(...) FROM users WHERE ...` returns one all-NULL row when the name
  // does not resolve, which would fabricate "Player" at the starting rating for any caller.
  const account = handle.prepare("SELECT id, username FROM users WHERE username_key = ?").get(String(you));
  if (!account) return null;
  const rating = handle.prepare("SELECT rating, rated, wins, losses FROM ratings WHERE user_id = ?").get(Number(account.id));
  const base = {
    userKey: String(you),
    username: localName(account.username),
    rating: rating ? num(rating.rating) || start : start,
    rated: rating ? num(rating.rated) : 0,
    wins: rating ? num(rating.wins) : 0,
    losses: rating ? num(rating.losses) : 0,
  };
  if (!era) return base;
  const rows = handle.prepare(
    `SELECT
       SUM(CASE WHEN (blue_user = ? AND winner = 'blue') OR (red_user = ? AND winner = 'red') THEN 1 ELSE 0 END) AS wins,
       SUM(CASE WHEN (blue_user = ? AND winner = 'red') OR (red_user = ? AND winner = 'blue') THEN 1 ELSE 0 END) AS losses,
       COUNT(*) AS rated
     FROM rating_ledger
     WHERE era = ? AND winner IN ('blue', 'red') AND (blue_user = ? OR red_user = ?)`
  ).get(Number(account.id), Number(account.id), Number(account.id), Number(account.id), era, Number(account.id), Number(account.id));
  return {
    ...base,
    rated: rows ? num(rows.rated) : 0,
    wins: rows ? num(rows.wins) : 0,
    losses: rows ? num(rows.losses) : 0,
  };
}

function publicRated(row) {
  return {
    rank: row.rank ?? null,
    username: row.username,
    rating: row.rating,
    rated: row.rated,
    wins: row.wins,
    losses: row.losses,
  };
}

// The whole human table in one read, with the caller's own row resolved by key (so a row the filter
// removed comes back `rank: null` instead of vanishing).
export function rankedTable({ era = null, you = null } = {}, handle = sharedDb) {
  ensureRatingSchema(handle);
  ensureResultsSchema(handle);
  const start = ratingConfig().start;
  const value = wantedEra(handle, era);
  // The key stays internal: it is how `you` finds its row. Only publicRated() leaves this function.
  const board = (value ? eraRatedRows(handle, value, start) : overallRatedRows(handle, start))
    .map((row, index) => ({ ...row, rank: index + 1 }));
  let own = null;
  if (you) {
    const hit = board.find((row) => row.userKey === String(you));
    if (hit) {
      own = publicRated(hit);
    } else {
      const raw = ownRatedRow(handle, you, value, start);
      if (raw) own = publicRated({ ...raw, rank: null });
    }
  }
  const rows = board.map(publicRated);
  return {
    era: value || null,
    rows,
    total: rows.length,
    you: own,
    eras: eraList(handle),
    minRated: MIN_RATED,
    provisionalUnder: PROVISIONAL_UNDER,
  };
}

// ---- the versus-the-computer table ------------------------------------------
//
// One row per account, with a column per level the data holds. `fastest` is MIN(rounds) over that
// level's WINS only - a fast loss is not a fast win - and null when the player has not won there.
// A level column with no rows for the selected era still exists (the header does not change shape
// between eras); the page prints an em dash for it.
function botRowsFor(handle, where, args) {
  const rows = handle.prepare(
    `SELECT b.user_id AS user_id, MAX(u.username) AS username, MAX(u.username_key) AS user_key,
            b.level AS level,
            SUM(CASE WHEN b.result = 'win'  THEN 1 ELSE 0 END) AS wins,
            SUM(CASE WHEN b.result = 'loss' THEN 1 ELSE 0 END) AS losses,
            MIN(CASE WHEN b.result = 'win' THEN b.rounds END) AS fastest
     FROM bot_results b
     JOIN users u ON u.id = b.user_id
     WHERE ${where.join(" AND ")} AND b.level IS NOT NULL
     GROUP BY b.user_id, b.level`
  ).all(...args);
  return rows;
}

function shapeBotRows(rows) {
  const byUser = new Map();
  for (const row of rows) {
    const key = String(row.user_key);
    if (!byUser.has(key)) {
      byUser.set(key, { username: localName(row.username), levels: {}, wins: 0, losses: 0 });
    }
    const entry = byUser.get(key);
    const level = num(row.level);
    entry.levels[String(level)] = {
      wins: num(row.wins),
      losses: num(row.losses),
      fastest: row.fastest === null || row.fastest === undefined ? null : num(row.fastest),
    };
    entry.wins += num(row.wins);
    entry.losses += num(row.losses);
  }
  return [...byUser.values()].sort((a, b) =>
    b.wins - a.wins || a.losses - b.losses || a.username.localeCompare(b.username));
}

export function botTable({ era = null, you = null } = {}, handle = sharedDb) {
  ensureRatingSchema(handle);
  ensureResultsSchema(handle);
  const value = wantedEra(handle, era);
  const where = ["COALESCE(u.is_test, 0) = 0"];
  const args = [];
  if (value) {
    where.push("b.era = ?");
    args.push(value);
  }
  const rows = shapeBotRows(botRowsFor(handle, where, args));
  // PB-429: the level columns are the levels the SHOWN rows actually carry - a column is a promise
  // that a cell below it exists. They used to come from the whole store, so a host whose only
  // bot_results rows belonged to marked test accounts (or to another era) printed "Lv 3" over an
  // empty table. T-032 shipping a new level still needs no code change: the rows bring it.
  let own = null;
  if (you) {
    const ownWhere = ["u.username_key = ?"];
    const ownArgs = [String(you)];
    if (value) {
      ownWhere.push("b.era = ?");
      ownArgs.push(value);
    }
    const shaped = shapeBotRows(botRowsFor(handle, ownWhere, ownArgs));
    own = shaped.length ? shaped[0] : null;
  }
  const levelSet = new Set();
  for (const row of rows) {
    for (const level of Object.keys(row.levels || {})) {
      const n = Number(level);
      if (Number.isInteger(n) && n > 0) levelSet.add(n);
    }
  }
  const levels = [...levelSet].sort((a, b) => a - b);
  return {
    era: value || null,
    levels,
    rows,
    total: rows.length,
    you: own,
    eras: eraList(handle),
  };
}

// ---- the profile ------------------------------------------------------------
//
// A public profile is keyed on the name the board shows. Resolution order:
//   1. `users.username_key = lower(name)` - a plain handle, the common case;
//   2. the display name (`localName`) of an email-shaped handle, because the board shows "shane" for
//      "shane@example.com" and the link has to land somewhere.
// If two accounts share a display name the page takes the one with more rated wars (then the lower
// id), deterministically. That ambiguity already exists on the board T-031 shipped; it is not a
// place to invent a merged profile.
function resolveAccount(handle, name) {
  const key = String(name ?? "").trim().toLowerCase();
  if (!key) return null;
  const direct = handle.prepare("SELECT id, username FROM users WHERE username_key = ?").get(key);
  if (direct) return direct;
  const candidates = handle.prepare(
    `SELECT u.id AS id, u.username AS username, COALESCE(r.rated, 0) AS rated
     FROM users u LEFT JOIN ratings r ON r.user_id = u.id`
  ).all().filter((row) => localName(row.username).toLowerCase() === key);
  if (!candidates.length) return null;
  candidates.sort((a, b) => num(b.rated) - num(a.rated) || num(a.id) - num(b.id));
  return { id: candidates[0].id, username: candidates[0].username };
}

export function playerProfile(name, handle = sharedDb) {
  ensureRatingSchema(handle);
  ensureResultsSchema(handle);
  ensureHistorySchema(handle);
  const account = resolveAccount(handle, name);
  if (!account) return null;
  const id = Number(account.id);
  const key = String(account.username).trim().toLowerCase();

  const rating = handle.prepare("SELECT rating, rated, wins, losses FROM ratings WHERE user_id = ?").get(id);
  const totals = handle.prepare(
    `SELECT COUNT(*) AS matches,
            SUM(cities_captured) AS cities, SUM(units_lost) AS lost, SUM(units_killed) AS killed
     FROM match_stats WHERE user_id = ?`
  ).get(id);
  // No match_stats row means the totals are UNKNOWN (step 4's rule: a filmless war writes no zeros),
  // so the profile says null and the page prints an em dash rather than inventing a zero.
  const measured = num(totals && totals.matches) > 0;

  // Favourite era: the era with the most finished wars; a tie goes to the most recent end, then the
  // era id, so two reads agree.
  const favourite = handle.prepare(
    `SELECT era, COUNT(*) AS games, MAX(ended_at) AS last
     FROM match_results WHERE user_key = ?
     GROUP BY era
     ORDER BY games DESC, last DESC, era ASC
     LIMIT 1`
  ).get(key);

  const bot = handle.prepare(
    `SELECT SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END) AS wins,
            SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END) AS losses,
            COUNT(*) AS games
     FROM bot_results WHERE user_id = ?`
  ).get(id);

  // The films: wars the ledger GRADED for THIS account (the ledger names it as a seat and a winner
  // exists) that also have a film row. A refused row (an account that no longer resolved) names no
  // user id, so it is excluded; a graded war whose film blob never opened is not a link either. Both
  // still count in W/L above where the rating row counts them.
  const accountId = Number(account.id);
  const films = handle.prepare(
    `SELECT m.id AS id, m.era AS era, m.ended_at AS ended_at, m.rounds AS rounds, m.winner AS winner,
            CASE WHEN l.blue_user = ? THEN 'blue' WHEN l.red_user = ? THEN 'red' ELSE NULL END AS side
     FROM matches m
     JOIN rating_ledger l ON l.match_id = m.id
     WHERE m.ended_at IS NOT NULL AND (m.blue_user = ? OR m.red_user = ?)
       AND (l.blue_user = ? OR l.red_user = ?)
       AND l.winner IN ('blue', 'red')
     ORDER BY m.ended_at DESC, m.id DESC
     LIMIT 50`
  ).all(accountId, accountId, account.username, account.username, accountId, accountId);

  return {
    username: localName(account.username),
    rating: rating ? num(rating.rating) || ratingConfig().start : ratingConfig().start,
    rated: rating ? num(rating.rated) : 0,
    wins: rating ? num(rating.wins) : 0,
    losses: rating ? num(rating.losses) : 0,
    cities: measured ? num(totals.cities) : null,
    unitsLost: measured ? num(totals.lost) : null,
    unitsKilled: measured ? num(totals.killed) : null,
    favouriteEra: favourite && favourite.era ? String(favourite.era) : null,
    films: films.map((row) => ({
      id: String(row.id),
      era: String(row.era ?? ""),
      ended_at: String(row.ended_at ?? ""),
      rounds: num(row.rounds),
      winner: row.winner === "blue" || row.winner === "red" ? row.winner : null,
      side: row.side === "blue" || row.side === "red" ? row.side : null,
    })),
    bot: { wins: bot ? num(bot.wins) : 0, losses: bot ? num(bot.losses) : 0, games: bot ? num(bot.games) : 0 },
  };
}
