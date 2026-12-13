// The round-end dispatch pick. Owner: A1.
//
// The original's `FUN_1c0d_0b8a` (`1c0d:0b8a`, decompiled.c 9478-9523) sweeps the 100 piece slots
// and, per owner side, keeps ONE unit: the one that is occupied, whose report settle counter
// (`0xd16`) is idle, that is NOT a submarine and that MOVED in this pass, with the largest kind
// nibble. `FUN_1c0d_0c40` (`9526-9545`) then stamps that unit's counter to 10 - unconditionally,
// with no log line - and, only when the unit is not the human's and the order/level word (`0x1552`)
// is at least 3, draws a marker at its cell. It acquires nothing: no `0xbde` write appears anywhere
// in the window, so "dispatch pick" names the marker and the quiet stamp, not a target.
//
// See docs/re/COMBAT.md's round-end dispatch section and Dev Tasks/PB-773 for the full read. This
// module is the port of it:
//
//   * four tests: occupied, `reportQuiet === 0` (its own settle counter is idle), not a submarine
//     (the exe's `& 0xf != 7`), and `(0xc46 & 7) != 0` - the ACTIVITY counter, read as the union
//     over the piece's enemy seats (view.mjs `sightCounterUnion`): some enemy eye holds this piece,
//     i.e. it was seen or active within six tick steps. It is NOT movement (PM 15781 item 4, frodo
//     15770's byte read): the mask 7116/7525 read is PB-734's aging counter, and the mover never
//     writes it.
//   * largest kind, STRICT, so of two equal kinds the earlier slot wins. The port's slot order is
//     `match.pieces` order - the array is append-only for the life of a match, so index order is
//     the exe's scan order.
//   * the stamp is `reportQuiet = 10` plus `reportRound` and NOTHING else (see stampDispatch).
//   * one pick per side per round. The exe runs this at the end of a sweep that ended idle; the port
//     has no sweep, so the honest mapping is one pass per round (PB-773 §5).
//
// COST: the pick is DERIVED and never enters the saved room. It lives in a WeakMap keyed by the
// match object, the shape tick.mjs already uses for the city index, because a field on `match` is
// packed, JSON-stringified and bound into SQLite on every save. On the 1000-room bench that field
// priced the round arm's headroom at 10.6x -> 9.7x over four interleaved A/B pairs, under the 10x
// floor, for a marker that lasts one round. A reloaded room simply has no pick until its next
// round, which is also what a round-scoped draw does.
//
// The exe's kind nibble is read through combat.mjs's `numericKindOf`, which is the port's one
// reading of `0x906 & 0xf` (PB-202/PB-608/PB-762 all fold a transport's cargo kind the same way).
// Kind 0 is not a slotted kind: aircraft carry 0 in this port and the exe's 0x906 array holds map
// units, so a 0 never wins the pick (and is never stamped).

import { numericKindOf } from "./combat.mjs";
import { sightCounterUnion } from "./view.mjs";

// `0xd16 = 10` at decompiled.c 9532. Same constant as log.mjs's REPORT_QUIET_VISITS, kept in one
// place per writer so a change to one is a visible edit, not a silent divergence.
export const DISPATCH_QUIET_VISITS = 10;
// `(byte[0x906+i] & 0xf) != 7` at 9496: the submarine kind, which never takes the pick.
export const SUBMARINE_KIND = 7;
// The level word's floor for the DRAW (`3 <= *(int*)0x1552`, 9534). The stamp ignores it.
export const DISPATCH_MARKER_LEVEL = 3;

// match -> { round, blue: record|null, red: record|null }. Derived, in memory, never saved.
const PICKS = new WeakMap();

// ONE reading of the exe's fourth qualifier, `(byte[0xc46+i] & 7) != 0`, so the walk and the
// predicate can never disagree and a mutant has one anchor (PM 15781 item 4).
function hasEnemyEye(match, piece) {
  return sightCounterUnion(match, piece) !== 0;
}

function sideOf(piece) {
  return piece && (piece.side === "blue" || piece.side === "red") ? piece.side : null;
}

// The four tests of 9496-9497: occupied, `reportQuiet === 0` (its own settle counter is idle), not
// a submarine (the exe's `& 0xf != 7`), and moved this round (`0xc46 & 7`). A piece that fails any
// of them is not a candidate. The ORDER here is cheapest-first, not the exe's: all four are
// required, none of them mutates anything, and reading the kind only for a piece that moved keeps
// the per-round walk off the kind table for the pieces standing still (most of them). `kind` is
// passed in when the caller already read it (one read per piece).
export function dispatchEligible(match, piece, kind = null) {
  if (!piece) return false;
  if (!sideOf(piece)) return false; // occupied
  if (Number(piece.reportQuiet) > 0) return false; // 0xd16 idle
  if (!hasEnemyEye(match, piece)) return false; // 0xc46 & 7 == 0: no enemy eye holds it
  const code = kind === null ? numericKindOf(piece) : kind;
  if (code === SUBMARINE_KIND) return false; // never a submarine
  if (code <= 0) return false; // not a slotted kind (see the header)
  return true;
}

// One side's pick, as a slot index, or null. Strict `>` keeps the EARLIER slot on a tie, which is
// what `local_e[side] < local_c` does at 9500-9506.
export function dispatchSlot(match, side, round) {
  if (!match || !Array.isArray(match.pieces)) return null;
  let best = null;
  let bestKind = -1;
  for (let slot = 0; slot < match.pieces.length; slot++) {
    const piece = match.pieces[slot];
    if (sideOf(piece) !== side) continue;
    if (!dispatchEligible(match, piece)) continue;
    const kind = numericKindOf(piece);
    if (bestKind < kind) {
      bestKind = kind;
      best = slot;
    }
  }
  return best;
}

// Stamp one side's pick. `0xd16 = 10` and no log line: this mutates the piece and reports the pick,
// nothing else. Returns the record the view reads, or null when the side had no candidate.
//
// The stamp also writes `reportRound`. That is not a report: the exe runs this at the END of the
// sweep (4596-4603), AFTER the pass in which the unit's own acquisition/engagement reports were
// printed, so the pick silences the NEXT ten visits and never the round it was made in. The port
// builds a round's log once, after the tick, so `reportReady` (`log.mjs`) is what would hold this
// round's line - and `reportRound === round` is exactly its "this piece has already reported this
// round" fact. Without it a carrier picked in round 1 lost the "spotted" line it had earned, which
// `pb460_carrier_spotted` reddened. `stampReport` is still not called: nothing printed.
export function stampDispatch(match, side, round, slot) {
  const piece = match.pieces[slot];
  piece.reportQuiet = DISPATCH_QUIET_VISITS;
  piece.reportRound = Number(round) || 0;
  return {
    side,
    slot,
    pieceId: piece.id === undefined ? null : piece.id,
    kind: numericKindOf(piece),
    x: Number(piece.x),
    y: Number(piece.y),
    round: Number(round) || 0,
  };
}

// The whole pass: at most one pick per side per round, stamped, recorded OFF the match. ONE walk of
// the piece list (the exe's sweep is one walk too), with the kind read once per piece. Nothing is
// pushed into the round's events: the exe prints no line for this, and a line would invent a report
// the original never shows (PB-773 §5).
export function dispatchPicks(match) {
  if (!match || !Array.isArray(match.pieces)) return null;
  const round = Number(match.round) || 0;
  const pieces = match.pieces;
  const picks = { round, blue: null, red: null };
  let bestBlue = -1;
  let bestRed = -1;
  for (let slot = 0; slot < pieces.length; slot += 1) {
    const piece = pieces[slot];
    const side = sideOf(piece);
    if (!side) continue;
    if (Number(piece.reportQuiet) > 0) continue;
    // The counter first: on a board of eight pieces only the ones an enemy seat holds can win, so
    // the kind table is read a couple of times per round instead of eight. Same four tests, no
    // observable difference.
    if (!hasEnemyEye(match, piece)) continue;
    const kind = numericKindOf(piece);
    if (kind === SUBMARINE_KIND) continue;
    if (kind <= 0) continue;
    if (side === "blue") {
      if (bestBlue < kind) {
        bestBlue = kind;
        picks.blue = slot;
      }
    } else if (bestRed < kind) {
      bestRed = kind;
      picks.red = slot;
    }
  }
  // Stamp after the walk, so a stamp can never be re-read as a candidate.
  for (const side of ["blue", "red"]) {
    const slot = picks[side];
    if (slot === null) continue;
    picks[side] = stampDispatch(match, side, round, slot);
  }
  PICKS.set(match, picks);
  return picks;
}

// The ROUND END, which is where the port calls the pick (lobby.mjs, immediately after the seat logs
// are built). The exe's call site is at the end of a sweep that ended IDLE: a round in which any
// report line was printed takes NO pick, whatever moved. `match.reportsThisRound` is written only
// by log.mjs's `stampReport` (one per printed report) and is read-and-zeroed HERE, so the fence is
// exactly one round wide and a round that does not pick leaves it clean for the next one.
//
// ORDER, named because it is the one thing a reviewer has to agree with: build the round's logs
// first, then this. The port builds a round's lines after the tick, so a fence read inside the tick
// would see the PREVIOUS round's count - one round late, and the wrong sentence in the room. The
// counter is not packed (`history.packMatch` whitelists its keys), so a reloaded room starts at 0
// and its first round-end pick runs unfenced; a round-scoped draw does the same after a reload.
export function dispatchRoundEnd(match) {
  if (!match || !Array.isArray(match.pieces)) return null;
  const reports = Number(match.reportsThisRound) || 0;
  match.reportsThisRound = 0; // read, then zeroed: never carried into the next round
  if (reports > 0) return null; // a reporting round picks nothing, even though units moved
  return dispatchPicks(match);
}

// The pick recorded for this match, or null. Read-only: the view calls this per beat.
export function dispatchPicksOf(match) {
  return (match && PICKS.get(match)) || null;
}

// What the seat's view may draw: the ENEMY side's pick, and only when that side is the computer's.
// A human opponent's pick is never named - the exe's own gate is "the owner bits are not the human"
// (0xc350), and in a two-human room every seat is a human. Shape it here so the wire carries one
// object, not the whole match's record.
export function dispatchForSeat(match, side) {
  if (!match) return null;
  if (side !== "blue" && side !== "red") return null;
  const picks = PICKS.get(match);
  if (!picks) return null;
  const far = side === "blue" ? "red" : "blue";
  const pick = picks[far];
  if (!pick) return null;
  // `botSide` is how the server already spells "this seat is the computer's" (bot.mjs's seatKind).
  if (match.botSide !== far) return null;
  return { side: far, x: pick.x, y: pick.y, round: pick.round };
}
