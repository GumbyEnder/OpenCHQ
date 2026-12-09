// PB-613: the exchange's move-point bill (manual p.22; decompiled.c 7096-7102 / 7197-7202).
//
// WHAT THE EXE DOES, IN ORDER (FUN_194c_000e @ 194c:000e)
//   :7033  bVar3 = byte[targetKind + attackerKind*9 + 0x18f0], and uVar8 = bVar3 - the RAW cell
//   :7036  local_8 = the covered/flanked cell; every modifier from here down changes local_8 ONLY
//   :7096  if (0 < local_8) and attacker kind < 5:
//            uVar7 = uVar8                     (raw byte, NOT the damaged value)
//            if attacker kind == 2: uVar7 = bVar3 >> 1
//            attacker[0x6fe] -= uVar7          (no floor on the attacker's store)
//   :7113  FUN_194c_03ba(target, local_8, uVar8, sound)   - third arg = the move cost
//   :7197    if target kind == 2: param_3 = bVar3 >> 1     (raw, halved)
//   :7198    local_4 = target[0x6fe] - param_3
//   :7199    if (local_4 < -0x19) local_4 = -0x19           (floor -25, TARGET only)
//   :7201    if (target kind & 0xf) < 5: target[0x6fe] = local_4   (land kinds only)
// A killing hit returns at :7180 before the move-point store, so a dead target pays nothing.
//
// HOW THE PORT PAYS IT
//   the crawler's budget is 0x6fe, refilled from DS:0x19a6 (measured.pieceTable.kindAllowance) and
//   spent at one cell = allowance >> 1 (decompiled.c 4589). The port's movement credit is counted
//   in CELLS (move.mjs: infantry 1, tank 2, hull 3 per round), so the bill converts points -> cells
//   at exactly that one-cell price, and one bill costs at most the next round's step. The exe
//   refills at the top of every pass, so a bill that was never spent expires; the port expires it
//   by round stamp rather than letting it compound.
import { CELL_W, boardPayload } from "../../server/board.mjs";
import { resolve, moveLossPoints, moveLossCredits, moveDebtCredits } from "../../server/combat.mjs";
import { combatRules, kindAllowance } from "../../server/rules.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance } from "../../server/move.mjs";

export const name = "pb613_move_loss";

const must = (ok, message) => {
  if (!ok) throw new Error("pb613: " + message);
};
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb613: " + message + ": " + a + " !== " + b);
};
const near = (actual, expected, message) => {
  const a = Number(actual);
  if (!(Math.abs(a - expected) < 1e-9)) throw new Error("pb613: " + message + ": " + a + " !== " + expected);
};

const cfg = combatRules();
const SEA = new Set(["submarine", "cruiser", "carrier"]);
const piece = (id, side, kind, x, y, extra = {}) => ({
  id, side, domain: SEA.has(kind) ? "sea" : "land", kind, x, y,
  path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100, meter: 80, ...extra,
});

export async function run() {
  // ---- the budget table the bill is denominated in (DS:0x19a6, dumped) -----------------------
  eq(kindAllowance(1), 12, "kind 1 (infantry) carries a 12-point pass budget");
  eq(kindAllowance(2), 24, "kind 2 (tank) carries 24");
  eq(kindAllowance(3), 0, "kind 3 (entrenched infantry) cannot move: zero budget");
  eq(kindAllowance(7), 40, "kind 7 (submarine) carries 40");
  eq(kindAllowance(5), 36, "kind 5 (infantry cargo) carries 36");

  // ---- the bill itself: the RAW byte, halved for a tank, land kinds only ---------------------
  eq(moveLossPoints(1, 26), 26, "an infantry attacker pays the raw 26");
  eq(moveLossPoints(2, 26), 13, "a tank attacker pays bVar3 >> 1: 13");
  eq(moveLossPoints(2, 27), 13, "the tank's half is a shift, not a round: 27 -> 13");
  eq(moveLossPoints(3, 20), 20, "a dug-in infantry is kind 3 and pays the full byte into a zero budget");
  eq(moveLossPoints(4, 20), 20, "kind 4 is under 5 in the exe's test (no kind 4 is ever fielded)");
  for (const code of [5, 6, 7, 8, 9]) {
    eq(moveLossPoints(code, 26), 0, "kind " + code + " is >= 5: cargo and hulls never pay");
  }
  eq(moveLossPoints(1, 0), 0, "a zero matrix cell never lands, so it bills nothing");

  // ---- points -> the crawler's cells, at the exe's one-cell price ----------------------------
  near(moveLossCredits(1, 26), 26 / 6, "infantry: 26 points at 6 points a cell");
  near(moveLossCredits(2, 13), 13 / 12, "tank: 13 points at 12 points a cell");
  eq(moveLossCredits(3, 20), 0, "a zero-budget kind has no cell price to pay against");

  // ---- the debt is a ONE-ROUND fact, stamped by the round that billed it ---------------------
  const billed = piece("red:billed", "red", "infantry", 10, 10, { moveDebt: 26, moveDebtRound: 4 });
  near(moveDebtCredits(billed, 5), 26 / 6, "the round after the bill pays 26/6 cells");
  eq(billed.moveDebt, 0, "and the debt is cleared");
  const stale = piece("red:stale", "red", "infantry", 10, 10, { moveDebt: 26, moveDebtRound: 2 });
  eq(moveDebtCredits(stale, 5), 0, "a bill older than the previous round expired with the pass refill");
  eq(stale.moveDebt, 0, "and is dropped rather than banked");

  // ---- the resolve layer: both directions fire in one phase-major tick, so each piece pays
  //      its own shot AND the opposing shot it took. The bill is the RAW matrix cell each way. ----
  const duel = {
    round: 3,
    pieces: [
      piece("blue:tank", "blue", "tank", 40, 40),
      piece("red:foot", "red", "infantry", 41, 40),
    ],
  };
  resolve(duel);
  const tank = duel.pieces[0];
  const foot = duel.pieces[1];
  // tank fires 26 raw, halved for kind 2 = 13; the infantry's return shot is 17 raw, halved
  // because the TARGET is a tank = 8. 13 + 8 = 21.
  eq(tank.moveDebt, 21, "the tank pays 13 for its own shot and 8 as a kind-2 target");
  // the infantry pays 26 as the target and 17 for its own shot = 43, floored by its store's
  // -25 cap: 12 + 25 = 37.
  eq(foot.moveDebt, 37, "the infantry's 26 + 17 is capped at its 12-point budget plus 25");
  eq(tank.moveDebtRound, 3, "the bill is stamped with the round that billed it");

  // A hull fight bills nobody: 7/8/9 are outside the exe's kind < 5 gate on both sides.
  const seaDuel = {
    round: 3,
    pieces: [
      piece("blue:cruiser", "blue", "cruiser", 60, 60),
      piece("red:cruiser", "red", "cruiser", 61, 60),
    ],
  };
  resolve(seaDuel);
  eq(seaDuel.pieces[0].moveDebt, undefined, "a cruiser attacker pays no move points");
  eq(seaDuel.pieces[1].moveDebt, undefined, "and a cruiser defender pays none");

  // Cargo (kind 5/6) fires ashore and pays nothing itself, but the land target still pays:
  // the cargo's 18 plus the infantry's own 25 (row 1 vs cargo) floors at 37.
  const cargoPiece = piece("blue:boat", "blue", "infantry", 40, 40, { domain: "sea", transport: true });
  const ashore = piece("red:ashore", "red", "infantry", 41, 40);
  const cargoShot = {
    round: 3,
    pieces: [
      cargoPiece,
      ashore,
    ],
  };
  resolve(cargoShot);
  eq(cargoPiece.moveDebt, undefined, "cargo is kind 5: it never pays the move bill");
  eq(ashore.moveDebt, 37, "the land target pays the cargo's raw 18 plus its own 25, capped");

  // A killing hit pays the attacker but NOT the target: FUN_194c_03ba returns at :7180 before the
  // move-point store. The port's phase-major tick still lets the doomed piece's own shot land
  // (both hits are collected before any is applied), so it pays as an attacker and not as a target.
  const killer = piece("blue:tank2", "blue", "tank", 40, 40);
  const dying = piece("red:dying", "red", "infantry", 41, 40, { strength: 5 });
  const killing = { round: 3, pieces: [killer, dying] };
  resolve(killing);
  eq(killer.moveDebt, 21, "the tank pays its own 13 and the dying shot's 8");
  eq(dying.moveDebt, 17, "the target that dies pays nothing as a target, but its shot billed 17");

  // The target's store floors at -25: two 26-point hits plus its own 17 owe 69, capped at 37.
  const floored = {
    round: 3,
    pieces: [
      piece("blue:a", "blue", "tank", 39, 40),
      piece("blue:b", "blue", "tank", 41, 40),
      piece("red:wall", "red", "infantry", 40, 40),
    ],
  };
  resolve(floored);
  eq(floored.pieces[2].moveDebt, 37, "the target's store floors at -25, so 69 raw points owe 37");
  eq(floored.pieces[0].moveDebt, 21, "the targeted tank pays 13 + 8");
  eq(floored.pieces[1].moveDebt, 13, "the untargeted tank pays only its own 13");

  // ---- the movement layer: the bill costs the NEXT round's step ------------------------------
  const board = boardPayload();
  must(board && Array.isArray(board.cells), "the extract serves no board cells");
  const cellAt = (x, y) => board.cells[y * CELL_W + (x % CELL_W)];
  let run = null;
  for (let y = 2; y < 134 && !run; y++) {
    for (let x = 2; x < 318 && !run; x++) {
      let open = true;
      for (let k = 0; k < 4; k++) if (cellAt(x + k, y) !== 8) { open = false; break; }
      if (open) run = { x, y };
    }
  }
  must(run, "no four open plain cells on the board");

  const walk = () => {
    const match = openMatch("1986", [], { seed: 613613 });
    const unit = match.pieces.find((entry) => entry.side === "blue" && entry.domain === "land");
    must(unit, "1986 has no blue land piece");
    // PB-633: the opening's first land piece can be a tank; this arm grades the INFANTRY round
    // (one open cell, the first cell never billed), so it sets the kind the way the tank arms do.
    unit.kind = "infantry";
    unit.x = run.x;
    unit.y = run.y;
    unit.path = [{ x: run.x + 1, y: run.y, pace: 1 }, { x: run.x + 2, y: run.y, pace: 1 }];
    unit.credit = 0;
    unit.meter = 80; // PB-670: a billed piece, so the walk is not gated on an empty meter
    return { match, unit };
  };

  const clean = walk();
  clean.match.round = 5;
  advance(clean.match);
  eq(clean.unit.x, run.x + 1, "without a debt the infantry takes its one open cell");

  const owing = walk();
  owing.match.round = 5;
  owing.unit.moveDebt = 26;
  owing.unit.moveDebtRound = 4;
  advance(owing.match);
  eq(owing.unit.x, run.x + 1, "an infantry owing 26 points still takes its cell: the first cell is never billed");
  eq(owing.unit.moveDebt, 0, "and the debt is spent");

  const tankClean = walk();
  tankClean.match.round = 5;
  tankClean.unit.kind = "tank";
  advance(tankClean.match);
  // PB-670: a land kind takes ONE step a pass (the kind < 5 arm at 15f4:4581), so the tank's
  // two-cell round is now two passes.
  eq(tankClean.unit.x, run.x + 1, "without a debt a tank takes its one open cell this pass");

  const tankOwing = walk();
  tankOwing.match.round = 5;
  tankOwing.unit.kind = "tank";
  tankOwing.unit.moveDebt = 13;
  tankOwing.unit.moveDebtRound = 4;
  advance(tankOwing.match);
  eq(tankOwing.unit.x, run.x + 1, "a tank owing 13 points still takes its first cell: the exe walks before it fires");

  const expired = walk();
  expired.match.round = 5;
  expired.unit.moveDebt = 26;
  expired.unit.moveDebtRound = 3;
  advance(expired.match);
  eq(expired.unit.x, run.x + 1, "a bill older than the previous round is refilled away, not banked");

  // The lever itself is pinned so a silent config drift cannot pass.
  eq(cfg.exchangeMoveLoss.enabled, true, "the bill is on");
  eq(cfg.exchangeMoveLoss.floorPoints, 25, "the target's floor is -25 points");
  eq(cfg.exchangeMoveLoss.halveForTank, true, "a tank pays half the raw byte");
}
