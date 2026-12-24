// PB-949 - match-history recording at match end: the stored end_reason column, pinned on the rows
// as they come back out of match_results (Manual p.38: the board records the war and how it ended;
// T-034 step 2: "why the war ended, in one normalised word").
//
// What breaks if this node is removed: the recording is the only place these words are written, so
// a regression here is invisible downstream until the ledger mints its fallback. ratingfinish.mjs
// (:53, :60) reads the stored column and falls back to `resign ? "resign" : "decided"` - a derived
// end whose reason was never stored reads as "decided" on the rated ledger, a resignation can carry
// the engine's kind 'resignation' instead of the record's word 'resign', and a disconnect recorded
// over a stale winReason re-derives the kind the match never finished with. Nothing downstream
// re-derives these words; the stored column is the contract.
//
// VERIFY-FIRST (the PB-941/PB-945 AC1 pattern) - surveyed at f4269a4 before writing a line:
//   War Films save/read metadata - fully pinned, so nothing is added here:
//     write path:     t031_history (schema, frames, digest, cap), t031_lifecycle (the film closes
//                     on EVERY over - resign / cease-fire / nuclear-winter / capital - plus
//                     idempotency and the restore repair path);
//     read path:      t031_films (seat gating, live-refusal, digest), t031_film_file (digest
//                     verification, the .film version envelope, edited-frame winner refusal);
//     view/transport: t031_film_view, pb898_film_replay_transport;
//     cutover:        pb305_film_to_game, pb591_film_handover (renamed seats read back),
//                     pb748_film_money_generation (unit migration through the film);
//     seam and prune: t031_seams (the lobby-driven ends), t031_prune, pb895_accounts_history_guard.
//   Leaderboard / match-history - pinned everywhere EXCEPT the stored end_reason of the derived
//   ends, which is the ground this node adds:
//     t031_leaderboard reads SELECT * but never names end_reason; it pins outcome, opponent,
//     rounds, era, guest exclusion, idempotency and the repair path's fault isolation;
//     t034_absence pins the marker ends (abandon / disconnect) through the LEDGER, which reads this
//     column through its own fallback - no test names the stored column itself;
//     nuclear winter is never rated (ratingfinish never runs for it), so its stored reason is
//     asserted nowhere in the tree;
//     the marker-over-kind precedence (results.mjs:145) has no explicit conflicting fixture.
//
// Standing: the 1990 original keeps no persistent match history - the match_results ledger is this
// port's addition (T-034) and the reasons it stores are the port's own normalised vocabulary. What
// is pinned here is the port's recording contract, marked as such; no claim is made about the
// original's wording.
//
// Mutation: web/test/mutants/pb949_match_history_end_reason_mutants.py mutates endReasonOf
//   (results.mjs:142) three ways; each mutant reds exactly the arms it declares and no others - a
//   mutant that reds an undeclared arm fails too.
//
// Harness: an in-memory SQLite store holds the rows, so the pin never touches the operator's
//   account store; OPENCHQ_WEB_DATA is pointed at a throwaway dir BEFORE results.mjs is imported -
//   db.mjs resolves it at import, the clock_gate pattern.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const name = "pb949_match_history_end_reason";

function human(username) {
  return { username, kind: "human" };
}

// A finished room in the shape the lobby owns: seats, era, and the match's own end fields - the
// builder t031_leaderboard uses, reused so the arms grade the recording, not a room shape.
function room(id, era, seats, end) {
  return {
    id,
    era,
    seats,
    match: {
      over: true,
      round: Number.isInteger(end.round) ? end.round : 7,
      winner: end.winner ?? null,
      winReason: end.reason ?? null,
      opponentLevel: undefined,
      mode: "human",
    },
  };
}

export async function run() {
  const fails = [];
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb949-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  let results;
  try {
    // Dynamic import so db.mjs sees the isolated data directory, not the operator's store
    // (clock_gate's pattern, verbatim). Under the suite the server modules are already cached and
    // bound to the suite's own throwaway dir; this assignment is then a no-op for the cached db.
    results = await import("../../server/results.mjs");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
  }
  const { ensureResultsSchema, recordResults } = results;

  const handle = new DatabaseSync(":memory:");
  handle.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
      pass_salt TEXT NOT NULL DEFAULT '', pass_hash TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT ''
    );
  `);
  const add = handle.prepare(
    "INSERT INTO users (id, username, username_key, created_at) VALUES (?, ?, ?, ?)");
  add.run(901, "Alice", "alice", "2026-12-24T00:00:00.000Z");
  add.run(902, "Bob", "bob", "2026-12-24T00:00:00.000Z");
  ensureResultsSchema(handle);

  const stored = (matchId) => handle.prepare(
    "SELECT side, outcome, end_reason FROM match_results WHERE match_id = ? ORDER BY side").all(matchId);

  // One arm = one finished room recorded through recordResults, then read back off the rows as
  // they sit in match_results. The reason is match-level: every account row of the match carries
  // the same word, because the ledger reads the first non-empty one (ratingfinish.mjs:53).
  function recordArm(token, matchId, era, end, expected, at) {
    const built = room(matchId, era, { blue: human("Alice"), red: human("Bob") }, end);
    if (end.marker) built.match.endReason = end.marker;
    const wrote = recordResults(built, handle, new Date(at));
    if (wrote.inserted !== 2) {
      fails.push("(" + token + ") the recording wrote " + wrote.inserted + " of 2 rows: " +
        JSON.stringify(wrote));
      return;
    }
    const rows = stored(matchId);
    if (rows.length !== 2) {
      fails.push("(" + token + ") expected two stored rows, got " + rows.length);
      return;
    }
    for (const row of rows) {
      if (row.end_reason !== expected) {
        fails.push("(" + token + ") the " + row.side + " row stores end_reason " +
          JSON.stringify(row.end_reason) + ", the recording owes " + JSON.stringify(expected));
      }
    }
  }

  const AT = "2026-12-24T12:00:00.000Z";

  // (pb949-end-reason-capital) a capital win stores the kind the war ended with, on both rows.
  recordArm("pb949-end-reason-capital", "m949-capital", "1986",
    { winner: "blue", reason: { kind: "capitals", side: "blue", round: 9 }, round: 9 },
    "capitals", AT);

  // (pb949-end-reason-resign) a resignation stores the record's word 'resign', not the engine's
  // kind 'resignation' - the normalisation results.mjs:149 owns, graded on the stored column.
  recordArm("pb949-end-reason-resign", "m949-resign", "1942",
    { winner: "red", reason: { kind: "resignation", side: "blue", round: 4 }, round: 4 },
    "resign", AT);

  // (pb949-end-reason-winter) nuclear winter - the one end with no winner - stores its kind on
  // both losing rows. This column is asserted nowhere else: winter is never rated, so the ledger
  // derivation t034_finish grades never runs for it, and t031_leaderboard reads the rows without
  // naming end_reason.
  recordArm("pb949-end-reason-winter", "m949-winter", "2023",
    { winner: null, reason: { kind: "nuclear_winter", side: null, round: 12 }, round: 12 },
    "nuclear_winter", AT);

  // (pb949-end-reason-marker-wins) an explicit endReason marker beats a winReason kind the match
  // never finished with: the disconnect is the end, the stale kind is not re-derived
  // (results.mjs:140-145). The marker and the kind here conflict on purpose.
  recordArm("pb949-end-reason-marker-wins", "m949-marked", "1986",
    { winner: "red", reason: { kind: "capitals", side: "red", round: 11 }, round: 11,
      marker: "disconnect" },
    "disconnect", AT);

  if (fails.length) throw new Error("PB949_PIN FAIL: " + fails.join("; "));
  console.log("PB949_OK the match-history recording stores each end's own reason on every row, " +
    "normalises the resignation, and lets the marker win over the kind");
}