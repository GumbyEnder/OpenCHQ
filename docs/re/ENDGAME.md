# End of game: the exe's three endings, and where the port answers them

Source: `decompiled.c` (Ghidra export,
`/mnt/nas/projects/Command HQ/modern/docs/ghidra/export/decompiled.c`, 49,686 lines) and
`CHQ_unpacked.EXE` (sha256 `e8f1fac5a88ffc1a`). DS offset -> file offset is `+0x328b0`
(DS:0x011C = file 0x329cc).

The original ends a war three ways: **every capital**, **nuclear winter**, **resignation**.
There is no fourth ending and no per-turn sweep.

## 1. Capitals: capture-driven, all capitals, subtype < 3

`FUN_1c0d_000c @ 1c0d:000c` (decompiled.c **8980-8999**, file 0xF6DC) is the whole test:

```c
local_6 = 0;
while (true) {
  if (0x53 < local_6) return 1;                 // walked all 84 site bytes -> the side holds them all
  bVar1 = *(byte *)(local_6 + 0x1102);          // site byte: subtype = &7, owner = &0xC0
  if (((bVar1 != 0) && ((bVar1 & 7) < 3)) && ((bVar1 & 0xc0) != param_1)) break;
  local_6 = local_6 + 1;
}
return 0;                                        // one live capital is not the side's
```

So the predicate is **`byte != 0 && (byte & 7) < 3 && (byte & 0xC0) != side`**. It is not
`subtype == 1 || subtype == 2`; on the shipped era arrays every nonzero subtype-0 byte is absent,
so the two forms name the same sites (PB-619 pins that equality and the empty subtype-0 set).

Exactly two call sites, both in the site-capture handler `FUN_1c0d_02ce @ 1c0d:02ce`
(decompiled.c **9113-9265**):

- **9223** (capturer is the local player): `if ((2 < uVar11) || (check == 0)) { ... } else
  FUN_259b_055e(0xf0,...); *(word*)0x1550 = 2;`
- **9237** (capturer is the opponent): same shape, `0xf1`, `*(word*)0x1550 = 3;`
- **9261**: `if (*(int*)0x1550 != 0) { FUN_35a3_1446(); *(word*)0xe296 = 1; FUN_1eb5_0cc4(); }`

`uVar11` is the captured site's subtype (`&7`), so a non-capital capture (`subtype > 2`) never
runs the check. The handler is entered from arrival/occupy code, not from a round or phase
boundary (Q32, `docs/re/MOVEMENT.md`): the war ends on the capture itself. Message ids 0xf0/0xf1
resolve through the catalogue at DS:0x5052 to DS:0x4dc5 "We triumphed over villainy!" and
DS:0x4de1 "Our noble quest was lost!" (see PB-619's note for the catalogue base).

Port: `web/server/tick.mjs:106-119` (`checkWin`) requires every capital in `match.capitalSet.list`
to carry one holder and returns null on a missing or neutral one; `tick.mjs:291-300` runs it
**only** for `capture` events whose site is in the set; `tick.mjs:306-325` writes
`winReason = {kind:"capitals", side, siteId, name, from, round}`. `decisiveCapture`
(`tick.mjs:129-149`) walks the round's captures backwards and names the capture whose removal
leaves the winner short. `web/server/capitals.mjs:27-37` builds the set with `type === 1 || 2`;
`web/server/view.mjs:575-610` exposes `result.reason`/`result.lastCapital`, and
`view.mjs:675-683` (`resultNote`) prints "… fell at round N".

Manual p.5: “The object of any scenario of Command HQ is to capture all of the Capital Cities on
the map.” p.16 (concealed scenario): “you must first find his capital before you can win!” — the
port's concealed capital list is the same rule, not a second one.

## 2. Winter: 10 detonations, `rnd(100) < 100 / (20 - n)`

`FUN_1eb5_0eae @ 1eb5:0eae` (decompiled.c **12007-13722**, roll at **12193**):
`9 < count && rnd < 100 / (20 - count)` sets the winter flag; 10 is the threshold, 5 draws the
warning sprite. The ending is a **loss for both sides** — no winner. Port: `late.mjs:904-918`
writes `winReason = {kind:"nuclear_winter", side:null, detonated, round, chance, roll}` and sets
`match.winner = null`; `nukes.mjs:90-94` is `100/(divisor-n)`.

Open: PB-594 (`979107b`, BUILD ACCEPTED 13468) decodes the `n >= 20` edge (16-bit divisor wrap
=> 0, and `n == 20` is DOS's divide error). That commit is **not an ancestor of `origin/web`**
(`git merge-base --is-ancestor 979107b origin/web` rc 1 at 74a2186), so the live port still
clamps to the labelled EXTRAPOLATION of 100 at `n >= 20`. PB-618's winter arm grades the ending
at n = 19 (chance 100), not the edge.

## 3. Resignation: event 0x0f, subcode 1

The transmitted-event table is at **DS:0x1a68**, 4-byte far pointers, indexed by event code
(the dispatcher reads `*(word*)(code*4 + 0x1a68)` at decompiled.c 11569). Entry **15 (0x0f)**
is `1eb5:18de`:

`FUN_1eb5_18de @ 1eb5:18de` (decompiled.c **12436-12492**), `cVar1 = event byte+1`:

- `cVar1 == 0` — an Intel Scan (charges price byte `0x2e20`, the 11th price, and prints id 0xe7
  "Enemy doing intel scan" to the non-actor). See `docs/re/INTEL_PEACE_GATE.md`.
- `cVar1 == 1` — resignation: the resigning side's opponent is told (`0xfc` "We resigned" /
  `0xfd` "Opponent resigned", catalogue at DS:0x5052 + id*2), then `*(word*)0x1550 = 5` when the
  resigning side is the local player else `4`, and `0xe296 = 1` (12452-12470). Codes 4/5 map
  onto the 2/3 end-screen rows in `FUN_259b_06f0` (decompiled.c 18856-18870), i.e. win/loss.

Port: `web/server/lobby.mjs:1034-1040` writes `winReason = {kind:"resignation", side, round}`;
`view.mjs:575-610` returns `reason:"resignation"`, `lastCapital:null`, and names the ender. A
resignation invents no capital.

## 4. What is not an ending

`*(word*)0x1550 = 1` is the pre-end/pause state (menu abort paths at 9994/10005 and
`FUN_1eb5_1870` 12421), not a fourth outcome. The port's `ceasefire`/`abandon`/`disconnect`
reasons are port decisions for a networked room: they are outside the 1990 exe's vocabulary and
are not counted as manual victories.

## 5. The pin

`web/test/nodes/pb618_endgame.mjs` (one arm per ending plus the capture-only rule):

1. the **file** predicate is read before any launch draw: `capitalRows` equals the exe's
   `byte != 0 && (byte & 7) < 3` on 1918 (3), 1942 (6), 1986 (4) and 2023 (none), and no nonzero
   subtype-0 byte exists in any era (the only site class where the two rules could disagree);
2. 2023's launch draw is pinned by seed: the file is still empty, `openMatch(..., {seed:7702})`
   names `[17,35]` (blue 17, red 35), and the room's seeded re-roll (`seedOwners`, same seed,
   seeded pool - PB-607) lands `[27,8]` with subtype 1/2 written on the match's sites, never on
   the era file;
3. a board where every capital is already one side's but no capture happened this round does
   **not** end; a non-capital capture (1942 site 2, subtype 3) does **not** end;
4. taking the last red capital ends it with `reason:"capitals"`, `lastCapital` = the capture
   that completed the set, and `resultNote` naming it;
5. a neutral capital blocks both sides;
6. n = 19 detonations end it by `nuclear_winter`, winner null, both sides lose;
7. a resignation carries `reason:"resignation"`, names the ender, and has no `lastCapital`.

Mutants (`web/test/mutants/pb618_endgame_mutants.py`, one per side, both must go red):

- **M-1 file side**: `isCapitalType` becomes `type <= 2`, so absent subtype-0 rows count as
  capitals and `capitalRows` leaves the exe predicate -> arm **a**.
- **M-2 runtime side**: `applyCapitalSubtypes` writes 2 for blue / 1 for red, so the drawn
  sites no longer carry the exe's side+1 -> arm **b**.

The `[17,35]` pair is the draw at the pinned seed, not a claim that the bare draw is the served
set: `seedOwners` re-rolls with the same seed against the seeded pool, which is why the served
pair is `[27,8]`. Both are asserted.

No product byte changes. If the PM rules the port should differ anywhere, that is a separate card.
