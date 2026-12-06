# PB-619: the capital predicate, the 8-bit purchase timer, and era index 4

Source: `decompiled.c` (path in `docs/re/ENDGAME.md`), `CHQ_unpacked.EXE` sha256
`e8f1fac5a88ffc1a`, DS->file `+0x328b0`.

## (a) The exe's capital predicate, and the port's set per era

`FUN_1c0d_000c @ 1c0d:000c` (decompiled.c **8980-8999**, file 0xF6DC):

```c
bVar1 = *(byte *)(local_6 + 0x1102);
if (((bVar1 != 0) && ((bVar1 & 7) < 3)) && ((bVar1 & 0xc0) != param_1)) break;
```

**Exe predicate: `byte != 0 && (byte & 7) < 3`** (plus the owner-bits comparison). The port's
`web/server/capitals.mjs:27-29` uses **`type === 1 || type === 2`**. These differ exactly on a
site whose subtype nibble is 0 while the byte is nonzero (owner bits set, e.g. 0x40/0x80/0xC0):
the exe would count it as a capital, the port would not.

Sets over the baked tables (`web/data/eras.json`, generated from
`data/cbr_type_by_era.json` sha256_16 `b97b968283e62aed`; raw bytes cross-checked):

| era | fileEra | exe predicate | port `capitalRows` | same? |
|---|---|---|---|---|
| 1918 | 0 | 10, 11, 17 (3) | 10, 11, 17 (3) | yes |
| 1942 | 1 | 10, 11, 17, 35, 62, 63 (6) | same (6) | yes |
| 1986 | 2 | 10, 35, 62, 63 (4) | same (4) | yes |
| 2023 | 3 | none (0) | none (0) before the launch draw | yes |

The five raw era arrays (file eras 0-4, 84 bytes each) contain **no nonzero subtype-0 byte**, so
the two rules name identical sites on every shipped year. That is the whole difference: it is a
latent predicate difference, not a live data difference. 2023 opens with no file capital; the
port's launch draw writes subtype 1/2 to two subtype-4 sites (`capitals.mjs:99-150`, PB-607), so
the *runtime* 2023 set is two sites but the *file* predicate is still empty - the draw is the
port's answer to a file that ships no rolled capitals, not a second predicate.

`web/test/nodes/pb619_capital_predicate.mjs` grades the table above per era: the raw-byte
predicate against the literal set, `capitalRows` against the same set, `capitalSetFor()` (the set
the win check reads) for the three file years, and the empty file set for 2023. It fails if a
future bake introduces a nonzero subtype-0 site (i.e. if the two rules stop agreeing) or if
`capitalRows` drifts from the predicate. No product change until the PM rules.

The mutant: `web/test/mutants/pb619_capital_predicate_mutants.py` rows 2/2 - clean green, and
`isCapitalType` widened to count subtype 4 (cities) reds arm **a**.

## (b) The 8-bit purchase timer at decompiled.c 25987 / 25951

`FUN_2dfc_1874 @ 2dfc:1874` (decompiled.c **25924-25991**) runs on a purchase, once per bought
site, and marks nearby friendly sites unready:

- 25946-25951: `uVar4 = *(byte *)(param_3 + 0x1580) + 1;` clamped at 0xff and stored as an
  **8-bit counter per side** at `0x1580 + side`. (`param_3` is 0/1: its callers pass
  `*(int*)0xdb02 == 0` at 3439 and `*(word*)0xe978` at 8229.) This is the timer store.
- 25987 stores the computed readiness byte into each site's `0x10ae`
  (`*(char*)(site + 0x10ae) = local_e`). It is the 8-bit readiness store the PM's line number
  points at; it is in the same function, one statement after the guard.
- 25983-25985: in era **0x19e == 4** only, a capital site (subtype < 3) gets `local_e = 0`
  while the per-side counter is **< 6**. So in the concealed year the first six purchases do
  not make capitals unready; the seventh onward do.

**Can it be reached? Yes, on every purchase path.** Caller chain:

```
player buy -> FUN_107e_1612 @ 107e:1612 (call 1647)  \
player buy -> FUN_107e_3b5e @ 107e:3b5e (call 3406)   > FUN_107e_40a8 @ 107e:40a8 (:3439)
                                                         `-- only when 0x1478 == 0 and 0xe94c == 0
AI buy     -> FUN_1ac5_008e @ 1ac5:008e (:8229) ------> FUN_2dfc_1874
```

`FUN_107e_40a8` (3426-3450) is the purchase stamp: it calls `FUN_2dfc_1874(site, priceByte,
side)` before charging `FUN_23aa_0cba`. Both call sites are live shipping code; the store is not
dead. The only guard is *around* the call (film mode 0, suppression byte 0), not on the store.

## (c) Era index 0x19e == 4

The era-name table is at **DS:0x500e**, an array of word pointers; index 4 is word
`0x4032` -> the string at DS:0x4032:

```
0 0x401a " 1918"
1 0x4020 " 1942"
2 0x4026 " 1986"
3 0x402c " 2023"
4 0x4032 " ????"
5 0x4038 "STANDARD"
```

**Index 4 selects `" ????"`** (leading space), the concealed far-future scenario. That is why
the era-4 branches (income, capital readiness, nuke switching) are the ???? rules, not a year.
