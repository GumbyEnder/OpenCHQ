// PB-632: the concealed start (era 9999, "????") — the deal check, the explore-first policy and
// PB-490's r0 leak guard, on frames, without a browser.
//
// What fails if this is removed:
//   - the opening unit: the 9999 seat opens with NO visible enemy capital and NO visible field
//     (PB-490 hides red's capital and every non-own site), so PB-631's exception — "a side with no
//     ground unit may buy one, if a field is visible" — refused every purchase and the war never
//     moved a piece. Under concealment the first unit is the only way to find the ground that pays.
//   - the explore goal: with no enemy capital in the frame, pickOrders had an empty goal and
//     returned no orders at all. The policy now aims at the nearest UNCOVERED waypoint of a lattice
//     one sight radius apart, so the sweep keeps looking instead of sweeping in place.
//   - the leak guard: PB-490 is what makes "one capital in the frame" a scenario instead of a
//     defect. A seat frame that NAMES the enemy capital at round 0 must red, or the concealment can
//     fail open and the run would happily march at a capital Blue was never meant to know.
//
// The policy lives in tests/e2e/soak-policy.mjs; this node feeds it frames and asserts the
// decisions. The mutant battery (web/test/mutants/pb632_fog_mutants.py) takes each arm away and
// expects the named line here.

import {
  seatFrameLeaksCapital,
  mayBuy,
  sightMap,
  markSighted,
  exploreTargets,
  waypoints,
  pickOrders,
  capitalDistanceSquared,
  CAPITAL_MIN_DIST2,
  SIGHT,
  fuelFirst,
} from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb632 concealed start: explore-first and the r0 leak guard";

function frame({ round = 0, era = "9999", pieces = [], sites = [], capitals = [], oil = null, you = "blue" } = {}) {
  return { round, era, you, pieces, sites, capitals, oil };
}

// [id, side, domain, kind, x, y, transport, pathLength, fighting, strength]
const piece = (id, x, y, pathLen = 0) => [id, "blue", "land", "infantry", x, y, false, pathLen, false, 100];
// [id, kind, type, owner, name, x, y] — type 1 blue capital, 2 red capital, 5 oil field
const site = (id, kind, type, owner, name, x, y) => [id, kind, type, owner, name, x, y];

// The 9999 opening as the seat reads it: its own capital (Cam Ranh, 87,112 on the run this card
// was filed from) and nothing else. In 200 / Out 200, reserve 10,000 (resources.reserveByEra).
const OWN_CAPITAL = site("56", "capital", 1, "blue", "Cam Ranh", 87, 112);
const RED_CAPITAL = site("17", "capital", 2, "red", "Paris", 51, 9);
const CONCEALED_OPENING = frame({
  sites: [OWN_CAPITAL],
  capitals: [["56", "Cam Ranh", "blue"]],
  pieces: [],
  oil: { in: 200, out: 200, demand: 200, held: 10000, wells: 0, short: false, unmet: false },
});

export async function run(ctx) {
  const { fail } = ctx;

  // ---- the seat frame is concealed, and that is not a missing deal -------------------------
  if (seatFrameLeaksCapital(CONCEALED_OPENING)) {
    fail("PB-632: a frame that names only the seat's own capital was read as a leak");
  }
  const leaked = frame({
    sites: [OWN_CAPITAL, RED_CAPITAL],
    capitals: [["56", "Cam Ranh", "blue"], ["17", "Paris", "red"]],
    oil: CONCEALED_OPENING.oil,
  });
  if (!seatFrameLeaksCapital(leaked)) {
    fail("PB-632: a 9999 seat frame that names the enemy capital at round 0 was not flagged (PB-490)");
  }
  // The same rows at r1 are the war, not a leak: once round 1 runs, a capital in the frame is a
  // found capital.
  if (seatFrameLeaksCapital({ ...leaked, round: 1 })) {
    fail("PB-632: the leak guard fired after round 0, when the capital can legitimately be in view");
  }
  // A measured era is a public board: red's capital is supposed to be in Blue's frame.
  if (seatFrameLeaksCapital({ ...leaked, era: "1986" })) {
    fail("PB-632: the leak guard fired on a measured era (`1986`), whose capitals are not concealed");
  }

  // ---- the opening unit survives the fuel gate under concealment ---------------------------
  // In 200, the fixed bill is 200, so production can move nothing; with no field VISIBLE, PB-631's
  // exception (which required a visible field) refused the only unit the seat could field.
  if (!mayBuy(CONCEALED_OPENING, "infantry")) {
    fail("PB-632: on the concealed start a side with no ground unit may not buy its opening unit, so nothing can ever move");
  }
  // The gate still holds once a unit exists: the reserve, not production, is paying for every cell.
  const oneScout = frame({
    ...CONCEALED_OPENING,
    pieces: [piece("blue:infantry:1", 87, 112)],
    oil: { in: 200, out: 202, demand: 202, held: 10000, wells: 0, short: true, unmet: false },
  });
  if (mayBuy(oneScout, "infantry")) {
    fail("PB-632: a concealed-start side bought a second unit that production cannot move (In 200, bill 202 + 17/cell)");
  }
  // A measured-era side with no visible field still needs a field to justify the opening unit.
  const measured = frame({ ...CONCEALED_OPENING, era: "1986" });
  if (mayBuy(measured, "infantry")) {
    fail("PB-632: the concealed-start exception leaked into a measured era (1986 bought with no visible field)");
  }

  // ---- explore-first: no capital in view means aim at uncovered ground ---------------------
  const grid = waypoints();
  if (!grid.length) fail("PB-632: the waypoint lattice is empty");
  const spacing = grid.find((p) => p.x > 0);
  if (!spacing || spacing.x !== SIGHT) {
    fail("PB-632: the waypoint spacing is not one sight radius (" + SIGHT + "): " + JSON.stringify(spacing));
  }
  const scoutFrame = frame({
    ...CONCEALED_OPENING,
    pieces: [piece("blue:infantry:1", 87, 112)],
    oil: { in: 200, out: 202, demand: 202, held: 10000, wells: 0, short: true, unmet: false },
  });
  const seen = sightMap();
  markSighted(scoutFrame, seen);
  const seenCount = seen.reduce((sum, v) => sum + (v ? 1 : 0), 0);
  // A scout sees a (2*sightCells+1)^2 square, less the rows off the top/bottom edge.
  if (seenCount < 200) fail("PB-632: a piece on the board saw " + seenCount + " cells, not its sight square");
  const orders = pickOrders(scoutFrame, new Map(), { seen, waypoints: grid });
  if (!orders.length) {
    fail("PB-632: with no enemy capital in the seat frame the policy returned no order at all (it must explore)");
  }
  if (orders[0].why !== "explore") {
    fail("PB-632: with no enemy capital in view the first order was not an explore order: why=" + JSON.stringify(orders[0].why));
  }
  if (seen[orders[0].near.target.y * 320 + orders[0].near.target.x]) {
    fail("PB-632: the policy aimed at a waypoint whose ground the army had already seen: " + orders[0].near.target.name);
  }
  // Two idle pieces take two different waypoints, not the same one twice.
  const two = frame({
    ...scoutFrame,
    pieces: [piece("blue:infantry:1", 87, 112), piece("blue:infantry:2", 100, 60)],
  });
  const twoOrders = pickOrders(two, new Map(), { seen, waypoints: grid });
  if (twoOrders.length !== 2) fail("PB-632: two idle pieces produced " + twoOrders.length + " explore orders");
  if (String(twoOrders[0].near.target.id) === String(twoOrders[1].near.target.id)) {
    fail("PB-632: two pieces were sent to the same unexplored waypoint: " + twoOrders[0].near.target.name);
  }
  // Seeing the whole map is the end of the sweep, not a crash: no goal, no order.
  const allSeen = sightMap();
  allSeen.fill(1);
  if (exploreTargets(scoutFrame, allSeen, grid).length !== 0) {
    fail("PB-632: a fully seen map still produced explore targets");
  }
  // Water and wasteland are not places to send a piece: the mask must drop those waypoints.
  const landOnly = new Uint8Array(grid.length ? 320 * 136 : 0);
  landOnly.fill(1);
  const water = grid.find((p) => p.x > 0);
  landOnly[water.y * 320 + water.x] = 0;
  const masked = exploreTargets(scoutFrame, allSeen, [water], { land: landOnly });
  if (masked.length !== 0) fail("PB-632: an explore order was aimed at water/wasteland (" + water.id + ")");

  // ---- a visible capital outranks exploration --------------------------------------------
  const capitalFrame = frame({
    ...scoutFrame,
    sites: [OWN_CAPITAL, RED_CAPITAL],
    capitals: [["56", "Cam Ranh", "blue"], ["17", "Paris", "red"]],
  });
  const attack = pickOrders(capitalFrame, new Map(), { seen: sightMap(), waypoints: grid });
  if (!attack.length || attack[0].why !== "capital") {
    fail("PB-632: a visible enemy capital did not become the goal: " + JSON.stringify(attack.map((r) => r.why)));
  }
  if (attack[0].near.target.name !== "Paris") {
    fail("PB-632: the attack order did not aim at the visible capital: " + attack[0].near.target.name);
  }

  // ---- fuel-first (PM 13932/13940, frodo 13941 §3): the OIL arm is chosen by the reserve's
  // ROUNDS, held < K*demand with K=30, not by fuelShort(). Two directions, or the arm is just
  // "always oil" wearing a fixture.
  const field = site("f1", "oilfield", 5, null, "Alberta Oil Sands", 90, 110);
  // The runway is held / (demand - supply): on this fixture the deficit is 202 - 200 = 2 a round.
  // (a) held 29.8 -> 14.9 rounds < 30 with a well AND a capital in view: the well wins.
  const lowReserve = frame({
    ...scoutFrame,
    sites: [OWN_CAPITAL, field, RED_CAPITAL],
    capitals: [["56", "Cam Ranh", "blue"], ["17", "Paris", "red"]],
    oil: { in: 200, out: 202, demand: 202, held: 29.8, wells: 0, short: true, unmet: false },
  });
  const lowOrders = pickOrders(lowReserve, new Map(), { seen: sightMap(), waypoints: grid });
  if (!lowOrders.length || lowOrders[0].why !== "oil") {
    fail("PB-632: a low reserve (14.9 rounds < K=30) with a well in view did not take the oil arm: " + JSON.stringify(lowOrders.map((r) => r.why)));
  }
  if (lowOrders[0].near.target.name !== "Alberta Oil Sands") {
    fail("PB-632: the fuel-first order did not aim at the visible well: " + lowOrders[0].near.target.name);
  }
  const lowTerm = fuelFirst(lowReserve);
  if (!lowTerm || lowTerm.k !== 30 || lowTerm.demand !== 202 || lowTerm.runway !== 14.9 || !lowTerm.fires) {
    fail("PB-632: the fuel-first term did not read K=30, demand 202, runway 14.9, fires: " + JSON.stringify(lowTerm));
  }
  if ("threshold" in lowTerm) fail("PB-632: fuelFirst still reports `threshold` - the retired stock form: " + JSON.stringify(lowTerm));
  // (b) reserve above the threshold (held 99 -> 49.5 rounds >= 30) and a well in view: with no
  // capital in the frame the policy EXPLORES. A well in sight is not worth stopping the sweep for.
  const highReserve = frame({
    ...scoutFrame,
    sites: [OWN_CAPITAL, field],
    oil: { in: 200, out: 202, demand: 202, held: 99, wells: 0, short: true, unmet: false },
  });
  const highOrders = pickOrders(highReserve, new Map(), { seen: sightMap(), waypoints: grid });
  if (!highOrders.length || highOrders[0].why !== "explore") {
    fail("PB-632: a reserve above K=30 rounds still took the oil arm: " + JSON.stringify(highOrders.map((r) => r.why)));
  }
  const highTerm = fuelFirst(highReserve);
  if (!highTerm || highTerm.runway !== 49.5 || highTerm.fires) {
    fail("PB-632: the fuel-first term fired with 49.5 rounds in reserve: " + JSON.stringify(highTerm));
  }

  // ---- the boundary, both sides (frodo 13960): runway 30 is NOT under K, 29 is -------------
  // Same deficit-2 fixture. held 60 -> exactly 30 rounds -> no oil arm; held 58 -> 29 rounds -> oil.
  const atSixty = frame({
    ...scoutFrame,
    sites: [OWN_CAPITAL, field, RED_CAPITAL],
    capitals: [["56", "Cam Ranh", "blue"], ["17", "Paris", "red"]],
    oil: { in: 200, out: 202, demand: 202, held: 60, wells: 0, short: true, unmet: false },
  });
  const sixtyTerm = fuelFirst(atSixty);
  if (!sixtyTerm || sixtyTerm.runway !== 30 || sixtyTerm.fires) {
    fail("PB-632: held 60 (runway exactly 30) fired the oil arm, and 30 is not < 30: " + JSON.stringify(sixtyTerm));
  }
  if (pickOrders(atSixty, new Map(), { seen: sightMap(), waypoints: grid })[0]?.why !== "capital") {
    fail("PB-632: held 60 with a well and a capital in view did not keep the capital goal");
  }
  const atFiftyEight = frame({
    ...scoutFrame,
    sites: [OWN_CAPITAL, field, RED_CAPITAL],
    capitals: [["56", "Cam Ranh", "blue"], ["17", "Paris", "red"]],
    oil: { in: 200, out: 202, demand: 202, held: 58, wells: 0, short: true, unmet: false },
  });
  const edgeTerm = fuelFirst(atFiftyEight);
  if (!edgeTerm || edgeTerm.runway !== 29 || !edgeTerm.fires) {
    fail("PB-632: held 58 (runway 29) did not fire the oil arm: " + JSON.stringify(edgeTerm));
  }
  if (pickOrders(atFiftyEight, new Map(), { seen: sightMap(), waypoints: grid })[0]?.why !== "oil") {
    fail("PB-632: held 58 with a well in view did not take the oil arm");
  }

  // ---- the exe's separation metric, on the deal check's own terms ------------------------
  // 054c:16912 compares dx*dx+dy*dy (one horizontal wrap) raw to 0x5db. A pair 30 apart is 900,
  // which the exe REFUSES; a linear reading of "1499" would have accepted it.
  if (CAPITAL_MIN_DIST2 !== 1499) fail("PB-632: 0x5db is not 1499: " + CAPITAL_MIN_DIST2);
  const wrapped = capitalDistanceSquared({ x: 10, y: 40 }, { x: 300, y: 40 });
  if (wrapped !== 900) fail("PB-632: the wrap metric read " + wrapped + " for a pair 30 tiles apart across the seam (900)");
  const refused = capitalDistanceSquared({ x: 10, y: 40 }, { x: 290, y: 40 });
  if (refused !== 1600 || !(refused > CAPITAL_MIN_DIST2)) {
    fail("PB-632: a 40-tile pair read " + refused + " and did not pass 0x5db = " + CAPITAL_MIN_DIST2);
  }
}
