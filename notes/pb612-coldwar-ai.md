# PB-612 — does the original computer reposition units during the cold war?

**Report only.** No product byte on this card until a measurement exists (card AC1). The answer below
comes from route **(b), the AI routine in the dump**; route (a), the DOSBox walk, is named at the end
as the leg that would settle the one remaining question, and it is frodo's host-ops lane.

Read 2026-12-05 against `docs/ghidra/export/decompiled.c`.

## 1. The short answer

**Not by design.** The computer has exactly one routine that orders a unit somewhere, and its gate is
the SITE's threat score being negative — not the clock. There is no peace-time shuffle, no idle
re-placement, and nothing in the AI hook reads the peace countdown (`0x157e`). The AI's defence pass
keeps running through the cold war; it simply finds nothing to order unless a score goes negative.

## 2. The routine, its callers, and the gate

| Role | Function | Address | decompiled.c |
|---|---|---|---|
| AI turn hook (runs the site pass) | `FUN_1000_01da` | `1000:01da` | 93-134 |
| the defence pass: score, pick the worst site, act | `FUN_107e_0bd6` | `107e:0bd6` | called at 112, body 1124-1268 |
| the site threat score | `FUN_107e_0fa4` | `107e:0fa4` | line 1304 (size 1547 bytes), called at 115 |
| **order an existing unit to that site** | `FUN_107e_1750` | `107e:1750` | called 1190-1193, body 1661-1778 (size 890) |
| buy a defender on the site | `FUN_107e_1612` | `107e:1612` | called 1185-1189, body 1607-1657 (size 318) |

The order routine's gate, quoted:

```
:1190  if (*(int *)(0xea6e + site) < 0) {          // the site's score must be NEGATIVE
:1192    local_18 = FUN_107e_1750(site);            // send the nearest idle combat unit
```

and inside `FUN_107e_1750`:

```
:1694  local_12 = FUN_107e_0fa4(site, 1, 0);        // the score, second mode; loop while < 0
:1696  keep 0x906 & 0xc0 == 0xe942 (ours) and 0x906 & 0xf < 7 (a combat kind)
:1720  8 < distance^2 (and 0x18 < distance^2 for kind 3)
:1729  keep the NEAREST, starting at 0x9c4 = 2500 (50 cells^2)
:1770  render_sprite(2, unit, siteX, siteY)         // sprite-command 2 = move to the site's cell
```

The score is a threat score: `FUN_107e_0fa4` (line 1304) walks the 100 unit records, measures each
piece's distance to the site's cell and accumulates by how close and how strong the piece is; the
search radius is set at the top from the SITE, `local_28 = 0x14` (20 cells) for our city/base
(`(0x1102 & 7) < 3`), `0xf` (15) otherwise, `0x19` (25) for the flagged site `0xe47e` — the same
20/15/25 `AI.md` s1 records for the port. The negative branch at 1384 is gated on `0xe488`, a MODE
flag (`0x19e != 4`, 516; also forced at 821 and 1008), not on the clock. Nothing in the score is
conditioned on the peace countdown.

**The hook's own gates are not the peace clock either** (105-107):

```
1 < *(int *)0x1a0          // more than one side is playing
*(int *)0x3e87 == 0        // AI repeat timer (re-armed at 1130: += byte[0xf0ca] * 0x3c)
*(uint *)0x1478 < 3        // game phase
*(int *)0x1550 == 0        // message/modal lock
*(int *)0xe4ba == 0        // film/replay mode
*(int *)0xeff2 == 0        // paused
*(int *)0xc346 == 0        // menu/mode lock
```

No `0x157e` (the peace countdown that PB-507 measured) and no war-declared flag. The pass runs during
the cold war and does nothing that the threat score does not ask for.

## 3. What this does and does not settle

Settled: there is no peace-specific repositioning routine, and the pass is not skipped at peace.

Not settled: whether a score can go **negative in a quiet cold war** with no enemy inside the radius.
The score accumulates distance/strength terms (line 1304ff) and the negative branch also needs the mode
flag `0xe488`; which of those can fire with an empty neighbourhood was not reduced to arithmetic here.
If they can, the computer would order one unit to a site during peace, and that would be a genuine
"repositions at peace" observation even though the code has no peace rule.

That is the one question route (a) answers: 1986, red under mandatory peace, sample its unit positions
across a long peace and diff (the RE-E4 instrument, `/mnt/nas/host-ops/openchq/re-e4/ree4-walk.sh`,
1 Hz DS sampling, one control sample). It is frodo's lane and is not blocking here.

## 4. The port, for the record (no change)

`web/server/bot.mjs` no longer skips the whole pass at peace (T-035, PB-611): the pass runs and, in
the cold war, its only orders are the setup buy at the deal (`setupBuyAtDeal`) — `ordersFor` returns at
the buy when `options.setup` is true, so no dispatch and no march leave the seat. That is stricter than
the exe, which could still send a unit at peace **if a score went negative**; the port's threat score
is computed the same way, so the two agree in a quiet peace and the port is conservative in the corner
the exe's weakness branch would cover. No change is owed before the DOSBox leg, per AC1.

## 5. Manual citation, correctly read

Manual l.999 ("instant transfers in peacetime") is about the HUMAN's transfer freedom. It says nothing
about the computer, and it is not evidence for this card either way (AC4).
