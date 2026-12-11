# OVERRUN_HOLD_COST.md — what an overrun bills the two 0x6FE stores (PB-718 ruling, PB-725 fix)

Date: 2026-12-10. Ruling: PM 15187 (PB-718 deviation confirmed; PB-725 approves the fix).
Source: `decompiled.c` Ghidra export,
`/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c`:
`FUN_194c_000e @ 194c:000e` (7020-7133) and `FUN_194c_03ba @ 194c:03ba` (7175-7223).
Measured pair: 1942 board, `tools/pb725-pair-probe.mjs`, pinned node test
`web/test/nodes/pb725_overrun_bill.mjs`.

## 1. The exe has no overrun routine

`FUN_15f4_0002 @ 15f4:0002` (the per-piece pass) calls `FUN_194c_000e` **once per piece** per pass
at decompiled.c 4545. That is the whole exchange: target acquisition (`FUN_194c_0832`, 4542) writes
the target record into `0xbde`, and `FUN_194c_000e` prices and applies one shot pair. A tank ordered
onto an infantry cell is not a separate rule — it is this exchange, run with a target that happens to
stand in the cell the tank wants. There is no "overrun" branch to bill differently.

The port splits the same fact across two files: `web/server/move.mjs` owns the overrun arm (a tank may
enter an infantry cell if the infantry dies, otherwise it is held one cell short and keeps its order,
`overrun_hold`) and `web/server/combat.mjs` `resolve()` owns the same exchange for pieces that stand
next to each other. The **hold half is faithful** (PM 15187 §2): a lockstep piece that fails to kill
its target stops. What was not faithful was the price.

## 2. The bill lives inside the exchange, not in the movement

    :7094  if (0 < (int)local_8) {            <- the same reachability test as the strength write
    :7096    if (uVar5 < 5) {                 <- attacker land kind only (cargo 5/6, hulls 7/8/9 pay nothing)
    :7097      uVar7 = uVar8;                 <- uVar8 = bVar3, assigned at :7045
    :7098      if (uVar5 == 2) {              <- attacker is a tank
    :7099        uVar7 = (uint)(bVar3 >> 1);
    :7101      piVar1 = (int *)(param_1 * 2 + 0x6fe);
    :7102      *piVar1 = *piVar1 - uVar7;     <- NO floor on the attacker's store
    :7104    if (uVar6 == 2) { uVar8 = bVar3 >> 1; }        <- target tank: same byte, halved
    :7113    FUN_194c_03ba(uVar4, local_8, uVar8, uVar9);   <- target store, third arg = move cost

`bVar3` is `*(byte *)(uVar6 + uVar5 * 9 + 0x18f0)` (:7044): the **raw** cell of the 9×9 kind matrix,
row = attacker kind, column = target kind. Every modifier between :7048 and :7072 (entrenchment, hull
type, flank, rear, and the shore cap at :7082-7093) rewrites `local_8` — the damage — and leaves
`uVar8`/`bVar3` untouched. So the movement bill is the raw matrix byte, never the covered value.

The target's side is `FUN_194c_03ba`:

    :7186  if (param_2 < 1) { FUN_194c_0486(param_1,0); return; }   <- a killing hit returns BEFORE the store
    :7197  local_4 = *(int *)(param_1 * 2 + 0x6fe) - param_3;
    :7198  if (local_4 < -0x19) local_4 = -0x19;                    <- floor -25, target only
    :7201  if ((*(byte *)(param_1 + 0x906) & 0xf) < 5)              <- land kinds only
    :7202    *(int *)(param_1 * 2 + 0x6fe) = local_4;

Three consequences the port has to reproduce:

1. **Both stores pay on the same reachability test.** The bill block is entered whenever the damage
   is positive, so it fires on the round the tank is *held* exactly as it does on the round the
   infantry dies. A held overrun is not a free round.
2. **A killing hit bills only the attacker.** `03ba` returns at :7186 before the target's store, so
   the dead piece owes nothing; the attacker still paid at :7102.
3. **The attacker's store is unfloored, the target's is floored at -25.** A bill larger than the
   meter leaves the attacker's store negative; the next fill (`FUN_15f4_0664`, 4791-4813) is
   additive, so it must climb back past the ground price before the piece can step again. The
   target's -25 floor is the only bound, which is why `addMoveDebt` caps at `allowance + 25`.

### Why this is not a readiness charge

`0x6FE` is the pass budget, refilled additively once a pass (4791-4813, `pieceMeterOf` /
`kindAllowance` in the port). "Fought this pass" is a different field — bit 3 of `0xC46`, set at
:7095 — which the port stamps as `lastShotRound`. PB-725 bills the store only; PB-613's readiness
notion is not involved, and no extra step is charged on the overrun round.

## 3. The measured pair (1942 board, pace 1)

`tools/pb725-pair-probe.mjs 1942`: blue tank and red infantry, both 100/100, open ground, one pass,
the tank ordered two cells past the infantry.

| | value |
|---|---|
| matrix byte, tank -> infantry | 26 (infantry 100 -> **74**) |
| return shot, infantry -> tank | 17 (tank 100 -> **83**) |
| attacker bill (tank, kind 2) | 26 >> 1 = **13** points of its 24-point allowance |
| target bill (infantry, kind 1) | **26** points against a 12-point allowance, capped at 12 + 25 = 37 |
| outcome | `overrun_hold` — the infantry survives, the tank keeps its order, the round is unchanged |

So an overrun that holds costs the tank more than half of one round's walking budget and costs the
infantry its next two rounds of steps. The port billed **0 and 0**.

## 4. What the port did, and what it does now

* Before: `combat.resolve` billed the pair (`web/server/combat.mjs:733-737`) — attacker always, target
  only when the hit did not kill it and it is not a transport. `move.mjs`'s overrun arm applied the
  same `damageFor` amounts and stamped the same pair beat, but never called the bill. The overrun was
  the one exchange in the game that cost no movement.
* After PB-725: one implementation, `billExchangeMove(attacker, target, rawByte, round, combat,
  targetPays)` in `combat.mjs`, used by `resolve()` and by the overrun arm. The overrun passes
  `!footHit.dead && occupant.transport !== true` as the target gate, i.e. the :7186 early return and
  the :7201 kind gate, nothing else. Neither path clamps the attacker at 0.

Pinned by `web/test/nodes/pb725_overrun_bill.mjs`: the pair above keeps 100/100 -> tank 83 /
infantry 74, the `overrun_hold` fires with the same round as the shots, and `piece.moveDebt` reads 13
on the tank and 26 on the infantry — the cited bytes, converted by nothing.

This document closes **PB-718**; the code it describes is **PB-725**.
