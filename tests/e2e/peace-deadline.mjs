// PB-642: the harness's mandatory-peace deadline is sized from the COUNTER, not from the display.
//
// The room publishes two different numbers and they are not the same clock:
//   * `peace.units` is the counter itself (DS:0x157E), spent at the measured `unitsPerSecond` =
//     59.17 units/s of WALL time (config/game.json, PB-507);
//   * `peace.seconds` is the DISPLAY, units / displayUnitsPerSecond = units / 63.717, and the
//     original's readout runs at 0.926x wall time (120.0 s shown for a 129.2 s wait; 300.0 s shown
//     for a 323.1 s wait).
// Sizing a wait from the display therefore under-counts by ~2.4% of the window: fine at 2023's
// opening while a 45 s margin outruns the 23 s gap, wrong as a rule, and wrong in the direction that
// reds a healthy leg. The counter is the clock; the display is a label.
//
// Nothing here measures the server. This module is the ARITHMETIC only, so a node test can hold it
// still without a browser (web/test/nodes/pb642_peace_deadline.mjs).

// The measured decrement, used only when the caller has no config. PB-507's number, not a new one.
export const PEACE_RATE_FALLBACK = 59.17;

// The original's display divisor, named so a test can prove the two clocks differ.
export const PEACE_DISPLAY_RATE = 63.717;

// Milliseconds this many counter units take to reach zero. A counter that is absent or not a
// positive number has no deadline (the era has no window: 1942 seeds 0xFFFF), so the caller skips it.
export function peaceDeadlineMs(units, rate = PEACE_RATE_FALLBACK) {
  const u = Number(units);
  const r = Number(rate);
  if (!Number.isFinite(u) || u <= 0) return null;
  if (!Number.isFinite(r) || r <= 0) return null;
  return (u / r) * 1000;
}

// What the display would have said for the same counter, in ms of wall time. Kept for the one place
// that reports both numbers beside each other; never used as a deadline.
export function peaceDisplayMs(units, displayRate = PEACE_DISPLAY_RATE) {
  const u = Number(units);
  const r = Number(displayRate);
  if (!Number.isFinite(u) || u <= 0) return null;
  if (!Number.isFinite(r) || r <= 0) return null;
  return (u / r) * 1000;
}

// The rate the shipped config names. `block` is the object read out of config/game.json
// (`peace`), so a caller that already parsed the file does not parse it twice.
export function peaceRate(block) {
  const r = Number(block && block.unitsPerSecond);
  return Number.isFinite(r) && r > 0 ? r : PEACE_RATE_FALLBACK;
}
