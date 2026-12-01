// T-031: the leaderboard's raw record and its one read (PM 11373 §4).
//
// One row per ACCOUNT per FINISHED match: the era, the opponent's kind (a bot's level or a human),
// what the match did to that account, the round count, and when it ended. Nothing here is a new rule
// about the war: the rows are read off the match the lobby already closed, and the board is a SUM
// over them. A match that never finished (a leave, a discard, a layout sandbox) writes nothing.
//
// Identity is the ACCOUNT, resolved through `users.username_key`. A seat that is not an account (the
// bot, the "no opponent" seat, an unresolved handle) is a guest and gets no row - the leaderboard
// ranks accounts, and inventing an account for the bot would put it on the board.
//
// Idempotency is the primary key `(match_id, user_key)` plus ON CONFLICT DO NOTHING: every path that
// lands on `match.over` may call this, and a restore or a replay cannot double-count a war.
//
// Nothing match-level ever leaves this module towards the API: leaderboard() returns aggregate
// counters per account (wins/losses/resigns), never a match id, a seat, a board, or an opponent.

import { db as sharedDb } from "./db.mjs";
import { localName } from "./names.mjs";

const SCHEMA = 1;

// The four decades the game ships plus the concealed scenario, in the lobby's own order. An era the
// record happens to hold but this list does not is still returned (see leaderboard), so a new
// scenario is not silently unranked.
export const ERAS = Object.freeze(["1918", "1942", "1986", "2023", "9999"]);

export const OUTCOMES = Object.freeze(["win", "loss", "resign"]);

// PB-421: the board's split by the opponent stored on each finished war. The two sides a player
// chooses between are `human` and `computer`; a computer war keeps the bot's LEVEL as its key
// (`bot:2`), which is the selector T-034's five AI levels reuses. The split is a FILTER, never a
// per-row field: rows still leave through publicRow()'s six-key whitelist, so no opponent, seat or
// account key reaches the page.
export const OPPONENTS = Object.freeze(["human", "computer"]);

export function ensureResultsSchema(handle = sharedDb) {
  handle.exec(`
    CREATE TABLE IF NOT EXISTS match_results (
      match_id  TEXT NOT NULL,
      user_key  TEXT NOT NULL,
      username  TEXT NOT NULL,
      side      TEXT NOT NULL CHECK (side IN ('blue', 'red')),
      era       TEXT NOT NULL,
      opponent  TEXT NOT NULL,
      outcome   TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'resign')),
      rounds    INTEGER NOT NULL DEFAULT 0,
      ended_at  TEXT NOT NULL,
      -- T-034 step 2: WHY the war ended, as the match recorded it ('capitals', 'resign',
      -- 'nuclear_winter', and step 3's 'abandon'/'disconnect'). The ratings ledger keeps this column
      -- rather than re-deriving it from the two outcome cells, because a capital win and a forfeit
      -- win are the same pair of outcomes and only the reason tells them apart. Nullable: rows
      -- written before this column existed carry none, and the rating falls back to the outcomes.
      end_reason TEXT,
      schema    INTEGER NOT NULL DEFAULT ${SCHEMA},
      PRIMARY KEY (match_id, user_key)
    );
    -- The per-era table is WHERE era = ? GROUP BY user_key with the three counters summed; this
    -- index serves the filter, the grouping key and the outcome column without a table scan.
    CREATE INDEX IF NOT EXISTS match_results_era ON match_results(era, user_key, outcome);
  `);
  // PB-422: the marker lives on the account store, and the board's filter reads it. A store that
  // predates the column gets it here as well as at boot, so a handle built by a test (or a host that
  // started before the migration) cannot turn every board read into a 500. No row is guessed: the
  // default ranks an existing account exactly as it ranked before.
  try {
    const cols = handle.prepare("PRAGMA table_info(users)").all().map((col) => col.name);
    if (cols.length && !cols.includes("is_test")) {
      handle.exec("ALTER TABLE users ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0");
    }
  } catch {
    // No account store on this handle: there is no marker to read and nothing to filter.
  }
  // T-034 step 2: `end_reason` on a store that predates it. Same rule as the marker above - a host
  // that started before this commit heals on the first call, and an existing row keeps NULL rather
  // than being given a reason nobody recorded.
  try {
    const cols = handle.prepare("PRAGMA table_info(match_results)").all().map((col) => col.name);
    if (cols.length && !cols.includes("end_reason")) {
      handle.exec("ALTER TABLE match_results ADD COLUMN end_reason TEXT");
    }
  } catch {
    // No result table on this handle: the CREATE above did not run and there is nothing to alter.
  }
  return SCHEMA;
}

// ---- the rows a finished match writes -------------------------------------
//
// `resolve(username)` answers the account key for a seat's handle, or null for a guest. It is a
// parameter so a test can hand in its own table without a users table.
export function accountResolver(handle = sharedDb) {
  const stmt = handle.prepare("SELECT username_key, username FROM users WHERE username_key = ?");
  return (username) => {
    const key = String(username ?? "").trim().toLowerCase();
    if (!key) return null;
    const row = stmt.get(key);
    return row ? { key: row.username_key, username: row.username } : null;
  };
}

// The opponent's kind, as the brief names it: a bot's level or a human. A seat with no opponent at
// all (PB-312's "no opponent") is neither, and says so rather than borrowing a bot level it never
// had. `none` is still only ever a GUEST's seat, so it can never be ranked.
export function opponentOf(room, side) {
  const other = side === "blue" ? "red" : "blue";
  const seat = room && room.seats ? room.seats[other] : null;
  const kind = seat && typeof seat.kind === "string" ? seat.kind : "";
  if (kind === "human") return "human";
  if (kind === "bot") {
    const raw = room && room.match ? room.match.opponentLevel ?? (room.match.bot && room.match.bot.level) : null;
    const level = Number(raw);
    return Number.isInteger(level) && level > 0 ? "bot:" + level : "bot";
  }
  return "none";
}

// What the end did to `side`. A resignation names its author and is its own outcome, so it is not
// also counted as a loss; a nuclear winter has no winner and is a loss for both seats; a capital win
// is a win for the winner and a loss for the other.
//
// There is no "peace" outcome: PB-245 made an accepted cease fire a condition the war can leave
// again, so it does not set `over` and there is no end to record.
export function outcomeFor(match, side) {
  if (!match) return null;
  const winner = match.winner === "blue" || match.winner === "red" ? match.winner : null;
  const reason = match.winReason && typeof match.winReason === "object" ? match.winReason : null;
  if (reason && reason.kind === "resignation" && reason.side === side) return "resign";
  if (winner) return winner === side ? "win" : "loss";
  // No winner and no reason to credit anyone: nuclear winter is the only end the game records that
  // way today, and neither seat goes on. A match with no winner for any other reason is not a
  // finished result at all.
  if (reason && reason.kind === "nuclear_winter") return "loss";
  return null;
}

// T-034 step 2: why the war ended, in one normalised word. The match's own `winReason.kind` is the
// record ('capitals', 'resignation', 'nuclear_winter'); the ledger spells the resignation 'resign'
// because that is the outcome name the same record uses. A match that carries an explicit
// `endReason` (the forfeit/disconnect ends T-034 step 3 adds) wins over the derived kind, so a later
// end state does not have to be re-derived from a winReason it never set.
export function endReasonOf(match) {
  if (!match || typeof match !== "object") return null;
  const marked = typeof match.endReason === "string" ? match.endReason.trim() : "";
  if (marked) return marked;
  const reason = match.winReason && typeof match.winReason === "object" ? match.winReason : null;
  const kind = reason && typeof reason.kind === "string" ? reason.kind.trim() : "";
  if (!kind) return null;
  return kind === "resignation" ? "resign" : kind;
}

// Every row a room's finished match owes, before the database sees them. Pure: the test drives this
// without a store.
export function resultRowsFor(room, resolve, now = new Date()) {
  if (!room || !room.match || room.match.over !== true) return [];
  const at = now instanceof Date ? now : new Date(now);
  const endedAt = Number.isFinite(at.getTime()) ? at.toISOString() : new Date().toISOString();
  const rounds = Number.isInteger(room.match.round) ? Math.max(0, room.match.round) : 0;
  const era = String(room.era ?? room.match.era ?? "");
  const endReason = endReasonOf(room.match);
  const rows = [];
  for (const side of ["blue", "red"]) {
    const outcome = outcomeFor(room.match, side);
    if (!outcome) continue;
    const seat = room.seats ? room.seats[side] : null;
    // A guest is a seat with no account: the bot, the no-opponent seat, an unresolved handle.
    if (!seat || seat.kind !== "human") continue;
    const account = resolve(seat.username);
    if (!account) continue;
    rows.push({
      matchId: String(room.id),
      userKey: account.key,
      username: localName(account.username),
      side,
      era,
      opponent: opponentOf(room, side),
      outcome,
      rounds,
      endedAt,
      endReason,
    });
  }
  return rows;
}

// Write the rows, once. Returns how many were inserted so a caller (and a test) can tell a first end
// from a replay. A storage error is the caller's to log: this module never swallows one.
//
// No explicit BEGIN: closeFilmNow can be reached from a context that already holds a transaction,
// and a nested BEGIN IMMEDIATE would throw. Each INSERT is idempotent on its own, so a partial
// write is repaired by the next call (the restore path calls this again on purpose).
export function recordResults(room, handle = sharedDb, now = new Date()) {
  ensureResultsSchema(handle);
  const rows = resultRowsFor(room, accountResolver(handle), now);
  if (!rows.length) return { rows: 0, inserted: 0 };
  const insert = handle.prepare(
    `INSERT INTO match_results (match_id, user_key, username, side, era, opponent, outcome, rounds, ended_at, end_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(match_id, user_key) DO NOTHING`
  );
  let inserted = 0;
  for (const row of rows) {
    const done = insert.run(row.matchId, row.userKey, row.username, row.side, row.era,
      row.opponent, row.outcome, row.rounds, row.endedAt, row.endReason ?? null);
    inserted += Number(done.changes || 0);
  }
  return { rows: rows.length, inserted, at: rows[0].endedAt };
}

// ---- the board --------------------------------------------------------------
//
// Sorted by wins, then fewer losses, then fewer resignations, then the handle - the last three only so
// the same data sorts the same way twice (a leaderboard that reorders between two reads is a bug a
// player sees).
export function rankRows(rows) {
  const sorted = rows.slice().sort((a, b) =>
    b.wins - a.wins ||
    a.losses - b.losses ||
    a.resigns - b.resigns ||
    String(a.username).localeCompare(String(b.username)));
  return sorted.map((row, index) => ({
    rank: index + 1,
    // The key is internal: it is how `you` finds your row. publicRow() is the only shape that
    // leaves the server, and it drops this field.
    userKey: row.userKey,
    username: row.username,
    wins: row.wins,
    losses: row.losses,
    resigns: row.resigns,
    played: row.wins + row.losses + row.resigns,
  }));
}

// The split as a SQL fragment over the stored opponent column. `computer` is every bot row whatever
// its level; `bot:N` names one level, so the level stays the key. An unknown selector is ignored (the
// same rule as an unknown era): a stale bookmark is not a server fault. The clause is deliberately
// unqualified - `opponent` exists only on match_results, so the users join cannot make it ambiguous.
function opponentFilter(opponent) {
  const key = String(opponent ?? "").trim().toLowerCase();
  if (!key || key === "all") return null;
  if (key === "human") return { key: "human", sql: "opponent = 'human'", args: [] };
  if (key === "computer" || key === "bot") return { key: "computer", sql: "opponent LIKE 'bot%'", args: [] };
  if (/^bot:[1-9][0-9]*$/.test(key)) return { key, sql: "opponent = ?", args: [key] };
  return null;
}

// The ranked board: test accounts are out of it, in SQL, on the same read that builds the counters
// and the "N ranked account(s)" count. The marker is read at query time, so flagging an account that
// already has rows (the reviewed data step) removes it from every table without deleting its history.
//
// LEFT JOIN, not JOIN: a result row whose account no longer resolves is still a row the player
// earned, and an account store that predates the column reads as 0 from the COALESCE.
//
// PB-421: `opponent` is a third AND clause over the same rows, so the split cannot disagree with the
// marker filter or the era filter (one query, one count).
function aggregate(handle, era, opponent) {
  const where = ["COALESCE(u.is_test, 0) = 0"];
  const args = [];
  if (era) {
    where.push("r.era = ?");
    args.push(era);
  }
  const split = opponentFilter(opponent);
  if (split) {
    where.push(split.sql);
    args.push(...split.args);
  }
  const rows = handle.prepare(
    `SELECT r.user_key, MAX(r.username) AS username,
            SUM(CASE WHEN r.outcome = 'win'    THEN 1 ELSE 0 END) AS wins,
            SUM(CASE WHEN r.outcome = 'loss'   THEN 1 ELSE 0 END) AS losses,
            SUM(CASE WHEN r.outcome = 'resign' THEN 1 ELSE 0 END) AS resigns
     FROM match_results r
     LEFT JOIN users u ON u.username_key = r.user_key
     WHERE ${where.join(" AND ")}
     GROUP BY r.user_key`
  ).all(...args);
  return rankRows(rows.map((row) => ({
    userKey: row.user_key,
    username: localName(row.username),
    wins: Number(row.wins) || 0,
    losses: Number(row.losses) || 0,
    resigns: Number(row.resigns) || 0,
  })));
}

// The caller's own counters, read BEFORE the ranking filter and in one query: an account that is not
// ranked must still be able to see what it did (a live leg's own leg of the gate reads exactly this).
// Keyed by era, with `total` summed across them.
//
// PB-421: `opponent` filters the counters exactly as it filters the board. The existence check is
// split-independent on purpose - a member with only bot wars must still exist on the human side and
// read 0/0/0 there, not vanish from its own view.
function ownRecord(handle, userKey, opponent) {
  const account = handle.prepare("SELECT MAX(username) AS username FROM match_results WHERE user_key = ?").get(userKey);
  if (!account || account.username === null || account.username === undefined) return null;
  const split = opponentFilter(opponent);
  const where = ["user_key = ?"];
  const args = [userKey];
  if (split) {
    where.push(split.sql);
    args.push(...split.args);
  }
  const rows = handle.prepare(
    `SELECT era, MAX(username) AS username,
            SUM(CASE WHEN outcome = 'win'    THEN 1 ELSE 0 END) AS wins,
            SUM(CASE WHEN outcome = 'loss'   THEN 1 ELSE 0 END) AS losses,
            SUM(CASE WHEN outcome = 'resign' THEN 1 ELSE 0 END) AS resigns
     FROM match_results WHERE ${where.join(" AND ")} GROUP BY era`
  ).all(...args);
  const total = { username: localName(account.username), wins: 0, losses: 0, resigns: 0 };
  const byEra = {};
  for (const row of rows) {
    const counters = {
      username: localName(row.username),
      wins: Number(row.wins) || 0,
      losses: Number(row.losses) || 0,
      resigns: Number(row.resigns) || 0,
    };
    byEra[String(row.era)] = counters;
    total.wins += counters.wins;
    total.losses += counters.losses;
    total.resigns += counters.resigns;
  }
  return { total, byEra };
}

// A row that is not on the board has no rank. `rank: null` is the only signal the page needs, and the
// public shape stays the same six keys (a caller can tell "not ranked" from "rank 1" without a new
// field, and the T-031 comment about the public shape still holds).
function unrankedRow(row) {
  if (!row) return null;
  const played = row.wins + row.losses + row.resigns;
  return { rank: null, username: row.username, wins: row.wins, losses: row.losses, resigns: row.resigns, played };
}

// The public shape, an explicit whitelist: a column added to the table later cannot leak by default.
function publicRow({ rank, username, wins, losses, resigns, played }) {
  return { rank, username, wins, losses, resigns, played };
}

// The whole board in one read: overall, one table per era that has a row, and the caller's own row in
// each. `you` is the account key of the signed-in seat, or null for a visitor (a guest is not ranked).
// `opponent` selects the split (PB-421): null for the whole board, a human/computer side, or one bot
// level. It filters every table and the own row, so a member's 0 on the other side is a 0, not a
// missing row.
export function leaderboard({ era = null, you = null, opponent = null } = {}, handle = sharedDb) {
  ensureResultsSchema(handle);
  const split = opponentFilter(opponent);
  const wantsOpponent = split ? split.key : "";
  const seen = handle.prepare("SELECT DISTINCT era FROM match_results").all().map((row) => String(row.era));
  const eras = ERAS.slice();
  for (const value of seen) if (value && !eras.includes(value)) eras.push(value);
  const overall = aggregate(handle, null, wantsOpponent);
  const byEra = {};
  for (const value of eras) byEra[value] = aggregate(handle, value, wantsOpponent);
  const wantsEra = era && eras.includes(String(era)) ? String(era) : "";
  const list = wantsEra ? byEra[wantsEra] : overall;
  // Resolved from the caller's own account key, never from the board: an account the filter removed is
  // still the caller's account, and its own row comes back with `rank: null` instead of vanishing.
  const own = you ? ownRecord(handle, you, wantsOpponent) : null;
  const ownFor = (rows, eraValue) => {
    if (!you) return null;
    const hit = rows.find((row) => row.userKey === you);
    if (hit) return publicRow(hit);
    const raw = own ? (eraValue ? own.byEra[eraValue] || null : own.total) : null;
    return unrankedRow(raw);
  };
  const youByEra = {};
  for (const value of eras) youByEra[value] = ownFor(byEra[value], value);
  // One read carries the whole board: the overall table, one table per era, and the selected table
  // (`rows`) so a caller that only wants one war does not have to find it again. `you` is the same
  // public shape - the page highlights a row, it never learns a key.
  return {
    era: wantsEra || null,
    opponent: wantsOpponent || null,
    eras,
    overall: overall.map(publicRow),
    byEra: Object.fromEntries(eras.map((value) => [value, byEra[value].map(publicRow)])),
    rows: list.map(publicRow),
    total: list.length,
    you: ownFor(list, wantsEra || null),
    youByEra,
  };
}
