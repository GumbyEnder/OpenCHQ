// Node test: T-033 — the oil budget. What this pins, one line per acceptance criterion:
//
//  1. every rate the budget runs on is the recovered number, and each carries its source string
//     (config/game.json resources.fuel) — ECONOMY.md is the derivation;
//  2. In = wells * 200 (minimum one well), Out = cities * 50 + 200;
//  3. PB-670: there is no side-level stop. A dry SIDE still walks a piece whose own 0x6FE meter
//     covers its ground; a piece that cannot pay halts with its order kept, and no `oil_hold`;
//  4. a side with no oil cannot fly a mission (`sendMission` refuses, naming oil);
//  5. a side with no oil loses the cities it cannot pay for at the payday (`oilIncome`);
//  6. ships are charged the 5 moving-piece base ONCE per ordered piece per round (RE-E5 + PB-661),
//     never per cell;
//  7. 1918 and 1942 carry the budget but never run short (reserve rewritten to the cap);
//  8. the seat payload carries the opponent's In/Out/reserve too (Alt Function, p.27), and the
//     page draws it.
//
// Every expectation is read through the module under test or through config; no literal repeats a
// number that the config owns.

import { resourceSpec, oilFlow, oilReadout, orderedPieces, spendOil, movementBlocked, meterOf, upkeepResources } from "../../server/resources.mjs";
import { warMatch } from "../wartime.mjs";
import { advance } from "../../server/move.mjs";
import { sendMission } from "../../server/air.mjs";
import { pay } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { cityIncome } from "../../server/rules.mjs";
import { oilText, oilWarning, purseText, OIL_WARNING } from "../../public/command.mjs";

export const name = "t033_oil";

function must(cond, message, fail) {
  if (!cond) fail(message);
}

function eq(actual, expected, label, fail) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// A 1986 room with the given owned sites and no pieces of its own: the opening roster would add
// wells and cities nobody counted.
function room(sites, era = "1986") {
  const match = warMatch(era, []);
  match.sites = sites;
  match.pieces = [];
  match.round = 0;
  match.clock = "running";
  return match;
}

function own(kind, id, owner, x = 10, y = 10, type = null) {
  const site = { id, name: `${kind} ${id}`, kind, owner, x, y };
  if (type !== null) site.type = type;
  return site;
}

// PB-153: a type-5 site is the oil field. `own("facility", id, side, x, y, 5)`.
function field(id, owner, x = 10, y = 10) {
  return own("facility", id, owner, x, y, 5);
}

// A subtype-4 paying city.
function city(id, owner, x = 10, y = 10) {
  return own("city", id, owner, x, y, 4);
}

export async function run(ctx) {
  const { fail } = ctx;
  const fuel = resourceSpec("fuel");

  // ---- 1. the rates are the recovered ones, and each says where it came from ---------------
  must(typeof fuel.source === "string" && /ECONOMY_RE\.md/.test(fuel.source),
    "the fuel spec must name its derivation (ECONOMY_RE.md) in `source`", fail);
  eq(Number(fuel.reserve), 3000, "setup reserve (FUN_20b1_01b6 @ 20b1:0b46)", fail);
  eq(Number(fuel.reserveCap), 10000, "reserve cap (FUN_15f4_0664 4876-4883)", fail);
  eq(Number(fuel.inPerWell), 200, "In per well (0x144a = wells*200, 4704-4710)", fail);
  eq(Number(fuel.outPerCity), 50, "Out per city (0x1452 = cities*50+200, 4723)", fail);
  eq(Number(fuel.outBase), 200, "Out base (4723)", fail);
  eq(Number(fuel.moveCostByKind.infantry), 5 + 12, "infantry per-cell: 5 base + allowance 12 (0x19a6)", fail);
  eq(Number(fuel.moveCostByKind.tank), 5 + 24, "tank per-cell: 5 base + allowance 24 (0x19a6)", fail);
  eq(Number(fuel.airMission), 20, "air mission (0d7e(0x14), 4839)", fail);
  // PB-659 (PM 14273 (b)): no frame charges a standing cost per aircraft. The 20 in the code is the
  // region-flag charge, so the config key is an RE trail only and the two frames read the flag table.
  const flags = fuel.regionFlagsByEra;
  eq(Number(flags["1942"][0]), 7, "1942 blue region flags (PB-659 step 1 census)", fail);
  eq(Number(flags["1942"][1]), 9, "1942 red region flags (PB-659 step 1 census)", fail);
  eq(Number(flags["1986"][0]), 6, "1986 blue region flags (PB-659 step 1 census)", fail);
  eq(Number(flags["1986"][1]), 6, "1986 red region flags (PB-659 step 1 census)", fail);
  eq(fuel.freeEras, ["1918", "1942"], "the two scenarios whose reserve is rewritten (4700)", fail);
  console.log("rates ok: reserve/cap/In/Out/per-kind/air all read from the spec with its source");

  // ---- 2. In and Out, in the TWO frames PB-659 measured -----------------------------------
  {
    const blueFlags = Number(flags["1986"][0]);
    const redFlags = Number(flags["1986"][1]);
    // Round 0 is FUN_15f4_0e7a: cities + base + THAT SEAT's own flags, and nothing else.
    const match = room([field(1, "blue"), field(2, "blue"), city(3, "blue"), city(4, "blue")]);
    const flow = oilFlow(match, "blue");
    eq(flow.fields, 2, "two owned type-5 oil fields", fail);
    eq(flow.cities, 2, "two owned paying cities", fail);
    eq(flow.pieces, 0, "a room with no pieces pays no per-piece term", fail);
    eq(flow.in, 2 * Number(fuel.inPerWell), "In must be fields * inPerWell", fail);
    eq(flow.roundFrame, false, "round 0 is the opening frame", fail);
    eq(flow.out, 2 * Number(fuel.outPerCity) + Number(fuel.outBase) + 20 * blueFlags,
      "opening-frame Out must be cities * outPerCity + outBase + 20 x own flags", fail);
    const redOpen = oilFlow(match, "red");
    eq(redOpen.out, redOpen.cityOut + 20 * redFlags,
      "opening-frame Out bills each seat its OWN flags", fail);
    // Round 1+ is FUN_15f4_0664: 2 per piece of the seat, plus ALL flags billed to red only.
    const crewed = room([city(3, "blue")]);
    crewed.round = 1;
    crewed.pieces = [
      { id: "b1", side: "blue", kind: "tank", domain: "land", x: 1, y: 1, path: [] },
      { id: "b2", side: "blue", kind: "submarine", domain: "sea", x: 2, y: 2, path: [] },
      { id: "r1", side: "red", kind: "tank", domain: "land", x: 3, y: 3, path: [] },
    ];
    const flow2 = oilFlow(crewed, "blue");
    eq(flow2.pieces, 2, "only blue's pieces bill blue", fail);
    eq(flow2.roundFrame, true, "round 1 is the round frame", fail);
    eq(flow2.out, Number(fuel.outPerCity) + Number(fuel.outBase) + 2 * Number(fuel.perPiece),
      "round-frame blue pays perPiece and NO flag term (all flags bill red)", fail);
    eq(flow2.flagOut, 0, "round-frame blue carries no region-flag charge", fail);
    const redRound = oilFlow(crewed, "red");
    eq(redRound.out, redRound.cityOut + Number(fuel.perPiece) + 20 * (blueFlags + redFlags),
      "round-frame red pays BOTH seats' flags", fail);
    // PB-792: an aircraft is COUNTED (flow.air) but the per-piece term bills the army only - the
    // two measured round frames (1986 1812 = 31 army, 1942 1808 = 29 army) bill no plane.
    const winged = room([city(3, "blue")]);
    winged.round = 1;
    winged.pieces = [
      { id: "b1", side: "blue", kind: "aircraft", domain: "air", x: 1, y: 1, path: [] },
      { id: "b2", side: "blue", kind: "tank", domain: "land", x: 2, y: 2, path: [] },
      { id: "r1", side: "red", kind: "aircraft", domain: "air", x: 3, y: 3, path: [] },
    ];
    const wingedFlow = oilFlow(winged, "blue");
    eq([wingedFlow.pieces, wingedFlow.air, wingedFlow.charged], [2, 1, 1],
      "only blue's aircraft are counted, and only its army is charged", fail);
    eq(wingedFlow.out, Number(fuel.outPerCity) + Number(fuel.outBase) + Number(fuel.perPiece),
      "Out must charge one army piece and no aircraft", fail);
    // ...and the bill comes out of the reserve at settlement, not only in the flow reading.
    const airSettle = room([city(3, "blue")]);
    airSettle.pieces = [{ id: "b1", side: "blue", kind: "aircraft", domain: "air", x: 1, y: 1, path: [] }];
    airSettle.sides.blue.resources = { fuel: { held: 1000, dry: false } };
    airSettle.sides.blue.fuel = 1000;
    airSettle.round = 1;
    upkeepResources(airSettle);
    // available 1000 + 200; Out = 250 city + 0 charged pieces = 250 -> reserve 950. No 20 for the plane.
    eq(meterOf(airSettle, "blue", "fuel").held, 950, "a plane pays no per-piece term and no standing 20", fail);
    // A world.json sketched well has no subtype and produces nothing (PB-153).
    const sketched = room([own("oilfield", 9, "blue"), own("well", 10, "blue")]);
    eq(oilFlow(sketched, "blue").in, Number(fuel.inMinWells) * Number(fuel.inPerWell),
      "a sketched world.json well must not produce oil", fail);
    // A side with no field still runs the minimum (4704-4707: count 0 becomes 1 before *200).
    const barren = room([]);
    eq(oilFlow(barren, "blue").in, Number(fuel.inMinWells) * Number(fuel.inPerWell), "the minimum In must hold at zero fields", fail);
  }

  // ---- 3. PB-670: the side-level stop is retired; the piece's own meter decides -------------
  {
    const match = room([own("city", 3, "blue"), own("city", 4, "red")]);
    const dry = { id: "blue:1:infantry", side: "blue", kind: "infantry", domain: "land", x: 20, y: 20, path: [{ x: 21, y: 20 }], pace: 1, meter: 0 };
    // A second piece on the same dry side with a meter that covers its ground: it MUST walk. In the
    // original no side flag bans movement (frodo 14573); PB-661's side stop was the approximation.
    const wet = { id: "blue:2:tank", side: "blue", kind: "tank", domain: "land", x: 40, y: 40, path: [{ x: 41, y: 40 }], pace: 1, meter: 80 };
    match.pieces = [dry, wet];
    match.sides.blue.fuel = 0;
    match.sides.blue.dry = true;
    match.sides.blue.resources = { fuel: { held: 0, dry: true } };
    eq(movementBlocked(match, "blue"), "fuel", "the budget still reports the side as dry", fail);
    const events = advance(match);
    eq(dry.x, 20, "a piece whose own meter cannot pay its ground does not step", fail);
    eq(dry.path.length, 1, "the halted piece keeps its order (PB-670 AC6)", fail);
    eq(wet.x, 41, "a dry SIDE must not stop a piece whose own meter can pay: " + JSON.stringify(events), fail);
    must(!events.some((event) => event.type === "oil_hold"),
      "PB-670 retired the side-level oil_hold: " + JSON.stringify(events), fail);
  }

  // ---- 3b. the charge itself: ONE bill per ordered piece per round, not per cell ----------
  // PB-661 (PM 14396 s2 / 14405 s3, frodo 14399): 15f4:0664 charges 5 (4798) + the piece's own
  // allowance 0x19a6[type] (4803) once for every piece that still has an order. The old port
  // charged that sum per cell entered, which is why this arm used to read `chargeOil`.
  {
    const match = room([]);
    match.round = 1;
    match.pieces = [
      { id: "blue:1:infantry", side: "blue", kind: "infantry", domain: "land", x: 20, y: 20, path: [{ x: 21, y: 20 }] },
      { id: "blue:2:tank", side: "blue", kind: "tank", domain: "land", x: 24, y: 20, path: [] },
    ];
    const ordered = orderedPieces(match, "blue");
    eq(ordered.count, 1, "only the piece with a live path is an ordered piece", fail);
    eq(ordered.cost, Number(fuel.moveCostByKind.infantry), "an ordered infantry piece bills 5 + 12 once", fail);
    const flow = oilFlow(match, "blue");
    eq(flow.orderOut, Number(fuel.moveCostByKind.infantry), "the round frame carries the ordered term", fail);
    eq(flow.out, flow.cityOut + flow.pieceOut + flow.flagOut + flow.orderOut,
      "Out is the city + per-piece + flag + ordered terms, once each", fail);
    // The frequency is the ROUND, not the cell: a longer path bills the same single sum.
    match.pieces[0].path.push({ x: 22, y: 20 }, { x: 23, y: 20 });
    eq(oilFlow(match, "blue").orderOut, Number(fuel.moveCostByKind.infantry),
      "a three-cell path bills one ordered piece, not three cells", fail);
    // The opening frame has no orders (round 0), so the PB-659 opening pins cannot move.
    match.round = 0;
    eq(oilFlow(match, "blue").orderOut, 0, "an opening frame carries no ordered term", fail);
    // The settlement pays it once: reserve = held + In - Out, no separate per-cell debit anywhere.
    match.round = 1;
    match.sides.blue.resources = { fuel: { held: 1000, dry: false } };
    match.sides.blue.fuel = 1000;
    const bill = oilFlow(match, "blue");
    upkeepResources(match);
    eq(meterOf(match, "blue", "fuel").held, 1000 + bill.in - bill.out,
      "the round bill takes the ordered piece exactly once", fail);
  }

  // ---- 4. planes cannot fly without oil ---------------------------------------------------
  {
    const match = room([own("city", 3, "blue")]);
    match.pieces = [{ id: "blue:7:aircraft", side: "blue", kind: "aircraft", domain: "air", x: 10, y: 10, path: [] }];
    match.sides.blue.resources = { fuel: { held: 0, dry: true } };
    match.sides.blue.fuel = 0;
    const refused = sendMission(match, "blue", "blue:7:aircraft", "strike", { x: 12, y: 10 });
    must(refused && typeof refused.error === "string" && /oil/i.test(refused.error),
      "a dry side's mission must be refused with oil named: " + JSON.stringify(refused), fail);
    // Funded: the mission is allowed and the 20 is taken.
    const funded = room([own("city", 3, "blue")]);
    funded.pieces = [{ id: "blue:7:aircraft", side: "blue", kind: "aircraft", domain: "air", x: 10, y: 10, path: [] }];
    funded.sides.blue.resources = { fuel: { held: 500, dry: false } };
    funded.sides.blue.fuel = 500;
    const flown = sendMission(funded, "blue", "blue:7:aircraft", "strike", { x: 12, y: 10 });
    must(flown && flown.ok, "a funded mission must fly: " + JSON.stringify(flown), fail);
    eq(meterOf(funded, "blue", "fuel").held, 500 - Number(fuel.airMission), "a mission must cost its configured oil", fail);
  }

  // ---- 5. cities stop producing income ----------------------------------------------------
  {
    // Four cities, no production beyond the 200 minimum, an empty reserve. Out = 4*50+200 = 400,
    // available = 0 + 200, deficit 200: lost = floor(200 * 4 / 400) = 2 cities (7668).
    const match = room([city(3, "blue"), city(4, "blue"), city(5, "blue"), city(6, "blue")]);
    match.round = 25; // a payday (payEvery)
    match.sides.blue.cash = 1000;
    match.sides.red.cash = 1000;
    match.sides.blue.resources = { fuel: { held: 0, dry: true } };
    match.sides.red.resources = { fuel: { held: 10000, dry: false } };
    const before = match.sides.blue.cash;
    const events = pay(match);
    const blue = events.find((event) => event.type === "income" && event.side === "blue");
    must(blue, "blue must still be paid a (reduced) income: " + JSON.stringify(events), fail);
    eq(blue.oilShort, true, "a short side's income event must carry oilShort", fail);
    eq(blue.cities, 2, "lost = floor(deficit * cities / lastOut): 4 - floor(200*4/400) = 2", fail);
    eq(match.sides.blue.cash - before, 2 * Number(cityIncome()), "a short side must be paid for the cities that still pay", fail);
    // The funded side in the same room is paid in full.
    const red = events.find((event) => event.type === "income" && event.side === "red");
    if (red) must(!red.oilShort, "a funded side must not be marked short", fail);
  }

  // ---- 5b. the reserve floor and the shortage round ---------------------------------------
  {
    // Funded round: reserve = available - city term - per-piece, floored at 40 (4770).
    const funded = room([city(3, "blue")]);
    funded.sides.blue.resources = { fuel: { held: 60, dry: false } };
    funded.sides.blue.fuel = 60;
    funded.round = 1;
    upkeepResources(funded);
    // available = 60 + 200 = 260; city term = 250; residual 10 -> floored to 40.
    eq(meterOf(funded, "blue", "fuel").held, 40, "a funded round must clamp the reserve up to the 40 floor", fail);
    // Short round: zero the reserve, force the spend above available (RE-E5 did this with 0x1456).
    const short = room([city(3, "blue"), city(4, "blue")]);
    short.sides.blue.resources = { fuel: { held: 0, dry: false } };
    short.sides.blue.fuel = 0;
    short.round = 1;
    upkeepResources(short);
    // available 200 < Out 300: the side could not pay the city term, so the reserve is 0, not 40.
    eq(meterOf(short, "blue", "fuel").held, 0, "a shortage round must leave the reserve at 0 (4864-4870)", fail);
    eq(meterOf(short, "blue", "fuel").dry, true, "a shortage round must flag the side dry", fail);
  }

  // ---- 6. ships are charged once per ordered piece (RE-E5, DOSBox 1986 Blue) ----------------
  {
    // The capture: one ordered submarine raised Out 1812 -> 1817 and cut the round's reserve
    // delta by exactly 5. PB-661: that 5 is the per-ordered-piece base, billed once for the round
    // however many cells the hull has in front of it - never per cell.
    eq(fuel.shipKinds, [], "the free-ship exemption must be empty (RE-E5 capture)", fail);
    const match = room([]);
    match.round = 1;
    match.sides.blue.resources = { fuel: { held: 500, dry: false } };
    match.sides.blue.fuel = 500;
    match.pieces = [{ id: "blue:9:submarine", side: "blue", kind: "submarine", domain: "sea", x: 2, y: 2,
      path: [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 2 }] }];
    const ordered = orderedPieces(match, "blue");
    eq(ordered.cost, Number(fuel.moveCostPerCell), "an ordered submarine bills the 5 moving-piece base", fail);
    const flow = oilFlow(match, "blue");
    eq(flow.orderOut, Number(fuel.moveCostPerCell), "the round frame bills the hull once", fail);
    upkeepResources(match);
    eq(meterOf(match, "blue", "fuel").held, 500 + flow.in - (flow.cityOut + flow.pieceOut + flow.flagOut + flow.orderOut),
      "the hull moves the reserve by one round bill, not per cell", fail);
  }

  // ---- 7. 1918 and 1942 carry the budget but never run short ------------------------------
  {
    for (const era of fuel.freeEras) {
      const match = room([own("city", 3, "blue")], era);
      match.sides.blue.resources = { fuel: { held: 0, dry: true } };
      match.sides.blue.fuel = 0;
      const readout = oilReadout(match, "blue");
      eq(readout.uses, false, `${era} must not use the reserve as a constraint`, fail);
      eq(readout.short, false, `${era} must never show the warning`, fail);
      match.round = 1;
      match.pieces = [{ id: "blue:2:tank", side: "blue", kind: "tank", domain: "land", x: 5, y: 5, path: [{ x: 6, y: 5 }] }];
      // PB-661 r2 (game's cut on frodo 14552): the rewrite pins the STOCK, not the BILL.
      // FUN_15f4_0d7e (4989-4993) adds every charge to DS:0x1452 (Out) before it reads 0x1446, so
      // 4699-4701 means "cannot run short", not "an order is free". Out keeps the ordered term.
      eq(oilFlow(match, "blue").orderOut, Number(fuel.moveCostByKind.tank),
        `${era} still bills an ordered piece: the rewrite pins the reserve, not Out`, fail);
      upkeepResources(match);
      eq(meterOf(match, "blue", "fuel").held, Number(fuel.reserveCap),
        `${era} must still pin the reserve to the cap after a round that carried an order`, fail);
      eq(meterOf(match, "blue", "fuel").dry, false, `${era} must never flag dry`, fail);
    }
    const modern = room([own("city", 3, "blue")], "1986");
    eq(oilReadout(modern, "blue").uses, true, "1986 must use the budget", fail);
  }

  // ---- 8. the opponent's readout rides the seat payload (p.27 Alternate Function) ----------
  {
    // PB-659: the opening frame now carries blue's 6 region flags (120), so a one-well side would
    // read In 200 < Out 320 and flash a warning it does not have on the real board (2200 vs 1870).
    // Two wells keep this arm about the payload, not about a synthetic deficit.
    const match = room([field(1, "blue"), field(4, "blue"), own("city", 2, "red"), own("city", 3, "red")]);
    match.sides.blue.resources = { fuel: { held: 700, dry: false } };
    match.sides.red.resources = { fuel: { held: 1000, dry: false } };
    match.sides.blue.fuel = 700;
    match.sides.red.fuel = 1000;
    const view = forSeat(match, "blue");
    const seat = view.seat || view;
    must(seat.oil && seat.oil.side === "blue", "the seat must carry its own oil row: " + JSON.stringify(seat.oil), fail);
    must(seat.foeOil && seat.foeOil.side === "red", "the seat must carry the opponent's oil row (p.27)", fail);
    eq(seat.foeOil.held, 1000, "the opponent's reserve must be their own number", fail);
    // PB-659: the opening frame adds that seat's own flags on top of the city term, so the real
    // 1986 board's two red cities read 300 + 6 x 20 = 420, not 300.
    eq(seat.foeOil.out, 2 * Number(fuel.outPerCity) + Number(fuel.outBase) + 20 * Number(flags["1986"][1]),
      "the opponent's Out must be counted from their cities and their own flags", fail);
    // The page draws both rows, and the warning is the server's flag, not a page-side guess.
    const ownText = oilText(seat.oil, false);
    const foeText = oilText(seat.foeOil, true);
    must(/oil in /.test(ownText) && /out /.test(ownText) && /reserve /.test(ownText), "the chip must print In/Out/reserve: " + ownText, fail);
    must(/^foe oil in /.test(foeText), "the alternate row must be labelled as the opponent's: " + foeText, fail);
    must(purseText(seat, true).includes(foeText), "the Alternate Function must swap the chip to the foe's row", fail);
    eq(oilWarning(seat.oil), "", "a funded side must not raise the red warning", fail);
    eq(oilWarning({ short: true }), OIL_WARNING, "a short side must raise the red warning", fail);
    const drySeat = { ...seat, oil: { ...seat.oil, short: true } };
    must(purseText(drySeat).includes("OIL SHORT"), "a short budget must print OIL SHORT in the chip", fail);
  }

  // ---- hand-worked 1986 Blue opening, BOTH frames (7696 item 5; PB-659) ---------------------
  // The real board, not a synthetic one: every term written out against RE-E5's panel
  // (docs/re/ECONOMY_RE.md §1.1-1.2, §3) and PB-659's five-era census. Round 0 is
  // FUN_15f4_0e7a: 31 x 50 + 200 + 6 x 20 = 1870. Round 1+ is FUN_15f4_0664: 31 x 50 + 200 +
  // 2 x 31 = 1812 (176 is the PORT's own round-frame value; the original's at r1 is also 1812
  // because its flags bill red, not blue).
  {
    const { matchSites } = await import("../../server/board.mjs");
    const { seedOwners } = await import("../../server/economy.mjs");
    const opening = warMatch("1986", matchSites("1986"));
    seedOwners(opening);
    const flow = oilFlow(opening, "blue");
    const fields = opening.sites.filter((site) => site && site.owner === "blue" && Number(site.type) === 5).length;
    const type4 = opening.sites.filter((site) => site && site.owner === "blue" && Number(site.type) === 4).length;
    const caps = opening.sites.filter((site) => site && site.owner === "blue" && (Number(site.type) === 1 || Number(site.type) === 2)).length;
    const pieces = opening.pieces.filter((piece) => piece && piece.side === "blue").length;
    // PB-792: the layout files place aircraft too (6 for 1986 Blue); the measured 1812 bills the 31
    // ARMY pieces only, so the term to compare is `flow.charged`, not the raw piece count.
    const army = opening.pieces.filter((piece) => piece && piece.side === "blue"
      && String(piece.kind) !== "aircraft").length;
    // In = 200 x type-5 fields. DOSBox: 2200 (11 fields).
    eq(fields, 11, "1986 Blue owns 11 type-5 oil fields (RE-E5 panel In = 2200)", fail);
    eq(flow.in, fields * Number(fuel.inPerWell), "In must be the field count times the yield", fail);
    eq(flow.in, 2200, "1986 Blue opening In is the measured 2200", fail);
    // Out = 50 x paying cities + 200 + 2 x pieces. DOSBox steady state: 1812 at 31 cities,
    // 31 pieces: 31 x 50 + 200 + 2 x 31. PB-633 makes the remake's roster the original's 31, so
    // the port now lands on the measured 1812 instead of the old 2-piece 1754.
    const paying = type4 + Math.max(0, caps - 1);
    eq(paying, 31, "1986 Blue pays 31 cities (RE-E5 paid 1812 = 31 x 50 + 200 + 62)", fail);
    eq(flow.cities, paying, "the flow's city count must be the PB-150 paying count", fail);
    eq(flow.cityOut, paying * Number(fuel.outPerCity) + Number(fuel.outBase), "city term: 50 x paying + 200", fail);
    eq(flow.pieces, pieces, "the flow must count the side's pieces", fail);
    eq([flow.air, flow.charged, army], [pieces - army, army, 31], "aircraft are counted, not billed", fail);
    eq(flow.roundFrame, false, "a freshly opened room is the opening frame", fail);
    eq(flow.out, flow.cityOut + 20 * Number(flags["1986"][0]),
      "opening-frame Out = city term + 20 x own flags (no per-piece)", fail);
    eq([flow.in, flow.cityOut, army, flow.out], [2200, 1750, 31, 1870],
      "the hand-worked 1986 Blue opening frame (In, city term, pieces, Out)", fail);
    // The same real board one round later: the per-piece term returns and blue's flag term leaves.
    opening.round = 1;
    const rolled = oilFlow(opening, "blue");
    eq(rolled.out, rolled.cityOut + army * Number(fuel.perPiece),
      "round-frame Out = city term + 2 per army piece, flags bill red", fail);
    eq(rolled.out, 1812, "1986 Blue's round-frame Out is the measured 1812", fail);
  }

  console.log("t033_oil ok: rates, In/Out, stall, air, income, ships, eras, foe readout, opening");
}
