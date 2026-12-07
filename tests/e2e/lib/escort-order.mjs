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
