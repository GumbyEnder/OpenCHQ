// Node test: PB-653 (ii) - the soak policy's queue test, and rotation only when it is needed.
//
// PB-653 (ii) (PM 14220 §1), re-cut of lever (i) at 0c27bf9 (which was NOT shipped):
//   (1) a queue test: a candidate whose paths AHEAD of it in the engine's walking order already spend
//       this round's meter is skipped, and a hull with nothing in front of it is preferred;
//   (2) rotation only when needed: rotate the priced rung only when the hull the cheapest rung would
//       pick has stood still for the window; otherwise keep the old pick.
//
// WHY. advance() pays a round's cells in `match.pieces` creation order (move.mjs:1271, debit :1566),
// so a hull later in the array cannot walk while the cells are already gone - however near its
// target. The pinned 52663281 leg froze seven hulls for 20 rounds exactly this way: the policy kept
// re-ordering the nearest hulls, the meter paid the hulls that stood first in the array, and the near
// hull's order was accepted and never walked (PB-653 DIAGNOSIS.md).
//
// Arms (each fails with its own letter):
//   (a) QUEUE. A near hull carrying a live order with two live paths ahead of it and a 1-cell meter
//       is not ordered; the hull with nothing in front of it is. With a 3-cell meter the same near
//       hull is reachable and is ordered. Both the war arm (pickOrders) and the reserve's walker
//       (reserveWalker) are graded - the card names reserveMover/reserveWalker, and the war arm is
//       where the rolled legs actually starve.
//   (b) ROTATION. While the cheapest rung is still walking (stalled 0) the pick does not move across
//       rounds; once that rung has stood still for the whole window (stalled >= STALL_ROUNDS) the
//       pick rotates to another rung.
//
// Mutants that must red this file: `queue ignored` (queueRank returns the list untouched) -> (a);
// `rotate every round` (needsRotation always true) -> (b).
// Battery: web/test/mutants/pb653ii_queue_rotation_mutants.py
import {
  STALL_ROUNDS,
  meterCells,
  moverCost,
  needsRotation,
  pathsAhead,
  pickOrders,
  queueRank,
  reserveWalker,
  rotateList,
} from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb653ii_queue_rotation";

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

// [id, side, domain, kind, x, y, transport, pathLength, fighting, strength]
const piece = (id, x, y, pathLen = 0) => [id, "blue", "land", "tank", x, y, false, pathLen, false, 100];
const capitalSite = (id, name, x, y, owner = null) => [id, "capital", 1, owner, name, x, y];
const wellSite = (id, name, x, y, owner = null) => [id, "field", 5, owner, name, x, y];

// demand is the round's bill; fuelBudget recovers fixed = demand - 5 per piece, and supply (In) is
// held well above it, so billShort() is false and the war arm runs, not the bill branch.
const oil = (held, pieces) => ({ in: 1200, demand: 500 + 5 * pieces, held, out: 500 + 5 * pieces, uses: true });

function frame({ round = 0, pieces = [], sites = [], capitals = [], held = 0 } = {}) {
  return { round, you: "blue", pieces, sites, capitals, oil: oil(held, pieces.filter((p) => p[1] === "blue").length), era: "2023" };
}

export async function run() {
  const probe = frame({ pieces: [piece("blue:tank:1", 30, 50)], held: 1 });
  const PRICE = moverCost(probe);
  must(PRICE > 0, "(a) the config has no move charge for a tank: " + PRICE);
  eq("(a) meterCells prices the reserve in cells", meterCells(frame({ pieces: [piece("blue:tank:1", 30, 50)], held: PRICE * 3 + PRICE - 1 })), 3);

  // ---- (a) the queue test ---------------------------------------------------------------
  // Creation order: A (index 0) idle and far, B (index 1) already walking, N (index 2) idle and
  // nearest the objective. The engine pays B's cells first, so a 1-cell meter never reaches N; the
  // measured freeze is the policy re-ordering N every round while its order is accepted and held.
  const CAP = { id: "13", name: "Khabarovsk", x: 40, y: 50 };
  const warSites = [capitalSite("13", "Khabarovsk", 40, 50, "red"), capitalSite("32", "Seattle", 20, 90, "blue")];
  const war = (held) => frame({
    round: 0,
    sites: warSites,
    capitals: [["13", "Khabarovsk", "red"], ["32", "Seattle", "blue"]],
    pieces: [
      piece("blue:tank:1", 18, 18, 0),  // index 0, idle, far
      piece("blue:tank:2", 22, 22, 1),  // index 1, walking: owes one cell before index 2's turn
      piece("blue:tank:3", 39, 49, 0),  // index 2, idle, nearest the capital
    ],
    held,
  });
  const oneCell = war(PRICE);
  const twoCells = war(PRICE * 2);
  eq("(a) the near hull has one cell of live path ahead of it", pathsAhead(oneCell, { piece: piece("blue:tank:3", 39, 49, 0) }), 1);
  eq("(a) the far hull has nothing ahead of it", pathsAhead(oneCell, { piece: piece("blue:tank:1", 18, 18, 0) }), 0);
  const tight = pickOrders(oneCell, new Map(), { limit: 1 }).filter((row) => !row.park);
  eq("(a) one cell of meter: one order", tight.length, 1);
  eq("(a) one cell of meter goes to the hull with nothing in front of it", tight[0].piece[0], "blue:tank:1");
  eq("(a) and the row says so", tight[0].queue, "clear");
  const tightTwo = pickOrders(oneCell, new Map(), { limit: 2 }).filter((row) => !row.park);
  eq("(a) one cell of meter: the unreachable near hull is not ordered at all", tightTwo.map((row) => row.piece[0]), ["blue:tank:1"]);
  const roomy = pickOrders(twoCells, new Map(), { limit: 2 }).filter((row) => !row.park);
  eq("(a) two cells of meter reach past the one live path, behind the clear hull",
    roomy.map((row) => row.piece[0]), ["blue:tank:1", "blue:tank:3"]);
  eq("(a) and the near hull's row is marked queued", roomy[1].queue, "queued");
  // The partition is the card's rule: unreachable rows are dropped, reachable ones keep their rank.
  eq("(a) queueRank drops an unreachable row and keeps order inside the groups",
    queueRank(oneCell, [{ piece: piece("blue:tank:3", 39, 49, 0) }, { piece: piece("blue:tank:1", 18, 18, 0) }]).map((row) => row.piece[0]),
    ["blue:tank:1"]);

  // ---- (a) the same rule for the reserve's one paid walk
  // A well three cells east of N. The reserve can pay the whole path, but a 1-cell meter with one
  // live path ahead of N means N cannot take its first step: paying its rung would waste the walk.
  const wellSites = [wellSite("77", "Plenty", 42, 49), capitalSite("32", "Seattle", 20, 90, "blue")];
  const reserve = (round) => frame({
    round,
    sites: wellSites,
    capitals: [["32", "Seattle", "blue"]],
    pieces: [
      piece("blue:tank:1", 18, 18, 0),
      piece("blue:tank:2", 22, 22, 6),
      piece("blue:tank:3", 39, 49, 0),
    ],
    held: PRICE * 60,
  });
  const rows = (f) => [
    { piece: f.pieces[0], near: { target: { id: "77", x: 42, y: 49 }, d: 25 }, stalled: 0 },
    { piece: f.pieces[2], near: { target: { id: "77", x: 42, y: 49 }, d: 3 }, stalled: 0 },
  ];
  const tightReserve = reserve(0);
  const paidTight = reserveWalker(tightReserve, rows(tightReserve), {});
  must(paidTight, "(a) the reserve walker found nothing on a 60-cell reserve");
  must(paidTight.piece[0] !== "blue:tank:3", "(a) the reserve's one walk was spent on a hull that cannot move this round: " + paidTight.piece[0]);
  eq("(a) the reserve walks the hull with nothing in front of it", paidTight.queue, "clear");
  // With NO clear hull, the reachable one is taken: P0 walks, so P1 is one cell behind and P2 two.
  const queuedOnly = (round) => {
    const f = reserve(round);
    f.pieces[0] = piece("blue:tank:1", 18, 18, 6);
    return f;
  };
  const behindRows = (f) => [
    { piece: f.pieces[1], near: { target: { id: "77", x: 42, y: 49 }, d: 25 }, stalled: 0 },
    { piece: f.pieces[2], near: { target: { id: "77", x: 42, y: 49 }, d: 3 }, stalled: 0 },
  ];
  const threeCells = queuedOnly(3);
  const paidQueued = reserveWalker(threeCells, behindRows(threeCells), {});
  eq("(a) with no clear hull a 60-cell meter reaches the cheapest queued rung", paidQueued.piece[0], "blue:tank:3");
  eq("(a) and that pick is marked queued", paidQueued.queue, "queued");
  // The meter is the same reserve the walker spends: 60 cells here. A hull ahead that still holds
  // more path than the whole meter takes every cell of the round, so no queued rung can step.
  const blockedQueued = queuedOnly(0);
  blockedQueued.pieces[0] = piece("blue:tank:1", 18, 18, 80);
  eq("(a) with no clear hull and a hull ahead holding more path than the meter, nothing can walk",
    reserveWalker(blockedQueued, behindRows(blockedQueued), {}), null);

  // ---- (b) rotation only when needed ----------------------------------------------------
  // The arm isolates ROTATION, so the cheapest rung is also the hull with nothing in front of it:
  // the queue preference from (a) cannot move the pick here, only needsRotation can.
  eq("(b) rotateList is a ring", rotateList([1, 2, 3], 1), [2, 3, 1]);
  const rotFrame = (round) => {
    const f = reserve(round);
    f.pieces = [piece("blue:tank:3", 39, 49, 0), piece("blue:tank:1", 18, 18, 0)];
    return f;
  };
  const priced = [{ piece: piece("blue:tank:3", 39, 49, 0), near: { target: { id: "77" }, d: 3 }, pathCost: 72, stalled: 0 },
    { piece: piece("blue:tank:1", 18, 18, 0), near: { target: { id: "77" }, d: 25 }, pathCost: 600, stalled: 0 }];
  const walking = rotFrame(0);
  eq("(b) a walking cheapest rung does not ask for rotation", needsRotation(walking, priced, {}), false);
  const rotRows = (f) => [
    { piece: f.pieces[0], near: { target: { id: "77", x: 42, y: 49 }, d: 3 }, stalled: 0 },
    { piece: f.pieces[1], near: { target: { id: "77", x: 42, y: 49 }, d: 25 }, stalled: 0 },
  ];
  const same = reserveWalker(walking, rotRows(walking), {});
  const sameNext = reserveWalker(rotFrame(1), rotRows(rotFrame(1)), {});
  eq("(b) the old pick is kept while it is walking", [same.piece[0], sameNext.piece[0]], ["blue:tank:3", "blue:tank:3"]);
  const stuck = priced.map((row, i) => (i === 0 ? { ...row, stalled: STALL_ROUNDS } : row));
  eq("(b) a rung stuck for the whole window asks for rotation", needsRotation(walking, stuck, {}), true);
  eq("(b) a single rung has nothing to rotate to", needsRotation(walking, [stuck[0]], {}), false);
  const stuckRows = rotRows(rotFrame(1)).map((row) => (row.piece[0] === "blue:tank:3" ? { ...row, stalled: STALL_ROUNDS } : row));
  const rotatedNext = reserveWalker(rotFrame(1), stuckRows, {});
  must(rotatedNext, "(b) rotation left the reserve walker with no pick");
  must(rotatedNext.piece[0] !== "blue:tank:3", "(b) a rung stuck for the window was still the pick: " + rotatedNext.piece[0]);
}
