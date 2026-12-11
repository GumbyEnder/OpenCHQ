# DOSBox runbook (PB-743a)

One entry per ledger row whose STATUS cell is open and whose work needs the original on a screen.
PB-743a wrote the entries; PB-743b derives the ones that are marked
`EXPERIMENT NOT YET DERIVED`.

**The predicate is the STATUS cell, never the method column.** `docs/re/UNVERIFIED_LEDGER.md` at
`7cf3ca5` marks ten needs-DOSBox rows open: R-02, R-15, R-33, R-53, R-59, R-63, R-67, R-72, R-89,
R-92. Two rows keep `DOSBOX` in their method cell and are NOT open - R-10 is settled (verified) and
R-18 is settled with its label retired (its experiment folded into R-15) - so neither has an entry
here and neither is owed one. R-18 also still carries one open hit, and R-12/R-17/R-19/R-20/R-21
carry leftover hits of their own: a leftover hit is not an open row. `web/test/nodes/pb743_dosbox_runbook.mjs`
grades exactly that reading and reds if this file names a row the ledger does not mark open.

**How a row links here.** `tools/pb719-ledger.py` owns the ledger and emits the link cell
`[runbook](DOSBOX_RUNBOOK.md#r-02)` from the entries below, so a regeneration keeps the links instead
of dropping them. The same generator skips this file in its own hit scan: the book repeats every
open row's status and cites its experiment, so sweeping it would mint a second copy of each row
under a `### R-xx` heading. That skip is a literal in the generator and the node pins it.

**Session recipe, shared by every entry below** (`docs/re/MOVEMENT.md:611-616`): a session left in
the `OPPONENT'S STARTING MONEY` modal has `film_mode` (`DS:0x1478`) = 2 and the per-piece pass
returns before walking anything; `GAME PAUSED (ALT-P TO RESUME)` is a second, separate stop. Before
trusting any reading: resume with `alt+p`, zero BOTH `DS:0x1478` and `DS:0xc8cc`, and verify the
pass cursor `DS:0x147c` is advancing. Era index is `DS:0x19e` (0=1918, 1=1942, 2=1986, 3=2023,
4=9999). The side to move is `DS:0xc350`; the round clock is `DS:0x157e`.

Two entry shapes, and only two:

- **COMPLETE** - era, side and speed; the save or setup; the breakpoint as `seg:off`; what to read;
  and the expected reading for EACH candidate answer, so a run settles the row instead of producing
  a number that still needs interpretation.
- **EXPERIMENT NOT YET DERIVED** - the marker, plus a named list of what is missing. PB-743b takes
  these one row at a time.

No `seg:off` in this file is invented: every breakpoint below is a cite that already exists in the
tree (the ledger's own experiment text, a module header, or the archived disassembly), and the node
checks each one against the tree so a later edit cannot quietly make one up.

---

<a id="r-02"></a>

### R-02 - Tank pace: at most twice infantry per round

- **status**: COMPLETE
- **era/side/speed**: 1986, Blue, speed 1; then the same order at speed 4; then one 1942 run at
  speed 1.
- **setup**: New 1986 game, one human seat, difficulty default, war room reached (`DS:0x1478` = 0,
  `DS:0x147c` advancing). Buy one tank (`kind` 2) and place it on plains. Give it one order two
  cells away, both cells plains, no enemy piece and no site on either cell, no combat. Leave it
  alone for ten rounds. Repeat on a fresh start at speed 4, then once in 1942 at speed 1.
- **breakpoint**: `15f4:4526` - the land step's meter gate,
  `uVar10 <= *(int *)(*(int *)0x147a * 2 + 0x6fe)` (decompiled.c 4526, inside FUN_15f4_0002
  :4517-4529; the breakpoint is the one the ledger's R-02 ruling already names).
- **read**: hits of `15f4:4526` per pass and per round; the tank's own meter word
  `DS:0x6fe + slot*2` before and after each hit; the plains price in `DS:0x1976` (the per-terrain
  step table FUN_15f4_0002 reads); the pass cursor `DS:0x147c` and the round clock `DS:0x157e` at
  each round top; and wall-clock seconds per pass.
- **expected**:
  - if the meter is the rule (the code reading): exactly ONE `15f4:4526` hit per pass, ONE debit
    per pass of the plains price, the second cell costing a SECOND pass, and the measured pass
    time at speed 1 landing on 11.75 s (the figure in R-02's evidence) - so passes/round =
    round_seconds / pass_seconds and the port's `move.cellsPerRound.tank = 2` gets replaced by
    that quotient.
  - if both cells fall between two round tops on a single `15f4:4526` hit (two debits, one hit):
    a pass takes more than one land step, the meter is not a per-step gate, and R-02 re-opens with
    this run as its evidence.
  - if the pass time at speed 1 is not close to 11.75 s: replace the figure with the measurement
    and say so here - R-04's round count and `docs/re/SUB_VISIBILITY.md`'s cadence sentence both
    read that number.

<a id="r-15"></a>

### R-15 - Era gating — 1918 and 1942 do not run short

- **status**: COMPLETE
- **era/side/speed**: 1918, Blue, speed 1; then 1942, Blue, speed 1; control 1986, Blue, speed 1.
- **setup**: DOSBox 0.74-3, one human seat, difficulty default. Start the 1918 scenario, reach the
  war room, confirm `DS:0x19e` = 0 (1 for 1942, 2 for the 1986 control). Give one 5-unit move order
  per round (so a charge actually lands) and run ten rounds. Reserve both breakpoints before the
  first round top.
- **breakpoint**: `15f4:0664` (the round pass: `FUN_15f4_0664 :4699-4701` rewrites each side's
  `0x1446` while `*(uint *)0x19e < 2`) and `3711:031a` (the monitor redraw:
  `FUN_3711_031a :30843-30845` reads `0x19e` clamped at 4, `:30855` is the `local_4 < 2`
  text-only branch). Both are the ledger's R-15 experiment, written there.
- **read**: at each `15f4:0664` hit, `d ds:1446` - two words, Blue's and Red's reserves - at the
  top of the round BEFORE any charge; at each `3711:031a` hit, the branch taken at `:30855`
  (`local_4 < 2`) versus `:30862`, and whether the drawn frame carries the In/Out columns;
  `DS:0x19e` on every hit.
- **expected**:
  - if the era pin is the whole story (the code reading): 1918 shows BOTH words `0x2710` at 20 of
    20 round tops (2 sides x 10 rounds) and 10 of 10 redraws take the text-only branch with no
    In/Out columns; 1942 (`DS:0x19e` = 1) repeats that 20/20 and 10/10.
  - if the 1986 control matches the code reading: 0/20 pinned - a reserve below `0x2710` after the
    first charge - and 0/10 text-only, i.e. 10/10 redraws take the column branch at `:30862`.
  - if an era<2 round top shows a reserve BELOW `0x2710`: the pin is not the whole story, R-15
    re-opens, and the charge path (`FUN_15f4_0d7e :4997-5013`) needs its own row.
  - if the 1986 control also shows `0x2710` at a round top: `:4699-4701` is being misread (the
    gate is not era-bounded), R-15 re-opens, and R-16's ship charge loses its "normal era"
    premise with it.

<a id="r-33"></a>

### R-33 - PB-674: a sea leg ends at its first arrival at its own end cell

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - the original's lane-route planner is not named anywhere in the tree. `docs/re/MOVEMENT.md:618-642`
    records the port's measurement (`seaRoute(176,52 -> 173,43)` standing on 173,43 twice, the
    tank order 176,53 -> 173,42 and its 26-cell plan at d9116ff) and the question - does the
    original's lane route overshoot a destination dock and return - but names no routine, so there
    is no `seg:off` to break on and none may be written.
  - no save or setup exists in the record in which a SHIP's own lane route passes its destination
    before arriving; the port case is a land embark (a tank crossing to Istanbul), and a land
    embark is a different walker path from a ship order.
  - PB-743b owes: the lane/route routine (or a demonstration that it is the same entry as the
    walker's, `FUN_15f4_0002`), and the per-pass observation of the ship's cell
    (`DS:0x130a`/`DS:0x1346` style record or the ship's own slot words) with the order word
    `DS:0x96e`/`DS:0x55e` still naming the end cell.

<a id="r-53"></a>

### R-53 - document preamble

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - the row is the sweep's catch-all: 83 hits in 60 files under one `document preamble` heading,
    minted from `web/server/aftermath.mjs:44` - "the gate `d7e[i] < local_a` (a draw off the
    100-byte walk-order permutation) and the ladder local_a = 20 x popcount(local_1c), whose bits
    are unread". A row that is a pile of hits cannot be run, so the first thing missing is the
    split: one named question per hit, which is PB-743b's work.
  - for the row's own sentence (`d7e[i] < local_a`), the read site is missing in two pieces: the
    filler of the 100-byte permutation at `DS:0xd7e` (what writes it, from which seed) and the bits
    of `local_1c` the ladder counts. With neither named there is no breakpoint that would tell a
    real draw from the port's supplied `nukes.draw`.
  - one sub-question inside the row IS already written out and is recorded here so the split does
    not lose it: a 2023 one-player start, read `DS:0x157e` at the first round top, breakpoint
    `1eb5:03FB` - `FUN_1eb5_039e` hardcodes `0x1DDE` (decompiled.c:11320) and tests no era, so the
    expected reading is `0x4AAB` (19115) if the era branch ran and `0x1DDE` (7646) if the hardcoded
    one-player write wins (`web/server/peace.mjs:25-30`, PB-504, room 12346). That is a complete
    experiment for ONE hit of this row; it does not make the row runnable.

<a id="r-59"></a>

### R-59 - function bombRules

- **status**: COMPLETE
- **era/side/speed**: 1986, Blue, speed 1; repeat once in 1942, Blue, speed 1.
- **setup**: PB-168's experiment, which is the one this row's sentence points at
  (`web/server/air.mjs:77-82`: "PROVISIONAL, pending the DOSBox experiment"). One human seat, war
  room live. Take an enemy CAPITAL with no ground or sea defender on its cell (a defended cell is
  refused either way and proves nothing) and an aircraft with its mission allowance intact at a
  friendly strip inside the restricted radius. Order a BOMBING MISSION (not a strike) at the
  capital's cell. Control on the same map: the same aircraft, an empty enemy NON-capital city.
  Record for each: accepted or refused, the aircraft's readiness after the order, the bombed site
  owner's cash before and after, the site's readiness timer, and the log line the original prints.
- **breakpoint**: `1ac5:0dbe` - the bombing run's resolver, `FUN_1ac5_0dbe` (decompiled.c 8679-8850;
  the `seg:off` is in `web/server/air.mjs:63` and `:87`). The target's subtype read is at :8718
  (`bVar5 = *(byte *)((local_c & 0xff) + 0x1102)`, then `local_4 = bVar5`), the `& 7` at :8778 and
  the `if (local_4 != 5)` at :8779 - with the city arm at :8779-8786 and the oilfield arm at
  :8788-8793.
- **read**: at the breakpoint, the site's subtype byte `DS:0x1102 + slot` (the body's `local_4`),
  which arm the `& 7 != 5` test at :8779 takes, the message id handed to `FUN_1ac5_0968`
  (`0x10` city at :8784 / `0x12` oilfield at :8791), the site's readiness byte `DS:0x10ae + slot`
  (gains 5 on the city arm, :8781-8782; the oil arm adds 1000 to `DS:0x1456` instead, :8788-8789),
  and the bombed site owner's cash in the Monitor One funds readout.
- **expected**:
  - if a capital is a legal bombing target (the code reading, `grep` for a subtype 1/2 test in
    8679-8850 = 0): the mission is ACCEPTED, `1ac5:0dbe` is hit, the subtype 1/2 value falls down
    the `& 7 != 5` city arm at :8779, the message is `0x10`, readiness `0x10ae` gains 5, and the
    cash signature PB-168 uses to identify the city branch (125M off the bombed site's owner)
    appears. The row then settles on the code reading and `BOMB_SITE_KINDS` keeps capitals.
  - if a capital is REFUSED: no breakpoint hit, the aircraft still ready, the owner's cash
    unmoved. That means the image has a subtype arm the export's body does not show; the row
    re-opens with this run and the refusal becomes a port of a measured rule.
  - if the non-capital control is refused too (or never reaches the breakpoint): the run is broken
    by fuel, range or mission slot and the capital result means nothing - rerun before recording
    either candidate.

<a id="r-63"></a>

### R-63 - function sendMission

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - the original's patrol/CAP handler. `config/game.json`'s `air.inactivePatrolFactorSource` records
    that the amount was never recovered and that the port has no effect to scale, and no routine in
    the export is identified as resolving a patrol's outcome - the only air-effect body named in
    the tree is the dogfight `FUN_1ac5_1156`, called from `FUN_1ac5_0afc :8606` and
    `FUN_1ac5_0dbe :8743`, which resolves an arriving mission, not a standing CAP.
  - so two things are missing before a breakpoint exists: the routine a CAP's effect passes
    through, and a measurement design that separates the manual's "less effective" from ordinary
    dogfight chance (a fresh-CAP arm against an inactive-CAP arm, with the same target and the same
    seed, and a count that is big enough to see a factor).
  - PB-743b owes both; writing a factor here first would be the number this row exists to prevent.

<a id="r-67"></a>

### R-67 - function facilityPass

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - the site-side half of the garrison predicate. `web/server/bot.mjs:1080-1103` reads the exe's
    clause (`FUN_107e_1ace`, decompiled.c 1783-1860) and says plainly that the site-side bit `0x80`
    disjunct and the site's `0x58` flags have no field in the port's site record, so "the
    player-visible residue of the marker stays" open (PM 14707).
  - what a run would have to read is that residue: which site-record offsets carry `0x80`/`0x58`
    and which panel, label or sound changes when a piece is pinned there. Neither is named in the
    tree, so there is no breakpoint and no screen region to grade.
  - PB-743b owes: the site-record offsets behind the two flags, and the visible effect they drive;
    only then can a save/setup be written that a run could reproduce.

<a id="r-72"></a>

### R-72 - function occupy

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - Q50(a), the half this row's sentence asks: does an aircraft that is AWAY ON A MISSION survive
    the capture of its base. The capture handler's air loop is already read - `FUN_1c0d_02ce`
    clears every enemy air record whose `FUN_188b_0216` distance to the captured site is under 3
    (`*(undefined1 *)(local_12 + 0x1364) = 0`, decompiled.c 9209-9212, over the 30-slot air table
    at `DS:0x1364`/`DS:0x130a`/`DS:0x1346`, FUN_1ac5_1206) - so what is missing is not the clear
    but the plane's POSITION at that moment: whether a missioned plane's record still reads its
    base cell (and therefore dies by that clear) or the target cell (and therefore survives it).
  - also missing: a save or setup in which the capture lands while the plane is still away - the
    ground unit has to reach the base inside the mission's flight time - and the return path that
    decides where a survivor reappears. No such run is on the record.
  - PB-743b owes the record-position read and the reproducible setup; the clear at 9209-9212 is the
    cite to start from, not a conclusion.

<a id="r-89"></a>

### R-89 - function tickMatch

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - the comparison behind the word "serious" for a friendly city that is not a capital
    (`web/server/tick.mjs:240-246`). `docs/re/SYSTEMS.md` section 21 recovers the message-level
    strings and the warning sentences, not the test, and no routine is named as making the
    level-2/level-3 distinction - so there is neither a breakpoint nor an expected reading, and the
    port's "standing on it or next to it" is a stated port decision, not a measurement.
  - the row's second hit is not its own to run: `web/server/tick.mjs:343-346` is the sight-memory
    ROUND figure and it discharges when R-02's entry above reports passes/round, not from a run of
    its own.
  - PB-743b owes the routine that decides "serious" (and the level gate it feeds); until it is
    named, a run could only report a message that appeared, with no reading that separates the two
    candidate comparisons.

<a id="r-92"></a>

### R-92 - function run

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - the row is the sweep's catch-all again: 73 hits in 32 files minted from one heading,
    `function run`, the first of them the footer sentence in
    `web/test/nodes/combat_vs_doc.mjs:511` ("what this node leaves UNVERIFIED, by the doc's own
    marks"). It is a pile of node footers, not a question, so nothing in it can be run as written.
  - what is missing is the split: one named question per hit, and for each the routine a run would
    break on. Most of the 72 are port labels on values already pinned by their own nodes
    (`era_roster`, `footprints`, `pb240_shop_text`, `pb244_plain_text`, `start_money`), so the
    split is expected to shrink the row rather than grow it - but that is PB-743b's derivation, and
    guessing which of them is a runtime question here would be the same invented breakpoint this
    file refuses to write.
