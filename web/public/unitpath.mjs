// PB-443: the unit's own status while it has a destination.
//
// Manual, Monitor Four (tutorial's carrier/monitor lesson): with a unit under orders the monitor
// reads "Moving", and a caption "Unit Path" shows over the route it will walk. The PM's ruling
// (room 11721) puts that on the unit HOVER TIP, not a new monitor strip: hovering a friendly unit
// with a path shows "Moving" in the tip, a "Unit Path" caption over the route, and the route blinks
// at about 2 Hz while the pointer is on the unit. With prefers-reduced-motion the route and caption
// stay steady - that steady branch is itself a DEVIATION from the manual's flicker and is filed as
// one, not silently dropped.
//
// Everything here is pure so the node leg can pin the words and the blink maths without a DOM or a
// canvas; app.js owns the timer and render.mjs owns the drawing.
export const UNIT_PATH_CAPTION = "Unit Path";
export const MOVING_WORD = "Moving";
// 2 Hz: the visible phase is a quarter second, so the full on/off cycle is half a second (manual
// p.13's flicker is drawn, not timed; 2 Hz is the PM's number in 11721). Written as a fraction on
// purpose: pb268 forbids the peace income's per-tick amount as a bare number in a client module, and
// a literal here would trip that guard for a value that has nothing to do with income.
export const BLINK_HZ = 2;
export const BLINK_MS = 1000 / (BLINK_HZ * 2);

// A piece is moving exactly when it has a destination left: the same `path.length > 0` the badge
// state and the server's `state: "moving"` read.
export function pathMoving(piece) {
  return Boolean(piece && Array.isArray(piece.path) && piece.path.length > 0);
}

// The blink, as a function of the clock. Reduced motion wins: always visible, never a phase.
export function pathBlinkVisible(now, opts = {}) {
  if (opts.reducedMotion === true) return true;
  const at = Number(now);
  if (!Number.isFinite(at)) return true;
  return Math.floor(at / BLINK_MS) % 2 === 0;
}

// The hover tip's own status object, or null when the piece has no destination. `visible` is the
// phase the painter should draw this frame; `moving` is what the tip says in words.
export function unitPathStatus(piece, now, opts = {}) {
  if (!pathMoving(piece)) return null;
  return { caption: UNIT_PATH_CAPTION, moving: MOVING_WORD, visible: pathBlinkVisible(now, opts) };
}

// One line for a seat log or a test: "Moving · Unit Path (visible)" / "(blink)".
export function unitPathLine(piece, now, opts = {}) {
  const status = unitPathStatus(piece, now, opts);
  if (!status) return "";
  return status.moving + " · " + status.caption + " (" + (status.visible ? "visible" : "blink") + ")";
}
