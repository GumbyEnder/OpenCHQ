// Node pin: PB-861 - the oil RESERVE LEDGER itself: what one settled round does to `held`, the
// seat wire's shortage reading, and the free eras that never run short.
//
// Verified against the product FIRST (verify-first, PM 17688): every figure below was probed off
// the running settlement (upkeepResources -> settleOil in web/server/resources.mjs) before being
// written as an assertion, and every expectation is read through the module under test or through
// config - no literal repeats a number the spec owns.
//
// What the existing pins already hold, and what this one adds:
//   * t033_oil: the rates (reserve/cap/In/Out/per-kind), the In/Out frames, the free-era ONE-round
//     pin, the opponent's readout on the seat payload - but NOT the multi-round held ledger.
//   * pb496/pb651: the per-era START reserves (3000 default, 10000 for 2023/????). pb851: the
//     opening wire figures on the live 1986 board.
//   * pb239/pb438/pb535: the red OIL warning chip (In < Out while held > 0) - the chip's flag,
//     not the settlement's held arithmetic and not the seat wire's dry reading.
//   * pb366/pb368: the crunch EFFECTS (stall, income penalty, demand bar) - what a shortage does,
//     not what the round does to the reserve.
//   * pb854: purse-chip / Economy-dialogue parity - the page, not the ledger.
// PB-861 grades what nothing else grades: the LEDGER MOVEMENT (production minus use, clamped),
// the seat wire's dry/fuel reading across the shortage transition, and the free-era pin SURVIVING
// rounds that carry orders.
//
// Arms (the letter is the mutant battery's contract):
//   (a) reserve math: a metered side's held moves by (In - demand) each settled round, never
//       exceeds the cap, and a surplus side climbs to the cap and stays there; a deficit side's
//       held drops by (demand - In) while it can still pay (Manual p.6). [M-1, M-4 bite]
//   (b) shortage flag on the seat wire: the first round whose demand exceeds reserve + production
//       leaves held at exactly 0 (not the floor), meter.dry and seat.dry true, seat.fuel 0, and
//       the dry event fires ONCE on the transition; a surplus side reads dry false, unmet false.
//       [M-2, M-4 bite]
//   (c) free eras: 1918 and 1942 hold the reserve at the cap every round even with a seeded 0 and
//       an ordered piece (the pin survives rounds; Manual p.16: oil is a consideration from 1986),
//       uses false, never short, no demand leg; every non-free era (1986/2023/????) uses the
//       reserve and starts at its own reserveOf figure. [M-3 bites]
//   (d) UNVERIFIED: the non-shortage floor. A covered round whose residual lands below the floor
//       leaves the floor, not the residual (product-observed; the RE docs do not settle the floor
//       of 40 - marked UNVERIFIED per the card). A SHORTAGE side never floors: it goes to 0 (arm b).
import { resourceSpec, reserveOf, oilFlow, oilReadout, meterOf, upkeepResources, oilUsesReserve } from "../../server/resources.mjs";
import { ERAS } from "../../server/match.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb861_oil_reserve";

function must(cond, message, fail) {
  if (!cond) fail(message);
}

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// A room with exactly the given sites and no pieces of its own: the opening roster would add
// wells, cities and pieces nobody counted (t033's room(), same shape).
function room(era, sites, options = {}) {
  const match = warMatch(era, []);
  match.sites = sites;
  match.pieces = Array.isArray(options.pieces) ? options.pieces : [];
  match.round = Number.isFinite(options.round) ? options.round : 1;
  match.clock = "running";
  if (options.held !== undefined) {
    for (const side of ["blue", "red"]) {
      if (!match.sides[side]) continue;
      match.sides[side].resources = { fuel: { held: options.held, dry: options.dry === true } };
      match.sides[side].fuel = options.held;
    }
  }
  return match;
}

function own(kind, id, owner, x = 10, y = 10, type = null) {
  const site = { id, name: `${kind} ${id}`, kind, owner, x, y };
  if (type !== null) site.type = type;
  return site;
}

const field = (id, owner) => own("facility", id, owner, 10, 10, 5);
const city = (id, owner) => own("city", id, owner, 11, 11, 4);
const orderedTank = (side) => ({
  id: `${side}:2:tank`, side, kind: "tank", domain: "land", x: 5, y: 5,
  path: [{ x: 6, y: 5 }],
});

export async function run(ctx) {
  const { fail } = ctx;
  const spec = resourceSpec("fuel");
  const cap = Number(spec.reserveCap);
  const floor = Number(spec.reserveFloor);
  const freeEras = Array.isArray(spec.freeEras) ? spec.freeEras : [];

  // ---- (a) the reserve ledger moves by production minus use, clamped -------------------------
  {
    // A surplus side: two wells, one paying city, nothing else. In is the wells' production,
    // demand the round's own bill; the delta between them is what the round moves.
    const match = room("1986", [field(1, "blue"), field(2, "blue"), city(3, "blue")]);
    const start = meterOf(match, "blue", "fuel").held;
    eq(start, reserveOf("fuel", "1986"), "(a) a metered side's reserve starts at its own reserveOf figure", fail);
    eq(start, Number(spec.reserve), "(a) the 1986 reserveOf figure is the spec's setup reserve", fail);

    let held = start;
    let rounds = 0;
    while (held < cap && rounds < 300) {
      match.round = ++rounds;
      const flow = oilFlow(match, "blue");
      const demand = Number(oilReadout(match, "blue").demand);
      const delta = Number(flow.in) - demand;
      const projected = held + delta;
      upkeepResources(match);
      const after = meterOf(match, "blue", "fuel").held;
      if (projected > cap) {
        eq(after, cap, `(a) round ${rounds}: a reserve that would overshoot the cap lands ON the cap`, fail);
      } else {
        eq(after, projected, `(a) round ${rounds}: held moves by production (In ${flow.in}) minus use (demand ${demand})`, fail);
      }
      must(after <= cap, `(a) round ${rounds}: the reserve must never exceed the cap ${cap}, got ${after}`, fail);
      held = after;
    }
    must(held === cap, `(a) a surplus side must climb to the cap within the round budget, got ${held}`, fail);
    // ...and stay there: one more covered round does not push it past the cap.
    match.round = ++rounds;
    upkeepResources(match);
    eq(meterOf(match, "blue", "fuel").held, cap, "(a) the capped reserve stays at the cap", fail);

    // A deficit side with a pile still covering the bill: the reserve DROPS by demand - In each
    // round (Manual p.6: reserves drop when outflow exceeds income).
    const drain = room("1986", [field(1, "blue"), city(2, "blue"), city(3, "blue"), city(4, "blue"),
      city(5, "blue"), city(6, "blue"), city(7, "blue")], { held: 5000 });
    const flow = oilFlow(drain, "blue");
    const demand = Number(oilReadout(drain, "blue").demand);
    must(Number(flow.in) < demand, "(a) the drain fixture must actually be in deficit", fail);
    let prev = 5000;
    for (let r = 1; r <= 3; r++) {
      drain.round = r;
      upkeepResources(drain);
      const after = meterOf(drain, "blue", "fuel").held;
      eq(after, prev + Number(flow.in) - demand,
        `(a) deficit round ${r}: held drops by demand (${demand}) minus In (${flow.in})`, fail);
      must(after > 0, `(a) deficit round ${r}: a covered deficit must not drain to zero`, fail);
      prev = after;
    }
  }

  // ---- (b) the seat wire reads short exactly across the shortage transition -------------------
  {
    // One well, six cities: In 200, demand 500. Seeded at 500 the first round is covered
    // (held 200); the SECOND round's demand exceeds reserve + production, and that is the round
    // the side goes short on the wire.
    const match = room("1986", [field(1, "blue"), city(2, "blue"), city(3, "blue"), city(4, "blue"),
      city(5, "blue"), city(6, "blue"), city(7, "blue")], { held: 500 });
    const flow = oilFlow(match, "blue");
    const demand = Number(oilReadout(match, "blue").demand);

    match.round = 1;
    upkeepResources(match);
    let meter = meterOf(match, "blue", "fuel");
    eq(meter.held, 500 + Number(flow.in) - demand, "(b) the covered round pays the bill out of the reserve", fail);
    eq(meter.dry, false, "(b) a covered round does not flag dry", fail);
    eq(match.sides.blue.dry, false, "(b) the seat wire reads not-dry while covered", fail);

    match.round = 2;
    const events = upkeepResources(match);
    meter = meterOf(match, "blue", "fuel");
    const readout = oilReadout(match, "blue");
    const dryEvents = events.filter((e) => e.type === "dry" && e.side === "blue");
    eq(dryEvents.length, 1, "(b) the shortage round fires the dry event once", fail);
    eq(meter.held, 0, "(b) demand above reserve + production leaves the reserve at exactly 0, not the floor", fail);
    eq(meter.dry, true, "(b) the settlement flags dry", fail);
    eq(match.sides.blue.dry, true, "(b) the seat wire reads short (dry) once the reserve is gone", fail);
    eq(match.sides.blue.fuel, 0, "(b) the seat wire's fuel figure is the settled reserve", fail);
    eq(readout.dry, true, "(b) the readout reads dry", fail);
    eq(readout.unmet, true, "(b) the readout carries the unmet demand leg", fail);

    // The transition fires once per side: the next short round adds no second event FOR THIS SIDE
    // (the fixture's red seat drains on its own schedule and may cross over - that is red's event).
    match.round = 3;
    const again = upkeepResources(match);
    eq(again.filter((e) => e.type === "dry" && e.side === "blue").length, 0, "(b) a dry side stays dry without re-firing", fail);
    eq(meterOf(match, "blue", "fuel").held, 0, "(b) the reserve stays at 0", fail);

    // A surplus side does NOT read short: dry false, unmet false, and the wire's fuel is the held.
    const surplus = room("1986", [field(1, "blue"), field(2, "blue"), city(3, "blue")]);
    surplus.round = 1;
    upkeepResources(surplus);
    const sReadout = oilReadout(surplus, "blue");
    eq(sReadout.dry, false, "(b) a surplus side reads dry false", fail);
    eq(sReadout.unmet, false, "(b) a surplus side carries no unmet leg", fail);
    eq(sReadout.short, false, "(b) a surplus side (In above Out) reads short false", fail);
    eq(surplus.sides.blue.dry, false, "(b) the surplus seat wire reads dry false", fail);
    eq(surplus.sides.blue.fuel, meterOf(surplus, "blue", "fuel").held, "(b) the surplus seat wire's fuel is the held", fail);
  }

  // ---- (c) free eras never run short; every other era uses the reserve ------------------------
  {
    must(freeEras.length > 0, "(c) the spec must name its free eras", fail);
    for (const era of freeEras) {
      // Adversarial seed: held 0 and dry going in, an ordered piece on the board. The original's
      // rewrite (FUN_15f4_0664 4699-4701) pins the STOCK every round, so the pin must SURVIVE
      // rounds that carry an order - not just the first one t033 grades.
      const match = room(era, [city(3, "blue")], { pieces: [orderedTank("blue")], held: 0, dry: true });
      eq(oilUsesReserve(era), false, `(c) ${era} must not use the reserve as a constraint`, fail);
      for (let r = 1; r <= 3; r++) {
        match.round = r;
        upkeepResources(match);
        const meter = meterOf(match, "blue", "fuel");
        const readout = oilReadout(match, "blue");
        eq(meter.held, cap, `(c) ${era} round ${r}: the reserve is rewritten to the cap every round`, fail);
        eq(meter.dry, false, `(c) ${era} round ${r}: a free era never flags dry`, fail);
        eq(readout.uses, false, `(c) ${era} round ${r}: the readout must not use the reserve`, fail);
        eq(readout.short, false, `(c) ${era} round ${r}: a free era never shows the warning`, fail);
        eq(readout.unmet, false, `(c) ${era} round ${r}: a free era carries no unmet leg`, fail);
        eq(readout.demand, null, `(c) ${era} round ${r}: a free era lists no demand leg`, fail);
      }
    }
    for (const era of ERAS) {
      if (freeEras.includes(era)) continue;
      // 1986/2023/???? use oil: the era meteres the reserve, and the seat starts at its own
      // reserveOf figure (3000 for 1986, 10000 for 2023 and ????).
      eq(oilUsesReserve(era), true, `(c) ${era} must use the reserve`, fail);
      const fresh = room(era, [field(1, "blue")]);
      eq(meterOf(fresh, "blue", "fuel").held, reserveOf("fuel", era), `(c) ${era} starts at its reserveOf figure`, fail);
      // And the ledger moves: a deficit round drops the held by demand - In.
      const drain = room(era, [field(1, "blue"), city(2, "blue"), city(3, "blue"), city(4, "blue"),
        city(5, "blue"), city(6, "blue"), city(7, "blue")]);
      const flow = oilFlow(drain, "blue");
      const demand = Number(oilReadout(drain, "blue").demand);
      drain.round = 1;
      upkeepResources(drain);
      eq(meterOf(drain, "blue", "fuel").held, reserveOf("fuel", era) + Number(flow.in) - demand,
        `(c) ${era}: the reserve ledger moves by production minus use`, fail);
    }
  }

  // ---- (d) UNVERIFIED: the non-shortage floor --------------------------------------------------
  {
    // UNVERIFIED (RE docs silent; product-observed, marked per PM 17688): a COVERED round whose
    // residual lands below the floor leaves the floor, not the residual. The floor is the spec's
    // reserveFloor; nothing in docs/re settles that a side stops at 40 rather than at its residual.
    // A SHORTAGE side never floors - it goes to exactly 0 (arm b grades that half).
    const match = room("1986", [field(1, "blue"), city(2, "blue")]);
    const flow = oilFlow(match, "blue");
    const demand = Number(oilReadout(match, "blue").demand);
    const residual = Number(spec.reserveFloor) / 2; // half the floor: below it, not zero
    const seed = demand - Number(flow.in) + residual;
    match.sides.blue.resources = { fuel: { held: seed, dry: false } };
    match.sides.blue.fuel = seed;
    match.round = 1;
    upkeepResources(match);
    eq(meterOf(match, "blue", "fuel").held, floor,
      `(d) UNVERIFIED: a covered round's sub-floor residual leaves the floor ${floor}, not ${residual}`, fail);
    eq(meterOf(match, "blue", "fuel").dry, false, "(d) the floored side is not dry", fail);
  }

  console.log("pb861 arms ok: ledger movement + cap, seat-wire shortage transition, free-era pin, UNVERIFIED floor");
}