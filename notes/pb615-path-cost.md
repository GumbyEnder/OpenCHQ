# PB-615 — DS:0x011C path costs, and why the tank crossed the lake at (78,41)

Read 2026-12-05 from `modern/extracted/exe/CHQ_unpacked.EXE` (`file = 0x328b0 + DS`) and the Ghidra
export. Branch `pb615-path-cost` off `74a2186` (the served web tip).

## 1. The table, dumped

`DS:0x011C` = file `0x329cc`, 16 bytes:

```
00 00 00 00 00 00 00 00 00 00 00 03 09 0d 4d 00
```

| id | terrain | cost | id | terrain | cost |
|---|---|---|---|---|---|
| 0 | ocean | 0 | 8 | plain | 0 |
| 1 | docks | 0 | 9 | forest | 0 |
| 2 | shallows | 0 | 10 | mountain | 0 |
| 3 | **lake** | **0** | 11 | desert | 3 |
| 4 | capital | 0 | 12 | jungle | 9 |
| 5 | base | 0 | 13 | polar | 13 |
| 6 | city | 0 | 14 | wasteland | 77 |
| 7 | oilfield | 0 | 15 | facility | 0 |

Four ids are non-zero (desert 3, jungle 9, polar 13, wasteland 77); the other twelve are 0. A route
graded with `param_5` 3 or 4 is refused when the accumulated cost reaches 100 (`FUN_16ee_0728`).
The config already carries these four numbers (`terrain.pathCost`, limit 100) and
`rules.pathCostFor` (rules.mjs:246-249) reads them through `terrainTables().costById`.

## 1.1 The consumer of `DS:0x011C`, and what a cost of 0 does there

The per-tick pass `FUN_15f4_0002` calls the walker once per slot at `decompiled.c:4527`
(`local_18 = FUN_16ee_0008(*0x147a, 0)`). `FUN_16ee_0008 @16ee:0008` (export 5105-6000) validates
the held destination and the next waypoint by calling `FUN_16ee_0728 @16ee:0728` (export
5425-5620) at `decompiled.c:5153` and `:5162`. `FUN_16ee_0728` is the function that reads the
table as a path cost:

- `:5473` — entry cell: `*0xe2ae = *(byte *)(terrain_id + 0x11c)`.
- `:5510`, `:5543` — the two Bresenham arms, once per intermediate cell:
  `*0xe2ae += *(byte *)(terrain_id + 0x11c)`.

Every read is an addition into `0xe2ae`. The routine's only tests on the running total are:

- `:5511-5512`, `:5544-5545` — `if (100 < *0xe2ae) *0xe2ae = 100` (saturate).
- `:5565` — `if (*0xe2ae == 100) return 0` (the refusal; return 0 means no route).
- `:5516`, `:5549` — `if (param_5 < 5 && terrain_id == 0xe) return 0` (wasteland, id 14, is
  refused independently of its 77 cost).
- `:5520`, `:5553` — `if (terrain_id < local_10) return 0` (an id floor; 0 for the land case).

No read compares the byte itself to 0. A 0 byte adds nothing: it cannot reach the 100 refusal and
it is not a wall. **0 means free, not impassable.** The other two consumers of the table do the
same — `FUN_16ee_15d4 @16ee:15d4` at `:6161` and `FUN_16ee_1882 @16ee:1882` at `:6281`, `:6287`
both only add the byte into a total; neither branches on it.

Callers of `FUN_16ee_0728` besides the walker: `FUN_16ee_09dc` `:5622`/`:5636`, `FUN_16ee_0dfc`
`:5775`/`:5803`, `FUN_16ee_107a` `:5863`/`:5869`/`:5887`, the AI planner/scorer `FUN_107e_065c`
`:1035`, `FUN_107e_0fa4` `:1529`, `FUN_107e_307a` `:2927`, and the 0x54x0x54 distance-matrix builder
`FUN_2dca_01c0 @2dca:01c0` `:24522`.

The 0 worth distrusting does exist, but one level out: `FUN_16ee_0728` **returns** 0 for "refused",
and `FUN_2dca_01c0` stores that return straight into the matrix at pointer `0xc394` (no 0x80 far
bit). Matrix readers mask `& 0x7f` and compare it as a distance (`:918`, `:1115`), so a refused pair
reads as distance 0 in that matrix. That is the function's return sentinel, not the table's
meaning; the table byte 0 is free.

## 2. Lake is not water to the walker

The walker's water test compares the terrain **id**, not a separate class table: for the land grade
`FUN_16ee_0008` sets `param_5 = 3` when the piece's kind nibble is < 7, the destination
`get_terrain_type` is > 2, and the line is shorter than 0x65 (`decompiled.c:5146-5151`), then calls
`FUN_16ee_0728` with it (`:5153`). The id-3 lake passes the `> 2` test, so a land unit is graded on
it as ordinary ground. In the same routine the class counters split on `2 < id` (`:5513-5514`,
`:5546-5547`), which is why lake (id 3) counts in `0xe7fb`, not the `<= 2` water half in `0xe7fa`.
So:

- the path-cost byte for lake is 0 (same as plain),
- a land piece stepping onto lake never takes the cargo transform (`FUN_16ee_0008` only boards on
  `get_terrain_type < 3`),
- the crossing costs one beat like any open cell.

**Manual p.21 says lake is full sea** ("units cross water by transport"). The exe contradicts the
manual here, and the port already agreed with the exe: `move.mjs` `WATER_MAX_ID = 2` (move.mjs:104)
with `isWater(x,y) = id <= 2`, and `config.terrain.crawlPace.manualConflict` records the same
reading. The 2026-11-23 play-test tank crossing the one-cell lake at (78,41) — terrain id 3 —
is EXE-CORRECT. No port change, so no parent-red/tip-green: the AC's "fix if the port lets land
units cross water the exe forbids" does not fire, because the exe does not forbid it.

## 3. Pinned

`web/test/nodes/pb615_path_cost.mjs`:

- every id 0..15 graded against the dumped byte (and a past-the-table id costs 0),
- the limit is 100,
- an INFANTRY ordered 77,41 -> 79,41 stands on the lake cell for one round, is not cargo, and walks
  off the far side,
- a TANK does the same order in one round (two cells), never carries the cargo flag.

## 4. What is still open

The manual/exe conflict is decided in the exe's favour and recorded; if the PM wants the manual to
win instead, that is a PORT DECISION with a config lever (`WATER_MAX_ID` / a lake row), not a
fidelity fix. Nothing else on this card is unmeasured.
