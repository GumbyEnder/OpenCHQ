// pb915_save_resume_meters — PB-915: resource-meter persistence across save -> resume on the
// save-slot door. The save-side twin of pb741's film-door arm: pb741 grades the FILM packer's
// whitelist (fuel/dry CARRIED, the whole non-derived set round-trips), but nothing grades the
// SAVE door's meter fields — pb205's fixture carries fuel:null and asserts cash only, and
// pb872's A/B/C/D arms cover round/era/mode/speed/holds/seats/purses/orders/pieces/sites with
// zero meter fields (D1's list is round/siteIds/siteOwners/sitesLevelled/siteReadyRounds/
// siteKnown/sitesUnready/ownersSeeded/moneyUnit; D2's is round/pieces/purses/sites).
//
// What fails if this node is removed:
//   - the save path drops a side's fuel stock        -> G1/A1 red (the M-1 arm)
//   - the save path drops the dry flag               -> G2 red    (the M-2 arm)
//   - resume re-seeds the meter from reserve instead of the restored stock -> G3/G5 red (M-3)
//   - the dry flag stops riding the restored seat into the meter            -> G4 red
//   - the transient round tally overrides the restored stock                -> G5 red
//   - the live resumed meter stops reading the restored stock               -> A1b red
//
// Ground (the card cites Manual p.31-32 / docs/re/SAVE_FORMAT.md; SAVE_FORMAT.md is not in
// docs/re/ at this SHA and the Manual text is not in the repo, so the arms ground on the
// port's own documented contracts, the way pb741 grounds PACKMATCH_AUDIT.md):
//   - docs/re/PACKMATCH_AUDIT.md: fuel/dry are CARRIED inside the seat (synced from the meter
//     every round — resources.mjs hold/consume/produce write seat.fuel/seat.dry back), and the
//     round's resources map is TRANSIENT: "the stock itself is fuel" (economy.mjs upkeep path).
//   - resources.mjs meterOf: "a restored room, or a fixture that planted a number, is the copy
//     of record" + the fuel sync block — the restored seat.fuel wins over the meter cache.
//   - slots.mjs stateOf: the slot body is the seat table + packMatch(room.match) + holds +
//     speed; packMatch spreads every non-site field, so sides (fuel/dry/resources) ride the row.
//   - The oil economy itself is PB-245/PB-661 territory (oil is a budget settled per round,
//     production minus consumption); this node grades only that the settled stock SURVIVES the
//     save, not how it is earned.
//
// Verify-first (surveyed before writing, PB-915 AC1):
//   - pb205_save_slots pins the wire-level slot rules (body == packMatch field-for-field,
//     round/pieces/cash round-trip, resumed pieces). CITED for the slot path; its roundTrip
//     assertions stop at cash.
//   - pb872_save_resume_guard pins the in-process save/resume path (A1-A11, B1-B3, C1-C3,
//     D1-D3). CITED — this node reuses its harness shape (throwaway OPENCHQ_WEB_DATA, live
//     1942 bot war held at round >= 2, saveSlotOp/resumeSlotOp) and adds the meter fields.
//   - pb716_crash_reload pins SIGKILL durability of the slot row. CITED (the row's bytes, not
//     its meter fields).
//   - pb741_packmatch_roundtrip pins the film door's whole non-derived set incl. fuel/dry.
//     CITED as the twin this node completes on the save door.
//   - pb194_oil/pb365/pb438/pb670/pb812/pb850/pb899 pin the oil ECONOMY's behaviour, not its
//     persistence across a save. CITED for the economy ground.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb915_save_resume_meters";

// Key-order-independent equality: the slot store round-trips JSON, and a rebuilt seat can carry
// its keys in a different order without a single byte of game state moving (pb872's helper, same).
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((out, key) => {
      out[key] = canonical(value[key]);
      return out;
    }, {});
  }
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const must = (ok, message) => {
  if (!ok) throw new Error(message);
};
const eq = (actual, expected, message) => {
  if (!same(actual, expected)) {
    throw new Error(message + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
};

function fakePeer() {
  const box = [];
  return {
    box,
    send(message) { box.push(message); },
    onclose: null,
  };
}

export async function run(ctx) {
  // The lobby writes rooms and slots to SQLite, so OPENCHQ_WEB_DATA points at a throwaway
  // directory BEFORE the server modules are imported (db.mjs opens the store at import). Same
  // pattern as pb872: the root is only removed when this node was the one that bound it.
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb915-"));
  let dataRootRef = null;
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const { saveSlot, slotFor, roomFromSlot, roundTrip } = await import("../../server/slots.mjs");
    const { packMatch, loadRooms } = await import("../../server/rooms.mjs");
    const { meterOf } = await import("../../server/resources.mjs");

    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    const ALICE = "pb915_alice";
    insertUser.run(915001, ALICE, ALICE);

    // ---- the live war: a 1942 bot war played to a couple of rounds, held (pb872's fixture). ----
    const gate = createLobby();
    const peer = fakePeer();
    gate.join(ALICE, peer);
    const made = gate.handle(ALICE, { op: "bot", era: "1942", side: "blue", level: 1 });
    must(made && !made.error, "L0 the 1942 bot war was refused: " + JSON.stringify(made));
    const frame = [...peer.box].reverse().find((m) => m && m.op === "room" && m.room);
    must(frame, "L0 the bot room never sent a room frame");
    const id = frame.room.id;

    const sped = gate.handle(ALICE, { op: "speed", speed: 4 });
    must(sped && !sped.error, "L0 the speed press was refused: " + JSON.stringify(sped));
    const ran = gate.handle(ALICE, { op: "run" });
    must(ran && !ran.error, "L0 run was refused: " + JSON.stringify(ran));
    const t0 = Date.now();
    let round = 0;
    for (let k = 1; k <= 60; k += 1) {
      gate.tickRooms(t0 + k * 5000);
      round = Number(gate.debugRoom(id).round) || 0;
      if (round >= 2) break;
    }
    must(round >= 2, "L0 the war never left round 1: " + round);

    const held = gate.handle(ALICE, { op: "hold" });
    must(held && !held.error, "L0 hold was refused: " + JSON.stringify(held));

    // The store's own reading of the held war: the fixture base. The live arms' ground is read
    // AFTER the fixture arms run: under the M-1 mutant the store row itself is written through
    // the mutated packer (saveRoom -> stateOf -> packMatch on hold), so a live-first order lets
    // the mutant corrupt the ground before any arm can name it. The fixture arms plant their own
    // numbers and are self-grounded; the live arms then grade the real door.
    const rawRow = loadRooms().find((r) => r.id === id);
    must(rawRow && rawRow.match, "L0 the held war is not in the store");
    const preFuel = rawRow.match.sides && rawRow.match.sides.blue && rawRow.match.sides.blue.fuel;

    // ---- the fixture ground (deterministic, the way pb872's D arms grade). ----
    // Each fixture plants a KNOWN stock on the store's own read of the held war, so a dropped
    // field cannot hide behind a value the economy happened to produce.
    const base = () => JSON.parse(JSON.stringify(rawRow.match));

    // G1 — the round trip carries a planted fuel stock (M-1's named arm).
    const f1 = base();
    f1.sides.blue.fuel = 42;
    const rt1 = roundTrip(f1);
    eq(rt1.sides.blue.fuel, 42, "G1 the round trip dropped the planted fuel stock");

    // G2 — the round trip carries a planted dry flag (M-2's named arm).
    const f2 = base();
    f2.sides.blue.fuel = 42;
    f2.sides.blue.dry = true;
    const rt2 = roundTrip(f2);
    eq(rt2.sides.blue.dry, true, "G2 the round trip dropped the planted dry flag");

    // G3 — the restored seat is the copy of record: with no meter cache planted, meterOf seeds
    // from reserve and the sync must hand back the planted stock (M-3's named arm).
    const f3 = base();
    f3.sides.blue.fuel = 42;
    if (f3.sides.blue.resources) delete f3.sides.blue.resources.fuel;
    const rt3 = roundTrip(f3);
    const m3 = meterOf(rt3, "blue", "fuel");
    must(m3, "G3 the restored seat has no fuel meter");
    eq(m3.held, 42, "G3 the resumed meter re-seeded from reserve instead of the restored stock");

    // G4 — the dry flag rides the restored seat into the meter (the sync's dry write-back).
    const f4 = base();
    f4.sides.blue.fuel = 42;
    f4.sides.blue.dry = true;
    if (f4.sides.blue.resources) delete f4.sides.blue.resources.fuel;
    const rt4 = roundTrip(f4);
    const m4 = meterOf(rt4, "blue", "fuel");
    must(m4, "G4 the restored seat has no fuel meter");
    eq(m4.dry, true, "G4 the dry flag did not ride the restored seat into the meter");

    // G5 — the TRANSIENT round tally never overrides the restored stock: a disagreeing cache
    // (held 999 against seat.fuel 42) loses, because "the stock itself is fuel" (PACKMATCH_AUDIT).
    const f5 = base();
    f5.sides.blue.fuel = 42;
    f5.sides.blue.dry = true;
    f5.sides.blue.resources = { ...(f5.sides.blue.resources || {}), fuel: { held: 999, dry: false } };
    const rt5 = roundTrip(f5);
    const m5 = meterOf(rt5, "blue", "fuel");
    must(m5, "G5 the restored seat has no fuel meter");
    eq(m5.held, 42, "G5 the transient round tally overrode the restored stock");
    eq(m5.dry, true, "G5 the transient tally overrode the restored dry flag");

    // ---- the live save -> resume (the seam, over the real slots door). ----
    // The upkeep settles the fuel ledger every round (upkeepResources -> meterOf), so by round 2
    // the seat's stock is a number the save has to carry. null would mean untouched, and then the
    // live arms grade nothing.
    must(preFuel !== null && preFuel !== undefined && Number.isFinite(Number(preFuel)),
      "L0 the fixture war left blue fuel untouched: " + JSON.stringify(preFuel));
    const s = gate.saveSlotOp(ALICE, { name: "Meter Save" });
    must(s && s.ok && s.slot, "S0 the save was refused: " + JSON.stringify(s));
    const slot = s.slot;
    const left = gate.handle(ALICE, { op: "leave" });
    must(left && left.ok, "S0 leave was refused: " + JSON.stringify(left));
    const res = gate.resumeSlotOp(ALICE, slot.id);
    must(res && res.ok && res.id, "S0 the resume was refused: " + JSON.stringify(res));
    const rowRes = loadRooms().find((r) => r.id === res.id);
    must(rowRes && rowRes.match, "S0 the resumed room is not in the store");

    // A1 — the stock the war was saved with is the stock the resumed war carries.
    const resFuel = rowRes.match.sides && rowRes.match.sides.blue && rowRes.match.sides.blue.fuel;
    eq(resFuel, preFuel, "A1 save/resume drifted the blue fuel stock");
    // A1b — the resumed meter READS that stock: meterOf on the resumed seat reports the
    // restored number, not a reserve re-seed (the copy-of-record contract on the live path).
    const resMeter = meterOf(rowRes.match, "blue", "fuel");
    must(resMeter, "A1b the resumed seat has no fuel meter");
    eq(resMeter.held, preFuel, "A1b the resumed meter re-seeded instead of reading the restored stock");

    // The slot body itself carries the stock: what the page's slot row says about the seat.
    // row.state is the stored JSON text (pb872's B1 compares it as text), so parse it first.
    const slotBody = JSON.parse(slotFor(ALICE, slot.id).row.state);
    must(slotBody && slotBody.match && slotBody.match.sides, "S1 the slot body has no match sides");
    eq(slotBody.match.sides.blue.fuel, preFuel, "S1 the slot body dropped the blue fuel stock");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    // Only remove the root when this node was the one that bound the store (pb810's guard).
    if (dataRootRef === dir) rmSync(dir, { recursive: true, force: true });
  }
}