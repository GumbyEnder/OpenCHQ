# Sighting memory — the exe's spot byte against the port's no-memory fog (PB-596)

**Card:** PB-596 (low, design note only). Cut by the PM at room 13398 ("design note first, no code
yet"), restated at 13468. **Status: no product byte.** Everything below is read from the tree at
`ca7531f` (the PB-595 head) and from the Ghidra export; nothing in `web/` changed.

Sources: `decompiled.c` at `/mnt/nas/projects/Command HQ/modern/docs/ghidra/export/decompiled.c`
(cited by FILE line number), `Command HQ/Manual.pdf` read through `pdftotext -layout` (cited by
PRINTED page number), and `docs/re/SUB_VISIBILITY.md` for the spot byte's role in sub visibility.

## 1. What the exe keeps: one byte per piece, and it counts

The exe has exactly one piece of memory per unit: the low three bits of the flag byte `0xc46`.

- `0` — not drawn by anyone. `1` — drawn. `6` — drawn, and the piece is a submarine. Values `2`-`5`
  and `7` are the same counter part-way through its climb; they carry no second meaning. The draw
  gate reads only "non-zero" (`FUN_188b_027a` 6523-6538 → `FUN_2c85_0144` 23593-23620 draws the
  piece; state 0 → `FUN_2c85_0798` → `FUN_2c85_0652` 23880-23892 repaints the ground **under** it).
- **Writer** `FUN_194c_0832` (7395-7549), called once per piece per war-room pass (call at `:4542`).
  It skips its own side (`:7487`), compares `FUN_188b_0216`'s squared distance with its bound, and
  when the piece is in range writes `local_14` into the low three bits (`:7520`). `local_14` is `1`
  (`:7499`), or `6` when the TARGET's kind is 7 / submarine (`:7500-7501`).
- **Ticker** `FUN_194c_061c` (7297-7333) runs over all 100 slots each pass: `s = s & 7; if (s != 0)
  s = (s + 1) & 7;` (`:7318-7322`), then repaints when "is it zero" flipped (`:7326-7327`).

The counter never clears itself downward. It climbs `1 … 7`, wraps to `0`, and while the observer
keeps looking the writer re-pins it to `1`/`6` every pass. So the dwell after observation STOPS is:

| last write | passes still drawn after that one | total passes drawn |
| --- | --- | --- |
| `1` (surface piece) | 6 (`2,3,4,5,6,7`) | 7 |
| `6` (submarine) | 1 (`7`) | 2 |

`docs/re/SUB_VISIBILITY.md` says "at most seven passes", which is right as a bound and wrong as the
submarine number: a boat is off the screen after **two** passes. That asymmetry is the exe's own —
the writer stamps submarines higher up the same counter, so the same tick retires them sooner.

Two consequences that matter more than the dwell:

1. **The memory is at the live cell, not the last-seen cell.** The gate draws the PIECE (`2c85_0144`
   takes the piece's current coordinates), so a remembered unit is shown where it is now, with its
   current strength. It is a live unit you keep seeing for a few passes — not a ghost of a contact.
2. **It is one byte for the whole map, not per seat.** The writer skips its own side, so the byte is
   effectively "the opponent's eyes". With one human at one keyboard that is one viewer; on a server
   with two human seats it is not, and the note proposes per-seat storage below (a PORT DECISION).

Short-circuits: `0xe948` the Show-Who toggle (`:10411-10441`) and `0xe296` reveal-all override the
gate. A third global, `0x1478`, is a screen/mode word, and the clear it guards cannot run. The ticker does
carry `if (0x1478 != 0) spot &= 0xf8` (`:7323-7324`), but both callers of the ticker hold the word at
zero across the call: the war-room pass skips the tick when a screen is up (`:4696`), and the only
recompute call zeroes the word two lines before it and restores it two lines after (`:11271-11276`).
So no game event — load, new game, era change or war start — clears a spot byte. It also gates a
dozen menu and phase paths (`:57`, `:106`, `:1241`). **PB-602** measured this; the writers, both
call sites and the port side are in `docs/re/PB602_0x1478_SPOT_CLEAR.md`.

## 2. What the port does today

| layer | where | behaviour |
| --- | --- | --- |
| distance | `web/server/view.mjs:65`, `:72` | Chebyshev with X wrap; radius `sightCells` = 8 (`config/game.json:390`) |
| who is on the wire | `view.mjs:230` `seenReason`, loop at `:512-520` | recomputed **per request**; a piece with no reason is dropped from the payload that round |
| ordinary sight | `view.mjs:256` | `withinSight` (surface) / `withinSubSpot` (sub, PB-595, `:131`) |
| sub gate | `view.mjs:241` | a still, non-fighting boat is not on the surface at all (PB-283/PB-593) |
| paid reveals | `view.mjs:266-281` | `revealedRound`/`revealedBy`; lifetime = the bar's pass, else the stamp's round |
| one real memory | `view.mjs:168-183` `capitalVisible` | per-seat **one bit** (`match.seen`), permanent, concealed era only |

There is no per-piece dwell anywhere. The port's map is "now"; the exe's is "now plus a fading tail
of at most seven passes, two for a boat".

`packMatch` (`web/server/history.mjs:83-110`) is an explicit allowlist and does not carry
`match.seen` — so the one memory the port already has is per-session and resets on every save/reload
today. Any new memory inherits that hole unless it is added there.

## 3. What the player sees differently, line by line

| # | situation | manual (printed page) | exe | port today |
| --- | --- | --- | --- | --- |
| 1 | a tank steps out of radar range | p.12 "enemy units will appear when they are within radar scanning distance of your units" | stays drawn 7 passes from the last sighting | gone the round it leaves |
| 2 | a boat you spotted stops moving | p.24 "Once spotted, they can be seen at normal scan range" | writer stops stamping; the `6` decays in 2 passes | `subHidden` turns on the moment `movedThisRound` is false and `fighting` is false — gone that round |
| 3 | you use all your aircraft | p.12 "enemy troops may disappear from the screen until your air units are ready again" | 7 passes of surface dwell survive the plane going inactive | gone immediately (pb295 keeps an inactive aircraft from revealing) |
| 4 | a paid scan lights a piece | p.31 "beneath which all units are revealed — including your opponents'" | no equivalent producer; satellites are their own array (row 8 UNVERIFIED) | one round, or the bar's pass; and a remembered sighting would outrank it (PB-404b) |
| 5 | before the enemy capital is found | port invention (PB-481), no manual line | no era | `hidden` withholds everything; memory must not draw under it |

In play the difference is a feel, and it is the feel of reconnaissance: the exe lets a scout's sweep
remain useful for a few rounds, and lets a spotted boat stay a known danger after it goes quiet. The
port makes every sighting expire with the round, so recon is a snapshot instead of knowledge.
Case 3 is the one where the manual is closer to the exe than to the port: "until your air units are
ready again" describes a map that does not empty the instant the plane lands.

## 4. Proposed implementation (no code in this commit)

1. **State.** `match.spot = { blue: { <pieceId>: n }, red: { … } }`, `n` in `1..7`. Per-seat, because
   two humans share one server where the exe had one viewer's byte. PORT DECISION; a single global
   map is rejected — it would leak one seat's sightings into the other's payload.
2. **Writer.** Inside the sight branch (`view.mjs:256`), after the piece is accepted as sighted,
   stamp `spot[side][unit.id] = unit.kind === "submarine" ? 6 : 1` — the exe's own two values,
   carried in config (`visibility.spotState = { surface: 1, submarine: 6, max: 7 }`). No dwell is
   typed into config; the dwell is the arithmetic's consequence.
3. **Reader.** `sighted := in range now || (spot[side][id] ?? 0) !== 0`. Memory sits behind the era
   gate (`hidden`) and behind peace (PB-245), and behind nothing else — a remembered piece is still
   a piece this seat has seen. It does not re-open PB-595's bound or PB-593's dock door: those decide
   whether a CURRENT sighting exists.
4. **Ticker.** In `move.advance` (`web/server/move.mjs:1225`), once per round per room after the
   walk: for each seat and piece, `s = s & 7; if (s) s = (s + 1) & 7;` and delete at `0`. Same three
   lines as `:7318-7322`, so the dwell falls out instead of being tuned twice.
5. **Wire.** `source` stays `"sight"`; the exe draws a remembered piece exactly like a live one and
   PB-404's three words are already the contract. No ghost coordinate is sent — the piece is drawn
   where it is, because that is what the exe draws. If the PM ever wants ghosts, that is a new
   labelled source, not a silent change.
6. **Persistence.** Either add `spot` to `packMatch` (`history.mjs:83-110`) or declare memory
   per-session (today's `match.seen` behaviour). Note the cost: `digestOf(canonicalJson(...))`
   (`history.mjs:78`) signs the packed shape, so a new field changes the digest of every new row —
   version it rather than comparing across versions.
7. **Cost.** O(pieces) per round per room, plain object, delete-at-zero; the bench already ticks
   1,000 rooms × 8 pieces per round (T-033 note at `move.mjs:1231-1234`).

## 5. Risk register — carried into the ruling

- **PB-283** (`web/test/nodes/pb283_sub_hide.mjs`), **PB-595** (`pb595_sub_spot.mjs`), **PB-302**
  (`pb302_sub_radar.mjs`), **PB-593** (`pb593_sub_visibility.mjs`): all measure a bound in ONE
  round on a fresh match, so a memory that only *keeps* what sight already showed cannot turn a
  hidden piece into a visible one. Risk is confined to any arm that first sees a piece, then moves
  the viewer away, then asserts absence in a LATER round — those arms would read the tail. Audit, not
  rewrite.
- **PB-295** (`pb295_air_recon.mjs`): the inactive-aircraft gate is inside the sight branch, so no
  writer runs while a plane is inactive; memory can only keep an OLDER surface sighting alive. That
  is §3 case 3 — the arm that asserts the map is empty right after the plane goes inactive is the
  one that could flip.
- **Intel legs** — `pb158_intel_server.mjs`, `pb223_intel_concealed.mjs`, `pb394_intel_bar.mjs`.
  Largest blast radius. PB-404b's precedence is sight > intel > satellite, and a remembered sighting
  *is* a sight, so a piece first seen normally and scanned later reads `source: "sight"` and not
  `"intel"`. Every arm must use a piece with no prior sighting; where it does not, the reason word
  changes and the assertion needs the arm reset, not the rule.
- **Bot.** `web/server/bot.mjs:33` imports only `capitalVisible` (`:775`), so the bot's floor does
  not read piece memory: the seat would see a tail the bot does not. Acceptable? If not, the bot
  floor has to read the same memory, and then two bots' floors and the page can still disagree.
- **Saves/films.** See §4.6. A film's round-0 paint comes from `packMatch`, and a film records no
  per-round unit positions (`history.mjs:120`), so memory must not silently become a new claim
  in a replay.
- **Concealed era.** If a save is taken with a populated memory and reloaded after `unpackMatch`, a
  piece must not be drawn while `hidden` is true — that would leak the enemy army before its capital
  is found, which is the one thing PB-481 exists to prevent.

## 6. Open questions for the PM's ruling

1. **Dwell:** the exe's numbers as decoded (surface 7 passes, submarine 2) or a flat 7? The
   submarine 2 is the surprising one and it is what the manual's p.24 sentence actually buys.
2. **Live-position memory (exe) or last-known ghost (genre convention)?** The exe is live; a ghost is
   a deviation that would need a label on the wire.
3. **Per-seat storage (proposed) or one global byte (exe literal, leaks seats on a server)?**
4. **Persist across save/reload — and do film frames carry it?**
5. **Bot symmetry:** does the bot's floor read the same memory or not?

No file outside `docs/` changed in this commit.

## 7. As built (PB-601) — the five rulings, and where each landed

The PM ruled every open question at room 13493 and cut PB-601 (medium). Implemented on the PB-600
tip (`a5e9216`). Code: `web/server/view.mjs` (the writer inside the sight branch, the reader at the
end of `seenReason`), `web/server/move.mjs` (`tickSpots`, called at the end of `advance`),
`config/game.json` → `visibility.spotState = { surface: 1, submarine: 6, max: 7 }`. Nothing types a
dwell: §4.2's arithmetic produces 7 and 2 from those two stamps and the `& 7` tick.

1. **Dwell — the exe's numbers.** `1` for a surface target, `6` when the target is a submarine; the
   ticker climbs both through `7` and wraps to `0`. A surface piece is drawn 7 passes from its last
   sighting, a boat 2 (the `6` has one pass of headroom). No flat 7 anywhere.
2. **Live cell, never a ghost.** The reader draws the piece at its current `x`/`y` with current
   strength, `source: "sight"` — the exe paints the piece (`2c85_0144`), not a contact. No ghost
   coordinate rides the wire, so no new source word was needed.
3. **Per-seat storage.** `match.spot[side][pieceId]`, one map per seat, written only by that seat's
   own payload. The exe's single byte assumed one viewer; a server has two.
4. **Persistence — PORT DECISION.** Not added to `packMatch`, so the memory resets on save/reload
   exactly like `match.seen` already did, and film frames never carry it (a film's round-0 paint is
   the packed shape). The alternative changes `digestOf(canonicalJson(...))` for every new row to
   store a tail of at most seven passes; the PM ruled the reset acceptable.
5. **No bot symmetry.** `bot.mjs` still reads only `capitalVisible`. The bot's floor does not see a
   seat's tail; that asymmetry is the ruling, not an oversight.

**Intel precedence as ruled:** live sight > intel > *remembered* sighting. So the memory door is
asked LAST, after `scanGate`/`revealedRound` — a piece this seat saw six passes ago that is now
under a running scan reads `source: "intel"`, because the scan is the present fact. PB-158, PB-223,
PB-394 and PB-295 are untouched: their arms only see live sight, and a remembered sighting can only
keep what sight already showed.

`0x1478` remains UNVERIFIED and no port code reads it. `0xc46`'s own save format is still UNVERIFIED;
ruling 4 makes that moot for the port.
