# DOSBox runbook (PB-743a)

One entry per ledger row whose STATUS cell is open and whose work needs the original on a screen.
PB-743a wrote the entries; PB-743b derived them - six of the seven that were marked
`EXPERIMENT NOT YET DERIVED` are COMPLETE now (R-33, R-53, R-63, R-67, R-73, R-91) and R-94's split
shows the row has no question of its own. `docs/re/DOSBOX_DERIVATIONS.md` carries the derivation
behind every breakpoint added by PB-743b: the export (md5 547f99f9), the `FUN_xxxx_yyyy` and the
line span, so each new `seg:off` can be checked against the bytes instead of trusted.

**The predicate is the STATUS cell, never the method column.** `docs/re/UNVERIFIED_LEDGER.md` at
`7cf3ca5` marks ten needs-DOSBox rows open: R-02, R-15, R-33, R-53, R-59, R-63, R-67, R-73, R-91,
R-94. Two rows keep `DOSBOX` in their method cell and are NOT open - R-10 is settled (verified) and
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


**Two rows are piles of hits, and are split here.** R-53 and R-94 each carry a `split` field: one
named line per ledger hit, marked `RUNTIME` (a question only a run settles, with the row or card
that owns it) or `LABEL` (a port label already pinned by the node named on the same line).
`web/test/nodes/pb743_dosbox_runbook.mjs` grades the count against the ledger's own hit map, so a
hit that is neither named nor marked reds.

---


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

- **status**: COMPLETE
- **era/side/speed**: 1986, Blue, speed 1; the same order once in 1942, Blue, speed 1.
- **setup**: New 1986 game, one human seat, difficulty default, war room reached (`DS:0x1478` = 0,
  `DS:0x147c` advancing). Place ONE ship (kind 5) on water at 176,52 and give it the single order
  176,52 -> 173,43 - the port's measured case (`docs/re/MOVEMENT.md:618-642`). Nothing else gets an
  order, no combat, no air mission. Leave it until it arrives, then five more rounds. Repeat from a
  fresh start in 1942 at speed 1.
- **breakpoint**: `16ee:107a` - the path planner (`FUN_16ee_107a`, decompiled.c 5841-5900): it tests
  the direct walk to the order cell (`FUN_16ee_0728(...,3)` at :5863-5866), and only when that fails
  walks the lane chain (:5874-5890) before it writes the path end. `16ee:0008` - the pass step
  (`FUN_16ee_0008`, :5105-5330): for kind > 4 (:5140-5156) it reads the order cell and the lane
  waypoint byte `0xb0e` (:5159-5165).
- **read**: at each `16ee:107a` hit: the order cell `DS:0x96e + slot*2` / `DS:0xa3e + slot`, the path
  end `DS:0x426 + slot*2` / `DS:0x4f6 + slot`, the waypoint pair `DS:0xaa6` / `DS:0xb76`, the next
  waypoint byte `DS:0xb0e`, and `DS:0xcae` (bit 2 = the planner refused a leg). At each `16ee:0008`
  hit: the ship's own cell `DS:0x1b6 + slot*2` / `DS:0x286 + slot` and the pass cursor `DS:0x147c`.
  Write the per-pass cell list out in pass order.
- **expected**:
  - if the end cell is never a lane anchor (the code reading: the path end is a lane waypoint only
    while the direct walk fails, and becomes the order cell itself at :5897-5898): 173,43 appears
    ONCE in the per-pass cell list, on the pass the walk ends, and no pass shows the ship ON 173,43
    while the path end names a lane waypoint. The port's trim is then a port of measured behaviour
    and R-33 settles on "the original never overshoots its own end cell".
  - if a pass shows the ship ON 173,43 while `DS:0x426`/`0x4f6` name a lane waypoint, and the next
    pass moves it away: the original DOES sail past its dock and come back; the port's trim is a
    deviation and R-33 re-opens with this run as its evidence.
  - if `DS:0xcae` bit 2 is set at a `16ee:107a` hit and the ship still moves that pass: the leg
    refusal is not what the export shows, and the planner's arm structure needs re-reading before
    either answer above is used.

<a id="r-53"></a>

### R-53 - document preamble

- **status**: COMPLETE
- **era/side/speed**: 1986, Blue, speed 1; one more run in 1942, Blue, speed 1 (same body).
- **setup**: New 1986 game, one human seat, difficulty default, war room reached (`DS:0x1478` = 0,
  `DS:0x147c` advancing), stockpile non-zero. Dump the 38 attitude bytes `DS:0x13e4 + i` and the 38
  weight bytes `DS:0x13be + i` before the strike. Launch ONE nuclear strike at a site in a country
  that is NOT one of the two belligerents (`DS:0x1472` / `DS:0x1474` name those two). No other order
  that round. Dump the same 76 bytes at the next round top. Repeat the whole run from a fresh match
  start in 1942.
- **breakpoint**: `15f4:0608` - the permutation's filler (`FUN_15f4_0608`, decompiled.c 4636-4663:
  `d7e[i] = i` at :4646, one hundred `FUN_15f4_0598()` swaps at :4650-4654, then `de2[i] = d7e[i]`
  at :4656-4658), reached once per match start (:13328, :15249). `15f4:0598` - the per-pass swap
  (`FUN_15f4_0598`, :4610-4634), called once per pass from :4501, where the pass also picks its
  piece with `0x147a = DS:[0x147c + 0xde2]` (:4506). `1eb5:1269` - the 38-country sweep
  (`FUN_1eb5_0eae`, `CMP [BP-0x14],0x26`: the rank test is the next compare, :12135).
- **read**: at `15f4:0608`: the two draws `DS:0x1488` / `DS:0x148a` per swap and the 100-byte
  `DS:0xd7e` block when the filler returns. At `15f4:0598` on a strike pass: the two draws it mints
  and the 100-byte `DS:0xd7e` block before and after. At `1eb5:1269`, per country i: `DS:[i+0xd7e]`
  (the rank), `DS:[i+0x13e4]` (attitude), `DS:[i+0x13be]` (weight), and the ladder word `local_a`.
  After the pass: which countries' `0x13e4` moved, and by how much.
- **expected**:
  - if the rank/ladder reading holds (`local_a = 0x14` plus `0x14` per set bit of `local_1c`,
    :12124-12132, so `local_a` is one of 20, 40, 60, 80, 100 = 20 x (1 + popcount) over the four bits
    set at :12055, :12059, :12119, :12122): the countries whose attitude moved are exactly the ranks
    below `local_a` (`DS:[i+0xd7e] < local_a`, :12135) - a PREFIX of the permutation whose size is one
    of those five values - and the nudge at :12148 moves only ranks with `(rank & 1) != 0`. The port
    can then encode the draw instead of taking it supplied.
  - if the moved set is not a rank prefix, or its size is not one of the five ladder values: the gate
    is not the rank test the export shows (a second draw or a per-country roll), R-53 re-opens on the
    disposition half, and the port keeps `nukes.draw` supplied.
  - if one country's rank differs between two `15f4:0598` hits inside one pass: the permutation is
    refreshed more often than the two sites above allow, and the dumped blocks are the evidence.
- **sub-experiment (kept)**: 2023 one-player start, read `DS:0x157e` at the first round top,
  breakpoint `1eb5:03FB` - `FUN_1eb5_039e` hardcodes `0x1DDE` (decompiled.c:11320) and tests no era,
  so the expected reading is `0x4AAB` (19115) if the era branch ran and `0x1DDE` (7646) if the
  hardcoded one-player write wins (`web/server/peace.mjs:25-30`). That is a complete experiment for
  one hit of this row; it is named in the split below as `RUNTIME (R-53 sub-experiment)`.
- **split**: 100 named questions, one per ledger hit (the hit map at this tree): 82 `LABEL` lines are
  port labels already pinned by the file named on the line, and 18 `RUNTIME` lines are questions only
  a run settles, each with the row or card that owns it. The row's own sentence is the first
  `RUNTIME` line and the sub-experiment above is the third and fourth.
  - RUNTIME (R-53) web/server/aftermath.mjs:44 - the rank/ladder gate itself - the run in this entry settles it
  - RUNTIME (era-4 roster) web/server/discoveries.mjs:60 - does the 84-row subtype table carry a ????' row at all - a 2023 roster run reads the table; no address here
  - LABEL web/server/forfeit.mjs:3 - pinned in that file: The three ends are PORT DECISIONS, not recovered rules (Shane, room 7660; PM rulings 1-3 in room
  - RUNTIME (R-53 sub-experiment) web/server/peace.mjs:25 - 2023 one-player start: does the first round top read 0x4AAB (era branch) or 0x1DDE (hardcoded) - DS:0x157e, bp 1eb5:03FB
  - RUNTIME (R-53 sub-experiment) web/server/peace.mjs:29 - the same 2023 seed question from the port's side - settles with the line above, one run
  - LABEL web/server/provenance.mjs:10 - pinned in that file: PB-379, verify-first and UNVERIFIED, so a garrison has no effect.
  - LABEL web/server/provenance.mjs:12 - pinned in that file: Never swayable at any step: PORT DECISION from p.31 L1228 'the remainder of
  - LABEL web/server/provenance.mjs:14 - pinned in that file: switch), UNVERIFIED.
  - LABEL web/server/provenance.mjs:28 - pinned in that file: PB-379 and UNVERIFIED, so a garrison has no effect in this build.
  - LABEL web/server/provenance.mjs:30 - pinned in that file: enemy's foothold stays theirs (PORT DECISION from p.31 L1228 'the remainder
  - LABEL web/server/provenance.mjs:31 - pinned in that file: of that nation' and the (f) foothold, PM 10873 §5, UNVERIFIED).
  - LABEL web/server/ranking.mjs:22 - pinned in that file: Two card items are RULED (PM 11566, PORT DECISION) and are built as ruled: a player appears after
  - LABEL web/server/ranking.mjs:32 - pinned in that file: Card §7.4 as RULED (PM 11566, PORT DECISION): one rated war puts you on the board; the rating is
  - LABEL web/server/worldgen.mjs:82 - pinned in that file: no table for, so it is not applied (PB-502 report, UNVERIFIED mapping).
  - LABEL web/test/nodes/buy_message_text.mjs:8 - pinned in that file: UNVERIFIED against the original until a capture shows a sub-1b balance; this node pins the
  - LABEL web/test/nodes/combat_vs_doc.mjs:19 - pinned in that file: s10 :286 items the doc leaves open -> UNVERIFIED below, never filled from the manual's prose
  - LABEL web/test/nodes/era_roster.mjs:5 - pinned in that file: so it uses the 1986 set and config labels that UNVERIFIED.
  - LABEL web/test/nodes/footprints.mjs:22 - pinned in that file: gate stay tagged MEASURED, and Q54 keeps its UNVERIFIED tag while it is unmeasured.
  - LABEL web/test/nodes/measured_combat.mjs:9 - pinned in that file: - the phase-major tick deviation is deleted           -> the UNVERIFIED head-on sentence loses
  - LABEL web/test/nodes/move_massed.mjs:12 - pinned in that file: the 2nd and 3rd unit of a stack is UNVERIFIED — Open RE Question Q-new — so (b) is the rule
  - RUNTIME (airbase income) web/test/nodes/pb150_income.mjs:23 - capture an enemy airbase and read the payer - the port's captured-strip income is not measured
  - LABEL web/test/nodes/pb178_bomb_radius.mjs:8 - pinned in that file: 1. the config carries both circles, restricted < maximum, and both say UNVERIFIED;
  - LABEL web/test/nodes/pb230_nuke_strike.mjs:15 - pinned in that file: oil fields. 3 and its square shape are a PORT DECISION, UNVERIFIED.
  - LABEL web/test/nodes/pb240_shop_text.mjs:10 - pinned in that file: carries a developer tag (UNVERIFIED / STAND-IN / UNMEASURED / 'archive's note'). PB-244's rule,
  - LABEL web/test/nodes/pb244_plain_text.mjs:4 - pinned in that file: exist to warn a maintainer - UNVERIFIED, UNMEASURED, STAND-IN, 'the archive's note' - belong in
  - LABEL web/test/nodes/pb245_peace.mjs:18 - pinned in that file: live in config `peace` (UNVERIFIED). This file loads a config that SETS both explicitly, so the
  - LABEL web/test/nodes/pb250_bot_ceasefire.mjs:6 - pinned in that file: now is a stated PORT DECISION (bot.mjs:botCeasefireAnswer): the bot accepts only when it holds
  - RUNTIME (bot ceasefire) web/test/nodes/pb250_bot_ceasefire.mjs:7 - the original AI's ceasefire trigger (AI.md:441) - never named in the export
  - RUNTIME (R-91) web/test/nodes/pb263_message_level.mjs:13 - which comparison makes a threat serious - derived in this card, breakpoint 1c0d:0a0c
  - LABEL web/test/nodes/pb283_sub_hide.mjs:16 - pinned in that file: l.752-756, and the card's radar-radius note (the aircraft lane is still an UNVERIFIED stand-in;
  - LABEL web/test/nodes/pb290_capture.mjs:8 - pinned in that file: UNVERIFIED: config combat.repairPerRound is a STAND-IN and the measured row is per PASS
  - LABEL web/test/nodes/pb293_air_inactivity.mjs:11 - pinned in that file: 'less effective' clause rides on a config lever labelled UNVERIFIED (no number invented in code).
  - RUNTIME (recon radius) web/test/nodes/pb295_air_recon.mjs:15 - the original's recon radius was never recovered - no routine named
  - RUNTIME (side switch) web/test/nodes/pb309_switch_sides.mjs:17 - what the original does when a human switches sides mid-match - measured here, not asserted
  - RUNTIME (air base) web/test/nodes/pb325_air_base.mjs:3 - which airstrip a plane is based at when two are on one cell - a port decision with no exe read
  - RUNTIME (base inspect text) web/test/nodes/pb364_site_kind.mjs:6 - the original's inspect wording for a base - a screen read, no address
  - LABEL web/test/nodes/pb371_buy_flow.mjs:6 - pinned in that file: The remake's order is ARM -> place -> charge, a PORT DECISION (the ticket's report): the Buy panel
  - LABEL web/test/nodes/pb374_aid_rules.mjs:33 - pinned in that file: '(f)'). Every one of them is UNVERIFIED / a PORT DECISION in `loyalty.note` + `sources.loyalty`,
  - LABEL web/test/nodes/pb375_hover_nations.mjs:16 - pinned in that file: A flag is art this port does not have, so AC3 of PB-375 is TEXT instead: a PORT DECISION, cited to
  - LABEL web/test/nodes/pb376_nuke_effects.mjs:29 - pinned in that file: The count rule itself is a named PORT DECISION: one city on a 50% roll + 1 per city levelled +
  - LABEL web/test/nodes/pb403_capital_win.mjs:13 - pinned in that file: Neither arm changes a rule. The win-condition manual page is UNVERIFIED (PB-395 DOSBox list);
  - LABEL web/test/nodes/pb406_capital_win_eras.mjs:21 - pinned in that file: The win-condition manual page is still UNVERIFIED (PB-395's DOSBox list); this pin grades the
  - RUNTIME (sub door radius) web/test/nodes/pb413_sub_doors.mjs:22 - is the sub's door radius a per-era value - no routine named
  - LABEL web/test/nodes/pb438_oil_bleed.mjs:4 - pinned in that file: Manual tutorial l.117-118 (page UNVERIFIED in manual_pages.txt): when a side's oil income is less
  - RUNTIME (sight radius, air) web/test/nodes/pb446_fog.mjs:14 - the surface radii are derived (PB-752/PB-762: column 5 of the 6x6 matrix); what stays open is the aircraft/recon lane, which has no read site - the recon run in this entry's sub-experiment settles it
  - LABEL web/test/nodes/pb456_titles.mjs:39 - pinned in that file: [/\bUNVERIFIED\b/, 'a maintainer marker'],
  - LABEL web/test/nodes/pb458_previous_message.mjs:18 - pinned in that file: CAP: the manual's 'about 30' is prose, not a recovered constant (UNVERIFIED); the port uses exactly
  - LABEL web/test/nodes/pb468_air_fail.mjs:29 - pinned in that file: land kinds take nothing (config map, PORT DECISION);
  - RUNTIME (R-91 sibling) web/test/nodes/pb483_lines.mjs:36 - which word the exe's fourth message slot renders, a count or a level - read at the same 1c0d:0a0c breakpoint
  - RUNTIME (match seed) web/test/nodes/pb486_match_seed.mjs:11 - is there a per-match seed routine - 15f4:0608 fills d7e from FUN_2724_0031, but no match-seed store is named
  - LABEL web/test/nodes/pb486_match_seed.mjs:12 - pinned in that file: seed is a PORT DECISION.
  - LABEL web/test/nodes/pb504_notes.mjs:16 - pinned in that file: one-player start may hold 1986's seed. UNVERIFIED, PORT DECISION, written down in peace.mjs.
  - LABEL web/test/nodes/pb528_transfer_confirm.mjs:11 - pinned in that file: Wording is a PORT CHOICE, UNVERIFIED against the archive (it prints no transfer line). The FACTS are
  - RUNTIME (PB-547) web/test/nodes/pb537_nuke_disc.mjs:17 - whether the disc under a nuke is drawn as a square at every era - PB-547 owns the run
  - RUNTIME (paradrop water) web/test/nodes/pb554_lake_paradrop.mjs:6 - does a lake cell count as water for a drop - WATER_MAX_ID is the port's reading, unmeasured for lakes
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:7 - pinned in that file: (`d7e[i] < local_a`) and the ladder bits UNVERIFIED - this node pins only the encoded half.
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:18 - pinned in that file: UNVERIFIED rather than zero.
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:23 - pinned in that file: read UNVERIFIED (PM 12927 §2: log, never silently zero).
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:29 - pinned in that file: 20 x popcount ladder are 'unencoded' / verified false / UNVERIFIED, and an era
  - LABEL web/test/nodes/pb564_fifth_nuke_gate.mjs:9 - pinned in that file: that this build does not contain stays UNVERIFIED - this arm grades only what ships.
  - RUNTIME (kind map) web/test/nodes/pb609_kind_map.mjs:29 - does the engine ever store kinds 10/11 - no writer in the export, so a run reads the piece table after a transform
  - LABEL web/test/nodes/pb695_reinforce_arm.mjs:30 - pinned in that file: PORT DECISION (stated, not hidden): the port's site ids are not a byte, so the word is a record
  - LABEL web/test/nodes/pb701_site_march.mjs:13 - pinned in that file: PORT DECISION, disclosed: the march still ORDERS a cell (the walker needs one); the site word is
  - LABEL web/test/nodes/pb728_ledger_rows.mjs:1 - pinned in that file: Node pb728_ledger_rows — PB-728 (PM 15229/15252): the five cheapest UNVERIFIED ledger rows are
  - LABEL web/test/nodes/pb728_ledger_rows.mjs:12 - pinned in that file: (3) none of the five's own match families still has an open UNVERIFIED / PORT DECISION hit in
  - LABEL web/test/nodes/pb728_ledger_rows.mjs:17 - pinned in that file: its function or line cite, R-02 losing its experiment text, and a new UNVERIFIED line that names
  - LABEL web/test/nodes/pb728_ledger_rows.mjs:27 - pinned in that file: const LEDGER = path.join(ROOT, 'docs', 're', 'UNVERIFIED_LEDGER.md');
  - LABEL web/test/nodes/pb728_ledger_rows.mjs:39 - pinned in that file: const HIT = /UNVERIFIED/PORT DECISION/;
  - LABEL web/test/nodes/pb731_ledger_rows.mjs:1 - pinned in that file: Node pb731_ledger_rows — PB-731 (PM 15264 s4): the NEXT five UNVERIFIED ledger rows (R-06..R-10)
  - LABEL web/test/nodes/pb731_ledger_rows.mjs:13 - pinned in that file: (4) no UNVERIFIED / PORT DECISION line in the tree reopens one of the five, with three
  - LABEL web/test/nodes/pb731_ledger_rows.mjs:28 - pinned in that file: const LEDGER = path.join(ROOT, 'docs', 're', 'UNVERIFIED_LEDGER.md');
  - LABEL web/test/nodes/pb731_ledger_rows.mjs:71 - pinned in that file: const HIT = /UNVERIFIED/PORT DECISION/;
  - LABEL web/test/nodes/pb733_ledger_rows.mjs:1 - pinned in that file: Node pb733_ledger_rows — PB-733: the third bank of UNVERIFIED ledger rows is ruled, and the ruling
  - LABEL web/test/nodes/pb733_ledger_rows.mjs:30 - pinned in that file: const LEDGER = path.join(ROOT, 'docs', 're', 'UNVERIFIED_LEDGER.md');
  - LABEL web/test/nodes/pb733_ledger_rows.mjs:75 - pinned in that file: const HIT = /UNVERIFIED/PORT DECISION/;
  - LABEL web/test/nodes/pb734_sight_memory.mjs:13 - pinned in that file: port's cadence and is labelled UNVERIFIED - one port round is one pass today, so the two call
  - LABEL web/test/nodes/pb739_ledger_rows.mjs:1 - pinned in that file: Node pb739_ledger_rows — PB-739: the fourth bank of UNVERIFIED ledger rows is ruled, and the ruling
  - LABEL web/test/nodes/pb739_ledger_rows.mjs:31 - pinned in that file: const LEDGER = path.join(ROOT, 'docs', 're', 'UNVERIFIED_LEDGER.md');
  - LABEL web/test/nodes/pb743_dosbox_runbook.mjs:44 - pinned in that file: const LEDGER = path.join(ROOT, 'docs', 're', 'UNVERIFIED_LEDGER.md');
  - LABEL web/test/nodes/pb873_marine_assault.mjs:31 - pinned in that file: UNVERIFIED: the size of the manual's "heavy losses" (p.9) - the guard pins the product's two answers (combat path loses the cargo whole, overrun path bills 25 per exchange); a Ghidra read of FUN_194c_03ba's cargo branch or a DOSBox leg settles the original's figures
  - LABEL web/test/nodes/pb873_marine_assault.mjs:38 - pinned in that file: UNVERIFIED: whether the manual's single tank ever fights alone - a multi-transport or weakened-garrison assault is the only reading in which "defeats the infantry, takes heavy losses" matches the product's numbers
  - LABEL web/test/nodes/pb874_foreign_aid_guard.mjs:45 - pinned in that file: UNVERIFIED: whether the original let a capital city be swayed when it stood outside the payer's - the shipped board marks both capitals kind capital, so the city test refuses them ("That cell holds no city.") before the own-city and home-country rules speak; a Ghidra read of the original's aid target test or a DOSBox leg settles the captured-capital case
  - LABEL web/test/nodes/pb878_show_terrain_view.mjs:17 - pinned in that file: drawnPieces filters by scan/own, never by viewMode. PORT DECISION: the port's terrain view
  - LABEL web/test/nodes/pb878_show_terrain_view.mjs:20 - pinned in that file: UNVERIFIED (Q57, Q66): whether the ORIGINAL hid the fog over the terrain view, or handled
  - LABEL web/test/nodes/pb880_show_ownership_view.mjs:23 - pinned in that file: PORT DECISION: the guard pins the port's side-absolute, always-on outline (arm p880-borders).
  - LABEL web/test/nodes/pb880_show_ownership_view.mjs:24 - pinned in that file: UNVERIFIED (Q57, Q66): whether the ORIGINAL limited the outline to the viewer's friendly
  - LABEL web/test/nodes/pb882_show_air_power_view.mjs:55 - pinned in that file: faithfulness of sending an enemy's readiness is UNVERIFIED: the
  - LABEL web/test/nodes/pb884_zoom_guard.mjs:32 - pinned in that file: centres instead - PB-378 PORT DECISION (app.js:170, "the manual fixes neither").
  - LABEL web/test/nodes/pb889_satellite_view_guard.mjs:49 - pinned in that file: PORT DECISIONS AND UNVERIFIED MARKS (the card's AC4/AC1 differences from the manual):
  - LABEL web/test/nodes/pb889_satellite_view_guard.mjs:50 - pinned in that file: PORT DECISION: the Satellite command returns to TERRAIN, not to the view you came from
  - LABEL web/test/nodes/pb889_satellite_view_guard.mjs:55 - pinned in that file: PORT DECISION: destinations are given through the BUY arm's placement door on any screen, and
  - LABEL web/test/nodes/pb889_satellite_view_guard.mjs:58 - pinned in that file: UNVERIFIED: whether the ORIGINAL kept the prior view on the second press (the archive prints
  - LABEL web/test/nodes/pb889_satellite_view_guard.mjs:60 - pinned in that file: UNVERIFIED: whether the ORIGINAL drew the killer's kill radius as a circle on the satellite
  - LABEL web/test/nodes/pb889_satellite_view_guard.mjs:64 - pinned in that file: UNVERIFIED: the original's Satellite command in eras without satellites; the port's era gate
  - LABEL web/test/nodes/pb890_crisis_ring_guard.mjs:40 - pinned in that file: PORT DECISION: the crisis ring on the named cell for CRISIS_MARK_MS stands in for the original's Monitor Two crisis animation.
  - LABEL web/test/nodes/pb935_measured_speed_order.mjs:46 - pinned in that file: PORT DECISION, stated so no arm overclaims: the ABSOLUTE round numbers (9 vs 16 on this extract)
  - LABEL web/test/nodes/pb951_bomb_unready_clamp.mjs:23 - pinned in that file: PORT DECISION (standing, pin header - no product mark; split carried as two R-53 LABEL lines): the archive's
  - LABEL web/test/nodes/pb951_bomb_unready_clamp.mjs:24 - pinned in that file: recovered setter principle is R-05 (UNVERIFIED_LEDGER, SETTLED/VERIFIED): FUN_1c0d_0cb4
  - LABEL web/test/nodes/prices.mjs:6 - pinned in that file: in billions. The sub/cruiser/carrier row order is read from the p.28 icons and is UNVERIFIED.
  - LABEL web/test/nodes/start_money.mjs:28 - pinned in that file: md5 fb777c52); ???? showed 150 on the dialog and is UNVERIFIED (never reached the war room).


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

- **status**: COMPLETE
- **era/side/speed**: 1986, Blue, speed 1; one more run in 1942, Blue, speed 1.
- **setup**: New 1986 game, one human seat, war room live. Blue buys ONE aircraft at a base (kind 5)
  and orders a PATROL (a scramble) so it goes away: `DS:0x13a0 + slot` low nibble > 0 and
  `DS:0x1364 + slot` bit 8 clear is the "away" state (`web/server/air.mjs:703-716`). Red then flies
  one air mission at a target cell within ten spaces of that plane (dist^2 < 101) and inside the
  dogfight radius (dist^2 < 9). Control: the same mission against a plane that is READY at its base
  (`0x13a0` nibble 0, bit 8 set). Five missions per arm.
- **breakpoint**: `1ac5:1156` - the dogfight (`FUN_1ac5_1156`, decompiled.c 8830-8855), and
  `1ac5:1206` - the interceptor search (`FUN_1ac5_1206`, :8863-8905).
- **read**: at `1ac5:1206`: the best squared distance `local_4` and the chosen slot (0xff = none),
  the candidate's `DS:0x1364 + slot` bit 8 at the moment the distance is doubled (:8882-8885), and
  the refusal at :8897-8900. At `1ac5:1156`: the edge word `local_4` (0x19 or 0, :8838-8840), the
  second roll `DS:0x148a` (:8845), the two status bytes after the writes (:8841-8842), and which of
  the four returns the body takes (:8845-8855).
- **expected**:
  - if the edge word is the whole rule (the code reading): the READY arm's `local_4` is 0 and the
    AWAY arm's is 0x19, so no roll in the ready arm lands in a `roll2 < 0x19` band and about a
    quarter of the away arm's rolls do; `DS:0x13a0 + slot` gains 4 in the search and 4 more in the
    dogfight (:8844 calls `FUN_1c0d_0cb4(param_2,4)`, and `FUN_1c0d_0cb4` adds and clamps at 0xF,
    :9555-9561). There is then no multiplier to port and `air.inactivePatrolFactor` retires as a
    stand-in.
  - if the AWAY arm's `local_4` also reads 0 while `0x1364` bit 8 is clear: the ready bit is not the
    discriminator, the edge is set elsewhere, and R-63 re-opens with this run.
  - if no `1ac5:1156` hit happens in the AWAY arm although `1ac5:1206` found the plane (dist^2 < 9):
    the doubling at :8882-8885 is a filter in the image and the effect lives in the search, not the
    dogfight; R-63 re-opens with the search's own numbers.

<a id="r-67"></a>

### R-67 - function facilityPass

- **status**: COMPLETE
- **era/side/speed**: 1986, Red (the AI's turn), speed 1; control run on an unowned cell.
- **setup**: New 1986 game, one human seat, war room live. Put TWO Red pieces on one land cell: a
  strong idle one (`DS:0x89e + slot` = 100, no order) and a second one ordered TO that same cell,
  arriving with `DS:0x96e` = `DS:0x55e` and `DS:0xa3e` = `DS:0x62e`. The cell may be unowned for the
  control arm (the predicate reads no site record, see below). End the turn and let the AI pass run;
  repeat with the idle piece at strength 79 (`DS:0x89e` = 0x4f) and with its `DS:0xc46 + slot` bit
  0x80 set.
- **breakpoint**: `107e:1ace` - the pin predicate (`FUN_107e_1ace`, decompiled.c 1783-1818). The
  destination's record is `lookup_terrain_type(0x96e, 0xa3e)` (:1804-1806), and
  `lookup_terrain_type` (`188b:00d2`, :6380-6404) scans the 100 PIECE slots (`0x906` owner, `0x1b6`
  x, `0x286` y) - so the record it returns is a piece, never a site.
- **read**: at `107e:1ace`: the loop slot `local_8` and its `0x906`, `0xc46`, `0x89e`, `0x836`; the
  lookup result `iVar3` for the destination cell and that piece's `DS:0x89e + iVar3` and
  `DS:0xc46 + iVar3`; the return value; and `DS:0xcae + local_8` after the write (bit 4, :1816-1817).
  Then the AI's own action count for the turn (the pass spends one, :1196-1218) and whether
  `FUN_107e_3bd0` takes its arm at :3716 (`0xc46 & 0x40 == 0` and `0xcae & 4 == 0`).
- **expected**:
  - if the clause chain is the piece's own (the code reading: `0x58` = `0x40|0x10|0x08` of the
    STANDING piece's `0xc46`, and `0x4f < 0x89e` or `0xc46 & 0x80` at :1808): the pin fires exactly
    when a second own piece of that side sits on the destination cell with `0xc46 & 0x58 == 0` and
    either strength above 79 or bit 0x80 set. With only the ordered piece on the cell the pin does
    not fire (its own `0x40` bit is set), and the unowned-cell control behaves like the owned one.
    The row then settles with no site field to model, and the only player-visible residue is the AI
    action the pin spends plus the skipped arms at :3716.
  - if the pin fires in the control arm only when the cell carries an owned site: the site does take
    part after all, the `0x80`/`0x58` reading above is incomplete, and R-67 re-opens with this run.
  - if the pin fires with the idle piece at 79 and no 0x80 bit: the strength clause is not `0x4f <`
    and the comparison at :1808 needs re-reading before the row is used.

<a id="r-73"></a>

### R-73 - function occupy

- **status**: COMPLETE
- **era/side/speed**: 1986, Blue, speed 1; one more run in 1942, Blue, speed 1.
- **setup**: A save (or a played opening) in which a Red city has ONE aircraft based there
  (`DS:0x1382 + slot` = its site index | 0x80), a Blue land unit stands one cell from that city, and
  the Red plane is ordered on a mission to a Blue cell at least three cells away from its base
  (dist^2 >= 9). End the turn so the capture lands while the plane is still away; keep the turn on
  Red's own mission so `DS:0x1478` = 0.
- **breakpoint**: `1c0d:02ce` - the capture handler (`FUN_1c0d_02ce`, decompiled.c 9114-9265): its
  air loop walks the 30 slots (`0x1364`/`0x130a`/`0x1346`) and clears the enemy records within
  dist^2 < 3 of the captured site (:9207-9214: owner test :9209-9211, clears :9212-9213). `1ac5:09c4` - the launch/retarget write
  (`FUN_1ac5_09c4`, :8524-8573) that puts the mission cell into the record's own position
  (:8551-8563, the +8 at :8567-8568).
- **read**: at `1ac5:09c4`: the plane's slot, `DS:0x130a + slot*2` / `DS:0x1346 + slot` after the
  write, `DS:0x1382 + slot` (site | 0x80), and `DS:0x13a0 + slot` (the 8 it adds, :8567-8568). At
  `1c0d:02ce`: the captured site's x/y, and for every enemy air slot the owner byte `0x1364`, the
  position `0x130a`/`0x1346`, `0x1382`, and `FUN_188b_0216(site, position)`. After the capture: the
  same record next pass, and where the plane reappears.
- **expected**:
  - if the record follows the mission (the code reading: :8551-8553 writes the target cell, and the
    transfer arm at :8560-8561 writes the base piece's cell): the away plane's record sits at its
    TARGET, at least three cells from its base, so the clear at :9212-9213 passes it by - the record
    survives the capture, and Q50(a) answers "a plane away on a mission survives the loss of its
    base" unless the mission target itself is within two cells of the captured site. A plane sitting
    at home (bit 8 clear, position = its base cell) is the one the loop clears.
  - if the record still reads the base cell at the capture: the clear zeroes it, the plane vanishes
    on the capture round, Q50(a) answers "dies", and the port's occupy owes a clear of aircraft
    based at a captured site.
  - if the record sits at the target but its owner byte is still the enemy's while the capture round
    runs: the loop's owner test (`0x1364 & 0xc0` against the capturer's `^ 0xc0`, :9209-9211) is
    inverted somewhere, and the distance arm alone proves nothing until that is re-read.

<a id="r-90"></a>

### R-91 - function tickMatch

- **status**: COMPLETE
- **era/side/speed**: 1986, Blue, speed 1; one run at message level 3 (`DS:0x1552` = 3) and one at
  level 1 (`DS:0x1552` = 1).
- **setup**: New 1986 game, one human seat, war room live, a Blue NON-capital city standing with no
  Blue garrison (`DS:0x1102 + site` is the owner byte, `& 7` < 3 for a city). Put ONE Red land piece
  at a known distance from it, ordered to a cell next to the city so it qualifies as approaching
  (`0xc46 & 7 != 0` and its destination closer than its position). Run one round. No piece may enter
  combat that round. Repeat with two Red pieces, and once with the nearest one on the city cell.
- **breakpoint**: `1c0d:0a0c` - the site alarm (`FUN_1c0d_0a0c`, decompiled.c 9423-9471), called per
  site from the round pass (:4503) and from the capture handler (:9104).
- **read**: at `1c0d:0a0c`: `param_2` (the level word, `3 - DS:0x1552`), the three
  `FUN_188b_07c4` returns - enemy count << 8 | nearest dist^2 (:9442-9446), the friendly count
  (:9449-9450, radius 0x19) - `local_e` after :9448 and :9451-9452, the cooldown write
  `DS:0x11fe + site` (:9455-9461), and whether the id reaches `FUN_259b_055e(0xf9,...)` at :9469.
  Cross-check the level byte itself at `DS:0x1552` (clamped at 3, :10214-10216).
- **expected**:
  - if the count comparison is the rule (the code reading): the line's id 0xf9 is queued exactly when
    `(3 - DS:0x1552) <= local_e` and `(3 - DS:0x1552) != 3`, with
    `local_e = (nearest enemy dist^2 < 10) + max(0, enemies - friendlies)` when
    `enemies > friendlies + 1` (:9448-9452) - so at level 0 (`0x1552` = 0) nothing prints; at level 3
    (`0x1552` = 3) `param_2` arrives as 0 and :9462-9464 raises it to 1, so the print block needs
    `local_e` >= 1 (the `local_e != 0` test at :9455 wraps all of it): the nearest approaching
    enemy's dist^2 must be < 10, or there must be more enemies than friendlies + 1 in range. A lone
    enemy inside the alarm radius (dist^2 < 100) but at dist^2 >= 10, with no second enemy and no
    friendly, leaves `local_e` = 0 and prints nothing at any level. The word "serious" is then that
    sum against the level, not an adjacency test, and `FUN_188b_07c4` (`188b:07c4`, :6798-6864) is
    its meter.
  - if the line prints with the enemy five cells away at level 3 but `local_e` reads 0: the level
    test is not the one at :9465 and the alarm's second caller (:9104) is doing something else; R-91
    re-opens with both call sites' readings.
  - if the line never prints while `local_e` >= the level and the owner is the acting side: the
    seat test `uVar1 == DS:0xc350` (:9465) or the id 0xf9 lookup is wrong, and the port's own
    `serious` tag cannot be called a port of anything until that is re-read.

<a id="r-93"></a>

### R-94 - function run

- **status**: EXPERIMENT NOT YET DERIVED
- **what is missing**:
  - nothing runnable. The row is the sweep's catch-all for the word in test nodes' own `run()`
    bodies: 73 hits in 32 files, and 67 of them are `LABEL` lines below - an assert or a footer that
    names the label it pins, so the node in that same file is the thing that settles it and no
    original address is involved.
  - the 6 `RUNTIME` lines are real questions, and none is this row's own: four belong to rows that
    are derived in this same card (R-73's Q50(a), twice, and R-02's round cadence, twice) and two
    are the sight radius and the recon radius, for which no routine is named yet.
  - why the disassembly cannot settle the row: every hit is a port sentence. A `FUN_xxxx_yyyy :line`
    cite has to attach to something the bytes compute, and there is nothing of that kind here - the
    row needs a ruling that says so (the sweep's grouping minted it from a footer), not a seg:off.
    That is PM business, and the split is what makes the case for it.
- **split**: 75 named questions, one per ledger hit (the hit map at this tree): 69 `LABEL` lines and
  6 `RUNTIME` lines, each with the row or card that owns it.
  - LABEL web/test/nodes/combat_vs_doc.mjs:511 - pinned in that file: - what this node leaves UNVERIFIED, by the doc's own marks -
  - LABEL web/test/nodes/combat_vs_doc.mjs:523 - pinned in that file: ' items UNVERIFIED; PB-347 fixed the s2.3 clause order and range unit, PB-348 the s6 per-kind sea amount and t
  - LABEL web/test/nodes/era_roster.mjs:40 - pinned in that file: eq(setOf(rosterFor('9999')), setOf(LATE), 'the ???? era uses the 1986 set (UNVERIFIED)');
  - LABEL web/test/nodes/era_roster.mjs:94 - pinned in that file: ok(/UNVERIFIED/.test(String(sourceOf('rosters.9999'))), 'the ???? roster is not labelled UNVERIFIED');
  - LABEL web/test/nodes/footprints.mjs:200 - pinned in that file: if (!/UNVERIFIED/.test(String(fp.q54 // ''))) fail('placement.footprint.q54 lost its UNVERIFIED tag');
  - LABEL web/test/nodes/footprints.mjs:203 - pinned in that file: if (!/MEASURED/.test(String(fp.frame // '')) // /UNVERIFIED/.test(String(fp.frame // ''))) {
  - LABEL web/test/nodes/footprints.mjs:206 - pinned in that file: if (!/MEASURED/.test(String(fp.gate // '')) // /UNVERIFIED/.test(String(fp.gate // ''))) {
  - LABEL web/test/nodes/late_kit_visible.mjs:65 - pinned in that file: if (/\b(UNVERIFIED/UNMEASURED/STAND-IN)\b/.test(nuke.text)) fail('the nuke text still hands the player a devel
  - LABEL web/test/nodes/measured_combat.mjs:44 - pinned in that file: if (/MEASURED/i.test(source) && !/STAND-IN/UNMEASURED/UNVERIFIED/i.test(source)) {
  - LABEL web/test/nodes/measured_combat.mjs:54 - pinned in that file: 'UNVERIFIED' also sits in deviations.source, so an entry-wide match stays green on an entry
  - LABEL web/test/nodes/measured_combat.mjs:59 - pinned in that file: && deviations.value.some((line) => /Head-on outcome when both seats order an attack on one cell in the same ro
  - LABEL web/test/nodes/measured_combat.mjs:61 - pinned in that file: fail('config.combat.deviations no longer records the UNVERIFIED head-on outcome (D-032; PB-527 deletes the pin
  - LABEL web/test/nodes/ownership.mjs:132 - pinned in that file: PB-385, PORT DECISION of 10938: an oil well's nation is its PRODUCER word (Russia is its own
  - LABEL web/test/nodes/pb120_capital_label.mjs:147 - pinned in that file: '(site rows on the era's seat cells; original 2023 capitals are UNVERIFIED)');
  - LABEL web/test/nodes/pb228_nation_loyalty.mjs:291 - pinned in that file: if (/\b(UNVERIFIED/UNMEASURED/STAND-IN)\b/archive's note/i.test(brief.text)) {
  - LABEL web/test/nodes/pb240_shop_text.mjs:86 - pinned in that file: eq(/UNVERIFIED/.test(String(config.sources.prices.killerSat)), true,
  - LABEL web/test/nodes/pb240_shop_text.mjs:87 - pinned in that file: 'config sources.prices.killerSat no longer records the UNVERIFIED provenance');
  - LABEL web/test/nodes/pb240_shop_text.mjs:98 - pinned in that file: eq(/UNVERIFIED/.test(String(config.satellite.killerSpeedSource)), true,
  - LABEL web/test/nodes/pb240_shop_text.mjs:99 - pinned in that file: 'config satellite.killerSpeedSource no longer records the UNVERIFIED speed');
  - LABEL web/test/nodes/pb244_plain_text.mjs:125 - pinned in that file: const code = stripComments(source).replace(/^\s*export const [A-Z_0-9]+ = '(?:UNVERIFIED/UNMEASURED/STAND-IN)'
  - LABEL web/test/nodes/pb244_plain_text.mjs:178 - pinned in that file: itself, so it cannot LATER grow into a rendered UNVERIFIED tag.
  - LABEL web/test/nodes/pb244_plain_text.mjs:205 - pinned in that file: draw/ladder/verified/fixedMoved, `statement` carries the UNVERIFIED sentence - both are for a
  - LABEL web/test/nodes/pb244_plain_text.mjs:223 - pinned in that file: say(JSON.stringify(event)) renders the UNVERIFIED sentence without naming encode or ackEvents.
  - LABEL web/test/nodes/pb244_plain_text.mjs:272 - pinned in that file: ['air.inactivePatrolFactorSource', config.air && config.air.inactivePatrolFactorSource, /UNVERIFIED/],
  - LABEL web/test/nodes/pb244_plain_text.mjs:274 - pinned in that file: ['blast.source', config.blast && config.blast.source, /STAND-IN/NOT recovered/not recovered/UNVERIFIED/],
  - LABEL web/test/nodes/pb244_plain_text.mjs:275 - pinned in that file: ['satellite.note', config.satellite && config.satellite.note, /STAND-IN/UNMEASURED/UNVERIFIED/],
  - LABEL web/test/nodes/pb244_plain_text.mjs:276 - pinned in that file: ['sources.prices.killerSat', config.sources && config.sources.prices && config.sources.prices.killerSat, /UNVE
  - LABEL web/test/nodes/pb244_plain_text.mjs:280 - pinned in that file: ['loyalty.note', config.loyalty && config.loyalty.note, /STAND-IN/UNVERIFIED/],
  - LABEL web/test/nodes/pb244_plain_text.mjs:281 - pinned in that file: ['sources.loyalty', config.sources && config.sources.loyalty, /STAND-IN/UNVERIFIED/],
  - LABEL web/test/nodes/pb293_air_inactivity.mjs:231 - pinned in that file: if (!/UNVERIFIED/.test(String(air.inactivePatrolFactorSource // ''))) {
  - LABEL web/test/nodes/pb293_air_inactivity.mjs:232 - pinned in that file: fail('pb293: air.inactivePatrolFactorSource does not say UNVERIFIED; the amount was never recovered');
  - LABEL web/test/nodes/pb293_air_inactivity.mjs:244 - pinned in that file: + factor + ' (UNVERIFIED)');
  - RUNTIME (recon radius) web/test/nodes/pb295_air_recon.mjs:188 - the original's recon radius - no routine named
  - LABEL web/test/nodes/pb295_air_recon.mjs:189 - pinned in that file: } else if (!/UNVERIFIED/STAND-IN/UNMEASURED/i.test(String(source))) {
  - LABEL web/test/nodes/pb374_aid_rules.mjs:145 - pinned in that file: must(/swayGifts/.test(sources) && /UNVERIFIED/i.test(sources),
  - LABEL web/test/nodes/pb374_aid_rules.mjs:146 - pinned in that file: '(0) config sources.loyalty does not carry the swayGifts UNVERIFIED label');
  - LABEL web/test/nodes/pb374_aid_rules.mjs:507 - pinned in that file: aid or alliance. A city the enemy took BY FORCE stays theirs at every step (PORT DECISION from
  - LABEL web/test/nodes/pb374_aid_rules.mjs:508 - pinned in that file: p.31 L1228 'the remainder of that nation' and the (f) foothold, UNVERIFIED; p.30 'Garrison its
  - LABEL web/test/nodes/pb374_aid_rules.mjs:652 - pinned in that file: PORT DECISION owned by PM 10887 (frodo 10886 §1), re-ruled by PM 10898: a city a nuke's
  - LABEL web/test/nodes/pb374_aid_rules.mjs:654 - pinned in that file: (UNVERIFIED). A city the switch pushes to nobody stays unowned and UNMARKED - that is aid's own
  - RUNTIME (sight radius) web/test/nodes/pb446_fog.mjs:162 - the aircraft stand-in's value stays UNVERIFIED - no routine named yet
  - LABEL web/test/nodes/pb456_titles.mjs:149 - pinned in that file: expect(/PORT DECISION, UNVERIFIED/.test(header), 'messagelevel.mjs's header lost the 'serious' note');
  - LABEL web/test/nodes/pb458_previous_message.mjs:239 - pinned in that file: The ENTRY gate (PORT DECISION, room 11845): the level decides what may enter the ring, not only
  - LABEL web/test/nodes/pb504_notes.mjs:72 - pinned in that file: must(/UNVERIFIED/.test(peace) && /PORT DECISION/.test(peace),
  - LABEL web/test/nodes/pb504_notes.mjs:73 - pinned in that file: 'the 1eb5 note is not labelled UNVERIFIED / PORT DECISION');
  - LABEL web/test/nodes/pb514_missile_shield.mjs:99 - pinned in that file: must('b', !/2 cells/STAND-IN/UNVERIFIED/.test(nuke.text), 'the briefing still prints the retired stand-in: ' +
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:118 - pinned in that file: must(/UNVERIFIED/.test(String(rules().nukes.attitudeWeightsSource)),
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:180 - pinned in that file: must(/UNVERIFIED/.test(String((rules().nukes.sweepCodec // {}).statement)),
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:181 - pinned in that file: '(h-codec) the statement must live in CONFIG, tagged UNVERIFIED (PB-244 forbids the tag in '
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:183 - pinned in that file: must(/UNVERIFIED/.test(String(report.encode.statement)),
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:184 - pinned in that file: '(h-codec) the statement must mark the unencoded half UNVERIFIED: ' + report.encode.statement);
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:200 - pinned in that file: must(/UNVERIFIED/.test(String(loose.encode.statement)),
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:351 - pinned in that file: && /UNVERIFIED/.test(String(event.encode.statement)),
  - LABEL web/test/nodes/pb555_loyalty_sweep.mjs:352 - pinned in that file: '(h-codec) the event statement must name the entering count and the UNVERIFIED half: '
  - LABEL web/test/nodes/pb563_switch_log.mjs:132 - pinned in that file: must(!/UNVERIFIED/UNMEASURED/STAND-IN/\bencode\b/\bstatement\b/.test(String(hits[0].text)),
  - LABEL web/test/nodes/pb676_attrition.mjs:195 - pinned in that file: 'desert/jungle/polar and over an enemy city. The earlier DOSBox UNVERIFIED label is RETIRED.');
  - LABEL web/test/nodes/pb728_ledger_rows.mjs:99 - pinned in that file: if (rel === 'docs/re/UNVERIFIED_LEDGER.md') continue;
  - LABEL web/test/nodes/pb731_ledger_rows.mjs:149 - pinned in that file: if (rel === 'docs/re/UNVERIFIED_LEDGER.md') continue;
  - LABEL web/test/nodes/pb733_ledger_rows.mjs:212 - pinned in that file: if (rel === 'docs/re/UNVERIFIED_LEDGER.md') continue;
  - RUNTIME (R-02) web/test/nodes/pb734_sight_memory.mjs:165 - how many original rounds the six tick steps are - R-02's cadence leg answers it
  - RUNTIME (R-02) web/test/nodes/pb734_sight_memory.mjs:167 - the same round figure as the port's one-round-one-pass stand-in - settles with R-02
  - LABEL web/test/nodes/pb739_ledger_rows.mjs:121 - pinned in that file: must(existsSync(LEDGER), 'pb739: docs/re/UNVERIFIED_LEDGER.md is missing');
  - LABEL web/test/nodes/pb743_dosbox_runbook.mjs:153 - pinned in that file: must(existsSync(LEDGER), 'pb743: docs/re/UNVERIFIED_LEDGER.md is missing');
  - LABEL web/test/nodes/pb882_show_air_power_view.mjs:182 - pinned in that file: fail("(p882-enemy-plane-fog) a visible enemy aircraft carries its readiness on the wire: state \"inactive\" and the rounds left (5), marked UNVERIFIED against the original
  - LABEL web/test/nodes/pb884_zoom_guard.mjs:180 - pinned in that file: fail("(p884-crisis-center-no-zoom) the crisis jump changes the zoom - the port CENTRES at the player's zoom (PB-378 PORT DECISION, app.js:170), the manual's Monitor Three focus is not the port's behaviour");
  - LABEL web/test/nodes/prices.mjs:95 - pinned in that file: if (!/row order from p\.28 icons: UNVERIFIED/.test(sourceOf('prices.' + kind))) {
  - LABEL web/test/nodes/prices.mjs:106 - pinned in that file: console.log('criterion 8 ok: every price, payEvery, cityIncome and the PB-150 payingCount carry their source;
  - LABEL web/test/nodes/resources.mjs:122 - pinned in that file: must(!/recovered/archive/STAND-IN/UNVERIFIED/UNMEASURED/i.test(paid.error),
  - LABEL web/test/nodes/start_money.mjs:78 - pinned in that file: if (!/UNVERIFIED/.test(sources['9999'] // '')) fail('the ???? era must be marked UNVERIFIED in sources.startPo
  - LABEL web/test/nodes/start_money.mjs:79 - pinned in that file: console.log('criteria 1-2 ok: per-era player pool wired with a source; 9999 still labelled UNVERIFIED');
  - LABEL web/test/nodes/start_money.mjs:92 - pinned in that file: if (!/UNVERIFIED/.test(handicapSources.range)) fail('the 0-999/1 range must be labelled UNVERIFIED (it was nev
  - LABEL web/test/nodes/start_money.mjs:102 - pinned in that file: console.log('criterion 3 ok: 1918 010 / 1942 030 / 1986 050 / 2023 600 (CAPTURED) / ???? 150; 0-999 step 1 lab
  - RUNTIME (R-73) web/test/nodes/t021_layers.mjs:332 - Q50(a): does a plane away on a mission survive its base's capture - derived in this card, breakpoint 1c0d:02ce
  - RUNTIME (R-73) web/test/nodes/t021_layers.mjs:334 - the same Q50(a) string seen from the source registry - settles with the line above
  - LABEL web/test/nodes/territory.mjs:334 - pinned in that file: choice (whether the 1990 original does the same is UNVERIFIED), not a recovered rule. Without

<a id="r-99"></a>

### R-99 - PB-819: the post-30 army pass - whose counters, what the 0xc394 0x80 bit is, and 0xe934

- **status**: COMPLETE
- **era/side/speed**: 1942, Blue human, Red AI, speed 1 for the counter read; 1986, Blue human, Red
  AI, speed 1 for the matrix bit and `0xe934` (it has both islands and connected ground); the same
  counter read once more in 9999 at speed 2, which is the era the pass's round gate is written for.
- **setup**: DOSBox 0.74-3, `CHQ.EXE`, one human seat, difficulty default, war room reached
  (`DS:0x1478` = 0). Reserve the breakpoints BEFORE the first AI turn. For the counter read, buy Red
  one land unit through the debugger between its second and third pass, so the acting seat's roster
  moves by exactly one and the other's does not - a single snapshot cannot separate the two readings
  of `FUN_107e_04ae`'s stride because the two spans are symmetric. For the matrix read, pick one Red
  site on the far island and one Blue home site adjacent to the front, and name both by their cells
  (`DS:0xf5e`/`0x1006` words for sites) before the run.
- **breakpoint**: `107e:3bd0` (the AI pass entry), `107e:3c3d` (the force arm's round gate),
  `107e:3c75` (the `0xe934` load), `107e:3f14` and `107e:3f18` (the matrix pointer load and the
  `0x80` test), `107e:3f6c` (the tank's round gate), `107e:3f86` (the tank's draw).
- **read**: at each `107e:3bd0` hit, `d ds:c350 l 1` (the owner word `0xe942` is `0xc350 ^ 0xc0`,
  written from `0xdb02` at :10425-10428), then `d ds:c3b6 l 6` (the six bytes `0xc3b6..0xc3bb`), then
  `d ds:906 l 100` and count the records whose `(byte & 0xc0) == *c350`, splitting land from hull on
  the low nibble (`> 6` = hull, 04ae :823). At each `107e:3c75` hit, read `[BP-0x12]` (the land
  share), `d ds:e934 l 1` and `d ds:e488 l 1`. At each `107e:3f14` hit, `SI` is the matrix offset and
  `ES` its segment and `BX` the index, so `d ES:BX l 1` reads the byte the next instruction tests;
  do the same at `107e:3e99` (the same table, masked `& 0x7f` as a cost). Record the index pair the
  asm forms at BOTH sites (`site*0x54 + slot` at :3e8b-3e92 and at :3f09-3f11) and the two cells it
  names.
- **expected**:
  - if the reader reading holds (every reader inside `3bd0` names `0xc3b6..b8` as the ACTING
    seat's): the span that moves by +1 on pass 3 is `c3b6/c3b7` (and `c3b8` if a plane is bought),
    and `0xc3b9..bb` is the other seat's.
  - if the stride reading holds (`04ae`'s `+3` at :823 / :830-832): the span that moves is
    `c3b9/c3ba` (and `c3bb`), and `0xc3b6..b8` is the OTHER seat's - which makes 3270-3275 read the
    enemy's land share against the seat's own `0xe934`, and flips the force arm's direction.
  - if BOTH spans move, or the census matches neither under `*c350` being 0x40 or 0x80: `04ae` is
    not a plain census, R-99 re-opens, and the pair needs its own row before any arm is ported.
  - if a CONNECTED pair of sites reads `0x80` at `107e:3f18`: the bit is not "no route", the tank's
    odds term at 3373 is not that counter, and input 2 stays open.
  - if `0xe934` reads `100` on a pass where 065c's `local_4` was 0: the store at :1017 is
    misread and the 50-formula needs re-deriving; expect `50` there and
    `50 + ((local_20*100)/local_4) >> 1` otherwise, averaged `(x + 100) >> 1` while `0xe488` is
    clear, i.e. always inside 50..100.
  - if any run shows `0xe934` outside 50..100, the formula is wrong and R-99 re-opens with the
    accumulator pair named.


<a id="r-100"></a>

### R-100 - PB-820: a remembered contact - does the original paint a route, and is the cap the same three?

- **status**: EXPERIMENT NOT YET DERIVED
- **the run (filed by PB-820, not yet run)**: 1986, one human seat, Red AI, speed 1. Order a Red unit
  along a route longer than three cells so that part of it crosses a cell the seat can see, then let
  the unit walk out of sight and let its sighting memory age (`DS:0xc46` low bits reaching 7 - the
  point where `FUN_194c_061c` stops drawing the row, R-04). Before it ages out, put the pointer back
  over the remembered row and watch the map: a route that appears means a memory row is drawable
  where this port draws none, a route of exactly three cells means the manual's cap covers a memory
  row too, and a route longer than three means the cap is a sighted-contact rule. Repeat with Show
  Paths armed and the pointer off the unit, because the port's cap paints there as well.
- **what is missing**: no cite in this tree names the painter that walks a piece's route onto the map,
  the buffer it walks, or the comparison that stops at three cells - the cap is the manual's sentence
  (`p.12`, manual_pages l.310) and the port's config, not an address. Three things must be derived
  before a breakpoint can be spent: (1) the painter and the DS segment/offset of the path array it
  walks, so a breakpoint can land on the draw; (2) the gate that decides whether a row whose
  `0xc46 & 7` counter has aged - seen, not currently sighted - is drawable at all; (3) the constant
  and the compare that limit the walk to three cells, and whether own and enemy pieces take the same
  compare. Until those three are named the run above settles the port's question by observation and
  cannot produce a `seg:off`.
