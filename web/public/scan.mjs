// Intel scan: the original's sweeping bar, measured (Q51, T-022).
//
// Evidence: DOSBox capture of the 1990 original, 450 frames at 10 fps, purchase of "Intel Scan"
// at 1986/BLUE vs computer. Measured from the frames (harness: agents/game/harness/q51-final.py,
// result local/q51/q51-result.json):
//   - one bar, 40 capture px wide on the 624 px capture map = 20 of the board's 320 columns;
//   - leading edge 39.36 px/s on the 624 px capture map (X0..X1 = 200..824) = 20.2 cells/s on the
//     board's 320 columns, i.e. one crossing in 15.85 s (fixture fit, RMSE 2.08 px over 161 frames);
//   - 29 single-run red units tracked: visible 1.00-1.10 s each (median 1.00), and every one went
//     out between 0.21 s before and 0.03 s after the trailing edge cleared its cells -- no
//     measurable persistence past the bar at 10 fps granularity. The ~1 s an earlier note saw
//     was the bar's own dwell over the unit, not a linger after it.
// So the reveal is bar-local: a unit is drawn only while the bar covers it.
//
// Pure maths, no canvas and no clock of its own, so the node test can pin the numbers.

export const SCAN = Object.freeze({
  boardW: 320,
  barCells: 20,
  crossSeconds: 15.85,
  holdSeconds: 1.0,
  shade: "rgba(16, 18, 22, 0.62)",
  barInk: "#dff6ff",
  barEdge: "rgba(223, 246, 255, 0.35)",
});

// The measured constants scaled to whatever board the room is playing on: the ratio is what the
// capture proves, not the pixel count.
export function scanSpec(boardW = SCAN.boardW) {
  const width = Math.max(1, Math.floor(Number(boardW) || SCAN.boardW));
  const barCells = Math.max(1, Math.round((SCAN.barCells * width) / SCAN.boardW));
  const cellsPerSecond = width / SCAN.crossSeconds;
  return {
    boardW: width,
    barCells,
    crossSeconds: SCAN.crossSeconds,
    cellsPerSecond,
    // The dwell over one unit is bar width / speed: constant in time, because both scale with the
    // board. Kept here so the card's "~1 s" is a computed value, not a second constant.
    holdSeconds: barCells / cellsPerSecond,
  };
}

// State at a wall-clock instant. `startedAt` and `now` are ms; negative elapsed clamps to 0 so a
// frame that arrives before the animation is armed draws the bar at the left edge, not off-board.
export function scanState(startedAt, now, boardW = SCAN.boardW) {
  const spec = scanSpec(boardW);
  const elapsed = Math.max(0, (Number(now) || 0) - (Number(startedAt) || 0)) / 1000;
  const lead = elapsed * spec.cellsPerSecond;
  const trail = lead - spec.barCells;
  return {
    spec,
    elapsed,
    lead,
    trail,
    // The pass is over when the trailing edge has left the right of the board.
    done: trail >= spec.boardW,
    progress: Math.min(1, Math.max(0, lead / spec.boardW)),
  };
}

// Is column `x` under the bar? The bar starts fully off the left of the board and leaves fully off
// the right, so it is not clamped: clipping it to the board would reveal the left edge a fifth of
// a second early and the right edge early by the same amount. X wraps, so a bar straddling the
// seam is tested by distance along the wrap rather than by a plain interval compare.
export function scanCovers(x, state, boardW) {
  if (!state || !state.spec) return false;
  const width = Math.max(1, Math.floor(Number(boardW) || state.spec.boardW));
  const n = ((Math.trunc(Number(x) || 0) % width) + width) % width;
  const trail = state.trail;
  const span = state.spec.barCells;
  if (!Number.isFinite(trail)) return false;
  const d = (((n - trail) % width) + width) % width;
  return d <= span;
}

// A remake round ticks in real time while the pass is still running. The original's scan is
// continuous, so a pass that has STARTED finishes even across a round boundary (PM ruling on
// room 7630); only a pass whose trailing edge has already left the board is dropped with the
// round. Returns true = keep the armed pass.
export function scanKeepsAcrossRound(scan, round, now, boardW) {
  if (!scan) return false;
  const width = Math.max(1, Math.floor(Number(boardW) || Number(scan.boardW) || SCAN.boardW));
  if (Number(round) === Number(scan.round)) return true;
  return !scanState(scan.startedAt, now, width).done;
}

// PB-400: a pass lives in a room, so the page keeps one only while that room still exists. A quit is
// answered with `room: null` (lobby endRoom), and there is then no board to finish the sweep on: the
// round compare dereferenced `null.round`, and the snapshot merge one line below would have thrown on
// `null.pieces` had the first been patched alone. One predicate answers both, so a caller cannot fix
// the first throw and walk into the second.
export function scanKeepsItself(scan, room, now) {
  if (!scan) return false;
  if (!room) return false;
  return scanKeepsAcrossRound(scan, room.round, now, scan.boardW);
}

// The server's intel reveal is per round and the measured pass is 15.85 s, so the room can stop
// carrying the scanned enemy before the bar has crossed the map. The pass keeps its own snapshot of
// what the reveal put on the board: merged at the ack and on every room message while it runs, and
// drawn bar-locally by render.mjs until the pass is over (T-022, room 7650).
export function scanAddPieces(scan, pieces, own) {
  if (!scan || !Array.isArray(pieces)) return scan;
  scan.intelPieces = Array.isArray(scan.intelPieces) ? scan.intelPieces : [];
  const have = new Set(scan.intelPieces.map((piece) => piece && piece.id));
  const ids = scan.intelIds;
  const has = !ids ? () => false : typeof ids.has === "function" ? (id) => ids.has(id) : (id) => ids.includes(id);
  for (const piece of pieces) {
    if (!piece || piece.side === own || have.has(piece.id) || !has(piece.id)) continue;
    have.add(piece.id);
    scan.intelPieces.push({ ...piece });
  }
  return scan;
}

// A unit is drawn when the bar covers its column. Enemy units a seat can already see by sight are
// not this gate's business: the caller keeps those out of `intelIds`.
export function scanReveals(piece, state, boardW) {
  if (!piece || !Number.isFinite(Number(piece.x))) return false;
  return scanCovers(piece.x, state, boardW);
}

// ---- the board's draw list: ONE gate, read by the painter and by the E2E hook ---------------
// PB-394 re-cut (frodo 11162, PM 11163). The gate itself is unchanged from T-022; what changed is
// where it lives. It was in render.mjs, and the E2E hook re-derived it inline with the wrong
// argument (it passed scanOpts() as `opts`, so `opts.scan` was undefined and the gate returned every
// enemy in view). `drawn` then reported the payload's enemies instead of the painter's, and the live
// leg's two painter arms graded the payload. It lives here now, pure and beside scanReveals, so
// there is one producer and no call shape for a caller to get wrong.
//
// Own pieces always pass; a piece the seat can see by sight always passes; a unit that is on the
// board only because of the scan passes while the bar covers its column and is gone again once the
// bar has left it.
export function drawnPieces(pieces, scan, own) {
  const list = Array.isArray(pieces) ? pieces : [];
  if (!scan || !scan.state || !scan.intelIds) return list;
  const ids = scan.intelIds;
  const has = typeof ids.has === "function" ? (id) => ids.has(id) : (id) => ids.includes(id);
  const drawn = list.filter((piece) => {
    if (!piece) return false;
    if (own && piece.side === own) return true;
    if (!has(piece.id)) return true;
    if (scan.state.done) return false;
    return scanReveals(piece, scan.state, scan.state.spec.boardW);
  });
  // The server's reveal is per round, but the measured pass is 15.85 s and a round is shorter
  // than that, so the room stops carrying the scanned enemy before the bar has crossed the map.
  // The pass holds its own snapshot of what the scan revealed (`scan.pieces`) and draws those,
  // still bar-locally, until it is over (T-022, room 7650).
  const snapshot = Array.isArray(scan.pieces) ? scan.pieces : [];
  if (scan.state.done || !snapshot.length) return drawn;
  const present = new Set(list.filter(Boolean).map((piece) => piece.id));
  for (const piece of snapshot) {
    if (!piece || present.has(piece.id)) continue;
    if (own && piece.side === own) continue;
    if (scanReveals(piece, scan.state, scan.state.spec.boardW)) drawn.push(piece);
  }
  return drawn;
}

// The enemy projection of the painter's own list: what window.__chq.scan().drawn reports. A leg can
// compare it to `pieces` (the payload's enemies) and to the painter's set, which is the whole point
// of reporting it.
export function drawnEnemyIds(pieces, scan, own) {
  return drawnPieces(pieces, scan, own)
    .filter((piece) => piece && piece.side !== own)
    .map((piece) => piece.id);
}

// The older call shape, kept for the painter's callers and T-022's pin: (pieces, { scan, own }).
export function scanVisiblePieces(pieces, opts = {}) {
  return drawnPieces(pieces, opts.scan, opts.own);
}

// ---- PB-394: the bar's x, per round -------------------------------------------------------
// The pass is measured in real seconds (15.85 s) and a remake round is `roundSeconds` (5 s at the
// shipped speed), so one pass spans 3.17 rounds of the map and 3.37 rounds until its trailing edge
// clears the right edge. "Per round" is therefore a real question with a real answer, and a leg
// should read it from here instead of re-typing 320 / 15.85 / 20 and re-deriving the clock.
//
// Everything below is pure maths on the same scanSpec the painter and the server already use, so
// the page's E2E hook and the node pin cannot disagree about where the bar is.

// The measured sweep, expressed in rounds as well as seconds.
export function scanSweep(boardW = SCAN.boardW, roundSeconds = 5) {
  const spec = scanSpec(boardW);
  const round = Number(roundSeconds) > 0 ? Number(roundSeconds) : 5;
  // The leading edge crosses the map in `crossSeconds`; the pass is only over when the trailing
  // edge has cleared the right edge, which is `barCells` later. Both are reported: they are two
  // different questions ("how long does the reveal take" vs "how long does the shade last").
  const leadSeconds = spec.boardW / spec.cellsPerSecond;
  const passSeconds = (spec.boardW + spec.barCells) / spec.cellsPerSecond;
  return {
    boardW: spec.boardW,
    barCells: spec.barCells,
    crossSeconds: spec.crossSeconds,
    cellsPerSecond: spec.cellsPerSecond,
    roundSeconds: round,
    leadSeconds,
    passSeconds,
    leadRounds: leadSeconds / round,
    passRounds: passSeconds / round,
  };
}

// One row per round the pass is live in, with the bar's x at that round's edge. Row 0 is the round
// the pass was bought in, sampled at the instant it was armed (lead 0, the bar still off the left
// edge) -- the page knows `startedAt` and the round stamp, and nothing else is needed.
//
// `round` is the room's own round number (base + k), `lead`/`trail` are cell columns, and `done`
// is the pass's own end test at that instant. The last row is the pass's end instant, so a reader
// always gets the terminal state without guessing whether the sweep outlived its last round.
export function scanRoundTrace(startedAt, round0, roundSeconds, boardW = SCAN.boardW) {
  const sweep = scanSweep(boardW, roundSeconds);
  const start = Number(startedAt) || 0;
  const base = Math.trunc(Number(round0) || 0);
  const roundMs = sweep.roundSeconds * 1000;
  const rows = [];
  for (let k = 0; k * sweep.roundSeconds < sweep.passSeconds; k += 1) {
    const atMs = start + Math.round(k * roundMs);
    const state = scanState(start, atMs, sweep.boardW);
    rows.push({
      round: base + k,
      atMs,
      elapsed: state.elapsed,
      lead: state.lead,
      trail: state.trail,
      done: state.done,
    });
  }
  const endMs = start + Math.round(sweep.passSeconds * 1000);
  const endState = scanState(start, endMs, sweep.boardW);
  rows.push({
    round: base + rows.length,
    atMs: endMs,
    elapsed: endState.elapsed,
    lead: endState.lead,
    trail: endState.trail,
    done: true,
    passEnd: true,
  });
  return { sweep, rows };
}
