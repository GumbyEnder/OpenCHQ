# PACKMATCH_AUDIT — what the film row drops, and which drops are deliberate

PB-741. The film row's packer (`web/server/history.mjs`, `packMatch`) is a **whitelist**: it names
the slots it carries, so every field a live match object grows is dropped in silence until someone
remembers this function. Nothing on record said which of those drops were deliberate. This file is
that record, and the packer now names the fields a row has to carry.

The room and slot rows never had the bug: `rooms.packMatch` spreads every non-site field
(`rooms.mjs:123`). The film row does not spread, deliberately — it is the shape a *replay* and a
*Film-to-Game fork* read, not a live room — so its slots are a decision, one per field, written
down here.

## The ruling axis

Every field is ruled **CARRIED**, **DERIVED ON LOAD** or **TRANSIENT**. The question each ruling
answers is: *does a film row have to reproduce this field?* A film row is three things:

1. the round-0 paint of a replay (`web/public/film.mjs:100` reads the start row);
2. the opening position a **Film-to-Game fork** starts from (`lobby.mjs:1363`:
   `forkPackedMatch(row, frame)` → `unpackMatch`);
3. for a final row, the record of the war's last state.

A field whose loss changes the war those three show is CARRIED. A field the loader rebuilds from
the row's own contents is DERIVED ON LOAD (with the `file:line` that rebuilds it). Everything else
is TRANSIENT, and the entry says why losing it is harmless.

## Method (measured, not assumed)

The inventory is the union of three sources, so it is a superset of any one of them:

* the keys of a live mid-war match object, observed **per round** over a 120-round 1942 war and a
  120-round 1986 war (1942: 25 top-level keys; 1986: 26 — the extra one is `nationSway`);
* `openMatch`'s own object literal (`match.mjs:398-449`), which carries fields a played war may
  never rewrite (`roundSeconds`, `handicap`, `capitalSeed`, `capitalSet`);
* every `match.<field> =` write in `web/server` (42 sites), which is how the fields that only
  appear on a code path the probe never drove got into the table (`airRng`, `wasteland`, `late`,
  `aid`, `ceasefire`, `scan`, `botTurnClaims`, …).

That is the limit worth stating: a field written only through an alias (`const m = match`) would be
missed by the third source. No such writer exists in `web/server` at this literal.

## Top-level fields

`slot` is the packer's own key (`-` = the packer has none). `live` = present on a live mid-war
object.

| field | type | live | slot | ruling | evidence |
|---|---|---|---|---|---|
| `era` | string | y | `era` | CARRIED | the replay's era, and every site lookup's key (`rooms.unpackMatch` uses it) |
| `sites` | array | y | `sites` | CARRIED | the board's own rows; the row is the only copy a film has |
| `pieces` | array | y | `pieces` | CARRIED | the units, whole; see the sub-table below |
| `capitals` | object | y | `capitals` | CARRIED | the two seat cells the end screen and the alarm read (`tick.mjs:180`) |
| `satellites` | array | y | `satellites` | CARRIED | 1986/2023 open with one per side (`satellite.mjs:startSatellites`) |
| `sides` | object | y | `sides` | CARRIED — **whole seat**, not `{cash}` | sub-table below; the fork door had to rebuild it by hand (`lobby.mjs:1366-1381` before this card) |
| `round` | number | y | `round` | CARRIED | the replay's frame clock and a fork's starting round |
| `clock` | string | y | `clock` | CARRIED | `"held"` vs `"running"` decides whether a loaded war ticks at all (`tick.mjs:155`) |
| `capitalSeed` | number | y | `seed` | CARRIED (renamed) | PB-486; every per-match stream derives from it (`rng.matchSeedOf`). The row's name is `seed`, and `forkPackedMatch` renames it back — the rename was only half a mapping until this card |
| `over` | boolean | y | `over` | CARRIED | PB-248; a finished war must not come back live |
| `winner` | string | y | `winner` | CARRIED | PB-248 |
| `winReason` | object | y (on end) | `winReason` | CARRIED | the end screen's reason (`view.resultOf`, `view.mjs:762`) |
| `peace` | object | y (1986/2023) | `peace` | CARRIED | PB-305; a cold-war film must not open mid-war, and a live peace must not vanish |
| `sight` | object | y | `sight` | CARRIED | PB-734 fix; `{side: {pieceId: {n,x,y,strength}}}` |
| `capitalSet` | object | y | `capitalSet` — **added** | CARRIED | the WIN CONDITION (`tick.checkWin`, `tick.mjs:111`). `rooms.withCapitalSet` (`rooms.mjs:322`) rebuilds it only for the file years; a rolled year re-rolls from the row, which is "deterministic, though not necessarily the room's original draw". State, not a derivation |
| `attitude` | object | y | `attitude` — **added** | CARRIED | world opinion: seeded at open from the era table (`match.mjs:441`) and moved by every strike (`aftermath.mjs:125`). Nothing rebuilds the moved values |
| `seen` | object | y (9999) | `seen` — **added** | CARRIED | the concealed era's "this seat has found the enemy capital" marks (`view.mjs:98-110`). Losing them re-hides a capital the seat already found |
| `nukes` | object | y | `nukes` — **added** | CARRIED | the launch counter, the per-detonation `boomX` list and the stream state. `nukes.mjs:52-54`: "Created on first read so a match object from a reload … grows the same shape" — losing `rngState` moves every later roll |
| `airRng` | object | y | `airRng` — **added** | CARRIED | `air.mjs:620-622`: "kept on the match object so a reload replays the same rolls" |
| `wasteland` | array | y | `wasteland` — **added** | CARRIED | the scorched cells attrition reads every round (`tick.mjs:184`, `nukestrike.mjs:421`). Not derivable: the blast that painted them is not in the row |
| `late` | object | y | `late` — **added** | CARRIED | the late-war ledger, `late.launched` above all (`late.mjs:215`, read by `aftermath.mjs:450`) |
| `nationSway` | object | y (1986/2023) | `nationSway` — **added** | CARRIED | which country each side has turned (`late.mjs:441-477`) |
| `aid` | object | y | `aid` — **added** | CARRIED | the foreign-aid gifts ledger (`late.mjs:530`) |
| `ceasefire` | object | y | `ceasefire` — **added** | CARRIED | a truce on the table or accepted; the bot and the end screen read it (`bot.mjs:767`, `late.mjs:597`) |
| `siteProvenance` | object | y | `siteProvenance` — **added** | CARRIED | which sites were taken BY FORCE vs BY AID; a row fact, not a property of the board (`provenance.mjs:42-63`) |
| `world` | object | y (9999) | `world` — **added**, conditional | CARRIED | a rolled era's generated geometry is the ROOM's; `rooms.unpackMatch` rebuilds its cells from exactly this (`rooms.mjs:250`) |
| `opponentLevel` | number | y (bot seat) | `opponentLevel` — **added**, conditional | CARRIED | which difficulty the bot seat plays (`bot.mjs:346`, `lobby.mjs:489`) — part of the seat's setup, not a report label |
| `moneyUnit` | string | n (constant) | `moneyUnit` — **added** | CARRIED (declared, not copied) | the purses are integer millions; a row without the marker is read as pre-T-001 whole billions and scaled ×1000 on load (`migrate.mjs:14-27`). `rooms.packMatch` has always written it (`rooms.mjs:172`); the film row did not, so **every Film-to-Game fork multiplied both purses by 1000** |
| `roundSeconds` | number | y | - | TRANSIENT | the room's cadence, re-read from `rules().roundSeconds` when a room is built (`lobby.mjs:1384`) and only used by the wall clock |
| `handicap` | object\|null | y | - | TRANSIENT | a setup LABEL: its effect is already in `sides.*.cash` (`lobby:1066` reports what the slot held). Losing it cannot move a war |
| `foughtRound` | number | y | - | TRANSIENT | a record of the last round a shot landed. `combat.resolve` stopped READING it (`pb202_transport_fight.mjs:53`); it is written for the cadence trace and asserted by tests, nothing on the live path branches on it |
| `firstFight` | object | y | - | TRANSIENT | per-piece "first engagement" bookkeeping for the log's sentence (`tick.mjs:363`); the worst case is one repeated line |
| `alarm` | object | y | - | TRANSIENT | the capital-proximity alarm memory (`tick.mjs:225`), rebuilt from the pieces on the next round. Worst case: one repeated alarm line |
| `cityAlarm` | object | y | - | TRANSIENT | same species, per city (`tick.mjs:255`) |
| `sightSeen` | object | y | - | TRANSIENT | the log's "lost from sight" dedupe window (`log.mjs:984`) |
| `carrierSeen` | object | y | - | TRANSIENT | the log's carrier-detection dedupe (`log.mjs:1067`) |
| `subSeen` | object | y | - | TRANSIENT | the log's submarine-detection dedupe (`log.mjs:1128`) |
| `lossTold` | object | y | - | TRANSIENT | the log's "we lost X" dedupe (`log.mjs:192`) |
| `pendingEvents` | array | y (between rounds) | - | TRANSIENT | a queue the next tick drains into that round's log (`tick.mjs:163`); a save lands between rounds, and at most one round's queued lines are lost |
| `incomeSummary` | object | y | - | TRANSIENT | the round's own income tally, deleted after the dialog reads it (`economy.mjs:869-870`); rebuilt by the next payday (`economy.mjs:717`) |
| `scan` | object | y (while armed) | - | TRANSIENT | an intel pass is a wall-clock bar armed for seconds (`scan.mjs:38-51`); a film row is not a live-session resume and the pass has expired by the time a row is written |
| `openingDeal` | object | y | - | TRANSIENT | a record of what `seedOwners` dealt; its effect is in the sites' owners, and the only reader is a node (`pb656_deal.mjs:135`) |
| `filmStartedAt` | string | y | - | TRANSIENT | the film's own bookmark, written by `startFilm` on the live match (`history.mjs:201`); nothing reads it, and `matches.started_at` is the record |
| `endReason` | string | y (on end) | - | TRANSIENT | read by the results row at finish (`lobby.mjs:768-769`), before the final row is written; the film page derives its reason from `winReason` (`film.mjs:91-99`) |
| `botTurnClaims` | object | y (bot seat) | - | TRANSIENT | the bot's own decision memory (`bot.mjs:912`): it stops the bot repeating a move, it is not war state, and it is re-derived on the bot's next turn |
| `botRepeatPool` | object | y (bot seat) | - | TRANSIENT | same species (`bot.mjs:1496`) |
| `seats` | object | y | - | DERIVED ON LOAD | the seat kinds the bot reads (`bot.mjs:51`); the room stamps it from `room.seats` before a bot seat's first order (`lobby.mjs:69-75`, `:2621`) |
| `ownersSeeded` | boolean | y | - | DERIVED ON LOAD | `rooms.seededOnLoad` marks a loaded row seeded unless the row says `false` (`rooms.mjs:307`) |
| `mode` | — | **n** | `mode` | DERIVED (not a match field) | nothing writes `match.mode`; the room's mode is `room.mode` (`lobby.mjs:1687`) and is recorded in the `matches.mode` column (`history.mjs:199`, `?? "bot"`). The slot reads `null` on every live match measured |
| `capitalList` | — | **n** | `capitalList` | DERIVED (not a match field) | `capitalList` is the VIEW's projection of `capitalSet` (`view.mjs:746`: `siteId`, `name`, `owner`), never a field on a match. The old slot read `match.capitalList`, so the row carried neither the set nor the list — and `film.mjs:100` painted `capitals: []` for every film. The slot is now filled from the set the row carries |

## `sides.<side>` — the whitelist one level down

`openMatch` opens a seat as `sideState` (`match.mjs:236-244`); the live object measured exactly
these keys on both eras.

| field | type | live | slot | ruling | evidence |
|---|---|---|---|---|---|
| `cash` | number | y | `sides.<side>` | CARRIED | the purse the Buy panel spends (`rules.priceOf`) |
| `fuel` | number\|null | y | (inside the seat) | CARRIED | the oil stock, synced from the meter every round (`resources.mjs:191, :212, :220`) |
| `dry` | boolean | y | (inside the seat) | CARRIED | the "the well ran dry" flag, written back from the meter's own dry bit (`resources.mjs:210-213`) |
| `bought` | number | y | (inside the seat) | CARRIED | the purchase SERIAL: a bought unit's id is minted from it (`<side>:<kind>:<n>`), so a fork that reset it could mint an id a piece already holds. `lobby.mjs:1373-1380` reset it to 0 before this card |
| `cities` | array | y | (inside the seat) | TRANSIENT | nothing writes it: `sideState` opens it `[]` and a grep of `web/server` finds no push into it. The live value is `[]` in both eras measured |
| `wells` | array | y | (inside the seat) | TRANSIENT | same: opened `[]`, never written. The ownership lives on the sites |
| `resources` | object | y | (inside the seat) | TRANSIENT | the round's own resource tally, "reported here for the dialog only" (`economy.mjs:724`); the stock itself is `fuel` |

## `peace` sub-fields

`{active, since, units, tickedAt, by, brokenBy, coldWar}` — CARRIED whole, as `peace`. The fork is
allowed to CLEAR an active peace past round 0 and only in that direction (`history.forkPackedMatch`,
PB-305): a round ran, so the peace was already over.

## `sight.<side>.<pieceId>`

`{n, x, y, strength}` — the counter, the last-seen cell and the strength it was last seen with
(`view.mjs:sightMemoryOn`). CARRIED whole.

## `pieces[]` sub-fields

Carried verbatim: the row ships the array, so there is no whitelist at this depth. The union of keys
observed on a live mid-war piece (1942 ∪ 1986) is:

`credit`, `detours`, `domain`, `entrenched`, `facing`, `fightRounds`, `fighting`, `heldBy`,
`heldCell`, `holdRounds`, `id`, `kind`, `lastShotRound`, `maxStrength`, `meter`, `meterDry`,
`militiaRound`, `militiaSite`, `moveDebt`, `moveDebtRound`, `movedRound`, `orderCell`, `overrunBy`,
`overrunCell`, `overrunKind`, `overrunSide`, `pace`, `path`, `pinned`, `repairing`, `revealedBy`,
`revealedRound`, `shots`, `side`, `stillRounds`, `strength`, `transport`, `x`, `y`.

A key whose value is `undefined` (a satellite's `movedRound`) is dropped by the store, which is the
same reading as absent — the node compares material content, not key presence.

## What this card changed

1. `history.packMatch` carries every CARRIED field above (`web/server/history.mjs`).
2. The `capitalList` slot is the projection of the set the row now carries, not a lookup of a field
   that never existed — so a film's round-0 paint has its capitals.
3. `forkPackedMatch` renames the row's `seed` back to `capitalSeed`, so a fork streams on the film's
   own seed instead of a fresh mint.
4. The Film-to-Game door keeps the seat the row carries instead of rebuilding it to a fresh shape,
   which is what silently reset the purchase serial (and flattened the oil stock) on every fork.
5. The row declares `moneyUnit: "millions"`; before this, a fork's `unpackMatch` read the row as
   pre-T-001 billions and multiplied both purses by 1000.

## What this card does not fix

A film row written **before** PB-741 carries no `moneyUnit` marker, so the loader still reads its
purses as whole billions and scales them ×1000 on a fork. The unit is a property of the row, not of
the reader: the port cannot tell a pre-T-001 row from a modern one that simply lacked the marker, and
guessing `millions` for every old row would break the rows the migration exists for.

## Graders

* Node `pb741_packmatch_roundtrip` (`web/test/nodes/pb741_packmatch_roundtrip.mjs`) — round-trips a
  mid-war 1942 and a mid-war 1986 match through the packer and the loader, then through the fork
  door, and fails by field name. It also prints, per era, which late-war doors fired and which slots
  were still null, so "carried and equal" is never confused with "carried, both null".
* Battery `web/test/mutants/pb741_packmatch_mutants.py` — the clean tree plus two mutants: one that
  drops a POPULATED carried slot (the win condition) and must red naming it, and one that puts the
  seat back to `{cash}` and must red naming the seat.
