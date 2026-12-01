// T-034 step 3: an absence can end a war, and only some absences rate one (card §3).
//
// The three ends are PORT DECISIONS, not recovered rules (Shane, room 7660; PM rulings 1-3 in room
// 11510). The original has no ratings at all, so nothing here cites docs/re/ and no number pretends
// to be measured:
//
//   * an EXPLICIT leave of a live human-vs-human war is an abandoned war: the leaver loses,
//     `end_reason = 'abandon'`, and the war is rated;
//   * a socket loss is NOT a loss yet: it opens that seat's grace window (config
//     `rating.disconnectGraceMs`, 120 s). A reconnect inside the window puts the seat back and play
//     continues; expiry ends the war `end_reason = 'disconnect'`, winner = the other side, rated;
//   * both seats gone (both windows up) ends it `end_reason = 'no-contest'`: no winner, not rated,
//     no `match_results` row and no ledger row. Inventing a winner there would be worse than no row.
//
// This module holds the DECISIONS only - which room still has a war to end, which shape of absence
// can end it, who wins, and whether a window is up - so a test can drive them with no lobby, no
// socket and no store. `lobby.mjs` applies them at its three seams (leave, socket close, the clock's
// sweep); `ratingfinish.mjs` already grades whatever rows the end writes, through one reader.

import { ratingConfig } from "./rating.mjs";

// The reasons the card names, in the card's own words.
export const ABSENCE = Object.freeze({
  abandon: "abandon",
  disconnect: "disconnect",
  noContest: "no-contest",
});

export function graceMs() {
  return ratingConfig().disconnectGraceMs;
}

// When a window that opened at `from` is up. The deadline is stored on the room as a wall-clock
// number, so a restart cannot restart the window (a deploy is not the player's absence) and a test
// can move time instead of sleeping two minutes.
export function graceDeadline(from = Date.now()) {
  const at = Number(from);
  return (Number.isFinite(at) ? at : Date.now()) + graceMs();
}

export function graceExpired(deadline, now = Date.now()) {
  const due = Number(deadline);
  const at = Number(now);
  return Number.isFinite(due) && Number.isFinite(at) && due <= at;
}

// Is there a war to end at all? A layout is a setup (PB-304), an over match is already a result.
//
// "Live" is the card's word for a war that has actually started: one round thrown, or a clock that
// was started. A two-human room still sitting on its setup (round 0, never run) is not live, so
// leaving it is the old discard - §2's "any match that never finished" writes nothing, and a rated
// loss for walking away from the mulligan screen would be a rule nobody asked for.
export function liveWar(room) {
  if (!room || typeof room !== "object") return null;
  const match = room.match;
  if (!match || typeof match !== "object" || match.over === true) return null;
  if (room.mode === "layout") return null;
  const round = Number(match.round);
  const started = (Number.isFinite(round) && round >= 1) || room.clock === "running" || match.clock === "running";
  return started ? match : null;
}

// Which absence can end this room's war, and how it grades:
//   `rated` - two human seats on two accounts: an absence is a rated forfeit, and both seats gone is
//             a no-contest;
//   `none`  - a bot seat, a guest seat, the no-opponent seat, one account on both seats, or no live
//             war.
//
// A bot war is deliberately `none` in step 3. The card's §3 also says a bot abandonment is a
// `result = 'loss'` row in `bot_results`, but that table has no writer until step 4, and a bot room
// is the one players leave freely (a save slot resumes over it, PB-205). Ending it here would hold
// the seat with a finished room nobody asked to keep while writing nothing step 4 could not write
// itself from the recorded end. So the bot absence lands with the aggregator, and this commit changes
// only the two-human behaviour the PM ruled on.
export function absenceShape(room) {
  if (!liveWar(room)) return { kind: "none", reason: "not a live war" };
  const blue = room.seats && room.seats.blue;
  const red = room.seats && room.seats.red;
  const blueKind = blue && typeof blue.kind === "string" ? blue.kind : "";
  const redKind = red && typeof red.kind === "string" ? red.kind : "";
  if (blueKind === "human" && redKind === "human") {
    if (String(blue.username ?? "") === String(red.username ?? "")) {
      return { kind: "none", reason: "one account holds both seats" };
    }
    return { kind: "rated" };
  }
  if (blueKind === "bot" || redKind === "bot") {
    return { kind: "none", reason: "a bot war is step 4's bot_results row, not a rated end" };
  }
  return { kind: "none", reason: "no two-account war" };
}

// The side a forfeit awards: always the OTHER seat, named from the side that went absent rather than
// inferred from whichever socket happens to be missing - two absences would otherwise pick a winner
// by iteration order.
export function forfeitWinner(side) {
  return side === "red" ? "blue" : "red";
}

// The whole decision for one absence, as data. `status: 'none'` means "this room cannot be ended by
// an absence" and the caller keeps whatever behaviour it had.
export function absenceEnd(room, side, reason) {
  const shape = absenceShape(room);
  if (shape.kind === "none") return { status: "none", reason: shape.reason };
  if (side !== "blue" && side !== "red") return { status: "none", reason: "no side went absent" };
  const named = reason === ABSENCE.abandon ? ABSENCE.abandon : ABSENCE.disconnect;
  return { status: "forfeit", kind: shape.kind, side, winner: forfeitWinner(side), endReason: named };
}

// Both seats of a rated pair gone, each window up: a no-contest, never a winner.
export function isNoContest(room, expired = []) {
  if (absenceShape(room).kind !== "rated") return false;
  const sides = new Set(expired.filter((side) => side === "blue" || side === "red"));
  return sides.has("blue") && sides.has("red");
}
