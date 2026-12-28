// pb1031_within_round_order_resolution_between_sides — PB-1031: how the REMAKE resolves both
// seats' orders inside ONE round, pinned so a later DOSBox answer (PB-256: whether the original
// filed both players' orders simultaneously, by initiative, or by a fixed side — room 9398, open,
// not confirmed from the exe) shows up here as a deliberate red, not a silent drift. This node
// grades the remake as coded at base 3368367; no product code changes.
//
// LABEL DISCIPLINE: every arm below carries the label
//   "remake characterization; PB-256/257 open, not confirmed from the exe"
//
// AC1 CENSUS — where the within-round order lives, at base 3368367:
//   web/server/tick.mjs:156 tickMatch — one call is one round. The step list:
//     :174 followEscorts, :179 [advance, tickSatellites], :186 tickSightMemory,
//     :190 wastelandTerrain, :196 tickReportQuiet,
//     :200 [resolve, tickEntrench, repairStep, occupy, tickAir, upkeep, pay].
//     The comment at :177-178: the round "only depends on them being called in this order."
//   THERE IS NO PER-SIDE LOOP. Neither seat, side, nor piece id drives the order:
//     MOVE  web/server/move.mjs:1337 advance — walkQueue (:1352-1354) = the pieces that hold a
//       path, sorted by path.length ASCENDING (PB-122 column-train rule, comment :1349-1351: the
//       piece CLOSEST to its destination walks first so a follower sees its leader already
//       stepped). A tie keeps match.pieces insertion order (Array.prototype.sort is stable). One
//       land step per pass. A destination held by an enemy inside engage range completes the
//       attack as ENGAGE in place — completeAsEngage (:1122, called at :1384), PB-097b: the
//       mover's path is cleared and its `fighting` names the holder; the holder keeps no flag.
//       Reach: inEngageRange (:84) over engageRange2 (combat.mjs:290); land is landEngageCells
//       squared (config/game.json:470 = 2, dist^2 <= 5: reaches (2,1) and not (2,2)).
//     COMBAT  web/server/combat.mjs:766 resolve — computeTargets(pieces) (:664) walks the pieces
//       in ARRAY order; hits are collected in that same order (:812-829), each gated by its own
//       pair beat pairDue (:389) = round - max(lastShotRound) >= shotEveryRounds
//       (config/game.json:439 = 2, D-017); the strength writes are then applied in the collection
//       order (:835 for (const hit of hits)), each shot logged with the target's post-write
//       strength, and stampPair (:395) moves both members of the pair. Removal happens only after
//       every pair has fired (the doomed filter; header :764-765), and the apply loop carries NO
//       doomed-attacker skip — a piece an earlier write killed still fires its own shot. Target
//       choice ties follow SLOT ORDER, not names (PB-767b).
//   So the within-round order is: PATH LENGTH first (move), then PIECE ARRAY POSITION (move ties
//   and combat writes). Seat, side and piece id never enter a comparator.
//
//   EXISTING PINS THAT GRADE ORDER-ADJACENT BEHAVIOUR (what they cover, and the dark rungs this
//   pin adds):
//     PB-257 (57d610a / b56b812): harness-only — tools/t032-bot-vs-bot.mjs plans both seats off
//       one pre-round snapshot, --file-order base|swap, base/swap rows identical 20/20, refusals
//       0, no engine change. It graded the BOT HARNESS, not the engine's within-round resolution.
//       t032b_snapshot_order.mjs grades the harness's seed-before-snapshot (PB-261b).
//     PB-256: the open question itself (room 9398, T-032 card :671) — whether the ORIGINAL filed
//       both players' orders simultaneously, by initiative, or by a fixed side. No pin, and no
//       branch on either remote (verified: there is no pb256 ref).
//     Tick pins: web/test/nodes/tick.mjs (order 100) — round counter / held clock / one-round
//       arms; the win pin (order 210). pb197_crossing / pb197_bot_replan (PB-197 crossings),
//       pb097b_engage (engage completion), pb122_convergence / pb122_ac6 (PB-122 SAME-SIDE train
//       walking — the path-length rule), pb211_pair_beat / pb211_producers (PB-211 pair beat /
//       cadence), pb767_acquire_bias (slot-order acquisition), pb202_transport_fight.
//     DARK RUNGS THIS PIN ADDS: (1) the CROSS-SIDE move outcome when blue and red order the same
//       empty cell — who occupies it (no existing pin fixes it; pb122 grades same-side trains
//       only); (2) the CROSS-SIDE mutual-attack strength-write ORDER (pb211 grades the pair beat
//       and cadence, not the write order between the two sides); (3) seat/array-order swap
//       symmetry — PB-257 graded the harness's base|swap, never the engine's.
//
//   Sibling branches on both remotes (verified): nas/pb257-sim, origin/pb257-sim,
//   nas/pb259-piece-order, origin/pb259-piece-order — PB-259 is the piece-order harness lane, not
//   an engine order guard. There is no pb256 ref on either remote.
//
// Arms:
//   A: two opposing land moves into one empty cell on UNEQUAL paths (blue 2 steps, red 1), blue
//      first in the array. As coded the SHORTER path walks first — red occupies the cell, blue
//      completes as ENGAGE in place (PB-097b), no stacking. The order is path length, not array
//      position, not side.
//   B: a mutual attack in the same round (blue 100 vs red 15, adjacent), blue first in the array.
//      Both fire; the strength writes land in piece-array order (blue's write first, taking red to
//      0; the doomed red STILL fires its own shot at blue); the final state is order-invariant.
//   C: the seat order swapped on EQUAL 1-step paths. As coded the outcome swaps with the
//      match.pieces order — [blue,red] -> blue occupies, [red,blue] -> red occupies. No side bias;
//      the occupant is whoever sits first in the array. A DOSBox answer of simultaneous /
//      initiative / fixed-side resolution would red here.
//
// Mutants: web/test/mutants/pb1031_within_round_order_resolution_between_sides_mutants.py
//   standalone: node web/test/nodes/_only.mjs pb1031_within_round_order_resolution_between_sides.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1031_within_round_order_resolution_between_sides.mjs node web/test/run.mjs
import { boardPayload, CELL_W } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, advance, wrapX } from "../../server/move.mjs";
import { resolve } from "../../server/combat.mjs";
import { combatRules, landPace } from "../../server/rules.mjs";

export const name = "pb1031_within_round_order_resolution_between_sides";

const LABEL = "remake characterization; PB-256/257 open, not confirmed from the exe";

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

// A land infantry on the bundled board, metered like the walker expects (PB-670). strength defaults
// to the live combat.maxStrength key (read, never a literal); Arm B drops red to 15 for the kill.
function infantry(id, side, x, y, strength) {
  const max = combatRules().maxStrength;
  return {
    id, side, kind: "infantry", domain: "land", x, y,
    path: [], credit: 0, pace: 1, facing: null,
    strength: strength === undefined ? max : strength, maxStrength: max,
    transport: false, entrenched: false, pinned: false, fighting: null, shots: 0, meter: 80,
  };
}
const cellOf = (p) => wrapX(p.x) + "," + Number(p.y);

// The first open-land run wide enough for the contested-cell geometry (pb197's scan idiom): eight
// consecutive land cells on one row. Deterministic on the bundled board; every assertion below is
// expressed relative to the run, so it adapts to whatever corridor the board offers.
function findRun() {
  const board = boardPayload();
  const cell = (x, y) => board.cells[y * CELL_W + wrapX(x)];
  const open = (x, y) => landPace(cell(x, y)) === 1;
  for (let y = 2; y < 134; y++) {
    for (let x = 2; x < 316; x++) {
      let ok = true;
      for (let k = -2; k < 6 && ok; k++) if (!open(x + k, y)) ok = false;
      if (ok) return { x, y };
    }
  }
  return null;
}

export async function run() {
  const run_ = findRun();

  // ---- arm A: two opposing land moves into one empty cell, unequal paths ----------------------
  // blue sits 2 steps from the goal, red 1 step; blue is FIRST in match.pieces. As coded the
  // walkQueue sorts by path length, so red (1 step) walks first and takes the cell; blue then
  // finds its destination held by an enemy inside engage range and completes as ENGAGE in place
  // (PB-097b) instead of moving. The winner is the shorter path, not the earlier array slot.
  {
    const arm = "A";
    must(arm, run_ !== null, "no open land run found on the bundled board");
    if (!run_) return;
    const goal = { x: run_.x + 2, y: run_.y };
    const match = openMatch("1986");
    const blue = infantry("blue:a", "blue", run_.x, run_.y);        // 2 steps to goal
    const red = infantry("red:b", "red", run_.x + 3, run_.y);       // 1 step to goal
    match.pieces = [blue, red];                                      // blue first in the array
    match.round = 1;
    const oB = issueOrder(match, "blue", blue.id, goal.x, goal.y);
    const oR = issueOrder(match, "red", red.id, goal.x, goal.y);
    must(arm, oB.ok && oR.ok, "both orders accepted");
    eq(arm, "blue's path is 2 steps and red's is 1 (the lengths that decide the walk)",
      [oB.path.length, oR.path.length], [2, 1]);
    const events = advance(match);
    // red (shorter path) moves first and arrives; blue engages from where it stood.
    eq(arm, "the shorter-path piece walks first: red moves, blue engages",
      events.map((e) => e.type + ":" + e.pieceId), ["move:red:b", "engage:blue:a"]);
    eq(arm, "red occupies the contested cell", cellOf(red), cellOf({ x: goal.x, y: goal.y }));
    eq(arm, "red's path is spent", red.path.length, 0);
    eq(arm, "blue completed as ENGAGE in place (PB-097b): it did not move",
      cellOf(blue), cellOf({ x: run_.x, y: run_.y }));
    eq(arm, "blue's path is cleared by the engage", blue.path.length, 0);
    eq(arm, "blue's fighting flag names red", blue.fighting, "red:b");
    eq(arm, "the holder red carries no fighting flag of its own here", red.fighting, null);
    const onGoal = match.pieces.filter((p) => wrapX(p.x) === goal.x && p.y === goal.y);
    eq(arm, "exactly one piece stands on the contested cell", onGoal.length, 1);
    eq(arm, "the occupant is red (the shorter path), not blue (the earlier array slot)",
      onGoal.map((p) => p.id), ["red:b"]);
  }

  // ---- arm B: a mutual attack in the same round, the order of the strength writes -------------
  // blue 100 vs red 15, adjacent, blue FIRST in the array. computeTargets and the hit collection
  // both walk pieces in array order, so blue's shot is collected and applied first: red 15 -> 0
  // (doomed). The apply loop has no doomed-attacker skip, so red STILL fires its own shot at blue
  // (100 -> 80) before the removal pass runs. The final state is the same whichever order the
  // writes land in; the ORDER itself is what this arm pins (the battery's M-2 reverses it).
  {
    const arm = "B";
    const max = combatRules().maxStrength;
    const mk = (pieces) => ({
      era: "1986", round: 1, clock: "running", pieces, sites: [], capitals: {},
      sides: { blue: {}, red: {} }, foughtRound: -1, over: false, winner: null,
    });
    const b = infantry("blue:a", "blue", 40, 40);
    const r = infantry("red:b", "red", 41, 40, 15);
    const matchB = mk([b, r]);
    const events = resolve(matchB);
    const shots = events.filter((e) => e.type === "shot");
    eq(arm, "both sides fire in the same round (a mutual attack)", shots.length, 2);
    // the write order: blue's shot is logged first, red's second - piece-array order.
    eq(arm, "the strength writes land in piece-array order: blue fires first",
      shots.map((e) => e.pieceId), ["blue:a", "red:b"]);
    eq(arm, "blue's write is the lethal one on red (15 -> 0)", [shots[0].amount, shots[0].strength], [20, 0]);
    eq(arm, "the piece that dies this round STILL FIRES: red's write lands on blue",
      [shots[1].pieceId, shots[1].amount, shots[1].strength], ["red:b", 20, max - 20]);
    eq(arm, "final strengths: blue " + (max - 20) + ", red 0", [b.strength, r.strength], [max - 20, 0]);
    eq(arm, "removal happens after every pair has fired: only blue remains",
      matchB.pieces.map((p) => p.id), ["blue:a"]);
    // the same fight with the array swapped: the write order flips, the final state does not.
    const b2 = infantry("blue:a", "blue", 40, 40);
    const r2 = infantry("red:b", "red", 41, 40, 15);
    const matchB2 = mk([r2, b2]);
    const events2 = resolve(matchB2);
    const shots2 = events2.filter((e) => e.type === "shot");
    eq(arm, "array swapped: the write order flips with the array",
      shots2.map((e) => e.pieceId), ["red:b", "blue:a"]);
    eq(arm, "array swapped: the lethal write is still the one that takes red to 0",
      shots2.map((e) => e.strength), [max - 20, 0]);
    eq(arm, "array swapped: the final state is order-invariant",
      [b2.strength, r2.strength], [max - 20, 0]);
    eq(arm, "array swapped: only blue remains after removal",
      matchB2.pieces.map((p) => p.id), ["blue:a"]);
  }

  // ---- arm C: the seat order swapped on equal 1-step paths ------------------------------------
  // both pieces sit 1 step from the goal, so the walkQueue sort is a pure tie and the stable sort
  // keeps match.pieces order. Run the contested cell with [blue,red] and with [red,blue]: as coded
  // the piece FIRST in the array occupies the cell and the other engages. The outcome swaps with
  // the array order and shows no side bias - the occupant is positional, not a seat.
  {
    const arm = "C";
    must(arm, run_ !== null, "no open land run found on the bundled board");
    if (!run_) return;
    const goal = { x: run_.x + 2, y: run_.y };
    const winners = {};
    for (const order of [["blue", "red"], ["red", "blue"]]) {
      const tag = order.join("-");
      const match = openMatch("1986");
      const blue = infantry("blue:a", "blue", run_.x + 1, run_.y);
      const red = infantry("red:b", "red", run_.x + 3, run_.y);
      match.pieces = order[0] === "blue" ? [blue, red] : [red, blue];
      match.round = 1;
      const oB = issueOrder(match, "blue", blue.id, goal.x, goal.y);
      const oR = issueOrder(match, "red", red.id, goal.x, goal.y);
      must(arm, tag + ": both orders accepted", oB.ok && oR.ok);
      eq(arm, tag + ": both paths are 1 step (a pure tie the array order decides)",
        [oB.path.length, oR.path.length], [1, 1]);
      const events = advance(match);
      const firstPiece = order[0] === "blue" ? blue : red;
      const secondPiece = order[0] === "blue" ? red : blue;
      eq(arm, tag + ": the piece first in the array walks first and occupies the cell",
        cellOf(firstPiece), cellOf({ x: goal.x, y: goal.y }));
      eq(arm, tag + ": its path is spent", firstPiece.path.length, 0);
      eq(arm, tag + ": the other piece engages from its own cell",
        events.map((e) => e.type + ":" + e.pieceId),
        ["move:" + firstPiece.id, "engage:" + secondPiece.id]);
      eq(arm, tag + ": the engager did not move",
        cellOf(secondPiece), cellOf({ x: order[0] === "blue" ? run_.x + 3 : run_.x + 1, y: run_.y }));
      eq(arm, tag + ": the engager's path is cleared", secondPiece.path.length, 0);
      eq(arm, tag + ": the engager's fighting names the occupant",
        secondPiece.fighting, firstPiece.id);
      eq(arm, tag + ": the occupant carries no fighting flag", firstPiece.fighting, null);
      const onGoal = match.pieces.filter((p) => wrapX(p.x) === goal.x && p.y === goal.y);
      eq(arm, tag + ": exactly one piece stands on the contested cell", onGoal.length, 1);
      winners[tag] = onGoal.map((p) => p.id)[0] || null;
    }
    eq(arm, "seat order swapped: the occupant swaps with the array order (no side bias as coded)",
      [winners["blue-red"], winners["red-blue"]], ["blue:a", "red:b"]);
  }

  if (failures.length) throw new Error(failures.join(" | "));
}