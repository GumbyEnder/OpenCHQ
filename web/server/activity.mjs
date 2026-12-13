// The exe's activity counter, `(byte[0xC46+i] & 7)`. Owner: A1.
//
// PB-777 (PM 15765 item (a''), frodo 15770): the report gates at `194c:0284` and `:7525` test this
// byte's low three bits, and it is NOT a move state and NOT a per-pass mark. PB-782 corrected the
// writers: ORDINARY SIGHT writes it (`194c:09b5`, seed 1, or 6 for a submarine target, for every enemy
// record inside the observer's spot radius) as well as the event paths below; the draw only reads it.
// It ages `(v+1) & 7` per pass (`194c:0632-0657`, cleared instead of aged under the `0x1478` film gate),
// so seed 1 reads 1..7 then 0, seed 5 reads 5,6,7 then 0, and seed 6 reads 6,7 then 0.
//
// WHAT THIS FILE MODELS, AND WHAT IT DOES NOT. `activityOf` is the EVENT half only - the port reads
// sight from `view.mjs` (`sightCounterUnion`) - and its window is the PORT's CALIBRATION, not the
// byte's arithmetic: `ACTIVITY_TICKS = 6` for every class, where the byte holds a class-5 stamp three
// steps and a class-6 stamp two. `actClass` is carried so a probe can print what wrote the counter, but
// nothing reads it. That six is what PB-761's closed 11 is calibrated on; PB-783 owns putting the class
// back, gated on a DOSBox read of `0xD16` and of the six-step collapse. Do not "fix" the constant inside
// a card that is not that one.
//
// The writers, all named by the byte in docs/re/COMBAT.md's PB-776/777 section:
//   `194c:0274/027f`  class 1, or 6 when the piece is a submarine, stamped by the exchange routine
//                     `FUN_194c_000e` right after the shot (`:7121`) - the submarine SIGHTING seed;
//   `194c:14a2`       class 1 when an enemy aircraft sits inside d^2 < 0x191 (the range COMPARE is
//                     `194c:149a`; the WRITE is `14a2` at `:7911`);
//   `194c:0be0`       class 5 on the observer's own byte when a spotted enemy SITE is in range;
//   `194c:09b5`       the sight seed (`:7520`), which is what an "acquisition" stamps.
// The port writes THREE of the four: the reporting submarine's own exchange stamp (log.mjs, class 6), the
// acquisition target's stamp (6 for a submarine, 5 otherwise), and - PB-784 - the attacker-side general
// exchange write (class 1, or 6 for a submarine) and the aircraft overflow, both in log.mjs's
// `stampExchangeWriters` from the round end. The claim at `194c:0be0` (class 5) is still not written.
// The two new writers stamp this byte AND plant the settle pair (`stampActedUpon`), leaving
// `reportsThisRound` alone - a stamp is not a report. That settle write is a declared PORT DEVIATION:
// the exe writes only `0xC46` at `:7121` / `:7911` and its `0xD16` has two live writers (`:7169`,
// `:9534`); frodo 15834 section 2 required both fields, and this takes that horn.
//
// WHY NOT `view.mjs`'s sight table. The card's first mapping was "gate on the sight-counter UNION",
// and that reader cannot serve this gate: the port's `match.sight` entry is written by ORDINARY SIGHT
// (PB-734's draw memory), so a piece merely standing inside an enemy's radius reads a constant 2 and
// is never "quiet". Measured on PB-761's own arm-G fixture (carrier vs carrier in range),
// `sightCounterUnion` reads 2 in every round 1..14 - a union gate would retire three closed PB-761
// arms (the acquisition re-report) without measuring anything. In the exe, being SEEN writes nothing;
// only being fired at / acquired / claimed / overflowed by aircraft does. The two readers answer two
// different questions and the port keeps them apart:
//   * `sightCounterUnion` - "some enemy eye has this piece" - the round-end dispatch pick's qualifier
//     (PB-774) and the draw gate;
//   * `activityOf`        - "something happened to this piece" - the report gates (PB-777).

// The counter is non-zero for six tick steps after the write: seeds 1 read 2..7, seed 6 (a submarine)
// reads 7 and then 0. `elapsed` is measured from the pass that wrote it, so the writing pass itself
// reads 0 - a report decided in that pass already passed its gate before the write.
export const ACTIVITY_TICKS = 6;

export function activityOf(piece, round) {
  if (!piece) return 0;
  const at = Number(piece.actRound);
  if (!Number.isFinite(at) || at < 0) return 0;
  const elapsed = Number(round) - at;
  // The writing pass itself reads non-zero: the exe seeds 1 and the same pass's aging gives 2, so a
  // piece that was fired at in this round is already "active" when the next reader looks.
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
