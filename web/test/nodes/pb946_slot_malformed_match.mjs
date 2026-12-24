// PB-946 - the save-load door refuses a malformed slot payload instead of crashing or resuming a
// hollow room. Manual p.33-34 (the save/resume doors); docs/re/SAVE_FORMAT.md is absent at this SHA
// (pb915/pb942 documented the same absence), so the arms ground on the port's own contracts:
//   - slots.mjs header: a slot is "a paused room that was given a name", its body is saveRoom's body
//     field for field, and resuming it "runs the same unpackMatch() path a restart runs"
//     (manual p.16 l.416, p.36-37 l.1142-1150);
//   - slots.mjs slotFor: a row whose state will not parse, or carries no match, is refused with
//     "That saved war cannot be read." - the slot store's corruption door (pb942 pinned that pair);
//   - slots.mjs listSlots: an unreadable row never reaches the menu.
//
// VERIFY-FIRST (the PB-941/PB-945 pattern) - what was already pinned at 98694f2, CITED not re-cut:
//   pb942_saves_payload_guard pins the corruption door on a row that will not parse and a row with
//   NO match, the menu's skip, the two-human waiting-seat and not-the-same-moment refusals, and the
//   two on-load migrations. Nothing pinned what this card adds: pb942 MEASURED these two shapes and
//   deliberately reported them instead of cementing them (a tests-only card reports a defect, it does
//   not pin one) - "a row whose match is a truthy non-object ... crashes openSlotRoom
//   (lobby.mjs:1674)"; "a row whose match is [] or {} resumes 'successfully' as a hollow room".
//   This node grades the fix for exactly that measured pair, plus the two shapes the survey named in
//   the same breath (a body with no board, a body with no sides).
//
// What the defect is, measured on the planted rows at 98694f2 before the fix (the probe is on disk:
// /mnt/nas/host-ops/openchq/pb946/probe-unpack.mjs):
//   match: "garbage" -> unpackMatch answers null -> roomFromSlot returns a room whose .match is null
//     -> openSlotRoom throws "Cannot read properties of null (reading 'over')" on the resume request;
//   match: [] or {} -> unpackMatch builds the era roster (84 sites) with no pieces, no sides and no
//     round -> the resume SUCCEEDS into a hollow room and the player writes that mutilated state back
//     over the slot. Same door, worse failure: nothing reads as broken.
//
// Mutation: web/test/mutants/pb946_slot_malformed_match_mutants.py pulls one gate at a time out of
//   readableSaveState() (the pre-fix truthiness door, the board gate, the sides gate) and the pin's
//   declared arms must red BY NAME and EXACTLY - a mutant that reds an undeclared arm fails too.
//
// What breaks if this node is removed: a planted or half-written slot row can crash a player's
//   resume request, or hand them an empty war that resumes cleanly and eats the save.
//
// Harness: the lobby is driven in-process exactly as pb942/pb915 drive it (createLobby + saveSlotOp +
//   resumeSlotOp); the store is a throwaway OPENCHQ_WEB_DATA pointed at BEFORE the server modules are
//   imported, and the planted rows are written with the store's own db handle.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb946_slot_malformed_match";

function fakePeer() {
  const box = [];
  return { box, send(message) { box.push(message); }, onclose: null };
}

// A bounded description of a door's answer (planted bodies are kilobytes of JSON).
function shape(result) {
  if (result === null || result === undefined) return String(result);
  if (result.threw) {
    const err = result.threw;
    return "threw " + (err && err.message ? err.message : String(err)).slice(0, 140);
  }
  if (result.error) return JSON.stringify({ error: result.error });
  if (result.ok === true) return JSON.stringify({ ok: true, id: result.id || null, round: result.round });
  return JSON.stringify({ keys: Object.keys(result) });
}

const CANNOT_READ = "That saved war cannot be read.";

export async function run() {
  const fails = [];
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb946-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db } = await import("../../server/db.mjs");
    const slots = await import("../../server/slots.mjs");
    const { slotFor, listSlots } = slots;
    // The exported gate is this card's own function; on the card's BASE tree it does not exist yet,
    // and that is what the base run is for - the behaviour arms below carry the verdict there, so the
    // gate-shape arm is graded only where the gate is.
    const readableSaveState = typeof slots.readableSaveState === "function" ? slots.readableSaveState : null;
    const { loadRooms } = await import("../../server/rooms.mjs");

    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    const ALICE = "pb946_alice";
    insertUser.run(946001, ALICE, ALICE);

    // ---- the fixture: a real 1942 bot war, held and saved, then left (pb942/pb915's shape) ----
    const gate = createLobby();
    const peer = fakePeer();
    gate.join(ALICE, peer);
    const made = gate.handle(ALICE, { op: "bot", era: "1942", side: "blue", level: 1 });
    if (!made || made.ok !== true) fails.push("(pb946-harness) the 1942 bot war was refused: " + JSON.stringify(made));
    const held = gate.handle(ALICE, { op: "hold" });
    if (!held || held.error) fails.push("(pb946-harness) hold was refused: " + JSON.stringify(held));
    const s = gate.saveSlotOp(ALICE, { name: "Malformed Save" });
    if (!s || !s.ok || !s.slot) fails.push("(pb946-harness) the save was refused: " + JSON.stringify(s));
    const REAL_SLOT = s && s.ok ? s.slot.id : null;
    const SAVED_ROUND = s && s.ok ? s.slot.round : null;
    const left = gate.handle(ALICE, { op: "leave" });
    if (!left || !left.ok) fails.push("(pb946-harness) leave was refused: " + JSON.stringify(left));

    const realRow = REAL_SLOT ? db.prepare("SELECT * FROM saves WHERE id = ?").get(REAL_SLOT) : null;
    const realBody = realRow ? JSON.parse(realRow.state) : null;
    if (!realBody || !realBody.match || !Array.isArray(realBody.match.pieces) || !realBody.match.pieces.length) {
      fails.push("(pb946-harness) the saved slot body carries no board");
    }

    // ---- the planted rows: the payloads the pre-fix door let through ----
    const ins = db.prepare(
      `INSERT INTO saves (id, username, name, name_key, era, mode, round, state, war_id, created_at, saved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const stamp = new Date().toISOString();
    const clone = () => JSON.parse(JSON.stringify(realBody));
    const planted = {};
    let n = 0;
    const plant = (tag, state) => {
      n += 1;
      const id = "pb946row" + String(n).padStart(2, "0");
      ins.run(id, ALICE, "Malformed " + tag, ("malformed " + tag).toLowerCase(), "1942", "bot", 0,
        typeof state === "string" ? state : JSON.stringify(state), null, stamp, stamp);
      planted[tag] = id;
      return id;
    };
    // the two shapes pb942 measured and reported
    const str = clone(); str.match = "garbage";
    plant("match-str", str);
    const arr = clone(); arr.match = [];
    plant("match-arr", arr);
    const obj = clone(); obj.match = {};
    plant("match-obj", obj);
    // the two shapes the card's sentence names ("lacking valid sides/pieces")
    const noPieces = clone(); noPieces.match.pieces = [];
    plant("no-pieces", noPieces);
    const piecesNotArray = clone(); piecesNotArray.match.pieces = { blue: [] };
    plant("pieces-not-array", piecesNotArray);
    const noSides = clone(); delete noSides.match.sides;
    plant("no-sides", noSides);
    const halfSides = clone(); delete halfSides.match.sides.red;
    plant("half-sides", halfSides);
    // a control that must STAY readable: the same body, untouched
    const good = clone();
    plant("good-copy", good);
    // numbers and booleans are the other truthy non-objects
    const num = clone(); num.match = 7;
    plant("match-num", num);
    const bool = clone(); bool.match = true;
    plant("match-bool", bool);

    if (fails.length) throw new Error("PB946_PIN FAIL: " + fails.join("; "));

    const UNREADABLE = ["match-str", "match-arr", "match-obj", "no-pieces", "pieces-not-array",
      "no-sides", "half-sides", "match-num", "match-bool"];
    const refuse = (id) => {
      let found;
      try { found = slotFor(ALICE, id); } catch (err) { found = { threw: err }; }
      return found;
    };

    // ---- (pb946-truthy-non-object) a string / number / true payload is refused, not thrown ----
    {
      for (const tag of ["match-str", "match-num", "match-bool"]) {
        const found = refuse(planted[tag]);
        if (!found || found.error !== CANNOT_READ) {
          fails.push("(pb946-truthy-non-object) the " + tag + " row must be refused with the " +
            "cannot-be-read line, got " + shape(found));
        }
      }
    }

    // ---- (pb946-empty-collection) [] and {} are refused (they used to resume as a hollow room) ----
    {
      for (const tag of ["match-arr", "match-obj"]) {
        const found = refuse(planted[tag]);
        if (!found || found.error !== CANNOT_READ) {
          fails.push("(pb946-empty-collection) the " + tag + " row must be refused with the " +
            "cannot-be-read line, got " + shape(found));
        }
      }
    }

    // ---- (pb946-no-board) a body with an empty or non-array pieces list is refused ----
    {
      for (const tag of ["no-pieces", "pieces-not-array"]) {
        const found = refuse(planted[tag]);
        if (!found || found.error !== CANNOT_READ) {
          fails.push("(pb946-no-board) the " + tag + " row must be refused with the " +
            "cannot-be-read line, got " + shape(found));
        }
      }
    }

    // ---- (pb946-no-sides) a body missing a seat's sides is refused ----
    {
      for (const tag of ["no-sides", "half-sides"]) {
        const found = refuse(planted[tag]);
        if (!found || found.error !== CANNOT_READ) {
          fails.push("(pb946-no-sides) the " + tag + " row must be refused with the " +
            "cannot-be-read line, got " + shape(found));
        }
      }
    }

    // ---- (pb946-real-save-still-resumes) the control: the untouched copy still resumes a real war --
    {
      let res;
      try { res = gate.resumeSlotOp(ALICE, REAL_SLOT); } catch (err) { res = { threw: err }; }
      if (!res || res.ok !== true) {
        fails.push("(pb946-real-save-still-resumes) the real slot must still resume, got " + shape(res));
      } else {
        const room = loadRooms().find((r) => r.id === res.id) || null;
        if (!room || !room.match) {
          fails.push("(pb946-real-save-still-resumes) the resumed room carries no match");
        } else {
          const pieces = Array.isArray(room.match.pieces) ? room.match.pieces.length : 0;
          if (pieces === 0) {
            fails.push("(pb946-real-save-still-resumes) the resumed war came back hollow (0 pieces)");
          }
          if (room.match.round !== SAVED_ROUND) {
            fails.push("(pb946-real-save-still-resumes) the resumed round moved: saved " +
              SAVED_ROUND + ", resumed " + room.match.round);
          }
          if (room.match.clock !== "held") {
            fails.push("(pb946-real-save-still-resumes) the resumed clock must stay held, got " +
              JSON.stringify(room.match.clock));
          }
        }
        const leftAgain = gate.handle(ALICE, { op: "leave" });
        if (!leftAgain || !leftAgain.ok) {
          fails.push("(pb946-real-save-still-resumes) leave after the resume was refused: " +
            JSON.stringify(leftAgain));
        }
      }
    }

    // ---- (pb946-resume-refuses-no-room) the resume door surfaces every refusal and builds nothing --
    {
      const before = loadRooms().length;
      for (const tag of UNREADABLE) {
        let res;
        try { res = gate.resumeSlotOp(ALICE, planted[tag]); } catch (err) { res = { threw: err }; }
        if (!res || res.error !== CANNOT_READ) {
          fails.push("(pb946-resume-refuses-no-room) resuming the " + tag + " row must be refused " +
            "with the cannot-be-read line, got " + shape(res));
        }
      }
      const after = loadRooms().length;
      if (after !== before) {
        fails.push("(pb946-resume-refuses-no-room) a refused resume still wrote a room: " +
          before + " -> " + after);
      }
    }

    // ---- (pb946-menu-drops-unreadable) the menu answers and offers none of them ----
    {
      let listed;
      try { listed = listSlots(ALICE); } catch (err) { listed = { threw: err }; }
      if (!Array.isArray(listed)) {
        fails.push("(pb946-menu-drops-unreadable) listSlots must answer, got " + shape(listed));
      } else {
        const ids = new Set(listed.map((x) => x.id));
        const leaked = UNREADABLE.map((tag) => planted[tag]).filter((id) => ids.has(id));
        if (leaked.length) {
          fails.push("(pb946-menu-drops-unreadable) the menu offered " + leaked.length +
            " unreadable row(s): " + leaked.join(","));
        }
        const expected = new Set([REAL_SLOT, planted["good-copy"]]);
        if (ids.size !== expected.size || [...expected].some((id) => !ids.has(id))) {
          fails.push("(pb946-menu-drops-unreadable) the menu's readable set moved: expected " +
            JSON.stringify([...expected]) + ", got " + JSON.stringify([...ids]));
        }
      }
    }

    // ---- the exported gate itself, on the shapes the arms above ride (graded where it exists) ----
    if (readableSaveState) {
      const cases = [
        ["real", { match: realBody.match }, true],
        ["string", { match: "garbage" }, false],
        ["array", { match: [] }, false],
        ["object", { match: {} }, false],
        ["no-match", { seats: {} }, false],
        ["no-state", null, false],
      ];
      for (const [tag, state, want] of cases) {
        const got = readableSaveState(state);
        if (got !== want) {
          fails.push("(pb946-gate-shape) readableSaveState(" + tag + ") must be " + want + ", got " + String(got));
        }
      }
    }

    if (fails.length) throw new Error("PB946_PIN FAIL: " + fails.join("; "));
    console.log("PB946_OK the save door refuses a malformed match payload (crash + hollow room both closed)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a test failure */ }
  }
}
