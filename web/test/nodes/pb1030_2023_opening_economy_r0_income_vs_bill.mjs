// pb1030_2023_opening_economy_r0_income_vs_bill — PB-1030: what the REMAKE does at round 0 of the
// 2023 era, both seats: income (In), the fixed bill (Out) and the net. The question this card pins
// against is the open RE note of 2026-12-06 (game 13922): "blue In 600 vs fixed bill 800 at r0" —
// whether the original's 2023 opening runs income below the fixed bill is open, NOT confirmed from
// the exe. This node grades the remake's coded behavior; a later DOSBox answer shows up here as a
// deliberate red, not a silent drift.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; 2023 opening economy open, not confirmed from the exe"
//
// AC1 CENSUS — where the 2023 r0 In/Out are computed, at base 3368367:
//   web/server/resources.mjs:456 oilFlow(match, side, res) is the ONE calculator for both frames.
//     In:   :478 countedWells = max(inMinWells, fields)  x  :479 inAmount = countedWells * inRate
//           (:464 minWells = spec.inMinWells, :465 inRate = spec.inPerWell). fields = owned type-5
//           sites (:328 countSites / :351 oilCounts / :359 buildOilSummary).
//     Out:  :480 cityOut = cities * outRate + base (:466 outRate = spec.outPerCity, :472 base =
//           spec.outBase); :489-490 charged/pieceOut (ROUND frame only); :495-497 orderOut +
//           flagOut (:497: round frame bills red 20 x ALL flags, opening frame bills 20 x OWN
//           flags); :498 outAmount = cityOut + pieceOut + flagOut + orderOut.
//   config keys (config/game.json, resources.fuel): inPerWell :397 = 200; inMinWells :398 = 1;
//     outPerCity :399 = 50; outBase :400 = 200; perPiece :404 = 2; reserveByEra :383 ("2023" =
//     10000); regionFlagsByEra :388 ("2023" = [0, 0]); reserveCap = 10000. 2023 is NOT in
//     freeEras, so the reserve is used (:314 oilUsesReserve).
//   The 2023 board itself: web/server/deal.mjs:143 applyOpeningDeal, called from
//     economy.mjs:228 (seedOwners) — quotas from config openingDeal :370 ("2023": 5 coastal /
//     4 inland / 6 facilities), rolled from the match seed (PB-486/PB-656). Paying cities:
//     sitetype.mjs:62 payingBucket (4 -> city, 1/2 -> capital), :88 payingFromCounts (cities +
//     max(0, capitals - 1)), :94 payingCount — inland (subtype 3) cities do not pay (PB-150).
//   Settlement path (arm C): resources.mjs:811 settleOil (meter.lastOut write :855), :921
//     upkeepResources; economy.mjs:1039 upkeep gates on peace (:1060-1061, PB-245: "a side does
//     not use or generate oil during peacetime"); tick.mjs:156 tickMatch (round increment :163).
//     2023 opens in the COLD WAR peace (PB-245b), so a peacetime tick SKIPS the oil ledger —
//     arm C leaves the peace the sanctioned way (wartime.mjs:45 warMatch, PB-245b) and grades the
//     settlement a wartime round runs.
//
//   EXISTING PINS THAT GRADE THESE VALUES (what they cover, and the dark rungs left for this pin):
//     pb656_deal.mjs arm (c): 2023 r0 In === 1200 per seat over 20 seeds; Out checked as a
//       DECOMPOSITION (cities x 50 + 200 + 2 x 0 + 20 x 0), not a fixed number — at PB-656 time
//       which dealt cities pay was open RE (PB-657). Arm (a) grades the deal's composition.
//     pb658_round0_out_base.mjs arm (a): r0 Out === r1 formula (cities x 50 + 200 + ...) on the
//       seeded board, all five eras, both seats — an IDENTITY, cities read from the board, not the
//       fixed 450. Header cites frodo 14242 §3: 4 reads, all 450 on the 2023 r0 panel.
//     pb150_income.mjs §5: the 2023 MONEY-side payday off the dealt board — 5 paying sites,
//       .250 b (5 x cityIncome 50). PB-657 owns whether the inland cities should pay the oil term.
//     pb496_reserve_by_era.mjs: the era -> reserve table for "9999" only (10000).
//     t033_oil.mjs: the recovered rates (200/50/200/3000/cap 10000) + two-frame arithmetic on a
//       1986 fixture; pb659_frames.mjs: opening-vs-round frame totals for 1986/1942;
//       pb1016: the per-piece term bills the army, skips aircraft; pb661_order_bill.mjs: orderOut.
//     DARK RUNGS THIS PIN ADDS: (1) the FIXED r0 Out 450 and net +750 on the dealt 2023 board,
//       both seats (no existing pin fixes the number — pb656 decomposes it, pb658 equates frames);
//       (2) the 2023 r0 reserve 10000 on the dealt board (pb496 covers 9999 only); (3) seed
//       invariance of the r0 frame across the deal's own seed range; (4) the post-round settlement
//       identity on 2023 (lastOut === the round frame's bill; reserve delta === min(net, headroom);
//       no shortage events on a surplus round).
//
//   docs/re/ECONOMY.md DOES give a 2023 opening figure (not a 0-hit measurement). Quoted, §"The
//   2023 opening (PB-681 / PB-683)": "both seats open 6 type-5 fields and 5 paying cities, so In =
//   max(1,6)*200 = 1200 and Out = 50*5 + 200 + 20*0 = 450 ... with the reserve at its 10000 cap
//   and 600 000 cash." The same section carries the CORRECTION (PM 14685, room 13922): the "2023
//   blue opens In 600 against a fixed bill of 800" sentence was the PB-631 soak fixture's own
//   inputs (pb631_reorder.mjs:234-241, its `destitute` block: oil { in: 600, demand: 806, held:
//   3000, out: 806 }), NOT the live 2023 board.
//
//   The 2026-12-06 DOSBox census (re-2023-economy, tag re2023-econA, globals read twice): the
//   original's 2023 r0 = In 1200 / paid 1200 / Out 450 / reserve 10000, both seats; money screen
//   INCOME -.250 / BALANCE 600. The remake's coded values match the original's OIL side exactly.
//   The card's premise ("income below the fixed bill") is therefore not what the census read — but
//   the label stays as the card dictates, and the honest list of the ship record carries this.
//
// Arms:
//   A: blue r0 as coded — In 1200 / Out 450 / net +750 / reserve 10000, decomposition + census,
//      seed-invariant across seeds 1..20.
//   B: red r0 as coded — the same, the red seat's own read.
//   C: the net after one round = In-Out — the settlement identity on 2023: the bill recorded
//      (lastOut), the reserve delta === min(net, cap headroom) === 0 at the cap, no shortage
//      events. Fixed numbers live in A/B; C grades the cross-path identity so a flag leak cannot
//      ride it (see the battery's 1:1 sets).
//
// Mutants: web/test/mutants/pb1030_2023_opening_economy_r0_income_vs_bill_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1030_2023_opening_economy_r0_income_vs_bill.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1030_2023_opening_economy_r0_income_vs_bill.mjs node web/test/run.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { oilFlow, meterOf, regionFlagsOf } from "../../server/resources.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb1030_2023_opening_economy_r0_income_vs_bill";

const LABEL = "remake characterization; 2023 opening economy open, not confirmed from the exe";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

const failures = [];
function armFail(arm, message) {
  failures.push(arm + ": " + message + " - " + LABEL);
}
function must(arm, ok, message) {
  if (!ok) armFail(arm, message);
}
function eq(arm, what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    armFail(arm, what + ", expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// The opening room as the deal ships it: era, the era's own map, owners off the match seed.
function opening(era, seed) {
  const match = openMatch(era, matchSites(era), { seed });
  seedOwners(match);
  match.clock = "running";
  return match;
}

// The r0 frame key: everything arms A/B pin, per seat, for the invariance sweep.
function frameKey(flow, meter) {
  return [flow.in, flow.out, flow.in - flow.out, flow.fields, flow.cities,
    flow.pieces, flow.air, meter.held];
}

export async function run() {
  const fuel = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8")).resources.fuel;
  const inPerWell = Number(fuel.inPerWell);
  const inMinWells = Number(fuel.inMinWells);
  const outPerCity = Number(fuel.outPerCity);
  const outBase = Number(fuel.outBase);
  const perPiece = Number(fuel.perPiece);
  const cap = Number(fuel.reserveCap);
  const reserve2023 = Number(fuel.reserveByEra["2023"]);
  const flags = regionFlagsOf("2023");

  // ---- arms A/B: the r0 frame, both seats, as coded (seeds 1..20) ----------------------------
  // The deal's quotas are fixed (config openingDeal "2023": 5 coastal / 4 inland / 6 facilities),
  // so the r0 frame is seed-invariant; the sweep below proves it over the deal's own seed range.
  const keys = { blue: new Set(), red: new Set() };
  for (const seed of SEEDS) {
    const match = opening("2023", seed);
    for (const [arm, side] of [["A", "blue"], ["B", "red"]]) {
      const flow = oilFlow(match, side);
      const meter = meterOf(match, side, "fuel");
      keys[side].add(JSON.stringify(frameKey(flow, meter)));
      if (seed !== 1) continue; // the fixed-value read happens on the primary board only
      // The opening frame, not the round frame: no pieces are on the board yet (Q27's unrecovered
      // order of battle; the remake opens with an empty roster), so pieceOut/orderOut are 0 and
      // the per-piece term does not exist at r0.
      eq(arm, side + " r0 is the opening frame", flow.roundFrame, false);
      eq(arm, side + " r0 census: 6 type-5 fields off the deal's facility quota", flow.fields, 6);
      eq(arm, side + " r0 census: 5 paying cities (5 coastal subtype-4; the 4 inland do not pay)", flow.cities, 5);
      eq(arm, side + " r0 census: no pieces, no aircraft, nothing charged", [flow.pieces, flow.air, flow.charged], [0, 0, 0]);
      // In: the frame's own arithmetic, read against the config keys, not literals.
      eq(arm, side + " r0 In = max(inMinWells, fields) x inPerWell", flow.in, Math.max(inMinWells, flow.fields) * inPerWell);
      eq(arm, side + " r0 In is the fixed 1200 (6 fields x 200, floor 1 well)", flow.in, 1200);
      // Out: the fixed bill. cityOut = cities x outPerCity + outBase; the opening frame adds the
      // seat's own region flags (2023 owns none) and no per-piece or order terms.
      eq(arm, side + " r0 cityOut = cities x outPerCity + outBase", flow.cityOut, flow.cities * outPerCity + outBase);
      eq(arm, side + " r0 pieceOut is 0 (no pieces on the opening frame)", flow.pieceOut, 0);
      eq(arm, side + " r0 orderOut is 0 (no orders before round 1)", flow.orderOut, 0);
      eq(arm, side + " r0 flagOut is 0 (2023 owns no region flags)", flow.flagOut, 0);
      eq(arm, side + " r0 Out decomposition holds", flow.out, flow.cityOut + flow.pieceOut + flow.flagOut + flow.orderOut);
      eq(arm, side + " r0 Out is the fixed 450 (5 x 50 + 200 base)", flow.out, 450);
      // The net: the card's question. Income is NOT below the fixed bill at r0 — the opening
      // surplus is +750 per round.
      eq(arm, side + " r0 net is +750 (In 1200 - Out 450): income is not below the bill", flow.in - flow.out, 750);
      // The reserve the opening starts with (reserveByEra "2023"; 2023 is not a free era).
      eq(arm, side + " r0 reserve is reserveByEra 2023 (10000)", meter.held, reserve2023);
      eq(arm, side + " r0 reserve is the fixed 10000 (the era cap)", meter.held, 10000);
      eq(arm, side + " r0 reserve sits at the cap (no headroom for the surplus)", meter.held, cap);
      // The board census behind the frame: the deal gave this seat capital + 5 type-4 + 4 type-3
      // + 6 type-5, and the capital is a drawn subtype 1/2 (PB-607's write).
      const owned = match.sites.filter((s) => s.owner === side);
      const byType = {};
      for (const s of owned) {
        const t = String(siteTypeOf(s));
        byType[t] = (byType[t] || 0) + 1;
      }
      const capitalType = side === "blue" ? "1" : "2";
      eq(arm, side + " board census: capital + 5 type-4 + 4 type-3 + 6 type-5",
        [byType[capitalType] || 0, byType["3"] || 0, byType["4"] || 0, byType["5"] || 0],
        [1, 4, 5, 6]);
    }
  }
  for (const [arm, side] of [["A", "blue"], ["B", "red"]]) {
    eq(arm, side + " r0 frame is seed-invariant across the deal's seeds 1..20",
      keys[side].size, 1);
  }

  // ---- arm C: the net after one round = In-Out, settled the way a wartime round settles it ----
  // 2023 opens in the COLD WAR peace (PB-245b), and economy.upkeep skips the oil ledger in peace
  // (PB-245, economy.mjs:1060-1061) — so a peacetime tick never books the bill. This arm leaves
  // the peace the sanctioned way (warMatch: "exactly what a player does by pressing Begin
  // Hostilities", PB-245b) and runs ONE tick, grading the settlement that round.
  //
  // Fixed numbers live in arms A/B; C grades the CROSS-PATH identity instead — the bill the
  // settlement recorded (settleOil's meter.lastOut write) against the round frame's own bill, and
  // the reserve delta against min(net, cap headroom) — so a seat-specific frame change (a flag
  // leak) cannot ride this arm: the identities hold on either side's numbers.
  {
    const match = warMatch("2023", matchSites("2023"), { seed: 1 });
    seedOwners(match);
    match.clock = "running";
    const held0 = { blue: meterOf(match, "blue", "fuel").held, red: meterOf(match, "red", "fuel").held };
    eq("C", "both seats open at the 10000 reserve before the round", [held0.blue, held0.red], [10000, 10000]);
    const res = tickMatch(match);
    eq("C", "one tick ran one round", match.round, 1);
    // The tick's events: pay()'s payday ("income" x 2, PB-150 territory, cited not graded) and
    // NO oil dry/refuel events — a surplus round runs no shortage.
    const oilEvents = (res.events || []).filter((e) => e.type === "dry" || e.type === "refuel");
    eq("C", "the surplus round books no oil dry/refuel event", oilEvents.length, 0);
    for (const side of ["blue", "red"]) {
      const flow = oilFlow(match, side);
      const meter = meterOf(match, side, "fuel");
      eq("C", side + " r1 is the round frame", flow.roundFrame, true);
      const net = flow.in - flow.out;
      // The bill the settlement recorded is the round frame's own bill (settleOil :855 reads
      // flow.out; on a clean tree that is the same 450 arms A/B pin at r0).
      eq("C", side + " settlement recorded the round frame's bill (lastOut === Out)", meter.lastOut, flow.out);
      // The net after one round = In-Out, applied to the reserve and clamped to the cap's
      // headroom: delta === min(net, cap - held0). At the cap the surplus is absorbed (delta 0).
      eq("C", side + " reserve delta === min(net, cap headroom)", meter.held - held0[side],
        Math.min(net, cap - held0[side]));
      eq("C", side + " the surplus round leaves the reserve at the cap (delta 0)", meter.held - held0[side], 0);
      eq("C", side + " reserve still at the 10000 cap after the round", meter.held, 10000);
    }
  }

  if (failures.length) throw new Error(failures.join(" | "));
}