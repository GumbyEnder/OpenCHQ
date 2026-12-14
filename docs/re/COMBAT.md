# COMBAT.md — how the original resolves a fight (T-009, 2026-11-13)

Source: `decompiled.c` (Ghidra export, `/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c`)
plus a live read of the running image (DOSBox 0.74-3, machine=ega, cycles=auto, 1942 blue match,
Xvfb :99). Every array below was dumped twice — from `CHQ_unpacked.EXE` and from live DGROUP — and
agrees. Addresses are segment:offset as Ghidra names them; `tools/disasm.py dis <seg>:<off>` decodes
the real bytes.

Live capture scripts: `~/agents/game/notes/t009/` (`tables.py` static dump, `t009_probe.py`
repair/attrition/range legs, and the duel harness left by the AC2 runs). Transcripts: this file.

## 1. Where combat lives

The per-piece pass `FUN_15f4_0002 @ 15f4:0002` (decompiled.c 4369-4606) is the clock. It walks the
100-record visit order and, for each piece, calls in this order:

| Call site | Routine | What it does |
|---|---|---|
| 4542 | `FUN_194c_0832 @ 194c:0832` (7395-7549) | target acquisition: picks the enemy, writes `0xbde` |
| 4545 | `FUN_194c_000e @ 194c:000e` (7020-7133) | **one exchange**: damage matrix + modifiers, applies it |
| 4532 | `FUN_1c0d_00b4 @ 1c0d:00b4` (9030-9110) | per-pass terrain/site handler: attrition, militia fire, site capture |
| 4548 | `FUN_1c0d_02ce @ 1c0d:02ce` (9114-9265) | site capture / win bookkeeping |
| 4549 | `FUN_1c0d_0656 @ 1c0d:0656` (9269-9360) | repair, entrench, flag upkeep |
| — | `FUN_194c_03ba @ 194c:03ba` (7175-7223) | the only function that removes strength (`0x89e`) |
| — | `FUN_194c_0486 @ 194c:0486` (7224-7392) | death/removal |
| — | `FUN_1ac5_0dbe @ 1ac5:0dbe` (8679-8826) | air strike resolution |

Distance is `FUN_188b_0216 @ 188b:0216` (6496-6519): it returns **dx² + dy²** (X wraps at 0xA0 =
160 in the doubled frame; the board is 320 cells wide, so 0xA0 is the half-width). Every "range"
number below is therefore a *squared* threshold, not a cell count.

### The piece table fields that carry a fight

There is no record struct; all fields are parallel arrays indexed by the record number 0..99
(`docs/re/STRUCTS.md` §6).

| Offset | Type | Meaning |
|---|---|---|
| `0x89e + i` | byte | **strength**, 0..100 (`0x64`) |
| `0x906 + i` | byte | status: bits 7:6 owner (`0x40` blue, `0x80` red), bits 3:0 **kind**; 0 = empty slot |
| `0xbde + i` | byte | target link (unit index, `0xff` = none) |
| `0xc46 + i` | byte | flags: `0x40` has destination, `0x20` active, `0x10` took damage, `0x08` fired, low 3 bits movement state |
| `0x7ce + i` | byte | facing: 2 north, 3 south, 4 east, 5 west, 0 none |
| `0xd16 + i` | byte | settle counter |
| `0x836 + i` | byte | terrain class at the last move (stale after a teleport) |
| `0x6fe + i*2` | dword | move points (`FUN_194c_03ba` subtracts damage here too) |
| `0xcae + i` | byte | bit 3 toggles per visit: the "every other pass" gate for repair/entrench |

## 2. Damage per exchange (Q4)

`FUN_194c_000e` reads one byte and then modifies it:

```
bVar3 = byte[targetKind + attackerKind*9 + 0x18f0]      # 7044, mov al,[bx+si+0x18f0]
```

Live dump of `0x18f0` (2026-11-13, `notes/t009/tables.py`). Row = attacker kind, column = target
kind. Row 0 is **not table data** — it overlaps the tail of the string `"ly = %d."`, which is why the
first nine bytes read `108 121 32 61 32 37 100 46 0`; kind 0 is an empty slot (allowance 0, cannot
move), so row 0 is never used. Column 0 holds stale bytes for the same reason.

Two of those column-0 cells were transcribed one value wrong until 2026-11-28 (PB-350): row 4
col 0 is **35** (`0x341a0 + 36`) and row 9 col 0 is **34** (`0x341a0 + 81`). Both were dumped twice
in the PB-343 leg and both are already what `measured.damageMatrix.rows` carries in
`config/game.json`, so the table above now prints them as dumped. Column 0 is never read at runtime
(kind 0 is the empty slot above), so this is a transcription fix with no behaviour behind it — and
dumping the 81 bytes against this table shows those two cells were the only disagreement there ever
was; every other cell already matched.

```
        tgt 0   1   2   3   4   5   6   7   8
atk 1      0  20  17  15   0  25  25  35  35
atk 2     35  26  20  20   0  25  25  35  35
atk 3     35  20  17  15   0  25  25  35  35
atk 4     35   0   0   0   0   0   0   0   0
atk 5      0  18  16  14   0  10  10   5   5
atk 6      5   9   8   7   0  10  10   5   5
atk 7      5   0   0   0   0 100 100  25  34
atk 8     34  12  10   6   0  50  50  34  25
atk 9     34  10   8   5   0  50  50  25  20
```

Kind names used below (numeric byte is measured, name is the manual's hardware): **1 infantry,
2 tank, 3 entrenched infantry** (1 + 2, see §4), 7 submarine, 8 cruiser, 9 carrier. Kinds 5/6 are
AI-side hulls, kind 4 unused.

Pairings the eras actually field (matrix cell → live leg):

| Pairing | Damage | Source |
|---|---|---|
| tank (2) → entrenched infantry (3) | 20 | matrix 2→3; live, 3 repeats (AC2 leg 1) |
| entrenched infantry (3) → tank (2) | 17 | matrix 3→2; live, 3 repeats (AC2 leg 2) |
| tank (2) ↔ tank (2) | 20 each way | matrix 2→2; live, 3 repeats each way (AC2 leg 3) |
| cruiser (8) ↔ cruiser (8) | 25 each way | matrix 8→8; live, 3 repeats (AC2 leg 4) |
| infantry (1) → tank (2) | 17 | matrix |
| tank (2) → infantry (1) | 26 | matrix |
| sub (7) → cruiser (8) / carrier (9) | 34 | matrix |
| cruiser (8) → sub (7) | 25 | matrix |

The matrix is **per pairing**, not per attacker, and the runtime now reads it directly:
`combatRules()` builds a 9×9 from `measured.combat.damageMatrix.rows` and `baseDamageFor()` indexes
`attackerKind*9 + targetKind` (gate 3557 item 2). `baseDamage` survives only as the fallback for a
kind with no row.

Three things about the table's shape matter when wiring it:

- **Column 0 is data, not padding.** When the TARGET is kind 9 (carrier) the original's index is
  `a*9 + 9` — an **out-of-row read**: the byte leaves the attacker's 9-byte row and lands in the
  *next row's* column 0. This is faithful to the original, not a table we get to tidy: the disassembly
  computes the offset as `attacker*9 + target` with no pinning at the row edge, so kind 9 as a target
  reads the neighbour's byte. Those bytes are `kindNineColumn` in config (kept as its own key so the
  out-of-row read is visible rather than smeared into `rows`): infantry/tank/entrenched → 35,
  kind 5/6 → 5, sub/cruiser → 34, carrier → 25. A cruiser therefore hits a carrier for 34, not the
  25 of a cruiser-vs-cruiser cell. Pinned in `measured_combat` (`kindNine` bytes), accepted by the
  PM as faithful to the original (gate 3557 item 4).
- **Kind 3 is a defender column.** Entrenchment is a kind change, so the discount is
  `matrix[a][3]` (20→15, 26→20), not a multiplier. `entrenchDamageFactor` is 1 so it is not
  counted twice.
- **Kind 4 is unused** (all zeros except the stale column-0 byte); kinds 5/6 are AI-side hulls.

### Modifiers applied to that byte, in code order

1. **Defender's terrain cover** (7043-7062, `bVar2 = byte[target + 0x836]`):
   mountain (10): defender kind 1/3 takes −25 %, kind 2 takes −1/6.
   capital/base/city (4/5/6): defender kind 1/3 takes −(dmg+1)/3, kind 2 takes −dmg/5.
   **Wired** (corrected 2026-11-26): `web/server/combat.mjs`'s `coverFor()` applies the same
   integer arithmetic to the defender's cell, inside `damageFor()` before flank/rear; the id sets
   are `config/game.json` `terrain.cover.value` and the reading is pinned by
   `web/test/nodes/pb282_damage_cover.mjs` (PB-282, tests-only; 20 plain, 13 city, 13 capital,
   15 mountain). PB-678 re-graded it against manual p.21: the page lists exactly these four
   (Base/Capital/City/Mountain) and no other terrain, `pb678_terrain_defense` drives one attacker
   over plain/mountain/city/capital/forest/jungle (20/15/13/13/20/20), and the config set names no
   terrain the page denies. The earlier "not wired" note described T-009b's state and is superseded.
2. **Flank / rear** (7064-7071): only when attacker kind < 7, target kind < 5, and the target's own
   link is a *third* piece (not `0xff`, not the attacker). Compare the **attacker's facing** with
   the defender's: same facing → **×2** (rear); otherwise, if the attacker's facing is not the
   defender's opposite, **×1.5 rounded down** (flank); facing each other → ×1. The code adds half
   again as an INTEGER — decompiled.c 7070 is `local_8 += local_8 / 2`, i.e. `d + d/2` — so a city
   cell of 13 flanks to **19**, not 19.5, and a plain 20 flanks to 30. Read the multiplier as the
   integer form the port implements, not as a fractional one a reader could re-derive. Ships are
   never flanked and subs never flank. Live, and the condition is what the two legs separate: a **three-piece layout**
   (the defender's link already names an anchor, the striker carries the defender's facing) measured
   **40** against a 20 baseline (`t009-rear-thirdpiece-2026-11-13.txt`); the **same matched facings as
   an isolated 1v1** measured **20** — no bonus (`t009-rear-1v1-2026-11-13.txt`). The 3543 sentence
   that called the ×2 "one clean exchange" is **withdrawn**: it does not record the defender's target
   link, and a 1v1 cannot produce the bonus, so it is not evidence for ×2 without a third piece.
   Live ×2 stands on the three-piece leg only.
   Wired in `damageFor()` with `rearMultiplier`; a piece with no facing byte is read as facing the
   defender, and the bonus requires `defender.fighting` to name someone else.
3. **Ship firing at land from beyond 2 cells** (7082-7093): `cap = targetStrength − 30`; halved when
   the cap is under 25. Only for attacker kind > 6 against target kind < 5 and dist² > 2.
   **Wired** (corrected 2026-11-28, PB-350): `damageFor()` applies it behind `config/game.json`
   `terrain.shoreFire` (`wired: true`, range 2, cap 30, halveBelow 25), and PB-343's shore arms
   exercise the branch. The tag is DISASSEMBLY, so the WIRING is proved and the three numbers are
   not live-measured. The CLAUSE itself is the separate defect PB-347 fixed (the sequential
   subtract, and the range read as d² rather than d); cite PB-347 rather than reading this
   paragraph as an endorsement of what shipped before it.
   **PB-608, two readings that the port had wrong** (decompiled.c 7082-7093 re-read 2026-12-05):
   the gate is the ATTACKER'S KIND nibble (`6 < uVar5`, target `uVar6 < 5`), not the remake's
   `domain` — cargo is kind 5/6 (PB-202), so a transport offshore fires its sea row **uncapped**
   (18 where the domain gate produced 9, and a shot at all where the cap would have zeroed it).
   The halving is **integer**: 7090 is `local_8 = (int)local_8 / 2`, so a carrier's 5 against
   entrenched infantry reads **2**, never 2.5 — the port divided in floating point and carried the
   half point into strength. Both are pinned by `web/test/nodes/pb608_land_damage.mjs`.
4. **Subs cannot engage land at all**: the range matrix column for land is 0 for kind 7, so a sub
   never acquires a land target — and the damage cell 7→land is 0, so a pairing that slips through
   deals nothing.
5. **The move-point bill, PORTED (PB-613)**: every exchange also spends movement, and manual p.22
   names it — "When a unit attacks or is attacked, some of its movement ability is lost. Units
   that are heavily engaged can become 'pinned'". The exe charges both sides of the shot at 7096-7102
   and 7197-7202: the ATTACKER's `0x6fe` loses the raw matrix byte (halved when the attacker is a
   tank), and the TARGET's `0x6fe` loses `FUN_194c_03ba`'s third argument — the same byte, halved
   when the target is a tank — floored at −25 (7198-7199) and written for land kinds only
   (`kind < 5`, 7201). A killing hit pays the attacker but not the target (7180 returns early).
   These are the RAW cell, not the resolved damage: cover/flank/rear do not scale it, and cargo
   (5/6) and hulls (7/8/9) never pay either side.
   The port pays it through the crawler's own budget: `measured.pieceTable.kindAllowance`
   (DS:0x19a6) is the points table and one cell costs `allowance >> 1` (4589), so a bill becomes
   `points / (allowance >> 1)` cells off the NEXT round's credit, capped at `rate - 1` so the cell
   the piece already walked (it moves before it fires, :4527 then :4545) is never billed back; the
   exe refills every pass, so a bill never compounds and expires after one round. The floor is
   applied to the piece's one accumulated store (the port has no per-shot order under D-032).
   Pinned by `web/test/nodes/pb613_move_loss.mjs`; arithmetic in `notes/pb613-combat-move-loss.md`.
   The per-shot effect on PACING is settled too (PB-725): the bill comes off the NEXT round's credit
   at one cell per `allowance >> 1` points, capped at `rate - 1`, and expires after one round because
   the exe refills every pass - so a shot never compounds and never bills back the cell already walked.
   The overrun path bills both stores with the same function (`web/server/move.mjs` ->
   `billExchangeMove`), and `web/test/nodes/pb725_overrun_bill.mjs` pins the two numbers the exe
   produces: move debt 13 (26 >> 1) on the tank and 26 on the infantry, debited 80 -> 67 on the next
   pass. Ledger row R-03 is SETTLED on FUN_194c_000e :7096-7102 and :7197-7202.

### 2.6 The kind nibble `0x906 & 0xf` — the full 0..15 map (PB-609)

Every kind-dependent table in s2 and s3 is indexed by the low nibble of the piece's `0x906` byte.
`FUN_16ee_0008` @ `16ee:0008` (size 1558, decompiled.c 5105-5320) is the one routine that WRITES it:
it reads `bVar2 = *(byte *)(param_1 + 0x906) & 0xf` once (5139), and then, when a move settles:

- **boarding** (5139-5145 gate, store at 5279): kind `< 5` stepping onto water (`get_terrain_type < 3`)
  stores `0x906 += 4`;
- **alighting** (5305-5308): landing (`terrain > 2`) with kind `< 7` stores `0x906 -= 4`.

So the two cargo kinds are land kinds shifted by four, and the class table agrees at both ends:

| nibble | `0x1a01` class | what it is | dump |
|---|---|---|---|
| 0 | 0 | empty slot — no unit (allowance 0, never created) | `0x1a01` idx 0 = `00` |
| 1 | 1 | infantry | idx 1 = `01` |
| 2 | 2 | tank | idx 2 = `02` |
| 3 | 1 | **entrenched infantry** — the dug-in STATE, not a unit; a move reverts it to 1 (4523-4525) | idx 3 = `01` |
| 4 | 2 | no unit: never fielded (`0x19a6` allowance 0, absent from `0x2e22`'s creation slots) | idx 4 = `02` |
| 5 | 1 | **infantry in a transport** (1 + 4) | idx 5 = `01` |
| 6 | 2 | **tank in a transport** (2 + 4) | idx 6 = `02` |
| 7 | 3 | submarine | idx 7 = `03` |
| 8 | 4 | cruiser | idx 8 = `04` |
| 9 | 5 | carrier | idx 9 = `05` |
| 10-13 | 0 | no unit — the table's tail is four zero bytes | idx 10-13 = `00 00 00 00` |
| 14-15 | — | **past the table**: the 14-byte dump ends at 13, and idx 14-15 read `20 3a` = the `" :"` string that follows. Nothing in the image stores these. | `0x1a01+14` = `20 3a` |

Dumped this turn from `modern/extracted/exe/CHQ_unpacked.EXE` (`file = 0x328b0 + DS`):

```
0x1a01 (file 0x342b1)  kind -> class     00 01 02 01 02 01 02 03 04 05 00 00 00 00 20 3a
0x2e21 (file 0x356d1)  class -> kind     00 01 02 07 08 09
0x2e22 (file 0x356d2)  creation slots   01 02 07 08 09
0x194c (file 0x341fc)  kind -> range cls 00 00 00 00 00 01 01 02 03 04 05 05
0x19a6 (file 0x34256)  kind -> allowance 00 0c 18 00 00 24 24 28 28 28
```

`0x2e21` is the inverse the creation path uses (class 1 → 1, 2 → 2, 3 → 7, 4 → 8, 5 → 9); `0x2e22`
is the slot list a new piece can be written with, and it never writes 3, 4, 5 or 6. That is why the
cargo kinds are reachable only through the boarding transform and never as a spawned unit.

**Port consequence (fixed, PB-609).** PB-202 shipped one constant — `combat.transportDamageKind: 5`
— for every cargo, which reads the INFANTRY row no matter what the hull carries. The two rows differ
against land (row 5 `18 16 14`, row 6 `9 8 7`) and agree at sea (a submarine's row reads 100 against
both), so one arm could not tell them apart. The port now maps cargo kind by name
(`combat.transportDamageKindByCargo: {infantry: 5, tank: 6}`, `web/server/combat.mjs`
`transportDamageKindFor`), and a tank cargo against infantry ashore reads **9** where it read **18**.
Pinned nibble by nibble in `web/test/nodes/pb609_kind_map.mjs`.

**SETTLED (PB-733, ledger R-11): the engine never stores 10 or 11 in `0x906`.** Every writer is
enumerated in the ledger row: the two creators copy a table byte (`0x2e22` = 1/2/7/8/9 at
`FUN_1ac5_008e` 8183, `0x2e21` through the `0x1a01` class table at `FUN_1ac5_12da` 8955-8958), and
every arithmetic step is gated by kind so the nibble cannot pass 9. The nibble table above records
what a read would return, not a fielded unit.

## 3. Ranges (Q7, Q26)

`FUN_194c_0832` converts a kind into a range class (`0x194c`, live `0 0 0 0 0 1 1 2 3 4 5 5` for
kinds 0-11: 0-4 → class 0, 5-6 → 1, 7 → 2, 8 → 3, 9 → 4, 10-11 → 5) and reads the 6×6 matrix at
`0x1956`, row = attacker class, column = target class, values are **dist² thresholds**. Column 5 is
reused as the piece's own contact range (`byte[class*6 + 0x195b]`, read at 7463, 7494, 9151).

```
        tgt c0  c1  c2  c3  c4 | own
cls 0       5   5   2   2   2 |  26
cls 1       5   5   2   2   2 |  10
cls 2       0   5   5   5   5 |  17
cls 3      10  10  10  10  10 |  26
cls 4      17  17  17  17  17 |  37
cls 5       0   0  20  20  20 |  20
```

Reading: two pieces engage at `dist² ≤ matrix[own][target]`; they "notice" each other at
`dist² ≤ own` (column 5) and set the contact movement state.

| Unit | Class | Engage threshold | Cells (max Δx,Δy) | Manual |
|---|---|---|---|---|
| land (kinds 0-4) | 0 | 5 vs land | 2 (2,1) | p.22 icons overlap → 1; **2 measured** |
| submarine (7) | 2 | 5 vs ships, **0 vs land** | 2 (2,1) | p.24 range 2 ✓ |
| cruiser (8) | 3 | 10 vs everything | 3 (3,1) | sub < cruiser ✓ |
| carrier (9) | 4 | 17 vs everything | 4 (4,1) | cruiser < carrier ✓ |

Land combat start distance is **2 cells** (dist² ≤ 5 allows (2,1), not (2,2)), which is what the
remake's `landEngageCells: 2` inferred from overlapping icons. Sea ladder 2 < 3 < 4 matches p.42,
and the sub's 2 matches p.24.

## 4. Entrenchment (Q4)

Entrenchment is a **kind change, not a timer**: `FUN_1c0d_0656` at 9287-9290 turns infantry kind 1
into kind 3 when the piece has no target (`0xbde == 0xff`), did not move, and stands on a terrain
whose `0x1996` byte has bit `0x20` set (plain, forest, mountain, oilfield, desert, jungle).
Ordering a move reverts it (`status -= 2` at 4523-4525). There is no round count in the original:
it flips on the first eligible pass, and every unit placed at setup on such ground opens as kind 3
— measured, and the reason all five AC2 live legs used kind 3 for "infantry".

Effect: the entrench factor shows up as the kind-3 column of the damage matrix — 20→15 against
infantry, 26→20 against tanks. The runtime gives an entrenched infantry defender code 3 and reads
that column; `entrenchDamageFactor` is 1.0 exactly so the discount is not applied twice.

Terrain cover (§2.1) is a *separate* multiplier on top, applied to the defender's terrain class. It
**is wired** (corrected 2026-11-28, PB-350): `combat.coverFor()` runs inside `damageFor()` before
flank/rear, the id sets are `config/game.json` `terrain.cover.value`, and the arithmetic is pinned by
`web/test/nodes/t016_terrain.mjs` (city 20→13, mountain 20→15, plain/lake/desert identity) and
`pb282_damage_cover.mjs`. The earlier "not wired" note described the harness state before that
card and is superseded.

## 5. Attrition and repair (Q6)

Both run **per pass**, not per round. The pass rate is speed-dependent (T-008: 11.75 s/pass at
speed 1), so a per-round rate only exists once a speed is chosen — that is D-017's problem, and the
reason these two stay reference rows in config.

**Attrition** — `FUN_1c0d_00b4`, table `0x1996` indexed by terrain (`0 244 0 3 244 244 244 224 96
96 32 35 35 5 31` for terrains 0-14 = ocean, docks, ocean2, lake, capital, base, city, oilfield,
plain, forest, mountain, desert, jungle, polar, wasteland). Bits: `0x80` = apply through the combat
path (sound/event), `0x20` = dig-in terrain, low 5 bits = the amount.

| Terrain | Amount | Note |
|---|---|---|
| desert (11), jungle (12) | 3 / pass | |
| polar (13) | 5 / pass | |
| wasteland (14) | 34 / pass, **destroys** at ≤ 0 | separate branch at 9044-9051 |
| lake (3) | 3 / pass | land can stand there (Q33) |
| docks/base/city/capital with no site row | 20 / pass | `0xf4` through the combat path |
| ocean, plain, forest, mountain, oilfield | 0 | mountain/oilfield carry `0x20` only |

The **20 % floor** in p.21 is the `strength − 20` term at 9089-9093 (`min(amount, strength−20)`): a
unit stops losing strength to terrain at 20, and nothing but wasteland can kill it. 20 is 20 % of
the 100 bar, so the manual and the code agree on the floor and disagree on the terrain list.

**The floor is on the `0x80`-CLEAR rows only** (PB-356). The rows it holds on are the attrition
bytes with the combat-path bit clear — lake `3`, polar `5`, desert/jungle `0x23` — which is exactly
the lake 22 → 20 leg. The site rows, `0xf4`, carry `0x80`: they drain through the combat path and
9089-9093 never runs for them. That is why the militia's unowned 20 **can kill** (p.10: "can kill a
weakened unit trying to capture a city") and why the DOSBox unowned-site leg went 25 → 5 → 0 with
the slot cleared. The port's shipped D11 floor (PB-349) read 9089-9093 onto the `0xf4` row and is
retracted in PB-356; the attrition floor itself is unchanged.

**PB-676: the runtime now runs the doc, not the old two deltas.** Two product lines closed the gap
between this section and `web/server/move.mjs`:

1. **Oil field drains nothing (0xE0, amount 0).** The runtime carried `attritionPerRound.oilfield =
   0.5`, which is nowhere in the exe: table `0x1996` terrain 7 is `224` = `0xE0` - bit `0x80` set
   through the combat path with the low five bits **0** - and manual p.21's Terrain Effects table
   lists no attrition on an oil field. Both sources agree, so the key is gone from
   `config/game.json`; a terrain with no key exits at the `rate <= 0` guard.
2. **The floor is the `0x80`-clear branch only, in code.** `attritionStep` reads the same dumped
   bytes (`combat.attritionTableBytes`) and floors a row only when its bit `0x80` is clear and it is
   not wasteland (which has its own destroy branch). The old `name !== "wasteland"` test clamped a
   `0xF4` site row at 20 forever, which is the retracted D11 read of 9089-9093 - an enemy or
   ownerless city/base/dock/capital could never kill a weakened unit. It can: the DOSBox leg went
   25 -> 5 -> 0. Desert 22 -> 20 then flat is the row that still shows the floor holding.

**Aircraft are exempt - VERIFIED (PB-723, room 15185); the earlier UNVERIFIED label is RETIRED by PB-676.**
`attritionStep` skips every aircraft, and the exe says why: the routine has no aircraft arm at all.
`FUN_1c0d_00b4` reads the kind nibble `0x906 & 0xf` once (:9054) and uses it only in three
`bVar1 < 7` gates (:9061, :9073, :9074) - there is no `== 9` branch that could charge a plane. The
rule is a RECORD SPLIT: `FUN_1ac5_0008` keeps three pools (kinds <5 in the 100 unit slots whose kind
byte is 0x906+slot, kind 5 in the 30 air slots at 0x1364/0x1382/0x130a, kinds >5 in the 10 nuke
slots at 0xf54), the pass loop at :4507 iterates the 0x906 unit array only, and `FUN_1c0d_00b4`
reads a piece's position from 0x1b6/0x286 - never the air fields. A plane parked on desert, jungle
or polar is therefore not drained because no pass visits it. Node `pb723_parked_aircraft` grades the
exemption on those three terrains, over an enemy city, and grades that the skip is the LAYER
(`layerOf() === "air"`: kind "aircraft" OR domain "air") rather than a kind test. There is no pass
left to capture, because the array the routine walks never holds a plane; `pb676_attrition` now
prints VERIFIED.

**Repair** — `FUN_1c0d_0656` at 9291-9297: `strength += 10` when all of: no destination, no fight
this or the previous pass (`0xc46 & 0x58` clear both), `strength < 100`, the piece stands on its own
site, and `0x1986[terrain] != 0` (docks 2, capital/base/city/oilfield 1, everything else 0). Clamp
100 at 9303. Gated by the `0xcae` bit-3 toggle, which **flips on every call** of the routine
(`0xcae ^= 8` at 9283) and repairs only when the bit comes up clear — so it is +10 on every *other*
call, not once per round.

**PB-677: the manual's asterisks are a MANUAL-EXE DIFFERENCE, and the exe governs (room 3544).**
Manual p.21 asterisks Base, City and Dock and leaves Capital un-asterisked; the exe's
`0x1986[terrain] != 0` table repairs on terrain 4 (capital) = 1 as well, and on terrain 7 (oil
field) = 1, which the page does not list at all. The port already follows the exe
(`LAND_REPAIR_KINDS` + `isOilField`, ships only in a dock/docks). Node `pb677_repair_sites` grades
resting vs moving on city/base/capital/dock, the capital arm explicitly, the oil-field arm, and the
enemy/full-strength negatives.

Units, stated explicitly (gate 3557 item 3):

| Unit | Value | How it was measured |
|---|---|---|
| per eligible call | **+10** | live leg: strength 40 → 50 across two pass wraps on a blue city, one +10 step |
| per pass, averaged | **+5** | the bit-3 skip halves the call rate; arithmetic, not a second measurement |
| per round, speed 1 | **≈ +59** | 5 × 11.75 passes/round (T-008 pass rate). Moves with speed, so reference only |

The runtime's `repairPerRound` stays the STAND-IN 5 until D-017 picks a per-round interpretation; the
measured figures live in `measured.combat.repairPerPass` as reference rows.

**Militia** (`FUN_1c0d_00b4` 9056-9077): standing on an **enemy-owned** site costs 2 strength per
pass and zeroes the piece's move points (−10) — pinned against the town, for a land kind only: a sea
hull takes the same 2 and is never pinned (next paragraph, and Manual p.24). Standing on an **unowned**
site costs 20 per pass until the capture lands, and it is **not floored**: 0x199a is the `0xf4` row,
so a 25-strength squatter goes 25 → 5 → 0 and is removed (PB-356). City militia damage is
therefore 2 (enemy city) or
20 (neutral city), not one number; the runtime's single `militiaDamage` is a stand-in for both.

**Fire is not gated by kind; the pin is** (`decompiled.c` 9054/9060-9063/9073-9077, live
`1c0d:0129`-`1c0d:0191` and `1c0d:01ef`). The walk reads the kind as `0x906 & 0xf`
(`AND AX,0xf`, `1c0d:0139`) and tests it twice:

- **Enemy-owned site**: `local_4` is set to `0x82` (combat path, 2 damage) *before* the kind test
  (`(local_4 = 0x82, bVar1 < 7)`, 9061; `MOV [BP-0x2],0x82` then `CMP [BP-0x10],7` at
  `1c0d:0186-018b`), so **every kind pays the 2**. The test only decides what follows: kind < 7 writes
  the pin (`0x6fe = 0xfff6`, 9063) and calls the militia shot (`1c0d:01c8`); kind 7-11 (sub, cruiser,
  carrier, transport) pays 2 and is **not** pinned.
- **Unowned site**: `local_4 = byte[0x199a]` (20) is assigned outside the kind test (9077), so every
  kind pays the 20. The kind test at `1c0d:01ef` gates the capture call and the `0x6fe = byte[0x197a]`
  write (9074-9075), not the damage - and that write is a 20-point move-allowance refill, not the
  `0xfff6` pin (PB-357).

So the manual's two sentences both hold: the militia fires at whoever occupies the site (p.10), and a
sea unit is never pinned (p.24). The live leg measured the land arm only (k3, 100 -> 98 enemy /
100 -> 80 unowned, `t009b/militia-2026-11-13.txt`), and that harness forces the piece's `0x836` to 3
(lake) for the leg - so it is compatible with, not a measurement of, the terrain guard below.

**The pin's second guard is the ground under the occupant** (PB-355 b2). The `0xfff6` store sits
inside `if (*(byte*)(param_2 + 0x1996) < 0x80)` (`CMP byte ptr [BX+0x1996],0x80`, `1c0d:0197`), and
`param_2` is the routine's second argument:

- the per-pass walk passes `piece[0x836]` (`decompiled.c` 4519 -> 4532) - the field `FUN_16ee_1374`
  sets from `get_terrain_type`, i.e. the terrain of the cell the piece is ON (read once at the top of
  the pass, before any step taken that pass);
- the completed-move call passes **0** (`decompiled.c` 7721, `FUN_194c_0f8a`), and `table[0] = 0`
  clears the guard.

So an **arrival** pins land on any ground, and a **later pass** pins only where the `0x1996` byte
under the occupant is under `0x80`: docks/capital/base/city are `0xf4` and oilfield `0xe0` and refuse
it, while plain/forest (`0x60`), mountain, desert, jungle, polar and wasteland pass. On the shipped
board every militia cell is `0xf4` (docks terrain 1, city/capital/base cells 4/5/6), so in practice
the guard means "the arrival pass pins, later passes in the town do not", and the passing side is only
reachable on a site whose cell is open ground (graded on a fixture over a real plain cell).

**The port ships this split** (PB-355 b, b2). `pinnedByBeat` in `web/server/combat.mjs` (`domain !==
"sea" && transport !== true`, the remake's spelling of `kind < 7`) guards BOTH pin sites - the contact
pin and the militia pin - and `militiaPinWrite` adds the three-valued store:

| branch | store | row `pinned` | piece after the beat |
|---|---|---|---|
| enemy site, land, arrival beat | `0xfff6` | true | pinned |
| enemy site, land, later beat, byte < 0x80 | `0xfff6` | true | pinned |
| enemy site, land, later beat, byte >= 0x80 | none | false | flag left standing |
| any site, kind >= 7 (sea, or cargo on one) | none | false | stale flag dropped |
| unowned site, land (PB-357) | `byte[0x197a]` allowance only | false | not pinned |

The bytes come from `measured.combat.attritionTable` through `combatRules().attritionTableBytes` -
the same 15 bytes the attrition rows read, not a second literal. `game.json`'s `militiaDamage` /
`measured.combat.militia` are untouched: this is the pin, not the damage. Two modelling notes: the
port's beat is per site per `shotEveryRounds`, so the first beat of an occupation is the arrival
analog (a leave-and-return inside one clock window is not re-graded as an arrival). The unowned
branch's own write (`0x6fe := byte[0x197a]`, 9075) is the 20-point move-allowance refill, not the
`0xfff6` pin, so it stores no pin at all: PB-357 retracts PB-349's read of that byte as a pin, and
an unowned site pins nobody, land included. `web/test/nodes/pb355_dock_owner.mjs` grades own / enemy / unowned docks for all
three hulls, the later tick, the arrival/later pair (i)/(ii)/(iii), the step, and the land control,
over both the extract board and the baked board. A hull the beat does not pin keeps
its order (`pieceState` reads `moving`), so G3 grades the store rather than its absence, and the beat
still charges the 2 or the 20 to a sea hull or a cargo hull that is never pinned.

**A dock cell is a town's footprint cell.** `FUN_188b_00a4` stores the site at the piece's own cell in
`0xc478` (`MOV [0xc478],AX`, `188b:00c8`), and that lookup is `FUN_2724_00e3`, which matches a site's
centre and its eight ring cells - facilities (subtype 5) centre only. A dock painted beside a town is
inside that 3x3, so the original's militia walk reads the **town's** owner on a dock cell; that is the
rule `board.mjs` implements by giving each dock its `port` (PB-320, PB-355). A dock cell outside every
footprint falls through to the terrain table (terrain 1 = `0xf4`: 20 through the combat path, no pin).

## 6. Air strikes (p.25)

`FUN_1ac5_0dbe` at 8795-8814, after the aircraft survives the run in:

| Target | Damage | Leaves |
|---|---|---|
| land (kind < 5) | `(strength >> 1) + 1` | 100 → 49 (halves, minus one) |
| kind 5, 6, 7 | 34 | 100 → 66, 32, 0 (three strikes) |
| kind 8, 9 (cruiser, carrier) | 25 | 100 → 75, 50, 25, 0 (**four** strikes) |

So "halves remaining strength" is confirmed to within one point, and "three strikes sink a ship" is
true only for kinds 5-7: a cruiser or carrier needs four. **MANUAL-CONTRADICTED, Manual p.25** —
code governs the port, `FUN_1ac5_0dbe @ 1ac5:0dbe`, not ported silently.

### 6.1 Scramble — the air rule that runs before the strike (manual_pages 774-777, 803)

`FUN_1ac5_0dbe` does not go straight to the dogfight. Before the dogfight branch at
`decompiled.c:8741` it runs the scramble, `decompiled.c:8735-8739`:

| Line | What the exe does |
|---|---|
| 8735 | `local_e = 0x65` — 101, the scramble radius as a squared distance (ten cells) |
| 8736 | `FUN_1ac5_1206(local_16, uVar3, uVar7 ^ 0xc0, &local_e)` — find the nearest ENEMY aircraft |
| 8738-8739 | `if (uVar7 != 0xff) FUN_1c0d_0cb4(uVar7, 4)` — that one plane is scrambled |

`FUN_1c0d_0cb4 @ 1c0d:0cb4` adds 4 to the aircraft's own inactivity timer (the low nibble of
`0x13a0`, clamped at `0xF`) and clears its ready bit (`0x1364 & 0xf7`). Three consequences:

- it runs on **every mission that reaches the resolver**, before and independently of the dogfight
  branch at `:8741`, so a mission that never fights still scrambles a plane in range;
- only the **single nearest** enemy plane is touched — `FUN_1ac5_1206` keeps one index, not a list;
- the same `4` is the manual's four rounds (manual_pages 774-777: an active plane "can also become
  inactive if an enemy air unit performs a mission within ten spaces ... made inactive for only four
  rounds", and an inactive unit performing CAP has "its amount of inactive time increased by four
  rounds"), so an already-inactive plane takes the `+4` on top of its remaining time — which is why
  the clamp at 15 matters.

`FUN_1ac5_1206 @ 1ac5:1206` accepts a candidate while `dist² < local_4`, with `local_4` starting at
101, and **doubles** the distance of a candidate whose ready bit (`0x08`) is clear (`:8882-8885`,
`local_8 = local_8 << 1`). A ready enemy is therefore in range to `dist² ≤ 100` (ten cells); an
unready one to `dist² ≤ 50` (~7.07 cells), which is where the manual's p.777 "reduced effectiveness"
and p.803 "Inactive enemies are less likely to intercept" land in the exe.

**Two circles, one call chain - SETTLED on the bytes (PB-733, ledger R-13).** The function carries two
different radii, and they are not a contradiction:

| Circle | Literal | Where |
|---|---|---|
| scramble | `dist² < 101` (ten cells) | `decompiled.c:8735` |
| dogfight | `local_e < 9` (three cells) | `decompiled.c:8741` |

The manual's "ten spaces" (p.774, p.803) is the scramble circle, not the dogfight circle. Both are
read: `FUN_1ac5_0afc` seeds the scan at 101 (`:8602-8603`) and takes the dogfight only when the best
candidate's `dist²` came back below 9 (`:8605-8606`); `FUN_1ac5_0dbe` repeats the same pair
(`:8735-8743`). A transfer never reaches either - `FUN_1ac5_09c4` ends at the unready write
(`:8565-8569`) and returns. No DOSBox arm is owed; the port follows the exe as read here.

**Port status.** PB-576 ports the write-back: `web/server/air.mjs` scrambles the plane
`nearestInterceptor` returns, with the exe's `+4`, the cap at 15 and the ready clear, and the dogfight
then reads the post-write readiness. A transfer never reaches the resolver in the port
(`sendMission` routes it to the `FUN_1ac5_09c4` path first), which agrees with p.803's exemption. The
port has **no Log or toast sentence** for a scramble; that gap is recorded in PB-576's delivery rather
than invented here.

## 7. Pinning and the exchange rate

- **No pin duration exists.** Contact is recomputed every pass: while an enemy is in engage range
  the piece's movement state (low 3 bits of `0xc46`) is set to "in contact" and an ordered move is
  refused; when the enemy dies or leaves, the state clears. `pinRounds` in config is a remake
  invention with no original counterpart — keep it labelled STAND-IN.
- **The original fires every pass in contact**, not every other round. `shotEveryRounds: 2` is the
  manual's p.22 sentence and the remake's pacing choice (D-017), not a measurement. Per-round
  damage therefore scales with the speed setting.

## 8. What the remake now runs on (config)

`config/game.json` `combat` block: every key carries a `source` label plus, for measured values, an
`evidenceRef` (capture path and date). `web/test/nodes/measured_combat.mjs` pins the block: a missing
key fails, a MEASURED row without an evidenceRef fails, the per-exchange numbers must equal the
matrix values above, and the pairing calls (`baseDamageFor`, `damageFor`) are asserted cell by cell
including the kind-9 alias and the ×2 rear / ×1.5 flank / ×1 front orientation. Per-round rates
(attrition, repair) ship as `reference` rows beside the runtime stand-in until Shane rules on D-017.

## 9. Contradictions with the manual

Ruling (room 3544 item 1): where the code and the manual disagree, **the code governs the port**.
Each case is labelled MANUAL-CONTRADICTED here and in the config `source` string, with the page and
the function.

1. **MANUAL-CONTRADICTED, Manual p.25: "three strikes sink a ship".** True only for kinds 5-7
   (34 per strike: 100 → 66 → 32 → 0). Cruisers and carriers (kinds 8/9) lose 25 per strike and
   need **four**: 100 → 75 → 50 → 25 → 0. `FUN_1ac5_0dbe @ 1ac5:0dbe`, 8795-8814. Config:
   `measured.combat.airStrike.shipDamage` (the one table `combat.airStrikeShipDamage` is built from;
   PB-348 retired the single `combat.airStrikeSeaAmount` lever) and
   `measured.combat.airStrike.manualContradiction`.
2. p.22 "every other round": the original fires every pass while in contact. `shotEveryRounds: 2`
   is the remake's pacing choice (D-017), labelled DELIBERATE DEVIATION, not a measurement.
3. p.25 "halves": `(str>>1)+1`, so 100 → 49, one point under half.
4. p.22 entrenchment: real, but implemented as kind 1 → 3 and expressed in the damage matrix, so it
   is not a single multiplier; terrain cover is a second, separate modifier.
5. **No p.21 contradiction.** The interim 3543 note ("only wasteland") was the destroy branch, not
   the table. `0x1996` carries desert/jungle 3, polar 5, lake 3, city/base/capital/dock 20 and the
   20 % floor, exactly the terrains p.21 lists; only the amounts (and wasteland's 34) are new.
   Corrected by PM 3557, and the Original Rules entry is being fixed there.

## 10. Open, and what T-009b owns

**Q38 — the unexplained 2-5 point crowded-board effect.** On boards with three or more shooters a
secondary loss of 2-5 strength sometimes appeared on a piece that no sampled exchange had fired at.
Sampling: `watch.py` polled all 100 records' `0x89e` strength every 30 ms during the 1942 duels and
printed every delta; the effect never appeared in the isolated duels (nearest other piece ≥ 60 cells)
and only on crowded boards, so it is not the exchange itself. It is **not in config**; Q38 in the
vault Open RE Questions carries the observation and the sampling method. T-009b ran the scan for
60 s on the crowded 1942 board (§11) and saw **0 deltas, 0 unattributed**: the board was idle, so the
loss did not reproduce. Q38 stays open with the experiment it names: the crowded trio plus the pass
counter and per-pass deltas, sampled at a turn resolution rather than after it.

**T-009b (follow-up, not a blocker).** The legs the T-009 harness could not reach are closed in §11
except the air strike. Items 1-4 below are historical; the outcome is §11.

1. Flank ×1.5 live leg — closed: 30 on two clean repeats (§11 table).
2. The ordered-infantry entrench pair (kind 1 vs kind 3) — closed: 26 then 20 (§11 table).
3. City cover live leg — closed by placing the defender on a city terrain byte it already carried:
   13 vs 20 on plain (§11 table).
4. The air-strike / wasteland-attrition / sea-range ladder live legs — sea ladder closed (§11 table);
   attrition part-closed, desert **did not fire** (§11 table); air strike still UNMEASURED, event path
   exercised (§11 table).
5. Runtime wiring (corrected 2026-11-26): both are wired. Terrain cover is `combat.coverFor()`,
   called from `damageFor()` before flank/rear, with the id sets in `config/game.json`
   `terrain.cover.value`; the ship-vs-land cap is the shore-fire branch in `damageFor()`, gated by
   `config/game.json` `terrain.shoreFire.wired` (range 2, cap 30, halveBelow 25). Cover was
   measured live (§11); the shore cap stays DISASSEMBLY and is not live-measured
   (docs/re/T016_TERRAIN.md s5, Q47).

## 11. T-009b live legs (2026-11-13)

DOSBox 0.74-3, `CHQ.EXE`, 1942 board. Evidence: `docs/re/t009b/` (README indexes every file, the
harness is self-contained in `docs/re/t009b/harness/`). No runtime value changed: only the `source`,
`status` and `evidenceRef` strings moved, so there is no redeploy and no user-visible delta.

| value | live reading | runs | evidence |
| --- | --- | --- | --- |
| flank ×1.5 | 30 against the 20 cell (2→3) with a third piece present and the attacker perpendicular; repeat 1 read 20 with the facing byte re-pinned, logged | 3 | `flank-2026-11-13.txt` |
| entrench pair | 26 as kind 1 (cell 2→1), then 20 as kind 3 (cell 2→3), same tank, same cell | 1+1 | `entrench-2026-11-13.txt` |
| city cover | 13 on a city terrain byte vs 20 on plain; cover is a separate modifier, `20 - (20+1)/3 = 13` | 2+2 | `cover-2026-11-13.txt`, `cover-open-2026-11-13.txt` |
| attrition lake / polar | 3 and 5 per pass, no shooter | 1 each | `attrition-lake-polar-2026-11-13.txt` |
| attrition floor | lake 22 → 20, then flat for 30 s | 1 | `attr-lake-floor-2026-11-13.txt` |
| attrition desert | **did not fire**: 100 flat, 22 flat, and move points held at 16 — all on isolated desert cells | 3 | `attrition-desert-2026-11-13.txt` |
| wasteland 34 | **UNMEASURED**: the 1942 board has 0 wasteland cells; a forced `0x836`=14 lost nothing in 25 s, plain control also nothing | 2 | `terrain-scan-1942-2026-11-13.txt`, `wasteland-2026-11-13.txt`, `wasteland-control-2026-11-13.txt` |
| militia | enemy site 2, unowned site 20, own site 0 | 1 each | `militia-2026-11-13.txt` |
| sea range ladder | sub fires at d2=4 not d2=9; cruiser at d2=9 (34) not d2=16; carrier at d2=16 (25 twice) not d2=25 | 2/2/2 | `range-sub-cruiser-carrier-2026-11-13.txt` |
| air strike (land and ship) | **UNMEASURED**: code-7 events consumed (wp/rp advanced), target unchanged at 100; 200-event burst landed nothing | 2+2 and 200 | `air-2026-11-13.txt`, `air-ship-2026-11-13.txt`, `air-burst-2026-11-13.txt` |
| Q38 | 60 s full-board scan: 0 deltas, 0 unattributed | 1 | `q38-2026-11-13.txt` |

**Desert is a live contradiction, reported not changed.** The `0x1996` byte for desert is 35 = 0x23
(amount 3, dig-in bit 0x20). Its neighbours without the 0x20 bit (lake 3, polar 5) fire per pass;
desert did not damage a stationary piece at 100 or at 22, nor a piece carrying move points. The
pattern: the two entries that fired carry no flag bits, both that did not (desert `0x23`, wasteland
`0x1F`) carry `0x20`/`0x10`. Config labels desert `DISASSEMBLY` (and names all three runs) with jungle beside it on the same
`0x23` byte; the table value is untouched.

**Wasteland 34 is UNMEASURED.** The 1942 board has no wasteland cell at all (0 of 43,520 terrain
nibbles), so there is nothing to stand on. Forcing `0x836`=14 on an isolated cell lost nothing in
25 s, and the plain control lost nothing either. Next step: a 1986 board, a nuke to paint the cell,
then the same leg on the painted cell.

**Air strike.** The dispatch is real: `FUN_1ac5_0dbe`, 5-byte records in the ring at `DS:0xEFBC`,
pointers `0xE940`/`0xE42A`. Injected events drain and the target never loses strength, so an injected
event cannot reach the damage call; the gate is upstream (`FUN_1ac5_1206`, enemy aircraft within 3
cells, then the random at `0x148a`). Next step: drive the real UI command (`FUN_1ac5_0390`) or stage
an enemy aircraft record that survives the pass loop.



## The dry side's facility pass (PB-671, 2026-12-09; PM 14615, game 14619, frodo 14621)

**What the exe does.** `FUN_107e_0bd6`'s combat tail is two calls, not one (`decompiled.c` 1256-1265):

```
local_e = 4 - local_c;
if (1 < local_e && *(int *)((0xdb02==0)*2 + 0x1446) == 0 && FUN_107e_3b5e() != 0) {
  resolve_combat(1, 5);          // one mission slot, subtypes >= 5
  local_e = 3 - local_c;
}
resolve_combat(local_e, 1);      // the normal pass, subtypes >= 1
```

`local_c` is the pass's shared action counter and `4 - local_c` is what is left of the four-slot
tail. The first call therefore takes ONE slot and hands the rest to the second call as `3 - local_c`.

**The three gate words are the acting side's own.** `(0xdb02==0)*2` indexes the per-side bank
`0x1446` (reserve), `0x144a` (In) and `0x1452` (Out) — index 0 is owner `0x40` BLUE, index 1 is
`0x80` RED (writer 5068-5075; setup loop 13138-13147). It lands on the side that is attacking:
`0xe942` is the attacking side (resolve_combat pulls its attacker list from pieces whose side byte
`& 0xc0 == 0xe942`, 2888-2896), `0xe942 = 0xc350 ^ 0xc0` (1147), and `0xc350` is written from
`0xdb02` at 10425-10428. So `0xdb02` holds the OTHER side's index and `(0xdb02==0)` reads as "the
enemy is BLUE, so I am RED". A port must key the gate on the acting side, and that is what the exe
does rather than a reading of convenience.

**In and Out are re-derived, never the seat's economy numbers** (`FUN_107e_3b5e`, 3208-3225):
only when `1 < 0x19e` (era index > 1, i.e. 1986 and later); `In = 200 * max(owned subtype-5 sites, 1)`
— the floor is 200 even for a side that owns none (4704-4710, 5068-5072) — plus 200 per claimed row
`>= 0x40`; `Out = 50 * FUN_2dfc_1246 + 200` (4721-4723, 5073-5075), where the `-1` is inside
`FUN_2dfc_1246` (25592) and must not be subtracted again, plus 50 per claimed row below `0x40`;
returns 1 iff `In < Out`.

**`0xe814` bit 1 is an order claim, not an ownership census, and it has two shapes** (frodo 14631).
A *destination issued*: 2512 marks the destination of a started move (`param_4 == 0x200`), and 717
marks the site an own piece standing on enemy or neutral ground is ordered at (`FUN_188b_06f6` picks
it with no owner test when `param_4 == 0`, 6774-6780; the order word is `CONCAT11(2,site)` at 711).
A *neutral mission that yielded no action*: `FUN_107e_2696` is called at 2281 with `param_2 = 1`
after `select_next_mission`; for a neutral site it counts the pieces ordered there whose
`FUN_107e_543a` returns `0xff` (2318-2328) and, when that count is zero and `e2bc == 0`, it sets
`0x82` and returns 1 (2330-2331). The site is claimed precisely because NOTHING got to act on it —
"tried, produced nothing", not "a piece is marching on it". The bit is cleared by `cancel_movement`
(2652), by the site scan when the site is left with nothing (1381-1382), reset per round (`& 0xd` at
698, `& 1` at 13859), and it matters twice: 2923/the filter stop the next pass re-targeting the site,
and 3b5e reads it (3212-3218) for its +200/+50 claim terms. The ownership census is the *other*
routine: `FUN_2dfc_1192` counts `0x1102` bytes by owner and subtype over rows 0..0x53 (25565-25572),
and that is the census the stored In/Out are built from (5068-5075).

**The site filter** (2919-2924): byte non-zero, `(byte & 0xc0) == 0` — NEUTRAL, so an owned facility
is never taken by the first pass — the subtype `(byte & 7) >= param_2`, `(e814 & 2) == 0`, `e2bc`
zero, and `(0x1478 == 0 || 0x3f < local_16)`. `param_2` is a lower bound, not a class test: 5 admits
subtypes 5..7. In the single-player shape `0x1478` is 0, so the row-index clause is BYPASSED and the
filter is restricted by SUBTYPE only, never by index — the correct statement is "only subtypes >= 5,
and on the shipped tables only ids 64..83 CARRY subtype 5" (the 20 facilities, PB-153/T-033), not
"only ids 64..83 can be taken". So on real data the first pass is facility-only and exists only at
1986 and 2023. The 1918/1942 branch pins the reserve to 10000 every round (4699-4701), so a free-era
side can never be dry and the pass never fires there.

**The claim bit is in the filter, not only in the consumer** (frodo 14621 addition 2): `(e814 & 2)
== 0` is a condition of the 2919-2924 filter itself, the same bit the `0xe814` paragraph above names
as the order claim. That is the same refusal 2923 makes, so a site this side's orders already claim
is excluded before the pass scores anything, not merely skipped at the take.

**`1 < local_e` is a TWO-SLOT precondition** (frodo 14621 addition 3): `local_e` is `4 - local_c`.
The facility pass needs two slots of headroom — one for itself and one for the normal pass it hands
`3 - local_c`. At `local_c == 3`, with one slot of the four-slot tail left, the facility pass does
NOT run; a dry side that has already spent three missions this turn gets only the normal pass.

**`0x157e < 2000` gates two of 1256's three call sites, and both are modelled.** `0x157e` is the
round clock in 1/64 s (STRUCTS.md:79; MOVEMENT.md:45), so `-1` = stopped and `-1 < 2000` is true as a
signed compare. Split by arm, at the shipped literal (PB-786 (a); the old single
"READ-NOT-PORTED" verdict was true of 1256 only, and false for 1224/1228 from `b7080c2` on):
- **1224 (`select_combat_targets` = `FUN_107e_4c1c`) and 1228 (`FUN_107e_1f38`): READ + ENFORCED.**
  `bot.mjs:1378` `ROUND_CLOCK_GATE = 2000`, `:1379` `roundClockOpen()` reading `match.roundClock`
  (`:1384` the compare; `:1381` the absent-clock shape that returns true, the port's own round-end
  shape), `:2252` `clockOpen`, `:2253-2261` the `bot_skip` push naming `0x157e < 2000` (`:2257`), and
  `:2265 if (!clockOpen) break;` enforcing it on both arms. Graded by
  `web/test/nodes/pb787_attack_tail.mjs` arm (a9); mutants M-7 (gate forced open) and M-9 (clause
  read and named, not enforced) both red it.
- **1256: the ENTRY CADENCE, recorded and NOT coded.** The original enters the tail only inside the
  last ~31 s of a round (or once the clock is stopped); the port resolves the tail once per round,
  which is the cadence the card asks for (AC2, 1 round = 1 pass). No sub-round clock is invented to
  satisfy it. `PB671-clock` stays a tripwire for this stand-in only: it pins the port's always-true
  shape, so a green row says only that the stand-in did not move (PM 14651).
The other half of 1256, `local_c < 4`, is the headroom above.

**AI-only: read-not-proven.** `FUN_107e_0bd6`'s only caller is `FUN_1000_01da` at `1000:01da:122`,
inside `(param_1 & 1) && 1 < *(int *)0x1a0` — the same guard that runs `ai_command_process` over the
100 pieces (decompiled.c 110-122). That makes the whole tail an AI-only path. Marked READ-NOT-PROVEN:
the lines above were read, the full call graph around `FUN_1000_01da` was not walked.

**The gate's five literals (frodo 14631), each with the row that pins it.** The authorisation to ship
this card is these five and nothing else:
1. claim term = "a site this side has claimed this turn: a destination issued (2512, 717) or a neutral
   mission that yielded no action (2330)" — `PB671-claim`, `PB671-claim-null`.
2. `In = 200 * max(owned subtype-5 sites, 1)` — the floor holds at zero fields (4704-4710, 5068-5072),
   `PB671-in-floor`.
3. `Out = 50 * FUN_2dfc_1246 + 200` with the `-1` INSIDE 1246, applied once (4721-4723, 5073-5075), and
   read as 3b5e's own `Out`, never the seat's billed `out` — `PB671-out-1246`.
4. `0x157e < 2000` — the 1224/1228 arms are READ + ENFORCED (`bot.mjs:1378`, `:2249-2265`, the (a9)
   arm, M-7/M-9); 1256's ENTRY cadence is still recorded-not-coded. `PB671-clock` is a tripwire on
   that 1256 stand-in only, not evidence that the clause is unported.
5. `local_c < 3` / `1 < local_e` — the two-slot headroom, `PB671-headroom`.

**Port.** `web/server/bot.mjs`: `aiEconomyWords()` is 3b5e's three words, `facilityPass()` issues at
most one order at a neutral subtype-5 site and is called from `ordersFor()` before the march loop,
out of the same pass allowance, with the exe's `1 < local_e` head applied to `budget - spent + 1`.
The claim condition is `claimedSiteCells()`: the destination cell of one of this side's land orders
(the port's mapping of 2512/717) plus `recordTurnClaim()`, the sites whose own facility mission was
refused this turn (2330 — "tried, produced nothing"); the record is keyed on `match.round`, so it
clears at the round boundary like 698/13859. If either mapping is wrong, the claim expression is the
only thing that moves. Node `web/test/nodes/pb671_facility_pass.mjs`
(eleven tokens, including `PB671-claim`, `PB671-claim-null`, `PB671-headroom`, `PB671-in-floor`,
`PB671-out-1246` and `PB671-clock`); mutants
`web/test/mutants/pb671_facility_pass_mutants.py` (9/9 red).

## PB-767 — the acquire score: `FUN_194c_0832` :7534-7541 (2026-12-13)

`FUN_194c_0832` does not rank candidates by squared distance when it picks the PRIMARY target. The
scan reads each candidate's `local_c = dist2`, then discounts it before that candidate becomes the
running best:

```
7534  if ((local_c <= local_6) && (local_c < local_a)) {   ; in range AND beats the best so far
7535    uVar1 = local_c;
7536    if ((6 < local_22) &&                                ; the VIEWER's kind nibble is 7/8/9
7537       (((4 < local_1a && (uVar1 = local_c - 1, local_22 == 7)) && (local_1a < 7))))
7538      uVar1 = local_c - 2;                                ; a submarine against cargo (kinds 5/6)
7540    local_c = uVar1;  local_a = local_c;                  ; the SCORE is the next candidate's bar
7542    local_26 = local_1e;
7543    FUN_194c_15c6(param_1, iVar2, local_4);
7544  }
```

- `local_22` is the viewer's kind (`byte[param_1 + 0x906] & 0xf`, :7426) and `local_1a` the
  candidate's (:7488). Kind 7 submarine, 8 cruiser, 9 carrier; kinds 5/6 are the sea cargo codes.
- **All three conditions are KIND-nibble tests, not range classes.** The band is the raw nibble:
  viewer 7/8/9, candidate 5/6/7/8/9. The range-class map (`DS:0x194c`, kinds 5/6 -> class 1, 7 -> 2,
  8 -> 3, 9 -> 4) appears nowhere in :7536-7538, so no reading of this row may be written as "a sea
  class against a sea class" - cargo and hulls are one band here and three classes there.
- **-1** when the viewer's nibble is 7/8/9 and the candidate's nibble is 5-9 (cargo 5/6, or a hull
  7/8/9).
- **-2** when the viewer's nibble is 7 (a submarine) and the candidate's is 5 or 6 (cargo only - the
  `local_1a < 7` half of the same line). A submarine against a hull takes the -1, never the -2.
- The discount is applied to the SCORE, never to the threshold: eligibility at :7534 is the raw
  `local_c <= local_6` (the matrix cell), and the second half is the raw `local_c < local_a`, so a
  discount cannot pull a candidate inside a range class that refuses it. A cargo viewer (nibble 5/6)
  and a land viewer (0-4) both fail `6 < local_22` and get no discount at all.
- Read faithfully, the discount is a STICKINESS rule, not an acquisition preference: `local_a` is the
  bar the next candidate has to beat with its RAW distance, so a discounted winner is harder to
  displace. Slot order therefore matters - a cargo scanned first at d2=4 sets bar 2 and a boat at
  d2=2 cannot take the slot; the same two pieces in the other order keep the boat. That is the
  original's own order dependence, not a port choice.
- **The HOLD is a kinds 5-9 rule, and it has a clearing branch.** `:7430` clears the acquisition
  slot on every pass when the observer's nibble is 0-4, so a LAND or AIR observer has no hold at all
  and re-acquires from scratch each pass; `:7432-7436` also clears it for the sea kinds when the
  held target is on the observer's OWN side. Stickiness therefore exists only for observer kinds
  5-9, which is where the -1/-2 discount lives as well.
- The held target defends its slot with its RAW distance: :7447 stores the unbiased `dist2` into
  `local_a` and :7456 only turns the viewer toward it; the discount exists solely in the candidate
  branch above.

**Port.** `web/server/combat.mjs` `acquireScore(piece, other, distance2)` is the three lines above as
one function, read by BOTH pickers: the readable `chooseTarget` and the room-wide numeric pass
`computeTargets` (the path `resolve()` uses - a fix in one and not the other is how PB-204's squared
threshold failed to reach the board). `bestDistance` now carries the SCORE while the gate compares
the raw distance, and `heldDistance` keeps the held target's raw distance.

**PB-767b - the tie-break that was never in the exe.** `:7534` is `local_c < local_a` and nothing
else, so when a discounted incumbent's score equals the next candidate's raw distance the candidate
does NOT displace it and the answer follows SLOT ORDER. `321129c` kept that gate but also shipped
`|| (distanceTo === bestDistance && other.id < best.id)`, an id-string tie-break the exe has no line
for: the pick then followed the two pieces' NAMES. Both pickers now compare strictly and nothing
else; the id clause is gone from `chooseTarget` and from `computeTargets`. Graded by
`pb767_acquire_bias` arm (h), which runs both namings of both discount cases (a sub viewer against
cargo d2=4 and a boat d2=2, a cruiser against cargo d2=5 and a cruiser d2=4) and requires the
incumbent cargo in every one, in both pickers. Mutant `M-6-id-tiebreak-restored` puts the clause
back and reds (h); `PB767_MUTANTS` is 7/7. Frodo's `pb767/tiebreak-repro.mjs` returns rc=0 on this
head. `engageRange2` is
untouched: row 2 col 0 is still 0, so a submarine still never acquires land. Node
`web/test/nodes/pb767_acquire_bias.mjs` (arms a-g: both discount cases, the land-viewer control, the
score table's boundaries, the untouched range matrix, picker parity, and the held target's raw bar);
mutants `web/test/mutants/pb767_bias_mutants.py` (5/5 red: no bias, the viewer gate dropped, the
target gate dropped, the -2 flattened to -1, and the room pass left unscored).

**PB-771 check - the hold against a land/air observer, ties included.** The port's held rule
(`chooseTarget`'s `bestDistance >= heldDistance` and `computeTargets`'s identical line) runs for
EVERY observer, while :7430 gives land and air observers no hold at all. Reading the two side by
side across the port's own rules, the two agree everywhere except one case: an EXACT distance tie.
On a tie the port returns the held target (the `>=`), while a fresh scan takes the first candidate
in slot order and the port's own tie-break is the lower id - so when the held target carries the
higher id, a land observer that tied would keep its old target where the exe would switch. Every
strictly-nearer and strictly-farther candidate agrees, and the own-side clearing (:7432-7436) is
matched by construction, because the port never scans a friendly piece as a candidate. PB-771 pinned
that finding without touching a product byte; **PB-772 shipped the fix** (see its section below), so
`web/test/nodes/pb771_hold_tie.mjs` arm (a) now carries the equality token PB771-TIE-EQUALS and
expects the first candidate in scan order. The rest of the leg is unchanged: (b) a strictly closer
rival displaces, (c) a held id on the observer's own side falls back to the enemy candidate, (d) a
sea observer's tied hold stands (the exe's own kinds 5-9 rule), (e) both pickers agree, and (f) the
score is read as kind tests - carrier/cruiser vs cargo -1, submarine vs cargo -2, submarine vs a
hull -1, a sea viewer against a land kind -0, a cargo viewer against a hull -0.

## PB-770 — the 7525 acquisition report gates on the ACQUIRED piece (2026-12-13)

PB-761 (c) shipped the re-announcement with two stillness tests: the acquired piece's (correct) and
a still VIEWER (a port narrowing). PB-768 read the window and ruled the second one out: the state
7525 checks belongs to the acquired record - `local_8 = byte[local_1e + 0xc46]` (:7498), its kind
read off that same record at :7488 and compared at :7526 - and the acquirer never appears anywhere
in `FUN_194c_1636`'s window (:8026-8057). PB-770 therefore retires the viewer test: the report is
gated by the acquired piece's own still state and its own `0xd16` quiet window, and by nothing on
the observer.

| delta | exe | port | verdict |
| --- | --- | --- | --- |
| the 7525 re-announcement | the ACQUIRED piece's `(0xc46 & 7) == 0` (:7498) and its own `0xd16`; target kinds 7 and 9 (:7488, :7526); the acquirer is not in the window | `web/server/log.mjs` acquisition block: target still (`movedRound !== turn`), target kind submarine/carrier, target `reportQuiet` expired; `insideSight` only says this seat can see the contact, which is the entry rule's own test | **PASS** |

The narrowing PB-761 carried is what this row used to hide: with a still-viewer test, a player's
piece under way never re-announced a contact it was holding, and the same condition that silences
our own line also silenced a boat that was sitting still in plain sight. Both cases are now graded
in `web/test/nodes/pb761_report.mjs`: arm (f) kind 7 and arm (g) kind 9 on the tenth visit, arm (h)
re-cut so a FULLY moving viewer re-announces once at round 11, and arm (l) new - an acquired
submarine that moves every round stays silent through the window and speaks the round it stops, so
(l)'s silence cannot be a dead fixture. Mutants
`web/test/mutants/pb761_report_mutants.py` 6/6 rows: the clean tree plus M-1 proximity, M-2 moving
boat announces, M-3 no settle counter, M-4 the viewer-still gate put back, M-5 the acquired piece's
still gate dropped, each red by its own arm.

## PB-772 — the hold is a kinds-5-9 rule (2026-12-13)

The acquisition slot is cleared for a land or air observer on every pass (`:7430`, observer kind
nibble 0-4), so such an observer has no stickiness at all: it re-acquires and keeps the FIRST
candidate the scan meets, because the win test is strict (`local_c < local_a`, :7534) and a tie
therefore stays with the earlier slot. Only kinds 5-9 carry a slot across passes, and there the held
target's raw distance is the bar (:7447), so a tie is the hold. The port ran one `>= heldDistance`
rule for every observer until this card, which kept a land observer's tied target where the original
switches (PB-771's check, arm (a)).

| delta | exe | port | verdict |
| --- | --- | --- | --- |
| the held-target slot, by observer kind | `:7430` clears it every pass for observer nibbles 0-4; kinds 5-9 keep it, and `:7432-7436` clears it when the held target is own-side; `:7447` + `:7534` make a tie the hold for 5-9 and the earlier slot for 0-4 | `web/server/combat.mjs`: `holds = numericKindOf(piece) > 4` gates the `bestDistance >= heldDistance` line in BOTH pickers (`chooseTarget` and the `computeTargets` pass `resolve()` walks); the tie-break stays the lower id, which is the port's stand-in for slot order | **PASS** |

Graded by `web/test/nodes/pb771_hold_tie.mjs` (arms a-f, arm (a) now PB771-TIE-EQUALS) with mutants
`web/test/mutants/pb772_hold_kind_mutants.py` 4/4 rows: clean, M-1 every observer holds -> (a), M-2
no observer holds -> (d), M-3 the room pass holds always -> (e). `pb767_acquire_bias` is unchanged
and still green: the score, its bar and the sea hold are what that leg pins.

## PB-773 / PB-774 — the round-end dispatch pick: `FUN_1c0d_0b8a` / `FUN_1c0d_0c40` (read 2026-12-13, built PB-774)

PB-761's card carried this as a GAP row. It is NOT a target pick: nothing is acquired and no `0xbde`
is written anywhere in the window. It is a per-side MARKER plus a silent settle stamp.

`FUN_1c0d_0b8a @ 1c0d:0b8a` (decompiled.c 9478-9523, size 181) sweeps slots 0..99 and a slot
qualifies when all four hold: `byte[0x906+i] != 0` (occupied), `byte[0xd16+i] == 0` (its own settle
counter idle), `(byte[0x906+i] & 0xf) != 7` (NOT a submarine), and `(byte[0xc46+i] & 7) != 0` (the
piece is **seen or active within six tick steps** - the same low-3 counter 7116 and 7525 read, which
PB-734 grades and PB-742 rules on; it is an ACTIVITY counter, not movement, and the mover never
writes it). It keeps, per owner side
(`(byte[0x906+i] & 0xc0) == 0x80` is side 1), the piece with the LARGEST kind nibble, strict
(`local_e[side] < local_c`), so of two equal kinds the earlier slot wins; the slot index lands in
`local_6[side]`.

Then for side 0 and side 1 it calls `FUN_1c0d_0c40 @ 1c0d:0c40` (9526-9545): **`byte[0xd16] = 10`**
first, then, when the owner bits are not the human (`0xc350`) and `3 <= *(int*)0x1552`, two draws -
`FUN_3711_0fb2(x, y, 7, owner == 0x80)` and the `0xfb` printer `FUN_259b_055e(0xfb, 0, 0, 0xe, 4, 1)`
(the printer PB-761's card left as an Open RE Question).

Call site: decompiled.c 4596-4603, at the END of a full sweep (`99 < *(int*)0x147c`), immediately
after `FUN_15f4_0664()` (the per-round settle decrement the port already mirrors). Guard
`*(char*)0x1582 == 0 && *(int*)0x154e == 0`, then it bumps `0x154e` and clears `0x1582`, so it runs
at most once per sweep that ended idle. `0x1552` is the order/level word (set 2 at 13148 and 3 at
13200, clamped to 3 at 10215-10216) and it gates only the DRAW - the `0xd16 = 10` stamp is
unconditional. Not walked: the rest of the `0x154e`/`0x1582` account (4422-4490, 4980-4981), read as
the sweep's busy/pending counter and not traced to a call graph.

**Port (PB-774).** `web/server/dispatch.mjs` is the port, called once per round from `lobby.mjs` at
the round end, one line after `deliverSeatLog` (`dispatchRoundEnd`), because the exe's site is the
END of a sweep that ended IDLE and the port builds a round's lines after its tick: a fence read
inside `tick.mjs` would see the previous round's count. The idle fence is `match.reportsThisRound`,
written only by `log.mjs`'s `stampReport` and read-then-zeroed at that site, so a round whose log
printed a line picks nothing whatever moved. It applies the four tests in the exe's order
(`dispatchEligible`), keeps the largest kind per side with the strict `<` that makes an earlier slot
win a tie (`dispatchSlot`), and stamps the winner with `reportQuiet = 10`
(`stampDispatch`). It does not go through `log.mjs`'s `stampReport` because nothing printed - but it
does write `reportRound`, which is not a report: the exe stamps at the END of the sweep, after that
round's own reports, so the pick holds the NEXT ten visits and never the round it was made in. The
port builds a round's log once, after the tick, through `reportReady`, so `reportRound === round` is
the one fact that keeps that round's line. The fourth test is `view.mjs`'s
`sightCounterUnion`, the PB-734 aging counter read as the UNION over the piece's enemy seats (the
exe's byte is one global written by every enemy observer), behind one predicate (`hasEnemyEye`) so
the walk and the filter cannot disagree. Kind is read through
`combat.mjs`'s `numericKindOf` (the port's one reading of `0x906 & 0xf`); kind 0 is not a slotted
kind (aircraft carry 0 here) and never wins. The pick is DERIVED and held in a WeakMap keyed by the
match, never written onto it: a field on `match` is packed and bound into SQLite on every save, and
the 1000-room bench priced that at 10.6x -> 9.7x of the round arm's headroom for a one-round marker;
the entry point `dispatchPicks` is one walk of the piece list with the kind read only for a piece
that moved. The seat's view
carries the far side's pick only when that side is the computer's (`dispatchForSeat`, gated on
`botSide`), because a room here is one human per seat and the exe's own gate is "not the human".
The page gates the DRAW on its Message Level (`web/public/dispatch.mjs`, level 3 only) and paints a
one-cell ring (`render.mjs`'s `dispatch` layer). One call per round is the port's mapping of the
exe's once-per-idle-sweep guard, as PB-773 §5 required. Two consequences are carried, not hidden:
the marker does not consult sight (the exe's draw does not either, so in the concealed era it can
name a bot unit the seat has not found), and the stamp is a round-end event the port has no sweep
for, so it lands on the round boundary rather than mid-pass.

| delta | exe | port | verdict |
| --- | --- | --- | --- |
| the round-end dispatch pick | `FUN_1c0d_0b8a` picks one held, non-submarine, non-quiet piece per side (largest kind; held = seen or active within six tick steps) and `FUN_1c0d_0c40` stamps its `0xd16 = 10`, then draws a marker for the non-human side at level >= 3 | `dispatch.mjs` picks by the same four tests and stamps `reportQuiet = 10` silently, once per idle round (`dispatchRoundEnd`); the page rings the computer side's pick at message level 3 | **PASS** (PB-774 re-cut, node arm `pb774_dispatch_pick`, mutants 8/8) |

The stamp is the half that matters: in the original one unit PER SIDE has its quiet period reset
every qualifying sweep even though it emitted no line, so its next engaged or acquisition report is
held for up to ten visits; before PB-774 the port let that unit report at once.

## PB-776 / PB-777 — the report gates read the ACTIVITY COUNTER and the settle byte (read PB-776, built PB-777, 2026-12-13)

PB-776 asked whether 7116's stillness test reads the cell or the order bit. It reads neither: the test is
`(0xC46 & 7) == 0` plus `0xD16 == 0`. PB-777 then built the port's half of it (card `PB-777`, PM 15765,
amended by frodo 15770). Re-derived from the load image (`CHQ_unpacked.EXE`, md5
`d66cf37892b53e109f0bd032f9236c29`) and the export (`decompiled.c`, md5 `547f99f9`, 49,686 lines);
29 assertions in `/mnt/nas/host-ops/openchq/pb777/probe_pb777_gate.py`, rc 0 only when every byte holds.

### The gate is three tests, none of them positional

| at | bytes | test |
|---|---|---|
| 194c:0274 | `c7 46 f8 01 00` | `local_a = 1`, the class this exchange will stamp |
| 194c:0279 | `83 7e ec 07` | `cmp [bp-0x14],7` — the ATTACKER's kind is 7 (submarine) |
| 194c:027f | `c7 46 f8 06 00` | `local_a = 6`, the submarine SIGHTING seed |
| 194c:0284 | `f6 46 fc 07` | `test [bp-0x4],7` — `0xC46` bits 2:0 are 0 |
| 194c:028a | `80 bf 16 0d 00` | `cmp [bx+0xd16],0` — the settle byte |
| 194c:02a2-02a7 | `24 d8` / `0a 46` / `88 87 46 0c` | keep bits 7..3, OR the class into bits 2:0 |

No cell, no order and no distance is read in the window. The carrier arms (:7123 attacker, :7126 target)
carry `0xD16 == 0` and no third test, so a carrier's report is spaced by the settle byte alone.

### `0xC46` bits 2:0 age; they are not a per-pass mark

The live pass runs the sweep once per PIECE (`FUN_15f4_0002`'s visit, call at `:4542`) and the aging once
per ROUND (`15f4:0664` → `194c:061c`, calls at `:4597`/`:4697`). `FUN_194c_1636` (`:8024-8057`) is the
same sweep written as one batch — sweep (`194c:166e`) → `194c:1685 test byte [bx+0xc46],7` →
`194c:168c mov byte [bx+0xd16],0x0a` → aging (`194c:169b`) — but its ONLY call site is `:11273`, inside
the `0x1478 != 0` film branch (MOVEMENT.md: film_mode), so that function describes playback, not live
play. It is separable without the call-site argument too: `FUN_194c_1636` pushes `param_2 = 1` at
`194c:1668` (`b8 01 00`) before the sweep call at `194c:166e`, and the announce at `:7525` requires
`param_2 == 0`, so the batch caller can neither announce nor report whatever `0x1478` holds — two
independent markers for playback, not one. The aging itself is `194c:061c`: `+1 & 7` for every counter whose low bits are already non-zero
(`:7317-7322`), a 0 stays 0, and the low three bits are cleared instead of aged while `0x1478` is set
(`:7323-7325`). Its only live caller is `FUN_15f4_0664`'s opening `if (*(int *)0x1478 == 0) FUN_194c_061c();`
(`:4697`), i.e. once per ROUND, after the pieces have been visited. So a writer's class c is what the
counter reads for the rest of its own round, and it reads 0 on the (9-c)-th round counting that one:
seed 1 reads 1,2,3,4,5,6,7 then 0 — eight rounds; seed 5 reads 5,6,7 then 0 — four; seed 6 reads 6,7
then 0 — three. Those three counts are the byte's arithmetic, and they are NOT the port's six.

### Who writes bits 2:0 — PB-782's audit of every assignment to `[x+0xc46]`

Export `decompiled.c` md5 `547f99f9`; addresses from the load image by disassembly of each function.

| at | line | function | writes |
|---|---|---|---|
| 194c:09b5 | :7520 | FUN_194c_0832 | `& 0xf8 \| 1`, or `\| 6` when the TARGET is a submarine — ORDINARY SIGHT: every enemy record inside the observer's spot radius |
| 194c:0be0 | :7479 | FUN_194c_0832 | `& 0xf8 \| 5` — the observer's own byte when a spotted enemy SITE is inside `*0xc704` |
| 194c:02a7 | :7121 | FUN_194c_000e | `& 0xd8 \| 1`, `\| 6` when the piece is a submarine — the exchange |
| 194c:14a2 | :7911 | FUN_194c_141c | `& 0xf8 \| 1` — an enemy aircraft inside d² < 0x191 (the WRITE; the range COMPARE is `194c:1490`, the read `8a 84 46 0c` at `:149a`) |
| 194c:0657 | :7322 | FUN_194c_061c | `& 0xf8 \| (n+1)&7` — aging |
| 194c:0665 | :7324 | FUN_194c_061c | `& 0xf8` — the `0x1478` clear |
| 194c:0581 | :7268 | FUN_194c_0486 | whole byte 0 — the record is destroyed |
| 1ac5:13b9 | :8950 | FUN_1ac5_12da | whole byte 0x20 — placement |
| 1ac5:145f | :8966 | FUN_1ac5_12da | `\| 6` — placement onto a concealed enemy cell under `0x1478` |
| 1ac5:1480 | :8971 | FUN_1ac5_12da | `\| 1` — placement onto a cell whose owner differs |
| 1c0d:02a9 | :9103 | FUN_1c0d_00b4 | `& 0xf8 \| 1` — entry into an enemy-held cell |
| 391f:0304 | :32522 | FUN_391f_02de | `\| param_2` then `& 0xf8` (`:32524`) — a one-cell set/clear pulse; no caller in the export |

Writers of the same byte that never touch bits 2:0: the order bit 6 (`15f4:0301`, `15f4:0322`,
`194c:0f56`, `194c:0f7f`, `194c:1708`, `20b1:ee1`); the fired bit 3 (`194c:0210`); the damage bit 4
(`194c:03cf`); the active bit 5 (`1c0d:0691`); `1c0d:075c`'s `& 0x5f`; the whole-record copy
(`1c0d:089d`); `FUN_1ac5_0afc :8635` and `FUN_194c_0486 :7268` clearing the byte.

**So ordinary sight WRITES it and the draw does NOT.** The painters (`FUN_188b_027a :6530`,
`FUN_188b_02be :6549`) only READ bits 2:0 to choose ground repaint vs the live-unit paint; no paint path
assigns the byte. The mover `FUN_16ee_0008` never touches it either, so PB-776's "per-pass once-only"
wording is withdrawn: it is the aging sight/activity counter.

### The exe has one byte; the port reads it two ways

Plainly: the exe has ONE byte per piece here and the port reads two fields in its place.

In the exe that byte is written by ordinary sight (`194c:09b5` — seed 1, or 6 for a submarine target,
for every enemy record inside the observer's spot radius) and by the event paths above; it ages `+1 & 7`;
and it is READ three times over — by the painter, by the report gate (`194c:0284`) and by the round-end
pick (`1c0d:0bab`).

Why the port cannot use one reader: its sight table is PB-734's per-seat draw memory, and `liveSight`
re-seeds a submarine at the observer's FULL class radius (`rules.mjs insideSight`). That radius is a
6-byte-stride table of squared distances at DS base `0x328b0` (DS:0x195b is file `0x3420b` there),
indexed by the OBSERVER's class at `:7494`, and it reads **26 / 10 / 17 / 26 / 37 / 20 / 30 / 0** for
classes 0..7 — the `26/10/17` earlier rows quote is classes 0, 1 and 2 of that table, not the table, and
no base reads it as a three-entry list. The exe's sweep collapses the radius for a SUBMARINE TARGET: once that target's counter is
live, a surface observer re-spots it only inside d² <= 2 (`:7512-7515`), so a boat three cells away ages
out to 0 in six steps and its report can fire. Ported straight, the union reader answers 2 for that boat
in every round, and the submarine arm and the acquisition re-report would never fire — PB-761's
(f)(g)(h) measured exactly that on arm G (`sightCounterUnion` = 2, rounds 1..14). So the port keeps two
readers: `sightCounterUnion` for the pick and the draw, `activityOf` + `settleQuiet` for the report gates.
The deviation is the missing sub-target collapse in `tickSightMemory`, not a difference in what the exe
writes.

### The order bit is bit 6, and it is ORDER cell vs POSITION cell

`15f4:0301 and byte [bx+0xc46],0xbf` clears it every pass; `15f4:0322 or byte [bx+0xc46],0x40` sets it from
`DS:0x96E`/`0xA3E` (order) != `DS:0x1B6`/`0x286` (position). A piece that ARRIVED clears it; a piece whose
order is blocked keeps it, so a wedged, ordered submarine is under way. Its only readers are the submarine
acquisition radii `:7495` (sub viewer + unordered candidate -> 10) and `:7503` (viewer ordered, or candidate
unordered -> 2) — the NUMBERS are PB-762's.

### What this did to the port's rows

| row | exe | port at `0b264ae` | verdict |
|---|---|---|---|
| submarine-engaged | 7116: attacker kind 7, counter 0 (nothing happened to it for six tick steps), `0xD16` 0 | `reportReady(sub) && activityOf(sub) === 0 && settleOf(sub) === 0 && firedIn(sub)` (`log.mjs`) | **PASS** (PB-777: node arm `pb777_report_gate` (c1)-(c4), `pb761_report` (d)/(e)/(l) re-cut) |
| acquisition report | 7525 + `:7498`: the ACQUIRED piece's counter 0 and its own `0xD16` 0 | the same two terms on the target, then `stampActivity` (class 6 sub / 5 general) | **PASS** (PB-777) |
| round-end pick (PB-773/774) | 9501: highest kind with `(0xC46 & 7) != 0` and `0xD16 == 0` | `dispatchEligible` reads `sightCounterUnion` (held = seen or active within six tick steps) | **PASS**, unchanged by this card |

Two port deviations, carried rather than hidden:

- **The counter is not the sight table.** The card's first mapping was "gate on the sight-counter union",
  and that reader cannot serve this gate: `match.sight` is written by ORDINARY SIGHT (PB-734's draw
  memory), so a piece standing inside an enemy's radius reads a constant 2 and is never quiet. Measured on
  PB-761's arm-G fixture: `sightCounterUnion` = 2 in every round 1..14
  (`web/test/probes/probe_pb777_union.mjs`). A union gate would retire the acquisition re-report
  outright. So the port keeps two readers: `sightCounterUnion` for the pick and the draw, `activityOf`
  (`web/server/activity.mjs`) for the report gates. The exe reaches one byte because its sweep collapses
  the re-spot radius for a submarine target (`:7512-7515`); the port's `tickSightMemory` does not, which
  is the deviation — see "The exe has one byte; the port reads it two ways" above (PB-782).
- **Two fields for one byte.** The exe's `0xD16` has two live writers — the report emitter (`194c:3b1`, line
  `:7169`) and the dispatch pick (`1c0d:0c49`, line `:9534`) — read at `15f4:04c2`, decremented once per
  visit at `15f4:04ea`, zeroed at `15f4:04e0`. The
  "spotted" stamp at `194c:168c` sits in `FUN_194c_1636`, whose only call site is the `0x1478 != 0` film
  branch (`:11273`), so it is a playback write, not a live one — PB-782 owes a live DOSBox read of
  `0xD16` after a sighting before that stamp is called live. The port keeps
  the piece's own report quiet on `reportQuiet` (PB-761's graded field, read by the dispatch pick) and the
  spotted stamp on `settleQuiet` + `settleRound`. Folding them would re-price PB-774's arms inside this
  card. The settle is a per-VISIT clock, and the port's visit is the `tickSightMemory` call - two per port
  round (PB-734's documented deviation), so its ten visits are five rounds. That is what puts the
  acquisition re-report at round 11, the number PB-761's closed arm already measured.

### Port calibrations, stated as calibrations (PB-777 re-cut, frodo 15834)

Two of the numbers the rows above lean on are the PORT's, not the byte's. Declared here, not hidden:

- **The six-round activity window is a PORT CALIBRATION.** `activity.mjs` returns `elapsed + 1` for EVERY
  class and writes `actClass` without ever reading it, so a class-5 or class-6 stamp is held six rounds
  where the byte holds it four or three. `ACTIVITY_TICKS = 6` is the port's window: PB-761's arm (e) grades
  11 (six rounds plus ten visits at two per round) and the byte's own arithmetic lands the re-report one
  pass later. So arm (e)'s "six rounds" is the port's window, not the byte's. The behaviour is FROZEN —
  PB-761 is closed, its 11 stands — and the fix is PB-783, gated on the DOSBox read.
- **The settle's rate against 15772's literal.** 15772 says "minus 1 per round, cleared at 1". The exe
  decrements once per piece VISIT and only takes 1 -> 0 while `(0xC46 & 7) == 0` (`:4570-4578`, the
  "cleared at 1" clause). The port spends one per `tickSightMemory` call — two per port round — and floors
  at 0 (`web/server/view.mjs`). Both numbers are declared because the 11 depends on them.

Which of the byte's writers the port actually writes: **three of the four**, as of PB-784. The two the port had
first: the reporting submarine's own exchange stamp (`web/server/log.mjs` — `stampReport` + `stampSpotted`,
class 6) and the acquisition target's stamp (class 6 for a submarine, 5 otherwise). PB-784 added the two
it lacked, in one round-end call (`log.mjs`'s `stampExchangeWriters`, from `lobby.mjs` after the seat logs
and before the pick): the attacker-side general exchange stamp — the class comes from `194c:0274`/`:027f`
and the WRITE is `194c:02a7` at `:7121`, class 1 or 6 for a submarine, whatever the shooter's kind — and
the aircraft overflow, whose range COMPARE is `194c:1490` and whose WRITE is `194c:14a2` at `:7911` (an
enemy aircraft inside d² < 0x191 in the exe's half-cells, i.e. `d² <= 100` on the port's cell grid; a
submarine is exempt). The fourth, `194c:0be0` (class 5, a spotted enemy SITE inside `*0xc704`), is still
NOT written.

Neither new writer reports: both stamp the activity byte and then plant the settle pair
(`reportQuiet` + `settleQuiet`, `log.mjs`'s `stampActedUpon`), while leaving `match.reportsThisRound`
alone - a stamp is not a report and the pick's fence counts reports. The settle write is a PORT
DEVIATION, declared here: the exe writes ONLY `0xC46` at `:7121` and `:7911`, and its `0xD16` has two
live writers (`:7169` the emitter, `:9534` the pick). frodo 15834 §2 required any new writer to write
both fields or teach the pick to read both; the port takes the first horn, so a piece that fires or
sits under an enemy aircraft is quiet for ten visits and fenced from the pick for the same ten.

Because the port keeps `reportQuiet` and `settleQuiet` as two fields standing in for one byte: every future
writer must write BOTH, or the pick must be taught to read both (frodo 15834 §2). PB-784's two writers
stamp the ACTIVITY byte AND plant the settle pair (`reportQuiet` + `settleQuiet`), while deliberately
leaving `match.reportsThisRound` alone — a stamp is not a report, and the pick's fence counts reports.

Arm (l) now proves a narrower thing than its name. With `movedRound` retired from the gate, its "moving"
fixture sets a port field no reader consults, so (l) is a regression guard against a gate re-introducing
`movedRound`, not a moving-contact control. Its 11 stands.

**The card's shape, measured, replacing the 15824 literal:** `0b264ae..738189a` = 10 files, +726 -25;
`738189a..b8f3fd1` = 1 file, +2 -2 (the hit-map ledger's line shift only); this re-cut = `docs/re/COMBAT.md`,
`web/server/activity.mjs` (comments only, no executable line) and two `git mv`s into `web/test/probes/`.

**The citation's line, at the tree it cites.** The sentence above that sends the reader to
`web/test/probes/` is line **1052** in this commit. The numbers other rows quote are other trees and stay
true there: `994` at `b8f3fd1`, `1046` at `6ecfaaa`, and `1042` at `d6a18c7` — the re-cuts' own prose moved
it, so a line number without a tree is the one claim this file must never make.

Both probes ship at the depth they grade — `web/test/probes/`, beside `pb716_flush_child.mjs` — and run
from a clean clone with no `node_modules` (the app has none):

```
git clone <repo> && cd <repo>/web/test/probes
node probe_pb777_union.mjs      # rounds where the ACQUIRED piece reads union === 0: []
node probe_pb777_cadence.mjs
```

Their tails at this head: union 2 at r1..r14 and `[]`; cadence act 1,2,3,4,5,6 then 0 at r7, settle
10,10,10,10,10,10,8,6,4,2,0 with 0 at r11.
