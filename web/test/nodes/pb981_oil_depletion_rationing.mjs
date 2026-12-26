// pb981_oil_depletion_rationing — PB-981: when a side's oil cannot cover all of its ordered
// pieces, the bill rations piece by piece against the live wallet, and the piece it cannot cover
// is the one that flags (bit 0) and gets no fill. What this pin grades is the ORDER-FREE OUTCOME
// of that rationing — exactly one piece fills, exactly one flags, the side goes short — and NOT
// which piece it is, because which piece the bill reaches first is a port-side choice, not a rule.
//
// Rule source: docs/re/ECONOMY.md, "Per-round order of events (the shortage order)", step 4 -
// "5 per moving piece per pass (4798), plus the per-kind allowance DS:0x19a6[kind] for kinds < 5
// (4803) ... When a charge cannot be paid the routine returns 1, the side is flagged, and that
// piece gets no movement budget: units stop moving, and planes cannot fly." The charge is charged
// ONE ORDERED PIECE AT A TIME against what is left of the wallet after the standing terms (the
// settleOil header: "PB-670 then charges the ordered pieces one at a time against what is left,
// which is what the original's 15f4:0d7e does"). This node grades the port's billPieceMeters
// (web/server/resources.mjs:736) through the production door upkeepResources -> settleOil, the
// same door pb670_meter drives.
//
// ORDER, and why this pin does not grade it: the original's visit order is NOT record order. The
// pass indexes DS:0x0de2, a 100-byte visit-order table built as a shuffled copy of 0xd7e by 0x1e4
// random transpositions (FUN_15f4_0608, decompiled.c:4637-4663; a live dump is a permutation of
// 0..99), so the exe's visit order is a per-pass PRNG permutation the port does not share
// (docs/re/MOVEMENT.md:129-150, which also records that the port walks path length instead, PB-686).
// The port's bill walks match.pieces array order, and the port has no record slots at all: the
// original's free-slot finder bills a replacement at a LOW record index (FUN_1ac5_0008,
// docs/re/AI.md:442) while the port appends it last (economy.mjs:418 match.pieces.push;
// layouts.mjs:198 ... .concat(built)), so the two orders part company at the first loss + re-buy -
// the normal course of a 1986 game. Which piece the bill reaches first is therefore a port-side
// decision in the PB-686 / R-29 lineage (R-29 is cited as an EXISTING ledger row; this tests-only
// card mints no mark and adds no docs byte, so the ledger stays at the checked-in count). The
// depletion OUTCOME is order-free and is what this pin grades; only WHICH piece moves is
// order-dependent, and the reverse-order arm below proves the outcome holds in both orders.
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
//     the depletion outcome between two same-kind pieces; pb861-oil-reserve grades the held
//     LEDGER movement, not the per-piece fill. Neither pins the depletion outcome. git grep over the
//     economy/oil/buy/meter sibling tips (pb850/pb851/pb854/pb858/pb861/pb864/pb960/pb965) carries
//     no two-ordered-pieces wallet-depletion arm.
//   So no pin on the tree or on any unmerged sibling reads the depletion OUTCOME when one wallet
//   depletes across two ordered pieces - that exactly one fills, exactly one flags, and the side
//   goes short. The rung is dark.
//
// Arms (each failing by its own token, the pb980 shape; the fixture is the match state the
// production door writes - two ordered infantry on a blue side with a sized fuel reserve - so the
// arms grade the rationing the bill actually performs, not a recomputation):
//   (p981-deplete-control-both-fill)   the control leg: a reserve that covers both ordered pieces
//                             fills both to the infantry allowance (12) and flags neither, and the
//                             side's reserve lands at available - Out (162), not short. The dark
//                             arms cannot pass vacuously because this arm proves a funded side's
//                             pieces fill.
//   (p981-deplete-second-flags)        the dark rung, ORDER-FREE: a reserve that covers one ordered
//                             piece's 5 + allowance and not the second -> sorted meters [0, 12],
//                             sorted meterDry [false, true], held 0, fuel dry true. Exactly one
//                             fills, exactly one flags, the side goes short. Sorted, not per-id:
//                             the outcome is order-free and this arm does not name which piece.
//   (p981-deplete-reverse-order-same)  the order-free control: the SAME held-24 reserve with the
//                             two pieces listed in the OPPOSITE order must land the SAME sorted
//                             meters, the SAME sorted meterDry flags, and the SAME short wallet.
//                             This is the arm that proves the pin no longer grades the port's
//                             array order - the outcome does not move when the list order moves.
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
// No new ledger marks of either kind: this tests-only card writes no ledger token and no docs byte,
// so the checked-in ledger is unchanged (305 hits / 104 rows); R-29 is cited as an existing row,
// not minted. Every arm asserts a behaviour the shipped code already produces, measured live at
// cut time (the census probe ran the production door and read these exact figures).
//
// What breaks if this node is removed: a refactor that charges the allowance before the 5, drops
// the dry gate, or lets a depleted side's uncovered piece fill anyway makes the rationing
// arbitrary - a side could send its whole oil-starved force moving on empty - and every existing
// pin stays green: pb670 grades the single-piece charge, t033 §3 grades the movement outcome at
// held=0, and pb939 grades the cross-round crossing. None of them reads the two-ordered-pieces
// depletion outcome.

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

// Order-free readers: the depletion outcome is graded on the SORTED meters / sorted flags, so no
// arm depends on which list position a piece landed in. Meters sort numerically; the single false
// and single true sort to [false, true] under the default (string) comparison.
const sortedMeters = (meters) => [...meters].sort((a, b) => a - b);
const sortedDrys = (drys) => [...drys].sort();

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

  // ---- (b) the dark rung, ORDER-FREE: the wallet covers one piece and not the second ------------
  {
    const arm = "p981-deplete-second-flags";
    // held 24: wallet after the standing terms is 20. One ordered piece pays 5 + 12 (wallet 3) and
    // fills; the other's 5 drives the wallet below zero, so it flags (bit 0) and gets no fill. The
    // side goes dry. Graded SORTED, not per-id: exactly one fills, exactly one flags, in any order.
    const r = settle(24, [
      piece("b1", "blue", "infantry", "land", 10, 10, 1),
      piece("b2", "blue", "infantry", "land", 20, 20, 1),
    ]);
    eq(sortedMeters(r.meters), [0, 12], arm,
      "exactly one ordered piece fills to the allowance and exactly one, uncovered, gets no fill");
    eq(sortedDrys(r.drys), [false, true], arm,
      "exactly one ordered piece sets bit 0 and exactly one does not");
    eq(r.held, 0, arm, "a side that cannot cover an ordered piece is short and its reserve is forced to 0");
    eq(r.dry, true, arm, "the side goes dry");
  }

  // ---- (c) the order-free control: SAME reserve, REVERSED list order, SAME sorted outcome -------
  {
    const arm = "p981-deplete-reverse-order-same";
    // The depletion OUTCOME is order-free: exactly one piece fills, exactly one flags, the side
    // goes short - in EITHER list order. Only WHICH piece moves is order-dependent (the port's bill
    // walks match.pieces array order; the exe walks the shuffled 0x0de2 visit table, R-29/PB-686
    // lineage), and this pin does not grade that. Reversing the list must not move the sorted
    // outcome, so this arm is the proof the pin no longer freezes the port's array order.
    const fwd = settle(24, [
      piece("b1", "blue", "infantry", "land", 10, 10, 1),
      piece("b2", "blue", "infantry", "land", 20, 20, 1),
    ]);
    const rev = settle(24, [
      piece("b2", "blue", "infantry", "land", 20, 20, 1),
      piece("b1", "blue", "infantry", "land", 10, 10, 1),
    ]);
    eq(sortedMeters(rev.meters), sortedMeters(fwd.meters), arm,
      "reversing the list order must not move the sorted meters");
    eq(sortedDrys(rev.drys), sortedDrys(fwd.drys), arm,
      "reversing the list order must not move the sorted meterDry flags");
    eq(rev.held, 0, arm, "the reversed side is short too");
    eq(rev.dry, true, arm, "the reversed side goes dry too");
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