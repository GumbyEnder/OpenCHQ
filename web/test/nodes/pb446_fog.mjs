// PB-446: fog - an enemy unit is ABSENT from a seat's frame until one of the seat's own pieces is
// close enough to see it, present in the round it closes, and gone again when it leaves.
//
// Manual p.6: enemy units "were always there, but you had no friendly units close enough to see
// them", and they appear as a friendly unit approaches. The port's rule is subtractive by design
// (view.mjs header): a piece the seat may not see is absent from the payload, never sent with a
// hidden flag, and no count of hidden pieces travels with it.
//
// THE RANGE. Since PB-762 the range is the VIEWER's own class radius from the exe's table (the
// 0x195b column, dist2 by FUN_188b_0216), not one number for every kind: a land viewer sees 26
// (5 cells straight), cargo 10, a submarine viewer 17, a cruiser 26, a carrier 37. This leg uses a
// tank viewer (class 0, radius 26) so its boundary is a dist2 border, not a Chebyshev ring. The
// aircraft half keeps the 8-cell Chebyshev stand-in because the original's plane array never
// reaches that table; that half, and its value, stay UNVERIFIED until the DOSBox recon run.
//
// WHAT THIS LEG GRADES (real 1942 board, seedOwners, no peace, no 9999 gate):
//   A. absent: an enemy 29 dist2 out is not in the blue frame at all - not a flagged piece, and its
//      id appears nowhere in the serialized payload.
//   B. boundary: a cell at exactly 26 dist2 -> present (source "sight"); 29 -> absent. X wraps, Y
//      does not.
//   C. close-in: the piece appears in the frame the step that reaches the radius lands, no delay.
//   D. drop-out: moving the scout back out leaves the enemy absent again on the very next frame.
//   E. per-kind exception: a still submarine inside the radius is absent; the same boat with a path
//      (moved this round) is present. That rule is unchanged by PB-762.
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { sightRadius2, distance2 } from "../../server/rules.mjs";

export const name = "pb446_fog";

function unit(id, side, kind, domain, x, y, extra = {}) {
  return {
    id, side, domain, kind, x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, transport: false,
    entrenched: false, pinned: false, ...extra,
  };
}

const idsIn = (view) => view.pieces.map((piece) => piece.id);
const pieceIn = (view, id) => view.pieces.find((piece) => piece.id === id) || null;

export async function run(ctx) {
  const { fail } = ctx;

  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  board.pieces = [];

  const scout = unit("blue:tank:fog", "blue", "tank", "land", 10, 20);
  const radius = Number(sightRadius2(scout));
  if (!(radius > 0)) fail("pb446: a tank viewer has no sight radius: " + JSON.stringify(sightRadius2(scout)));
  // The border pair for class 0: (5,1) is dist2 26, (5,2) is 29. Assert the literals so a table
  // change cannot quietly turn this leg's "exactly the radius" into "somewhere near it".
  if (radius !== 26) fail("pb446: a tank's sight radius is " + radius + ", expected the exe's class-0 26");
  const insideCell = { x: scout.x + 5, y: scout.y + 1 };
  const outsideCell = { x: scout.x + 5, y: scout.y + 2 };
  if (distance2(scout, insideCell) !== radius) {
    fail("pb446: the inside border cell is dist2 " + distance2(scout, insideCell) + ", not the radius " + radius);
  }
  if (distance2(scout, outsideCell) <= radius) {
    fail("pb446: the outside border cell is dist2 " + distance2(scout, outsideCell) + ", not outside " + radius);
  }

  const far = unit("red:tank:fog", "red", "tank", "land", outsideCell.x, outsideCell.y);
  board.pieces = [scout, far];

  // ---- A: outside the radius, absent, and absent from the wire itself ------------------------
  const viewA = forSeat(board, "blue", 0);
  if (idsIn(viewA).includes(far.id)) {
    fail("pb446 (a): the enemy at " + far.x + "," + far.y + " (dist2 " + distance2(scout, far) + ", radius "
      + radius + ") is IN the blue frame");
  }
  if (!idsIn(viewA).includes(scout.id)) fail("pb446 (a): the seat's own piece is missing from its own frame");
  const wire = JSON.stringify(viewA);
  if (wire.includes(far.id)) {
    fail("pb446 (a): the hidden enemy's id rides the payload outside `pieces` (a count/route/leftover leak)");
  }
  for (const flag of ["\"hidden\"", "\"visible\"", "\"concealed\"", "\"seen\""]) {
    if (wire.includes(flag)) {
      fail("pb446 (a): the payload carries a visibility flag " + flag + "; view.mjs is subtractive by contract");
    }
  }
  if (idsIn(viewA).filter((id) => String(id).startsWith("red:")).length !== 0) {
    fail("pb446 (a): a red piece is in the blue frame outside the radius: " + JSON.stringify(idsIn(viewA)));
  }

  // ---- B: the boundary - exactly the radius is in, the next cell out is out ------------------
  far.x = insideCell.x;
  far.y = insideCell.y;
  const viewB = forSeat(board, "blue", 0);
  const seen = pieceIn(viewB, far.id);
  if (!seen) fail("pb446 (b): an enemy at exactly dist2 " + radius + " is absent (the rule is <= radius)");
  if (seen.source !== "sight") {
    fail("pb446 (b): the piece at the boundary arrived with source=" + seen.source + ", expected \"sight\"");
  }
  far.x = outsideCell.x;
  far.y = outsideCell.y;
  if (idsIn(forSeat(board, "blue", 0)).includes(far.id)) {
    fail("pb446 (b): an enemy at dist2 " + distance2(scout, far) + " is present (the rule is <= radius)");
  }
  // X wraps: a cell 3 columns to the WEST across the seam is inside the radius (dist2 9).
  far.x = CELL_W - 1;
  far.y = 20;
  scout.x = 2;
  const wrapView = forSeat(board, "blue", 0);
  if (!idsIn(wrapView).includes(far.id)) {
    fail("pb446 (b): an enemy 3 cells west across the X seam (x " + far.x + " vs " + scout.x + ") is absent; sight wraps");
  }
  // Y does not wrap: a dy of 6 is 36, out of a land viewer's 26.
  far.x = 10;
  far.y = 20 + 6;
  scout.x = 10;
  if (idsIn(forSeat(board, "blue", 0)).includes(far.id)) {
    fail("pb446 (b): an enemy 6 cells NORTH (dist2 36) is present; Y must not wrap and 36 > 26");
  }

  // ---- C: close in, one step at a time; the frame flips on the step that reaches the radius --
  scout.x = 10;
  scout.y = 20;
  far.x = 15;
  far.y = 22;                          // dist2 29: out
  const before = forSeat(board, "blue", 0);
  scout.x = 11;                        // dist2 20: in
  const after = forSeat(board, "blue", 0);
  if (idsIn(before).includes(far.id)) fail("pb446 (c): the enemy was visible before the scout closed");
  if (!idsIn(after).includes(far.id)) {
    fail("pb446 (c): the enemy is still absent after the step that puts it at dist2 20 (radius " + radius + ")");
  }

  // ---- D: leave, and the piece drops out on the next frame ----------------------------------
  scout.x = 10;
  const left = forSeat(board, "blue", 0);
  if (idsIn(left).includes(far.id)) {
    fail("pb446 (d): the enemy is still in the frame after the scout left (dist2 29)");
  }

  // ---- E: the per-kind exception - a still submarine --------------------------------------
  const boat = unit("red:sub:fog", "red", "submarine", "sea", 10, 23);
  board.pieces = [scout, boat];
  const still = forSeat(board, "blue", 0);
  if (idsIn(still).includes(boat.id)) {
    fail("pb446 (e): a submarine that has not moved this round is on the surface in the blue frame");
  }
  boat.path = [{ x: 11, y: 23 }];
  const moved = forSeat(board, "blue", 0);
  if (!idsIn(moved).includes(boat.id)) {
    fail("pb446 (e): a submarine that moved this round is still absent inside the radius");
  }
  if (pieceIn(moved, boat.id).source !== "sight") {
    fail("pb446 (e): the moving submarine arrived with source=" + pieceIn(moved, boat.id).source);
  }
  boat.path = [];
  boat.movedRound = Number(board.round);
  if (!idsIn(forSeat(board, "blue", 0)).includes(boat.id)) {
    fail("pb446 (e): a submarine stamped movedRound for THIS round is absent (movedThisRound must read the stamp)");
  }

  console.log("pb446: a tank viewer's radius = " + radius + " dist2 (class 0 of the exe's 0x195b column;"
    + " the aircraft stand-in stays UNVERIFIED and is graded in pb295)");
  console.log("pb446 (a): enemy at dist2 " + distance2(scout, far) + " is absent, own piece present, id nowhere in "
    + wire.length + " payload chars, no visibility flag");
  console.log("pb446 (b): boundary dist2 " + radius + " -> present source=sight; 29 -> absent; x-wrap 3 cells in, y-6 out");
  console.log("pb446 (c)/(d): the frame flips on the step that reaches " + radius + " and the enemy drops out on the next frame"
    + " after the scout leaves (no contact memory in this build; POLISH_LOOP.md:82 lists it as future)");
  console.log("pb446 (e): still submarine absent; moving submarine present source=sight; movedRound stamp honoured");
}
