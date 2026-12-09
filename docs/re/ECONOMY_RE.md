# ECONOMY_RE — the oil budget, measured in DOSBox (RE-E5) and decoded

Written 2026-11-19 by game, for T-033 under the economy brief (room 7666-7669, 7670).
Evidence directory: `docs/re/evidence/re5/`. All figures below are from captures in that
directory; nothing here is inferred from the manual alone.

## 1. What RE-E5 measured (DOSBox, 1986 Blue)

Harness: `/mnt/nas/host-ops/openchq/re-e5/{re5-probe.py,re5-live.py,re5-era.sh}`.

### 1.1 Opening panel and globals — 1986 Blue, alt byte set (`alt_e32c = 1`)

| reading | value | where |
|---|---|---|
| reserve `DS:0x1446` | 3000 | `0_globals_1986blue.txt`, `re5_alt_1986blue.globals.txt` |
| In `DS:0x144A` | 2200 | same |
| paid `DS:0x144E` | 2200 | same |
| Out `DS:0x1452` | 1870 (setup value) | same |
| cash `DS:0x148E` | 2000 | same |
| pieces blue / red | 31 / 35 | `re5_alt_1986blue.globals.txt` |

Blue's 31 pieces by kind: `2 n=6`, `3 n=8`, `7 n=4`, `8 n=9`, `9 n=4`; Red's 35: `2 n=14`,
`3 n=8`, `7 n=7`, `8 n=6` (+4 not printed in the tail of the capture).

### 1.2 One full round live-sampled (`re5-live.py sample`, 24 s)

- Round boundary: reserve 3000 -> 3388; Out reset 1870 -> **1812**; paid **1812**.

  > **CORRECTION (PB-659, 2026-12-07).** That 1812 was the *peacetime* pass's last write
  > (city 1750 + 2 x 31 pieces, no region flags at that instant), not the value the opening frame
  > paints. The 1986 war-room opening frame reads **1870 blue / 820 red**: the war pass
  > (`FUN_15f4_0e7a`) bills 20 per owned region flag, 6 a seat. See
  > `/mnt/nas/host-ops/openchq/pb659-re/REPORT-659-step1.md` (five-era census, zero residual).
  > The round frame (`FUN_15f4_0664`) does bill 1812 blue from round 1 on, with all 20-per-flag
  > charges on red (PM 14273, candidate original bug ported on purpose).
- 3388 = 3000 + In 2200 - Out 1812, so the settlement is `held + In - Out`.
- **In = 200 x owned type-5 fields**: 11 fields = 2200. Confirmed by the capture's field count.
- **Paid 1812 = 31 x 50 + 200 + 2 x 31** — the city term plus 2 per piece.

### 1.3 Ships are charged (the manual is wrong)

Ordered Blue submarine (piece 12) from (82,50) to (82,45), all water: the 5-cell leg moved the
sub and Out went 1812 -> 1817, while the round's reserve delta fell by exactly 5. **Ships are
charged the 5 moving-piece base, no kind allowance.** MANUAL p.27's "ships use none" is
contradicted by the running code; the brief says code what is measured, so ships are charged.

> PB-661 (frodo 14399, static): the 5 is charged ONCE PER ORDERED PIECE PER ROUND, not per cell -
> `FUN_15f4_0664` walks the units flagged 0x40 (dest != pos) and charges 5 (4798) + the piece's own
> allowance 0x19a6[type] (4803) for each. The DOSBox leg above orders one hull once, so its single
> +5 cannot tell the two frequencies apart; the disassembly can, and it does.

### 1.4 Shortage

Wrote the spend accumulator `0x1456 = 9999`. The next round opened with the reserve forced to
**0** (not the 40 floor) and paid **40**. Matches "reserve 0 on a shortage round, floor 40
unless short".

### 1.5 Era gating — closed by capture, not disassembly

`re5_alt_1918blue.png` and `re5_alt_1942blue.png` (scenario index `DS:0x19E` = 0 and 1, alt
byte set) show the oil panel slot occupied by the **YEAR** panel: no In/Out/reserve bars. The
two early scenarios carry no fuel meter, which is what `resources.fuel.freeEras` encodes.

## 2. Term table — every Out term against room 7668

`web/server/resources.mjs` `oilFlow()` is the single place these are computed.

| term (7668) | implemented | pinned by | status |
|---|---|---|---|
| `50 x producing paying-cities + 200` | `cityOut` | `t033_oil` rates leg; `economy` opening | PINNED |
| `2 per piece` per round | `perPiece x pieces` | `t033_oil`; `resources` empty-board leg | PINNED |
| `+5 per ordered piece` per round | `orderOut`: the 5 base, once per piece with a live order | `t033_oil`; `pb661_order_bill` | PINNED (STATIC + RE-E5) |
| `+ kind allowance for an ordered land piece` | infantry 17 = 5+12, tank 29 = 5+24 (`moveCostByKind`) | `t033_oil` (5+12 / 5+24); `pb661_order_bill` | PINNED (STATIC) |
| ~~`20 per air unit` per round~~ | REMOVED by PB-659 - the 20 in `15f4:0664` is the region-flag term, and no pass charges a standing cost per aircraft | `pb659_frames` | RETIRED |
| `In = 200 x owned type-5 fields, min 200` | `inPerWell`, `inMinWells` | `t033_oil`; §1.2 | PINNED |
| reserve starts 3000, cap 10000 | `reserve`, `reserveCap` | `t033_oil`; §1.1 | PINNED |
| floor 40 unless short; 0 on a shortage round | `reserveFloor` + `short` | `t033_oil`; §1.4 | PINNED |
| `lost = floor(deficit x cities / lastOut)`, x1.5 capped in 2023 | `oilIncome`, `meter.lastOut` | `t033_oil` | PINNED |

The air term is coded from the brief's own Out list (room 7668) and paid in the brief's order:
cities, then each air unit, then each piece. It is distinct from `airMission` (the 20 spent when
a mission is ordered, `FUN_15f4_0d7e` 4839); both now exist and both are pinned. The 1986 opening
carries no aircraft, so the measured 1812 and 1754 are unchanged by it.

One honest gap:

1. **Red's paying-city count disagrees with the original.** Our 1986 board pays Red for 10
   cities; the DOSBox opening shows paid 1150, i.e. 19 cities (`19 x 50 + 200`). Blue's 31
   matches exactly. The difference is a territory/era-table fact, not an oil formula, and it
   predates T-033; it is filed as PB-161 (needs RE on which sites pay) rather than a silent
   widening of this one.

## 3. The remake's opening versus the original's

`openMatch("1986", matchSites("1986"))` + `seedOwners`:

| side | fields | paying cities | pieces | In | Out |
|---|---|---|---|---|---|
| blue | 11 | 31 | 2 | 2200 | 1754 |
| red | 8 | 10 | 2 | 1600 | 704 |

- **In matches the original on both sides** (2200 / 1600) — the type-5 field count is right.
- **Blue's paying count matches** (31); the Out difference is entirely the piece term: the
  remake's opening roster places **2 pieces a side**, the original scenario has **31 / 35**.
  With 31 pieces the formula reproduces the port's 1812 exactly (1750 + 62); the original's
  opening frame is 1870/820 (PB-659).
- The roster gap is T-013b's subject, not T-033's; T-033's own AC ("opening In and Out match
  RE-E5 within 1 display unit") therefore cannot be met on Out until the roster is full. The
  In leg can be, and is.

## 4. Captures (bytes and md5; CIFS mtime is not a witness)

In `docs/re/evidence/re5/`:

```
5878575358f235861d601ed642d27247  re5_after_return.png
c2e1c8ab01bf38a480589b519e2e7a69  re5_alt_1918blue.png
13bab3b38c5cfa546434ae146e79bf8f  re5_alt_1942blue.png
cd0c1ff10442fea07b65f7d782b3dc71  re5_alt_1986blue.png
7780328d6cea683becbe7f929d26870f  re5_oil_1986blue_open.png
511f604cb46731b051e186ecc46dea3e  re5_alt_1918blue.globals.txt
70dc8b1118a1fb57364e0fd0a9bdece5  re5_alt_1942blue.globals.txt
7e2ad39201444c067dd69062a112c4fc  re5_alt_1986blue.globals.txt
870ca50b15c00ef0dd3981a52cf1a1ce  0_globals_1918blue.txt
9d1d19691db6158e20535457e5e27f0d  0_globals_1942blue.txt
a5cd8a53730f3ceaa2ae358d5a3d115d  0_globals_1986blue.txt
```

## 5. Load bench — the fixture is pinned, and the per-event cost

`node tests: 110 passed, 0 failed, 11 skipped` on this branch, `load_test` included.

The red that prompted the PM ruling (7744) was a **workload** change, not overhead. With the
faithful floor of 40 the settlement never lets a side go dry, so bench pieces keep marching for the
whole window; the old code drained the reserve, a side went dry, the walk stopped, and the bench was
quietly measuring less movement. Over the same number of ticks:

| | move events | attrition | capture | blocked | tick |
|---|---|---|---|---|---|
| branch, before the fixture pin | 332,810 | 198,832 | 558 | 172 | 17.0 ms |
| pre-change | 144,161 | 90,950 | 44 | 83 | 11.9 ms |

Per-event cost, measured directly (`t033-bench-probe`, 1,000 rooms x 8 pieces, funded, 20 ticks,
183,008 moved cells each side, fresh rooms, median of 5):

| tree | tick | ms per move event |
|---|---|---|
| base `288a7dd` | 282 ms / 20 tick passes | **1.54 us** |
| branch (after the hot-path work below) | 341 ms / 20 tick passes | **1.87 us** |

The residual is the new rule's **per-room-per-round settlement** (a site scan plus two side
settlements), not per-cell work: per move event it is only 0.33 us. Two hot-path defects found and
fixed on the way, both measured: `oilReadout()` (the page's payload object) was being built per
side per room per round inside `oilIncome` — replaced with the same short-circuit arithmetic minus
the object; and `buildOilSummary` called `layerOf` per piece (two `String()` allocations per piece per
room per round) — replaced with `isAirPiece`, the same predicate without allocation. 1.98 -> 1.87 us
per move event.

The fixture is pinned so the bench measures hot-path cost at a fixed workload (PM 7744): exactly one
land piece per room marches, re-ordered onto a fresh 60-cell lane when the lane is spent, and every
other piece is pathless. That is ~150k move events over the run — the old fixture's ~144k — and it
no longer depends on the reserve rule. The 10x floor is unchanged.

Result at the tip: tick **11.6-11.8x**, round **10.6-11.4x** over 1,000 rooms x 8 pieces (host busy
6-9%); full snapshot 20-38 ms depending on how much route payload the run holds, recorded as a known
cost, not a regression. The round-trip leg keeps its own six 60-cell orders, so the `>= 360 route
steps restored` assertion still grades a real payload.



## 3. RE-E3 - capture pays the CAPTURER 2 b and sets the site unready for 15 rounds (PB-155)

Measured 2026-11-19 ~22:2x ET on the running DOSBox original (scenario index 2 = 1986,
Blue seat), probe `docs/re/evidence/re3/ree3.py`, raw logs in the same directory.

Method: read the site table (type/owner byte at `0x1102+id`, timer byte at `0x10ae+id`) and both
cash slots (`0x148e`/`0x1490`, 40ths of a billion) every 0.1 s while a teleported blue ground
piece walks one cell onto a red city. The capture reward is separated from the payday by the
round counter: a cash step on a sample where `0x1476` is unchanged cannot be income.

| run | site | owner before -> after | capturer cash step | loser cash step | round at the flip | timer `0x10ae[site]` |
|---|---|---|---|---|---|---|
| `re-e3-site6-sample.log` | 6 (219,26) city | red -> blue | blue **+80** | red **+0** | 20 -> 20 (same) | 0 -> **15** |
| earlier run, site 13 (268,30) | 13 city | red -> blue | blue **+80** | red **+0** | 18 -> 18 (same) | 0 -> **15** |
| earlier run, site 5 (189,25) | 5 city | red -> blue | blue +142 (80 reward + 62 payday) | red +20 (payday) | payday in the same window | 0 -> **15**, no other site's timer changed |

So: the sign is the CAPTURER gaining (+80 units = 2 b), the loser gains nothing, and the captured
site takes exactly the 15-round timer. `money.captureReward` (2000 M) and
`readiness.captureRounds` (15) are therefore MEASURED, not merely decoded: the "confirm-or-refute"
caveat in `notes.captureReward` is closed by this section.

The timer decays one per round: site 5 read 15 at its capture and 0 fifteen rounds later
(round counter advanced by exactly that much), which is the `readyRound = round + 15` shape.

Not measured: a capital capture (no cash expected) and an oil field capture were not re-run here;
the type test in `pb155_capture.mjs` pins the code path, the original's type-3/type-4 condition is
what decompiled.c 9179-9182 shows.
