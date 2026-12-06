# PB-624 — which function picks string index 177..203 from a cell (sea names)

Card: strings 217/274 (`Enemy sub spotted in the …`, `Enemy carrier spotted in the …`) print a sea
name from the 27-entry block 177..203 of the DS:0x502C table. PB-455 ruled out the CMPWRLD.DAT
run-list readings (rooms 11846/11848) but never found the lookup. Find the function and line, or
list the candidates ruled out. **Report only; the short forms stay.**

Source: `decompiled.c` md5 `547f99f909c3e6dc737f71219cefc207`, image `CHQ_unpacked.EXE`
(256,848 B, sha256 `e8f1fac5…`). File offsets below are the raw image offsets the disassembly
uses; Ghidra linear = file offset + 0x3600.

## Result: UNVERIFIED. The lookup is not reachable by static xref, and the CMPWRLD reader is not it.

## What CMPWRLD.DAT actually is (new, and it closes the last CMPWRLD road)

**Loader: file 0x212a0-0x21388.** It opens `cmpwrld.dat` (name at file 0x35625 = DS:0x2d75, mode
`rb` at 0x2d72) and allocates two far buffers:

- 0x212ce-0x212dd: `0x440` bytes (544 words) at `ds:0xdb30` — the record offset table.
- 0x212f8-0x21307: `0x2a3a` bytes (10,810) at `ds:0xc386` — the record blob.
- 0x2131b-0x2134e: reads 544 words (`cmp [bp-4],0x220`).
- 0x21355-0x21377: reads 0x2a3a bytes.

**Readers: the map painter at 0x1bbf4-0x1be0c.** Both record loops (0x1bbf4-0x1bccb and
0x1bcd4-0x1bda8) resolve `blob = table[idx] + ds:0xc386` (0x1bc09-0x1bc14 / 0x1bce9-0x1bcf4 and
0x1bdc3-0x1bddb), then:

- 0x1bc21 / 0x1bd04: read one byte into the "first span" flag;
- 0x1bc2d / 0x1bd0d: read the next byte as a **count**, `x += count` (0x1bc38 / 0x1bd18);
- 0x1bc3b-0x1bc40 / 0x1bd1b: `count == 0xFF` means "do not toggle the flag";
- 0x1bc68-0x1bcc2 / 0x1bd30-0x1bd85: call the span writer `0x2cdc:0x4ca` with a **colour** byte
  (`8` or `0xf`, 0x1bc6e/0x1bc74 and 0x1bd36/0x1bd3c) and a width (`3` or `1`).

So the CMPWRLD record decode produces horizontal colour spans for the map picture. Its output is
two colours and a length; no value in 177..203 leaves these functions and nothing here touches the
string pool. That is the reader PB-455 was missing, and it is the map renderer, not a sea lookup.
The run-list hypothesis is dead a third way: the real reader parses colour runs.

## The message buffer, and how lines are composed (new, reusable)

- Table entry **167** of DS:0x502C holds `0x4750` — the current-message buffer, the 226-byte blank
  run immediately before `North Atlantic` at DS:0x4832. The table words confirm it
  (165 `0x4741`, 166 `0x474b`, **167 `0x4750`**, 168 `0x47a1`).
- Code reaches the buffer through the table word, not the literal: `push WORD PTR ds:0x517a`
  (0x517a = 0x502C + 2*167) at 0x1129e / 0x112b3 / 0x112c3 / 0x112d9 and 0x171b5-0x171f0. A static
  search for `0x4750` finds nothing; searching the table-word address 0x517a finds all of it. That
  is the xref technique that works here.
- Appends are `call 0x29ca:0x1f6e` (strcat into the buffer). The status-line composer at
  0x11277-0x112e9 shows the shape: append template `0x1a0f`, append `[bx+0x51e0]` (table entry
  218+selector), append template `0x1a13`, append `[bx+0x4fea]` (player name by side).
- The text renderer 0x1906e prints `[bx+0x5052]` = pool entry **id + 19** (0x5052 = 0x502C + 38).
  So a 0xCB passed there is pool entry 222 (`Waiting for opponent...`), not 203 (`Sea of Japan`).
  Confirmed against the strings; this is the trap that makes `mov ax,0xcb` look like the sea id.

## Candidates ruled out for the 177..203 lookup

1. **CMPWRLD.DAT records.** Reader found (loader 0x212a0, painter 0x1bbf4-0x1be0c); output is
   colour spans, no id. No 320- or 136-row grid in DGROUP (PB-455), and no 27-value grid below.
2. **An immediate base.** `mov ax,0xb1` exists once (0x3cc9) and `mov ax,0xcb` twice
   (0x11433, 0x19e7c), but none feeds a sea-block read: 0x3cc9 goes to a 0x159b overlay call,
   0x11433 to the same overlay, and 0x19e7c to the display renderer (pool entry 222). None is near
   a cell read or a cell-derived index.
3. **The string table base.** DS:0x502C is referenced literally exactly three times: 0x1499e and
   0x14b3f (`push ds:0x502c`, era/player resource setup) and 0x14dca (`push [bx+0x502c]`,
   `bx = ds:0x19c << 1`, the player side). None indexes it by a sea id, and the message path uses
   the buffer word 0x517a, not the base.
4. **REGIONS.DAT.** 184 records × 20 bytes: ten big-endian words, a label point plus a quad
   (docs/re/REGIONS.md). It yields territory region ids 0..183, never 177..203. The per-era
   `CBR-REGN.DTn` files are ASCII region-assignment lists, not a sea table.
5. **A 27-entry geometry table.** Swept the whole image for 27 consecutive 8-byte records that look
   like rectangles (x1 < x2 <= 320, y1 < y2 <= 136): **0 windows**. Swept for 27 consecutive
   (x, y, stringId) triples with x <= 319, y <= 135 and at least 20 ids in 177..203: **0 windows**.
6. **A 27-value byte grid.** Every 27-byte window whose values are all <= 26 (112 found) sits in
   code/data at 0x34147 and similar, has no map geometry, and none is referenced as a grid.

## Why static is exhausted, and the named next step

The sea id reaches the table through a runtime value (PB-455), and the two static carriers — a
stored grid or an immediate base — are both absent. The remaining locus is the contact-message
composer: something appends a 177..203 name to the prefix (217/274) from the contact's cell. The
buffer is now located, so that composer is catchable:

1. Live DOSBox: write breakpoint on the message buffer `DS:0x4750`, fire one contact line, and take
   the call stack — the strcat caller is the contact composer.
2. Walk one frame up: read the argument that selects the sea name and the cell it was derived from.
   Note the 0x112xx pattern (template, table word, template) — the sea composer will look the same
   with a different table base near 0x51DA/0x51E0.
3. Then re-run PB-455's ten pairs against that routine instead of against a stored table.

Until that lands the port keeps the short forms and the cell→sea half of 217/274 stays
unimplemented. No product change.
