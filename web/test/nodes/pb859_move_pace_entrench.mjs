// pb859_move_pace_entrench — the two 1986 land rules that decide whether ground matters: terrain
// prices the step, and standing infantry digs in. PB-859 (PM 17495 §3), tests-only.
//
// VERIFY-FIRST — what the suite already pins, cited and NOT re-implemented here:
//   pb696_step_cost_row  the DS:0x1976 step-cost table itself, byte for byte, plus the painted-
//                        facility fold (terrainRowId) and the five stepCostFor readers.
//   pb670_meter          the meter's fill (additive, cap 80), the exact per-step debit, the one-
//                        land-step-per-pass cap, and per-kind pacing on PLAIN terrain only.
//   combat_rules (AC7)   the entrench happy path: idle infantry entrenches after entrenchRounds,
//                        being attacked does not clear it, the hit lands on the matrix kind-3
//                        column, and a move order clears the state.
//   combat_vs_doc (s4) / measured_combat   the kind-3 damage-matrix values (1->3 = 15, 2->3 = 20).
//   combat_depth         the seat view carries the entrenched/state flags at all.
//
// WHAT THIS NODE GRADES (each failure names its token) — the legs no file above covers:
//   PB859-terrain-pace   terrain speed differences as an OBSERVABLE: the same infantry, the same
//                        refill, the same 12 counted rounds on a plain / forest / mountain /
//                        jungle run walks strictly FEWER cells as the ground gets dearer, and the
//                        count on each run equals the meter recurrence this file computes from
//                        config (stepCostFor, kindAllowance, pieceMeterCap) — not from literals.
//                        Plus the AC(1) kind differential: over the SAME plain stretch a tank
//                        marches measurably further than infantry, each at its own allowance.
//                        pb670 prices a step; nobody graded that the price changes the march.
//   PB859-rate           the entrench RATE: stillRounds climbs one per tick while the piece stands
//                        on dig-in ground, the piece entrenches exactly at combatRules()'s
//                        entrenchRounds (read from config, never assumed 1), dugRound is stamped
//                        with the round, and the tick emits the entrench event with the note.
//   PB859-gate           the T-016 bit-0x20 terrain gate BEHAVIOR: infantry standing on a lake or
//                        polar cell never entrenches — stillRounds is held at 0 — while a plain
//                        control cell entrenches on the same ticks. t016 pins the LIST; this
//                        grades the reset the list drives.
//   PB859-reset          the counters reset: a piece with a path (moving) or a fight on its back
//                        holds stillRounds at 0; clear both and the climb resumes from 0.
//   PB859-wire           the wire exposure of the state: an entrenched piece rides forSeat with
//                        entrenched === true and state "digging"; after a move order it rides with
//                        entrenched === false, stillRounds back to 0, and a state that is no
//                        longer "digging". combat_depth pins the flags EXIST; this pins the words.
//   PB859-entrench-damage  the AC(3) comparison through real resolution: one identical attack on
//                        one identical plain cell, one defender dug in and one standing — the
//                        dug-in hit is strictly the smaller one and equals the matrix entrench
//                        column, the standing hit the infantry column, both read from config.
//
// The absolute entrench cell value stays with combat_rules AC7 / combat_vs_doc s4 (cited above);
// what this node adds is the comparison the manual sells and the lifecycle that produces it.
//
// Mutants that must red this file: tests/e2e/pb859_move_pace_entrench_mutants.mjs
import { warMatch } from "../wartime.mjs";
import { advance, issueOrder, terrainNameAt, ENTRENCH_NOTE } from "../../server/move.mjs";
import { tickEntrench, resolve } from "../../server/combat.mjs";
import { upkeepResources, pieceMeterCap } from "../../server/resources.mjs";
import { combatRules, kindAllowance, stepCostFor, kindCodeOf } from "../../server/rules.mjs";
import { CELL_W, CELL_H, TERRAIN } from "../../server/board.mjs";
import { forSeat } from "../../server/view.mjs";

export const name = "pb859_move_pace_entrench";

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

// Find a horizontal run of `length` cells of one terrain name (pb670's own scanner).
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

const terrainIdOf = (name) => TERRAIN.indexOf(name);

export async function run() {
  const cfg = combatRules();
  const cap = pieceMeterCap();
  must(Number.isFinite(cfg.entrenchRounds) && cfg.entrenchRounds >= 1,
    "PB859-rate: config.combat.entrenchRounds must be a finite >= 1, got " + cfg.entrenchRounds);
  must(kindCodeOf({ kind: "infantry", domain: "land" }) > 0,
    "PB859-terrain-pace: infantry must be a metered kind");

  // ---- PB859-terrain-pace: the march obeys the step price, terrain by terrain ----------------
  {
    // The recurrence the walker must implement (PB-670's own arithmetic, read from config):
    // a step happens only while the meter can pay the ground it stands on, debits exactly that
    // price, and the pass's fill is additive up to the cap by the kind's allowance. Land kinds
    // take one step a pass, so the walk below is one attempt per round, warmup 2 then 12 counted
    // rounds (pb670's loop).
    const expectedSteps = (terrainName, code, rounds = 12, warmup = 2) => {
      const cost = Math.max(1, stepCostFor(terrainIdOf(terrainName)));
      const fill = kindAllowance(code);
      let meter = 0;
      let steps = 0;
      for (let r = 0; r < warmup + rounds; r += 1) {
        if (meter >= cost) {
          meter -= cost;
          if (r >= warmup) steps += 1;
        }
        meter = Math.min(cap, meter + fill);
      }
      return steps;
    };
    const march = (terrainName, kind, runLen, pathLen) => {
      const runCells = findRun(terrainName, runLen);
      must(runCells, "PB859-terrain-pace: no " + runLen + "-cell " + terrainName + " run on the 1986 board");
      const match = room();
      reserve(match, "blue", 3000);
      const p = piece("b1", "blue", kind, "land", runCells.x, runCells.y, pathLen);
      match.pieces = [p];
      let cells = 0;
      for (let r = 0; r < 14; r += 1) {
        match.round += 1;
        const before = p.x;
        advance(match);
        if (r >= 2) cells += p.x - before;
        upkeepResources(match);
      }
      return cells;
    };

    const infCode = kindCodeOf({ kind: "infantry", domain: "land" });
    const tankCode = kindCodeOf({ kind: "tank", domain: "land" });
    must(infCode > 0 && tankCode > infCode,
      "PB859-terrain-pace: tank must be a metered kind dearer than infantry");

    const walked = {};
    for (const terrainName of ["plain", "forest", "mountain", "jungle"]) {
      const cells = march(terrainName, "infantry", 11, 10);
      eq(cells, expectedSteps(terrainName, infCode),
        "PB859-terrain-pace: the " + terrainName
        + " march does not match the config-driven meter recurrence");
      walked[terrainName] = cells;
    }
    // AC(1), the kind differential: over the SAME plain stretch, the tank's march is measurably
    // the longer one, and each kind's count is its own recurrence (tank fills at its own allowance).
    const plainRun = findRun("plain", 14);
    must(plainRun, "PB859-terrain-pace: no 14-cell plain run on the 1986 board");
    const infWalk = march("plain", "infantry", 14, 13);
    const tankWalk = march("plain", "tank", 14, 13);
    eq(infWalk, expectedSteps("plain", infCode),
      "PB859-terrain-pace: the plain infantry march does not match its recurrence");
    eq(tankWalk, expectedSteps("plain", tankCode),
      "PB859-terrain-pace: the plain tank march does not match its recurrence");
    must(tankWalk > infWalk, "PB859-terrain-pace: the tank does not advance measurably faster than the infantry on the same stretch ("
      + tankWalk + " vs " + infWalk + ")");
    // Strict ordering by the step price the config carries: dearer ground, shorter march.
    const price = (t) => stepCostFor(terrainIdOf(t));
    must(price("plain") < price("forest"), "PB859-terrain-pace: plain must price below forest");
    must(price("forest") < price("mountain"), "PB859-terrain-pace: forest must price below mountain");
    must(price("mountain") < price("jungle"), "PB859-terrain-pace: mountain must price below jungle");
    must(walked.plain > walked.forest, "PB859-terrain-pace: the plain march is not longer than the forest march ("
      + walked.plain + " vs " + walked.forest + ")");
    must(walked.forest > walked.mountain, "PB859-terrain-pace: the forest march is not shorter than the mountain march ("
      + walked.forest + " vs " + walked.mountain + ")");
    must(walked.mountain > walked.jungle, "PB859-terrain-pace: the mountain march is not shorter than the jungle march ("
      + walked.mountain + " vs " + walked.jungle + ")");
    console.log("PB859-terrain-pace: 12-round marches plain=" + walked.plain
      + " forest=" + walked.forest + " mountain=" + walked.mountain + " jungle=" + walked.jungle
      + " | same plain stretch: infantry=" + infWalk + " tank=" + tankWalk);
  }

  // ---- PB859-rate: the climb, the threshold, the stamp and the event --------------------------
  {
    const plain = findRun("plain", 4);
    must(plain, "PB859-rate: no 4-cell plain run on the board");
    const match = room();
    match.round = 7;
    const foot = piece("b1", "blue", "infantry", "land", plain.x, plain.y, 0);
    match.pieces = [foot];
    for (let i = 0; i < cfg.entrenchRounds - 1; i += 1) {
      tickEntrench(match);
      eq(foot.stillRounds, i + 1, "PB859-rate: stillRounds must climb one per tick");
      must(foot.entrenched !== true, "PB859-rate: the piece entrenched before entrenchRounds ticks");
    }
    const events = tickEntrench(match);
    eq(foot.stillRounds, cfg.entrenchRounds, "PB859-rate: the threshold tick must land stillRounds on entrenchRounds");
    eq(foot.entrenched, true, "PB859-rate: the piece did not entrench at the threshold");
    eq(foot.dugRound, 7, "PB859-rate: dugRound must be stamped with the entrenching round");
    const evt = events.find((event) => event.type === "entrench" && event.pieceId === "b1");
    must(evt, "PB859-rate: the tick emitted no entrench event");
    eq(evt.note, ENTRENCH_NOTE, "PB859-rate: the entrench event carries the wrong note");
  }

  // ---- PB859-gate: only bit-0x20 ground holds a digger ----------------------------------------
  {
    for (const terrainName of ["lake", "polar"]) {
      const cell = findOne(terrainName);
      must(cell, "PB859-gate: no " + terrainName + " cell on the board");
      const match = room();
      match.round = 3;
      const foot = piece("b1", "blue", "infantry", "land", cell.x, cell.y, 0);
      match.pieces = [foot];
      for (let i = 0; i < 5; i += 1) tickEntrench(match);
      eq(foot.stillRounds, 0, "PB859-gate: a " + terrainName + " cell must hold stillRounds at 0, not climb");
      must(foot.entrenched !== true, "PB859-gate: infantry entrenched on " + terrainName + " ground");
    }
    // Control: a dig-in cell entrenches on the very same ticks.
    const plain = findRun("plain", 4);
    must(plain, "PB859-gate: no 4-cell plain run on the board");
    const match = room();
    match.round = 3;
    const foot = piece("b1", "blue", "infantry", "land", plain.x, plain.y, 0);
    match.pieces = [foot];
    for (let i = 0; i < cfg.entrenchRounds; i += 1) tickEntrench(match);
    eq(foot.entrenched, true, "PB859-gate: the plain control never entrenched");
  }

  // ---- PB859-reset: moving and fighting hold the climb at zero --------------------------------
  {
    const plain = findRun("plain", 4);
    must(plain, "PB859-reset: no 4-cell plain run on the board");
    const match = room();
    match.round = 4;
    const moving = piece("b1", "blue", "infantry", "land", plain.x, plain.y, 1);
    match.pieces = [moving];
    for (let i = 0; i < 3; i += 1) tickEntrench(match);
    eq(moving.stillRounds, 0, "PB859-reset: a piece with a path must not climb stillRounds");
    must(moving.entrenched !== true, "PB859-reset: a moving piece entrenched");

    const fighting = piece("b2", "blue", "infantry", "land", plain.x + 2, plain.y, 0);
    fighting.fighting = "red:infantry:1";
    match.pieces = [moving, fighting];
    for (let i = 0; i < 3; i += 1) tickEntrench(match);
    eq(fighting.stillRounds, 0, "PB859-reset: a piece in a fight must not climb stillRounds");

    // Clear both: the climb resumes from zero, not from the pre-interruption count.
    moving.path = [];
    fighting.fighting = null;
    match.round = 5;
    tickEntrench(match);
    eq(moving.stillRounds, 1, "PB859-reset: the climb must resume from 0 after the order, not resume mid-count");
    eq(fighting.stillRounds, 1, "PB859-reset: the climb must resume from 0 after the fight");
  }

  // ---- PB859-wire: the state words ride forSeat, and a move order takes them off ---------------
  {
    const plain = findRun("plain", 4);
    must(plain, "PB859-wire: no 4-cell plain run on the board");
    const match = room();
    match.round = 6;
    const foot = piece("blue:infantry:859", "blue", "infantry", "land", plain.x, plain.y, 0);
    match.pieces = [foot];
    for (let i = 0; i < cfg.entrenchRounds; i += 1) tickEntrench(match);
    let seen = forSeat(match, "blue");
    let row = seen.pieces.find((entry) => entry.id === "blue:infantry:859");
    must(row, "PB859-wire: the seat view lost its own piece");
    eq(row.entrenched, true, "PB859-wire: the wire dropped the entrenched flag");
    eq(row.state, "digging", "PB859-wire: an entrenched piece must ride state \"digging\", got " + row.state);

    const order = issueOrder(match, "blue", "blue:infantry:859", plain.x + 2, plain.y);
    must(order && !order.error, "PB859-wire: the entrenched piece refused a move order: " + (order && order.error));
    eq(foot.entrenched, false, "PB859-wire: a move order left the piece dug in");
    eq(foot.stillRounds, 0, "PB859-wire: a move order must also reset stillRounds");
    seen = forSeat(match, "blue");
    row = seen.pieces.find((entry) => entry.id === "blue:infantry:859");
    must(row, "PB859-wire: the seat view lost its own piece after the order");
    eq(row.entrenched, false, "PB859-wire: the wire still says entrenched after the order");
    must(row.state !== "digging", "PB859-wire: the wire still says digging after the order: " + row.state);
  }

  // ---- PB859-entrench-damage: AC(3), the dug-in column through real resolution ------------------
  {
    // combat_rules AC7 pins the entrench cell's absolute value and combat_vs_doc s4 the matrix;
    // what nobody graded is the COMPARISON the manual sells: the same attack on the same terrain
    // costs a dug-in defender measurably less than a standing one. Both columns are read from
    // config.combat (damageKind / damageMatrix), never typed.
    const plain = findRun("plain", 4);
    must(plain, "PB859-entrench-damage: no 4-cell plain run on the board");
    const warUnit = (id, side, kind, x, y) => ({
      id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
      fighting: null, shots: 0, meter: 80,
    });
    const combatMatch = (defender) => ({
      era: "1986", round: 1, clock: "running", pieces: [defender], sites: [], capitals: {},
      sides: { blue: {}, red: {} }, airRng: { state: 10359 }, foughtRound: -1, over: false, winner: null,
    });
    // The dug-in defender earns its state through the real lifecycle on real plain ground.
    const dug = warUnit("blue:dug", "blue", "infantry", plain.x, plain.y);
    const dugMatch = combatMatch(dug);
    for (let i = 0; i < cfg.entrenchRounds; i += 1) {
      dugMatch.round = i + 1;
      tickEntrench(dugMatch);
    }
    eq(dug.entrenched, true, "PB859-entrench-damage: the lifecycle never entrenched the defender");
    // One identical attacker, one identical adjacent cell, one identical terrain - the only
    // difference between the two resolutions is the defender's dug-in state.
    const shoot = (match) => {
      match.pieces.push(warUnit("red:a", "red", "infantry", plain.x + 1, plain.y));
      match.round = match.round + 2;
      const events = resolve(match).filter((event) => event.type === "shot" && event.militia !== true);
      const hit = events.find((event) => event.pieceId === "red:a");
      must(hit, "PB859-entrench-damage: the identical attack produced no shot");
      return hit.amount;
    };
    const dugHit = shoot(dugMatch);
    const standing = warUnit("blue:stand", "blue", "infantry", plain.x, plain.y);
    const standMatch = combatMatch(standing);
    const standHit = shoot(standMatch);
    const atkCode = cfg.damageKind.infantry;
    const standCell = Number(cfg.damageMatrix[atkCode][cfg.damageKind.infantry]);
    const dugCell = Number(cfg.damageMatrix[atkCode][cfg.damageKind["entrenched infantry"]]);
    eq(dugHit, dugCell, "PB859-entrench-damage: the dug-in hit is not the matrix entrench column ("
      + dugHit + " vs " + dugCell + ")");
    eq(standHit, standCell, "PB859-entrench-damage: the standing hit is not the matrix infantry column ("
      + standHit + " vs " + standCell + ")");
    must(dugHit < standHit, "PB859-entrench-damage: entrenched damage is not measurably less than standing ("
      + dugHit + " vs " + standHit + ")");
    console.log("PB859-entrench-damage: standing=" + standHit + " dug-in=" + dugHit + " on the same plain cell");
  }
}