// Node pb726_guess_shot_round — PB-726 (PM 15187 REFILL, 15229): the guess tier must read a
// piece's last shot ROUND, not its cumulative shot count.
//
// PB-721 tagged every blue death link / guess / unattributed, and its guess arm tested
// `(p.shots || 0) > 0`. `shots` never resets, so a piece that fired once on round 3 stayed a
// "fired this round" candidate for the rest of the match: the tier said "adjacent enemy that fired
// this round" while the evidence was "has ever fired". The card's AC:
//   (a) no guess candidate whose last shot is older than the round before the death;
//   (b) tiers are never promoted - a guess never prints as a link;
//   (c) suite green.
//
// The producer is `lastShotRound` in /api/debug/room (lobby.mjs debugRoom; DEBUG + test account).
// The leg samples it beside the seat, the way PB-717's contact poller did. This node grades the
// pure decision (tests/e2e/lib/tier-from-shots.mjs) on fixtures, because the AC is a property of
// the rule, not of one match's luck.
//
// What reds here: the cumulative `shots > 0` arm (fixture 1), a guess with no shot evidence
// (fixture 4), a stale reach guess (fixture 6b), any promotion of a guess to link (fixture 8), and
// an audit that lets a stale guess row through (fixture 10).

import { auditGuessRows, decideTier, SHOT_WINDOW, CHEB_REACH } from "../../../tests/e2e/lib/tier-from-shots.mjs";

export const name = "pb726_guess_shot_round";

function must(ok, message) {
  if (!ok) throw new Error("node test pb726_guess_shot_round: " + message);
}

function eq(got, want, message) {
  if (got !== want) throw new Error("node test pb726_guess_shot_round: " + message + " (got " + got + ", want " + want + ")");
}

const YOU = "blue";
const victim = { id: "blue:infantry:1", side: YOU, kind: "infantry", domain: "land", x: 10, y: 10 };

const enemy = (id, x, y, extra = {}) => ({
  id, side: "red", kind: "infantry", domain: "land", x, y, fighting: null, shots: 0, ...extra,
});

export async function run(ctx) {
// ---- 1. the cumulative-shots trap -----------------------------------------------------------
// Adjacent, shots: 7 (has ever fired), last shot was round 3. Death on round 20. The old arm said
// "guess, adjacent enemy that fired this round". The rule says: 3 < 19, so this is no candidate.
{
  const before = [enemy("red:infantry:1", 10, 11, { shots: 7 })];
  const got = decideTier({ victim, before, round: 20, you: YOU, lastShot: (id) => (id === "red:infantry:1" ? 3 : null) });
  eq(got.tier, "unattributed", "a candidate whose last shot was r3 must not be a guess at r20");
  eq(got.killer, null, "the stale candidate must not be named");
  must((got.shotAge === null), "no shot age for a dropped candidate");
}

// ---- 2. the round before the death is inside the window --------------------------------------
{
  const before = [enemy("red:infantry:1", 10, 11, { shots: 1 })];
  const got = decideTier({ victim, before, round: 20, you: YOU, lastShot: () => 19 });
  eq(got.tier, "guess", "a candidate that fired on r19 is a guess at r20");
  eq(got.basis, "adjacent", "an adjacent candidate is an adjacent guess");
  eq(got.byLastShotRound, 19, "the row carries the round it fired");
  eq(got.shotAge, 0, "shot age 0 = fired in the round before the death");
  must(got.killer && got.killer.id === "red:infantry:1", "the killer is the adjacent piece");
}

// ---- 3. the death round itself is inside the window ------------------------------------------
{
  const before = [enemy("red:tank:1", 11, 10, { kind: "tank" })];
  const got = decideTier({ victim, before, round: 20, you: YOU, lastShot: () => 20 });
  eq(got.tier, "guess", "a candidate that fired in the death round is a guess");
  eq(got.shotAge, -1, "a same-round shot has age -1");
}

// ---- 4. no debug evidence, no guess ---------------------------------------------------------
{
  const before = [enemy("red:infantry:1", 10, 11, { shots: 9 })];
  const got = decideTier({ victim, before, round: 20, you: YOU, lastShot: null });
  eq(got.tier, "unattributed", "with the debug door silent, a shots>0 candidate is not a guess");
  eq(got.killer, null, "no killer is invented without evidence");
}

// ---- 5. a link needs no shot evidence, and is not demoted -----------------------------------
{
  const before = [enemy("red:tank:1", 10, 11, { fighting: victim.id })];
  const got = decideTier({ victim, before, round: 20, you: YOU, lastShot: () => 2 });
  eq(got.tier, "link", "a fighting read is a link even when the last shot is old");
  eq(got.basis, "fighting", "the link basis is the fighting field");
  must(got.killer && got.killer.id === "red:tank:1", "the linked killer is the piece that was fighting");
}

// ---- 6. the reach guess, and its stale twin ------------------------------------------------
{
  const before = [enemy("red:tank:1", 13, 10, { kind: "tank" })]; // chebyshev 3, land
  const fresh = decideTier({ victim, before, round: 20, you: YOU, lastShot: () => 19 });
  eq(fresh.tier, "guess", "an in-reach land piece that fired on r19 is a reach guess");
  eq(fresh.basis, "reach", "the basis names the reach, not contact");
  const stale = decideTier({ victim, before, round: 20, you: YOU, lastShot: () => 5 });
  eq(stale.tier, "unattributed", "a reach candidate that fired on r5 is not a guess at r20");
  const far = decideTier({
    victim, before: [enemy("red:tank:9", 10 + CHEB_REACH + 1, 10, { kind: "tank" })],
    round: 20, you: YOU, lastShot: () => 19,
  });
  eq(far.tier, "unattributed", "a candidate outside a tank's reach is no candidate");
}

// ---- 7. the reach arm is land only ----------------------------------------------------------
{
  const before = [enemy("red:fighter:1", 12, 10, { kind: "fighter", domain: "air" })]; // cheb 2
  const got = decideTier({ victim, before, round: 20, you: YOU, lastShot: () => 19 });
  eq(got.tier, "unattributed", "an aircraft at cheb 2 is not a land reach guess");
}

// ---- 8. never promoted: a link wins and a guess is never a link -----------------------------
{
  const before = [
    enemy("red:infantry:1", 10, 11, { shots: 1 }),
    enemy("red:tank:1", 9, 9, { kind: "tank", fighting: victim.id }),
  ];
  const got = decideTier({ victim, before, round: 20, you: YOU, lastShot: () => 19 });
  eq(got.tier, "link", "the fighting read is the tier when both shapes are present");
  must(got.killer && got.killer.id === "red:tank:1", "the link names the fighting piece, not the neighbour");
  const onlyGuess = decideTier({ victim, before: [before[0]], round: 20, you: YOU, lastShot: () => 19 });
  eq(onlyGuess.tier, "guess", "with no fighting read the same neighbour stays a guess");
  must(onlyGuess.tier !== "link", "a guess is never promoted to a link");
}

// ---- 9. the audit passes a table the rule produced ------------------------------------------
const audioRow = (over) => ({
  round: 20, id: "blue:infantry:1", tier: "guess", basis: "adjacent", by: "red:infantry:1",
  byLastShotRound: 19, byLink: false, ...over,
});
{
  const rows = [
    { round: 20, id: "blue:infantry:2", tier: "link", basis: "fighting", by: "red:tank:1", byLastShotRound: 20, byLink: true },
    audioRow({}),
    { round: 20, id: "blue:infantry:3", tier: "unattributed", basis: null, by: null, byLastShotRound: null, byLink: false },
  ];
  const bad = auditGuessRows(rows);
  eq(bad.length, 0, "a rule-shaped table audits clean: " + bad.join("; "));
}

// ---- 10. the audit catches what the AC forbids ---------------------------------------------
{
  const stale = auditGuessRows([audioRow({ byLastShotRound: 19 - SHOT_WINDOW - 1 })]);
  must(stale.length === 1 && /stale shot/.test(stale[0]), "a stale guess row must audit red: " + stale.join("; "));
  const noShots = auditGuessRows([audioRow({ byLastShotRound: null })]);
  must(noShots.length === 1 && /no lastShotRound/.test(noShots[0]), "a guess with no shot evidence must audit red");
  const promoted = auditGuessRows([audioRow({ tier: "link", basis: "adjacent", byLink: true })]);
  must(promoted.length >= 1 && /only a fighting read proves a link/.test(promoted[0]),
    "a promoted guess must audit red: " + promoted.join("; "));
  const unknown = auditGuessRows([{ round: 20, id: "x", tier: "maybe" }]);
  must(unknown.length === 1 && /unknown tier/.test(unknown[0]), "an unknown tier must audit red");
}

console.log("pb726_guess_shot_round ok: guess window = lastShotRound >= round-" + SHOT_WINDOW
  + " (adjacent or land within " + CHEB_REACH + "), no evidence -> unattributed, link only from a"
  + " fighting read; cumulative shots>0 no longer a candidate; audit rejects stale, unevidenced and"
  + " promoted rows.");
}
