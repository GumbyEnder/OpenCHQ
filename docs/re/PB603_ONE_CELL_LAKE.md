# PB-603 — can a land unit cross a one-cell inland lake? (78,41)

**Answered: yes, and not as a water crossing at all.** The cell at `(78,41)` is terrain id **3 = lake**,
and the walker's water class test is `class <= 2` (ocean, docks, shallows). A lake is counted as
ground, never as water, so neither the exe's one-cell water allowance nor the port's transport rule
is involved. No port change; no node pin is owed, because the port already answers the same way.

Sources read for this report: `modern/docs/ghidra/export/decompiled.c` (line numbers below),
`modern/extracted/exe/CHQ_unpacked.EXE` (file offsets are DS-relative + `0x328b0`), and the port at
`2258761`.

## The cell

`boardPayload()` from the shipped extract, this turn:

```
(78,41) = 3 lake, ringed by 8 plain on all eight neighbours
```

`docs/re/T016_TERRAIN.md:61` measures the same class independently (lake = 3 at `(194,36)`), and
`config/game.json`'s terrain block lists ids 0..15 with 3 = lake. So the cell is a lake, not an
ocean pocket: the "one-cell water" question Q33 measured at `(175,19)` (class 0) is a different
case and its answer is not what decides this cell.

## The function that tests the next cell's terrain for a land unit

`FUN_16ee_0728 @ 16ee:0728` (`decompiled.c:5425-5570`, size 684) is the straight-line walker. It is
called with `param_5 = 5` from the order/plot path at `decompiled.c:5775`, and the two branches are
the whole rule:

- `param_5 < 3` — the naval mode. `local_18` is a class ceiling (`0x10` for mode 2, `10` otherwise)
  and a cell above it returns 0 (`:5499-5501`).
- `param_5 >= 3` — the land mode, no class ceiling. Per cell it does three things (`:5503-5514`):
  - `*(int *)0xe2ae += *(byte *)(class + 0x11c)`, capped at 100 — the path-cost table;
  - `(char *)((2 < class) + 0xe7fa) += 1` — **class <= 2 increments `0xe7fa` (water), class > 2
    increments `0xe7fb` (ground)**;
  - the only hard rejection is `class == 0xe` when `param_5 < 5` (wasteland; the order path's
    `param_5` is 5, so even that is only a refusal at a different call site, which `move.mjs`'s
    `isRefused` mirrors).

`get_terrain_type(x,y)` returns 3 at `(78,41)`, so `2 < 3` is true: the cell is counted in
`0xe7fb`, charged `byte[0x11f]` (the lake row of the `0x11c` table), and never compared to a water
ceiling. **A single water cell cannot block a land leg in this routine, and a lake is not even that.**

The "truncation" people see near water comes from the caller, not the walker:
`FUN_107e_543a @ 107e:543a` (`:4218-4239`) falls back to the nearest reachable cell
(`FUN_107e_2cbe(x,y,10,1)`) only when `FUN_16ee_15d4` returns `0xff` **and** `0xe7fa != 0` **and**
the piece's kind nibble is `< 7`. For a lake `0xe7fa` stays 0, so the fallback cannot fire on this
cell at all: not a block, not a reroute, a plain crossing.

One more control from the same call site: `:5768-5774` only calls `FUN_16ee_0728(...,5)` when BOTH
endpoints read terrain `> 2`, i.e. the plot path itself treats "water" as `<= 2`. A lake endpoint
passes that guard like any other land cell.

## The port, file:line

- `web/server/move.mjs:104` — `const WATER_MAX_ID = 2;` (ocean, docks, shallows).
- `web/server/move.mjs:106-109` — `isWater(x,y)` is `id <= 2`, so `3` (lake) is **not** water.
- `web/server/move.mjs:463` and `:618` — the only terrain refusals on an order/transfer are
  `isRefused(...)` (id 14 wasteland) and `wastelandAt(...)`; `:616` refuses water only for a
  LAND TRANSFER, and it asks `isWater`, which is false at `(78,41)`.
- `web/server/move.mjs:129-133` `paceAt` → `landPace(id)` → `pathCostFor` charges the lake row; no
  water branch is reached for a lake.

So the port crosses a one-cell lake exactly as the exe does: the piece stands on the cell, pays the
lake's own path cost, and is never converted to a transport (`syncTransport` at `:119-125` keys on
the same `isWater`).

## Why nothing is fixed and no pin is added

The card's third arm is conditional on the port differing. It does not. The port's DELIBERATE
deviation is the other case — real water (`class <= 2`) inside a land leg, where the exe permits a
one-cell crossing at extra cost (Q33, `docs/re/MOVEMENT.md:451-521`, measured live at `(175,19)`)
and the port refuses/boards a transport (T-004, PM 3495 item 2: keep the deviation, pending Q37 for
two-cell and wider gaps). Nothing in this card touches that ruling, and Q37 stays open.

If a pin is wanted later, the two cheap assertions are `isWater(78,41) === false` and "a land order
onto `(78,41)` leaves `piece.transport` false and the piece standing on the cell" — that is a guard
on `WATER_MAX_ID`, not a new rule.
