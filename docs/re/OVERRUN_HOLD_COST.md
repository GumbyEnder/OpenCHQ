# PB-718 — what a held overrun costs the attacker (RE static)

Manual p.9 says a tank ordered into infantry "keeps moving" and p.22 says an attack costs movement.
Neither says what a *held* overrun costs. Read off the 1990 build (Ghidra export
`/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c`, file `CHQ_unpacked.EXE`).

## The answer

**The hold itself costs nothing. The exchange it is fighting costs strength and move points on both
sides, and no readiness.**

Three routines, in pass order:

1. **The step attempt** — `FUN_15f4_0002 @ 15f4:0002`, decompiled.c :4497-4531. At the top of every
   pass the ordered bit `0x40` of `piece[0xc46]` is cleared (:4519) and re-set when the destination
   differs from the position (:4520-4522). The step itself is
   `local_18 = FUN_16ee_0008(piece, 0)` at :4527, and the meter debit
   `piece[0x6fe] -= terrainPrice` is inside the `(local_18 & 1) != 0` branch (:4526-4529). **A blocked
   step returns without that bit, so the meter is never charged for a step that did not happen.**
   The only unconditional movement write on a land piece in that block is the one-step cap, not a
   cost.

2. **Contact detection** — `FUN_194c_0832 @ 194c:0832`, called at :4542. It records the adjacent
   enemy in `piece[0xbde]`; the pass loop then runs the exchange only when
   `piece[0xbde] != -1 && (piece[0xc46] & 0x20) != 0` (:4544-4546).

3. **The exchange** — `FUN_194c_000e @ 194c:000e` (:7020-7133):
   - **attacker's move points**: when the hit lands (`0 < local_8`), a land attacker
     (`uVar5 < 5`) loses `0x6fe -= uVar7` at :7096-7103, where `uVar7` is the RAW matrix byte,
     halved (`bVar3 >> 1`) when the attacker is a tank (kind 2);
   - **defender's move points**: `FUN_194c_03ba(target, local_8, uVar8, 9)` carries the same raw
     byte, floored at −25 (:7198-7199), written for land kinds only (:7201);
   - **strength**: `FUN_194c_03ba` applies the resolved damage, so both sides pay strength;
   - **readiness**: nothing. `FUN_1c0d_0cb4` (the `0x13a0` unready counter, cap 0xF) is the air
     transfer/interception charge; it is not called from the move or exchange path, and no land
     piece carries a readiness nibble.

So a tank held at an infantry cell for a pass pays the exchange it is already in — the same bill
every other exchange pays (docs/re/COMBAT.md §5, PB-613) — and pays nothing extra for failing to
enter. A pass in which the exchange beat is not due (the port's pacing, D-017) costs nothing at all.

## The port: one half is faithful, one half is not

Measured on the 1942 board at the first pace-1 plain pair (same staging as PB-711's `pb380` node),
`advance()` and `tickMatch()` both:

| round | events | tank str/meter | infantry str/meter |
|---|---|---|---|
| beat round | `shot:overrun`, `shot:overrun`, `overrun_hold` | 100/80 → 83/80 | 100/80 → 74/80 |
| hold round (beat not due) | `overrun_hold` | 83/80 → 83/80 | 74/80 → 74/80 |
- **Faithful**: the held beat moves nothing — no strength, no meter, no readiness. That is the
  PB-711 row ("4 held beats with no exchange, and a staged hold moved no strength"), and it is what
  the exe does: the blocked step never reaches the debit and no readiness routine runs.
- **DEVIATION (reported, not fixed)**: the **overrun exchange bills no move points**.
  `moveDebt` is `0` and `moveDebtRound` undefined on both pieces after the beat. The move-point bill
  lives only in `combat.resolve` (`web/server/combat.mjs` :730-737), and the overrun branch in
  `web/server/move.mjs` applies damage itself and consumes the pair's beat (`stampPair`), so
  `resolve` never sees the pair. The exe charges through the one routine that also resolves the
  overrun (`FUN_194c_000e` :7096-7102 / :7197-7202), so the port is short one 0x6FE debit on each
  side of every overrun exchange.

Per PB-718 AC(3) this is reported for a ruling before any fix is cut. The size, if ruled: tank
attacker pays `rawByte >> 1` points, infantry defender pays `rawByte` floored at −25, both
converted to cells at `allowance >> 1` exactly as PB-613 does elsewhere.

## What pins it

`web/test/nodes/pb718_overrun_hold_cost.mjs` stages the pair and grades:

- the beat round: `shot`×2 with `overrun: true`, both strengths fall, and one `overrun_hold` (both
  survived the exchange, which is exactly the held case);
- the hold round: exactly one `overrun_hold`, and strength, meter and `inactiveRounds` unchanged on
  both pieces;
- the deviation token `PB718-overrun-bill DEVIATION` with the measured `moveDebt` values, printed
  and **not** asserted (a fix must be able to land without reding the suite).

`web/test/mutants/pb718_overrun_hold_mutants.py` reds it: M-1 writes an `inactiveUntil` on the hold
(the readiness charge the exe does not make), M-2 takes 5 off the meter on the hold.
