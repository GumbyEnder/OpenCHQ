# OpenCHQ end-to-end suite

T-007 AC12/AC13 and the standing rule: every deploy is verified by a run of this suite against the
live URL, and a failing run blocks acceptance of the task.

    node tests/e2e/run.mjs --url=http://127.0.0.1:8094            # local
    node tests/e2e/run.mjs --url=https://openchq-web-production.up.railway.app

Options

| flag | meaning |
| --- | --- |
| `--url=` | base URL, local or live (required; `E2E_URL` also works) |
| `--headed` | watch it run |
| `--rounds=N` | rounds to play in the acted-on match (default 20) |
| `--era=1942` | era of the match that is played (default 1942) |

Credentials are never committed. The suite signs in with `E2E_USER` + `E2E_PASS` when both are
set in the environment; otherwise it registers a throwaway account named `E2E_PREFIX` (default
`e2e`) plus a timestamp, with a random password (`E2E_PASSWORD` overrides it).

## Playwright

The game has no npm dependencies on purpose; the browser suite is the one thing that needs one.
Install it here, not at the repo root:

    cd tests/e2e && npm install && npx playwright install chromium

If it is not installed, the leg falls back to `PLAYWRIGHT_MODULE` and then to a bare package
import, so a reviewer with Playwright already on the box can run the suite as is — set
`PLAYWRIGHT_MODULE` to that install's `index.mjs`.

## Playwright resolution (PB-176) — every leg, one order

Each leg imports `loadPlaywright()` from `tests/e2e/playwright.mjs` instead of carrying its own
candidate list. The search order is, in this order:

1. `PLAYWRIGHT_MODULE` — an explicit path to a `.../playwright/index.mjs`;
2. `tests/e2e/node_modules/playwright` — a local `npm install`;
3. `<repo>/node_modules/playwright` — a root `npm install`;
4. the bare `playwright` package import.

There are no absolute machine paths in the search. If none resolves the leg prints one line,
`PLAYWRIGHT_MISSING: ...` naming every candidate it tried, and exits 1 — so a fresh host fails on
the instrument in the first line instead of in a stack trace three calls later. To point a leg at
a Playwright install that is already on the box:

    PLAYWRIGHT_MODULE=~/path/to/node_modules/playwright/index.mjs node tests/e2e/pb179-header-boxes.mjs --url=...


## What it proves

1. a throwaway user signs in (register or an existing session);
2. the lobby lists players by display name only, and no email is visible anywhere;
3. Play a bot opens a match in each era, and the starting pool equals `/api/setup` START_MONEY;
4. a Play clicked with the socket down is queued and lands when the socket returns (AC4);
5. an infantry is bought and placed through the Buy panel and a canvas click;
6. a move order is previewed and accepted by the server;
7. a ship order onto land is refused and not applied;
8. the clock runs N rounds and income arrives in billions with its source;
9. a reload rejoins the same match, at its round, saying "Paused - press Play to resume";
10. no page error during the run.

Exit code is 0 when every check passed, 1 otherwise. The summary is printed at the end and is what
a task report pastes.

## combat-handcheck.mjs — and the frame tests that grade its fight (PB-358)

    node tests/e2e/combat-handcheck.mjs --url=https://openchq-web-production.up.railway.app
    node tests/e2e/combat-handcheck-cell.test.mjs      # no browser: the shipped fight, on the baked board
    node tests/e2e/combat-handcheck-witness.test.mjs   # no browser: what counts as a witnessed strike

The live leg buys a tank, waits for the bot's column, and compares the strength the defender lost
with the **shipped fight** — `web/server/combat.mjs damageFor()`, the same function `resolve()`
applies, so cover (the defender's terrain), flank/rear and entrenchment are already in the number.
It is not the raw 0x18f0 matrix cell: a city fight is 20 raw and 13 shipped, a mountain 20 and 15.
The raw cell still rides in the evidence as `rawCell`, labelled as the matrix row.

Before grading, the leg fetches `/api/board` and digests the cells: the instrument's own board must
be the board the live host served (it falls back once to the baked board), because a cover cell named
off a different terrain map is a different fight. `combat-handcheck-cell.mjs` holds `gradeFight`,
`terrainAt` and `boardDigest`; its frame test pins city 13, mountain 15, plain 20 (no cover), a rear
hit at 26, and refuses the raw cell in every covered case. The mutants named in PB-358 are a one-line
change in that helper (`shipped` -> `rawCell`, or -> `fight.covered`).

## speed-handcheck.mjs — the user-visible half of T-004

    node tests/e2e/speed-handcheck.mjs --url=https://openchq-web-production.up.railway.app

A separate, shorter run because it measures time rather than asserting state. It signs in, opens a
live bot room, presses the clock's Play button, then:

- sets speed 0 and takes two screenshots `--freeze` seconds apart (default 8) while the clock says
  `running`: the round counter and every piece position must be identical. Two byte-identical
  screenshots are the visual form of that claim.
- sets speed 1 and speed 6 and measures the round delta over the same `--window` (default 60 s),
  reporting rounds per minute next to the server's own table (`config/game.json` `speeds`;
  speed 1 = 5 s, speed 6 = 0.6 s, so 12/min and 100/min).

A room opens with the clock HELD. Without pressing Play, speed 1 legitimately runs nothing — the
first cut of this script reported 0 rounds/min for that reason, not a server fault.

Output: `t004-speed-handcheck-<iso>/` with `summary.json` plus one screenshot per measurement. That
directory is gitignored; the JSON is what a report quotes.

## soak.mjs / soak-connection.mjs — a whole war, and a socket watched over time

    node tests/e2e/soak.mjs --url=http://127.0.0.1:8094 --era 1942 --seed 1
    node tests/e2e/soak.mjs --url=http://127.0.0.1:8094 --era 1942 --seed 1 --cap 40 --speed 6
    tests/e2e/live-with-token.sh --url=https://<host> -- node tests/e2e/soak.mjs --era 1942

PB-628. `soak.mjs` plays ONE solo war against the computer from round 0 to a game end with no human:
a capital win, a capital loss, or `--cap` rounds (default 600) and then a resignation. The policy
buys what the era sells while the purse covers it (dearest land kind first, an aircraft every fourth
purchase when one is offered and a berth is ready), at the READY friendly cell nearest the nearest
enemy capital, and sends every idle land piece at that capital in hops - the original refuses a
route whose ground costs more than a march (Manual p.21, path cost 100), so a Washington-to-Berlin
order is refused while a 24-cell hop is not. Buys go through the Buy panel and a canvas click;
orders go through the page's own `window.__chq.send`, the same op a click sends, because a 600-round
soak cannot afford a hover per order.

Every round it checks, on the seat's own frame (AC b):

| invariant | rule |
| --- | --- |
| cash | a finite number, never negative (the wire turns NaN into null, so null is the violation) |
| cell | every visible piece inside 0..319 x 0..135, on a real terrain id, never on wasteland |
| transport | a land piece's cargo flag equals `terrain <= 2`; a sea piece is never cargo |
| site owner | every city and capital names blue, red, or nobody |
| round | never goes backwards; a running clock that sits for `--stall-ms` is a red |

Any violation ends the run red and names its round. Page errors and every 5xx answer are collected
and must be 0 (AC c). The report is `report.json` in the run's `--out` directory: rounds, end
reason, winner, final owners/cash, one row per round, every violation with its round, page errors,
5xx, buys, orders, screenshots and the log path (AC a).

`--seed` seeds the POLICY (hop order, cell tie-breaks). The server mints its own per-match capital
seed (`openMatch`, PB-486) and the bot op carries no seed field, so a browser launch cannot pin it;
the report records which seed is which. For 1942 the capitals come from the era table, not the roll.

`tests/e2e/soak-mutants.py` is AC (d): it copies the tree, injects one NaN write into
`economy.credit` (the single place every income and reward passes through) for Blue from a chosen
round on, and requires the soak to exit 1 with a `cash` violation naming that round - plus a control
run on the same tree that must stay green.

    OPENCHQ_DATA=/path/to/extract python3 tests/e2e/soak-mutants.py --round 5 --cap 30

`soak-connection.mjs` is the older T-007 AC6 measurement (it used to be `soak.mjs`): one bot war of
wall clock, no orders, every "Connection lost" toast counted. It measures the socket, not the war.

## T-010's 1986 arm — why its two end rows red, and what they are really asking (PB-715)

    node tests/e2e/full-match.mjs --url=<base> --era=1986 --speed=1
    node tests/e2e/pb715-garrison-probe.mjs        # no browser, no server: the same arm, twice

`full-match.mjs` grades `a city capture happened` and `the match reached a game end` only when the leg
is not running to a cap. On **1986** both red, and that is a baseline, not a regression: measured on
`52f27bf` (PB-705's parent) the leg ended with `no end at r152`, `Moscow:red`, and the same two rows
red as on live `07b0b6f`. It is also not the round budget - the same leg at **speed 6** ran to
**r1265** inside the same 900 s and redded the same two rows.

Two facts explain it, and neither is "red is passive in the cold war":

* **The row means a CAPITAL.** `timeline.firstCapture` and the `owners` map read sites of type 1/2,
  the era's capital set. The 1986 leg does take ordinary cities (Beijing r9, Berlin r60 on
  `52f27bf`); what it never takes is Moscow.
* **The opponent spends the cold war, and the leg's arm does not.** A 1986 room opens at 2:00 of
  mandatory peace, and the bot's setup passes buy in that window. On live `07b0b6f` the served
  room's console carries `bot <room> r1 buy infantry at 183,25`, and **183,25 is Moscow's cell**
  (`/api/debug/room`, or the probe's `BOARD` line). What the probe's own arm measures is different in
  kind, and the record says so rather than borrowing the stronger claim: its three buys land beside
  **blue's** capitals - `coldWarBuys=["infantry@77,60","infantry@266,38","infantry@76,61"]` on the
  `ARM` line at every level 2-5 - and `garrisonOnMoscow=[]` at the deal, after the passes, and in 160
  rounds of the arm. So on this arm the capital is not what stops blue; red's existing field strength
  is. The leg's arm buys exactly one tank and marches the opening pieces one at a time, and they are
  destroyed before they arrive (`nearestBlueLandDist` 12 across the 400-round arm; `--trace` PIECES:
  15 blue land pieces at r2, 12 at r8, 7 at r14, 3 at r20, 1 at r82 and 0 from r132, while the
  un-ordered sea pieces sit still). A held capital still does not fall to one arriving piece -
  `web/test/nodes/t015_capital.mjs` arm 1 (a lone tank vs a dug-in 100-strength garrison: the tank
  dies and the capital stays red) beside arm 2 (an undefended capital still falls on arrival), and
  `docs/re/AI.md` 8 (measured; the original's capital garrison stays and fights, `duel-original.txt`)
  - but that is a pin about a defended cell, not what this arm measures.

`pb715-garrison-probe.mjs` is that claim without a browser. It deals the same 1986 match (seed 57,
the bot's default level) and runs the leg's own arm twice: with **no** bot setup passes the capital
is undefended and blue wins at **r44**; with the bot's deal-time passes the column is destroyed by
red's existing pieces before it arrives (14 land pieces -> 3 at r50 -> 1 at r100 -> 0 at r150, never
coming closer than **12** cells in 400 rounds) and the match never ends in **400** rounds.

So the 1986 end rows are red because the arm cannot win the fight they describe, not because the leg
is graded wrongly. They are left RED on purpose (a documented red beats a silent skip). The re-aim,
when it is carded, is on the arm: blue should spend the cold war the way the opponent does and mass
several pieces at the capital instead of feeding it one per round.


## pb205-two-human.mjs — the two-human save/resume handshake on a page

    node tests/e2e/pb205-two-human.mjs                    # starts its own server on a free port
    node tests/e2e/pb205-two-human.mjs --url=<base>       # the shipped build; skips the DB arm

`pb205-save-resume.mjs` drives a BOT war, and the node leg builds the incomplete-war case by deleting
one copy. This leg covers the two branches neither of those reaches, at 1280x800 and 1024x768 from
two real browser contexts:

- both seats save their own copy of one two-human war, the first selection waits ("Waiting for
  <name> to select the same war", no room, `/api/slots/pending` `waiting:true`) and the second
  selection opens ONE new room for both accounts at the saved round, clock held;
- both seats saved the SAME war at DIFFERENT moments (a live 1942 room with the clock running at
  speed 6: one seat saves at round N, the other at round M>N): the list reports `complete:false`,
  `sameMoment:false`, `waitingOn:[]`, and the selection is refused with "not the same moment of it.
  Save again with the clock held.", creating nothing;
- one copy left in the store (local mode only): "Both players must save ..." and no room.

1986 and 2023 open in the cold war, where no round runs until hostilities are declared, so the
different-moments arm has to use a wartime era (1942 here). Exit 0 when every check passed.

## pb824-ai-turns.mjs — the opponent actually plays, measured on the seat's own wire (PB-824)

    node tests/e2e/pb824-ai-turns.mjs                                             # this tree's HEAD, own server
    node tests/e2e/pb824-ai-turns.mjs --url=https://openchq-web-production.up.railway.app --expect=8ba70dc
    node tests/e2e/pb824-ai-turns.mjs --rounds=20 --speed=4 --out=<dir>

The node suite drives `bot.mjs` directly, so a wiring break between "the clock ticks" and "the AI
pass runs" - the guard in `bot.mjs`, the lobby's level stamp, the tick's call site - ships green.
This leg plays a real 1942 war as Blue against COL. BUCK ZEAL (3) and measures the OPPONENT off the
seat's own view (`room()`), sampled in the page every 60 ms (a route can appear and be eaten between
two roundtrips at these speeds). Tree mode starts this worktree's server with `OPENCHQ_COMMIT` set to
this tree's HEAD and pins that same short sha, which is how the mutant arm reds the leg without a
product byte reaching a host; a `--url` run grades the host it names and is pinned by `CHQ_EXPECT`.

Arms (10 checks, exit 0 only when all pass):

- the host serves the build the leg pins (`/api/version`, twice);
- a solo 1942 war is open as blue against the lobby's L3, clock held at round 0;
- the clock and the speed are set by absolute ops (`{op:"run"}`, `{op:"speed",speed:N}`) and both
  confirmations read the server's state twice with a gap;
- the war plays to round 20 with the seat's own view of red at each round edge: the count of red
  units visible RISES (live 8ba70dc: 11 -> 16, 8 new ids);
- red MOVED: distinct red ids whose cell changed between two samples (live: 14);
- red ORDERED: walking spells - a route appears where there was none, or a step arrives with no
  route to read (a one-cell order is spent inside one tick); a four-cell walk is ONE order, and the
  spell closes only after a sample with neither a route nor a step (live: 21);
- the seat received threat or sight Log lines (`tag` spotted|threat|serious, `key` sight:*)
  (live: 38);
- no page error during the run.

The limits of the measurement are stated in the leg: a re-target mid-walk stays one spell, so the
order count is a lower bound on the server's own op log, and red is only counted while the Blue seat
can SEE it - which is what the card asks for.
