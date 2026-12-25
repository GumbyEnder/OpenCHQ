// Node test: PB-965 — the oil readout's BOMBED leg: the page's demand/supply split must subtract
// the oil a bombing run queued against the owner's next settlement, exactly as the settlement does.
//
// Manual p.26-27 (via pb368's established cites): the "Out" column shows the oil the reserve
// supplies and the red bar above it shows what the round NEEDS. RE-E5 (docs/re/ECONOMY_RE.md
// §1.2/§1.4, §2 term table): settlement = held + In - Out against the reserve, shortage leaves
// the reserve at 0. PB-157 (FUN_1ac5_0dbe 8768-8782): a raid on a type-5 field takes 1000 raw
// units out of the owner's NEXT settlement, queued on the meter (resources.queueOilLoss), and
// settleOil consumes and clears the queue in the same read.
//
// Verify-first census (PB-965 AC1, at base 25b6e1f9): the settlement leg of the raid is pinned
// (pb157: the queued 1000 is consumed and the queue is one-shot; pb194: two strikes still queue
// one field's round of output), and the demand/supply split is pinned (pb368: shortage 600/850,
// partial 800/850, covered 850/850, free eras silent) — but pb368's fixtures never queue a raid,
// and no node reads `bombed` out of oilReadout. The readout leg at resources.mjs:608-612 was
// dark: a readout that ignored the queue would print supply the settlement never pays, and the
// suite stayed green. This pin closes that seam; the battery beside it proves each rung is
// load-bearing.
//
// Arms (all through the production writers — queueOilLoss, upkeepResources — on a fixture room,
// no tick, no board extract, no server):
//   (pb965-bombed-starves-the-readout)  A. held 400, In 600, bill 850, raid queued 300: the
//                              readout supplies 700 of the 850 bill and flags unmet; the
//                              settlement reconciles (400 + 600 - 300 - 700 = 0, short leaves 0);
//                              the post-settlement frame reads the queue consumed (600/850)
//   (pb965-bombed-covered-stays-covered) B. held 1500, raid queued 1000: available 1100 still
//                              covers the 850 bill — the raid eats the reserve, not the supply;
//                              settlement leaves 250 and the next frame is covered again
//   (pb965-bombed-free-era-inert)       C. 1942 with a raid queued: the era gate sits ABOVE the
//                              leg — demand stays null, unmet stays false, Out keeps the flow
//                              figure the reserve never spends
//   (pb965-bombed-queue-accumulates)    D. two raids queued (300 + 400): the writer accumulates
//                              (queued 700) and the readout subtracts the whole queue (supplies
//                              300 of the 850 bill)
//
// What fails if this node is removed:
//   - the readout's `available` stops subtracting `bombed` and the page shows supply the
//     settlement never pays (the readout/settlement divergence pb368's reconciliation exists to
//     prevent, one term over);
//   - the deduction double-counts the raid and starves a readout the settlement still covers;
//   - the era gate moves below the leg and a free era grows a demand figure for oil nothing
//     spends;
//   - queueOilLoss overwrites instead of accumulating and a second raid on the same field in the
//     same round goes unpriced.

import { openMatch } from "../../server/match.mjs";
import { meterOf, oilFlow, oilReadout, queueOilLoss, resourceSpec, upkeepResources } from "../../server/resources.mjs";

export const name = "pb965_oil_readout_bombed";

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const spec = resourceSpec("fuel");
  want(Number(spec.inPerWell) === 200 && Number(spec.outPerCity) === 50 && Number(spec.outBase) === 200,
    "pb965-bombed-starves-the-readout",
    "the fixture's rates must be the config's own (200/well, 50/city, 200 base), got: " +
      JSON.stringify([spec.inPerWell, spec.outPerCity, spec.outBase]));

  // A room with an exact count of blue wells and blue cities and no pieces (the opening roster
  // would add wells and cities nobody counted) — pb368's fixture shape. `held` is the reserve the
  // side carries into the round.
  function room({ wells, cities, held, era = "2023", dry = false }) {
    const match = openMatch(era, []);
    match.sites = [];
    match.pieces = [];
    match.round = 1;
    match.clock = "running";
    let id = 100;
    for (let i = 0; i < wells; i += 1) {
      match.sites.push({ id: id += 1, name: "well " + id, kind: "facility", type: 5, owner: "blue", x: 10 + i, y: 10 });
    }
    for (let i = 0; i < cities; i += 1) {
      match.sites.push({ id: id += 1, name: "city " + id, kind: "city", owner: "blue", x: 20 + (i % 20), y: 30 + Math.floor(i / 20) });
    }
    match.sides.blue.resources = { fuel: { held, dry } };
    match.sides.blue.fuel = held;
    match.sides.blue.dry = dry;
    return match;
  }

  // ---- A. the raid is visible in the readout AND reconciles with the settlement ---------------
  {
    const starved = room({ wells: 3, cities: 13, held: 400 });
    const flow = oilFlow(starved, "blue");
    want(flow.in === 600 && flow.out === 850, "pb965-bombed-starves-the-readout",
      "the fixture's flow must be 600 in against an 850 bill, got: " + JSON.stringify([flow.in, flow.out]));
    const queued = queueOilLoss(starved, "blue", 300);
    want(queued && queued.ok === true && queued.queued === 300, "pb965-bombed-starves-the-readout",
      "the production writer must queue the raid, got: " + JSON.stringify(queued));

    const read = oilReadout(starved, "blue");
    want(read.demand === 850, "pb965-bombed-starves-the-readout",
      "the raid does not shrink the bill: demand must read 850, got " + JSON.stringify(read && read.demand));
    want(read.supplied === 700, "pb965-bombed-starves-the-readout",
      "400 + 600 - 300 queued = 700 supplied of the 850 bill, got " + JSON.stringify(read && read.supplied));
    want(read.out === read.supplied, "pb965-bombed-starves-the-readout",
      "out and supplied are one figure under two names");
    want(read.unmet === true, "pb965-bombed-starves-the-readout",
      "700 against an 850 bill is the unmet state, got " + JSON.stringify(read && read.unmet));
    want(read.held === 400, "pb965-bombed-starves-the-readout",
      "the raid is queued on the meter, not debited from held before the settlement");

    // The readout's supply is the settlement's own arithmetic, raid included: the settlement
    // pays 700 of the 850 bill, goes short, and leaves the reserve at 0.
    const before = Number(meterOf(starved, "blue", "fuel").held);
    upkeepResources(starved);
    const after = Number(meterOf(starved, "blue", "fuel").held);
    want(after === 0, "pb965-bombed-starves-the-readout",
      "a raid-shortened round leaves the reserve at 0, got " + after);
    want(before + flow.in - 300 - read.supplied === after, "pb965-bombed-starves-the-readout",
      "the reconciliation must carry the queued raid: 400 + 600 - 300 - 700 = 0, got " +
        (before + flow.in - 300 - read.supplied) + " vs " + after);

    // One-shot: the settlement consumed the queue, so the frame after it reads the raid gone.
    const settled = oilReadout(starved, "blue");
    want([settled.out, settled.demand, settled.unmet].join("/") === "600/850/true",
      "pb965-bombed-starves-the-readout",
      "the post-settlement frame reads the queue consumed (600 supplied of 850), got " +
        JSON.stringify([settled.out, settled.demand, settled.unmet]));
  }

  // ---- B. a raid against a covered bill eats the reserve, not the supply -----------------------
  {
    const covered = room({ wells: 3, cities: 13, held: 1500 });
    const flow = oilFlow(covered, "blue");
    want(flow.in === 600 && flow.out === 850, "pb965-bombed-covered-stays-covered",
      "the fixture's flow must be 600 in against an 850 bill, got: " + JSON.stringify([flow.in, flow.out]));
    const queued = queueOilLoss(covered, "blue", 1000);
    want(queued && queued.ok === true && queued.queued === 1000, "pb965-bombed-covered-stays-covered",
      "the production writer must queue the raid, got: " + JSON.stringify(queued));

    const read = oilReadout(covered, "blue");
    want(read.supplied === 850 && read.unmet === false, "pb965-bombed-covered-stays-covered",
      "1500 + 600 - 1000 = 1100 still covers the 850 bill: supplied 850, not unmet, got " +
        JSON.stringify([read && read.supplied, read && read.unmet]));
    want(read.demand === 850, "pb965-bombed-covered-stays-covered",
      "demand stays the whole bill even when covered");

    const before = Number(meterOf(covered, "blue", "fuel").held);
    upkeepResources(covered);
    const after = Number(meterOf(covered, "blue", "fuel").held);
    want(after === 250, "pb965-bombed-covered-stays-covered",
      "the settlement pays the 850 bill out of 1100 and leaves 250, got " + after);
    want(before + flow.in - 1000 - read.supplied === after, "pb965-bombed-covered-stays-covered",
      "the reconciliation must carry the queued raid: 1500 + 600 - 1000 - 850 = 250, got " +
        (before + flow.in - 1000 - read.supplied) + " vs " + after);

    const settled = oilReadout(covered, "blue");
    want([settled.out, settled.demand, settled.unmet].join("/") === "850/850/false",
      "pb965-bombed-covered-stays-covered",
      "250 + 600 = 850: the frame after the raid is covered again, got " +
        JSON.stringify([settled.out, settled.demand, settled.unmet]));
  }

  // ---- C. the free eras never run the leg: the era gate sits ABOVE it --------------------------
  {
    const free = room({ wells: 0, cities: 13, held: 0, era: "1942" });
    const flow = oilFlow(free, "blue");
    want(Number.isFinite(flow.out) && flow.out > 0, "pb965-bombed-free-era-inert",
      "the fixture must still carry a bill for the era to ignore, got " + JSON.stringify(flow && flow.out));
    const queued = queueOilLoss(free, "blue", 1000);
    want(queued && queued.ok === true, "pb965-bombed-free-era-inert",
      "the writer queues on any era's meter, got: " + JSON.stringify(queued));

    const read = oilReadout(free, "blue");
    want(read.uses === false, "pb965-bombed-free-era-inert", "1942 carries no oil use");
    want(read.demand === null, "pb965-bombed-free-era-inert",
      "a free era grows no demand figure, raid or no raid, got " + JSON.stringify(read && read.demand));
    want(read.unmet === false, "pb965-bombed-free-era-inert",
      "a free era never draws the second bar, got " + JSON.stringify(read && read.unmet));
    want(read.supplied === flow.out && read.out === flow.out, "pb965-bombed-free-era-inert",
      "the free era's Out keeps the flow figure it always had, got " +
        JSON.stringify([read && read.supplied, read && read.out]) + " vs " + JSON.stringify(flow.out));
    want(read.held === 0, "pb965-bombed-free-era-inert",
      "the queued raid does not touch the free era's carried figure");
  }

  // ---- D. the queue accumulates and the readout subtracts the whole of it ----------------------
  {
    const twice = room({ wells: 3, cities: 13, held: 400 });
    const first = queueOilLoss(twice, "blue", 300);
    const second = queueOilLoss(twice, "blue", 400);
    want(first && first.queued === 300 && second && second.queued === 700,
      "pb965-bombed-queue-accumulates",
      "the production writer accumulates across raids in the round, got " +
        JSON.stringify([first && first.queued, second && second.queued]));
    want(Number(meterOf(twice, "blue", "fuel").bombed) === 700, "pb965-bombed-queue-accumulates",
      "the meter carries the whole queue, got " + JSON.stringify(Number(meterOf(twice, "blue", "fuel").bombed)));

    const read = oilReadout(twice, "blue");
    want(read.supplied === 300, "pb965-bombed-queue-accumulates",
      "400 + 600 - 700 queued = 300 supplied of the 850 bill, got " + JSON.stringify(read && read.supplied));
    want(read.unmet === true && read.demand === 850, "pb965-bombed-queue-accumulates",
      "the accumulated raid still leaves the bill unmet, got " +
        JSON.stringify([read && read.unmet, read && read.demand]));
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb965 ok: the readout subtracts the queued raid (700/850 unmet, settlement " +
    "reconciles to 0), a covered bill stays covered through a 1000 raid (850/850, reserve 250), " +
    "free eras never run the leg, and the queue accumulates (700) across raids");
}