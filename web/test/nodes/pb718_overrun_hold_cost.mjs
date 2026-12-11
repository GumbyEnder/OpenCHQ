// Node pb718_overrun_hold_cost — what a held overrun costs the attacker (PB-718).
//
// The answer is read off the 1990 build and recorded in docs/re/OVERRUN_HOLD_COST.md:
//   * the blocked STEP costs nothing — the meter debit in FUN_15f4_0002 lives inside the
//     "step was taken" branch (:4526-4529);
//   * the EXCHANGE the tank is in costs strength and move points on both sides through
//     FUN_194c_000e (:7096-7102 attacker, :7197-7202 target) — no readiness charge anywhere;
//   * a pass with no exchange beat (the port's pacing, D-017) costs nothing at all.
//
// PB-718 reported the second half as a deviation (the port billed no move points on the overrun
// path); PM 15187 ruled it, PM 15198 §2 accepted it, and PB-725 fixed it. This node now asserts
// both halves: a held beat moves no strength/meter/readiness beyond the bill it took, and the
// exchange bills the exe's 0x6FE stores on both sides (26 >> 1 = 13 on the tank, 26 on the
// infantry), pinned by `pb725_overrun_bill.mjs` at the pair level.
//
// Staging is PB-380/PB-711's: the first pace-1 plain pair on the real 1942 board, a tank ordered
// onto adjacent infantry, so the engine itself produces the overrun exchange and the next round's
// held beat. No HTTP, no clock.

import { boardPayload } from "../../server/board.mjs";
import { advance } from "../../server/move.mjs";
import { landPace } from "../../server/rules.mjs";
import { inactiveRounds } from "../../server/air.mjs";

export const name = "pb718_overrun_hold_cost";

const METER_CAP = 80; // config resources.meterCap (the exe's 0x50 fill cap)

function must(ok, why) {
  if (!ok) throw new Error("node test pb718_overrun_hold_cost: " + why);
}

function flatPair() {
  const grid = boardPayload().cells;
  for (let y = 1; y < 199; y++) {
    for (let x = 0; x < 319; x++) {
      const here = grid[y * 320 + x];
      const next = grid[y * 320 + x + 1];
      if (here >= 3 && next >= 3 && here !== 14 && next !== 14 &&
          landPace(here) === 1 && landPace(next) === 1) return { x, y };
    }
  }
  return null;
}

export async function run() {
  const flat = flatPair();
  must(flat, "the board has no two pace-1 land cells to stage the pair on");

  const tank = {
    id: "blue:pb718:tank:1", side: "blue", domain: "land", kind: "tank",
    x: flat.x, y: flat.y, strength: 100, meter: METER_CAP, pace: 1,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
  };
  const foot = {
    id: "red:pb718:infantry:1", side: "red", domain: "land", kind: "infantry",
    x: flat.x + 1, y: flat.y, strength: 100, meter: METER_CAP, pace: 1, path: [],
  };
  const match = { era: "1942", sites: [], round: 1, clock: "running", pieces: [tank, foot] };

  // ---- 1. the exchange round: strength on both sides, move points on NEITHER (the deviation) ----
  const beat = advance(match);
  const overrunShots = beat.filter((e) => e.type === "shot" && e.overrun === true);
  must(overrunShots.length === 2, "the staged pair did not exchange: " + JSON.stringify(beat.map((e) => e.type)));
  must(overrunShots.some((e) => e.pieceId === tank.id) && overrunShots.some((e) => e.pieceId === foot.id),
    "both seats must take their own overrun shot");
  const beatHold = beat.filter((e) => e.type === "overrun_hold");
  must(beatHold.length === 1 && beatHold[0].pieceId === tank.id && beatHold[0].by === foot.id,
    "the surviving exchange must read as one held beat naming the walker and the holder: " + JSON.stringify(beatHold));

  const afterBeat = { tank: Number(tank.strength), foot: Number(foot.strength) };
  must(afterBeat.tank < 100 && afterBeat.foot < 100,
    "the exchange must cost both sides strength: " + JSON.stringify(afterBeat));
  must(inactiveRounds(tank, 1) === 0 && inactiveRounds(foot, 1) === 0,
    "no readiness charge may land on an overrun exchange (FUN_194c_000e never calls FUN_1c0d_0cb4)");

  // PB-725: the exe's 0x6FE bill (7096-7102 / 7197-7202) now lands on the overrun exchange, through
  // the same billExchangeMove combat.resolve uses: raw byte 26, attacker halved (13), target floored
  // at -25 (26 against a 12-point allowance). A killing overrun bills the attacker only.
  const tankDebt = Number(tank.moveDebt) || 0;
  const footDebt = Number(foot.moveDebt) || 0;
  must(tankDebt === 13 && footDebt === 26,
    "the overrun exchange did not bill the exe's move points (tank " + tankDebt + ", infantry " + footDebt +
    "): the exe bills 26 >> 1 on the tank and 26 on the infantry (FUN_194c_000e 7096-7102 / 7197-7202)");

  // ---- 2. the held round (beat not due): NOTHING moves, on either side ------------------------
  const before = { tank: Number(tank.strength), foot: Number(foot.strength), tankMeter: Number(tank.meter), footMeter: Number(foot.meter) };
  match.round = 2;
  const held = advance(match);
  must(!held.some((e) => e.type === "shot"), "the held round exchanged: " + JSON.stringify(held.map((e) => e.type)));
  const holdRows = held.filter((e) => e.type === "overrun_hold");
  must(holdRows.length === 1 && holdRows[0].pieceId === tank.id,
    "the held round must emit exactly one overrun_hold for the walker: " + JSON.stringify(holdRows));
  must(Number(tank.strength) === before.tank && Number(foot.strength) === before.foot,
    "a held beat moved strength: tank " + before.tank + "->" + tank.strength + ", infantry " + before.foot + "->" + foot.strength);
  // PB-725: the bill from the beat is a one-pass fact, so THIS pass takes it off the meter and no
  // other: 80 - 13 = 67 on the walker. The infantry is not walking, so its bill is inert (its own
  // pass expires it) and its meter does not move.
  must(Number(tank.meter) === before.tankMeter - 13,
    "the held pass did not debit the beat's 13-point bill: " + before.tankMeter + "->" + tank.meter);
  must(Number(foot.meter) === before.footMeter, "a held beat charged the infantry's meter: " + before.footMeter + "->" + foot.meter);
  must(inactiveRounds(tank, 2) === 0, "a held beat made the tank unready: " + inactiveRounds(tank, 2));
  must(Number(tank.moveDebt || 0) === 0, "the tank's bill survived the pass it was taken in");

  // ---- 3. the same held round under tickMatch (the round pass, not advance alone) -------------
  // PB-725: a FRESH pair, not a copy of the beaten one. The pieces above carry the first pass's
  // pair stamps (`lastShotRound`), so a copy made the round pass skip the exchange entirely and the
  // bill assertion passed on 0/0 without measuring anything.
  const tickTank = {
    id: "blue:pb718:tock:1", side: "blue", domain: "land", kind: "tank",
    x: flat.x, y: flat.y, strength: 100, meter: METER_CAP, pace: 1,
    path: [{ x: flat.x + 1, y: flat.y, pace: 1 }],
  };
  const tickFoot = {
    id: "red:pb718:tock:2", side: "red", domain: "land", kind: "infantry",
    x: flat.x + 1, y: flat.y, strength: 100, meter: METER_CAP, pace: 1, path: [],
  };
  const tickMatch = { era: "1942", sites: [], round: 1, clock: "running", pieces: [tickTank, tickFoot], sides: { blue: { kind: "bot" }, red: { kind: "bot" } }, pendingEvents: [] };
  const { tickMatch: tick } = await import("../../server/tick.mjs");
  const ticked = tick(tickMatch).events || [];
  const tickShots = ticked.filter((e) => e.type === "shot" && e.overrun === true);
  must(tickShots.length === 2, "the round pass did not run the overrun exchange: " + JSON.stringify(ticked.map((e) => e.type)));
  must(inactiveRounds(tickTank, 1) === 0, "the round pass must not make an overrun exchange unready");
  // one round: the exchange bills both sides (13/26) and the same round's bottom-of-pass take must
  // NOT swallow a bill stamped in that round - it belongs to the next pass
  must(Number(tickTank.moveDebt || 0) === 13 && Number(tickFoot.moveDebt || 0) === 26,
    "the round pass did not bill the overrun exchange: " + Number(tickTank.moveDebt || 0) + "/" + Number(tickFoot.moveDebt || 0));
  must(Number(tickTank.moveDebtRound) === Number(tickMatch.round) && Number(tickFoot.moveDebtRound) === Number(tickMatch.round),
    "the round pass stamped the bill outside the exchange round: " + tickTank.moveDebtRound + "/" + tickFoot.moveDebtRound);

  console.log("pb718_overrun_hold_cost ok: exchange 100/100 -> " + afterBeat.tank + "/" + afterBeat.foot +
    " with no readiness, and the exe's 0x6FE bill on both sides (tank " + tankDebt + ", infantry " + footDebt + ");" +
    " held round " + before.tank + "/" + before.foot + " -> " + tank.strength + "/" + foot.strength +
    " at meter " + before.tankMeter + "->" + tank.meter + " (the beat's bill, taken once, no readiness)");
}
