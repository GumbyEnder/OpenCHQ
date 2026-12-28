// PB-1034 — adjacent 1-strength infantry with a one-sided order: characterization guard.
//
// Q80 / PB-758 lineage. The DOSBox question this card serves - "two 1-strength infantry adjacent,
// one-sided order" (Open RE Questions.md Q80, still open; PB-758 accepted, COMBAT.md §PB-758) -
// is NOT answered here. This pin records what the remake does AS CODED, so a later DOSBox answer
// shows up as a deliberate red by name. Every arm carries the card's dictated label:
// "remake characterization; Q80 open, not confirmed from the exe".
//
// AC1 CENSUS (base 3368367, measured by /mnt/nas/host-ops/openchq/pb1034/pb1034_probe.mjs +
// pb1034_probe2.mjs, plain-cell fixture, metered walker):
//   - adjacency/engagement trigger: move.mjs:1383 destination-check (order onto an enemy-held
//     cell inside engage range completes as ENGAGE, PB-097b door) and move.mjs:1505 enemy-arm
//     ENGAGE; combat.mjs resolve() is the fire/settle path and is order- and state-independent.
//   - which side's order starts the engagement: NONE. The fight is the resolve pass, not a
//     command (pb441 arm A, "no order given by anybody"); a one-sided order only changes how the
//     ordered piece arrives (ENGAGE completion vs a step), never WHO fires.
//   - the strength-1 outcome rung is DARK in base: pb441 grades removal at strength 60 (tank),
//     pb211 a2 grades a strength-1 SHOOTER but not the both-die outcome, pb1031 arm B (unmerged
//     lane) grades write order at 15-vs-100. No base pin grades two strength-1 infantry
//     annihilating in one exchange, nor an engagement while the ordered piece is under way.
//
// Arms (the pin collects failures and throws ONCE with them joined, so the red set is exact):
//   A  blue ordered to attack red (order onto red's cell), red idle: the order completes as
//      ENGAGE in the same round - engage event, path cleared, no step - and the pair
//      annihilates in round 1: two shots at the live damage rule, two destroyed, no survivor.
//   B  blue ordered to move away (two steps), red idle: an engagement DOES happen as coded -
//      blue steps one cell (the meter pays), the exchange fires in the stepping round while
//      blue is still under way (a live path remains), and the pair annihilates in round 1.
//   C  neither ordered: the stationary outcome - no engage event, no movement, fighting set by
//      range alone; the pair exchanges in round 1 in piece-array order (blue's write logged
//      first, the doomed red STILL fires), two destroyed, no survivor.
//
// Battery: web/test/mutants/pb1034_adjacent_one_strength_infantry_one_sided_order_mutants.py
//   M-1 completed-order-keeps-its-path (move.mjs:1125) -> red set {A}
//   M-2 under-way-does-not-fire         (combat.mjs:835) -> red set {B}
//   M-3 writes-reverse-array-order      (combat.mjs:835) -> red set {C}
// The mutual-annihilation OUTCOME is asserted by all three arms but carries no shipped 1:1
// mutant - it is a shared fact; each shipped mutant flips exactly one arm's order-side fact.
//
// Pins:   pb1034_adjacent_one_strength_infantry_one_sided_order.mjs
//   standalone: node web/test/nodes/_only.mjs pb1034_adjacent_one_strength_infantry_one_sided_order.mjs
//   in-suite:   OPENCHQ_NODES_ONLY=pb1034_adjacent_one_strength_infantry_one_sided_order.mjs node web/test/run.mjs

import { warMatch } from "../wartime.mjs";
import { matchSites, boardPayload, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { issueOrder } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";
import { damageFor } from "../../server/combat.mjs";

export const name = "pb1034_adjacent_one_strength_infantry_one_sided_order";

const LABEL = "remake characterization; Q80 open, not confirmed from the exe";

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

// Two adjacent PLAIN cells (terrain 8) away from every site; for arm B also two more plain cells
// behind blue. Deterministic on the bundled board; every assertion is expressed relative to the
// found run (pb1031's scan idiom). NOTE: pb441's finder selects terrain 0 (ocean) - harmless for
// its unmoved tanks, fatal for a walker; this pin walks, so it requires plain land.
function contactCells(board) {
  const cells = boardPayload().cells;
  const siteCells = new Set((board.sites || []).map((s) => Number(s.y) * CELL_W + Number(s.x)));
  for (let y = 1; y < 20; y += 1) {
    for (let x = 3; x < 40; x += 1) {
      const cols = [x - 2, x - 1, x, x + 1];
      const ids = cols.map((cx) => Number(cells[y * CELL_W + cx]));
      if (ids.some((id) => id !== 8)) continue;
      if (cols.some((cx) => siteCells.has(y * CELL_W + cx))) continue;
      return { x, y };
    }
  }
  return null;
}

// The strength-1 foot soldier, metered like the walker expects (PB-670). maxStrength is the live
// combat.maxStrength key (read, never a literal); strength is the 1 the card names.
function foot(id, side, x, y) {
  const max = Number(combatRules().maxStrength);
  return {
    id, side, domain: "land", kind: "infantry", x, y,
    path: [], credit: 0, pace: 1, facing: null, fighting: null, shots: 0,
    strength: 1, maxStrength: max, transport: false,
    entrenched: false, pinned: false, meter: 80,
  };
}

function fixture() {
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  const at = contactCells(board);
  if (!at) return null;
  const blue = foot("blue:infantry:1034", "blue", at.x, at.y);
  const red = foot("red:infantry:1034", "red", at.x + 1, at.y);
  board.pieces = [blue, red];
  return { board, blue, red, at };
}

function eventsOf(tick) {
  return Array.isArray(tick.events) ? tick.events : [];
}
function shotsOf(evs) {
  return evs.filter((e) => e.type === "shot");
}
function destroyedOf(evs) {
  return evs.filter((e) => e.type === "destroyed");
}

export async function run() {
  const cfg = combatRules();

  // ---- arm A: blue ordered to attack red (onto red's cell), red idle ---------------------------
  // The order onto a held enemy cell inside engage range completes as ENGAGE in the same round
  // (PB-097b door, move.mjs:1383): engage event, path cleared, no step. Then the resolve pass -
  // order-independent - fires both sides; at strength 1 each write is lethal, so the pair
  // annihilates in round 1 with no survivor.
  {
    const arm = "A";
    const fx = fixture();
    must(arm, fx !== null, "no four-run of plain site-free cells on the bundled board");
    if (!fx) { if (failures.length) throw new Error(failures.join(" | ")); return; }
    const { board, blue, red, at } = fx;
    const opening = damageFor(blue, red, cfg);
    const ack = issueOrder(board, "blue", blue.id, red.x, red.y);
    must(arm, Boolean(ack) && !ack.error, "the attack order onto the adjacent enemy cell is accepted");
    eq(arm, "the order is one step onto the held enemy cell", ack && ack.path ? ack.path.length : null, 1);
    const evs = eventsOf(tickMatch(board));
    const engage = evs.filter((e) => e.type === "engage");
    eq(arm, "the order completes as ENGAGE in the same round", engage.length, 1);
    eq(arm, "the engage event names the pair and the kinds",
      [engage[0] && engage[0].pieceId, engage[0] && engage[0].target,
       engage[0] && engage[0].kind, engage[0] && engage[0].targetKind],
      [blue.id, red.id, "infantry", "infantry"]);
    eq(arm, "the engage event carries the notice", engage[0] && engage[0].note, "Engaged.");
    eq(arm, "the ordered piece does not step: it engages from where it stood",
      [blue.x, blue.y], [at.x, at.y]);
    eq(arm, "the order's path is cleared by the engage", blue.path.length, 0);
    eq(arm, "blue's fighting flag names red", blue.fighting, red.id);
    const shots = shotsOf(evs);
    eq(arm, "both sides fire in round 1 (the first-contact beat)", shots.length, 2);
    const blueShot = shots.find((e) => e.pieceId === blue.id);
    const redShot = shots.find((e) => e.pieceId === red.id);
    eq(arm, "each shot reads the live damage rule (plain, no cover)",
      [blueShot && blueShot.amount, redShot && redShot.amount], [opening.amount, opening.amount]);
    eq(arm, "the strength write lands on the shot event",
      [blueShot && blueShot.strength, redShot && redShot.strength], [0, 0]);
    const destroyed = destroyedOf(evs);
    eq(arm, "two strength-1 pieces destroy each other in one exchange", destroyed.length, 2);
    eq(arm, "the destroyed events name both sides",
      destroyed.map((e) => e.pieceId).sort(), [blue.id, red.id].sort());
    eq(arm, "no survivor: the board is empty after the exchange", board.pieces.length, 0);
    eq(arm, "resolution is round 1", Number(board.round), 1);
  }

  // ---- arm B: blue ordered to move away, red idle ----------------------------------------------
  // An engagement DOES happen as coded. The away order is accepted (two steps); blue steps one
  // cell (the meter pays), and the resolve pass - which reads neither orders nor paths - fires
  // both sides in the SAME round, while blue is still under way (a live path remains). At
  // strength 1 the pair annihilates in round 1 exactly as in arm C.
  {
    const arm = "B";
    const fx = fixture();
    must(arm, fx !== null, "no four-run of plain site-free cells on the bundled board");
    if (!fx) { if (failures.length) throw new Error(failures.join(" | ")); return; }
    const { board, blue, red, at } = fx;
    const opening = damageFor(blue, red, cfg);
    const away = { x: at.x - 2, y: at.y };
    const ack = issueOrder(board, "blue", blue.id, away.x, away.y);
    must(arm, Boolean(ack) && !ack.error, "the move-away order is accepted");
    eq(arm, "the move-away path is two steps", ack && ack.path ? ack.path.length : null, 2);
    const evs = eventsOf(tickMatch(board));
    eq(arm, "no engage event: the order is not onto a held cell",
      evs.filter((e) => e.type === "engage").length, 0);
    eq(arm, "the ordered piece steps one cell toward the away destination",
      [blue.x, blue.y], [at.x - 1, at.y]);
    eq(arm, "blue is still under way when the exchange fires (a live path remains)",
      blue.path.length, 1);
    eq(arm, "blue's fighting flag names red", blue.fighting, red.id);
    const shots = shotsOf(evs);
    eq(arm, "an engagement happens as coded: both sides fire in the stepping round", shots.length, 2);
    const blueShot = shots.find((e) => e.pieceId === blue.id);
    const redShot = shots.find((e) => e.pieceId === red.id);
    eq(arm, "each shot reads the live damage rule (plain, no cover)",
      [blueShot && blueShot.amount, redShot && redShot.amount], [opening.amount, opening.amount]);
    eq(arm, "the strength write lands on the shot event",
      [blueShot && blueShot.strength, redShot && redShot.strength], [0, 0]);
    const destroyed = destroyedOf(evs);
    eq(arm, "two strength-1 pieces destroy each other in one exchange", destroyed.length, 2);
    eq(arm, "no survivor: the board is empty after the exchange", board.pieces.length, 0);
    eq(arm, "resolution is round 1", Number(board.round), 1);
  }

  // ---- arm C: neither ordered - the stationary outcome ------------------------------------------
  // No order was issued, so there is no engage event and no movement; fighting is set by range
  // alone inside resolve. The stationary pair exchanges in round 1 in piece-array order: blue's
  // write is logged first (red to 0), and the doomed red STILL fires its own write at blue. Two
  // destroyed, no survivor - the same annihilation the ordered arms reach, by the same pass.
  {
    const arm = "C";
    const fx = fixture();
    must(arm, fx !== null, "no four-run of plain site-free cells on the bundled board");
    if (!fx) { if (failures.length) throw new Error(failures.join(" | ")); return; }
    const { board, blue, red, at } = fx;
    const opening = damageFor(blue, red, cfg);
    const evs = eventsOf(tickMatch(board));
    eq(arm, "no order, no engage event: the fight is the resolve pass, not a command",
      evs.filter((e) => e.type === "engage").length, 0);
    eq(arm, "neither piece moves", [[blue.x, blue.y], [red.x, red.y]],
      [[at.x, at.y], [at.x + 1, at.y]]);
    eq(arm, "no path is ever issued", [blue.path.length, red.path.length], [0, 0]);
    eq(arm, "fighting is set by range alone", blue.fighting, red.id);
    const shots = shotsOf(evs);
    eq(arm, "the stationary pair exchanges in round 1 (the first-contact beat)", shots.length, 2);
    eq(arm, "the strength writes land in piece-array order: blue's shot is logged first",
      shots.map((e) => e.pieceId), [blue.id, red.id]);
    eq(arm, "each shot reads the live damage rule (plain, no cover)",
      [shots[0] && shots[0].amount, shots[1] && shots[1].amount], [opening.amount, opening.amount]);
    eq(arm, "the piece that dies this round STILL FIRES: red's write lands on blue",
      [shots[1] && shots[1].pieceId, shots[1] && shots[1].strength], [red.id, 0]);
    const destroyed = destroyedOf(evs);
    eq(arm, "two strength-1 pieces destroy each other in one exchange", destroyed.length, 2);
    eq(arm, "no survivor: the board is empty after the exchange", board.pieces.length, 0);
    eq(arm, "resolution is round 1", Number(board.round), 1);
  }

  if (failures.length) throw new Error(failures.join(" | "));
}
