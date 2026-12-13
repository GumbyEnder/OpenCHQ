# DOSBox derivations behind the runbook (PB-743b)

Every `seg:off` in `docs/re/DOSBOX_RUNBOOK.md` that PB-743b added is derived here, from the Ghidra
export `docs/ghidra/export/decompiled.c` of `CHQ_unpacked.EXE`, **md5 547f99f9** (1,595,959 bytes,
49,686 lines, read 2026-12-11). The addresses are the function heads the export prints
(`/* ==== FUN_xxxx_yyyy @ seg:off (...)`), so each one is checkable against the same file: search the
`FUN_xxxxxxxx` name, read the header's `@ seg:off`, then read the line span this note names.

This note exists because the runbook's node refuses a breakpoint no cite backs, and it refuses the
book itself as a cite (a book that could back its own addresses would grade nothing). The addresses
live here; the line numbers live here; the runbook only spends them.

## R-33 - the sea lane route (FUN_16ee_0008, FUN_16ee_0728, FUN_16ee_107a)

- The lane tables are the same bytes the port reads: the 151 waypoints at `DS:0x3356` (x) and
  `DS:0x3484` (y), with the group/slot/edge tables the port's `web/server/lanes.mjs:1-35` names from
  the same base. The exe indexes them with a per-piece waypoint byte at `0xb0e`
  (`decompiled.c:5159-5161`), and refuses an index `>= 0x98`.
- The ship's per-pass step is `FUN_16ee_0008 @ 16ee:0008` (`decompiled.c:5105-5330`). Kinds above 4
  take the `:5140-5156` branch: current cell `0x1b6`/`0x286`, order cell `0x96e`/`0xa3e`, and
  `FUN_16ee_0728(current, order-cell-or-waypoint, mode)`.
- `FUN_16ee_0728 @ 16ee:0728` (`:5425-5540`) is a Bresenham walk from the current cell to the target
  cell, cell by cell, returning 0 when a cell fails the mode's terrain ceiling (`:5494-5497` is the
  `param_5 < 3` arm; `:5506-5514` the elevation cost arm).
- `FUN_16ee_107a @ 16ee:107a` (`:5841-5900`) is the planner that decides WHICH cell is the target
  for that walk: it tests the direct walk to the order cell (`:5863-5866`) and, when that fails,
  builds the lane chain (`:5874-5890`) and writes the waypoint as the path end; when the direct walk
  succeeds it writes the order cell as the path end (`:5897-5898`, `*(0x426) = *(0x96e)`).
- What this settles: the order cell is an END POINT the planner writes, never an extra anchor
  appended after a waypoint, so the chain cannot pass a destination and come back to it as a matter
  of construction. What it does not settle: whether a lane route can pass OVER the order cell while
  walking to a waypoint that lies beyond it - that is a property of a particular map and order, and
  the runbook's run watches the per-pass cell list for exactly that.

## R-53 - the d7e permutation and the local_a ladder (FUN_15f4_0608, FUN_15f4_0598, FUN_1eb5_0eae)

- `FUN_15f4_0608 @ 15f4:0608` (`decompiled.c:4636-4663`) is the filler: `d7e[i] = i` and `de2[i] = i`
  for 100 slots (`:4646-4647`), then 100 calls of `FUN_15f4_0598()` (`:4650-4654`), then
  `de2[i] = d7e[i]` (`:4656-4658`). It is called at match setup only: `:13328` and `:15249`, each
  immediately before the setup pass `FUN_15f4_0664`.
- `FUN_15f4_0598 @ 15f4:0598` (`:4610-4634`) is one transposition: two `FUN_2724_0031()` draws, each
  reduced below 100 by repeated subtraction of 100 (`:4620-4625`), the swap of `d7e[a]`/`d7e[b]`
  (`:4626-4628`), and the two draws parked at `DS:0x1488` / `DS:0x148a` (`:4629-4630`).
- It is called once per pass from the pass body (`:4501`), and the same pass picks its piece with
  `0x147a = DS:[0x147c + 0xde2]` (`:4506`): the walk order is the `de2` snapshot, the gate draws on
  the still-moving `d7e`.
- The ladder (`FUN_1eb5_0eae @ 1eb5:0eae`): `local_a = 0x14` (`:12124`), then `local_a += 0x14` for
  every set bit of `local_1c` as it is shifted right eight times (`:12126-12132`). So
  `local_a = 20 * (1 + popcount(local_1c & 0xff))`, not `20 * popcount`. The four bits that can be
  set by then are `4` (`:12055`, a site inside the blast), `0xc` (`:12059`, that site being the
  acting side's), `1` (`:12119`, the per-side counter read zero) and `0x10` (`:12122`, no air loss) -
  so the ladder takes the values 20, 40, 60, 80, 100.
- The gate is `DS:[country + 0xd7e] < local_a` (`:12135`), over the 38-country sweep whose bound is
  `CMP [BP-0x14],0x26` (`:12133`, the `1eb5:1269` the port's `web/server/aftermath.mjs:33` already
  cites), with the two belligerents skipped (`:12134`), the nudge gated on `(rank & 1) != 0`
  (`:12148`), the owner flip gated on `rank < local_a / uVar10` (`:12181`) and the site flip gated on
  `(subtype & 7) == 4 && rank < local_a` (`:12229`).
- What this settles: the rank is a per-country constant for the pass (one transposition per pass, a
  full shuffle per match start), and the ladder has a base 20 the port's sentence does not mention.
  What it does not settle: whether `FUN_2724_0031`'s stream matches the port's, which the run's
  dumped `d7e` blocks compare directly.

## R-63 - the CAP's edge word (FUN_1ac5_1156, FUN_1ac5_1206, FUN_1c0d_0cb4)

- `FUN_1ac5_1156 @ 1ac5:1156` (`decompiled.c:8830-8855`) opens with `local_4 = 0x19` and zeroes it
  when the DEFENDER's status byte has bit 8 (`:8838-8840`), then writes low nibble `1` into both
  planes' `0x1364` (`:8841-8842`), adds 4 rounds to the defender (`:8844`), and branches on
  `DS:0x148a` against that word: `< word` returns 0 with no message (`:8845-8847`), `0x31 < roll < 0x4b`
  messages the defender and returns 0 (`:8848-8851`), `word == 0 || roll < 0x55` messages the
  attacker and returns 2 (`:8853-8855`), everything else returns 1.
- `FUN_1ac5_1206 @ 1ac5:1206` (`:8863-8905`) is the search: 30 slots (`:8892`), the least squared
  distance starting at 0x65 (`:8866-8868`), a candidate without bit 8 having its distance DOUBLED
  (`:8882-8885`), and a chosen candidate without bit 8 refused with a message (`:8897-8900`).
- `FUN_1c0d_0cb4 @ 1c0d:0cb4` (`:9555-9561`) ADDS to the low nibble of `0x13a0` and clamps at 0xF.
  The ready bit is the nibble's zero test in the round pass (`:4825-4835`): bit 8 is cleared while
  the nibble is non-zero (`:4829-4830`) and set when it reaches zero (`:4832-4833`).
- What this settles: the "less effective" CAP is a THRESHOLD word, 0x19 for a plane that is not
  ready and 0 for one that is - not a multiplier, and the away plane is also found at twice its
  squared distance. What it does not settle: whether the image behaves as this body reads on a map of
  the runbook's choosing, which is what the run's two arms compare.

## R-67 - the garrison pin reads a PIECE record (FUN_107e_1ace, lookup_terrain_type)

- `FUN_107e_1ace @ 107e:1ace` (`decompiled.c:1783-1818`) requires, in one chain: own owner byte
  (`0x906 & 0xc0 == 0xe942`), the order bit `0xc46 & 0x40 != 0` (`:1800`), not moving
  (`[slot*2 - 0x3650] & 0x400 == 0`, `:1801`), the destination equal to the current cell
  (`0x96e == 0x55e` and `0xa3e == 0x62e`, `:1802-1803`), and then the record at that destination
  cell from `lookup_terrain_type(x, y)` (`:1804-1806`) with `0xc46 & 0x58 == 0` (`:1805-1807`) and
  `0x4f < 0x89e || 0xc46 & 0x80` (`:1808`). On the first match it sets `0xcae |= 4` and returns 1
  (`:1816-1817`).
- `lookup_terrain_type @ 188b:00d2` (`:6380-6404`) scans the 100 PIECE slots and compares `0x906`
  (owner), `0x1b6` (x) and `0x286` (y); it returns a piece slot or 0xff. There is no site array in
  it, and `0x89e`/`0xc46`/`0x906` are the unit-record offsets `docs/re/STRUCTS.md` lists.
- The `0xcae` bit 4 that the pin sets is read at `:3716` (`FUN_107e_3bd0`: `0xc46 & 0x40 == 0` and
  `0xcae & 4 == 0` before the new-destination / re-path arms), so the pin's only residue is the AI's
  own pass - no panel, label or sound reads it.
- What this settles: the `0x58` and `0x80` bits belong to the STANDING PIECE, and the site under the
  cell takes no part in the chain. What it does not settle: whether the pin is observable as an
  action spent on a real turn, which the run's stacked-cell setup measures.

## R-72 - where an away plane's record sits at a capture (FUN_1ac5_09c4, FUN_1c0d_02ce)

- The air table is 30 slots of `0x1364` (owner | 0x40/0x80 | bit 8), `0x130a` (x), `0x1346` (y),
  `0x1382` (site index | 0x80) and `0x13a0` (unready nibble).
- A plane is created at its base: `FUN_1ac5_008e` (`:8191-8196`) writes `0x1364 = side*0x40 + 0x40 | 8`,
  `0x1382 = site-at-cell | 0x80`, and `0x130a`/`0x1346` = the placement cell.
- `FUN_1ac5_09c4 @ 1ac5:09c4` (`:8524-8573`) is the launch/retarget: it writes the TARGET cell into
  `0x130a`/`0x1346` (`:8551-8553`), or a base piece's cell for the transfer arm (`:8560-8561`), then
  `0x1382 = site-at-that-cell | 0x80` (`:8563`) and adds 8 to the unready nibble (`:8567-8568`).
- `FUN_1c0d_02ce @ 1c0d:02ce` (`:9114-9265`) is the capture handler: its air loop (`:9207-9214`)
  clears every slot whose owner is the loser's (`0x1364 & 0xc0 == capturer ^ 0xc0`) and whose
  squared distance from the captured site is under 3 (`FUN_188b_0216`), zeroing `0x1364` and setting
  `0x1382 = 0xff`.
- What this settles: the record's position is the mission cell while the plane is away, so the
  capture's clear cannot reach a plane whose target is three or more cells from the captured site;
  and for a returning plane the `0x1382` home word carries the target's site, not its old base's.
  What it does not settle: where the surviving plane reappears, which the run watches after the
  capture round.

## R-89 - the threat line's comparison (FUN_1c0d_0a0c, FUN_188b_07c4)

- `FUN_1c0d_0a0c @ 1c0d:0a0c` (`decompiled.c:9423-9471`) is the site alarm. Its counts:
  `FUN_188b_07c4(site, enemy, 100, mode 2)` (`:9442-9443`, count << 8 | nearest squared distance),
  the same with mode 3 for an ordered-approaching count (`:9445-9447`), `local_e = (nearest < 10)`
  (`:9448`), and `FUN_188b_07c4(site, own, 0x19, mode 4)` (`:9449-9450`) for the garrison's count;
  `local_e += enemies - friendlies` only when `friendlies + 1 < enemies` (`:9451-9452`).
- The gate: `param_2 != 0` after `param_2 == 0 -> 1` (`:9462-9464`), then a `0x11fe` cooldown
  (`:9455-9461`), then `owner == acting side && param_2 <= local_e && param_2 != 3` (`:9465`), and
  then `FUN_259b_055e(0xf9, city, 0xe, 5, 1)` (`:9469`).
- Both callers pass `3 - DS:0x1552` (`:4503`, `:9104`), so `param_2` is `3 - message level`, and
  `DS:0x1552` is itself clamped at 3 and set from the setup screen's own options (`:10214-10216`,
  `:13148`, `:13200`).
- The message id: `0xf9` is catalogue entry 249, the string `Enemy threatening ` in the same
  `CHQ_unpacked.EXE` (`docs/ghidra/export/strings.txt:813`, ghidra `3f2b:4e5a`, file 227082), and the
  catalogue at `DS:0x5052` is a table of offsets where entry 249 holds `0x4e5a`.
- `FUN_188b_07c4 @ 188b:07c4` (`:6798-6864`) walks the 100 piece slots, keeps `count << 8 |
  least squared distance`, mode 2 admitting only a piece with an order whose destination is nearer
  than its position (`:6822-6828`), and its radius is a SQUARED distance (`:6831`).
- What this settles: the word "serious" is the count sum compared with `3 - level`, not a one-cell
  adjacency test, and at level 0 nothing prints. What it does not settle: whether a real map's
  placement produces the counts this body reads, which the run's three placements measure.

## Every breakpoint in the book, and where it comes from

The node reads this table's addresses out of this file: a `seg:off` in a COMPLETE entry that does not
appear here has no derivation on the record and reds.

| entry | breakpoint as the book spends it | derived where |
|---|---|---|
| R-02  | `15f4:4526` | PB-743a, the ledger row's own experiment (`FUN_15f4_0002 :4517-4529`), cite unchanged |
| R-15  | `15f4:0664`, `3711:031a` | PB-743a, the ledger row's own experiment, cite unchanged |
| R-33  | `16ee:107a`, `16ee:0008` | this note, section R-33 (`FUN_16ee_107a`, `FUN_16ee_0008`) |
| R-53  | `15f4:0608`, `15f4:0598`, `1eb5:1269`; radii: `194c:7463`, `194c:7494` | this note, sections R-53 (`FUN_15f4_0608`, `FUN_15f4_0598`, `FUN_1eb5_0eae`) and R-53 radii (`FUN_194c_0832`) |
| R-59  | `1ac5:0dbe` | PB-743a, `web/server/air.mjs:63` and `:87`, cite unchanged |
| R-63  | `1ac5:1156`, `1ac5:1206` | this note, section R-63 (`FUN_1ac5_1156`, `FUN_1ac5_1206`) |
| R-67  | `107e:1ace` | this note, section R-67 (`FUN_107e_1ace`, `lookup_terrain_type`) |
| R-72  | `1c0d:02ce`, `1ac5:09c4` | this note, section R-72 (`FUN_1c0d_02ce`, `FUN_1ac5_09c4`) |
| R-89  | `1c0d:0a0c` | this note, section R-89 (`FUN_1c0d_0a0c`, `FUN_188b_07c4`) |
| R-92  | none - the row is retired (PB-751) and has no experiment | its six real questions are re-homed, not derived here: two radii to R-53 (this note, section R-53), two cadence lines to R-02, two Q50(a) lines to R-72 |

## R-53 radii - the sight radius and the recon radius (FUN_194c_0832, DS:0x1956 / DS:0x194c)

PB-752 added these two addresses to R-53's entry. The derivation is here because the row's question
("is 8 the original's one sight radius") turns out to be answered by a TABLE, not by a constant, and a
run has to read the table rather than watch a number.

- `FUN_194c_0832 @ 194c:0832` (`decompiled.c:7395-7550`, header 7395, next function 7553) is the
  per-piece sweep. Its viewer is a piece: the viewer's kind is `*(byte *)(param_1 + 0x906) & 0xf`
  (`:7426`), and every radius in the function is read through that nibble.
- The radius is `DS:[DS:[DS:0x194c + kind] * 6 + 0x195b]` - a class map at `DS:0x194c` and the 6x6
  byte matrix at `DS:0x1956`, column 5. Read twice in this function: `:7463` (before the 100-slot SITE
  sweep that opens at `:7461`) and `:7494` (before the piece sweep's compare). The compare is
  `FUN_188b_0216(target, viewer)` - a squared distance - against that byte, and a hit writes the
  target's `0xc46` low three bits (`:7520`, `| 6` instead of `| 1` for a submarine target at `:7501`).
- The bytes, read from `CHQ_unpacked.EXE` (`modern/extracted/exe/`, sha256 e8f1fac5..., file =
  `0x328b0 + DS`, the mapping COMBAT.md already uses): class map at `DS:0x194c` = file `0x341fc` =
  `00 00 00 00 00 01 01 02 03 04 05 05` for kinds 0-11; matrix at `DS:0x1956` = file `0x34206`
  (hex bytes):
  row 0 `05 05 02 02 02 1a`, row 1 `05 05 02 02 02 0a`, row 2 `00 05 05 05 05 11`, row 3
  `0a 0a 0a 0a 0a 1a`, row 4 `11 11 11 11 11 25`, row 5 `00 00 14 14 14 14`. Column 5 (the lane
  `0x195b` reads) is therefore 26, 10, 17, 26, 37, 20 for classes 0-5 - the viewer's own range, in
  dist2. So a land viewer sees 26 (5 cells straight, not 6), a cargo viewer 10 (3), a submarine
  viewer 17 (4), a warship 26 (5), a carrier 37 (6).
- Two overrides sit on top of the table and are NOT part of it: `:7495-7515` forces 10 when the
  viewer is a submarine and the target has not moved (`0xc46 & 0x40 == 0`), and 2 for a submarine
  TARGET seen by a land/air viewer. Those are the contact ring, already derived in
  `docs/re/SUB_VISIBILITY.md`; the table is the ordinary sight range they narrow.
- The same lane is read twice more in the image: `:5045` (a compare in the AI/orders body) and
  `:9148`/`:9151` inside `FUN_1c0d_02ce` (`:9114-...`), the era-4 sweep gated on `3 < DS:0x19e`
  that passes the byte to `FUN_1c0d_08e4`. `194c:7494` and `194c:7463` are the two PB-752 spends.
- What this settles: the sight radius is per class and in dist2, so the port's single `sightCells` = 8
  Chebyshev is a stand-in and matches no row - a value AND a shape mismatch (Chebyshev 8 is a 17-cell
  square; the original's widest is 37 dist2). What it does not settle: that the byte is what the live
  game acts on (a table can be edited at runtime, and the sweep must actually run), which is the
  `sub-experiment (radii, derived)` run.
- What it does NOT settle at all - the recon radius: none of the five reads above can be reached by an
  aircraft, because an aircraft is not a piece. Planes live in their own array (`x` word `0xf5e`,
  `y` byte `0x1006`, type/owner `0x1102`, 84 slots - the loops at `:517`, `:574`, `:1154`, `:1176`),
  and class 5's 20 is unreachable because the engine never stores 10 or 11 in a piece nibble
  (PB-733, ledger R-11). So the recon radius has no read site in this image: `pb295_air_recon.mjs:188`
  keeps an open question, and `sub-experiment (recon, derivation missing)` in the runbook is what a
  run would have to settle with no breakpoint to lean on.

## The sub-experiment R-53 keeps (`1eb5:03FB`)

`FUN_1eb5_039e @ 1eb5:03FB` hardcodes `0x1DDE` (`decompiled.c:11320`) and tests no era. That address
is already cited by `web/server/peace.mjs:26` and `web/test/nodes/pb504_notes.mjs:15`; it is repeated
here only so the R-53 split's `RUNTIME (R-53 sub-experiment)` line has a cite in this file too.
