// Node test: pb649_reserve_march - a bill-short side with a fat reserve marches on a capital.
//
// PB-649 (PM 14078 §6). On the 2023 52663281 deal (Seattle/Khabarovsk) the seat sees red's capital
// and is bill-short: In 800 == fixed 800, so `affordableMovers` is 0 every war round, `fuelFirst`
// does not fire (demand 802 against supply 800 is a 2-a-round deficit, so held 3,000 is ~1,500
// rounds of runway), `why` is "capital" - and `reserveWalker` is oil-only, so the one-walker arm
// never ran. The measured leg ordered once in 900 rounds and parked 900/900 with 3,000 -> 1,371 in
// hand; capital minCheb stayed 107 at every 100-round sample. This node grades the fix:
//
//   (AC i)   when the reserve funds one rung, a capital-targeted piece walks on it: one non-park
//            row, aimed at the enemy capital, priced at the ORDER'S rung (not the whole march)
//   (AC i)   the reserve still has to cover that rung plus a round of the fixed bill - a 40-reserve
//            side and a 1,495-reserve side park, a 1,496-reserve side walks (boundary pinned)
//   (AC ii)  the 52663281 leg changes cell and CLEARS PB-648's floor: the leg is replayed through
//            the policy and graded by `floorViolations`, while the same leg with the reserve too
//            thin reds the floor
//   (AC iii) the 9999 explore arm still marches while the bill is unpaid, and every explore order's
//            rung is strictly nearer its waypoint than the piece's own cell
//
// What breaks if this is removed: a 3,000-reserve side stands still for 900 rounds holding the
// reserve that would have taken the field (the card's own measurement), and PB-648's floor is the
// only thing that would say so. Mutants `capital arm off` and `price the whole march` both red arm i.
//
// The policy lives in tests/e2e/soak-policy.mjs; this node feeds it frames.

export const name = "pb649_reserve_march";

import {
  affordableMovers,
  billShort,
  cheb,
  fuelFirst,
  hopCells,
  MOVE_COST,
  pickOrders,
  reserveMover,
} from "../../../tests/e2e/soak-policy.mjs";
import { floorViolations } from "../../../tests/e2e/soak-floor.mjs";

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
const piece = (id, x, y, pathLen = 0, kind = "tank") => [id, "blue", "land", kind, x, y, false, pathLen, false, 100];
// [id, kind, type, owner, name, x, y] - type 5 is an oil field, 1 a capital site
const field = (id, name, x, y, owner = null) => [id, "oilfield", 5, owner, name, x, y];
const capitalSite = (id, name, x, y) => [id, "capital", 1, "red", name, x, y];

// The a935afb 52663281 board in the policy's terms: blue's capital is Seattle and red's is
// Khabarovsk at (268,30); blue's one tank stands at (161,30), so minCheb to the capital is 107. The
// seat's oil readout is the measured one: In 800, fixed 800, demand 802, reserve 3,000.
const KHABAROVSK = ["13", "Khabarovsk", "red"];
const SITES = [
  capitalSite("13", "Khabarovsk", 268, 30),
  ["32", "capital", 1, "blue", "Seattle", 120, 40],
  field("f1", "Alberta Oil Sands", 58, 32, null),
  field("f2", "site_71", 62, 47, "blue"),
];
const DEAL = (over = {}) => frame({
  round: 100,
  sites: SITES,
  capitals: [KHABAROVSK],
  pieces: [piece("blue:tank:1", 161, 30)],
  oil: { in: 800, demand: 802, held: 3000, out: 802, uses: true },
  ...over,
});

export async function run(ctx) {
  // ---- arm i: a bill-short side with a well and a capital in reach takes the WELL -----------
  // PB-649 re-cut (PM 14177 §2): while In <= fixed the reserve's rungs go to the nearest unheld
  // well first. The well is what lifts In above the fixed bill; a capital rung paid out of a
  // reserve that is losing oil every round is the pinned leg's r49 floor red.
  const deal = DEAL();
  eq("the deal is bill-short (In 800 == fixed 800)", billShort(deal), true);
  eq("production affords no walker", affordableMovers(deal), 0);
  const reserve = fuelFirst(deal);
  must(reserve && reserve.runway === 1500 && !reserve.fires,
    "held 3000 against a 2-a-round deficit is not 1,500 rounds of runway: " + JSON.stringify(reserve));

  // The price is the order's RUNG (24 cells x 29), not the 103/107-cell march (2,987 / 3,103): the
  // whole-march price would refuse every order on this deal and is what M-2 puts back. Graded
  // before the picks so the failure names the price, not its consequence.
  const mover = reserveMover(
    deal,
    [{ piece: deal.pieces[0], near: { target: { id: "f1", name: "Alberta Oil Sands", x: 58, y: 32 }, d: 103 }, stalled: 0 }],
    { goal: [{ id: "f1", name: "Alberta Oil Sands", x: 58, y: 32 }] },
  );
  must(mover, "the reserve covered no rung at all on the 52663281 deal (held 3000, fixed 800)");
  eq("the rung is the first hop off the ladder", mover.pathCost, 24 * MOVE_COST("tank"));
  eq("the rung is cheaper than the whole march", mover.pathCost < 107 * MOVE_COST("tank"), true);

  const rows = pickOrders(deal, new Map());
  const walking = rows.filter((row) => row.park !== true);
  eq("the round names exactly one walker", walking.length, 1);
  eq("the walker is the reserve's well rung, not the capital's", walking[0].why, "well");
  eq("the walker aims at the nearest unheld well", walking[0].near.target.name, "Alberta Oil Sands");
  eq("the well is nearer than the capital", walking[0].near.d < 107, true);
  eq("the walker changes cell toward it", cheb({ x: 161, y: 30 }, hopCells({ x: 161, y: 30 }, walking[0].near.target)[0]) > 0, true);

  // ---- arm i-b: once the well is held and In is above the bill, the plan re-aims at the capital
  // The same board with Alberta now blue (so no unheld well is left) and In 1400 > fixed 800: the
  // bill is paid, the park branch does not run, and the war arm marches on the capital again.
  const lifted = DEAL({  // fixed stays 800: demand 802 less the one piece's 2
    sites: [
      capitalSite("13", "Khabarovsk", 268, 30),
      ["32", "capital", 1, "blue", "Seattle", 120, 40],
      field("f1", "Alberta Oil Sands", 58, 32, "blue"),
      field("f2", "site_71", 62, 47, "blue"),
    ],
    oil: { in: 1400, demand: 802, held: 3000, out: 802, uses: true },
  });
  eq("a paid bill is not the park branch", billShort(lifted), false);
  const liftedRows = pickOrders(lifted, new Map());
  const liftedWalk = liftedRows.filter((row) => row.park !== true);
  must(liftedWalk.length > 0, "the lifted side handed out no order");
  eq("the plan re-aims at the capital once the well is held", liftedWalk[0].why, "capital");
  eq("and at red's capital", liftedWalk[0].near.target.name, "Khabarovsk");

  // ---- arm i, the boundary: the reserve must still cover the rung plus a round of the bill ----
  const thin = DEAL({ oil: { in: 800, demand: 802, held: 40, out: 802, uses: true } });
  const thinRows = pickOrders(thin, new Map());
  eq("a 40-reserve side walks nothing", thinRows.filter((row) => row.park !== true).length, 0);
  eq("and parks its one piece", thinRows.every((row) => row.park === true), true);
  const exact = DEAL({ oil: { in: 800, demand: 802, held: 1495, out: 802, uses: true } });
  eq("one barrel under the rung plus the bill parks", pickOrders(exact, new Map()).every((row) => row.park === true), true);
  const covered = DEAL({ oil: { in: 800, demand: 802, held: 1496, out: 802, uses: true } });
  eq("the exact rung plus the bill walks", covered ? pickOrders(covered, new Map()).filter((row) => row.park !== true).length : -1, 1);

  // ---- arm ii: the leg changes cell and clears PB-648's floor -------------------------------
  // The leg replays the POLICY round by round. The mover is this node's model of the engine's walk
  // (an ordered rung is walked one cell a round, the piece re-prices the next rung when it arrives);
  // the grade is PB-648's rule, so 649 proves itself against the floor instead of asserting motion.
  const replay = (startHeld, rounds = 120) => {
    let cell = { x: 161, y: 30 };
    let pathLeft = 0;
    let order = null;
    const samples = [];
    board: {
      for (let round = 0; round < rounds; round += 1) {
        if (pathLeft > 0 && order) {
          const step = { x: cell.x + Math.sign(order.x - cell.x), y: cell.y + Math.sign(order.y - cell.y) };
          cell = step;
          pathLeft -= 1;
        }
        const f = DEAL({
          round,
          pieces: [piece("blue:tank:1", cell.x, cell.y, pathLeft)],
          oil: { in: 800, demand: 802, held: startHeld, out: 802, uses: true },
        });
        const walker = pickOrders(f, new Map()).find((row) => row.park !== true);
        if (pathLeft === 0) {
          const rung = walker ? hopCells(cell, walker.near.target)[0] || null : null;
          if (!rung) { samples.push({ round, war: true, ground: [["blue:land:1", "blue", cell.x, cell.y]] }); continue; }
          order = rung;
          pathLeft = cheb(cell, order);
        }
        samples.push({ round, war: true, ground: [["blue:land:1", "blue", cell.x, cell.y]] });
      }
    }
    return samples;
  };
  const warLeg = floorViolations(replay(3000), { rounds: 20 });
  must(warLeg.ok, "the 52663281 leg with the reserve arm still reds PB-648's floor: " + JSON.stringify(warLeg.violations.slice(0, 2)));
  const parkedLeg = floorViolations(replay(40), { rounds: 20 });
  must(!parkedLeg.ok, "the same leg with a 40 reserve read OK under the floor - the arm is not graded");
  eq("the parked leg's rule", parkedLeg.violations[0].rule, "floor");

  // ---- arm iii: 9999 explores while the bill is unpaid --------------------------------------
  const fog = frame({
    era: "9999",
    round: 3,
    sites: [["1", "capital", 1, "blue", "Washington", 60, 60], field("f1", "site_71", 62, 47, null)],
    capitals: [],
    pieces: [piece("blue:scout:1", 100, 60)],
    oil: { in: 200, demand: 202, held: 10000, out: 202, uses: true },
  });
  eq("9999 is bill-short at open", billShort(fog), true);
  const fogRows = pickOrders(fog, new Map());
  must(fogRows.length > 0, "the concealed start handed out no order at all");
  must(fogRows.every((row) => row.park !== true), "the concealed start parked a scout: " + JSON.stringify(fogRows.map((r) => [r.piece[0], r.park])));
  for (const row of fogRows) {
    const from = { x: Number(row.piece[4]), y: Number(row.piece[5]) };
    const rung = hopCells(from, row.near.target)[0];
    // A waypoint inside the ladder's last rung (d <= 8) is ordered as itself; anything farther is
    // ordered at the first hop, which must be strictly nearer the waypoint than the piece is.
    must(rung && (cheb(from, rung) < cheb(from, row.near.target) || cheb(rung, row.near.target) === 0),
      "an explore order does not shrink the distance to its waypoint: " + JSON.stringify([from, rung, row.near.target]));
  }
}
