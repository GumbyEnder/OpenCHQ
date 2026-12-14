# DISPOSITIONS - what each era's round-0 force is, and where that came from

`web/data/dispositions.json` is the round-0 force the port spawns (`server/dispositions.mjs` ->
`match.openingPieces`). Every number in it carries its source here. Two sections per file: the ARMY
(PB-633) and the AIR (PB-792). Both are read out of the original's own layout files,
`HQLAYOUT.<era><side>` in the licensed `COMMAND/` directory - the files the game itself opens.

```
era    file                         army           air                       tail
1918   HQLAYOUT.000 / .010          21 blue / 23 red   0 / 0                   0 / 0
1942   HQLAYOUT.100 / .110          29 blue / 31 red   7 / 9                   0 / 0
1986   HQLAYOUT.200 / .210          31 blue / 35 red   6 / 6                   1 / 1
2023   (no layout file)             0               0                        0
9999   (generated board)            0               0                        0
```

## 1. The army (PB-633) - MEASURED

1942 is the one era captured live: `notes/t013/orig-1942-round0.txt`, DOSBox 0.74-3, START A NEW
WAR / SGT. STAN STIL / 1942 / BLUE, dumped at the opponent's starting-money dialog before the first
pass (2026-11-13). 60 records, cell for cell, kind for kind. With both 1942 layout files renamed the
game prints CAN'T OPEN LAYOUT! and the unit array reads 0, so those files ARE the source of the
army. 1918 and 1986 were never captured live; their rows are the static read, and the same reader
reproduces all 60 captured 1942 records, which is why it is trusted there.

Format: 0x21-byte header (money big-endian at 0x1c, live count at 0x1e), then 7-byte records
`[kind][x hi][x lo][y][x hi][x lo][y]` - the cell written twice. Layout kind 0 infantry, 1 tank,
2 submarine, 3 cruiser, 4 carrier. Entrench is not in the file (1942's dug-in flags came from the
live `0x906` read), so the other eras open un-dug.

## 2. The air (PB-792) - MEASURED, static read

**The loader reads it, so the file has it.** `FUN_20b1_2688` (`decompiled.c` 14411-14505) reads the
header, then three counts in a row: army (`0x1e`), air (`0x1f`), tail (`0x20`). The air loop reads
THREE bytes per record and hands them to `FUN_1eb5_000c(5, 5, b0, b1, b2)` - verb 5 ("new unit"),
kind literal 5 (the aircraft row of the `0x906` table: 0 infantry, 1 tank, 2 submarine, 3 cruiser,
4 carrier, **5 aircraft**), then x hi, x lo, y. No kind byte, no second cell copy: that is why the
air frame is 3 bytes and the army's is 7.

**Byte accounting is exact in all six files** - `0x21 + 7*army + 3*air + 2*tail == file size`
(`tools/pb633_layout.py` asserts it, so a misread frame cannot quietly consume the wrong bytes):

| file | bytes | 0x21 + 7*army + 3*air + 2*tail |
|---|---|---|
| HQLAYOUT.000 | 180 | 33 + 147 + 0 + 0 = 180 |
| HQLAYOUT.010 | 194 | 33 + 161 + 0 + 0 = 194 |
| HQLAYOUT.100 | 257 | 33 + 203 + 21 + 0 = 257 |
| HQLAYOUT.110 | 277 | 33 + 217 + 27 + 0 = 277 |
| HQLAYOUT.200 | 270 | 33 + 217 + 18 + 2 = 270 |
| HQLAYOUT.210 | 298 | 33 + 245 + 18 + 2 = 298 |

**Every cell is a berth the board can base a plane at** - 28 cells in the four files that carry air:
22 on a city/capital site's own record cell, 3 one cell off it (the site paints a 3x3 block, D-026),
3 on that side's own carrier. Nothing is graded against bare terrain, and a wrong (x, y) window
would not land all 28 on berths.

| era | side | count | record cell | footprint (+1 cell) | own carrier |
|---|---|---|---|---|---|
| 1942 | blue | 7 | 5 | 2 (149,30 London; 183,26 Moscow) | 0 |
| 1942 | red | 9 | 7 | 0 | 2 (277,53; 255,68) |
| 1986 | blue | 6 | 5 | 0 | 1 (158,44) |
| 1986 | red | 6 | 5 | 1 (162,30 Berlin) | 0 |
| 1918 | both | 0 | - | - | - |

The rows land in `dispositions.json` in the shape a PURCHASE gives a plane - kind `aircraft`,
domain `land` - because the match's piece shape names land and sea only and `placement.layerOf`
makes a piece air by its kind (economy's `DOMAIN_BY_KIND` says the same for a bought plane).
Aircraft records carry no entrench bit and no strength; the port opens them at the config maximum
and ready (`inactiveUntil` absent, so `air.inactiveRounds == 0`).

**Manual context (not a count).** Manual **p.10**, tutorial Air Power section: the enemy has an air
unit at Bombay that is destroyed when the city is taken, and "the air strip is the most certain way
of destroying enemy air units." That is evidence the section exists and that the original's
scenarios start with enemy air. It is NOT the source of any number below: the tutorial is a
hand-built scenario whose layout file has not been identified, and none of the 1942 red cells is
Bombay (214,62).

### Still open (PB-792's DOSBox leg)

The counts above are a static read of the licensed files, not a live dump, so three things stay
labelled open until the DOSBox leg runs - this page deliberately does not mint a ledger row for
them (the generator counts that other word, and PB-787's re-cut bar is no renumbering). They are on
the PB-792 card and in the vault's Open RE Questions, Q87:

1. **The counts per seat at round 0** in a running 1942 and 1986 game. Method: Show Air Power (or
   the `0x1364`/`0x1382` arrays) at round 0, per seat, 1942 and 1986, no buys - 16 aircraft in 1942
   (7/9), 12 in 1986 (6/6). Any difference means the loader's air loop is reached under a condition
   this read does not model.
2. **The exact-cell berth.** 3 of the 28 cells are one cell off a site's record cell (149,30 vs
   London 148,30; 183,26 vs Moscow 183,25; 162,30 vs Berlin 161,30). The port's `airHomeSite`
   answers by EXACT cell, so those three planes read as homeless and take the no-home strike arm in
   `PB-788`'s dispatch. Method: in DOSBox, read `0x1382` for a plane placed at 149,30 - London (17)
   or the `0x80` "no home" shape - which settles whether the berth lookup is cell-exact or by
   footprint.
3. **The tail section (kind 6).** 1986's two files carry one 2-byte record each
   (`FUN_1eb5_000c(5, 6, (b0 & 0x7fff) >> 7, (b0 & 0x7f) << 1, (b1 & 0x7f) << 1)`); its packing is
   not the aircraft cell frame and is left raw. No card needs it yet. Method: disassembly of the
   kind-6 create path before anyone decodes a cell from those bytes.

## 3. How to re-read it

```
# the numbers, per era and side
python3 tools/pb633_layout.py --dir "/mnt/nas/Projects/Command HQ/COMMAND" --self-check

# the air section, cell by cell, with each cell's berth
python3 tools/pb633_layout.py --dir ... --air

# rewrite the aircraft rows + provenance in web/data/dispositions.json
python3 tools/pb792_air_rows.py --dir ... --apply
```

`--self-check` fails if the air frames stop adding up, if any air cell has no berth, or if the 1942
army stops matching the live capture. `web/test/nodes/pb792_starting_air.mjs` grades the committed
table (counts, shape, spawn, berth, empty eras) and, when the licensed tree is present, re-decodes
the bytes independently and checks the committed md5s; its mutant battery is
`web/test/mutants/pb792_starting_air_mutants.py`.
