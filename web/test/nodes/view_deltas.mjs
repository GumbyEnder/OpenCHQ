// view_deltas — a round sends the difference, not the room.
//
// What fails if this is removed:
//   - tellRoom frames a seat by comparing with what that seat was last sent -> 1000 rooms pay for
//     the whole board every round
//   - the first frame is a full room                                     -> a fresh page has nothing to patch
//   - a missing round makes the page ask for a sync instead of guessing   -> a dropped frame would
//     leave a wrong board on screen and nobody would know
//
// This test drives a real room over a real socket and merges the deltas itself, then compares the
// merged board with the full frame the server sends when asked. The merged view has to be exactly
// the server's view: a delta that drops a piece is a bug that only shows up after ten minutes of
// play otherwise.

export const name = "view_deltas";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

function merge(state, delta) {
  if (!state) return null;
  const byId = new Map((state.pieces || []).map((piece) => [piece.id, piece]));
  for (const piece of delta.pieces || []) byId.set(piece.id, piece);
  for (const id of delta.gone || []) byId.delete(id);
  const routes = { ...(state.routes || {}), ...(delta.routes || {}) };
  const sites = (state.sites || []).map((site) => {
    const hit = (delta.sites || []).find((change) => change.id === site.id);
    return hit ? { ...site, owner: hit.owner } : site;
  });
  return {
    ...state,
    round: delta.round,
    clock: delta.clock,
    note: delta.note,
    pieces: [...byId.values()],
    routes,
    sites,
    seat: delta.seatChanged ? delta.seat : state.seat,
    capitals: delta.capitalsChanged ? delta.capitals : state.capitals,
  };
}

// The parts of a view this test compares: everything a player sees on the board.
function shape(view) {
  return JSON.stringify({
    round: view.round,
    pieces: (view.pieces || []).map((piece) => [piece.id, piece.x, piece.y, piece.side, piece.kind, piece.state ?? ""]).sort(),
    sites: (view.sites || []).map((site) => [site.id, site.owner ?? null]).sort(),
    seat: view.seat ? [view.seat.cash, view.seat.fuel, view.seat.payIn] : null,
  });
}

export async function run(ctx) {
  const account = await ctx.register("DeltaProbe");
  const sock = ctx.socket(account.token);

  await new Promise((resolve) => {
    if (sock.ws.readyState === 1) return resolve();
    sock.ws.addEventListener("open", () => resolve());
  });
  await sock.wait((m) => m.op === "welcome", "welcome");

  sock.send({ op: "bot", era: "1986", side: "blue" });
  const first = await sock.wait((m) => m.op === "room" && m.room && m.room.round === 0, "the opening frame");
  must(first.op === "room", "the first frame must be the whole room");
  let state = null;

  // PB-521: a 1986 bot room opens at peace and only a human press starts the war, so there is no
  // round - and no delta - until the fixture presses Begin Hostilities.
  sock.send({ op: "resume_war" });
  await sock.wait((m) => m.op === "room" && m.room && m.room.peace && m.room.peace.active === false,
    "hostilities began");
  // The baseline the deltas are merged onto must be the frame the server's own shadow was written
  // from. The room a fresh socket is handed can be built before the seat's fog view settles (the
  // measured 1986 army is spawned after it), so the test asks for a sync and starts from THAT
  // whole room: a piece added between two round-0 frames is otherwise never sent by a delta,
  // because the server's shadow already had it (PB-633: 13 idle red pieces were lost this way).
  sock.box.length = 0;
  sock.send({ op: "sync" });
  const base = await sock.wait((m) => m.op === "room" && m.room && Number(m.room.round) === Number(first.room.round),
    "the baseline sync", 0, 4000);
  must(base && base.room, "a sync must answer with the whole room");
  state = base.room;
  sock.send({ op: "run" });
  const beat = Number(ctx.config.roundSeconds) || 5;
  const deadline = Date.now() + beat * 1000 * 8 + 4000;

  let deltas = 0;
  let frames = 0;
  // Every delta, by the round it belongs to, so the merged board can be replayed to whatever round
  // the sync lands on. The clock keeps running while this test reads; PB-633's 66-piece 1986 board
  // makes a delta the normal frame, so a comparison taken at "the last delta's round" would race.
  const deltaByRound = new Map();
  while (Date.now() < deadline && deltas + frames < 6) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    // splice, not slice+clear: a frame appended between the copy and the clear was dropped on the
    // floor, and a dropped delta leaves the merged board permanently short of the pieces it carried
    // (PB-633's 66-piece 1986 board made that window easy to hit at a 0.14 s round).
    for (const message of sock.box.splice(0)) {
      if (message.op === "delta" && message.delta) {
        deltaByRound.set(Number(message.delta.round), message.delta);
        if (Number(message.delta.round) === Number(state.round) + 1) {
          state = merge(state, message.delta);
          deltas += 1;
        }
      } else if (message.op === "room" && message.room && Number(message.room.round) > Number(state.round)) {
        state = message.room;
        frames += 1;
      }
    }
    must(state, "the page must always have a board");
    if (deltas >= 3) break;
  }

  must(deltas >= 1, "a running room must send deltas, not whole rooms every round (deltas " + deltas + ", full frames " + frames + ")");

  // Freeze the clock first: holding sends the whole room at the round it stopped on, so the frame
  // the merged board is graded against cannot be taken while the match runs on (PB-633's 66-piece
  // board makes deltas the normal frame, and a sync one round late graded a stale merge).
  sock.box.length = 0;
  sock.send({ op: "hold" });
  const full = await sock.wait((m) => m.op === "room" && m.room && m.room.clock === "held" &&
    Number(m.room.round) >= Number(state.round), "the held frame", 0, 6000);
  must(full && full.room, "a hold must answer with the whole room");
  // `state` is the socket's own merge, including any full frame that superseded the delta chain
  // (FULL_EVERY, a clock change, a fog toggle) - the shadow those frames reset is the one the next
  // delta is taken against, so the replay must start from it, not from the opening frame. If the
  // sync landed a round after the last frame the loop saw, replay the recorded deltas onto it.
  let compare = state;
  for (let r = Number(compare.round) + 1; r <= Number(full.room.round); r += 1) {
    const step = deltaByRound.get(r);
    if (!step) { compare = null; break; }
    compare = merge(compare, step);
  }
  if (!(compare && shape(full.room) === shape(compare))) {
    const have = new Set((compare ? compare.pieces : []).map((piece) => piece.id));
    const want = new Set((full.room.pieces || []).map((piece) => piece.id));
    const missing = [...want].filter((id) => !have.has(id));
    const extra = [...have].filter((id) => !want.has(id));
    const seen = (id) => [...deltaByRound.entries()]
      .filter(([, d]) => (d.pieces || []).some((p) => p.id === id) || (d.gone || []).includes(id))
      .map(([r, d]) => r + ((d.gone || []).includes(id) ? "g" : "p"));
    must(false, "the merged board must equal the server's board (state round " + (compare && compare.round) +
      ", held round " + full.room.round + ", deltas " + JSON.stringify([...deltaByRound.keys()]) +
      ", missing " + JSON.stringify(missing.map((id) => id + ":" + seen(id))) +
      ", extra " + JSON.stringify(extra) + ")");
  }

  // A delta must be smaller than the frame it replaces, or it is not a saving.
  const deltaBytes = JSON.stringify({ op: "delta", delta: { round: state.round, clock: state.clock, note: state.note, pieces: [], gone: [], routes: {}, sites: [] } }).length;
  const frameBytes = JSON.stringify({ op: "room", room: full.room }).length;
  must(frameBytes > deltaBytes, "a full frame must be larger than an empty delta");

  sock.close();
}

// PB-1025: wire-class node (census #19953, re-measured at base 3368367). First wire reach
// view_deltas.mjs:55 (register); standalone under _only.mjs at base: TypeError: ctx.register is not a function. Class: registry.
// Declared at END-OF-FILE on purpose: a line inserted above any checked-in ledger anchor in
// this file would shift the anchor and stale the ledger (the PB-1020 EOF rule). The export is
// inert in-suite - runNodeTests never reads it - so in-suite counts cannot move; standalone,
// _only.mjs routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam) instead
// of the raw wire error.
export const requiresWire = true;
