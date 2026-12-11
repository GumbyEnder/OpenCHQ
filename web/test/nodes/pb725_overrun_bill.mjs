// PB-725: the OVERRUN pays the exchange's move bill, exactly as combat.resolve does.
//
// AC (PM 15187 §2): (a) on the overrun path in move.mjs, bill the attacker the raw matrix byte,
// halved for a tank, and the land target the same byte floored at -25, with no readiness charge;
// (b) this node replays the 1942 pace-1 pair, keeps 100/100 -> 83/74 and the held round unchanged,
// and reads a non-zero moveDebt that matches the cited bytes.
//
// The original (decompiled.c FUN_194c_000e 7094-7113, FUN_194c_03ba 7175-7223):
//   :7096-7102  attacker, kind < 5: uVar7 = the RAW 0x18f0 byte (uVar8), halved for kind 2,
//               attacker[0x6fe] -= uVar7, no floor
//   :7113       FUN_194c_03ba(target, local_8, uVar8, sound) - third arg = the same raw byte
//   :7186         a killing hit returns before the store, so a dead target pays nothing
//   :7197-7202    target store - byte, floored at -0x19 = -25, written for kind < 5 only
// The bill block is entered on `0 < local_8` (:7094), the same reachability test as the damage, so a
// HELD overrun (defender survives) pays exactly like a killing one.
//
// The pair, measured on the 1942 board (tools/pb725-pair-probe.mjs): tank -> infantry raw byte 26,
// infantry 100 -> 74; the return shot is 17 and leaves the tank at 83. The tank pays 26 >> 1 = 13 of
// its 24-point budget; the infantry pays the full 26 against its 12-point allowance (capped at
// allowance + 25 = 37 by addMoveDebt, the :7199 floor).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { damageFor, moveDebtPointsPeek, moveLossPoints, takeMoveDebtPoints } from "../../server/combat.mjs";
import { kindAllowance } from "../../server/rules.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder } from "../../server/move.mjs";

export const name = "pb725_overrun_bill";

const here = path.dirname(fileURLToPath(import.meta.url));
const fail = (message) => {
  throw new Error("pb725: " + message);
};
const near = (actual, expected, message) => {
  const a = Number(actual);
  if (!(Math.abs(a - expected) < 1e-9)) fail(message + ": " + a + " !== " + expected);
};

function unit(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
    strength: 100, maxStrength: 100, meter: 80, shots: 0, lastShotRound: -99, ...extra,
  };
}

function pairMatch(tankExtra = {}, footExtra = {}) {
  const match = openMatch("1942", []);
  match.pieces.length = 0;
  const tank = unit("blue:t", "blue", "tank", 60, 40, tankExtra);
  const foot = unit("red:f", "red", "infantry", 61, 40, footExtra);
  match.pieces.push(tank, foot);
  match.round = 0;
  return { match, tank, foot };
}

export async function run() {
  // ---- b1: the held overrun pays, and nothing else about the round moves --------------------
  {
    const { match, tank, foot } = pairMatch();
    const raw = damageFor(tank, foot, undefined);
    near(raw.base, 26, "the 1942 tank->infantry matrix byte is 26");
    const back = damageFor(foot, tank, undefined);
    near(back.base, 17, "the 1942 infantry->tank matrix byte is 17");

    const order = issueOrder(match, "blue", "blue:t", 63, 40);
    if (order.error) fail("the tank refused the order onto the infantry: " + order.error);
    const keptPath = JSON.stringify(order.path);
    const events = advance(match);

    // the AC's own description of the round: 100/100 -> tank 83, infantry 74
    near(tank.strength, 83, "the tank kept 100/100 -> 83 (took the 17 return shot)");
    near(foot.strength, 74, "the infantry kept 100/100 -> 74 (took the 26 raw byte)");

    const holds = events.filter((event) => event.type === "overrun_hold");
    if (holds.length !== 1) fail("the held overrun did not fire exactly once: " + JSON.stringify(events.map((e) => e.type)));
    if (events.some((event) => event.type === "overrun")) fail("a held overrun reported a kill");
    if (events.some((event) => event.type === "destroyed")) fail("a held overrun destroyed a piece");
    // the round is unchanged: the tank never entered the cell and kept its order
    near(tank.x, 60, "the tank entered the cell of a living defender");
    if (tank.path.length !== 3 || JSON.stringify(tank.path) !== keptPath) fail("the tank dropped or changed its order on the hold: " + JSON.stringify(tank.path));
    // the hold and the two shots are the SAME exchange round
    const shotRounds = [...new Set(events.filter((e) => e.type === "shot").map((e) => Number(e.round)))];
    if (shotRounds.length !== 1 || shotRounds[0] !== Number(holds[0].round)) fail("the hold and the exchange are not one round: shots " + JSON.stringify(shotRounds) + " hold " + holds[0].round);

    // ---- b2: the bill matches the cited bytes, in the exe's own points ----------------------
    near(tank.moveDebt, 13, "the tank does not owe the raw byte halved (26 >> 1 = 13)");
    near(foot.moveDebt, 26, "the infantry does not owe the same raw byte (26)");
    near(tank.moveDebt, moveLossPoints(2, raw.base), "the tank's bill is not moveLossPoints(kind 2, raw)");
    near(foot.moveDebt, moveLossPoints(1, raw.base), "the infantry's bill is not moveLossPoints(kind 1, raw)");
    near(Number(tank.moveDebtRound), shotRounds[0], "the tank's bill is not stamped with the exchange round");
    near(Number(foot.moveDebtRound), shotRounds[0], "the infantry's bill is not stamped with the exchange round");
    // the -25 floor is the only bound: 12 + 25 for the infantry, 24 + 25 for the tank
    if (foot.moveDebt > kindAllowance(1) + 25) fail("the infantry's bill exceeded allowance + 25: " + foot.moveDebt);

    // ---- b3: the bill is a one-pass fact: the NEXT pass takes it off the meter --------------
    match.round = 1;
    advance(match);
    near(tank.meter, 67, "the held tank's next pass did not debit the 13-point bill (80 -> 67)");
    if (Number(tank.moveDebt) !== 0 || tank.moveDebtRound !== undefined) fail("the tank's bill survived its pass: " + tank.moveDebt);
    // the infantry was not walking, so its bill is inert: the round stamp expires it at every read
    // rather than letting it compound (the exe's next fill overwrites the store, 4781-4818)
    if (moveDebtPointsPeek(foot, 2) !== 0) fail("an unspent bill is still live one round later: " + foot.moveDebt);
    if (takeMoveDebtPoints(foot, 2) !== 0) fail("an expired bill was taken");
  }

  // ---- b4: a KILLING overrun bills the attacker only (FUN_194c_03ba :7186) ------------------
  {
    const { match, tank, foot } = pairMatch({}, { strength: 20 });
    const order = issueOrder(match, "blue", "blue:t", 63, 40);
    if (order.error) fail("the tank refused the killing order: " + order.error);
    const events = advance(match);
    if (!events.some((event) => event.type === "overrun")) fail("the tank did not overrun: " + JSON.stringify(events.map((e) => e.type)));
    if (match.pieces.some((piece) => piece.id === "red:f")) fail("the overrun did not remove the infantry");
    near(tank.moveDebt, 13, "the killing overrun billed the tank nothing");
    if (Number(foot.moveDebt || 0) !== 0) fail("a dead target was billed its move cost: " + foot.moveDebt);
  }

  // ---- b5: the byte is the 0x18f0 cell for the TARGET'S KIND, so an entrenched infantry is
  // column 3 (:7044 reads uVar6 = the target's kind, and an entrenched infantry is kind 3) ------
  {
    const { match, tank, foot } = pairMatch({ strength: 60 });
    foot.entrenched = true;
    const raw = damageFor(tank, foot, undefined);
    near(raw.base, 20, "the 1942 tank->entrenched-infantry matrix byte is 20 (column 3)");
    const order = issueOrder(match, "blue", "blue:t", 63, 40);
    if (order.error) fail("the tank refused the order onto the entrenched infantry: " + order.error);
    advance(match);
    // the bill follows the byte, not the post-cover damage: 20 >> 1 for the tank, 20 for kind 3
    near(tank.moveDebt, 10, "the tank's bill did not follow the kind-3 column byte (20 >> 1 = 10)");
    near(foot.moveDebt, 20, "the entrenched infantry's bill is not the raw byte 20");
    // kind 3 has a zero budget, so the -25 floor is the only bound (:7199): the cap is 0 + 25
    if (Number(foot.moveDebt) > kindAllowance(3) + 25) fail("the entrenched infantry's bill ignored the -25 floor: " + foot.moveDebt);
    const spent = takeMoveDebtPoints(tank, Number(tank.moveDebtRound) + 1);
    near(spent, 10, "the tank's bill did not come back in one piece");
  }

  const src = readFileSync(path.join(here, "../../server/move.mjs"), "utf8");
  if (!/billExchangeMove\(piece, occupant, foot\.base, onRound/.test(src)) {
    fail("move.mjs no longer bills the overrun through billExchangeMove/foot.base");
  }
}
