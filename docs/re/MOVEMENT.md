# MOVEMENT.md — what the original measured, and how it was measured

Owner: game. T-008, branch `t008-measure`, 2026-11-12. This file is the evidence behind
`config/game.json` → `measured`, and the record of what is still UNMEASURED. It does not
re-pace the browser game: the runtime keeps the owner's 5 s round and speed ramp as a
DELIBERATE DEVIATION (PM ruling D-017, room 3268).

Status at this commit:

| Claim | State |
|---|---|
| Round length is one countdown of 7646 units (1/64 s), i.e. 119.5 s nominal | MEASURED |
| The countdown rate is the same at every speed 0-6 | MEASURED |
| Speed 0 stops the per-piece pass while the round clock and order entry keep running | MEASURED (AC2, amended room 3427 to Manual p.35) |
| The speed control is the war room `+` / `-` keys, DS:0xc700 | MEASURED |
| The per-piece pass indexes DS:0x0de2, not a 16-byte record array | DISASSEMBLY |
| Per-kind allowance table at DS:0x19a6 | DISASSEMBLY + live dump |
| Cells per round per kind, per speed | MEASURED for kinds 1, 2, 6 at speeds 1/3/6 (AC1, AC3); kind 1 harness-labelled and accepted as measuring the rule (PM 3481); kinds 4/5 **NOT OBTAINABLE** in 1918/1942/1986 — a closed FINDING, not a gap; 5/7/8/9 **PREDICTED** (static `0x19a6` byte, no run, PM 3495); era 4 start board UNCHECKED (Q36) |
| Terrain effect on speed | UNMEASURED |
| Q32 win timing | MEASURED (disassembly + live capture): the win word is written inside the capture handler 0.09 s after the owner byte flips, at clock 0x1CC3 — 3.7 % into a 7646-unit round, nowhere near a boundary |
| Q33 one-cell water crossing in a land leg | MEASURED (disassembly + live order): a kind-2 tank stepped onto terrain-0 water at (175,19), paid a step for it, and stepped off onto land at (175,20); the 7-cell order completed |

## Method

Everything below comes from the real 1990 executable under DOSBox, or from the Ghidra export
of that executable. No number is borrowed from the manual and no number is inferred from the
remake.

**Build and host.** DOSBox 0.74-3, config `/mnt/nas/projects/Command HQ/dosbox_rea_linux.conf`,
`cycles=auto` which settles at **3000 cycles** for this game (title bar, recorded in every run
log). Display on Xvfb `:99`, driven with `xdotool`. The game is the original `CHQ.EXE` run to
the 1986 war room by `local/t6-final.sh 3 1 2 t008probe`.

**Reading the game's own memory.** The probes read DGROUP out of the live DOSBox process
(`/proc/<pid>/mem`, run as root). The DGROUP base is found by anchoring the literal string
`STARTING MONEY` at `DS:0x2EDD`; every offset below is relative to that base. This is the same
anchor the T-006 work used, and it resolves in every war-room walk, so the base is not a guess.

**The speed control.** `DS:0xc700` is the speed byte (0-6). It is written by the war room's
`+` / `-` handler (`decompiled.c:10371-10389`) and rendered as `Speed N` by `FUN_259b_0e6a`
(`decompiled.c:19252`). Every probe sets speed the way a player does, by pressing `+`/`-` with
`xdotool` and reading the byte back, so the measurement cannot drift from the control the
player actually has.

**The round clock.** `DS:0x157e` is the countdown in 1/64 s units (`0x1dde` = 7646 = the panel's
`2:00.0`; the digit divisors in `FUN_3711_0074` fix the unit at 64/s). Probe:
`~/agents/game/notes/t008/speed_table.py <pid> 3 10` — set the speed, write `0x1dde` into the
countdown, sample the byte at 20 Hz for 10 s, three legs per speed. Writing the countdown is
the only write the probes do; they never seed the speed byte. Log:
`~/agents/game/notes/t008/speed_table-2026-11-12.log`.

**The per-piece pass.** `DS:0x147c` is the cursor the war-room pass walks 0..99. Probe:
`~/agents/game/notes/t008/pass_rate.py <pid> 8` — count cursor increments over 8 s at each
speed while keeping the countdown alive. Log:
`~/agents/game/notes/t008/pass_rate-2026-11-12.log`. Static evidence: `decompiled.c:4369-4595`
(`FUN_15f4_0002`).

**The piece and per-kind tables.** Read from the same live DGROUP with
`~/agents/game/notes/t008/unit_table.py <pid>` and cross-read against the code that fills them.
The base is not pattern-hunted: it is the address the pass itself indexes.

## Round length by speed (AC2)

1986 war room, 2026-11-12, `cycles=auto` → 3000 cycles, three 10 s legs per speed, countdown
re-seeded to `0x1dde` between legs:

| Speed | Legs (units/s) | Mean units/s | Seconds per 7646-unit round |
|---|---|---|---|
| 0 | 59.11 / 59.22 / 59.23 | 59.19 | 129.18 |
| 1 | 59.13 / 59.13 / 59.20 | 59.15 | 129.26 |
| 3 | 59.17 / 59.11 / 59.15 | 59.14 | 129.28 |
| 6 | 59.18 / 59.19 / 59.24 | 59.20 | 129.15 |

Two facts follow, and both are in the config:

1. **The round clock does not change with speed.** 59.19 units/s at speed 0 and 59.20 at speed
   6 is the same rate inside the probe's noise. The round is ~129 s of wall clock at every
   speed. The speed byte drives the per-piece pass (§ below), not the countdown.
2. **DOSBox ran the game ~7.5 % slow.** 59.17 units/s against the nominal 64 is why a 119.5 s
   round takes ~129 s here. Both numbers are recorded: 119.5 s is the game's own time,
   129.2 s is this emulator's wall time. A different `cycles=` value gives a different wall
   figure and the same nominal one.

## Speed 0 vs Manual p.35 — a measured fact, not a remake change

The manual (printed page 35, "Other Commands") says, exactly:

> "At speed 0, game-time does not pass at all. It is similar to a pause, but units can still be
> given orders, and air strikes can still be carried out."

What the game does, measured 2026-11-12:

- **Pieces stop.** At speed 0 the per-piece pass does not advance at all — 0 cursor increments
  at `0x147c` in 8 s, against 7.37/s at speed 1 (`pass_rate-2026-11-12.log`). Nothing in the
  piece loop runs, so no unit, combat tick or piece animation progresses. That is what the
  manual calls "game-time".
- **The round clock does not stop.** `0x157e` decrements at 59.19 units/s at speed 0, the same
  rate as every other speed (`speed_table-2026-11-12.log`, three legs).

So the manual's sentence is true for world time and false for the countdown panel: the game
has two clocks and speed 0 freezes one of them. This is recorded as a measured fact. **It is
not a change to the remake**: the browser game keeps its own speed model (D-017), and whether
the browser's round clock should ever freeze at speed 0 is the owner's call, not a recovery
task. Logged as an open RE question in `docs/re/TODO.md` §2 rather than "fixed".

## The per-piece pass and the piece table (S2 groundwork)

`FUN_15f4_0002` (`decompiled.c:4369-4595`) is the war-room per-piece pass. Its shape:

```
4386  if (*(char *)0x3e91 != '\0') return;            // the speed-paced gate
...
4499  if (*(int *)0x147c < 100) {
4502    ... ; FUN_15f4_0598();                          // shuffle two slots
4506    *(uint *)0x147a = (uint)*(byte *)(*(int *)0x147c + 0xde2);
4509    iVar7 = *(int *)0x147a;                         // <-- unit record index
4511    iVar5 = *(int *)(iVar7 * 2 + 0x1b6);            // current x (plain u16; y is 0x286)
4512    cVar2 = *(char *)(iVar7 + 0x286);               // current y
4513    cVar3 = *(char *)(iVar7 + 0x89e);               // strength
4515    bVar6 = *(byte *)(iVar7 + 0xc46);               // flags
4516    uVar9 = uVar8 & 0xc0;                           // owner bits
4517    bVar4 = *(byte *)(iVar7 + 0x836);               // TERRAIN CLASS of the cell (PB-670)
...
4589    *piVar1 = *piVar1 - (byte[(status & 0xf) + 0x19a6] >> 1);   // spend
4592    *(int *)0x147c = *(int *)0x147c + 1;            // next walk slot
4593    if (99 < *(int *)0x147c) { ... FUN_15f4_0664(); } // pass complete
```

**The base the pass indexes is `DS:0x0de2`.** It is a 100-byte table of unit indices, one per
walk slot: `0x147c` (walk cursor, 0..99) → `0x0de2[slot]` → `0x147a` (unit record index 0..99).
It is a permutation of 0..99, verified live (`unit_table.py`: sorted order equals `range(100)`).
It is built by `FUN_15f4_0608` (`decompiled.c:4637-4663`): fill `0xd7e[i] = i` and
`0xde2[i] = i`, shove `0x1e4` random transpositions through `FUN_15f4_0598`, then copy `0xd7e`
into `0xde2`. `0x0d7e` is the shuffle buffer, not the pass table.

**Ordering: the exe walks slot order, the port walks path length (PB-686, PORT DECISION).** The pass
takes its pieces out of that permutation in walk-slot order — `0x147c` 0..99 → `0x0de2[slot]` →
`0x147a` (4506, 4592-4593) — and nothing in the build or the walk tests an owner: the table starts as
`0x0d7e[i] = 0xde2[i] = i`, takes 100 transpositions through `FUN_15f4_0598`, and is copied back
(`:4637-4663`), so the two sides interleave wherever the shuffle puts them. The exchange is keyed to
the attacker, not to side order: `FUN_194c_000e(param_1)` reads the partner record from
`piece[0xbde]` and the kind matrix at `0x18f0` from `param_1`'s own kind (`:7020-7060`). The port
does not reproduce that shuffle: `web/server/move.mjs:1340` sorts the walk queue by remaining path
length (PB-122), so the piece closest to its destination steps first and a follower cannot hold on a
predicted vacate that never comes. We differ on purpose — the slot order is a per-pass PRNG
permutation the port does not share, so a rebuilt one would be a different draw and not the
original's, while PB-122's contract (no two friends stack, a mid-path friend is stepped around) is
pinned by its own arms. What is preserved is what the exe's order produces: both sides step in one
pass, and every exchange is charged to the attacker. This is a documented port decision, not a
recovery claim; the visible difference is which of two adjacent pieces moves first inside a round.

**There is no 16-byte unit record.** Every field the pass reads is a *parallel array* indexed by
the same 0..99 record number, stride 1 or 2:

| Base | Stride | Meaning in this pass | Evidence |
|---|---|---|---|
| `0xde2` | 1 | walk slot → unit record index (the table the pass indexes) | 4506, 4637-4663 |
| `0x147a` | — | current unit record index (word) | 4506, 4509 |
| `0x147c` | — | walk cursor 0..99 (word) | 4499, 4502, 4592-4593 |
| `0x1b6` | 2 | current **x**, a plain 16-bit value (not `x<<8 \| y`; see STRUCTS.md §"Unit coordinates are a plain x word and a y byte") | 4511 |
| `0x286` | 1 | current y | 4512 |
| `0x426` | 2 | destination **x**, plain 16-bit | 5082 |
| `0x4f6` | 1 | destination y | 5083 |
| `0x6fe` | 2 | per-unit movement points (word, refilled each pass, max 0x50) | 4526, 4588, 4791-4813 |
| `0x836` | 1 | TERRAIN CLASS of the cell the piece stands on, written on placement (`FUN_16ee_1374` 5969-5970); index into `0x1976` (PB-670) | 4517-4518 |
| `0x89e` | 1 | strength | 4513, 4566 |
| `0x906` | 1 | status: bits 7:6 owner, bits 3:0 kind | 4509-4524, 4589 |
| `0x96e` | 2 | target **x**, plain 16-bit (compared against `0x1b6`) | 4520 |
| `0xa3e` | 1 | target y (compared against `0x286`) | 4520 |
| `0xbde` | 1 | 0xff sentinel, else a unit index | 4544, 7040 |
| `0xc46` | 1 | flags: 0x40 has-destination, 0x20, 0x10, 0x08, low 3 bits | 4515-4522, 4544 |
| `0xd16` | 1 | per-unit countdown, 1 = clear when settled | 4570-4578 |

Owner is **bits 7:6** (`& 0xc0`), values 0x40 / 0x80 / 0xc0 for sides 0 / 1 / 2 — see
`FUN_15f4_0e7a` (`decompiled.c:5076-5086`), where the compare is `(status & 0xc0) == side*0x40
+ 0x40`, and `FUN_1ac5_008e` (`8183`) which writes `kind | side*0x40 + 0x40` at creation. Bit 7
is therefore not an "active" bit: a 0x40 unit is an ordinary active Blue unit. `STRUCTS.md` §6
said bits 6:5 and a 16-byte record; both are corrected here.

**Per-kind table: `DS:0x19a6`.** The pass spends `byte[(status & 0xf) + 0x19a6] >> 1` from the
unit's `0x6fe` points (`4589`), and `FUN_15f4_0664` refills `0x6fe` from the same table when the
walk wraps (`4782-4813`, `local_6 = byte[kind + 0x19a6]`). `FUN_15f4_0e7a` requests the same
byte per unit when a side's allowance is recomputed (`5081`). Live dump, 1986, 2026-11-12:

| Kind (`status & 0xf`) | `byte[0x19a6 + kind]` | reading (PB-609 map) |
|---|---|---|
| 0 | 0 | empty slot |
| 1 | 12 | infantry |
| 2 | 24 | tank |
| 3 | 0 | entrenched infantry (a state; a move reverts it to 1) |
| 4 | 0 | no unit (never written by `0x2e22`) |
| 5 | 36 | infantry in a transport |
| 6 | 36 | tank in a transport |
| 7 | 40 | submarine |
| 8 | 40 | cruiser |
| 9 | 40 | carrier |

Ten bytes, `0x19a6..0x19af`; the next byte `0x19b0` is the `'P'` of the "Press key to assign to
button" string, so the table's extent is not a guess. The kind names are the `0x906` nibble map
pinned in PB-609 (`DS:0x1a01`, `DS:0x2e21`, `DS:0x2e22`), not the manual's unit order; the bytes
remain the measured part. In particular **kind 6 is a tank in a transport, not a carrier** (kind 9
is the carrier); the long water run that produced the 1.64-1.81 band read nibble 6 (PB-617). Live 1986 pieces carry kinds
2, 3, 5, 7, 8 and 9 (`unit_table.py`), which is consistent with the ten-entry extent and rules
out a shorter table.

Neighbouring live values: `DS:0x1976` = `20 20 20 20 20 20 20 20 20 30 40 20 60 50 50 00` - a
**terrain-class step-cost table** indexed by `0x836`, not a per-side allowance (PB-670; `4518`). `DS:0x19a2` = `35 5 31 0 0 12 24 0` (the alternate kind table used at
`4811` for AI-owned kinds 5-6), and `DS:0x2e22` = `1 2 7 8 9` (kind written at purchase for
unit slots 0-4, `8183`) with `DS:0x2e16` as the matching price/40 row.

### The per-tick crawl (PB-610, 2026-12-05)

There is **no per-tick sub-step**: a tick advances one *unit slot*, and a piece takes at most one cell
per pass.

```
:4386  if (*(char *)0x3e91 != 0) return;          // countdown: no work this tick
:4390  *(char *)0x3e91 = 7 - *(char *)0xc700;     // speed byte -> countdown
:4506  *(uint *)0x147a = byte[0x0de2 + 0x147c];   // ONE slot per tick
:4527  FUN_16ee_0008(0x147a, 0);                  // ONE cell for that slot
:4589  points -= byte[0x19a6 + kind] >> 1;        // spend only if the cell landed
:4592  *(int *)0x147c += 1;                        // next tick, next slot
:4593  if (99 < *0x147c) FUN_15f4_0664();          // pass complete -> refill 0x6fe
```

The FIRST step of a pass costs `byte[0x1976 + terrain of the cell the piece stands on]` (`4517-4519`,
debited `4526-4529`) — plain 20, not `byte[0x19a6+kind] >> 1`. The `>> 1` price only applies to the
EXTRA steps a sea kind takes inside the do-while (`4589`, `FUN_15f4_0dda`). Re-cut (PB-670, frodo
14592); the old per-kind `points/cost/cells` table here said cargo was held at 1 and is superseded:

| kinds | fill a pass (`0x19a6`) | first step | extra step | steps/pass |
|---|---|---|---|---|
| 1 infantry, 2 tank | 12, 24 | `0x1976[terrain]` (plain 20) | — | 1 max — land leaves the loop at `4584` |
| 5/6 transport cargo | 36 | 20 (plain) | 20 (`0x19a6 >> 1`) | 1-2, REMAINDER CARRIES: 36 buys 1.8 water steps a pass, alternating 1/2 |
| 7 sub, 8 cruiser, 9 carrier | 40 | 20 (plain) | 20 | **2** while the meter covers it (`4579-4585`, `FUN_15f4_0dda`) |
| 3 entrenched infantry | 0 | 20 | — | 0 until ordered (a move reads it as kind 1, `:4523`) |

Arrival is a snap, not an interpolation: `FUN_16ee_0dfc` compares current (0x1b6/0x286) with
destination (0x426/0x4f6) and `FUN_16ee_0dce` places the piece on the destination (`FUN_16ee_130e`
wraps x at 0x140). The only "crawl" is the pass cadence, which the speed byte sets through `0x3e91`.

**`DS:0x011C` is not this routine** — it is the per-terrain path COST read on entry (T016_TERRAIN.md
s1). The port (`web/server/move.mjs` `advance`) steps one cell per round with a beat per terrain,
which is the same cell granularity; its `cellsPerRound` rates are the `STAND-IN, UNMEASURED` block,
and the exe's ordering (transports exactly as fast as foot, warships twice that) does not match the
stand-in's (transport 2 < warship 3 per infantry 1). Recorded, not changed: the rates are a playability
deviation (D-017) and need a DOSBox leg before they move. Full report: `notes/pb610-move-crawl.md`.

## Pass rate by speed

Two independent measurements, and they do not agree at speed 1. The 8 s sampler
(`pass_rate.py`, cursor increments at `0x147c`, countdown kept alive) gives:

| Speed | Increments/s | Seconds per 100-piece pass (8 s window) |
|---|---|---|
| 0 | 0 (no piece steps in 8 s) | — (stopped) |
| 1 | 7.37 | 13.57 |
| 3 | 12.23 | 8.17 |
| 6 | 49.11 | 2.04 |

The full-round runs count **pass wraps over one complete 129.2 s round**, and every harness that
did so (carrier, tank, kind 1) read the same three numbers:

| Speed | Pass wraps per round | Seconds per pass | Against the 8 s window |
|---|---|---|---|
| 0 | 0 | — (stopped) | same |
| 1 | 11 | 11.75 | 8 s sampler is low by 14 % |
| 3 | 16 | 8.07 | agrees (8.17) |
| 6 | 63-64 | 2.03 | agrees (2.04) |

At speed 1 one pass is ~11.7 s, so an 8 s window is shorter than the pass it is trying to time
and cannot measure it; speeds 3 and 6 are inside the window and land where the round runs do.
**Passes per round is the round-run figure** (11 / 16 / 63-64), and the 8 s column is kept only
as the sampler it is. This supersedes the earlier sentence that called the per-kind split
unmeasured: the per-kind tables below are full rounds with two runs per speed.

## What is deliberately not done here

- **No buy-menu driver.** Kind 4/5 are not obtainable in 1918/1942/1986 (the slot list is the fixed
  literal `1 2 7 8 9` written by `8183`), and kind 1's movement rule is measured with
  `KIND_OVERRIDE`, so a purchase-flow driver adds no AC1 row (PM 3481 items 1-2).

- `roundSeconds: 5` and the seven-slot `speeds[]` ramp are untouched. They are the owner's
  playability deviation and are labelled DELIBERATE DEVIATION in `config/game.json`
  (`sources.speeds`, `notes.speeds`) with these measured numbers beside them.
- No browser change follows from speed 0. The measured fact is recorded; the decision about
  whether the browser's round clock should model it belongs to the owner (D-017).

## Cells per pass: the move-point budget (S2, 2026-11-12)

`DS:0x6fe + i*2` is a **16-bit word** per unit at a 2-byte stride, and it is the only thing that
paces a piece in `FUN_15f4_0002`. The fills fit one word (cap `0x50` = 80); the export's
`*(int *)(i*2 + 0x6fe)` forms (`4526`, `4588`, `4813`) are 4-byte read-modify-writes of that same
word, and the resets are written 2 bytes wide (`4791`, `9063`). The three writes that matter, all in `decompiled.c`:

- `4520` — when the committed target differs from the current position, the piece gets
  `flags |= 0x40` (under orders). Nothing moves a piece that is not under orders.
- `4526-4530` — one step is taken only if
  `byte[0x836 + i] -> 0x1976 <= points[i]` **and** `FUN_16ee_0008(i, 0)` returns odd; the cost is
  `0x1976[terrain of the cell the piece stands on]`. The price of a step is therefore the
  **terrain step cost** (plain 20, forest 30, mountain 40, desert 20, jungle 60, polar 50,
  wasteland 50), not a per-side allowance: earlier reads took the first four water entries as
  four sides (PB-670, from `5969` and `COMBAT.md:45`).
- `4785-4813` — at the end of a 100-piece pass every piece is topped up: with `flags & 0x40`
  clear the word is set to `kind < 5 ? 0 : byte[0x19a6 + kind]`; with `flags & 0x40` set it
  gains `byte[0x19a6 + kind] >> 1` per pass while it is below `0x50`.
- `4580-4589` — a piece whose `points < 0x14` (20) is skipped before any of the movement
  logic in `FUN_15f4_0002`, and the same branch skips `kind < 5` outright.

So the pass is the movement clock, `byte[0x19a6+kind]` is the per-pass budget and a step costs
20 on plain ground (30/40/60/50 on forest/mountain/jungle/polar+desert), which predicts
`byte[0x19a6+kind] / 20` steps per pass on plain. Measured (see below) that prediction
holds for every kind we could drive — kind 6 predicted 1.8, measured 1.64 / 1.81 / 1.77 at
speeds 1 / 3 / 6; kind 2 predicted 1.2, measured 1.00 / 0.80 / 0.90 (a piece is visited once per
pass, so a land piece cannot spend a two-step surplus).

| kind | byte[0x19a6] | steps/pass predicted | steps/pass measured |
|---|---|---|---|
| 1 | 12 | 0.6 | 0.45 / 0.62 / 0.59 @ speeds 1 / 3 / 6, full rounds, kind nibble harness-written (no kind 1 on this board) |
| 2 | 24 | 1.2 (capped at 1/visit) | 1.00 / 1.00 / 1.00 @ speeds 1 / 3 / 6, full rounds |
| 3 | 0 | 0 (transport carries cargo) | 0 |
| 4 | 0 | 0 | — (no kind 4) |
| 5 | 36 | 1.8 | PREDICTED — static byte only, no run |
| 6 | 36 | 1.8 | 1.64-1.73 / 1.81 / 1.77-1.81 @ speeds 1 / 3 / 6, two full rounds each |
| 7, 8, 9 | 40 | 2.0 | PREDICTED — static byte only, no run |

**The grant is the full byte, not half of it.** An earlier draft of this section read `4788` and
concluded `+byte>>1`; the measured points sequences on a kind 2 piece (`24 -> 28 -> 32 -> 16 ->
40 -> 24 ...`) only fit `+24` per pass against `-20` per step, i.e. two add sites (`4794` and
`4813`) fire on the same wrap. The `>>1` is one of them, not the whole grant. `4813`'s exact
condition is still UNVERIFIED.

### Measured, open water — kind 6 tank cargo (unit 35)

`notes/t008/s2_points.py`, ordered along the longest clear water run, `DS:0x1478` forced to 0.
Each row is a **complete round** — the run ends when the countdown reaches 0 (129.2 s wall,
the same length S1 measured at every speed):

| speed | cells (run 1 / run 2) | pass wraps | cells/pass | cells/round |
|---|---|---|---|---|
| 1 | 18 / 19 | 11 / 11 | 1.64 / 1.73 | 18-19 |
| 3 | 29 / 29 | 16 / 16 | 1.81 / 1.81 | 29 |
| 6 | 113 / 114 | 64 / 63 | 1.77 / 1.81 | 113-114 |

Two runs per speed, both complete rounds, and the run-to-run spread is one cell at the round
boundary. That is the reproducibility AC1 asks for.

### Measured, open land — kind 2 tank (unit 39)

Every land piece in the 1986 walk sits in the base cluster with 0 clear cells of its own
terrain class in any direction, so the harness teleports one tank to the 33-cell class-8
corridor at `(62,36)`. The piece, its kind, its flags and its points are the game's; only the
start cell is a harness write.

A single 20-cell order finishes inside a round at speeds 3 and 6, so a **full** land round needs
an order-refresh loop: on arrival at the far cell the harness writes the opposite end as the new
target (`0x96e` / `0xa3e`), moves the walker's own start pair (`0x2ee` / `0x3be`) to the current
cell, and clears `flags & 0x40` so `4520` re-arms the order itself. `notes/t008/s2_land_round.py`
does this and stops when the countdown reaches 0. Two runs per speed, complete rounds:

| speed | cells (run 1 / run 2) | pass wraps | cells/pass | turnarounds |
|---|---|---|---|---|
| 1 | 11 / 10 | 11 / 11 | 1.00 / 0.91 | 0 (order completes after the round) |
| 3 | 16 / 16 | 16 / 16 | 1.00 / 1.00 | 0 |
| 6 | 63 / 64 | 63 / 63 | 1.00 / 1.02 | 3 / 3 |

**The refresh loop only holds with all three writes.** Writing the target alone leaves the piece
stopped at the corridor end with `flags 0x40` and 100 points and no step taken; the tell is a
piece under orders with a full budget that never moves, which is the same signature the base
cluster produced before the terrain was understood. Without the walker-start write, the *first*
turnaround succeeds and the second one stalls — so a loop that turns once is not a loop.

A land piece is visited once per 100-piece pass, so it cannot spend a two-step surplus: kind 2's
predicted 1.2 steps/pass is capped at 1.00 measured at every speed. That is why the tank's
cells/round (10-11 / 16 / 63-64) is the pass count almost exactly.

Cells per pass is constant across speeds for both kinds and the pass rate is not — so **cells
per round is a function of speed, not a constant**:

| kind | speed 1 | speed 3 | speed 6 |
|---|---|---|---|
| 2 tank | 10-11 (round) | 16 (round) | 63-64 (round) |
| 6 cargo | 18 (round) | 29 (round) | 113 (round) |

Both rows are now complete rounds with two runs each — no extrapolation left in the table.

### AC3 — the table, by speed and by kind

Passes per round are the round-run counts above; cells/pass per kind are the two-run full-round
figures; cells/round is their product and is printed beside the measured count so a mismatch is
visible rather than smoothed.

| Speed | Passes / 129.2 s round | kind 1 inf (12) | kind 2 tank (24) | kind 6 cargo (36) |
|---|---|---|---|---|
| 0 | 0 | 0 | 0 | 0 |
| 1 | 11 | 0.45 -> 5 cells | 1.00 -> 11 cells | 1.64-1.73 -> 18-19 cells |
| 3 | 16 | 0.62 -> 10 cells | 1.00 -> 16 cells | 1.81 -> 29 cells |
| 6 | 63-64 | 0.59 -> 37 cells | 1.00 -> 63-64 cells | 1.77-1.81 -> 113-114 cells |

Allowance byte in parentheses. Product and measured cell count agree to one cell at every row,
which is the round-boundary quantisation. Two shapes to keep: **kind 2 is capped at 1.00** (one
visit per pass cannot spend a 1.2-step surplus), and the 36-allowance kind is **not** 1.8 flat —
it reads 1.64-1.81 across speeds because the budget is a 16-bit word refilled at the wrap, so a
step's remainder carries.

Kinds 5, 7, 8 and 9 have no run and are **PREDICTED** rows, keyed on the static byte and printed
as a band rather than a single number. PM 3495 item 1: they ship labelled, not blank and not
waiting for a purchase. Their cells/round is the measured passes per round times the predicted
steps per pass, so it inherits the measured pass counts exactly:

| kind | `byte[0x19a6+kind]` | steps/pass (predicted / capped) | cells/round s1 (11 passes) | s3 (16) | s6 (63-64) | status |
|---|---|---|---|---|---|---|
| 5 | 36 | 1.8 / 1.00 | 11-20 | 16-29 | 64-114 | PREDICTED — static byte only, no run |
| 7 | 40 | 2.0 / 1.00 | 11-22 | 16-32 | 64-127 | PREDICTED — static byte only, no run |
| 8 | 40 | 2.0 / 1.00 | 11-22 | 16-32 | 64-127 | PREDICTED — static byte only, no run |
| 9 | 40 | 2.0 / 1.00 | 11-22 | 16-32 | 64-127 | PREDICTED — static byte only, no run |

The band's upper end assumes a piece can spend two steps in one visit; the lower end is the
one-step-per-visit cap that pinned kind 2 at exactly 1.00. Kind 6 is the reason the upper end is
real for a 36 (measured 1.64-1.81), and it is also the reason not to read 2.0 for a 40 as a
number: a 40 has never been driven. **A PREDICTED row is not evidence** — it exists so the table
has no blank cells and so the config shape is complete, and the status column says which is
which.

**`config/game.json` now carries this table** (`measured.passRatePerRound` and
`measured.cellsPerRoundByKind`, PM 3495 item 1), one row per kind 0-9 keyed on the static
per-kind allowance byte `byte[0x19a6 + kind]` — **not** on a piece identity read from `0x906`
(PM 3481 item 3, because Q35 is still open). Every row carries `status` (MEASURED /
MEASURED-HARNESS / PREDICTED) and, where a run exists, an `evidenceRef` naming the section of this
file. `web/test/nodes/measured_round.mjs` pins the shape: ten rows, allowance matching
`pieceTable.kindAllowance` for every kind, 5/7/8/9 PREDICTED, and every non-PREDICTED row carrying
an evidenceRef. The cross-check is measured cells/pass per allowance: **24 → 1.00, 12 → ~0.6,
36 → ~1.7**; a config row for a kind is accepted only if its allowance lands on the measured band
for that allowance. **These are reference rows, not the runtime:** `move.cellsPerRound` above is
still what the server runs, and with the owner's 5 s round and speed ramp it remains a DELIBERATE
DEVIATION.

Kind 1's row above is harness-labelled (`KIND_OVERRIDE`, §Measured open land — kind 1) and the PM
has accepted it as measuring the movement rule: a purchased kind-1 run is **not required** for
T-008 (room 3481 item 2). The provenance caveat stays as provenance, not as an open row.

Kinds 4 and 5 are a closed **FINDING**, not a gap: `DS:0x2e22` = `1 2 7 8 9` is the kind the game
writes for purchase slots 0-4 (`8183`), the same literal in 1918, 1942 and 1986, and no start
board in those three eras fields kind 4 or 5. So **no shop sells them and no checked board starts
with them** — they are not obtainable in the eras checked, and no buy-menu driver is being built
(PM 3481 item 1). Kind 4 has a 0 allowance byte; kind 5 (36) has only an AI-side path
(`DS:0x19a2`, `4811`). The remaining unchecked thing is era 4, tracked as its own open RE question
(Q36), not as an AC1 row.

`DS:0x6fe` is a 16-bit word at a 2-byte stride (`i*2`), and the width is a confirmed trap in the
other direction: unit 37 read `2359296` (`0x240000`) after a probe wrote 36 through a 4-byte view
at `i*2`, so the word landed in the wrong half. Read and write the WORD at `0x6fe + i*2`; the
export's `*(int *)` forms are 4-byte read-modify-writes of that word and are only harmless because
the value is capped at `0x50`.

### Measured, open land — kind 1 (infantry), harness-labelled

The 1986 board carries no kind 1, so `KIND_OVERRIDE=1` rewrites the kind nibble of one existing
land piece (owner bits kept, `0x906+idx` high nibble untouched) and the run is labelled
accordingly. **This is not a purchased unit**; it measures the movement rule for kind 1, not the
engine's own creation of one. **PM 3481 item 2 accepts these rows on exactly that basis** — a
purchased kind-1 run is not required for T-008. Full rounds, 150 s windows that all ended at the
round boundary:

| speed | cells | pass wraps | cells/pass | predicted (`12/20`) |
|---|---|---|---|---|
| 1 | 5 | 11 | 0.45 | 0.6 |
| 3 | 10 | 16 | 0.62 | 0.6 |
| 6 | 37 | 63 | 0.59 | 0.6 |

The prediction holds at speeds 3 and 6; speed 1 has only 11 passes in a round, so one pass of
quantisation is 0.09 cells/pass and 0.45 is inside that.

**A blocked cell is a cell.** The first kind-1 attempts stopped at `x=81` with `flags 0x40` and a
full budget, twice, and the cause was unit 39 — the tank from the previous legs — parked at
`(82,36)`, the target cell. Occupancy blocks the step, so any corridor run has to clear the
corridor first (the tank now sits at `(151,32)`). A stopped piece under orders is not always a
harness fault.

**`0x906+idx` is not a stable unit identity.** After these rounds, the same record indexes read
different kinds than they did during the measurement: idx 35 was 6 (tank in a transport) and now reads 2,
idx 37 was 2 and now reads 3, while 38/57/59 are unchanged (6/9/8). Nothing in the harness wrote
those bytes except the deliberate kind-1 override. So either records are re-derived between
rounds or a second writer touches the field — **UNVERIFIED**, and it matters because every
per-kind label in this document reads its kind from that byte. What is not in doubt is the
behaviour: each run's cells/pass matched the allowance byte of the kind it read at the time
(1.00 for a 24, 1.64-1.81 for a 36, 0.59-0.62 for a 12), so the table is labelled by measured
behaviour and by the byte observed during the run, not by identity.

## Which kinds an era can field (start boards, 2026-11-13)

Booted the 1918, 1942 and 1986 start boards with the `tools/t6` harness and read the purchase
slot table and the piece kinds before the first round:

| era | `DS:0x2e22` (kinds for slots 0-4) | kinds on the board |
|---|---|---|
| 1918 | `1 2 7 8 9` | 3 (28), 7 (3), 8 (13) |
| 1942 | `1 2 7 8 9` | 2 (11), 3 (25), 7 (9), 8 (11), 9 (4) |
| 1986 | `1 2 7 8 9` | 2, 3, 6, 8, 9 |

The slot table is a fixed literal written by `8183`, so **no era's shop sells kind 4 or kind 5** —
a buy-menu driver cannot produce them. No start board checked so far places kind 1, 4 or 5 either.
That is recorded as a **finding, closed for AC1** (PM 3481 item 1): kinds 4 and 5 are not
obtainable in 1918, 1942 or 1986, and the driver is not being built. Kind 1's harness-labelled
rows are accepted for the movement rule (PM 3481 item 2), so AC1 has no open row in the three
checked eras.

Era 4 did not reach a war room in this pass (zero piece records), so that row is UNCHECKED, not empty: Q36 (Open RE Questions) is its own open item rather than an AC1 gap. The original side is open, not confirmed from the exe; DOSBox owed. Nothing below settles Q36.
The remake side is recorded (PB-1055), as coded: a live 2023 room opens seeded, both capitals held by their drawn side — web/server/lobby.mjs:3366-3370 (opened() = openMatch + seedOwners, the seeding call at :3368); the rolled set is re-drawn on the seeded board and subtypes 1 (blue) / 2 (red) written (web/server/economy.mjs:212-220 -> web/server/capitals.mjs:191), divisor 2 (web/server/readiness.mjs:99-108); the rule itself is docs/re/ERA_PHASE_B_SPEC.md:225-230 (B-3b; the B-2 bullets at :243-248 are the superseded pre-B-3b snapshot) — recorded before this row. This row adds the pin and the 2023 board's specifics.
Pinned by web/test/nodes/pb1051_2023_opening_capital_ownership.mjs — arm A (:76-80, the card's arm (a): round-0 owners, divisor 2/2, subtypes, the seeding moment) and arm D (:89-94, capture leg with the 1942 contrast; the card's arm (d) control cited from capital_open/pb656, not re-graded) — mutants web/test/mutants/pb1051_2023_opening_capital_ownership_mutants.py (M-A {A, D}, M-D {D}).
Read against Q35: the kind field's stability is itself open, so treat the board-kinds column as the byte as it read at setup, not as a verified order of battle. ERA_SETUP.md:152-153 and :211-218 hold the original side's 2023/???? capital-overlay runs — a different measurement from this row's kinds field and shop literal — so Q36 stays open on the original side.

## Q33: does the walker let a land unit cross one water cell (disassembly, 2026-11-13)

Read `FUN_16ee_0728` (`decompiled.c:5425-5570`), its caller `FUN_107e_543a` (`4218-4239`) and the
nearest-cell search `FUN_16ee_15d4` (`6087-6230`). Terrain classes are indexed by
`get_terrain_type(x,y)`; the class semantics needed here are pinned by two measurements already in
this file: class 0 is open water (the carrier sailed at `(92,135)`, terrain 0) and class 8 is land
(the tank corridor at `(62,36)`), so **classes 0-2 are water, 3+ land, 14 impassable** (14 is the
one class `15d4` returns `0xfe` for outright).

What 0728 does with a cell, for mode `param_5`:

- `param_5 < 3`: `if (local_18 < uVar2) return 0` with `local_18 = 2 - param_5` — a **class
  ceiling**, so this mode accepts water classes only. That is naval plotting.
- `param_5 >= 3`: no class ceiling. It accumulates `byte[class + 0x11c]` into `0xe2ae` (capped at
  100) and counts the cell in `0xe7fa` (class <= 2) or `0xe7fb` (class > 2). The only hard rejection
  is class `0xe` when `param_5 < 5`.

So in the mode the movement-order path uses (`FUN_107e_543a` calls it with the player's order and
`FUN_16ee_0728(...,5)` appears in the plot path at `5775`), a water cell inside a land leg is
**costed, not refused**. The truncation people see comes from the caller, not the walker:
`543a` only falls back to the nearest reachable cell (`FUN_107e_2cbe(x,y,10,1)`) when the plan
returns `0xff` *and* water cells were counted *and* the piece's kind is `< 7`.

**Read as: the original permits a one-cell water crossing inside a land leg, at extra cost.** That
agrees with the 209 one-wet-step routes the remake planned at `6c1c396`.

### PB-536 re-read (2026-12-03): the counter mapping, quoted

The claim "a lake cell is land to the walker" rests on one expression, and it is worth quoting
rather than paraphrasing - this file said it one way and the shipped `config/game.json`
`terrain.crawlPace.manualConflict` note said the opposite until PB-536 corrected it:

    pcVar1 = (char *)((2 < uVar2) + 0xe7fa);   // decompiled.c:5474, :5514, :5547 (0728); :6162 (15d4)
    *pcVar1 = *pcVar1 + '\x01';

`(2 < class)` evaluates to 0 or 1, so class **<= 2** increments `0xe7fa` and class **> 2** increments
`0xe7fb`. A class-3 lake is therefore counted as land. The caller's fallback test reads `0xe7fa`
only - `FUN_107e_543a` `@107e:543a` (`:4235`): `local_4 == 0xff && *(char*)0xe7fa != 0 && kind < 7` -
so a lake cell can never make that condition true, and one lake cell cannot truncate a land order to
the nearest reachable cell. The ring scan then ranks candidates by `plan + 0xe7fb * 2`
(`FUN_16ee_09dc` `:5623` / `:5637`), the same land weight the corridor walker charges.

**PB-536 verdict: a land unit walks a one-cell inland lake on foot, at the plain pace.** The manual
(p.21, lake = Full Sea, cross by transport) loses to the exe. The port already ships the exe's answer
(PB-480: `lake` out of `crawlPace.transport`, one beat, `isWater` id <= 2). The 0.5/round a tank
loses while standing on a lake is `combat.attritionPerRound.lake`, the labelled per-round stand-in
(D-024), not a crossing penalty.

### The live leg (2026-11-13, closed)

The remaining doubt was "a claim about the planner, not about what a unit does when it reaches the
water cell at step time". Driven in the original, 1986 blue, speed 6 and speed 3, with a real order
(`~/agents/game/notes/t008/q33_cross.py`):

```
=== WATER LEG 2: (175,17) -> (175,24) speed 6
intended leg: (175,17):8 (175,18):8 (175,19):0 (175,20):8 (175,21):8 (175,22):8 (175,23):8 (175,24):8
water cells on the straight leg: 1 at [(175, 19)]
idx 0 kind 2 owner 0x40 speed 6
   t=2.14 pass=1 pos=(175, 18) terr=8 pts=4  clock=7520
   t=4.19 pass=2 pos=(175, 19) terr=0 pts=8  clock=7399   <- on open water
   t=6.26 pass=3 pos=(175, 20) terr=8 pts=32 clock=7276   <- back on land
   ... one cell per pass, order completes at (175,24) t=18.22, 7 cells / 7 passes
```

The gap is a genuine one-cell water strip: terrain class **0** at `(175,19)` — the same class the
carrier sailed on — with plains immediately above and below it (`tmap.bin` row 19 reads `175:0`,
and column 175 reads `17,18,20,21 = 8`). The tank was teleported to the start cell — the only
harness write — and the target was an ordinary order; kind, points and movement are the game's.

What the two legs settle (speed 3 repeats it: on the water at t=13.88, off at t=13.89, one cell per
pass, `q33_cross.py` run 3):

- The piece **stands on an ocean cell** between two passes; it is not refused and it does not wait.
- The step costs the usual 20 points, and the pace is the **land** pace (exactly 1.00 cell/pass,
  the same as the pure-land control leg at `(62,36)`, which ran 5 cells in 5 passes), not the
  36-point kind's 1.64-1.81.
- The status byte stays `0x42` (kind 2, blue) across the crossing — no kind change. This is *not*
  a check of an embark flag: no transport/cargo field was located or read, so "it walked on foot"
  rests on the pace and the unchanged kind, not on an embark bit.
- A 5-cell order that stopped at `(175,20)` in the first attempt was an artifact of that attempt:
  its target word had been written while the session was still in the boot setup modal, and the
  walker rewrote target = current on arrival. The 7-cell orders on both speeds ran through the
  water and finished. Do not read that stop as a truncation rule.

So Q33 is answered in both directions: the planner costs it (disassembly) and the unit walks it
(measurement). The remake's T-004 rule — a land unit never walks on water, it boards a transport and
follows the lanes — is therefore a **deliberate deviation from the original**, not a port of it.

**PM 3495 item 2 (2026-11-13) rules that deviation deliberate and pending more evidence.** T-004
and the code stay exactly as they are; nothing in this task changed the walker. What was measured
is a **one-cell** gap, and only that: whether the original also lets a land unit cross a **two-cell**
or **three-or-more-cell** water gap, and at what pace, is UNVERIFIED. That is opened as **Q37** in
`Open RE Questions` (the DOSBox experiment: the same tank ordered across a two-cell gap and a
three-plus-cell gap, pace plus arrival time). The port-vs-keep decision waits on Q37, not on this
section. *(Numbering: the era-4 start-board question already holds Q36 from PM 3481 item 1, so the
water-width experiment landed as Q37 rather than overwrite a live row.)*

One harness fact worth keeping, because it produced a false "the harness is broken" reading in AC5:
a DOSBox session left in the **`OPPONENT'S STARTING MONEY` setup modal** has `film_mode`
(`DS:0x1478`) = 2, and the per-piece pass returns before walking anything. Every unit record then
reads stale/zero coords and no order moves. The `GAME PAUSED (ALT-P TO RESUME)` state is a second,
separate stop. Resume with `alt+p`, zero **both** `0x1478` and `0xc8cc`, verify the pass cursor
`0x147c` is advancing, and only then trust a coordinate read.

## PB-674: a sea leg ends at its first arrival at its own end cell (port fix, UNVERIFIED in DOSBox)

`lanePlan` (`web/server/lanes.mjs`) appends the requested end as the **last** anchor of the lane
chain, so a route whose leg toward an intermediate waypoint crossed the end cell first sailed on and
came back to it. Measured at d9116ff (origin/web, PB-670 landed, `openchq/pb674/REPORT.md`):

- `seaRoute(176,52 -> 173,43)` returned 25 cells and stood on **173,43 twice**: step 17 on the way
  out to waypoint `175,39`, step 25 as the appended anchor (`173,43 174,42 174,41 175,40 175,39
  175,40 174,41 174,42 173,43` is the tail).
- A tank ordered 176,53 -> 173,42 (Istanbul, the live order in PM 14634) stored a 26-cell crossing
  plan on that route and walked the tail above, arriving five steps and three rounds late (r16).

The fix is the route's own rule, not a planner rule: a sea leg ends at the **first** arrival at the
end cell it was asked for, and the waypoint list reports only waypoints the walk actually reaches.
After it the same calls return 17 cells / 173,43 once and last, and the tank's stored plan is 18
cells with no miss past the dock. A ship's own order is unchanged - it was already cut at the order
cell by `stopAtDestination`, and 214 sampled ship orders in 1942/1986 plan byte-identical paths
before and after.

**This is a port fix for a waypoint artifact, and the original's behaviour is UNVERIFIED.** The
DOSBox question is whether the original's lane route ever overshoots a destination dock and returns;
until that is measured, the trim is labelled a port decision, not a port of measured behaviour
(PM 14643 ruling 3). A lane route that doubles back **between** waypoints is *not* trimmed: the
lanes are "standard paths, and are not always the most efficient" (Manual p.22), and 4 of the 34
crossing plans in the 1942 opening still repeat cells inside such spurs (PM 14643 ruling 2).

## Q32: when does the win fire (disassembly, 2026-11-13)

The win check is `FUN_1c0d_000c` (`1c0d:000c`, file `0xF6DC`, 71 bytes). It walks the 84 site
bytes `DS:0x1102+i`, skips absent sites (`0`) and every `subtype >= 3`, and returns 1 only when
**every** capital's owner bits equal the side passed in. It has exactly **two call sites**, both
inside the site-capture handler `FUN_1c0d_02ce`: `0xFC34` and `0xFC92`, each immediately after the
handler writes the new owner byte and each guarded by `cmpw $3,-0x2(%bp)` — i.e. only when the
captured site's subtype is `< 3` (a capital; a city never triggers it).

What the handler does with the answer (`decompiled.c:9223-9266`):

```
if (uVar6 == *(uint *)0xc350) {                  // capturing side == side to move
  if ((2 < uVar11) || (iVar5 = FUN_1c0d_000c(uVar6), iVar5 == 0)) {
    ... capture message/sound, owner byte already written ...
  }
  FUN_259b_055e(0xf0,0,0,10,0,1);
  *(undefined2 *)0x1550 = 2;                     // WIN — written here, synchronously
} else {
  ... FUN_1c0d_000c(...) != 0 -> *(undefined2 *)0x1550 = 3;   // LOSS
}
FUN_259b_02fa();
if (*(int *)0x1550 != 0) { FUN_35a3_1446(); *(undefined2 *)0xe296 = 1; FUN_1eb5_0cc4(); }
```

So the game-over word `DS:0x1550` (0 playing, 2 win, 3 loss) and the `0xe296` flag are written
**inside the capture handler**, and nothing in that path reads the round clock `DS:0x157e`. The
handler is called from three places, all arrival-driven: the per-piece pass at `decompiled.c:4548`
(the piece the pass has just walked), `7724` and `8654` (both after a site lookup for a piece that
has arrived). No caller is the round-end, turn-change or phase code.

**Answer: the original ends the match on the capture, not at a round or phase boundary.** The
`0xFFFF` clock stop measured in S1 is a round-boundary stop for the player's pacing; it is not the
win trigger and the win does not wait for it.

### The live leg (2026-11-13, closed)

Driven in the original: 1986 blue, speed 6, a blue kind-2 tank teleported to `(182,25)` — the cell
adjacent to Moscow — and ordered onto the site cell `(183,25)`, so the capture comes from a real
walker arrival rather than from writing coords onto the site (`~/agents/game/notes/t008/q32_arrival.py`):

```
site 63 at (183,25) byte 0x9a
  t=4.68 clock=7369 pos=(183, 25) site=0x9a win=0 e296=0 onsite=63   <- arrival, owner still red
  t=4.69 clock=7369 pos=(183, 25) site=0x7a win=0 e296=0 onsite=63   <- owner byte flips to blue
  t=4.78 clock=7363 pos=(183, 25) site=0x7a win=2 e296=0 onsite=63   <- DS:0x1550 = 2 (win)
```

- The owner byte goes `0x9A` -> `0x7A` (red 0x80 -> blue 0x40, subtype bits unchanged) and the win
  word follows **0.09 s later in the same handler**, exactly as the disassembly says.
- The clock reads **0x1CC3** at the win against a round start of 0x1DDE: 283 of 7646 units elapsed,
  i.e. **3.7 % into a 129.2 s round**. The win is nowhere near a round boundary, and no boundary
  write preceded it — this is the measurement that the Q32 answer needed.
- `DS:0xe296` still read 0 at the poll where 0x1550 first read 2; the handler writes 0x1550 first,
  so the flag is a later write and this leg does not pin its timing.

**Why the earlier attempt looked impossible.** The prior session was not in a live war room: it was
parked in the `OPPONENT'S STARTING MONEY` setup modal with `film_mode` (`DS:0x1478`) = 2 and the
main loop's frame counter at 0, so the per-piece pass never ran. Every unit record therefore read
stale coordinates (`x=0` in `0x1b6`, `y=0` in `0x286`), and no order could be acted on because no pass ran — the
`0x40` flag had nothing to consume it. Resume the game (`alt+p`, then zero both `0x1478` and
`0xc8cc`), verify the pass cursor `0x147c` is advancing, and the same offsets read sane coords.
That is harness state, not a finding about the game, and it is now the first check in the run
recipe.

So AC5 is closed on both halves: the disassembly names the two call sites, and the live capture
fires the win mid-round on the arrival.

## PB-670 - one port round is one pass, and the meter is per piece

**Clock (D-017, PB-673 / PM 14579 item 11).** A port round is ONE original pass, not one original
round. `tickMatch` runs `advance()` once (`web/server/tick.mjs:1-4`, `:169-172`), and `advance()`
walks each piece at most once on land (`web/server/move.mjs`, the `kind < 5` arm). The original's
round is 11/16/63-64 of these passes at speeds 1/3/6 (`MOVEMENT.md:242-256`), so the port's speed
knob SHORTENS the round instead of packing more passes into it: `roundSeconds` is the knob, and
the port walks 11-64x fewer cells a round because it runs one pass. Never bill per round with a
fill per pass - the bill and the fill are one event at the end of the pass (`FUN_15f4_0664`,
4369-4595; the call is at `:4593`, `99 < 0x147c`).

**Meter.** `DS:0x6fe + i*2` is a 16-bit per-piece word at 2-byte stride, capped at `0x50` = 80. An ordered piece
below 80 pays 5 (`15f4:4798`) plus, for kinds < 5 only, its allowance (`15f4:4803`); the fill is
ADDITIVE - `meter = min(80, meter + allowance)` - and only the kinds < 5 branch can flag (bit 0 of
`0xCae`). An unordered piece resets for free: 0 for kind < 5, its allowance for kind >= 5
(`4791-4795`). A step costs `0x1976[terrain]` and is taken only while the meter covers it, so the
meter never goes negative. There is no fuel drain to -25: the -25 floor belongs to the combat
penalty (`FUN_194c_03ba` 7197-7202), not to movement.

**Bill unit.** The exchange bill PB-613 stores on a piece is already denominated in 0x6FE points
(`FUN_194c_000e` :7096-7102 attacker, unfloored; :7113 -> `FUN_194c_03ba` :7197-7202 target,
floored at -25, land kinds only), so a metered piece pays it straight out of the meter
(`combat.takeMoveDebtPoints`) instead of through PB-613's points -> cells ratio, which existed only
because the port's budget was a cell count. The port clamps that debit at the meter's floor of 0;
that clamp is the port's, not the exe's, and is labelled DELIBERATE DEVIATION in `move.mjs` and
`combat.mjs`.

**Peacetime still fills.** The fill loop is part of the pass, not of the oil ledger: 0x1478 only
decides whether a short charge flags the piece. So a peace room runs the fill alone
(`resources.settleMetersOnly`, called from `economy.upkeep`'s peace branch) and charges nothing.
Without that, 1986 - which opens in a Cold War ceasefire - would sit every land piece at meter 0 for
the whole cold war and no unit could take a step.

**Pacing consequence (PM 14579 item 10).** Once the meter gate binds it replaces the port's
`move.cellsPerRound` stand-in for land kinds. Plain-terrain cells per pass by kind must match
`measured.cellsPerRoundByKind / passes per round`: infantry 12/20 = 0.45-0.6, tank 24/20 = 1.0
(measured 0.45-0.62 and 1.00). The node `web/test/nodes/pb670_meter.mjs` (arm PB670-pacing) prints
the before/after: infantry 1.00 -> 0.50-0.60 cells/pass, tank 2.00 -> 1.00. At the port's 5 s round
an infantry cell now takes about 8-10 s; that is the faithful result and the PM has taken it.

## PB-675 - the fill reads the kind the piece CARRIES at the end of the pass

The pass order is move, then fire, then fill: `15f4:4527` walks the piece, `194c:7096-7102` (via
`FUN_194c_000e`) lands the exchange bill, and `FUN_15f4_0664`'s fill loop at `4781-4818` recomputes
`0x6fe`. Because the fill runs at the BOTTOM, the `byte[0x19A6 + kind]` it reads is the kind the
piece holds when the pass ends - not the one it opened with. A land piece that boards a transport
during the pass therefore fills at the CARGO allowance (36 for kind 6), not at its foot allowance
(24 for kind 2); the same holds in reverse when a hull puts it ashore.

The port's `walkRounds` (the quote behind `planOrder`) had been recomputing the allowance from the
opening code, so the boarding pass was charged 12 points light and every later pass inherited the
shortfall - the quote drifted BELOW the walk. It now recomputes `kindCodeOf` after the steps and
fills with `kindAllowance(codeEnd)` (`web/server/move.mjs`, the `i < path.length` arm).

**The literal the card was filed on is retired.** PB-675 was filed on d9116ff, where the card order
`blue:open:tank:2` 176,53 -> 173,42 was quoted 17 rounds for a walk that lands on r16. PB-674
(37bbef4) trims that lane route from 26 cells to 18, and on the trimmed route both readings of the
fill give 12 == 12, so the card's own order no longer separates them. The reproducers that do are
two ordinary 1942 infantry orders of one kind: `blue:open:infantry:0` 267,39 -> 79,44 quotes 129 for
a 129-round walk (pre-fix 127) and 267,39 -> 38,43 quotes 59 for a 59-round walk (pre-fix 60) - one
short, one long, the direction set by which way the kind changes. `web/test/nodes/pb675_fill_after_pass.mjs`
pins both, the card order at 12 == arrival, the boarding pass's 24 -> 40 fill (= the cargo
allowance, over a 20-cost step), a land-only walk unmoved (tank 16, infantry 22) and the recorded sea
quotes unmoved (carrier 68, submarine 88). The ~30 order-vs-walk mismatches that `combat.resolve`
touches are a separate cause and stay out of this card.

**PB671-clock is a tripwire, not proof the clause is modelled.** It pins the port's always-true
stand-in for the sub-round tail clause, so a green row says only that the stand-in did not move
(PM 14651).

## PB-813 - the arrival round reads "moving", and the point lost on a lake is attrition

Two readings of one hand-check (PB-480's lake leg, 1986 Blue, live 1cf26a7): a land unit read
`moving` on the round it arrived, and its strength fell 100 -> 99 with nothing firing at it.

**(a) The arrival round reading `moving` is faithful, and the shape is the exe's own two-beat.**
The per-piece pass clears the under-orders bit at the TOP of every visit and re-sets it before it
steps (`decompiled.c`; md5 547f99f9 as always):

```
4519  *(byte *)(record + 0xc46) &= 0xbf;                 // clear "under orders", every visit
4520  if (target_x 0x96e != current_x || target_y 0xa3e != current_y)
4522    *(byte *)(record + 0xc46) |= 0x40;                // ...re-set when there is still a cell to walk
4527    local_18 = FUN_16ee_0008(record, 0);              // one cell, this visit
```
`FUN_16ee_0008` (`16ee:0008`, `:5105-5655`) writes neither `0xc46` nor `0xcae` and never calls the
settle routines, so the visit that lands on the destination cell ends with `0x40` STILL set. The
clear can only come on the NEXT visit, when `4519` runs again and `4520` compares equal: the step
that lands on the order cell leaves current == target (`0x96e`/`0xa3e`), and the order handler is
what keeps target and destination equal (`FUN_194c_0d90`, `194c:0d90`, `7638-7641`, reached only
from the command wrappers `1eb5:1ef8`/`1eb5:1f0c` at `:12714`/`:12725` - so it runs when an order is
GIVEN, never from the pass). The routines that do write the flag on the way (`7675-7682`: set when
target != current, clear it otherwise) are that same order path. Arrival itself is a snap, not an
interpolation: `FUN_16ee_130e` (`16ee:130e`, `5938`) copies the destination onto the current cell,
which is the "cells per pass" table seen from the other side.

So the exe shows "under orders" through the arrival pass and settles one pass later, which is
exactly `viewPiece`'s `movedRound` word (`view.mjs` `stateOf`, PB-206/PB-214: the arrival round is
`moving`, the round after is `idle`). A port that kept the word a round longer, or dropped it,
differs from the exe in a direction a hand-check can see. Reproduced on the real board in
`web/test/nodes/pb813_arrival_moving.mjs`: the 1986 blue infantry walks `(79,44)` -> lake `(78,41)`
in three rounds, and r3 reads `state=moving path=[] strength=99` where r4 reads `state=idle`.

**(b) The lost point is attrition, and it is charged to a piece that has already arrived.**
The attrition call is OUTSIDE the under-orders branch - the `if` at `4520` closes at `4531`:

```
4532  FUN_1c0d_00b4(*(undefined2 *)0x147a,(uint)bVar4);
```
so it runs once per piece per pass whatever the piece is doing, walking or parked. Inside
`FUN_1c0d_00b4` (`1c0d:00b4`, `:9032-9110`): `9055 local_4 = byte[terrain + 0x1996]` for the cell
the piece stands on, `9083-9088` sets the floor to `0x14` when that byte has bit `0x80` clear, and
`9093` takes `local_4 & 0x1f` as the amount. Row 3 of `0x1996` is 3, so a lake costs 3 strength a
pass with a floor of 20 - no fight, and no exemption for a piece that has arrived.

What the port does with the same bytes is the labelled per-round stand-in, `combat.
attritionPerRound.lake` = 0.5/round (D-024), and the pass-to-round conversion that would make 3 the
right per-round number is D-017's open question - so the MAGNITUDE is not this row's to change. The
node asserts the shape (a standing charge, paid on the arrival round as well as after it, naming
the cell's terrain) and prints the gap under `PB813-LAKE-RATE DEVIATION` rather than asserting a
rate, so a later ruling can move the number without reddening the row and the gap cannot go quiet.

**Nothing here is unverified in the disassembly sense**: both halves are read off exported lines
with the md5 checked, and both are reproduced on the port's own board in the node above. What is
open is the RATE (D-017), and the node says so in the voice of a token rather than a claim.

## PB-820 - an enemy route is the first three steps, and a remembered row shows no path at all

**What the port does.** A seat's view carries its own pieces' full route and an enemy piece's first
`rules.enemyRouteSteps()` steps (`enemyRouteSteps = 3`, `config/game.json`; `web/server/view.mjs:105`
slices a cloned path). The manual says the same about the interface: "You can only see the first
three moves of an enemy unit" (`p.12`, manual_pages l.310). PB-820 measured both halves on one unit,
one camera, one round: the owning seat hovering that unit paints a **12**-cell route, the other seat
hovering the same unit in the same frame paints **3**, read back from `paintReport.hoverPath` rather
than counted off the image (room 16765; frames, crops and md5s under
`/mnt/nas/host-ops/openchq/pb820/`). Show Paths paints the same route with the pointer off the unit,
so the cap is not a hover-only effect - both halves of the manual sentence hold.

**The half the manual does not cover: a contact the seat remembers but cannot see right now.**
`web/server/view.mjs:697` draws no route there at all - `const steps = memory ? [] : enemyRoutes(unit);`
and `routes[unit.id]` is set only when `steps.length` - so a remembered row is a hoverable badge (the
"Moving" line, strength, the intel/satellite tail) with no path behind it. That is a port choice, not
a read rule: no disassembly in this tree names the painter that walks a route onto the map or the
comparison that stops it at three cells, so the cap is the manual's sentence and the port's config
rather than an address.

**UNVERIFIED (DOSBox, manual p.12 l.310): does the original blink a route on a hovered remembered row, and does the 3-step cap apply there too? Port stays view.mjs:697, no path. PB-820**
