// PB-986 node: the room store's RESTORE door - loadRooms' decision about what a restarted
// process may bring back running. The card's domains (save/load round-trip, room lifecycle,
// persisted-state integrity) meet at this one function: every boot, the lobby hands the store's
// rows back through loadRooms, and the door decides which rooms come back RUNNING, which come
// back held, which keep their note, which keep their grace windows, and what a row too corrupt
// to read is allowed to become.
//
// THE RULE (the code's own words, quoted so the pin grades them as written):
//   rooms.mjs loadRooms: "A room always comes back paused. Nothing may keep a clock running
//   across a restart: the server owns the clock, and a fresh process must not resume rounds
//   nobody asked for. The one exception is a room that was marked to resume when the process
//   drained for a deploy: that stop was ours, not the player's, so the match comes back running
//   with the clock it had."
//   The exception is a fail-closed triple conjunction - `state.resume === true &&
//   row.clock === "running" && Boolean(state.seats)` - and every leg of it is load-bearing:
//   the MARKER leg (the drain's mark is the only witness that the stop was the server's), the
//   CLOCK leg (a row the player stopped cold stays stopped even if a marker is stale), and the
//   SEATS leg (a row with no seats field cannot be a two-seat war coming back). On the resume
//   path the deploy's own disconnect is DROPPED with it - "those windows are ours and are
//   dropped, or a slow deploy would score a war nobody abandoned" (T-034 step 3) - the note is
//   replaced ("Resumed after a deploy."), the room comes back UNHELD, and the marker is SPENT
//   (the returned room carries resume:false, so a re-save writes the row without it and the
//   NEXT restart brings the room back held). A row too corrupt to parse becomes a husk - match
//   null, seats {}, held - and never takes the table down with it. A hand-edited speed is
//   clamped to [0,6]; a row written before T-004 carries no speed and plays at 1.
//
// WHY THIS IS THE DARK SEAM (PB-986 AC1 census, base 25b6e1f9, 2026-12-26):
//   - "Resumed after a deploy." appears NOWHERE under web/test (measured: grep -rn returns only
//     the product line). The deploy-note door is dark.
//   - The resuming conjunction is never graded negatively: pb809_idle_hold arm (b) and
//     t031_history use the POSITIVE triple (resume=true + clock=running + seats present) as a
//     FIXTURE for the idle-hold and film legs; neither asserts what a resume+held row, a
//     seats-null row, or a marker-less running row comes back as. The marker-spending half
//     (load -> re-save -> row without the marker) is asserted nowhere.
//   - The grace DISCARD on the resume path is ungraded: t034_absence arm (c) grades the
//     non-resuming SURVIVAL side ("the stored window did not survive a reload" is the other
//     door's shape - it asserts survival with original deadlines). pb809(b)'s "no grace
//     window" is fixture shape (the drain's onclose returns early), not the discard door.
//   - The corrupt ROOM-row husk is ungraded: pb942 (unmerged, 7583ba0) grades the SAVES table's
//     corruption door ("That saved war cannot be read." - a refusal); the rooms table's husk
//     (a room comes back, emptied, and the table survives) is a different store and a different
//     behavior, asserted nowhere.
//   - The restore-side speed clamp is ungraded: pb129/pb164/pb315/pb507/pb935/pb935-grade the
//     speed DOORS (steps, holds, pause handshake, measured speed), not the [0,6] clamp a
//     hand-edited row meets on restore.
//   - The holdRoom leg of the resume path ("resuming ? false") is ungraded: pb809 grades the
//     idle hold that FOLLOWS a restored room; nothing grades that a drained room comes back
//     unheld even when its row says roomHold.
//   Sibling scan (house rule #19219 item 3) over every unmerged pb9xx branch on both remotes:
//     pb950 (f4269a4) owns the takeover stale-close (4001/replaced + the onclose guard);
//     pb942/pb946/pb957 own the slot-table doors (payload integrity, malformed-match refusal,
//     rejection ladder); pb970 (5a6d664) owns the resume-CLAIM lifecycle (cancel/expiry/
//     disconnect/replaces-prior on /api/slots). None of them touches loadRooms' restore
//     decision; this door is dark on both remotes.
//
// CITED NOT RE-ARMED (already pinned, measured at cut time): the idle hold that follows a
//   restored room is pb809_idle_hold; seat holds surviving a drop/rejoin and "the clock is held
//   by the seat, not the sender" are pb134_clock_seat; the grace window lifecycle (armed/
//   cleared/expired + non-resuming reload survival with original deadlines) is t034_absence;
//   save-slot round-trip fidelity (slot -> resume room, the resumeSlotOp path) is
//   pb205_save_slots/pb872_save_resume/pb915_save_resume_meters; SIGKILL durability of room
//   rows (flush/WAL) is pb716_crash_reload; the held-room write throttle is pb810_save_throttle;
//   site membership across save/reload is pb124; the seeded-once ownership marker is pb381;
//   retired-resource removal on load is pb582_steel_removed; the load-time match-shape doors
//   (capital seed/set, worldgen cells, leveled sites, capital subtype) are
//   pb486/pb753/pb502/pb546/pb710; the speed doors are pb129/pb164/pb315/pb507/pb935; the film
//   legs that consume restored rooms are t031_history/t031_lifecycle/pb898/pb984; the account/
//   session domain is pb917/pb931/pb339.
//
// STANDING: port-only, the way pb950/pb895/pb917 state it - the 1990 exe is hot-seat
//   file-transfer with no process restart and no deploy drain, so no disassembly can grade
//   these rules; they are the port's own room-store contract, graded as the port's rule.
//   Manual p.16 "Resume a Saved War: This restarts a saved war. The game will begin using the
//   same parameters under which it was saved" (verified in the layout text, Main Options
//   column) and p.36-37 SAVING GAMES ("both players must save the game", the house-verified
//   literals pb205/pb872/PB-984 cite) are the closest original analogue - the save file was
//   the 1990 machine's memory of a war, and this door decides what comes back of it. No
//   ledger mark of either kind is added, so pb743 needs no split. docs/re/SAVE_FORMAT.md is
//   NOT in docs/re/ at this SHA (pb915/pb942 documented the same absence); the door grounds
//   on rooms.mjs's own header contract and the Manual literals above.
//
// MEASURED DISCLOSURES (probe, 2026-12-26, this worktree):
//   - `Boolean(state.seats)` is a FIELD-SHAPE check, not a membership check: seats:{} is
//     truthy in JS, so an empty-object seats field still resumes. The drain never writes a
//     seatless resume row, so the reachable negative doors are seats:null and seats-missing -
//     those are what arm 4 grades. The seats:{} shape is disclosed here, not pinned as an arm
//     (pinning it would freeze dead-shape behavior a future product tightening would rightly
//     move; the reachable doors are pinned, the quirk is recorded).
//   - Assertions are seed-independent: no arm hashes match bytes (capitalSeed is random per
//     openMatch), so every fixture is reproducible on every host without pinning a seed.
//   - Arm 1 also asserts holdRoom===false, which no mutant reddens alone (the fixture's
//     roomHold=false makes the mutant's expression agree); the holdRoom door itself gets its
//     own arm (7) and mutant (M-9) with a roomHold=true fixture. The arm-1 assertion is
//     clean-control shape pinning, disclosed as such.
//
// Arms (all through the real loadRooms/saveRoom on fixtures in the pb809/pb970 shape - a
// throwaway OPENCHQ_WEB_DATA directory set BEFORE the server modules import, openMatch on
// matchSites, planted rows for the hand-edited/old-build genre, no lobby, no tick, no server):
//   (s986-resume-restore-runs)        drain shape through the real writer (saveRoom, resume=
//                                     true, running, seats) -> comes back RUNNING, match
//                                     running, note "Resumed after a deploy.", unheld
//   (s986-resume-spend)               the marker is spent: the restored room carries resume=
//                                     false, and a re-save writes the row WITHOUT the marker
//   (s986-resume-clock-door)          resume=true + clock=HELD + seats -> comes back HELD,
//                                     match held, the row's own note kept, room-held
//   (s986-resume-seats-door)          resume=true + running + seats:null / seats missing ->
//                                     comes back HELD (the shape leg of the conjunction)
//   (s986-resume-marker-door)         no marker (absent / false) + running + seats -> HELD:
//                                     the drain's mark is the only witness
//   (s986-resume-drops-grace)         a resuming room's grace windows are DROPPED; a plain
//                                     room's windows survive with their ORIGINAL deadlines
//   (s986-resume-unheld)              a drained room whose row says roomHold comes back
//                                     UNHELD (the deploy's stop is the server's, not the room's)
//   (s986-corrupt-row-husk)           a row whose state will not parse becomes a husk (match
//                                     null, seats {}, held), no throw, and a good sibling row
//                                     in the same load comes back intact
//   (s986-speed-clamp)                hand-edited speeds clamp on restore: 99 -> 6, -2 -> 0,
//                                     "3" -> 1, missing -> 1 (pre-T-004), 3 -> 3
//
// What breaks if this node is removed: a restarted process resurrects stopped, seatless, or
// marker-less rooms as running wars - clocks tick on rooms nobody asked for; the unspent marker
// re-resumes the same war at every restart while the deploy's own disconnect keeps arming a
// forfeit window that would score a war nobody abandoned; one corrupt row takes the whole room
// table down at boot; a hand-edited speed runs the clock unclamped. The failure is silent and
// total: one restart, every room's state wrong.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb986_room_restore_doors";

export async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb986-"));
  // db.mjs pins OPENCHQ_WEB_DATA at import time, so the throwaway directory must exist first.
  process.env.OPENCHQ_WEB_DATA = dir;
  const { db } = await import("../../server/db.mjs");
  const { loadRooms, saveRoom, packMatch } = await import("../../server/rooms.mjs");
  const { openMatch } = await import("../../server/match.mjs");
  const { matchSites } = await import("../../server/board.mjs");

  const failed = [];
  const want = (cond, msg) => { if (!cond) throw new Error(msg); };
  const arm = (token, fn) => {
    try { fn(); } catch (e) {
      failed.push("(" + token + ") " + String((e && e.message) || e).slice(0, 200));
    }
  };

  // Fixture ground (must-grade: the mutants below never touch these).
  const baseMatch = openMatch("1986", matchSites("1986"));
  want(baseMatch && baseMatch.era === "1986", "openMatch fixture failed");
  const packed = packMatch(baseMatch);
  const seats = { blue: { username: "alice", kind: "human" }, red: { username: "bob", kind: "human" } };
  const ins = db.prepare(
    "INSERT INTO rooms (id, mode, era, clock, note, state, created_at, saved_at) VALUES (?,?,?,?,?,?,?,?)");
  const del = db.prepare("DELETE FROM rooms WHERE id=?");
  const nowIso = () => new Date().toISOString();
  const stateObj = (extra) => ({
    seats, match: packed, resume: false, speed: 1,
    holds: { blue: false, red: false }, roomHold: false, ...extra,
  });
  const plant = (id, clock, note, state) =>
    ins.run(id, "two", "1986", clock, note, JSON.stringify(state), nowIso(), nowIso());
  const roomOf = (id) => loadRooms().find((r) => r.id === id);
  // The drain's own write shape, through the real writer: a running room the drain marked.
  // (saveRoom reads the ROOM object's `holdRoom`; the row's state field is `roomHold`.)
  const drainRoom = (id) => ({
    id, mode: "two", era: "1986", clock: "running", note: "left at the dock",
    seats, match: baseMatch, resume: true, speed: 3,
    holds: { blue: false, red: false }, holdRoom: false, grace: {},
  });

  try {
    // 1. The positive door, through saveRoom (the product's own writer): the drain's mark is
    //    honored - running clock, running match, the deploy note, and NOT room-held.
    arm("s986-resume-restore-runs", () => {
      try {
        saveRoom(drainRoom("a1"));
        const room = roomOf("a1");
        want(room, "room missing after save+load");
        want(room.clock === "running", "clock=" + room.clock);
        want(room.match && room.match.clock === "running",
          "match.clock=" + (room.match && room.match.clock));
        want(room.note === "Resumed after a deploy.", "note=" + JSON.stringify(room.note));
        want(room.holdRoom === false, "holdRoom=" + room.holdRoom);
      } finally { del.run("a1"); }
    });

    // 2. The marker is spent ON LOAD: the restored room carries resume:false, and a re-save
    //    writes the row without the marker - the next restart's heldness (arm 5) is the row's.
    arm("s986-resume-spend", () => {
      try {
        saveRoom(drainRoom("a2"));
        const first = roomOf("a2");
        want(first && first.resume === false, "first.resume=" + (first && first.resume));
        want(first && first.clock === "running", "first.clock=" + (first && first.clock));
        saveRoom({ ...first, id: "a2" });
        const row = db.prepare("SELECT state FROM rooms WHERE id=?").get("a2");
        want(row, "row gone after re-save");
        want(JSON.parse(row.state).resume === false,
          "row resume=" + JSON.parse(row.state).resume);
      } finally { del.run("a2"); }
    });

    // 3. The clock leg: a row the player stopped cold stays stopped even with a stale marker.
    arm("s986-resume-clock-door", () => {
      try {
        plant("a3", "held", "stopped cold", stateObj({ resume: true }));
        const room = roomOf("a3");
        want(room && room.clock === "held", "clock=" + (room && room.clock));
        want(room && room.match && room.match.clock === "held",
          "match.clock=" + (room && room.match && room.match.clock));
        want(room && room.note === "stopped cold", "note=" + JSON.stringify(room && room.note));
        want(room && room.holdRoom === true, "holdRoom=" + (room && room.holdRoom));
      } finally { del.run("a3"); }
    });

    // 4. The seats leg: no seats field, no resuming war (null and missing; seats:{} is the
    //    disclosed truthy shape, not an arm).
    arm("s986-resume-seats-door", () => {
      try {
        const nullSeats = stateObj({ resume: true });
        nullSeats.seats = null;
        plant("a4a", "running", "", nullSeats);
        const missing = stateObj({ resume: true });
        delete missing.seats;
        plant("a4b", "running", "", missing);
        const ra = roomOf("a4a");
        const rb = roomOf("a4b");
        want(ra && ra.clock === "held", "seats:null clock=" + (ra && ra.clock));
        want(ra && ra.match && ra.match.clock === "held",
          "seats:null match.clock=" + (ra && ra.match && ra.match.clock));
        want(rb && rb.clock === "held", "seats missing clock=" + (rb && rb.clock));
      } finally { del.run("a4a"); del.run("a4b"); }
    });

    // 5. The marker leg: the drain's mark is the ONLY witness. Absent or spent, a running row
    //    comes back held - this is also what arm 2's spent row becomes at the next restart.
    arm("s986-resume-marker-door", () => {
      try {
        plant("a5a", "running", "", stateObj({}));                    // no marker at all
        plant("a5b", "running", "", stateObj({ resume: false }));     // marker spent
        const ra = roomOf("a5a");
        const rb = roomOf("a5b");
        want(ra && ra.clock === "held", "no-marker clock=" + (ra && ra.clock));
        want(ra && ra.match && ra.match.clock === "held",
          "no-marker match.clock=" + (ra && ra.match && ra.match.clock));
        want(rb && rb.clock === "held", "spent clock=" + (rb && rb.clock));
      } finally { del.run("a5a"); del.run("a5b"); }
    });

    // 6. T-034 step 3 on the resume path: the deploy's own windows are DROPPED ("a slow deploy
    //    would score a war nobody abandoned"); a plain room's windows survive with their
    //    ORIGINAL deadlines (the survival side is t034_absence (c)'s door, kept here as the
    //    contrast that makes the discard conditional).
    arm("s986-resume-drops-grace", () => {
      try {
        const deadline = Date.now() + 120000;
        plant("a6a", "running", "", stateObj({ resume: true, grace: { red: deadline } }));
        plant("a6b", "held", "", stateObj({ grace: { blue: deadline } }));
        const ra = roomOf("a6a");
        const rb = roomOf("a6b");
        want(ra && ra.grace && Object.keys(ra.grace).length === 0,
          "resuming grace=" + JSON.stringify(ra && ra.grace));
        want(rb && rb.grace && rb.grace.blue === deadline,
          "plain grace=" + JSON.stringify(rb && rb.grace));
      } finally { del.run("a6a"); del.run("a6b"); }
    });

    // 7. The holdRoom leg: a drained room comes back UNHELD even when its row says roomHold -
    //    the stop was the server's, and the room's own hold must not survive the deploy.
    //    (The room object's field is `holdRoom`; saveRoom writes it to the row's `roomHold`.)
    arm("s986-resume-unheld", () => {
      try {
        const room = drainRoom("a7");
        room.holdRoom = true; // the row will say the room was held when the drain marked it
        saveRoom(room);
        const back = roomOf("a7");
        want(back && back.clock === "running", "clock=" + (back && back.clock));
        want(back && back.holdRoom === false, "holdRoom=" + (back && back.holdRoom));
      } finally { del.run("a7"); }
    });

    // 8. The husk door: a row too corrupt to parse becomes an empty held room and NEVER takes
    //    the table down. The corrupt row is deleted even when the load throws (M-7 isolation:
    //    every later arm loads a clean table).
    arm("s986-corrupt-row-husk", () => {
      try {
        plant("a8bad", "running", "", { seats: {} });
        db.prepare("UPDATE rooms SET state=? WHERE id=?").run('{"seats":{truncated', "a8bad");
        plant("a8good", "running", "", stateObj({ resume: true }));
        const all = loadRooms();
        const bad = all.find((r) => r.id === "a8bad");
        const good = all.find((r) => r.id === "a8good");
        want(bad, "husk row missing");
        want(bad.match === null, "husk match=" + bad.match);
        want(bad.seats && Object.keys(bad.seats).length === 0,
          "husk seats=" + JSON.stringify(bad.seats));
        want(bad.clock === "held", "husk clock=" + bad.clock);
        want(good && good.clock === "running", "sibling clock=" + (good && good.clock));
      } finally { del.run("a8bad"); del.run("a8good"); }
    });

    // 9. The clamp door: a hand-edited speed meets [0,6] on restore; a pre-T-004 row (no
    //    speed field) plays at 1; an in-range speed is kept.
    arm("s986-speed-clamp", () => {
      try {
        plant("a9a", "held", "", stateObj({ speed: 99 }));
        plant("a9b", "held", "", stateObj({ speed: -2 }));
        plant("a9c", "held", "", stateObj({ speed: "3" }));
        const noSpeed = stateObj({});
        delete noSpeed.speed;
        plant("a9d", "held", "", noSpeed);
        plant("a9e", "held", "", stateObj({ speed: 3 }));
        const all = loadRooms();
        const g = (id) => all.find((r) => r.id === id);
        want(g("a9a") && g("a9a").speed === 6, "99 -> " + (g("a9a") && g("a9a").speed));
        want(g("a9b") && g("a9b").speed === 0, "-2 -> " + (g("a9b") && g("a9b").speed));
        want(g("a9c") && g("a9c").speed === 1, "'3' -> " + (g("a9c") && g("a9c").speed));
        want(g("a9d") && g("a9d").speed === 1, "missing -> " + (g("a9d") && g("a9d").speed));
        want(g("a9e") && g("a9e").speed === 3, "3 -> " + (g("a9e") && g("a9e").speed));
      } finally {
        for (const id of ["a9a", "a9b", "a9c", "a9d", "a9e"]) del.run(id);
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  if (failed.length) {
    throw new Error("PB-986 restore-door pin failed arms: " + failed.join("; "));
  }
}