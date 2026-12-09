// pb661_order_bill — the round's oil bill charges an ORDER, not a cell (PB-661).
//
// THE RULE (PM 14396 s2 + 14405 s3, from frodo 14399's static read of the 1986 build):
//   FUN_15f4_0664 walks the units with flag 0x40 set (dest != pos, set at 15f4:4522) and, for each
//   one, charges 5 (15f4:4798) then the piece's own allowance 0x19a6[type] (15f4:4803). It is ONE
//   charge per ordered piece per round. The movement path never reads the reserve (14399 (2)):
//   nothing in the walk debits oil, and the 2-per-unit term at 15f4:4850 is a different line.
//
// WHAT THE PORT DID WRONG: the same 5 + allowance sum, charged per CELL entered inside
// move.advance(). Right price, wrong frequency - a tank crossing three cells paid 87 where the
// original pays 29, and a piece that could not step paid nothing at all.
//
// WHAT THIS NODE GRADES (each failure names its token):
//   PB661-price      the ordered-piece price is 5 + the kind's allowance (17 infantry, 29 tank, 5
//                    ship) in EVERY era: a free era rewrites the STOCK, not the bill;
//   PB661-free-era   1942 bills its ordered pieces - 5 + rate per piece per round, identical for a
//                    1-cell and a 3-cell path, 0 at r0 - while the settlement still pins the
//                    reserve to the cap (PB-661 r2, game's cut on frodo 14552);
//   PB661-frequency  one bill per ordered piece per round: a three-cell path bills once, two
//                    ordered pieces bill twice, an arrived piece bills nothing;
//   PB661-opening    the opening frame (round 0) carries no ordered term, so PB-659's r0 pins hold;
//   PB661-advance    advance() debits NOTHING from the reserve: the oil reading is byte-identical
//                    after a real walk (PB-670 moved the walk's own debit onto the piece's 0x6FE
//                    meter, which is not the reserve);
//   PB661-pinned     an order that cannot execute this round (a pinned piece) still bills - the
//                    charge is for the order, not for the step;
//   PB661-settle     the settlement takes the term once: held + In - Out, no second writer;
//   PB661-rotation   PB-653's rotation is gone from soak-policy.mjs, as ruled.
//
// PB-670 removed the LABEL that used to sit here: the port's side-level `movementBlocked` stop is
// retired, and a piece now walks on its own meter (see pb670_meter.mjs for that half).
//
// Mutants that must red this file: web/test/mutants/pb661_order_bill_mutants.py
//   M-1-bills-every-cell          orderOut multiplied by the path length -> PB661-frequency
//   M-2-opening-frame-bills       the round-frame gate dropped -> PB661-opening
//   M-3-per-piece-rate            the 2/unit standing rate used as the ordered price -> PB661-price
//   M-4-free-era-zeroes-price     the 1918/1942 test put back on the price -> PB661-free-era
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  meterOf,
  oilFlow,
  orderedPieceCost,
  orderedPieces,
  resourceSpec,
  upkeepResources,
} from "../../server/resources.mjs";
import { advance } from "../../server/move.mjs";
import { logLines } from "../../server/log.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb661_order_bill";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function must(cond, label) {
  if (!cond) fail(label);
}

// A 1986 room with no sites and no pieces: the bill is what this node puts in it.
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
  return { id, side, kind, domain, x, y, path: cells };
}

const here = path.dirname(fileURLToPath(import.meta.url));

export async function run() {
  const fuel = resourceSpec("fuel");
  const infantry = Number(fuel.moveCostByKind.infantry);
  const tank = Number(fuel.moveCostByKind.tank);
  const ship = Number(fuel.moveCostPerCell);

  // ---- PB661-price: 5 + the piece's own allowance, in every era --------------------------------
  eq(infantry, 5 + 12, "PB661-price: infantry 5 + allowance 12 (15f4:4798/4803)");
  eq(tank, 5 + 24, "PB661-price: tank 5 + allowance 24 (15f4:4798/4803)");
  eq(ship, 5, "PB661-price: a ship has no allowance, so the 5 base (kinds 7-9 >= 5 in 0x19a6)");
  {
    const match = room();
    eq(orderedPieceCost(match, "infantry"), infantry, "PB661-price: the callable price is the config's");
    // The bill itself must use that price - not a copied 5, not the 2-per-unit standing line.
    match.pieces = [piece("b1", "blue", "infantry", "land", 10, 10, 2), piece("b2", "blue", "tank", "land", 20, 20, 2)];
    eq(orderedPieces(match, "blue").cost, infantry + tank,
      "PB661-price: the round's ordered bill is 5 + allowance per piece, never the 2/unit rate");
  }

  // ---- PB661-frequency: once per ordered piece per round ---------------------------------------
  {
    const match = room();
    match.pieces = [piece("b1", "blue", "infantry", "land", 10, 10, 1)];
    eq(orderedPieces(match, "blue"), { count: 1, cost: infantry }, "PB661-frequency: one ordered piece");
    eq(oilFlow(match, "blue").orderOut, infantry, "PB661-frequency: a one-cell path bills one piece");

    match.pieces[0] = piece("b1", "blue", "infantry", "land", 10, 10, 3);
    eq(oilFlow(match, "blue").orderOut, infantry,
      "PB661-frequency: a three-cell path still bills one ordered piece, not three cells");

    match.pieces.push(piece("b2", "blue", "tank", "land", 20, 20, 2));
    eq(oilFlow(match, "blue").orderOut, infantry + tank,
      "PB661-frequency: two ordered pieces of different kinds bill their own prices");

    match.pieces.push(piece("b3", "blue", "tank", "land", 24, 24, 0));
    eq(oilFlow(match, "blue").orderOut, infantry + tank,
      "PB661-frequency: an arrived piece (no path) is not an order");

    match.pieces.push(piece("r1", "red", "tank", "land", 30, 30, 2));
    eq(oilFlow(match, "blue").orderOut, infantry + tank,
      "PB661-frequency: the other seat's orders never bill this seat");
  }

  // ---- PB661-opening: the opening frame carries no ordered term --------------------------------
  {
    const match = room();
    match.round = 0;
    match.pieces = [piece("b1", "blue", "infantry", "land", 10, 10, 3)];
    eq(oilFlow(match, "blue").orderOut, 0, "PB661-opening: round 0 bills no order");
    eq(oilFlow(match, "blue").out, oilFlow(match, "blue").cityOut + oilFlow(match, "blue").flagOut,
      "PB661-opening: the opening Out is cities + own flags, as PB-659 pinned it");
    match.round = 1;
    eq(oilFlow(match, "blue").orderOut, infantry, "PB661-opening: the same order bills from round 1");
  }

  // ---- PB661-free-era: 1942 pins the stock, not the bill (PB-661 r2, room 14552) ---------------
  // Accepted criterion: on 1942 Blue, one ordered land piece bills 5 + rate every round, the same
  // for a 1-cell and a 3-cell path, and 0 at r0. FUN_15f4_0d7e (4989-4993) adds every charge to
  // DS:0x1452 (Out) BEFORE it reads the reserve, so the 4699-4701 rewrite only means the round
  // cannot run short - the bill still lands. Graded on the flow, not on the page: the era<2 monitor
  // (30855-30861) draws no In/Out columns, so the port's free-era readout is our own choice.
  {
    const free = room("1942");
    free.sides.blue.resources = { fuel: { held: 0, dry: true } };
    free.sides.blue.fuel = 0;
    free.pieces = [piece("b1", "blue", "infantry", "land", 10, 10, 1)];
    const one = oilFlow(free, "blue");
    eq(one.orderOut, infantry, "PB661-free-era: 1942 bills an ordered infantry 17 once per round");
    eq(one.out, one.cityOut + one.pieceOut + one.flagOut + one.orderOut,
      "PB661-free-era: the free-era Out carries the ordered term");
    free.pieces[0] = piece("b1", "blue", "infantry", "land", 10, 10, 3);
    const many = oilFlow(free, "blue");
    eq(many.orderOut, infantry, "PB661-free-era: a three-cell order bills what a one-cell order bills");
    eq(many.out, one.out, "PB661-free-era: Out in a free era does not depend on the path length");
    free.pieces.push(piece("b2", "blue", "tank", "land", 20, 20, 2));
    eq(oilFlow(free, "blue").orderOut, infantry + tank,
      "PB661-free-era: each ordered kind bills its own 5 + rate in 1942 too (tank 29)");
    free.pieces = [piece("b1", "blue", "infantry", "land", 10, 10, 3)];
    free.round = 0;
    eq(oilFlow(free, "blue").orderOut, 0, "PB661-free-era: round 0 bills no order in a free era either");
    free.round = 1;
    upkeepResources(free);
    eq(meterOf(free, "blue", "fuel").held, Number(fuel.reserveCap),
      "PB661-free-era: the settlement still pins the 1942 reserve to the cap");
    eq(meterOf(free, "blue", "fuel").dry, false, "PB661-free-era: a free era never flags the side dry");
  }

  // ---- PB661-advance: the walk debits nothing -------------------------------------------------
  {
    const match = room();
    match.sides.blue.resources = { fuel: { held: 1000, dry: false } };
    match.sides.blue.fuel = 1000;
    match.pieces = [piece("b1", "blue", "tank", "land", 10, 10, 3)];
    // PB-670: the walk is paced by the tank's own 0x6FE meter, so this fixture has to hand it one.
    // Seed it THROUGH the real bill rather than by hand: three ordered rounds fill it 24 -> 48 -> 72
    // (DS:0x19a6 kind 2 = 24, additive to 0x50, 15f4:4781-4818), and 72 covers the polar step
    // (DS:0x1976 = 50) this fixture's ground charges. The arm grades that the WALK debits no OIL;
    // the meter's own cadence is web/test/nodes/pb670_meter.mjs.
    for (let r = 1; r <= 3; r += 1) {
      match.round = r;
      upkeepResources(match);
    }
    must(Number(match.pieces[0].meter) >= 50,
      "PB661-advance: the bill did not fill the tank past the polar step: " + match.pieces[0].meter);
    const before = meterOf(match, "blue", "fuel").held;
    const events = advance(match);
    const moves = events.filter((event) => event.type === "move");
    must(moves.length > 0, "PB661-advance: the tank did not walk at all: " + JSON.stringify(events));
    must(match.pieces[0].x > 10, "PB661-advance: the tank did not step");
    eq(meterOf(match, "blue", "fuel").held, before,
      "PB661-advance: advance() debited the reserve; the walk must not touch the meter");
  }

  // ---- PB661-pinned: the bill is for the order, not for the step ------------------------------
  {
    const match = room();
    match.sides.blue.resources = { fuel: { held: 1000, dry: false } };
    match.sides.blue.fuel = 1000;
    const held = piece("b1", "blue", "tank", "land", 10, 10, 2);
    // PB-380: the pin FLAG no longer stops a walk (the exe's move loop has no pin test; the pin is
    // the 0x6FE store). What stops a step is the meter: a tank on plain (price 20) with 0 points
    // stands, and that is the shape this arm needs.
    held.meter = 0;
    match.pieces = [held];
    advance(match);
    eq(match.pieces[0].x, 10, "PB661-pinned: a piece with no meter moved, so the arm proves nothing");
    eq(oilFlow(match, "blue").orderOut, tank,
      "PB661-pinned: an order that could not execute this round still bills");
  }

  // ---- PB661-settle: one writer, one charge ---------------------------------------------------
  {
    const match = room();
    match.sides.blue.resources = { fuel: { held: 1000, dry: false } };
    match.sides.blue.fuel = 1000;
    match.pieces = [piece("b1", "blue", "infantry", "land", 10, 10, 3), piece("b2", "blue", "tank", "land", 20, 20, 1)];
    const flow = oilFlow(match, "blue");
    eq(flow.out, flow.cityOut + flow.pieceOut + flow.flagOut + flow.orderOut,
      "PB661-settle: Out is the four terms, once each");
    upkeepResources(match);
    eq(meterOf(match, "blue", "fuel").held, 1000 + flow.in - flow.out,
      "PB661-settle: the settlement takes the ordered term exactly once");
  }

  // ---- PB661-rotation: PB-653's rotation is gone ----------------------------------------------
  {
    const policyPath = path.resolve(here, "..", "..", "..", "tests", "e2e", "soak-policy.mjs");
    const text = readFileSync(policyPath, "utf8");
    must(!/export function needsRotation/.test(text),
      "PB661-rotation: soak-policy.mjs still exports needsRotation");
    must(!/export function rotateList/.test(text),
      "PB661-rotation: soak-policy.mjs still exports rotateList");
    must(/queueRank\(f, affordable/.test(text),
      "PB661-rotation: the reserve walker no longer takes the queue's pick");
  }

  // ---- PB661-copy: the dry-stop line names the side, not a unit --------------------------------
  // The port's stop is side-level (one meter per side), so the Log sentence must not say "that
  // unit stopped" - that copy belonged to the per-piece meter the port does not have yet.
  {
    const match = room();
    const lines = logLines(match, "blue", [{ type: "oil_hold", side: "blue", kind: "fuel", round: 1 }], 1);
    const text = lines.map((line) => String(line && line.text)).join(" | ");
    must(/ordered units stop/.test(text), "PB661-copy: the dry-stop line must name the side's units: " + text);
    must(!/that unit stopped/.test(text), "PB661-copy: the old per-unit sentence survived: " + text);
  }

  console.log("pb661_order_bill ok: 5 + allowance once per ordered piece per round, no per-cell debit, rotation gone");
}
