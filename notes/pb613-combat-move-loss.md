# PB-613 — the exchange's move-point bill: attacker and target, raw byte, land kinds only

Read 2026-12-05 against `/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c`
(49,686 lines) and the dumped tables in `modern/extracted/exe/CHQ_unpacked.EXE`
(`file = 0x328b0 + DS`). Manual p.22: "When a unit attacks or is attacked, some of its movement
ability is lost. Units that are heavily engaged can become 'pinned'." Manual l.755: sea units are
never pinned — the same land-kinds-only shape the dump has.

Branch: `pb613-move-loss`, cut off the chain tip `74a2186` (PB-608 re-cut → 609 → 610 → 612), which
is what `refs/heads/web` answered at `abf04ed` plus this queue's commits. Nothing live moved.

## 1. The two stores

`FUN_194c_000e @ 194c:000e` (the one exchange, decompiled.c 7020-7133):

```
:7033  bVar3 = byte[targetKind + attackerKind*9 + 0x18f0]   # the RAW matrix cell
:7034  uVar8 = bVar3
:7035  local_8 = uVar8                                      # damage starts at the raw cell
:7036-7093  cover, flank/rear, shore cap   -> all of them scale local_8 ONLY
:7095  if (0 < (int)local_8):                               # a shot that lands
:7096    if (uVar5 < 5):                                    # attacker kind
:7097      uVar7 = uVar8                                    # THE RAW CELL, not local_8
:7098      if (uVar5 == 2) uVar7 = bVar3 >> 1               # tank pays half
:7102      attacker[0x6fe] -= uVar7                         # no floor on this store
:7113    FUN_194c_03ba(target, local_8, uVar8, sound)       # 3rd arg = the target's move cost
```

`FUN_194c_03ba @ 194c:03ba` (7175-7223):

```
:7180  strength after the hit; return (no move-point store) when it is < 1
:7197  if (target kind == 2) param_3 = bVar3 >> 1             # param_3 came in as uVar8
:7198  local_4 = target[0x6fe] - param_3
:7199  if (local_4 < -0x19) local_4 = -0x19                   # floor -25, target only
:7201  if ((target kind & 0xf) < 5) target[0x6fe] = local_4   # land kinds only
```

So: the bill is the RAW cell byte in both directions, halved by a shift for a tank, with no cover or
flank scaling; the attacker's store has no floor, the target's is floored at −25; both writes are
gated on `kind & 0xf < 5`, so cargo (kind 5/6) and the hulls (7/8/9) never pay; a killing hit pays
the attacker but not the target.

## 2. The budget the bill is paid from (already in the config)

`0x6fe` is the per-piece pass budget, refilled from `DS:0x19a6` when the 100-slot pass wraps
(PB-610) and spent at one cell = `byte[0x19a6 + kind] >> 1` (decompiled.c 4589). Both tables are
already dumped: `config.measured.pieceTable.kindAllowance` =
`[0, 12, 24, 0, 0, 36, 36, 40, 40, 40]`. So one cell costs 6 points for infantry, 12 for a tank,
20 for a hull; kinds 3 and 4 carry a zero budget and cannot move at all.

## 3. How the port pays it

The port's movement credit is a CELL count (`move.mjs`: infantry 1, tank 2, hull 3 per round; a
pace-2 cell costs 2), so the conversion is the exe's own one-cell price:

```
bill_points  = kind < 5 ? (kind == 2 ? rawByte >> 1 : rawByte) : 0
bill_credits = bill_points / (kindAllowance(kind) >> 1)
```

- **One round, then gone.** The exe refills `0x6fe` at the top of every pass, so a bill cannot
  compound: a piece that is shot at but not walking next pass starts clean. The port stamps each
  bill with the round (`piece.moveDebt`, `piece.moveDebtRound`) and `moveDebtCredits()` spends it
  once, only on the round right after, then drops it. A stale stamp pays nothing.
- **The floor is order-independent here.** The exe's floor lives on the target store, and the
  attacker store has none, so the stored value's final depth depends on which write ran last
  inside one pass. The port has no per-shot order to replay (phase-major tick, D-032), so the
  floor is applied to the piece's ONE accumulated store: at most `allowance + 25` points per
  round. That is the only bound the original ever puts on a land piece's budget.
- **The bill costs the round's EXTRA cell, never the first.** In the exe a piece moves before it
  fires (FUN_15f4_0002: the walk at :4527, the exchange at :4545), so a bill can never take back the
  cell it already walked, and the budget is refilled at the top of every pass. The port caps the
  billed credit at `rate - 1`: a tank (rate 2) billed 13 points walks one cell instead of two; an
  infantry (rate 1) is unaffected. Without the cap every engaged tank stalled and the tank overrun
  (p.9) vanished from a seeded bot run (PB-380's arm: no "Overrun." kill in 70 rounds, seeds 1-3,
  against r18 on the parent); with it the run overruns again at r26 and the mechanic survives.
  The exe's other half — a piece billed BEFORE its own slot loses that pass's cell, infantry
  included — is NOT modelled; the port has no per-shot order under D-032. A DOSBox leg that fires
  one shot before a target's slot is the way to settle it.

Pinned by `web/test/nodes/pb613_move_loss.mjs` (arithmetic, the halving, the kind gate, the floor,
the one-round expiry, resolve-level bills for land/land, sea/sea, cargo ashore and a killing hit,
and two movement arms through `advance()`).

## 4. Evidence of record

| What | Where |
|---|---|
| pin | `web/test/nodes/pb613_move_loss.mjs`, `ONE_CTX_OK`, rc 0 |
| mutants | `notes/pb613-mutants.log` — M-1 (the covered value billed instead of the raw cell) and M-2 (the `kind < 5` gate dropped, so hulls pay), both red as required |
| parent red | the same pin on the parent `74a2186`: `does not provide an export named 'moveLossPoints'`, rc 1 (import red, named) |
| suite | `notes/pb613-suite.log` at the tip: 390 passed, 0 failed, 0 skipped, WEB_OK, SUITE_RC=0, md5 a2e5b3be |
| integration | `pb380_one_loss` (the seeded 1942 bot run's overrun arm) green at this tip; red at the parent only while the bill was applied to the whole round (see §3) |

## 5. Open questions this card does not settle

- **The per-shot effect on pacing is a port mapping, not a measured number.** The points -> cells
  rate is the exe's own cell price, but the browser round is 5 s and the exe's pass cadence is
  speed-dependent (PB-610). A DOSBox leg that fires one shot and times a tank and an infantry over
  the same 10 plains cells would settle the observable delay. Until then the effect is
  `UNVERIFIED` as a pacing figure, while the arithmetic above is read off the dump.
- **Slot order.** In the exe a piece that has already taken its cell this pass can still be billed
  after it moved; the port bills at the end of the round and pays next round. That is D-032's
  phase-major deviation, not a new one.
