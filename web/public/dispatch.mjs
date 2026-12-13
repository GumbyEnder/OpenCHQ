// PB-774: the round-end dispatch pick's MARKER gate.
//
// The server stamps one unit per side each round (`web/server/dispatch.mjs`, the port of
// FUN_1c0d_0b8a) and ships the computer side's pick to the seat as `dispatch: {side, x, y, round}`.
// The exe's DRAW is gated twice (decompiled.c 9534-9541): the picked unit's owner bits must not be
// the human's, and the order/level word (`0x1552`) must be at least 3. The stamp itself is
// unconditional; only the marker is gated.
//
// Here the human is this page's own seat (`room.you`), so a pick is never drawn for it, and the
// level is the page's own Message Level control (PB-263), which lives in localStorage - which is why
// this test is client-side and the server ships the cell rather than deciding for the page.
//
// The level is read through the Message Level module's own normalizer, so "level 3" means the same
// rung in the control's readout and in this gate.

import { normalizeMessageLevel } from "./messagelevel.mjs";

// `3 <= *(uint *)0x1552` at 9534: level three and only level three (the control has no level above).
export const DISPATCH_MARKER_LEVEL = 3;

// The cell to mark, or null. `state` is the room payload (`room.dispatch`, `room.you`).
export function dispatchMarker(state, level) {
  const pick = state && state.dispatch;
  if (!pick) return null;
  if (normalizeMessageLevel(level) < DISPATCH_MARKER_LEVEL) return null;
  const side = pick.side === "blue" || pick.side === "red" ? pick.side : null;
  if (!side) return null;
  // Never the human's own side: the exe compares the owner bits with the human's, and this page's
  // human is `room.you`.
  if (state.you === side) return null;
  // A cell of null/"" is not cell 0: Number(null) is 0, which would mark the board's corner.
  if (pick.x === null || pick.x === undefined || pick.x === "" ||
      pick.y === null || pick.y === undefined || pick.y === "") return null;
  const x = Number(pick.x);
  const y = Number(pick.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y, side };
}
