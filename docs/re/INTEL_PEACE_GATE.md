# PB-621: the Intel Scan handler does not test the peace flag

## The handler

The transmitted-event table at **DS:0x1a68** (4-byte far pointers) is indexed by event code; the
dispatcher reads `*(word*)(code*4 + 0x1a68)` at decompiled.c 11569. Entry **15 (0x0f)** is
`1eb5:18de`.

`FUN_1eb5_18de @ 1eb5:18de` (decompiled.c **12436-12492**) multiplexes two actions on the event's
second byte:

- `cVar1 == 0` — **Intel Scan**: prints id `0xe7` (catalogue at DS:0x5052; id 0xe7 -> DS:0x4d22
  "Enemy doing intel scan") when the actor is not the local seat, then charges price byte
  **`0x2e20`** (10 units — the 11th price in the DS:0x2e16 table, matching
  `config.prices.intelScan = 10`).
- `cVar1 == 1` — resignation (see `docs/re/ENDGAME.md` §3).

Price-table order (DS:0x2e16, 11 bytes): `10 20 10 10 20 20 10 5 10 10 10` =
infantry, tank, submarine, cruiser, carrier, aircraft, reconSat, killerSat, nuke, foreignAid,
**intelScan**. The charge is `byte * -0x28` through `FUN_23aa_0cba`.

## Is there a peace gate?

**No.** `FUN_1eb5_18de` (12436-12492) contains no read of **DS:0xc34e**, the exe's
peacetime/wartime flag (`docs/re/START_MONEY.md`: 1 = peacetime menu, 2 = wartime). The whole
file has 27 reads of 0xc34e; none is in the Intel handler, and none is in the tool/purchase
paths that queue the event:

- 9940, 9982-10005 (menu abort), 10329-10337 (Begin Hostilities/Cease Fire toggle),
  10516, 10758, 11020, 18462, 19135, 19192, 19221, 23063-23093 (war-room menu bar),
  23298, 24566, 24613-24654, 24702, 30628 — menu/UI state, the war toggle, and the war-status
  panel. The flag is read to draw the peace menu and to flip the state; never to refuse a scan.

**The manual is silent on the question.** p.31 line 1008 lists the scan among the peacetime spy
tools and says its value is “his disposition of troops **during war**”, then describes the bar:
“when you select Intel Scan from the Purchase Units menu, the world map shades over. A single bar
runs across the screen, beneath which all units are revealed”. That describes the tool and what it
buys; it does **not** say the button works after peace breaks. (An earlier read of this note
called the performance “manual-consistent”; PM 13741 corrected it - the manual does not decide
the question.)

So the rule is **exe-decided, not manual-consistent**: the handler never reads the peace flag, so
wartime Intel is legal in the original. The port's live behaviour (Intel accepted after peace
breaks, seen at r19 on 2026-11-29) follows the exe.

Open: the *issuing* click path (which menu id queues event 0x0f,0) is not resolved — no literal
`FUN_1eb5_000c(0xf,...)` call survives in the export, and Ghidra lost the arguments at several
event-queue call sites (14823, 15177, 15256, 15546, 15558, 15583, 15710, 15844). That does not
change the answer: the executing handler and every 0xc34e reader are enumerated above, and no
one of them gates the scan. The unresolved issuer is the note's one UNVERIFIED link.

## The arm

`web/test/nodes/pb621_intel_war.mjs` pins the port's rule in one arm with two rows: with
`peaceActive(match)` **false**, `useTool(match, "blue", "intel")` is accepted, charges exactly
`prices.intelScan` once, stamps every enemy piece for the round (`revealedRound`, `revealedBy`
"intel") and emits `intel` + `intel_seen`; the control row repeats the call with
`peace.active` **true** and must behave identically. A future peace gate would red one of the two
rows and the PM rules then.

Report only; no product change.
