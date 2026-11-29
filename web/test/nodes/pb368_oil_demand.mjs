// Node test: PB-368 — the oil "out" column's SECOND bar: the oil the round needs, as opposed to
// the oil the reserve actually supplies.
//
// manual_pages.txt l.171: "All your reserves are gone by now (or soon will be) and a small bar has
// appeared in your 'out' column. This shows how much oil you need, as opposed to the solid bar that
// shows how much you have." Manual p.27: "The red bar above the 'Out' oil column indicates how much
// oil you would be using if you had enough for all your units and cities."
//
// Before this ticket the readout carried ONE number for Out — the bill — so a side at reserve 0
// with In 600 and a bill of 850 printed "Out 850", which is oil it does not have and never spent.
// The readout now carries both totals, computed by the SAME allocation the settlement pays:
//   out / supplied = what the reserve paid this round ("the amount of oil you are currently using")
//   demand         = what the round asks for, whether or not the reserve can pay it
//   unmet          = supplied < demand — the only state that draws the second bar.
//
// What fails if this node is removed:
//   - `demand` collapses back into `out`, and a starving side reads a bill it never paid;
//   - the allocation drifts from the settlement's (the arms below reconcile the readout against the
//     reserve the settlement actually leaves behind);
//   - the demand leg prints on a side whose reserve covers the bill (an Out of 850 with "need 850"
//     beside it is the bug this ticket exists to avoid);
//   - the two free eras grow a demand leg for a reservation nothing spends;
//   - the page renders the leg from its own arithmetic instead of the server's `demand`/`unmet`.
//
// The live page half (a real 2023 side driven to reserve 0 at 1280x800, with the demand leg on the
// Economy dialogue's Stocks row) is the e2e leg beside this file: tests/e2e/pb368-oil-demand.mjs.

import { openMatch } from "../../server/match.mjs";
import { meterOf, oilFlow, oilReadout, resourceSpec, upkeepResources } from "../../server/resources.mjs";
import { forSeat } from "../../server/view.mjs";
import { oilText } from "../../public/command.mjs";
import { oilLine } from "../../public/dialogs.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const name = "pb368_oil_demand";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// A room with an exact count of blue wells and blue cities and no pieces (the opening roster would
// add wells and cities nobody counted). `held` is the reserve the side carries into the round.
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

export async function run() {
  const spec = resourceSpec("fuel");

  // ---- (1) the shortage: reserve exhausted, In 600, bill 850 ----------------------------------
  // 3 wells at the recovered 200 a round = 600 In; 13 paying cities at 50 plus the 200 base = 850.
  // At reserve 0 the round can pay 600 of its 850 bill, so Out reads 600 and the demand bar reads
  // 850. `demand >= supplied` is the ticket's hard shape, and the strict inequality here is what
  // makes the mutant "demand = supplied" red instead of silently passing.
  {
    const starved = room({ wells: 3, cities: 13, held: 0, dry: true });
    const flow = oilFlow(starved, "blue");
    eq([flow.in, flow.out], [600, 850], "the fixture's flow (bill 850 against 600 produced)");
    const read = oilReadout(starved, "blue");
    eq(read.demand, 850, "the shortage shows the oil the round NEEDS");
    eq(read.out, 600, "the shortage shows the oil the reserve SUPPLIED, not the bill");
    eq(read.supplied, read.out, "out and supplied are one figure under two names");
    eq(read.unmet, true, "reserve 0 against a 850 bill is the unmet state");
    if (!(read.demand >= read.supplied)) fail("demand must be at least supplied (AC1)");
    if (!(read.demand > read.supplied)) {
      fail("arm vacuous: the fixture never separated demand from supply (demand " + read.demand +
        " vs supplied " + read.supplied + ")");
    }
    eq(read.held, 0, "the reserve is the one carried into the round");
    eq(read.uses, true, "2023 spends a reserve");

    // The readout's supply is the settlement's own arithmetic, reconciled against the reserve the
    // settlement leaves: held + in - supplied = next reserve. At held 0 the next reserve is 0.
    const before = Number(meterOf(starved, "blue", "fuel").held);
    upkeepResources(starved);
    const after = Number(meterOf(starved, "blue", "fuel").held);
    eq(after, 0, "a round that could not be paid leaves the reserve at 0");
    eq(before + Number(flow.in) - read.supplied, after,
      "the readout's supply is what the settlement actually paid (" + before + " + " + flow.in + " - " +
      read.supplied + " = " + after + ")");
    const settled = oilReadout(starved, "blue");
    eq([settled.out, settled.demand, settled.unmet], [600, 850, true],
      "the frame after the settlement reads the same two numbers");

    // A PARTIAL supply is still a supply: at reserve 200 the round pays 800 of 850 and the demand
    // bar still names the whole bill. This is the arm that a "demand only when held is 0" shortcut
    // would fail.
    const thin = room({ wells: 3, cities: 13, held: 200 });
    const thinRead = oilReadout(thin, "blue");
    eq([thinRead.out, thinRead.demand, thinRead.unmet], [800, 850, true],
      "a reserve of 200 supplies 800 of an 850 bill");
    upkeepResources(thin);
    eq(Number(meterOf(thin, "blue", "fuel").held), 0, "and the settlement leaves 200 + 600 - 800 = 0");
  }

  // ---- (2) covered: demand equals out, the second bar is hidden -------------------------------
  {
    const rich = room({ wells: 3, cities: 13, held: 4000 });
    const read = oilReadout(rich, "blue");
    eq([read.out, read.demand], [850, 850], "a covered bill reads the same number twice");
    eq(read.unmet, false, "a covered bill has no second bar");
    eq(read.short, true, "In 600 < Out 850 is still PB-239's warning, and unchanged by this ticket");
    const before = Number(meterOf(rich, "blue", "fuel").held);
    upkeepResources(rich);
    const after = Number(meterOf(rich, "blue", "fuel").held);
    eq(after, 3750, "4000 + 600 - 850 = 3750, the bill paid in full");
    eq(before + 600 - read.supplied, after, "the covered supply is again the settlement's own payment");
    const settled = oilReadout(rich, "blue");
    eq([settled.out, settled.demand, settled.unmet], [850, 850, false],
      "the covered frame keeps one figure and no demand leg");

    // In > Out with an empty reserve: nothing to ask for beyond what the wells already produce.
    const lean = room({ wells: 6, cities: 12, held: 0, dry: true });
    const leanRead = oilReadout(lean, "blue");
    if (!(leanRead.demand === leanRead.out && leanRead.unmet === false)) {
      fail("a side whose wells out-produce its bill must not grow a demand bar: " +
        JSON.stringify([leanRead.out, leanRead.demand, leanRead.unmet]));
    }
  }

  // ---- (3) the free eras show nothing (uses=false) --------------------------------------------
  for (const era of ["1918", "1942"]) {
    const free = room({ wells: 0, cities: 13, held: 0, era });
    const read = oilReadout(free, "blue");
    eq(read.uses, false, era + " carries no oil use");
    eq(read.demand, null, era + " has no demand figure: nothing spends the reserve");
    eq(read.unmet, false, era + " never draws the second bar");
    if (!Number.isFinite(read.out)) fail(era + " must still carry a finite Out (PB-365's figures)");
    if (/need/.test(oilText(read))) fail(era + " printed a demand leg in the purse: " + oilText(read));
    if (/need/.test(oilLine({ ...read, uses: false }))) fail(era + " printed a demand leg in the dialogue");
  }

  // ---- (4) the seat payload the page reads ----------------------------------------------------
  {
    const starved = room({ wells: 3, cities: 13, held: 0, dry: true });
    const seat = forSeat(starved, "blue").seat;
    if (!seat || !seat.oil) fail("the seat carries no oil readout");
    eq([seat.oil.out, seat.oil.demand, seat.oil.unmet], [600, 850, true],
      "the seat payload carries both figures and the flag");
    eq(seat.oil.supplied, seat.oil.out, "the payload's supplied is the Out figure");
    // The Alternate Function's readout is the SAME structure for the other side (p.27), so a foe
    // block can never be missing the leg its own side has.
    const foe = forSeat(starved, "blue").seat.foeOil;
    if (!foe || !("demand" in foe) || !("unmet" in foe)) fail("the foe readout lost the demand fields");
    eq([Number.isFinite(foe.demand) || foe.demand === null, foe.unmet], [true, false],
      "the foe readout carries both fields, and a side the fixture never starved is not unmet");

    // ---- (5) the words ------------------------------------------------------------------------
    // The leg sits BETWEEN In and Out (the original draws the small bar above the Out column) and
    // exists only in the unmet state — an Out of 850 never reads "need 850" beside it.
    const shortageText = oilText(seat.oil);
    if (!/in 600 \/ need 850 \/ out 600/.test(shortageText)) {
      fail("the purse does not print the demand leg between In and Out: " + shortageText);
    }
    const covered = oilReadout(room({ wells: 3, cities: 13, held: 4000 }), "blue");
    if (/need/.test(oilText(covered))) fail("the covered purse printed a demand leg: " + oilText(covered));
    if (/\bneed\b/.test(oilText(covered, true))) fail("the covered foe purse printed a demand leg");

    const shortageLine = oilLine({ ...seat.oil, uses: true });
    if (!/In 600 \/ need 850 \/ Out 600/.test(shortageLine)) {
      fail("the Economy dialogue does not print the demand leg: " + shortageLine);
    }
    const coveredLine = oilLine({ ...covered, uses: true, demand: covered.demand, unmet: covered.unmet });
    if (/need/.test(coveredLine)) fail("the covered dialogue printed a demand leg: " + coveredLine);

    // The number and the state come from the server, not from the page re-deriving a shortfall.
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const dialogs = readFileSync(root + "public/dialogs.mjs", "utf8");
    const command = readFileSync(root + "public/command.mjs", "utf8");
    for (const [file, src] of [["dialogs.mjs", dialogs], ["command.mjs", command]]) {
      if (!/oil\.unmet === true/.test(src)) fail(file + " no longer gates the leg on the server's `unmet`");
      if (!/oil\.demand/.test(src)) fail(file + " no longer prints the server's `demand`");
      if (/oil\.in\s*[-+]\s*oil\.out|oil\.out\s*[-+]\s*oil\.in/.test(src)) {
        fail(file + " re-derives the demand from In and Out instead of reading the payload");
      }
    }
    // The dialogue's model carries the fields through, or the Stocks row can never see them.
    if (!/demand: Number\.isFinite\(Number\(seat\.oil\.demand\)\)/.test(dialogs)) {
      fail("economyModel dropped the demand field on its way to the dialogue");
    }
  }

  // ---- the recovery the numbers come from -----------------------------------------------------
  eq(Number(spec.outPerCity), 50, "Out per city (the config's own rate)");
  eq(Number(spec.perPiece), 2, "the per-piece term the allocation pays last");
  console.log("pb368 ok: shortage 600/850 unmet, partial 800/850 unmet, covered 850/850 quiet, " +
    "free eras silent, seat payload + both strings carry the leg");
}
