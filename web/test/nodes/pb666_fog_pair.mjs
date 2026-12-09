// pb666_fog_pair - the escort pair reaches the owner's seat and no other seat.
//
// PB-666 (14296 §1(b)): view.mjs now puts `escorting` / `escortedBy` on the seat's own pieces, so the
// player who pressed Escort gets a confirmation. The negative half is the one the live leg cannot
// grade: the OTHER seat's frame must carry neither link for a piece it can see but does not own, and
// the spectator/common frame must carry neither either. An id on an enemy frame would leak that an
// escort exists - the same class as a visibility flag.
//
// Arms:
//   a  owner: the ship's frame piece names the transport and the transport's names the ship;
//   b  the enemy seat really SEES both pieces (a red hull is moved inside the sight radius), so the
//      negative arm is not vacuous;
//   c  the enemy frame carries neither link (both null, no id anywhere on it);
//   d  the spectator frame carries neither link;
//   e  non-vacuity: the stored pair is real (escort.mjs) and the same values arm (a) read.
//
// Mutant battery: web/test/mutants/pb666_fog_pair_mutants.py
//   M-fog-every-seat   drops the owner-only gate -> arms c/d red
//   M-fog-owner-blind  drops the pair from its owner too -> arm a reds
import { bundledBoard, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder, planOrder } from "../../server/move.mjs";
import { isWarship, orderEscort } from "../../server/escort.mjs";
import { forSeat } from "../../server/view.mjs";

export const name = "pb666_fog_pair";

const W = 320;
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function fail(message) {
  throw new Error("pb666fog: " + message);
}

function waterAt(board, x, y) {
  const id = Number(board.cells[Number(y) * W + Number(x)]);
  return Number.isFinite(id) && id <= 2;
}

function linkOf(frame, id) {
  const piece = (frame.pieces || []).find((p) => String(p.id) === String(id));
  if (!piece) return { present: false, escorting: null, escortedBy: null };
  return {
    present: true,
    escorting: piece.escorting === undefined ? null : piece.escorting,
    escortedBy: piece.escortedBy === undefined ? null : piece.escortedBy,
  };
}

export async function run() {
  const board = bundledBoard();
  if (!board || !Array.isArray(board.cells)) fail("no terrain grid is available, so a boarding cannot be read");

  const match = openMatch("1942", matchSites("1942"));
  match.clock = "running";

  // A transport of the blue seat's own: a land piece ordered into the water beside it (PB-625 stamp).
  let boarded = null;
  for (const piece of match.pieces.filter((p) => p.side === "blue" && p.domain === "land" && p.transport !== true)) {
    for (const [dx, dy] of STEPS) {
      const nx = (piece.x + dx + W) % W;
      const ny = piece.y + dy;
      if (!waterAt(board, nx, ny)) continue;
      const plan = planOrder(match, "blue", piece.id, nx, ny);
      if (!plan || plan.error) continue;
      boarded = { piece, to: { x: nx, y: ny } };
      break;
    }
    if (boarded) break;
  }
  if (!boarded) fail("no blue land piece on the 1942 board can be ordered into the water beside it");
  const transport = boarded.piece;
  transport.meter = 80; // PB-670: a billed piece, so the boarding step is not gated on an empty meter
  const issued = issueOrder(match, "blue", transport.id, boarded.to.x, boarded.to.y);
  if (issued.error) fail("the boarding order was refused: " + issued.error);
  advance(match);
  if (transport.transport !== true) fail("the piece did not become cargo after stepping into water: transport=" + transport.transport);

  const ship = match.pieces.find((p) => p.side === "blue" && isWarship(p));
  if (!ship) fail("the 1942 blue opening has no warship, so an escort cannot be ordered");
  const ordered = orderEscort(match, "blue", ship.id, transport.id);
  if (!ordered || ordered.error) fail("the escort order was refused: " + (ordered && ordered.error));

  // --- a: the owner's seat ----------------------------------------------------------------
  const own = forSeat(match, "blue");
  const ownShip = linkOf(own, ship.id);
  const ownTransport = linkOf(own, transport.id);
  if (!ownShip.present || !ownTransport.present) fail("the owner's frame does not carry both pieces");
  if (String(ownShip.escorting || "") !== String(transport.id)) {
    fail("the owner's seat does not carry the link: ship.escorting=" + JSON.stringify(ownShip.escorting));
  }
  if (String(ownTransport.escortedBy || "") !== String(ship.id)) {
    fail("the owner's seat does not carry the link: transport.escortedBy=" + JSON.stringify(ownTransport.escortedBy));
  }

  // --- b: make the pair genuinely visible to the other seat --------------------------------
  const redSpotter = match.pieces.find((p) => p.side === "red" && p.domain !== "air");
  if (!redSpotter) fail("the 1942 red opening has no ground or sea piece to put inside sight of the pair");
  redSpotter.x = (transport.x + 3 + W) % W;
  redSpotter.y = Math.max(0, Math.min(199, transport.y));
  const enemy = forSeat(match, "red");
  const seenShip = linkOf(enemy, ship.id);
  const seenTransport = linkOf(enemy, transport.id);
  if (!seenTransport.present) {
    fail("the negative arm is vacuous: red cannot see the escorted transport it must not read a link from");
  }

  // --- c: the enemy frame carries neither link -------------------------------------------
  if (seenShip.escorting !== null) fail("red's frame carried the escort link on the ship: escorting=" + JSON.stringify(seenShip.escorting));
  if (seenTransport.escortedBy !== null) fail("red's frame carried the escort link on the transport: escortedBy=" + JSON.stringify(seenTransport.escortedBy));
  for (const piece of enemy.pieces || []) {
    if (String(piece.escorting || "") === String(transport.id)) fail("red's frame carried the transport id on " + piece.id);
    if (String(piece.escortedBy || "") === String(ship.id)) fail("red's frame carried the ship id on " + piece.id);
  }

  // --- d: the spectator / common frame -----------------------------------------------------
  const spectator = forSeat(match, null);
  const specShip = linkOf(spectator, ship.id);
  const specTransport = linkOf(spectator, transport.id);
  if (!specShip.present || !specTransport.present) fail("the spectator frame does not carry both pieces");
  if (specShip.escorting !== null) fail("the spectator frame carried the escort link on the ship");
  if (specTransport.escortedBy !== null) fail("the spectator frame carried the escort link on the transport");
  for (const piece of spectator.pieces || []) {
    if (String(piece.escorting || "") === String(transport.id)) fail("the spectator frame carried the transport id on " + piece.id);
    if (String(piece.escortedBy || "") === String(ship.id)) fail("the spectator frame carried the ship id on " + piece.id);
  }

  // --- e: non-vacuity - the pair is real in the match, not only in the owner's frame --------
  if (String(ship.escorting || "") !== String(transport.id) || String(transport.escortedBy || "") !== String(ship.id)) {
    fail("the stored pair is not the pair the owner's frame named, so arm (a) is vacuous");
  }

  console.log("pb666fog: owner sees {" + ship.id + " -> " + transport.id + "}; red sees the escorted transport"
    + " (" + redSpotter.id + " at " + redSpotter.x + "," + redSpotter.y + ") with escorting/escortedBy null;"
    + " spectator null; stored pair intact");
}
