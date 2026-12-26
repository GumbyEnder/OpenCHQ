// pb978_round_clock_stamps — PB-978: the round clock's two stamp doors, and the server's own
// clock/speed wording. Manual p.33 ("Pause: Press Pause to halt the game. In a two-player game,
// only one player need press Pause to pause the game. Both players must “unpause”"), p.34-35
// ("By pressing Speed Up or Speed Down, you can alter the game from speed 6 down through speed
// 0"), and the tutorial's speed-0 rule (p.8: "You can go all the way down to speed 0 in which
// nothing moves (but you can still give orders) as a kind of alternative pause") are the controls
// this family grades — the server side of them, which is where the round clock is kept.
//
// The two stamp doors are lobby.mjs:2697-2698 (setClock's run stamp: "A started clock begins its
// own round now, not at whatever the last held room left behind") and lobby.mjs:2741-2743
// (setSpeed's rephase: "A change of speed restarts the room's round clock, so a slow round
// already half spent does not make a fast speed look slow for one beat"). The PB-978 census
// (AC1) measured both dark at cut time, and the server's three clock/speed notes with them:
//   - every speed pin sets the speed BEFORE the run (pb809 arms (a)-(d), clock_gate, pb129,
//     pb164) or grades the wire with no timing at all (pb164's page readout, speeds.mjs's table
//     arithmetic), so none of them can see the stamp a running speed change owes;
//   - pb315/pb134 grade the hold handshake (who holds, who is refused) and stop there — no arm
//     grades what the hold-to-run transition does to the round clock;
//   - pb809 pins the rate cap, the one-round-per-due-call no-backlog door, speed 0 passing no
//     time and the peace window throwing no rounds; tick.mjs pins the over/held freeze; pb507/
//     pb642/pb521 pin the peace window, its deadline arithmetic and the expiry announcement;
//     pb199 (AC c)/pb903 pin the over-match clock refusal; PB-304 (d) pins the layout refusal.
//     None of them re-phases a running clock or re-stamps a resumed one.
//   - the server's own notes (speed 0 at lobby.mjs:2744-2746, held at :2676, running at :2700)
//     are what app.js:2847 renders under the monitors; grep at cut time found zero anchors for
//     any of the three strings in web/test or tests/. pb164 grades the PAGE's speed readout, not
//     the server's note. (The held sentence also ships as the room-creation note at :1357/:1936;
//     the hold arm reads it after the hold op, so it grades the setClock door at :2676.)
// So: a refactor that drops the rephase makes every speed change inherit the old grid — a
// half-spent slow round fires the new speed's first round early and the page shows a round jump
// at the button press; a refactor that drops the run stamp makes every resumed room throw a
// banked round on its first beat after Play, so the hold-to-Play transition reads as a burst;
// and note drift silently rewrites the server's own pause/speed wording while every pin stays
// green.
//
// Cited, not re-graded (the rest of the family): the step/no-op speed wire pb129 and pb164; the
// boundary table speeds.mjs; the rate cap and no-backlog door pb809; the handshake pb315/pb134;
// the freeze tick.mjs; the peace window pb507/pb642/pb521 and the unmerged war-status siblings
// pb871/pb956/pb952/pb950/pb967 (peacetime order doors, stale close, decisive capture); the
// PB-517 measurement pb521 quotes (the board sat at TIME LEFT 0:00.0 for nine minutes) — why
// this clock/press family is the player-visible one. Era 1942 for the timing arms: 1986 opens
// at peace, and the peace branch continues before tickMatch, so a peace room throws no rounds to
// count. No new ledger marks of either kind: every arm asserts a round count or a string the
// shipped code already produces.
//
// Arms (each failing by its own token, the pb976/pb593 shape; the two timing arms move real time
// across the door — the doors stamp Date.now() themselves, so the fixture cannot fake the span
// — and count rounds through debugRoom):
//   (p978-speed-rephase)   a running speed 1 room changed to speed 6 throws no round on the beat
//                          after the change (the old grid is dead) and owes exactly one round one
//                          speed-6 round-length after it
//   (p978-play-fresh-beat) a speed-6 room held after a round and resumed throws no round on the
//                          first beat after the second Play (the clock begins its own round now)
//                          and owes one round one round-length after it
//   (p978-speed-0-note)    speed 0 leaves the server's own alternative-pause sentence on the room
//                          note (tutorial p.8: nothing moves, orders still accepted)
//   (p978-hold-note)       a hold leaves "Clock held. The board is waiting for orders."
//   (p978-run-note)        a run leaves "Clock running. Pieces move one cell a round."
//
// What breaks if this node is removed: the rephase and the run stamp have no pin — the two
// doors that keep a speed change and a resume from inheriting the previous room's round grid —
// and the server's clock/speed notes have no pin, so the wording the status line renders can
// drift while the page pins (pb164, pb129) stay green.
//
// Time discipline (pb809's): the lobby store is pinned at import time, so OPENCHQ_WEB_DATA is
// set before lobby.mjs is imported and user ids sit far above the low numbers the other nodes
// mint. The two timing arms sleep real milliseconds: a stamp the product takes itself cannot be
// placed on a synthetic timeline, and the discrimination IS the real span between the run stamp
// and the change. The rephase arm sleeps 700 ms, above the 600 ms speed-6 round with margin;
// the fresh-beat arm sleeps 1600 ms, because the span that discriminates a resume must exceed
// one round length PLUS the pre-hold grid the held stamp leaves behind — 700 ms (exactly one
// speed-6 round) lets a stale grid hide behind the resume, and 1600 ms (2.7x a round) does not.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb978_round_clock_stamps";

const BEAT = 50;           // main.mjs's base beat
const SPEED6_ROUND = 600;  // 0.6 s, the shortest shipped round (config speeds [0,5,3.5,2.4,1.6,1,0.6])
const SLEEP_MS = 700;      // real time across each door, above the 600 ms round with margin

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb978stamps-"));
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
    let nextId = 978101;
    const account = (handle) => { insertUser.run(nextId, handle, handle); nextId += 1; return handle; };
    const A = account("pb978st_a");
    const B = account("pb978st_b");
    const C = account("pb978st_c");
    const D = account("pb978st_d");

    const gate = createLobby();

    function open(handle, era, side, arm) {
      const peer = fakePeer();
      gate.join(handle, peer);
      const made = gate.handle(handle, { op: "bot", era, side, level: 1 });
      const frame = peer.box.filter((m) => m && m.op === "room" && m.room).pop();
      if (!made || made.error || !frame) {
        // A refused room is a fixture catastrophe, not an arm verdict: name the arm and stop.
        throw new Error("(" + arm + ") the " + era + " room was refused: " + JSON.stringify(made));
      }
      return { id: frame.room.id, peer };
    }
    const roundOf = (id) => Number(gate.debugRoom(id).round);
    const noteOf = (id) => String(gate.debugRoom(id).note);

    // ---- (p978-speed-rephase) a running speed change re-phases the round clock ----------------
    {
      const room = open(A, "1942", "blue", "p978-speed-rephase");
      const s1 = gate.handle(A, { op: "speed", speed: 1 });
      want(s1 && !s1.error, "p978-speed-rephase", "speed 1 was refused: " + JSON.stringify(s1));
      const ran = gate.handle(A, { op: "run" });
      want(ran && !ran.error, "p978-speed-rephase", "run was refused: " + JSON.stringify(ran));
      const t0 = Date.now();
      gate.tickRooms(t0 + BEAT);
      want(roundOf(room.id) === 0, "p978-speed-rephase",
        "speed 1 threw a round " + BEAT + " ms after Play; it owes none for " + (5000 - BEAT) + " ms more");
      await sleep(SLEEP_MS);
      const changed = gate.handle(A, { op: "speed", speed: 6 });
      want(changed && !changed.error, "p978-speed-rephase", "speed 6 was refused: " + JSON.stringify(changed));
      const c = Date.now();
      gate.tickRooms(c + 450);
      want(roundOf(room.id) === 0, "p978-speed-rephase",
        "the change fired the old grid's round early: " + roundOf(room.id) + " round(s) by change+450 ms");
      gate.tickRooms(c + 800);
      want(roundOf(room.id) === 1, "p978-speed-rephase",
        "speed 6 owes its own beat from the change: " + roundOf(room.id) + " round(s) by change+" + (SPEED6_ROUND + 200) + " ms");
      gate.handle(A, { op: "leave" });
    }

    // ---- (p978-play-fresh-beat) a resumed clock begins its own round now ----------------------
    {
      const room = open(B, "1942", "blue", "p978-play-fresh-beat");
      const s6 = gate.handle(B, { op: "speed", speed: 6 });
      want(s6 && !s6.error, "p978-play-fresh-beat", "speed 6 was refused: " + JSON.stringify(s6));
      const ran = gate.handle(B, { op: "run" });
      want(ran && !ran.error, "p978-play-fresh-beat", "run was refused: " + JSON.stringify(ran));
      const t0 = Date.now();
      gate.tickRooms(t0 + 650);
      want(roundOf(room.id) === 1, "p978-play-fresh-beat",
        "speed 6 threw " + roundOf(room.id) + " round(s) 650 ms after Play; it owes 1");
      gate.handle(B, { op: "hold" });
      await sleep(1600);
      const p = Date.now();
      const resumed = gate.handle(B, { op: "run" });
      want(resumed && !resumed.error, "p978-play-fresh-beat", "the second Play was refused: " + JSON.stringify(resumed));
      gate.tickRooms(p + 50);
      want(roundOf(room.id) === 1, "p978-play-fresh-beat",
        "Play threw a round on its first beat: " + roundOf(room.id) + " round(s) at resume+50 ms");
      gate.tickRooms(p + 700);
      want(roundOf(room.id) === 2, "p978-play-fresh-beat",
        "the fresh beat is owed one round-length after the second Play: " + roundOf(room.id) + " round(s)");
      gate.handle(B, { op: "leave" });
    }

    // ---- (p978-speed-0-note) the server's alternative-pause sentence --------------------------
    {
      const room = open(C, "1942", "blue", "p978-speed-0-note");
      const set = gate.handle(C, { op: "speed", speed: 0 });
      want(set && !set.error, "p978-speed-0-note", "speed 0 was refused: " + JSON.stringify(set));
      want(noteOf(room.id) === "Speed 0. Orders are accepted; game time does not pass.",
        "p978-speed-0-note", "the speed-0 note reads: " + JSON.stringify(noteOf(room.id)));
      gate.handle(C, { op: "leave" });
    }

    // ---- (p978-run-note) + (p978-hold-note) the server's own clock wording --------------------
    {
      const room = open(D, "1942", "blue", "p978-run-note");
      const ran = gate.handle(D, { op: "run" });
      want(ran && !ran.error, "p978-run-note", "run was refused: " + JSON.stringify(ran));
      want(noteOf(room.id) === "Clock running. Pieces move one cell a round.",
        "p978-run-note", "the run note reads: " + JSON.stringify(noteOf(room.id)));
      gate.handle(D, { op: "hold" });
      want(noteOf(room.id) === "Clock held. The board is waiting for orders.",
        "p978-hold-note", "the hold note reads: " + JSON.stringify(noteOf(room.id)));
      gate.handle(D, { op: "leave" });
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (dataRootRef !== dir) rmSync(dir, { recursive: true, force: true });
  }
  if (fails.length) throw new Error(fails.join("\n"));
}
