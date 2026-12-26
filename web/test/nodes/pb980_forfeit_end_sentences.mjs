// pb980_forfeit_end_sentences — PB-980: an abandoned war and a dropped war are named as themselves.
//
// The T-034 step 3 branch of view.resultNote is the end screen's sentence for a war one seat's
// absence ended, and its own comment carries the rule: "an abandoned war and a dropped war are
// named as themselves. The card's ruling is that both are a rated loss for the side that was not
// there, but 'resigned' would be a different fact about the player, so the sentence says which one
// happened." view.resultOf's forfeit comment names the same contract from the result side: the end
// screen "prints the server's sentence - 'Blue abandoned the war. Red wins.' - instead of the
// resignation line, which would accuse a player of resigning." The sentence is the room's note and
// the over frame's note (lobby.endByAbsence writes `room.note = resultNote(room.match)` and sends
// it as the `note` payload of the over frame), so the end screen, the log and the film cannot
// disagree about which absence ended the war.
//
// Rule source: the T-034 step 3 card - the absence ends are ruled port departures (Shane room
// 7660; PM rulings 1-3 room 11510), the same ruling pb903's header cites, and docs/re/ENDGAME.md
// lists only the three original ends (every capital / nuclear winter / resignation), so the
// absence end and its two sentences have no Manual page. NOTE on the card's citation list: the
// verified manual pages for this card's named surfaces are p.6 ("capture all of the Capital
// Cities" - the capital objective, pinned elsewhere) and p.32 (the cease-fire/resign proposal,
// pinned elsewhere); the forfeit sentence itself is a ruled port departure, so the product's own
// contract text and the T-034 ruling are cited instead of a page that does not carry it.
//
// AC1 census at cut time (base 25b6e1f9) - why this seam is dark:
//   - The sentence census: "dropped out and did not return" has ZERO hits in every file under
//     web/test/nodes, web/test/mutants and tests/e2e (1052 test files at cut time). The
//     disconnect-forfeit sentence is asserted nowhere on the tree.
//   - The exercised neighbour: t034_absence (a) pins the ABANDON sentence exactly - the room note,
//     the over-frame note and the resultNote regex /^Blue abandoned the war\. Red wins\.$/ - which
//     gives the pair the appearance of coverage while the other half is dark. This is the census
//     reference's exercised-is-not-pinned trap: t034_absence (e)/(g) drive the disconnect end all
//     the way (socket close, grace window, sweepGraces, rows, ledger, ratings 1216/1184) and grade
//     the match_results row, the ledger row and the rating - never the sentence the door writes.
//   - The battery: t034_absence_mutants M-3 mutates the grace window ("a dropped seat opens no
//     window"); no battery in the tree anchors the ternary (grep at cut time: zero hits for
//     `match.endReason || result.reason` under web/test/mutants).
//   - The neighbours: pb465 pins the four outcome literals and leaves the cease fire's note
//     unchanged (arm d); pb199/pb903/pb414/pb928 pin the resign door and its own sentence
//     ("X resigned. Y wins." - a different branch); the other resultNote branches are all pinned
//     (capitals sentence: capital_win/pb403/pb618; bare winner and "The match is over.": 25+ hits).
//     The forfeit ternary is the one dark branch of the sentence function.
//   - Unmerged siblings at cut time: 1041 pb* tips across the NAS bare and GitHub (git grep over
//     all tips, 11 batches): ZERO test-tree hits for the sentence, while 602 tips carry the string
//     in the product view.mjs - the sentence is reachable on every of those branches and pinned on
//     none. The absence/endgame-adjacent siblings (pb950-room-seat-clock-disconnect-guard,
//     pb949-films-leaderboard-fidelity-guard, pb947-last-capital-winner-winreason-wire,
//     pb871-ceasefire-resign-guard, pb941) pin none of the pair.
//   So no pin on the tree or on any unmerged sibling reads the sentence a dropped war ends with.
//   The rung is dark.
//
// Why the battery carries ONE mutant: this rung has exactly one dark door - the sentence the
// dropped war reads. Every other single-site mutation of the branch reddens a rung pinned
// elsewhere: swapping the two sentences reddens the abandon sentence t034_absence (a) pins
// exactly; reading the winner as the actor (sideWord(result.winner) in place of result.by) reddens
// the same regex; and dropping the `match.endReason ||` read is observationally identical to
// M-1 on every state the door writes, because endByAbsence writes endReason and winReason.kind
// together (lobby.mjs), so one mutant grades the fact. PB-945 and PB-979 shipped single-mutant
// batteries on the same grounds.
//
// Arms (each failing by its own token, the pb978 shape; the fixture is the match state
// endByAbsence writes - over, winner, the recorded reason, the winReason that names it, the held
// clock - so the arms grade the sentence the door actually puts on the wire):
//   (p980-abandon-forfeit-sentence)             the control leg: the abandoned war reads
//                                     "Blue abandoned the war. Red wins." exactly, with the
//                                     forfeit result shape (reason "forfeit", by the absent side,
//                                     the other side winner) - so the dark arm cannot pass
//                                     vacuously and the pair is graded together. The door's write
//                                     path is witnessed by t034_absence (a).
//   (p980-disconnect-forfeit-sentence)          the dark rung: the same state with the recorded
//                                     reason flipped reads "Blue dropped out and did not return.
//                                     Red wins." exactly, and the result shape is unchanged.
//   (p980-sentence-follows-the-recorded-reason) the pair fact: flipping the recorded reason swaps
//                                     the sentences and nothing else - resultOf is deep-equal
//                                     across the pair (the two absences are the same result,
//                                     different sentences) and neither sentence says "resigned",
//                                     which "would accuse a player of resigning" (resultOf's own
//                                     comment).
//   (p980-the-sentence-names-the-absent-side)   the mirror: with red absent and blue winning, the
//                                     sentences read "Red dropped out and did not return. Blue
//                                     wins." and "Red abandoned the war. Blue wins." - the absent
//                                     side is the sentence's actor and the winner its subject.
//
// No new ledger marks of either kind: every arm asserts a sentence the shipped code already
// produces.
//
// What breaks if this node is removed: a refactor that collapses the ternary, reads the wrong
// field, or swaps the actors makes every dropped war read "abandoned the war" - accusing a player
// whose connection dropped of leaving on purpose - and every existing pin stays green: t034
// (a) grades the abandon sentence, t034 (e) grades the row, and the battery never touches the
// ternary.

import { resultNote, resultOf } from "../../server/view.mjs";

export const name = "pb980_forfeit_end_sentences";

const ABANDON_SENTENCE = "Blue abandoned the war. Red wins.";
const DISCONNECT_SENTENCE = "Blue dropped out and did not return. Red wins.";
const MIRROR_DISCONNECT = "Red dropped out and did not return. Blue wins.";
const MIRROR_ABANDON = "Red abandoned the war. Blue wins.";

// The state lobby.endByAbsence writes onto the match (over/winner/endReason/winReason/held clock)
// and nothing else the sentence reads, so the fixture and the wire cannot drift apart.
function absenceState(endReason, winner, absent) {
  return {
    era: "1986", round: 7, clock: "held", over: true, winner,
    endReason,
    winReason: { kind: endReason, side: absent, round: 7 },
    pieces: [], sites: [],
  };
}

function sameResult(a, b) {
  return JSON.stringify(resultOf(a)) === JSON.stringify(resultOf(b));
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- (a) the abandon sentence is the door's own write (the pair's control leg) ----------------
  {
    const arm = "p980-abandon-forfeit-sentence";
    const match = absenceState("abandon", "red", "blue");
    const note = resultNote(match);
    want(note === ABANDON_SENTENCE, arm,
      "the abandoned war does not read the abandon sentence: " + JSON.stringify(note));
    const result = resultOf(match);
    want(result && result.reason === "forfeit" && result.by === "blue" && result.winner === "red",
      arm, "the abandoned war's result is not the forfeit shape: " + JSON.stringify(result));
  }

  // ---- (b) the dropped war reads its own sentence (the dark rung) -------------------------------
  {
    const arm = "p980-disconnect-forfeit-sentence";
    const match = absenceState("disconnect", "red", "blue");
    const note = resultNote(match);
    want(note === DISCONNECT_SENTENCE, arm,
      "the dropped war does not read the dropped-out sentence: " + JSON.stringify(note));
    const result = resultOf(match);
    want(result && result.reason === "forfeit" && result.by === "blue" && result.winner === "red",
      arm, "the dropped war's result is not the forfeit shape: " + JSON.stringify(result));
  }

  // ---- (c) the sentence follows the recorded reason, and nothing else moves ----------------------
  {
    const arm = "p980-sentence-follows-the-recorded-reason";
    const abandon = absenceState("abandon", "red", "blue");
    const disconnect = absenceState("disconnect", "red", "blue");
    const a = resultNote(abandon);
    const d = resultNote(disconnect);
    want(a === ABANDON_SENTENCE && d === DISCONNECT_SENTENCE, arm,
      "flipping the recorded reason does not swap the sentence pair: " + JSON.stringify([a, d]));
    want(sameResult(abandon, disconnect), arm,
      "the recorded reason changes the result shape too, not only the sentence");
    want(!/resign/i.test(a) && !/resign/i.test(d), arm,
      "a forfeit sentence accuses the player of resigning: " + JSON.stringify([a, d]));
  }

  // ---- (d) the sentence names the absent side as its actor ---------------------------------------
  {
    const arm = "p980-the-sentence-names-the-absent-side";
    const mirrorDisconnect = resultNote(absenceState("disconnect", "blue", "red"));
    const mirrorAbandon = resultNote(absenceState("abandon", "blue", "red"));
    want(mirrorDisconnect === MIRROR_DISCONNECT, arm,
      "the mirror dropped war reads the wrong sentence: " + JSON.stringify(mirrorDisconnect));
    want(mirrorAbandon === MIRROR_ABANDON, arm,
      "the mirror abandoned war reads the wrong sentence: " + JSON.stringify(mirrorAbandon));
  }

  if (fails.length) throw new Error(fails.join("\n"));
}