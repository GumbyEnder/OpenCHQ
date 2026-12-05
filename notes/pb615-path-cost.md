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

The walker refuses a class 3/4 route whose costs sum to 100 (`FUN_16ee_0728`); every other id costs
0. The config already carries these four numbers (`terrain.pathCost`, limit 100) and
`rules.pathCostFor` (rules.mjs:246-249) reads them through `terrainTables().costById`.

## 2. Lake is not water to the walker

The walker's water test is the terrain CLASS, not the id: class <= 2 (ocean 0, docks 1, shallows 2)
counts in `0xe7fa`, class > 2 in `0xe7fb`. Lake is class 3. So:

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
