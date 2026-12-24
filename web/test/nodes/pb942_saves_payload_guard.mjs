// PB-942 - the save door's payload-integrity contract, pinned on planted slot rows. Manual
// p.33-34 (the card's citation for the save/resume doors); docs/re/SAVE_FORMAT.md is cited by the
// card and by pb872 but is NOT in docs/re/ at this SHA (pb915 documented the same absence), so the
// arms ground on the port's own documented contracts, the way pb915 and pb741 ground:
//   - slots.mjs header: a slot is "a paused room that was given a name", the body is saveRoom's
//     body field for field, and resume "runs the same unpackMatch() path a restart runs"
//     (manual p.16 l.416, p.36-37 l.1142-1150).
//   - slots.mjs slotFor: a row whose state will not parse, or carries no match, is refused with
//     "That saved war cannot be read." - the slot store's corruption door.
//   - slots.mjs listSlots: an unreadable row never reaches the menu (`if (!state) continue`).
//   - slots.mjs warOf + manual p.36 l.1145: "both players must save the game" - a seat whose copy
//     will not parse is a seat still waiting to save, so the two-human war is incomplete.
//   - migrate.mjs header: the two on-load migrations - "ship" becomes cruiser, and a row with no
//     moneyUnit marker is scaled once (whole billions -> integer millions, T-001); a row already
//     marked "millions" is never scaled twice. pb748 pins the SAME contract at the film door;
//     nothing pinned it at the save door until this node.
//
// VERIFY-FIRST (PB-942 AC1) - measured at bacf7815 (the card's base), the save/load seam is
// densely pinned on its fidelity side and empty on its integrity side:
//   round-trip fidelity (cash/oil/round/era/positions/strengths/site ownership): pb205 (wire-level
//     slot rules, body == packMatch field for field), pb872 (A1-A11/B1-B3/C1-C3/D1-D3 in-process
//     save/resume), pb915 (meter fields across save/resume), pb741 (the film packer's whole
//     non-derived set), pb716 (SIGKILL durability of the slot row), pb326 (row pick). CITED, not
//     re-cut - seam (a) of the card is fully pinned.
//   resume seat/fog leaks: the resumed room's seat view rides the same sight-filtered frame path
//     pb872's wire arms and the sight pins grade; no resume-specific leak seam found.
//   What had ZERO pins and ZERO mutants - the ground this node grades (seam (c), the card's
//     "malformed/corrupt or version-mismatched save payload refusal"):
//   - NO test in web/test/ plants a row into the `saves` table (no INSERT/UPDATE INTO saves
//     exists anywhere under web/test/), so no test had ever fed the door a payload it did not
//     write itself; "That saved war cannot be read." is cited by no node;
//   - the two-human corrupt-copy doors (warOf's waiting-seat branch, the same-moment comparison)
//     are asserted by no node - pb205's two-human rows are both-copies-good;
//   - the save door's migration arms are unpinned: pb748 grades the FILM door's money generation
//     (forkFilmOp), and no battery mutates migrate.mjs at all.
// Two payload shapes the survey measured but this node does NOT pin, because the product does not
// refuse them cleanly (a tests-only card reports, it does not cement):
//   - a row whose match is a truthy non-object (e.g. the string "garbage") passes slotFor's
//     `!state.match` guard and then crashes openSlotRoom (lobby.mjs:1674, `room.match.over` on
//     null) - the resume request throws instead of being refused;
//   - a row whose match is [] or {} resumes "successfully" as a hollow room (era-roster sites, no
//     pieces, no sides).
//   Both are PRODUCT gaps reported to the PM with this card (the repair()-no-over-gate precedent
//   of PB-941), not arms: pinning a crash would grade the defect as the contract.
// This node adds no ledger marks of either kind: every arm asserts a string or a value the shipped
//   code already produces, measured on the planted rows at bacf7815. No mark of either kind is
//   added, so pb743 needs no split.
//
// Mutation: web/test/mutants/pb942_saves_payload_guard_mutants.py disables one door at a time and
//   the pin's declared arms must red BY NAME and EXACTLY - a mutant that reds an undeclared arm
//   fails too.
//
// What breaks if this node is removed: a corrupt or foreign-shaped slot row could crash the resume
//   request, appear in the player's menu, or - on the migration side - a legacy war could resume
//   with its billions-scale purse unscaled (or a marked purse rescaled 1000x, the pb748 bug's
//   save-door twin), and a two-human war could resume on one seat's corrupt copy.
//
// Harness: the lobby is driven in-process exactly as pb915 drives it (createLobby + saveSlotOp +
//   resumeSlotOp); the store is a throwaway OPENCHQ_WEB_DATA pointed at BEFORE the server modules
//   are imported, and the temp root is removed only when this node bound it (pb810's guard). The
//   planted rows are written with the store's own db handle, the way pb915 plants users.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb942_saves_payload_guard";

function fakePeer() {
  const box = [];
  return { box, send(message) { box.push(message); }, onclose: null };
}

// A bounded description of a door's answer: the failure message must name what came back without
// dumping a whole slot row (the planted bodies are kilobytes of JSON).
function shape(result) {
  if (result === null || result === undefined) return String(result);
  if (result.threw) {
    const err = result.threw;
    return "threw " + (err && err.message ? err.message : String(err)).slice(0, 140);
  }
  if (result.error) return JSON.stringify({ error: result.error });
  if (result.ok === true) return JSON.stringify({ ok: true, id: result.id || null, waiting: result.waiting === true });
  return JSON.stringify({ keys: Object.keys(result) });
}

const CANNOT_READ = "That saved war cannot be read.";
const WAITING_ON_BOB = "Both players must save the war before it can be resumed. Waiting on pb942_bob.";
const NOT_SAME_MOMENT = "Both players have saved this war, but not the same moment of it. Save again with the clock held.";

export async function run() {
  const fails = [];
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb942-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  let dataRootRef = null;
  try {
    // Dynamic import so db.mjs sees the isolated data directory, not the operator's store. Under
    // the suite the server modules are already cached and bound to the suite's own throwaway dir;
    // this assignment is then a no-op for the cached db (pb915/pb810's pattern).
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const { slotFor, listSlots } = await import("../../server/slots.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");

    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    const ALICE = "pb942_alice";
    const BOB = "pb942_bob";
    insertUser.run(942001, ALICE, ALICE);
    insertUser.run(942002, BOB, BOB);

    // ---- the fixture: a real 1942 bot war, held and saved, then left (pb915's fixture shape). ----
    const gate = createLobby();
    const peer = fakePeer();
    gate.join(ALICE, peer);
    const made = gate.handle(ALICE, { op: "bot", era: "1942", side: "blue", level: 1 });
    if (!made || made.ok !== true) fails.push("(pb942-harness) the 1942 bot war was refused: " + JSON.stringify(made));
    const held = gate.handle(ALICE, { op: "hold" });
    if (!held || held.error) fails.push("(pb942-harness) hold was refused: " + JSON.stringify(held));
    const s = gate.saveSlotOp(ALICE, { name: "Payload Save" });
    if (!s || !s.ok || !s.slot) fails.push("(pb942-harness) the save was refused: " + JSON.stringify(s));
    const REAL_SLOT = s && s.ok ? s.slot.id : null;
    const left = gate.handle(ALICE, { op: "leave" });
    if (!left || !left.ok) fails.push("(pb942-harness) leave was refused: " + JSON.stringify(left));

    const realRow = REAL_SLOT ? db.prepare("SELECT * FROM saves WHERE id = ?").get(REAL_SLOT) : null;
    const realBody = realRow ? JSON.parse(realRow.state) : null;
    if (!realBody || !realBody.match || !Array.isArray(realBody.match.pieces)) {
      fails.push("(pb942-harness) the saved slot body carries no match");
    }

    // ---- the planted rows: the payloads no existing test ever fed the door. ----
    const ins = db.prepare(
      `INSERT INTO saves (id, username, name, name_key, era, mode, round, state, war_id, created_at, saved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const stamp = new Date().toISOString();
    const clone = () => JSON.parse(JSON.stringify(realBody));
    const seatsOne = { blue: { kind: "human", username: ALICE }, red: { kind: "bot" } };
    const planted = {};
    let n = 0;
    const plant = (tag, state, warId) => {
      n += 1;
      const id = "pb942row" + String(n).padStart(2, "0");
      ins.run(id, ALICE, "Payload " + tag, ("payload " + tag).toLowerCase(), "1942", "bot", 0,
        typeof state === "string" ? state : JSON.stringify(state), warId || null, stamp, stamp);
      planted[tag] = id;
      return id;
    };
    plant("corrupt", "{oops not json");
    plant("matchless", { seats: seatsOne, holds: { blue: false, red: false }, roomHold: true, speed: 1, side: "blue" });
    const legacyCash = clone();
    delete legacyCash.match.moneyUnit;
    legacyCash.match.sides.blue.cash = 77;
    legacyCash.match.sides.red.cash = 77;
    plant("legacy-cash", legacyCash);
    const legacyShip = clone();
    const shipPiece = legacyShip.match.pieces.find((p) => p.side === "blue");
    const SHIP_ID = shipPiece ? shipPiece.id : null;
    if (shipPiece) shipPiece.kind = "ship";
    else fails.push("(pb942-harness) the saved war carries no blue piece to ship-ify");
    plant("legacy-ship", legacyShip);
    const marked = clone();
    marked.match.sides.blue.cash = 77;
    plant("marked", marked);
    const matchStr = clone(); matchStr.match = "garbage";
    plant("match-str", matchStr);
    const matchArr = clone(); matchArr.match = [];
    plant("match-arr", matchArr);
    const matchObj = clone(); matchObj.match = {};
    plant("match-obj", matchObj);
    const seatsTwo = { blue: { kind: "human", username: ALICE }, red: { kind: "human", username: BOB } };
    const w1 = clone(); w1.seats = seatsTwo; w1.side = "blue";
    plant("w1-alice", w1, "pb942w1");
    ins.run("pb942rowb1", BOB, "Payload w1bob", "payload w1bob", "1942", "bot", 0, "{oops not json", "pb942w1", stamp, stamp);
    const w2 = clone(); w2.seats = seatsTwo; w2.side = "blue";
    plant("w2-alice", w2, "pb942w2");
    ins.run("pb942rowb2", BOB, "Payload w2bob", "payload w2bob", "1942", "bot", 0,
      JSON.stringify({ seats: seatsTwo, holds: { blue: false, red: false }, roomHold: true, speed: 1, side: "red" }), "pb942w2", stamp, stamp);

    if (fails.length) throw new Error("PB942_PIN FAIL: " + fails.join("; "));

    // ---- (pb942-slotfor-corrupt-refusal) the slot door refuses a row whose state will not parse ----
    {
      let found;
      try { found = slotFor(ALICE, planted["corrupt"]); } catch (err) { found = { threw: err }; }
      if (!found || found.error !== CANNOT_READ) {
        fails.push("(pb942-slotfor-corrupt-refusal) an unreadable slot row must be refused with the " +
          "cannot-be-read line, got " + shape(found));
      }
    }

    // ---- (pb942-slotfor-matchless-refusal) ... a row that parses but carries no match ----
    {
      let found;
      try { found = slotFor(ALICE, planted["matchless"]); } catch (err) { found = { threw: err }; }
      if (!found || found.error !== CANNOT_READ) {
        fails.push("(pb942-slotfor-matchless-refusal) a matchless slot row must be refused with the " +
          "cannot-be-read line, got " + shape(found));
      }
    }

    // ---- (pb942-resume-corrupt-refuses-no-room) the resume door surfaces both refusals, opens nothing ----
    {
      const before = loadRooms().length;
      for (const tag of ["corrupt", "matchless"]) {
        let res;
        try { res = gate.resumeSlotOp(ALICE, planted[tag]); } catch (err) { res = { threw: err }; }
        if (!res || res.error !== CANNOT_READ) {
          fails.push("(pb942-resume-corrupt-refuses-no-room) resuming the " + tag + " row must be " +
            "refused with the cannot-be-read line, got " + shape(res));
        }
      }
      const after = loadRooms().length;
      if (after !== before) {
        fails.push("(pb942-resume-corrupt-refuses-no-room) a refused resume still wrote a room: " +
          before + " -> " + after);
      }
    }

    // ---- (pb942-list-skips-unreadable-row) the menu never shows a row it cannot read ----
    {
      let listed;
      try { listed = listSlots(ALICE); } catch (err) { listed = { threw: err }; }
      if (!Array.isArray(listed)) {
        fails.push("(pb942-list-skips-unreadable-row) listSlots must answer, got " + shape(listed));
      } else {
        const ids = new Set(listed.map((x) => x.id));
        const expected = new Set([REAL_SLOT, ...["legacy-cash", "legacy-ship", "marked",
          "w1-alice", "w2-alice"].map((tag) => planted[tag])]);
        if (ids.has(planted["corrupt"])) {
          fails.push("(pb942-list-skips-unreadable-row) the menu listed the unreadable row");
        }
        // PB-946 (amended here, test-visible only): this pin was written while listSlots skipped only
        // the rows whose JSON would not parse, so a row the RESUME door already refused still reached
        // the menu - the matchless row and the three malformed-match rows below. PB-946 closed the
        // resume door on those shapes and made the menu use the same gate, so all four leave the
        // expected set and join the never-listed list: a row the player cannot resume is not offered.
        for (const tag of ["matchless", "match-str", "match-arr", "match-obj"]) {
          if (ids.has(planted[tag])) {
            fails.push("(pb942-list-skips-unreadable-row) the menu listed the " + tag + " row, which the " +
              "resume door refuses (PB-946)");
          }
        }
        if (ids.size !== expected.size || [...expected].some((id) => !ids.has(id))) {
          fails.push("(pb942-list-skips-unreadable-row) the menu's slot set moved: expected " +
            expected.size + " ids, got " + ids.size);
        }
      }
    }

    // ---- (pb942-two-human-corrupt-copy-waits) a seat whose copy will not parse is still waiting ----
    {
      let res;
      try { res = gate.resumeSlotOp(ALICE, planted["w1-alice"]); } catch (err) { res = { threw: err }; }
      if (!res || res.error !== WAITING_ON_BOB) {
        fails.push("(pb942-two-human-corrupt-copy-waits) the two-human war with an unreadable second " +
          "copy must wait on that seat, got " + shape(res));
      }
    }

    // ---- (pb942-two-human-matchless-copy-differs) a copy that is not the war is a different moment ----
    {
      let res;
      try { res = gate.resumeSlotOp(ALICE, planted["w2-alice"]); } catch (err) { res = { threw: err }; }
      if (!res || res.error !== NOT_SAME_MOMENT) {
        fails.push("(pb942-two-human-matchless-copy-differs) the two-human war with a matchless second " +
          "copy must refuse as not the same moment, got " + shape(res));
      }
    }

    // The three migration arms resume a planted row over the real door and read the store's own
    // answer back; each resumed room is left again so the next resume starts unseated.
    const resumed = (tag) => {
      let res;
      try { res = gate.resumeSlotOp(ALICE, planted[tag]); } catch (err) { res = { threw: err }; }
      if (!res || !res.ok || !res.id) return { error: "resume refused: " + shape(res) };
      const row = loadRooms().find((r) => r.id === res.id);
      const match = row && row.match ? row.match : null;
      gate.handle(ALICE, { op: "leave" });
      return { id: res.id, match };
    };

    // ---- (pb942-legacy-cash-scales-once) a markerless purse is whole billions, scaled once ----
    {
      const back = resumed("legacy-cash");
      if (!back.match) {
        fails.push("(pb942-legacy-cash-scales-once) the legacy row did not resume into a match: " + back.error);
      } else {
        const sides = back.match.sides || {};
        const blue = sides.blue ? sides.blue.cash : null;
        const red = sides.red ? sides.red.cash : null;
        if (blue !== 77000 || red !== 77000) {
          fails.push("(pb942-legacy-cash-scales-once) the markerless purse must scale once to millions, got " +
            JSON.stringify({ blue, red }));
        }
        if (back.match.moneyUnit !== "millions") {
          fails.push("(pb942-legacy-cash-scales-once) the resumed row must carry the marker, got " +
            JSON.stringify(back.match.moneyUnit));
        }
      }
    }

    // ---- (pb942-legacy-ship-becomes-cruiser) the saved generic ship comes back a cruiser ----
    {
      const back = resumed("legacy-ship");
      if (!back.match) {
        fails.push("(pb942-legacy-ship-becomes-cruiser) the legacy row did not resume into a match: " + back.error);
      } else {
        const piece = (back.match.pieces || []).find((p) => p.id === SHIP_ID);
        if (!piece) {
          fails.push("(pb942-legacy-ship-becomes-cruiser) the shipped hull did not come back: " + JSON.stringify(SHIP_ID));
        } else if (piece.kind !== "cruiser") {
          fails.push("(pb942-legacy-ship-becomes-cruiser) the saved ship must come back a cruiser, got " +
            JSON.stringify(piece.kind));
        }
      }
    }

    // ---- (pb942-marked-never-rescaled) a marked purse is never scaled twice ----
    {
      const back = resumed("marked");
      if (!back.match) {
        fails.push("(pb942-marked-never-rescaled) the marked row did not resume into a match: " + back.error);
      } else {
        const sides = back.match.sides || {};
        const cash = sides.blue ? sides.blue.cash : null;
        if (cash !== 77) {
          fails.push("(pb942-marked-never-rescaled) the marked purse must not be scaled again, got " +
            JSON.stringify(cash));
        }
        if (back.match.moneyUnit !== "millions") {
          fails.push("(pb942-marked-never-rescaled) the resumed row must keep its marker, got " +
            JSON.stringify(back.match.moneyUnit));
        }
      }
    }

    if (fails.length) throw new Error("PB942_PIN FAIL: " + fails.join("; "));
    console.log("PB942_OK nine save-door payload arms pinned (corrupt refusal, menu skip, two-human copies, legacy migration)");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    // Only remove the root when this node was the one that bound the store (pb810's guard).
    if (dataRootRef === dir) rmSync(dir, { recursive: true, force: true });
  }
}