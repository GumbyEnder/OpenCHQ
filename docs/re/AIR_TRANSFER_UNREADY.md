# PB-620: the air transfer's unready duration is 8, not 4

Manual p.25 says a transferred plane “becomes unready” and prints no number. The exe does print
one, in the transfer routine.

## The transfer branch

`FUN_1ac5_09c4 @ 1ac5:09c4` (decompiled.c **8524-8573**, file 0xED39 area; event table entry 6
at DS:0x1a68 = `1ac5:09c4`). It validates the plane's owner nibble, resolves the target cell to a
site and refuses unless that site is own-side (`FUN_1ac5_0968(10,0,3)`), writes the plane's
`0x130a`/`0x1346` to the destination, then charges the plane:

```c
if ((*(int *)0x1478 == 0) && (*(char *)(uVar4 + 0x1364) != '\0')) {
  FUN_1c0d_0cb4(uVar4,8);
}
```

CHQ_unpacked.EXE file **0xED39** is `mov ax,0x8; push ax; push bx; call 0c0d:0cb4` behind those
two compares: **8 rounds**, not 4. `FUN_1c0d_0cb4` adds n to the low nibble of `piece[0x13a0]`,
cap 0xF, clears the ready bit; the per-round pass decrements once and sets it at 0
(decompiled.c 4822-4833). So a transfer is unready 8 rounds **on top of** any wait the plane
already carries (capped at 15).

The 4 is a different rule: the engaged interceptor's cost (`FUN_1c0d_0cb4(iVar5,4)` at
decompiled.c 8739 and 8930), which the port also carries as `air.patrolRounds`.

**Does it vary by era or distance?** No. `FUN_1ac5_09c4` reads no era byte (`0x19e`) and no
distance: the charge is a literal 8 on every accepted transfer; only the two compares above gate
it. The cap is global.

## The port

`config/game.json air.transferRounds = 8`, sourced to this routine; `web/server/air.mjs:31-45`
reads it, and `air.mjs:505-512` charges `min(15, remaining + 8)` (ADD, not reset). The value was
already recovered by PB-526; the card's “port uses 4 (patrolRounds)” premise is superseded by
that ship. `web/test/nodes/pb526_air_transfer.mjs` and
`web/test/mutants/pb526_air_transfer_mutants.py` already pin the number, the add, the cap and the
absence of a readiness gate.

## What already pins it (PM 13741: docs only, no new arm)

The value is not unpinned and this card adds no arm. PB-526 shipped `air.transferRounds = 8`, and
`web/test/nodes/pb526_air_transfer.mjs` plus `web/test/mutants/pb526_air_transfer_mutants.py`
already grade the number, the ADD, the 15 cap and the absence of a readiness gate (3/3 mutant
rows). The card's “port uses 4 (`patrolRounds`)” premise is superseded by that ship.

This note is the citable record for the transfer branch - `FUN_1ac5_09c4 @ 1ac5:09c4`,
decompiled.c **:8567**, CHQ_unpacked.EXE file **0xED39** `mov ax,0x8; push ax; push bx;
call 0c0d:0cb4` - and `web/test/nodes/pb526_air_transfer.mjs`'s header points here.

No runtime change. Open: the manual's “unready” wording is now backed by a decoded number (8),
but the manual still prints no number; that is a manual gap, not a contradiction.
