// pb809_idle_hold — PB-809 (c): a room with no connected socket for 5 minutes holds its clock.
//
// The live shape this is written from (room 6a362f510e8e54c8, read over railway ssh, 2026-12-14):
//   era 1986, speed 6, round 1,952,185, seats blue=e2e-pb409-x4e60uy (human) / red=Bot (bot),
//   state keys seats,match,resume,speed,holds,roomHold — resume=false and NO grace key.
//   1.63 rounds/s for 13.9 days with nobody in it. The clock was not unpaced (speed 6 is 0.6 s a
//   round); the room had simply lost every witness that a seat had left.
//
// What breaks if this is removed (each arm is written so cutting the rule reds it):
//   (a) a room whose seat still holds a socket is held anyway, at 10 minutes idle -> red;
//   (b) a room restored after a deploy's drain (clock running, `resume` spent, NO grace window -
//       rooms.mjs:490-518) is never held: it ticks for as long as the process lives -> red;
//   (c) the hold lands before the 5-minute window, or never lands -> red;
//   (d) a held room's round keeps advancing (the clock is the point, not the sentence) -> red;
//   (e) a two-human room restored the same way is not scored by T-034's own window: the idle seat
//       must forfeit 'disconnect' when its window expires, exactly as a socket close would -> red;
//   (f) a room whose ROW says mode='bot' and whose seats are one human + one bot (the live shape the
//       card was written for, room 6a362f510e8e54c8) is exempted because of its mode -> red.
//
// The lobby writes rooms to SQLite, so this node points OPENCHQ_WEB_DATA at a throwaway directory
// BEFORE importing lobby.mjs. Time is moved by calling tickRooms(now); nothing sleeps 300 s. The
// window is the card's number (5 min) and is set through OPENCHQ_IDLE_HOLD_MS so the arm reads the
// knob the operator would turn, not a literal baked into this file.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb809_idle_hold";

const IDLE_MS = 5 * 60 * 1000;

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

export async function run(ctx) {
  const { fail } = ctx;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb809-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  const savedIdle = process.env.OPENCHQ_IDLE_HOLD_MS;
  let dataRootRef = null;
  process.env.OPENCHQ_WEB_DATA = dir;
  process.env.OPENCHQ_IDLE_HOLD_MS = String(IDLE_MS);
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const { loadRooms } = await import("../../server/rooms.mjs");
    const { resultOf } = await import("../../server/view.mjs");

    // The result tables are created lazily by the code that writes them (db.mjs creates only `users`
    // and `sessions` at import), so in this throwaway store "the table does not exist" and "no row was
    // written" are the SAME fact: zero rows. Read it that way instead of letting a missing table throw
    // "no such table: match_results" - which reads as a harness crash on what is a pass.
    const selectOrZero = (table, matchId) => {
      if (table !== "match_results" && table !== "rating_ledger") throw new Error("selectOrZero: " + table);
      const exists = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!exists) return [];
      return db.prepare("SELECT * FROM " + table + " WHERE match_id = ?").all(matchId);
    };

    // PB-809 note: db.mjs pins its store at IMPORT time, so a node that is not the first importer is
    // writing into the suite's own pinned database. The ids below are far above the low numbers the
    // other nodes mint, so this arm cannot collide with them (t034_absence's first insert is id 1).
    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    let nextId = 809001;
    function account(handle) {
      insertUser.run(nextId, handle, handle);
      nextId += 1;
      return handle;
    }
    const SOLO = account("pb809_solo");
    // (f) runs before (b) so a mode-based exemption reds (f) by name; it gets its own account,
    // because a seat that still holds a room is refused by the next op:bot ("Leave the current
    // match first"), and that refusal would hide the arm being graded.
    const F_SEAT = account("pb809_f_bot");
    const DUO_A = account("pb809_duo_a");
    const DUO_B = account("pb809_duo_b");

    let gate = createLobby();

    // A 1942 room, clock running, one round thrown. `run` then two beats: the first seeds the room's
    // tickedAt, the second is due at the room's speed.
    function started(handle, make, tag) {
      const peer = fakePeer();
      gate.join(handle, peer);
      const made = make(handle);
      if (!made || made.error) fail(tag + ": the room was refused: " + JSON.stringify(made));
      const frame = peer.box.filter((m) => m && m.op === "room" && m.room).pop();
      if (!frame) fail(tag + ": no room frame was sent");
      const ran = gate.handle(handle, { op: "run" });
      if (!ran || ran.error) fail(tag + ": run was refused: " + JSON.stringify(ran));
      const t0 = Date.now();
      gate.tickRooms(t0);
      gate.tickRooms(t0 + 60000);
      const live = gate.debugRoom(frame.room.id);
      if (!live || live.over) fail(tag + ": the room did not start a war");
      if (!(Number(live.round) >= 1)) fail(tag + ": no round was thrown (round " + live.round + ")");
      return { id: frame.room.id, peer, t0 };
    }
    const botRoom = (handle) => gate.handle(handle, { op: "bot", era: "1942", side: "blue", level: 1 });

    // ---- (a) a seat that still holds a socket is never held --------------------------------
    {
      const room = started(SOLO, botRoom, "(a)");
      const clockBefore = gate.debugRoom(room.id).clock;
      if (clockBefore !== "running") fail("(a) the room is not running at the open: " + clockBefore);
      gate.tickRooms(room.t0 + 10 * 60 * 1000);
      const after = gate.debugRoom(room.id);
      if (after.clock !== "running") fail("(a) a room with a live socket was held after 10 min idle: " + after.clock);
      gate.handle(SOLO, { op: "leave" });
      gate.tickRooms(room.t0 + 11 * 60 * 1000);
    }

    // ---- (f) mode='bot' with ONE human seat IS held: the exemption is seat kinds, not the mode --
    // The card's own live row (6a362f510e8e54c8) is mode='bot' and carries seats blue=human /
    // red=bot. A sweep that exempted `room.mode === "bot"` would exempt exactly that room, so this
    // arm builds the same shape with the human on the other side (red) and grades the hold. The
    // sweep's own predicate is the seat-kind filter at lobby.mjs (sweepIdle): `return seat &&
    // seat.kind === "human";` - no branch in it reads room.mode.
    {
      const room = started(F_SEAT, (handle) => gate.handle(handle, { op: "bot", era: "1942", side: "red", level: 1 }), "(f)");
      const savedRow = loadRooms().find((r) => r.id === room.id);
      if (!savedRow) fail("(f) the bot room never reached the store");
      if (savedRow.mode !== "bot") fail("(f) the fixture is not a mode='bot' room: " + JSON.stringify(savedRow.mode));
      const humans = ["blue", "red"].filter((side) => {
        const seat = savedRow.seats ? savedRow.seats[side] : null;
        return seat && seat.kind === "human";
      });
      if (humans.length !== 1) {
        fail("(f) the fixture does not carry exactly one human seat: " + JSON.stringify(savedRow.seats));
      }
      gate.beginDrain();
      room.peer.onclose();
      gate.flushAll();
      gate = createLobby();
      const backRow = loadRooms().find((r) => r.id === room.id);
      if (!backRow) fail("(f) the drained bot room did not come back");
      if (backRow.mode !== "bot") fail("(f) the restored row is no longer mode='bot': " + JSON.stringify(backRow.mode));
      const back = gate.debugRoom(room.id);
      if (!back || back.clock !== "running") {
        fail("(f) the restored mode='bot' room is not running: " + JSON.stringify(back && back.clock));
      }
      if (back.seats.blue !== "bot" || back.seats.red !== "human") {
        fail("(f) the restored seat kinds are not one bot + one human: " + JSON.stringify(back.seats));
      }
      const f0 = room.t0 + 20 * 60 * 1000;
      gate.tickRooms(f0);
      gate.tickRooms(f0 + 60 * 1000);
      if (gate.debugRoom(room.id).clock !== "running") {
        fail("(f) the mode='bot' room was held before the five-minute window had run");
      }
      gate.tickRooms(f0 + IDLE_MS + 15000);
      const heldF = gate.debugRoom(room.id);
      if (heldF.clock !== "held") {
        fail("(f) a mode='bot' room with one human seat was NOT held after 5 min: " + heldF.clock
          + " - the exemption went by room mode, not by seat kind");
      }
      if (!/paused and still yours/i.test(String(heldF.note || ""))) {
        fail("(f) the held bot room's note is not the pause sentence: " + JSON.stringify(heldF.note));
      }
    }

    // ---- (b)/(c)/(d) the deploy shape: restored running, no window, no socket -------------
    let restoredId = null;
    let t1 = 0;
    {
      const room = started(SOLO, botRoom, "(b)");
      // The deploy: the drain marks every running human room to resume, then the process dies and
      // the socket's onclose arrives while the marker is up - holdRoom() returns early on `resume`,
      // which is correct for a deploy and is exactly why the marker cannot be the only witness.
      const marked = gate.beginDrain();
      if (!marked.some((r) => r.id === room.id)) fail("(b) the drain did not mark the running room");
      room.peer.onclose();
      if (gate.debugRoom(room.id).clock !== "running") {
        fail("(b) the drain's own disconnect held the clock; that is the player's pause, not ours");
      }
      gate.flushAll();
      const storedRow = loadRooms().find((r) => r.id === room.id);
      if (!storedRow) fail("(b) the drained room did not reach the store");
      // A fresh process reads the store: this is what a deploy comes back as.
      gate = createLobby();
      const back = gate.debugRoom(room.id);
      if (!back || back.clock !== "running") fail("(b) the restored room is not running: " + JSON.stringify(back && back.clock));
      restoredId = room.id;
      t1 = room.t0 + 20 * 60 * 1000;
      // Not before the window.
      gate.tickRooms(t1);
      gate.tickRooms(t1 + 60 * 1000);
      if (gate.debugRoom(restoredId).clock !== "running") {
        fail("(c) the room was held before the five-minute window had run");
      }
      const roundBeforeHold = Number(gate.debugRoom(restoredId).round);
      // Past the window: held.
      gate.tickRooms(t1 + IDLE_MS + 15000);
      const held = gate.debugRoom(restoredId);
      if (held.clock !== "held") {
        fail("(b) a room restored with no socket and no window was NOT held after 5 min: " + held.clock);
      }
      if (!/paused and still yours/i.test(String(held.note || ""))) {
        fail("(c) the held room's note is not the pause sentence: " + JSON.stringify(held.note));
      }
      // (d) the clock is the point: the round must not move while held.
      gate.tickRooms(t1 + IDLE_MS + 120000);
      gate.tickRooms(t1 + IDLE_MS + 300000);
      const still = gate.debugRoom(restoredId);
      if (Number(still.round) !== roundBeforeHold) {
        fail("(d) the held room kept throwing rounds: " + roundBeforeHold + " -> " + still.round);
      }
      // A rejoin takes the room back, and the war is where it was left.
      const backPeer = fakePeer();
      gate.join(SOLO, backPeer);
      const mine = gate.debugRoom(restoredId);
      if (!mine || mine.over) fail("(d) the rejoin lost the war: " + JSON.stringify(mine && mine.over));
      gate.handle(SOLO, { op: "leave" });
    }

    // ---- (e) the same shape on a two-human room is scored by T-034's own window ------------
    {
      const a = fakePeer();
      const b = fakePeer();
      gate.join(DUO_A, a);
      gate.join(DUO_B, b);
      const inv = gate.handle(DUO_A, { op: "invite", user: DUO_B, era: "1942", side: "blue" });
      if (!inv || inv.error) fail("(e) the invite failed: " + JSON.stringify(inv));
      const invite = b.box.filter((m) => m && m.op === "invite").pop();
      if (!invite) fail("(e) the second seat never received the invite frame");
      const acc = gate.handle(DUO_B, { op: "answer", id: invite.invite.id, accept: true });
      if (!acc || acc.error) fail("(e) the accept failed: " + JSON.stringify(acc));
      const frame = a.box.filter((m) => m && m.op === "room" && m.room).pop();
      const id = frame.room.id;
      gate.handle(DUO_A, { op: "run" });
      const t0 = Date.now();
      gate.tickRooms(t0);
      gate.tickRooms(t0 + 60000);
      if (!(Number(gate.debugRoom(id).round) >= 1)) fail("(e) the two-human war threw no round");
      gate.beginDrain();
      a.onclose();
      b.onclose();
      gate.flushAll();
      gate = createLobby();
      const back = gate.debugRoom(id);
      if (!back || back.clock !== "running") fail("(e) the restored two-human room is not running: " + JSON.stringify(back && back.clock));
      gate.tickRooms(t0 + 20 * 60 * 1000);
      gate.tickRooms(t0 + 20 * 60 * 1000 + 60 * 1000);
      gate.tickRooms(t0 + 20 * 60 * 1000 + IDLE_MS + 15000);
      const held = gate.debugRoom(id);
      if (held.clock !== "held") fail("(e) the two-human room was not held after the window: " + held.clock);
      // The windows the hold armed are T-034's own, so their expiry decides the war by the rule the
      // sweep already owns. Both seats are gone, so that rule is a no-contest: it must not invent a
      // winner, write a result row or rate anybody (t034_absence arm (f)).
      gate.tickRooms(t0 + 20 * 60 * 1000 + IDLE_MS + 15 * 60 * 1000);
      const ended = gate.debugRoom(id);
      if (!ended || !ended.over) fail("(e) the idle seats' windows expired and the war did not end: " + JSON.stringify(ended && ended.over));
      const rows = selectOrZero("match_results", id);
      if (rows.length) fail("(e) a both-seats-absent war wrote " + rows.length + " match_results rows");
      const ledger = selectOrZero("rating_ledger", id);
      if (ledger.length) fail("(e) a both-seats-absent war wrote " + ledger.length + " ledger rows");
      const result = resultOf(ended.match);
      if (result && result.winner) fail("(e) a both-seats-absent war invented a winner: " + JSON.stringify(result));
    }

  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (savedIdle === undefined) delete process.env.OPENCHQ_IDLE_HOLD_MS;
    else process.env.OPENCHQ_IDLE_HOLD_MS = savedIdle;
    // Only this node's own throwaway store may be removed: when it is the process's pinned store the
    // fd is still live for every later node, and deleting the directory would take their writes with it.
    if (dataRootRef !== dir) rmSync(dir, { recursive: true, force: true });
  }
}
