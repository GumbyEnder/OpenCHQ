# Which unit classes write the 0xc46&7 sight-memory counter

PB-742 ruling (PM 15308). Static read of `docs/ghidra/export/decompiled.c` (md5 547f99f9). No product
code changed by this card.

**Which export the cites read.** Every line number below is that md5. A second export of the same exe
(md5 5c7b185c on the PM box) carries the same code shifted by about nine lines, so every cite also
gives a function-relative offset: `+N` = N lines below that function's
`/* ==== FUN_x @ seg:off ==== */` header. Take the header, add N, and the statement is the same one on
either export. Line numbers alone were the defect PM 15380 §5 caught.

## Ruling

**Every unit class writes it. The class check is not an admission test - it happens later, and the only
class-dependent branch changes the SEED for kind 7 (submarine).**

Writer: `FUN_194c_0832` (194c:0832, size 965), the spot sweep for one observer piece (`param_1`).
Offsets are from its header at `decompiled.c:7395`.

- `:7486-7487` (+91..+92) - admission: `local_1a = *(byte *)(local_1e + 0x906)` then
  `if ((local_1a != 0) && ((*(byte *)(local_1e + 0x906) & 0xc0) != local_16))`. A record is considered
  when its kind byte is non-zero AND its owner bits (`0x906 & 0xc0`) differ from the observer's. No
  per-class test: land, sea and air records all pass this line.
- `:7488` (+93) - `local_1a = local_1a & 0xf`: the kind is masked for the branches that follow, i.e. the
  code distinguishes classes AFTER admission.
- `:7499-7501` (+104..+106) - the only class-dependent seed: `local_14 = 1`, `if (local_1a == 7)` then
  `local_14 = 6`. Kind 7 is the submarine, so a sub is remembered with a different starting value, not a
  different admission rule.
- `:7521-7522` (+126..+127) - `if (4 < local_1a) local_12 = 1`: the kind also raises a caller-facing
  flag for the higher classes. Still not an admission test.
- `:7520` (+125) - the write: `*(byte *)(local_1e + 0xc46) = (byte)local_8 & 0xf8 | (byte)local_14`.

So the card's question lands on its second shape: **one predicate covers every class and the class
check happens later**. "Ships only" is wrong, and "ships and submarines only" is also wrong - the sub
is a seed value, not a gate.

## The reader

`FUN_194c_061c` header at `:7297`; offsets from there.

- `:7316-7332` (+19..+35) - the aging loop over all 100 unit records, skipping a zero kind byte.
  `bVar2 = bVar1 & 7`; if non-zero, `bVar2 = (bVar2 + 1) & 7` (`:7319-7321`, +22..+24); written back at
  `:7322` (+25) with `& 0xf8`. `:7323-7325` (+26..+28) is the `0x1478` gate: when set the low bits are
  CLEARED instead of aged. `:7326-7329` (+29..+32) calls the repaint when the zero/non-zero state flips
  and sets `0xe38e` - a repaint, not a second memory.
- `FUN_188b_027a` header at `:6523` (+7..+13) - the painter's gate, one direction only: counter `& 7 == 0`
  and the piece is not the viewer's own with no scan armed (`0xe948`, `0xe296`) → `FUN_2c85_0798` at
  `:6533` (+10, ground repaint). Otherwise `FUN_2c85_0144` at `:6536` (+13) - **the same draw routine a
  live unit goes through**. A remembered contact is not dimmed, not a ghost sprite, not a second painter.
- `FUN_188b_02be` header at `:6542` (+7..+10) - the same pair of routines from the other side of the
  update, test inverted; it is the erase path the flip at `:7326` triggers, reading the same low bits.

The writer has three call sites, not one:

- `FUN_194c_1636` (header `:8024`, +17..+22) walks the 100 unit records and calls `FUN_194c_0832` for
  every non-zero one at `:8043` - once per OBSERVER RECORD, not once per pass; that loop is `:8041-8046`.
  The same function calls the reader `FUN_194c_061c` at `:8054` (+30) and stamps `0xd16 = 10` on units
  whose counter is live at `:8049-8050`.
- `FUN_15f4_0002` (header `:4367`, +175) calls `FUN_194c_0832(*(undefined2 *)0x147a, 0)` at `:4542`: one
  call for the single piece named at `0x147a`, with `param_2 = 0`, immediately before it reads the
  `0xbde` byte the site pass writes at `:7462`.
- `FUN_15f4_0664 :4697` (+32, header `:4665`) is the per-round aging caller of the reader, not of the writer.

## The 0x1364 table: same counter shape, different array (out of this card's scope)

The same function, one pass earlier (`:7459-7484`), walks a **site** record array, `0x1e` (30) slots
based at `0x1364` with coordinates at `0x130a`/`0x1346` and a hide/relocate flag at `0x1382`. Its
admission is the identical test - kind byte non-zero, owner bits `0xc0` differ (`:7466-7467`, +71/+72) -
and it writes `& 0xf8 | 1` (`:7471`, +76): seed 1 for every class, no sub seed, so there is no class rule
to rule on there. One cross-write does land on the unit counter: a spotted site carrying bit 8, with the
observer not kind 7 and inside range, raises the OBSERVER's own `0xc46` counter to `& 0xf8 | 5`
(`:7477-7479`, +82..+84) - a site rule on the unit counter, not a class rule. The site array itself is
cleared, not aged: `FUN_194c_1636` masks every non-zero `0x1364` record with `& 0xf8` at `:8034-8036`
(+10..+12).

Ruling: **out of scope for PB-742** - the card is about the unit counter at `0xc46`. But it is the same
counter shape over a different array in the same sweep, so a later card that asks about site memory
starts here instead of re-deriving it.

## Gap against PB-734

**No gap.** `web/server/view.mjs tickSightMemory` iterates `match.pieces`, skips the observer's own
side, and seeds `{n: 1, x, y, strength}` - `n: 6` for a submarine - for every enemy unit `liveSight()`
accepts. No class filter there either, and the painter side (`seenReason` → the same `viewPiece` row a
live unit uses) matches `FUN_188b_027a :6536`. So PB-734 is a complete port of the writer, not a
partial one.

Not covered here, and not needed for this card: the passes-per-round figure (R-02's DOSBox leg,
untouched), and the peace/concealment gates on the same writer (`:7323-7325` for `0x1478`), graded on
the port side by PB-746 arm (i).

## Experiment handed to PB-743

None. Every claim is a static read with a function and line span; no DOSBox entry is owed, so nothing
is added to the runbook's scope at filing.
