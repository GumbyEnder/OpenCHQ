// Node test: PB-653 (ii) - the soak policy's queue test. (PB-661 removed the rotation arm; see below.)
//
// PB-653 (ii) (PM 14220 §1), re-cut of lever (i) at 0c27bf9 (which was NOT shipped):
//   (1) a queue test: a candidate whose paths AHEAD of it in the engine's walking order already spend
//       this round's meter is skipped, and a hull with nothing in front of it is preferred;
//   (2) ROTATION - REMOVED by PB-661 (PM 14396 s2). The rotation existed only because advance()
//       debited the side's oil per cell, so a hull later in `match.pieces` could starve whatever the
//       policy ordered. PB-661 moved that charge to one bill per ordered piece per round, so there
//       is no per-hull starvation left to rotate against and needsRotation/rotateList are gone.
//
// WHY the queue test still matters. advance() walks pieces in `match.pieces` creation order, so the
// round's CELLS still go to whoever stands first - the charge moved, the walking order did not. The
// pinned 52663281 leg froze seven hulls for 20 rounds exactly this way (PB-653 DIAGNOSIS.md).
//
// Arms (each fails with its own letter):
//   (a) QUEUE. A near hull carrying a live order with two live paths ahead of it and a 1-cell meter
//       is not ordered; the hull with nothing in front of it is. With a 3-cell meter the same near
//       hull is reachable and is ordered. Both the war arm (pickOrders) and the reserve's walker
//       (reserveWalker) are graded - the card names reserveMover/reserveWalker, and the war arm is
//       where the rolled legs actually starve.
//
// Mutants that must red this file: `queue ignored` (queueRank returns the list untouched) -> (a).
// Battery: web/test/mutants/pb653ii_queue_mutants.py
import {
  meterCells,
  moverCost,
  pathsAhead,
  pickOrders,
  queueRank,
  reserveWalker,
} from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb653ii_queue";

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

  // ---- (b) GONE: the rotation --------------------------------------------------------------
  // PB-661 removed needsRotation/rotateList from soak-policy.mjs with the per-cell charge. There is
  // no (b) arm to grade any more; the queue test above is the whole of PB-653 (ii)'s surviving rule.
}
