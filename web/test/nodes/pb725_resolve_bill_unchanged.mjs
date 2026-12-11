// PB-725 scope guard (PM 15198 §4): a plain combat.resolve() bill is UNCHANGED by this card.
//
// The card moves takeMoveDebtPoints() from "any bill stamped at a round other than round-1 is
// discarded" to "a bill stamped in the CURRENT round is left standing for the next pass". That
// second shape is one only the overrun arm in move.mjs can produce (it bills mid-walk, and the walk
// takes its debt at the bottom of the same pass). resolve() is a separate step: tick.mjs runs
// `advance` for every piece, then `resolve`, so a resolve bill is always stamped BEFORE the round
// that takes it. This node pins the resolve path's numbers so a later change cannot move them:
//
//   literal 14326ce (pre-card)  ==  the PB-725 tree (byte-identical A/B, tools/pb725-bill-ab.mjs
//   run at both roots; output kept in /mnt/nas/host-ops/openchq/pb725/ab/)
//
//   1942/1986 tank -> infantry, both in range, nobody walking:
//     the tank bills 13 for its own shot (26 raw, halved for kind 2) + 8 for the infantry's return
//     (17 raw, halved) = 21, stamped round 5; the infantry bills 26 + 17 = 43, capped at
//     kindAllowance(1) + 25 = 37, stamped round 5. peek at round 5 is 0 on both (a bill is a
//     one-pass fact for the round AFTER the fire). take at round 6 returns 21 / 37, and at round 7
//     nothing - the exe's refill has erased an unspent bill.
import { damageFor, moveDebtPointsPeek, takeMoveDebtPoints } from "../../server/combat.mjs";
import { resolve } from "../../server/combat.mjs";
import { openMatch } from "../../server/match.mjs";

export const name = "pb725_resolve_bill_unchanged";

const fail = (message) => {
  throw new Error("pb725 resolve bill: " + message);
};
const eq = (actual, expected, message) => {
  if (Number(actual) !== Number(expected)) fail(message + ": " + actual + " !== " + expected);
};

function unit(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
    strength: 100, maxStrength: 100, meter: 80, shots: 0, lastShotRound: -99, ...extra,
  };
}

function pair(era, targetStrength) {
  const match = openMatch(era, []);
  match.pieces.length = 0;
  const tank = unit("blue:a", "blue", "tank", 60, 40);
  const foot = unit("red:d", "red", "infantry", 61, 40, { strength: targetStrength });
  match.pieces.push(tank, foot);
  match.round = 5;
  return { match, tank, foot };
}

export async function run() {
  // ---- a: the resolve bill, both eras, target survives ---------------------------------------
  for (const era of ["1942", "1986"]) {
    const { match, tank, foot } = pair(era, 100);
    eq(damageFor(tank, foot, undefined).base, 26, era + ": the tank's raw matrix byte is 26");
    eq(damageFor(foot, tank, undefined).base, 17, era + ": the infantry's return byte is 17");
    const events = resolve(match);
    const round = Number(match.round);
    if (round !== 5) fail(era + ": resolve moved the round to " + round);
    const shots = events.filter((event) => event.type === "shot");
    if (shots.length !== 2) fail(era + ": the exchange fired " + shots.length + " shots, not 2");
    eq(tank.strength, 83, era + ": the tank kept 100 -> 83");
    eq(foot.strength, 74, era + ": the infantry kept 100 -> 74");
    // the bill: 26>>1 + 17>>1 on the tank, 26 + 17 capped at allowance(1) + 25 on the infantry
    eq(tank.moveDebt, 21, era + ": the tank's bill is not 13 + 8");
    eq(foot.moveDebt, 37, era + ": the infantry's bill is not capped at 12 + 25");
    eq(tank.moveDebtRound, 5, era + ": the tank's bill is not stamped with the fire round");
    eq(foot.moveDebtRound, 5, era + ": the infantry's bill is not stamped with the fire round");
    // a bill is a one-pass fact FOR THE ROUND AFTER the fire: it is invisible on its own round
    eq(moveDebtPointsPeek(tank, 5), 0, era + ": the tank's bill was live on its own round");
    eq(moveDebtPointsPeek(foot, 5), 0, era + ": the infantry's bill was live on its own round");
    eq(moveDebtPointsPeek(tank, 6), 21, era + ": the tank's bill did not survive to the next round");
    eq(moveDebtPointsPeek(foot, 6), 37, era + ": the infantry's bill did not survive to the next round");
    // THE TAKE: the same numbers the pre-card literal returns, one round later
    eq(takeMoveDebtPoints(tank, 6), 21, era + ": the tank's take is not 21");
    eq(takeMoveDebtPoints(foot, 6), 37, era + ": the infantry's take is not 37");
    eq(tank.moveDebt, 0, era + ": the tank's bill survived its take");
    eq(foot.moveDebt, 0, era + ": the infantry's bill survived its take");
    eq(takeMoveDebtPoints(tank, 7), 0, era + ": the tank's bill was taken twice");
    eq(takeMoveDebtPoints(foot, 7), 0, era + ": the infantry's bill was taken twice");
  }

  // ---- b: a bill that nobody walks against expires on the read, exactly as before -------------
  {
    const { match, tank, foot } = pair("1942", 100);
    resolve(match);
    // round 6 passes with no take (the piece was not walking); round 7 must find nothing, and the
    // store must be cleared rather than left to compound
    eq(moveDebtPointsPeek(tank, 7), 0, "an unspent bill was still live two rounds later");
    eq(takeMoveDebtPoints(tank, 7), 0, "an expired bill was taken");
    eq(tank.moveDebt, 0, "an expired bill was left in the store");
    if (tank.moveDebtRound !== undefined) fail("an expired bill kept its round stamp");
    eq(moveDebtPointsPeek(foot, 7), 0, "an unspent target bill was still live two rounds later");
  }

  // ---- c: the card's one delta, isolated where only the overrun arm can reach it --------------
  // A bill stamped in the CURRENT round is the shape move.mjs:1557 creates during a walk. The old
  // rule erased it at the walk's own bottom (the overrun billed nothing); the new rule leaves it
  // for the next pass. resolve() cannot create this shape, because round order is advance-all then
  // resolve - which is what the four arms above measure from the other side.
  {
    const sameRound = unit("blue:s", "blue", "tank", 0, 0, { moveDebt: 13, moveDebtRound: 9 });
    eq(takeMoveDebtPoints(sameRound, 9), 0, "a same-round take returned points");
    eq(sameRound.moveDebt, 13, "a same-round take destroyed the overrun's bill");
    eq(sameRound.moveDebtRound, 9, "a same-round take cleared the overrun's stamp");
    // ...and the very next pass takes it, which is the card's whole point
    eq(takeMoveDebtPoints(sameRound, 10), 13, "the next pass did not take the overrun's bill");
    eq(sameRound.moveDebt, 0, "the overrun's bill survived its pass");
  }
}
