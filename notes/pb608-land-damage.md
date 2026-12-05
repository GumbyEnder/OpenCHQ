# PB-608 — land/naval combat damage: the function, its modifiers, its ranges, and the port

Read 2026-12-05 against `/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c`
(49,686 lines) and the table bytes in `modern/extracted/exe/CHQ_unpacked.EXE`. Every DS offset below
is `file = 0x328b0 + DS` (the mapping `docs/re/COMBAT.md` uses for 0x18f0 → 0x341a0).

Branch: `pb608-land-damage`, cut off the SERVED tip `abf04ed` (PB-611), which is what
`refs/heads/web` and live `/api/version` both answered when the worktree was made.

## 1. Which function resolves a land/naval attack's damage

| Role | Function | Address | decompiled.c | Callers |
|---|---|---|---|---|
| the per-piece pass that runs the fight | `FUN_15f4_0002` | `15f4:0002` | 4369-4606 | the round loop; `:4545` is the exchange call |
| **one exchange: matrix byte + all modifiers** | **`FUN_194c_000e`** | **`194c:000e`** | **7020-7133** | `FUN_15f4_0002:4545`, gated on `0xbde != 0xff` and `0xc46 & 0x20` |
| applies damage, and spends the target's move points | `FUN_194c_03ba` | `194c:03ba` | 7175-7205 | `FUN_194c_000e:7113` (only caller that removes strength) |
| target acquisition / engage thresholds | `FUN_194c_0832` | `194c:0832` | 7395-7549 | `FUN_15f4_0002:4542` |
| squared distance | `FUN_188b_0216` | `188b:0216` | 6496-6519 | both of the above |

A piece fires at most once per pass, only while it holds a target and the active flag: `:4545` is
inside `if ((*(char *)(iVar7 + 0xbde) != -1) && ((*(byte *)(iVar7 + 0xc46) & 0x20) != 0))`.
That is the "once every pass" the port replaces with the manual's two-round beat
(`combat.shotEveryRounds = 2`, a documented deviation, not this card).

## 2. The damage byte and the modifier chain, in code order

`bVar3 = byte[targetKind + attackerKind*9 + 0x18f0]` at **:7033** — 9-byte rows, so a target kind 9
reads `a*9+9`, the NEXT row's column 0 (the `kindNineColumn` bytes the port already carries).
`:7035` makes a zero cell no shot at all: every modifier sits inside `if (uVar8 != 0)`.

1. **Terrain cover, the DEFENDER's cell** (`bVar2 = byte[target + 0x836]`, **:7036-7059**)
   - mountain `10`: defender kind 1/3 → `d - (d>>2)` (20→15); kind 2 → `d - d/6` (20→17)
   - capital/base/city `4..6`: kind 1/3 → `d - (d+1)/3` (20→13); kind 2 → `d - d/5` (20→16)
   - integer arithmetic everywhere; the port's `coverFor()` matches, cell for cell.
2. **Flank/rear** (`:7064-7071`) — gated on `attackerKind < 7 && targetKind < 5`, and on the
   defender's link naming a THIRD piece (`0xbde != 0xff && != attacker`):
   same facing → `<<1` (rear); `(attackerFacing ^ 1) != defenderFacing` → `d + d/2` (flank).
   Because the gate is the KIND nibble, cargo (kind 5/6) may flank — the port gated this on
   `domain` and forbade it. Fixed here (see §4).
3. **Land attacker vs ship target** (`:7073-7081`): `kind < 5` against `kind > 6` only plays an
   event/sound and suppresses the carrier-hull spawn block at the tail (`local_e = 1`). It does not
   change the damage — the matrix cell for land→ship (35 for infantry/tank against cruiser/carrier)
   lands as written.
4. **Shore cap** (`:7082-7093`): `attackerKind > 6 && targetKind < 5 && dist² > 2` →
   `cap = strength - 30`; `if (cap < 25) d = (int)d/2` (**integer**); `d = min(d, cap)`;
   `0 < d` or no shot.
5. **Subs against land**: range class 2's land column is 0 (`0x1956` = `00 05 05 05 05 11`), and the
   damage cell 7→land is 0 — no acquisition, no damage. Port agrees.

## 3. Ranges (squared thresholds, not cells)

`0x194c` = `00 00 00 00 00 01 01 02 03 04 05 05` (file 0x341fc): kinds 0-4 class 0, 5-6 class 1,
7 class 2, 8 class 3, 9 class 4, 10-11 class 5.
`0x1956` (file 0x34206), dumped this turn:

```
cls 0  5  5  2  2  2 | 26
cls 1  5  5  2  2  2 | 10
cls 2  0  5  5  5  5 | 17
cls 3 10 10 10 10 10 | 26
cls 4 17 17 17 17 17 | 37
cls 5  0  0 20 20 20 | 20
```

Land vs land is `dist² <= 5` = two cells with one axis (2,1), not (2,2). Column 5 is the piece's own
notice range, not a target column — `FUN_194c_0832` reads it at `:7474` / `:7519` (`class*6+0x195b`).
Port: `engageRange2()` reads `config.combat.rangeMatrix`, refuses class-5 targets, and compares
squared distance — matches, and is already pinned by `pb204_sea_engage_squared`.

## 4. What the port had wrong, fixed on this branch

`web/server/combat.mjs`

**(a) the shore clause was gated on `domain`, the exe gates on KIND.** `damageFor()` tested
`attacker.domain === "sea" && defender.domain !== "sea"`. The exe's condition is
`6 < uVar5 && uVar6 < 5` (`:7083`). Cargo is kind 5/6 (PB-202's sea class), so a transport offshore
was capped and halved by the port and never by the exe. Measured on a plain defender at strength 50
(cap 20): **18 vs the port's 9**; at strength 20 (cap −10) the port produced **no shot at all**
where the exe lands the full 18. The same mis-spelling blocked flank/rear for cargo; both gates now
read the numeric kind (`attackerDamageCode` / `defenderDamageCode`).

**(b) the halving was floating point.** The exe's `:7090` is `local_8 = (int)local_8 / 2`. The port
did `amount / 2`, so a carrier's 5 against entrenched infantry read **2.5** and put half a point into
strength. Now `Math.trunc`: **2**.

Pinned by `web/test/nodes/pb608_land_damage.mjs` — **58 comparisons executed** (53 `eq` + 5 `must`;
the sea-defender loop is 3 hulls x 4 arms, so the static count is 50 and the run is 58): matrix cells,
cover arithmetic, flank/rear on the covered cell, the sea-defender/no-flank arms, the cargo-can-flank
arms, five shore values, resolve-level cargo and submarine arms. The commit message on 3db5ae6 said
"26 arms" — that was the PINNED VALUES list counted instead of the file (frodo 13694); the constant
value 26 in that sentence is the tank->infantry cell, not an assertion count. Mutants:
`web/test/mutants/pb608_land_damage_mutants.py`, 2 mutants, both red as required.
Parent red at `abf04ed` with only the pin copied: rc 1,
`the exe halving is integer: the 9->3 cell of 5 becomes 2, never 2.5: 2.5 !== 2`.

Pinned values worth naming: tank→infantry 26, infantry→tank 17, tank→tank 20, tank→entrenched 20,
entrenched→tank 17, cruiser→cruiser 25, cruiser→carrier 34 (a*9+9), carrier→entrenched 5,
sub→cruiser 34, sub→land 0; mountain 20→15/17, city 20→13/16, 17→14; flank 20→30 and 13→19, rear
20→40.

## 4b. Flanking at sea — manual l.755 vs the exe (PB-608 pin, owed in 13694)

Manual l.755: "there is no 'flanking' at sea". The exe agrees, and it agrees by KIND, not by domain:
the gate at `:7064` is `uVar5 < 7 && uVar6 < 5` — the DEFENDER's nibble must be a land kind, so a
cruiser (8), carrier (9), submarine (7) or loaded transport (5/6) never takes the flank or rear
multiplier from anything. The same gate lets a transport (kind 5/6 < 7) flank a LAND defender, which
the old `domain === "sea"` spelling forbade — that is the behaviour change counted as "what does
change" in the pin (a tank cargo's 7-cell flanked reads 10, reared 14; the old gate left both at 7).

Pinned as 14 arms: three hulls x (no rear, no half) plus a transport defender, then the cargo-attacker
flank and rear. **MANUAL-CONSISTENT**; nothing to report as contradicted.

## 5. Deviations and open items (marked)

- **MANUAL-CONSISTENT, still not ported (PM 13693, card PB-613):** p.22's "when a unit attacks or is
  attacked, some of its movement ability is lost" is real in the exe (`0x6fe` on both sides, §6), and
  l.755's "sea units are never pinned" matches the land-kinds-only write. The port has no move-point
  field at all, so only the pin half is modelled. Arithmetic is read; the pacing effect is
  **UNVERIFIED**. PB-613 (after PB-612) owns it as a resource model, not a damage figure.
- **MANUAL-CONTRADICTED, kept on purpose:** "causes damage to a single enemy unit once every other
  round" (p.22) vs the exe's once per pass. Port keeps 2 (`shotEveryRounds`), already recorded as
  D-017.
- **PB-202's "which of 5/6" is answered by PB-609, not here:** boarding is a +4 on the land kind
  (`FUN_16ee_0008` :5279), so an INFANTRY cargo is kind 5 and a TANK cargo is kind 6 — both exist,
  and the row follows what is aboard. This card's arithmetic does not depend on it (the shore/flank
  gates are identical under either); the damage numbers for cargo ashore do, 18 for row 5 and 9 for
  row 6 (PB-609 pins the pair). COMBAT.md s2 still says "18 or 9" per the gate review.
- **UNVERIFIED:** the frequency a cargo piece actually shoots ashore with no destination clear
  (`0xc46 & 0x40`), because `FUN_194c_0832:7474` doubles a submarine's notice range at a stationary
  target; the port models the sub rule, not a cargo variant, and no live leg covers it.
- **Doc correction folded into `docs/re/COMBAT.md` s2.3 and a new s2.5:** the kind gate, the integer
  halve, and the un-ported move-point bill.

## 6. The exchange's full arithmetic, for the record

```
:7033  d = byte[0x18f0 + attackerKind*9 + targetKind]      # zero -> no shot
:7036  cover (defender's 0x836): mountain 10 / city 4..6, by defender kind
:7064  flank: attackerKind < 7, targetKind < 5, defender's link is a third piece
         same facing -> d *= 2 ; attackerFacing^1 != defenderFacing -> d += d/2
:7082  shore: attackerKind > 6, targetKind < 5, d2 > 2
         cap = strength - 30 ; cap < 25 -> d = (int)d/2 ; d = min(d, cap) ; d > 0 or no shot
:7096  attacker, kind < 5:  0x6fe[attacker] -= (kind == 2 ? byte>>1 : byte)     # RAW cell
:7113  FUN_194c_03ba(target, d, moveCost, sound)
         :7185  strength[target] -= d ; < 1 -> FUN_194c_0486 (removal)
         :7197  0x6fe[target] -= moveCost ; floor -25 ; target kind < 5 only
                moveCost = (targetKind == 2 ? byte>>1 : byte)
```
