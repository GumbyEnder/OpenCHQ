# Which unit classes write the 0xc46&7 sight-memory counter

PB-742 ruling (PM 15308). Static read of `docs/ghidra/export/decompiled.c` (md5 547f99f9). No product
code changed by this card.

## Ruling

**Every unit class writes it. The class check is not an admission test - it happens later, and the only
class-dependent branch changes the SEED for kind 7 (submarine).**

Writer: `FUN_194c_0832` (194c:0832, size 965), the spot sweep for one observer piece (`param_1`).

- `:7486-7487` - admission: `local_1a = *(byte *)(local_1e + 0x906)` then
  `if ((local_1a != 0) && ((*(byte *)(local_1e + 0x906) & 0xc0) != local_16))`. A record is considered
  when its kind byte is non-zero AND its owner bits (`0x906 & 0xc0`) differ from the observer's. No
  per-class test: land, sea and air records all pass this line.
- `:7488` - `local_1a = local_1a & 0xf`: the kind is masked for the branches that follow, i.e. the code
  distinguishes classes AFTER admission.
- `:7500-7502` - the only class-dependent seed: `local_14 = 1`, and `if (local_1a == 7) local_14 = 6`.
  Kind 7 is the submarine, so a sub is remembered with a different starting value, not a different
  admission rule.
- `:7521-7523` - `if (4 < local_1a) local_12 = 1`: the kind also raises a caller-facing flag for the
  higher classes. Still not an admission test.
- `:7520` - the write: `*(byte *)(local_1e + 0xc46) = (byte)local_8 & 0xf8 | (byte)local_14`.

So the card's question lands on its second shape: **one predicate covers every class and the class
check happens later**. "Ships only" is wrong, and "ships and submarines only" is also wrong - the sub
is a seed value, not a gate.

## The reader

- `FUN_194c_061c :7316-7329` - aging over every live record with a non-zero kind byte:
  `bVar2 = bVar1 & 7`; if non-zero, `bVar2 = (bVar2 + 1) & 7` (`:7319-7321`); written back at `:7322`
  with `& 0xf8`. `:7323-7325` is the `0x1478` gate: when set the low bits are CLEARED instead of aged.
  `:7326-7329` calls the repaint when the zero/non-zero state flips - a repaint, not a second memory.
- `FUN_188b_027a :6530-6536` - the painter's gate, one direction only: counter `& 7 == 0` and the piece
  is not the viewer's own with no scan armed (`0xe948`, `0xe296`) → `FUN_2c85_0798` (ground repaint).
  Otherwise `FUN_2c85_0144` at `:6538` - **the same draw routine a live unit goes through**. A
  remembered contact is not dimmed, not a ghost sprite, not a second painter.
- `FUN_188b_02be :6542-6550` - the same pair of routines from the other side of the update, test
  inverted; it is the erase path the flip at `:7326` triggers, reading the same low bits.

Second writer call site: `FUN_194c_1636 :8054` calls `FUN_194c_0832` once per pass with the same
observer table; `FUN_15f4_0664 :4697` is the per-round aging caller.

## Gap against PB-734

**No gap.** `web/server/view.mjs tickSightMemory` iterates `match.pieces`, skips the observer's own
side, and seeds `{n: 1, x, y, strength}` - `n: 6` for a submarine - for every enemy unit `liveSight()`
accepts. No class filter there either, and the painter side (`seenReason` → the same `viewPiece` row a
live unit uses) matches `FUN_188b_027a :6538`. So PB-734 is a complete port of the writer, not a
partial one.

Not covered here, and not needed for this card: the passes-per-round figure (R-02's DOSBox leg,
untouched), and the peace/concealment gates on the same writer (`:7323-7325` for `0x1478`), graded on
the port side by PB-746 arm (i).

## Experiment handed to PB-743

None. Every claim is a static read with a function and line span; no DOSBox entry is owed, so nothing
is added to the runbook's scope at filing.
