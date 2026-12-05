# PB-599 — the sea-name picker: UNVERIFIED (bounded pass, frodo 13629)

Status: **UNVERIFIED RE report.** One bounded pass, three checks, all run against a single fresh
import of `CHQ_unpacked.EXE`. No producer, no formula, no index path. The port keeps the short form.
Written 2026-12-05 by game.

Image: `/mnt/nas/projects/Command HQ/modern/extracted/exe/CHQ_unpacked.EXE` (256848 bytes, MZ,
cparhdr 0x360). Address form below is `seg:off` as Ghidra prints it, physical = seg*16+off; the
flat image has one `ram` space, so every address is also a file-addressable offset through the map
recorded in `ghidra-probe/pb599b/NOTEBOOK.md` §2 (data side: file = 0x328b0 + DS offset).

## 1. The block

27 sea names, contiguous NUL-terminated, DS 0x4832 ("North Atlantic") .. 0x4990 ("Sea of Japan"),
i.e. `3f2b:4832..4990`. "Mediteranean" occurs twice, at ordinals 179 and 201 — a real duplicate in
the exe, not a harvest artifact. Exactly one copy of each name exists in the file (`Atlantic` at
file 0x370e8 and 0x370f7 only; no second table, no fixed-width array, no data-file copy).

## 2. The table

DS:0x502c = file 0x378dc, a little-endian u16 table of DS offsets; entry i resolves at
file 0x328b0 + table[i]. 177..203 land on the printed index exactly. Entries 0/1 = " BLUE"/" RED ",
4..7 = "ocean"/"docks"/"ocean"/"lake", 205..221 the message ids around ours. So it is a general
label/message catalogue with the 27 seas as its last block, not a place table.

## 3. The id mapping

177..203 = the seas. 216 = "Our sub engaged in the " (DS 0x4a8e), 217 = "Enemy sub spotted in the "
(DS 0x4aa6). Sibling entries in the same block: 218..221 = "Show blue"/"Show red"/"Show both"/
"Show common"; and elsewhere "unit spotted" (DS 0x4e7d), "Enemy carrier spotted in the " (DS 0x4ec4).
The catalogue is a message table indexed by id; the sea clause is id 217 followed by a sea id.

## 4. The four measured negatives (citable, with artifact paths)

All four are positives-as-negatives: each is a completed scan with a recorded hit count, not a grep
that returned nothing and was interpreted.

1. **No referencing functions for three sea names.** FindStringRef over "North Atlantic",
   "Persian Gulf", "Sea of Japan" → functions = 0 for all three; the composers at DS 0x4a8e/0x4aa6
   also resolve with functions = 0. Artifact: `ghidra-probe/pb599/` (fresh import 2026-12-05).
2. **No immediate anywhere inside the name block.** FindImmRange over DS 0x4700..0x4a00 (all
   operands, Scalar or Address): hits = 0. Artifact: `ghidra-probe/pb599b/imm.txt` (`/* immediates
   in [4700,4a00) hits=0 */`).
3. **No immediate anywhere over the composers either.** PB599ImmRange over DS 0x4700..0x4b00 on the
   fresh import: hits = 1, and it is not a reference to the block — `20b1:1210 MOV word ptr
   [0x157e],0x4aab`. 0x4aab is a *timer preset*, not a pointer (see §6). Artifact:
   `ghidra-probe/pb599i/imm4700_4b00.txt`.
4. **No data word holds the table base.** The whole file scanned for the u16 0x502c: 19 byte-pair
   hits, every one in the code image and every one a coincidence of the shape `b8 xx 2c 50`
   (`mov ax,0x2cXX ; push ax`) — none of them a base reference; zero occurrences at file >= 0x328b0,
   i.e. no pointer table, no cell, no initialiser stores 0x502c anywhere in the DS data image.
   Artifact: `ghidra-probe/pb599i/rawcheck.txt`.

Out of the record, as ruled: the segment-reference sweep keyed on the address-space name is a tooling
miss and is not evidence in either direction.

## 5. The probes that were run, and the instrument each used

One Ghidra session per run, `CHQ` project, `-noanalysis` on the existing fresh import (12.1.4,
headless). Scripts in `/home/gumbyender/tools/ghidra_scripts/` and copied to `evidence/pb599/`.

**(1) Consumer side — PB599Probe.java (instruction sweep + decompiler).** Every instruction operand
carrying a scalar equal to 216 or 217, decompile the containing function:
- hits = 3, all masks, none a message id: `194c:02a2 AND AL,0xd8`, `35a3:13e2 AND AX,0xd8`,
  `3711:167d AND AL,0xd8`. There is no `PUSH 0xd9` / `MOV AX,0xd9` anywhere in the image, so neither
  composer id is ever passed as an immediate.
- The composers themselves are reached by no address immediate (§4.2/4.3) and by no recorded
  reference. Result: the "second argument at the call site" frodo's probe (1) asks for **has no call
  site in this image**. Nothing to walk back. Artifact: `probe1_consumers.txt`, `probe1_decompiled.c`.

**(2) The base, raw code view — PB599Probe.java (scalar operands + ReferenceManager).** Every
instruction operand equal to 0x502c / 0x578c / 0x32dc, plus every recorded reference whose target
offset is 0x502c:
- scalar hits = 3, **all three inside FUN_20b1_01b6, all three the SIDE OPTIONS menu**:
  `20b1:088e PUSH word ptr [0x502c]`, `20b1:0a2f PUSH word ptr [0x502c]`,
  `20b1:0cba PUSH word ptr [BX + 0x502c]` where `BX = [0x19c]*2`.
- recorded references to offset 0x502c: **0**.
- 0x578c: 0 hits. 0x32dc: 2 hits, both in code, not table accesses.
- Site C is fully attributed: the consumer is `FUN_23aa_012e` (same physical address as the
  decompiler's `2000:3bce`), whose arguments at the call site are `2, [0x5018], 0, 0x1c2a,
  table[[0x19c]]`; 0x19c is the SIDE (13624), and the format strings are DS 0x5018 = "8@A@ SIDE
  OPTIONS:" and DS 0x501c = " SIDE OPTIONS:". So the only indexed read of the catalogue in the
  image labels BLUE/RED on the side-options menu. It is not a sea lookup.
- Full listing: `sites_20b1.asm` lines 51, 202, 414.

**(3) The bound — PB599Probe.java (cmp/sub/and immediates 27 / 204 / 177 / 0xc3).** hits = 8, all
attributed, none a catalogue bound:
- 6 × `CMP word ptr [0xefee],0x1b`. 0xefee is the key code just read by FUN_2757_0329 (compared to
  0x59 'Y', 0x20 space, 0xf tab, 0x84a/0x84b/0x84d extended arrows). 0x1b is **ESC**, not 27 entries.
- 2 × `CMP AX,0xc3` in FUN_2ffd_018c. That function contains no catalogue access (§5.2 lists every
  function that does), so 0xc3 there is not the table's bound.
- 204 and 177: no cmp/sub/and hits at all.
- Artifact: `probe3_bound.txt`.

**Stop rule applied.** Probe (1) did not yield a producer; (2) is non-zero but every hit is resolved
to the side-options menu, and (3) is non-zero but every hit is resolved to the ESC key scan or an
unrelated drawing constant. Taken together the three checks say the same thing: **in this image the
catalogue base 0x502c is read only by the SIDE OPTIONS menu, so no code path can turn a sea index
into a sea name.** That is the measured negative the card closes on.

## 6. New facts this pass (worth keeping)

- **0x157e is the countdown timer, not a text pointer.** It is drawn by a routine that divides it by
  0xeee/0x27d/0x40 and paints digits (decompiled.c ~30733), and RE_E4 already measured it counting
  down. So `MOV [0x157e],0x4aab` is a *timer preset* of 19115 ticks. The 0x4aab = " sub spotted in
  the " coincidence is exactly that — a coincidence of two constants, and it is NOT a string
  reference. This kills the last static lead and is why the scan in §4.3 is reported as one timer
  write, not one consumer.
- **No pointer to the catalogue anywhere.** Not in code (§5.2), not in data (§4.4). The base is
  reachable only as a literal, and the only literals are the three menu sites.
- **The unpacked image is complete for code**: MZ header cparhdr 0x360, single `ram` space to
  `HEADER::000035ff`; there are no overlay files in `extracted/exe/` (one file only).

## 7. What does not move

PB-452a / PB-461 keep the short form regardless of everything above (frodo 13629, and 11873/11900).
PB-455 step 3 stays a closed negative (10 pairs over 7 oceans, best fit 3/10). Nothing ships on this
card; no branch, commit or pin is expected from it.

## 8. The named DOSBox experiment (the fresh instrument frodo asked to be named)

Static analysis is exhausted for this question: the picker is invisible to a literal scan, and there
is no pointer to walk. The instrument that answers it is the runtime, and the harness exists:

`/mnt/nas/host-ops/openchq/re-e4/` — `ree4-walk.sh <era> <side> <opp> <tag>` starts Xvfb `:99` +
DOSBox and walks to a live war room; `ree4.py <pid> sample <secs> [interval]` reads DGROUP through
`/proc/<pid>/mem` anchored at the STARTING MONEY string (same method as `re-e5/re5-live.py`).

Experiment, one session, bounded:
1. Start a 1986 or 2023 room and drive the sub contact in a **known ocean** (force it: place a sub
   adjacent to an enemy unit so a detection message fires in round 1).
2. Sample DGROUP DS 0x4700..0x4f00 at 1 Hz across the contact; diff against a control sample taken
   one round earlier with no contact. The composed status line appears in the diff; a copy of the
   sea name in a buffer that is not the catalogue block names the render path.
3. Sample the same window for a 27-entry cursor: a u16 that steps 177..203 (or 0..26) in the frames
   around the message is the picker's index, and the byte that holds it is then set with a
   conditional write under the same harness to find its producer.
4. If the diff shows the sea name never leaves the catalogue block, the composition is a straight
   pointer copy of the catalogue entry and the picker is the game's ocean id -> id+177 arithmetic,
   which is testable by sampling the ocean-id cell for the cell the sub sits in.

If the picker still matters after that, it is a fresh card with this runtime instrument — not a
re-run of this static pass.

## 9. Reproduce

```
cd /home/gumbyender/agents/game/ghidra-probe
analyzeHeadless . CHQ -process CHQ_unpacked.EXE -noanalysis \
  -scriptPath /home/gumbyender/tools/ghidra_scripts \
  -postScript PB599Probe.java /home/gumbyender/agents/game/ghidra-probe/pb599i
analyzeHeadless . CHQ -process CHQ_unpacked.EXE -noanalysis \
  -scriptPath /home/gumbyender/tools/ghidra_scripts \
  -postScript PB599ImmRange.java 4700 4b00 .../probe_4700_4b00.txt
```

Logs: `ghidra-probe/pb599i-headless.log`, `pb599i-imm3.log`. Scripts in `evidence/pb599/`.
