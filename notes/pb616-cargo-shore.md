# PB-616 — cargo firing ashore with no destination (0xc46 & 0x40 clear)

Frodo's condition 2 (room 13694): no live arm covers cargo firing ashore with `0xc46 & 0x40`
clear, and that sentence stays in the report verbatim until one exists.

## What the exe's 0x40 does, and does not, gate

`FUN_194c_000e` is called from the per-piece pass only while `0xbde != 0xff` (a target is held) and
`(0xc46 & 0x20)` (the active flag). The destination bit `0x40` is NOT in that gate. The only
acquisition rule that reads it is `FUN_194c_0832:7474`, where a SUBMARINE's notice range doubles
when the target is stationary; there is no cargo branch. So a cargo with no destination and a
target in reach fires in the original, and this is a pin of that shape in the port.

## The port's analogue

The port has no `0x40` byte; a piece's destination is `piece.path`, and an empty path is "no
destination". `web/test/nodes/pb616_cargo_shore.mjs` builds:

- an infantry cargo (`transport: true`, sea domain) with `path: []`, two cells off a land unit with
  no path -> `resolve()` emits a `shot` for the cargo, 18 (the PB-609 infantry-cargo row);
- the same with a TANK cargo -> 9 (the tank-cargo row), so the arm cannot pass on one constant;
- a lone destinationless cargo -> no events, no error.

## What this does NOT prove

The arm grades the resolver with empty paths; it is not a live room. The sentence "No live arm
covers cargo firing ashore with 0xc46 & 0x40 clear." stays true until a live leg lets a cargo sit
with no order next to an enemy and watches it shoot. This card was allowed either an arm or a
written reason it could not be built; the arm exists, and this note is the limit of it.
