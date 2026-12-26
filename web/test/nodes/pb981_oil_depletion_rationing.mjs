// pb981_oil_depletion_rationing — PB-981: when a side's oil cannot cover all of its ordered
// pieces, the bill rations piece by piece against the live wallet, and the first piece it cannot
// cover is the one that flags (bit 0) and gets no fill.
//
// Rule source: docs/re/ECONOMY.md, "Per-round order of events (the shortage order)", step 4 -
// "5 per moving piece per pass (4798), plus the per-kind allowance DS:0x19a6[kind] for kinds < 5
// (4803) ... When a charge cannot be paid the routine returns 1, the side is flagged, and that
// piece gets no movement budget: units stop moving, and planes cannot fly." The charge is charged
// ONE ORDERED PIECE AT A TIME against what is left of the wallet after the standing terms (the
// settleOil header: "PB-670 then charges the ordered pieces one at a time against what is left,
// which is what the original's 15f4:0d7e does"). The walk is the pass loop's unit-table order
// (FUN_15f4_0664 4798/4803); the port mirrors it with match.pieces array order, so the FIRST
// ordered piece in the list drinks the wallet first. NOTE on the citation: the manual and ECONOMY.md
// name the per-piece charge and the flag, but not a rationing ORDER - the list order is the decoded
// pass-loop walk and the port's array order, so it is cited as decoded product behaviour, not as a
// manual page. This node grades the port's billPieceMeters (web/server/resources.mjs:736) through
// the production door upkeepResources -> settleOil, the same door pb670_meter drives.
//
// AC1 census at cut time (base 25b6e1f9) - why this seam is dark:
//   - The depletion boundary census: `meterDry` is asserted in exactly four node files on the tree
//     (grep -rln meterDry web/test/nodes: pb670_meter, pb675_fill_after_pass, pb696_step_cost_row,
//     pb910_lastout_slot_guard). NONE of them puts two ORDERED pieces of the same kind on a side
//     whose wallet covers the first and not the second:
//       * pb670_meter's dry arms (PB670-dry) are SINGLE-piece - reserve 7 (wallet 0 after the 5,
//         the piece flags), reserve 8 (the allowance partly paid, the piece still fills in full),
//         reserve 7 + a cargo kind (kinds 5-9 never flag). Its two-piece arm (PB670-meter) runs at
//         reserve 3000, so no depletion boundary is crossed and neither piece flags.
//       * pb675 grades the fill at the bottom of a pass (the boarding kind), single piece.
//       * pb696 grades the terrain step cost and the meter-vs-cost gate, not the oil wallet.
//       * pb910 grades the lastOut slot store, not the per-piece flag.
//   - t033_oil §3 puts a dry infantry and a wet tank on a held=0 side, but held=0 means BOTH flag
//     (the wallet is empty before either piece is charged), and the arm grades the MOVEMENT outcome
//     (the wet tank walks on its own meter), never the per-piece flag boundary.
//   - pb939_oil_shortage_crossing grades the CROSS-ROUND crossing state machine (drain to zero,
//     the dry flip, the once-per-episode event); it is single-piece per crossing and never grades
//     two ordered pieces depleting one wallet inside ONE settlement.
//   - Unmerged siblings at cut time: pb864-oil-shortage-effects arm (b)/(c) puts a land piece and a
//     hull on a dry side, but that grades the code<5 vs code>=5 split (the hull never flags), not
//     the list-order rationing between two same-kind pieces; pb861-oil-reserve grades the held
//     LEDGER movement, not the per-piece fill. Neither pins the depletion order. git grep over the
//     economy/oil/buy/meter sibling tips (pb850/pb851/pb854/pb858/pb861/pb864/pb960/pb965) carries
//     no two-ordered-pieces wallet-depletion arm.
//   So no pin on the tree or on any unmerged sibling reads which piece flags when one wallet
//   depletes across two ordered pieces. The rung is dark.
//
// Arms (each failing by its own token, the pb980 shape; the fixture is the match state the
// production door writes - two ordered infantry on a blue side with a sized fuel reserve - so the
// arms grade the rationing the bill actually performs, not a recomputation):
//   (p981-deplete-control-both-fill)   the control leg: a reserve that covers both ordered pieces
//                             fills both to the infantry allowance (12) and flags neither, and the
//                             side's reserve lands at available - Out (162), not short. The dark
//                             arms cannot pass vacuously because this arm proves a funded side's
//                             pieces fill.
//   (p981-deplete-second-flags)        the dark rung: a reserve that covers the FIRST ordered
//                             piece's 5 + allowance and not the SECOND's fills the first (meter 12,
//                             meterDry false) and flags the second (meter 0, meterDry true).
//   (p981-deplete-list-order-rations)  the order fact: the SAME reserve with the two pieces listed
//                             in the opposite order rations the OTHER way - the piece listed first
//                             fills and the piece listed second flags. The rationing follows the
//                             list order (the pass loop's walk), not the kind and not the id.
//   (p981-deplete-both-flag)           the floor boundary: a reserve that covers neither ordered
//                             piece flags both (meter 0, meterDry true) - the "could pay exactly
//                             nothing" case of ECONOMY.md step 6.
//
// Boundary values are HARDCODED, not read from the code under test (the fail-closed fixture rule):
// the infantry allowance 12, the funded reserve 162 and the short reserve 0 are literals, so a
// mutant that moves kindAllowance or the bill arithmetic reddens the arm instead of being read and
// graded green. 12 = DS:0x19a6[1] (config moveCostByKind.infantry 17 = 5 base + 12 allowance);
// 162 = available(400) - Out(238) for the control; 0 = the forced reserve of a short side.
//
// No new ledger marks of either kind: every arm asserts a behaviour the shipped code already
// produces, measured live at cut time (the census probe ran the production door and read these
// exact figures).
//
// What breaks if this node is removed: a refactor that bills the ordered pieces in a different
// order, charges the allowance before the 5, drops the dry gate, or lets a depleted side's second
// piece fill anyway makes the rationing arbitrary - a player's later-bought unit could move while
// an earlier-bought one is rooted with no explanation - and every existing pin stays green: pb670
// grades the single-piece charge, t033 §3 grades the movement outcome at held=0, and pb939 grades
// the cross-round crossing. None of them reads which piece flags when one wallet depletes.

import { upkeepResources } from "../../server/resources.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb981_oil_depletion_rationing";

// The fixture is the match state the production door writes, and nothing else the bill reads: two
// ordered infantry on a blue side, a sized fuel reserve, no sites (so In is the 200 minimum and the
// city term is the 200 base), round 1, at war (warMatch leaves the cold war).
function room(era = "1986") {
  const match = warMatch(era, []);
  match.sites = [];
  match.pieces = [];
  match.round = 1;
  match.clock = "running";
  return match;
}

function piece(id, side, kind, domain, x, y, pathLen = 0) {
  const cells = [];
  for (let i = 1; i <= pathLen; i += 1) cells.push({ x: x + i, y });
  return { id, side, kind, domain, x, y, path: cells, meter: 0, meterDry: false };
}

function reserve(match, side, held) {
  match.sides[side].resources = { fuel: { held, dry: false } };
  match.sides[side].fuel = held;
}

// Two ordered infantry, in the given list order, on a side holding `held` oil. Runs the production
// door (upkeepResources -> settleOil -> billPieceMeters) and returns what the bill left behind.
function settle(held, ordered) {
  const match = room();
  reserve(match, "blue", held);
  match.pieces = ordered;
  upkeepResources(match);
  const fuel = match.sides.blue.resources.fuel;
  return {
    held: fuel.held,
    dry: fuel.dry,
    meters: ordered.map((p) => p.meter),
    drys: ordered.map((p) => p.meterDry === true),
  };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };
  const eq = (actual, expected, arm, msg) =>
    want(JSON.stringify(actual) === JSON.stringify(expected), arm,
      msg + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));

  // ---- (a) the control: a funded side's ordered pieces fill, neither flags ----------------------
  {
    const arm = "p981-deplete-control-both-fill";
    // held 200: available 400, Out 238 (200 city base + 4 standing + 34 ordered), reserve lands 162.
    const r = settle(200, [
      piece("b1", "blue", "infantry", "land", 10, 10, 1),
      piece("b2", "blue", "infantry", "land", 20, 20, 1),
    ]);
    eq(r.meters, [12, 12], arm, "a funded side's two ordered pieces must both fill to the allowance");
    eq(r.drys, [false, false], arm, "a funded side must flag neither piece");
    eq(r.held, 162, arm, "a funded side's reserve must land at available - Out, not short");
    eq(r.dry, false, arm, "a funded side must not go dry");
  }

  // ---- (b) the dark rung: the wallet covers the first piece and not the second ------------------
  {
    const arm = "p981-deplete-second-flags";
    // held 24: wallet after the standing terms is 20. b1 pays 5 + 12 (wallet 3) and fills; b2's 5
    // drives the wallet below zero, so b2 flags (bit 0) and gets no fill. The side goes dry.
    const r = settle(24, [
      piece("b1", "blue", "infantry", "land", 10, 10, 1),
      piece("b2", "blue", "infantry", "land", 20, 20, 1),
    ]);
    eq(r.meters, [12, 0], arm, "the first ordered piece fills and the second, uncovered, gets no fill");
    eq(r.drys, [false, true], arm, "the uncovered piece sets bit 0 and the covered one does not");
    eq(r.held, 0, arm, "a side that cannot cover an ordered piece is short and its reserve is forced to 0");
  }

  // ---- (c) the order fact: the SAME reserve, the OPPOSITE list order, rations the other way -----
  {
    const arm = "p981-deplete-list-order-rations";
    // The two pieces swapped in the list: b2 is now billed first and fills, b1 second and flags.
    // The rationing follows the list order (the pass loop's walk), not the kind and not the id.
    const r = settle(24, [
      piece("b2", "blue", "infantry", "land", 20, 20, 1),
      piece("b1", "blue", "infantry", "land", 10, 10, 1),
    ]);
    eq(r.meters, [12, 0], arm, "the piece listed first fills and the piece listed second flags");
    eq(r.drys, [false, true], arm, "bit 0 lands on the piece listed second, not on a kind or an id");
  }

  // ---- (d) the floor boundary: a reserve that covers neither piece flags both -------------------
  {
    const arm = "p981-deplete-both-flag";
    // held 2: the standing terms alone already run the wallet short, so both ordered pieces flag.
    const r = settle(2, [
      piece("b1", "blue", "infantry", "land", 10, 10, 1),
      piece("b2", "blue", "infantry", "land", 20, 20, 1),
    ]);
    eq(r.meters, [0, 0], arm, "a side that can cover neither ordered piece fills neither");
    eq(r.drys, [true, true], arm, "both ordered pieces set bit 0 when the wallet cannot pay either");
    eq(r.held, 0, arm, "the side is short and its reserve is forced to 0");
  }

  if (fails.length) throw new Error(fails.join("\n"));
}