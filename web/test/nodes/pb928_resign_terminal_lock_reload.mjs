// PB-928 - the end-of-game TERMINAL LOCK's mutation doors and its reload persistence, pinned on
// the resigned match itself (Manual p.30: a resignation sets winner, disables further actions, and
// the result persists across a reload).
//
// VERIFY-FIRST (PB-928 AC1) - the end-of-game contract is densely pinned, and this node grades
// only the ground the survey found unguarded:
//   resign door's own refusal chain (no-room / layout / second resign / winner / author / holds)
//     -> pb903_endgame_resign_door_guards (6 arms) + its 6-mutant battery;
//   terminal sentence, log line, clock refusal        -> pb199_endgame (a)-(c) on a live socket;
//   client-side over lock (buy panel, click guard)    -> pb145_over_guard, pb147_buy_over;
//   move.mjs over refusals                            -> pb414-resign-live (M-1/M-2);
//   FILM row's end fields + film close on resign      -> t031_lifecycle, pb741_packmatch_roundtrip;
//   buy's over-gate FALSE-REFUSAL direction           -> pb582_steel_mutants M-2-buy-gate.
// MEASURED at a14a5b0 (PB-928 verify-first): the PRODUCT doors that refuse a mutation once
//   `winner` is set - economy.buy's `if (match.over)` (economy.mjs:328) and useTool's
//   `if (match.over)` (late.mjs:647, the door every tool: aid, intel, ceasefire, nuke, oil
//   passes through) - had ZERO pins and ZERO mutants in the FALSE-ACCEPT direction: no node in
//   web/test/ asserts "The match is over." from either door, and the only mutant that touches
//   either line (pb582 M-2) grades the opposite defect (a gate that refuses a LIVE match's buy).
//   And the ROOM row's reload persistence of the terminal fields - rooms.packMatch spreads
//   `...rest`, so over/winner/winReason ride the row, and loadRooms hands them back - had no
//   pin either: PB-248 fixed and pinned the FILM packer's three end fields (history.packMatch),
//   but nothing graded that a resigned match's ROOM row round-trips terminal, or that a reloaded
//   match still refuses post-resign mutations. This is the seam the 07:08 ET playtest's
//   "persists across reload" line rests on.
// This node adds no ledger marks of either kind: every arm asserts a string the shipped code
// already produces, read off web/server/economy.mjs:328 (buy), web/server/late.mjs:647 (useTool),
// web/server/lobby.mjs:1147-1184 (resignOp's writes) and web/server/rooms.mjs (packMatch's
// spread / loadRooms' restore). Every arm is graded in-process against the shipped modules -
// no mark of either kind is added, so pb743 needs no split.
//
// Mutation: web/test/mutants/pb928_resign_terminal_lock_mutants.py restores one defect at a time
// (the buy over-gate, the tool over-gate, the row's `over`, the row's `winner`) and the pin's
// declared arms must red BY NAME and EXACTLY - a mutant that reds an undeclared arm fails too.
//
// What breaks if this node is removed: a resigned match could keep buying units (the purchase
// door's over-gate is the only thing between a finished war and a fresh army on a dead board),
// foreign aid or an intel scan could still be spent on a finished match (useTool's over-gate is
// the single door every tool passes), and a reload could hand the room back as a LIVE war - the
// row would keep a held clock and no `over`, the end screen would vanish, and every mutation
// door above would open on the reloaded match.
//
// Harness: the lobby is driven in-process exactly as pb903 drives it (createLobby + handle +
// fake peers); the store is a throwaway OPENCHQ_WEB_DATA pointed at BEFORE the server modules
// are imported, the clock_gate pattern - db.mjs resolves it at import, so a test must never
// read or write the operator's real room store.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb928_resign_terminal_lock_reload";

function peerFor(sent) {
  return { sent, send(value) { this.sent.push(value); }, onclose: null };
}

function lastOverFrame(sent) {
  for (let i = sent.length - 1; i >= 0; i--) {
    const frame = sent[i];
    // tellRoom ships the seat view wrapped: { op: "room", room: {...} } - the over/winner fields
    // ride inside .room, never on the envelope.
    if (frame && frame.op === "room" && frame.room && frame.room.over === true) return frame.room;
  }
  return null;
}

export async function run() {
  const fails = [];
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb928-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic import so db.mjs sees the isolated data directory, not the operator's store
    // (clock_gate's pattern, verbatim). Under the suite the server modules are already cached
    // and bound to the suite's own throwaway dir; this assignment is then a no-op for the
    // cached db and the teardown below never deletes a dir anything wrote to.
    const { createLobby } = await import("../../server/lobby.mjs");
    const { buy } = await import("../../server/economy.mjs");
    const { useTool } = await import("../../server/late.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");

    const lobby = createLobby();

    // ---- the resigned war: one human seat (blue) against the computer, 1986, no round run -----
    const blue = peerFor([]);
    lobby.join("p928_blue", blue);
    const opened = lobby.handle("p928_blue", { op: "bot", era: "1986", side: "blue" });
    if (!opened || opened.ok !== true) {
      fails.push("(pb928-harness) the bot war would not open: " + JSON.stringify(opened));
    }
    const resigned = lobby.handle("p928_blue", { op: "resign" });
    if (!resigned || resigned.ok !== true) {
      fails.push("(pb928-harness) the resign must be accepted: " + JSON.stringify(resigned));
    }
    const overFrame = lastOverFrame(blue.sent);
    if (!overFrame) {
      fails.push("(pb928-harness) no over frame reached the seat after the resign");
    }
    const roomId = overFrame ? overFrame.id : null;

    // ---- the reload: the row resignOp saved, read back through the store -----------------------
    // saveRoom ran inside resignOp; loadRooms is the same read a fresh process performs at boot.
    const reloadedRoom = loadRooms().find((r) => r.id === roomId) || null;
    if (!reloadedRoom || !reloadedRoom.match) {
      fails.push("(pb928-harness) the resigned room did not come back from the store");
    }
    const reloaded = reloadedRoom ? reloadedRoom.match : null;

    // A real blue city on the reloaded board, so the refusal arms ask at a place a purchase is
    // meant to happen - the over-gate must refuse there too, not only at a coordinate that would
    // fail for a different reason.
    let blueSite = null;
    if (reloaded && Array.isArray(reloaded.sites)) {
      blueSite = reloaded.sites.find((s) => s && s.owner === "blue" && s.kind === "city") || null;
    }

    // ---- (pb928-buy-over-door) the purchase door refuses a finished war, on the wire -----------
    // buyOp carries no over-gate of its own - the refusal is economy.buy's (economy.mjs:328),
    // the one line between a resigned match and a fresh army on a dead board.
    const buyAt = blueSite ? { x: blueSite.x, y: blueSite.y } : { x: 0, y: 0 };
    const bought = lobby.handle("p928_blue", { op: "buy", kind: "infantry", side: "blue", ...buyAt });
    if (!bought || bought.error !== "The match is over.") {
      fails.push("(pb928-buy-over-door) a buy on the resigned match must be refused with the " +
        "match-over line, got " + JSON.stringify(bought));
    }
    const boughtFrames = blue.sent.filter((f) => f && f.op === "bought");
    if (boughtFrames.length) {
      fails.push("(pb928-buy-over-door) the refused buy still put a bought frame on the wire: " +
        JSON.stringify(boughtFrames));
    }

    // ---- (pb928-aid-over-door) the tool door refuses a finished war, on the wire ---------------
    // aid is the one tool that opens while the clock is held (PB-235, pre-game round 0 - and a
    // war resigned before its first round is still round 0), so the door reaches useTool's
    // over-gate (late.mjs:647) instead of stopping at the clock gate. Every other tool
    // (intel included) stops at the clock gate while held, which is why the intel arm below is
    // graded at the module door, where useTool's own over-gate sits above every other check.
    const aidRes = lobby.handle("p928_blue", { op: "tool", tool: "aid", to: null });
    if (!aidRes || aidRes.error !== "The match is over.") {
      fails.push("(pb928-aid-over-door) an aid tool use on the resigned match must be refused " +
        "with the match-over line, got " + JSON.stringify(aidRes));
    }

    // ---- (pb928-reload-terminal) the row keeps the war finished across the reload -------------
    // PB-248's room-row twin: the row carries over/winner/winReason, the clock stays held, and
    // the author of the resignation is named. A row that came back terminal=false would hand
    // the room back as a live war with a held clock - the exact defect PB-248 fixed on the film
    // row, one packer over.
    if (reloaded) {
      if (reloaded.over !== true) {
        fails.push("(pb928-reload-terminal) the reloaded match is not over: " + JSON.stringify(reloaded.over));
      }
      if (reloaded.winner !== "red") {
        fails.push("(pb928-reload-terminal) the reloaded match's winner reads " + JSON.stringify(reloaded.winner));
      }
      if (!reloaded.winReason || reloaded.winReason.kind !== "resignation" || reloaded.winReason.side !== "blue") {
        fails.push("(pb928-reload-terminal) the reloaded match's winReason reads " + JSON.stringify(reloaded.winReason));
      }
      if (reloadedRoom.clock !== "held" || reloaded.clock !== "held") {
        fails.push("(pb928-reload-terminal) the reloaded war is not held: room " +
          JSON.stringify(reloadedRoom.clock) + ", match " + JSON.stringify(reloaded.clock));
      }
    }

    // ---- (pb928-reload-refusals) the reloaded match still refuses every mutation door ---------
    // The terminal fields above are not decoration: they are what these three doors read. A
    // reloaded match that lost them would accept a buy, an aid gift and an intel scan on a war
    // that ended - the reload would undo the resignation.
    if (reloaded) {
      const refBuy = buyAt.x !== undefined ? buy(reloaded, "blue", "infantry", buyAt.x, buyAt.y) : { error: "no site" };
      if (!refBuy || refBuy.error !== "The match is over.") {
        fails.push("(pb928-reload-refusals) a buy on the RELOADED match must be refused with the " +
          "match-over line, got " + JSON.stringify(refBuy));
      }
      const refAid = useTool(reloaded, "blue", "aid", null);
      if (!refAid || refAid.error !== "The match is over.") {
        fails.push("(pb928-reload-refusals) an aid use on the RELOADED match must be refused with " +
          "the match-over line, got " + JSON.stringify(refAid));
      }
      const refIntel = useTool(reloaded, "blue", "intel", null);
      if (!refIntel || refIntel.error !== "The match is over.") {
        fails.push("(pb928-reload-refusals) an intel use on the RELOADED match must be refused " +
          "with the match-over line, got " + JSON.stringify(refIntel));
      }
    }

    if (fails.length) throw new Error("PB928_PIN FAIL: " + fails.join("; "));
    console.log("PB928_OK four terminal-lock arms pinned (buy door, aid door, reload terminal, reload refusals)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a test failure */ }
  }
}