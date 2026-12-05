# PB-609 — the full `0x906 & 0xf` type nibble → unit map, pinned as a table test

Read 2026-12-05 against `/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c`
(49,686 lines) and the table bytes in `/mnt/nas/Projects/Command HQ/modern/extracted/exe/CHQ_unpacked.EXE`.
Every DS offset below is `file = 0x328b0 + DS`, the mapping the rest of `docs/re/` uses.

Branch: `pb609-kind-map`, cut off `3db5ae6` (PB-608's tip, which is `abf04ed` + one commit; `abf04ed`
is what `refs/heads/web` and live `/api/version` both answered when the card was picked up).

## 1. The table and the routine that writes it

| Role | Function | Address | decompiled.c | Callers |
|---|---|---|---|---|
| reads the nibble, WRITES the cargo transform | `FUN_16ee_0008` | `16ee:0008` | 5105-5320 | `FUN_15f4_0002:4527` (the per-piece move pass, `0x147a`, param 0), `FUN_16ee_1882:6284`, `FUN_284b_12b6:21621`, `FUN_391f_0062:32423` and `:32428` |
| kind → class (the map this card is named for) | table | `DS:0x1a01` | — (read where a class is needed) | `file 0x342b1` |
| class → kind (the creation path's inverse) | table | `DS:0x2e21` | — | `file 0x356d1` |
| the slots a NEW piece may be written with | table | `DS:0x2e22` | — | `file 0x356d2` (12 bytes: `01 02 07 08 09`) |
| kind → range class | table | `DS:0x194c` | read by `FUN_194c_0832` | `file 0x341fc` (PB-608 s3) |
| kind → move allowance | table | `DS:0x19a6` | read by the pass scheduler | `file 0x34256` |

The read and the two stores, with lines:

```
:5139  bVar2 = *(byte *)(param_1 + 0x906) & 0xf          # the kind, read ONCE
:5273  if (bVar2 < 5) { if (local_16 < 3) { ...          # local_16 = get_terrain_type(x,y)
:5279        *(char *)(uVar5 + 0x906) += 4               # BOARDING: water under a land kind
:5305  else { ... if (2 < local_16 && bVar2 < 7)
:5307        *(char *)(uVar5 + 0x906) += -4              # ALIGHTING: land under a cargo kind
:4523  if ((uVar8 & 0xf) == 3) 0x906 += -2                # a move reverts entrench 3 -> 1
```

So `1 → 5` and `2 → 6` on boarding, and back on landing. That is what makes the two cargo rows
distinguishable, and what PB-202 could not see with one constant.

## 2. Every nibble 0..15, from the dump

`0x1a01` (file 0x342b1), dumped this turn:
`00 01 02 01 02 01 02 03 04 05 00 00 00 00 | 20 3a` — the table is 14 bytes; `20 3a` is the `" :"`
string that follows it.

| nibble | class | what it is |
|---|---|---|
| 0 | 0 | empty slot, no unit (allowance 0 at `0x19a6`, absent from `0x2e22`) |
| 1 | 1 | infantry |
| 2 | 2 | tank |
| 3 | 1 | **entrenched infantry** — a STATE, not a unit; a move reverts it to 1 (`:4523`) |
| 4 | 2 | no unit: allowance 0 and never in `0x2e22` (the class map would call it a tank if one existed) |
| 5 | 1 | **infantry in a transport** (1 + 4) |
| 6 | 2 | **tank in a transport** (2 + 4) |
| 7 | 3 | submarine |
| 8 | 4 | cruiser |
| 9 | 5 | carrier |
| 10-13 | 0 | no unit — four zero tail bytes |
| 14-15 | — | past the table: a read returns `20`/`3a`, the string `" :"`. Nothing stores these. |

`0x2e21` = `00 01 02 07 08 09` (class 1 → 1, 2 → 2, 3 → 7, 4 → 8, 5 → 9); `0x2e22` = the creation
slots `01 02 07 08 09`. Neither ever writes 3, 4, 5 or 6, which is why the cargo kinds exist only as
a transform of the land kinds.

## 3. The port's own mapping, value by value

`config/game.json`, `combat.measured.value.damageMatrix.kinds` (read by `web/server/rules.mjs:525-531`
into `damageKind`, name → kind byte):

| port name | kind | matches the dump |
|---|---|---|
| infantry | 1 | yes |
| tank | 2 | yes |
| entrenched infantry | 3 | yes (state, not unit) |
| submarine | 7 | yes |
| cruiser | 8 | yes |
| carrier | 9 | yes |

The port does **not** store 5/6 in a piece: `web/server/move.mjs` (`syncTransport`) keeps the land kind
and sets `transport: true`, and the row is resolved at read time. That resolution was the defect
below. `web/server/combat.mjs` `transportDamageKindFor()` now maps the cargo by its land kind name
(`config/game.json` `combat.transportDamageKindByCargo` = `{infantry: 5, tank: 6}`), with
`combat.transportDamageKind` (5) kept as the base for an unnamed cargo — PB-202's behaviour.

## 4. The defect this map resolves

PB-202 shipped ONE constant for every cargo, so a tank in a transport read the infantry row. The rows
differ only against land, and the parent/tip probe says it plainly:

```
parent abf04ed:  tank cargo at d^2 1 vs infantry ashore: base=18 shoreFire=false
tip (this branch):                                 base=9  shoreFire=false
```

Row 5 = `18 16 14` against infantry/tank/entrenched; row 6 = `9 8 7`. At sea they agree (a
submarine's row reads 100 against both columns 5 and 6), which is why PB-202's single arm passed.

Pinned by `web/test/nodes/pb609_kind_map.mjs` (every nibble, both inverse tables, the class
round-trip, config's allowance bytes, both cargo rows, and the resolve path) and
`web/test/mutants/pb609_kind_map_mutants.py`:

```
M0-clean-tree                 PASS
M-1-constant-cargo-row        PASS(red: a TANK cargo reads kind 6)      <- resolver back to one constant
M-2-swapped-cargo-rows        PASS(red: config carries the infantry cargo row (5))  <- map transposed
2 mutants, 2 red as required, 0 wrong
```

**Parent leg:** the pin copied onto a clean `abf04ed` worktree reds at import
(`does not provide an export named 'transportDamageKindFor'`, rc 1) and the standalone probe above
measures the defect at the same tree (18 where the exe says 9). Tip: ONE_CTX_OK, rc 0, twice.

## 5. Config correction folded in

`measured.cellsPerRoundByKind["3"].note` called kind 3 "transport". It is not: `0x1a01` puts 3 in
class 1 (infantry) and `:4523` reverts it to 1 on a move, so it is the dug-in state and it moves
because its allowance is zero, not because it is cargo. The note now says that.

## 6. UNVERIFIED

- Whether the engine ever stores **10/11** in `0x906`. Nothing in the image writes them; `0x2e22`
  holds only 1/2/7/8/9. The table row records what a read returns, not a unit.
- Whether anything reads `0x1a01` **past index 9** in practice: indices 10-13 are zeros inside the
  table, 14-15 are the next string. No caller was found that indexes above 9, but the reads are
  bounds-free in the dump, so "no such read exists" is not claimed — only "no such kind is stored".
- The class table's use for a **moving** piece is inferred from the `FUN_16ee_0008` gates (which read
  the nibble directly, not the class). The class map's own reader was not walked line by line;
  its bytes and its inverse are read, and both agree with the transform.
