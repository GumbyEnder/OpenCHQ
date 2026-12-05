# PB-610 — the per-tick move crawl: the pass cursor, not `DS:0x011C`

Read 2026-12-05 against `docs/ghidra/export/decompiled.c` (49,686 lines) and the table bytes in
`modern/extracted/exe/CHQ_unpacked.EXE`.

Branch: `pb610-move-crawl`, docs-only, cut off the PB-609 tip.

## 1. The routine that advances a piece one cell per tick

`DS:0x011C` is **not** it and never was — it is the per-terrain path-COST table (docs/re/T016_TERRAIN.md
s1, `pathCostFor()` in the port). The crawl is the war-room **pass cursor**:

| Role | Function | Address | decompiled.c |
|---|---|---|---|
| the per-tick entry; one unit slot per call, speed-gated | `FUN_15f4_0002` | `15f4:0002` | 4369-4605 |
| one cell for the current piece (checks terrain, boards, spends) | `FUN_16ee_0008` | `16ee:0008` | 5105-6000 (size 1558) |
| refills `0x6fe` when the cursor wraps | `FUN_15f4_0664` | `15f4:0664` | called at 4593 |
| next waypoint / arrival | `FUN_16ee_107a`, `FUN_16ee_0dfc`, `FUN_16ee_130e` | `16ee:107a`, `16ee:0dfc`, `16ee:130e` | 5845-6000, 5755-5843, 5929-5952 |

The tick path, line by line:

```
:4386  if (*(char *)0x3e91 != 0) return;            // a tick countdown; nonzero = no work this tick
:4390  *(char *)0x3e91 = 7 - *(char *)0xc700;       // speed byte -> the countdown (speed 6 also uses &0xf)
:4428  *(char *)0x3e91 = (7 - *(char *)0xc700) * 20  // a paced slot (the 0x154e branch)
:4506  *(uint *)0x147a = byte[0x0de2 + 0x147c];     // ONE slot: cursor -> unit record
:4527  local_18 = FUN_16ee_0008(0x147a, 0);          // ONE cell for that piece
:4589  points -= byte[0x19a6 + kind] >> 1;           // spend, only when the cell landed (local_18 & 1)
:4592  *(int *)0x147c += 1;                          // next tick, next slot
:4593  if (99 < *0x147c) FUN_15f4_0664();            // 100-slot pass complete -> refill 0x6fe, new shuffle
```

So a **tick advances one unit slot**, not one cell: the crawl is a 100-slot pass and every piece gets
its turn once per pass. A piece takes at most **one cell per pass** — the loop at 4579-4585 is the
only way to take a second, and it is gated on `kind >= 5` and `points > 19` (see s2).

## 2. Steps per cell, pacing, arrival

**Points and cost.** `0x6fe` holds per-piece move points, refilled from `byte[0x19a6 + kind]` when the
pass wraps (4782-4813). One cell costs `byte >> 1` (4589). The dump (`0x19a6`, file 0x34256):

```
00 0c 18 00 00 24 24 28 28 28        kinds 0..9
     12 24        36 36 40 40 40
```

| kind | points | cost/cell | cells per pass | arithmetic |
|---|---|---|---|---|
| 1 infantry | 12 | 6 | **1** | 6 left < 20 |
| 2 tank | 24 | 12 | **1** | 12 left < 20 |
| 3 entrenched infantry | 0 | — | 0 | cannot move; a move reverts it to 1 first (`:4523`) |
| 5/6 transport cargo | 36 | 18 | **1** | 18 left < 20: the second cell is refused |
| 7 submarine, 8 cruiser, 9 carrier | 40 | 20 | **2** | 20 left > 19: the 4579-4585 loop runs `FUN_15f4_0dda` again |

The multi-cell loop, verbatim shape:

```
:4579  if ((points < 0x14) || ((status & 0xf) < 5)) goto LAB_15f4_055d;
:4585  do { ... } while (local_18 != 0 && !(flags & 8) && !(flags & 0x10) && 0x13 < points
                         && FUN_15f4_0dda(...) == 0);
```

That is the whole story of "the crawl": **no fractional movement, no interpolation.** A piece is on a
cell or the next cell, and the visible crawl comes from the pass cadence, not from a per-tick sub-step.

**Pacing.** The countdown `0x3e91` is speed-derived (`7 - speed`, or `(7 - speed) * 20` in the paced
branch), which is exactly the measured pass rate: 11 / 16 / 63-64 passes per 129.2 s round at speeds
1 / 3 / 6 (MOVEMENT.md "Pass rate by speed"). Nothing in the dump carries a per-kind pacing byte for
land: the kind only sets the budget, and a 12-point infantry unit and a 24-point tank both walk one
cell per pass.

**Arrival.** `FUN_16ee_0dfc` compares current (0x1b6, 0x286) with destination (0x426, 0x4f6); when they
match it calls `FUN_16ee_107a(piece, 0)`, which either addresses the next waypoint (`0x3356/0x3484`) or,
with none left, calls `FUN_16ee_0dce`: set flag 0x10, place the piece at the destination
(`FUN_16ee_130e`, which also wraps x at 0x140 = 320), set target = destination, clear 0xb76. A failed
cell (blocked, no route) leaves the piece where it is and costs nothing — `local_18 & 1` is the gate
on the spend.

## 3. The port, compared

`web/server/move.mjs` `advance()` (the round loop at 772-800) walks **one step per round**, with a
step whose ground costs beats only taken on the second round; `walkRounds()` runs the same loop to
quote an arrival. `rules.cellsPerRound` gives a piece N cells per round.

| exe | port | verdict |
|---|---|---|
| one cell per pass per piece, pass = 100 slots, cadence from the speed byte | one step per round (round = `roundSeconds`, speeds[] ramp) | **labelled deviation** (D-017; `config.move.roundSeconds`), not this card |
| terrain cost is a BEAT (mountain 2 measured, forest 1) | `crawlPace.beats` mountain 2 / forest 1 | **matches** the measured T-016 Q5 table |
| transports (kind 5/6) = 1 cell/pass, same as land | `cellsPerRound.transport = 2`, i.e. SLOWER than infantry's 1 and than a hull's 3 | **disagrees**, but the whole `cellsPerRound` block is tagged `STAND-IN, UNMEASURED` |
| warships (7/8/9) = 2 cells/pass, twice a transport | `warship 3`, `submarine 3` vs `transport 2` | ordering right (ships > transports), ratio wrong (2:1 exe vs 3:2 port) |
| `DS:0x011C` is path COST, read on entry | `pathCostFor()` | **matches** |
| arrival is a snap; no fractional position | step granularity is a whole cell | **matches** |

So the port's *shape* is right and its *rates* are a stand-in. The one line that is now demonstrably
wrong against the dump is `cellsPerRound.transport: 2` — the exe moves a loaded transport exactly as
fast as a foot unit (both one cell per pass), while the port makes cargo half-speed on land-relative
terms and slower than the infantry it carries. That is a playability-tuned number with its own owner
(D-017 / the speeds ramp), so this card changes no product byte; it records the arithmetic and names
the follow-up.

## 4. What this card changes

- `docs/re/MOVEMENT.md` gains "The per-tick crawl (PB-610)" with the table and lines above.
- `config/game.json` `move.cellsPerRound.source` gains the exe arithmetic beside the stand-in, so the
  next tuning pass starts from a measured ordering rather than only the manual's p.9/p.21.
- No behaviour change. A rate change needs a DOSBox leg at a fixed speed (the PB-599 RE-E4 instrument)
  and the owner's playability call.

## 5. UNVERIFIED

- The 2-cells-per-pass figure for kinds 7/8/9 is **arithmetic from the dump**, not a measurement. The
  measured tables in MOVEMENT.md (carrier kind 6, tank kind 2) do not distinguish it, and the live
  pass-cursor sampler counted passes, not cells. A DOSBox leg that counts cells for one cruiser over
  one round would settle it.
- `FUN_15f4_0dda`'s body was not read line by line; it is attributed by position inside the 4579-4585
  loop as the second-cell call. If it turns out not to move a piece, the 2-cells row is wrong.
- Whether the 0x3e91 countdown is decremented by the timer ISR or by the main loop was not read; the
  cadence is measured (11/16/63-64 passes per round), the mechanism is inferred.
