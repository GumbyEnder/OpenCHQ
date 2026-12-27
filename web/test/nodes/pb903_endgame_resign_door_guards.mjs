// PB-903 - the end-of-game RESIGN DOOR's own refusal chain and its holds seam, pinned at the
// lobby door (Manual p.15: resignation; p.26: post-game lock; p.30: result banner & reload).
//
// VERIFY-FIRST (PB-903 AC1) - the end-of-game contract is already densely pinned, and this node
// grades only the ground the survey found unguarded:
//   capital-win producer (all enemy capitals) -> pb294_victory, pb406_capital_win_eras,
//     pb594_endgame arm 1, pb618_endgame arm 1, capital_win, pb303_endgame (delivery twin);
//   winter / end-of-era                        -> pb594_endgame arm 2, pb618_endgame arm 2;
//   resign sentences per seat + order          -> pb465_end_sentences (a)-(e);
//   resign author + note + reload persistence  -> pb199_endgame (a)/(b) on a live socket,
//     t031_lifecycle (film close, round == match.round), pb741/pb205 (store reload);
//   post-game lock of orders/buy/click         -> pb145_over_guard, pb147_buy_over,
//     pb414-resign-live (c1-c4 + its own M-1/M-2), move.mjs's over refusals;
//   seat-hold semantics (hold/resume/run)      -> pb134_clock_seat;
//   absence ends (abandon/disconnect/no-contest) -> forfeit.mjs + t034_absence: ruled port
//     departures (Shane room 7660; PM rulings 1-3 room 11510), already marked under docs/re/;
//   result grading win/loss/resign             -> results.mjs outcomeFor + t034_finish.
// MEASURED at 9812bba (PB-903 verify-first): the resign door's own chain had zero pins -
//   "You are not in a match." is asserted at the BUY door (PB-902) and at the clock door, never
//   at resignOp; the layout refusal is asserted at the resume/copy/switch doors
//   (pb304/pb308/pb309), never at resignOp; "The match is already over." is asserted at the
//   CLOCK door (pb199 AC c) and of the 8 nodes that send op "resign" none sends it twice on one
//   room; and pb134 never resigns (grep -c resign pb134_clock_seat.mjs = 0), so the PB-134 holds
//   reset inside resignOp - the seam the comment names in its own words - had no pin at all. The
//   defeat-side write (winner = the other side) and the author (result.reason/by) ARE pinned on
//   the wire by pb199; they are re-pinned here as the door's own writes because the battery's
//   winner/author mutants need a door-level kill. This node adds no new ledger marks of either
//   kind: every arm asserts a string the shipped code already produces, read off
//   web/server/lobby.mjs:1147-1184 (resignOp) and web/server/view.mjs:853-884 (resultOf).
//
// Mutation: web/test/mutants/pb903_endgame_resign_door_mutants.py restores one defect at a time
// (the no-room gate, the layout gate, the winner write, the author write, the already-over gate,
// the holds reset) and each of the six arms must red BY NAME on its own restored defect.
//
// Store (PB-1013): this pin imports the lobby dynamically under a throwaway OPENCHQ_WEB_DATA
// (the clock_gate precedent), so a standalone run never resolves the operator's real room
// store and inherits its ended wars; the negative control is
// web/test/mutants/pb1013_pb903_store_isolation_mutants.py - remove the isolation and the pin
// reds on the carryover, which is the proof the isolation matters.
//
// What breaks if this node is removed: a stranger's resign could reach seat code with a null
// room, a layout could be "resigned" and written over (a pregame board turned into a finished
// war), a finished war could be resigned twice (the recorded result rewritten by the second
// resign), the winner could name the resigner instead of the survivor, the end screen could stop
// naming who resigned, and a seat hold could survive the war it belongs to - the frame would keep
// saying "clock held by <seat>" over a finished match, the exact seam the PB-134 comment warns
// about.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb903_endgame_resign_door_guards";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

function peerFor(sent) {
  return { sent, send(value) { this.sent.push(value); }, onclose: null };
}

function lastOverFrame(sent) {
  for (let i = sent.length - 1; i >= 0; i--) {
    const frame = sent[i];
    // tellRoom ships the seat view wrapped: { op: "room", room: {...} } - the over/winner/result
    // fields ride inside .room, never on the envelope.
    if (frame && frame.op === "room" && frame.room && frame.room.over === true) return frame.room;
  }
  return null;
}

// PB-1013: the lobby writes rooms to SQLite, so this pin points OPENCHQ_WEB_DATA at a
// throwaway directory BEFORE importing lobby.mjs - the clock_gate precedent, verbatim: a
// dynamic import so db.mjs resolves the isolated dir, not the operator's store. The census
// driver (_only.mjs) hands a pure pin no data dir, and a static import of the server chain
// resolved db.mjs against ~/.local/share/openchq at import time: the pin then inherited the
// rooms a previous standalone run had left there - the ended p903_blue war - and died on its
// own leftovers ("The match is already over."). A caller-set OPENCHQ_WEB_DATA (run-one-node's
// PB-908 guard, a battery's throwaway dir) is used as-is and never torn down; only this
// pin's own dir is removed. In the full suite the first lobby importer of the process has
// already pinned db.mjs's root, so this decides the standalone verdict, not the suite's.
export async function run() {
  const owned = !process.env.OPENCHQ_WEB_DATA;
  const webDataDir = owned ? mkdtempSync(path.join(tmpdir(), "openchq-pb903-")) : process.env.OPENCHQ_WEB_DATA;
  if (owned) process.env.OPENCHQ_WEB_DATA = webDataDir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    await arms(createLobby);
  } finally {
    if (owned) {
      delete process.env.OPENCHQ_WEB_DATA;
      rmSync(webDataDir, { recursive: true, force: true });
    }
  }
}

async function arms(createLobby) {
  const lobby = createLobby();

  // (p903-no-match) A username that is in no room at all. The door must answer before any seat
  // or layout code runs - lobby.mjs resignOp's first gate.
  const stranger = lobby.handle("p903_stranger", { op: "resign" });
  must(stranger && stranger.error === "You are not in a match.",
    "(p903-no-match) a resign from no room must be refused with the not-in-a-match line, got "
    + JSON.stringify(stranger));

  // (p903-layout) A 1986 layout room. A layout is a pregame setup, not a war: resigning one must
  // be refused before any winner is written (Manual p.6: the draw phase is not the war).
  const layout = peerFor([]);
  lobby.join("p903_layout", layout);
  const laidOut = lobby.handle("p903_layout", { op: "layout", era: "1986", side: "blue" });
  must(laidOut && laidOut.ok !== false,
    "(p903-harness) the layout would not open, so the layout door has nothing to guard: "
    + JSON.stringify(laidOut));
  const layoutResign = lobby.handle("p903_layout", { op: "resign" });
  must(layoutResign && layoutResign.error === "This is a layout, not a war. Save the setup or leave it.",
    "(p903-layout) a resign in a layout must be refused with the layout line, got "
    + JSON.stringify(layoutResign));

  // The real war: one human seat (blue) against the computer, 1986.
  const blue = peerFor([]);
  lobby.join("p903_blue", blue);
  const opened = lobby.handle("p903_blue", { op: "bot", era: "1986", side: "blue" });
  must(opened && opened.ok !== false,
    "(p903-harness) the bot war would not open, so the resign door has nothing to guard: "
    + JSON.stringify(opened));

  const resigned = lobby.handle("p903_blue", { op: "resign" });
  must(resigned && resigned.ok === true,
    "(p903-harness) the first resign must be accepted, got " + JSON.stringify(resigned));

  const overFrame = lastOverFrame(blue.sent);
  must(overFrame,
    "(p903-harness) no over frame reached the seat after the resign, got "
    + JSON.stringify(blue.sent));

  // (p903-defeat-side) The resigner LOSES: the winner is the OTHER side (Manual p.15).
  must(overFrame.winner === "red",
    "(p903-defeat-side) the resigning seat must lose the war, winner must be red, got "
    + JSON.stringify(overFrame.winner));

  // (p903-author) The end screen names WHO resigned: result.reason "resignation" and result.by
  // the resigning seat - PB-199's winReason read back through the door's own frame.
  must(overFrame.result && overFrame.result.reason === "resignation" && overFrame.result.by === "blue",
    "(p903-author) the over frame must name the resignation and its author, got "
    + JSON.stringify(overFrame.result));

  // (p903-over-lock) A second resign is refused - the result is already on the books - and the
  // recorded result must stand: the note is still the first resign's sentence.
  const second = lobby.handle("p903_blue", { op: "resign" });
  must(second && second.error === "The match is already over.",
    "(p903-over-lock) a second resign must be refused with the already-over line, got "
    + JSON.stringify(second));
  const finalFrame = lastOverFrame(blue.sent);
  must(finalFrame && finalFrame.note === "Blue resigned. Red wins.",
    "(p903-over-lock) the refused second resign must leave the recorded result standing, got "
    + JSON.stringify(finalFrame && finalFrame.note));

  // (p903-holds-reset) The PB-134 seam: a seat hold that was standing when the war ended must not
  // survive it. Hold first (the frame says the seat holds the clock), then resign: the over frame
  // must carry no hold on either side - the stop belongs to the result, not to a seat.
  const holder = peerFor([]);
  lobby.join("p903_hold", holder);
  const opened2 = lobby.handle("p903_hold", { op: "bot", era: "1986", side: "blue" });
  must(opened2 && opened2.ok !== false,
    "(p903-harness) the second bot war would not open: " + JSON.stringify(opened2));
  const held = lobby.handle("p903_hold", { op: "hold" });
  must(held && held.ok === true,
    "(p903-harness) the hold must be accepted, got " + JSON.stringify(held));
  const heldFrame = [...holder.sent].reverse()
    .find((f) => f && f.op === "room" && f.room && f.room.hold && f.room.hold.you === true);
  must(heldFrame,
    "(p903-harness) the hold frame must carry the seat's own hold, got "
    + JSON.stringify(holder.sent));
  const resigned2 = lobby.handle("p903_hold", { op: "resign" });
  must(resigned2 && resigned2.ok === true,
    "(p903-harness) the second war's resign must be accepted, got " + JSON.stringify(resigned2));
  const overFrame2 = lastOverFrame(holder.sent);
  must(overFrame2 && overFrame2.hold && overFrame2.hold.you === false && overFrame2.hold.other === false,
    "(p903-holds-reset) a resignation must clear the seat holds, the over frame must carry no hold, got "
    + JSON.stringify(overFrame2 && overFrame2.hold));

  console.log("PB903_OK six resign-door arms pinned");
}