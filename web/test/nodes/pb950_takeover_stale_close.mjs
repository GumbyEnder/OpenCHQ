// pb950_takeover_stale_close - the TAKEOVER STALE-CLOSE guard: a replaced socket's late close must
// not touch the live socket, the live room, or the forfeit clock (PB-950 seam (c): "disconnect/
// reconnect cleanup without corrupting match state").
//
// Manual p.39-40: the two-player room. Manual p.33-36 and p.3-5: the match and its clock. The
// original is hot-seat and file-transfer - it has no sockets at all - so the room/seat/socket model
// and everything below is the PORT's own standing: the 4001 takeover (lobby.mjs:1036-1046 - the
// old 1000 close made tabs trade sockets every couple of seconds, each showing "Connection lost"
// in turn) and the T-034 grace window (forfeit.mjs header: the port's own standing decision, Shane
// room 7660, PM rulings 1-3 room 11510 - the original has no ratings). This pin grades the one line that keeps
// the port's two inventions from fighting each other: join()'s
// `if (sockets.get(username) !== peer) return;` (lobby.mjs:1058, unique in the tree). A second tab
// takes the socket over (replace(): the notice + close 4001); the OLD socket's close event still
// fires afterwards. With the guard, that late close is a no-op. Without it, the late close acts on
// the NEW socket: it deletes it from the sockets map (the player is orphaned - tellRoom skips a
// seat with no socket, so the board freezes with the war still running), holds the room and pushes
// "<name> disconnected. The match is paused and still yours." to the opponent, and arms the 120 s
// forfeit window - a window that survives a restart (t034 arm (c)) and ends the war
// end_reason='disconnect' on expiry. A tab switch mid-match would pause a live war and start a
// forfeit clock on a reconnect that never happened.
//
// VERIFY-FIRST (PB-950 AC1) - MEASURED at f4269a4 (PB-950 verify-first):
//   seam (a) seat join / duplicate-seat / wrong-seat refusal -> pinned, not re-pinned: order_wire
//     + ownership (seat derivation and the side refusal), pb490_484b_seatgate battery,
//     pb484b_seat_sites, pb645_threat_seat + pb646_seat_table (the seat tables), pb584_solo_to_two
//     (the hand-over refusals, "One of you is already in a match.").
//   seam (b) clock hold/resume + time-scale across both seats -> pinned, not re-pinned:
//     pb134_clock_seat (+ battery), pb315_pause_handshake, pb164_speed_held,
//     pb935_measured_speed_order, pb129_speed_steps, pb507_peaceclock, pb809_idle_hold.
//   seam (c) disconnect/reconnect cleanup -> LEGITIMATE closes are pinned: pb134 4a/4b/4c (a drop
//     holds the room, the present seat's run is accepted, the rejoin restores the seat),
//     t034_absence (the grace window armed/cleared/expired, arms (c)-(g)), pb315, pb809,
//     pb932 (the welcome room-transition reset), reconnect.mjs + session_reload.mjs (page-side),
//     pb896 (frame continuity; its header lists this ground as covered). ws_takeover and
//     ws_single_socket pin the TAKEOVER HANDSHAKE - but ws_takeover seats a room only AFTER the
//     takeover and ws_single_socket reads presence only, so neither ever fires a replaced
//     socket's close while the account is seated in a room.
//   THE GAP this node fills: no node in web/test/ calls a REPLACED peer's onclose while the
//   account holds a seat in a live room. Measured: every `.onclose()` call site in
//   web/test/nodes/ (pb134, pb315, pb809, t034) fires the CURRENT socket's close; none fires a
//   stale one. And no battery mutates lobby.mjs:1058.
//
// Mutation: web/test/mutants/pb950_takeover_stale_close_mutants.py flips the guard line both ways
//   - M-1 drops it (the late close acts on the live socket: three arms red by exact set), M-2
//   makes every close stale (the real disconnect stops holding the room: one arm red). The clean
//   tree is graded first and must be green; "red as required" means rc != 0 AND the named arms are
//   exactly the declared set.
//
// What breaks if this node is removed: a second tab on a seated account would orphan its own new
// socket, freeze the opponent's view of a live match, and silently start the 120 s forfeit window -
// the one line above is the only thing between a tab switch and a rated disconnect forfeit.
//
// Harness: the lobby is driven in-process exactly as pb941 drives it (createLobby + handle + fake
// peers); the store is a throwaway OPENCHQ_WEB_DATA pointed at BEFORE the server modules are
// imported - db.mjs resolves it at import, so a test must never read or write the operator's real
// room store. No ledger marks of either kind are added: every arm asserts a string or field the
// shipped code already produces, so pb743 needs no split.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb950_takeover_stale_close";

// ws.mjs TAKEOVER_CLOSE_CODE: replace() closes the replaced tab with it, and the page treats the
// close as final for that tab. Hard-coded here exactly as ws_takeover.mjs does, so the pin pins
// the number the shipped page expects.
const TAKEOVER_CODE = 4001;
const REPLACED_REASON = "This session was opened in another tab.";

function fakePeer() {
  const box = [];
  return {
    box,
    closed: false,
    closeCode: null,
    send(message) { box.push(message); },
    close(code) { this.closed = true; this.closeCode = code; },
    onclose: null,
  };
}

function lastRoom(peer) {
  // A rejoin answers with a full `welcome`, not a `room` frame: both carry the room view.
  const frames = peer.box.filter((m) => m && (m.op === "room" || m.op === "welcome") && m.room);
  return frames.length ? frames[frames.length - 1].room : null;
}

export async function run() {
  const fails = [];
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb950-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic import so db.mjs sees the isolated data directory, not the operator's store
    // (clock_gate's pattern, verbatim).
    const { createLobby } = await import("../../server/lobby.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");
    const gate = createLobby();

    // ---- the seated live war: two humans, 1942 (at war - t034's era choice), clock running -----
    const alice = fakePeer();
    const bob = fakePeer();
    gate.join("pb950_alice", alice);
    gate.join("pb950_bob", bob);
    const inv = gate.handle("pb950_alice", { op: "invite", user: "pb950_bob", era: "1942", side: "blue" });
    if (!inv || inv.error) fails.push("(pb950-harness) the invite failed: " + JSON.stringify(inv));
    const inviteFrame = bob.box.filter((m) => m && m.op === "invite").pop();
    if (!inviteFrame) fails.push("(pb950-harness) bob never received the invite frame");
    const acc = inviteFrame
      ? gate.handle("pb950_bob", { op: "answer", id: inviteFrame.invite.id, accept: true })
      : null;
    if (!acc || acc.error) fails.push("(pb950-harness) the accept failed: " + JSON.stringify(acc));
    const firstRoom = lastRoom(alice);
    const roomId = firstRoom ? firstRoom.id : null;
    if (!roomId) fails.push("(pb950-harness) the room did not open after the accept");
    const started = gate.handle("pb950_alice", { op: "run" });
    if (!started || started.error) {
      fails.push("(pb950-harness) alice's run was refused in a fresh two-human room: " + JSON.stringify(started));
    }
    const afterRun = lastRoom(alice);
    if (!afterRun || afterRun.clock !== "running") {
      fails.push("(pb950-harness) the clock is not running after the run: " +
        (afterRun ? afterRun.clock : "no frame"));
    }
    // A running clock makes the room a live war (forfeit.mjs liveWar: round >= 1 OR the clock
    // running), so a real socket loss arms the grace window - the window this pin proves a STALE
    // close never arms.

    // ---- (pb950-takeover-contract) the second tab takes the socket over, one way only ----------
    const alice2 = fakePeer();
    gate.join("pb950_alice", alice2);
    const replaced = alice.box.filter((m) => m && m.op === "replaced");
    if (replaced.length !== 1) {
      fails.push("(pb950-takeover-contract) the replaced socket got " + replaced.length +
        " replaced notices, expected exactly 1");
    } else if (replaced[0].reason !== REPLACED_REASON) {
      fails.push("(pb950-takeover-contract) the replaced notice is not the shipped sentence: " +
        JSON.stringify(replaced[0].reason));
    }
    if (alice.closeCode !== TAKEOVER_CODE) {
      fails.push("(pb950-takeover-contract) the replaced socket was not closed with " + TAKEOVER_CODE +
        ": " + String(alice.closeCode));
    }
    const welcome = alice2.box.filter((m) => m && m.op === "welcome").pop();
    if (!welcome || !welcome.room || welcome.room.id !== roomId) {
      fails.push("(pb950-takeover-contract) the new socket did not receive the seated room as a full welcome: " +
        JSON.stringify(welcome && welcome.room ? { id: welcome.room.id, you: welcome.room.you } : String(welcome)));
    }
    if (welcome && welcome.room && welcome.room.you !== "blue") {
      fails.push("(pb950-takeover-contract) the new socket did not land back in its own seat: " + welcome.room.you);
    }

    // ---- fire the STALE close: the replaced socket's close event, late --------------------------
    // This is the exact ordering a real WebSocket produces: join() completed (the new socket is in
    // the map), and only then does the old socket's close event fire. With the guard this is a
    // no-op; the three arms below grade what it must never become.
    const bobMark = bob.box.length;
    alice.onclose();
    if (bob.box.length !== bobMark) {
      const pushed = bob.box.slice(bobMark).filter((m) => m && (m.op === "room" || m.op === "welcome"));
      fails.push("(pb950-stale-close-frames-nothing) the stale close pushed a room frame to the " +
        "opponent - a tab switch was reported as a disconnect: " + JSON.stringify(pushed[pushed.length - 1]));
    }

    // ---- (pb950-stale-close-leaves-the-war-running) the room is untouched, and the rejoined
    // socket can still hear the war ----------------------------------------------------------------
    // The clock's live truth is the VIEW, not the stored row: measured at f4269a4, the saved row's
    // clock column still reads "held" while the war runs (the run saves holdRoom false and the
    // running note, not a "running" column), so the clock is graded off the frame the opponent
    // holds, and the store grades the fields a stale close would WRITE: the room hold and the
    // disconnect note.
    const bobView = lastRoom(bob);
    if (!bobView || bobView.clock !== "running") {
      fails.push("(pb950-stale-close-leaves-the-war-running) the opponent's last room frame is not " +
        "running after the stale close: " + (bobView ? bobView.clock : "no frame"));
    }
    const stored = roomId ? loadRooms().find((r) => r.id === roomId) : null;
    if (!stored) {
      fails.push("(pb950-harness) the room did not come back from the store");
    } else {
      if (stored.holdRoom) {
        fails.push("(pb950-stale-close-leaves-the-war-running) the stale close set the room hold");
      }
      if (/disconnected/.test(String(stored.note || ""))) {
        fails.push("(pb950-stale-close-leaves-the-war-running) the stale close wrote the disconnect note: " +
          JSON.stringify(stored.note));
      }
    }
    // Reachability: a stale close that deletes the NEW socket from the map orphans the player -
    // tellRoom skips a seat with no socket, so the board freezes with the war still running. The
    // order below is accepted regardless (order() needs no socket); the frame arriving at the
    // rejoined socket is the observation. The destination is derived from the board at run time,
    // exactly as pb134's fixture does, so no coordinate a rebake could invalidate is hardcoded.
    const boardRoom = lastRoom(bob);
    const alice2Mark = alice2.box.length;
    let queued = null;
    for (const piece of (boardRoom && boardRoom.pieces) || []) {
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [2, 0], [0, 2]]) {
        const to = { x: piece.x + dx, y: piece.y + dy };
        const r = gate.handle("pb950_bob", { op: "order", piece: piece.id, x: to.x, y: to.y });
        if (r && r.ok) { queued = { piece: piece.id, to }; break; }
      }
      if (queued) break;
    }
    if (!queued) {
      fails.push("(pb950-harness) bob could not queue a route, so the reachability arm carries nothing");
    } else if (alice2.box.length === alice2Mark) {
      fails.push("(pb950-stale-close-leaves-the-war-running) the accepted order reached no frame at the " +
        "rejoined socket - the stale close orphaned it from the sockets map");
    }

    // ---- (pb950-stale-close-arms-no-forfeit-window) no 120 s window, nothing for the sweep to end
    // The window a real drop opens is T-034's and t034_absence grades it (armed, cleared by a
    // rejoin, forfeited on expiry). What only this arm grades: a stale close arms NO window, so a
    // restart cannot come back knowing a forfeit clock is running on a reconnect that never
    // happened.
    const stored2 = roomId ? loadRooms().find((r) => r.id === roomId) : null;
    const graceBlue = stored2 && stored2.grace ? stored2.grace.blue : undefined;
    if (Number.isFinite(Number(graceBlue))) {
      fails.push("(pb950-stale-close-arms-no-forfeit-window) the stale close armed a forfeit window: " +
        JSON.stringify(stored2.grace) + " - expiry would forfeit the war on a reconnect that never happened");
    }

    // ---- (pb950-real-disconnect-still-holds) the guard must not swallow a REAL disconnect -------
    // The current socket's close is the one close that must still hold the room and write the
    // disconnect note (pb134 4a's shape). M-2 reds exactly here.
    alice2.onclose();
    const heldRoom = lastRoom(bob);
    if (!heldRoom || heldRoom.clock !== "held") {
      fails.push("(pb950-real-disconnect-still-holds) a real disconnect did not hold the room for the " +
        "opponent: " + (heldRoom ? heldRoom.clock : "no frame"));
    }
    // holdRoom is the stored field the real disconnect must WRITE (the clock column does not track
    // the live state - see the arm above - so the hold flag and the note are the store's proof
    // here; measured at f4269a4: holdRoom true + the disconnect note after the real close).
    const stored3 = roomId ? loadRooms().find((r) => r.id === roomId) : null;
    if (!stored3 || stored3.holdRoom !== true) {
      fails.push("(pb950-real-disconnect-still-holds) the stored room carries no room hold after a " +
        "real disconnect: " + (stored3 ? JSON.stringify(stored3.holdRoom) : "no room"));
    }
    if (!stored3 || !/disconnected/.test(String(stored3.note || ""))) {
      fails.push("(pb950-real-disconnect-still-holds) the stored room carries no disconnect note: " +
        JSON.stringify(stored3 && stored3.note));
    }

    if (fails.length) throw new Error("PB950_PIN FAIL: " + fails.join("; "));
    console.log("PB950_OK takeover stale-close guard pinned (contract, quiet stale close, war untouched, no forfeit window, real disconnect still holds)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a test failure */ }
  }
}