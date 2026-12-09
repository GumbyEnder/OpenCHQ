// pb670_meter — every piece has its own meter, filled additively once a round and spent on terrain.
//
// THE RULE (PM 14574 + 14579; frodo 14573 / pb670-re/evidence.md):
//   The bill (FUN_15f4_0664, 4797-4814) fills an ordered piece's 0x6FE meter by its kind allowance
//   (0x19a6: 0,12,24,0,0,36,36,40,40,40), ADDITIVE up to 0x50 = 80, and only while the meter is
//   below 80. The charge is 5 (15f4:4798) then, for kinds < 5 only, the allowance (4803); "returns
//   1" means the reserve is 0 when that second call arrives, which sets bit 0 of 0xCae and skips
//   the fill. A reserve of 1..n-1 pays what it has and the fill still lands in full. Kinds 5-9 never
//   flag. An unordered piece resets for free: 0 for kind < 5, the allowance for kind >= 5.
//   A step costs DS:0x1976[terrain of the cell stood on] (20/30/40/20/60/50/50), is taken only while
//   cost <= meter, debits the same amount (15f4:4517-4529), and a land kind takes at most one step
//   per pass (the kind < 5 arm at 4581). A port round is one original pass (PB-673, MOVEMENT.md).
//
// WHAT THIS NODE GRADES (each failure names its token):
//   PB670-meter      each piece carries its own meter; one piece's fill does not move another's
//   PB670-fill       meter = min(80, meter + allowance), not assignment (evidence.md:33-51)
//   PB670-dry        the reserve is 0 at the allowance charge -> bit 0, no fill; a partly paid
//                    charge fills in full; kinds 5-9 never flag
//   PB670-reset      an unordered piece resets free (0 land, allowance sea)
//   PB670-step       cost is the terrain under the piece; step only while cost <= meter; the debit
//                    is exact (movement never charges a step it cannot pay, but the exchange bill is
//                    unfloored on the attacker and can drive the store negative, PM 14598)
//   PB670-landcap    a land kind takes exactly one step per round even with a full meter
//   PB670-pacing     plain-terrain cells/pass by kind matches measured.cellsPerRoundByKind /
//                    passes per round (infantry ~0.45-0.6, tank ~1); prints before/after
//   PB670-bit0       bit 0 suppresses the unowned-site top-up and the own-site +10 strength repair
//
// Mutants that must red this file: web/test/mutants/pb670_meter_mutants.py
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  upkeepResources,
  meterOf,
  resourceSpec,
  pieceMeterOf,
  pieceMeterCap,
  orderedPieceCostFor,
  settleMetersOnly,
} from "../../server/resources.mjs";
import { advance, repairStep, terrainNameAt } from "../../server/move.mjs";
import { combatRules, kindAllowance, kindCodeOf, stepCostFor } from "../../server/rules.mjs";
import { resolve, takeMoveDebtPoints } from "../../server/combat.mjs";
import { CELL_W, CELL_H } from "../../server/board.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb670_meter";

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

// Find a horizontal run of `length` cells of one terrain name, so a walk never leaves the class
// whose cost the arm is about.
function findRun(terrain, length = 11) {
  for (let y = 0; y < CELL_H; y += 1) {
    let run = 0;
    for (let x = 0; x < CELL_W; x += 1) {
      if (terrainNameAt(x, y) === terrain) {
        run += 1;
        if (run >= length) return { x: x - length + 1, y };
      } else {
        run = 0;
      }
    }
  }
  return null;
}

function findOne(terrain) {
  for (let y = 0; y < CELL_H; y += 1) {
    for (let x = 0; x < CELL_W; x += 1) {
      if (terrainNameAt(x, y) === terrain) return { x, y };
    }
  }
  return null;
}

const here = path.dirname(fileURLToPath(import.meta.url));

export async function run() {
  const fuel = resourceSpec("fuel");
  const cap = pieceMeterCap();
  const infantryAllow = kindAllowance(1);
  const tankAllow = kindAllowance(2);
  eq(cap, 80, "PB670-fill: the meter cap is 0x50 = 80 (config resources.fuel.meterCap)");
  eq([infantryAllow, tankAllow], [12, 24],
    "PB670-fill: allowances are DS:0x19a6 kind 1 = 12, kind 2 = 24");

  // ---- PB670-fill: additive to the cap, never an assignment -----------------------------------
  {
    const match = room();
    reserve(match, "blue", 3000);
    const p = piece("b1", "blue", "infantry", "land", 10, 10, 1);
    p.meter = 75;
    match.pieces = [p];
    upkeepResources(match);
    eq(p.meter, 80, "PB670-fill: 75 + 12 caps at 80, it does not become 87");
    p.meter = 0;
    upkeepResources(match);
    eq(p.meter, 12, "PB670-fill: a 0 meter gains one allowance, not a reset to 80");
  }

  // ---- PB670-meter: every piece has its own bank ---------------------------------------------
  {
    const match = room();
    reserve(match, "blue", 3000);
    const a = piece("b1", "blue", "infantry", "land", 10, 10, 1);
    const b = piece("b2", "blue", "infantry", "land", 20, 20, 1);
    a.meter = 10;
    b.meter = 70;
    match.pieces = [a, b];
    upkeepResources(match);
    eq(a.meter, 22, "PB670-meter: the first piece gains exactly its own allowance");
    eq(b.meter, 80, "PB670-meter: the second piece's meter is its own, capped at 80");
    must(Object.hasOwn(a, "meter") && Object.hasOwn(b, "meter"),
      "PB670-meter: the meter lives on the piece");
    eq(orderedPieceCostFor(match, a), 5 + infantryAllow,
      "PB670-meter: an ordered land piece is billed 5 + allowance");
  }

  // ---- PB670-dry: bit 0 is "reserve is 0 when the allowance charge arrives" --------------------
  {
    // available = held + In(200 min well) . standing = 200 city base + 2 per piece.
    const match = room();
    reserve(match, "blue", 7); // 200 In + 7 held - 200 city - 2 piece - 5 base = 0
    const p = piece("b1", "blue", "infantry", "land", 10, 10, 1);
    match.pieces = [p];
    upkeepResources(match);
    eq(p.meter, 0, "PB670-dry: a dry piece gets NO fill");
    eq(p.meterDry, true, "PB670-dry: the piece sets bit 0 (0xCae)");
  }
  {
    const match = room();
    reserve(match, "blue", 8); // one oil left after the 5: the allowance charge is partly paid
    const p = piece("b1", "blue", "infantry", "land", 10, 10, 1);
    match.pieces = [p];
    upkeepResources(match);
    eq(p.meter, 12, "PB670-dry: a partly paid allowance charge still fills IN FULL (14573)");
    eq(p.meterDry, false, "PB670-dry: a partly paid charge does not set bit 0");
  }
  {
    const match = room();
    reserve(match, "blue", 7);
    const p = piece("b1", "blue", "tank", "land", 10, 10, 1);
    p.transport = true; // kind 6: cargo, allowance 36
    match.pieces = [p];
    upkeepResources(match);
    eq(p.meter, kindAllowance(6), "PB670-dry: kinds 5-9 take the fill even with no oil");
    eq(p.meterDry, false, "PB670-dry: kinds 5-9 never flag");
    eq(orderedPieceCostFor(match, p), 5, "PB670-dry: cargo pays the 5 base, not 5 + allowance");
  }

  // ---- PB670-reset: unordered pieces reset for free -------------------------------------------
  {
    const match = room();
    reserve(match, "blue", 3000);
    const land = piece("b1", "blue", "infantry", "land", 10, 10, 0);
    const sea = piece("b2", "blue", "cruiser", "sea", 30, 30, 0);
    land.meter = 70;
    sea.meter = 5;
    match.pieces = [land, sea];
    upkeepResources(match);
    eq(land.meter, 0, "PB670-reset: an unordered land piece resets to 0");
    eq(sea.meter, kindAllowance(8), "PB670-reset: an unordered hull resets to its allowance");
    eq(sea.meterDry, false, "PB670-reset: the reset clears bit 0");
  }

  // ---- PB670-step: the terrain under the piece, and the debit ---------------------------------
  {
    const plain = findOne("plain");
    const mountain = findOne("mountain");
    const jungle = findOne("jungle");
    must(plain && mountain && jungle, "PB670-step: the board has no plain/mountain/jungle class");
    eq(stepCostFor(8), 20, "PB670-step: plain costs 20 (DS:0x1976)");
    eq(stepCostFor(9), 30, "PB670-step: forest costs 30");
    eq(stepCostFor(10), 40, "PB670-step: mountain costs 40");
    eq(stepCostFor(12), 60, "PB670-step: jungle costs 60");
    eq(stepCostFor(13), 50, "PB670-step: polar costs 50");
    eq(stepCostFor(14), 50, "PB670-step: wasteland costs 50");

    const match = room();
    match.pieces = [];
    const walker = (x, y, meter) => {
      const p = piece("b1", "blue", "tank", "land", x, y, 1);
      p.meter = meter;
      match.pieces = [p];
      advance(match);
      return p;
    };
    let p = walker(plain.x, plain.y, 20);
    eq([p.x, p.meter], [plain.x + 1, 0], "PB670-step: a plain step costs 20 and debits it");
    p = walker(plain.x, plain.y, 19);
    eq([p.x, p.meter], [plain.x, 19], "PB670-step: 19 cannot pay 20, so no step and no debit");
    p = walker(mountain.x, mountain.y, 39);
    eq(p.x, mountain.x, "PB670-step: 39 cannot pay a mountain step (40)");
    p = walker(mountain.x, mountain.y, 40);
    eq([p.x, p.meter], [mountain.x + 1, 0], "PB670-step: 40 pays a mountain step");
    p = walker(jungle.x, jungle.y, 59);
    eq(p.x, jungle.x, "PB670-step: 59 cannot pay a jungle step (60)");
    const infantry = piece("b1", "blue", "infantry", "land", mountain.x, mountain.y, 1);
    infantry.meter = infantryAllow; // one pass of fill: 12 cannot pay a 40 mountain step
    match.pieces = [infantry];
    advance(match);
    eq(infantry.x, mountain.x, "PB670-step: an infantry at one allowance (12) cannot pay a 40 mountain step");
  }

  // ---- PB670-landcap: one land step per pass --------------------------------------------------
  {
    const run = findRun("plain", 11);
    must(run, "PB670-landcap: no 11-cell plain run on the board");
    const match = room();
    const p = piece("b1", "blue", "tank", "land", run.x, run.y, 10);
    p.meter = 80;
    match.pieces = [p];
    const events = advance(match);
    const moves = events.filter((event) => event.type === "move");
    eq(moves.length, 1, "PB670-landcap: a tank moves ONE cell a round, however much meter it holds");
    eq(p.x, run.x + 1, "PB670-landcap: the one step is the next cell");
    eq(p.meter, 60, "PB670-landcap: the single step debited 20");
  }

  // ---- PB670-pacing: the measured table emerges (PM 14579 item 10) ----------------------------
  {
    const run = findRun("plain", 16);
    must(run, "PB670-pacing: no 16-cell plain run on the board");
    const measured = (JSON.parse(readFileSync(path.resolve(here, "..", "..", "..", "config", "game.json"), "utf8"))
      .measured || {}).cellsPerRoundByKind || {};
    const wantInf = Number(measured["1"].cellsPerPass["1"]);
    const wantTank = Number(measured["2"].cellsPerPass["1"]);
    eq([wantInf, wantTank], [0.45, 1], "PB670-pacing: config measured.cellsPerRoundByKind per pass");

    const walk = (kind, domain) => {
      const match = room();
      reserve(match, "blue", 3000);
      const p = piece("b1", "blue", kind, domain, run.x, run.y, 15);
      match.pieces = [p];
      let cells = 0;
      const warmup = 2; // the meter starts empty and the bill lands at the end of the round
      const rounds = 12;
      for (let r = 0; r < warmup + rounds; r += 1) {
        match.round += 1;
        const before = p.x;
        advance(match);
        if (r >= warmup) cells += p.x - before;
        upkeepResources(match);
      }
      return cells / rounds;
    };
    const inf = walk("infantry", "land");
    const tank = walk("tank", "land");
    // BEFORE PB-670 the walker moved at cellsPerRound: infantry 1.0, tank 2.0 cells a round. AFTER
    // it moves at the meter's own rate; these are the numbers the room is asked to play-test.
    console.log("PB670 pacing: infantry " + inf.toFixed(2) + " cells/pass (before 1.00, measured "
      + wantInf + "); tank " + tank.toFixed(2) + " cells/pass (before 2.00, measured " + wantTank + ")");
    must(inf > 0.4 && inf < 0.7, "PB670-pacing: infantry cells/pass is not in the measured 0.45-0.6 band: " + inf);
    must(tank > 0.9 && tank < 1.1, "PB670-pacing: tank cells/pass is not the measured 1.0: " + tank);
  }

  // ---- PB670-bit0: the unowned-site top-up and the own-site repair both gate on bit 0 ---------
  {
    const plain = findOne("plain");
    const match = room();
    // An unowned city one cell east of the piece: landing on it clamps the meter to 20 and, with
    // bit 0 clear, sets it to 20 (byte[0x197a]). With bit 0 set the piece keeps only <= 20.
    match.sites = [{ id: "s1", x: plain.x + 1, y: plain.y, owner: null, kind: "city", name: "Test" }];
    const wet = piece("b1", "blue", "tank", "land", plain.x, plain.y, 1);
    wet.meter = 60;
    match.pieces = [wet];
    advance(match);
    eq([wet.x, wet.meter], [plain.x + 1, 20],
      "PB670-bit0: an unowned-site capture clamps to 20 and tops up to 20 when bit 0 is clear");

    const dry = piece("b2", "blue", "tank", "land", plain.x, plain.y, 1);
    dry.meter = 20; // exactly one plain step, so the suppressed top-up is visible
    dry.meterDry = true;
    match.pieces = [dry];
    advance(match);
    eq(dry.meter, 0, "PB670-bit0: bit 0 suppresses the top-up (the step leaves 0, not 20)");

    // Own-site strength repair: +10 a call on a friendly city, and NONE while bit 0 is set.
    const rate = Number(combatRules().repairPerRound) || 0;
    const city = room();
    city.sites = [{ id: "s2", x: plain.x, y: plain.y, owner: "blue", kind: "city", name: "Home" }];
    const wounded = piece("b3", "blue", "infantry", "land", plain.x, plain.y, 0);
    wounded.strength = 50;
    wounded.meterDry = false;
    city.pieces = [wounded];
    const healed = repairStep(city);
    eq(wounded.strength, Math.min(Number(combatRules().maxStrength), 50 + rate),
      "PB670-bit0: a friendly city repairs a piece that is not dry");
    must(healed.some((event) => event.type === "repair_tick"), "PB670-bit0: the repair event is missing");

    wounded.strength = 50;
    wounded.meterDry = true;
    const denied = repairStep(city);
    eq(wounded.strength, 50, "PB670-bit0: bit 0 suppresses the own-site repair (FUN_1c0d_0656 9284)");
    must(!denied.some((event) => event.type === "repair_tick"), "PB670-bit0: a dry piece still reported a repair");
  }


  // ---- PB670-peace: a cold-war room fills but charges nothing (PM 14589 item 2) --------------
  {
    const match = room();
    reserve(match, "blue", 3000);
    match.peace = { active: true };
    const plain = findOne("plain");
    const p = piece("b1", "blue", "infantry", "land", plain.x, plain.y, 1);
    p.meter = 20;
    match.pieces = [p];
    settleMetersOnly(match);
    eq(p.meter, 20 + infantryAllow, "PB670-peace: peace still fills the piece's meter");
    eq(meterOf(match, "blue", "fuel").held, 3000, "PB670-peace: peace charges nothing (wallet unchanged)");
    const before = meterOf(match, "blue", "fuel").held;
    advance(match);
    eq(p.x, plain.x + 1, "PB670-peace: an ordered infantry steps in the cold war");
    eq(meterOf(match, "blue", "fuel").held, before, "PB670-peace: the step does not touch the wallet");
  }

  // ---- PB670-dugin: kind 3 is a dig-in state; an ORDER reads it as kind 1 (15f4:4523-4525) --
  {
    const plain = findOne("plain");
    const match = room();
    const p = piece("b1", "blue", "infantry", "land", plain.x, plain.y, 1);
    p.entrenched = true;
    p.meter = 20;
    match.pieces = [p];
    advance(match);
    eq(p.x, plain.x + 1, "PB670-dugin: an ordered dug-in infantry reads kind 1 and steps");
    eq(p.meter, 0, "PB670-dugin: the step costs 20 from its meter");
  }


  // ---- PB670-bill: the exchange bill lands in the SAME points, with no second conversion ------
  // frodo 14592: three SEPARATE rows, because "the meter never goes negative" is not one rule.
  {
    // (a) movement: a step is taken only when its cost <= the meter. 19 cannot pay 20, and a
    // piece that starts at 0 stays at 0 through a round rather than going negative.
    const plain = findOne("plain");
    const match = room();
    const stuck = piece("b1", "blue", "tank", "land", plain.x, plain.y, 1);
    stuck.meter = 19;
    match.pieces = [stuck];
    advance(match);
    eq([stuck.x, stuck.meter], [plain.x, 19],
      "PB670-bill: 19 cannot pay a 20 step, and movement never drives the meter negative");
    stuck.meter = 0;
    advance(match);
    eq(stuck.meter, 0, "PB670-bill: a zero meter stays 0 after a pass (no negative from movement)");

    // (b) the bill is already in 0x6FE points: 26 raw enters a cap-80 meter as 26, not 26/6.
    const billedPiece = piece("b2", "blue", "tank", "land", plain.x, plain.y, 1);
    billedPiece.moveDebt = 26;
    billedPiece.moveDebtRound = 4;
    eq(takeMoveDebtPoints(billedPiece, 5), 26, "PB670-bill: 26 raw points come back as 26, not 26/6");
    eq(billedPiece.moveDebt, 0, "PB670-bill: the debt is spent once and cleared");

    // (c) TARGET store: this is frodo's 14584 row, from the exe's OWN third-argument floor at
    // FUN_194c_03ba 7197-7202 (decompiled.c 7198-7199, written for kind < 5 at 7201): the target's
    // accumulated bill stops at -25, so a land target's total is its allowance + 25 (kind 1: 12 + 25
    // = 37) however many shots land. Name it for what it is - an ACCUMULATED-BILL CAP on the target
    // side that bounds ONE round's backlog before the next pass spends and refills the meter. It is
    // not an attacker floor and it does not floor the meter (PM 14603 (1); the attacker's own drain
    // is unfloored and is graded in (d)).
    const duel = {
      round: 3,
      pieces: [
        piece("blue:a", "blue", "tank", "land", plain.x - 1, plain.y, 1),
        piece("blue:b", "blue", "tank", "land", plain.x + 1, plain.y, 1),
        piece("red:wall", "red", "infantry", "land", plain.x, plain.y, 1),
      ],
    };
    duel.pieces.forEach((p) => { p.meter = 0; });
    resolve(duel);
    eq(duel.pieces[2].moveDebt, 37,
      "PB670-bill: the TARGET store caps at 12 + 25 = 37 (the exe's -25 floor)");
    eq(duel.pieces[0].moveDebt, 21, "PB670-bill: the ATTACKER pays its own shot plus the target's");

    // (d) ATTACKER: no floor in the exe (:7099 / :7101, PM 14598 (1)). A bill larger than the meter
    // drives the store NEGATIVE: 5 - 13 = -8, the piece takes no step, and only the ADDITIVE fill
    // can bring it back above the 20-point step price.
    const plainHere = findOne("plain");
    const attacker = piece("b3", "blue", "tank", "land", plainHere.x, plainHere.y, 1);
    attacker.meter = 5;
    attacker.moveDebt = 13;
    attacker.moveDebtRound = 4;
    const attackRoom = { ...room(), round: 5, pieces: [attacker] };
    reserve(attackRoom, "blue", 3000);
    advance(attackRoom);
    eq([attacker.x, attacker.meter], [plainHere.x, -8],
      "PB670-bill: the 13-point attacker bill takes a 5 meter to -8 and the piece does not step");
    advance({ ...attackRoom, round: 6 });
    eq([attacker.x, attacker.meter], [plainHere.x, -8],
      "PB670-bill: a negative meter is not a step either - the piece stands through the pass");
    settleMetersOnly({ ...attackRoom, round: 7 });
    eq(attacker.meter, 16,
      "PB670-bill: one fill of 24 leaves the attacker at -8 + 24 = 16, still short of the step");
    settleMetersOnly({ ...attackRoom, round: 8 });
    eq(attacker.meter, 40, "PB670-bill: the second fill brings the store back to 40");
    advance({ ...attackRoom, round: 9 });
    eq([attacker.x, attacker.meter], [plainHere.x + 1, 20],
      "PB670-bill: with the meter back above the price the piece steps, 40 - 20 = 20");
  }

  console.log("pb670_meter ok: per-piece meters, additive fill to 80, bit 0, terrain step costs, measured pacing");
}
