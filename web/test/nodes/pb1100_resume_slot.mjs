// PB-1100 — resumed-save slot round characterization: what a slot holds after it is resumed and
// played on (PM #21270, base fa807c4; card vault Dev Tasks/PB-1100).
//
// What fails if this is removed:
//   - the measured resume-slot behavior would be unpinned: a product change that rewrites the slot
//     on resume or on the round tick (the behavior the original MAY have - not verified against
//     the original, needs a DOSBox experiment) would move the served Resume list and the next
//     resume's round with nothing in the suite saying so
//   - the AC3 mutant class (a slot write injected on resume / on the round tick) would have no
//     served path to redden: pb1100_resume_slot_mutants.py grades this pin's arms
//
// The path (measured at base fa807c4; census in
// /mnt/nas/host-ops/openchq/pb1100/ac1-census.md):
//   the `saves` row is written by exactly one function, slots.mjs saveSlot() (INSERT for a new
//   name, UPDATE for an explicit overwrite); its only caller is lobby.mjs saveSlotOp behind
//   POST /api/slots. Resume reads the row read-only (slotFor -> roomFromSlot builds a NEW room and
//   writes the `rooms` store, never `saves`), the round tick writes only the `rooms` store, Quit
//   (ws op "quit" -> leave -> endRoom) deletes the room row, and match end refuses a save. So at
//   base a slot stays at the round it was saved at, however many rounds the resumed war plays, and
//   only an explicit re-save under the same name moves it. That is the characterization below;
//   whether the original autosaves is NOT pinned here (the card says so).
//
// Sequence (one account, one 1986 bot war, clock held at every measurement):
//   save at round N (N=2)  ->  Quit  ->  resume the slot  ->  play to N+k (k=2)
//   ->  (a) Quit  ->  (b) re-open the Resume list  ->  (c) resume again
//   ->  play on k rounds  ->  re-save under the same name (refusal without the flag, overwrite
//   with it).
//
// Arms (the battery grades the exact red set):
//   A  the save baseline: the slot row's round column, body round, body purse and body piece count
//      all equal the saved moment
//   B  resume does not rewrite the slot: the row (every column, state text included) is
//      byte-identical after Quit+resume
//   C  the round tick does not rewrite the slot: the row is identical after play reaches N+k
//   D  Quit does not rewrite the slot: the row is identical after the second Quit
//   E  the Resume list shows the saved moment: round N, the saved purse, the saved piece count
//   F  resume again restores the saved moment: the served room frame's round and purse and the
//      restored room's stored round, piece count and purse all equal the save
//   G  an explicit re-save overwrites: refused without the flag, then the same id carries the new
//      round (column, body and the list's summary)
//   S0 guards (immediate fail, never a silent pass): the room/store/seat preconditions, every
//   refusal that must not happen, the list entries.
//
// Standalone: node web/test/nodes/_only.mjs pb1100_resume_slot.mjs
// In-suite:   OPENCHQ_NODES_ONLY=pb1100_resume_slot.mjs node web/test/run.mjs

export const name = "pb1100_resume_slot";
// Every arm below runs against the suite's live server (plus its SQLite store), so the bare {}
// census ctx cannot grade it; _only.mjs hands this pin the server-backed ctx (PB-1007).
export const requiresWire = true;

const SLOT_NAME = "PB1100 Resume Probe";

function lastRoom(sock) {
  const frames = sock.box.filter((m) => m && m.op === "room" && m.room);
  return frames.length ? frames[frames.length - 1].room : null;
}

// Send, then wait for a frame that arrived after the send (pb205's discipline: the box index is
// read BEFORE the send, so a fast answer cannot be missed and an older frame cannot satisfy it).
async function sendWait(sock, message, pred, label) {
  const mark = sock.box.length;
  sock.send(message);
  const start = Date.now();
  while (Date.now() - start < 15000) {
    for (const frame of sock.box.slice(mark)) if (pred(frame)) return frame;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("pb1100: " + label + " missing; frames: " + JSON.stringify(
    sock.box.slice(mark).map((m) => (m && m.op === "room"
      ? { op: "room", id: m.room && m.room.id, clock: m.room && m.room.clock, round: m.room && m.room.round }
      : m && m.op)),
  ));
}

async function pressWar(sock, label) {
  const frame = await sendWait(sock, { op: "resume_war" },
    (m) => (m.op === "room" && m.room && m.room.peace && m.room.peace.active === false) || m.op === "error",
    label);
  if (frame.op === "error") throw new Error("pb1100: the press was refused: " + frame.error);
  return frame;
}

async function waitRoom(sock, pred, label, from = 0) {
  const start = Date.now();
  while (Date.now() - start < 15000) {
    for (const message of sock.box.slice(from)) {
      if (message && message.op === "room") {
        const value = message.room || null;
        if (pred(value)) return value;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("pb1100: " + label + " missing; frames: " + JSON.stringify(
    sock.box.slice(from).map((m) => (m && m.op === "room"
      ? { op: "room", id: m.room && m.room.id, clock: m.room && m.room.clock, round: m.room && m.room.round }
      : m && m.op)),
  ));
}

// A running clock sends DELTAS between full frames, so a round wait has to read both.
async function waitRound(sock, minRound, label, from = 0) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
    for (const message of sock.box.slice(from)) {
      const round = message && message.op === "room" && message.room
        ? Number(message.room.round)
        : message && message.op === "delta" && message.delta
          ? Number(message.delta.round)
          : null;
      if (round !== null && round >= minRound) return round;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("pb1100: " + label + " did not reach round " + minRound + "; frames: " + JSON.stringify(
    sock.box.slice(from).map((m) => (m && m.op === "room"
      ? { op: "room", id: m.room && m.room.id, clock: m.room && m.room.clock, round: m.room && m.room.round }
      : m && m.op === "delta"
        ? { op: "delta", round: m.delta && m.delta.round, clock: m.delta && m.delta.clock }
        : m && m.op)),
  ));
}

async function api(base, token, pathName, body, method) {
  const res = await fetch(base + pathName, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", cookie: "openchq_session=" + token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

function roomRow(ctx, id) {
  const db = ctx.sqlite();
  try {
    const row = db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(id));
    return row ? JSON.parse(row.state) : null;
  } finally {
    db.close();
  }
}

// The slot row with its state TEXT still raw: arms B/C/D compare the stored bytes, not a parse.
function slotRowRaw(ctx, id) {
  const db = ctx.sqlite();
  try {
    const row = db.prepare(
      "SELECT id, username, name, name_key, era, mode, round, state, war_id, created_at, saved_at FROM saves WHERE id = ?",
    ).get(String(id));
    return row || null;
  } finally {
    db.close();
  }
}

function rowFingerprint(row) {
  if (!row) return "MISSING";
  return JSON.stringify([
    row.id, row.username, row.name, row.name_key, row.era, row.mode,
    row.round, row.war_id, row.created_at, row.saved_at, row.state,
  ]);
}

function rowDiff(before, after) {
  if (!before || !after) return "missing row";
  const moved = [];
  for (const key of ["round", "war_id", "saved_at", "name", "state"]) {
    if (String(before[key]) !== String(after[key])) moved.push(key);
  }
  return moved.length ? "moved columns: " + moved.join(", ") : "no column moved but fingerprint differs";
}

export async function run(ctx) {
  const { fail } = ctx;
  const reds = [];
  const mark = (arm, message) => reds.push(arm + ": " + message);

  const alice = await ctx.register("pb1100_alice");
  const a = ctx.socket(alice.token);
  try {
    await a.wait((m) => m.op === "welcome", "alice's welcome");

    // --- a 1986 bot war, played to round N, clock held, purse and pieces read ---------------
    a.send({ op: "bot", era: "1986", side: "blue" });
    let room = await waitRoom(a, (r) => Boolean(r), "the bot room opened");
    a.send({ op: "speed", speed: 6 });
    await pressWar(a, "hostilities began");
    a.send({ op: "run" });
    const N = 2;
    await waitRound(a, N, "the war played to round " + N);
    const heldFrame = await sendWait(a, { op: "hold" },
      (m) => m.op === "room" && m.room && m.room.clock !== "running", "the clock is held");
    room = heldFrame.room;
    if (!room || !room.id) throw new Error("pb1100: the held frame carried no room");
    const roomId = room.id;
    const savedRound = Number(room.round);
    const purse = Number(room.seat && room.seat.cash);
    const before = roomRow(ctx, roomId);
    if (!before || !before.match) { fail("pb1100 S0: the live room has no store row"); return; }
    const pieceCount = (before.match.pieces || []).length;
    if (!pieceCount) { fail("pb1100 S0: the live match carries no pieces"); return; }
    if (savedRound !== N) { fail("pb1100 S0: the war did not reach round " + N + ", it is at " + savedRound); return; }
    if (!Number.isFinite(purse)) { fail("pb1100 S0: the seat frame carries no purse"); return; }
    if (Number(before.match.sides.blue.cash) !== purse) {
      fail("pb1100 S0: the seat purse " + purse + " and the store purse " + before.match.sides.blue.cash + " differ at save time");
      return;
    }

    // --- save at round N ----------------------------------------------------------------------
    const saved = await api(ctx.base, alice.token, "/api/slots", { name: SLOT_NAME });
    if (saved.status !== 200 || !saved.data.ok) {
      fail("pb1100 S0: the save was refused: " + JSON.stringify(saved.data));
      return;
    }
    const slotId = saved.data.slot.id;
    const p1 = slotRowRaw(ctx, slotId);
    if (!p1) { fail("pb1100 S0: the slot row is missing after the save"); return; }
    let p1State;
    try { p1State = JSON.parse(p1.state); } catch { p1State = null; }
    if (!p1State || !p1State.match) { fail("pb1100 S0: the slot body is not readable JSON"); return; }
    // ARM A: the row says the saved moment.
    if (Number(p1.round) !== savedRound) mark("A", "round column " + p1.round + " is not the saved round " + savedRound);
    if (Number(p1State.match.round) !== savedRound) mark("A", "body round " + p1State.match.round + " is not the saved round " + savedRound);
    if (Number(p1State.match.sides.blue.cash) !== purse) mark("A", "body purse " + p1State.match.sides.blue.cash + " is not the saved purse " + purse);
    if ((p1State.match.pieces || []).length !== pieceCount) mark("A", "body piece count " + (p1State.match.pieces || []).length + " is not the saved count " + pieceCount);

    // --- Quit the saved war, then resume the slot --------------------------------------------
    await sendWait(a, { op: "quit" }, (m) => m.op === "room" && m.room === null, "the first quit's room-null frame");
    const resumed = await api(ctx.base, alice.token, "/api/slots/resume", { id: slotId });
    if (resumed.status !== 200 || !resumed.data.ok || !resumed.data.id) {
      fail("pb1100 S0: the resume was refused: " + JSON.stringify(resumed.data));
      return;
    }
    const resumedRoomId = resumed.data.id;
    if (Number(resumed.data.round) !== savedRound) {
      fail("pb1100 S0: the resume answered round " + resumed.data.round + ", not the saved round " + savedRound);
      return;
    }
    const p2 = slotRowRaw(ctx, slotId);
    // ARM B: resume did not rewrite the slot.
    if (rowFingerprint(p2) !== rowFingerprint(p1)) mark("B", "the slot row moved on resume (" + rowDiff(p1, p2) + ")");

    // --- play the resumed war on to N+k (k = 2) ------------------------------------------------
    await waitRoom(a, (r) => r && r.id === resumedRoomId, "the resumed room frame");
    // The run op answers with the room frame it tells the seat (no ack for an id-less op), so the
    // answer is the error frame or the running-clock room frame. The round wait scans ONLY the
    // frames after this mark: the box still carries the first war's round-4 frames, and a stale
    // frame would satisfy the wait before the resumed room has moved at all.
    const runMark1 = a.box.length;
    const runFrame = await sendWait(a, { op: "run" },
      (m) => m.op === "error" || (m.op === "room" && m.room && m.room.clock === "running"),
      "the run answer on the resumed room");
    if (runFrame.op === "error") {
      fail("pb1100 S0: the resumed war refused the run: " + runFrame.error);
      return;
    }
    const k = 2;
    await waitRound(a, savedRound + k, "play advanced the resumed war by " + k + " rounds", runMark1);
    // Hold the clock before the row is read: a running clock keeps ticking between reads, and a
    // tick landing between two reads would race the comparison (the M-1 mutant's own writes
    // included). A held clock is stable, so C and D grade the writes themselves.
    const held1 = await sendWait(a, { op: "hold" },
      (m) => m.op === "room" && m.room && m.room.clock !== "running", "the clock is held after play-on");
    if (!held1.room) throw new Error("pb1100: the held frame after play-on carried no room");
    const p3 = slotRowRaw(ctx, slotId);
    // ARM C: the round tick did not rewrite the slot.
    if (rowFingerprint(p3) !== rowFingerprint(p2)) mark("C", "the slot row moved during play (" + rowDiff(p2, p3) + ")");

    // --- (a) Quit ------------------------------------------------------------------------------
    await sendWait(a, { op: "quit" }, (m) => m.op === "room" && m.room === null, "the second quit's room-null frame");
    const p4 = slotRowRaw(ctx, slotId);
    // ARM D: Quit did not rewrite the slot.
    if (rowFingerprint(p4) !== rowFingerprint(p3)) mark("D", "the slot row moved on Quit (" + rowDiff(p3, p4) + ")");

    // --- (b) re-open the Resume list -----------------------------------------------------------
    const list = await api(ctx.base, alice.token, "/api/slots");
    if (list.status !== 200 || !list.data.ok) { fail("pb1100 S0: the slot list was refused: " + JSON.stringify(list.data)); return; }
    const entry = (list.data.slots || []).find((s) => s.id === slotId);
    if (!entry) { fail("pb1100 S0: the slot is gone from the Resume list"); return; }
    // ARM E: the list shows the saved moment.
    if (Number(entry.round) !== savedRound) mark("E", "the list round " + entry.round + " is not the saved round " + savedRound);
    if (Number(entry.cash) !== purse) mark("E", "the list purse " + entry.cash + " is not the saved purse " + purse);
    if (Number(entry.pieces) !== pieceCount) mark("E", "the list piece count " + entry.pieces + " is not the saved count " + pieceCount);

    // --- (c) resume again ----------------------------------------------------------------------
    const resumed2 = await api(ctx.base, alice.token, "/api/slots/resume", { id: slotId });
    if (resumed2.status !== 200 || !resumed2.data.ok || !resumed2.data.id) {
      fail("pb1100 S0: the second resume was refused: " + JSON.stringify(resumed2.data));
      return;
    }
    const resumed2RoomId = resumed2.data.id;
    const frame2 = await waitRoom(a, (r) => r && r.id === resumed2RoomId, "the second resume's room frame");
    const store3 = roomRow(ctx, resumed2RoomId);
    if (!store3 || !store3.match) { fail("pb1100 S0: the second resumed room has no store row"); return; }
    // ARM F: the second resume restores the saved moment, not the played-on moment.
    if (Number(frame2.round) !== savedRound) mark("F", "the served resumed round " + frame2.round + " is not the saved round " + savedRound);
    if (Number(frame2.seat && frame2.seat.cash) !== purse) mark("F", "the served resumed purse " + (frame2.seat && frame2.seat.cash) + " is not the saved purse " + purse);
    if (Number(store3.match.round) !== savedRound) mark("F", "the stored resumed round " + store3.match.round + " is not the saved round " + savedRound);
    if ((store3.match.pieces || []).length !== pieceCount) mark("F", "the stored resumed piece count " + (store3.match.pieces || []).length + " is not the saved count " + pieceCount);
    if (Number(store3.match.sides.blue.cash) !== purse) mark("F", "the stored resumed purse " + store3.match.sides.blue.cash + " is not the saved purse " + purse);

    // --- play on in the resumed room, then the explicit re-save --------------------------------
    const runMark2 = a.box.length;
    const runFrame2 = await sendWait(a, { op: "run" },
      (m) => m.op === "error" || (m.op === "room" && m.room && m.room.clock === "running"),
      "the run answer on the second resumed room");
    if (runFrame2.op === "error") {
      fail("pb1100 S0: the second resumed war refused the run: " + runFrame2.error);
      return;
    }
    const liveRound2 = savedRound + k;
    await waitRound(a, liveRound2, "the second resumed war played on", runMark2);
    // The clock runs ~1 round per second at speed 6, so the re-save moment is pinned from a
    // HELD frame, never from a computed round: hold, read the round the seat sees, re-save.
    const held2 = await sendWait(a, { op: "hold" },
      (m) => m.op === "room" && m.room && m.room.clock !== "running", "the clock is held again");
    const reSaveRound = Number(held2.room && held2.room.round);
    if (!Number.isFinite(reSaveRound) || reSaveRound < liveRound2) {
      fail("pb1100 S0: the held frame after the second play-on does not carry round >= " + liveRound2 + ": " + JSON.stringify(held2).slice(0, 200));
      return;
    }
    // The re-save under the same name is refused until the caller asks for the overwrite.
    const refuse = await api(ctx.base, alice.token, "/api/slots", { name: SLOT_NAME });
    if (refuse.status !== 400 || !refuse.data.exists) {
      fail("pb1100 S0: the re-save without the overwrite flag was not refused: " + JSON.stringify(refuse.data));
      return;
    }
    const over = await api(ctx.base, alice.token, "/api/slots", { name: SLOT_NAME, overwrite: true });
    if (over.status !== 200 || !over.data.ok || !over.data.overwritten) {
      fail("pb1100 S0: the explicit re-save was refused: " + JSON.stringify(over.data));
      return;
    }
    if (over.data.slot.id !== slotId) {
      fail("pb1100 S0: the overwrite did not keep the slot's id: " + JSON.stringify(over.data));
      return;
    }
    const p5 = slotRowRaw(ctx, slotId);
    if (!p5) { fail("pb1100 S0: the slot row is missing after the overwrite"); return; }
    // ARM G: the explicit re-save overwrites with the re-save moment.
    if (Number(p5.round) !== reSaveRound) mark("G", "the overwritten round column " + p5.round + " is not the re-save round " + reSaveRound);
    let p5State;
    try { p5State = JSON.parse(p5.state); } catch { p5State = null; }
    if (!p5State || Number(p5State.match.round) !== reSaveRound) {
      mark("G", "the overwritten body round " + (p5State && p5State.match && p5State.match.round) + " is not the re-save round " + reSaveRound);
    }
    const list2 = await api(ctx.base, alice.token, "/api/slots");
    const entry2 = ((list2.data && list2.data.slots) || []).find((s) => s.id === slotId);
    if (!entry2 || Number(entry2.round) !== reSaveRound) {
      mark("G", "the list after the overwrite shows round " + (entry2 && entry2.round) + ", not " + reSaveRound);
    }

    if (reds.length) fail(reds.join(" | "));
  } finally {
    try { a.close(); } catch { /* the suite tears the socket down anyway */ }
  }
}