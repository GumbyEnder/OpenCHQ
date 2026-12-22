#!/usr/bin/env python3
"""PB-719: build docs/re/UNVERIFIED_LEDGER.md from the tree's own UNVERIFIED / PORT DECISION hits.

    python3 tools/pb719-ledger.py [--root PATH]

Scope: docs/re/**/*.md, web/server/**, web/test/**, scanning for `UNVERIFIED` and `PORT DECISION`.

Shape:
  * the five rules PB-719 names are hand-written rows (R-01..R-05) and are matched first;
  * every other hit is grouped by its rule family - the nearest preceding markdown heading, or the
    enclosing `FUN_`/`export function` for code - and becomes one row;
  * the hit map lists every hit with the row that owns it, so AC(1) holds by construction.

The script refuses to write while any hit is unassigned. No code change.
"""
import argparse
import pathlib
import re
import sys
from collections import OrderedDict

# The five PB-719 names, matched first.
# (id, rule, manual, evidence, port value, last card, method, ruling, detail)
# PB-728: every one of the five carries a RULING now - either the Ghidra function + line span that
# settles it, or the exact DOSBox experiment that would. `detail` is printed verbatim in the
# PB-728 section so the next reader never re-derives the row.
FIVE = [
    ("R-01", "Interception radius: a mission is intercepted inside ten spaces", "p.25 (l.777)",
     "FUN_1ac5_0dbe :8731-8733 seeds local_e = 0x65 (101); FUN_1ac5_1206 :8863-8905 walks all 0x1e=30 air slots and keeps the least squared distance, accepting while dist^2 < 101; 101 does not count",
     "air.intercept.rangeStart = 101 (dist^2 < 101) - NOT the 25 the card says", "PB-468 / PB-540", "DISASSEMBLY",
     "VERIFIED",
     "Two functions, not one: the 101 is pushed in FUN_1ac5_0dbe (:8732 `local_e = 0x65`) and the scan is FUN_1ac5_1206 (:8882-8886 `local_8 < local_4` keeps the least, :8903 `local_a < 0x1e` bounds the 30 slots). The doubling of an unready candidate is gated by `0x19 < 101` (:8875), so at this seed it applies. The earlier cite folded both into one span."),
    ("R-02", "Tank pace: at most twice infantry per round", "p.9",
     "FUN_15f4_0002 :4517-4529 takes one land step per pass while the 0x6FE meter covers the terrain price (`uVar10 <= *(int*)(slot*2+0x6fe)`, then subtract); passes per round are speed-dependent (11.75 s/pass at speed 1)",
     "move.cellsPerRound.tank = 2 is a stand-in; the meter (one land step per pass) is the rule", "PB-610 / PB-670", "DISASSEMBLY + DOSBOX",
     "DOSBOX",
     "The pass is VERIFIED (one step per pass, gated by 0x6FE; FUN_15f4_0002 :4517-4529). What is NOT read from the bytes is the pass-to-ROUND rate, which is the DOSBox cadence leg D-017 owns: 1986, Blue, speed 1, one tank on plains at 100 points ordered two cells away; DOSBox debugger `bp 15f4:4526` counting hits per round (the game's round clock is the war-room pass loop), expected one hit per pass and 0x6fe debited once per pass by the plains price; then repeat at speed 4 and at 1942. The answer is passes/round = round_seconds / pass_seconds, and 11.75 s/pass at speed 1 is the number to confirm or replace."),
    ("R-03", "Combat movement-loss size (what a shot takes off 0x6FE)", "p.22",
     "FUN_194c_000e :7096-7102 attacker (raw 0x18f0 byte, `uVar5 == 2` halves it, no floor, only when kind < 5); :7197-7202 target (`*0x6fe - param_3`, floored at -0x19 = -25, stored only when kind < 5)",
     "combat.exchangeMoveLoss enabled/halveForTank/floorPoints 25; points converted to cells at allowance>>1, capped rate-1; the overrun path bills both stores (PB-725)", "PB-613 / PB-725", "DISASSEMBLY",
     "VERIFIED",
     "Both stores read on decompiled.c (md5 547f99f9): attacker `uVar7 = uVar8; if (uVar5 == 2) uVar7 = bVar3 >> 1; *piVar1 -= uVar7` at :7096-7102; target `local_4 = *0x6fe - param_3; if (local_4 < -0x19) local_4 = -0x19; if (kind < 5)` at :7197-7202. The overrun path that PB-718 flagged is wired and pinned by web/test/nodes/pb725_overrun_bill.mjs (13/26, next pass 80 -> 67). The LAST open item was the pacing sentence in COMBAT.md S2.5; PB-728 retires it."),
    ("R-04", "Sighting-memory timings (how long a seen enemy stays drawn)", "p.19-21",
     "FUN_194c_061c :7307-7321 is the `+1 & 7` tick body, reached from FUN_194c_1636 :8054 (once per pass, after the writer) and FUN_15f4_0664 :4697 (once per round); FUN_194c_0832 :7500-7502 writes 1 (or 6 for a submarine); FUN_194c_0486 :7268 zeroes it on death",
     "view.tickSightMemory: six tick steps for a surface unit, one for a submarine, per seat, snapshot coords - ported by PB-734", "PB-481 / PB-593", "DISASSEMBLY",
     "VERIFIED",
     "The timing is a 3-bit modulo-8 counter: write 1 (6 for a sub) at :7500-7502, the same-pass tick at FUN_194c_1636 :8054 ages it to 2 (7 for a sub) in the pass that painted the piece, and FUN_15f4_0664 :4697 ticks it again once per round. Read as a rule: a surface unit is drawn for six tick steps (values 2..7) and hidden on the 7th, a submarine for one (value 7) and gone on the next; a re-sighting re-seeds and never increments. The `0x1478` gate (:7323-7325) clears the low bits instead of aging them, and death zeroes the byte (:7268). PB-734 ported this (view.tickSightMemory, per seat, snapshot coords) and RETIRED this row's earlier 'seven passes' reading, which counted the seed as a drawn value and missed the same-pass tick. The round count stays UNVERIFIED until R-02's DOSBox cadence leg fixes passes per round."),
    ("R-05", "Plane-transfer unready duration", "p.25",
     "FUN_1ac5_09c4 :8567 calls FUN_1c0d_0cb4(uVar4, 8); FUN_1c0d_0cb4 :9555-9561 ADDS 8 to the low nibble of 0x13a0 and clamps at 0xF (it does not overwrite)",
     "air.transferRounds = 8", "PB-526 / PB-620 / PB-722", "DISASSEMBLY",
     "VERIFIED",
     "The push is 8 at the transfer branch (:8567, inside the `0x1478 == 0 && 0x1364 != 0` gate) and the setter stacks: `local_4 = (0x13a0 & 0xf) + param_2; if (0xf < local_4) local_4 = 0xf` (:9555-9559). So a plane already unready keeps the longer wait instead of having it shortened, which is the rule the port's config value has to mean. The 'CHQ_unpacked.EXE file 0xED39' byte in the earlier row is the same call site in the image; the decompiled line is the citation to use."),
]

FIVE_MATCH = [
    ("R-01", r"intercept|rangeStart|ten spaces|dist\^2 < 101"),
    ("R-05", r"transferRounds|air transfer|plane\.transfer|0xed39|1ac5_09c4"),
    ("R-03", r"exchangeMoveLoss|move-point bill|moveLoss|moveDebt|7096-7102|7197-7202|per-shot effect on PACING|movement ability is lost"),
    ("R-02", r"cellsPerRound|tank pace|one step per pass|4589|one cell per pass|11\.75|passes? per round"),
    ("R-04", r"sighting.memory|seenMemory|fog memory|0xc46 & 7"),
]

# PB-731: the next five rows (R-06..R-10), hand-written so their rulings survive regeneration.
# Same tuple shape as FIVE: (id, rule, manual, evidence, port value, last card, method, ruling, detail).
# ruling VERIFIED -> SETTLED (VERIFIED); ruling RETIRED -> SETTLED (label RETIRED), i.e. the sweep
# minted the row from a sentence that is not a claim.
NEXT_FIVE = [
    ("R-06", "AI.md — the original's site defence, read from the disassembly (T-015 Part B)",
     "manual not cited",
     "FUN_107e_0bd6 :1126-1268 (site loop :1173-1204, one shared action counter, budget 3); FUN_107e_1612 :1607-1657 (buy a defender at the lowest-score site, :1620-1652); FUN_107e_1750 :1661-1778 (nearest idle combat unit onto the site cell, :1695-1773)",
     "bot.mjs siteThreat / threatenedSites / defendSites / botBuy follow those three routines (AI.md s6)",
     "PB-719 / PB-731", "DISASSEMBLY",
     "RETIRED",
     "The row's own hit is AI.md:10, the document's definition sentence, not a claim — the sweep minted a row from a preamble. The substance it names is settled: the pass walks the sites and spends at most three actions (:1173-1204), the buy happens once per pass at the threatened site (:1620-1652), and the dispatch sends the nearest idle combat unit between three and fifty cells onto the site's own cell (:1695-1773). Label RETIRED; no value is owed. PB-815 adds the loop's own write: 1186/1191 store `*(undefined1 *)(local_e + 0xeb78) = 2` after the `for (local_e = 0; local_e < 0x54; ...)` scan has left local_e at 0x54 - one record past the 84-site table, where the acting site is local_6. Either the array is padded or Ghidra shadowed the variable; one DOSBox read of 0bd6's loop decides it, and no port rule reads that byte either way."),
    ("R-07", "2. What counts as a threat (whose circle the 25 cells belong to)",
     "manual not cited",
     "FUN_107e_0fa4 :1304-1602: radius 20 at :1353, 15 at :1356, 25 at :1359 for the single site in 0xe47e, written at :1147 from 0x146a/0x146c; the seat table FUN_20b1_01b6 :13169 stores 17 (Paris) and 11 (Berlin)",
     "pb645_threat_seat grades the capital's 25; the port's radii live in config bot.*",
     "PB-645 / PB-731", "DISASSEMBLY",
     "VERIFIED",
     "The circle belongs to the acting seat's own home site, not to the player's seat and not to the view's centre: 0xe47e is one byte written once per AI turn (:1147) from the seat table (:13169), and the score routine reads it only in the 0x19 = 25 arm (:1359). The UI's selected_site is a different variable that holds the same slot between turns only by accident. PB-815 reads the score's -1 arm (1384-1394) on the bytes, and its FIRST limb is dead: 13aa compares the zero-extended WHOLE 0x1102 byte with 3, while 13a1 has already required `(byte & 0xc0) == 0xe942`, and 0xe942 = 0xc350 ^ 0xc0 with 0xc350 = side*0x40 + 0x40 (:10428, :10873), so the byte is >= 0x40 there and `byte < 3` cannot hold (even a neutral site carries 0x18 from the loader, 20b1:0c13). The SECOND limb (1386-1387) is therefore the only reachable path to `local_1c = -1`: `0xcb46 < 0x55` is the region byte (0..0x53), `local_6` counts enemy records inside twice the radius (:1481-1482) and `0xe8de` is the own strength within ten cells (:1488-1495). Not ported; what the -1 buys over the negative sum the same leaf already carries is the open question this row now holds."),
    ("R-08", "5. What the unit does on arrival (what a site cell adds beyond the entrench flag)",
     "manual not cited",
     "damage: FUN_194c_000e :7030-7137 reads kind, terrain 0x836, matrix 0x18f0, side 0x7ce and strength 0x89e, and no site array; upkeep: FUN_1c0d_0656 :9291-9296 adds 0xa strength (cap 100, :9303-9305) only on a footprint site (0xc478) owned by the piece's side",
     "no port change: the port's damage row is terrain-only and repair is the readiness pass",
     "PB-731", "DISASSEMBLY",
     "VERIFIED",
     "Two effects, both read. (a) The damage exchange has NO site term: FUN_194c_000e never indexes 0x1102 or 0x10ae, so a defender on a site fights with its terrain row and its kind. (b) The upkeep pass heals 10 strength (cap 100) only on a site owned by the piece's own side — 0xc478 is the site under the piece (FUN_188b_00a4, MOV [0xc478],AX at 188b:00c8, centre plus eight ring cells, COMBAT.md s5) — and a kind-1 piece entrenches to kind 3 first (:9287-9289)."),
    ("R-09", "7. The money and price inputs (0x148e, 0x2e16): the four open sub-reads",
     "manual not cited",
     "0x148e width: store :11269-11270, read :1621, and 0x1478 written as undefined2 (:11271) then read as uint (:11276) — int is 2 bytes on this load; FUN_2dfc_1874 :25926-25987; 0x1a01 class table (COMBAT.md s6); DS:0x108 = 00 04 04 02 03 01 at :1691/:1707",
     "none of the four is ported; the reason is now 'decoded, not wired', not 'unread'",
     "PB-731", "DISASSEMBLY",
     "VERIFIED",
     "(1) No 32-bit read exists: Ghidra's int is two bytes on a 16-bit load, proved inside one function by 0x1478 written as *(undefined2 *) at :11271 and read as *(uint *) at :11276, with a side*2 stride at :1621. (2) FUN_2dfc_1874 is the readiness-countdown distributor (:25960-25987): it sums 0x10ae over friendly sites within dist^2 < 0x191, divides a price term (price*0x50)/3 by (subtype<3 sites + 1) and the site count, rounds up past the half, writes it back, and bumps the per-side cadence byte at 0x1580 clamped 0xff (:25946-25951); at era 4 it zeroes subtypes < 3 while that byte is under 6. Not a build counter and not a tally. (3) 0x1a01 is the kind->class table, so the 2 at :1721 is class 2 (tank / cargo tank), tested at :1721-1723. (4) DS:0x108 is the subtype->weight table 00 04 04 02 03 01 (file 0x329b8): capitals 4, base 2, city 3, oilfield 1, absent 0."),
    ("R-10", "9.1 Where a site's name lives (the record has no name field)",
     "manual not cited",
     "site table = four arrays 0xf5e/0x1006/0x1102/0x105a (loader FUN_20b1_1290; CBR-SET.DAT sections cbr_x/cbr_y/cbr_cn only); token (id+0x2e)<<8 at :17240 through FUN_259b_00be :18427 and FUN_259b_00f8 :18450; the 64-name table at file 0x36cb0 (DS:0x4400, ends 0x36ee9)",
     "web/server/sitenames.mjs ships the 64 names byte-pinned; ids 0x40-0x53 take the oilfield sentence",
     "PB-503 / PB-731", "DISASSEMBLY + DOSBOX",
     "VERIFIED",
     "The record has no name field: four parallel arrays, and the era file supplies cbr_x/cbr_y/cbr_cn only. The name is resolved by ID at print time — catalogue token (id+0x2e)<<8 (:17240) -> FUN_259b_00be (:18427) -> FUN_259b_00f8 (:18450) — over the 64-entry NUL table at file 0x36cb0, ids 0-63 in id order. The id-to-entry step is the measured part (tooltip captures, PB-503 / frodo 12368 s2) and is byte-pinned by pb503_sitenames.mjs. Ids 0x40-0x53 are oil fields with no name: token 0x2d, the sentence \"An oilfield in \" at file 0x36ca0, plus the country word."),
]
NEXT_MATCH = [
    ("R-06", r"site defence|T-015 Part B"),
    ("R-07", r"player's seat|view's centre|0xe47e|local_28"),
    ("R-08", r"on arrival|entrench flag|standing on a site"),
    ("R-09", r"0x148e|0x2e16|0x1a01|DS:0x108"),
    ("R-10", r"site's name|site name|0x36cb0|name table"),
]

# PB-733: the third bank (R-11..R-16). The task's five rows are the five lowest ids that are still OPEN
# after R-10 - R-11, R-13, R-14, R-15 and R-16 in the sweep's numbering - so the third bank also carries
# R-12 unchanged (the attrition page the sweep had already marked SETTLED (label RETIRED) before this
# card opened). Carrying it keeps every existing id pointing at the same rule: re-ruling it would be a
# rewrite of a closed row, and letting it fall through would have renumbered it to R-17.
# Same tuple shape as FIVE.
THIRD_FIVE = [
    ("R-11", "2.6 The kind nibble `0x906 & 0xf` — the full 0..15 map (PB-609)", "manual not cited",
     "creators: FUN_1ac5_008e :8183 stores `0x2e22[slot] OR side*0x40 + 0x40` (file 0x356d2 = 01 02 07 08 09); FUN_1ac5_12da :8955-8958 remaps through `0x2e21[0x1a01[kind]]` (00 01 02 07 08 09) on placement; transforms: FUN_16ee_0008 :5277-5284 (+4 only kind<5 onto terrain<3) and :5306-5308 (-4 only kind<7 onto terrain>2), FUN_194c_16a8 :8084-8089 and FUN_1c0d_0656 :9287-9290 (+2 only kind==1), FUN_15f4_0002 :4523-4525 (-2 only kind==3); dig-in `& 0xf0 OR 3` only kind==1 (:13268-13269, :15198-15200); clear-on-death FUN_194c_0486 :7269",
     "combat.transportDamageKindByCargo {infantry:5, tank:6}; no port path writes 10/11 because the exe cannot",
     "PB-609 / PB-733", "DISASSEMBLY", "VERIFIED",
     "Ten of the sixteen nibble values are reachable and 10/11 are not, because each writer's gate names "
     "the kinds it may touch. Creation copies a table byte: FUN_1ac5_008e :8183 stores `0x2e22[slot]` "
     "(file 0x356d2 = 01 02 07 08 09) OR the side bits, and the placement remap FUN_1ac5_12da :8956 "
     "stores `0x2e21[0x1a01[kind]]` (file 0x356d1 = 00 01 02 07 08 09), so a spawned piece can only be "
     "1/2/7/8/9. Every later write is a literal 0 (:7269 death, and the removal clears at :8636, :11840, "
     ":12947, :15377), a piece-to-piece copy (:9341), a high-bit side flip (`xor 0xc0`, :12182), or an "
     "arithmetic step gated by kind: +4 only while kind<5 (:5277-5279) - 1->5, 2->6, 3->7, 4->8 - and -4 "
     "only while kind<7 (:5306-5307) - 5->1, 6->2; +2 only while kind==1 (:8084-8086, :9287-9289) - 1->3; "
     "-2 only while kind==3 (:4523-4524) - 3->1; and the dig-in write `& 0xf0 OR 3` only while kind==1 "
     "(:13268-13269, :15198-15200). No step runs on 7/8/9 and none can carry past 9, so 10 and 11 need a "
     "new store that does not exist in this image. The 0x1a01 tail (idx 10-13 = 00) sends a stray 10-13 to "
     "class 0, i.e. through 0x2e21[0] = 0 = kind 0, the empty slot - a read of a piece that is not there, "
     "not a unit."),
    ("R-12", "5. Attrition and repair (Q6)", "manual not cited",
     "**Aircraft are exempt - VERIFIED (PB-723, room 15185); the earlier UNVERIFIED label is RETIRED by PB-676.**",
     "no open value read here (settled: the label is RETIRED; the exemption is graded by pb723_parked_aircraft)",
     "PB-676", "DISASSEMBLY", "RETIRED",
     "CARRIED, not re-ruled. The sweep generated this row from COMBAT.md's attrition paragraph and its own "
     "line already reads RETIRED - PB-676 retired the label after PB-723 verified the exemption: "
     "FUN_1c0d_00b4 :9054-9074 reads the kind nibble once and uses it only in the `bVar1 < 7` gates, with "
     "no aircraft arm that could charge a plane. PB-733 lists it here only so the bank's ids stay contiguous "
     "and every id after R-10 keeps the rule it already pointed at; nothing about this row changed."),
    ("R-13", "6.1 Scramble — the air rule that runs before the strike (manual_pages 774-777, 803)",
     "manual not cited",
     "FUN_1ac5_0afc :8602-8606 seeds the scan at 0x65 = 101 and calls the dogfight FUN_1ac5_1156 only when the best dist^2 < 9; FUN_1ac5_1206 :8875-8903 accepts while dist^2 < seed (:8886), doubles an unready candidate (:8883-8884) and walks the 0x1e air slots (:8892); FUN_1ac5_0dbe :8735-8743 repeats the same pair; FUN_1ac5_09c4 :8565-8569 ends a transfer at the unready write and never calls the scan",
     "air.mjs scrambles the plane nearestInterceptor returns, +4, cap 15, ready clear; a transfer routes to the FUN_1ac5_09c4 path first and never reaches the resolver",
     "PB-576 / PB-733", "DISASSEMBLY", "VERIFIED",
     "Both circles are on one call chain and the order is the exe's. FUN_1ac5_0afc (the air mission's "
     "arrival) writes `local_c = 0x65` at :8602 and hands it to the scan at :8603; FUN_1ac5_1206 reads the "
     "seed at :8876, doubles an unready candidate's distance at :8884, keeps the least while "
     "`local_8 < local_4` (:8886) over the 0x1e air slots (:8892), writes the best distance back (:8894) "
     "and returns the slot (:8903). Only then does the caller test `local_c < 9` (:8605) and call the "
     "dogfight (:8606). So the ten-cell circle is the INTERCEPT attempt and the three-cell circle is the "
     "DOGFIGHT gate on that same candidate's distance: they fire in that order, the second only when the "
     "first found a candidate inside three cells. FUN_1ac5_0dbe repeats the identical pair (:8735-8743). A "
     "transfer cannot reach either one: FUN_1ac5_09c4 is the transfer resolver and its last action is "
     "`FUN_1c0d_0cb4(uVar4,8)` at :8567 before returning (:8569); the only callers of FUN_1ac5_1206 are "
     ":8603, :8736, :2163 and :9855, none of them on the transfer path. No DOSBox arm is owed."),
    ("R-14", "ECONOMY.md — money, oil and the per-round budget (T-033)", "manual not cited",
     "docs/re/ECONOMY.md:6 - the page's standing rule (\"Anything the code does not settle is marked rather than filled in\") is a policy sentence, not a claim about the exe; the substance it introduces is ruled at FUN_15f4_0664 :4699-4701 (reserve), :4704-4710 (In) and :4723 (Out)",
     "no open value read here; the money/oil slots are ported and pinned by t033_oil.mjs",
     "PB-733", "DISASSEMBLY", "RETIRED",
     "The hit is the page preamble, so the sweep minted a row from a sentence that states how the page "
     "will be written, not from a question about the original. Nothing is owed: label RETIRED. The three "
     "slots the preamble introduces are already settled and cited - the reserve rewrite "
     "`*(undefined2 *)(local_1c*2 + 0x1446) = 10000` while `*(uint *)0x19e < 2` at :4699-4701, In at "
     ":4704-4710, Out at :4723 - and the two questions the page left open have their own rows: the era "
     "monitor capture is R-15 (experiment written there) and the ship charge is R-16 (:4798)."),
    ("R-15", "Era gating — 1918 and 1942 do not run short", "manual not cited",
     "FUN_15f4_0664 :4699-4701 rewrites each side's 0x1446 reserve to 0x2710 (10000) at the top of every round while `*(uint *)0x19e < 2`; FUN_3711_031a :30843-30845 reads 0x19e (clamped at 4) and :30855 takes the text-only branch when it is < 2, so the monitor draws no In/Out columns; no other routine gates oil on the era",
     "oilUsesReserve(era) false for era < 2; the reserve cap makes the 5-per-order charge unable to shorten a round in 1918/1942",
     "PB-661 / PB-733", "DOSBOX", "DOSBOX",
     "The code reading is complete and cited; what is owed is the live picture, and this is the exact "
     "experiment. DOSBox 0.74-3, scenario 1918 (era index 0, `DS:0x19e == 0`), side Blue, speed 1, "
     "difficulty default. (1) At the round pass: `bp 15f4:0664`, then at each hit `d ds:1446` (two words, "
     "the two sides' reserves) - expect BOTH words 0x2710 at the top of every round before any charge; "
     "count 2 of 2 per round over 10 rounds = 20/20. (2) `bp 3711:031a` on the monitor redraw: expect the "
     "branch at :30855 taken (local_4 < 2) and the frame carrying no In/Out columns; count 10 redraws, "
     "expected 10/10. (3) Repeat at 1942 (`DS:0x19e == 1`): same 20/20 and 10/10. (4) Control at 1986 "
     "(`0x19e >= 2`): the same two breakpoints must show the reserve NOT pinned to 0x2710 after the first "
     "charge and the monitor taking the column branch at :30862; expected 0/20 pinned and 0/10 text-only. "
     "If an era<2 run shows a reserve below 0x2710 at a round top, the pin is not the whole story and this "
     "row re-opens."),
    ("R-16", "Ships", "manual not cited",
     "FUN_15f4_0d7e :4997-5015 is the charge: it adds the amount to 0x1452 Out unconditionally (:4998-4999) and, while `*(int *)0x1478 == 0`, debits 0x1446 and books 0x144e (:5000-5013); FUN_15f4_0664 :4797-4801 charges the 5 base for every moved piece whose meter is under 0x50, and :4788/:4802-4803 add the per-kind allowance only while kind<5, so kinds 5/6 pay the 5 and nothing more",
     "orderedPieceCost falls through to moveCostPerCell = 5 for ships; resources.fuel.shipKinds = [] is the no-exemption state; t033_oil.mjs and pb661_order_bill.mjs pin it",
     "PB-661 / PB-733", "DISASSEMBLY", "VERIFIED",
     "The manual's \"ships use none\" loses to the bytes and to the measurement. Every moved piece with a "
     "meter under 0x50 enters :4797 and pays `FUN_15f4_0d7e(5, side)` at :4798; that routine adds 5 to the "
     "side's 0x1452 Out (:4999) and, in a normal era, debits the 0x1446 reserve (:5010) and books the "
     "0x144e paid column (:5012). The per-kind allowance looked up in 0x19a6 at :4788 is charged only while "
     "`uVar5 < 5` (:4802), so kinds 5/6 skip it; a sea kind under 7 on terrain 1 re-reads 0x19a2 at :4810, "
     "which is the meter refill added back at :4814, not a second charge. RE-E5 measured the same +5 on a "
     "live submarine leg in 1986 Blue (Out 1812 -> 1817, reserve delta cut by exactly 5). The port's "
     "`orderedPieceCost` has no ship entry and lands on the same 5 fallback, and `resources.fuel.shipKinds: []` "
     "is empty on purpose - it was the free-ship exemption list, so empty is the no-exemption state."),
]
THIRD_MATCH = [
    ("R-11", r"ever stores 10/11|Nothing in the dump writes them|0x2e22 holds only"),
    ("R-12", r"Aircraft are exempt"),
    ("R-13", r"Two circles, one reading|DOSBox arm runs|Two circles, one call chain"),
    ("R-14", r"rather than filled in\.\s*$"),
    ("R-15", r"DOSBox confirmation of the two-era behaviour|Live monitor capture for those two eras"),
    ("R-16", r"RE-E5 MEASURED|The live side was measured"),
]

# PB-739: the fourth bank (R-17..R-21) - the five lowest ids that were still OPEN after R-16. Three of
# them are doc fragments the sweep minted from sentences that ask no question about the original (R-18's
# is literally R-15's owed DOSBox leg, R-19 is an umbrella, R-21 records a PM ruling), one closes on a
# NEGATIVE read (R-20: no site in this image distinguishes subtype 1 from 2), and one (R-17) closes on
# the per-piece meter that R-02 and R-16 already cite, leaving a PORT gap rather than an RE question.
# Same tuple shape as FIVE.
FOURTH_FIVE = [
    ("R-17", "PB-661 - the charge is per ORDER, not per cell", "manual not cited",
     "FUN_15f4_0002 :4517-4529 takes one land step per pass while the piece's OWN 0x6FE meter covers the terrain price (`uVar10 <= *(int *)(slot * 2 + 0x6fe)`, then subtract); FUN_15f4_0d7e :5000-5013 debits that same meter and halts it at the floor -25; FUN_15f4_0664 :4797-4801 charges the 5 base to a piece whose own meter is under 0x50 - there is no side-level meter anywhere in the three bodies",
     "movementBlocked stops a WHOLE SIDE on one dry meter; that is the port's approximation, not the exe's rule, and PB-670's per-piece meters retire it",
     "PB-661 / PB-670 / PB-739", "DISASSEMBLY", "VERIFIED",
     "The charge and the meter are the same object, and that object belongs to the piece. FUN_15f4_0002's "
     "land step is gated on the piece's own slot word (`slot * 2 + 0x6fe`), subtracting the country's step "
     "cost only when it covers it (:4517-4529); FUN_15f4_0d7e is the single debit routine and it books the "
     "amount against that meter, halting at -0x19 = -25 (:5000-5013); FUN_15f4_0664 charges the 5 base for "
     "every moved piece whose own meter is under 0x50 (:4797-4801). So `movementBlocked`'s side-level stop is a PORT "
     "approximation with no exe counterpart, and the row is an RE answer plus a port task: the answer is "
     "VERIFIED here, the port change is PB-670's, and no DOSBox arm is owed for it."),
    ("R-18", "Live 1918/1942 monitor capture (DOSBox) - the era gating's only live item", "manual not cited",
     "the code reading is R-15's and it is complete: FUN_15f4_0664 :4699-4701 pins each side's 0x1446 reserve while `*(uint *)0x19e < 2`, and FUN_3711_031a :30843-30845 / :30855 takes the text-only branch for those eras; nothing new is read here",
     "oilUsesReserve(era) false for era < 2; the reserve cap makes the 5-per-order charge unable to shorten an 1918/1942 round",
     "PB-661 / PB-739", "DOSBOX", "RETIRED",
     "This row is R-15's owed experiment under a second id - it was minted from the ECONOMY.md sentence "
     "that names the monitor capture, not from a second question. RETIRED as a row; the experiment stays "
     "written at R-15 with its breakpoints (bp 15f4:0664 and bp 3711:031a), its counts (20/20 pinned, "
     "10/10 text-only, then the same at 1942) and its 1986 control (0/20, 0/10). A second copy of an "
     "experiment is how two rows drift apart; one row, one set of counts."),
    ("R-19", "ERA PHASE B - spec", "manual not cited",
     "the paragraph is an umbrella and every fragment it names is ruled in its own row: ship neutrality at FUN_15f4_0664 :4797-4801 (R-16), subtype semantics at FUN_107e_0fa4 :1385 (R-20), and the LATE/OIL roster change at the opening question R-27 carries",
     "no port value reads this row",
     "PB-739", "DISASSEMBLY", "RETIRED",
     "The hit is a spec sentence listing what the phase still had open, not a claim about the original. "
     "RETIRED with its fragments re-homed: the ship charge is R-16's `:4797-4801`, the subtype byte is "
     "R-20's `:1385`, and the roster change is the ERA_SETUP opening question (R-27). Ruling the umbrella "
     "as VERIFIED would claim one cite for three questions; keeping it OPEN would keep a row nobody can "
     "close."),
    ("R-20", "4. FINDING - subtype 1 vs 2 (ERA PHASE B / ERA_SETUP)", "manual not cited",
     "the site byte at +0x1102 is compared against a small constant exactly ONCE in the export: FUN_107e_0fa4 :1385 tests `< 3`, so subtypes 1 and 2 take the SAME branch; `grep -c '0x1102) == 1'` = 0, `'== 2'` = 0, `'== 3'` = 0. Every other read masks 0xc0 (owner, e.g. :853, :917, :972, :1030) or indexes the class table with the low bits at :1691",
     "no port path distinguishes 1 from 2 either: the era rows carry the byte as data and the readiness rules read the SITE KIND, not the subtype",
     "PB-739 / PB-733", "DISASSEMBLY", "VERIFIED",
     "The distinction R-19/R-20 kept open does not exist in this image, and that is a finding rather than "
     "a gap. 172 reads of +0x1102, and not one of them asks the byte whether it is a 1 or a 2: the only "
     "small-constant comparison is `*(byte *)(param_1 + 0x1102) < 3` at :1385, inside FUN_107e_0fa4's "
     "threat loop, which sends 1 and 2 down the same path; every other reader takes the owner bits "
     "(`& 0xc0`) or feeds the low bits to the DS:0x108 class table at :1691. So subtype 1 and subtype 2 "
     "are one thing to the original - the split the spec hoped to find is not there. If a later reader "
     "wants the split it needs a new question, not this row. PB-815 corrects the sentence above: the "
     "`< 3` at :1385 is a compare on the zero-extended WHOLE site byte (asm 107e:1391-1397 and 13aa), and "
     "the same condition has already forced `(byte & 0xc0) == 0xe942`, so no site byte can be under 3 at "
     "that point - subtypes 1 and 2 do not take that branch, it is unreachable in every state. The two "
     "subtypes still cannot be told apart in this image; they now cannot be told apart by a branch nobody "
     "reaches either."),
    ("R-21", "The ruling - R6 (FINAL, 2026-11-11): the seats open unheld", "manual not cited",
     "no exe byte is asked by this row: it records a ruling (room 2949) and the port path that implements it - board.mjs nulls `site.owner` for a capital, so both seats open unheld",
     "the unheld opening is a deliberate interim deviation until B-3 names the byte the original's win check reads",
     "PB-739", "DISASSEMBLY", "RETIRED",
     "A row cannot be VERIFIED against a byte it never asks about. The ruling is FINAL (room 2949, "
     "superseding 2934), it shipped at 35cf147 in place of the held pair (db30368/22d0fbb, both still "
     "ancestors of web), and the byte that would settle held-vs-unheld is B-3's. RETIRED as a ledger row: "
     "the decision is on record where decisions live, and this table keeps the questions. The same "
     "page mints one more hit - 'UNVERIFIED and it is B-3's job' - which the sweep numbered R-22; it "
     "carries this ruling and is left in place so no id moves."),
]
FOURTH_MATCH = [
    ("R-17", r"movementBlocked stops a whole side|Still an APPROXIMATION, UNVERIFIED against the original"),
    ("R-18", r"Live monitor capture for those two eras|DOSBox confirmation of the two-era behaviour|Live 1918/1942 monitor capture"),
    ("R-19", r"UNVERIFIED; the four ship neutral"),
    ("R-20", r"Subtype 1 vs 2 is UNVERIFIED|as capitals\. Subtype 1 vs 2"),
    ("R-21", r"UNVERIFIED and it is B-3's job|R6 \(FINAL|deliberate interim deviation|the seats open unheld"),
]


# PB-731: two hits read like a bank row and are their own open question. They are NOT swallowed by a
# hand-written row (that would claim a settled cite for something nobody read), and they are NOT
# dropped: they fall through to the generated table and get their own OPEN row. Listed here so the
# exclusion is visible in the generator and gradeable by pb731_ledger_rows.mjs.
NOT_IN_BANK = [
    ("docs/re/START_MONEY.md", r"0x148e",
     "the ????' era's start-money VALUE (PB-265), not the width of the 0x148e field"),
    # PB-737 retired the second entry: STRUCTS now states what 0x10ae means to the interface
    # (painter frame, click router, AI build gate), so that hit is settled rather than parked.
]


def out_of_bank(hit):
    for file_pat, text_pat, _reason in NOT_IN_BANK:
        if re.search(file_pat, hit["file"]) and re.search(text_pat, hit["text"], re.I):
            return True
    return False

SCAN_DIRS = ["docs/re", "web/server", "web/test"]
HIT = re.compile(r"UNVERIFIED|PORT DECISION")
RUNBOOK = "docs/re/DOSBOX_RUNBOOK.md"
# PB-822: two digits, not exactly two. R-100 is the first row past R-99 and every pattern here that
# read `R-\d\d` stopped matching it - the pin map lost its pin (so the row was re-minted from document
# order on the next render, and one new heading sorting ahead of it moved it to R-101), and the runbook
# link census lost the entry. Measured on the R-100 cut. `\d{2,}` keeps R-01..R-99 matching as before.
RUNBOOK_ENTRY = re.compile(r"^### (R-\d{2,}) - ", re.M)
# PB-743a: the runbook is the PLAN for the open needs-DOSBox rows - it repeats every one of their
# status cells and cites the experiment each already carries. Sweeping it would mint a second copy
# of each row under a `### R-xx` heading, so the book is skipped here on purpose and the ledger
# says so. It is not a hit nobody assigned; it is the hit map's own index.
SKIP = {"docs/re/UNVERIFIED_LEDGER.md", RUNBOOK}
# PB-727: a hit whose own line says RETIRED records a label that was settled, not an open unknown.
# It stays a row (the ledger still maps the hit) but its status is SETTLED.
RETIRED = re.compile(r"RETIRED")


def heading_of(lines, index):
    """Nearest rule family above the hit: a markdown heading, a Ghidra function banner, or the
    enclosing export/function line in code."""
    for i in range(index, -1, -1):
        line = lines[i]
        if line.startswith("#"):
            return line.lstrip("#").strip()
        if re.match(r"\s*/\* ==== ", line):
            return re.sub(r"\s*/\* ==== |\s*==== \*/\s*$", "", line).strip()
        if re.match(r"\s*(export\s+)?(async\s+)?function\s+[A-Za-z_$][\w$]*", line):
            m = re.search(r"function\s+([A-Za-z_$][\w$]*)", line)
            return "function " + m.group(1)
    return "document preamble"


def scan(root):
    out = []
    for rel in SCAN_DIRS:
        base = root / rel
        if not base.exists():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in (".md", ".mjs", ".js", ".py"):
                continue
            relpath = str(path.relative_to(root))
            if relpath in SKIP:
                continue
            try:
                lines = path.read_text(errors="replace").splitlines()
            except OSError:
                continue
            for no, line in enumerate(lines, 1):
                if HIT.search(line):
                    out.append({"file": relpath, "line": no, "text": line.strip(),
                                "heading": heading_of(lines, no - 1)})
    return out


def manual_of(text):
    m = re.search(r"p\.\s?(\d+(?:-\d+)?)", text)
    return ("p." + m.group(1)) if m else "manual not cited"


def card_of(text):
    m = re.findall(r"PB-?(\d{3})", text)
    return ("PB-" + m[-1]) if m else "unrecorded"


def method_of(text):
    if re.search(r"DOSBox", text, re.I):
        return "DOSBOX"
    if re.search(r"manual|p\.\d", text, re.I):
        return "MANUAL"
    return "DISASSEMBLY"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=str(pathlib.Path(__file__).resolve().parent.parent))
    # PB-744 (d) (frodo 15318, PM 15354): render to a temp file and diff it against the checked-in
    # ledger, so a product change that moves a ledger row reds the suite instead of waiting for a
    # human to remember to regenerate. Non-zero + the named diff on a stale ledger; zero on a match.
    ap.add_argument("--check", action="store_true",
                    help="render to a temp file and diff it against docs/re/UNVERIFIED_LEDGER.md; "
                         "non-zero if the checked-in ledger is stale")
    args = ap.parse_args()
    root = pathlib.Path(args.root).resolve()
    hits = scan(root)
    if not hits:
        sys.stderr.write("PB719_LEDGER FAIL - no hits found; the scan or the tree is wrong\n")
        return 1

    five = {rid: [] for rid, *_ in FIVE}
    next_five = {rid: [] for rid, *_ in NEXT_FIVE}
    third_five = {rid: [] for rid, *_ in THIRD_FIVE}
    fourth_five = {rid: [] for rid, *_ in FOURTH_FIVE}
    groups = OrderedDict()
    for hit in hits:
        rid = None
        if out_of_bank(hit):
            groups.setdefault(hit["heading"], []).append(hit)
            continue
        for candidate, pattern in FIVE_MATCH:
            if re.search(pattern, hit["text"], re.I):
                rid = candidate
                break
        if rid:
            five[rid].append(hit)
            continue
        for candidate, pattern in NEXT_MATCH:
            if re.search(pattern, hit["text"], re.I):
                rid = candidate
                break
        if rid:
            next_five[rid].append(hit)
            continue
        for candidate, pattern in THIRD_MATCH:
            if re.search(pattern, hit["text"], re.I):
                rid = candidate
                break
        if rid:
            third_five[rid].append(hit)
            continue
        for candidate, pattern in FOURTH_MATCH:
            if re.search(pattern, hit["text"], re.I):
                rid = candidate
                break
        if rid:
            fourth_five[rid].append(hit)
            continue
        key = hit["heading"]
        groups.setdefault(key, []).append(hit)

    rows = []          # (id, rule, manual, evidence, port, card, method, status)
    assignment = {}    # (file,line) -> row id
    five_status = {}
    for rid, rule, manual, evidence, port, card, method, ruling, detail in FIVE:
        # A VERIFIED row with no open hit reads SETTLED; a row whose remaining work is a runtime
        # measurement reads OPEN with its experiment, however many hits it still carries.
        row_hits = five[rid]
        if ruling == "VERIFIED":
            status = "SETTLED (VERIFIED)"
        else:
            status = "OPEN: needs DOSBox"
        if row_hits:
            status += " (%d open hit%s)" % (len(row_hits), "" if len(row_hits) == 1 else "s")
        five_status[rid] = status
        rows.append((rid, rule, manual, evidence, port, card, method, status))
        for hit in row_hits:
            assignment[(hit["file"], hit["line"])] = rid

    n = 5
    next_status = {}
    for rid, rule, manual, evidence, port, card, method, ruling, detail in NEXT_FIVE:
        row_hits = next_five[rid]
        if ruling == "RETIRED":
            status = "SETTLED (label RETIRED)"
        elif ruling == "VERIFIED":
            status = "SETTLED (VERIFIED)"
        else:
            status = "OPEN: needs DOSBox"
        if row_hits:
            status += " (%d open hit%s)" % (len(row_hits), "" if len(row_hits) == 1 else "s")
        next_status[rid] = status
        rows.append((rid, rule, manual, evidence, port, card, method, status))
        for hit in row_hits:
            assignment[(hit["file"], hit["line"])] = rid

    fourth_status = {}
    for rid, rule, manual, evidence, port, card, method, ruling, detail in FOURTH_FIVE:
        row_hits = fourth_five[rid]
        if ruling == "RETIRED":
            status = "SETTLED (label RETIRED)"
        elif ruling == "VERIFIED":
            status = "SETTLED (VERIFIED)"
        else:
            status = "OPEN: needs DOSBox"
        if row_hits:
            status += " (%d open hit%s)" % (len(row_hits), "" if len(row_hits) == 1 else "s")
        fourth_status[rid] = status
        rows.append((rid, rule, manual, evidence, port, card, method, status))
        for hit in row_hits:
            assignment[(hit["file"], hit["line"])] = rid

    third_status = {}
    for rid, rule, manual, evidence, port, card, method, ruling, detail in THIRD_FIVE:
        row_hits = third_five[rid]
        if ruling == "RETIRED":
            status = "SETTLED (label RETIRED)"
        elif ruling == "VERIFIED":
            status = "SETTLED (VERIFIED)"
        else:
            status = "OPEN: needs DOSBox"
        if row_hits:
            status += " (%d open hit%s)" % (len(row_hits), "" if len(row_hits) == 1 else "s")
        third_status[rid] = status
        rows.append((rid, rule, manual, evidence, port, card, method, status))
        for hit in row_hits:
            assignment[(hit["file"], hit["line"])] = rid

    # The generated rows start after all four hand-written banks, so R-01..R-21 keep their ids.
    base_id = len(FIVE) + len(NEXT_FIVE) + len(THIRD_FIVE) + len(FOURTH_FIVE)

    # PB-818: a row id is a CITATION ANCHOR, not a sort key. DOSBOX_RUNBOOK.md, DOSBOX_DERIVATIONS.md
    # and the mutant batteries cite `R-xx` by hand, so a regeneration must never renumber a row that
    # already exists - inserting one new section anywhere used to shift every later id by one and
    # silently re-point ~30 citations (a302524 did exactly that: the new AI.md section minted R-22 and
    # every id >= 22 became its neighbour). Ids are therefore PINNED to the heading they were minted
    # for, with the checked-in ledger as the pin map; a heading that is not in it takes the next free
    # id at the END of the table. Removing or renaming a heading drops its own id (the diff names it)
    # and moves nothing else. Document order still decides the order in which brand-new headings are
    # minted, so several new sections in one commit stay predictable.
    pinned = {}
    card_pinned = {}  # PB-887 AC6: heading -> the card cell the checked-in ledger NAMES for it
    checked_in = root / "docs/re/UNVERIFIED_LEDGER.md"
    if checked_in.exists():
        for line in checked_in.read_text(errors="replace").splitlines():
            # PB-821: not \d\d - the map has to keep pinning past R-99. A two-digit
            # pattern silently stops reading rows the moment a mint lands on R-100, so the next
            # new section sorts against an unpinned neighbour and the two of them can swap ids.
            # PB-822: \d{2,} is the form both instruments use - this pin map and RUNBOOK_ENTRY
            # above - so one vocabulary reads R-01..R-99 and R-100 alike.
            m = re.match(r"\|\s*(R-\d{2,})\s*\|\s*(.*?)\s*\|", line)
            if not m or int(m.group(1)[2:]) <= base_id:
                continue
            pinned.setdefault(m.group(2), m.group(1))
            # PB-887 AC6: pin the CARD CELL the same way the id is pinned. card_of() below takes the
            # LAST PB-#### in the row's citation blob, so a citation that merely NAMES a PB number
            # re-cards the row: PB-884's regen added two PB-378 PORT DECISION citations to R-53 and
            # silently moved it PB-739 -> PB-378 (commit 896bb343). The checked-in ledger names each
            # row's card explicitly (cell 5 of the row); an existing row keeps that name no matter
            # what its blob grows. Only a brand-new heading - no pin - derives one from its blob.
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) >= 6 and cells[5]:
                card_pinned.setdefault(m.group(2), cells[5])

    retired_ids = set()
    assigned = []            # (id, heading, group), minted or pinned
    used_ids = set()
    pending = []             # headings with no pin, in document order
    for heading, group in groups.items():
        rid = pinned.get(heading)
        if rid and rid not in used_ids:
            used_ids.add(rid)
            assigned.append((rid, heading, group))
        else:
            pending.append((heading, group))
    n = max([base_id] + [int(r[2:]) for r in used_ids])
    for heading, group in pending:
        n += 1
        rid = "R-%02d" % n
        used_ids.add(rid)
        assigned.append((rid, heading, group))
    assigned.sort(key=lambda item: int(item[0][2:]))

    for rid, heading, group in assigned:
        first = group[0]
        blob = " ".join(h["text"] for h in group)
        files = sorted({h["file"] for h in group})
        where = files[0] if len(files) == 1 else "%d files" % len(files)
        retired = all(RETIRED.search(h["text"]) for h in group)
        if retired:
            retired_ids.add(rid)
        rows.append((rid, heading, manual_of(blob), first["text"][:220],
                     "no open value read here (%d hit%s in %s)" % (len(group), "" if len(group) == 1 else "s", where)
                     + (" (settled: the label is RETIRED)" if retired else ""),
                     card_pinned.get(heading) or card_of(blob), method_of(blob),  # PB-887 AC6: the ledger-named card cell, else derived for a new heading
                     "SETTLED (label RETIRED)" if retired else "OPEN"))
        for hit in group:
            assignment[(hit["file"], hit["line"])] = rid

    unassigned = [h for h in hits if (h["file"], h["line"]) not in assignment]
    if unassigned:
        sys.stderr.write("PB719_LEDGER FAIL - %d unassigned hit(s)\n" % len(unassigned))
        return 1

    methods = {}
    for row in rows:
        methods[row[6]] = methods.get(row[6], 0) + 1
    counts = {}
    for row in rows:
        counts[row[7].split(" ")[0]] = counts.get(row[7].split(" ")[0], 0) + 1

    lines = []
    lines.append("# UNVERIFIED ledger (PB-719)\n")
    lines.append("Every `UNVERIFIED` / `PORT DECISION` hit in `docs/re/**/*.md`, `web/server/**` and\n"
                 "`web/test/**` is either a row below or listed in the hit map against its row. Generated\n"
                 "by `tools/pb719-ledger.py`; the script refuses to write while a hit is unassigned.\n")
    lines.append("**%d hits -> %d rows.** The five rules PB-719 names are R-01..R-05.\n" % (len(hits), len(rows)))
    skipped = [h for h in hits if out_of_bank(h)]
    skipped_named = []
    for hit in skipped:
        why = ""
        for file_pat, text_pat, reason in NOT_IN_BANK:
            if re.search(file_pat, hit["file"]) and re.search(text_pat, hit["text"], re.I):
                why = reason
        skipped_named.append("`%s:%d` (%s)" % (hit["file"], hit["line"], why))
    n_skipped = len(skipped)
    lines.append("**%d hit%s %s out of bank** - each is its own open question, named and counted and\n"
                 "never swallowed into a ruled row: %s.\n"
                 % (n_skipped, "" if n_skipped == 1 else "s", "is" if n_skipped == 1 else "are",
                    "; ".join(skipped_named)))
    book = root / RUNBOOK
    runbook_ids = set(RUNBOOK_ENTRY.findall(book.read_text(errors="replace"))) if book.exists() else set()
    if runbook_ids:
        # PB-743a: a row with an entry in the runbook links to it FROM the row, and the generator
        # owns the cell so a regeneration cannot drop the link.
        lines.append("**%d rows link to `docs/re/DOSBOX_RUNBOOK.md`** (the link rides in the status cell): %s. "
                     "The runbook is not swept by this generator - it repeats these rows' status "
                     "cells, so its own text would mint a second copy of each.\n"
                     % (len(runbook_ids), ", ".join(sorted(runbook_ids, key=lambda r: int(r[2:])))))
    lines.append("| id | rule | manual | Ghidra / DS | port value | last card | method | status |")
    lines.append("|---|---|---|---|---|---|---|---|")
    for rid, rule, manual, evidence, port, card, method, status in rows:
        # PB-743a: the link rides in the STATUS cell, next to the word that owes the experiment.
        # The id cell stays bare on purpose: four ledger banks (pb728/731/733/739) parse the table
        # with `^\| (R-xx) \|`, so a link there would hide the row from them.
        status_cell = status + (" [runbook](DOSBOX_RUNBOOK.md#%s)" % rid.lower() if rid in runbook_ids else "")
        lines.append("| %s | %s | %s | %s | %s | %s | %s | %s |" %
                     (rid, rule, manual, evidence.replace("|", "/"), port.replace("|", "/"), card, method,
                      status_cell))
    lines.append("")
    lines.append("## Hit map\n")
    for hit in hits:
        lines.append("- `%s:%d` -> %s  %s" % (hit["file"], hit["line"],
                                              assignment[(hit["file"], hit["line"])], hit["text"][:150]))
    lines.append("")
    lines.append("## Census by method\n")
    for method in sorted(methods):
        ids = [r[0] for r in rows if r[6] == method]
        # PB-836 (PM 16951): the census list reads in numeric id order, like the runbook-link list
        # above. The table's row order stays the sweep's grouping (PB-818: an id is a citation
        # anchor, not a sort key) - only this render line sorts, so "R-18, R-15" can never render
        # again and a regeneration cannot undo the order by accident.
        lines.append("- **%s**: %d rows (%s)" % (method, len(ids), ", ".join(sorted(ids, key=lambda r: int(r[2:])))))
    lines.append("")
    lines.append("## The five PB-719 rules, ruled (PB-728)\n")
    for rid, rule, manual, evidence, port, card, method, ruling, detail in FIVE:
        lines.append("### %s - %s\n" % (rid, rule))
        lines.append("- **status**: %s" % five_status[rid])
        lines.append("- **method**: %s" % method)
        lines.append("- **evidence**: %s" % evidence.replace("|", "/"))
        lines.append("- **ruling**: %s\n" % detail.replace("|", "/"))
    lines.append("R-03 and R-05 close on the decompiled lines named above (md5 547f99f9); R-01's\n"
                 "old span folded the seed and the scan into one function and is corrected here;\n"
                 "R-04's timing is the exe's 3-bit pass counter, not a clock, so it needs no DOSBox\n"
                 "leg; R-02 is the one row that still needs the runtime cadence measurement, and its\n"
                 "exact experiment is written above.")
    lines.append("")
    lines.append("## The next five rows, ruled (PB-731)\n")
    for rid, rule, manual, evidence, port, card, method, ruling, detail in NEXT_FIVE:
        lines.append("### %s - %s\n" % (rid, rule))
        lines.append("- **status**: %s" % next_status[rid])
        lines.append("- **method**: %s" % method)
        lines.append("- **evidence**: %s" % evidence.replace("|", "/"))
        lines.append("- **ruling**: %s\n" % detail.replace("|", "/"))
    lines.append("All five close on the bytes; none of them needs a DOSBox leg. R-06's hit was a\n"
                 "preamble sentence rather than a claim, so its label is RETIRED while the defence it\n"
                 "names is settled at the three routines above. R-10's id-to-entry step is the one\n"
                 "measured (not code-read) link in the chain, and it is byte-pinned by\n"
                 "web/test/nodes/pb503_sitenames.mjs; web/test/nodes/pb731_ledger_rows.mjs grades the\n"
                 "five rulings and reds if any of them reopens.")
    lines.append("")
    lines.append("## The third bank, ruled (PB-733) - R-11..R-16\n")
    for rid, rule, manual, evidence, port, card, method, ruling, detail in THIRD_FIVE:
        lines.append("### %s - %s\n" % (rid, rule))
        lines.append("- **status**: %s" % third_status[rid])
        lines.append("- **method**: %s" % method)
        lines.append("- **evidence**: %s" % evidence.replace("|", "/"))
        lines.append("- **ruling**: %s\n" % detail.replace("|", "/"))
    lines.append("The five rows this card rules are the five lowest ids that were still OPEN after R-10:\n"
                 "R-11, R-13, R-14, R-15 and R-16 in the sweep's own numbering. R-12 sits between them\n"
                 "because the sweep had already marked the attrition page SETTLED (label RETIRED) before this\n"
                 "card opened; it is carried unchanged so no id moves, and re-ruling it would have been a\n"
                 "rewrite of a closed row. Three of the five close on the bytes (R-11, R-13, R-16), R-14's\n"
                 "label is RETIRED because its only hit is the ECONOMY.md preamble sentence, and R-15 is the\n"
                 "one row that needs a runtime picture - the era<2 monitor capture - with its exact experiment,\n"
                 "breakpoints, counts and expected numbers written above. web/test/nodes/pb733_ledger_rows.mjs\n"
                 "grades the six rulings, checks every cite against decompiled.c when that file is present,\n"
                 "keeps the two out-of-bank hits named and counted, and reds if a row reopens.")
    lines.append("## The fourth bank, ruled (PB-739) - R-17..R-21\n")
    for rid, rule, manual, evidence, port, card, method, ruling, detail in FOURTH_FIVE:
        lines.append("### %s - %s\n" % (rid, rule))
        lines.append("- **status**: %s" % fourth_status[rid])
        lines.append("- **method**: %s" % method)
        lines.append("- **evidence**: %s" % evidence.replace("|", "/"))
        lines.append("- **ruling**: %s\n" % detail.replace("|", "/"))
    lines.append("The five rows this card rules are the five lowest ids that were still OPEN after R-16.\n"
                 "Three of them ask the original nothing: R-18 is R-15's owed DOSBox leg under a second id,\n"
                 "R-19 is the ERA PHASE B umbrella whose three fragments have their own rows, and R-21 records\n"
                 "the PM's unheld-seat ruling, which is a decision and not a byte. R-17 closes on the per-piece\n"
                 "meter R-02 and R-16 already cite, and leaves a PORT gap (PB-670) rather than an RE question.\n"
                 "R-20 closes on a NEGATIVE: 172 reads of the subtype byte and not one asks whether it is 1 or\n"
                 "2 - the only small-constant test is `< 3` at FUN_107e_0fa4 :1385, so the split the spec\n"
                 "hoped for is not in this image. No DOSBox arm is owed for any of the five.\n"
                 "web/test/nodes/pb739_ledger_rows.mjs grades the five rulings, checks every cite against\n"
                 "decompiled.c when that file is present, and reds if a row reopens.")
    lines.append("")
    if args.check:
        # Render to a TEMP file and diff (the card's own words), so the check never touches the tree it
        # is judging. A stale ledger is named by the first changed lines, not just by an exit code.
        import difflib
        import tempfile
        rendered = "\n".join(lines) + "\n"
        target = root / "docs" / "re" / "UNVERIFIED_LEDGER.md"
        on_disk = target.read_text() if target.exists() else ""
        with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False) as fh:
            fh.write(rendered)
            tmp = fh.name
        fresh = pathlib.Path(tmp).read_text()
        pathlib.Path(tmp).unlink()
        if on_disk != fresh:
            diff = difflib.unified_diff(on_disk.splitlines(True), fresh.splitlines(True),
                                        fromfile="docs/re/UNVERIFIED_LEDGER.md (checked in)",
                                        tofile="docs/re/UNVERIFIED_LEDGER.md (rendered from the tree)")
            sys.stdout.write("".join(list(diff)[:120]))
            sys.stderr.write("PB719_LEDGER CHECK FAIL - the checked-in ledger is STALE: it is not what "
                             "the tree renders (%d hits, %d rows). Run `python3 tools/pb719-ledger.py` "
                             "and commit the regenerated file.\n" % (len(hits), len(rows)))
            return 1
        print("PB719_LEDGER CHECK OK - the checked-in ledger is what the tree renders (%d hits, %d rows)"
              % (len(hits), len(rows)))
        return 0

    (root / "docs" / "re" / "UNVERIFIED_LEDGER.md").write_text("\n".join(lines) + "\n")
    print("PB719_LEDGER OK - %d hits, %d rows, 0 unassigned" % (len(hits), len(rows)))
    print("methods: " + ", ".join("%s=%d" % (k, v) for k, v in sorted(methods.items())))
    print("five: " + " ".join("%s=%d" % (rid, len(five[rid])) for rid, *_ in FIVE))
    print("row status: " + ", ".join("%s=%d" % (k, v) for k, v in sorted(counts.items())))
    print("the five: " + "; ".join("%s %s" % (rid, five_status[rid]) for rid, *_ in FIVE))
    print("next five: " + "; ".join("%s %s" % (rid, next_status[rid]) for rid, *_ in NEXT_FIVE))
    print("third five: " + "; ".join("%s %s" % (rid, third_status[rid]) for rid, *_ in THIRD_FIVE))
    print("fourth five: " + "; ".join("%s %s" % (rid, fourth_status[rid]) for rid, *_ in FOURTH_FIVE))
    print("not in a bank: %d (%s)" % (len(skipped), "; ".join(
        "%s:%d" % (h["file"], h["line"]) for h in skipped)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
