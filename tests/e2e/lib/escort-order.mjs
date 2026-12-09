// PB-652 (tests only): the escort arm's kernel, in one place so a node fixture can grade it with
// no browser and the live full-match leg can drive the page with the same arithmetic.
//
// The card is the (ii) arm of PB-640: op:"escort" travelling with the cargo. Nothing here is a
// product byte. What the arm has to establish, in the card's own words:
//   * the order is the page's Escort button and the server's op:"escort" - so the ship and the
//     transport are LINKED in the room view the seat reads (ship.escorting, transport.escortedBy);
//   * the escort travels WITH the cargo: every round its path is the transport's own next step,
//     one cell, pace 1 - never a route of its own (escort.mjs followEscorts' own words: "the
//     follower moves one cell a round like every other piece: it takes the transport's own next
//     step, so an escort never finds a route of its own");
//   * a refused transport route is graded on the sentence the SERVER prints (move.mjs planOrder,
//     the planner behind the page's order preview) and not on a literal typed into a test file.
//     The refusal set lives with the other arm's kernel (route-order.mjs) so both read one regex.
//
// Two measured facts are carried, not asserted away: how far the escort actually moved in a round
// (a hull that is many cells behind reaches the transport's step cell in one round, and the row
// says so) and the gap series while the transport walks. A card that pins those numbers green
// would be pinning the very thing it exists to find.
import { ROUTE_REFUSAL } from "./route-order.mjs";

export { ROUTE_REFUSAL };

export const CELL_W = 320;

// Chebyshev with the board's X wrap, the same metric escort.mjs screens with.
export function gap(a, b) {
  const raw = Math.abs(Number(a.x) - Number(b.x));
  const dx = Math.min(raw, CELL_W - raw);
  return Math.max(dx, Math.abs(Number(a.y) - Number(b.y)));
}

// The escort's path is the card's clause, read off the stored room view: one cell, pace 1, and
// that cell is the transport's next step (or the transport's own cell once it has no path).
export function stepClause(escort, transport) {
  const path = Array.isArray(escort && escort.path) ? escort.path : [];
  if (!path.length) return { ok: true, why: "alongside: no step", cells: 0 };
  const next = path[0];
  const expected = Array.isArray(transport && transport.path) && transport.path[0]
    ? transport.path[0]
    : { x: transport ? transport.x : null, y: transport ? transport.y : null };
  const sameCell = Number(next.x) === Number(expected.x) && Number(next.y) === Number(expected.y);
  const oneCell = path.length === 1;
  return {
    ok: oneCell && sameCell,
    cells: path.length,
    target: { x: Number(next.x), y: Number(next.y) },
    expected: { x: Number(expected.x), y: Number(expected.y) },
    why: oneCell ? (sameCell ? "" : "the escort's step is not the transport's own next step") : "the escort is walking a route of its own",
  };
}

// One row per round, from the view before and after the round: the gap moved, and whether the
// escort's stored path was the transport's step (the clause) at the moment it was set.
export function escortRow({ escort, transport, before, path }) {
  const from = before && before.escort ? before.escort : null;
  const moved = from ? gap(from, before.transport || transport) : null;
  const now = gap(escort, transport);
  return {
    round: before && before.round !== undefined ? before.round : null,
    gapBefore: moved,
    gapAfter: now,
    stepCells: from ? gap(escort, from) : null,
    clause: path || null,
  };
}

// Which ships of this side the page would offer the Escort button for, and which transports are in
// the state that raises it. The page shows the button for any selected warship when the room lists
// at least one unscreened transport (app.js), so the arm's choice has to be the seat's own.
export function escortChoices(view, side) {
  const pieces = Array.isArray(view && view.pieces) ? view.pieces : [];
  const mine = pieces.filter((p) => p && p.side === side);
  const ships = mine.filter((p) => p.domain === "sea" && p.transport !== true);
  const transports = mine.filter((p) => p.transport === true);
  const unscreened = Array.isArray(view && view.unscreened) ? view.unscreened.map(String) : [];
  return { ships, transports, unscreened, canOrder: ships.length > 0 && unscreened.length > 0 };
}

// The escort line the seat reads. log.mjs case "escort" is the only place that sentence is made.
export const ESCORT_LINE = /a warship is escorting a transport/;

// PB-669 (b): the line log.mjs's case "escort_released" prints for a cargo that LANDED. The owner's
// log is the only place it can appear - the case breaks on `!mine` before it builds any text - so a
// row read in the seat's own log is owner-only by construction.
export const LANDED_RELEASE = /a warship stopped escorting a transport - it landed/;

// PB-669 (a): one step-row verdict per sampled round, from the facts the live leg already collects.
//
// The 14388 rule applies to rounds where the cargo is still AFLOAT: in a round with gap > 1 and no
// escort_hold row, the hull must have stepped (step > 0), or the planner must have refused with a
// reason the caller can read. A round whose cargo has landed prints "ashore" and is neither PASS nor
// FAIL - the hull is released at that point (PB-668), so its step is not the escort's business.
export function stepRowVerdict(sample = {}) {
  const round = sample.round == null ? null : Number(sample.round);
  if (sample.afloat !== true) {
    return { round, status: "ashore", ok: true, graded: false, reason: "ashore: the cargo is not afloat, so the round is not graded" };
  }
  const gapNow = Number(sample.gap);
  const gapBefore = sample.gapBefore == null ? null : Number(sample.gapBefore);
  const step = Number(sample.escortStep);
  const budget = Number(sample.budget);
  const held = Boolean(sample.holdLogged) && Number(sample.ringFree) === 0;
  const inside = Number.isFinite(step) && Number.isFinite(budget) && step <= budget;
  const station = inside && (gapBefore == null || gapNow <= gapBefore || held);
  const mustStep = gapNow > 1 && !sample.holdLogged;
  const refusal = String(sample.refusal || "").trim();
  const stepped = step > 0;
  const moving = !mustStep || stepped || Boolean(refusal);
  const ok = station && moving;
  let reason;
  if (!inside) reason = "step " + step + " over budget " + budget;
  else if (!station) reason = "gap " + gapBefore + " -> " + gapNow + " with no logged hold";
  else if (!moving) reason = "gap " + gapNow + " and no escort_hold, but the hull stepped 0 and no planner refused";
  else if (refusal) reason = "planner refused: " + refusal.slice(0, 120);
  else if (stepped) reason = "step " + step + "/" + budget + ", gap " + (gapBefore == null ? "?" : gapBefore) + " -> " + gapNow;
  else if (sample.holdLogged) reason = "held: gap " + gapNow + " with the hold logged and no free water in the ring";
  else reason = "no step: gap " + gapNow + " is already inside the station";
  return { round, status: ok ? "PASS" : "FAIL", ok, graded: true, reason };
}

export function stepRowVerdicts(samples = []) {
  const rows = samples.map((s) => stepRowVerdict(s));
  return { ok: rows.every((r) => r.ok), rows };
}

// PB-669 (b): the landing transition, graded on the round it was decided. Exactly one landed
// release row, and both halves of the link null in the view that round settled.
export function releaseVerdict(landing = {}) {
  const round = landing.round == null ? null : Number(landing.round);
  const rows = Number(landing.rows);
  const shipNull = landing.shipEscorting == null || landing.shipEscorting === "";
  const cargoNull = landing.cargoEscortedBy == null || landing.cargoEscortedBy === "";
  const ok = Number.isFinite(rows) && rows === 1 && shipNull && cargoNull;
  let reason;
  if (!Number.isFinite(rows)) reason = "no landing round was sampled";
  else if (rows === 0) reason = "round " + round + ": no escort_released landed row in the seat's log";
  else if (rows > 1) reason = "round " + round + ": " + rows + " release rows, want exactly 1";
  else if (!shipNull) reason = "round " + round + ": the ship still carries escorting " + landing.shipEscorting;
  else if (!cargoNull) reason = "round " + round + ": the cargo still carries escortedBy " + landing.cargoEscortedBy;
  else reason = "round " + round + ": one landed release row, both halves null";
  return { round, ok, rows, shipNull, cargoNull, reason };
}
