// PB-984 node: the film re-arm decision on the RESTORE path - the door between "keep filming a war
// that was interrupted" and "repaint round 0 with a mid-match state". The card's domains 3+4
// (match history persistence, fog-off War Films replay/snapshot integrity) meet at this one call:
// every boot, lobby.mjs:478 hands each stored room back to history.armRestoredFilm, and the room
// it hands back carries the PERSISTED mid-match state from the store.
//
// THE RULE (the code's own words, quoted so the pin grades them as written):
//   history.mjs armRestoredFilm: "The header row IS the film: set the flag and leave the row
//   untouched. `startFilm` upserts, and its ON CONFLICT rewrites `start_state` - re-opening here
//   would repaint round 0 with a mid-match state, which is worse than the gap."
//   lobby.mjs:474-477 (T-031, frodo 9117 §5): "a room that comes back from the store must keep
//   filming, or the film stops at the deploy and `finishFilm` never runs, so the war never appears
//   in the player's films. This re-arms the recorder ONLY when its header row already exists -
//   see armRestoredFilm: re-opening would rewrite round 0's paint."
//   INVARIANT (frodo #19445 NIT, stated so a future reorder reads the header, not the mutant
//   row): armRestoredFilm must touch the store through filmExists FIRST. That ordering is the
//   only thing between "fails closed" - a store that cannot answer is refused before anything
//   can repair it - and "silently repairs and arms": skip the door and startFilm's
//   ensureHistorySchema rebuilds the schema on a store that should have refused and opens the
//   film anyway. The battery's M-1 row measures exactly that cost. Do not reorder the door
//   behind the first store touch.
// So the decision tree is: an OVER match CLOSES its stranded header (PB-248 §4 iv) and is never
// re-armed; a LIVE match with a header keeps the row byte-for-byte and only sets the flag; a LIVE
// match with no header opens one AT THIS ROUND ("the stored start state says which round the film
// begins at instead of claiming round 0"); and a store that cannot answer fails CLOSED (no film
// flag, no throw) - the same fail-closed shape pb748 grades for the fork's schema cutoff.
//
// WHY THIS IS THE DARK SEAM (PB-984 AC1 census, base 25b6e1f9, 2026-12-26):
//   t031_lifecycle exercises the filmExists branch (its restore-live arm) but builds "back" as a
//   FRESH makeRoom - an identical round-0 object - and asserts only the return value, the flag and
//   ended_at. A door-gone startFilm repaint would rewrite start_state with a DIFFERENT (mid-match)
//   pack; t031_lifecycle's fixture cannot see that because its "restored" room never moved, and it
//   never reads start_state. t031_seams drives the ENDINGS (resign/winter/capture) through the real
//   lobby but not this door. No battery under web/test/mutants anchors the filmExists line, the
//   over branch, the error path or the no-row branch of armRestoredFilm. The sibling scan (house
//   rule #19219 item 3) over every unmerged pb9xx branch on both remotes found armRestoredFilm only
//   in the INHERITED t031 files - no sibling pins this door.
//
// CITED NOT RE-ARMED (already pinned, measured at cut time): the over branch's close-not-rearm
//   return value and the stranded-header digest are t031_lifecycle:195-198; the leaderboard row a
//   restored war owes is t031_leaderboard (T-031 step 4); filmFor's ownership/live/forbidden doors
//   are t031_films:74-80; the framesFor window clamp is t031_films:102-105; the fog-off projection
//   and the mission-event redaction are pb488/pb898/pb490/pb484b (PM 12237 §2 / T-035); the
//   closeFilm non-over, row-missing, already and pending-events doors are t031_lifecycle; the
//   appendFrame event-preservation branch is t031_lifecycle's capitals arm ("the tick's own events
//   survive the close"); packMatch is pb741 (+ PB-486 seed, PB-248 over fields, PB-734 whitelist);
//   the fork family is pb753/pb748/pb305; renameFilmSeats is pb591/pb895; the account/session
//   domain is pb917/pb422/pb895/pb339/account_ops; the rating domain is the t034 family
//   (t034_rating/t034_finish/t034_stats/t034_leaderboard/t034_absence).
//
// STANDING: port-only, the way pb895/pb917 state it - the 1990 exe had no film store, so no
//   disassembly can grade these rules; they are the port's own persistence contract (the card's
//   "T-034 / port contract"), graded as the port's rule. Manual p.36 (SAVING GAMES, verified
//   per-page) is the closest original analogue - the save file was the 1990 machine's memory of a
//   war, exactly the job this store does for the port. No ledger mark of either kind is added, so
//   pb743 needs no split. docs/re/RE_E4.md is the T-035 decode this domain's fog-off rule leans on.
//
// Arms (all through the real armRestoredFilm on hand-built fixtures in the t031_lifecycle shape -
// openMatch("1942") on matchSites("1942"), a throwaway sqlite handle, no lobby, no tick, no
// server; the seed is pinned so every fixture is byte-reproducible on every host):
//   (s984-restore-live-keeps-row)        live room restored OVER its own header, the match
//                                        advanced to round 4 -> flag set, header stays open, and
//                                        start_state/stored_bytes/frames byte-identical: the row
//                                        was left untouched, not repainted
//   (s984-restore-no-header-opens-at-round) live room with NO header -> a header is opened AT THE
//                                        CURRENT ROUND (start.round == 4, not a claimed round 0)
//   (s984-restore-over-closes-not-rearms) over match -> not re-armed (flag false, return false),
//                                        the stranded header CLOSED (ended_at + final_digest), and
//                                        its start_state untouched
//   (s984-restore-error-fails-closed)    a store that cannot answer (no schema) -> no throw, no
//                                        film flag: the re-arm fails closed like the fork's cutoff
//   (s984-restore-control)               the whole lifecycle across a restore: start at round 0,
//                                        record rounds 1 and 4, restore mid-match, keep recording
//                                        round 5, close - three frames, the last hashing to the
//                                        recorded digest, round 0's paint unmoved end to end
//
// What breaks if this node is removed: every boot repaints each live room's round-0 start_state
// with the mid-match pack - the replay's first frame and Film-to-Game at round 0 (pb305) would
// show a war that began mid-war, and the fork would open a state the film never opened with,
// while the digest chain still "passes" because it never reads start_state. The failure is silent
// and total: one restart, every film's round 0 wrong.

import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb984_film_restore_doors";

export async function run() {
  const history = await import("../../server/history.mjs");
  const { openMatch } = await import("../../server/match.mjs");
  const { matchSites } = await import("../../server/board.mjs");

  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb984-"));
  const handle = new DatabaseSync(path.join(dir, "openchq.sqlite"));
  handle.exec("PRAGMA journal_mode = WAL");
  history.ensureHistorySchema(handle);

  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // The t031_lifecycle fixture shape, seed-pinned (PB-486: options.seed is how a test pins the
  // capital/air/nuke streams) so every pack below is byte-reproducible on every host.
  const makeRoom = (id) => ({
    id,
    seats: { blue: { username: "ada", kind: "human" }, red: { username: "grace", kind: "human" } },
    match: openMatch("1942", matchSites("1942"), { seed: 984 }),
  });

  const row = (id) => handle
    .prepare("SELECT start_state, stored_bytes, ended_at, final_digest, rounds FROM matches WHERE id = ?")
    .get(String(id));
  const frames = (id) => history.framesOf(id, handle);
  const sameBytes = (a, b) => Buffer.from(a).equals(Buffer.from(b));

  // The match as the store hands it back: four rounds deep, a piece moved and hurt, a site taken,
  // the clock run. packMatch carries every one of these, so a repaint is never byte-identical.
  const advance = (match) => {
    match.round = 4;
    match.clock = 30;
    if (match.pieces && match.pieces.length) {
      match.pieces[0].x += 5;
      match.pieces[0].strength = 80;
    }
    if (match.sites && match.sites.length) match.sites[0].owner = "blue";
  };

  // ---- A. the filmExists door: a live room restored over its own header keeps the row ----------
  {
    const live = makeRoom("s984-keep");
    live.match.round = 0;
    want(history.startFilm(live, handle) !== null, "s984-restore-live-keeps-row",
      "the opening film must start");
    const before = row("s984-keep");
    advance(live.match);
    history.appendFrame(live, [{ type: "income", amount: 3, round: 4 }], handle);
    // The restored room is a SEPARATE object carrying the persisted mid-match state - the shape
    // lobby.mjs:478 actually receives from the store. t031_lifecycle's fresh-identical-room
    // fixture cannot grade what this arm grades.
    const restored = { id: "s984-keep", seats: live.seats, match: structuredClone(live.match) };
    const armed = history.armRestoredFilm(restored, handle);
    want(armed === true, "s984-restore-live-keeps-row",
      "a live room with a header must re-arm, got: " + String(armed));
    want(restored.film === true, "s984-restore-live-keeps-row",
      "the film flag must be set on the restored room");
    const after = row("s984-keep");
    want(sameBytes(after.start_state, before.start_state), "s984-restore-live-keeps-row",
      "re-arming must not rewrite round 0's start_state with the mid-match pack - the door's "
      + "named hazard: 're-opening here would repaint round 0 with a mid-match state'");
    want(after.stored_bytes === before.stored_bytes, "s984-restore-live-keeps-row",
      "re-arming must not rewrite stored_bytes: " + before.stored_bytes + " -> " + after.stored_bytes);
    want(after.ended_at === null, "s984-restore-live-keeps-row",
      "the live header must stay open");
    const fr = frames("s984-keep");
    want(fr.length === 1, "s984-restore-live-keeps-row",
      "re-arming must not touch the frames, got " + fr.length);
    want(fr.length === 1 && fr[0].frame.events.length === 1, "s984-restore-live-keeps-row",
      "the recorded frame's events must survive the restore");
  }

  // ---- B. the no-row branch: a live room with no header opens its film AT THIS ROUND ------------
  {
    const mid = makeRoom("s984-norow");
    advance(mid.match);
    const armed = history.armRestoredFilm(mid, handle);
    want(armed === true, "s984-restore-no-header-opens-at-round",
      "a live room with no header must open one, got: " + String(armed));
    want(mid.film === true, "s984-restore-no-header-opens-at-round",
      "the film flag must be set");
    const meta = history.filmMeta("s984-norow", handle);
    want(meta !== null, "s984-restore-no-header-opens-at-round",
      "the header must exist after the re-arm");
    if (meta) {
      want(meta.start && meta.start.round === 4, "s984-restore-no-header-opens-at-round",
        "the stored start state must say the film begins at round 4, not claim round 0, got: "
        + (meta.start && meta.start.round));
      want(meta.ended_at === null, "s984-restore-no-header-opens-at-round",
        "the fresh header must stay open");
    }
  }

  // ---- C. the over branch: a restored finished war CLOSES, never re-arms ------------------------
  {
    const war = makeRoom("s984-over");
    war.match.round = 4;
    want(history.startFilm(war, handle) !== null, "s984-restore-over-closes-not-rearms",
      "the war's film must start");
    const before = row("s984-over");
    war.match.over = true;
    war.match.winner = "blue";
    war.match.winReason = { kind: "capitals", side: "blue", siteId: 3, round: 4 };
    const restored = { id: "s984-over", seats: war.seats, match: structuredClone(war.match) };
    const armed = history.armRestoredFilm(restored, handle);
    want(armed === false, "s984-restore-over-closes-not-rearms",
      "an over match must not be re-armed, got: " + String(armed));
    want(restored.film === false, "s984-restore-over-closes-not-rearms",
      "the film flag must stay false on a finished war");
    const after = row("s984-over");
    want(after.ended_at !== null && after.final_digest !== null, "s984-restore-over-closes-not-rearms",
      "the stranded header must be CLOSED on restore (PB-248 §4 iv), got ended_at="
      + (after && after.ended_at) + " final_digest=" + (after && after.final_digest));
    want(sameBytes(after.start_state, before.start_state), "s984-restore-over-closes-not-rearms",
      "closing a stranded header must not rewrite its start_state");
  }

  // ---- D. the error path: a store that cannot answer fails CLOSED -------------------------------
  {
    const bareDir = mkdtempSync(path.join(tmpdir(), "openchq-pb984-bare-"));
    const bare = new DatabaseSync(path.join(bareDir, "openchq.sqlite")); // no schema at all
    const orphan = makeRoom("s984-orphan");
    let threw = null;
    let armed = null;
    try {
      armed = history.armRestoredFilm(orphan, bare);
    } catch (err) {
      threw = err;
    }
    bare.close();
    want(threw === null, "s984-restore-error-fails-closed",
      "the re-arm error path must not throw at the caller: " + (threw && threw.message));
    want(armed === false, "s984-restore-error-fails-closed",
      "a room whose film cannot be read must not report re-armed, got: " + String(armed));
    want(orphan.film === false, "s984-restore-error-fails-closed",
      "the film flag must fail closed, not claim a film the store cannot answer for");
  }

  // ---- E. control: the whole lifecycle across a restore ------------------------------------------
  {
    const room = makeRoom("s984-control");
    room.match.round = 0;
    want(history.startFilm(room, handle) !== null, "s984-restore-control",
      "the film must start");
    const before = row("s984-control");
    room.match.round = 1;
    history.appendFrame(room, [{ type: "income", amount: 3, round: 1 }], handle);
    advance(room.match); // round 4, piece moved, site taken, clock run
    history.appendFrame(room, [{ type: "move", side: "blue", round: 4 }], handle);
    const restored = { id: "s984-control", seats: room.seats, match: structuredClone(room.match) };
    want(history.armRestoredFilm(restored, handle) === true, "s984-restore-control",
      "the restore must re-arm the re-armed-flag room");
    const midRow = row("s984-control");
    want(sameBytes(midRow.start_state, before.start_state), "s984-restore-control",
      "round 0's paint must survive the restore untouched");
    restored.match.round = 5;
    history.appendFrame(restored, [{ type: "attack", side: "blue", round: 5 }], handle);
    restored.match.over = true;
    restored.match.winner = "blue";
    restored.match.winReason = { kind: "capitals", side: "blue", siteId: 3, round: 5 };
    const closed = history.closeFilm(restored, [], handle);
    want(closed && !closed.already, "s984-restore-control",
      "the re-armed film must still close: " + JSON.stringify(closed));
    const finalRow = row("s984-control");
    const fr = frames("s984-control");
    want(fr.length === 3, "s984-restore-control",
      "the film must carry rounds 1, 4 and 5, got " + fr.length);
    const last = fr.length ? fr[fr.length - 1].frame : null;
    want(last && last.state, "s984-restore-control",
      "the last frame must carry the closing state");
    if (last && last.state && finalRow) {
      want(history.digestOf(last.state) === finalRow.final_digest, "s984-restore-control",
        "the last frame must hash to the recorded digest (T-031 AC1)");
    }
    want(finalRow && finalRow.ended_at !== null && Number(finalRow.rounds) === 5,
      "s984-restore-control",
      "the header must close at round 5, got: " + (finalRow && finalRow.rounds));
    want(finalRow && sameBytes(finalRow.start_state, before.start_state), "s984-restore-control",
      "the whole lifecycle must not move round 0's start_state");
  }

  handle.close();

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb984 ok: the restore path re-arms a live film over its own header without moving a "
    + "byte of the row, opens a header-less room's film at the round it was interrupted on, closes "
    + "a finished war's stranded header instead of re-arming it, fails closed when the store cannot "
    + "answer, and the full lifecycle across a restore still closes on its digest");
}