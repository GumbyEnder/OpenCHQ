// PB-899: the oil economy's unguarded ground - a captured well's yield moving to the captor, the
// reserve cap in a reserve era, the dry-to-funded crossing, and the era applicability of the
// budget itself. Tests-only, zero product bytes, zero deploy.
//
// Verify-first (the card's rule). What is ALREADY pinned, cited instead of re-graded:
//   - the rates and their source string, the hand-worked 1986 opening frame, the payday city-loss
//     term and "1918/1942 never run short": t033_oil;
//   - the bombing queue (air.bombOilLoss, one cut per field per round): pb194_oil;
//   - the per-era reserve seeds (2023/9999 at 10000): pb496_reserve_by_era, pb651_2023_reserve;
//   - the purse and seat era toggles: pb365_purse_oil_eras, pb812_free_era_oil, pb850_opponent_oil;
//   - the flash and demand states (held>0 && in<out, the small bar): pb239_oil_warning,
//     pb247_oil_word, pb368_oil_demand, pb438_oil_bleed, pb535_oil_flash_1986;
//   - the nation of a field: pb385_oil_nations; the concealed-era penalty scale: pb479;
//   - capture MECHANICS (a type-5 field changes hands, pays no reward, joins its land occupier):
//     pb155_capture, pb290_capture - neither of them reads the budget a capture leaves behind,
//     which is the ground below;
//   - movement and income shortage effects: pb366_oil_crunch (movementBlocked, refused spend,
//     stopped income) and t033_oil's payday arm.
// What this node grades, and nothing else:
//   (p899-era-matrix)      every era is budgeted or free exactly as the config's own lists say,
//                          2023 and 9999 included - the card's "modern/future era oil dependency"
//   (p899-capture-in)      a captured well's In moves to the captor and out of the loser in the
//                          same reading, through the module under test
//   (p899-capture-settle)  the NEXT settlement pays the captured well to the new owner - the
//                          handoff measured against a twin room with no capture
//   (p899-loss-floor)      a side that lost every well still runs inMinWells, and the captor
//                          counts every captured well
//   (p899-cap-clamp)       a funded 1986 round clamps at reserveCap, and the seat's oil copy
//                          follows - the cap in a RESERVE era, which no existing node reads
//   (p899-refuel-event)    dry -> funded emits the refuel event, and the owner's own log says
//                          the side refuelled (log.mjs's "refuel" case, previously unread)
// Every number is read through resourceSpec()/config, never repeated as a literal; every event
// shape is read through the module under test. This file adds no ledger marks of its own, so the
// ledger check must read the same counts as the base.
import {
  oilFlow, oilUsesReserve, meterOf, upkeepResources, resourceSpec,
} from "../../server/resources.mjs";
import { ERAS } from "../../server/match.mjs";
import { logLines } from "../../server/log.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb899_oil_economy_shortage";

function fail(message) {
  throw new Error(message);
}

// pb194's shape: the label first, then got/want. The arm token rides at the head of the label so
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
const inPerWell = Number(fuel.inPerWell);
const inMinWells = Number(fuel.inMinWells);
const outPerCity = Number(fuel.outPerCity);
const outBase = Number(fuel.outBase);
const cap = Number(fuel.reserveCap);

function own(kind, id, owner, x, y, type) {
  const site = { id, name: kind + " " + id, kind, owner, x, y };
  if (type !== null) site.type = type;
  return site;
}

// PB-153: a type-5 site is the oil field; a subtype-4 site is a paying city (t033's shapes).
function field(id, owner, x, y) { return own("facility", id, owner, x, y, 5); }
function city(id, owner, x, y) { return own("city", id, owner, x, y, 4); }

// A wartime room with exactly these sites and no pieces. warMatch leaves the cold war (PB-507),
// so the settlement bills as a war round; with no pieces the per-piece terms charge nothing and
// the region-flag term is the only round-frame extra (red pays both seats' flags in 1986).
function room(sites, era) {
  const match = warMatch(era || "1986", []);
  match.sites = sites;
  match.pieces = [];
  match.round = 0;
  return match;
}

// Plant a side's fuel meter the way a restored room carries one: the seat copy and the cache
// agree, so meterOf's seat-wins rule has nothing to override.
function plant(match, side, held, dry) {
  const seat = match.sides[side];
  seat.resources = { fuel: { held, dry: dry === true } };
  seat.fuel = held;
  seat.dry = dry === true;
}

export async function run() {
  // (p899-era-matrix) - the era applicability of the budget, every era the roster knows.
  // pb812/t033 grade 1918/1942 free and 1986 budgeted; the matrix completes 2023 and 9999 and
  // pins the config's own two lists against each other: every free era is a real era, and every
  // era is budgeted unless the config says free.
  const freeEras = Array.isArray(fuel.freeEras) ? fuel.freeEras.map(String) : [];
  for (const era of freeEras) {
    must(ERAS.includes(era), "(p899-era-matrix) every free era is an era the roster knows: " + era);
  }
  for (const era of ERAS) {
    const want = !freeEras.includes(era);
    eq("(p899-era-matrix) " + era + (want ? " spends the reserve" : " never spends the reserve"),
      oilUsesReserve(era), want);
  }

  // (p899-capture-in) - the budget handoff a capture leaves behind, in the same reading.
  // Capture mechanics are pb155/pb290's; what they do not read is that the yield follows the
  // field: the captor's In rises by one well's rate and the loser's falls by it, with no
  // settlement in between.
  const capture = room([
    field(1, "red", 30, 30), field(2, "red", 31, 30),
    field(3, "blue", 40, 40), city(4, "blue", 41, 40),
  ]);
  eq("(p899-capture-in) one well pays one well's In before the capture",
    oilFlow(capture, "blue").in, inPerWell);
  eq("(p899-capture-in) two wells pay two wells' In before the capture",
    oilFlow(capture, "red").in, 2 * inPerWell);
  capture.sites[0].owner = "blue";
  eq("(p899-capture-in) the captured well's yield moves to the captor",
    oilFlow(capture, "blue").in, 2 * inPerWell);
  eq("(p899-capture-in) the losing side's In follows the field out",
    oilFlow(capture, "red").in, inPerWell);

  // (p899-capture-settle) - the handoff the NEXT settlement pays. Two identical rooms settle one
  // round under the old ownership; one of them captures a red field, and the room without the
  // capture is the twin. The difference between the two r2 holdings is exactly one well's In for
  // the captor, and minus one well's In for the loser - the settlement, not just the readout.
  const settled = room([field(1, "red", 30, 30), field(2, "red", 31, 30), field(3, "blue", 40, 40)]);
  const twin = room([field(1, "red", 30, 30), field(2, "red", 31, 30), field(3, "blue", 40, 40)]);
  for (const match of [settled, twin]) {
    match.round = 1;
    plant(match, "blue", 1000, false);
    plant(match, "red", 1000, false);
    upkeepResources(match); // r1 settlement under the old ownership
  }
  const blueHeld1 = meterOf(settled, "blue", "fuel").held;
  const redHeld1 = meterOf(settled, "red", "fuel").held;
  settled.sites[0].owner = "blue";
  settled.round = 2;
  upkeepResources(settled);
  twin.round = 2;
  upkeepResources(twin);
  eq("(p899-capture-settle) the next settlement pays the captured well to its new owner",
    meterOf(settled, "blue", "fuel").held - blueHeld1
      - (meterOf(twin, "blue", "fuel").held - blueHeld1), inPerWell);
  eq("(p899-capture-settle) and the loss leaves the losing side's next settlement",
    meterOf(settled, "red", "fuel").held - redHeld1
      - (meterOf(twin, "red", "fuel").held - redHeld1), -inPerWell);

  // (p899-loss-floor) - the zero boundary of the same handoff. A side that lost EVERY well does
  // not read In 0: the minimum well still runs (t033 pins that on a barren board; this is the
  // post-loss board), and the captor counts every well it took.
  const loss = room([field(1, "red", 30, 30), field(2, "red", 31, 30)]);
  eq("(p899-loss-floor) two wells before the loss", oilFlow(loss, "red").in, 2 * inPerWell);
  loss.sites[0].owner = "blue";
  loss.sites[1].owner = "blue";
  eq("(p899-loss-floor) a side that lost every well still runs the minimum well",
    oilFlow(loss, "red").in, inMinWells * inPerWell);
  eq("(p899-loss-floor) the captor counts every captured well",
    oilFlow(loss, "blue").in, 2 * inPerWell);

  // (p899-cap-clamp) - the cap in a RESERVE era. The free-era pin (held pinned to the cap) is
  // pb651's and t033's; what no node reads is the funded-round clamp: a 1986 side whose wallet
  // ends the round above reserveCap comes out AT the cap, and the seat's oil copy follows it.
  const clamp = room([field(1, "blue", 30, 30), field(2, "blue", 31, 30), city(3, "blue", 40, 40)]);
  clamp.round = 1;
  plant(clamp, "blue", cap - 100, false);
  upkeepResources(clamp);
  eq("(p899-cap-clamp) a funded 1986 round clamps the reserve at the cap",
    meterOf(clamp, "blue", "fuel").held, cap);
  eq("(p899-cap-clamp) the seat's oil copy follows the clamped reserve",
    clamp.sides.blue.fuel, cap);

  // (p899-refuel-event) - the dry-to-funded crossing. settleOil returns the refuel event on the
  // crossing and log.mjs prints the owner's "refuelled" line for it; no existing node reads
  // either. The recovered reserve is the room's own arithmetic: two wells' In minus the city
  // bill (outPerCity + outBase), all read through the spec above.
  const refuel = room([field(1, "blue", 30, 30), field(2, "blue", 31, 30), city(3, "blue", 40, 40)]);
  refuel.round = 1;
  plant(refuel, "blue", 0, true);
  const events = upkeepResources(refuel);
  const crossing = events.find((event) => event.type === "refuel" && event.side === "blue");
  must(crossing, "(p899-refuel-event) a side recovering from dry must emit the refuel event");
  eq("(p899-refuel-event) the refuel event names the resource kind", crossing.kind, "fuel");
  eq("(p899-refuel-event) the event carries the recovered reserve",
    crossing.held, 2 * inPerWell - (outPerCity + outBase));
  eq("(p899-refuel-event) the recovered side is no longer dry",
    meterOf(refuel, "blue", "fuel").dry, false);
  const ownerLines = logLines(refuel, "blue", events, 1).map((line) => line.text);
  must(ownerLines.some((line) => /refuelled/.test(line)),
    "(p899-refuel-event) the owner's log says the side refuelled: " + JSON.stringify(ownerLines));
}