// PB-600 (low, UI): when an offer is re-made, the earlier recipient's lobby row is withdrawn live.
//
// The card's AC, one arm each (the letters are the mutant battery's handles):
//   (a) CONTROL - a single offer's row stays until it is answered.
//   (b) When A re-offers to C, B's page drops the old row without a reload.
//       The SERVER's half of that sentence is graded here: the withdrawal frame B is handed, its
//       shape, and the row's absence from the store. The page's half (DOM drops it, no reload) is
//       graded by tests/e2e/pb600-offer-withdraw-live.mjs, which drives three real pages.
//   (c) A stale Accept still gets "That invite is gone." and leaves B out of the room.
//   (d) A re-offer to the SAME player replaces the row instead of stacking two.
//   (e) A Solo to Two-Player offer re-made to a different player: withdrawn, no board, no seat.
//
// The lobby writes rooms to SQLite, so this node points OPENCHQ_WEB_DATA at a throwaway directory
// BEFORE importing lobby.mjs. Nothing here sleeps: a frame is synchronous on the fake socket.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb600_offer_withdraw";

function fakePeer() {
  const box = [];
  return {
    box,
    closed: false,
    send(message) { box.push(message); },
    close() { this.closed = true; },
    onclose: null,
  };
}

const invitesOf = (peer) => peer.box.filter((m) => m && m.op === "invite" && m.invite).map((m) => m.invite);
const withdrawalsOf = (peer) => peer.box.filter((m) => m && m.op === "invite-withdrawn");
const lastRoom = (peer) => {
  const frames = peer.box.filter((m) => m && (m.op === "room" || m.op === "welcome") && m.room);
  return frames.length ? frames[frames.length - 1].room : null;
};

export async function run(ctx) {
  const fail0 = ctx.fail;
  // Every failure names its arm: the mutant battery reads "pb600: (b) ..." out of ONE_CTX_FAIL.
  const at = (letter) => ({
    ok: (condition, why) => { if (!condition) fail0("pb600: (" + letter + ") " + why); },
    eq: (actual, expected, why) => {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        fail0("pb600: (" + letter + ") " + why + ": expected " + JSON.stringify(expected) +
          ", got " + JSON.stringify(actual));
      }
    },
  });

  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb600-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic imports so db.mjs and rooms.mjs see the isolated data directory.
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db } = await import("../../server/db.mjs");

    const gate = createLobby();
    const stateOf = (id) => {
      const row = db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(id));
      return row ? row.state : null;
    };

    const peers = new Map();
    const join = (user) => {
      const peer = fakePeer();
      peers.set(user, peer);
      gate.join(user, peer);
      return peer;
    };

    // ---- (a) CONTROL: a single offer's row stays until it is answered -------------------------
    {
      const { ok, eq } = at("a");
      const A = "pb600c_a";
      const B = "pb600c_b";
      const aPeer = join(A);
      const bPeer = join(B);
      join("pb600c_d");
      const sent = gate.handle(A, { op: "invite", user: B, era: "1942", side: "blue" });
      ok(!sent.error, "the control offer was refused: " + sent.error);
      eq(invitesOf(bPeer).length, 1, "the control invite did not land once");
      // Unrelated traffic - another account joining (a presence broadcast) and a tick - must not
      // take the row away. Nothing in the invite store expires on its own.
      join("pb600c_e");
      gate.tickRooms(Date.now() + 6000);
      eq(invitesOf(bPeer).length, 1, "the control row did not stay on the page");
      eq(withdrawalsOf(bPeer).length, 0, "an offer nobody re-made was withdrawn");
      const accept = gate.handle(B, { op: "answer", id: invitesOf(bPeer)[0].id, accept: true });
      ok(!accept.error, "the control accept was refused: " + accept.error);
      const ra = lastRoom(aPeer);
      const rb = lastRoom(bPeer);
      ok(ra && rb && ra.id === rb.id, "the answered offer did not open one room for both seats");
      eq(withdrawalsOf(bPeer).length, 0, "the answered offer was withdrawn on the way");
    }

    // ---- (b)/(c): A re-offers to C; B's row is withdrawn and B's stale Accept is refused ------
    {
      const b = at("b");
      const A = "pb600_a";
      const B = "pb600_b";
      const C = "pb600_c";
      const aPeer = join(A);
      const bPeer = join(B);
      const cPeer = join(C);
      join("pb600_e");

      const first = gate.handle(A, { op: "invite", user: B, era: "1942", side: "blue" });
      b.ok(!first.error, "the first offer was refused: " + first.error);
      const oldRow = invitesOf(bPeer)[0];
      b.ok(oldRow && oldRow.id, "B was handed no row to withdraw");
      b.ok(oldRow.from === A, "the row does not name the inviting player's display name");
      b.eq(withdrawalsOf(bPeer).length, 0, "B was told of a withdrawal before A re-offered");

      const second = gate.handle(A, { op: "invite", user: C, era: "1986", side: "red" });
      b.ok(!second.error, "the re-offer was refused: " + second.error);

      const told = withdrawalsOf(bPeer);
      b.eq(told.length, 1, "B was not told the row had been withdrawn (or was told twice)");
      b.eq(told[0].id, oldRow.id, "the withdrawal does not name the row B is holding");
      b.eq(told[0].from, oldRow.from, "the withdrawal names a different player than the row did");
      b.eq(Object.keys(told[0]).sort(), ["from", "id", "op"],
        "the withdrawal frame carries more than the row id and the display name");
      b.eq(invitesOf(cPeer).length, 1, "C was not handed the re-made offer");
      b.eq(invitesOf(cPeer)[0].from, A, "C's row does not name the inviting player");
      b.eq(invitesOf(bPeer).length, 1, "B was handed a second row while being withdrawn");
      b.eq(withdrawalsOf(cPeer).length, 0, "the new recipient was told of a withdrawal");
      b.eq(withdrawalsOf(aPeer).length, 0, "the sender was told of their own withdrawal");

      // (c) the row is gone in the STORE, so the stale Accept is refused there - not by a timer.
      const c = at("c");
      const stale = gate.handle(B, { op: "answer", id: oldRow.id, accept: true });
      c.eq(stale && stale.error, "That invite is gone.",
        "a stale Accept was not refused with the gone sentence: " + JSON.stringify(stale));
      c.ok(!lastRoom(bPeer), "the stale Accept still put B in a room");
      // B holds no seat: a fresh war still opens for B, which a seated account could not do.
      const bFree = gate.handle(B, { op: "bot", era: "1942", side: "blue", level: "2" });
      c.ok(!bFree.error, "the stale Accept left B busy: " + bFree.error);

      // And C's row is the one that still answers.
      const accepted = gate.handle(C, { op: "answer", id: invitesOf(cPeer)[0].id, accept: true });
      c.ok(!accepted.error, "the re-made offer could not be accepted: " + accepted.error);
      const ra = lastRoom(aPeer);
      const rc = lastRoom(cPeer);
      c.ok(ra && rc && ra.id === rc.id, "A and C do not share the room after the accept");
      c.eq([rc.blue.kind, rc.red.kind], ["human", "human"], "the accepted re-offer is not a two-human room");
      c.eq(rc.era, "1986", "the room took the era of the withdrawn row, not the re-made one");
    }

    // ---- (d) a re-offer to the SAME player replaces the row instead of stacking two -----------
    {
      const { ok, eq } = at("d");
      const A = "pb600s_a";
      const B = "pb600s_b";
      const aPeer = join(A);
      const bPeer = join(B);
      gate.handle(A, { op: "invite", user: B, era: "1942", side: "blue" });
      const oldRow = invitesOf(bPeer)[0];
      gate.handle(A, { op: "invite", user: B, era: "1942", side: "blue" });
      const rows = invitesOf(bPeer);
      eq(rows.length, 2, "the same-player re-offer did not reach B as a second row");
      eq(withdrawalsOf(bPeer).length, 1, "the same-player re-offer did not withdraw the first row");
      eq(withdrawalsOf(bPeer)[0].id, oldRow.id, "the same-player withdrawal names the wrong row");
      const stale = gate.handle(B, { op: "answer", id: oldRow.id, accept: true });
      eq(stale && stale.error, "That invite is gone.", "the replaced same-player row still answers");
      const fresh = gate.handle(B, { op: "answer", id: rows[1].id, accept: true });
      ok(!fresh.error, "the replacement row could not be accepted: " + fresh.error);
      const ra = lastRoom(aPeer);
      const rb = lastRoom(bPeer);
      ok(ra && rb && ra.id === rb.id, "the replacement row opened no shared room");
    }

    // ---- (e) a Solo to Two-Player offer re-made to a different player -------------------------
    {
      const { ok, eq } = at("e");
      const A = "pb600h_a";
      const B = "pb600h_b";
      const C = "pb600h_c";
      const aPeer = join(A);
      const bPeer = join(B);
      const cPeer = join(C);
      const started = gate.handle(A, { op: "bot", era: "1942", side: "blue", level: "3" });
      ok(!started.error, "the solo war did not start: " + started.error);
      const roomId = lastRoom(aPeer).id;
      const board = stateOf(roomId);

      const offer1 = gate.handle(A, { op: "solo_to_two", user: B });
      ok(!offer1.error, "the first handover offer was refused: " + offer1.error);
      const firstRow = invitesOf(bPeer)[0];
      ok(firstRow && firstRow.handover, "B was handed no handover offer");

      const offer2 = gate.handle(A, { op: "solo_to_two", user: C });
      ok(!offer2.error, "the re-made handover offer was refused: " + offer2.error);
      eq(stateOf(roomId), board, "the re-offer moved the solo war's board");
      const told = withdrawalsOf(bPeer);
      eq(told.length, 1, "B's handover row was not withdrawn");
      eq(told[0].id, firstRow.id, "the handover withdrawal names the wrong row");
      eq(Object.keys(told[0]).sort(), ["from", "id", "op"],
        "the handover withdrawal carries more than the row id and the display name");
      eq(invitesOf(cPeer).length, 1, "C was not handed the re-made handover offer");
      ok(invitesOf(cPeer)[0].handover && invitesOf(cPeer)[0].handover.roomId === roomId,
        "C's handover row does not name the war");

      const stale = gate.handle(B, { op: "answer", id: firstRow.id, accept: true });
      eq(stale && stale.error, "That invite is gone.", "B's stale handover Accept was not refused");
      eq(stateOf(roomId), board, "the stale handover Accept wrote the solo war");
      eq(gate.debugRoom(roomId).seats, { blue: "human", red: "bot" },
        "the stale handover Accept moved a seat");

      const accepted = gate.handle(C, { op: "answer", id: invitesOf(cPeer)[0].id, accept: true });
      ok(!accepted.error, "C could not accept the re-made handover: " + accepted.error);
      eq(accepted.id, roomId, "C's accept converted a different room");
      eq(gate.debugRoom(roomId).seats, { blue: "human", red: "human" },
        "C's accept did not take the computer's seat");
      const cRoom = lastRoom(cPeer);
      ok(cRoom && cRoom.id === roomId && cRoom.mode === "human" && cRoom.red.kind === "human",
        "C's page does not hold a two-human room: " +
        JSON.stringify(cRoom && { id: cRoom.id, mode: cRoom.mode, red: cRoom.red && cRoom.red.kind }));
      // B is out of the room and free: a fresh war opens for B.
      const bFree = gate.handle(B, { op: "bot", era: "1986", side: "red", level: "2" });
      ok(!bFree.error, "the withdrawn handover left B in the room: " + bFree.error);
      ok(!lastRoom(bPeer) || lastRoom(bPeer).id !== roomId, "B's page was put in C's room");
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}
