# PB-612 — does the original computer reposition units during the cold war?

**Report only.** No product byte on this card (AC1). Route **(b)**, the AI routine in the dump, gave the
mechanism; route **(a)**, the DOSBox walk, ran 2026-12-05 and is recorded in s3.1. Both agree.

Read 2026-12-05 against `docs/ghidra/export/decompiled.c` (md5 `547f99f909c3e6dc737f71219cefc207`).

## 1. The short answer

**No — and at peace not even "quietly".** The computer has exactly one routine that orders a unit
somewhere (`FUN_107e_1750`), and it is reachable only from a loop that runs on a round change
(`*(int *)0x1476 != *(int *)0xe31a`, :1152). In the cold war the round never advances, and `0xe31a` is
synced to `0x1476` at the end of the first hook pass (:124), so that comparison is false on every pass
after the first and the whole site/action loop is skipped. The only dispatch path is **shut**, not
merely idle. There is no peace-time shuffle and nothing in the AI hook reads the peace countdown
(`0x157e`).

What does keep running at peace:

- the per-site score refresh — `FUN_107e_0fa4` over the 100 unit records, :110-114, gated on
  `0x1478 != 0` and mode is 2 during the cold war — which writes the score row and nothing else;
- `ai_command_process`, which returns immediately at :3705-3708 (`0x1478 != 0`), so its per-site peace
  block below :3709 is wartime-only;
- the era-gated mission planner `FUN_107e_51b6` (:1207-1210, eras 2/3), which queues missions and
  touches no unit record.

## 2. The routine, its callers, and the gate

| Role | Function | Address | decompiled.c |
|---|---|---|---|
| AI turn hook (runs the site pass) | `FUN_1000_01da` | `1000:01da` | 93-134 |
| the defence pass: score, pick the worst site, act | `FUN_107e_0bd6` | `107e:0bd6` | called at :122, body 1124-1268 |
| the site threat score | `FUN_107e_0fa4` | `107e:0fa4` | line 1304 (size 1547 bytes), called at :115 |
| **order an existing unit to that site** | `FUN_107e_1750` | `107e:1750` | called :1190-1193, body 1661-1778 (size 890) |
| buy a defender on the site | `FUN_107e_1612` | `107e:1612` | called :1185-1189, body 1607-1657 (size 318) |
| era-2/3 mission planner (peace-reachable, orders nothing) | `FUN_107e_51b6` | `107e:51b6` | called :1207-1210 |

The gate that encloses the entire site/action loop, and the latch that keeps it shut:

```
:1152  bVar5 = *(int *)0x1476 != *(int *)0xe31a;     // round changed since the last hook?
:1153  if (bVar5) {                                   // :1173-1204 site loop lives in here
  ...
:1190    if (*(char *)(local_6 + 0xea6e) < 0)         // the site's score must be NEGATIVE
:1191      local_c++; FUN_107e_1750(local_6);         // send the nearest idle combat unit
  ...
:124   *(undefined2 *)0xe31a = *(undefined2 *)0x1476; // synced AFTER the pass, once per round
```

and inside `FUN_107e_1750`:

```
:1694  local_12 = FUN_107e_0fa4(site, 1, 0);        // the score, second mode; loop while < 0
:1696  keep 0x906 & 0xc0 == 0xe942 (ours) and 0x906 & 0xf < 7 (a combat kind)
:1720  8 < distance^2 (and 0x18 < distance^2 for kind 3)
:1729  keep the NEAREST, starting at 0x9c4 = 2500 (50 cells^2)
:1770  render_sprite(2, unit, siteX, siteY)         // sprite-command 2 = move to the site's cell
```

**Qualifier owed on "the pass keeps running" (s3 of the first revision).** It is the *score refresh*
that keeps running. The action loop is round-gated, which is why a 300-second peace produces a live,
changing score row and zero orders. The two statements are not the same claim and the first revision
ran them together.

The score is a threat score: `FUN_107e_0fa4` (line 1304) walks the 100 unit records, measures each
piece's distance to the site's cell and accumulates by how close and how strong the piece is; the
search radius is set at the top from the SITE, `local_28 = 0x14` (20 cells) for our city/base
(`(0x1102 & 7) < 3`), `0xf` (15) otherwise, `0x19` (25) for the flagged site `0xe47e` — the same
20/15/25 `AI.md` s1 records for the port. The negative branch at :1384 is gated on `0xe488`, a MODE
flag (`0x19e != 4`, :516; also forced at :821 and :1008), not on the clock. Nothing in the score is
conditioned on the peace countdown.

**The hook's own gates are not the peace clock either** (:105-107):

```
1 < *(int *)0x1a0          // more than one side is playing
*(int *)0x3e87 == 0        // AI repeat timer (re-armed at :1130: += byte[0xf0ca] * 0x3c)
*(uint *)0x1478 < 3        // game phase
*(int *)0x1550 == 0        // message/modal lock
*(int *)0xe4ba == 0        // film/replay mode
*(int *)0xeff2 == 0        // paused
*(int *)0xc346 == 0        // menu/mode lock
```

No `0x157e` (the peace countdown that PB-507 measured) and no war-declared flag. The first gate is also
the reason opponent level is part of any peace measurement: `SGT. STAN STIL` is `0x1a0 = 1`, and
`1 < 1` is false — a level-1 game cannot show AI behaviour at all.

## 3. Settled: can a score go negative with no enemy inside the radius?

**Yes, in a narrow band — and the first disjunct of that branch is dead code.**

```
:1384  if (((*(byte *)(site + 0x1102) & 0xc0) == *(uint *)0xe942) && (*(char *)0xe488 != 0))
:1385    && (  (*(byte *)(site + 0x1102) < 3 && *(char *)(site + 0xe78c) == 0)      // (i)
:1386        || (*(byte *)(site + 0xcb46) < 0x55 && local_6 != 0                   // (ii)
:1387            && *(char *)(site + 0xe8de) == 0)  ))
:1388    local_1c = -1;
```

- **(i) is unreachable.** `0xe942 = 0xc350 ^ 0xc0 = 0xc390`, so the owner test pins bits 6-7 to `0x80`;
  a byte in that class can never be `< 3`. (As printed the masked byte cannot equal the int `0xc390`
  either — the real compare is on the owner half-byte — but the conclusion is the same: the `< 3` limb
  can never be the one that fires.)
- **(ii) is the live path:** our site, region `< 0x55` (always true, regions are 0-83), an enemy piece
  inside `sqrt2 * radius`, and `0xe8de == 0` (no friendly strength within 10 cells) -> `local_1c = -1`,
  and -1 survives any non-negative sum.
- Whether it matters is moot: **nothing orders a unit at peace** (s1-2), so a negative score has no
  consumer during the cold war.

### 3.1 Route (a), measured (1986 Blue, opponent COL. BUCK ZEAL, 300 x 1 s)

Opponent level is part of the result: `SGT. STAN STIL` is `0x1a0 = 1` and the hook's first gate is
`1 < *(int *)0x1a0` (:105), so a level-1 peace window cannot show AI behaviour at all. Level 3 =
`0x1a0 = 3`; `0xe488 = 1` (era != 4, :516) so the special branch is live in 1986.

| Observation | Cold war 1986 (300 s) | Control: wartime 1942 (120 s) |
|---|---|---|
| mode / round | `0x1478 = 2`, `0x1476 = 0` for 300/300 | mode 0, round 0 -> 6 |
| clock `0x157e` | 7046 -> 44 -> 65535 (~119 s of peace) | wartime |
| AI repeat timer `0x3e87` | re-armed 268 times (250 distinct values) | re-armed |
| unit records (9 arrays, diffgeom) | `CHANGED_RECORDS=0` / `IDENTICAL` | `CHANGED_RECORDS=33` / `MOVED` |
| score row | 23-29 negative bytes, row md5 changes | changes |

The null is a real null, not a blind probe: the same instrument on the same opponent at war sees 33
records move, incl. new units (`status 0 -> 129/131`) and side flips.

Negative sites at the end snapshot: **22 live negatives, 3 of them at exactly -1 with no enemy inside
the scoring radius — sites 3, 16, 69 — each with enemy pieces 15-21 cells out (r = 15)**, i.e. inside
the `1.4r` band that limb (ii) tests. With nothing inside `1.4r` the sum clamps to `>= 1`, so the score
cannot go negative there.

Two honest caveats on the numbers, so nobody reads more into this than it says:

- the raw `arithmetic-*.txt` reports `26` negatives / `7` with no enemy in radius; four of those are
  junk site records with out-of-map coordinates (`84, 85, 96, 97` at y=129/133, x up to 10793). The
  live count is the branch pass: **22 / 3**.
- the branch pass also flags `UNEXPLAINED=[33, 42, 53, 71]`: four sites the arithmetic model calls
  non-negative that the game reports as -1, all with enemies *inside* the radius. That is a residual
  gap in the model of the sum, not a contradiction of this card; the score model is **not** verified
  exact and this note should not be cited as if it were.

Artifacts, all rerunnable (`bash run-both.sh`, ~9 min):
`/mnt/nas/host-ops/openchq/pb612-dosbox/` — `run-leg.sh`, `run-both.sh`, `pb612_probe.py`,
`diffgeom.py`, `analyze_scores.py`, `analyze_branch.py`; captures under `captures/` with
`MANIFEST-pb612.txt` carrying script and artifact md5s. Tags `pb612-coldwar-1986d` (window) and
`pb612-wartime-1942d` (control).

## 4. The port, for the record (no change)

`web/server/bot.mjs` does not skip the whole pass at peace (T-035, PB-611): the pass runs and, in the
cold war, its only orders are the setup buy at the deal (`setupBuyAtDeal`) — `ordersFor` returns at
the buy when `options.setup` is true, so no dispatch and no march leave the seat. **That is faithful,
not stricter.** The exe cannot dispatch at peace either: the round gate above shuts the only ordering
call. Earlier revisions of this note called the port "conservative in the corner the exe's weakness
branch would cover"; with the gate measured, there is no such corner at peace. No change is owed.

## 5. Manual citation, correctly read

Manual l.999 ("instant transfers in peacetime") is about the HUMAN's transfer freedom. It says nothing
about the computer, and it is not evidence for this card either way (AC4).
