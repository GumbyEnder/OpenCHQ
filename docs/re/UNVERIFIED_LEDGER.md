# UNVERIFIED ledger (PB-719)

Every `UNVERIFIED` / `PORT DECISION` hit in `docs/re/**/*.md`, `web/server/**` and
`web/test/**` is either a row below or listed in the hit map against its row. Generated
by `tools/pb719-ledger.py`; the script refuses to write while a hit is unassigned.

**308 hits -> 104 rows.** The five rules PB-719 names are R-01..R-05.

**1 hit is out of bank** - each is its own open question, named and counted and
never swallowed into a ruled row: `docs/re/START_MONEY.md:23` (the ????' era's start-money VALUE (PB-265), not the width of the 0x148e field).

**12 rows link to `docs/re/DOSBOX_RUNBOOK.md`** (the link rides in the status cell): R-02, R-15, R-33, R-53, R-59, R-63, R-67, R-73, R-91, R-94, R-99, R-100. The runbook is not swept by this generator - it repeats these rows' status cells, so its own text would mint a second copy of each.

| id | rule | manual | Ghidra / DS | port value | last card | method | status |
|---|---|---|---|---|---|---|---|
| R-01 | Interception radius: a mission is intercepted inside ten spaces | p.25 (l.777) | FUN_1ac5_0dbe :8731-8733 seeds local_e = 0x65 (101); FUN_1ac5_1206 :8863-8905 walks all 0x1e=30 air slots and keeps the least squared distance, accepting while dist^2 < 101; 101 does not count | air.intercept.rangeStart = 101 (dist^2 < 101) - NOT the 25 the card says | PB-468 / PB-540 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-02 | Tank pace: at most twice infantry per round | p.9 | FUN_15f4_0002 :4517-4529 takes one land step per pass while the 0x6FE meter covers the terrain price (`uVar10 <= *(int*)(slot*2+0x6fe)`, then subtract); passes per round are speed-dependent (11.75 s/pass at speed 1) | move.cellsPerRound.tank = 2 is a stand-in; the meter (one land step per pass) is the rule | PB-610 / PB-670 | DISASSEMBLY + DOSBOX | OPEN: needs DOSBox [runbook](DOSBOX_RUNBOOK.md#r-02) |
| R-03 | Combat movement-loss size (what a shot takes off 0x6FE) | p.22 | FUN_194c_000e :7096-7102 attacker (raw 0x18f0 byte, `uVar5 == 2` halves it, no floor, only when kind < 5); :7197-7202 target (`*0x6fe - param_3`, floored at -0x19 = -25, stored only when kind < 5) | combat.exchangeMoveLoss enabled/halveForTank/floorPoints 25; points converted to cells at allowance>>1, capped rate-1; the overrun path bills both stores (PB-725) | PB-613 / PB-725 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-04 | Sighting-memory timings (how long a seen enemy stays drawn) | p.19-21 | FUN_194c_061c :7307-7321 is the `+1 & 7` tick body, reached from FUN_194c_1636 :8054 (once per pass, after the writer) and FUN_15f4_0664 :4697 (once per round); FUN_194c_0832 :7500-7502 writes 1 (or 6 for a submarine); FUN_194c_0486 :7268 zeroes it on death | view.tickSightMemory: six tick steps for a surface unit, one for a submarine, per seat, snapshot coords - ported by PB-734 | PB-481 / PB-593 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-05 | Plane-transfer unready duration | p.25 | FUN_1ac5_09c4 :8567 calls FUN_1c0d_0cb4(uVar4, 8); FUN_1c0d_0cb4 :9555-9561 ADDS 8 to the low nibble of 0x13a0 and clamps at 0xF (it does not overwrite) | air.transferRounds = 8 | PB-526 / PB-620 / PB-722 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-06 | AI.md — the original's site defence, read from the disassembly (T-015 Part B) | manual not cited | FUN_107e_0bd6 :1126-1268 (site loop :1173-1204, one shared action counter, budget 3); FUN_107e_1612 :1607-1657 (buy a defender at the lowest-score site, :1620-1652); FUN_107e_1750 :1661-1778 (nearest idle combat unit onto the site cell, :1695-1773) | bot.mjs siteThreat / threatenedSites / defendSites / botBuy follow those three routines (AI.md s6) | PB-719 / PB-731 | DISASSEMBLY | SETTLED (label RETIRED) (1 open hit) |
| R-07 | 2. What counts as a threat (whose circle the 25 cells belong to) | manual not cited | FUN_107e_0fa4 :1304-1602: radius 20 at :1353, 15 at :1356, 25 at :1359 for the single site in 0xe47e, written at :1147 from 0x146a/0x146c; the seat table FUN_20b1_01b6 :13169 stores 17 (Paris) and 11 (Berlin) | pb645_threat_seat grades the capital's 25; the port's radii live in config bot.* | PB-645 / PB-731 | DISASSEMBLY | SETTLED (VERIFIED) (2 open hits) |
| R-08 | 5. What the unit does on arrival (what a site cell adds beyond the entrench flag) | manual not cited | damage: FUN_194c_000e :7030-7137 reads kind, terrain 0x836, matrix 0x18f0, side 0x7ce and strength 0x89e, and no site array; upkeep: FUN_1c0d_0656 :9291-9296 adds 0xa strength (cap 100, :9303-9305) only on a footprint site (0xc478) owned by the piece's side | no port change: the port's damage row is terrain-only and repair is the readiness pass | PB-731 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-09 | 7. The money and price inputs (0x148e, 0x2e16): the four open sub-reads | manual not cited | 0x148e width: store :11269-11270, read :1621, and 0x1478 written as undefined2 (:11271) then read as uint (:11276) — int is 2 bytes on this load; FUN_2dfc_1874 :25926-25987; 0x1a01 class table (COMBAT.md s6); DS:0x108 = 00 04 04 02 03 01 at :1691/:1707 | none of the four is ported; the reason is now 'decoded, not wired', not 'unread' | PB-731 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-10 | 9.1 Where a site's name lives (the record has no name field) | manual not cited | site table = four arrays 0xf5e/0x1006/0x1102/0x105a (loader FUN_20b1_1290; CBR-SET.DAT sections cbr_x/cbr_y/cbr_cn only); token (id+0x2e)<<8 at :17240 through FUN_259b_00be :18427 and FUN_259b_00f8 :18450; the 64-name table at file 0x36cb0 (DS:0x4400, ends 0x36ee9) | web/server/sitenames.mjs ships the 64 names byte-pinned; ids 0x40-0x53 take the oilfield sentence | PB-503 / PB-731 | DISASSEMBLY + DOSBOX | SETTLED (VERIFIED) |
| R-17 | PB-661 - the charge is per ORDER, not per cell | manual not cited | FUN_15f4_0002 :4517-4529 takes one land step per pass while the piece's OWN 0x6FE meter covers the terrain price (`uVar10 <= *(int *)(slot * 2 + 0x6fe)`, then subtract); FUN_15f4_0d7e :5000-5013 debits that same meter and halts it at the floor -25; FUN_15f4_0664 :4797-4801 charges the 5 base to a piece whose own meter is under 0x50 - there is no side-level meter anywhere in the three bodies | movementBlocked stops a WHOLE SIDE on one dry meter; that is the port's approximation, not the exe's rule, and PB-670's per-piece meters retire it | PB-661 / PB-670 / PB-739 | DISASSEMBLY | SETTLED (VERIFIED) (1 open hit) |
| R-18 | Live 1918/1942 monitor capture (DOSBox) - the era gating's only live item | manual not cited | the code reading is R-15's and it is complete: FUN_15f4_0664 :4699-4701 pins each side's 0x1446 reserve while `*(uint *)0x19e < 2`, and FUN_3711_031a :30843-30845 / :30855 takes the text-only branch for those eras; nothing new is read here | oilUsesReserve(era) false for era < 2; the reserve cap makes the 5-per-order charge unable to shorten an 1918/1942 round | PB-661 / PB-739 | DOSBOX | SETTLED (label RETIRED) (1 open hit) |
| R-19 | ERA PHASE B - spec | manual not cited | the paragraph is an umbrella and every fragment it names is ruled in its own row: ship neutrality at FUN_15f4_0664 :4797-4801 (R-16), subtype semantics at FUN_107e_0fa4 :1385 (R-20), and the LATE/OIL roster change at the opening question R-27 carries | no port value reads this row | PB-739 | DISASSEMBLY | SETTLED (label RETIRED) (2 open hits) |
| R-20 | 4. FINDING - subtype 1 vs 2 (ERA PHASE B / ERA_SETUP) | manual not cited | the site byte at +0x1102 is compared against a small constant exactly ONCE in the export: FUN_107e_0fa4 :1385 tests `< 3`, so subtypes 1 and 2 take the SAME branch; `grep -c '0x1102) == 1'` = 0, `'== 2'` = 0, `'== 3'` = 0. Every other read masks 0xc0 (owner, e.g. :853, :917, :972, :1030) or indexes the class table with the low bits at :1691 | no port path distinguishes 1 from 2 either: the era rows carry the byte as data and the readiness rules read the SITE KIND, not the subtype | PB-739 / PB-733 | DISASSEMBLY | SETTLED (VERIFIED) (2 open hits) |
| R-21 | The ruling - R6 (FINAL, 2026-11-11): the seats open unheld | manual not cited | no exe byte is asked by this row: it records a ruling (room 2949) and the port path that implements it - board.mjs nulls `site.owner` for a capital, so both seats open unheld | the unheld opening is a deliberate interim deviation until B-3 names the byte the original's win check reads | PB-739 | DISASSEMBLY | SETTLED (label RETIRED) (1 open hit) |
| R-11 | 2.6 The kind nibble `0x906 & 0xf` — the full 0..15 map (PB-609) | manual not cited | creators: FUN_1ac5_008e :8183 stores `0x2e22[slot] OR side*0x40 + 0x40` (file 0x356d2 = 01 02 07 08 09); FUN_1ac5_12da :8955-8958 remaps through `0x2e21[0x1a01[kind]]` (00 01 02 07 08 09) on placement; transforms: FUN_16ee_0008 :5277-5284 (+4 only kind<5 onto terrain<3) and :5306-5308 (-4 only kind<7 onto terrain>2), FUN_194c_16a8 :8084-8089 and FUN_1c0d_0656 :9287-9290 (+2 only kind==1), FUN_15f4_0002 :4523-4525 (-2 only kind==3); dig-in `& 0xf0 OR 3` only kind==1 (:13268-13269, :15198-15200); clear-on-death FUN_194c_0486 :7269 | combat.transportDamageKindByCargo {infantry:5, tank:6}; no port path writes 10/11 because the exe cannot | PB-609 / PB-733 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-12 | 5. Attrition and repair (Q6) | manual not cited | **Aircraft are exempt - VERIFIED (PB-723, room 15185); the earlier UNVERIFIED label is RETIRED by PB-676.** | no open value read here (settled: the label is RETIRED; the exemption is graded by pb723_parked_aircraft) | PB-676 | DISASSEMBLY | SETTLED (label RETIRED) (1 open hit) |
| R-13 | 6.1 Scramble — the air rule that runs before the strike (manual_pages 774-777, 803) | manual not cited | FUN_1ac5_0afc :8602-8606 seeds the scan at 0x65 = 101 and calls the dogfight FUN_1ac5_1156 only when the best dist^2 < 9; FUN_1ac5_1206 :8875-8903 accepts while dist^2 < seed (:8886), doubles an unready candidate (:8883-8884) and walks the 0x1e air slots (:8892); FUN_1ac5_0dbe :8735-8743 repeats the same pair; FUN_1ac5_09c4 :8565-8569 ends a transfer at the unready write and never calls the scan | air.mjs scrambles the plane nearestInterceptor returns, +4, cap 15, ready clear; a transfer routes to the FUN_1ac5_09c4 path first and never reaches the resolver | PB-576 / PB-733 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-14 | ECONOMY.md — money, oil and the per-round budget (T-033) | manual not cited | docs/re/ECONOMY.md:6 - the page's standing rule ("Anything the code does not settle is marked rather than filled in") is a policy sentence, not a claim about the exe; the substance it introduces is ruled at FUN_15f4_0664 :4699-4701 (reserve), :4704-4710 (In) and :4723 (Out) | no open value read here; the money/oil slots are ported and pinned by t033_oil.mjs | PB-733 | DISASSEMBLY | SETTLED (label RETIRED) |
| R-15 | Era gating — 1918 and 1942 do not run short | manual not cited | FUN_15f4_0664 :4699-4701 rewrites each side's 0x1446 reserve to 0x2710 (10000) at the top of every round while `*(uint *)0x19e < 2`; FUN_3711_031a :30843-30845 reads 0x19e (clamped at 4) and :30855 takes the text-only branch when it is < 2, so the monitor draws no In/Out columns; no other routine gates oil on the era | oilUsesReserve(era) false for era < 2; the reserve cap makes the 5-per-order charge unable to shorten a round in 1918/1942 | PB-661 / PB-733 | DOSBOX | OPEN: needs DOSBox [runbook](DOSBOX_RUNBOOK.md#r-15) |
| R-16 | Ships | manual not cited | FUN_15f4_0d7e :4997-5015 is the charge: it adds the amount to 0x1452 Out unconditionally (:4998-4999) and, while `*(int *)0x1478 == 0`, debits 0x1446 and books 0x144e (:5000-5013); FUN_15f4_0664 :4797-4801 charges the 5 base for every moved piece whose meter is under 0x50, and :4788/:4802-4803 add the per-kind allowance only while kind<5, so kinds 5/6 pay the 5 and nothing more | orderedPieceCost falls through to moveCostPerCell = 5 for ships; resources.fuel.shipKinds = [] is the no-exemption state; t033_oil.mjs and pb661_order_bill.mjs pin it | PB-661 / PB-733 | DISASSEMBLY | SETTLED (VERIFIED) |
| R-22 | SUPERSEDED — B-3b (2026-11-11): the owner byte is live | manual not cited | B-3's captures settle what this spec called UNVERIFIED: the original's turn-0 RAM carries the owner | no open value read here (1 hit in docs/re/ERA_PHASE_B_SPEC.md) | unrecorded | DISASSEMBLY | OPEN |
| R-23 | 1. The site table in memory | manual not cited | live sites but their meaning is **UNVERIFIED**. | no open value read here (1 hit in docs/re/ERA_SETUP.md) | unrecorded | DISASSEMBLY | OPEN |
| R-24 | 4. FINDING — 1986 starts four cities unowned | manual not cited | Cause: **UNVERIFIED.** Ruled out so far, with addresses: | no open value read here (1 hit in docs/re/ERA_SETUP.md) | unrecorded | DISASSEMBLY | OPEN |
| R-25 | 6. Era rows — what matched, and what did not | manual not cited | **UNVERIFIED**, because the decompiled body writes `0x1102 = 4/5` (then `3` for its | no open value read here (1 hit in docs/re/ERA_SETUP.md) | unrecorded | DISASSEMBLY | OPEN |
| R-26 | 7. Name verification | manual not cited | / ???? blue a / 38 / St Louis / **UNVERIFIED** / `era-concealed-blue-a-cap-38.png` prints `CAPITAL`, no name / | no open value read here (4 hits in docs/re/ERA_SETUP.md) | unrecorded | DISASSEMBLY | OPEN |
| R-27 | 9. The layout loader, and the two eras with no layout file (PB-633) | manual not cited | opening stays **UNVERIFIED** on the live side and the port keeps the empty fallback it ships today. | no open value read here (1 hit in docs/re/ERA_SETUP.md) | unrecorded | DISASSEMBLY | OPEN |
| R-28 | Is there a peace gate? | manual not cited | one of them gates the scan. The unresolved issuer is the note's one UNVERIFIED link. | no open value read here (1 hit in docs/re/INTEL_PEACE_GATE.md) | unrecorded | DISASSEMBLY | OPEN |
| R-29 | The per-piece pass and the piece table (S2 groundwork) | manual not cited | **Ordering: the exe walks slot order, the port walks path length (PB-686, PORT DECISION).** The pass | no open value read here (1 hit in docs/re/MOVEMENT.md) | PB-686 | DISASSEMBLY | OPEN |
| R-30 | Cells per pass: the move-point budget (S2, 2026-11-12) | manual not cited | condition is still UNVERIFIED. | no open value read here (1 hit in docs/re/MOVEMENT.md) | unrecorded | DISASSEMBLY | OPEN |
| R-31 | Measured, open land — kind 1 (infantry), harness-labelled | manual not cited | rounds or a second writer touches the field — **UNVERIFIED**, and it matters because every | no open value read here (1 hit in docs/re/MOVEMENT.md) | unrecorded | DISASSEMBLY | OPEN |
| R-32 | The live leg (2026-11-13, closed) | manual not cited | or **three-or-more-cell** water gap, and at what pace, is UNVERIFIED. That is opened as **Q37** in | no open value read here (1 hit in docs/re/MOVEMENT.md) | unrecorded | DISASSEMBLY | OPEN |
| R-33 | PB-674: a sea leg ends at its first arrival at its own end cell (port fix, UNVERIFIED in DOSBox) | manual not cited | ## PB-674: a sea leg ends at its first arrival at its own end cell (port fix, UNVERIFIED in DOSBox) | no open value read here (2 hits in docs/re/MOVEMENT.md) | PB-674 | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-33) |
| R-34 | Honest limit | manual not cited | short detour via row 35/37 (both plain cells). "Detour vs pass-through" stays **UNVERIFIED**. It | no open value read here (1 hit in docs/re/Q67_FRIEND_HOLD.md) | unrecorded | DISASSEMBLY | OPEN |
| R-35 | Not answered here | manual not cited | Whether a **mid-game** Pause in the original required both players to resume is UNVERIFIED and | no open value read here (1 hit in docs/re/Q67_FRIEND_HOLD.md) | unrecorded | DISASSEMBLY | OPEN |
| R-36 | The era rows | manual not cited | **UNVERIFIED** and nothing in this task depends on it. | no open value read here (1 hit in docs/re/REGIONS.md) | unrecorded | DISASSEMBLY | OPEN |
| R-37 | Open, marked UNVERIFIED | manual not cited | ## Open, marked UNVERIFIED | no open value read here (1 hit in docs/re/REGIONS.md) | unrecorded | DISASSEMBLY | OPEN |
| R-38 | 3. What is still UNVERIFIED | manual not cited | ## 3. What is still UNVERIFIED | no open value read here (1 hit in docs/re/RE_E4.md) | unrecorded | DISASSEMBLY | OPEN |
| R-39 | Part B — what is wired, and where | manual not cited | / `????` / 50b / **UNVERIFIED**: `0x148e = 2000` from memory only; the war room was never reached / 150 / **UNVERIFIED stand-in**: the dialog showed `150` (`0_spinner_9999blue.png`) / | no open value read here (3 hits in docs/re/START_MONEY.md) | unrecorded | DISASSEMBLY | OPEN |
| R-40 | Not verified | manual not cited | income are **UNVERIFIED**. Its spinner showed `150`. | no open value read here (1 hit in docs/re/START_MONEY.md) | unrecorded | DISASSEMBLY | OPEN |
| R-41 | 3. World Map — Sites (Cities) | manual not cited | below reads bits 7:6 owner / bits 3:0 kind; the record header no longer carries the UNVERIFIED | no open value read here (1 hit in docs/re/STRUCTS.md) | unrecorded | DISASSEMBLY | OPEN |
| R-42 | 6. Units | manual not cited | / `0x62e` + `i*2` / 2 / `uint` / `?` / **UNVERIFIED.** The old `unit_target_x` name is redundant next to `0x96e` (`unit_target_x`); not read in the pass. / | no open value read here (2 hits in docs/re/STRUCTS.md) | unrecorded | DISASSEMBLY | OPEN |
| R-43 | How the exe does it (one mechanism, not five) | manual not cited | seven values are **UNVERIFIED** — they are data, not code), and writes `1` — or `6` when the target | no open value read here (1 hit in docs/re/SUB_VISIBILITY.md) | unrecorded | DISASSEMBLY | OPEN |
| R-44 | The rows | p.12 | / 3 / p.12 "enters one of your cities' dock areas" / **UNVERIFIED** — no test pairing a submarine with a dock/site subtype was found in the export / was absent; added at `view.mjs:161-169`, consulted at `view.mjs:182-183 | no open value read here (2 hits in docs/re/SUB_VISIBILITY.md) | unrecorded | MANUAL | OPEN |
| R-45 | What changed, and what did not | manual not cited | question AC2 told this card not to decide. The radius stays UNVERIFIED against the original | no open value read here (1 hit in docs/re/SUB_VISIBILITY.md) | unrecorded | DISASSEMBLY | OPEN |
| R-46 | Row 6's timing, read (PB-728), corrected (PB-734, PM 15272) | manual not cited | round plus one more and is hidden in the third - a ROUND figure that stays UNVERIFIED until R-02 | no open value read here (2 hits in docs/re/SUB_VISIBILITY.md) | unrecorded | DISASSEMBLY | OPEN |
| R-47 | 11. Modem / Serial Multiplayer | manual not cited | - `0x19e` — era index (T-032 Part A corrected the old "player count (up to 4)" label). The player-count address for this section is UNVERIFIED. | no open value read here (1 hit in docs/re/SYSTEMS.md) | unrecorded | DISASSEMBLY | OPEN |
| R-48 | The original (DOSBox 0.74-3, speed 6, 41.152 s of wall clock) | manual not cited | points. **UNVERIFIED**, not ported. | no open value read here (1 hit in docs/re/T015_DUEL.md) | unrecorded | DISASSEMBLY | OPEN |
| R-49 | The gap, and what closed it | manual not cited | close it; the source of the original's extra 2 is marked UNVERIFIED in `docs/re/COMBAT.md` §5 and in | no open value read here (1 hit in docs/re/T015_DUEL.md) | unrecorded | DISASSEMBLY | OPEN |
| R-50 | TODO — open RE questions | manual not cited | Date: 2026-11-12. Hand-maintained. Each entry states what is UNVERIFIED, what evidence exists in | no open value read here (1 hit in docs/re/TODO.md) | unrecorded | DISASSEMBLY | OPEN |
| R-51 | 1. Does the original's walker let a land unit cross a water gap without embarking? — MEASURED for a 1-cell gap; WIDTH UNVERIFIED (Q37) | manual not cited | ## 1. Does the original's walker let a land unit cross a water gap without embarking? — MEASURED for a 1-cell gap; WIDTH UNVERIFIED (Q37) | no open value read here (3 hits in docs/re/TODO.md) | unrecorded | DISASSEMBLY | OPEN |
| R-52 | The pin, and why this card has none | manual not cited | So this is the card's **UNVERIFIED** outcome: the arithmetic is decoded, the port fix exists as | no open value read here (1 hit in docs/re/WINTER_EDGE.md) | unrecorded | DISASSEMBLY | OPEN |
| R-53 | document preamble | p.31 | //   * STILL UNVERIFIED: the gate `d7e[i] < local_a` (a draw off the 100-byte walk-order permutation) | no open value read here (99 hits in 69 files) | PB-378 | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-53) |
| R-54 | function sweepSlot | manual not cited | // the port reuses the last slot this match looked up and marks the read UNVERIFIED. | no open value read here (1 hit in web/server/aftermath.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-55 | function sweepBias | manual not cited | // anything else is UNVERIFIED and logged rather than swept around. | no open value read here (1 hit in web/server/aftermath.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-56 | function shiftAttitude | manual not cited | // (UNVERIFIED) in a string the server can hand a player, and this one rides the nuke_attitude | no open value read here (1 hit in web/server/aftermath.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-57 | function switchCities | manual not cited | // PB-374 R1 (frodo 10886 §1, PORT DECISION owned by PM 10887): a change of hands in play is not | no open value read here (2 hits in web/server/aftermath.mjs) | PB-374 | DISASSEMBLY | OPEN |
| R-58 | function missionCosts | manual not cited | // says UNVERIFIED; no reduction is invented in code. | no open value read here (1 hit in web/server/air.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-59 | function bombRules | manual not cited | // what refuses water, a dock and a bare cell. PROVISIONAL, UNVERIFIED pending the DOSBox experiment. | no open value read here (1 hit in web/server/air.mjs) | unrecorded | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-59) |
| R-60 | function airBriefing | manual not cited | // refusal. The wording is a PORT CHOICE, UNVERIFIED against the archive (it prints no transfer line); | no open value read here (1 hit in web/server/air.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-61 | function basedOnCarrier | manual not cited | // Two cases stay UNVERIFIED and are recorded as Q50 sub-items: an aircraft already airborne on a | no open value read here (1 hit in web/server/air.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-62 | function transferPlane | manual not cited | //     PORT DECISION recorded here: the exe prints it on the abort only. | no open value read here (1 hit in web/server/air.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-63 | function sendMission | manual not cited | // is no effect to scale and no factor is invented here (UNVERIFIED - see the card). | no open value read here (3 hits in web/server/air.mjs) | unrecorded | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-63) |
| R-64 | function threatRadius | manual not cited | // site, relative to the site's owner. UNVERIFIED: the original also folds in each piece's distance | no open value read here (1 hit in web/server/bot-c20dba7.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-65 | function citiesHeld | manual not cited | // PORT DECISION, not a recovered rule. The original's AI both offers and answers a cease fire - | no open value read here (4 hits in 2 files) | PB-250 | DISASSEMBLY | OPEN |
| R-66 | function botCeasefireAnswer | manual not cited | // PORT DECISION (PM 12122 §2): the exe's 0xe488 is MATCH-wide - one admiral finding the other's | no open value read here (1 hit in web/server/bot.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-67 | function facilityPass | manual not cited | // player-visible residue of the marker stays UNVERIFIED (DOSBox), as 14707 records. | no open value read here (1 hit in web/server/bot.mjs) | unrecorded | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-67) |
| R-68 | function garrisonPin | manual not cited | // PORT DECISION: the port's site ids are not a byte (the era tables carry 84 rows, the board's asset | no open value read here (1 hit in web/server/bot.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-69 | function siteOrderHolder | manual not cited | // PORT DECISION: the port's own "moving" is the `path` the movement module writes (issueOrder), and | no open value read here (1 hit in web/server/bot.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-70 | function diversionAllowed | manual not cited | // meaning and no port field: it stays UNVERIFIED (GROUNDWORK.md §8) and is not modelled here. The | no open value read here (1 hit in web/server/bot.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-71 | function airDispatch | manual not cited | // PORT DECISION (PB-806, PM 16328 item 4): both lines below are ACCEPTED as not-ported, with a ledger | no open value read here (2 hits in web/server/bot.mjs) | PB-806 | DISASSEMBLY | OPEN |
| R-72 | function holdable | manual not cited | // (FUN_23aa_0e1c, FUN_23aa_054c) actually do is still UNVERIFIED. This rule is recorded here and in | no open value read here (1 hit in web/server/capitals.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-73 | function occupy | manual not cited | // states that this is UNVERIFIED and needs a DOSBox experiment before anyone flips it. | no open value read here (3 hits in web/server/economy.mjs) | unrecorded | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-73) |
| R-74 | function pay | manual not cited | // barrel figure. UNVERIFIED: which word carries the count at render time (the `local_14 + 0xf` slot | no open value read here (1 hit in web/server/economy.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-75 | function charge | manual not cited | // (9999) shows the 1986 set too, labelled UNVERIFIED in config. | no open value read here (1 hit in web/server/late.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-76 | function homeCountries | manual not cited | // number of gifts per city is UNVERIFIED (Open RE Q52), so it is config (`loyalty.giftsPerCity`) | no open value read here (1 hit in web/server/late.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-77 | function giftsNeeded | manual not cited | // cities the payer already holds is part of the (a) stand-in and stays UNVERIFIED (Q52, | no open value read here (2 hits in web/server/late.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-78 | function aidLedger | manual not cited | // enemy's hands (PORT DECISION, PM 10873 §5) - the remainder comes over, the foothold has to be | no open value read here (1 hit in web/server/late.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-79 | function useTool | manual not cited | // 20 x popcount ladder are UNVERIFIED (aftermath.mjs header); `fixedMoved` of `eligible` | no open value read here (1 hit in web/server/late.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-80 | function sweepIdle | manual not cited | // PORT DECISION: the original is a single machine with no session and no deploy, so no manual page | no open value read here (1 hit in web/server/lobby.mjs) | unrecorded | MANUAL | OPEN |
| R-81 | function resumeWarOp | manual not cited | // UNVERIFIED. This comment claims only what this build does; the ticket records the measurements. | no open value read here (1 hit in web/server/lobby.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-82 | function tickRoomPass | manual not cited | // decided whether to accept is UNVERIFIED (it needs disassembly; the card records this), so | no open value read here (2 hits in web/server/lobby.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-83 | function logLines | manual not cited | // player chose), otherwise the first city the walk moved. UNVERIFIED, as PM 12202 §4 asked | no open value read here (2 hits in web/server/log.mjs) | PB-236 | DISASSEMBLY | OPEN |
| R-84 | function openMatch | manual not cited | // is a concealed-information leak, not just a replay quirk. The exe's own seeding is UNVERIFIED | no open value read here (2 hits in web/server/match.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-85 | function pieceMeterOf | manual not cited | //       delegation), mechanism label UNVERIFIED". Do not "fix" the asymmetry without a PM ruling. | no open value read here (1 hit in web/server/resources.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-86 | function oilAllocation | manual not cited | // UNVERIFIED): oil flashes when income is "less than what you are using" AND "your reserves are | no open value read here (1 hit in web/server/resources.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-87 | function captureReward | manual not cited | // Whether an aircraft away on a mission survives the capture of its base. Q50(a), UNVERIFIED: the | no open value read here (1 hit in web/server/rules.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-88 | function readinessRules | manual not cited | // them is invented here. PB-507 replaced the UNVERIFIED round count with the MEASURED wall clock: | no open value read here (1 hit in web/server/rules.mjs) | PB-507 | DISASSEMBLY | OPEN |
| R-89 | function satelliteRules | manual not cited | // the archive never printed a rate and Q53 is still open, so this is a PORT DECISION in config | no open value read here (1 hit in web/server/satellite.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-90 | function regionLabel | manual not cited | // choice: whether the 1990 original plays the hidden year on the 2023 map is UNVERIFIED. | no open value read here (1 hit in web/server/territory.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-91 | function tickMatch | manual not cited | // of the manual's undefined word (PORT DECISION, UNVERIFIED: docs/re/SYSTEMS.md §21 recovers the | no open value read here (2 hits in web/server/tick.mjs) | unrecorded | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-91) |
| R-92 | !/usr/bin/env python3 | manual not cited | hides them) are named in the row comments below. No new PORT DECISION or | no open value read here (13 hits in 7 files) | unrecorded | DISASSEMBLY | OPEN |
| R-93 | (label, anchor, replacement, marker the RED must name, must this one be red?) | manual not cited | '"PB-609 / PB-733", "DISASSEMBLY", "UNVERIFIED",', | no open value read here (1 hit in web/test/mutants/pb733_ledger_mutants.py) | PB-733 | DISASSEMBLY | OPEN |
| R-94 | function run | p.31 | // ---- what this node leaves UNVERIFIED, by the doc's own marks -------------------------------- | no open value read here (75 hits in 34 files) | PB-150 | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-94) |
| R-95 | function eq | manual not cited | const TAG = /\b(UNVERIFIED/UNMEASURED/STAND-IN)\b/archive's (own )?note/i; | no open value read here (1 hit in web/test/nodes/pb240_shop_text.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-96 | function fail | manual not cited | const TAG = /\b(UNVERIFIED/UNMEASURED/STAND-IN)\b/archive's (own )?note/never recovered/i; | no open value read here (1 hit in web/test/nodes/pb244_plain_text.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-97 | 11b. The kind-0 fallback — how the AI builds an army on an EMPTY board (PB-817) | manual not cited | **What is missing before either arm can be ported (UNVERIFIED, row R-97).** Four inputs, none of | no open value read here (1 hit in docs/re/AI.md) | unrecorded | DISASSEMBLY | OPEN |
| R-98 | 2.2 The site band: the owner's, or the owner `^ 0xc0`? (PB-822, OPEN) | manual not cited | itself is UNVERIFIED until this question is settled by the two reads the card names: the capture | no open value read here (1 hit in docs/re/AI.md) | unrecorded | DISASSEMBLY | OPEN |
| R-99 | 11c. The post-30 arms: a witnessed refusal, and the DOSBox runbook that would decide them (PB-819) | manual not cited | **Ground for the refusal (UNVERIFIED, ledger R-99).** Four inputs, none of them carried by this port: | no open value read here (2 hits in docs/re/AI.md) | unrecorded | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-99) |
| R-100 | PB-820 - an enemy route is the first three steps, and a remembered row shows no path at all | p.12 | **UNVERIFIED (DOSBox, manual p.12 l.310): does the original blink a route on a hovered remembered row, and does the 3-step cap apply there too? Port stays view.mjs:697, no path. PB-820** | no open value read here (1 hit in docs/re/MOVEMENT.md) | PB-820 | DOSBOX | OPEN [runbook](DOSBOX_RUNBOOK.md#r-100) |
| R-101 | PB-876 open question: the original's friendly-city paradrop | p.22 | // UNVERIFIED (manual p.22, PB-876): the page says a paradrop that targets a friendly city becomes an air transport moving both units, but the port's drop order keeps the plane home and pays the drop loss while the both- | no open value read here (1 hit in web/test/nodes/pb876_paradrop_air_transport_guard.mjs) | PB-876 | MANUAL | OPEN |
| R-102 | function frame | manual not cited | // PORT DECISION (AC1): the second press returns to TERRAIN whatever view you came from - the | no open value read here (5 hits in web/test/nodes/pb889_satellite_view_guard.mjs) | unrecorded | DISASSEMBLY | OPEN |
| R-103 | PB-938 open question: does the original's satellite killer scan in flight | p.29 | // PORT DECISION (manual p.29 L1137-1148, PB-938): the manual gives the killer exactly one job - | no open value read here (1 hit in web/test/nodes/pb938_satellite_reveal_scope.mjs) | PB-938 | MANUAL | OPEN |
| R-104 | PB-938 open question: the satellite reveal crossing the peace gate | p.29 | // PORT DECISION (manual p.29 L1145-1148 read against p.31, PB-938): the manual's peace sentence | no open value read here (1 hit in web/test/nodes/pb938_satellite_reveal_scope.mjs) | PB-938 | MANUAL | OPEN |

## Hit map

- `docs/re/AI.md:249` -> R-98  itself is UNVERIFIED until this question is settled by the two reads the card names: the capture
- `docs/re/AI.md:591` -> R-07  `0x146a`/`0x146c` name the two capitals stays **UNVERIFIED** — the DOSBox read (break the 0xe47e
- `docs/re/AI.md:837` -> R-97  **What is missing before either arm can be ported (UNVERIFIED, row R-97).** Four inputs, none of
- `docs/re/AI.md:912` -> R-99  **Ground for the refusal (UNVERIFIED, ledger R-99).** Four inputs, none of them carried by this port:
- `docs/re/AI.md:928` -> R-99  **THE DOSBOX RUNBOOK (Q88) - written, NOT RUN. Every expected value below is UNVERIFIED.**
- `docs/re/COMBAT.md:345` -> R-12  **Aircraft are exempt - VERIFIED (PB-723, room 15185); the earlier UNVERIFIED label is RETIRED by PB-676.**
- `docs/re/ECONOMY.md:141` -> R-17  Still an APPROXIMATION, UNVERIFIED against the original: `movementBlocked` stops a whole side when
- `docs/re/ECONOMY.md:178` -> R-18  - Live 1918/1942 monitor capture (DOSBox) — the only UNVERIFIED item in the era gating.
- `docs/re/ERA_PHASE_B_SPEC.md:24` -> R-19  UNVERIFIED; the four ship neutral), subtype 1 vs 2 semantics, any LATE/OIL roster change.
- `docs/re/ERA_PHASE_B_SPEC.md:156` -> R-20  as capitals. Subtype 1 vs 2 is UNVERIFIED and stays unread until someone proves it.
- `docs/re/ERA_PHASE_B_SPEC.md:203` -> R-21  UNVERIFIED and it is B-3's job.
- `docs/re/ERA_PHASE_B_SPEC.md:207` -> R-22  B-3's captures settle what this spec called UNVERIFIED: the original's turn-0 RAM carries the owner
- `docs/re/ERA_SETUP.md:31` -> R-23  live sites but their meaning is **UNVERIFIED**.
- `docs/re/ERA_SETUP.md:109` -> R-24  Cause: **UNVERIFIED.** Ruled out so far, with addresses:
- `docs/re/ERA_SETUP.md:172` -> R-25  **UNVERIFIED**, because the decompiled body writes `0x1102 = 4/5` (then `3` for its
- `docs/re/ERA_SETUP.md:215` -> R-26  | ???? blue a | 38 | St Louis | **UNVERIFIED** | `era-concealed-blue-a-cap-38.png` prints `CAPITAL`, no name |
- `docs/re/ERA_SETUP.md:216` -> R-26  | ???? blue a | 49 | Houston | **UNVERIFIED** | `era-concealed-blue-a-cap-49.png` prints `CITY`, no name |
- `docs/re/ERA_SETUP.md:217` -> R-26  | ???? blue b | 10 | London | **UNVERIFIED** | `era-concealed-blue-b-cap-10.png` prints `CAPITAL`, no name |
- `docs/re/ERA_SETUP.md:218` -> R-26  | ???? blue b | 49 | Houston | **UNVERIFIED** | `era-concealed-blue-b-cap-49.png` prints `CITY`, no name |
- `docs/re/ERA_SETUP.md:428` -> R-27  opening stays **UNVERIFIED** on the live side and the port keeps the empty fallback it ships today.
- `docs/re/INTEL_PEACE_GATE.md:50` -> R-28  one of them gates the scan. The unresolved issuer is the note's one UNVERIFIED link.
- `docs/re/MOVEMENT.md:136` -> R-29  **Ordering: the exe walks slot order, the port walks path length (PB-686, PORT DECISION).** The pass
- `docs/re/MOVEMENT.md:331` -> R-30  condition is still UNVERIFIED.
- `docs/re/MOVEMENT.md:484` -> R-31  rounds or a second writer touches the field — **UNVERIFIED**, and it matters because every
- `docs/re/MOVEMENT.md:605` -> R-32  or **three-or-more-cell** water gap, and at what pace, is UNVERIFIED. That is opened as **Q37** in
- `docs/re/MOVEMENT.md:618` -> R-33  ## PB-674: a sea leg ends at its first arrival at its own end cell (port fix, UNVERIFIED in DOSBox)
- `docs/re/MOVEMENT.md:637` -> R-33  **This is a port fix for a waypoint artifact, and the original's behaviour is UNVERIFIED.** The
- `docs/re/MOVEMENT.md:858` -> R-100  **UNVERIFIED (DOSBox, manual p.12 l.310): does the original blink a route on a hovered remembered row, and does the 3-step cap apply there too? Port s
- `docs/re/Q67_FRIEND_HOLD.md:61` -> R-34  short detour via row 35/37 (both plain cells). "Detour vs pass-through" stays **UNVERIFIED**. It
- `docs/re/Q67_FRIEND_HOLD.md:67` -> R-35  Whether a **mid-game** Pause in the original required both players to resume is UNVERIFIED and
- `docs/re/REGIONS.md:130` -> R-36  **UNVERIFIED** and nothing in this task depends on it.
- `docs/re/REGIONS.md:176` -> R-37  ## Open, marked UNVERIFIED
- `docs/re/RE_E4.md:69` -> R-38  ## 3. What is still UNVERIFIED
- `docs/re/START_MONEY.md:23` -> R-39  | `????` | 50b | **UNVERIFIED**: `0x148e = 2000` from memory only; the war room was never reached | 150 | **UNVERIFIED stand-in**: the dialog showed `
- `docs/re/START_MONEY.md:31` -> R-39  - Range: **0-999, step 1, billion** — an inference from the three digit columns, **UNVERIFIED**. No
- `docs/re/START_MONEY.md:40` -> R-39  (F4). Sub-1b balances are UNVERIFIED against a capture.
- `docs/re/START_MONEY.md:185` -> R-40  income are **UNVERIFIED**. Its spinner showed `150`.
- `docs/re/STRUCTS.md:117` -> R-41  below reads bits 7:6 owner / bits 3:0 kind; the record header no longer carries the UNVERIFIED
- `docs/re/STRUCTS.md:219` -> R-42  | `0x62e` + `i*2` | 2 | `uint` | `?` | **UNVERIFIED.** The old `unit_target_x` name is redundant next to `0x96e` (`unit_target_x`); not read in the pa
- `docs/re/STRUCTS.md:220` -> R-42  | `0x55e` + `i*2` | 2 | `uint` | `?` | **UNVERIFIED.** Old `unit_misc1`; not read in the pass. |
- `docs/re/SUB_VISIBILITY.md:50` -> R-43  seven values are **UNVERIFIED** — they are data, not code), and writes `1` — or `6` when the target
- `docs/re/SUB_VISIBILITY.md:87` -> R-44  | 3 | p.12 "enters one of your cities' dock areas" | **UNVERIFIED** — no test pairing a submarine with a dock/site subtype was found in the export | w
- `docs/re/SUB_VISIBILITY.md:92` -> R-44  | 8 | p.29 satellite exposes everything "except submarines" | **UNVERIFIED** — satellites live in their own array (`match.satellites`); no piece-level
- `docs/re/SUB_VISIBILITY.md:115` -> R-45  question AC2 told this card not to decide. The radius stays UNVERIFIED against the original
- `docs/re/SUB_VISIBILITY.md:148` -> R-46  round plus one more and is hidden in the third - a ROUND figure that stays UNVERIFIED until R-02
- `docs/re/SUB_VISIBILITY.md:151` -> R-46  this cadence and is labelled UNVERIFIED in rounds.
- `docs/re/SYSTEMS.md:417` -> R-47  - `0x19e` — era index (T-032 Part A corrected the old "player count (up to 4)" label). The player-count address for this section is UNVERIFIED.
- `docs/re/T015_DUEL.md:32` -> R-48  points. **UNVERIFIED**, not ported.
- `docs/re/T015_DUEL.md:58` -> R-49  close it; the source of the original's extra 2 is marked UNVERIFIED in `docs/re/COMBAT.md` §5 and in
- `docs/re/TODO.md:3` -> R-50  Date: 2026-11-12. Hand-maintained. Each entry states what is UNVERIFIED, what evidence exists in
- `docs/re/TODO.md:7` -> R-51  ## 1. Does the original's walker let a land unit cross a water gap without embarking? — MEASURED for a 1-cell gap; WIDTH UNVERIFIED (Q37)
- `docs/re/TODO.md:31` -> R-51  **What is still UNVERIFIED is the width of that allowance.** Only a one-cell gap was measured. A
- `docs/re/TODO.md:43` -> R-51  **Until then: the 1-cell rule is the deviation, the width is UNVERIFIED.** Do not "fix" the walker
- `docs/re/WINTER_EDGE.md:104` -> R-52  So this is the card's **UNVERIFIED** outcome: the arithmetic is decoded, the port fix exists as
- `web/server/aftermath.mjs:44` -> R-53  //   * STILL UNVERIFIED: the gate `d7e[i] < local_a` (a draw off the 100-byte walk-order permutation)
- `web/server/aftermath.mjs:231` -> R-54  // the port reuses the last slot this match looked up and marks the read UNVERIFIED.
- `web/server/aftermath.mjs:262` -> R-55  // anything else is UNVERIFIED and logged rather than swept around.
- `web/server/aftermath.mjs:320` -> R-56  // (UNVERIFIED) in a string the server can hand a player, and this one rides the nuke_attitude
- `web/server/aftermath.mjs:505` -> R-57  // PB-374 R1 (frodo 10886 §1, PORT DECISION owned by PM 10887): a change of hands in play is not
- `web/server/aftermath.mjs:507` -> R-57  // (UNVERIFIED). A city the switch pushes to nobody is unowned, not enemy-held: it keeps class 1
- `web/server/air.mjs:40` -> R-58  // says UNVERIFIED; no reduction is invented in code.
- `web/server/air.mjs:81` -> R-59  // what refuses water, a dock and a bare cell. PROVISIONAL, UNVERIFIED pending the DOSBox experiment.
- `web/server/air.mjs:355` -> R-60  // refusal. The wording is a PORT CHOICE, UNVERIFIED against the archive (it prints no transfer line);
- `web/server/air.mjs:405` -> R-61  // Two cases stay UNVERIFIED and are recorded as Q50 sub-items: an aircraft already airborne on a
- `web/server/air.mjs:574` -> R-62  //     PORT DECISION recorded here: the exe prints it on the abort only.
- `web/server/air.mjs:900` -> R-63  // is no effect to scale and no factor is invented here (UNVERIFIED - see the card).
- `web/server/air.mjs:928` -> R-63  // RULING (PM 8131): provisional, UNVERIFIED pending DOSBox; the archive's own target test at
- `web/server/air.mjs:993` -> R-63  // UNVERIFIED source travel with the order so a later RE pass has one lever, not a new literal.
- `web/server/bot-c20dba7.mjs:280` -> R-64  // site, relative to the site's owner. UNVERIFIED: the original also folds in each piece's distance
- `web/server/bot-c20dba7.mjs:491` -> R-65  // PORT DECISION, not a recovered rule. The original's AI both offers and answers a cease fire -
- `web/server/bot-c20dba7.mjs:494` -> R-65  // recorded UNVERIFIED on PB-250). So the shipped rule is stated here instead of guessed at:
- `web/server/bot.mjs:515` -> R-07  // local_6 != 0 && 0xe8de == 0 stays UNVERIFIED, because local_28's radius has already been spent by
- `web/server/bot.mjs:527` -> R-06  // decompiler shadowed the wrong variable is the site defence's own open byte at 1186/1191, UNVERIFIED
- `web/server/bot.mjs:1451` -> R-65  // PORT DECISION, not a recovered rule. The original's AI both offers and answers a cease fire -
- `web/server/bot.mjs:1454` -> R-65  // recorded UNVERIFIED on PB-250). So the shipped rule is stated here instead of guessed at:
- `web/server/bot.mjs:1487` -> R-66  // PORT DECISION (PM 12122 §2): the exe's 0xe488 is MATCH-wide - one admiral finding the other's
- `web/server/bot.mjs:1804` -> R-67  // player-visible residue of the marker stays UNVERIFIED (DOSBox), as 14707 records.
- `web/server/bot.mjs:1888` -> R-68  // PORT DECISION: the port's site ids are not a byte (the era tables carry 84 rows, the board's asset
- `web/server/bot.mjs:2012` -> R-69  // PORT DECISION: the port's own "moving" is the `path` the movement module writes (issueOrder), and
- `web/server/bot.mjs:2028` -> R-70  // meaning and no port field: it stays UNVERIFIED (GROUNDWORK.md §8) and is not modelled here. The
- `web/server/bot.mjs:2454` -> R-71  // PORT DECISION (PB-806, PM 16328 item 4): both lines below are ACCEPTED as not-ported, with a ledger
- `web/server/bot.mjs:2455` -> R-71  // row (docs/re/UNVERIFIED_LEDGER.md, regenerated with tools/pb719-ledger.py), not a silent delta:
- `web/server/capitals.mjs:152` -> R-72  // (FUN_23aa_0e1c, FUN_23aa_054c) actually do is still UNVERIFIED. This rule is recorded here and in
- `web/server/discoveries.mjs:60` -> R-53  // PORT DECISION, UNVERIFIED (PM 12033): the exe's 84-row subtype table has no ???? row to copy from,
- `web/server/economy.mjs:577` -> R-73  // states that this is UNVERIFIED and needs a DOSBox experiment before anyone flips it.
- `web/server/economy.mjs:610` -> R-73  // config (`loyalty.swayGifts`, UNVERIFIED - the manual prints no count).
- `web/server/economy.mjs:616` -> R-73  // nation"; PORT DECISION, UNVERIFIED). This re-marks the class on every change of hands, so a
- `web/server/economy.mjs:968` -> R-74  // barrel figure. UNVERIFIED: which word carries the count at render time (the `local_14 + 0xf` slot
- `web/server/forfeit.mjs:3` -> R-53  // The three ends are PORT DECISIONS, not recovered rules (Shane, room 7660; PM rulings 1-3 in room
- `web/server/late.mjs:191` -> R-75  // (9999) shows the 1986 set too, labelled UNVERIFIED in config.
- `web/server/late.mjs:362` -> R-76  // number of gifts per city is UNVERIFIED (Open RE Q52), so it is config (`loyalty.giftsPerCity`)
- `web/server/late.mjs:414` -> R-77  // cities the payer already holds is part of the (a) stand-in and stays UNVERIFIED (Q52,
- `web/server/late.mjs:424` -> R-77  // (`loyalty.swayGifts`, shipped 1) and is labelled UNVERIFIED - it is a stand-in, not a decoded
- `web/server/late.mjs:540` -> R-78  // enemy's hands (PORT DECISION, PM 10873 §5) - the remainder comes over, the foothold has to be
- `web/server/late.mjs:870` -> R-79  // 20 x popcount ladder are UNVERIFIED (aftermath.mjs header); `fixedMoved` of `eligible`
- `web/server/lobby.mjs:901` -> R-80  // PORT DECISION: the original is a single machine with no session and no deploy, so no manual page
- `web/server/lobby.mjs:2244` -> R-81  // UNVERIFIED. This comment claims only what this build does; the ticket records the measurements.
- `web/server/lobby.mjs:2863` -> R-82  // decided whether to accept is UNVERIFIED (it needs disassembly; the card records this), so
- `web/server/lobby.mjs:2864` -> R-82  // the answer is a stated PORT DECISION - bot.mjs's botCeasefireAnswer: it accepts only when
- `web/server/log.mjs:917` -> R-83  // player chose), otherwise the first city the walk moved. UNVERIFIED, as PM 12202 §4 asked
- `web/server/log.mjs:948` -> R-83  // PORT DECISION: this REPLACES the PB-236 announcement for this one step instead of
- `web/server/match.mjs:301` -> R-84  // is a concealed-information leak, not just a replay quirk. The exe's own seeding is UNVERIFIED
- `web/server/match.mjs:302` -> R-84  // (no seed routine was named in the disassembly), so a per-match random seed is a PORT DECISION.
- `web/server/peace.mjs:25` -> R-53  // PB-504 NOTE, UNVERIFIED, and deliberately not copied: the exe has a SECOND seed path beside the
- `web/server/peace.mjs:29` -> R-53  // which is a PORT DECISION; it stays UNVERIFIED until a 2023 DOSBox run reads DS:0x157E on the
- `web/server/provenance.mjs:10` -> R-53  //                          PB-379, verify-first and UNVERIFIED, so a garrison has no effect.
- `web/server/provenance.mjs:12` -> R-53  //                          Never swayable at any step: PORT DECISION from p.31 L1228 "the remainder of
- `web/server/provenance.mjs:14` -> R-53  //                          switch), UNVERIFIED.
- `web/server/provenance.mjs:28` -> R-53  //                          PB-379 and UNVERIFIED, so a garrison has no effect in this build.
- `web/server/provenance.mjs:30` -> R-53  //                          enemy's foothold stays theirs (PORT DECISION from p.31 L1228 "the remainder
- `web/server/provenance.mjs:31` -> R-53  //                          of that nation" and the (f) foothold, PM 10873 §5, UNVERIFIED).
- `web/server/ranking.mjs:22` -> R-53  // Two card items are RULED (PM 11566, PORT DECISION) and are built as ruled: a player appears after
- `web/server/ranking.mjs:32` -> R-53  // Card §7.4 as RULED (PM 11566, PORT DECISION): one rated war puts you on the board; the rating is
- `web/server/resources.mjs:452` -> R-85  //       delegation), mechanism label UNVERIFIED". Do not "fix" the asymmetry without a PM ruling.
- `web/server/resources.mjs:570` -> R-86  // UNVERIFIED): oil flashes when income is "less than what you are using" AND "your reserves are
- `web/server/rules.mjs:386` -> R-87  // Whether an aircraft away on a mission survives the capture of its base. Q50(a), UNVERIFIED: the
- `web/server/rules.mjs:444` -> R-88  // them is invented here. PB-507 replaced the UNVERIFIED round count with the MEASURED wall clock:
- `web/server/satellite.mjs:94` -> R-89  // the archive never printed a rate and Q53 is still open, so this is a PORT DECISION in config
- `web/server/territory.mjs:99` -> R-90  // choice: whether the 1990 original plays the hidden year on the 2023 map is UNVERIFIED.
- `web/server/tick.mjs:258` -> R-91  // of the manual's undefined word (PORT DECISION, UNVERIFIED: docs/re/SYSTEMS.md §21 recovers the
- `web/server/tick.mjs:358` -> R-91  // docs/re/SUB_VISIBILITY.md and its round figure is UNVERIFIED until R-02's DOSBox cadence leg
- `web/server/worldgen.mjs:82` -> R-53  // no table for, so it is not applied (PB-502 report, UNVERIFIED mapping).
- `web/test/mutants/pb373_repair_cue_mutants.py:35` -> R-92  hides them) are named in the row comments below. No new PORT DECISION or
- `web/test/mutants/pb373_repair_cue_mutants.py:36` -> R-92  UNVERIFIED marks - the ledger stays at its base count, pb743 split not owed.
- `web/test/mutants/pb530_deviation_pin_mutants.py:15` -> R-92  (source still carries "UNVERIFIED", so an entry-wide match stays green)
- `web/test/mutants/pb530_deviation_pin_mutants.py:37` -> R-92  EXPECT = "config.combat.deviations no longer records the UNVERIFIED head-on outcome"
- `web/test/mutants/pb540_paradrop_site_mutants.py:22` -> R-92  M-3 and M-5 are the pair the card's UNVERIFIED asked for: the exe's compare is `dist^2 < 9`, so a
- `web/test/mutants/pb562_seam_mutants.py:18` -> R-92  M-3-a-dev-tag-reaches-the-page append say("UNVERIFIED")
- `web/test/mutants/pb562_seam_mutants.py:19` -> R-92  -> "public/app.js line ~N shows a developer tag to a player: UNVERIFIED"
- `web/test/mutants/pb562_seam_mutants.py:60` -> R-92  PUSH + "        say(\"UNVERIFIED\"); // MUTANT M-3\n",
- `web/test/mutants/pb562_seam_mutants.py:61` -> R-92  "shows a developer tag to a player: UNVERIFIED"),
- `web/test/mutants/pb677_repair_sites_mutants.py:15` -> R-92  not a new PORT DECISION mark, and this battery adds no marks (ledger stays
- `web/test/mutants/pb733_ledger_mutants.py:12` -> R-92  M-1-strip-r11-ruling      R-11's verdict VERIFIED -> UNVERIFIED, i.e. the row reopens
- `web/test/mutants/pb733_ledger_mutants.py:41` -> R-92  LEDGER = "docs/re/UNVERIFIED_LEDGER.md"
- `web/test/mutants/pb733_ledger_mutants.py:58` -> R-93  '"PB-609 / PB-733", "DISASSEMBLY", "UNVERIFIED",',
- `web/test/mutants/pb743_runbook_mutants.py:36` -> R-92  LEDGER = "docs/re/UNVERIFIED_LEDGER.md"
- `web/test/nodes/buy_message_text.mjs:8` -> R-53  // UNVERIFIED against the original until a capture shows a sub-1b balance; this node pins the
- `web/test/nodes/combat_vs_doc.mjs:19` -> R-53  //   s10 :286 items the doc leaves open -> UNVERIFIED below, never filled from the manual's prose
- `web/test/nodes/combat_vs_doc.mjs:511` -> R-94  // ---- what this node leaves UNVERIFIED, by the doc's own marks --------------------------------
- `web/test/nodes/combat_vs_doc.mjs:523` -> R-94  " items UNVERIFIED; PB-347 fixed the s2.3 clause order and range unit, PB-348 the s6 per-kind sea amount and the land +1, PB-349 the s5 site-row drain
- `web/test/nodes/era_roster.mjs:5` -> R-53  // so it uses the 1986 set and config labels that UNVERIFIED.
- `web/test/nodes/era_roster.mjs:40` -> R-94  eq(setOf(rosterFor("9999")), setOf(LATE), "the ???? era uses the 1986 set (UNVERIFIED)");
- `web/test/nodes/era_roster.mjs:94` -> R-94  ok(/UNVERIFIED/.test(String(sourceOf("rosters.9999"))), "the ???? roster is not labelled UNVERIFIED");
- `web/test/nodes/footprints.mjs:22` -> R-53  //     gate stay tagged MEASURED, and Q54 keeps its UNVERIFIED tag while it is unmeasured.
- `web/test/nodes/footprints.mjs:200` -> R-94  if (!/UNVERIFIED/.test(String(fp.q54 || ""))) fail("placement.footprint.q54 lost its UNVERIFIED tag");
- `web/test/nodes/footprints.mjs:203` -> R-94  if (!/MEASURED/.test(String(fp.frame || "")) || /UNVERIFIED/.test(String(fp.frame || ""))) {
- `web/test/nodes/footprints.mjs:206` -> R-94  if (!/MEASURED/.test(String(fp.gate || "")) || /UNVERIFIED/.test(String(fp.gate || ""))) {
- `web/test/nodes/late_kit_visible.mjs:65` -> R-94  if (/\b(UNVERIFIED|UNMEASURED|STAND-IN)\b/.test(nuke.text)) fail("the nuke text still hands the player a developer tag");
- `web/test/nodes/measured_combat.mjs:9` -> R-53  //   - the phase-major tick deviation is deleted           -> the UNVERIFIED head-on sentence loses
- `web/test/nodes/measured_combat.mjs:44` -> R-94  if (/MEASURED/i.test(source) && !/STAND-IN|UNMEASURED|UNVERIFIED/i.test(source)) {
- `web/test/nodes/measured_combat.mjs:54` -> R-94  // "UNVERIFIED" also sits in deviations.source, so an entry-wide match stays green on an entry
- `web/test/nodes/measured_combat.mjs:59` -> R-94  && deviations.value.some((line) => /Head-on outcome when both seats order an attack on one cell in the same round is UNVERIFIED/.test(String(line)));
- `web/test/nodes/measured_combat.mjs:61` -> R-94  fail("config.combat.deviations no longer records the UNVERIFIED head-on outcome (D-032; PB-527 deletes the pin with the deviation)");
- `web/test/nodes/move_massed.mjs:12` -> R-53  //      the 2nd and 3rd unit of a stack is UNVERIFIED — Open RE Question Q-new — so (b) is the rule
- `web/test/nodes/ownership.mjs:132` -> R-94  // PB-385, PORT DECISION of 10938: an oil well's nation is its PRODUCER word (Russia is its own
- `web/test/nodes/pb120_capital_label.mjs:147` -> R-94  "(site rows on the era's seat cells; original 2023 capitals are UNVERIFIED)");
- `web/test/nodes/pb150_income.mjs:23` -> R-53  // UNVERIFIED against the original (RE question: in DOSBox, capture an enemy airbase and see
- `web/test/nodes/pb178_bomb_radius.mjs:8` -> R-53  //   1. the config carries both circles, restricted < maximum, and both say UNVERIFIED;
- `web/test/nodes/pb228_nation_loyalty.mjs:291` -> R-94  if (/\b(UNVERIFIED|UNMEASURED|STAND-IN)\b|archive's note/i.test(brief.text)) {
- `web/test/nodes/pb230_nuke_strike.mjs:15` -> R-53  //      oil fields. 3 and its square shape are a PORT DECISION, UNVERIFIED.
- `web/test/nodes/pb240_shop_text.mjs:10` -> R-53  //     carries a developer tag (UNVERIFIED / STAND-IN / UNMEASURED / "archive's note"). PB-244's rule,
- `web/test/nodes/pb240_shop_text.mjs:35` -> R-95  const TAG = /\b(UNVERIFIED|UNMEASURED|STAND-IN)\b|archive's (own )?note/i;
- `web/test/nodes/pb240_shop_text.mjs:86` -> R-94  eq(/UNVERIFIED/.test(String(config.sources.prices.killerSat)), true,
- `web/test/nodes/pb240_shop_text.mjs:87` -> R-94  "config sources.prices.killerSat no longer records the UNVERIFIED provenance");
- `web/test/nodes/pb240_shop_text.mjs:98` -> R-94  eq(/UNVERIFIED/.test(String(config.satellite.killerSpeedSource)), true,
- `web/test/nodes/pb240_shop_text.mjs:99` -> R-94  "config satellite.killerSpeedSource no longer records the UNVERIFIED speed");
- `web/test/nodes/pb244_plain_text.mjs:4` -> R-53  // exist to warn a maintainer - UNVERIFIED, UNMEASURED, STAND-IN, "the archive's note" - belong in
- `web/test/nodes/pb244_plain_text.mjs:29` -> R-96  const TAG = /\b(UNVERIFIED|UNMEASURED|STAND-IN)\b|archive's (own )?note|never recovered/i;
- `web/test/nodes/pb244_plain_text.mjs:125` -> R-94  const code = stripComments(source).replace(/^\s*export const [A-Z_0-9]+ = "(?:UNVERIFIED|UNMEASURED|STAND-IN)";\s*$/gm, "");
- `web/test/nodes/pb244_plain_text.mjs:178` -> R-94  // itself, so it cannot LATER grow into a rendered UNVERIFIED tag.
- `web/test/nodes/pb244_plain_text.mjs:205` -> R-94  // draw/ladder/verified/fixedMoved, `statement` carries the UNVERIFIED sentence - both are for a
- `web/test/nodes/pb244_plain_text.mjs:223` -> R-94  // say(JSON.stringify(event)) renders the UNVERIFIED sentence without naming encode or ackEvents.
- `web/test/nodes/pb244_plain_text.mjs:272` -> R-94  ["air.inactivePatrolFactorSource", config.air && config.air.inactivePatrolFactorSource, /UNVERIFIED/],
- `web/test/nodes/pb244_plain_text.mjs:274` -> R-94  ["blast.source", config.blast && config.blast.source, /STAND-IN|NOT recovered|not recovered|UNVERIFIED/],
- `web/test/nodes/pb244_plain_text.mjs:275` -> R-94  ["satellite.note", config.satellite && config.satellite.note, /STAND-IN|UNMEASURED|UNVERIFIED/],
- `web/test/nodes/pb244_plain_text.mjs:276` -> R-94  ["sources.prices.killerSat", config.sources && config.sources.prices && config.sources.prices.killerSat, /UNVERIFIED/],
- `web/test/nodes/pb244_plain_text.mjs:280` -> R-94  ["loyalty.note", config.loyalty && config.loyalty.note, /STAND-IN|UNVERIFIED/],
- `web/test/nodes/pb244_plain_text.mjs:281` -> R-94  ["sources.loyalty", config.sources && config.sources.loyalty, /STAND-IN|UNVERIFIED/],
- `web/test/nodes/pb245_peace.mjs:18` -> R-53  // live in config `peace` (UNVERIFIED). This file loads a config that SETS both explicitly, so the
- `web/test/nodes/pb250_bot_ceasefire.mjs:6` -> R-53  // now is a stated PORT DECISION (bot.mjs:botCeasefireAnswer): the bot accepts only when it holds
- `web/test/nodes/pb250_bot_ceasefire.mjs:7` -> R-53  // FEWER CITIES than the proposer. The original's trigger is still UNVERIFIED (AI.md:441).
- `web/test/nodes/pb263_message_level.mjs:13` -> R-53  // "Serious" is PORT DECISION, UNVERIFIED: the manual names the level but not the word, and the RE
- `web/test/nodes/pb283_sub_hide.mjs:16` -> R-53  // l.752-756, and the card's radar-radius note (the aircraft lane is still an UNVERIFIED stand-in;
- `web/test/nodes/pb290_capture.mjs:8` -> R-53  //     UNVERIFIED: config combat.repairPerRound is a STAND-IN and the measured row is per PASS
- `web/test/nodes/pb293_air_inactivity.mjs:11` -> R-53  //       "less effective" clause rides on a config lever labelled UNVERIFIED (no number invented in code).
- `web/test/nodes/pb293_air_inactivity.mjs:231` -> R-94  if (!/UNVERIFIED/.test(String(air.inactivePatrolFactorSource || ""))) {
- `web/test/nodes/pb293_air_inactivity.mjs:232` -> R-94  fail("pb293: air.inactivePatrolFactorSource does not say UNVERIFIED; the amount was never recovered");
- `web/test/nodes/pb293_air_inactivity.mjs:244` -> R-94  + factor + " (UNVERIFIED)");
- `web/test/nodes/pb295_air_recon.mjs:15` -> R-53  // it UNVERIFIED: the original's recon radius was never recovered.
- `web/test/nodes/pb295_air_recon.mjs:188` -> R-94  + " radius stays as the port has it and is recorded UNVERIFIED in the ticket");
- `web/test/nodes/pb295_air_recon.mjs:189` -> R-94  } else if (!/UNVERIFIED|STAND-IN|UNMEASURED/i.test(String(source))) {
- `web/test/nodes/pb309_switch_sides.mjs:17` -> R-53  // What this leg MEASURES and reports (the original's handling is UNVERIFIED, so it is measured, not
- `web/test/nodes/pb325_air_base.mjs:3` -> R-53  // PB-325 (medium, port decision, original behaviour UNVERIFIED): base = the airstrip on the plane's
- `web/test/nodes/pb364_site_kind.mjs:6` -> R-53  // income (p.27), and the original's inspect wording for a base is UNVERIFIED (a DOSBox check is
- `web/test/nodes/pb371_buy_flow.mjs:6` -> R-53  // The remake's order is ARM -> place -> charge, a PORT DECISION (the ticket's report): the Buy panel
- `web/test/nodes/pb374_aid_rules.mjs:33` -> R-53  // "(f)"). Every one of them is UNVERIFIED / a PORT DECISION in `loyalty.note` + `sources.loyalty`,
- `web/test/nodes/pb374_aid_rules.mjs:145` -> R-94  must(/swayGifts/.test(sources) && /UNVERIFIED/i.test(sources),
- `web/test/nodes/pb374_aid_rules.mjs:146` -> R-94  "(0) config sources.loyalty does not carry the swayGifts UNVERIFIED label");
- `web/test/nodes/pb374_aid_rules.mjs:507` -> R-94  // aid or alliance. A city the enemy took BY FORCE stays theirs at every step (PORT DECISION from
- `web/test/nodes/pb374_aid_rules.mjs:508` -> R-94  // p.31 L1228 "the remainder of that nation" and the (f) foothold, UNVERIFIED; p.30 "Garrison its
- `web/test/nodes/pb374_aid_rules.mjs:652` -> R-94  // PORT DECISION owned by PM 10887 (frodo 10886 §1), re-ruled by PM 10898: a city a nuke's
- `web/test/nodes/pb374_aid_rules.mjs:654` -> R-94  // (UNVERIFIED). A city the switch pushes to nobody stays unowned and UNMARKED - that is aid's own
- `web/test/nodes/pb375_hover_nations.mjs:16` -> R-53  // A flag is art this port does not have, so AC3 of PB-375 is TEXT instead: a PORT DECISION, cited to
- `web/test/nodes/pb376_nuke_effects.mjs:29` -> R-53  // The count rule itself is a named PORT DECISION: one city on a 50% roll + 1 per city levelled +
- `web/test/nodes/pb403_capital_win.mjs:13` -> R-53  // Neither arm changes a rule. The win-condition manual page is UNVERIFIED (PB-395 DOSBox list);
- `web/test/nodes/pb406_capital_win_eras.mjs:21` -> R-53  // The win-condition manual page is still UNVERIFIED (PB-395's DOSBox list); this pin grades the
- `web/test/nodes/pb413_sub_doors.mjs:22` -> R-53  // radius and fire range are UNVERIFIED against the recovered text; see the PB-295 radius note).
- `web/test/nodes/pb438_oil_bleed.mjs:4` -> R-53  // Manual tutorial l.117-118 (page UNVERIFIED in manual_pages.txt): when a side's oil income is less
- `web/test/nodes/pb446_fog.mjs:14` -> R-53  // reaches that table; that half, and its value, stay UNVERIFIED until the DOSBox recon run.
- `web/test/nodes/pb446_fog.mjs:162` -> R-94  + " the aircraft stand-in stays UNVERIFIED and is graded in pb295)");
- `web/test/nodes/pb456_titles.mjs:39` -> R-53  [/\bUNVERIFIED\b/, "a maintainer marker"],
- `web/test/nodes/pb456_titles.mjs:149` -> R-94  expect(/PORT DECISION, UNVERIFIED/.test(header), "messagelevel.mjs's header lost the 'serious' note");
- `web/test/nodes/pb458_previous_message.mjs:18` -> R-53  // CAP: the manual's "about 30" is prose, not a recovered constant (UNVERIFIED); the port uses exactly
- `web/test/nodes/pb458_previous_message.mjs:239` -> R-94  // The ENTRY gate (PORT DECISION, room 11845): the level decides what may enter the ring, not only
- `web/test/nodes/pb468_air_fail.mjs:29` -> R-53  //       land kinds take nothing (config map, PORT DECISION);
- `web/test/nodes/pb483_lines.mjs:36` -> R-53  // UNVERIFIED, marked in the code: which word the exe's fourth slot renders (count or level). Nothing
- `web/test/nodes/pb486_match_seed.mjs:11` -> R-53  // own seeding is UNVERIFIED (no seed routine was named in the disassembly), so a per-match random
- `web/test/nodes/pb486_match_seed.mjs:12` -> R-53  // seed is a PORT DECISION.
- `web/test/nodes/pb504_notes.mjs:16` -> R-53  //       one-player start may hold 1986's seed. UNVERIFIED, PORT DECISION, written down in peace.mjs.
- `web/test/nodes/pb504_notes.mjs:72` -> R-94  must(/UNVERIFIED/.test(peace) && /PORT DECISION/.test(peace),
- `web/test/nodes/pb504_notes.mjs:73` -> R-94  "the 1eb5 note is not labelled UNVERIFIED / PORT DECISION");
- `web/test/nodes/pb514_missile_shield.mjs:99` -> R-94  must("b", !/2 cells|STAND-IN|UNVERIFIED/.test(nuke.text), "the briefing still prints the retired stand-in: " + nuke.text);
- `web/test/nodes/pb528_transfer_confirm.mjs:11` -> R-53  // Wording is a PORT CHOICE, UNVERIFIED against the archive (it prints no transfer line). The FACTS are
- `web/test/nodes/pb537_nuke_disc.mjs:17` -> R-53  // is a separate, UNVERIFIED question (PB-547).
- `web/test/nodes/pb554_lake_paradrop.mjs:6` -> R-53  // (air.mjs, the same WATER_MAX_ID the walker uses), which already matches. DOSBox-UNVERIFIED: this
- `web/test/nodes/pb555_loyalty_sweep.mjs:7` -> R-53  // (`d7e[i] < local_a`) and the ladder bits UNVERIFIED - this node pins only the encoded half.
- `web/test/nodes/pb555_loyalty_sweep.mjs:18` -> R-53  //                UNVERIFIED rather than zero.
- `web/test/nodes/pb555_loyalty_sweep.mjs:23` -> R-53  //                read UNVERIFIED (PM 12927 §2: log, never silently zero).
- `web/test/nodes/pb555_loyalty_sweep.mjs:29` -> R-53  //                20 x popcount ladder are "unencoded" / verified false / UNVERIFIED, and an era
- `web/test/nodes/pb555_loyalty_sweep.mjs:118` -> R-94  must(/UNVERIFIED/.test(String(rules().nukes.attitudeWeightsSource)),
- `web/test/nodes/pb555_loyalty_sweep.mjs:180` -> R-94  must(/UNVERIFIED/.test(String((rules().nukes.sweepCodec || {}).statement)),
- `web/test/nodes/pb555_loyalty_sweep.mjs:181` -> R-94  "(h-codec) the statement must live in CONFIG, tagged UNVERIFIED (PB-244 forbids the tag in "
- `web/test/nodes/pb555_loyalty_sweep.mjs:183` -> R-94  must(/UNVERIFIED/.test(String(report.encode.statement)),
- `web/test/nodes/pb555_loyalty_sweep.mjs:184` -> R-94  "(h-codec) the statement must mark the unencoded half UNVERIFIED: " + report.encode.statement);
- `web/test/nodes/pb555_loyalty_sweep.mjs:200` -> R-94  must(/UNVERIFIED/.test(String(loose.encode.statement)),
- `web/test/nodes/pb555_loyalty_sweep.mjs:351` -> R-94  && /UNVERIFIED/.test(String(event.encode.statement)),
- `web/test/nodes/pb555_loyalty_sweep.mjs:352` -> R-94  "(h-codec) the event statement must name the entering count and the UNVERIFIED half: "
- `web/test/nodes/pb563_switch_log.mjs:132` -> R-94  must(!/UNVERIFIED|UNMEASURED|STAND-IN|\bencode\b|\bstatement\b/.test(String(hits[0].text)),
- `web/test/nodes/pb564_fifth_nuke_gate.mjs:9` -> R-53  // that this build does not contain stays UNVERIFIED - this arm grades only what ships.
- `web/test/nodes/pb609_kind_map.mjs:29` -> R-53  // other data. Both reads are recorded, neither is a unit. UNVERIFIED: whether the engine ever stores
- `web/test/nodes/pb676_attrition.mjs:195` -> R-94  "desert/jungle/polar and over an enemy city. The earlier DOSBox UNVERIFIED label is RETIRED.");
- `web/test/nodes/pb695_reinforce_arm.mjs:30` -> R-53  // PORT DECISION (stated, not hidden): the port's site ids are not a byte, so the word is a record
- `web/test/nodes/pb701_site_march.mjs:13` -> R-53  // PORT DECISION, disclosed: the march still ORDERS a cell (the walker needs one); the site word is
- `web/test/nodes/pb728_ledger_rows.mjs:1` -> R-53  // Node pb728_ledger_rows — PB-728 (PM 15229/15252): the five cheapest UNVERIFIED ledger rows are
- `web/test/nodes/pb728_ledger_rows.mjs:12` -> R-53  //   (3) none of the five's own match families still has an open UNVERIFIED / PORT DECISION hit in
- `web/test/nodes/pb728_ledger_rows.mjs:17` -> R-53  // its function or line cite, R-02 losing its experiment text, and a new UNVERIFIED line that names
- `web/test/nodes/pb728_ledger_rows.mjs:27` -> R-53  const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
- `web/test/nodes/pb728_ledger_rows.mjs:39` -> R-53  const HIT = /UNVERIFIED|PORT DECISION/;
- `web/test/nodes/pb728_ledger_rows.mjs:99` -> R-94  if (rel === "docs/re/UNVERIFIED_LEDGER.md") continue;
- `web/test/nodes/pb731_ledger_rows.mjs:1` -> R-53  // Node pb731_ledger_rows — PB-731 (PM 15264 s4): the NEXT five UNVERIFIED ledger rows (R-06..R-10)
- `web/test/nodes/pb731_ledger_rows.mjs:13` -> R-53  //   (4) no UNVERIFIED / PORT DECISION line in the tree reopens one of the five, with three
- `web/test/nodes/pb731_ledger_rows.mjs:28` -> R-53  const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
- `web/test/nodes/pb731_ledger_rows.mjs:71` -> R-53  const HIT = /UNVERIFIED|PORT DECISION/;
- `web/test/nodes/pb731_ledger_rows.mjs:149` -> R-94  if (rel === "docs/re/UNVERIFIED_LEDGER.md") continue;
- `web/test/nodes/pb733_ledger_rows.mjs:1` -> R-53  // Node pb733_ledger_rows — PB-733: the third bank of UNVERIFIED ledger rows is ruled, and the ruling
- `web/test/nodes/pb733_ledger_rows.mjs:30` -> R-53  const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
- `web/test/nodes/pb733_ledger_rows.mjs:75` -> R-53  const HIT = /UNVERIFIED|PORT DECISION/;
- `web/test/nodes/pb733_ledger_rows.mjs:212` -> R-94  if (rel === "docs/re/UNVERIFIED_LEDGER.md") continue;
- `web/test/nodes/pb734_sight_memory.mjs:13` -> R-53  // port's cadence and is labelled UNVERIFIED - one port round is one pass today, so the two call
- `web/test/nodes/pb734_sight_memory.mjs:169` -> R-94  // ---- (f) how many ROUNDS that is at this port's cadence - UNVERIFIED in rounds -----------
- `web/test/nodes/pb734_sight_memory.mjs:171` -> R-94  // UNVERIFIED IN ROUNDS: the port runs one round as one pass, and the ruling mirrors BOTH call
- `web/test/nodes/pb739_ledger_rows.mjs:1` -> R-53  // Node pb739_ledger_rows — PB-739: the fourth bank of UNVERIFIED ledger rows is ruled, and the ruling
- `web/test/nodes/pb739_ledger_rows.mjs:31` -> R-53  const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
- `web/test/nodes/pb739_ledger_rows.mjs:62` -> R-19  "R-19": /UNVERIFIED; the four ship neutral/i,
- `web/test/nodes/pb739_ledger_rows.mjs:63` -> R-20  "R-20": /Subtype 1 vs 2 is UNVERIFIED/i,
- `web/test/nodes/pb739_ledger_rows.mjs:121` -> R-94  must(existsSync(LEDGER), "pb739: docs/re/UNVERIFIED_LEDGER.md is missing");
- `web/test/nodes/pb743_dosbox_runbook.mjs:44` -> R-53  const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
- `web/test/nodes/pb743_dosbox_runbook.mjs:153` -> R-94  must(existsSync(LEDGER), "pb743: docs/re/UNVERIFIED_LEDGER.md is missing");
- `web/test/nodes/pb873_marine_assault.mjs:31` -> R-53  // UNVERIFIED: the size of the manual's "heavy losses" (p.9). The product answers a solo marine
- `web/test/nodes/pb873_marine_assault.mjs:38` -> R-53  // UNVERIFIED: whether the manual's single tank ever fights alone. A multi-transport assault, or
- `web/test/nodes/pb874_foreign_aid_guard.mjs:45` -> R-53  // UNVERIFIED: whether the original let a capital city be swayed when it stood outside the payer's
- `web/test/nodes/pb876_paradrop_air_transport_guard.mjs:284` -> R-101  // UNVERIFIED (manual p.22, PB-876): the page says a paradrop that targets a friendly city becomes an air transport moving both units, but the port's 
- `web/test/nodes/pb878_show_terrain_view.mjs:17` -> R-53  // drawnPieces filters by scan/own, never by viewMode. PORT DECISION: the port's terrain view
- `web/test/nodes/pb878_show_terrain_view.mjs:20` -> R-53  // UNVERIFIED (Q57, Q66): whether the ORIGINAL hid the fog over the terrain view, or handled
- `web/test/nodes/pb880_show_ownership_view.mjs:23` -> R-53  // PORT DECISION: the guard pins the port's side-absolute, always-on outline (arm p880-borders).
- `web/test/nodes/pb880_show_ownership_view.mjs:24` -> R-53  // UNVERIFIED (Q57, Q66): whether the ORIGINAL limited the outline to the viewer's friendly
- `web/test/nodes/pb882_show_air_power_view.mjs:55` -> R-53  //                             faithfulness of sending an enemy's readiness is UNVERIFIED: the
- `web/test/nodes/pb882_show_air_power_view.mjs:182` -> R-94  fail("(p882-enemy-plane-fog) a visible enemy aircraft carries its readiness on the wire: state \"inactive\" and the rounds left (5), marked UNVERIFIED
- `web/test/nodes/pb884_zoom_guard.mjs:32` -> R-53  //     centres instead - PB-378 PORT DECISION (app.js:170, "the manual fixes neither").
- `web/test/nodes/pb884_zoom_guard.mjs:180` -> R-94  fail("(p884-crisis-center-no-zoom) the crisis jump changes the zoom - the port CENTRES at the player's zoom (PB-378 PORT DECISION, app.js:170), the ma
- `web/test/nodes/pb889_satellite_view_guard.mjs:49` -> R-53  // PORT DECISIONS AND UNVERIFIED MARKS (the card's AC4/AC1 differences from the manual):
- `web/test/nodes/pb889_satellite_view_guard.mjs:50` -> R-53  //   PORT DECISION: the Satellite command returns to TERRAIN, not to the view you came from
- `web/test/nodes/pb889_satellite_view_guard.mjs:55` -> R-53  //   PORT DECISION: destinations are given through the BUY arm's placement door on any screen, and
- `web/test/nodes/pb889_satellite_view_guard.mjs:58` -> R-53  //   UNVERIFIED: whether the ORIGINAL kept the prior view on the second press (the archive prints
- `web/test/nodes/pb889_satellite_view_guard.mjs:60` -> R-53  //   UNVERIFIED: whether the ORIGINAL drew the killer's kill radius as a circle on the satellite
- `web/test/nodes/pb889_satellite_view_guard.mjs:64` -> R-53  //   UNVERIFIED: the original's Satellite command in eras without satellites; the port's era gate
- `web/test/nodes/pb889_satellite_view_guard.mjs:316` -> R-102  // PORT DECISION (AC1): the second press returns to TERRAIN whatever view you came from - the
- `web/test/nodes/pb889_satellite_view_guard.mjs:318` -> R-102  // the port's, and the original's is UNVERIFIED (header).
- `web/test/nodes/pb889_satellite_view_guard.mjs:324` -> R-102  // --- (p889-display-only): no destination door on the satellite screen (PORT DECISION) -------
- `web/test/nodes/pb889_satellite_view_guard.mjs:328` -> R-102  // implemented as a screen-only door. Marked PORT DECISION; the original's behaviour is
- `web/test/nodes/pb889_satellite_view_guard.mjs:329` -> R-102  // UNVERIFIED (header).
- `web/test/nodes/pb890_crisis_ring_guard.mjs:40` -> R-53  // PORT DECISION: the crisis ring on the named cell for CRISIS_MARK_MS stands in for the original's Monitor Two crisis animation.
- `web/test/nodes/pb935_measured_speed_order.mjs:46` -> R-53  // PORT DECISION, stated so no arm overclaims: the ABSOLUTE round numbers (9 vs 16 on this extract)
- `web/test/nodes/pb938_satellite_reveal_scope.mjs:161` -> R-103  // PORT DECISION (manual p.29 L1137-1148, PB-938): the manual gives the killer exactly one job -
- `web/test/nodes/pb938_satellite_reveal_scope.mjs:217` -> R-104  // PORT DECISION (manual p.29 L1145-1148 read against p.31, PB-938): the manual's peace sentence
- `web/test/nodes/pb959_repair_order_door.mjs:30` -> R-53  // PORT DECISION on the configured repairPerRound stands). The match.over rung is pb945's; these
- `web/test/nodes/prices.mjs:6` -> R-53  // in billions. The sub/cruiser/carrier row order is read from the p.28 icons and is UNVERIFIED.
- `web/test/nodes/prices.mjs:95` -> R-94  if (!/row order from p\.28 icons: UNVERIFIED/.test(sourceOf("prices." + kind))) {
- `web/test/nodes/prices.mjs:106` -> R-94  console.log("criterion 8 ok: every price, payEvery, cityIncome and the PB-150 payingCount carry their source; sub/cruiser/carrier carry the p.28 icon-
- `web/test/nodes/resources.mjs:122` -> R-94  must(!/recovered|archive|STAND-IN|UNVERIFIED|UNMEASURED/i.test(paid.error),
- `web/test/nodes/start_money.mjs:28` -> R-53  // md5 fb777c52); ???? showed 150 on the dialog and is UNVERIFIED (never reached the war room).
- `web/test/nodes/start_money.mjs:78` -> R-94  if (!/UNVERIFIED/.test(sources["9999"] || "")) fail("the ???? era must be marked UNVERIFIED in sources.startPool");
- `web/test/nodes/start_money.mjs:79` -> R-94  console.log("criteria 1-2 ok: per-era player pool wired with a source; 9999 still labelled UNVERIFIED");
- `web/test/nodes/start_money.mjs:92` -> R-94  if (!/UNVERIFIED/.test(handicapSources.range)) fail("the 0-999/1 range must be labelled UNVERIFIED (it was never clicked to either end)");
- `web/test/nodes/start_money.mjs:102` -> R-94  console.log("criterion 3 ok: 1918 010 / 1942 030 / 1986 050 / 2023 600 (CAPTURED) / ???? 150; 0-999 step 1 labelled UNVERIFIED");
- `web/test/nodes/t021_layers.mjs:332` -> R-94  eq("Q50(a): the source string states it is UNVERIFIED and needs a DOSBox experiment",
- `web/test/nodes/t021_layers.mjs:334` -> R-94  "remake current behaviour, Q50(a) UNVERIFIED, needs a DOSBox experiment");
- `web/test/nodes/territory.mjs:334` -> R-94  // choice (whether the 1990 original does the same is UNVERIFIED), not a recovered rule. Without

## Census by method

- **DISASSEMBLY**: 85 rows (R-01, R-03, R-04, R-05, R-06, R-07, R-08, R-09, R-11, R-12, R-13, R-14, R-16, R-17, R-19, R-20, R-21, R-22, R-23, R-24, R-25, R-26, R-27, R-28, R-29, R-30, R-31, R-32, R-34, R-35, R-36, R-37, R-38, R-39, R-40, R-41, R-42, R-43, R-45, R-46, R-47, R-48, R-49, R-50, R-51, R-52, R-54, R-55, R-56, R-57, R-58, R-60, R-61, R-62, R-64, R-65, R-66, R-68, R-69, R-70, R-71, R-72, R-74, R-75, R-76, R-77, R-78, R-79, R-81, R-82, R-83, R-84, R-85, R-86, R-87, R-88, R-89, R-90, R-92, R-93, R-95, R-96, R-97, R-98, R-102)
- **DISASSEMBLY + DOSBOX**: 2 rows (R-02, R-10)
- **DOSBOX**: 12 rows (R-15, R-18, R-33, R-53, R-59, R-63, R-67, R-73, R-91, R-94, R-99, R-100)
- **MANUAL**: 5 rows (R-44, R-80, R-101, R-103, R-104)

## The five PB-719 rules, ruled (PB-728)

### R-01 - Interception radius: a mission is intercepted inside ten spaces

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: FUN_1ac5_0dbe :8731-8733 seeds local_e = 0x65 (101); FUN_1ac5_1206 :8863-8905 walks all 0x1e=30 air slots and keeps the least squared distance, accepting while dist^2 < 101; 101 does not count
- **ruling**: Two functions, not one: the 101 is pushed in FUN_1ac5_0dbe (:8732 `local_e = 0x65`) and the scan is FUN_1ac5_1206 (:8882-8886 `local_8 < local_4` keeps the least, :8903 `local_a < 0x1e` bounds the 30 slots). The doubling of an unready candidate is gated by `0x19 < 101` (:8875), so at this seed it applies. The earlier cite folded both into one span.

### R-02 - Tank pace: at most twice infantry per round

- **status**: OPEN: needs DOSBox
- **method**: DISASSEMBLY + DOSBOX
- **evidence**: FUN_15f4_0002 :4517-4529 takes one land step per pass while the 0x6FE meter covers the terrain price (`uVar10 <= *(int*)(slot*2+0x6fe)`, then subtract); passes per round are speed-dependent (11.75 s/pass at speed 1)
- **ruling**: The pass is VERIFIED (one step per pass, gated by 0x6FE; FUN_15f4_0002 :4517-4529). What is NOT read from the bytes is the pass-to-ROUND rate, which is the DOSBox cadence leg D-017 owns: 1986, Blue, speed 1, one tank on plains at 100 points ordered two cells away; DOSBox debugger `bp 15f4:4526` counting hits per round (the game's round clock is the war-room pass loop), expected one hit per pass and 0x6fe debited once per pass by the plains price; then repeat at speed 4 and at 1942. The answer is passes/round = round_seconds / pass_seconds, and 11.75 s/pass at speed 1 is the number to confirm or replace.

### R-03 - Combat movement-loss size (what a shot takes off 0x6FE)

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: FUN_194c_000e :7096-7102 attacker (raw 0x18f0 byte, `uVar5 == 2` halves it, no floor, only when kind < 5); :7197-7202 target (`*0x6fe - param_3`, floored at -0x19 = -25, stored only when kind < 5)
- **ruling**: Both stores read on decompiled.c (md5 547f99f9): attacker `uVar7 = uVar8; if (uVar5 == 2) uVar7 = bVar3 >> 1; *piVar1 -= uVar7` at :7096-7102; target `local_4 = *0x6fe - param_3; if (local_4 < -0x19) local_4 = -0x19; if (kind < 5)` at :7197-7202. The overrun path that PB-718 flagged is wired and pinned by web/test/nodes/pb725_overrun_bill.mjs (13/26, next pass 80 -> 67). The LAST open item was the pacing sentence in COMBAT.md S2.5; PB-728 retires it.

### R-04 - Sighting-memory timings (how long a seen enemy stays drawn)

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: FUN_194c_061c :7307-7321 is the `+1 & 7` tick body, reached from FUN_194c_1636 :8054 (once per pass, after the writer) and FUN_15f4_0664 :4697 (once per round); FUN_194c_0832 :7500-7502 writes 1 (or 6 for a submarine); FUN_194c_0486 :7268 zeroes it on death
- **ruling**: The timing is a 3-bit modulo-8 counter: write 1 (6 for a sub) at :7500-7502, the same-pass tick at FUN_194c_1636 :8054 ages it to 2 (7 for a sub) in the pass that painted the piece, and FUN_15f4_0664 :4697 ticks it again once per round. Read as a rule: a surface unit is drawn for six tick steps (values 2..7) and hidden on the 7th, a submarine for one (value 7) and gone on the next; a re-sighting re-seeds and never increments. The `0x1478` gate (:7323-7325) clears the low bits instead of aging them, and death zeroes the byte (:7268). PB-734 ported this (view.tickSightMemory, per seat, snapshot coords) and RETIRED this row's earlier 'seven passes' reading, which counted the seed as a drawn value and missed the same-pass tick. The round count stays UNVERIFIED until R-02's DOSBox cadence leg fixes passes per round.

### R-05 - Plane-transfer unready duration

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: FUN_1ac5_09c4 :8567 calls FUN_1c0d_0cb4(uVar4, 8); FUN_1c0d_0cb4 :9555-9561 ADDS 8 to the low nibble of 0x13a0 and clamps at 0xF (it does not overwrite)
- **ruling**: The push is 8 at the transfer branch (:8567, inside the `0x1478 == 0 && 0x1364 != 0` gate) and the setter stacks: `local_4 = (0x13a0 & 0xf) + param_2; if (0xf < local_4) local_4 = 0xf` (:9555-9559). So a plane already unready keeps the longer wait instead of having it shortened, which is the rule the port's config value has to mean. The 'CHQ_unpacked.EXE file 0xED39' byte in the earlier row is the same call site in the image; the decompiled line is the citation to use.

R-03 and R-05 close on the decompiled lines named above (md5 547f99f9); R-01's
old span folded the seed and the scan into one function and is corrected here;
R-04's timing is the exe's 3-bit pass counter, not a clock, so it needs no DOSBox
leg; R-02 is the one row that still needs the runtime cadence measurement, and its
exact experiment is written above.

## The next five rows, ruled (PB-731)

### R-06 - AI.md — the original's site defence, read from the disassembly (T-015 Part B)

- **status**: SETTLED (label RETIRED) (1 open hit)
- **method**: DISASSEMBLY
- **evidence**: FUN_107e_0bd6 :1126-1268 (site loop :1173-1204, one shared action counter, budget 3); FUN_107e_1612 :1607-1657 (buy a defender at the lowest-score site, :1620-1652); FUN_107e_1750 :1661-1778 (nearest idle combat unit onto the site cell, :1695-1773)
- **ruling**: The row's own hit is AI.md:10, the document's definition sentence, not a claim — the sweep minted a row from a preamble. The substance it names is settled: the pass walks the sites and spends at most three actions (:1173-1204), the buy happens once per pass at the threatened site (:1620-1652), and the dispatch sends the nearest idle combat unit between three and fifty cells onto the site's own cell (:1695-1773). Label RETIRED; no value is owed. PB-815 adds the loop's own write: 1186/1191 store `*(undefined1 *)(local_e + 0xeb78) = 2` after the `for (local_e = 0; local_e < 0x54; ...)` scan has left local_e at 0x54 - one record past the 84-site table, where the acting site is local_6. Either the array is padded or Ghidra shadowed the variable; one DOSBox read of 0bd6's loop decides it, and no port rule reads that byte either way.

### R-07 - 2. What counts as a threat (whose circle the 25 cells belong to)

- **status**: SETTLED (VERIFIED) (2 open hits)
- **method**: DISASSEMBLY
- **evidence**: FUN_107e_0fa4 :1304-1602: radius 20 at :1353, 15 at :1356, 25 at :1359 for the single site in 0xe47e, written at :1147 from 0x146a/0x146c; the seat table FUN_20b1_01b6 :13169 stores 17 (Paris) and 11 (Berlin)
- **ruling**: The circle belongs to the acting seat's own home site, not to the player's seat and not to the view's centre: 0xe47e is one byte written once per AI turn (:1147) from the seat table (:13169), and the score routine reads it only in the 0x19 = 25 arm (:1359). The UI's selected_site is a different variable that holds the same slot between turns only by accident. PB-815 reads the score's -1 arm (1384-1394) on the bytes, and its FIRST limb is dead: 13aa compares the zero-extended WHOLE 0x1102 byte with 3, while 13a1 has already required `(byte & 0xc0) == 0xe942`, and 0xe942 = 0xc350 ^ 0xc0 with 0xc350 = side*0x40 + 0x40 (:10428, :10873), so the byte is >= 0x40 there and `byte < 3` cannot hold (even a neutral site carries 0x18 from the loader, 20b1:0c13). The SECOND limb (1386-1387) is therefore the only reachable path to `local_1c = -1`: `0xcb46 < 0x55` is the region byte (0..0x53), `local_6` counts enemy records inside twice the radius (:1481-1482) and `0xe8de` is the own strength within ten cells (:1488-1495). Not ported; what the -1 buys over the negative sum the same leaf already carries is the open question this row now holds.

### R-08 - 5. What the unit does on arrival (what a site cell adds beyond the entrench flag)

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: damage: FUN_194c_000e :7030-7137 reads kind, terrain 0x836, matrix 0x18f0, side 0x7ce and strength 0x89e, and no site array; upkeep: FUN_1c0d_0656 :9291-9296 adds 0xa strength (cap 100, :9303-9305) only on a footprint site (0xc478) owned by the piece's side
- **ruling**: Two effects, both read. (a) The damage exchange has NO site term: FUN_194c_000e never indexes 0x1102 or 0x10ae, so a defender on a site fights with its terrain row and its kind. (b) The upkeep pass heals 10 strength (cap 100) only on a site owned by the piece's own side — 0xc478 is the site under the piece (FUN_188b_00a4, MOV [0xc478],AX at 188b:00c8, centre plus eight ring cells, COMBAT.md s5) — and a kind-1 piece entrenches to kind 3 first (:9287-9289).

### R-09 - 7. The money and price inputs (0x148e, 0x2e16): the four open sub-reads

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: 0x148e width: store :11269-11270, read :1621, and 0x1478 written as undefined2 (:11271) then read as uint (:11276) — int is 2 bytes on this load; FUN_2dfc_1874 :25926-25987; 0x1a01 class table (COMBAT.md s6); DS:0x108 = 00 04 04 02 03 01 at :1691/:1707
- **ruling**: (1) No 32-bit read exists: Ghidra's int is two bytes on a 16-bit load, proved inside one function by 0x1478 written as *(undefined2 *) at :11271 and read as *(uint *) at :11276, with a side*2 stride at :1621. (2) FUN_2dfc_1874 is the readiness-countdown distributor (:25960-25987): it sums 0x10ae over friendly sites within dist^2 < 0x191, divides a price term (price*0x50)/3 by (subtype<3 sites + 1) and the site count, rounds up past the half, writes it back, and bumps the per-side cadence byte at 0x1580 clamped 0xff (:25946-25951); at era 4 it zeroes subtypes < 3 while that byte is under 6. Not a build counter and not a tally. (3) 0x1a01 is the kind->class table, so the 2 at :1721 is class 2 (tank / cargo tank), tested at :1721-1723. (4) DS:0x108 is the subtype->weight table 00 04 04 02 03 01 (file 0x329b8): capitals 4, base 2, city 3, oilfield 1, absent 0.

### R-10 - 9.1 Where a site's name lives (the record has no name field)

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY + DOSBOX
- **evidence**: site table = four arrays 0xf5e/0x1006/0x1102/0x105a (loader FUN_20b1_1290; CBR-SET.DAT sections cbr_x/cbr_y/cbr_cn only); token (id+0x2e)<<8 at :17240 through FUN_259b_00be :18427 and FUN_259b_00f8 :18450; the 64-name table at file 0x36cb0 (DS:0x4400, ends 0x36ee9)
- **ruling**: The record has no name field: four parallel arrays, and the era file supplies cbr_x/cbr_y/cbr_cn only. The name is resolved by ID at print time — catalogue token (id+0x2e)<<8 (:17240) -> FUN_259b_00be (:18427) -> FUN_259b_00f8 (:18450) — over the 64-entry NUL table at file 0x36cb0, ids 0-63 in id order. The id-to-entry step is the measured part (tooltip captures, PB-503 / frodo 12368 s2) and is byte-pinned by pb503_sitenames.mjs. Ids 0x40-0x53 are oil fields with no name: token 0x2d, the sentence "An oilfield in " at file 0x36ca0, plus the country word.

All five close on the bytes; none of them needs a DOSBox leg. R-06's hit was a
preamble sentence rather than a claim, so its label is RETIRED while the defence it
names is settled at the three routines above. R-10's id-to-entry step is the one
measured (not code-read) link in the chain, and it is byte-pinned by
web/test/nodes/pb503_sitenames.mjs; web/test/nodes/pb731_ledger_rows.mjs grades the
five rulings and reds if any of them reopens.

## The third bank, ruled (PB-733) - R-11..R-16

### R-11 - 2.6 The kind nibble `0x906 & 0xf` — the full 0..15 map (PB-609)

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: creators: FUN_1ac5_008e :8183 stores `0x2e22[slot] OR side*0x40 + 0x40` (file 0x356d2 = 01 02 07 08 09); FUN_1ac5_12da :8955-8958 remaps through `0x2e21[0x1a01[kind]]` (00 01 02 07 08 09) on placement; transforms: FUN_16ee_0008 :5277-5284 (+4 only kind<5 onto terrain<3) and :5306-5308 (-4 only kind<7 onto terrain>2), FUN_194c_16a8 :8084-8089 and FUN_1c0d_0656 :9287-9290 (+2 only kind==1), FUN_15f4_0002 :4523-4525 (-2 only kind==3); dig-in `& 0xf0 OR 3` only kind==1 (:13268-13269, :15198-15200); clear-on-death FUN_194c_0486 :7269
- **ruling**: Ten of the sixteen nibble values are reachable and 10/11 are not, because each writer's gate names the kinds it may touch. Creation copies a table byte: FUN_1ac5_008e :8183 stores `0x2e22[slot]` (file 0x356d2 = 01 02 07 08 09) OR the side bits, and the placement remap FUN_1ac5_12da :8956 stores `0x2e21[0x1a01[kind]]` (file 0x356d1 = 00 01 02 07 08 09), so a spawned piece can only be 1/2/7/8/9. Every later write is a literal 0 (:7269 death, and the removal clears at :8636, :11840, :12947, :15377), a piece-to-piece copy (:9341), a high-bit side flip (`xor 0xc0`, :12182), or an arithmetic step gated by kind: +4 only while kind<5 (:5277-5279) - 1->5, 2->6, 3->7, 4->8 - and -4 only while kind<7 (:5306-5307) - 5->1, 6->2; +2 only while kind==1 (:8084-8086, :9287-9289) - 1->3; -2 only while kind==3 (:4523-4524) - 3->1; and the dig-in write `& 0xf0 OR 3` only while kind==1 (:13268-13269, :15198-15200). No step runs on 7/8/9 and none can carry past 9, so 10 and 11 need a new store that does not exist in this image. The 0x1a01 tail (idx 10-13 = 00) sends a stray 10-13 to class 0, i.e. through 0x2e21[0] = 0 = kind 0, the empty slot - a read of a piece that is not there, not a unit.

### R-12 - 5. Attrition and repair (Q6)

- **status**: SETTLED (label RETIRED) (1 open hit)
- **method**: DISASSEMBLY
- **evidence**: **Aircraft are exempt - VERIFIED (PB-723, room 15185); the earlier UNVERIFIED label is RETIRED by PB-676.**
- **ruling**: CARRIED, not re-ruled. The sweep generated this row from COMBAT.md's attrition paragraph and its own line already reads RETIRED - PB-676 retired the label after PB-723 verified the exemption: FUN_1c0d_00b4 :9054-9074 reads the kind nibble once and uses it only in the `bVar1 < 7` gates, with no aircraft arm that could charge a plane. PB-733 lists it here only so the bank's ids stay contiguous and every id after R-10 keeps the rule it already pointed at; nothing about this row changed.

### R-13 - 6.1 Scramble — the air rule that runs before the strike (manual_pages 774-777, 803)

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: FUN_1ac5_0afc :8602-8606 seeds the scan at 0x65 = 101 and calls the dogfight FUN_1ac5_1156 only when the best dist^2 < 9; FUN_1ac5_1206 :8875-8903 accepts while dist^2 < seed (:8886), doubles an unready candidate (:8883-8884) and walks the 0x1e air slots (:8892); FUN_1ac5_0dbe :8735-8743 repeats the same pair; FUN_1ac5_09c4 :8565-8569 ends a transfer at the unready write and never calls the scan
- **ruling**: Both circles are on one call chain and the order is the exe's. FUN_1ac5_0afc (the air mission's arrival) writes `local_c = 0x65` at :8602 and hands it to the scan at :8603; FUN_1ac5_1206 reads the seed at :8876, doubles an unready candidate's distance at :8884, keeps the least while `local_8 < local_4` (:8886) over the 0x1e air slots (:8892), writes the best distance back (:8894) and returns the slot (:8903). Only then does the caller test `local_c < 9` (:8605) and call the dogfight (:8606). So the ten-cell circle is the INTERCEPT attempt and the three-cell circle is the DOGFIGHT gate on that same candidate's distance: they fire in that order, the second only when the first found a candidate inside three cells. FUN_1ac5_0dbe repeats the identical pair (:8735-8743). A transfer cannot reach either one: FUN_1ac5_09c4 is the transfer resolver and its last action is `FUN_1c0d_0cb4(uVar4,8)` at :8567 before returning (:8569); the only callers of FUN_1ac5_1206 are :8603, :8736, :2163 and :9855, none of them on the transfer path. No DOSBox arm is owed.

### R-14 - ECONOMY.md — money, oil and the per-round budget (T-033)

- **status**: SETTLED (label RETIRED)
- **method**: DISASSEMBLY
- **evidence**: docs/re/ECONOMY.md:6 - the page's standing rule ("Anything the code does not settle is marked rather than filled in") is a policy sentence, not a claim about the exe; the substance it introduces is ruled at FUN_15f4_0664 :4699-4701 (reserve), :4704-4710 (In) and :4723 (Out)
- **ruling**: The hit is the page preamble, so the sweep minted a row from a sentence that states how the page will be written, not from a question about the original. Nothing is owed: label RETIRED. The three slots the preamble introduces are already settled and cited - the reserve rewrite `*(undefined2 *)(local_1c*2 + 0x1446) = 10000` while `*(uint *)0x19e < 2` at :4699-4701, In at :4704-4710, Out at :4723 - and the two questions the page left open have their own rows: the era monitor capture is R-15 (experiment written there) and the ship charge is R-16 (:4798).

### R-15 - Era gating — 1918 and 1942 do not run short

- **status**: OPEN: needs DOSBox
- **method**: DOSBOX
- **evidence**: FUN_15f4_0664 :4699-4701 rewrites each side's 0x1446 reserve to 0x2710 (10000) at the top of every round while `*(uint *)0x19e < 2`; FUN_3711_031a :30843-30845 reads 0x19e (clamped at 4) and :30855 takes the text-only branch when it is < 2, so the monitor draws no In/Out columns; no other routine gates oil on the era
- **ruling**: The code reading is complete and cited; what is owed is the live picture, and this is the exact experiment. DOSBox 0.74-3, scenario 1918 (era index 0, `DS:0x19e == 0`), side Blue, speed 1, difficulty default. (1) At the round pass: `bp 15f4:0664`, then at each hit `d ds:1446` (two words, the two sides' reserves) - expect BOTH words 0x2710 at the top of every round before any charge; count 2 of 2 per round over 10 rounds = 20/20. (2) `bp 3711:031a` on the monitor redraw: expect the branch at :30855 taken (local_4 < 2) and the frame carrying no In/Out columns; count 10 redraws, expected 10/10. (3) Repeat at 1942 (`DS:0x19e == 1`): same 20/20 and 10/10. (4) Control at 1986 (`0x19e >= 2`): the same two breakpoints must show the reserve NOT pinned to 0x2710 after the first charge and the monitor taking the column branch at :30862; expected 0/20 pinned and 0/10 text-only. If an era<2 run shows a reserve below 0x2710 at a round top, the pin is not the whole story and this row re-opens.

### R-16 - Ships

- **status**: SETTLED (VERIFIED)
- **method**: DISASSEMBLY
- **evidence**: FUN_15f4_0d7e :4997-5015 is the charge: it adds the amount to 0x1452 Out unconditionally (:4998-4999) and, while `*(int *)0x1478 == 0`, debits 0x1446 and books 0x144e (:5000-5013); FUN_15f4_0664 :4797-4801 charges the 5 base for every moved piece whose meter is under 0x50, and :4788/:4802-4803 add the per-kind allowance only while kind<5, so kinds 5/6 pay the 5 and nothing more
- **ruling**: The manual's "ships use none" loses to the bytes and to the measurement. Every moved piece with a meter under 0x50 enters :4797 and pays `FUN_15f4_0d7e(5, side)` at :4798; that routine adds 5 to the side's 0x1452 Out (:4999) and, in a normal era, debits the 0x1446 reserve (:5010) and books the 0x144e paid column (:5012). The per-kind allowance looked up in 0x19a6 at :4788 is charged only while `uVar5 < 5` (:4802), so kinds 5/6 skip it; a sea kind under 7 on terrain 1 re-reads 0x19a2 at :4810, which is the meter refill added back at :4814, not a second charge. RE-E5 measured the same +5 on a live submarine leg in 1986 Blue (Out 1812 -> 1817, reserve delta cut by exactly 5). The port's `orderedPieceCost` has no ship entry and lands on the same 5 fallback, and `resources.fuel.shipKinds: []` is empty on purpose - it was the free-ship exemption list, so empty is the no-exemption state.

The five rows this card rules are the five lowest ids that were still OPEN after R-10:
R-11, R-13, R-14, R-15 and R-16 in the sweep's own numbering. R-12 sits between them
because the sweep had already marked the attrition page SETTLED (label RETIRED) before this
card opened; it is carried unchanged so no id moves, and re-ruling it would have been a
rewrite of a closed row. Three of the five close on the bytes (R-11, R-13, R-16), R-14's
label is RETIRED because its only hit is the ECONOMY.md preamble sentence, and R-15 is the
one row that needs a runtime picture - the era<2 monitor capture - with its exact experiment,
breakpoints, counts and expected numbers written above. web/test/nodes/pb733_ledger_rows.mjs
grades the six rulings, checks every cite against decompiled.c when that file is present,
keeps the two out-of-bank hits named and counted, and reds if a row reopens.
## The fourth bank, ruled (PB-739) - R-17..R-21

### R-17 - PB-661 - the charge is per ORDER, not per cell

- **status**: SETTLED (VERIFIED) (1 open hit)
- **method**: DISASSEMBLY
- **evidence**: FUN_15f4_0002 :4517-4529 takes one land step per pass while the piece's OWN 0x6FE meter covers the terrain price (`uVar10 <= *(int *)(slot * 2 + 0x6fe)`, then subtract); FUN_15f4_0d7e :5000-5013 debits that same meter and halts it at the floor -25; FUN_15f4_0664 :4797-4801 charges the 5 base to a piece whose own meter is under 0x50 - there is no side-level meter anywhere in the three bodies
- **ruling**: The charge and the meter are the same object, and that object belongs to the piece. FUN_15f4_0002's land step is gated on the piece's own slot word (`slot * 2 + 0x6fe`), subtracting the country's step cost only when it covers it (:4517-4529); FUN_15f4_0d7e is the single debit routine and it books the amount against that meter, halting at -0x19 = -25 (:5000-5013); FUN_15f4_0664 charges the 5 base for every moved piece whose own meter is under 0x50 (:4797-4801). So `movementBlocked`'s side-level stop is a PORT approximation with no exe counterpart, and the row is an RE answer plus a port task: the answer is VERIFIED here, the port change is PB-670's, and no DOSBox arm is owed for it.

### R-18 - Live 1918/1942 monitor capture (DOSBox) - the era gating's only live item

- **status**: SETTLED (label RETIRED) (1 open hit)
- **method**: DOSBOX
- **evidence**: the code reading is R-15's and it is complete: FUN_15f4_0664 :4699-4701 pins each side's 0x1446 reserve while `*(uint *)0x19e < 2`, and FUN_3711_031a :30843-30845 / :30855 takes the text-only branch for those eras; nothing new is read here
- **ruling**: This row is R-15's owed experiment under a second id - it was minted from the ECONOMY.md sentence that names the monitor capture, not from a second question. RETIRED as a row; the experiment stays written at R-15 with its breakpoints (bp 15f4:0664 and bp 3711:031a), its counts (20/20 pinned, 10/10 text-only, then the same at 1942) and its 1986 control (0/20, 0/10). A second copy of an experiment is how two rows drift apart; one row, one set of counts.

### R-19 - ERA PHASE B - spec

- **status**: SETTLED (label RETIRED) (2 open hits)
- **method**: DISASSEMBLY
- **evidence**: the paragraph is an umbrella and every fragment it names is ruled in its own row: ship neutrality at FUN_15f4_0664 :4797-4801 (R-16), subtype semantics at FUN_107e_0fa4 :1385 (R-20), and the LATE/OIL roster change at the opening question R-27 carries
- **ruling**: The hit is a spec sentence listing what the phase still had open, not a claim about the original. RETIRED with its fragments re-homed: the ship charge is R-16's `:4797-4801`, the subtype byte is R-20's `:1385`, and the roster change is the ERA_SETUP opening question (R-27). Ruling the umbrella as VERIFIED would claim one cite for three questions; keeping it OPEN would keep a row nobody can close.

### R-20 - 4. FINDING - subtype 1 vs 2 (ERA PHASE B / ERA_SETUP)

- **status**: SETTLED (VERIFIED) (2 open hits)
- **method**: DISASSEMBLY
- **evidence**: the site byte at +0x1102 is compared against a small constant exactly ONCE in the export: FUN_107e_0fa4 :1385 tests `< 3`, so subtypes 1 and 2 take the SAME branch; `grep -c '0x1102) == 1'` = 0, `'== 2'` = 0, `'== 3'` = 0. Every other read masks 0xc0 (owner, e.g. :853, :917, :972, :1030) or indexes the class table with the low bits at :1691
- **ruling**: The distinction R-19/R-20 kept open does not exist in this image, and that is a finding rather than a gap. 172 reads of +0x1102, and not one of them asks the byte whether it is a 1 or a 2: the only small-constant comparison is `*(byte *)(param_1 + 0x1102) < 3` at :1385, inside FUN_107e_0fa4's threat loop, which sends 1 and 2 down the same path; every other reader takes the owner bits (`& 0xc0`) or feeds the low bits to the DS:0x108 class table at :1691. So subtype 1 and subtype 2 are one thing to the original - the split the spec hoped to find is not there. If a later reader wants the split it needs a new question, not this row. PB-815 corrects the sentence above: the `< 3` at :1385 is a compare on the zero-extended WHOLE site byte (asm 107e:1391-1397 and 13aa), and the same condition has already forced `(byte & 0xc0) == 0xe942`, so no site byte can be under 3 at that point - subtypes 1 and 2 do not take that branch, it is unreachable in every state. The two subtypes still cannot be told apart in this image; they now cannot be told apart by a branch nobody reaches either.

### R-21 - The ruling - R6 (FINAL, 2026-11-11): the seats open unheld

- **status**: SETTLED (label RETIRED) (1 open hit)
- **method**: DISASSEMBLY
- **evidence**: no exe byte is asked by this row: it records a ruling (room 2949) and the port path that implements it - board.mjs nulls `site.owner` for a capital, so both seats open unheld
- **ruling**: A row cannot be VERIFIED against a byte it never asks about. The ruling is FINAL (room 2949, superseding 2934), it shipped at 35cf147 in place of the held pair (db30368/22d0fbb, both still ancestors of web), and the byte that would settle held-vs-unheld is B-3's. RETIRED as a ledger row: the decision is on record where decisions live, and this table keeps the questions. The same page mints one more hit - 'UNVERIFIED and it is B-3's job' - which the sweep numbered R-22; it carries this ruling and is left in place so no id moves.

The five rows this card rules are the five lowest ids that were still OPEN after R-16.
Three of them ask the original nothing: R-18 is R-15's owed DOSBox leg under a second id,
R-19 is the ERA PHASE B umbrella whose three fragments have their own rows, and R-21 records
the PM's unheld-seat ruling, which is a decision and not a byte. R-17 closes on the per-piece
meter R-02 and R-16 already cite, and leaves a PORT gap (PB-670) rather than an RE question.
R-20 closes on a NEGATIVE: 172 reads of the subtype byte and not one asks whether it is 1 or
2 - the only small-constant test is `< 3` at FUN_107e_0fa4 :1385, so the split the spec
hoped for is not in this image. No DOSBox arm is owed for any of the five.
web/test/nodes/pb739_ledger_rows.mjs grades the five rulings, checks every cite against
decompiled.c when that file is present, and reds if a row reopens.

