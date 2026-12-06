// PB-631: the soak's supply gate, its park rule and its re-order, on frames, without a browser.
//
// What fails if this is removed:
//   - the buy gate: the 2023 seed-1 soak bought 26 tanks against 3 fields (In 600) and 12 cities
//     + base (Out 800 before a piece), reserve 3,000, 29 fuel per tank per cell       -> `dry` at
//     r6 with 347,850 cash, and 16 of the 20 land pieces never moved one cell
//   - the park rule (PB-631 re-cut, PM 13908 §1): a fuel-short side kept ordering walkers it could
//     not pay for, so every round deepened the deficit instead of stopping it. A piece the supply
//     cannot move now comes back `park: true`, and the stall clock does not watch it.
//   - the re-order (PM 13908 §2): a re-order used to be graded by WHICH piece was picked. The
//     OUTCOME is the grade now: the first cell the order asks for has to differ from the piece's
//     own cell (so its cell changes next round), or the piece is parked.
//   - the fuel target: while production cannot cover the bill, the nearest oil field is the
//     objective, not the enemy capital (a field pays the army; a capital does not until it falls)
//
// The policy lives in tests/e2e/soak-policy.mjs; this node feeds it frames and asserts the
// decisions. The mutant battery (web/test/mutants/pb631_reorder_mutants.py) takes each arm away
// and expects the named line here.

import {
  affordableMovers,
  cheb,
  fuelBudget,
  fuelShort,
  hopCells,
  mayBuy,
  moverCost,
  oilTargets,
  pickOrders,
  stallWatches,
  STALL_ROUNDS,
} from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb631 fuel gate, park and re-order outcome";

function frame({ round = 0, pieces = [], sites = [], capitals = [], oil = null, you = "blue" } = {}) {
  return { round, you, pieces, sites, capitals, oil };
}

// [id, side, domain, kind, x, y, transport, pathLength, fighting, strength]
const piece = (id, x, y, pathLen = 0) => [id, "blue", "land", "tank", x, y, false, pathLen, false, 100];
// [id, kind, type, owner, name, x, y] — type 5 is an oil field, 4 a paying city
const field = (id, name, x, y, owner = null) => [id, "oilfield", 5, owner, name, x, y];
const city = (id, name, x, y) => [id, "city", 4, "blue", name, x, y];

// The 2023 opening measured on the b9359f9 soak: 3 fields, 12 paying cities, reserve 3,000.
const OPEN_SITES = [
  field("f1", "East Texas", 72, 56, "blue"),
  field("f2", "Permian Basin", 68, 58, "blue"),
  field("f3", "site_71", 62, 47, "blue"),
  field("f4", "Alberta Oil Sands", 58, 32, null),
  ...Array.from({ length: 12 }, (_, i) => city("c" + i, "city " + i, 70 + (i % 4), 40 + Math.floor(i / 4))),
];
const RICH_SITES = OPEN_SITES.map((s) => (s[2] === 5 ? [s[0], s[1], 5, "blue", s[4], s[5], s[6]] : s));
const SMOLENSK = [8, "Smolensk", "red"];
const CAPITAL_SITE = [["8", "capital", 1, "red", "Smolensk", 180, 28]];

export async function run(ctx) {
  const { fail } = ctx;

  // ---- the arithmetic of the opening ------------------------------------------------------
  const opening = frame({ sites: OPEN_SITES, capitals: [SMOLENSK], oil: { in: 600, demand: 800, held: 3000, out: 800 } });
  const budget = fuelBudget(opening);
  if (!budget || budget.fixed !== 800) fail("PB-631: the fixed bill of the 2023 opening is not 800: " + JSON.stringify(budget));
  if (!fuelShort(opening)) fail("PB-631: 600 In against an 800 bill did not read as short");
  if (!mayBuy(opening, "tank")) fail("PB-631: a side with no ground unit may not buy its opening unit, so it can never take a field");

  // One tank is on the board: production cannot move a second piece, so the gate must refuse.
  const oneTank = frame({ sites: OPEN_SITES, capitals: [SMOLENSK], pieces: [piece("blue:tank:1", 60, 47)], oil: { in: 600, demand: 802, held: 3000, out: 802 } });
  if (mayBuy(oneTank, "tank")) {
    fail("PB-631: a piece was bought that production cannot move (In 600, fixed 800, 1 piece at 29/cell)");
  }

  // A side that owns enough fields may grow: In 1200, fixed 830, ten pieces -> 1171 <= 1200.
  const ten = frame({
    sites: RICH_SITES,
    capitals: [SMOLENSK],
    pieces: Array.from({ length: 10 }, (_, i) => piece("blue:tank:" + (i + 1), 60 + i, 47)),
    oil: { in: 1200, demand: 850, held: 1200, out: 850 },
  });
  if (!mayBuy(ten, "tank")) fail("PB-631: In 1200 with 10 pieces (bill 1171) refused an eleventh piece");
  const twenty = frame({
    sites: RICH_SITES,
    capitals: [SMOLENSK],
    pieces: Array.from({ length: 20 }, (_, i) => piece("blue:tank:" + (i + 1), 60 + (i % 20), 47)),
    oil: { in: 1200, demand: 890, held: 800, out: 890 },
  });
  if (mayBuy(twenty, "tank")) fail("PB-631: In 1200 with 20 pieces (bill 1501 when moving) bought a 21st piece");

  // ---- AC (a): the fuel-short side parks the pieces it cannot pay to move -------------------
  // In 600 against fixed 800: nothing at all is affordable, so nothing may be ordered and every
  // piece is parked. This is the 2023 opening's own arithmetic, not a synthetic shortage.
  const destitute = frame({
    round: 3,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:A", 68, 44), piece("blue:tank:B", 69, 45, 3), piece("blue:tank:C", 70, 46)],
    oil: { in: 600, demand: 806, held: 3000, out: 806 },
  });
  if (affordableMovers(destitute) !== 0) fail("PB-631: In 600, fixed 800, 3 tanks claimed " + affordableMovers(destitute) + " affordable walker(s)");
  const parkedPick = pickOrders(destitute, new Map());
  const orderedAnyway = parkedPick.filter((row) => row.park !== true);
  if (orderedAnyway.length) {
    fail("PB-631: a fuel-short side ordered a piece it cannot pay to move: " + JSON.stringify(orderedAnyway.map((r) => r.piece[0])));
  }
  if (parkedPick.length !== 3) fail("PB-631: the parked round returned " + parkedPick.length + " rows for 3 pieces");
  if (parkedPick.some((row) => row.again === true)) fail("PB-631: a parked piece was reported as re-ordered");
  const watched = stallWatches(destitute, new Map());
  if (watched.length !== 0) {
    fail("PB-631: a parked piece was counted by the stall clock: " + JSON.stringify(watched.map((p) => p[0])));
  }

  // ---- AC (a), the half that is not zero: pay for what the supply carries, park the rest ----
  // In 900 against fixed 800 leaves 100: three tanks at 29/cell, and with the policy's two-order
  // limit that is two kept and two parked. The invariant the park buys: fixed + kept x price <= In.
  const thin = frame({
    round: 4,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:A", 66, 40), piece("blue:tank:B", 67, 41), piece("blue:tank:C", 68, 42), piece("blue:tank:D", 69, 43)],
    oil: { in: 900, demand: 808, held: 2000, out: 808 },
  });
  const carry = affordableMovers(thin);
  if (carry !== 3) fail("PB-631: In 900, fixed 800 claimed " + carry + " affordable walkers, expected 3");
  const thinPick = pickOrders(thin, new Map());
  const kept = thinPick.filter((row) => row.park === false);
  const rested = thinPick.filter((row) => row.park === true);
  if (kept.length !== 2 || rested.length !== 2) {
    fail("PB-631: a thin round kept " + kept.length + " and parked " + rested.length + ", expected 2/2");
  }
  const thinBudget = fuelBudget(thin);
  if (thinBudget.fixed + kept.length * moverCost(thin) > thinBudget.supply) {
    fail("PB-631: the kept walkers do not fit production: fixed " + thinBudget.fixed + " + " + kept.length +
      " x " + moverCost(thin) + " > In " + thinBudget.supply);
  }

  // ---- the field is the target while the side is short ------------------------------------
  // In 840 against fixed 800 with two tanks: short (the walk of both is 862) and still able to pay
  // for one, so this round hands out a real order and its objective is graded. In 600 leaves
  // nothing orderable at all, which would grade a park instead of a target.
  const targets = oilTargets(opening);
  if (!targets.some((t) => t.name === "Alberta Oil Sands")) fail("PB-631: a neutral oil field is not an oil target: " + JSON.stringify(targets));
  const shortPick = pickOrders(
    frame({
      round: 0,
      sites: OPEN_SITES,
      capitals: [SMOLENSK],
      pieces: [piece("blue:tank:1", 60, 40), piece("blue:tank:2", 61, 41)],
      oil: { in: 840, demand: 804, held: 3000, out: 804 },
    }),
    new Map(),
  );
  if (!shortPick.length || shortPick[0].park === true || shortPick[0].near.target.name !== "Alberta Oil Sands") {
    fail("PB-631: while short of oil the first order did not aim at the nearest field: " + JSON.stringify(shortPick.map((r) => [r.park, r.near?.target?.name])));
  }

  // ---- AC (b): a re-order has to change the piece's cell within N rounds, or park it ---------
  // B has carried a 4-cell path at 100,60 since round 2; at round 10 it has not moved for 8
  // rounds. A is idle. Both march at Smolensk; B must be first and marked `again` - and the
  // OUTCOME is graded: the first cell a re-order asks for differs from B's cell, so its cell
  // changes next round rather than the pick merely naming B.
  const seenAt = new Map([["blue:tank:B", { key: "100,60", round: 2 }]]);
  const stalled = pickOrders(
    frame({
      round: 10,
      sites: [...RICH_SITES, ...CAPITAL_SITE],
      capitals: [SMOLENSK],
      pieces: [piece("blue:tank:A", 70, 42, 0), piece("blue:tank:B", 100, 60, 4)],
      oil: { in: 1200, demand: 850, held: 1200, out: 850 },
    }),
    seenAt,
  );
  const first = stalled[0];
  if (!first || first.piece[0] !== "blue:tank:B" || first.again !== true) {
    fail("PB-631: a stalled piece was not re-ordered (path 4, same cell " + (10 - 2) + " rounds >= " + STALL_ROUNDS + "): " + JSON.stringify(stalled.map((r) => [r.piece[0], r.again, r.stalled])));
  }
  if (stalled.length !== 2) fail("PB-631: an idle and a stalled piece did not both get an order: " + JSON.stringify(stalled.map((r) => r.piece[0])));
  if (first.park === true) fail("PB-631: a stalled piece the supply can pay for was parked instead of re-ordered");
  const from = { x: first.piece[4], y: first.piece[5] };
  const hops = hopCells(from, first.near.target);
  if (!hops.length) fail("PB-631: a re-order at " + JSON.stringify(from) + " toward " + first.near.target.name + " asks for no cell");
  if (cheb(from, hops[0]) === 0) {
    fail("PB-631: the re-order did not change the piece's cell within " + STALL_ROUNDS + " rounds: first cell is " +
      JSON.stringify(hops[0]) + ", the piece stands there");
  }

  // The same rule in a fuel-short round: B is stalled AND the side can still pay for it (In 840,
  // fixed 800, two tanks -> one affordable walker), so the re-order must still move it - the park
  // rule is not a general stop. A is idle and farther from the field, so it is the one parked.
  const shortButPayable = frame({
    round: 10,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:B", 60, 33, 4), piece("blue:tank:A", 100, 60, 0)],
    oil: { in: 840, demand: 804, held: 900, out: 804 },
  });
  if (!fuelShort(shortButPayable)) fail("PB-631: In 840, fixed 800, two tanks did not read as short");
  if (affordableMovers(shortButPayable) < 1) fail("PB-631: In 840, fixed 800, two tanks afford no walker at all");
  const shortRow = pickOrders(shortButPayable, new Map([["blue:tank:B", { key: "60,33", round: 2 }]]))[0];
  if (!shortRow || shortRow.park === true || shortRow.again !== true) {
    fail("PB-631: a stalled piece the supply can pay for was parked, not re-ordered: " + JSON.stringify(shortRow && [shortRow.piece[0], shortRow.park, shortRow.again]));
  }
  const shortFrom = { x: shortRow.piece[4], y: shortRow.piece[5] };
  const shortHops = hopCells(shortFrom, shortRow.near.target);
  if (!shortHops.length || cheb(shortFrom, shortHops[0]) === 0) {
    fail("PB-631: a short-but-payable re-order asked for the piece's own cell");
  }
}
