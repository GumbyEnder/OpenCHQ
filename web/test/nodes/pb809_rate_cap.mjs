// pb809_rate_cap — PB-809 (b): a room's round rate cannot exceed its speed's own rate, whatever the
// clock or the peace state does. The card asked for this because the live room LOOKED unpaced; the
// measurement says it was not (1.63 rounds/s = 0.6 s a round = speed 6), so this arm exists to keep
// the cap from being lost by a later change rather than to prove a fix.
//
// What breaks if this is removed:
//   (a) the clock advances more rounds than the elapsed time allows at speed 6, or fewer
//       -> red (the base beat stops being the rate);
//   (b) a stalled process fast-forwards a match on the next beat instead of throwing ONE round
//       -> red (lobby.mjs's "exactly one round per due call, and no backlog");
//   (c) speed 0 passes no time at all -> red;
//   (d) the 1986 mandatory-peace window throws rounds while it counts down -> red.
//
// Time is moved by calling tickRooms(now); nothing sleeps. Same store discipline as pb809_idle_hold:
// OPENCHQ_WEB_DATA is set before lobby.mjs is imported, and user ids sit far above the low numbers
// the other nodes mint, because db.mjs pins its store at import time.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb809_rate_cap";

const BEAT = 50;          // main.mjs's base beat
const SPEED6_ROUND = 600; // 0.6 s, the shortest shipped round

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
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb809rate-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  let dataRootRef = null;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    let nextId = 809101;
    const account = (handle) => { insertUser.run(nextId, handle, handle); nextId += 1; return handle; };
    const A = account("pb809rate_a");
    const B = account("pb809rate_b");
    const C = account("pb809rate_c");
    const D = account("pb809rate_d");

    const gate = createLobby();

    function open(handle, era, side) {
      const peer = fakePeer();
      gate.join(handle, peer);
      const made = gate.handle(handle, { op: "bot", era, side, level: 1 });
      if (!made || made.error) fail("the " + era + " room was refused: " + JSON.stringify(made));
      const frame = peer.box.filter((m) => m && m.op === "room" && m.room).pop();
      if (!frame) fail("no room frame was sent");
      return { id: frame.room.id, peer };
    }
    const roundOf = (id) => Number(gate.debugRoom(id).round);

    // ---- (a) 30 s of base beats at speed 6 is ~50 rounds, not 600 --------------------------
    {
      const room = open(A, "1942", "blue");
      if (!gate.handle(A, { op: "speed", speed: 6 }) || gate.handle(A, { op: "speed", speed: 6 }).error) {
        fail("(a) speed 6 was refused");
      }
      const ran = gate.handle(A, { op: "run" });
      if (!ran || ran.error) fail("(a) run was refused: " + JSON.stringify(ran));
      const t0 = Date.now();
      gate.tickRooms(t0);                       // seeds tickedAt
      for (let ms = BEAT; ms <= 30000; ms += BEAT) gate.tickRooms(t0 + ms);
      const rounds = roundOf(room.id);
      const ceiling = Math.floor(30000 / SPEED6_ROUND);   // 50
      if (rounds > ceiling) fail("(a) 30 s of beats threw " + rounds + " rounds at speed 6; the ceiling is " + ceiling);
      if (rounds < ceiling - 1) fail("(a) 30 s of beats threw only " + rounds + " rounds; speed 6 owes " + ceiling);
      gate.handle(A, { op: "leave" });
    }

    // ---- (b) a stalled process throws ONE round on the next beat, not a fast-forward --------
    {
      const room = open(B, "1942", "blue");
      gate.handle(B, { op: "speed", speed: 6 });
      gate.handle(B, { op: "run" });
      const t0 = Date.now();
      gate.tickRooms(t0);
      for (let ms = BEAT; ms <= 3000; ms += BEAT) gate.tickRooms(t0 + ms);
      const before = roundOf(room.id);
      gate.tickRooms(t0 + 3000 + 10 * 60 * 1000);          // a ten-minute stall
      const after = roundOf(room.id);
      if (after - before !== 1) fail("(b) a ten-minute stall moved the round by " + (after - before) + ", not 1");
      gate.handle(B, { op: "leave" });
    }

    // ---- (c) speed 0 passes no time --------------------------------------------------------
    {
      const room = open(C, "1942", "blue");
      gate.handle(C, { op: "speed", speed: 0 });
      const ran = gate.handle(C, { op: "run" });
      if (!ran || ran.error) fail("(c) run at speed 0 was refused: " + JSON.stringify(ran));
      const t0 = Date.now();
      gate.tickRooms(t0);
      for (let ms = BEAT; ms <= 60000; ms += BEAT) gate.tickRooms(t0 + ms);
      const rounds = roundOf(room.id);
      if (rounds !== 0) fail("(c) speed 0 threw " + rounds + " round(s) in 60 s of beats");
      gate.handle(C, { op: "leave" });
    }

    // ---- (d) the 1986 peace window counts down without throwing rounds ---------------------
    {
      const room = open(D, "1986", "blue");
      gate.handle(D, { op: "speed", speed: 6 });
      gate.handle(D, { op: "run" });
      const t0 = Date.now();
      gate.tickRooms(t0);
      for (let ms = BEAT; ms <= 60000; ms += BEAT) gate.tickRooms(t0 + ms);
      const rounds = roundOf(room.id);
      if (rounds !== 0) {
        fail("(d) the 1986 peace window threw " + rounds + " round(s) while it was still counting down");
      }
      gate.handle(D, { op: "leave" });
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (dataRootRef !== dir) rmSync(dir, { recursive: true, force: true });
  }
}
