// pb957_slot_rejection_ladder — PB-957: the slot ladder that says NO. Manual p.16 (Resume a Saved
// War) and p.36-37 l.1142-1150 (Save Game) give the player named slots to save and resume; the
// port's door for a slot that cannot be resumed is slots.mjs's slotFor ladder (:295-307 at this
// SHA) and the resume door that propagates it (lobby.mjs resumeSlotOp :1686-1689). This node
// grades every rung of that ladder and the door above it: an empty pick, an unknown id, a state
// that will not parse, a state that parses but is not a war, a foreign account probing a slot's
// contents - and the one slot that MUST still read.
//
// What fails if this node is removed:
//   - the gone rung dies (an unknown id reaches row.username)       -> (pb957-gone) red
//   - the unreadable rung dies (corrupt state reaches the resume)   -> (pb957-corrupt-json) +
//     (pb957-corrupt-shape) red
//   - the choose rung dies (an empty pick reads as "gone")          -> (pb957-choose) red
//   - ownership stops answering before the contents (a foreign probe of a corrupt slot reads the
//     slot's damage instead of its owner)                           -> (pb957-order) red
//   - the resume door forgets the ladder (the error found is not returned)
//                                                                  -> the four refusal arms red
//   - the parse stops answering (every slot, healthy included, becomes "cannot be read")
//                                                                  -> (pb957-healthy) red
//
// VERIFY-FIRST (the card's AC1) - census at f4269a4e, the base cut:
//   Axis (a), save/load round-trip fidelity, is densely pinned: pb872_save_resume_guard (A1-A11,
//   B1-B3, C1-C3, D1-D3 - fidelity, overwrite, the fixture round trip), pb915_save_resume_meters
//   (fuel/dry across the save), pb910_lastout_slot_guard (the 0x1452 slot-write fidelity),
//   pb741_packmatch_roundtrip (the film-row packMatch whitelist), pb716_crash_reload (the row's
//   SIGKILL durability), pb810_save_throttle (the held-room write throttle), pb326_save_row_pick
//   (the overwrite picker). CITED, not repeated.
//   Axis (c), War Films, is densely pinned: pb898_film_replay_transport, pb305_film_to_game,
//   pb591_film_handover, pb748_film_money_generation, pb753_fork_capitals, t031_*. CITED.
//   Axis (b) - corrupt/missing/unauthorized slot refusal - is the open axis. The foreign-account
//   rung is pinned by pb205_save_slots at wire level (/another player/, :346 and :466) and the
//   two-human completeness rung by pb205's AC3; CITED, not repeated. The other three refusal
//   strings - "That saved war is gone.", "That saved war cannot be read.", "Choose a saved war."
//   - exist in web/server/slots.mjs and nowhere else on the tree (grep: zero test hits), the
//   ownership-before-readability order is pinned nowhere, and the resume door's propagation of
//   the ladder (lobby.mjs:1689) is pinned nowhere. Residual gap noted for the PM: the
//   "not the same moment" sibling string of pb205's (c) rung is not byte-asserted anywhere
//   either; it belongs to pb205's wire-level two-human fixture family, not this seam.
//
// Sources: Manual p.16 and p.36-37 l.1142-1150 (the save/resume rules the ladder serves, as
// slots.mjs's own header cites them); PB-134 (a resume is not a play command - the restored room
// opens held); the port's slot contract in slots.mjs's header. docs/re/SAVE_FORMAT.md is NOT in
// docs/re/ at this SHA (the card's citation cannot be grounded against a file that is absent -
// the pb915 precedent); the arms grade the port's own documented contract instead.
//
// Scope, said plainly: the refusal WORDS are the port's (the original's handling of a missing or
// corrupt save is not in the RE corpus, and this node claims nothing about it - like pb205,
// pb872, pb915 and pb910, every slot guard on the tree, this pin carries no marker mark of
// either kind (the ledger scanner counts the two uppercase spellings, and a pin that carries
// no marks must not emit them): it grades the port's own contract, not a deviation.
// One divergence is flagged to the PM instead of pinned: slots.mjs's comment above slotFor
// (:292-294) says a different account gets "the same answer as a slot that does not exist", but
// the shipped code answers an existing-but-foreign slot with a DIFFERENT sentence ("belongs to
// another player" - the sentence pb205 pins at the wire). Tests-only card: the comment is a
// product byte, so it is reported, not repaired.
//
// Arms (each failure names its own label; the pin COLLECTS every failure and throws once, so a
// mutant that reds two arms is graded on both - the battery requires the exact set):
//   (pb957-choose)         an empty/absent pick is refused "Choose a saved war." at both doors
//   (pb957-gone)           a well-formed id that was never saved is refused "That saved war is gone."
//   (pb957-corrupt-json)   a slot whose state will not parse is refused "That saved war cannot be read."
//   (pb957-corrupt-shape)  a slot whose state parses but is not a war is refused the same sentence
//   (pb957-order)          a foreign account probing a corrupt slot gets the OWNER sentence, never
//                          the contents sentence - ownership answers before the slot is read
//   (pb957-healthy)        the control: a real slot still reads - row, state, the saver's side,
//                          and a restored room (held, PB-134) with its round and purse intact
//
// Mutation: web/test/mutants/pb957_slot_rejection_ladder_mutants.py kills one rung, reorders the
// ladder, kills the resume door or kills the parse; each mutant's declared arm set must red BY
// NAME and EXACTLY (a mutant that reds an undeclared arm fails too).
//
// Harness: disk-backed like pb872/pb915 - a throwaway OPENCHQ_WEB_DATA bound before the server
// modules import (db.mjs opens the store at import); the corrupt rows are written straight into
// the store (saves + save_seats), the healthy arm plays a real 1942 bot war (pb872's L0
// plumbing). No HTTP, no RNG asserted, no board data required.

import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

export const name = "pb957_slot_rejection_ladder";

const GONE_ID = "deadbeefdeadbeef";
const CORRUPT_ID = "pb957corrupt0001";
const SHAPE_ID = "pb957corrupt0002";
// A state cut mid-write: valid up to the last quote, never parseable.
const CORRUPT_STATE = '{"seats": {"blue": {"username": "pb957_alice", "kind": "human"}, "red": {"username": "Bot", "kind": "bot"}}, "holds": {"blue": true, "red": false}, "roomHold": true, "speed": 4, "side": "blue';
// A state that parses and is not a war: seats and holds, no match.
const SHAPE_STATE = '{"seats": {"blue": {"username": "pb957_alice", "kind": "human"}, "red": {"username": "Bot", "kind": "bot"}}, "holds": {"blue": true, "red": false}, "roomHold": true, "speed": 4, "side": "blue"}';

function fakePeer() {
  const box = [];
  return { box, send(message) { box.push(message); }, onclose: null };
}

export async function run() {
  // The lobby writes rooms and slots to SQLite, so OPENCHQ_WEB_DATA points at a throwaway
  // directory BEFORE the server modules are imported (db.mjs opens the store at import). Same
  // pattern as pb872/pb915: the root is only removed when this node was the one that bound it,
  // so a suite process that already bound the store elsewhere keeps its db alive.
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb957-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  let dataRootRef = null;
  process.env.OPENCHQ_WEB_DATA = dir;
  const fails = [];
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const { slotFor, roomFromSlot } = await import("../../server/slots.mjs");

    const ALICE = "pb957_alice";
    const BOB = "pb957_bob";
    const insertUser = db.prepare(
      "INSERT OR REPLACE INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-24T00:00:00.000Z')"
    );
    insertUser.run(957001, ALICE, ALICE);
    insertUser.run(957002, BOB, BOB);

    // The two damaged rows, written straight into the store: a slot whose state will not parse,
    // and one that parses but is not a war. Both carry the binding a real save writes, so the
    // arms grade the ladder, not a missing save_seats row.
    const insertSave = db.prepare(
      "INSERT OR REPLACE INTO saves (id, username, name, name_key, era, mode, round, state, war_id, created_at, saved_at) VALUES (?, ?, ?, ?, '1942', 'bot', 3, ?, NULL, '2026-12-24T00:00:00.000Z', '2026-12-24T00:00:00.000Z')"
    );
    insertSave.run(CORRUPT_ID, ALICE, "PB957 Broken Front", "pb957 broken front", CORRUPT_STATE);
    insertSave.run(SHAPE_ID, ALICE, "PB957 Shapeless Front", "pb957 shapeless front", SHAPE_STATE);
    const insertSeat = db.prepare("INSERT OR REPLACE INTO save_seats (slot_id, username, side, kind) VALUES (?, ?, 'blue', 'human')");
    insertSeat.run(CORRUPT_ID, ALICE);
    insertSeat.run(SHAPE_ID, ALICE);

    const gate = createLobby();

    const want = (label, got, expect, what) => {
      if (got !== expect) {
        fails.push("(" + label + ") " + what + ": got " + JSON.stringify(got) + ", want " + JSON.stringify(expect));
      }
    };
    const attempt = (label, fn) => {
      try { fn(); } catch (e) {
        fails.push("(" + label + ") the ladder threw instead of answering: " + (e && e.message ? e.message : String(e)));
      }
    };

    // ---- (pb957-choose): an empty pick is a pick the door names, not a slot that vanished ----
    attempt("pb957-choose", () => {
      want("pb957-choose", slotFor(ALICE, "").error, "Choose a saved war.", 'slotFor("") refused');
      want("pb957-choose", slotFor(ALICE, undefined).error, "Choose a saved war.", "slotFor(undefined) refused");
      const wire = gate.resumeSlotOp(ALICE, "");
      want("pb957-choose", wire && wire.error, "Choose a saved war.", 'resumeSlotOp("") refused');
    });

    // ---- (pb957-gone): a well-formed id that was never saved -------------------------------
    attempt("pb957-gone", () => {
      const direct = slotFor(ALICE, GONE_ID);
      want("pb957-gone", direct && direct.error, "That saved war is gone.", "an unknown slot id");
      if (direct && direct.row) fails.push("(pb957-gone) the unknown slot answered with a row");
      const wire = gate.resumeSlotOp(ALICE, GONE_ID);
      want("pb957-gone", wire && wire.error, "That saved war is gone.", "resumeSlotOp on the unknown id");
      if (wire && wire.ok) fails.push("(pb957-gone) resumeSlotOp opened a room from a slot that is not there");
    });

    // ---- (pb957-corrupt-json) / (pb957-corrupt-shape): the state will not read --------------
    attempt("pb957-corrupt-json", () => {
      const direct = slotFor(ALICE, CORRUPT_ID);
      want("pb957-corrupt-json", direct && direct.error, "That saved war cannot be read.", "a slot whose state will not parse");
      const wire = gate.resumeSlotOp(ALICE, CORRUPT_ID);
      want("pb957-corrupt-json", wire && wire.error, "That saved war cannot be read.", "resumeSlotOp on the unparseable slot");
      if (wire && wire.ok) fails.push("(pb957-corrupt-json) resumeSlotOp opened a room from a slot that cannot be read");
    });
    attempt("pb957-corrupt-shape", () => {
      const direct = slotFor(ALICE, SHAPE_ID);
      want("pb957-corrupt-shape", direct && direct.error, "That saved war cannot be read.", "a slot that parses but is not a war");
      const wire = gate.resumeSlotOp(ALICE, SHAPE_ID);
      want("pb957-corrupt-shape", wire && wire.error, "That saved war cannot be read.", "resumeSlotOp on the shapeless slot");
      if (wire && wire.ok) fails.push("(pb957-corrupt-shape) resumeSlotOp opened a room from a slot that is not a war");
    });

    // ---- (pb957-order): ownership answers before the slot is read ---------------------------
    // A foreign probe of a CORRUPT slot must get the owner sentence, never the contents sentence:
    // the readability door answers only the owner. (The foreign rung on a HEALTHY slot is pb205's
    // wire-level pin; the corrupt-slot order is pinned nowhere else. The foreign probe of an
    // UNKNOWN id is deliberately not graded here - the existence rung belongs to (pb957-gone),
    // and a probe that reds two arms grades neither.)
    attempt("pb957-order", () => {
      const foreign = slotFor(BOB, CORRUPT_ID);
      want("pb957-order", foreign && foreign.error, "That saved war belongs to another player.", "a foreign probe of a corrupt slot");
      if (foreign && foreign.state) fails.push("(pb957-order) the foreign probe answered with the slot's state");
    });

    // ---- (pb957-healthy): the control - a real slot still reads ------------------------------
    // The ladder's job is to refuse what cannot be read; a mutant that refuses EVERYTHING reds
    // here and nowhere else. A real 1942 bot war (pb872's L0 plumbing), saved, read, restored.
    attempt("pb957-healthy", () => {
      const peer = fakePeer();
      gate.join(ALICE, peer);
      const made = gate.handle(ALICE, { op: "bot", era: "1942", side: "blue", level: 1 });
      if (!made || made.error) {
        fails.push("(pb957-healthy) the 1942 bot war was refused: " + JSON.stringify(made));
        return;
      }
      const savedSlot = gate.saveSlotOp(ALICE, { name: "PB957 Healthy Front" });
      if (!savedSlot || !savedSlot.ok || !savedSlot.slot) {
        fails.push("(pb957-healthy) the healthy save was refused: " + JSON.stringify(savedSlot));
        return;
      }
      const found = slotFor(ALICE, savedSlot.slot.id);
      if (!found || found.error || !found.row || !found.state) {
        fails.push("(pb957-healthy) the healthy slot stopped reading: " + JSON.stringify(found && found.error));
        return;
      }
      if (found.side !== "blue") fails.push("(pb957-healthy) the saver's side is not blue: " + JSON.stringify(found.side));
      const restored = roomFromSlot(found.row, found.state);
      if (restored.clock !== "held") fails.push("(pb957-healthy) the restored room opened running (PB-134: a resume is not a play command)");
      if (restored.holdRoom !== true) fails.push("(pb957-healthy) the restored room lost the room hold");
      if (restored.era !== "1942") fails.push("(pb957-healthy) the restored room changed era");
      if (!restored.seats.blue || restored.seats.blue.username !== ALICE) fails.push("(pb957-healthy) the restored seat is not the saver's");
      if (!restored.seats.red || restored.seats.red.kind !== "bot") fails.push("(pb957-healthy) the restored bot seat changed kind");
      if (!restored.match || Number(restored.match.round) !== Number(found.row.round)) {
        fails.push("(pb957-healthy) the restored round drifted: " + JSON.stringify(restored.match && restored.match.round)
          + " vs row " + found.row.round);
      }
      if (restored.resumedFrom !== savedSlot.slot.id) fails.push("(pb957-healthy) the restored room did not name its slot");
      const savedCash = found.state.match && found.state.match.sides && found.state.match.sides.blue
        ? Number(found.state.match.sides.blue.cash) : undefined;
      const restoredCash = restored.match && restored.match.sides && restored.match.sides.blue
        ? Number(restored.match.sides.blue.cash) : undefined;
      if (savedCash === undefined || savedCash !== restoredCash) {
        fails.push("(pb957-healthy) the blue purse drifted across the slot read: " + savedCash + " -> " + restoredCash);
      }
    });

    if (fails.length) throw new Error("PB957_PIN FAIL: " + fails.join("; "));
    console.log("PB957_OK the slot refusal ladder answers every rung: an empty pick is named, an unknown id is gone, "
      + "unparseable and shapeless states are unreadable, ownership answers before the slot is read, "
      + "and the one real slot still reads whole (held, PB-134)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    // Only remove the root when this node was the one that bound the store (pb810's guard).
    if (dataRootRef === dir) rmSync(dir, { recursive: true, force: true });
  }
}