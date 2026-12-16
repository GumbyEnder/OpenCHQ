# AI.md — the original's site defence, read from the disassembly (T-015 Part B)

Source: `decompiled.c`, the Ghidra export at
`/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c` (read 2026-11-13; the same
program as the project `~/agents/game/ghidra-probe/CHQ.rep`, `CHQ_unpacked.EXE`). That copy is
1,596,459 B, **md5 547f99f9**, and every line number below means *that* file. A second export exists
at `/tmp/chq-export-backup/decompiled.c` (1,595,932 B, md5 5c7b185c) which agrees through line 1200
and then drifts — it puts `0xe94c` at 3407/3412/3435 and the two setters at 13223/15149 — so a
grader on the other copy must re-find each cite by content, not by number. Addresses are
segment:offset as Ghidra names them. A claim the bytes do not settle is written as an open question
with the experiment that would settle it — never as a number the remake runs on.

## 1. Where the AI acts

`FUN_1000_01da @ 1000:01da` (lines 90-121) is the turn hook. Once per AI turn it refreshes the
per-site score row for all `0x54` = 84 sites, then runs the piece pass:

```
112:  uVar1 = FUN_107e_0fa4((uint)local_4, 0, 0);
113:  *(undefined1 *)(local_4 + 0xea6e) = uVar1;      // 0xea6e = site score
115:  ai_command_process(local_4);
```

`ai_command_process` is `FUN_107e_4616 @ 107e:4616` (line 3679). The defence itself is
`FUN_107e_0bd6 @ 107e:0bd6` (lines 1126-1268). Its loop (1173-1204) does this:

* `0xe942` = `0xc350 ^ 0xc0` — the side taking this turn (1146);
* `0xe47e` = one flagged site from a two-entry table (1147);
* pick the site of ours with the **lowest** score byte (`0xea6e`) not yet visited in this pass
  (`(0x1102 & 0xc0) == 0xe942`, `(0xeb78 & 1) == 0`, 1174-1183);
* mark it visited (1184) and act, **at most three successful actions per pass** (1188-1203):
  * `FUN_107e_1612` — buy a defender at the site, at most once per pass (`local_a == 0`, 1185-1189);
  * `FUN_107e_1750` — send a unit, but only when that site's score is **negative** (`0xea6e < 0`,
    1190-1193);
  * `FUN_107e_1ace` — the garrison hold (§4 of PB-687's reading) and `FUN_107e_1bec` — the air
    dispatch over the 30-slot air table, once per pass (`!bVar2`), both read in §10 below;
* after acting, rescore the sites it touched (1235-1237).

### 1a. The pass ceiling is the constant 3 (combat tail 4); `0xe94c` is a repeat counter

The routine keeps **one** counter, `local_c`, initialised once (1142) and incremented at fourteen
sites. Every gate on it reads that same counter — it is not three separate budgets:

```
1142:  local_c = 0;                      /* the one action counter this pass                */
1188:  local_c = local_c + 1;           /* 0bd6 site loop: buy (FUN_107e_1612)             */
1192:  local_c = local_c + 1;           /* 0bd6 site loop: dispatch (FUN_107e_1750)        */
1195:  local_c = local_c + 1;           /* FUN_107e_1ace                                   */
1199:  local_c = local_c + 1;           /* FUN_107e_1bec                                   */
1209:  local_c = local_c + 1;           /* era-gated FUN_107e_51b6 (1207-1208)             */
1213:  local_c = local_c + 1;           /* era-gated FUN_107e_5500 (1211)                  */
1218:  local_c = local_c + iVar4;       /* ai_turn_process(3 - local_c) at 1217            */
1222:  local_c = local_c + iVar4;       /* execute_combat(4 - local_c) at 1221             */
1226:  local_c = local_c + iVar4;       /* select_combat_targets()                         */
1244:  local_c = local_c + 1;           /* FUN_107e_1ede                                   */
1247:  local_c = local_c + 1;           /* FUN_107e_3a40                                   */
1251:  local_c = local_c + 3;           /* FUN_107e_251c / calculate_combat                */
1254:  local_c = local_c + 1;           /* while-loop FUN_107e_1ace                        */
1265:  local_c = local_c + iVar4;       /* resolve_combat(local_e, 1)                      */
```

The `local_c < 3` reads are **nine**: 1194, 1197, 1208, 1211, 1217, 1241, 1246, 1249 and the
`while` at 1253. Two lines that look like a third and fourth source of the number are not: 1200 is
`bVar2 = true`, and 1202 is the exit test `(2 < local_c) || (9 < local_8)` — the ten is the
site-visit cap on `local_8` (1203), not an action budget.

The combat tail is gated at **four**, not three: 1220, 1224, 1228 and 1256 test `local_c < 4`, and
`resolve_combat` is handed the remainder `4 - local_c` (1257, 1262, 1264). The single non-counter
gate in the body is **era**: `0x19e == 3 || 0x19e == 2` (1207) around `FUN_107e_51b6` (1208) and
`FUN_107e_5500` (1211). `0x19e` is the era index, never a level.

`FUN_107e_0bd6` (1126-1268) contains **no read of `0xe94c` or `0x1a0`** — grepped over the span,
not eyeballed — so the three, the four and the era branch are the same at every level.

`0xe94c` is written once per AI turn from the level,
`*(char *)0xe94c = *(char *)0x1a0 * 2 - 4`, under `if (1 < *(int *)0x1a0)` (13231-13232 and
15157-15158), so **level 1 never sets it** and levels 2-5 read `0/2/4/6`. It is spent in two
places and read in two:

```
1649:        if (*(char *)0xe94c != '\0') {
1650:          *(char *)0xe94c = *(char *)0xe94c + -1;   /* FUN_107e_1612: the buy, never a refusal */
3410:    if (*(char *)0xe94c == '\0') {
3411:      auStack_1a[local_4] = local_c;                /* army pass: record the destination cell */
3415:      *(char *)0xe94c = *(char *)0xe94c + -1;       /* else: spend a repeat, do NOT record     */
3438:    if ((*(int *)0x1478 == 0) && (*(char *)0xe94c == '\0')) {   /* FUN_2dfc_1874, STAND-IN */
```

That is the whole ledger: **seven lines** in the export touch `0xe94c` (1649, 1650, 3410, 3415,
3438, 13232, 15158). A recorded cell is then struck out of the next iteration's candidates
(3392-3400 compares against the recorded list and writes `0xf` at 3398), so it cannot be chosen
again; a repeat spends the counter and leaves the cell eligible. One counter is shared across the
pass, not one per cell.

**Where the port spends it.** The repeat lives in the *army* pass (`ai_turn_process @ 107e:3bd0`,
3230-3422 — it is what receives the remainder at 1217 and loops up to `param_1` dispatches at
3417-3420) and in the buy. It does **not** live in 0bd6's defence dispatch: `FUN_107e_1750` sends
exactly one unit and the call costs one action. `web/server/bot.mjs` therefore spends the counter
on a successful march dispatch (`spendRepeat`, 3410-3416) and on a successful buy (1649-1651), and
excludes a recorded cell from the next dispatch's candidates (3392-3400).

The pool composes with 0bd6's pass budget; it does not replace it. 1216-1218 calls
`ai_turn_process(3 - local_c)` only while `local_c < 3`, and the routine returns at 3417-3420 on
`param_1 <= local_4`, so the army pass can issue at most `3 - spent` dispatches, where `spent`
already counts the buy and the defence pass; 1218 adds each dispatch back into the same counter.
The reachable figures for one turn are therefore:

```
repeats            <= min(0xe94c, 3 - spent)
dispatches         <= 3 - spent
dispatches to one  <= min(1 + 0xe94c, 3 - spent)
destination cell
```

The pool is seeded ONCE per game at setup (§9.1, "When the setter runs"), not per turn; the figures
below are the per-turn ceiling that seed allows. At levels 2-5 with nothing else spent that is
1 / 3 / 3 / 3 dispatches to one cell, not 1 / 3 / 5 / 7:
a pool of 4 or 6 cannot be spent in one turn because the pass itself ends at three dispatches. A
turn whose buy or defence already took an action can see at most `3 - spent` more. The port's march
loop enforces this (`armyBudget = budget - spent`, decremented per dispatch); the earlier cut walked
every idle piece and never added a march order to `spent`, which made the repeats column in a census
measure the port's own loop rather than the binary's allowance. `FUN_2dfc_1874` (3438) is reached
only at `e94c == 0` with `0x1478 == 0`, i.e. after the budget is spent, and stays **STAND-IN** in
the port.

## 2. What counts as a threat

`FUN_107e_0fa4 @ 107e:0fa4` (lines 1304-1602) is the score. Called with `param_2 = 0` it is
"recompute".

* **Radius.** `local_28` is the site's attention radius in cells:
  * `0x14` = 20 when the site is ours and its kind nibble is `< 3` (1352-1353);
  * `0xf` = 15 for every other site (1355-1356);
  * `0x19` = 25 for the single site in `0xe47e` (1358-1359). That site is the **acting seat's own
    home**: the turn hook writes `0xe47e` at 1147 from `0x146a` (blue) / `0x146c` (red), the seat
    table FUN_20b1_01b6 stores at 13164-13187, so the 25 belongs to Paris/Berlin at 1918
    (0x146a = 17, 0x146c = 11) and to each seat's own capital later. Settled on the bytes and graded
    by `pb645_threat_seat` (ledger R-07, PB-731): `0xe47e` is written once per AI turn at 1147 from
    the seat table (13169) and read only in the 25 arm at 1359, so the circle is the acting seat's
    own home site — not the player's seat, and not the view's centre.
  The test is `distance² < local_28² + 1` (`uVar5 = local_28*local_28 + 1`, 1364 and 1501), and
  `calculate_distance @ 188b:0216` returns `dx² + dy²` with X wrapping at `0xa0` (COMBAT.md §1).
* **Which units.** `(0x906 & 0xf) < 7` — every combat kind; transports and empty slots never count
  (1469).
* **The shortlist, not a sum of strengths.** Each candidate piece becomes ONE entry with a WEIGHT
  (PB-808, ported in `web/server/bot.mjs` `siteShortlist`). Per entry, in the exe's order:
  * `local_1a = (0xe7fa >> 1) + 0xe7fb` (1532) — the approach's **route**: half the cheap (class
    <= 2, i.e. water) cells plus every rough one, both left by `FUN_16ee_0728` mode 5 (`1529`);
  * an infantry-class piece (`(kind & 0xf) + 0x1a01 == 1`, 1533) **doubles** `0xe2ae` (1534, `SHL`)
    and adds its rough cells to the route again;
  * a hostile entry pays the decaying ladder `local_16` — add, then halve (1178-1182 of `0bd6`'s
    caller; here 1536-1539), which starts at 2 while the site's kind nibble is under 5;
  * `local_14 = strength - 0xe2ae` (1549), the value `0xe2ae` being the walker's DS:0x011C cost sum
    over the same line, capped at 100 (`16ee:5514-5520`);
  * the collection test is `iVar12*10 + 10 < local_14` (**1550**): a **friend** must clear 20, a
    **hostile** 0. Under it the value floors at 10 (1551), a route under 3 cells charges 0 (1554),
    the weight is `(local_28 - route) * value / 100` (1558) floored at 1, and the entry's score is
    `weight * ±1` (1563). The table stops at `0x32` entries (1565).
* **The pairing pass** (1396-1458) — the entries are MATCHED OFF, not added:
  * take the most negative entry (`FUN_107e_15ba(0xffff, ...)`, 1398) and the largest entry above
    its magnitude (`FUN_107e_15ba(1, ...)`, 1403): both are zeroed and the floor `local_e` resets
    (1427-1432);
  * with no taker, a **friendly** entry whose `route + band(piece-to-piece distance)` fits inside
    `route*3/2` of the hostile (`1420`, `0xeed0` + `modify_movement_cost`) cancels the pair —
    the interception arm — and if none does, the threat is added to `local_14` and `local_e` keeps
    its magnitude (1421-1426);
  * then every friendly entry smaller than `local_e` is dropped (1450-1456) and the rest summed.
* **Orientation and range.** The sum is negated when the site's band word reads `0xc350`
  (1459-1461), clamped to ±`0x7f` (1462-1467), and a zero becomes 1 (1468-1470). The band the
  friend test reads is the site byte with `0xc350` ORed into a NEUTRAL site (1030; the same word
  `0xe942 = 0xc350 ^ 0xc0` is the acting seat's), which is why a neutral site's own units are
  friendly there (PB-822 keeps the polarity itself open; ledger R-98).
* **Already answered.** A piece whose order word `0x3650` equals `site | 0x200` is counted
  separately (1470-1472) so a site already being reinforced is not reinforced twice.

So: **a site of ours scores negative when hostile WEIGHT that nothing answered survives the pairing
— a piece's strength minus what its own approach cost it, scaled by how much of the site's radius is
left over — not when raw strength/25 outweighs friendly strength.** That sign is the only threat test
either defence routine uses, and the port's `siteThreat` is this score in the shortlist's orientation
(`siteScoreExe` is the literal return). `pb808_site_score` grades each limb; the retired strength/25
reading is what the port carried while only the sign was read.

### 2.1 The -1 latch arm at 1384-1394: its first limb is dead code (PB-815)

The score's last step is a latch arm. After the shortlist is summed, lines 1384-1394 test

```
1384  ((0x1102 & 0xc0) == 0xe942) && (0xe488 != 0)
1385  && ( ((0x1102) < 3 && (0xe78c == 0))
1386      || ((0xcb46 < 0x55 && local_6 != 0) && (0xe8de == 0)) )
1388      local_1c = -1;
1389-1394  every negative shortlist entry is doubled
```

and the assembly says the first limb cannot be taken. `107e:1391` loads the site byte, `1395 SUB
AH,AH` zero-extends it, `1397 MOV word[BP-0x10],AX` stores the **whole** byte, and `13aa CMP word[BP
-0x10],0x3 / 13ae JNC` compares that word with three. It is not a `& 7` test. But `13a1` has already
required `(byte & 0xc0) == 0xe942`, and `0xe942 = 0xc350 ^ 0xc0` with `0xc350 = side*0x40 + 0x40`
(`10428`, `10873`), so `0xe942` is `0x40` or `0x80` and the byte is `>= 0x40` at `13aa`. A neutral
site is no escape: the loader ORs `0x18` into every active site byte (`20b1:0c13`, 84 iterations), so
even `0xe942 == 0` would leave the byte at `>= 0x18`. No reachable state puts a site byte under three
there, which means:
* the **first limb** — an own site with `0xe78c == 0` — never sets `local_1c` and never doubles the
  shortlist, and
* the **second limb** is the only path to the `-1` body: `0xcb46 < 0x55` is the site's region byte
  (regions are 0..0x53, so the test is nearly always true), `local_6` counts the enemy records inside
  twice the radius (`1481-1482`), and `0xe8de` is the own strength within ten cells (`1488-1495`).
  Read plainly: an own site with enemy records near it and no friendly strength within ten cells. It
  is not ported, and what the `-1` buys over the negative sum the same leaf already carries is the
  open question (ledger R-07).

**Consequence for the site loop.** `1178` picks only sites whose stored score is strictly negative
(`*(char *)(site + 0xea6e) < 0`), and `1183` leaves the loop when none is. With the first limb dead,
a calm own site scores 0 (no shortlist) or its own positive sum, so `1185` — the buy — has no
candidate on a board where nothing is threatened, in the original as well as in the port. The port
does not carry the latch arm; `siteThreat` is the shortlist and its pairing pass (§2), and
`pb815_site_latch` pins the calm-capital 0 so a future port of the dead limb reds by name.

**What PB-808 changed underneath this section.** The port now reads the score the shortlist gives,
which is what makes 1185's buy reachable at all on a live deal: measured on the shipped 1942 board at
r0, two of red's 83 sites score negative under the ported score (site 17 at 150,34 = -25, site 15 at
155,32 = -19) where the retired strength/25 sum scored none, so `1183` is entered and 1185 buys at
r1/r2. That also moves the passes the combat legs grade (pb693/pb788 contact 3 -> 4 and 4 -> 5) and it
is why a dry 1986 room's facility tail (1256-1265, `1 < local_e`) no longer runs while the site loop
spends all three slots (pb679).

The `1186`/`1191` write is a decompiler artifact rather than a rule: both arms store
`*(undefined1 *)(local_e + 0xeb78) = 2`, and `local_e` is `0x54` (84) after the
`for (local_e = 0; local_e < 0x54; ...)` scan at `1176` — one record past the 84-site table, where
the acting site is `local_6`. Whether the image really writes index `0x54` or Ghidra shadowed the
variable owes one DOSBox read of `0bd6`'s loop (ledger R-06); no port rule reads that byte.

### 2.2 The site band: the owner's, or the owner `^ 0xc0`? (PB-822, OPEN)

The score reads a site's BAND, not its owner: `1030` ORs `0xc350` into a neutral site's byte before
any reader sees it, and the site loop's own test at `1177` compares that band against `0xe942`, which
is `0xc350 ^ 0xc0`. Two readings fit every cite this page has:

* **the byte stores the OWNER's band** — `0xc350` is the neutral word, `0xe942` the acting seat's,
  and `1177`'s compare selects the sites of the side that is acting (the port's reading: own sites,
  `siteScoreExe` negating when the band IS the acting seat's, 1459-1461 tests `0xc350`);
* **the byte stores the owner `^ 0xc0`** — the same two words swap roles, `1177` selects the
  ENEMY's sites, and the own-site negation at 1459-1461 is the one that fires for our own sites.

Nothing read so far separates them: both are consistent with the loader's `or byte [bx+0x1102],0x18`
(`20b1:0c13`), with `0xc350 = side*0x40 + 0x40` (`10425-10428`, `10873`) and with `0xe942 = 0xc350 ^
0xc0`. The port therefore keeps `siteSideBand` as the OWNER-of-record with the acting seat ORed in
for a neutral site, which is what the neutral-band arm of `pb808_site_score` grades, and the polarity
itself is UNVERIFIED until this question is settled by the two reads the card names: the capture
write's disassembly at `12248`, then a DOSBox memory read of ONE site byte before and after a capture
— the byte's value there names which of the two words the loader wrote.

## 3. `FUN_107e_1612` — buy a defender at the site (lines 1607-1657)

Gates, in order:

* not paused or in film/replay (`0xeff2 == 0`, `0xe4ba == 0`, 1620);
* affordable on the 40-divisor scale: `money / 40` (1621) must reach `10` when the site's score is
  below `-10`, else `20` (1622-1627), and must also reach the shop's price byte at `0x2e16`
  (1628; STRUCTS.md line 191 — the same 40x-price table the shop uses);
* a free unit slot exists (`FUN_1ac5_0008(0) != 0xff`, 1629);
* the site's own cell is reachable by `calculate_movement_cost`, or the site is one of ours with a
  **running readiness countdown** / past index 0x3f (1632-1634). `0x10ae` is that countdown, not a
  garrison latch (see §9.1). If the test fails it asks `FUN_107e_307a(site, 0)` for another of our
  sites (1635) and re-tests that one (1642-1645).

Then `FUN_107e_40a8(site, x, y, 0)` (1647; body 3426-3448) issues sprite-command 5 at the site's
cell — i.e. **creates a unit on the site** — and charges `byte[0x2e16 + slot] * -0x28` (40x the price
byte). Success spends one of the AI's spare actions (`0xe94c`, 1649-1651).

In plain words: at most once per AI pass, the AI buys one infantry **at its most threatened site**,
if it can afford it and has a free slot.

## 4. `FUN_107e_1750` — send an existing unit (lines 1661-1778)

Gate: that site's score is negative (caller, 1190) and the site is ours.

* `local_12 = FUN_107e_0fa4(site, 1, 0)` (1692-1694) — the score in its second mode; the loop only
  runs while that is negative (1694).
* Walk all 100 unit records (1695): keep `0x906 & 0xc0 == 0xe942` — ours — and
  `0x906 & 0xf < 7` — a combat kind (1696-1697).
* Reject a unit that is locked: a `0x400` flag with strength above `0x31`, or a `0x200` order word
  pointing at a different site (1701-1704).
* Distance test (1720): `8 < distance²` — closer than three cells means it is already in the fight —
  and for kind 3 (infantry, the entrenched column of the 9x9 matrix) also `0x18 < distance²`, i.e.
  six cells.
* Keep the **smallest** distance squared, starting at `0x9c4` = 2500 = 50 cells squared
  (1687-1688, 1729-1730).
* Ties and a "closer than its own destination" check: 1733-1750.
* Order it: `render_sprite(2, unit, siteX, siteY)` (1770) — sprite-command 2 is a move to the site's
  **own cell**. On success set `0xcae |= 4` (moving) and `0x3650 = site | 0x100` (this unit answers
  this site) (1772-1773), return 1.

In plain words: **the nearest idle combat unit of ours between three and fifty cells of the
threatened site is ordered onto the site itself** — nearest, not strongest, and one site per pass.

## 5. What the unit does on arrival

It stands on the site. Entrenchment is not part of either routine: a stationary piece entrenches on
its own schedule in `FUN_1c0d_0656` (COMBAT.md §1, repair/entrench/flag upkeep). Two effects are read
(ledger R-08, PB-731): **(a) the damage exchange has no site term at all** — `FUN_194c_000e`
(7030-7137) reads kind, terrain `0x836`, the `0x18f0` matrix, side parity and strength, and never
indexes `0x1102` or `0x10ae`, so a defender on a site fights with its terrain row and its kind;
**(b) the upkeep pass heals 10 strength** (9291-9296, cap 100 at 9303-9305) **only when the piece's
footprint site** (`0xc478`, the site under the piece) **is owned by its own side**, and a kind-1 piece
entrenches to kind 3 first (9287-9289). The damage side of a fight is `docs/re/COMBAT.md`; the terrain
term this task added is `combat.mjs:coverDamage`.

## 5.1 The order word and the dispatch gates (PB-695)

`ai_turn_process @ 107e:3bd0` (3230-3422) and the executor it calls, `aiCommandProcess` (3426-3862),
carry the "reinforce / march" arm. **Nothing merges.** The byte at `0x3650 + 2i` is an ORDER WORD per
unit record — 13 writes to `0x89e`, and not one of them reads a second unit's record.

| bit | meaning | cite |
|---|---|---|
| `0x100` | this unit answers a site (`site \| 0x100` stamped by `FUN_107e_1750`) | 1773 |
| `0x200` | this unit is going onto a site (`site \| 0x200` stamped by the facility pass) | 2514 |
| `0x400` | this unit is moving | 2623 |
| `0x80` | target is a unit (low-byte unit id) | 3766, 3772 |
| mask `0x2ff` | the duplicate scan's order comparison | 3842 |

**The mask arithmetic, stated once.** `0x2ff` = bits 0-7 plus bit 9 — it keeps `0x200` and `0x100`'s
neighbour, and **drops `0x100`**. The scan compares the masked word against the constant `0x200`. So
a pure `0x100` defender (an idle unit sitting at the site, answering it) matches under **neither**
`0x2ff` nor `0x3ff`: widening the mask adds bit 8 but the comparison constant is still `0x200`.
The `0x100`-defender row is the right row — it separates "masked to the march order" from "any order
at this site" — and the mutant that reds it is **"drop the mask"**, not "widen it". A `0x3ff`
widening cannot red that row and must not be used as its mutant.

Executor rules, in the order the pass reaches them:

* a `0x400` arrival **collapses at strength exactly `0x64`** (3742);
* a dead chase partner zeroes the word (3773) and re-paths only **under `0x50` = 80** (3775). The
  49/50 pair does **not** live here: `49/50` is the 1701 and 3831 pair, and this row runs `79/80`;
* `0x100` re-targets on enemy-owned, positive score, or a gap under 6 (3789-3797);
* `dispatchGates` carries 1701 (**a mover is divertible only above `0x31`; an idle unit has no
  strength test**), 3831 (**under `0x3d` a neutral non-facility site refuses a mover; subtype 5 is
  exempt**), and the 3834-3846 duplicate scan with the `0x2ff` mask and the **acting piece's own
  movement band** as its pad. The band is `modify_movement_cost` @ `23aa:0ba2` over the DS:0x2078
  ladder (`entry[n] = n(n+1)`, 127 entries, `0x7f` above `0x3e81` = 16001), and the piece's distance
  to its nearest site (`FUN_188b_0bd4`) is what feeds it: `(band + 10)²` is **100** for a piece
  standing on a site, **196** at 4 cells, and **18769** from 127 cells out (PB-703 retired the
  PB-695 substitute that used the site's defence radius — 2.5-3.5x wider, frodo 14814);
* a refusal returns **before** `execute_movement`, so it spends no verb (1216-1218, 3403-3420, 3862).

**PORT LIMIT — mover admission is graded but not enabled.** The port carries 1701 in `dispatchGates`
and grades it, but `defendSites`' candidate set stays **idle-only**. Reason, measured: the port's army
march aims at CELLS and carries no site order, so 1474's `(order & 0x200) == 0 || current_site ==
target` has nothing to read on a marcher. Admitting every mover produced two defences plus a buy =
3 of 3 verbs spent, `localE = 1`, and PB-679's facility tail never ran (43 rounds from r90;
`pb679_bot_facility_log` red). This is a **port limit**, not an AC; wiring the mover flows needs the
port's march to dispatch SITES, which is its own card (PB-701).

## 6. What the remake does now (`web/server/bot.mjs`)

* `siteThreat(match, site)` — the score's sign and radius: 25 cells for our capital, 20 for our other
  city/base sites, 15 otherwise; each piece inside `R²+1` adds `floor(strength/25)`, signed by
  whether it belongs to the site's owner.
* `threatenedSites(match, side)` — our sites with a negative score, most negative first.
* `defendSites()` — one site per pass, the nearest idle land unit with `8 < distance² <= 2500`,
  ordered onto the site cell; nearest free neighbour if the site's own garrison already holds the
  cell (a bot decision: the engine refuses a move onto an occupied cell, and the original's order
  would simply fail).
* `botBuy()` — anchors the purchase on the threatened site when there is one, which is the
  buy-at-the-site rule from `FUN_107e_1612`.

Deliberately not ported, so nobody has to reverse-engineer the diff later:

* the ±127 clamp (meaningless at remake strengths, where strength is already 0..100);
* the `0xe47e` 25-cell case as a separate flag (a capital simply gets 25);
* the 10/20 money thresholds, because the remake's bot buys through the same shop and the same price
  table as the player rather than a second 40-divisor scale;
* the second scoring mode `FUN_107e_0fa4(site, 1, 0)` that `FUN_107e_1750` opens with (1692-1694);
  the port uses the one score the pick loop already ranks on;
* the distance-score adjustments inside the unit pick (1730-1750, below), because their inputs are
  not decoded.

## 7. The money and price inputs (0x148e, 0x2e16): decoded, derived, or left out

These are the two inputs that turn the threat score into an action, so each one says here exactly
how far the bytes go. Nothing below is ported into a number the remake runs on.

| Input | Where it is read | What the bytes show | Status |
|---|---|---|---|
| `0x148e + side*2` | 1621, 25078 (same expression), 3264, 4145, 4776, 4963 | the acting side's cash, divided by `0x28` = 40 gives the price unit the shop uses; the writer at 11269 stores one 16-bit word per side (`byte[p+1]*0x100 + byte[p+2]`) | **DECODED** as "cash in 40-unit price steps, one word per side". **SETTLED (R-09, PB-731)**: no 32-bit read exists — Ghidra's `int` is two bytes on this 16-bit load, proved inside one function: `0x1478` is written as `*(undefined2 *)` at 11271 and read as `*(uint *)` at 11276, and the `side*2 + 0x148e` expression at 1621 is a 16-bit read. Identified, not ported |
| `0x2e16` unindexed | 1628, the price gate of `FUN_107e_1612` | the price byte of slot 0, compared against cash/40 | **DERIVED**: slot 0 is the slot `FUN_1ac5_0008(0)` hands back on the next line, so this is the cheap infantry's price. The identity "slot 0 = infantry" is a derivation, not a read |
| `0x2e16 + slot` | 3441 (`FUN_107e_40a8`), 3324, 8234 | `byte[0x2e16 + slot] * -0x28`, i.e. 40x the price byte per slot, charged on a successful create | **DECODED** |
| `FUN_2dfc_1874(param_1, byte[0x2e16 + slot], ...)` | 3439, 8229 | a second call taking the same price byte | **SETTLED (R-09, PB-731)**: `FUN_2dfc_1874` (25960-25987) is the readiness-countdown distributor, not a build counter — it sums `0x10ae` over friendly sites inside dist² < 0x191, divides a price term `(price*0x50)/3` by (subtype<3 sites + 1) and the site count, rounds up past the half, writes the per-site value back and bumps the `0x1580` cadence byte clamped `0xff` (25946-25951). Not ported |
| `0x1a01 + kind` | 1730-1735 | value `2` halves the candidate's distance² before it is compared | **DECODED** as arithmetic. **SETTLED (R-09, PB-731)**: `0x1a01` is the kind→class table, so the `2` at 1721 is class 2 (tank / cargo tank), tested at 1721-1723 — not a per-kind preference flag. Not ported |
| `0xe78c`, `0xe2ae`, `0x1102`, `0xea6e`, `0x1478` | 1710-1750 | a second distance adjustment `(d²>>8) - 0xf + (local_4 - local_10)*2` and the "already busy" tests | **SETTLED (R-09, PB-731)**: the two reads are ONE table, `DS:0x108`, dumped this turn from `CHQ_unpacked.EXE` (file 0x329b8): `00 04 04 02 03 01` = subtype→weight (capitals 4, base 2, city 3, oilfield 1, absent 0). 1691 takes the threatened site's weight, 1707 the weight of the site the candidate is already ordered to; `(5 - w)` is a score gate (1708) and `(w_ordered - w_threatened)*2` a distance bias (1726-1727). Identified, not ported — the adjustment stays out |

The remake ports the four things that are fully decoded — the score's sign, the radius, the
`strength/25` weight and the `8 < d²` / `0x18 < d²` distance gates — and nothing above. The buy
side uses the remake's own shop price for the same reason the 10/20 thresholds are left out.

## 8. A capital's own garrison does not march (remake behaviour, measured)

This is the march, not a ported AI routine, so it is labelled as behaviour rather than fidelity:

* `holdsOwnCapital(match, side, piece)` — true when a dug-in (`entrenched`) land piece stands on a
  site of its own side that the era's capital set names. `ordersFor` skips those pieces in the
  marching loop; a dug-in piece anywhere else still marches, and the same piece one cell off the
  capital is marchable again.
* **Why the rule exists.** Measured live on `37b7537` (pre-T-015) and on this branch before the
  rule: a fresh 1942 match has red's dug-in infantry on Paris at round 0 and an empty cell from
  round 1 — the bot marched its capital's garrison east. A lone blue tank then walked onto an
  undefended Paris and took it, which is the PB-034 shape in a live match even after the duel is
  fixed. The original's garrison stays on the city and fights there (`duel-original.txt`).
* `FUN_107e_1750`'s own distance gate already leaves the on-site garrison out of a defender
  dispatch (`8 < distance²`, and `0x18 < distance²` for infantry), so the two rules do not fight.

## 9. T-032 Part B: what the port now reads, and the A7 unknowns as shipped

The five-opponent table, the level gate (1 < 0x1a0), the army-repeat counter `0xe94c = 0x1a0*2-4`,
calculate_combat's force edge (> 11 strength units inside 30 cells), the ship/air target set and the
25/20/15 threat radii are ported in `web/server/bot.mjs` from `config/game.json` (`bot` block). The
values and their provenance strings live there; this document is the reading they were taken from.

### 9.1 The citation, line by line (the one a later reader should use)

The block that settles each number is §1a; this is the same reading in the form a gate can cite.
Every line number is `decompiled.c` in this document's source tree, re-read at the span it names.

| Claim | Where |
|---|---|
| `FUN_107e_0bd6` spans 1126-1268 | 1126 is the signature, 1268 the closing brace; 1124 is the banner and 1272 opens `FUN_107e_0f58` |
| one shared action counter | initialised at 1142; incremented at 1188, 1192, 1195, 1199, 1209, 1213, 1218, 1222, 1226, 1244, 1247, 1251 (+3), 1254, 1265 |
| budget 3, level-independent | nine reads of the same counter: 1194, 1197, 1208, 1211, 1217, 1241, 1246, 1249, 1253 (`while`); exit test `2 < local_c || 9 < local_8` at 1202 |
| combat tail 4 | 1220, 1224, 1228, 1256 test `local_c < 4`; `resolve_combat` handed `4 - local_c` at 1257, 1262, 1264 |
| the era gate | 1207 `0x19e == 3 \|\| 0x19e == 2` around `FUN_107e_51b6` (1208) and `FUN_107e_5500` (1211) — era, not level |
| no level in 0bd6 | zero reads of `0xe94c` or `0x1a0` in 1126-1268 (grep over the span) |
| `0xe94c` set from the level | 13231-13232 and 15157-15158, both under `if (1 < *(int *)0x1a0)`; value `0x1a0*2 - 4` |
| when the setter runs | 13232 is inside `FUN_20b1_01b6` (`20b1:01b6`, 4295 B), the new-game setup routine; its ONLY caller is `main_game_loop` line 23, and the play loop it hands off to (`FUN_1000_01da(7)`, 26-28) never writes the byte. 15158 is that same routine decompiled a second time inside the jump-table blob at `20b1:2eea`, so the two setter lines are ONE setter. Seeded once per game, never on a turn boundary (room 9377 §3) |
| `0xe94c` ledger | seven lines: 1649, 1650, 3410, 3415, 3438, 13232, 15158 |
| an extra action is a repeat | 3410-3416: spend without recording while nonzero, record at zero; 3392-3400 strikes the recorded cell (0xf at 3398). The pass bounds it: 1216-1218 hands `3 - local_c` and 3417-3420 returns on `param_1 <= local_4`, so `min(e94c, 3 - spent)` repeats is the reachable figure |
| the repeat's true owner | `ai_turn_process @ 107e:3bd0` (3230-3422), which takes the remainder at 1217 and loops to `param_1` at 3417-3420; plus the buy at 1649-1651 |
| `FUN_2dfc_1874` | 3438, only at `e94c == 0` and `0x1478 == 0`. **SETTLED (R-09, PB-731):** the readiness-countdown distributor (25924-25993), not a counter and not a stand-in; PB-737 reads what its output means to the interface (STRUCTS `0x10ae`) |
| `FUN_107e_1612` spans 1607-1657 | gates 1620-1629, origin branch 1632-1634, buy at 1647-1652 |
| a level read inside the buy | 1632 `*(int *)0x1a0 < 5` — inside the branch that decides *which site's* unit the buy draws from, not whether the buy happens |
| `FUN_107e_1750` spans 1661-1778 | no `0x1a0`, no `0xe94c` |
| the free slot gates BOTH paths | `FUN_1ac5_0008` at 8105-8136: `param < 5` walks the 100 records at 0x906 and returns the first empty index, or 0xff when full (8115-8118, 8132-8133). The buy tests it at 1629 and the army pass returns on it at 3385 — both call it, so the port checks both; a full table is 100 pieces and is a board bound, not a production cap |

The 1632 read is why the "1612 has no level gate" shorthand is retired: the buy happens without a
level, but the site it draws from is chosen with one.

**`0x10ae` is settled — it is a countdown, and the "garrison flag" reading is retired.** The export
gives 0x10ae 30 references and not one pairs the byte with a piece:

```
4856:  for (local_1c = 0; local_1c < 0x40; local_1c++)
4857:    if (*(char *)(local_1c + 0x10ae) != '\0') &&
4858:      (*(char *)(local_1c + 0x10ae) = *(char *)(local_1c + 0x10ae) + -1,
4859:       *(char *)(local_1c + 0x10ae) == '\0' || *(char *)(local_1c + 0x10ae) == '\x14') ...
9178:  *(undefined1 *)(uVar9 + 0x10ae) = 0xf;        /* the capture handler FUN_1c0d_02ce */
```

One decrement a round over 64 slots, firing a notice at 20 and at 0 (4856-4862); the capture handler
writes 15 (9178); the reads are `!= 0` (1632), `< 10` (2246, 2381), `== 0 || 0x1478 != 0` in site
selection (2694, 3340) and `< 0x15` (24262, 24362); four sites clear it to 0 (12214, 12245, 12365,
13858). That is the readiness timer `web/server/readiness.mjs:58` already models (15 on capture,
decaying one a round), not a latch.

The rename leaves a hole rather than filling it: retiring `site_name_offset` at `0x10ae` says nothing
about where names live. That is settled and it is not a record field at all (ledger R-10, PB-731). The
site table is four parallel arrays filled by the loader `FUN_20b1_1290` — `0xf5e` coords, `0x1006`
type, `0x1102` owner/subtype, `0x105a` country — and `CBR-SET.DAT` carries only `cbr_x`/`cbr_y`/
`cbr_cn`, so there is no name index to find. The name is resolved by ID at print time: the catalogue
token `(id + 0x2e) << 8` at 17240 goes through `FUN_259b_00be` (18427) and `FUN_259b_00f8` (18450) over
the 64-entry NUL table at file `0x36cb0` (DS:0x4400, ends 0x36ee9), ids 0-63 in id order. Ids
`0x40`-`0x53` are oil fields with no name: token `0x2d`, the sentence "An oilfield in " at file
`0x36ca0`, plus the country word. Cross-checks: Paris=17 and Berlin=11 in the seat table match the list
indices, and `cbr_cn[17]`=7=France, `cbr_cn[62]`=0=USA. The id→entry step is the one measured link in
that chain (tooltip captures, PB-503, frodo 12368 §2) and it is byte-pinned by
`web/test/nodes/pb503_sitenames.mjs`; `web/server/sitenames.mjs` ships the 64 names.

Two findings, both measured rather than assumed: **(a)** 1632 most plainly reads "the site is still
counting down, so draw the buy's unit from another of our sites" — 0x10ae is the readiness countdown,
so there is no garrison latch to port; **(b)** the level-5 garrison-buy exclusion therefore has no
byte basis at all and is **refused**, not marked: `bot.levelFiveGarrisonGate`, its config row, its
export and its call are removed (PM ruling, room 9370), and the A7 list no longer carries it. **When the setter runs: once per game, not once per turn (room 9377 §3).** The setter at 13232 is inside
FUN_20b1_01b6 (`20b1:01b6`, size 4295) - the new-game setup routine that walks the menu, the
scenario (`0x19e`, 13103), the side (`0x19c`, 13119) and the difficulty (`0x1a0`, 13415), draws the
map and returns. Its ONLY caller is `main_game_loop` line 23, inside the setup branch
`if (*(int *)0xe42e == 0)`; the play loop it hands off to is `FUN_1000_01da(7)` (26-28), which calls
`ai_command_process` and `FUN_107e_0bd6` every turn and never writes `0xe94c`. The second setter
line, 15158, is the same routine decompiled a second time inside the jump-table blob Ghidra labels
`FUN_20b1_2eea @ 20b1:2eea (size 39)` (warnings at 15015-15048, call arguments dropped) - one
setter seen twice, not a second event. The byte has seven references in the whole export (1649,
1650, 3410, 3415, 3438, 13232, 15158) and 13232/15158 are the only writes, so nothing resets it on
a turn boundary: the pool is MATCH-LONG. Levels 2-5 are seeded 0/2/4/6 at new game (level 1 never
seeds, and the 13008 reset block does not clear the byte, so a level-1 game in the original carries
the previous game's leftover; the port starts a fresh match at 0 and states that as a deviation).

So the per-turn columns and the match columns say different things, and both are true:

```
per turn   counterSpendsInOneTurn      <= min(pool, 3 - spent)   <= 3
turn       sameCellRepeatsInOneTurn    <= min(1 + pool, 3 - spent) - 1 <= 2
match      repeatsPerMatch             = the seed, 0/0/2/4/6, spent once and never refilled
```

Levels 4 and 5 are IDENTICAL inside a turn (both reach the pass cap of three dispatches, i.e. two
repeats on one cell) and differ only over a match: 4 vs 6 repeat dispatches in total. C1 therefore
cannot be separated by a per-turn maximum; the column that separates 3/4/5 is repeats per match (or
the count of turns that carry a repeat). The port carries the pool on the match (`match.botRepeatPool`,
seeded on the bot's first turn from `dispatchRepeatPool(level)`), spends it on a repeat dispatch and
on a buy (1649-1651), and no longer resets it per turn - the per-turn reset was a STAND-IN and is
retired.

A7's unknowns, and what each one is in the shipped port. An entry marked STAND-IN is not claimed as
recovered, and the mark is in `config/game.json` `bot.standIns` as well as here, so a reader who never
opens this file still sees it:

| A7 unknown | In the port | Mark |
|---|---|---|
| four ownership counters | not read; the bot uses `site.owner` and `piece.side` | STAND-IN |
| two 10-byte staging arrays | not modelled; orders go straight through `move.issueOrder` | STAND-IN |
| level-5 garrison-buy exclusion | no gate in config or code: 0x10ae is a once-per-round countdown over 64 slots (4856-4862), written to 15 by the capture handler (9178), read `!= 0` at 1632 and `< 10` / `< 0x15` elsewhere — readiness, not a latch on a piece | REFUSED |

No DOSBox check is owed for the garrison gate — the byte reading refused it, and the behaviour arm in
`web/test/nodes/t032_bot_level.mjs` now pins the opposite: level 5 buys at a threatened site that
already holds its own dug-in piece. The remaining STAND-INs are the counters and the staging arrays.

What Part B deliberately did NOT add, and why: no per-level price or strength bonus (the bytes show
none; the only lever is `0xe94c`, and only 0/2 of it is reachable through the three-dispatch pass),
and no config "peace multiplier" (RE-E4
ruled against inventing one). The remake's production cap and the default lobby level are listed as
DELIBERATE DEVIATIONs on the T-032 card and in `bot.deviations`, not here as fidelity.


## 10. The three PB-636 open questions (PB-780): the combat tail, 1bec's air dispatch, 0xe47e

One row per question, each with the export's answer and the port's verdict. MATCHES means a gate can
diff the port against the cited lines; DIFFERS means a product card is owed and is named; ABSENT means
the port has no pick to compare. Line numbers are `decompiled.c` (md5 547f99f9).

**Q1 — does the attack dispatch share `FUN_107e_0bd6`'s three-action cap? No: one counter, and the
combat tail is gated one step above it.**
`local_c < 4` at 1220 (`execute_combat(4 - local_c)`, 1221, return added at 1222), at 1224
(`select_combat_targets()` = `FUN_107e_4c1c`, 1225, return added at 1226) and at 1228
(`FUN_107e_1f38`, 1229, which returns a value nothing adds), then again at 1256 around
`resolve_combat(4 - local_c)` (1257, 1262, 1264). The tail sits behind `bVar5` (1152-1153) and the
last two arms also need `0x157e < 2000` (1224, 1228); a call that returns 0 spends no slot because
each arm adds its own return.
Port: **DIFFERS.** The three-action cap is carried (`bot.mjs` `ordersFor`, `armyBudget = Math.max(0,
budget - spent)` at the head of the army pass), but the sea/attack tail loops every idle hull with no
remainder read. PB-787 carries the `4 - local_c` ceiling AND the `0x157e < 2000` clock gate on the
1224/1228 arms (`bot.mjs:2249-2265`: `:2252` `clockOpen`, `:2265` the `break` that enforces it); the
1256 entry cadence stays recorded-not-coded, and `PB671-clock` is its tripwire.

**Q2 — what is `FUN_107e_1bec`? The AI's air dispatch, and it acts by queueing the player's own
verbs (6 launch / 7 strike); it writes no mission-queue entry.**
It walks the 30-slot air table — `0x1364` owner (`& 0xc0`) carrying `0x40`/`0x80` and bit 3, `0x130a`
x (word, stride 2), `0x1346` y, `0x1382` site with `0x80`, `0x13a0` unready; the plane creator writes
exactly that at 8191-8196 (`0x1364 = side*0x40 + 0x40 | 8`) — collecting its own ready slots
(`(b & 0xc8) == (0xe942 | 8)`, 1844; loop bound `0x1e`, 1843-1849). It then scores our sites 0..63
into `0xc706` (bound `0x40`, 1851): `-0xea6e` (the site's own §1 score) plus **+5 per enemy plane**
and **−5 per friendly one** inside `calculate_distance` (1854-1869; `0xc350` is the enemy class
because `0xe942 = 0xc350 ^ 0xc0`). The best own site reachable at movement cost 0 with berths free
(`0xe78c >> 2`, 1879-1892), else the highest score (1897-1899), is the target: a plane with no home
site or no candidate gets `FUN_107e_22ee(slot, 2)` (1909-1915); otherwise the plane is re-tasked
through `22ee` only when the score is at least `0x14` over its home site or the two sites are within
`0x41` (1921-1932); the leftover arm queues **verb 6** with `render_sprite(6, slot | 0x80, 0xff, x,
y)` (1940). `render_sprite` here is `1eb5:00d8`, which is **not** a blitter despite the rename-log
label: it pushes the 5 bytes it is handed into the 80-slot verb ring at `0xe18a` (write cursor
`0xe424`, drain stops at `0xc8d4`) and returns 0 when the record was accepted (11112-11133). The main
loop drains that ring at 11370-11409 into `0x1585` and dispatches through the verb table at `DS:0x1a68`
(file `0x34318`; the stored segment is `+0x1000` relocated): **5 → `1ac5:008e`** (plane creation),
**6 → `1ac5:09c4`** (launch/retarget: writes `0x130a`/`0x1346` at 8551-8552 and `0x1382` at 8563,
then adds 8 to the `0x13a0` unready nibble at 8567), **7 → `1ac5:0dbe`** (the intercept/strike), **8 →
`1ac5:0afc`** (arrival). So the 1940 arm IS the launch, and the AI acts by queueing the player's own
verbs. `FUN_107e_22ee` is the other arm: it pre-picks an enemy unit near the plane's cell (2155-2156),
runs the interceptor scan `FUN_1ac5_1206` seeded `0x65` (2162-2163), scores (2171) and rolls
`FUN_2724_006f` (2197-2198) before queueing **verb 7** (2205) with the plane slot and the target
unit's slot, then returns `0xff` so 1bec counts the action. The x bit 8 rides in the slot byte's
`0x80` (8540-8541), which is why the callers set it when the destination cell is 0x100 or beyond.
Port: **ABSENT, not DIFFERS.** `bot.mjs` has no air arm at all — it imports no `air.mjs`, its PB-695
stamp is a LAND march (`stampOrder(piece, ORDER_MARCH | ORDER_MOVING, site.id)`), the attack loop skips
every non-sea piece, and `sendMission` has one caller (`lobby.mjs`, a seat op) with `tickAir` in the
tick. An AI seat never flies. PB-788 carries the whole 1bec + 22ee seam, not only the ±5 score: the
`0x14` / `0x41` gates, the `0x40` site bound (sites 64..83 never score) and the ±5 pair with its side
sense.

**Q3 — the 25-cell radius at `0xe47e`: a record index, not a site.**
`0xe47e` is written once a pass at 1147 from the low byte of `0x146a` (or `0x146c` when `0xdb02 != 0`)
and read only in the 25-cell arm at 1358-1359; the "site" reading came from 4191, where the same byte
indexes a field inside the 0x54-stride row.
Port: **MATCHES.** `threatRadius` prices the home seat's capital at `DEFEND_RADIUS_CAPITAL = 0x19`;
every other site takes 20 or 15, and a side-less call cannot take the 25 (PB-645's mutant). Whether
`0x146a`/`0x146c` name the two capitals stays **UNVERIFIED** — the DOSBox read (break the 0xe47e
write, dump the pair and `0xdb02`, re-read after a capital falls) is on the PB-780 card.

Two corrections these rows carry, so a later reader does not re-import the earlier wording: the callee
at 1217 is `ai_turn_process @ 107e:3bd0` (the army pass), not `calculate_combat`, which is
`FUN_107e_251c` at 1250; and 1bec is a targeting/strike call, not a mission executor that feeds
PB-695's queue — the queue entry at 2514 is written by the LAND dispatch, a different routine.

**Doc conflict, CLOSED 2026-12-13 (PM 15922).** `STRUCTS.md` §4 used to list these offsets as an
84-record "region" table (`region_coords` / `region_type` / `region_controller` / `region_active`).
A 30-slot owner byte that the plane creator writes at 8191-8196 cannot be that, and this section's
cites come from `DOSBOX_DERIVATIONS.md` R-73 (103-113) and `COMBAT.md` (350), which are the
live-dumped air table. §4 now carries the air-table labels with the old reading kept as SUPERSEDED,
and `SYSTEMS.md`'s pointer rows carry the same labels; the region index stays `0xcb46 + i`
(`site_region`, §3), which is what "which of 84 regions" in §3 means.

## 11. `ai_turn_process` — what the AI buys (PB-791, lines 3230-3424)

Literal: `decompiled.c` md5 `547f99f909c3e6dc737f71219cefc207`, 49,686 lines. The buy routine is
`ai_turn_process @ 107e:3bd0`. 0bd6 calls it at 1216-1218 as `ai_turn_process(3 - local_c)`: the
argument is the number of shared actions still unspent, and the **return** is the number of units it
bought (`local_4`, incremented at 3414, returned at 3418), which 1218 adds straight back into the
same `local_c` budget. Purchases and marches therefore share one counter.

It is a purchase loop, one unit per iteration:

- **3336-3352** fill a mission queue from the seat's own units' `0xcb46` (region index) and pick with
  `select_next_mission` — the mustering site is chosen by the queue, not by distance.
- **3402** `calculate_movement_cost(&x, &y, kind, 2, foe)` finds a free placement cell in that site's
  ring; `FUN_188b_0b62` (6999-7005) accepts a site cell for kind 5.
- **3408** `render_sprite(5, kind, ...)` queues the create verb, the same one the player's confirm
  posts (`FUN_1ac5_008e`, 8105+ / 8160-8222).

### The kinds it can buy, by era

`0x19e` 0..4 = 1918 / 1942 / 1986 / 2023 / 9999 (STRUCTS.md line 28).

| kind | lines | when |
| --- | --- | --- |
| 2, 3, 4 (hulls) | 3264-3285 | the "force" arm: one random ladder (`rand < 0x20 -> 2`, `< 0x80 -> 3`, else 4), era 0 clamped to 3 at 3281-3283, gated by own land share against `0xe934` or own hulls against the enemy's (3275) |
| 6, 7 (satellite / killer) | 3286-3328 | era 2/3 only, over the ten-slot `0xf54` table; **returns 1** at 3322, ending the pass's buying |
| 1 (tank) | 3374-3378 | force arm picked nothing, round > `0x1e` or a film (`0x1478`), cash above `0x13`, and a random odds test against the enemy's exposure |
| 5 (aircraft) | 3379-3384 | see below |

### The aircraft arm (3379-3384)

Four conditions, all required:

1. `0x19e != 0` — 1918 can never buy one.
2. the force arm picked nothing this iteration (`local_6 == 0`).
3. the contact latch `0xe488` is set.
4. `(0xc3b6 + 0xc3b7) / 5 > 0xc3b8` — own planes strictly under a fifth of own land + hulls. The
   `<=` branch is the land/tank side, so the aircraft arm is that test **falsified**, not satisfied.

then `uVar2 < 0x14 -> return`, i.e. the price byte `0x2e16[5] = 20` must be affordable. The exe's cash
word is 40/billion and the port's is 1000/billion, so the same byte buys 20 billion.

The counters 3370 reads are rebuilt every pass by `FUN_107e_04ae` (796-876): the 100-record army table
splits into land (`0xc3b6`, kind nibble <= 6) and hulls (`0xc3b7`, nibble > 6) per seat, and the
30-slot air table into own (`0xc3b8`) and enemy (`0xc3bb`) planes. `0xe488` is a latch with three
setters and no clearing write: setup (`0x19e != 4`, line 516), an enemy piece with its `0xc46` spot
bits up (821), and more than `0x14` own records (1008).

### What the port does with it

`botBuy` is `FUN_107e_1612` (1607-1657), the **defender** buy, which passes the literal `0` as the
kind three times (1629, 1635, 1644) — it cannot buy an aircraft and never could. The army pass marched
where this routine buys, so before PB-791 the AI never bought a plane in any era.

PB-791 adds `seatAirBuyGate` + `armyAirBuy` (`web/server/bot.mjs`), called at the head of the army
pass and spending one pass action. Three named port decisions, each one a place the port does not
invent a number:

- **the force arm's `0xe934` gate is not evaluated** — PB-794 read it (`FUN_107e_065c`, 065c:331-343:
  100, or 50 with no enemy records counted, else `50 + (own-records-at-home * 100 / records) / 2`,
  averaged toward 100 while `0xe488` is clear) but the port does not carry `FUN_16ee_0728`'s
  distance term, so the hull arm (kinds 2/3/4) still cannot be ported faithfully; the aircraft arm is
  therefore reachable on a pass where the exe's force arm would have bought a hull first, and the
  printed rate is an upper bound;
- **the satellite/killer arm (kinds 6/7, 3286-3328) is not ported** — the port has no such unit
  kinds, so the ten-slot `0xf54` table has nothing to buy;
- **the mustering site is the own city/base cell nearest the army's focus**, not the mission queue's
  weighted pick, which the port does not model.

PB-794 then made the call site a LOOP, which is what 3bd0 is (`do { … } while (true)`, 3230-3424).
`param_1` is `3 - local_c` (0bd6:1217) and `local_4` (:22, :186) counts the units bought; the routine
returns when it has bought `param_1` (:187), when no arm picks a kind (:117-119), or when its own
**per-iteration cash floor** refuses (:33-34: `uVar2 = cash / 0x28` against `local_a`, which is 30 in
every era but the two named rows, 10 in 1918 whatever the round, and 10 -> 20 in a concealed era
until that seat's latch is set, :25-32). 0bd6:1218 adds the return into `local_c`, so a pass that buys
two units marches with one and a pass that buys three does not march at all. The port's earlier
one-buy shape had that bias in one direction only: one purchase, then the march took the rest.

Measured deviation in the node: at a 55b bank the pass buys one aircraft and stops at 25b (under the
30b floor, above the 20b price); at 60b it buys two and stops at 10b; a 200b seat still stops at the
three-action cap with two aircraft and one infantry. The `pb794_army_pass_budget` node grades those
edges and `pb794_army_pass_budget_mutants` reds a buy that does not charge the counter, a loop cut
back to one purchase, a dropped floor, and a dropped cap.

### 11a. The floor's only return is `local_4` — it ends BUYING, not the pass (PB-797)

The floor and its return, as they sit in `ai_turn_process @ 107e:3bd0` (3230-3424):

```
3257:  uVar2 = *(uint *)((uint)(*(int *)0xdb02 == 0) * 2 + 0x148e) / 0x28;   /* the seat's cash / 40 */
       if (uVar2 < local_a)
3266:    return local_4;      /* NOT `return`: local_4 is the count of units bought (:22, ++ at :186) */
```

`return local_4` is the value 0bd6:1218 adds back into `local_c` (`local_c = local_c + iVar4`), i.e.
the actions the army pass spent. A floor hit therefore means "this pass bought nothing more". It is
not a return from 0bd6, so the arms 0bd6 owns — the threatened-site defence (1190-1193), the garrison
hold (1194) and the air dispatch (1197) — run regardless, and the port's march keeps the whole
allowance it would have had.

**PB-481's reading is SUPERSEDED.** Its node, its battery and its guard comment treated the same
instruction (`the pass returns at :3257`) as one entry guard above every action, so a seat under the
era floor took no action at all. PM 16134 item 1 rules that out. The port now applies the floor at
its BUY sites only: `botBuy` (0bd6's purchase, 1649-1651) and the army pass's purchase loop, whose
per-iteration re-read (`:33-34`, i.e. 3263-3266) is the only floor left in the pass. The retired
sentence is not emitted anywhere; a floored pass files one note carrying `buysFloored: true`, the
floor, the cash and the round, and cites `:3266`.

What the port grades now: `pb797_floor_ends_buying_only` (0 buys, and defence + air + a march order in
the same pass, in 1942 and 1986; the strict `<` boundary; a no-cash fixture abstains) and
`pb797_floor_ends_buying_only_mutants` (restoring the head return, dropping the buy gate, dropping the
note — each reds by its own sentence). `pb481_bot_cash_floor` is re-cut to the same reading: it keeps
the era rows and the per-seat `capitalVisible` gate, and its "broke seat took no action" pins become
"broke seat took no BUY".

Still unverified, and carried as Q88: the real aircraft-buy rate and its spawn cell under DOSBox
(break at `107e:3381`, 1942 Blue, cash held >= 800, count kind-5 create-verb events over N rounds),
the `0xe934` force-arm rate that decides how often the exe even reaches 3379, and whether the return
at 3384 leaves `local_c` unchanged when the price test fails.

### 11b. The kind-0 fallback — how the AI builds an army on an EMPTY board (PB-817)

The card: the concealed `9999` room froze (60 ticks at speed 6, 0/0 pieces, no buy row) while the
live build fields armies there. The path is 3bd0's own, and it is not the defender buy.

```
3269:  if ((0x1e < *(uint *)0x1476) || (*(int *)0x19e != 4)) {        /* the FORCE arm, kinds 2..4 */
3368:  }                                                              /* ... 3287-3329 satellites */
3369:    if ((*(int *)0x19e != 0) && (local_6 == 0)) {
3370:      if ((*(char *)0xe488 == '\0') || (((uint)*(byte *)0xc3b6 + (uint)*(byte *)0xc3b7) / 5
3371:          <= (uint)*(byte *)0xc3b8)) {
3372:        if ((((0x1e < *(uint *)0x1476) || (*(int *)0x1478 != 0)) && (0x13 < uVar2)) && ...)
3375:          local_6 = 1;                                            /* a tank */
3378:      } else { if (uVar2 < 0x14) return local_4; local_6 = 5; }   /* an aircraft */
3384:    }
3385:    iVar3 = FUN_1ac5_0008(local_6);
3386:    if (iVar3 == 0xff) return local_4;
3402:    calculate_movement_cost(&local_c, &local_e, local_6, 2, *(undefined2 *)0xc350);
3406:    iVar3 = FUN_107e_40a8(auStack_1a[5], local_c, local_e, local_6);
```

(`decompiled.c` 3230-3421 is the routine; the numbers above are the spans as the file prints them at
md5 `547f99f9`. PB-818 re-read this block: the line numbers this section carried before were
transcribed, and three of them - the force gate, the tank gate and the `FUN_1ac5_0008` call - pointed
at the wrong statement. The statement text was right; the numbers now match the literal.)

* **3269** skips the force arm WHOLE while the era index is 4 (the concealed year) and the round is
  `<= 0x1e`. So the 9999 board's first thirty rounds have no hull buy at all.
* **3287-3329** (satellites/killers) is era 2/3 only, and `return 1` at 3325 ends the buying.
* **3372** gates the tank on `0x1e < round` or a film; **3369/3370** gate the aircraft on the contact
  latch `0xe488`, which setup leaves CLEAR in the concealed era (`0x19e != 4` at 516) and which
  nothing on an empty board can set — 821 needs a spotted enemy piece, 1008 needs more than `0x14`
  own records.
* **3385** is therefore reached with `local_6 == 0`, and it is not a kind test: `FUN_1ac5_0008`
  (8108-8131) reads its argument only to pick a table, so `param < 5` walks the 100 army records at
  `0x906` and returns the first free index. **0 is the infantry.** 3402 finds a free cell in the
  mustering site's ring and 3406's `FUN_107e_40a8` (3430-3448) creates it, charging
  `byte[0x2e16 + 0] * -0x28` at 3441 and re-scoring the site at 3444.
* The mustering site comes from the mission queue, and the queue is filled from **sites**, not units:
  `3357-3360` admits an own site (`0x1102 & 0xc0 == 0xe942`) when `local_6 == 0` — the `0xe814 & 1`
  has-a-piece filter is skipped — and its readiness countdown `0x10ae` is zero (or a film).

So the original's concealed army is bought one infantry per iteration, out of the generator's pool,
starting on the first AI turn. The port froze because the two buys it had were both dead there:
`botBuy` is 1612, whose site loop leaves at 1183 when no own site scores negative, and `0fa4` returns
0 for an own site with no records in radius (1462's `return local_1c`, `local_1c = 0`); and the army
pass shipped only its aircraft arm (PB-791/PB-794). PB-807's move of the port's head purchase back to
1185 is what exposed it — the 9401314 tree still bought 9999 armies, but from the hoisted head buy,
which was the port's own invention.

**What the port now does** — `armyInfantryBuy` (`web/server/bot.mjs`), called from the army pass's
purchase loop when the aircraft arm declines, and ONLY in the window the bytes switch every arm off:
era index 4 and `round <= 0x1e`. One leap of faith is disclosed rather than hidden: the mustering
site is the friendly city/base cell nearest the army's focus (the same stand-in `armyAirBuy` names)
instead of `select_next_mission`'s weighted pick over the site queue, which this port does not model.

**The post-30 window (PB-818).** Past round 30 both arms come back on, and this is the read, on
`decompiled.c` md5 `547f99f9` at the lines above.

```
3268:  local_6 = 0;
3269:  if ((0x1e < *(uint *)0x1476) || (*(int *)0x19e != 4)) {            /* the FORCE arm, kinds 2..4 */
3270:    local_26 = (uint)*(byte *)0xc3b6;
3271:    local_8 = local_26 + *(byte *)0xc3b7;
3272:    if ((local_8 != 0) &&
3273:       ((auStack_1a[3] = (uint)(((ulong)local_26 * 100) / (ulong)local_8),
3274:        *(byte *)0xe934 < auStack_1a[3] ||
3275:        ((uint)(((ulong)*(byte *)0xc3b7 << 2) / 3) < (uint)*(byte *)0xc3ba)))) {
3276:      local_a = FUN_2724_006f();
3277:      local_a = local_a & 0xff;
3278:      local_6 = (uint)(local_a < 0x20) + (uint)(local_a < 0x80) + 2;
3279:      if ((3 < local_6) && (*(int *)0x19e == 0)) {
3280:        local_6 = 3;
3282:      if (uVar2 < *(byte *)(local_6 + 0x2e16)) {
3283:        return local_4;
3359-3368: /* the enemy-site scan: local_8 counts owned non-own sites, local_26 counts those whose
            0xc394 word has the 0x80 bit CLEAR (the two counters the tank draw at 3373 reads) */
3369:    if ((*(int *)0x19e != 0) && (local_6 == 0)) {
3370:      if ((*(char *)0xe488 == '\0') ||
3371:         (((uint)*(byte *)0xc3b6 + (uint)*(byte *)0xc3b7) / 5 <= (uint)*(byte *)0xc3b8)) {
3372:        if ((((0x1e < *(uint *)0x1476) || (*(int *)0x1478 != 0)) && (0x13 < uVar2)) &&
3373:           ((local_8 != 0 && (uVar2 = FUN_2724_006f(), (uVar2 & 0xff) < (local_26 << 9) / local_8))
3375:          local_6 = 1;                                                  /* a tank */
3378:      } else { if (uVar2 < 0x14) { return local_4; } local_6 = 5; }     /* an aircraft */
3384:    }
3385:    iVar3 = FUN_1ac5_0008(local_6);
```

* **The force gate at 3269 is a ROUND gate, not an era gate.** `0x1e < round || era != 4`, so the
  concealed year buys hulls again from round 31 whatever else holds. Inside it the arm needs a
  non-empty army (3272: own land + own-hull records > 0) and then ONE of two conditions: the seat's
  land share of its own records (`local_26*100/local_8`) above `0xe934` (3274), or its hulls more
  than a quarter under the enemy's (`(ownHull << 2) / 3 < enemyHull`, 3275). The kind is a uniform
  byte ladder (3276-3278): `< 0x20 -> 2` (infantry-hull), `< 0x80 -> 3`, else `4`; era 0 clamps a 4
  to a 3 (3279-3281); the price byte `0x2e16[kind]` then passes or ENDS the buying
  (`return local_4`, 3282-3283).
* **The tank gate at 3372 is a round gate plus the replay word.** `0x1e < round || 0x1478 != 0`.
  `0x1478` is the film/replay word: written `0` then loaded from `0xc8cc` at :11271-11276 and masked
  `& 0x7f` at :11450, set to 7 and 5 by the two replay modes at :13045 and :13129, and read as "a
  film is playing" everywhere it appears. In a live game it is 0, so the tank's first legal round is
  31 and its second limb changes nothing. Two more conditions ride on the same `if`: cash/40 above
  0x13 (3272, i.e. 20 price units) and a draw against the EXPOSED ENEMY SITE SHARE - `local_8` is the
  count of owned non-own sites and `local_26` the count of those whose site-by-region word
  `0xc394[site*0x54 + region]` has the 0x80 bit CLEAR (3359-3368), so the odds are
  `(exposed << 9) / enemySites` out of 256 (3373).
* **The tank is the `<=` arm of 3370-3371 and the aircraft is the `else`.** The aircraft arm is the
  latch `0xe488` SET and own air strictly under a fifth of own land + hulls, which is the reading
  section 11 already ships; the tank arm is the latch CLEAR or air at or above that fifth.
* **0x1478 does not gate the force arm** (3269 has no `0x1478`), so a hull buy is the one arm that
  runs identically in a replay and in a live game.

**What is missing before either arm can be ported (UNVERIFIED, row R-97).** Four inputs, none of
them carried by this port, and one contradiction that a port would otherwise paper over:

1. **`0xe934` is not a constant.** It is written once per pass by `FUN_107e_065c` :1013-1025:
   `100`, or `0x32` when that routine's `local_4` is 0, else `50 + ((local_20*100)/local_4) >> 1`,
   then averaged with 100 (`(x + 100) >> 1`) while `0xe488` is clear. `local_4` and `local_20`
   accumulate at :1030-1050 over the 84 sites and read the same `0xc394` matrix bit as the tank's
   odds, a `0xe814 & 4` site flag, and `FUN_16ee_0728`'s distance term. The port carries none of the
   three, so the force arm's first condition cannot be evaluated at all.
2. **The `0xc394` matrix's 0x80 bit is unread.** It appears three times on this path (:3338, :3363,
   :1046) and every one of them treats a CLEAR bit as "counts"; nothing read here says what a SET
   bit means. The tank's whole odds term is that counter.
3. **The draw is the exe's own stream.** `FUN_2724_006f` (:19810) is `FUN_2724_0042`, a 17-bit shift
   over `0x1485-0x1487` run seven times per pull and returning the byte at `0x1485` (:19793-19807).
   This path draws at :3276, :3300, :3316 and :3373 out of the same stream every other consumer in
   the image draws from, so an arm ported against the port's RNG cannot be validated arm-by-arm -
   only the whole pass can.
4. **Whose counters `0xc3b6..0xc3bb` are is NOT settled, and the arithmetic contradicts this
   section's naming.** `FUN_107e_04ae` indexes `(owner & 0xc0) == *(uint *)0xc350` and strides the
   OWN case by +3 (`uVar3 * 3 + (6 < kind) + -0x3c4a`, :823, and `* 3 + -0x3c48` for the air table,
   :830-832). As printed, that puts the acting seat's records at `0xc3b9/0xc3ba/0xc3bb` and the
   other seat's at `0xc3b6/0xc3b7/0xc3b8` - exactly the three bytes the force and aircraft arms read.
   Every reader in 3bd0 then treats `0xc3b6..0xc3b8` as the acting seat's own, which is coherent
   for the aircraft test and incoherent with the +3 stride. One read settles it: at the AI's turn
   entry, `d ds:c350` and compare with the seat whose pieces the 100-record table at `0x906` holds.
   Until then the port must not claim either arm.

**Measured, so that the gap has a size:** 9999, seed 32, both seats at level 3, 60 rounds, the same
lens section 11 uses (`tools/pb815-site-latch-ab.mjs`, pieces alive per side and cumulative buys):

| tree | r20 | r30 | r40 | r60 | buys per side |
| --- | --- | --- | --- | --- | --- |
| 9401314 (pre-PB-807) | 5/5 | 2/2 | 1/1 | 1/1 | 5/5 |
| the stack (bbe2869) | 4/4 | 1/1 | 1/1 | 1/1 | 5/5 |

Neither tree buys after round 20 at this seed, so nothing in play exercises the post-30 window: the
tip is one piece behind 9401314 at r30 (the r20 difference carried forward, not a buy) and level at
r40 and r60. The gap is real in the bytes and has no live symptom yet, which is why PB-818 is a
backlog card rather than a stop.

**Graded** by `web/test/nodes/pb817_concealed_army.mjs` (the buys on a fresh empty 9999 board are all
`arm: "army-pass-kind0"` and the PIECES are infantry; the window closes at round 31 and opens at 30;
ten rounds of both seats botting place pieces in round 1 and still hold them at round 10; a PB-807
calm 1942/1986 board keeps zero defender buys and zero kind-0 buys) and
`web/test/mutants/pb817_concealed_army_mutants.py` (arm off -> `PB817-concealed-army`; era gate
dropped -> `PB817-calm-buy`; wrong kind -> `PB817-concealed-army`; tree byte-identical after).

**A/B, `9999`, seed 32, both seats at level 3** (`tools/pb815-site-latch-ab.mjs`, pieces alive):

| tree | r0 | r10 | r20 | buys per side |
| --- | --- | --- | --- | --- |
| 9401314 (pre-PB-807, head buy) | 0/0 | 3/5 | 5/5 | 5/5 |
| 1823112 (the stack, before this card) | 0/0 | 0/0 | 0/0 | 0/0 |
| this card | 0/0 | 3/5 | 4/4 | 5/5 |

### 11c. The post-30 arms: a witnessed refusal, and the DOSBox runbook that would decide them (PB-819)

**What the port does now.** Above round `0x1e` the concealed year's pass is no longer a silent
`return false`. `armyInfantryBuy` (web/server/bot.mjs) files ONE `bot_skip` row per pass, `arm
"army-pass-late"`, whose sentence names both arms that are live there (3269 -> force kinds 2..4;
3372 -> tank kind 1, with `0x1478` = 0 in live play), both inputs still owed (`0xe934` at 3275, the
`0xc394` 0x80 bit at 3363) and the counter pair the contradiction is about (`0xc3b6..0xc3bb`). The
row carries the whole census (`armyCounterCensus`) under BOTH readings of `FUN_107e_04ae`'s stride -
`reader` puts the acting seat at `0xc3b6/b7/b8`, `stride` puts it at `0xc3b9/ba/bb` - plus the land
share 3274 compares under each (75 vs 50 on the node's 3/1/1-vs-2/2/0 fixture). Nothing is bought
above round 30: the arms stay NOT PORTED, and the row is the debt.

**Two gates, not one - measured.** The loop above the army pass ends at 3260's own floor before it
ever asks an arm. `local_a` is `0x1e` (30) by default and `0x14` (20) for the concealed year from
round 30 (3260-3262), and a real concealed room sits UNDER that floor: at seed 32, 9999, both seats
botting, the pass files 13 (blue) / 28 (red) `pb797` floor skips by r30 and 43 / 58 by r60, and no
arm is reached at all. Topping the bank up is what makes 3269/3372 reachable - and there the port
witnesses instead of buying. So the card's "nothing buys after r30" has two causes and only one of
them is this card's: the floor is PB-797's rule and already ships; the arm gate is the debt below.

**Ground for the refusal (UNVERIFIED, ledger R-99).** Four inputs, none of them carried by this port:

1. `0xe934` - the home-garrison percentage, written once per pass at 065c :1013-1025 as `100`, or
   `0x32` when that routine's `local_4` is 0, else `50 + ((local_20*100)/local_4) >> 1`, then
   averaged with 100 (`(x + 100) >> 1`) while `0xe488` is clear. Its two counters are accumulated at
   :1030-1050 over the 84 sites from the `0xc394` matrix bit, the `0xe814 & 4` site flag and
   `FUN_16ee_0728`'s distance term. The force arm's first limb cannot be evaluated without it.
2. The `0xc394` matrix's 0x80 bit - read three times on this path (:918, :3339, :3363) and masked
   `& 0x7f` where it is used as a cost (:918). Every reader treats CLEAR as "counts"; nothing read
   here says what SET means. The tank's whole odds term at 3373 is that counter.
3. The draw is the exe's own stream (`FUN_2724_006f`, :19810), so an arm ported against the port's
   RNG cannot be validated arm by arm - only the whole pass can.
4. Whose records `0xc3b6..0xc3bb` count is contradicted by `FUN_107e_04ae` itself: the stride at
   :823 / :830-832 puts the ACTING seat at `0xc3b9/0xba/0xbb`, while every reader inside 3bd0 names
   `0xc3b6..b8` as its own. The port may not pick a side.

**THE DOSBOX RUNBOOK (Q88) - written, NOT RUN. Every expected value below is UNVERIFIED.**
The book's entry is `docs/re/DOSBOX_RUNBOOK.md#r-99`; the addresses it spends are the instruction
cites from the export's own listing (`/mnt/nas/host-ops/openchq/pb819/asm-3bd0.txt`, 439
instructions, `FUN_107e_3bd0 @ 107e:3bd0`):

| the byte | the instruction that reads it |
| --- | --- |
| the pass entry | `107e:3bd0` (`FUN_107e_3bd0`, 439 instructions dumped) |
| the force arm's round gate | `107e:3c3d` `CMP word ptr [0x1476],0x1e`, then `107e:3c44` `CMP word ptr [0x19e],0x4` |
| the census pair | `107e:3c4e` `MOV AL,[0xc3b7]`, `107e:3c55` `MOV AL,[0xc3b6]` |
| the land share | `107e:3c67-3c72` (`MOV AX,0x64; MUL; DIV`), result in `[BP-0x12]` |
| `0xe934` and its compare | `107e:3c75` `MOV AL,[0xe934]`, `107e:3c7a` `CMP word ptr [BP-0x12],AX` (unsigned, `JA`) |
| the second limb | `107e:3c7f-3c94` (`c3b7 << 2 / 3` vs `0xc3ba`, unsigned) |
| the force arm's draw | `107e:3c96` `CALLF 0x2000:72af` |
| the queue's matrix read | `107e:3e8b-3e99` (`site*0x54 + slot`, `LES SI,[0xc394]`, `& 0x7f`) |
| the tank's 0x80 test | `107e:3f14` `LES SI,[0xc394]`, `107e:3f18` `TEST byte ptr ES:[BX+SI],0x80` |
| the tank's round gate | `107e:3f6c` `CMP word ptr [0x1476],0x1e`, `107e:3f73` `CMP word ptr [0x1478],0x0`, `107e:3f7a` cash/40 above 0x14 |
| the tank's draw | `107e:3f86` `CALLF 0x2000:72af` |
| the odds compare | `107e:3f8f-3f9f` (`(exposed << 9) / enemySites` vs the draw byte) |
| the kind dispatch | `107e:3fab` `CALLF 0x1000:ac58` (`FUN_1ac5_0008`), 0 = infantry, 0xff = table full |

The force arm's comparison is UNSIGNED at `107e:3c7a` and `0xe934` is zero-extended at `107e:3c78`
(`SUB AH,AH`), which is why the decompiled `*(byte *)0xe934 < share` is exact and not a sign read.
Method and house style are `docs/re/DOSBOX_RUNBOOK.md`'s (DOSBox 0.74-3, `CHQ.EXE`, one human seat,
difficulty default, war room reached, `DS:0x1478` = 0).
*a. Whose counters `0xc3b6..0xc3bb` are (settles input 4, and with it the direction of 3274/3275).*
- era/side/speed: 1942, Blue human, Red AI, speed 1. Then the same in 9999 at speed 2.
- setup: `bp 107e:3bd0` (the AI pass entry). Let Red take three passes. Between pass 2 and pass 3
  buy Red one land unit through the debugger's own route (sell nothing; a Red buy of any kind moves
  exactly one record), so the acting seat's roster changes by one and the other's does not.
- read: at each hit, `d ds:c350 l 1` (the owner word `0xe942` is derived from it, `0xc350 = e942 ^
  0xc0`), then `d ds:c3b6 l 6` (the six bytes), then `d ds:906 l 100` and count the records whose
  `(byte & 0xc0) == *c350`, splitting land from hull on the low nibble (`> 6` = hull, 04ae :823).
- expected: ONE of the two spans moves by +1 on pass 3 and matches the census exactly - `c3b6/c3b7`
  (then the reader reading holds and 3270-3275 is the ACTING seat's own pair) or `c3b9/c3ba` (then
  the stride holds and every reader in 3bd0 is naming the enemy's pair). The air span moves the same
  way at `c3b8` (reader) or `c3bb` (stride) if a plane is bought instead.
- falsifies the port's neutrality if: BOTH spans move, or the census matches neither under `*c350`
  being either 0x40 or 0x80 - then `04ae` is being misread as a census and the pair needs its own
  row before any arm is ported.

*b. What the `0xc394` matrix's 0x80 bit means (settles input 2, the tank's odds term).*
- era/side/speed: 1986, Blue human, Red AI, speed 1 - it has both islands and connected ground.
- setup: `d ds:c394 l 4` first, to read the matrix far pointer (offset then segment). Then
  `bp 107e:3363` (the tank draw's read, inside the enemy-site scan at 3359-3368) and
  `bp 107e:0918` (065c's own read of the same table, the `& 0x7f` cost use).
- read: at each `3363` hit, dump the addressed byte and BOTH of its index pairs - the decompiler
  prints `auStack_1a[5]*0x54 + auStack_1a[4]` here but `auStack_1a[4]*0x54 + local_a` at :3339 and
  `local_1c*0x54 + local_1c` at :918, so the run must record which pair the asm actually forms and
  whether the two are transposes of one square table or two tables. Name the two sites/units by
  their cells (`ds:0xf5e`/`0x1006` words for sites, `0x96e`/`0xa3e` for units) so the pair means
  something on the map.
- expected: with Red's site on the far island and Blue's home across water, the bit reads SET
  (0x80); with the two sites adjacent and connected it reads CLEAR, and the same byte read at :918
  is the route cost `& 0x7f`. If a CONNECTED pair reads SET, 0x80 is not "no route" and the tank's
  odds term at 3373 (`(local_26 << 9)/local_8`, exposed over enemy sites) is not that counter -
  input 2 stays open and the arm stays unported.

*c. `0xe934`, the force arm's first limb (settles input 1).*
- era/side/speed: 1986, Blue human, Red AI, speed 1; then 1942 for the era-0/1 comparison.
- setup: `bp 107e:1026` (065c's tail, immediately before the store and the `0xeaf2` decrement).
- read: at each hit, `d ds:e934 l 1`, `d ds:e488 l 1` (the contact latch the shift is conditioned
  on) and the two accumulators 065c has just finished (`local_4`, `local_20`). Take it on three
  consecutive passes: one with every own site linked, one after losing a site (so `local_4` drops by
  more than one), and one where Red holds more than `0x14` own records (latch set, 1008).
- expected: `100` when `local_4` is 0 is WRONG - the code stores `0x32` there and `100` only at the
  `0x53 < local_1c` exit; so expect `50` on an empty-link pass, `50 + ((local_20*100)/local_4) >> 1`
  on a linked one, and the `(x + 100) >> 1` average while `0xe488` is clear. A pass where the value
  is outside 50..100 falsifies the formula and re-opens R-99 with the actual accumulator pair named.

**A/B, seed 32, both seats level 3, base `8ba70dc` vs this tip** (`tools/pb819-late-army-ab.mjs`,
one AI pass per seat per round, buyers applied on a snapshot):

| era | round | base pieces blue/red | tip pieces blue/red | base late-skip rows | tip late-skip rows |
| --- | --- | --- | --- | --- | --- |
| 9999 | r30 | 1/1 (infantry 1 / infantry 1) | 1/1 (infantry 1 / infantry 1) | 0/0 | 0/0 |
| 9999 | r40 | 1/1 | 1/1 | 0/0 | 0/0 (as dealt) - 9/9 (funded) |
| 9999 | r60 | 1/1 | 1/1 | 0/0 | 0/0 (as dealt) - 29/29 (funded) |
| 1942 | r30 | 32/39 (16 inf, 3 tank, 2 sub, 3 cruiser, 1 carrier, 7 air / 15 inf, 5 tank, 3 sub, 6 cruiser, 1 carrier, 9 air) | identical | 0/0 | 0/0 |
| 1942 | r40 | 31/37 | identical | 0/0 | 0/0 |
| 1942 | r60 | 23/30 (14 inf, 2 tank, 7 air / 17 inf, 1 tank, 2 sub, 1 cruiser, 9 air) | identical | 0/0 | 0/0 |

So the piece counts are IDENTICAL on both sides of the fence at every sample and in both eras, and
that is the honest result: as dealt, the concealed room never reaches the arm (the floor ends the
loop, 13..58 floor skips a side); funded above the floor, the arm IS reached and the tip witnesses
9 rows by r40 and 29 by r60 where the base refused silently. This card changes what the pass SAYS,
not what it buys, and 1942 is untouched by construction - the post-30 arms are era index 4's pass,
and the 1942 numbers above are the null that proves the era gate still holds.

**Graded** by `web/test/nodes/pb819_late_army.mjs` (a witness row that names 3269/3372/0xe934/
0xc394/0xc3b6/0x1478; the round-0x1e edge still buys and files nothing; the census exact on a known
3/1/1 vs 2/2/0 board with both land shares; 1942/1986 at r0x1f file nothing; 35 rounds as dealt stop
at the floor while 35 funded rounds witness on every pass above r30 with no kind-0 buy there) and
`web/test/mutants/pb819_late_army_mutants.py` (silent refusal -> `PB819-late-arm`; window opened ->
`PB819-late-arm`; census flipped -> `PB819-late-census`; era gate dropped -> `PB819-late-era`; tree
byte-identical after).
