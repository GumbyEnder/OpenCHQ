// Node test: pb653_idle_hulls - the soak policy rations the round's march to what the meter pays,
// rotates which hull gets paid, and does not re-order a hull back onto the cell it just left.
//
// PB-653 (PM 14197 §2, 14203 (a), 14205 §2 lever (i)). The diagnosis on the pinned 52663281 leg
// (/mnt/nas/host-ops/openchq/pb653/DIAGNOSIS.md) found the seven idle hulls are NOT blocked, not
// refused, not unready: advance() pays the round's cells in `match.pieces` creation order
// (move.mjs:1271, debit at :1566) and the policy was re-ordering the same nearest hulls first every
// round, so tank:19/tank:21 stood behind them for the whole 20-round window. Six of the seven walked
// zero cells; the seventh (tank:11) walked out and back (39,33) -> (38,33) -> (39,33) for three
// rounds, a re-route with no net progress.
//
// This node grades the fix at the policy's own seam:
//
//   (a) ROTATION. Five hulls queued in creation order behind a 3-cell meter: over 20 rounds every
//       hull is ordered at least once and none stands still for 20 rounds. A rotation-off list (the
//       M-1 mutant) leaves the tail hulls at zero orders.
//   (b) RATION. An order is not sent when the cells owed to paths AHEAD of the hull already spend
//       the round's meter: with two hulls walking in front of it and a 1-cell meter the third is not
//       ordered; with a 3-cell meter it is. Boundary in both directions.
//   (c) NO BOUNCE. The hop ladder drops the rung that lands on the cell the hull left last round
//       (the tank:11 shape); with no other rung the ladder is left alone rather than emptied.
//
// What breaks if this is removed: the floor stays red exactly as 649 measured it, with the policy
// re-ordering the same hulls and the tail at zero steps for the window. Mutants `rotation off` and
// `bounce allowed` red arms (a) and (c).

export const name = "pb653_idle_hulls";

import { bounceFree, cheb, meterCells, moverCost, pickOrders, rotateList } from "../../../tests/e2e/soak-policy.mjs";

function fail(message) {
  throw new Error(message);
}

function eq(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(what + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
}

function must(ok, message) {
  if (!ok) fail(message);
}

function frame({ round = 0, pieces = [], sites = [], capitals = [], oil = null, you = "blue", era = "2023" } = {}) {
  return { round, you, pieces, sites, capitals, oil, era };
}

// [id, side, domain, kind, x, y, transport, pathLength, fighting, strength]
const piece = (id, x, y, pathLen = 0) => [id, "blue", "land", "tank", x, y, false, pathLen, false, 100];
const capitalSite = (id, name, x, y) => [id, "capital", 1, "red", name, x, y];

// A choke: five hulls on one column, red's capital three cells east of the lead hull, so every hop
// off the ladder is short (dist <= 8 -> the target itself). The meter is the pinned leg's arithmetic:
// floor(held / 29) cells, 29 = perPiece 5 + moveCostByKind.tank 24.
const CAP = { id: "13", name: "Khabarovsk", x: 40, y: 50 };
const SITES = [capitalSite("13", "Khabarovsk", 40, 50), ["32", "capital", 1, "blue", "Seattle", 20, 90]];
const OIL = (held) => ({ in: 900, demand: 825, held, out: 825, uses: true }); // bill 800 (5 pieces)

function board(cells, round, pieces) {
  return frame({ round, sites: SITES, capitals: [["13", "Khabarovsk", "red"]], pieces, oil: OIL(cells) });
}

export async function run() {
  // ---- the meter itself: floor(held / the move charge), and it is the reserve, not production ----
  // The charge is config's (perPiece + moveCostByKind.tank), read rather than hard-coded; on the
  // pinned leg it prices the same cells 29/cell did (168 -> 5, 126 -> 4, 106 -> 3, 86 -> 2).
  const probe = board(1, 0, [piece("blue:tank:1", 37, 50)]);
  const PRICE = moverCost(probe);
  must(PRICE > 0, "the config has no move charge for a tank: " + PRICE);
  eq("one cell costs exactly the charge", meterCells(board(PRICE, 0, [piece("blue:tank:1", 37, 50)])), 1);
  eq("three cells", meterCells(board(PRICE * 3, 0, [piece("blue:tank:1", 37, 50)])), 3);
  eq("a charge short of four cells pays three", meterCells(board(PRICE * 4 - 1, 0, [piece("blue:tank:1", 37, 50)])), 3);
  eq("the pinned leg's 168 held pays 5 at 29 a cell", Math.floor(168 / 29), 5);

  // ---- (a) rotation: five hulls, a 3-cell meter, 20 rounds -----------------------------------
  // The engine walks creation order and holds the tail; this model pays the first three walking
  // hulls each round and holds the rest, so "ordered" is not the test - "moved" is.
  const rotationLeg = (rotate = true) => {
    const state = [1, 2, 3, 4, 5].map((n) => ({ id: "blue:tank:" + n, x: 37, y: 50, path: 0, target: null, moved: [] }));
    const seenAt = new Map();
    for (let round = 0; round < 20; round += 1) {
      const pieces = state.map((s) => piece(s.id, s.x, s.y, s.path));
      const f = board(PRICE * 3, round, pieces);
      const rows = pickOrders(f, seenAt, { limit: 2, rotate });
      for (const row of rows) {
        if (row.park) continue;
        const s = state.find((x) => x.id === row.piece[0]);
        if (!s || s.path > 0) continue;
        s.target = row.near.target;
        s.path = cheb({ x: s.x, y: s.y }, row.near.target);
      }
      let paid = 0;
      for (const s of state) {
        if (!(s.path > 0) || !s.target) continue;
        if (paid >= 3) continue; // the meter is spent; this hull is held where it stands
        paid += 1;
        const step = { x: s.x + Math.sign(Math.round(s.target.x - s.x)), y: s.y + Math.sign(s.target.y - s.y) };
        if (step.x !== s.x || step.y !== s.y) s.moved.push(round);
        s.x = step.x;
        s.y = step.y;
        s.path -= 1;
        if (s.path === 0) s.target = null;
      }
    }
    return state;
  };

  const rotated = rotationLeg(true);
  for (const s of rotated) {
    must(s.moved.length > 0, "(a) " + s.id + " never moved in 20 rounds under rotation: the tail is still starved");
  }
  const gaps = rotated.map((s) => {
    let worst = 0;
    let last = 0;
    for (const r of s.moved) { worst = Math.max(worst, r - last); last = r; }
    return Math.max(worst, 20 - last);
  });
  must(Math.max(...gaps) < 20, "(a) a hull stood still for the whole 20-round window under rotation: " + JSON.stringify(gaps));

  // The lever is the rotation, and this is the M-1 shape: with creation order the tail never gets a
  // turn - the first two hulls take the ring every round.
  const fixedOrder = rotationLeg(false);
  const starved = fixedOrder.filter((s) => s.moved.length === 0).map((s) => s.id);
  must(starved.length >= 2, "(a) creation order did not starve the tail, so rotation is not what arm (a) measures: " + JSON.stringify(fixedOrder.map((s) => [s.id, s.moved.length])));
  eq("rotateList is a ring over the same members", rotateList([1, 2, 3, 4, 5], 2), [3, 4, 5, 1, 2]);
  eq("rotateList at 0 is the list", rotateList([1, 2, 3], 0), [1, 2, 3]);

  // ---- (b) ration: two hulls walking in front spend the meter ---------------------------------
  // Paths ahead are paid first (creation order), so the third hull is only ordered when the meter
  // still reaches it. 1 cell of meter, 2 paths ahead -> no order; 3 cells -> one order, at tank:3.
  const behind = (cells) => board(cells, 4, [
    piece("blue:tank:1", 36, 50, 3),
    piece("blue:tank:2", 36, 50, 3),
    piece("blue:tank:3", 37, 50, 0),
  ]);
  const short = pickOrders(behind(PRICE), new Map());
  eq("(b) a 1-cell meter with two paths ahead orders nothing", short.filter((row) => !row.park).length, 0);
  const room = pickOrders(behind(PRICE * 3), new Map());
  const walked = room.filter((row) => !row.park);
  eq("(b) a 3-cell meter reaches the third hull once", walked.length, 1);
  eq("(b) and it is the idle hull behind the two paths", walked[0].piece[0], "blue:tank:3");
  // The ration is the QUEUE, not a count: one path ahead of the hull needs 2 cells before it is
  // reached, so the same hull is ordered at 2 and not at 1.
  const oneAhead = (cells) => board(cells, 4, [piece("blue:tank:1", 36, 50, 3), piece("blue:tank:2", 37, 50, 0)]);
  eq("(b) one path ahead and one cell of meter: no order", pickOrders(oneAhead(PRICE), new Map()).filter((row) => !row.park).length, 0);
  const reached = pickOrders(oneAhead(PRICE * 2), new Map()).filter((row) => !row.park);
  eq("(b) two cells of meter reach past one path", reached.length, 1);
  eq("(b) and the order is the hull behind it", reached[0].piece[0], "blue:tank:2");

  // ---- (c) no bounce: the tank:11 out-and-back ------------------------------------------------
  const tank11 = [{ x: 39, y: 33 }, { x: 38, y: 33 }, { x: 36, y: 33 }];
  const kept = bounceFree(tank11, "39,33");
  eq("(c) the rung back onto last round's cell is dropped", kept[0], { x: 38, y: 33 });
  eq("(c) the rest of the ladder survives in order", kept, [{ x: 38, y: 33 }, { x: 36, y: 33 }]);
  eq("(c) no history leaves the ladder alone", bounceFree(tank11, null).length, 3);
  eq("(c) a ladder that is only the bounce is not emptied", bounceFree([{ x: 39, y: 33 }], "39,33").length, 1);
}
