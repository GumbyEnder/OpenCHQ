// PB-644: the soak policy's hop is a DIRECTION, and only its x component wraps.
//
// What fails if this is removed / what this grades:
//   tests/e2e/soak-policy.mjs's hopCell() interpolates from the piece's cell toward the objective by
//   k cells. The x axis wraps at CELL_W 320, so its delta must be the SHORT way round the seam - and
//   it must point at the objective, not away from it. The line read
//       const dx = wrapDelta(target.x, from.x);
//   against a helper declared (from, to): target - from became from - target, the mirror image. On a
//   board whose seam is between the piece and its target, every rung of the re-order ladder asked for
//   a cell on the wrong side, so "re-order" moved the piece away and the march stalled (PB-628's
//   soak-policy re-order ladder; bisect first bad 7f77130, the inverted dx dates from 48caf31).
//   soak.mjs:379 has always called its own (to, from) helper correctly, which is why only the policy
//   harness walked away - and why a green soak.mjs did not catch it.
//
//   (a) the seam pair eastward: from 300,20 to 10,45 is +30 across the seam, so k=24 asks 324,40
//       (wrapX 4), not 276,40.
//   (b) the mirror pair: from 5,31 to 310,31 is -15, so k=3 asks 2,31, not 8,31.
//   (c) dy is NOT wrapped: from 100,46 to 100,2 at k=24 is y 22 (dy -24), not a +6 hop over the
//       south edge. The y axis has no seam (HEIGHT 136, and the soak refuses an off-board y).
//   (d) every rung of the ladder points at the objective: on (a)'s pair each k asks +k cells east.
//
// The mutant battery (web/test/mutants/pb644_hop_dx_mutants.py) restores the inverted call and
// expects line (a) by name. Only the x line is mutable: dy needed no change (PM 14005).

import { cheb, hopCell, hopCells } from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb644 hop direction across the x seam (and dy unwrapped)";

const CELL_W = 320;

// The map's own x wrap, the same shape soak.mjs uses before it sends a cell.
const wrapX = (x) => ((Number(x) % CELL_W) + CELL_W) % CELL_W;

// Signed shortest x step from one cell to another. Written here rather than imported so the arm does
// not grade the helper with the helper.
const stepX = (from, to) => {
  const raw = ((Number(to) - Number(from)) % CELL_W + CELL_W) % CELL_W;
  return raw > CELL_W / 2 ? raw - CELL_W : raw;
};

export async function run(ctx) {
  const { fail } = ctx;

  // ---- (a) the seam, eastward -------------------------------------------------------------
  const east = { x: 300, y: 20 };
  const eastTarget = { x: 10, y: 45 };
  const eastDist = cheb(east, eastTarget);
  if (eastDist !== 30) {
    fail("PB-644: the seam pair is not 30 cells apart (cheb " + eastDist + "), so the arm below is not the measured one");
  }
  const eastHop = hopCell(east, eastTarget, eastDist, 24);
  if (eastHop.x !== 324 || eastHop.y !== 40) {
    fail("PB-644: the hop crossed the x seam backward: from 300,20 to 10,45 at k 24 asked for "
      + JSON.stringify(eastHop) + ", expected {x:324,y:40} (east 24, dy +20)");
  }
  // The wrap the soak applies before sending: 324 is cell 4, still 24 east of 300.
  if (wrapX(eastHop.x) !== 4 || stepX(east.x, wrapX(eastHop.x)) !== 24) {
    fail("PB-644: the seam hop does not wrap to a cell 24 east of the piece: "
      + JSON.stringify({ wrapped: wrapX(eastHop.x), step: stepX(east.x, wrapX(eastHop.x)) }));
  }

  // ---- (b) the mirror: the same seam walked the other way ----------------------------------
  const west = { x: 5, y: 31 };
  const westTarget = { x: 310, y: 31 };
  const westDist = cheb(west, westTarget);
  if (westDist !== 15) {
    fail("PB-644: the mirror pair is not 15 cells apart (cheb " + westDist + ")");
  }
  const westHop = hopCell(west, westTarget, westDist, 3);
  if (westHop.x !== 2 || westHop.y !== 31) {
    fail("PB-644: the mirror hop did not walk west across the seam: from 5,31 to 310,31 at k 3 asked for "
      + JSON.stringify(westHop) + ", expected {x:2,y:31}");
  }

  // ---- (c) dy is unwrapped ----------------------------------------------------------------
  const south = { x: 100, y: 46 };
  const southTarget = { x: 100, y: 2 };
  const southDist = cheb(south, southTarget);
  if (southDist !== 44) fail("PB-644: the vertical pair is not 44 cells apart (cheb " + southDist + ")");
  const southHop = hopCell(south, southTarget, southDist, 24);
  if (southHop.y !== 22 || southHop.y - south.y !== -24) {
    fail("PB-644: the hop's dy was wrapped: from 100,46 to 100,2 at k 24 asked for y "
      + southHop.y + " (dy " + (southHop.y - south.y) + "), expected 22 (dy -24); y has no seam");
  }

  // ---- (d) every rung points at the objective ---------------------------------------------
  const rungs = hopCells(east, eastTarget, [24, 16, 10, 6, 3]);
  if (!rungs.length) fail("PB-644: the seam pair produced no rung");
  for (const k of [24, 16, 10, 6, 3]) {
    const rung = hopCell(east, eastTarget, eastDist, k);
    const step = stepX(east.x, wrapX(rung.x));
    if (step !== k) {
      fail("PB-644: the k=" + k + " rung of the re-order ladder points away from the objective: "
        + "x " + rung.x + " wraps to " + wrapX(rung.x) + ", a step of " + step + " east, expected " + k);
    }
  }
  // A rung that lands on the piece's own cell is dropped, not ordered (the re-order owes a change).
  const own = { x: 300, y: 20 };
  const zero = hopCells(own, { x: 300, y: 20 }, [24]);
  if (zero.some((hop) => cheb(own, hop) === 0)) {
    fail("PB-644: hopCells kept a rung that asks for the piece's own cell: " + JSON.stringify(zero));
  }
}
