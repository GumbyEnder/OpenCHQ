# ECONOMY.md — money, oil and the per-round budget (T-033)

Sources are the Ghidra export at
`/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c` (line numbers below are
that file) and the manual page numbers the PM cites. Anything the code does not settle is marked as
such rather than filled in; the sweep row this sentence minted is RETIRED (PB-733, ledger R-14)
because a policy sentence is not a claim about the exe.

## Where the numbers live (DS slots, per side, word-sized)

| Slot | Meaning | Written by |
|---|---|---|
| `DS:0x1446[side]` | oil **reserve** (what is held) | setup `3000` (`20b1:0b46`, 13140); recompute `10000` for scenario < 2 (4700); clamped `0..10000` (4876-4883) |
| `DS:0x144a[side]` | **In** — production | `max(1, wells) * 200` (4704-4710, and `FUN_15f4_0e7a` 5068-5072) |
| `DS:0x1452[side]` | **Out** — consumption | `cities * 50 + 200` (4723); setup form `(cities + bases) * 50 + 100` (`20b1:0b46`, 13145) |
| `DS:0x144e[side]` | In **paid this round** (what the monitor's third column draws) | 4759-4763, 5099 |
| `DS:0x1456[side]` | spend accumulator between passes | 4712-4720 |

`FUN_3711_031a` (monitor, 30843-30909) draws In, Out and paid-In as **value / 125**, with the
reserve drawn as **value / 250** (one bar per 250, rounded up past 125 remainder) and caps the
columns at 30 (`0x1e`). The monitor draws these columns **only for scenario index >= 2** (30855:
`if (local_4 < 2)` takes a different, text-only screen). Scenario index is `DS:0x19e`, set from
the menu at 13103 and defaulted to 2 at 13106.

## Era gating — 1918 and 1942 do not run short

`FUN_15f4_0664` opens its per-side loop with

```
if (*(uint *)0x19e < 2) *(undefined2 *)(local_1c * 2 + 0x1446) = 10000;   /* 4699-4701 */
```

so for the first two scenarios the reserve is rewritten to the 10,000 cap **at the top of every
round**, before anything is charged. Together with the monitor's `local_4 < 2` branch that is why
1918 and 1942 display no oil columns and never stall on oil.

- Code reading: **1918 and 1942 do not use oil as a constraint.** MEASURED by disassembly only.
- Live monitor capture for those two eras: still owed, and it is the one open item on this page. The
  exact experiment is written in the ledger (PB-733, row R-15): 1918 Blue at speed 1,
  `bp 15f4:0664` then `d ds:1446` at each round top expecting both words `0x2710` (20/20 over ten
  rounds), `bp 3711:031a` expecting the text-only branch at `:30855` with no In/Out columns (10/10),
  the same at 1942, and the 1986 control that must show neither.

## The 2023 opening (PB-681 / PB-683)

Measured, not inferred, on the shipped board at `c4e1288` and re-measured at the PB-676 literal
`baaafdd` (probe `tools/pb683-probe.mjs`, `/mnt/nas/host-ops/openchq/pb683/probe2.json`): **both
seats open 6 type-5 fields and 5 paying cities, so In = max(1,6)*200 = 1200 and Out = 50*5 + 200 +
20*0 = 450** (4704-4710; `FUN_15f4_0e7a` 5055-5101), with the reserve at its 10000 cap and 600 000
cash.

**CORRECTION (PM 14685, room 13922):** the "2023 blue opens In 600 against a fixed bill of 800"
sentence was the **PB-631 soak fixture's own inputs** (its `destitute` block: In 600 / fixed 800),
not the live 2023 board. The live board opens In 1200 > Out 450. PB-636's "2023 opens unwinnable"
premise is retired by that measurement; PB-683's 60-round run (3 seeds, both seats) measured 58 buys
and 13/52/22 blue + 2/16/27 red orders per seat with 0 refusals, so the 2023 AI neither stalls nor
under-buys the way the 1918 pass does.

## Per-round order of events (the shortage order)

`FUN_15f4_0664 @ 15f4:0664` (4669-4896), in file order:

1. **In** = `max(1, wells) * 200`; **Out** = `cities * 50 + 200` (4698-4723).
2. Available = `reserve + In - spend` (4711-4720, `DS:0x1456` is the spend carried in from the
   passes of the previous round).
3. **Income penalty first.** If Out cannot be paid out of available, the unpaid share is taken off
   the *city count* (`local_e`), by 32-bit division at 4735-4740, scaled `3/2` and clipped to the
   city count for scenario > 3 — which is 9999 alone, since 2023 is index 3 and the test does not
   select it — at 4737-4739 (decompiled.c :4737; room 12084). The penalty percentage is stored for the
   monitor at 4744 and a warning is sounded at 4746-4755. **Cities stop producing income.**
4. **Then the per-unit spend** is applied by the pass loop and by `FUN_15f4_0d7e`:
   - `5` per moving piece per pass (4798),
   - plus the per-kind allowance `DS:0x19a6[kind]` for kinds `< 5` (4803): `0,12,24,0,0` for
     kinds 0-4, i.e. **entrenchment/transport 5, infantry 17, tank 29** per pass,
   - `20` per air mission / air record (4839, the 30-slot loop at 4819-4844),
   - `2` for the kind-8-ish row at 4850.
   When a charge cannot be paid the routine returns 1, the side is flagged, and that piece gets no
   movement budget: **units stop moving**, and **planes cannot fly**.
5. `Out` is recomputed with the reduced city count, clamped down to what was available, and the
   reserve becomes `available - Out` (4759-4764).
6. A side that could pay exactly nothing is flagged; at 4864-4870 a flagged side's reserve is
   **forced to 0**. Otherwise the reserve floor is `0x28` (4770) and the ceiling 10,000 (4879).
7. `FUN_15f4_0d7e @ 15f4:0d7e` (4989-5016) is the charge itself: it adds the amount to **Out**,
   and unless the game is replaying, subtracts it from the reserve and adds it to paid-In.

So the order is **income → movement → aircraft**, and the effects are cumulative in the same round.

## Ships

The manual (p.36, and p.27's "ships use none") says ships use no oil. In the code every moving
piece pays the `5` base through `0d7e(5)` at 4798, and sea kinds (5/6 in the allowance table,
`DS:0x19a2` for their pace) take no per-kind allowance on top. The live side was measured: RE-E5 in
DOSBox 1986 Blue ordered one submarine one leg, raised the port's Out 1812 -> 1817 (the original's
opening frame is 1870/820, PB-659) and cut that round's reserve delta by exactly 5 (capture
`docs/re/evidence/re5/`, numbers in `docs/re/ECONOMY_RE.md`). Code and measurement agree, and PB-733
rules the row on the bytes (ledger R-16): `FUN_15f4_0d7e` `:4998-4999` adds the amount to Out, and
`FUN_15f4_0664` `:4798` charges the 5 base before the `kind < 5` gate at `:4802`, so a sea kind can
never pick up a per-kind allowance on top. The running code contradicts
the manual, so the code wins: **the remake charges ships the 5 base.** `moveCostByKind` has no ship
entry, so `orderedPieceCost` (`web/server/resources.mjs`) falls through to `moveCostPerCell` = 5, and
`web/test/nodes/t033_oil.mjs` pins it (PB-661 moved the charge to one bill per ordered piece per
round — see the PB-661 note below). `config/game.json` `resources.fuel.shipKinds` is `[]`
**on purpose** — it was the free-ship exemption list, so empty is the "no exemption" state; the
`_shipNote` field carries the capture. Ships bill the 5 in every era: 1918/1942 pin the reserve every
round (`oilUsesReserve` false) so the 5 can never shorten them, but the charge still lands on Out
(PB-661 r2, §"the charge is per ORDER"). This is the doc's one
code-vs-manual conflict, and the code side is the remake's behaviour.

## What the remake runs

`config/game.json` `resources.fuel`: `reserve 3000`, `reserveCap 10000`, `reserveFloor 40`,
`inPerWell 200`, `inMinWells 1`, `outPerCity 50`, `outBase 200`, `perPiece 2`,
`moveCostByKind {infantry 17, tank 29, transport 5}` with `moveCostPerCell 5` as the no-entry
fallback (that fallback is what a ship pays — see §Ships), `airMission 20`, `shipKinds []` (empty
on purpose, the free-ship exemption list), `freeEras [1918, 1942]`, `incomePenaltyEraScale {9999:
1.5}` (scenario > 3 = 9999 only; decompiled :4737, room 12084).

**DELIBERATE DEVIATION — RETIRED by PB-661.** The original charges 5 + the type allowance once for
each piece flagged 0x40 (dest != pos) in `FUN_15f4_0664` (4798/4803); the remake used to charge that
sum per cell entered, because it has no pass cursor. PB-661 removed the per-cell debit and bills one
ordered piece once per round (`oilFlow` -> `orderOut`), so the port's frequency now matches the
original's and distance walked no longer multiplies the bill. PM 14396 s2 / 14405 s3, frodo 14399.

Implementation: `web/server/resources.mjs` (`oilFlow` with `orderOut`, `orderedPieces`,
`orderedPieceCost`, `oilReadout`, `spendOil`, `settleOil`, `oilIncome`), `web/server/move.mjs` (the
side-level `oil_hold` stop, labelled an APPROXIMATION), `web/server/air.mjs` (20 before a mission
leaves), `web/server/economy.mjs` (`oilIncome` applied to the payday), `web/server/view.mjs` (`oil`
and `foeOil` on the seat), `web/public/command.mjs` + `app.js` + `app.css` (In/Out/reserve chip, red
`oilshort` warning, Ctrl+V Alternate Function).

## PB-661 — the charge is per ORDER, not per cell

Static read of the 1986 build (frodo 14399) and the PM's ruling (14396 s2, 14405 s3): `FUN_15f4_0664`
walks the units with flag 0x40 set — set at `15f4:4522` whenever dest != pos — and charges 5
(`15f4:4798`) then the piece's own allowance `0x19a6[type]` (`15f4:4803`) for each of them, once per
round. The movement path never reads the reserve; the `2 per unit` at `15f4:4850` is a standing line,
a different term. The port now mirrors that: `oilFlow` carries `orderOut` = sum over pieces with a
live path of `orderedPieceCost`, `oilAllocation` pays it after cities, flags and the 2/unit term, and
`advance()` debits nothing. The PB-659 opening-frame pins do not move: round 0 has no orders.

Still an APPROXIMATION, UNVERIFIED against the original: `movementBlocked` stops a whole side when
its single meter is dry. The original has one meter per piece (an unpaid piece keeps stepping while
its own meter covers its country's step cost, halts at the floor -25, keeps its orders, and Out keeps
billing). PB-670 gives pieces their own meters and retires the side-level stop.

### PB-661 r2 — the free-era test belongs on the STOCK, not the PRICE

Re-cut after frodo's gate at `9b66007` (room 14552) measured 1942 Blue: an ordered infantry billed
`+0` where `5 + 12 = 17` was required, and a tank `+0` where 29 was required, while 1986 Blue read
+17/+29 at both one and three cells. Cause: `orderedPieceCost` returned 0 whenever
`oilUsesReserve(era)` was false, so the ordered term never reached Out in 1918/1942.

The disassembly settles it. `FUN_15f4_0d7e` (decompiled.c 4989-5014) is the charge routine every
term goes through:

```
piVar1 = &0x1452[side];  *piVar1 += amount;      /* Out, unconditional */
if (*(int *)0x1478 == 0) {                        /* only the STOCK move is gated */
  ... reserve 0x1446 -= amount; 0x144e += amount;
}
```

It writes Out **before** it reads the reserve, in every era. The 4699-4701 write
(`if (0x19e < 2) 0x1446[side] = 10000`) is one line earlier in the same per-side loop, at the top of
the recompute: it guarantees the side cannot run short, and it does not remove the Out terms charged
later in that pass. So `orderedPieceCost` is now era-blind, `settleOil`'s free-era early return
(`held = cap`) is untouched, and the 1942 reserve stays pinned at 10000 while Out bills 5 + rate.
Round 0 still bills 0 (no orders), so no PB-659 pin moves.

What the original's **page** shows in a free era is not a question the binary answers: the monitor
`FUN_3711_031a` takes the `local_4 < 2` text-only branch (30855-30861) and draws no In/Out columns
at all for 1918/1942. The port's free-era readout is therefore a port choice laid over the original's
own flow; grading it goes to the flow (`oilFlow`), not to the page. Pins: `pb661_order_bill.mjs`
arm `PB661-free-era`, `t033_oil.mjs` §7, mutant `M-4-free-era-zeroes-price`.

## Open

- Live 1918/1942 monitor capture (DOSBox) — the only UNVERIFIED item in the era gating.
- Per-piece meters and the dry floor -25 — PB-670; until then the dry stop is side-level (PB-661).
- `DS:0x1446` was listed as Q29 "3000, unknown" before this task; it is the oil reserve, and the
  3000 is the setup value, not money.
