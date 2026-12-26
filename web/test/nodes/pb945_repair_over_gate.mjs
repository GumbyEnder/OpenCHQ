// PB-945 - the post-game REPAIR door, pinned on the resigned match itself. Manual p.32 (Options
// Menu -> War Status: "ask for a cease-fire, or to resign... or the war continues"; PB-987 erratum,
// was p.34 = Game Functions/Macros/I-O, Frodo #19436): a resignation ends the war; that the ended
// match takes no further orders is the PORT's contract, not a manual sentence - the manual carries
// no per-command refusal table. docs/re/ENDGAME.md: the end shuts the command surface (0xe296 = 1,
// 12452-12470; 0x1550 = 5/4 for the resigning side).
//
// repair() (move.mjs:915) is the sibling of entrench() (move.mjs:885, which carries
// `if (match.over) return { error: "The match is over." };`). Until PB-945 repair() had NO
// over-gate at all, so a finished war still accepted a repair order: the unit's `repairing` state
// was set and a repair event was emitted on a dead board. PB-941's verify-first survey (#18775)
// caught the gap and reported it to the PM rather than pin a defect on a tests-only card; the PM
// filed it as PB-945 (kind: fix). This node grades the fix - the over-gate now refuses a repair on
// the resigned match, the piece stays un-repaired, and no repair event is emitted.
//
// VERIFY-FIRST (the PB-941 AC1 pattern) - the end-of-game contract is densely pinned, and this node
// grades only the ground this card adds. MEASURED at bacf781 (PB-941 verify-first + this card):
//   buy + aid/tool over-doors + the row's reload persistence -> pb928_resign_terminal_lock_reload
//     (4 arms + its 4-mutant battery);
//   planOrder's over-door (the wire move order)              -> pb414-resign-live (M-2, e2e leg);
//   resolve()'s over-door (combat)                           -> combat.mjs:170 + combat_rules.mjs:370;
//   radiusKill's over-door (the blast combat door)           -> pb231_radius_kill (the over:true arm);
//   pay()'s over-door                                        -> economy.mjs:270;
//   tickMatch's over-freeze (the whole match)                -> pb303_endgame (the frozen arm);
//   the resign door's own chain + terminal fields            -> pb903 (6 arms + battery), pb199, pb465;
//   transfer / entrench / ceasefire-answer over-doors        -> pb941_postgame_order_refusal (this base).
// repair()'s over-door was the one remaining move.mjs peacetime-order door with no guard of its own
// at this base. PB-945 adds the gate; this node grades it. setStartingDestination's over-gate
// (move.mjs:782) stays ungraded here for the reason pb941 recorded: it is redundant with planOrder's
// (move.mjs:455, graded by pb414), which returns the identical sentence.
//
// Mutation: web/test/mutants/pb945_repair_over_gate_mutants.py disables the over-gate
//   (`if (match.over)` -> `if (false)`) and the pin's declared arm must red BY NAME and EXACTLY -
//   a mutant that reds an undeclared arm fails too.
//
// What breaks if this node is removed: a resigned match could still repair a unit - the over-gate is
//   the only thing between a finished war and a live repair order (a `repairing` state + a repair
//   event) on a dead board.
//
// Harness: the lobby is driven in-process exactly as pb941 drives it (createLobby + handle + fake
//   peers); the store is a throwaway OPENCHQ_WEB_DATA pointed at BEFORE the server modules are
//   imported, the clock_gate pattern - db.mjs resolves it at import, so a test must never read or
//   write the operator's real room store.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb945_repair_over_gate";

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
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb945-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic import so db.mjs sees the isolated data directory, not the operator's store
    // (clock_gate's pattern, verbatim). Under the suite the server modules are already cached and
    // bound to the suite's own throwaway dir; this assignment is then a no-op for the cached db.
    const { createLobby } = await import("../../server/lobby.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");
    const { repair } = await import("../../server/move.mjs");

    const lobby = createLobby();

    // ---- the resigned war: one human seat (blue) against the computer, 1986, no round run -------
    const blue = peerFor([]);
    lobby.join("p945_blue", blue);
    const opened = lobby.handle("p945_blue", { op: "bot", era: "1986", side: "blue" });
    if (!opened || opened.ok !== true) {
      fails.push("(pb945-harness) the bot war would not open: " + JSON.stringify(opened));
    }
    const resigned = lobby.handle("p945_blue", { op: "resign" });
    if (!resigned || resigned.ok !== true) {
      fails.push("(pb945-harness) the resign must be accepted: " + JSON.stringify(resigned));
    }
    const overFrame = lastOverFrame(blue.sent);
    if (!overFrame) {
      fails.push("(pb945-harness) no over frame reached the seat after the resign");
    }
    const roomId = overFrame ? overFrame.id : null;

    // The ended match, read back from the store - the same read a reload performs. resignOp saved
    // it; the door below reads its `over` flag and nothing about how the war ended.
    const reloadedRoom = roomId ? (loadRooms().find((r) => r.id === roomId) || null) : null;
    const match = reloadedRoom ? reloadedRoom.match : null;
    if (!match) {
      fails.push("(pb945-harness) the resigned match did not come back from the store");
    }

    // A real blue LAND unit standing on a FRIENDLY repair site (city / capital / base / oil field),
    // so the order asks at a piece repair() is meant to act on. The 1986 board places blue infantry
    // on friendly cities (measured at this base), which makes the mutation vivid: with the over-gate
    // gone the unit really repairs - `repairing` is set and a repair event is emitted - instead of
    // stopping at a piece that would fail for an unrelated reason.
    const REPAIR_KINDS = new Set(["city", "capital", "base"]);
    const isOilField = (site) => site && site.kind === "facility" && Number(site.type) === 5;
    const sites = Array.isArray(match && match.sites) ? match.sites : [];
    const piece = match && Array.isArray(match.pieces)
      ? (match.pieces.find((p) => {
          if (!p || p.side !== "blue" || p.domain !== "land") return false;
          if (Array.isArray(p.path) && p.path.length > 0) return false; // not still moving
          const site = sites.find((s) => s && Number(s.x) === Number(p.x) && Number(s.y) === Number(p.y));
          return Boolean(site) && site.owner === "blue" && (REPAIR_KINDS.has(site.kind) || isOilField(site));
        }) || null)
      : null;
    if (!piece) {
      fails.push("(pb945-harness) the resigned board carries no blue land unit on a friendly repair " +
        "site to aim the door at");
    }

    if (match && piece) {
      // ---- (pb945-repair-over-door) the repair door refuses a finished war ----------------------
      // repair()'s over-gate (move.mjs:917, added by PB-945 to match entrench()'s at :885) is the
      // first line above the piece/site checks; a finished war repairs nothing. With the gate gone
      // the unit standing on the friendly city repairs (state + event), which is what the arm grades.
      const repairingBefore = piece.repairing;
      const result = repair(match, "blue", piece.id);
      if (!result || result.error !== "The match is over.") {
        fails.push("(pb945-repair-over-door) a repair on the resigned match must be refused with " +
          "the match-over line, got " + JSON.stringify(result));
      }
      if (piece.repairing !== repairingBefore) {
        fails.push("(pb945-repair-over-door) the refused repair still set the repairing state: " +
          JSON.stringify({ before: repairingBefore, after: piece.repairing }));
      }
      if (result && result.ok === true) {
        fails.push("(pb945-repair-over-door) the refused repair still reported ok: " +
          JSON.stringify(result));
      }
      if (result && Array.isArray(result.events) && result.events.some((e) => e && e.type === "repair")) {
        fails.push("(pb945-repair-over-door) the refused repair still emitted a repair event");
      }
    }

    if (fails.length) throw new Error("PB945_PIN FAIL: " + fails.join("; "));
    console.log("PB945_OK the post-game repair door refuses a finished war (over-gate matches entrench)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a test failure */ }
  }
}