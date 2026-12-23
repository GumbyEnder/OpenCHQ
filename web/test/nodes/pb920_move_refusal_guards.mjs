// PB-920 — movement refusal guard: the naval land refusal (Manual p.21, "A ship cannot end on
// land.") and the write order around the entrench/repair/pin drop in issueOrder.
//
// VERIFY-FIRST (the card's rule): the sea-vs-land pace seam is heavily pinned already —
// walkRounds/stepsThisPass/cellsPerRound are graded by pb117_sea_hop, pb615_path_cost, move_eta,
// pb696_step_cost_row, measured_round, pb480_lake_pace, pb670_meter, pb652_escort_arm and
// move_massed — and the same-cell refusal string is PB-191's (pb191_self_order, pb492_discard),
// with pb906 owning the entrenchment TICK path and pb919 the room-transition resets. What NO node
// test and NO mutant battery pins is the naval land refusal itself (the string "A ship cannot end
// on land." has zero hits in web/test/) and the write order around it: the entrench/repair/pin
// drop in issueOrder must fire on an ACCEPTED order and never on a REFUSED one — the exact
// defect PB-191's own comment in planOrder documents (a refused order used to fall through and
// clear the state). The Show Paths/Destinations seam is page-side UI state (app.js), not server
// logic, and is not graded here.
//
// The arms call planOrder/issueOrder DIRECTLY (unit level, no server, no account store), so they
// grade the order logic instead of re-running the room that combat_rules already runs. Each arm
// names the contract it pins, and the mutation battery kills each one by name:
//
//   p920-ship-cannot-end-on-land         a ship ordered onto land is refused with the manual's
//                                        exact sentence, and the preview writes nothing
//   p920-ship-refusal-through-issueorder the same refusal comes back through issueOrder verbatim,
//                                        writing nothing to the hull
//   p920-refused-order-touches-nothing   a refused order leaves entrench, repair, pin and the
//                                        still/fight counters exactly as they were
//   p920-accepted-order-drops-entrench   an accepted move order ends digging, repairing and
//                                        pinning (Manual p.22) — the positive baseline without
//                                        which the refusal arm would pass vacuously
//
// The board is the real served board: the water cell and the land pair are FOUND by scanning with
// the same isWater/wrapX predicates planOrder itself uses, so the guard follows the extract on
// this host instead of trusting a remembered coordinate.
//
// Everything graded here is server-side and deterministic on the served extract; no arm
// rests on port-only behaviour and none is left open.

import { CELL_W, CELL_H } from "../../server/board.mjs";
import { issueOrder, isWater, planOrder, wrapX } from "../../server/move.mjs";

export const name = "pb920_move_refusal_guards";

const NAVAL_LAND_REFUSAL = "A ship cannot end on land.";
const OWN_CELL_REFUSAL = "That piece is already on that cell.";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

// The served board's first water cell that touches a non-water cell on one of its four edges.
// isWater is planOrder's own predicate (terrain id <= WATER_MAX_ID), so a pair found here is a
// pair the naval branch will grade the same way.
function findNavalPair() {
  for (let y = 0; y < CELL_H; y += 1) {
    for (let x = 0; x < CELL_W; x += 1) {
      if (!isWater(x, y)) continue;
      for (const [dx, dy] of NEIGHBOURS) {
        const nx = wrapX(x + dx);
        const ny = y + dy;
        if (ny < 0 || ny >= CELL_H) continue;
        if (!isWater(nx, ny)) return { water: { x, y }, land: { x: nx, y: ny } };
      }
    }
  }
  must(false, "(p920-board) the served board carries no water cell touching land for the naval arms to grade");
  return null;
}

function unit(id, side, domain, kind, x, y, extra = {}) {
  return {
    id,
    side,
    domain,
    kind,
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
    meter: 80,
    ...extra,
  };
}

function matchOf(pieces) {
  return {
    era: "1986",
    round: 1,
    clock: "running",
    pieces,
    sites: [],
    capitals: {},
    sides: { blue: {}, red: {} },
    airRng: { state: 10359 },
    foughtRound: -1,
    over: false,
    winner: null,
  };
}

// The served board's first land cell whose neighbour is also land AND an adjacent move order from
// it comes back ACCEPTED (planOrder probes it with a throwaway piece, so wasteland, occupancy and
// walk refusals are all skipped by the probe itself). The probe writes nothing — planOrder is a
// preview by contract.
function findWalkablePair() {
  for (let y = 0; y < CELL_H; y += 1) {
    for (let x = 0; x < CELL_W; x += 1) {
      if (isWater(x, y)) continue;
      for (const [dx, dy] of NEIGHBOURS) {
        const nx = wrapX(x + dx);
        const ny = y + dy;
        if (ny < 0 || ny >= CELL_H) continue;
        if (isWater(nx, ny)) continue;
        const foot = unit("blue:probe", "blue", "land", "infantry", x, y);
        const probe = planOrder(matchOf([foot]), "blue", "blue:probe", nx, ny);
        if (probe && probe.ok === true && Array.isArray(probe.path) && probe.path.length > 0) {
          return { from: { x, y }, to: { x: nx, y: ny } };
        }
      }
    }
  }
  must(false, "(p920-board) the served board carries no land cell with an accepted adjacent move for the entrench arm to grade");
  return null;
}

export async function run() {
  const naval = findNavalPair();
  const walk = findWalkablePair();

  // p920-ship-cannot-end-on-land — the manual's naval sentence, verbatim. A hull standing on a
  // water cell beside land, ordered onto that land cell: the naval branch's FIRST check refuses
  // it, before any holder check and before any route is built, and the preview writes nothing.
  {
    const hull = unit("blue:d1", "blue", "sea", "destroyer", naval.water.x, naval.water.y);
    const match = matchOf([hull]);
    const plan = planOrder(match, "blue", "blue:d1", naval.land.x, naval.land.y);
    must(
      plan && plan.error === NAVAL_LAND_REFUSAL,
      "(p920-ship-cannot-end-on-land) a ship ordered onto land must be refused with the manual's exact sentence, got " +
        JSON.stringify(plan && plan.error),
    );
    must(
      plan.ok === undefined && plan.path === undefined,
      "(p920-ship-cannot-end-on-land) the refused naval preview must carry no ok flag and no path",
    );
    must(
      hull.x === naval.water.x && hull.y === naval.water.y && hull.path.length === 0,
      "(p920-ship-cannot-end-on-land) the preview must write nothing to the hull",
    );
  }

  // p920-ship-refusal-through-issueorder — the same refusal through the real order door: the
  // server refuses, the string reaches the player verbatim, and the hull is untouched. Without
  // this arm a guard that only graded the preview would pass while issueOrder wrote on refusal.
  {
    const hull = unit("blue:d1", "blue", "sea", "destroyer", naval.water.x, naval.water.y);
    const match = matchOf([hull]);
    const res = issueOrder(match, "blue", "blue:d1", naval.land.x, naval.land.y);
    must(
      res && res.error === NAVAL_LAND_REFUSAL,
      "(p920-ship-refusal-through-issueorder) the naval refusal must come back through issueOrder verbatim, got " +
        JSON.stringify(res && res.error),
    );
    must(
      hull.x === naval.water.x && hull.y === naval.water.y && hull.path.length === 0 && hull.pace === 1,
      "(p920-ship-refusal-through-issueorder) the refused order must write nothing to the hull",
    );
  }

  // p920-refused-order-touches-nothing — PB-191's defect, graded from the state side: an order
  // whose destination is the piece's own cell is refused, and the refusal must leave entrench,
  // repair, pin and the still/fight counters exactly as they were. This is the arm the
  // drop-before-the-early-return mutant dies to.
  {
    const cell = naval.land; // any land cell works: the refusal fires before the domain branch
    const foot = unit("blue:f1", "blue", "land", "infantry", cell.x, cell.y, {
      entrenched: true,
      repairing: true,
      pinned: true,
      stillRounds: 3,
      fightRounds: 2,
      orderCell: { x: cell.x, y: cell.y },
      path: [{ x: cell.x, y: cell.y, pace: 1 }],
      pace: 2,
    });
    const match = matchOf([foot]);
    const res = issueOrder(match, "blue", "blue:f1", cell.x, cell.y);
    must(
      res && res.error === OWN_CELL_REFUSAL,
      "(p920-refused-order-touches-nothing) the own-cell order must be refused with PB-191's sentence, got " +
        JSON.stringify(res && res.error),
    );
    must(
      foot.entrenched === true && foot.repairing === true && foot.pinned === true,
      "(p920-refused-order-touches-nothing) a refused order must leave entrench, repair and pin untouched",
    );
    must(
      foot.stillRounds === 3 && foot.fightRounds === 2 && foot.orderCell.x === cell.x && foot.orderCell.y === cell.y,
      "(p920-refused-order-touches-nothing) a refused order must leave the still/fight counters and the stored order cell untouched",
    );
    must(
      foot.path.length === 1 && foot.path[0].x === cell.x && foot.path[0].y === cell.y && foot.pace === 2,
      "(p920-refused-order-touches-nothing) a refused order must leave the stored path and pace untouched",
    );
  }

  // p920-accepted-order-drops-entrench — the positive baseline (Manual p.22: a move order loses
  // entrench; a pinned unit stands until it is re-ordered). Without this arm the refusal arm
  // above would pass vacuously if the drop block were deleted outright, and the
  // drop-removed mutant would have nothing to die to.
  {
    const foot = unit("blue:f1", "blue", "land", "infantry", walk.from.x, walk.from.y, {
      entrenched: true,
      repairing: true,
      pinned: true,
      stillRounds: 5,
      fightRounds: 4,
      path: [{ x: walk.from.x, y: walk.from.y, pace: 1 }],
    });
    const match = matchOf([foot]);
    const res = issueOrder(match, "blue", "blue:f1", walk.to.x, walk.to.y);
    must(
      res && res.ok === true,
      "(p920-accepted-order-drops-entrench) the adjacent land order must be accepted, got " +
        JSON.stringify(res && res.error),
    );
    must(
      foot.entrenched === false && foot.repairing === false && foot.pinned === false,
      "(p920-accepted-order-drops-entrench) an accepted move order must end digging, repairing and pinning",
    );
    must(
      foot.stillRounds === 0 && foot.fightRounds === 0,
      "(p920-accepted-order-drops-entrench) an accepted move order must reset the still/fight counters",
    );
    must(
      foot.orderCell && foot.orderCell.x === walk.to.x && foot.orderCell.y === walk.to.y,
      "(p920-accepted-order-drops-entrench) an accepted move order must store the order cell (PB-687)",
    );
    must(
      Array.isArray(foot.path) && foot.path.length > 0 && foot.pace >= 1,
      "(p920-accepted-order-drops-entrench) an accepted move order must write the planned path and a pace",
    );
  }
}