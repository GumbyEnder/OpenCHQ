// PB-941 - the post-game ORDER-REFUSAL doors, pinned on the resigned match itself. Manual p.32
// (Options Menu -> War Status: "ask for a cease-fire, or to resign... or the war continues"; PB-987
// erratum, was p.34 = Game Functions/Macros/I-O, Frodo #19436): a resignation ends the war; that
// the ended match takes no further orders is the PORT's contract, not a manual sentence - the
// manual carries no per-command refusal table; the card's seam (c) -
// "once ended, subsequent buy/move/combat orders are refused and the match state stays frozen."
// docs/re/ENDGAME.md: the original ends a war three ways and the end shuts the command surface
// (0xe296 = 1, 12452-12470; 0x1550 = 5/4 for the resigning side).
//
// VERIFY-FIRST (PB-941 AC1) - the end-of-game contract is densely pinned, and this node grades only
// the ground the survey found unguarded. MEASURED at 5ccdc67 (PB-941 verify-first):
//   buy + aid/tool over-doors + the row's reload persistence -> pb928_resign_terminal_lock_reload
//     (4 arms + its 4-mutant battery);
//   planOrder's over-door (the wire move order)              -> pb414-resign-live (M-2, e2e leg);
//   resolve()'s over-door (combat)                           -> combat.mjs:170 + combat_rules.mjs:370;
//   radiusKill's over-door (the blast combat door)           -> pb231_radius_kill (the over:true arm);
//   pay()'s over-door                                        -> economy.mjs:270;
//   tickMatch's over-freeze (the whole match)                -> pb303_endgame (the frozen arm);
//   the resign door's own chain + terminal fields            -> pb903 (6 arms + battery), pb199, pb465.
// What had ZERO pins and ZERO mutants - the three doors this node grades:
//   transferPiece's `if (match.over)` (move.mjs:665) and entrench's (move.mjs:885): the two
//     move.mjs peacetime-order doors that refuse a finished war. No node in web/test/ asserts
//     "This match is over." / "The match is over." from either - the only node citing either string
//     is pb928, and it grades the buy and aid doors - and no battery mutates either line. The ops
//     (op:"transfer" / "entrench") are driven by other nodes only in LIVE/peace contexts.
//   answerCeasefire's `if (match.over)` (late.mjs:618): the ceasefire-answer door (op:
//     "ceasefire_answer"). Its over-line is cited by no node and mutated by no battery - pb928's own
//     battery records that it deliberately does NOT match this line (its anchor starts at useTool's
//     export). It is the one remaining mutation door on the resigned match with no guard of its own.
// Two doors the survey found but did NOT grade, with the reason:
//   setStartingDestination's over-gate (move.mjs:782) is REDUNDANT - it delegates the destination to
//     planOrder, whose own over-gate (move.mjs:455, graded by pb414) returns the identical sentence,
//     so disabling :782 alone changes nothing the pin could see; and issueOrder (move.mjs:586) has no
//     over-gate of its own for the same reason.
//   repair() (move.mjs:915) has NO over-gate at all - the sibling of entrench - so a finished match
//     still accepts a repair. That is a PRODUCT gap, reported to the PM, not pinable on a tests-only
//     card without cementing the defect.
// This node adds no ledger marks of either kind: every arm asserts a string the shipped code already
//   produces, read off web/server/move.mjs:665/885 and web/server/late.mjs:618. No mark of either
//   kind is added, so pb743 needs no split.
//
// Mutation: web/test/mutants/pb941_postgame_order_refusal_mutants.py disables one door's over-gate
//   at a time (`if (match.over)` -> `if (false)`) and the pin's declared arms must red BY NAME and
//   EXACTLY - a mutant that reds an undeclared arm fails too.
//
// What breaks if this node is removed: a resigned match could keep repositioning units (a transfer),
//   dig infantry in, or have a cease fire answered on it - the three `if (match.over)` lines are the
//   only thing between a finished war and live orders on a dead board.
//
// Harness: the lobby is driven in-process exactly as pb928 drives it (createLobby + handle + fake
//   peers); the store is a throwaway OPENCHQ_WEB_DATA pointed at BEFORE the server modules are
//   imported, the clock_gate pattern - db.mjs resolves it at import, so a test must never read or
//   write the operator's real room store.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb941_postgame_order_refusal";

function peerFor(sent) {
  return { sent, send(value) { this.sent.push(value); }, onclose: null };
}

function lastOverFrame(sent) {
  for (let i = sent.length - 1; i >= 0; i--) {
    const frame = sent[i];
    // tellRoom ships the seat view wrapped: { op: "room", room: {...} } - over/winner ride .room.
    if (frame && frame.op === "room" && frame.room && frame.room.over === true) return frame.room;
  }
  return null;
}

export async function run() {
  const fails = [];
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb941-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic import so db.mjs sees the isolated data directory, not the operator's store
    // (clock_gate's pattern, verbatim). Under the suite the server modules are already cached and
    // bound to the suite's own throwaway dir; this assignment is then a no-op for the cached db.
    const { createLobby } = await import("../../server/lobby.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");
    const { transferPiece, entrench } = await import("../../server/move.mjs");
    const { answerCeasefire } = await import("../../server/late.mjs");

    const lobby = createLobby();

    // ---- the resigned war: one human seat (blue) against the computer, 1986, no round run -------
    const blue = peerFor([]);
    lobby.join("p941_blue", blue);
    const opened = lobby.handle("p941_blue", { op: "bot", era: "1986", side: "blue" });
    if (!opened || opened.ok !== true) {
      fails.push("(pb941-harness) the bot war would not open: " + JSON.stringify(opened));
    }
    const resigned = lobby.handle("p941_blue", { op: "resign" });
    if (!resigned || resigned.ok !== true) {
      fails.push("(pb941-harness) the resign must be accepted: " + JSON.stringify(resigned));
    }
    const overFrame = lastOverFrame(blue.sent);
    if (!overFrame) {
      fails.push("(pb941-harness) no over frame reached the seat after the resign");
    }
    const roomId = overFrame ? overFrame.id : null;

    // The ended match, read back from the store - the same read a reload performs. resignOp saved
    // it; the three doors below read its `over` flag and nothing about how the war ended.
    const reloadedRoom = roomId ? (loadRooms().find((r) => r.id === roomId) || null) : null;
    const match = reloadedRoom ? reloadedRoom.match : null;
    if (!match) {
      fails.push("(pb941-harness) the resigned match did not come back from the store");
    }

    // A real blue infantry, so each refusal asks at a piece the order is meant to act on - the
    // over-gate must refuse there too, not only at a piece that would fail for a different reason.
    const piece = match && Array.isArray(match.pieces)
      ? (match.pieces.find((p) => p && p.side === "blue" && p.kind === "infantry") || null)
      : null;
    if (!piece) {
      fails.push("(pb941-harness) the resigned board carries no blue infantry to aim the doors at");
    }

    if (match && piece) {
      // ---- (pb941-transfer-over-door) the transfer door refuses a finished war ------------------
      // transferOp carries no over-gate of its own - the refusal is transferPiece's (move.mjs:665),
      // the one line between a resigned match and a repositioned unit on a dead board. The target is
      // the piece's own cell so the refusal can only be the over-gate: with it gone the next check
      // (the same-cell refusal) surfaces, which is exactly what the arm grades.
      const before = { x: piece.x, y: piece.y };
      const moved = transferPiece(match, "blue", piece.id, piece.x, piece.y);
      if (!moved || moved.error !== "This match is over.") {
        fails.push("(pb941-transfer-over-door) a transfer on the resigned match must be refused " +
          "with the match-over line, got " + JSON.stringify(moved));
      }
      if (piece.x !== before.x || piece.y !== before.y) {
        fails.push("(pb941-transfer-over-door) the refused transfer still repositioned the unit: " +
          JSON.stringify({ from: before, to: { x: piece.x, y: piece.y } }));
      }

      // ---- (pb941-entrench-over-door) the entrench door refuses a finished war ------------------
      // entrench's over-gate (move.mjs:885) is the first line above the kind/terrain checks; a
      // finished war digs nothing in. With the gate gone the unit either digs (state check) or stops
      // at the terrain/kind refusal - either way not the match-over sentence, which is what the arm
      // grades.
      const dug = entrench(match, "blue", piece.id);
      if (!dug || dug.error !== "The match is over.") {
        fails.push("(pb941-entrench-over-door) an entrench on the resigned match must be refused " +
          "with the match-over line, got " + JSON.stringify(dug));
      }
      if (piece.entrenched) {
        fails.push("(pb941-entrench-over-door) the refused entrench still dug the unit in: " +
          JSON.stringify({ entrenched: piece.entrenched, dugRound: piece.dugRound }));
      }

      // ---- (pb941-ceasefire-answer-over-door) the ceasefire-answer door refuses a finished war --
      // answerCeasefire's over-gate (late.mjs:618) sits above the pending-offer read, so a finished
      // war answers no cease fire. With the gate gone ceasefireOf reads null (no offer on a war
      // resigned before its first round) and the "no cease fire on the table" sentence surfaces - a
      // different sentence, which is what the arm grades. The ceasefire state must stay untouched.
      const ceasefireBefore = JSON.stringify(match.ceasefire || null);
      const answered = answerCeasefire(match, "blue", true);
      if (!answered || answered.error !== "The match is over.") {
        fails.push("(pb941-ceasefire-answer-over-door) a cease-fire answer on the resigned match " +
          "must be refused with the match-over line, got " + JSON.stringify(answered));
      }
      if (JSON.stringify(match.ceasefire || null) !== ceasefireBefore) {
        fails.push("(pb941-ceasefire-answer-over-door) the refused answer still touched the cease " +
          "fire state: " + ceasefireBefore + " -> " + JSON.stringify(match.ceasefire || null));
      }
    }

    if (fails.length) throw new Error("PB941_PIN FAIL: " + fails.join("; "));
    console.log("PB941_OK three post-game order-refusal doors pinned (transfer, entrench, ceasefire-answer)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a test failure */ }
  }
}