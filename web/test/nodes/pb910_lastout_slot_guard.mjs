// PB-910 AC2, narrowed by the ruling (room 18376): save-slot write fidelity (0x1452 divisor
// value). ONE assertion: settlement stores THIS round's flow.out in meter.lastOut - the 0x1452
// divisor slot that rides in saves. The pb710 fixture pair is the slot's save evidence: the 2023
// (reserve-era) pack carries lastOut 528/571 under sides.*.resources.fuel; the 1942 (free-era)
// pack carries no slot at all. The free-era path is NOT graded here: settleOil's early return is
// a stock write only (PB-661 r2 - FUN_15f4_0d7e 4989-4993 writes Out for every charge in every
// era), so what the exe's free era leaves in 0x1452 stays open, the shipped early return is left
// alone, and the ruling's arm-3 candidate is not shipped as a mutant.
//
// What this guard does NOT claim: live-behaviour coverage of the divisor. In the shipped tick
// meter.lastOut already equals this round's out by construction - tick.mjs:200 runs upkeep
// (settleOil, the write at resources.mjs:855) before pay (oilIncome, the read at :887-888), and
// nothing between the two mutates what oilFlow reads (the ruling's own trace: billPieceMeters
// touches piece.meter/meterDry only; orderedPieces reads piece.path). No live readout can tell a
// wrong-VALUE write from a right one today. The teeth are the SLOT itself: a wrong value is the
// 0x1452 divisor the next shortfall's city-loss term divides by (4735-4740, read at oilIncome's
// storedOut), and it rides into every save. A battery that cannot red on a wrong-value write is
// grading nothing.
//
// Verify-first (the card's rule). What is ALREADY pinned, cited instead of re-graded:
//   - the rates, the opening frame, the payday city-loss arithmetic and the free eras: t033_oil
//     (its payday arm grades the divisor arithmetic itself, lost = floor(deficit*cities/lastOut));
//   - the divisor read side: t033_oil's payday arm; pb479_concealed_oil_scale plants a deliberately
//     wrong stored value (lastOut = round(out*4)) to grade the concealed-era scale, not the store;
//   - the reserve-era budget, the cap clamp, the refuel crossing and the era matrix: pb899;
//   - the save slot riding in packs: pb710_sitetype (the fixture pair) and pb872's round trip.
// What this node grades, and nothing else:
//   (p910-slot-distinct)   the graded room's flow.in and flow.out differ - the precondition that
//                          gives the value pin teeth (a room where in == out cannot red M-2)
//   (p910-slot-stores-out) one reserve-era settlement stores this round's flow.out in
//                          meter.lastOut, replacing whatever stale value the save carried
// Every number is read through resourceSpec()/oilFlow, never repeated as a literal; the sentinel
// is derived (out + in + 1) so it can equal neither term. This file adds no ledger marks of its
// own, so the ledger check must read the same counts as the base.
import { oilFlow, meterOf, upkeepResources, resourceSpec } from "../../server/resources.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb910_lastout_slot_guard";

function fail(message) {
  throw new Error(message);
}

// pb899's shape: the label first, then got/want. The arm token rides at the head of the label so
// a mutant's red names both the arm and the assertion (the PB-880 condition-3 discipline).
function eq(label, got, want) {
  if (got !== want) {
    fail(label + " - got " + JSON.stringify(got) + ", want " + JSON.stringify(want));
  }
}

function must(value, label) {
  if (!value) fail(label);
}

const fuel = resourceSpec("fuel");
must(fuel, "the fuel spec must exist for this guard to grade anything");

function own(kind, id, owner, x, y, type) {
  const site = { id, name: kind + " " + id, kind, owner, x, y };
  if (type !== null) site.type = type;
  return site;
}

// PB-153: a type-5 site is the oil field; a subtype-4 site is a paying city (t033/pb899's shapes).
function field(id, owner, x, y) { return own("facility", id, owner, x, y, 5); }
function city(id, owner, x, y) { return own("city", id, owner, x, y, 4); }

export async function run() {
  // A wartime 1986 room - a RESERVE era, because the free eras return before the write and are
  // not graded here - with two blue wells and one blue city and no pieces: warMatch leaves the
  // cold war (PB-507), so the settlement bills as a war round, and with no pieces the per-piece
  // terms charge nothing.
  const match = warMatch("1986", []);
  match.sites = [field(1, "blue", 30, 30), field(2, "blue", 31, 30), city(3, "blue", 40, 40)];
  match.pieces = [];
  match.round = 1;
  // Plant the meter the way a restored room carries one (pb899's plant: the seat copy and the
  // cache agree, so meterOf's seat-wins rule has nothing to override), then set the stale slot
  // value a save from an earlier round would carry into 0x1452.
  const seat = match.sides.blue;
  seat.resources = { fuel: { held: 1000, dry: false } };
  seat.fuel = 1000;
  seat.dry = false;

  // The flow the settlement is about to read - the same call settleOil makes at :825.
  const flow = oilFlow(match, "blue") || {};
  const wantOut = Number(flow.out);
  const gotIn = Number(flow.in);
  must(Number.isFinite(wantOut) && wantOut > 0,
    "(p910-slot-distinct) the graded room must have a positive flow.out to pin: " + JSON.stringify(flow));

  // (p910-slot-distinct) - the teeth precondition. M-2 (write flow.in instead of flow.out) is
  // only catchable when the two terms differ; if the config ever collapses them the pin would
  // green while proving nothing, so the guard says so out loud instead.
  must(gotIn !== wantOut,
    "(p910-slot-distinct) the graded room's flow.in and flow.out must differ or the value pin has no teeth: in=" +
    JSON.stringify(gotIn) + " out=" + JSON.stringify(wantOut));

  // A stale slot value derived so it can equal neither term: out + in + 1.
  const sentinel = wantOut + gotIn + 1;
  seat.resources.fuel.lastOut = sentinel;
  eq("(p910-slot-stores-out) before the settlement meterOf reads the stale slot",
    meterOf(match, "blue", "fuel").lastOut, sentinel);

  // One reserve-era settlement - the shipped entry point, upkeepResources, the same call the
  // round's upkeep step makes (tick.mjs:200's order: upkeep settles, pay reads).
  upkeepResources(match);

  // (p910-slot-stores-out) - the one assertion. The slot now carries THIS round's flow.out: not
  // the stale sentinel (M-1, the no-write arm), not flow.in (M-2, the live-teeth arm).
  eq("(p910-slot-stores-out) settlement stores this round's flow.out in the 0x1452 slot",
    meterOf(match, "blue", "fuel").lastOut, wantOut);
}