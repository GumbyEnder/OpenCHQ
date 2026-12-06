# PB-622: the winter roll at n >= 20 - no guard, unsigned 16-bit divide

Source: `decompiled.c` (Ghidra export,
`/mnt/nas/projects/Command HQ/modern/docs/ghidra/export/decompiled.c`) and
`CHQ_unpacked.EXE` sha256 `e8f1fac5a88ffc1a1875fc3b73f8446168f6fb33e9f692c0615520c4aef1e2da`.

The roll is `rnd < 100 / (20 - n)` (decompiled.c **12193**). The question is the divisor: is there
a guard or clamp before it, and what does the exe do at n = 19, 20 and 21?

## The instruction

File **0x13604-0x13611** (function `FUN_1eb5_0eae @ 1eb5:0eae`, decompiled.c 12007-13722):

```
0x13604  b8 64 00        mov ax,0x64          ; 100
0x13607  99              cwtd                 ; DX:AX = 100
0x13608  b9 14 00        mov cx,0x14          ; 20
0x1360b  2b 0e 8c 14     sub cx,[0x148c]      ; cx = 20 - n   (16-bit, no clamp)
0x1360f  f7 f1           div cx               ; DX:AX / CX, UNSIGNED
0x13611  89 46 f8        mov [bp-8],ax        ; quotient = the chance
```

`div`, not `idiv` (`f7 f1` vs `f7 f9`): the division is **unsigned**. The `sub cx` is a 16-bit
wrap, not a saturating subtract, and nothing between the count and `sub` clamps it.

## No guard, no clamp

`0x148c` is the global detonation count. Every reference in the export:

| line | read/write | what it does |
|---|---|---|
| 4772 | read | the payday gate `5n <= roll` (PB-156) |
| **12036-12039** | read + **write** | the only increment: `n = n + 1` when a strike is recorded, then the record is stored at `0x140a + 2n` / `0x1432 + 2n` |
| 12193 | read | the winter roll (this card) |
| 12198-12199 | read | the from-5 warning sprite |
| 14836, 15857 | read | the same roll inside `FUN_20b1_2adc @ 20b1:2adc` (two `case 2` arms; called at 13418, 13481, 15541, 15611) |
| 13007, 15438 | write 0 | reset (a new war) |
| 20941-20957, 21245-21246, 31747 | read | display / summary walks |

So there are **three** divide sites with the identical expression: 12193 and the two arms of
`FUN_20b1_2adc` at 14836 and 15857. None is preceded by a clamp; the only pre-test is
`9 < n` (12193, 14836, 15857 all keep that guard via `in_BX < 0xf6` / the `9 <` compare).

The roll value `0x1488` is also unclamped where it matters: its only writer is
`FUN_15f4_0598` (**4629**), which reduces a random byte with `while (99 < v) v -= 100`, so
`0x1488` is always **0..99**.

## The three outcomes

- **n = 19** — divisor `20-19 = 1`, quotient 100; `roll < 100` with roll in 0..99 is **always
  true**. The 19th detonation always ends the war by winter (a loss for both). This is why the
  port's n=19 arm is a control, not a chance case.
- **n = 20** — divisor `0`; `div cx` with CX=0 raises the CPU's divide error (#DE), which DOS
  vectors through INT 0. With no handler installed the program is terminated with the runtime's
  divide-overflow abort. The exe does **not** have an n=20 outcome in game terms: it faults.
  (Whether the shipped game installs an INT 0 handler is not visible in this export; the fault
  itself is.)
- **n = 21** — `sub cx` wraps: `0x14 - 21 = 0xFFFF`, divisor 65535; `100 / 65535 = 0`; `roll < 0`
  is false. No winter, and none at any higher n either (the divisor only grows: 65535, 65534, …).
  This is the "negative divisor" question answered: it is **unsigned**, so the chance is 0, not
  negative and not 100.

Reachability of n = 20: at n = 19 the roll is certain, so a normal one-strike-at-a-time game
never gets to 20 - the war has already ended. It takes two detonations resolving between checks
(e.g. two strikes recorded before the pass reaches 12193) to land on 20. That is the one thing
this note cannot decide from the export, and it is the DOSBox leg: fire until the count reads 20
and see whether the exe aborts or the count is never observed at 20.

## The port

`web/server/nukes.mjs:87-93` (`winterChancePercent`) returns `left <= 0 ? 100 : 100 / left`, and
`web/server/late.mjs:906-918` rolls against it from `winterFrom()` (config 10). Live, that means:

| n | exe | live port (`74a2186`) |
|---|---|---|
| 19 | quotient 100 with roll 0..99, so winter is certain | 100 (certain) |
| 20 | divide error (abort) | 100 (certain) |
| 21 | 0, never winter | 100 (certain) |

So the port is **wrong at both 20 and 21**, and in opposite directions from each other: it is
certain where the exe faults and certain where the exe can never winter again.

The fix is already cut and build-accepted but **not in web**: PB-594 `979107b` (BUILD ACCEPTED in
room 13468; `git merge-base --is-ancestor 979107b origin/web` rc 1 at dfbba85) changes
`winterChancePercent` to return 0 for `n >= 20` and marks only `n == 20` as the EXTRAPOLATION.
That rule matches the exe exactly at 21 and is the honest port choice at 20 (a port does not
reproduce a crash). Two corrections to that commit's own text, not to its rule:

- the accepted 979107b's comment said the wrapped divisor was "65416.."; the wrap is `65536 - (n - 20)`,
  so 65535 at n=21 (65416 would be n=140). The quotient is 0 either way. The shipped stack carries this
  correction: c326b55's parent 53fe403 is the patch-id-identical restack, and the comment-only follow-up
  on this branch (after c326b55 landed) rewrites that one line so the served tree reads the right formula.
- its note calls the whole range `n >= 20` decoded and only `n == 20` an extrapolation - which is
  right; the 65416 was the only wrong number.

## The pin, and why this card has none

A node arm that pins the port to the exe rule cannot land on the current tree: the live port
returns 100 at 20 and 21, so such an arm is red by design, and an arm that pins the current
100 would enshrine the deviation the card exists to expose. PB-594's own
`web/test/nodes/pb594_endgame.mjs` already carries the arm (19 winters, 20 and 21 do not, on
every seed) and reds against live.

So this is the card's **UNVERIFIED** outcome: the arithmetic is decoded, the port fix exists as
`979107b`, and the missing piece is the reachability of the 20th detonation - the DOSBox leg.
Ruling needed: merge 979107b (with the 65416 comment fixed) as part of the gate stack, or re-cut
it on the gated tip.

No product change in this commit. Report only.
