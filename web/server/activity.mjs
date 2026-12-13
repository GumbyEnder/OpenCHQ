// The exe's activity counter, `(byte[0xC46+i] & 7)`. Owner: A1.
//
// PB-777 (PM 15765 item (a''), frodo 15770, re-cut frodo 15834): the report gates at `194c:0284` and
// `:7525` test this byte's low three bits, and it is NOT a move state and NOT a per-pass mark. PB-782
// corrected the writers: ORDINARY SIGHT writes it (`194c:09b5`, seed 1, or 6 when the TARGET is a
// submarine, for every enemy record inside the observer's spot radius) as well as the event paths. The
// painters only read it.
//
// It ages `+1 & 7` once per ROUND - `FUN_194c_061c`, entered from `FUN_15f4_0664`'s opening
// `if (0x1478 == 0)` at the round's end, after the pieces are visited - and a 0 stays 0. So a writer's
// class c is what the counter reads for the rest of its own round, and it reads 0 on the (9-c)-th round
// counting that one: seed 1 reads 1,2,3,4,5,6,7 then 0 (eight rounds), seed 5 reads 5,6,7 then 0 (four),
// seed 6 reads 6,7 then 0 (three).
//
// WHAT THIS FILE MODELS, AND WHAT IT DOES NOT. `activityOf` is the EVENT half only - the port reads sight
// from `view.mjs` (`sightCounterUnion`) - and its window is the PORT's CALIBRATION, not the byte's
// arithmetic: `ACTIVITY_TICKS = 6` for EVERY class, where the byte holds a class-5 stamp four rounds and a
// class-6 stamp three. `actClass` is carried so a probe can print what wrote the counter; nothing reads it.
// That six is what PB-761's closed 11 is calibrated on (arm (e)'s "six rounds" is the port's window), and
// the class-aware aging is PB-783, gated on a DOSBox read. Do not "fix" the constant inside another card.
//
// The settle byte `0xD16` beside it: 15772's literal is "minus 1 per round, cleared at 1". The exe
// decrements once per piece VISIT and only takes 1 -> 0 while `(0xC46 & 7) == 0`; the port spends one per
// `tickSightMemory` call - two per port round - and floors at 0 (`view.mjs`).
//
// The writers, all named by the byte in docs/re/COMBAT.md's PB-776/777 sections:
//   `194c:09b5`       the sight seed (`:7520`) - what an "acquisition" stamps;
//   `194c:0be0`       class 5 on the observer's own byte when a spotted enemy SITE is in range (`:7479`);
//   `194c:0274/027f`  the attack stamp, class 1 or 6 when the ATTACKER is a submarine (`:7121`);
//   `194c:14a2`       class 1 when an enemy aircraft sits inside d^2 < 0x191.
// The port writes TWO of these: the reporting submarine's own exchange stamp (log.mjs, class 6) and the
// acquisition target's stamp (6 for a submarine, 5 otherwise). The attack stamp and the aircraft overflow
// are NOT written yet; PB-784 owns both. Any writer that lands must write `reportQuiet` and `settleQuiet`
// together, or the dispatch pick must be taught to read both (frodo 15834 §2).
//
// WHY NOT `view.mjs`'s sight table. The card's first mapping was "gate on the sight-counter UNION",
// and that reader cannot serve this gate: the port's `match.sight` entry is written by ORDINARY SIGHT
// (PB-734's draw memory), so a piece merely standing inside an enemy's radius reads a constant 2 and
// is never "quiet". Measured on PB-761's own arm-G fixture (carrier vs carrier in range),
// `sightCounterUnion` reads 2 in every round 1..14 - a union gate would retire three closed PB-761
// arms (the acquisition re-report) without measuring anything. In the exe, being SEEN does write the
// counter, but the sweep collapses the re-spot radius for a submarine target (`:7512-7515`), which is the
// one thing the port's `tickSightMemory` does not do. The two readers answer two
// different questions and the port keeps them apart:
//   * `sightCounterUnion` - "some enemy eye has this piece" - the round-end dispatch pick's qualifier
//     (PB-774) and the draw gate;
//   * `activityOf`        - "something happened to this piece" - the report gates (PB-777).

// The window: `ACTIVITY_TICKS` rounds for every class. This is the PORT'S CALIBRATION, not the byte's
// arithmetic - see the header. `elapsed` is measured from the round that wrote it, so the writing round
// itself reads 1 (the class), matching what the exe's reader sees before the round-end aging.
export const ACTIVITY_TICKS = 6;

export function activityOf(piece, round) {
  if (!piece) return 0;
  const at = Number(piece.actRound);
  if (!Number.isFinite(at) || at < 0) return 0;
  const elapsed = Number(round) - at;
  // The writing round itself reads 1 (the class), not 0: the exe's reader sees the class until the
  // round-end aging bumps it, so a piece that was fired at in this round is already "active".
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > ACTIVITY_TICKS - 1) return 0;
  return elapsed + 1;
}

// Stamp the class. `cls` is the exe's own value (1 by default, 6 for a submarine sighting, 5 for a
// claim). It is kept on the piece only so a probe can print what wrote the counter; the gate reads
// `activityOf`, never the class.
export function stampActivity(piece, round, cls = 1) {
  if (!piece) return;
  piece.actRound = Number(round) || 0;
  piece.actClass = Number(cls) || 1;
}
