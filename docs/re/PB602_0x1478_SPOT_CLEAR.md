# 0x1478 — the spot-byte clear that cannot run (PB-602)

**Card:** PB-602 (low, RE report, disassembly), cut by the PM at room 13513. It covers the
sentence in `docs/re/SIGHTING_MEMORY.md` §1 that a global at `0x1478` zeroes every spot byte
inside the tick. **Status: docs only. No product byte, and no port fix is owed — the clear
branch is unreachable from every call site of the ticker.**

Sources: `decompiled.c` at `/mnt/nas/projects/Command HQ/modern/docs/ghidra/export/decompiled.c`
(cited by FILE line number, the project's convention), the port tree at `ac58293`.

## 1. The instruction, exactly as the decompile shows it

The ticker is `FUN_194c_061c @ 194c:061c` (`:7299-7333`). Its per-piece body:

```
7318      bVar1 = *(byte *)(local_c + 0xc46);
7319      bVar2 = bVar1 & 7;
7320      if ((bVar1 & 7) != 0) {
7321        bVar2 = bVar2 + 1 & 7;
7322      }
7322      *(byte *)(local_c + 0xc46) = *(byte *)(local_c + 0xc46) & 0xf8 | bVar2;
7323      if (*(int *)0x1478 != 0) {
7324        *(byte *)(local_c + 0xc46) = *(byte *)(local_c + 0xc46) & 0xf8;
7325      }
```

`:7324` is the only map-wide spot-byte clear in the export: 137 textual references to `0x1478`,
29 of them writes, and exactly one of the 108 reads sits next to a `0xc46` mask-clear. The other
two `0xc46 = 0` sites (`:7268`, `:8635`) are single-piece removal paths (a destroyed/removed unit),
not a sweep. So §1's description of the instruction is right; what §1 could not say is whether it
ever executes.

## 2. It does not: both call sites of the ticker hold 0x1478 at zero

`FUN_194c_061c` has exactly two callers in the export.

1. **The war-room pass**, `FUN_15f4_0664 @ 15f4:0664`:
   ```
   4696    if (*(int *)0x1478 == 0) {
   4697      FUN_194c_061c();
   ```
   The tick is inside the `== 0` arm, so at `:7323` the word is 0 by construction. When a screen is
   up the pass skips the tick entirely — it does not tick-and-clear.

2. **`FUN_194c_1636 @ 194c:1636`**, the full sight recompute (`:8024-8058`: clears the site bits,
   re-runs the writer `FUN_194c_0832` for all 100 pieces, marks `0xd16` for spotted pieces, then
   `:8054 FUN_194c_061c()`). Its only caller is `FUN_1eb5_02b6 @ 1eb5:02b6`:
   ```
   11271    *(undefined2 *)0x1478 = 0;
   11272    *(undefined2 *)0xe37a = 0;
   11273    FUN_194c_1636();
   11274    *(undefined2 *)0x147c = 100;
   11275    uVar2 = *(uint *)0xc8cc;
   11276    *(uint *)0x1478 = uVar2;
   ```
   The word is zeroed two lines before the call and restored from `0xc8cc` two lines after it.
   `FUN_194c_1636` is called once in the whole export (`:11273`), so no other entry can carry a
   non-zero value in.

`0x1478` is not touched by any interrupt handler in the export: all 29 writes live in four ordinary
functions (§3). There is therefore no path on which `:7324` runs. The instruction is a guard that
the surrounding code has already made impossible.

## 3. The writers, and what the word is

| writer | address | writes | what the function is |
| --- | --- | --- | --- |
| `FUN_1eb5_0432` | `1eb5:0432` (`:11335`) | `:11450` `0x1478 = 0xc8cc & 0x7f` | the war-room pass; consumes the pending-screen word `0xc8cc` at the end of every pass |
| `FUN_1eb5_02b6` | `1eb5:02b6` (`:11243`) | `:11271` `= 0`, `:11276` `= 0xc8cc` | a screen-switch handler: takes a cell from the packet (`:11269-11270` → `0x148e`/`0x1490`), zeroes the word, forces the full sight recompute, restores the word |
| `FUN_20b1_01b6` | `20b1:01b6` (`:12901`) | `:13045 7`, `:13129 5`, `:13133 \|0x40`, `:13259 4`, `:13305 3`, `:13340 2`, `:13384 0`, `:13414/13440/13454 6`, `:13477 7`, `:13491 0`, `:13504 uVar6` | the front-end pass; `main_game_loop` calls it at `:23` before the play loop, and the block at `:12995-13050` zeroes every game global before `:13045` sets 7 |
| `FUN_20b1_2eea` | `20b1:2eea` (`:15051`) | `:15188 4`, `:15238 3`, `:15260 2`, `:15476 7`, `:15537/15562/15576 6`, `:15607 7`, `:15624 0`, `:15641 uVar13`, `:15652 0`, `:15714 5`, `:15718 \|0x40` | the modal-dialog routine (`param_2` is a string; each panel writes its own id, with `0x40` marking one class) |

The word is a **screen/mode id, 0..7 plus bit `0x40`**, requested through `0xc8cc` and applied by
`FUN_1eb5_0432`. The command word itself is written as `6` (`:11186`), `0x80` (`:11281`), `0x81`
(`:11317`), `5` (`:12480`), and as "same screen, force redraw" (`0xc8cc = 0x1478`, `:11367`;
`0xc8cc = 0x1478 | 0x80`, `:12483`). The rest of the 108 reads are mode gates on drawing, sound and
command dispatch — for example `:57` (`0x1478 < 2` opens the war-room update), `:4696`, `:7715`
(`== 0` before a repaint), `:8504`, `:10858` (`< 3`), `:11260`, `:11348`.

So the value is a property of *which screen is open*, never of a game event.

## 4. The event, named or UNVERIFIED

**Verdict: no game event triggers a spot-byte clear, in the exe as decompiled.**

- Not load, not new game, not war start: none of those write `0x1478`, and nothing else in the
  export clears `0xc46` map-wide. The new-game block (`FUN_20b1_01b6`, `:12995-13050`) zeroes dozens
  of globals one by one and never touches `0xc46`; the spot bytes of the previous game are simply
  overwritten by the setup that follows.
- Not era change: the message handler `FUN_1eb5_19a0 @ 1eb5:19a0` (`:12470-12487`) writes one byte
  into `0x19e` and then re-requests the current screen (`0xc8cc = 5` when the screen id is above 2,
  else "same id, redraw"). A screen id of 5 puts the pass into the "not tick" arm at `:4696`, so the
  counters **freeze and survive** the dialog; they are not cleared. (`0x19e` reads as a year/era
  index at `:4698-4700`, where `< 2` starts the seats at 10000, but its identity is outside this
  card and is not claimed here.)
- Other: the only writes that could arm `:7324` are the two temporary zero/restore pairs in §2, and
  both hold the word at zero across the call.

The closest true statement to §1 is: *the ticker carries a guard that would zero every spot byte
when a screen is up, and no reachable path ever presents it with a screen up — the war-room pass
skips the tick, and the recompute zeroes the word before it calls the ticker.*

## 5. The port side

There is no port line for this event because the exe has no event to mirror. What the port has, and
what it would answer if the branch were live:

| layer | port | behaviour |
| --- | --- | --- |
| round tick | `web/server/tick.mjs:167` (`for (const step of [advance, tickSatellites])`) | one `advance` per round |
| decay | `web/server/move.mjs:1661` `tickSpots(match)`, function at `:1229` | the exe's `+1 & 7`, delete at 0, per seat |
| new game | `web/server/rooms.mjs` room creation | `match` starts without `match.spot`; the first `spotOf` makes the map |
| load | `web/server/rooms.mjs:209` `unpackMatch` | `spot` is not packed, so a resumed room starts with no memory (PB-601 PORT DECISION, PM 13493 ruling 4) |

The port has no server-side screen state: client dialogs are cosmetic and rounds keep advancing, so
there is nothing to gate on. Porting the guard would mean sending "a dialog is open" to the server
and wiping both seats' contacts whenever one player opens the Buy panel — a behaviour the exe does
not exhibit, since its clear never fires.

**No fix, no node test, no mutant** — the card's third arm is conditional ("if the exe clears memory
on an event where the port keeps it"), and it does not. If a later disassembly shows a path into
`:7324` (for example a handler outside this export, or a jump into `FUN_194c_1636`'s middle), the
pin would be: a node test that names the event, a control that the memory survives a round without
it, and a mutant that drops the clear and reds the test.

## 6. Correction carried into §1

`SIGHTING_MEMORY.md` §1 said the global "zeroes every spot byte inside the tick itself", with `0x1478`
UNVERIFIED. The instruction is at `:7323-7324` as stated; its effect is nil. §1 now says so and
cites this report.
