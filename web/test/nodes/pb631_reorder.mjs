// PB-631: the soak's supply gate, its park rule and its re-order, on frames, without a browser.
//
// What fails if this is removed:
//   - the buy gate: the 2023 seed-1 soak bought 26 tanks against 3 fields (In 600) and 12 cities
//     + base (Out 800 before a piece), reserve 3,000, 29 fuel per tank per cell       -> `dry` at
//     r6 with 347,850 cash, and 16 of the 20 land pieces never moved one cell
//   - the park rule (PB-631 re-cut, PM 13908 §1): a fuel-short side kept ordering walkers it could
//     not pay for, so every round deepened the deficit instead of stopping it. A piece the supply
//     cannot move now comes back `park: true`, and the stall clock does not watch it.
//   - the one-walker arm (PM 13923.1): parking everything while holding a reserve passes the letter
//     of AC (c), not its point. While short, production may pay for no walker but the RESERVE may pay
//     for exactly ONE piece's whole march toward the nearest unheld well, and only when it covers that
//     path plus one round of the fixed bill; every other marchable piece still parks.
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
  airRefused,
  billShort,
  cheb,
  enemyCapitals,
  fuelBudget,
  fuelShort,
  hopCells,
  mayBuy,
  moverCost,
  MOVE_COST,
  nearestOf,
  oilTargets,
  pickOrders,
  stallWatches,
  STALL_ROUNDS,
  buyGoal,
  fuelFirst,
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

  // ---- the field is the target when the side is losing oil --------------------------------
  // In 780 against fixed 800 the side is bill-short AND losing 24 oil a round; held 500 is 20.8
  // rounds of runway, under K=30, so the oil arm wins on both cards' keys. The reserve pays for the
  // one march (13923.1). Graded FIRST: a goal that fell back to the enemy capital would find no well
  // in reserveWalker's field filter and return nothing, so this arm tells "wrong objective" apart
  // from "no walker" (M-3).
  const targets = oilTargets(opening);
  if (!targets.some((t) => t.name === "Alberta Oil Sands")) fail("PB-631: a neutral oil field is not an oil target: " + JSON.stringify(targets));
  const shortPick = pickOrders(
    frame({
      round: 0,
      sites: OPEN_SITES,
      capitals: [SMOLENSK],
      pieces: [piece("blue:tank:1", 60, 40), piece("blue:tank:2", 61, 41)],
      oil: { in: 780, demand: 804, held: 500, out: 804 },
    }),
    new Map(),
  );
  if (!shortPick.length || shortPick[0].near?.target?.name !== "Alberta Oil Sands") {
    fail("PB-631: while short of oil the first order did not aim at the nearest field: " + JSON.stringify(shortPick.map((r) => [r.park, r.near?.target?.name])));
  }
  if (shortPick[0].park === true) {
    fail("PB-631: a destitute side whose reserve covers one whole march did not send exactly one walker: " +
      JSON.stringify(shortPick.map((r) => [r.piece[0], r.park])));
  }

  // ---- In == fixed is still an oil deficit ------------------------------------------------
  // Production pays the bill and leaves NOTHING to walk: the regfix 2023 run sat at In 800 / fixed
  // 800 from r9 to r536 with its one piece parked and no order issued, because 800 < 800 is false.
  // A well is the only thing that breaks the equality, so the field is still the objective. held 59
  // against a 2-a-round deficit is 29.5 rounds of runway, under K=30, so PB-632's arm agrees.
  const brokeEven = frame({
    round: 20,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:1", 72, 56)],
    oil: { in: 800, demand: 802, held: 59, out: 802 },
  });
  const evenPick = pickOrders(brokeEven, new Map());
  if (!evenPick.length || evenPick[0].near?.target?.name !== "Alberta Oil Sands") {
    fail("PB-631: In 800 == fixed 800 with a field in view did not aim at the field: " +
      JSON.stringify(evenPick.map((r) => [r.park, r.near?.target?.name])));
  }

  // ---- the 1986 shape: short of WALKERS, not of oil, so the capital stays the objective --------
  // PM 13943 (1), 13963, 13970 §1. In 2200 against fixed 1750 with 31 ground pieces is fuelShort()
  // true (production cannot move every piece) but In > fixed, so the side is NOT losing oil. The
  // parent marcher (e776f3b) took Moscow at r70/r90 on both seeds with all 31 pieces moving; PB-631
  // parked 12 of them for r0-r103 and stalled. So: no park here, and the goal - march AND buy
  // anchor - is the capital. M-7 restores the fuelShort() park gate and reds this arm.
  const bigArmy = Array.from({ length: 31 }, (_, i) => piece("blue:open:infantry:" + i, 100 + (i % 20), 40 + Math.floor(i / 20)));
  const armyFrame = frame({
    round: 0,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: bigArmy,
    oil: { in: 2200, demand: 1812, held: 3000, out: 1812 },
  });
  const army1986 = pickOrders(armyFrame, new Map());
  if (!fuelShort(armyFrame)) fail("PB-631: the 1986 opening shape did not read as short of walkers");
  if (billShort(armyFrame)) fail("PB-631: In 2200 against fixed 1750 read as a bill deficit");
  // PB-632 runway, the same frame: demand 1812 < In 2200, so the reserve lasts forever and the
  // fuel-first arm must NOT fire. The stock test read 1.7 rounds here and fired - the 1986 regression
  // in different units. This is the arm the stock-only mutant (M-8) reds, graded before the goal so
  // the failure names the predicate and not its consequence.
  const armyReserve = fuelFirst(armyFrame);
  if (!armyReserve || armyReserve.runway !== Infinity || armyReserve.fires) {
    fail("PB-632: the 1986 shape (held 3000, In 2200, demand 1812) is not an Infinity runway with no oil arm: " +
      JSON.stringify(armyReserve));
  }
  if (army1986.some((row) => row.park === true)) {
    fail("PB-631: the 1986 opening parked pieces while its bill was paid (fuelShort must not gate a park): " +
      JSON.stringify(army1986.filter((r) => r.park).map((r) => r.piece[0])));
  }
  if (!army1986.length || army1986[0].near.target.name !== "Smolensk") {
    fail("PB-631: a side that pays its cities but cannot move every piece aimed at a well, not the capital: " +
      JSON.stringify(army1986.slice(0, 2).map((r) => [r.park, r.near?.target?.name])));
  }
  const armyGoal = buyGoal(armyFrame);
  // frodo 13978 §8.4: the pair at the fixture's own anchor (108,40). The capital is d 72 and
  // Alberta Oil Sands is d 50, so a fuelShort-keyed goal picks the nearer well; the bill key must
  // still take the capital. Graded before the generic goal check so M-8-driver-goal reds THIS arm.
  const armyAnchor = { x: 108, y: 40 };
  const capNear = nearestOf(armyAnchor, enemyCapitals(armyFrame));
  const wellNear = nearestOf(armyAnchor, oilTargets(armyFrame));
  if (!capNear || capNear.target.name !== "Smolensk" || capNear.d !== 72) {
    fail("PB-631: the 1986 anchor's capital is not Smolensk at d 72: " + JSON.stringify(capNear));
  }
  if (!wellNear || wellNear.target.name !== "Alberta Oil Sands" || wellNear.d !== 50) {
    fail("PB-631: the 1986 anchor's nearer alternative is not Alberta Oil Sands at d 50: " + JSON.stringify(wellNear));
  }
  if (wellNear.d >= capNear.d) {
    fail("PB-631: the buy-goal arm does not discriminate: the field (d " + wellNear.d + ") is not nearer than the capital (d " + capNear.d + ")");
  }
  if (armyGoal.why !== "capital" || armyGoal.goal[0]?.name !== "Smolensk" || armyGoal.goal.some((g) => g.name === "Alberta Oil Sands")) {
    fail("PB-631: the bill-keyed buy anchor took the nearer well (d 50), not the capital (d 72): " +
      JSON.stringify([armyGoal.why, armyGoal.goal.map((g) => g.name)]));
  }
  if (airRefused(armyFrame)) fail("PB-631: 1986 (In 2200, fixed 1750) refused an air buy it can pay for");
  if (!airRefused(opening)) fail("PB-631: 2023 (In 600, fixed 800) allowed an air buy that leaves the bill unpaid");
  const openingGoal = buyGoal(opening);
  if (openingGoal.why !== "oil" || openingGoal.goal[0].name !== "Alberta Oil Sands") {
    fail("PB-631: the 2023 buy anchor was not the nearest well: " + JSON.stringify([openingGoal.why, openingGoal.goal.map((g) => g.name)]));
  }

  // ---- AC (a): the fuel-short side parks the pieces it cannot pay to move -------------------
  // The reserve too thin for a whole march first: 40 in hand cannot cover 348 of path (12 cells x 29)
  // plus a round of the 800 bill, so no reserve walker exists and every piece parks. This arm keeps
  // the one-walker rule from becoming "walk whenever short" (mutant M-4).
  const reserveDry = frame({
    round: 3,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:A", 68, 44), piece("blue:tank:B", 69, 45, 3), piece("blue:tank:C", 70, 46)],
    oil: { in: 600, demand: 806, held: 40, out: 806 },
  });
  const dryPick = pickOrders(reserveDry, new Map());
  const dryOrdered = dryPick.filter((row) => row.park !== true);
  if (dryOrdered.length) {
    fail("PB-631: a fuel-short side ordered a piece it cannot pay to move: " + JSON.stringify(dryOrdered.map((r) => r.piece[0])));
  }
  if (dryPick.length !== 3 || dryPick.some((row) => row.again === true)) {
    fail("PB-631: the dry-reserve round did not park all three pieces: " + JSON.stringify(dryPick.map((r) => [r.piece[0], r.park])));
  }
  if (stallWatches(reserveDry, new Map()).length !== 0) {
    fail("PB-631: a parked piece was counted by the stall clock");
  }

  // In 600 against fixed 800: production pays for no walker at all. PB-631's one-walker rule (PM
  // 13923.1) lets the RESERVE pay for exactly one whole march toward the nearest unheld well when it
  // covers that path plus a round of the fixed bill - holding 3,000 against a 12-cell march (348) and
  // fixed 800, it does. So this round is one walker and two parked, not three parked: standing still
  // for 600 rounds while holding the reserve passes the letter of AC (c) and not its point (M-5).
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
  if (parkedPick.length !== 3) fail("PB-631: the parked round returned " + parkedPick.length + " rows for 3 pieces");
  if (orderedAnyway.length !== 1) {
    fail("PB-631: a destitute side whose reserve covers one whole march did not send exactly one walker: " +
      JSON.stringify(parkedPick.map((r) => [r.piece[0], r.park])));
  }
  const walker = orderedAnyway[0];
  if (!walker || walker.again === true) fail("PB-631: a parked piece was reported as re-ordered");
  if (!walker || !walker.near || !oilTargets(destitute).some((t) => String(t.id) === String(walker.near.target.id))) {
    fail("PB-631: while short of oil the first order did not aim at the nearest field: " +
      JSON.stringify(walker && walker.near && walker.near.target));
  }
  if (!walker || walker.near.target.name !== "Alberta Oil Sands") {
    fail("PB-631: the one reserve walker did not head for the nearest unheld well: " +
      JSON.stringify(walker && walker.near && walker.near.target.name));
  }
  const destituteBudget = fuelBudget(destitute);
  const walkerPath = walker.near.d * MOVE_COST("tank");
  if (destituteBudget.held < walkerPath + destituteBudget.fixed) {
    fail("PB-631: the reserve walker was sent on a march the reserve cannot finish plus a round of the bill: held " +
      destituteBudget.held + " < path " + walkerPath + " + fixed " + destituteBudget.fixed);
  }
  const watched = stallWatches(destitute, new Map());
  if (watched.length !== 1 || watched[0][0] !== walker.piece[0]) {
    fail("PB-631: the stall clock did not watch exactly the one walking piece: " + JSON.stringify(watched.map((p) => p[0])));
  }

  // ---- a free era (1942 uses:false): the fuel ledger does not exist, so nothing parks ---------
  // 1918 and 1942 list an In/Out budget but never pay it (the seat says uses:false, demand:null).
  // A park rule that read the listed bill would stop a war the original lets run, so the policy must
  // hand out its usual two orders and zero parks there.
  const freeEra = frame({
    round: 5,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:A", 66, 40), piece("blue:tank:B", 67, 41, 3), piece("blue:tank:C", 68, 42)],
    oil: { in: 0, demand: null, held: 0, out: 0, uses: false },
  });
  if (fuelShort(freeEra)) fail("PB-631: a 1942 frame with uses:false read as fuel-short");
  const freePick = pickOrders(freeEra, new Map());
  if (freePick.some((row) => row.park === true)) {
    fail("PB-631: a free era parked a piece: " + JSON.stringify(freePick.map((r) => [r.piece[0], r.park])));
  }
  if (freePick.length !== 2) fail("PB-631: a free era handed out " + freePick.length + " orders, expected the two-order limit");

  // ---- a paid bill marches, even when production cannot move every piece ---------------------
  // PM 13970 §1: parking is the BILL's job. In 900 against fixed 800 the side pays its bill, so it
  // is not losing oil and every piece may walk - the two-order limit is the only restraint. This is
  // the 1986 shape in miniature: production cannot move all four, and the policy still marches.
  const thin = frame({
    round: 4,
    sites: [...OPEN_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:A", 66, 40), piece("blue:tank:B", 67, 41), piece("blue:tank:C", 68, 42), piece("blue:tank:D", 69, 43)],
    oil: { in: 900, demand: 808, held: 2000, out: 808 },
  });
  if (billShort(thin)) fail("PB-631: In 900 against fixed 800 read as a bill deficit");
  const thinPick = pickOrders(thin, new Map());
  const thinParked = thinPick.filter((row) => row.park === true);
  if (thinPick.length !== 2 || thinParked.length) {
    fail("PB-631: a side that pays its bill got " + thinPick.length + " order(s) and " + thinParked.length +
      " park(s), expected the two-order limit and no park");
  }
  // Production could move three of the four; the two-order limit is what keeps the round to two.
  const carry = affordableMovers(thin);
  if (carry !== 3) fail("PB-631: In 900, fixed 800 claimed " + carry + " affordable walkers, expected 3");
  const thinBudget = fuelBudget(thin);
  if (thinBudget.fixed + thinPick.length * moverCost(thin) > thinBudget.supply) {
    fail("PB-631: the kept walkers do not fit production: fixed " + thinBudget.fixed + " + " + thinPick.length +
      " x " + moverCost(thin) + " > In " + thinBudget.supply);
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

  // The same rule in a round where production pays the bill but not every march: In 840 against
  // fixed 800, two tanks, B is stalled and within reach of the capital. Nothing parks (the bill is
  // paid) and B must still be re-ordered first - the bill gate is not a general stop, and the march
  // is the parent's behaviour on 1986.
  const shortButPayable = frame({
    round: 10,
    sites: [...RICH_SITES, ...CAPITAL_SITE],
    capitals: [SMOLENSK],
    pieces: [piece("blue:tank:B", 172, 30, 4), piece("blue:tank:A", 100, 60, 0)],
    oil: { in: 840, demand: 804, held: 900, out: 804 },
  });
  if (!fuelShort(shortButPayable)) fail("PB-631: In 840, fixed 800, two tanks did not read as short");
  if (billShort(shortButPayable)) fail("PB-631: In 840 against fixed 800 read as a bill deficit");
  if (affordableMovers(shortButPayable) < 1) fail("PB-631: In 840, fixed 800, two tanks afford no walker at all");
  if (pickOrders(shortButPayable, new Map([["blue:tank:B", { key: "172,30", round: 2 }]])).some((row) => row.park === true)) {
    fail("PB-631: a round that pays its bill parked a piece");
  }
  const shortRow = pickOrders(shortButPayable, new Map([["blue:tank:B", { key: "172,30", round: 2 }]]))[0];
  if (!shortRow || shortRow.park === true || shortRow.again !== true) {
    fail("PB-631: a stalled piece the supply can pay for was parked, not re-ordered: " + JSON.stringify(shortRow && [shortRow.piece[0], shortRow.park, shortRow.again]));
  }
  const shortFrom = { x: shortRow.piece[4], y: shortRow.piece[5] };
  const shortHops = hopCells(shortFrom, shortRow.near.target);
  if (!shortHops.length || cheb(shortFrom, shortHops[0]) === 0) {
    fail("PB-631: a short-but-payable re-order asked for the piece's own cell");
  }
}
