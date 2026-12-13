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
//   * four tests, in the exe's own order: occupied, `reportQuiet === 0` (its own settle counter is
//     idle), not a submarine (the exe's `& 0xf != 7`), and moved this round (`movedRound` is the
//     port's `0xc46 & 7`, written by move.mjs on the round a piece steps).
//   * largest kind, STRICT, so of two equal kinds the earlier slot wins. The port's slot order is
//     `match.pieces` order - the array is append-only for the life of a match, so index order is
//     the exe's scan order.
//   * the stamp is `reportQuiet = 10` and NOTHING else. `log.mjs`'s `stampReport` also writes
//     `reportRound`, which would let the piece report in THIS round - the exe's quiet stamp must not
//     do that, so this is a separate writer rather than a call into the log module.
//   * one pick per side per round. The exe runs this at the end of a sweep that ended idle; the port
//     has no sweep, so the honest mapping is one pass per round (PB-773 §5).
//
// The exe's kind nibble is read through combat.mjs's `numericKindOf`, which is the port's one
// reading of `0x906 & 0xf` (PB-202/PB-608/PB-762 all fold a transport's cargo kind the same way).
// Kind 0 is not a slotted kind: aircraft carry 0 in this port and the exe's 0x906 array holds map
// units, so a 0 never wins the pick (and is never stamped).

import { numericKindOf } from "./combat.mjs";

// `0xd16 = 10` at decompiled.c 9532. Same constant as log.mjs's REPORT_QUIET_VISITS, kept in one
// place per writer so a change to one is a visible edit, not a silent divergence.
export const DISPATCH_QUIET_VISITS = 10;
// `(byte[0x906+i] & 0xf) != 7` at 9496: the submarine kind, which never takes the pick.
export const SUBMARINE_KIND = 7;
// The level word's floor for the DRAW (`3 <= *(int*)0x1552`, 9534). The stamp ignores it.
export const DISPATCH_MARKER_LEVEL = 3;

const SIDES = ["blue", "red"];

function sideOf(piece) {
  return piece && (piece.side === "blue" || piece.side === "red") ? piece.side : null;
}

// The four tests of 9496-9497, in the exe's order. A piece that fails any of them is not a
// candidate at all.
export function dispatchEligible(piece, round) {
  if (!piece) return false;
  if (!sideOf(piece)) return false; // occupied
  if (Number(piece.reportQuiet) > 0) return false; // 0xd16 idle
  const kind = numericKindOf(piece);
  if (kind === SUBMARINE_KIND) return false; // never a submarine
  if (kind <= 0) return false; // not a slotted kind (see the header)
  return Number(piece.movedRound) === Number(round); // moved this pass
}

// One side's pick, as a slot index, or null. Strict `>` keeps the EARLIER slot on a tie, which is
// what `local_e[side] < local_c` does at 9500-9506.
export function dispatchSlot(match, side, round) {
  if (!match || !Array.isArray(match.pieces)) return null;
  let best = null;
  let bestKind = -1;
  for (let slot = 0; slot < match.pieces.length; slot++) {
    const piece = match.pieces[slot];
    if (!dispatchEligible(piece, round)) continue;
    if (sideOf(piece) !== side) continue;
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

// The whole pass: at most one pick per side per round, stamped and recorded on the match so the
// seat's view can draw the marker for the side that is not the human's. Nothing is pushed into the
// round's events: the exe prints no line for this, and a line would invent a report the original
// never shows (PB-773 §5).
export function dispatchPicks(match) {
  if (!match || !Array.isArray(match.pieces)) return null;
  const round = Number(match.round) || 0;
  const picks = { round, blue: null, red: null };
  for (const side of SIDES) {
    const slot = dispatchSlot(match, side, round);
    if (slot === null) continue;
    picks[side] = stampDispatch(match, side, round, slot);
  }
  match.dispatch = picks;
  return picks;
}

// What the seat's view may draw: the ENEMY side's pick, and only when that side is the computer's.
// A human opponent's pick is never named - the exe's own gate is "the owner bits are not the human"
// (0xc350), and in a two-human room every seat is a human. Shape it here so the wire carries one
// object, not the whole match.dispatch record.
export function dispatchForSeat(match, side) {
  if (!match || !match.dispatch) return null;
  if (side !== "blue" && side !== "red") return null;
  const pick = match.dispatch[side === "blue" ? "red" : "blue"];
  if (!pick) return null;
  const far = side === "blue" ? "red" : "blue";
  // `botSide` is how the server already spells "this seat is the computer's" (bot.mjs's seatKind).
  if (match.botSide !== far) return null;
  return { side: far, x: pick.x, y: pick.y, round: pick.round };
}
