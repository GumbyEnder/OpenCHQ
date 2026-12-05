// PB-446: fog - an enemy unit is ABSENT from a seat's frame until one of the seat's own pieces is
// close enough to see it, present in the round it closes, and gone again when it leaves.
//
// Manual p.6: enemy units "were always there, but you had no friendly units close enough to see
// them", and they appear as a friendly unit approaches. The port's rule is subtractive by design
// (view.mjs header): a piece the seat may not see is absent from the payload, never sent with a
// hidden flag, and no count of hidden pieces travels with it.
//
// THE RANGE, and its citation (the card asks for RE/Ghidra, not config alone). The port has ONE
// sight radius for every kind - config/game.json rules.sightCells = 8 - read through rules.sightCells()
// by view.withinSight(); docs/CONTRACTS.md:114 states the contract ("enemy pieces only within
// rules.sightCells Chebyshev cells with X wrapping"), docs/WEB_LOOP.md:78 and docs/POLISH_LOOP.md:58
// restate "Sight 8, Chebyshev, X wraps", and docs/POLISH_LOOP.md:58 freezes it ("Do not raise
// SIGHT_CELLS in this loop"). There is no per-kind table to cite: the RE tree
// (/mnt/nas/projects/Command HQ/modern/docs/re) carries no sight section, and air.mjs's own comment
// calls this "the one shipped sight radius and its value is UNVERIFIED". So the per-kind answer is
// "one radius, 8, UNVERIFIED as an RE figure" - said here rather than dressed up.
//
// WHAT THIS LEG GRADES (real 1942 board, seedOwners, no peace, no 9999 gate):
//   A. absent: an enemy 9 cells north is not in the blue frame at all - not a flagged piece, and its
//      id appears nowhere in the serialized payload.
//   B. boundary: 8 cells Chebyshev -> present (source "sight"); 9 -> absent. X wraps, Y does not.
//   C. close-in: the piece appears in the frame the seat's unit is already within 8, with no extra
//      round of delay.
//   D. drop-out: moving the scout back out leaves the piece out of LIVE sight (the radius rule);
//      since PB-601 a sighting also keeps a 7-pass tail, so "out of the frame" is measured with the
//      tail dropped - the tail itself is pb601_sight_memory arm (b), not this pin.
//   E. per-kind exception: a still submarine inside the radius is absent; the same boat with a path
//      (moved this round) is present. That is the only per-kind sight rule the port carries.
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { sightCells } from "../../server/rules.mjs";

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
  const radius = Number(sightCells());
  if (!(radius > 0)) fail("pb446: rules.sightCells is not positive: " + radius);

  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  board.pieces = [];

  const scout = unit("blue:tank:fog", "blue", "tank", "land", 10, 20);
  const far = unit("red:tank:fog", "red", "tank", "land", 10, 20 + radius + 1);
  board.pieces = [scout, far];

  // ---- A: outside the radius, absent, and absent from the wire itself ------------------------
  const viewA = forSeat(board, "blue", 0);
  if (idsIn(viewA).includes(far.id)) {
    fail("pb446 (a): the enemy at " + far.x + "," + far.y + " (" + (radius + 1) + " cells, radius " + radius
      + ") is IN the blue frame");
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

  // ---- B: the boundary - exactly the radius is in, one cell more is out ---------------------
  far.y = 20 + radius;
  const viewB = forSeat(board, "blue", 0);
  const seen = pieceIn(viewB, far.id);
  if (!seen) fail("pb446 (b): an enemy at exactly " + radius + " cells is absent (the rule is <= radius)");
  if (seen.source !== "sight") {
    fail("pb446 (b): the piece at the boundary arrived with source=" + seen.source + ", expected \"sight\"");
  }
  far.y = 20 + radius + 1;
  // PB-601: B's first half just sighted this piece, so it now carries a 7-pass tail. Every arm below
  // asks "is the piece in LIVE sight at this range" - the radius rule - so the tail is dropped
  // before each absence or wrap claim. The tail itself is pb601_sight_memory arm (b)'s subject.
  delete board.spot;
  if (idsIn(forSeat(board, "blue", 0)).includes(far.id)) {
    fail("pb446 (b): an enemy at " + (radius + 1) + " cells is present (the rule is <= radius)");
  }
  // X wraps: a cell 3 columns to the WEST across the seam is inside the radius.
  far.x = CELL_W - 1;
  far.y = 20;
  scout.x = 2;
  delete board.spot;
  const wrapView = forSeat(board, "blue", 0);
  if (!idsIn(wrapView).includes(far.id)) {
    fail("pb446 (b): an enemy 3 cells west across the X seam (x " + far.x + " vs " + scout.x + ") is absent; sight wraps");
  }
  // Y does not wrap: the same delta on Y stays out.
  far.x = 10;
  far.y = 20 - radius - 1;
  delete board.spot;
  if (idsIn(forSeat(board, "blue", 0)).includes(far.id)) {
    fail("pb446 (b): an enemy " + (radius + 1) + " cells NORTH is present; Y must not wrap");
  }

  // ---- C: close in, one step at a time; the frame flips on the step that reaches the radius --
  scout.x = 10;
  scout.y = 20;
  far.x = 10;
  far.y = 20 + radius + 1;
  delete board.spot;
  const before = forSeat(board, "blue", 0);
  scout.y = 20 + 1;                    // now radius cells apart (20+1 .. 20+radius+1)
  const after = forSeat(board, "blue", 0);
  if (idsIn(before).includes(far.id)) fail("pb446 (c): the enemy was visible before the scout closed");
  if (!idsIn(after).includes(far.id)) {
    fail("pb446 (c): the enemy is still absent at exactly " + radius + " cells after the step");
  }

  // ---- D: leave, and the piece is out of live sight again (the tail is dropped first) ----------
  scout.y = 20;
  delete board.spot;
  const left = forSeat(board, "blue", 0);
  if (idsIn(left).includes(far.id)) {
    fail("pb446 (d): the enemy is still in the frame after the scout left (" + (radius + 1) + " cells)");
  }

  // ---- E: the per-kind exception - a still submarine -----------------------------------------
  const boat = unit("red:sub:fog", "red", "submarine", "sea", 10, 21);
  board.pieces = [scout, boat];
  const still = forSeat(board, "blue", 0);
  if (idsIn(still).includes(boat.id)) {
    fail("pb446 (e): a submarine that has not moved this round is on the surface in the blue frame");
  }
  boat.path = [{ x: 11, y: 21 }];
  scout.path = [{ x: 11, y: 20 }];   // kind < 7 with no orders of its own reads bound 0 (0x0d5db)
  const moved = forSeat(board, "blue", 0);
  if (!idsIn(moved).includes(boat.id)) {
    fail("pb446 (e): a submarine that moved this round is still absent inside the land viewer's bound (d2 = 1)");
  }
  if (pieceIn(moved, boat.id).source !== "sight") {
    fail("pb446 (e): the moving submarine arrived with source=" + pieceIn(moved, boat.id).source);
  }
  boat.path = [];
  boat.movedRound = Number(board.round);
  if (!idsIn(forSeat(board, "blue", 0)).includes(boat.id)) {
    fail("pb446 (e): a submarine stamped movedRound for THIS round is absent (movedThisRound must read the stamp)");
  }

  console.log("pb446: rules.sightCells = " + radius + " (Chebyshev, X wraps; CONTRACTS.md:114; UNVERIFIED as an RE figure,"
    + " air.mjs says so and no per-kind table exists)");
  console.log("pb446 (a): enemy " + (radius + 1) + " cells out is absent, own piece present, id nowhere in "
    + wire.length + " payload chars, no visibility flag");
  console.log("pb446 (b): boundary " + radius + " -> present source=sight; " + (radius + 1) + " -> absent; x-wrap 3 cells in, y-wrap out");
  console.log("pb446 (c)/(d): the frame flips on the step that reaches " + radius + " and the enemy drops out on the next frame"
    + " after the scout leaves (no contact memory in this build; POLISH_LOOP.md:82 lists it as future)");
  console.log("pb446 (e): still submarine absent; moving submarine present source=sight; movedRound stamp honoured");
}
