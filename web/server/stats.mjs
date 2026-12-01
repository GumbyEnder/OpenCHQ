// T-034 step 4: the per-match totals and the bot record, computed ONCE at finish.
//
// Both tables exist from step 1's schema (rating.mjs creates match_stats and bot_results); this
// module only WRITES them, at the same seam the result rows and the rating are written
// (lobby.recordFinishedResult), so a profile read can never recalculate anything:
//
//   * match_stats - one row per human seat of a finished match, from the frames T-031 already
//     records (`match_rounds`), which are the same events the Log and a War Film are derived from.
//     A match with no frames writes NO row: the totals are unknown, and a zero would be a claim.
//   * bot_results - one row per finished war against the computer: the human's result, the level,
//     and the round it ended on. A bot war is never rated (card §2), so this is the only record of
//     it. A war the human walks out of is a loss (card §3: "a win is only ever a completed win or
//     the bot resigning itself").
//
// The event vocabulary is the one combat already writes, and it is asymmetric:
//   capture   { type:"capture", site, side, ... }            `side` = the seat that took it
//   destroyed { type:"destroyed", side, by, ... }            `side` = the seat that LOST the piece,
//                                                            `by` = the attacker's PIECE ID, or the
//                                                            literal "nuke" / "attrition"
// so the killer of a destroyed unit is the OTHER seat of a two-seat war, and `attrition` - a loss
// with no attacker - credits nobody. That asymmetry is why this is computed here and not in a page.

import { db as sharedDb } from "./db.mjs";
import { framesOf } from "./history.mjs";

const SIDES = ["blue", "red"];

// users.id, resolved through the lower-cased handle - the same identity rule the ledger uses
// (ratingfinish.mjs). A handle with no account is null, never a created id.
function accountIdOf(handle) {
  const stmt = handle.prepare("SELECT id FROM users WHERE username_key = ?");
  return (username) => {
    const key = String(username ?? "").trim().toLowerCase();
    if (!key) return null;
    const row = stmt.get(key);
    return row && row.id !== undefined ? Number(row.id) : null;
  };
}

function stamp(now) {
  const at = now instanceof Date ? now : new Date(now);
  return Number.isFinite(at.getTime()) ? at.toISOString() : new Date().toISOString();
}

// One event list -> the six numbers. Pure, so a test drives it with no store, no room and no film.
export function tallyEvents(events) {
  const out = {
    blue: { cities: 0, lost: 0, killed: 0 },
    red: { cities: 0, lost: 0, killed: 0 },
  };
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== "object") continue;
    if (event.type === "capture") {
      if (event.side === "blue" || event.side === "red") out[event.side].cities += 1;
      continue;
    }
    if (event.type !== "destroyed") continue;
    const loser = event.side === "blue" || event.side === "red" ? event.side : null;
    if (!loser) continue;
    out[loser].lost += 1;
    // Attrition is the one cause with no attacker; a nuke (a literal `by`) and a piece id are both
    // the other seat's doing in a two-seat war.
    if (String(event.by || "") !== "attrition") out[loser === "blue" ? "red" : "blue"].killed += 1;
  }
  return out;
}

// Every frame's events -> the match's totals. `framesOf` returns the rows in round order.
export function statsFromFrames(frames) {
  const total = {
    blue: { cities: 0, lost: 0, killed: 0 },
    red: { cities: 0, lost: 0, killed: 0 },
  };
  for (const row of Array.isArray(frames) ? frames : []) {
    const one = tallyEvents(row && row.frame ? row.frame.events : null);
    for (const side of SIDES) {
      total[side].cities += one[side].cities;
      total[side].lost += one[side].lost;
      total[side].killed += one[side].killed;
    }
  }
  return total;
}

// The one writer for match_stats. Returns what it did, so a caller can log it and a test can assert
// it: `rows` inserted, `already` kept by the primary key, `reason` when nothing was written.
export function recordMatchStats(room, handle = sharedDb, now = new Date()) {
  if (!room || !room.id || !room.match || room.match.over !== true) return { rows: 0, reason: "not a finished match" };
  const frames = framesOf(String(room.id), handle);
  if (!frames.length) return { rows: 0, reason: "no frames: the totals are unknown, and a zero would be a claim" };
  const totals = statsFromFrames(frames);
  const accountId = accountIdOf(handle);
  const insert = handle.prepare(
    `INSERT INTO match_stats (match_id, user_id, side, cities_captured, units_lost, units_killed)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(match_id, user_id) DO NOTHING`
  );
  let inserted = 0;
  let already = 0;
  for (const side of SIDES) {
    const seat = room.seats ? room.seats[side] : null;
    if (!seat || seat.kind !== "human") continue;
    const id = accountId(seat.username);
    // A handle that no longer resolves is a seat with no account: no row, never a created id.
    if (id === null) continue;
    const done = insert.run(String(room.id), id, side,
      totals[side].cities, totals[side].lost, totals[side].killed);
    inserted += Number(done.changes || 0);
    if (!done.changes) already += 1;
  }
  return { rows: inserted, already, totals };
}

// The one writer for bot_results. `abandoned` is the leave path: the war is not over, but walking out
// of it is a loss (card §3), and no match_stats credit is given for a war that was not played out.
export function recordBotResult(room, options = {}, handle = sharedDb, now = new Date()) {
  const abandoned = options.abandoned === true;
  if (!room || !room.id || !room.match) return { rows: 0, reason: "no match" };
  if (!abandoned && room.match.over !== true) return { rows: 0, reason: "not a finished match" };
  const seats = room.seats || {};
  const humans = SIDES.filter((side) => seats[side] && seats[side].kind === "human");
  const bots = SIDES.filter((side) => seats[side] && seats[side].kind === "bot");
  if (humans.length !== 1 || bots.length !== 1) return { rows: 0, reason: "not a one-human-vs-bot war" };
  const side = humans[0];
  const id = accountIdOf(handle)(seats[side].username);
  if (id === null) return { rows: 0, reason: "the account no longer resolves" };
  const result = room.match.winner === side ? "win" : "loss";
  const level = Number.isInteger(room.match.opponentLevel) ? room.match.opponentLevel : null;
  const rounds = Number.isInteger(room.match.round) ? Math.max(0, room.match.round) : 0;
  const done = handle.prepare(
    `INSERT INTO bot_results (match_id, user_id, era, level, result, rounds, ended_at)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(match_id) DO NOTHING`
  ).run(String(room.id), id, String(room.era ?? room.match.era ?? ""), level, result, rounds, stamp(now));
  return { rows: Number(done.changes || 0), result, level, rounds };
}
