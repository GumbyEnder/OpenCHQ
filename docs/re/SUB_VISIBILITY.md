# Submarine visibility — the manual, the exe, and the port (PB-593)

Source of the exe column: `decompiled.c`, the Ghidra export at
`/mnt/nas/projects/Command HQ/modern/docs/ghidra/export/decompiled.c`, re-read for this card. Every
line number below is a line in that file. Manual page numbers are the PRINTED page numbers in
`Command HQ/Manual.pdf`; the text was read from a `pdftotext -layout` extract, and the p.12/13
sentence was checked across the page break.

## The rule sentence, in the manual's own words

- **p.12**, the Sub Recon box: *"Submarines are always hidden from air and satellite scanning, and
  stationary subs can't be spotted on radar. The only way to find an enemy sub is if it moves within
  radar range of one of your units, enters one of your cities' dock areas, or if"*
- **p.13**, the end of that same sentence, verbatim: *"one of your units runs into it."* The rest of
  the paragraph is *"Transports are fragile when facing subs, so watch out for enemy sub activity in
  the Atlantic!"*
- **p.20**, Enemy Units: *"Submarines do not appear in the scan radius of enemy units. Subs are only
  revealed when they attack, or move into the fire range of an enemy unit."*
- **p.24**, Sea Combat differs from Land Combat: *"Submarines are hidden as long as they do not
  move; if they move, they can be spotted by a stationary enemy, and attacked normally. Once
  spotted, they can be seen at normal scan range. Otherwise, they attack and are attacked only when
  within two spaces of the enemy."*
- **p.24**, Air Recon: *"All active air units automatically carry out reconnaissance flights over
  the surrounding area, exposing all enemy units (except submarines) to view."*
- **p.29**, Satellite Recon: *"Within this radius, all enemy units are exposed except submarines."*

## How the exe does it (one mechanism, not five)

The exe keeps ONE piece of state: the low three bits of the unit flag byte `0xc46`. It is a DRAW
GATE and it reads in one direction: **byte `0` = erase/hidden** (the cell is repainted with the
ground under the piece, `FUN_2c85_0798` → `FUN_2c85_0652`, 23880-23892, so no sprite appears) and
**non-zero = the normal sprite** (the same `FUN_2c85_0144`, 23593-23620, that a live unit takes).
Neither `1` nor `6` is a "memory" state: the writer seeds `1` for a sighted surface unit and `6` for
a sighted submarine, and every pass ages the low bits `+1 & 7`, so what is drawn is whatever the byte
holds while it is non-zero (`2..7` on the sighting round and after). The map is drawn from that
byte and nothing else:

- `FUN_194c_061c @ 194c:061c` (decompiled.c 7297-7333) ticks every live piece's counter `+1 & 7`
  each war-room pass (`:7315-7322`) and repaints the cell when "is it non-zero" flips (`:7326-7329`).
  So a sighting decays back to hidden after at most seven passes — the exe's version of p.24's
  "once spotted, they can be seen at normal scan range".
- `FUN_188b_027a @ 188b:027a` (6523-6538) and `FUN_188b_02be @ 188b:02be` (6542-6555) are the draw
  gate: state `0` sends the cell to `FUN_2c85_0798` → `FUN_2c85_0652` (23880-23892), which repaints
  the ground UNDER the piece — the piece is not drawn. Any non-zero state sends it to
  `FUN_2c85_0144` (23593-23620), which draws it. Two globals override the gate: `0xe948`, the
  Show-Who toggle (`:10411-10441`), and `0xe296`, the reveal-all switch.
- `FUN_194c_0832 @ 194c:0832` (7395-7549) is the writer. The war-room pass calls it once per piece
  (`FUN_15f4_0002`, call at `:4542`); it walks all 100 slots, skips its own side (`:7487`), takes a
  radius from the per-kind table at `DS:0x195b` (`:7494`, indexed through `DS:0x194c`; the table's
  seven values are **UNVERIFIED** — they are data, not code), and writes `1` — or `6` when the target
  is a submarine (`:7500-7502`) — when `FUN_188b_0216`'s squared distance (`:6494-6519`, X wrapped at
  320) is `<=` that radius (`:7517-7520`).

## AC2 — what the exe actually tests, with no choice made for it

p.12 says "radar range"; p.20 says "fire range". The exe tests **one distance against a submarine
target and it is not the viewer's radar table**:

| viewer | submarine target | radius actually tested |
| --- | --- | --- |
| land or air (kind < 7) | not moving (`0xc46 & 7 == 0`), no orders | `2` (`:7503-7505` → `:7514`) |
| land or air | not moving, orders queued, viewer standing still | `0` — **cannot be spotted at all** (`:7505-7506`) |
| land or air | moving (`0xc46 & 7 != 0`) | `2` (`:7512-7515`) |
| sea (kind >= 7) | not moving, orders queued, viewer standing still | `10` (`:7509`) |
| sea | anything else | its own `DS:0x195b` radar value |
| submarine | a target with no orders | `10` (`:7495-7497`) |

`FUN_188b_0216` returns a SQUARED distance, so `2` is the boat's own cell and its eight neighbours —
the same ring p.24 calls "within two spaces" for submarines' fighting. The exe therefore never runs
the p.12 radar test against a submarine; the only distance it uses is the contact ring (with the two
sea-viewer exceptions above). This is what the code tests, reported as such; which of the manual's
two phrases governs the port is a ruling, not something this card picks.

The attack clause has its own test, and it is a MESSAGE, not a reveal: `FUN_194c_000e @ 194c:000e`
(7020-7293) at `:7116-7121` fires only when the shooter is a submarine, its `0xc46` state is still
`0` and its settle counter `0xd16` is `0`; it then calls `FUN_194c_02e6 @ 194c:02e6` (7137-7171),
which emits the spotted/engaged line (`:7166`) and stamps `0xd16 = 10` (`:7169`). The spot state is
not written by the attack path — an attacked boat is on the screen because the sweep above already
finds it inside the contact ring.

## The rows

| # | rule (manual) | exe | port | verdict |
| --- | --- | --- | --- | --- |
| 1 | p.12 stationary subs can't be spotted on radar | `FUN_194c_0832` 7495-7516 caps a submarine target at `d²<=2` for a land/air viewer; `FUN_194c_061c` 7315-7332 decays the spot byte; the gate is `FUN_188b_027a` 6523-6538 | `view.mjs:182` (`subHidden`) withholds a still boat from ordinary sight; `view.mjs:72` is the radius | **PASS** |
| 2 | p.12-13 "or if one of your units runs into it" | contact writes `6` at 7500-7520; combat is the same pass | `move.mjs:1019` (`completeAsEngage`) and `combat.mjs:529` set `fighting`, which `view.mjs:182` reads | **PASS** |
| 3 | p.12 "enters one of your cities' dock areas" | **UNVERIFIED** — no test pairing a submarine with a dock/site subtype was found in the export | was absent; added at `view.mjs:161-169`, consulted at `view.mjs:182-183` | **DEVIATION, fixed** |
| 4 | p.20 "revealed when they attack" | `FUN_194c_000e` 7116-7121 + `FUN_194c_02e6` 7137-7171: a line and `0xd16=10`, no spot write | a boat that fires has `fighting` set (`combat.mjs:529`), so `view.mjs:182` shows it | **PASS** |
| 5 | p.20 "move into the fire range of an enemy" vs p.12 "radar range" | ONE test: the contact ring `d²<=2` for a land/air viewer; radar only from a sea viewer and only after the boat moves (table above) | a moved boat is shown to every non-air viewer at the VIEWER's own per-class radius (PB-762: `rules.mjs` `insideSight`/`sightRadius2`, config `sightRadius` -> `combat.measured.value.rangeMatrix.classes` column 5 - infantry/tank 26, cargo 10, submarine 17, cruiser 26, carrier 37, dist-squared; aircraft keep the `sightCells` = 8 Chebyshev stand-in). Graded by `pb762_perclass_sight` and `pb875_sub_visibility_guard` arm (b) | **DEVIATION, reported not changed** (see below) |
| 6 | p.24 "once spotted, they can be seen at normal scan range" | `0xc46 & 7` is a counter: set to 1/6, ticked `+1 & 7` per pass at 7315-7322, back to hidden after ~7 passes | sighting memory mirrors the counter (PB-734, PM 15272): per-seat snapshot seeded 1 (6 for a submarine), `+1 & 7` per tick, two tick call sites per port round (`tick.mjs` pass + round); a surface piece is drawn for six values, a submarine for one, a re-sighting re-seeds. Graded by `pb734_sight_memory` and `pb875_sub_visibility_guard` arm (c) | **FIXED (PB-734)** - the deviation is retired; the ROUND figure stays R-02's |
| 7 | p.24 air recon exposes all enemy units "except submarines" | same sweep: the submarine cap is applied to EVERY viewer, so an aircraft's large `DS:0x195b` radius is capped at 2 against a boat (7500-7520) | `view.mjs:195-198` skips a submarine for an aircraft; a cruiser still sees a moving boat (control arm (b)) | **PASS** |
| 8 | p.29 satellite exposes everything "except submarines" | **UNVERIFIED** — satellites live in their own array (`match.satellites`); no piece-level reveal routine was found in the export | `satellite.mjs:477` refuses a submarine at the producer, and `view.mjs` never invents a stamp | **PASS** |

## What changed, and what did not

Changed (one product line, plus its tests; the memory row followed in PB-734):

- The dock door (row 3). A dock is a water cell carrying its port's owner (`board.mjs:236-252`,
  PB-355), so "one of your cities' dock areas" is a dock site owned by the reader standing under the
  boat. It answers with ORDINARY SIGHT's weight: the concealed era's gate still stands in front of
  it, and the intel bar and satellite reach a boat on their own terms.
- The memory (row 6). PB-734 mirrored the exe's counter - six tick steps for a surface unit, one for
  a submarine, per seat, as a snapshot (see the timing below). It moves sight pins, so it is graded
  by `web/test/nodes/pb734_sight_memory.mjs` and `pb875_sub_visibility_guard.mjs` arm (c) rather
  than tuned. The table row above still carried the pre-PB-734 "no sighting memory" port
  column; PB-875 re-marks it FIXED.

Not changed, on purpose — it needs a ruling before a product byte moves:

- **Row 5 (the radius).** The exe's ring is `d²<=2` for a land/air viewer; the port gives a moved
  boat to every non-air viewer at that viewer's own class radius (PB-762 re-based this from the old
  8-cell box, so this section's earlier "8 cells for every viewer" reading is stale). The sea
  viewers' radii are now the exe's own 0x195b figures (PB-762 measured them), so what stays open is
  the land viewer's ring - contact or class radius - and it is the exact "radar range vs fire range"
  question AC2 told this card not to decide. The radius stays UNVERIFIED against the original
  (R-45); `pb875_sub_visibility_guard.mjs` arm (b) pins what the port does, not what the exe did.

### Row 6's timing, read (PB-728), corrected (PB-734, PM 15272)

The timing is not a clock and not a per-seat array. It is a 3-bit modulo-8 counter in the unit flag
byte, and the lines that own it are:

- **write** `FUN_194c_0832` `:7500-7502`: a sighted target gets `1`, a sighted submarine `6` (the
  low three bits, so `6` starts the same decay); the write replaces the low bits, so a re-sighting
  RE-SEEDS and never increments - continuous contact never ages out;
- **tick, same pass** `FUN_194c_1636` `:8054`: runs AFTER the writer in the pass that painted the
  piece, so the value a player sees in the round of the sighting is already `2` (a sub: `7`);
- **tick, per round** `FUN_15f4_0664` `:4697`: the second call site, the same `+1 & 7`;
  `FUN_194c_061c` `:7307-7321` is the body (`bVar2 = bVar1 & 7; if (bVar2 != 0) bVar2 = bVar2 + 1
  & 7;`), repainting only when the zero/non-zero test flips (`:7326-7329`);
- **clear** the wrap to zero, the `0x1478` gate (`:7323-7325`: when `*(int *)0x1478 != 0` the low bits
  are cleared outright - the "no memory" film/setup mode), and death `FUN_194c_0486` `:7268`
  (a destroyed piece's `0xc46` byte is zeroed).

Read as a rule: a sighting written in pass P is drawn for **six** tick steps - the values `2..7` -
and is hidden on the 7th; a submarine, seeded `6`, is drawn for **one** (`7`) and gone on the next.
The earlier reading ("drawn through P+6, hidden on P+7, at most seven passes") counted the seeded
`1` as a drawn value and missed the same-pass tick. Manual p.24's "once spotted, they can be seen at
normal scan range" is therefore a six-step memory for a surface unit and a one-step memory for a
boat, not a whole-match one and not seven passes. No DOSBox leg is needed for the counter; a leg is
needed only for how many passes an original round holds (R-02's cadence leg), because that is what
turns tick steps into rounds.

The port mirrors both call sites (`tick.mjs` calls `view.tickSightMemory` after `advance` and at the
end of the round) and keeps the memory PER SEAT as a snapshot `{n,x,y,strength}`, so a remembered
piece is drawn where it was last seen, never at its live cell. At this port's cadence one round is
one pass, so the two call sites age the counter twice a round: a surface unit lasts the writing
round plus one more and is hidden in the third - a ROUND figure that stays UNVERIFIED until R-02
says how many passes an original round holds. `web/test/nodes/pb734_sight_memory.mjs` grades the
counter values, the re-seed, death, and the `0x1478` gate; arm (f) grades the round arithmetic at
this cadence and is labelled UNVERIFIED in rounds.

**What the original painter does with a remembered entry: it draws it NORMALLY (PB-740).** There is
no second style for a memory. The gate is one test on the byte and nothing else - **byte 0 =
erase/hidden, non-zero = the normal sprite** (`FUN_188b_027a` :6522-6538): a piece whose
`0xc46 & 7 == 0` goes to `FUN_2c85_0798`, which calls `FUN_2c85_0652` with the piece's own cell
(23880-23892) and repaints the ground under it; any non-zero state goes to `FUN_2c85_0144`
(23593-23620), the same draw routine a live unit takes.
`FUN_188b_02be` (6542-6555) is the mirror-image caller of the same two routines. So a remembered
unit is not dimmed, hatch-marked or otherwise marked out - it is the unit's sprite, at the unit's
cell, for as long as the counter is non-zero (the `0xe948` Show-Who and `0xe296` reveal-all globals
sit above the gate and are the only overrides). The port's page draws the payload the same way: one
piece row is one badge, and a remembered row is a row.

`tests/e2e/pb740-sight-memory.mjs` grades that end to end. Loopback: a crafted saved war puts blue's
cruiser 8 cells off a red destroyer, both seats human; RED orders its destroyer away between rounds
2 and 3, and the leg reads the live cell back from the server's own debug room - so "drawn at the
last-seen cell, not the live cell" is measured against the live cell, never assumed - then requires
the memory to end inside the counter's span and measures the ink (`getImageData`) at the remembered
cell before and after it expires. `--sight=off` runs the same fixture with the `0x1478` branch on,
where those arms must go red. Live (`--live`): Solo to Two-Player hands red's seat to a second leg
account, so red's OWN wire is the witness for the live cell while blue's wire is the filtered one;
`--expect=absent` is the pre-ship control, where a contact that is ordered away must leave blue's
wire at once.

## PB-593b: the own-harbor half, ruled HIDDEN (PM 13798)

The PM's live hand-check at 205b2f8 read the door from the wrong end: it bought a blue submarine at
blue's own Dock 146,30, switched to red and expected to see it. Manual p.12 l.329 - "The only way to
find an enemy sub is if it moves within radar range of one of your units, **enters one of your cities'
dock areas**, or if one of your units runs into it" - makes "your" the READER, so an enemy boat in MY
harbor shows and a boat tied up in its OWN harbor does not. The 205b2f8 rule (`inOwnDock` asking the
dock's owner to equal the reader) is therefore right, and the ship needs no product byte: the PM
withdrew PB-593b and accepted PB-593 on the live 71. What survives from the card is a pin: arm (d)'s
last block builds the PM's exact repro from the real 1942 rows (dock:146,30 / blue / port 9) and
asserts the boat stays hidden from red, with a cruiser at the same cell and witness as the control so
the arm cannot pass by hiding everything. The real site rows carry kind "dock" and the side as the
owner, so nothing about the served shape was ever involved.

## The pin

`web/test/nodes/pb593_sub_visibility.mjs` — one arm per row above, each with the control that keeps
it honest:

| arm | asserts | control |
| --- | --- | --- |
| (a) | a still boat at the radar edge is absent from the payload, its route, and the JSON text | a still surface hull at the same cell is present |
| (b) | the same boat with one ordered step is present | — |
| (c) | a MOVING boat stays hidden from a ready aircraft, and a satellite pass stamps the hull but not the boat | the same moving hull is revealed by the same aircraft, and the hull IS stamped |
| (d) | a boat standing on the reader's own dock is present | a neutral dock, the other side's own dock, a dock one cell away, and the concealed era all leave it hidden |
| (e) | a boat with `fighting` set is present | — |

`web/test/mutants/pb593_sub_visibility_mutants.py` — six mutants, one per arm except (c), which has
one per producer (view and satellite). All six are RED-AS-REQUIRED; the clean tree is green.