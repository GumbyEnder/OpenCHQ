// pb810_save_throttle — PB-810 (AC 16385 #3): a held room's row is not rewritten when nothing
// changed. The card's words: "no rooms-row rewrite while the clock is held and the state is
// unchanged", one node test, one mutant that turns it red.
//
// WHY THIS COSTS MONEY ON LIVE. Measured read-only on /data/openchq.sqlite (frodo 16378 §3(b)):
// a 1986 room's state blob is 29,379 B and rooms.saved_at advanced with the round counter, so a
// room nobody is in was writing ~48 KB/s, ~4 GB/day. PB-809 holds an unwitnessed room after five
// minutes; what is left is the op path, where `touch()` writes a HELD room at once ("a held clock
// is a change a player notices"). That is right for a change and wrong for a press that changes
// nothing: on 27cefe3 twenty identical `speed` presses on a held room wrote its row twenty times,
// 29,147 B each, same bytes every time.
//
// WHAT THIS GRADES (each arm is written so cutting the rule reds one of them by name):
//   (a) a held room, 200 beats of the tick pass -> 0 rooms-row writes. The tick never rewrote a
//       held room, and the throttle must not make it start;
//   (b) a held room, 20 presses of the speed button it already sits on -> 0 writes. THIS is the
//       arm the mutant reds: the throttle removed reads 20;
//   (c) the same held room, a press that DOES change the row (speed 1 -> 6) -> exactly 1 write,
//       and the stored row carries it: a throttle that skips real changes is worse than none;
//   (d) an unheld (running) room, 10 repeat `run` presses -> one write each. The clock that is
//       moving keeps its own cadence; the throttle is the held case only.
//
// Writes are counted at the store, not guessed from the room object: `total_changes()` is the
// connection's own count of rows changed, and in each window the only writer is the room save
// (the windows run no round, write no film and touch no other table).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb810_save_throttle";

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
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb810-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  let dataRootRef = null;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const { loadRooms } = await import("../../server/rooms.mjs");

    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    let nextId = 810001;
    function account(handle) {
      insertUser.run(nextId, handle, handle);
      nextId += 1;
      return handle;
    }
    // One account per arm: a seat that still holds a room is refused the next `bot` op
    // ("Leave the current match first"), which would hide the arm being graded.
    const HELD_A = account("pb810_held_a");
    const HELD_B = account("pb810_held_b");
    const HELD_C = account("pb810_held_c");
    const LIVE = account("pb810_live");

    const changes = () => db.prepare("SELECT total_changes() AS n").get().n;
    const storedRow = (id) => loadRooms().find((r) => r.id === id) || null;
    const gateFor = () => createLobby();
    let gate = gateFor();

    // A 1942 solo room, clock running, one round thrown - then the socket closes, which is the
    // PB-134 hold: clock 'held', roomHold true, the pause sentence on the row.
    function heldRoom(handle) {
      const peer = fakePeer();
      gate.join(handle, peer);
      const made = gate.handle(handle, { op: "bot", era: "1942", side: "blue", level: 1 });
      if (!made || made.error) fail("the fixture room was refused: " + JSON.stringify(made));
      const frame = [...peer.box].reverse().find((m) => m && m.op === "room" && m.room);
      if (!frame) fail("no room frame was sent to the seat");
      const id = frame.room.id;
      const ran = gate.handle(handle, { op: "run" });
      if (!ran || ran.error) fail("run was refused: " + JSON.stringify(ran));
      const t0 = Date.now();
      gate.tickRooms(t0);
      gate.tickRooms(t0 + 60000);
      if (!(Number(gate.debugRoom(id).round) >= 1)) fail("the fixture room threw no round");
      peer.onclose();
      const live = gate.debugRoom(id);
      if (live.clock !== "held") fail("the fixture room is not held after its socket closed: " + live.clock);
      return { id, peer, t0 };
    }

    // ---- (a) 200 beats of the tick pass on a held room write nothing -----------------------
    {
      const room = heldRoom(HELD_A);
      const before = changes();
      for (let i = 1; i <= 200; i++) gate.tickRooms(room.t0 + 60000 + i * 50);
      const wrote = changes() - before;
      if (wrote !== 0) {
        fail("(a) 200 beats rewrote a held room's row " + wrote + " times; the tick pass writes no held room");
      }
      if (gate.debugRoom(room.id).clock !== "held") fail("(a) the room stopped being held during the beats");
    }

    // ---- (b) a press that changes nothing writes nothing ----------------------------------
    {
      const room = heldRoom(HELD_B);
      // The first press seeds the row (speed 1 is already its speed, but the note changes from the
      // pause sentence to "Speed 1."). Everything after it is byte-identical.
      const seeded = gate.handle(HELD_B, { op: "speed", speed: 1 });
      if (!seeded || seeded.error) fail("(b) the speed op was refused: " + JSON.stringify(seeded));
      const rowBefore = storedRow(room.id);
      if (!rowBefore) fail("(b) the held room is not in the store");
      const blobBytes = db.prepare("SELECT length(state) AS n FROM rooms WHERE id = ?").get(room.id).n;
      if (!(blobBytes > 1000)) fail("(b) the fixture's state blob is not the live shape: " + blobBytes + " B");
      const before = changes();
      for (let i = 0; i < 20; i++) {
        const same = gate.handle(HELD_B, { op: "speed", speed: 1 });
        if (!same || same.error) fail("(b) a repeat speed op was refused: " + JSON.stringify(same));
      }
      const wrote = changes() - before;
      if (wrote !== 0) {
        fail("(b) 20 presses that change nothing rewrote the held room's row " + wrote
          + " times (" + blobBytes + " B each); a held room saves on a change, not on a press");
      }
      const after = storedRow(room.id);
      if (!after) fail("(b) the held room left the store");
      if (JSON.stringify(after.match) !== JSON.stringify(rowBefore.match)) {
        fail("(b) the held room's stored match changed under a press that changes nothing");
      }
    }

    // ---- (c) a change while held still writes, exactly once --------------------------------
    {
      const room = heldRoom(HELD_C);
      const before = changes();
      const moved = gate.handle(HELD_C, { op: "speed", speed: 6 });
      if (!moved || moved.error) fail("(c) the speed change was refused: " + JSON.stringify(moved));
      const wrote = changes() - before;
      if (wrote !== 1) fail("(c) a real change to a held room wrote " + wrote + " rows, expected exactly 1");
      const row = storedRow(room.id);
      if (!row) fail("(c) the changed held room left the store");
      if (row.speed !== 6) fail("(c) the stored row does not carry the change: speed " + row.speed);
      if (row.clock !== "held") fail("(c) the stored row is not held: " + row.clock);
      // A second press at the new value is a press that changes nothing again: the key moved with
      // the write, so the throttle keeps working after a real save.
      const quiet = changes();
      gate.handle(HELD_C, { op: "speed", speed: 6 });
      if (changes() - quiet !== 0) fail("(c) a repeat of the applied speed rewrote the row again");
    }

    // ---- (d) an unheld room keeps its own cadence -----------------------------------------
    {
      const peer = fakePeer();
      gate.join(LIVE, peer);
      const made = gate.handle(LIVE, { op: "bot", era: "1942", side: "blue", level: 1 });
      if (!made || made.error) fail("(d) the fixture room was refused: " + JSON.stringify(made));
      const frame = [...peer.box].reverse().find((m) => m && m.op === "room" && m.room);
      const id = frame.room.id;
      gate.handle(LIVE, { op: "run" });
      const t0 = Date.now();
      gate.tickRooms(t0);
      gate.tickRooms(t0 + 60000);
      if (gate.debugRoom(id).clock !== "running") fail("(d) the fixture room is not running");
      const before = changes();
      for (let i = 0; i < 10; i++) gate.handle(LIVE, { op: "run" });
      const wrote = changes() - before;
      if (wrote !== 10) {
        fail("(d) a running room's 10 presses wrote " + wrote + " rows; the unheld path is not throttled");
      }
    }

  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (dataRootRef !== dir) rmSync(dir, { recursive: true, force: true });
  }
}
