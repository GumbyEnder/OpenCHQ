// The exe's activity counter, `(byte[0xC46+i] & 7)`. Owner: A1.
//
// PB-777 (PM 15765 item (a''), frodo 15770): the report gates at `194c:0284` and `:7525` test this
// byte's low three bits, and it is NOT a move state and NOT a per-pass mark. It is written only by
// events, and it ages: a value written in pass P reads 2 at the end of P, 3..7 over the next five,
// and 0 on the seventh (`194c:0632-0657`, `+1 & 7` over every record, cleared instead of aged under
// the `0x1478` film gate). So `(0xC46 & 7) == 0` reads "nothing has happened to this piece in the
// last six tick steps".
//
// The four writers, all named by the byte in docs/re/COMBAT.md's PB-776 section:
//   `194c:0274/027f`  a class of 1, or 6 when the ATTACKER is a submarine, stamped by the exchange
//                     routine `FUN_194c_000e` right after the shot (`:7121`) - "a boat that fires is
//                     now visible", the submarine SIGHTING seed;
//   `194c:149a`       class 1 when an enemy aircraft sits inside d^2 <= 0x190 (400);
//   `:7479`           class 5 on a region-flag claim;
//   `:7520`           class 6 on the candidate an acquisition just took (a submarine sighting).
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
