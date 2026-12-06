// PB-639: the soak policy flies air missions. A ready aircraft strikes an enemy capital, city, base
// or a visible defender inside the RESTRICTED air circle the server enforces (manual p.25, PB-540:
// 15 cells in 1986/2023, 10 in 1918/1942/9999, squared wrap-aware Euclidean), and orders nothing at
// a target outside it - so the server never answers the policy with a range refusal.
//
// What fails if this is removed: on the 2023 pinned deal the policy buys an aircraft at the fourth
// purchase and then leaves it parked at its base for 900 rounds. The war is land-only, and the one
// arm that reaches over a wall the tanks cannot climb never flies.
//
// The policy lives in tests/e2e/soak-policy.mjs; this node feeds it frames. The mutant battery
// (web/test/mutants/pb639_air_mutants.py) turns the missions arm off and expects the first line.

import { airOrders, airTransfers, airBuyWanted, airRadius, airMaxReach, paces, strikeTargets } from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb639 air arm: strike inside the server's circle, rebase when it is empty";

// [id, side, domain, kind, x, y, transport, pathLength, fighting, strength]
const piece = (id, side, domain, kind, x, y, pathLen = 0) => [id, side, domain, kind, x, y, false, pathLen, false, 100];
// [id, kind, type, owner, name, x, y]  (type 1 blue capital, 2 red capital, 5 oil field)
const site = (id, kind, type, owner, name, x, y) => [id, kind, type, owner, name, x, y];

function frame({ round = 10, era = "2023", you = "blue", pieces = [], sites = [], capitals = [], air = [], peace = null, shop = [], cash = 0, cashIsNumber = true, oil = null } = {}) {
  return { round, era, you, pieces, sites, capitals, air, peace, shop, cash, cashIsNumber, oil };
}

// A ready plane based at 100,60. The briefing row is the seat's own shape (airBriefing): the policy
// reads `ready` and `canFly`, never a second copy of the readiness rule.
const plane = (x = 100, y = 60, extra = {}) => ({
  id: "blue:aircraft:1", x, y, ready: true, roundsLeft: 0, canFly: true,
  restrictedReach: 15, reach: 100, base: "Depot", ...extra,
});

const RED_CAPITAL_IN = site("17", "capital", 2, "red", "Kharkov", 110, 60);
const RED_CAPITAL_OUT = site("17", "capital", 2, "red", "Kharkov", 120, 60);
const OWN_CITY = site("49", "city", 1, "blue", "Houston", 103, 60);

export async function run(ctx) {
  const { fail } = ctx;

  // ---- the circle is the server's pair, per era ----------------------------------------------
  if (airRadius({ era: "2023" }) !== 15) fail("PB-639: 2023's restricted air radius is not 15 (PB-540): " + airRadius({ era: "2023" }));
  if (airRadius({ era: "1986" }) !== 15) fail("PB-639: 1986's restricted air radius is not 15 (PB-540): " + airRadius({ era: "1986" }));
  if (airRadius({ era: "1942" }) !== 10) fail("PB-639: 1942's restricted air radius is not 10 (PB-540): " + airRadius({ era: "1942" }));
  if (airMaxReach({ era: "2023" }) !== 100 || airMaxReach({ era: "1942" }) !== 70) {
    fail("PB-639: the transfer circle is not the maximum radius (100/70): " + airMaxReach({ era: "2023" }) + "/" + airMaxReach({ era: "1942" }));
  }
  // The metric is squared Euclidean with the x-wrap, not chebyshev and not raw dx.
  const away = paces({ x: 100, y: 60 }, { x: 110, y: 60 });
  if (away !== 100) fail("PB-639: the policy's distance is not squared cells (10 cells should be 100): " + away);
  if (paces({ x: 4, y: 60 }, { x: 316, y: 60 }) !== 64) fail("PB-639: the distance does not wrap on the board width");

  // ---- (a) a ready plane + an enemy capital inside the circle: one strike order --------------
  const inside = frame({ air: [plane()], sites: [OWN_CITY, RED_CAPITAL_IN], pieces: [piece("blue:tank:1", "blue", "land", "tank", 100, 61)] });
  const orders = airOrders(inside);
  if (orders.length !== 1) {
    fail("PB-639: a ready aircraft with an enemy capital inside the circle ordered " + orders.length + " strikes (the air missions arm is off)");
  }
  if (String(orders[0].target.id) !== "17") fail("PB-639: the strike was not aimed at the enemy capital: " + JSON.stringify(orders[0].target));
  if (orders[0].why !== "strike") fail("PB-639: the order is not a strike: " + JSON.stringify(orders[0].why));

  // ---- (a) the same target outside the circle: no order at all -------------------------------
  const outside = frame({ air: [plane()], sites: [RED_CAPITAL_OUT] });
  if (airOrders(outside).length !== 0) {
    fail("PB-639: a target outside the restricted circle was still ordered (the server would refuse it for range)");
  }
  // 12 cells: legal in 2023's 15, refused by 1942's 10. The radius is read per era, not guessed.
  const twelve = site("18", "city", 2, "red", "Kiev", 112, 60);
  const near2023 = frame({ era: "2023", air: [plane()], sites: [twelve] });
  const near1942 = frame({ era: "1942", air: [{ ...plane(), restrictedReach: 10, reach: 70 }], sites: [twelve] });
  if (airOrders(near2023).length !== 1) fail("PB-639: a 12-cell target is inside 2023's 15-cell circle and was not struck");
  if (airOrders(near1942).length !== 0) fail("PB-639: a 12-cell target was struck in 1942, whose circle is 10 cells");

  // ---- (a) the wrap: 4 vs 316 is 8 cells apart, inside the circle ------------------------------
  const wrapped = frame({ air: [plane(4, 60)], sites: [site("19", "city", 2, "red", "Vladivostok", 316, 60)] });
  const wrappedOrders = airOrders(wrapped);
  if (wrappedOrders.length !== 1) fail("PB-639: a target 8 cells away across the wrap was not struck");

  // ---- the defenders are targets too --------------------------------------------------------
  const defenders = frame({ air: [plane()], pieces: [piece("red:infantry:9", "red", "land", "infantry", 105, 60)] });
  const defence = airOrders(defenders);
  if (defence.length !== 1 || String(defence[0].target.id) !== "red:infantry:9") {
    fail("PB-639: a visible defender inside the circle was not struck: " + JSON.stringify(defence.map((r) => r.target && r.target.id)));
  }

  // ---- an unready plane is not ordered --------------------------------------------------------
  const unready = frame({ air: [plane(100, 60, { ready: false, roundsLeft: 6 })], sites: [RED_CAPITAL_IN] });
  if (airOrders(unready).length !== 0) fail("PB-639: an inactive aircraft was ordered a strike (the server refuses every mode but CAP)");

  // ---- the seat's own ground is not a target --------------------------------------------------
  const ownOnly = frame({ air: [plane()], sites: [OWN_CITY] });
  if (airOrders(ownOnly).length !== 0) fail("PB-639: the policy struck its own city");

  // ---- the cold war is not a war --------------------------------------------------------------
  const atPeace = frame({ air: [plane()], sites: [RED_CAPITAL_IN], peace: { active: true, coldWar: true, seconds: 200 } });
  if (airOrders(atPeace).length !== 0) fail("PB-639: a strike was ordered during the mandatory peace (the server answers \"Only during war\")");

  // ---- strikeTargets ranks a capital over a bare defender at the same distance ----------------
  const tie = strikeTargets(
    frame({ air: [plane()], sites: [RED_CAPITAL_IN], pieces: [piece("red:tank:9", "red", "land", "tank", 110, 60)] }),
    { x: 100, y: 60 }, 15,
  );
  if (!tie.length || tie[0].rank !== 0) fail("PB-639: a capital and a defender at the same distance did not rank the capital first");

  // ---- (d) the buy: an affordable plane and none ready -> the plane is bought FIRST -----------
  // PM 14166 §3. The retired cadence bought a plane only at purchase index 3, i.e. after three land
  // buys - so a seat that could not afford the land buys never bought the arm at all, and the 1942
  // deal (London -> Paris, 4.5 cells, inside the 10-cell circle) never fired a strike.
  const SHOP = [["aircraft", 9000, "air", false], ["tank", 8000, "land", false], ["infantry", 3000, "land", false]];
  const withCash = (cash, air) => frame({ era: "1942", air, shop: SHOP, cash, cashIsNumber: true });
  if (!airBuyWanted(withCash(20000, []), 0)) {
    fail("PB-639: an affordable aircraft with no plane ready was not wanted at the first purchase (the buy is still gated on the fourth slot)");
  }
  if (airBuyWanted(withCash(20000, [plane()]), 0)) {
    fail("PB-639: the policy wanted a second aircraft while one was already ready");
  }
  if (airBuyWanted(withCash(1000, []), 0)) {
    fail("PB-639: an aircraft the seat cannot pay for was wanted");
  }
  // A plane still flying its mission is not ready: `ready` is the server's own answer, not a count.
  if (!airBuyWanted(withCash(20000, [plane(100, 60, { ready: false, roundsLeft: 6 })]), 0)) {
    fail("PB-639: a plane still flying its mission counted as ready and withheld the buy");
  }
  // The bill gate still refuses the plane (PM 13975 §4): supply <= fixed + PER_AIR.
  const poor = frame({ era: "1986", air: [], shop: SHOP, cash: 20000, cashIsNumber: true,
    oil: { in: 600, held: 3000, demand: 800, uses: true } });
  if (airBuyWanted(poor, 0)) fail("PB-639: the plane was wanted on a bill that cannot carry it");

  // ---- nothing in the circle: rebase to the friendly strip that closes on the goal -----------
  const goal = [{ id: "17", name: "Kharkov", x: 180, y: 28, owner: "red" }];
  const rebase = frame({
    air: [plane(60, 50)],
    sites: [
      site("49", "city", 1, "blue", "Houston", 60, 50),      // the plane's own strip
      site("50", "city", 1, "blue", "Denver", 62, 55),       // 5 cells off, closer to the goal
      site("51", "city", 1, "blue", "Seattle", 40, 60),      // farther from the goal
    ],
  });
  const transfers = airTransfers(rebase, { goal, limit: 1 });
  if (transfers.length !== 1 || String(transfers[0].site.id) !== "50") {
    fail("PB-639: a ready plane with nothing in its circle did not rebase to the strip that closes on the goal: " + JSON.stringify(transfers.map((r) => r.site)));
  }
  const noGain = frame({
    air: [plane(60, 50)],
    sites: [site("49", "city", 1, "blue", "Houston", 60, 50), site("51", "city", 1, "blue", "Seattle", 40, 60)],
  });
  if (airTransfers(noGain, { goal, limit: 1 }).length !== 0) {
    fail("PB-639: the plane rebased to a strip that does not get it closer to the goal");
  }
  // A plane with work inside the circle is not rebased, even when a nearer strip exists.
  if (airTransfers(frame({ air: [plane(100, 60)], sites: [RED_CAPITAL_IN, site("50", "city", 1, "blue", "Denver", 112, 60)] }), { goal, limit: 1 }).length !== 0) {
    fail("PB-639: a plane with a target inside its circle was rebased instead of striking");
  }
}
