// PB-895: accounts, lobby, and match-history/leaderboard - the four doors the functionality sweep
// names, graded where they are NOT yet graded. The sweep (backlog refill) listed accounts, lobby,
// match history and leaderboards; the survey below found accounts, the lobby's game doors and the
// film READERS heavily pinned already, and four contracts left open: the film header's rename
// refusals, the prune batch's env door and clamp, the leaderboard's served era whitelist, and the
// register door's handle class. This node grades exactly those four.
//
// Verify-first (the card's rule) - what this ground is NOT, cited instead of re-pinned:
//   account_ops              the login limit (ATTEMPTS/WINDOW/LOCKOUT), sessions that expire, and
//                            the password-change door including its short-password refusal.
//   pb422_test_accounts      the test-token door, the is_test marker, and "That name is taken."
//                            over HTTP. This node grades the handle class, not the token.
//   pb339_signin_inline /    the sign-in form and the debug token.
//   pb440_debug_token
//   privacy / pb503          display names: localName, the email scrub, the collision suffix.
//   t031_history             the film recorder: schema, one frame per tick, the end digest written
//                            once, the cap's byte accounting.
//   t031_prune               the prune's DELETION behaviour with in-range batches: three classes,
//                            the cap trigger, the newest-100 window, the budget and vacuum shape.
//                            This node grades the batch's DOOR (env parse + clamp), not the delete.
//   t031_films               the film readers and the framesFor window clamp (at most 200 rows).
//   pb591_film_handover      the handover's happy path: accept moves the header's TWO handles, the
//                            recorded bytes stay, another room's film is untouched. This node grades
//                            renameFilmSeats' OWN refusals, which pb591 never exercises.
//   pb484b / pb488 / pb490   seat sites, mission redaction, capital conceal on the film read path.
//   t034_leaderboard /       the rated/bot/profile tables, the era filter's BEHAVIOUR (an unknown
//   t034_stats               era is ignored), the privacy key whitelists, the empty state. This
//                            node grades the whitelist's COMPOSITION, which t034 does not.
//   pb894_scenario_options   the LAUNCH door's era list equals the server's era list. This node
//                            grades the LEADERBOARD door's list - the same drift class, other end.
//   lobby room lifecycle     pb224_satellite_room, pb335_both_seats, pb273_chat, pb324_mission_ack,
//                            pb309_switch_sides, pb400_quit_scan, pb315_pause_handshake, pb305,
//                            pb205/pb326/pb872 (slots) - the lobby's game doors are heavily pinned;
//                            this node adds nothing to them.
//
// Arms:
//   (p895-film-header-seats)  a full seat table renames both handles and moves no recorded byte;
//                            a partial seat table, an empty handle, a room with no film and a
//                            rename with nothing to rename are all refusals that leave the header.
//   (p895-prune-batch-door)   no env batch is the module's own default; a batch above the cap is
//                            capped; a fractional batch is floored; a batch that is not a batch is
//                            the default; the caller's own batch is clamped, not passed through;
//                            the env batch reaches the pass when the caller names none.
//   (p895-era-whitelist)      the served whitelist opens with the manual's scenarios, carries no
//                            era twice, appends a store era the list does not carry, and the era
//                            filter accepts exactly the served list (an unknown era is the
//                            overall table - t034 (c)'s rule, graded here as the whitelist's).
//   (p895-handle-door)        a handle the class allows is accepted, trimmed and keyed; an
//                            email-shaped handle is allowed; a handle the class refuses and a
//                            handle with stray punctuation are refused by the door's own
//                            sentences; a refused handle registers nobody; a short password is
//                            refused at the door; the accepted handle registers, and the same key
//                            registers no second time.
//
// The port's own rules, marked here so no leg has to guess them (no ledger row is minted - these
// are port-only surfaces with no exe counterpart, the same standing the existing account and
// leaderboard guards carry, none of which mints a row either):
//   * The handle class and its two refusal sentences are the port's own: the 1990 exe had no
//     account system, so no disassembly can grade them. The arm grades them as the port's rule.
//   * eraList's append path exists for a store that holds an era the list does not carry (a legacy
//     store; the open door clamps every era through eraOf). The arm grades the append as the
//     port's rule, not as a scenario the manual names.
//
// What breaks if this is removed: a partial seat table blanks a finished war's film header (the
// film list reads " v Bob" or "Ada v "), an operator's OPENCHQ_HISTORY_PRUNE_BATCH typo (99999,
// abc, 0) either deletes without bound or silently deletes nothing while the cap burns, the
// leaderboard's era dropdown drifts from the list the filter validates against (PB-894's own
// drift class at the other door), and "ada.." or "1ada" registers, so the board's keys drift from
// the display rule - and every one of those is a regression the cited legs cannot see, because
// they grade the happy path, the deletion, the filter's behaviour and the token, not these doors.
//
// Mutants that must red this file: web/test/mutants/pb895_accounts_history_mutants.py
//
// HEREMETIC ON PURPOSE, like pb894: the mutant battery runs this node through _only.mjs with an
// empty ctx, so the node reads no ctx. Every handle is the node's own (in-memory SQLite or a
// throwaway OPENCHQ_WEB_DATA directory for the module import); the expected values come from the
// product's own exports and tables, never typed here - except the module's own prune-batch default,
// which history.mjs does not export and which is cited by name (PRUNE_BATCH_DEFAULT, history.mjs).
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const name = "pb895_accounts_history_guard";

function fail(message) {
  throw new Error(message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": got " + a + ", wanted " + b);
}

function ok(label, value) {
  if (!value) fail(label);
}

// The users table register() writes to, spelled the way db.mjs spells it and t034 spells it: the
// arm passes an explicit handle, so the node never writes to the shared database - under the suite
// the shared database is the suite's own, and this node must not touch it.
function usersHandle() {
  const handle = new DatabaseSync(":memory:");
  handle.exec(`CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL,
    username_key TEXT UNIQUE NOT NULL,
    pass_salt TEXT NOT NULL,
    pass_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    is_test INTEGER NOT NULL DEFAULT 0
  )`);
  return handle;
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function run() {
  // clock_gate/pb894's pattern: the product's modules import a database at OPENCHQ_WEB_DATA, so the
  // node points it at a throwaway directory BEFORE the (possibly cached) imports. Under the suite
  // the modules are already loaded and the switch is inert; under _only.mjs it is fresh. Every
  // handle this node writes to is its own, so the shared database is never touched either way.
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb895-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { ensureHistorySchema, renameFilmSeats, pruneHistory, historyPruneBatch } =
      await import("../../server/history.mjs");
    const { eraList, rankedTable } = await import("../../server/ranking.mjs");
    const { ERAS, ensureResultsSchema } = await import("../../server/results.mjs");
    const { checkUsername, register } = await import("../../server/db.mjs");

    // --- AC1: the film header's rename refusals (pb591 grades the handover's happy path) ----------
    {
      const handle = new DatabaseSync(":memory:");
      ensureHistorySchema(handle);
      const blob = Buffer.from("pb895-start-state-bytes");
      handle.prepare(
        `INSERT INTO matches (id, era, mode, blue_user, red_user, started_at, ended_at, winner, rounds,
           schema, start_state, final_state, final_digest, stored_bytes)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 0, 1, ?, NULL, NULL, ?)`
      ).run("pb895-film", "1986", "bot", "OldBlue", "OldRed", "2026-12-01T00:00:00.000Z", blob, blob.length);
      const header = () => handle.prepare("SELECT blue_user, red_user, start_state FROM matches WHERE id = ?")
        .get("pb895-film");

      const renamed = renameFilmSeats("pb895-film", { blue: { username: "Ada" }, red: { username: "Bob" } }, handle);
      eq("(p895-film-header-seats) a full seat table renames both handles", renamed, 1);
      eq("(p895-film-header-seats) the rename moved the header to the room's seats",
        [header().blue_user, header().red_user], ["Ada", "Bob"]);
      eq("(p895-film-header-seats) the rename moves no recorded byte", digest(header().start_state), digest(blob));

      // The refusals: a partial table, an empty handle, a room with no film, nothing to rename.
      eq("(p895-film-header-seats) a partial seat table is not a rename",
        renameFilmSeats("pb895-film", { blue: { username: "Zoe" } }, handle), 0);
      eq("(p895-film-header-seats) a refused rename leaves the header as it was",
        [header().blue_user, header().red_user], ["Ada", "Bob"]);
      eq("(p895-film-header-seats) an empty handle is not a rename",
        renameFilmSeats("pb895-film", { blue: { username: "" }, red: { username: "Bob" } }, handle), 0);
      eq("(p895-film-header-seats) an empty-handle refusal leaves the header as it was",
        [header().blue_user, header().red_user], ["Ada", "Bob"]);
      eq("(p895-film-header-seats) a room that has no film is not renamed",
        renameFilmSeats("pb895-nobody", { blue: { username: "Ada" }, red: { username: "Bob" } }, handle), 0);
      eq("(p895-film-header-seats) a rename with nothing to rename does nothing",
        [renameFilmSeats("", { blue: { username: "Ada" }, red: { username: "Bob" } }, handle),
         renameFilmSeats("pb895-film", null, handle)], [0, 0]);
      eq("(p895-film-header-seats) every refusal left the header and the bytes alone",
        [header().blue_user, header().red_user, digest(header().start_state)], ["Ada", "Bob", digest(blob)]);
    }

    // --- AC2: the prune batch's door (t031_prune grades the deletion with in-range batches) -------
    {
      // history.mjs does not export its default; the arm cites it by name (PRUNE_BATCH_DEFAULT).
      const DEFAULT_BATCH = 50;
      eq("(p895-prune-batch-door) no env batch is the module's own default", historyPruneBatch({}), DEFAULT_BATCH);
      eq("(p895-prune-batch-door) a batch above the cap is capped at 500",
        historyPruneBatch({ OPENCHQ_HISTORY_PRUNE_BATCH: "99999" }), 500);
      eq("(p895-prune-batch-door) a fractional batch is floored",
        historyPruneBatch({ OPENCHQ_HISTORY_PRUNE_BATCH: "2.7" }), 2);
      for (const [value, why] of [["-5", "negative"], ["abc", "not a number"], ["0", "zero"], ["", "empty"]]) {
        eq("(p895-prune-batch-door) a batch that is " + why + " is the default",
          historyPruneBatch({ OPENCHQ_HISTORY_PRUNE_BATCH: value }), DEFAULT_BATCH);
      }

      // The caller's own batch goes through the same clamp; the pass reports the batch it used.
      // Sequential on purpose: each clamp is its own read of the pass's report, so the red names
      // the clamp that moved rather than crashing on a value the clamp would have removed.
      const fresh = new DatabaseSync(":memory:");
      const now = new Date("2026-12-01T00:00:00.000Z");
      eq("(p895-prune-batch-door) the caller's batch is clamped, not passed through",
        pruneHistory(fresh, { batch: 0, capBytes: 1, now }).batch, 1);
      eq("(p895-prune-batch-door) the caller's batch is clamped, not passed through (above the cap)",
        pruneHistory(fresh, { batch: 99999, capBytes: 1, now }).batch, 500);
      eq("(p895-prune-batch-door) the caller's batch is clamped, not passed through (fractional)",
        pruneHistory(fresh, { batch: 2.7, capBytes: 1, now }).batch, 2);
      eq("(p895-prune-batch-door) the env batch reaches the pass when the caller names none",
        pruneHistory(fresh, { capBytes: 1, now, env: { OPENCHQ_HISTORY_PRUNE_BATCH: "7" } }).batch, 7);
    }

    // --- AC3: the leaderboard's served era whitelist (t034 grades the filter's behaviour) ---------
    {
      const bare = new DatabaseSync(":memory:");
      eq("(p895-era-whitelist) the served whitelist opens with the manual's scenarios", eraList(bare), [...ERAS]);

      const store = new DatabaseSync(":memory:");
      ensureResultsSchema(store);
      // t034's store() shape: the rated table JOINs users, so the store carries the users table.
      store.exec(`CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        username_key TEXT UNIQUE NOT NULL,
        pass_salt TEXT NOT NULL DEFAULT '',
        pass_hash TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT '',
        is_test INTEGER NOT NULL DEFAULT 0
      )`);
      store.prepare(
        `INSERT INTO match_results (match_id, user_key, username, side, era, opponent, outcome, rounds, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("pb895-m1", "ada", "Ada", "blue", "1942", "bot", "win", 10, "2026-12-01T00:00:00.000Z");
      store.prepare(
        `INSERT INTO match_results (match_id, user_key, username, side, era, opponent, outcome, rounds, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run("pb895-m2", "bob", "Bob", "red", "2099", "bot", "loss", 5, "2026-12-02T00:00:00.000Z");
      eq("(p895-era-whitelist) a store era the list already carries is not offered twice",
        eraList(store).filter((era) => era === "1942").length, 1);
      eq("(p895-era-whitelist) a store era the list does not carry is appended, not dropped",
        eraList(store), [...ERAS, "2099"]);

      // The filter validates against exactly the served list: the appended era is accepted, an era
      // nobody has played is the overall table (t034 (c)'s rule, as the whitelist's consequence).
      eq("(p895-era-whitelist) the filter accepts exactly the served whitelist",
        rankedTable({ era: "2099" }, store).era, "2099");
      eq("(p895-era-whitelist) an era nobody has played is the overall table",
        rankedTable({ era: "1957" }, store).era, null);
    }

    // --- AC4: the register door's handle class (pb422 grades the token and the taken name) --------
    {
      const CLASS_NOTE = "Use 3 to 40 letters, numbers, dots, dashes, @ or _, starting with a letter.";
      const STRAY_NOTE = "That handle has a stray dot, dash or @ at the wrong place.";

      eq("(p895-handle-door) a handle the class allows is accepted, trimmed and keyed",
        checkUsername("  Ada.Love-86  "), { name: "Ada.Love-86", key: "ada.love-86" });
      eq("(p895-handle-door) an email-shaped handle is allowed the class allows",
        checkUsername("shane@example.com").name, "shane@example.com");
      for (const [value, why] of [["ab", "too short"], ["1ada", "not starting with a letter"], ["Ada!", "a character the class does not carry"]]) {
        eq("(p895-handle-door) a handle " + why + " is refused by the door's own sentence",
          checkUsername(value), { error: CLASS_NOTE });
      }
      for (const [value, why] of [["ada..", "a double dot"], ["ada.", "trailing punctuation"], ["ada@.", "an @ at the wrong place"]]) {
        eq("(p895-handle-door) a handle with " + why + " is refused by the door's own sentence",
          checkUsername(value), { error: STRAY_NOTE });
      }

      const users = usersHandle();
      eq("(p895-handle-door) a refused handle registers nobody",
        [register("ada..", "password123", {}, users).error,
         register("1ada", "password123", {}, users).error,
         users.prepare("SELECT COUNT(*) AS n FROM users").get().n], [STRAY_NOTE, CLASS_NOTE, 0]);
      eq("(p895-handle-door) a short password is refused at the door",
        register("Ada", "short", {}, users).error, "Use at least 8 characters.");
      const made = register("Ada", "password123", {}, users);
      ok("(p895-handle-door) the accepted handle registers", made && made.user && made.user.username === "Ada");
      eq("(p895-handle-door) the same key registers no second time",
        register("ada", "password123", {}, users).error, "That name is taken.");
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }

  console.log(
    "pb895_accounts_history_guard: the film header's rename refuses a partial table, an empty handle, " +
    "a room with no film and nothing to rename; the prune batch's env door and the caller's batch " +
    "both clamp to [1, 500] with the module's own default; the leaderboard's served era whitelist " +
    "opens with the manual's scenarios, dedupes and appends what the store holds, and the filter " +
    "accepts exactly it; the register door's handle class refuses what it will not seat, by its " +
    "own two sentences"
  );
}