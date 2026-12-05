# PB-589 — production readiness after a buy: exe vs port

Reported in room 13358 (reply). Branch `pb589-readiness`, base `origin/web` 2fab3ad.

## 1. The exe function

`FUN_2dfc_1874 @ 2dfc:1874` (347 bytes), `modern/docs/ghidra/export/decompiled.c:25924-25991`.

The buy/place handler `FUN_1ac5_008e @ 1ac5:008e` calls it after the unit is placed, with the
site record under the buy cell, the unit's price byte and the side:

    FUN_2dfc_1874(cVar3, *(undefined1 *)(uVar4 + 0x2e16), *(undefined2 *)0xe978);   // line 8229
    cVar3 = FUN_2724_00e3(x, y, 0);                                                 // 2724:00e3, record at the cell
    uVar4 = unit type (0..5 gate at 8225)

The second caller is `FUN_107e_40a8 @ 107e:40a8` at line 3439 (same three arguments).

### Inputs

| input | where it is read | meaning |
|---|---|---|
| build site id | `param_1` (site record index 0-83; caller gets it from the record at the cell) | the site whose production is pooled |
| unit cost | `0x2e16[unitType]` byte (`param_2`) | the price in the manual's billions (infantry 10, tank/aircraft 20) |
| side | `param_3` 0/1 | owner bits 0x40 / 0x80 |
| radius | `FUN_188b_0216` distance, `d^2 < 0x191` (401) | 20 cells, X wrapped at 320 |
| capital weight | `local_6` = 1 + owned records with subtype < 3 among 0-63, any distance | divisor for the price term |
| friendly city count | `local_14` = 1 + number of owned records 0-63 with d^2 < 401 | divisor for the pool |
| existing timers | byte `0x10ae[record]` | rounds still unready |

### Formula (as the code orders it, lines 25941-25988)

    counter 0x1580[side] += 1
    list[0] = build site                                   ; pre-seeded
    for record in 0..63:
        if owner(record) != side: continue
        if subtype(record) < 3: caps += 1                  ; initial 1
        if dist2(build, record) < 401:
            list[count++] = record
            sum += 0x10ae[record]                          ; build site summed ONCE, here
    total = sum + (price * 80 / 3) / caps                  ; two integer divisions
    timer = total / count                                  ; +1 when total % count > count/2
    for every list entry:
        write timer
        but if subtype < 3 and era_index == 4 and counter < 6: write 0

Reading not from the code: the era string -> index map and the subtype-0 case below are marked
UNVERIFIED.

## 2. Port, side by side

`web/server/readiness.mjs` (post-fix line numbers).

| step | exe | port |
|---|---|---|
| entry | `FUN_2dfc_1874` @ 2dfc:1874 | `poolReadiness` :146, called from `economy.buy` :249 |
| build site | record under the buy cell | `home` :151 — the site, or `nearestProducer` for a dock (D-025 construct) |
| price term | `(price*0x50/3)/caps`, integer | `floor(floor(billions*80/3)/caps)` :163-164 |
| caps | `1 +` owned subtype<3, records 0-63 | `max(1, capitalBase + capitals)` :99-108, type 1/2 |
| pool | build site + owned 0-63, wrap `d^2<401` | `readinessNeighbours` :114-125, producer kinds only |
| sum | scan's records only (build site once) :25969 | **was** the duplicated list (twice), **now** `unique` :170 |
| count | 1 + scan count | `listed.length` :172 |
| timer | `floor(total/count)`, `+1 if rem > count>>1` | same :173-174 |
| write | timer to every entry; capital -> 0 on era 4, builds 1-5 | `readyRound = readyAt`; capital -> 0 when exempt :176-183 |
| storage | byte `0x10ae`, truncates above 255 :25987 | unbounded round number |

### Differences found

1. **Sum double-counted the build site's timer.** The exe pre-seeds the build site into the list
   (25952) and appends it again in the scan (25968), so it counts twice in `count` — but `sum`
   (25969) adds its timer only once, in the scan. The port summed `listed`, so a build site that
   already carried a timer contributed it twice. FIXED.
   Reachable: a level-5 bot buy at an unready site (`allowUnreadySite`, PB-262), and a hull bought
   at a dock whose nearest producing city is still tired.
2. **The concealed-era exemption skips the write; the exe writes 0.** 25985 sets `local_e = 0` and
   25987 stores it, so a capital that already had a timer is cleared to ready. The port left the
   old timer in place. FIXED.
3. **The 8-bit store at 25987 truncates `timer` above 255.** The port keeps a whole round number.
   Not fixed: `timer` needs a side with no owned capital (caps 1) and a pool of 2 for a 20b unit
   (266) — a side with zero capitals has lost every capital, which the win check ends first, so
   the wrap is UNVERIFIED as reachable in a live match.
4. **Subtype 0.** The exe's capital test is `subtype < 3`, the port's is type 1/2. B-3 read the win
   check as `<3` but the data never shows subtype 0 on an owned record; UNVERIFIED, left as 1/2.
5. **Era test.** The exe tests global `*(int*)0x19e == 4`; the port tests era strings
   `"9999"`/`"????"`. The index->string map is the port's, UNVERIFIED from code.
6. **Peace skip.** The port returns before the formula when peace is active (PB-245, manual p.31).
   No exe counterpart is measured; it is not part of this formula.

## 3. Fix and proof

`web/test/nodes/pb589_readiness_exe.mjs` uses two named cases with the exe's numbers, both a hull
bought at a dock whose producing city ("Depot") is tired at 30:

| case | pool | caps | scan sum + base | count | exe timer | old port |
|---|---|---|---|---|---|---|
| A "Cap in the pool" (capital 2 cells from Depot) | Cap, Depot, Post | 2 | 30+12+0 + 133 = 175 | 4 | 44 | 51 |
| B "Cap far away" (capital 90 cells off) | Depot, Post | 2 | 30+12 + 133 = 175 | 3 | 58 | 68 |

Plus C: the concealed era clears a capital's existing 25 to 0 on builds 1-5 and tires it on build 6.

Mutants (`web/test/mutants/pb589_readiness_mutants.py`): M-1 restores the duplicated sum, M-2 drops
the capitals from the divisor, M-3 restores the skip-the-write exemption. All three RED-AS-REQUIRED.

## 4. Not changed

No config byte: the constants (radius 401, 80/3, capital base 1) were already the decoded ones.
Product bytes: `web/server/readiness.mjs` only.
