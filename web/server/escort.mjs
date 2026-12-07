// The decision around the sink rule.
//
// combat.mjs already decides what happens when a warship catches a transport: the transport goes
// down in the first exchange, because cargo does not shoot back. What the player could not do was
// anything about it — a crossing was a gamble with no way to hedge it. This module is the hedge: a
// warship ordered to travel with a transport, and the seat told when one is crossing unscreened.
//
// No number is invented here. Screening reuses the sight radius the game already uses (rules.mjs
// sightCells, 8 cells Chebyshev with X wrap) — a transport is screened when a friendly warship can
// see it or has been told to travel with it. The follower moves one cell a round like every other
// piece: it takes the transport's own next step, so an escort never finds a route of its own.
import { sightCells } from "./rules.mjs";
// PB-663: the escort walks to the transport's step with the server's own planner when it is too far
// to take that cell in one step. escort.mjs is imported by lobby/tick/view and move.mjs imports none
// of them, so this is not a cycle.
import { planOrder } from "./move.mjs";

const SIDES = ["blue", "red"];

function pieceById(match, id) {
  const key = String(id ?? "");
  return (match && Array.isArray(match.pieces) ? match.pieces : []).find((unit) => String(unit.id) === key) || null;
}

// Chebyshev with the board's X wrap. Local because CELL_W lives with the board and this module
// should not pull the whole board in for one subtraction.
const CELL_W = 320;

function gap(a, b) {
  const rawX = Math.abs(Number(a.x) - Number(b.x));
  const dx = Math.min(rawX, CELL_W - rawX);
  return Math.max(dx, Math.abs(Number(a.y) - Number(b.y)));
}

// A warship: at sea, and not itself cargo.
export function isWarship(unit) {
  return Boolean(unit) && unit.domain === "sea" && unit.transport !== true;
}

// The eight cells around a point, in the board's own order, on the cylinder.
const RING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

// PB-664: the free cells beside a stopped transport, nearest to the ship first. A transport that
// has arrived still gets its escort alongside - "travel with it" is a station, not a direction - and
// the cell next to it is the only place an escort may stand (a piece may never share a cell).
export function freeCellsBeside(match, transport, ship) {
  const taken = new Set(
    (match && Array.isArray(match.pieces) ? match.pieces : [])
      .filter((unit) => unit && unit.id !== ship.id && unit.id !== transport.id)
      .map((unit) => String(unit.x) + "," + String(unit.y))
  );
  return RING
    .map(([dx, dy]) => ({ x: (Number(transport.x) + dx + CELL_W) % CELL_W, y: Number(transport.y) + dy }))
    .filter((cell) => cell.y >= 0 && cell.y < 200 && !taken.has(cell.x + "," + cell.y))
    .sort((a, b) => gap(ship, a) - gap(ship, b));
}

// A transport: the flag move.mjs sets when a land piece is in the water.
export function isTransport(unit) {
  return Boolean(unit) && unit.transport === true;
}

// Order a warship to travel with a transport. Passing no transport releases the ship.
export function orderEscort(match, side, shipId, transportId) {
  if (!match) return { error: "There is no match to order." };
  if (!SIDES.includes(side)) return { error: "An escort needs a side." };

  const ship = pieceById(match, shipId);
  if (!ship) return { error: "No such ship." };
  if (ship.side !== side) return { error: "That ship is not yours." };
  if (!isWarship(ship)) return { error: "Only a warship can escort. That piece is cargo or ashore." };

  const released = transportId === null || transportId === undefined || transportId === "";
  if (released) {
    const was = ship.escorting ? pieceById(match, ship.escorting) : null;
    if (was && was.escortedBy === ship.id) delete was.escortedBy;
    delete ship.escorting;
    ship.path = [];
    return { ok: true, released: true, ship: ship.id };
  }

  const transport = pieceById(match, transportId);
  if (!transport) return { error: "No such transport." };
  if (transport.side !== side) return { error: "That transport is not yours." };
  if (!isTransport(transport)) return { error: "That piece is not a transport. An escort travels with cargo." };
  if (transport.id === ship.id) return { error: "A ship cannot escort itself." };

  // One escort per transport: a second warship replaces the first, and the first is told so.
  const previous = transport.escortedBy ? pieceById(match, transport.escortedBy) : null;
  if (previous && previous.id !== ship.id) delete previous.escorting;

  ship.escorting = transport.id;
  transport.escortedBy = ship.id;

  const event = {
    type: "escort",
    side,
    shipId: ship.id,
    transportId: transport.id,
    at: { x: Number(transport.x), y: Number(transport.y) },
    note: "An escort is travelling with the transport.",
  };
  // The order happens between rounds, so the round log collects it on the next tick.
  if (!Array.isArray(match.pendingEvents)) match.pendingEvents = [];
  match.pendingEvents.push(event);

  return { ok: true, ship: ship.id, transport: transport.id };
}

// Every round, before pieces advance: an escort holds station beside its transport, and steps where
// the transport steps. A transport that stopped being cargo (it landed) releases its escort.
export function followEscorts(match) {
  const events = [];
  if (!match || !Array.isArray(match.pieces)) return events;
  for (const ship of match.pieces) {
    if (!ship || !ship.escorting) continue;
    const transport = pieceById(match, ship.escorting);
    if (!transport || transport.side !== ship.side || !isTransport(transport)) {
      delete ship.escorting;
      continue;
    }
    if (transport.escortedBy !== ship.id) transport.escortedBy = ship.id;
    // A STOPPED transport with the escort already alongside has nothing to do; every moving case is
    // handled below, where the escort takes the cell the transport is vacating this round.
    if ((!Array.isArray(transport.path) || transport.path.length === 0) && gap(ship, transport) <= 1) {
      ship.path = [];
      continue;
    }
    // PB-664: a transport that has ARRIVED still gets its escort alongside - the order is a station,
    // not a direction - and "alongside" is a free cell NEXT TO it, never its own cell (a piece may
    // not share a cell, and planOrder refuses that destination outright, which is why the close used
    // to stop a cell short in silence). The nearest free neighbour the planner accepts is the
    // station; when none is reachable the ship holds where it is and says so, once per hold.
    if (!Array.isArray(transport.path) || transport.path.length === 0) {
      let planted = false;
      for (const spot of freeCellsBeside(match, transport, ship)) {
        const plan = planOrder(match, ship.side, ship.id, spot.x, spot.y);
        if (!plan || plan.error) continue;
        ship.path = Array.isArray(plan.path) ? plan.path : [];
        ship.pace = ship.path.length ? Math.max(1, Number(ship.path[0].pace) || 1) : 1;
        planted = true;
        break;
      }
      if (planted) {
        delete ship.escortHoldFor;
        continue;
      }
      ship.path = [];
      if (ship.escortHoldFor !== transport.id) {
        ship.escortHoldFor = transport.id;
        // The order's line is collected on the next tick, the same beat an escort order's own line
        // uses (tick.mjs takes pendingEvents before it calls followEscorts).
        if (!Array.isArray(match.pendingEvents)) match.pendingEvents = [];
        match.pendingEvents.push({
          type: "escort_hold",
          side: ship.side,
          shipId: ship.id,
          pieceId: ship.id,
          transportId: transport.id,
          at: { x: Number(ship.x), y: Number(ship.y) },
          why: "no free cell beside the transport",
        });
      }
      continue;
    }
    // PB-663: "one cell" is only one cell when the step cell is ADJACENT to where the ship stands.
    // The old code handed the ship the transport's step whatever the distance, and advance() walks
    // path[0] as a step - so a hull 54 cells behind emitted ONE move event from its own cell to the
    // step cell (probe: 284,96 -> 268,40, gap 59). Anything further than a step is a walk: the
    // server's planner gives the contiguous way, and advance() then spends at most the piece's own
    // per-round budget on it, so the gap closes over ceil(distance / cellsPerRound) rounds.
    //
    // PB-664 (moving half, PM 14305 §2): the station is the cell the transport is LEAVING this
    // round - the cell it stands on now - and never the cell it is stepping into. Aiming at the next
    // cell puts both pieces on one cell and holds the escort a round short: the live 1942 leg read
    // "alongside: no step" with gap 1->2->3 while the transport walked away. The escort ends each
    // round on the cell the transport just left, which is the one-cell trail the order promises.
    // The alongside case returned above: a ship standing beside the transport holds station and
    // takes the vacated cell only once it is clear of it, so the two never share a cell.
    const station = { x: Number(transport.x), y: Number(transport.y) };
    // The planner refuses a destination another piece holds, and at this instant the transport still
    // stands on the station: plan against a board with the transport lifted off its cell, because it
    // will have vacated it by the time the walker arrives. Nothing else about the board changes.
    const vacating = { ...match, pieces: match.pieces.filter((unit) => unit !== transport) };
    const plan = planOrder(vacating, ship.side, ship.id, station.x, station.y);
    if (plan && !plan.error && Array.isArray(plan.path) && plan.path.length) {
      ship.path = plan.path;
      ship.pace = Math.max(1, Number(plan.path[0].pace) || 1);
    } else {
      // No plan to that cell on this board (a lane the hull's class cannot take): hold station and
      // retry next round instead of pretending the cell is one step away.
      ship.path = [];
    }
  }
  return events;
}

// Transports of this side crossing with no friendly warship able to see them and none escorting.
// These are the ones the seat is told about, because these are the ones a warship ends.
export function unscreenedTransports(match, side) {
  if (!match || !Array.isArray(match.pieces) || !SIDES.includes(side)) return [];
  const radius = Number(sightCells()) || 0;
  const mine = match.pieces.filter((unit) => unit && unit.side === side);
  const ships = mine.filter(isWarship);
  return mine
    .filter(isTransport)
    .filter((transport) => !ships.some((ship) => transport.escortedBy === ship.id || gap(ship, transport) <= radius))
    .map((transport) => transport.id);
}
