// PB-631: the soak's supply gate and its re-order rule, on frames, without a browser.
//
// What fails if this is removed:
//   - the buy gate: the 2023 seed-1 soak bought 26 tanks against 3 fields (In 600) and 12 cities
//     + base (Out 800 before a piece), reserve 3,000, 29 fuel per tank per cell       -> `dry` at
//     r6 with 347,850 cash, and 16 of the 20 land pieces never moved one cell
//   - the re-order: a piece that carries a path and has not moved for STALL_ROUNDS was left to
//     wait forever, because only `path.length === 0` pieces were ever ordered again
//   - the fuel target: while production cannot cover the bill, the nearest oil field is the
//     objective, not the enemy capital (a field pays the army; a capital does not until it falls)
//
// The policy lives in tests/e2e/soak-policy.mjs; this node feeds it frames and asserts the
// decisions. The mutant battery (web/test/mutants/pb631_reorder_mutants.py) takes each arm away
// and expects the named line here.

import { fuelBudget, fuelShort, mayBuy, oilTargets, pickOrders, STALL_ROUNDS } from "../../../tests/e2e/soak-policy.mjs";

export const name = "pb631 fuel gate and re-order";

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
  const richSites = OPEN_SITES.map((s) => (s[2] === 5 ? [s[0], s[1], 5, "blue", s[4], s[5], s[6]] : s));
  const ten = frame({
    sites: richSites,
    capitals: [SMOLENSK],
    pieces: Array.from({ length: 10 }, (_, i) => piece("blue:tank:" + (i + 1), 60 + i, 47)),
    oil: { in: 1200, demand: 850, held: 1200, out: 850 },
  });
  if (!mayBuy(ten, "tank")) fail("PB-631: In 1200 with 10 pieces (bill 1171) refused an eleventh piece");
  const twenty = frame({
    sites: richSites,
    capitals: [SMOLENSK],
    pieces: Array.from({ length: 20 }, (_, i) => piece("blue:tank:" + (i + 1), 60 + (i % 20), 47)),
    oil: { in: 1200, demand: 890, held: 800, out: 890 },
  });
  if (mayBuy(twenty, "tank")) fail("PB-631: In 1200 with 20 pieces (bill 1501 when moving) bought a 21st piece");

  // ---- the field is the target while the side is short ------------------------------------
  const targets = oilTargets(opening);
  if (!targets.some((t) => t.name === "Alberta Oil Sands")) fail("PB-631: a neutral oil field is not an oil target: " + JSON.stringify(targets));
  const shortPick = pickOrders(
    frame({ round: 0, sites: OPEN_SITES, capitals: [SMOLENSK], pieces: [piece("blue:tank:1", 60, 47)], oil: { in: 600, demand: 802, held: 3000, out: 802 } }),
    new Map(),
  );
  if (!shortPick.length || shortPick[0].near.target.name !== "Alberta Oil Sands") {
    fail("PB-631: while short of oil the first order did not aim at the nearest field: " + JSON.stringify(shortPick.map((r) => r.near?.target?.name)));
  }

  // ---- a stalled piece is re-ordered ------------------------------------------------------
  // B has carried a 4-cell path at 100,60 since round 2; at round 10 it has not moved for 8
  // rounds. A is idle. Both march at Smolensk; B must be first and marked `again`.
  const seenAt = new Map([["blue:tank:B", { key: "100,60", round: 2 }]]);
  const stalled = pickOrders(
    frame({
      round: 10,
      sites: [...OPEN_SITES.map((s) => (s[2] === 5 ? [s[0], s[1], 5, "blue", s[4], s[5], s[6]] : s)), ...CAPITAL_SITE],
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
}
