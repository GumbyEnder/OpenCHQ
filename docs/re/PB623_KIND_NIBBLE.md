# PB-623 — what writes the 0x906 kind nibble on transport load and unload

Card: Q35. `docs/re/MOVEMENT.md:454` records idx 35 reading kind **6** during the measured rounds
and kind **2** after them. Find the writer of the `0x906` kind nibble on embark/disembark, give the
before/after values, and say whether the port's kind on load/unload matches. **Report only.**

Source: `decompiled.c` md5 `547f99f909c3e6dc737f71219cefc207` (the copy `AI.md` cites).

## Answer: the walk step writes it, not an order handler

**Writer: `FUN_16ee_0008` (`16ee:0008`, decompiled.c 5107-5754), the per-cell walk routine.**

There is no separate embark/disembark function and no separate order. The nibble flips inside the
step that actually moves the piece, driven by the terrain of the cell it is entering:

- Entry reads, decompiled.c 5128-5129:
  `bVar6 = *(byte *)(param_1 + 0x906) & 0xc0` (side), `bVar2 = *(byte *)(param_1 + 0x906) & 0xf` (kind).
- **Load (+4), 5277-5283.** After the step has committed (`1 < local_1c`) and the destination
  terrain is read (`local_16 = get_terrain_type(local_4, local_8)`, 5276):
  if `bVar2 < 5` and `local_16 < 3` (the water classes), then at **5279**
  `*(char *)(uVar5 + 0x906) += 4`. If the piece has arrived at its ordered destination the same
  branch calls `FUN_16ee_0dfc(uVar5, 4)` at 5282 — that is the arrival/notice hook, **not** the
  writer.
- **Unload (-4), 5306-5308.** In the `else` of `bVar2 < 5`, when the entered cell is land
  (`local_16 > 2`) and `bVar2 < 7`, at **5307** `*(char *)(uVar5 + 0x906) += -4`.

Before/after values, low nibble:

| land kind | afloat (in the water) | writes |
|---|---|---|
| 1 infantry | 5 infantry in a transport | 1 -> 5 at 5279, 5 -> 1 at 5307 |
| 2 tank | 6 tank in a transport | 2 -> 6 at 5279, 6 -> 2 at 5307 |
| 3 entrenched infantry | never | the per-pass driver rewrites 3 -> 1 at 4523-4525 before `FUN_16ee_0008` runs (PB-609) |
| 4 no unit | — | unused slot |
| 7/8/9 sub, cruiser, carrier | never cargo | `bVar2 < 7` in the unload guard and `bVar2 < 5` in the load guard exclude them |

The guards are what make it a cargo flip rather than a general kind bump: only kinds below 5 load,
only kinds 5 and 6 unload, and only on a real cell transition.

## A second writer does the same flip on placement

`FUN_1ac5_12da` (`1ac5:12da`, decompiled.c 8910+) teleports/resets a unit to `(x, y)`: it writes
`0x426/0x96e/0x4f6/0xa3e` (position and destination), clears the record's flags, then re-derives
the kind byte at 8953-8959:

- 8955-8956: `kind = table[0x2e21 + class(kind)] | (old & 0xc0)` — the class map at `0x1a01`.
- 8957-8959: if `kind < 5` and the terrain it was placed on (`0x836`) is `< 3`, `kind += 4`.

So a land piece *placed* onto water reads as cargo immediately, without walking. Callers include
the unit-setup loop at 8075 and the reset paths at 11842 / 12949 (destination `0xff`).

## Q35, resolved

idx 35 read **6** while the measured rounds ran and **2** after. That is this pair: 6 = a tank in a
transport (afloat), 2 = the same tank back on land. The after-read is a disembark, not an unstable
field and not a second identity — provided the unit's last move took it onto a land cell; if it had
ended the rounds afloat it would still read 6.

Caveat: `MOVEMENT.md:454` also records idx 37 going 2 -> 3. That is a **different** writer (the
entrench rule: `kind 1 -> 3` at decompiled.c 8086/9289, and `& 0xf0 | 3` at 13269/15199 when a
kind-1 piece sits on its destination), not the transport flip.

## The port's kind on load/unload

The port never mutates `piece.kind`. It derives a boolean from the cell instead:

- `web/server/move.mjs:119-126` `syncTransport(piece, x, y)`:
  `piece.transport = inWater(x, y) && piece.domain !== "sea"`, called after every step
  (`move.mjs:1606`) and on the air-drop landing path (`move.mjs:648`).
- `web/server/rules.mjs:122-133` `cellsPerRound` reads `transport` **before** domain/kind.
- `web/server/combat.mjs:156/218/461` and `air.mjs:438/1167` read `transport` to pick the cargo
  damage row (`transportDamageKindFor`, PB-609's map: 5 = infantry cargo, 6 = tank cargo).

So, per the card's question:

- **State matches.** exe nibble 5/6 == port `transport === true`; exe 1/2 == `transport === false`.
- **The byte does not match, by design.** The port keeps `kind` as the purchased identity and puts
  the afloat bit in `transport`. That is the same split PB-609 made the single selector, and every
  rule that the exe reads 5/6 for reads `transport` in the port.

One residual, no product change: the exe re-derives the nibble on **placement** as well as on the
walk (`FUN_1ac5_12da` 8957-8959). The port only derives `transport` on move and air-drop, so a land
piece placed directly onto a water cell would read as a normal land piece until its first step.
Whether any port path can place a land piece on water is not established here; reported, not fixed.
