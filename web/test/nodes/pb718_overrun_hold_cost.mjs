// Node pb718_overrun_hold_cost — what a held overrun costs the attacker (PB-718).
//
// The answer is read off the 1990 build and recorded in docs/re/OVERRUN_HOLD_COST.md:
//   * the blocked STEP costs nothing — the meter debit in FUN_15f4_0002 lives inside the
//     "step was taken" branch (:4526-4529);
//   * the EXCHANGE the tank is in costs strength and move points on both sides through
//     FUN_194c_000e (:7096-7102 attacker, :7197-7202 target) — no readiness charge anywhere;
//   * a pass with no exchange beat (the port's pacing, D-017) costs nothing at all.
//
// This node pins the half the port implements: a held beat moves no strength, no meter and no
// readiness. The half the port does NOT implement — the exchange's move-point bill on the overrun
// path — is measured and printed as `PB718-overrun-bill DEVIATION`, deliberately not asserted, so a
// fix ruled on that line can land without reding the suite. PB-718 AC(3): report first.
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

  // The exe's 0x6FE bill (7096-7102 / 7197-7202) is NOT in the port's overrun branch.
  const tankDebt = Number(tank.moveDebt) || 0;
  const footDebt = Number(foot.moveDebt) || 0;
  must(tankDebt === 0 && footDebt === 0,
    "the deviation pin moved: the overrun exchange now bills move points (" + tankDebt + "/" + footDebt +
    "). If that was the PB-718 ruling, update this node and docs/re/OVERRUN_HOLD_COST.md together.");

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
  must(Number(tank.meter) === before.tankMeter, "a held beat charged the tank's meter: " + before.tankMeter + "->" + tank.meter);
  must(inactiveRounds(tank, 2) === 0, "a held beat made the tank unready: " + inactiveRounds(tank, 2));
  must(Number(tank.moveDebt || 0) === 0, "a held beat billed move points it never spent");

  // ---- 3. the same held round under tickMatch (the round pass, not advance alone) -------------
  const tickTank = { ...tank, id: "blue:pb718:tock:1", strength: 100, meter: METER_CAP, path: [{ x: flat.x + 1, y: flat.y, pace: 1 }], moveDebt: 0 };
  const tickFoot = { ...foot, id: "red:pb718:tick:1", strength: 100, meter: METER_CAP };
  delete tickTank.moveDebtRound; delete tickFoot.moveDebt; delete tickFoot.moveDebtRound;
  const tickMatch = { era: "1942", sites: [], round: 1, clock: "running", pieces: [tickTank, tickFoot], sides: { blue: { kind: "bot" }, red: { kind: "bot" } }, pendingEvents: [] };
  const { tickMatch: tick } = await import("../../server/tick.mjs");
  tick(tickMatch);
  must(inactiveRounds(tickTank, 1) === 0, "the round pass must not make an overrun exchange unready");
  must(Number(tickTank.moveDebt || 0) === 0 && Number(tickFoot.moveDebt || 0) === 0,
    "the round pass billed move points on the overrun path: " + Number(tickTank.moveDebt || 0) + "/" + Number(tickFoot.moveDebt || 0));

  console.log("pb718_overrun_hold_cost ok: exchange 100/100 -> " + afterBeat.tank + "/" + afterBeat.foot +
    " with no readiness; held round " + before.tank + "/" + before.foot + " -> " + tank.strength + "/" + foot.strength +
    " at meter " + tank.meter + " (unchanged); " +
    "PB718-overrun-bill DEVIATION: the exe bills 0x6FE on both sides of this exchange (FUN_194c_000e 7096-7102 " +
    "attacker, 7197-7202 target) and the port billed tank " + tankDebt + " / infantry " + footDebt +
    " - reported for the ruling, not asserted");
}
