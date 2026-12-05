// Node test: PB-591 — a handed-over war's film header names the human, not "Bot".
//
// PB-584 turned a solo room into a two-human room on the SAME room id. The film opened when the war
// started (lobby.openFilm -> history.startFilm) and wrote its header from the seat table it saw
// then: blue_user = the human, red_user = "Bot". Nothing moved that column at the handover, so a
// finished handed-over war listed as "Alice v Bot" (app.js's film row is blue_user + " v " + red_user).
//
// This pin proves, on the real lobby and the real store:
//   1. the film opens with "Bot" on the computer's seat (the defect's own starting point);
//   2. the accept moves the header's TWO handles to the room's seats;
//   3. the finished film opens for BOTH accounts and names the human on the handed-over seat;
//   4. the recorded film - start_state and every frame - is byte-identical across the handover (a
//      film opened before the handover is unchanged);
//   5. a film of another room is untouched.
//
// The lobby writes rooms to SQLite, so this node points OPENCHQ_WEB_DATA at a throwaway directory
// BEFORE importing lobby.mjs. Time is moved by calling tickRooms(now); nothing here sleeps.

import { mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb591_film_handover";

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

function lastRoom(peer) {
  const frames = peer.box.filter((m) => m && (m.op === "room" || m.op === "welcome") && m.room);
  return frames.length ? frames[frames.length - 1].room : null;
}

function latestInvite(peer) {
  const frames = peer.box.filter((m) => m && m.op === "invite" && m.invite);
  return frames.length ? frames[frames.length - 1].invite : null;
}

export async function run(ctx) {
  const { fail } = ctx;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb591-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic imports so db.mjs and rooms.mjs see the isolated data directory.
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db } = await import("../../server/db.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");
    const { closeFilm, filmFor, listFor } = await import("../../server/history.mjs");

    const gate = createLobby();
    const ok = (condition, why) => { if (!condition) fail(why); };
    const eq = (actual, expected, why) => {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        fail(why + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
      }
    };
    const peers = new Map();
    const join = (user) => {
      const peer = fakePeer();
      peers.set(user, peer);
      gate.join(user, peer);
      return peer;
    };
    const headerOf = (id) => db.prepare(
      "SELECT id, mode, blue_user, red_user, start_state, stored_bytes FROM matches WHERE id = ?").get(String(id));
    const framesOf = (id) => db.prepare(
      "SELECT round, payload FROM match_rounds WHERE match_id = ? ORDER BY round ASC").all(String(id));
    const digest = (value) => createHash("sha256").update(value == null ? "" : Buffer.from(value)).digest("hex");

    const A = "pb591_blue";
    const B = "pb591_red";
    const C = "pb591_other";
    const aPeer = join(A);
    const bPeer = join(B);
    const cPeer = join(C);

    // ---- 1: the film opens with the computer's name, which is the defect ----------------------
    const started = gate.handle(A, { op: "bot", era: "1942", side: "blue", level: "3" });
    ok(!started.error, "the solo war did not start: " + started.error);
    const solo = lastRoom(aPeer);
    const roomId = solo && solo.id;
    ok(Boolean(roomId), "the solo seat got no room id");
    const openRow = headerOf(roomId);
    ok(Boolean(openRow), "the solo war opened no film row");
    eq([openRow.blue_user, openRow.red_user], [A, "Bot"], "the film did not open with the computer on the far seat");

    // A second, unrelated war with a film: the handover must not touch its header.
    gate.handle(C, { op: "bot", era: "1942", side: "red", level: "2" });
    const otherRoom = lastRoom(cPeer);
    ok(Boolean(otherRoom && otherRoom.id), "the control war got no room id");
    const otherBefore = headerOf(otherRoom.id);
    ok(Boolean(otherBefore), "the control war opened no film row");

    // Two recorded rounds, so "the frames did not move" has something to compare.
    gate.handle(A, { op: "run" });
    gate.tickRooms(Date.now() + 6000);
    gate.tickRooms(Date.now() + 12000);
    const stateBefore = digest(openRow.start_state);
    const framesBefore = framesOf(roomId).map((row) => row.round + ":" + digest(row.payload));
    ok(framesBefore.length > 0, "the film recorded no round to compare");

    // ---- 2 + 3: the handover moves the header, and the finished film shows the human ---------
    const offer = gate.handle(A, { op: "solo_to_two", user: B });
    ok(!offer.error, "the handover offer was refused: " + offer.error);
    const invite = latestInvite(bPeer);
    ok(invite && invite.handover, "the invited account got no handover offer");
    const accept = gate.handle(B, { op: "answer", id: invite.id, accept: true });
    ok(!accept.error, "the handover accept was refused: " + accept.error);
    eq(accept.id, roomId, "the handover opened a different room");

    const renamed = headerOf(roomId);
    eq([renamed.blue_user, renamed.red_user], [A, B], "the handover did not rename the film header's seats");
    ok(!/\bBot\b/.test(String(renamed.red_user)), "the far seat is still the computer");

    // ---- 4: the recorded film is byte-identical across the handover --------------------------
    eq(digest(renamed.start_state), stateBefore, "the handover rewrote the film's start state");
    eq(framesOf(roomId).map((row) => row.round + ":" + digest(row.payload)), framesBefore,
      "the handover rewrote a recorded frame");

    // ---- 5: no other film moved ---------------------------------------------------------------
    eq(headerOf(otherRoom.id), otherBefore, "the handover renamed another room's film");

    // ---- 3 (continued): the FINISHED film, through the door the page uses ---------------------
    const stored = loadRooms().find((room) => String(room.id) === String(roomId));
    ok(Boolean(stored), "the handed-over room was not saved");
    // The war ends the way any test match ends: the close seam only writes a film whose match is
    // over (PB-248), so the loaded copy is marked over here rather than pretending a live tick did
    // it. The header being graded was written by the handover, not by this close.
    stored.match.over = true;
    stored.match.winner = "blue";
    await closeFilm(stored);
    const filmA = filmFor(A, roomId);
    const filmB = filmFor(B, roomId);
    ok(Boolean(filmA), "the finished film does not open for the seat that was already there");
    ok(Boolean(filmB), "the finished film does not open for the handed-over seat");
    eq([filmA.blue_user, filmA.red_user], [A, B], "the finished film's header still names the computer");
    eq([filmB.blue_user, filmB.red_user], [A, B], "the accepting account's header names the wrong seats");
    const listed = listFor(A).find((row) => String(row.id) === String(roomId));
    ok(Boolean(listed), "the finished film is not in the account's film list");
    eq([listed.blue_user, listed.red_user], [A, B], "the film list still reads \"Bot\" on the far seat");

    console.log("pb591_film_handover ok: header " + openRow.blue_user + "/" + openRow.red_user + " -> " +
      renamed.blue_user + "/" + renamed.red_user + "; start_state and " + framesBefore.length +
      " frame(s) unchanged; another film untouched; finished film opens for both accounts");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}
