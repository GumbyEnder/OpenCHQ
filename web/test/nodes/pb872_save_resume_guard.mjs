// pb872_save_resume_guard — PB-872: the save and resume rules of Manual p.36 (Save Game) and
// p.16 (Resume a Saved War), graded against the port's own slot row format (SAVE_FORMAT.md).
//
// What fails if this node is removed:
//   - a saved war resumes at the wrong round                       -> A1 red  (the M-3 arm)
//   - a resumed war changes era or mode                            -> A2 red  (the M-5 arm)
//   - a resumed war changes its clock speed                        -> A3 red  (the M-4 arm)
//   - a resumed room opens running, or lifts the holds it recorded -> A4 red  (PB-134)
//   - a slot's seats come back wrong (a bot stops being a bot)     -> A5 red  (p.16, AC2)
//   - a side's purse drifts across the save                        -> A6 red  (AC1)
//   - the saved order's path is dropped on save                    -> A7 red  (the M-1 arm)
//   - a piece's strength is dropped on save                        -> A8 red  (the M-2 arm)
//   - any other mapped piece field drifts                          -> A9 red  (AC1 piece list)
//   - city/site ownership drifts across the save                   -> A10 red (AC1)
//   - the slot's body is not what the resume restored              -> A11 red (SAVE_FORMAT.md)
//   - a new save rewrites another slot's bytes                     -> B1 red  (AC3, p.36)
//   - the menu stops listing the saved games                       -> B2 red  (p.36)
//   - overwrite stops refusing, or stops replacing under its id    -> B3 red  (AC3)
//   - the resumed war stops playing on, or the economy stops paying-> C1/C2/C3 red (AC4)
//   - the hand-written fixture's pack/round-trip/restore drifts    -> D1/D2/D3 red (AC1 ground)
//
// Ground sources (three doors, each grading what only it can see):
//   - the store's room rows (loadRooms): the resumed room's era/mode/clock/speed/holds/seats and
//     its unpacked match - the resume's own write.
//   - the live debug view (debugRoom): the LIVE piece objects before the save - steps/next/strength/
//     pinned. A save-side drop (M-1/M-2) corrupts the packed body the rows are built from, so only
//     the live view can see it; a row-vs-row compare cannot.
//   - the wire frame (the resumed room frame in the seat's own box): what the page is told - era,
//     mode, clock, the per-seat hold, the speed.
//
// Sources (manual printed p.36/p.16, the card's wording):
//   p.36: the Save Game menu lists current saved games; pick a title to overwrite, "Untitled" is
//   a new space, type a name.
//   p.16: Resume a Saved War restarts with the same parameters — a two-person saved war cannot
//   restart as solo.
//   docs/re/SAVE_FORMAT.md: the port's row format — the body is packMatch plus the seat table,
//   the holds and the speed, under a per-account name (slots.mjs stateOf).
//
// Verify-first (the card's survey list, graded before writing):
//   - pb205_save_slots pins the wire-level slot rules: save writes round + every piece (path and
//     strength) + the seat purse; a duplicate name is refused unless overwrite was asked and the
//     overwrite keeps the slot id; unpackMatch(packMatch(match)) is equal; the resumed room comes
//     back held with the recorded holds; a bot stays a bot; a two-human war restores both accounts
//     and refuses a third; a two-player war is complete only when both seats saved the same
//     moment; the first two-human claim waits and the second opens the room; pruneRooms keeps the
//     named slot; the slot body equals packMatch field for field. CITED for the dialog rows, the
//     two-human (c)/(d) rows, the prune row and the body-equals-pack row. This node grades the
//     in-process save/resume path the mutants bite - the path pb205's child-process facts reach
//     only through the wire.
//   - pb326_save_row_pick pins which row the page's click overwrites. CITED.
//   - pb716_crash_reload pins the SIGKILL durability of the slot row. CITED.
//   - pb810_save_throttle pins the held-room write throttle (the same env-swap in-process lobby
//     pattern this node follows). CITED.
//   - session_reload / dialog_persistence / pb317_show_common_persist pin the persistence seams
//     around the saves. CITED.
//   - pb741_packmatch_roundtrip: named in the card's list, and PRESENT at 91b5a64e - the
//     film-row packMatch whitelist arm, green at f69a304 (frodo's lightgate run, room 17886;
//     erratum E-1 strikes the earlier "surveyed as absent" claim). The round trip is graded
//     here at D1/D2 and by pb205's unpackMatch row as well.
//   - PB-855 (pb855-save-reload-parity @ 4a06d37): surveyed as NOT merged at 91b5a64e (not an
//     ancestor of the base); its e2e save-reload/resume parity legs are not in this tree, so
//     nothing is cited from them.
//
// Q18 (the original's .SG layout vs C_HQ.REP) is open and not this card's job: this node grades
// the port's own row format and claims nothing about the original's file.
//
// No new unverified marks are added: every row here grades the port's behaviour against the
// manual or against the port's own docs. The ledger stands as it is.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb872_save_resume_guard";

// Key-order-independent equality: the slot store round-trips JSON, and a rebuilt piece can carry
// its keys in a different order than the live object without a single byte of game state moving.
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

// id -> owner, with "no owner" spelled null on both sides of every comparison (a live site can
// carry owner null or owner undefined depending on where it came from; the map must not care).
function ownerMap(sites) {
  const out = {};
  for (const site of sites || []) out[String(site.id)] = site.owner ?? null;
  return out;
}

// The owner lists the same sites say, in board order - the shape packMatch writes.
function ownerLists(sites) {
  const out = { blue: [], red: [] };
  for (const site of sites || []) if (out[site.owner]) out[site.owner].push(site.id);
  return out;
}

export async function run(ctx) {
  // The lobby writes rooms and slots to SQLite, so OPENCHQ_WEB_DATA points at a throwaway
  // directory BEFORE the server modules are imported (db.mjs opens the store at import). Same
  // pattern as pb810_save_throttle: the root is only removed when this node was the one that
  // bound it, so a suite process that already bound the store elsewhere keeps its db alive.
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb872-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  let dataRootRef = null;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    const { saveSlot, slotFor, roomFromSlot, roundTrip } = await import("../../server/slots.mjs");
    const { packMatch, loadRooms } = await import("../../server/rooms.mjs");

    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    let nextId = 872001;
    const account = (handle) => { insertUser.run(nextId, handle, handle); nextId += 1; return handle; };

    // ---- the live war: a 1942 bot war played to a couple of rounds, held, with one order queued --
    const ALICE = account("pb872_alice");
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

    // Held, then one order queued on a blue piece: the orders the save has to carry (AC1). The
    // hold first - a saved war is saved at rest (pb205 plants its orders the same way).
    const held = gate.handle(ALICE, { op: "hold" });
    must(held && !held.error, "L0 hold was refused: " + JSON.stringify(held));
    let planted = null;
    const mine = (gate.debugRoom(id).pieces || []).filter((p) => p.side === "blue");
    for (const piece of mine) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const res = gate.handle(ALICE, { op: "order", piece: piece.id, to: { x: piece.x + dx, y: piece.y + dy } });
        if (res && !res.error) { planted = piece.id; break; }
      }
      if (planted) break;
    }
    must(planted, "L0 no blue piece could be ordered anywhere - the orders ground is unplantable");

    // The three ground sources, taken while the war is held and before it is left.
    const rawView = gate.debugRoom(id);
    const rawRound = rawView.round;
    const rawPiecesView = rawView.pieces || [];
    must(rawPiecesView.some((p) => p.steps > 0), "L0 the planted order left no steps on the piece");
    const rawRow = loadRooms().find((r) => r.id === id);
    must(rawRow && rawRow.match, "L0 the held war is not in the store");
    must(rawRow.era === "1942" && rawRow.mode === "bot" && rawRow.speed === 4,
      "L0 fixture: the war is not a 1942 bot war at speed 4");
    eq(rawRow.clock, "held", "L0 fixture: the war is not held");
    eq(rawRow.holds, { blue: true, red: false }, "L0 fixture: the hold is not the seat's own");
    // The fixture ground for D: the store's own reading of the live match - sites included.
    const fixtureBase = JSON.parse(JSON.stringify(rawRow.match));
    const rawOwners = ownerMap(rawRow.match.sites);
    const rawSiteCount = (rawRow.match.sites || []).length;

    // ---- B — the slots (AC3, p.36) ----------------------------------------------------------------
    const s1 = gate.saveSlotOp(ALICE, { name: "First Front" });
    must(s1 && s1.ok && s1.slot, "B0 the first save was refused: " + JSON.stringify(s1));
    const slot1 = s1.slot;
    eq(slot1.round, rawRound, "B0 the slot's round is not the room's round");
    const text1 = slotFor(ALICE, slot1.id).row.state;

    // B1 — a new slot leaves the others byte-identical (AC3: saving to a new slot leaves others
    // unchanged; the store's own rows, not the page's view).
    const s2 = gate.saveSlotOp(ALICE, { name: "Second Front" });
    must(s2 && s2.ok && s2.slot, "B1 the second save was refused: " + JSON.stringify(s2));
    must(s2.slot.id !== slot1.id, "B1 the second slot reused the first slot's id");
    const text1After = slotFor(ALICE, slot1.id).row.state;
    must(text1After === text1, "B1 saving a new slot rewrote another slot's bytes");

    // B2 — the menu lists the saved games (p.36 "lists current saved games").
    const listed = gate.listSlotOp(ALICE);
    must(listed && listed.ok && Array.isArray(listed.slots), "B2 the list was refused");
    const names = listed.slots.map((s) => s.name);
    must(names.includes("First Front") && names.includes("Second Front"),
      "B2 the menu does not list the saved games: " + JSON.stringify(names));

    // B3 — the overwrite row (AC3): the same name is refused until the caller asks, and asking
    // replaces the slot under its own id. pb205 pins the page's dialog rows; this is the store's.
    const refused = gate.saveSlotOp(ALICE, { name: "First Front" });
    must(refused && refused.error && /already exists/.test(refused.error),
      "B3 a duplicate name was not refused: " + JSON.stringify(refused));
    const over = gate.saveSlotOp(ALICE, { name: "First Front", overwrite: true });
    must(over && over.ok && over.slot && over.slot.id === slot1.id,
      "B3 the overwrite did not replace the slot under its own id: " + JSON.stringify(over));

    // ---- the resume (AC1/AC2) ----------------------------------------------------------------------
    const left = gate.handle(ALICE, { op: "leave" });
    must(left && left.ok, "L0 leave was refused: " + JSON.stringify(left));
    const res = gate.resumeSlotOp(ALICE, slot1.id);
    must(res && res.ok && res.id, "A0 the resume was refused: " + JSON.stringify(res));
    const resumedId = res.id;
    must(resumedId !== id, "A0 the resume did not open a room of its own");
    const rr = gate.debugRoom(resumedId);
    must(rr, "A0 the resumed room is not readable");
    const rowRes = loadRooms().find((r) => r.id === resumedId);
    must(rowRes && rowRes.match, "A0 the resumed room is not in the store");
    const frameRes = [...peer.box].reverse()
      .find((m) => m && m.op === "room" && m.room && m.room.id === resumedId);
    must(frameRes, "A0 the resumed room never sent the seat a frame");
    const resFrame = frameRes.room;
    // A1 — the round the war was saved at (AC1). The M-3 arm reds this one by name.
    eq(rowRes.match.round, rawRound, "A1 the resumed round is not the saved round");

    // A2 — the parameters the war was saved with (p.16, AC2). The M-5 arm reds this one by name:
    // the room's era is the store's column and the frame's word, and the mutant answers 1986.
    eq(rowRes.era, "1942", "A2 the resumed war changed era");
    eq(rowRes.mode, "bot", "A2 the resumed war changed mode");
    eq(resFrame.era, "1942", "A2 the page was told the wrong era");
    eq(resFrame.mode, "bot", "A2 the page was told the wrong mode");

    // A3 — the clock speed the war was saved at (AC1). The M-4 arm reds this one by name.
    eq(rowRes.speed, rawRow.speed, "A3 the resumed war changed speed");
    must(rawRow.speed === 4, "A3 fixture: the war was not saved at speed 4");
    eq(resFrame.speed, 4, "A3 the page was told the wrong speed");

    // A4 — the resume comes back HELD and keeps the holds it recorded (PB-134: a resume is not a
    // play command). pb205 pins the same row over the wire; this is the in-process path. The
    // resumed room is held by the ROOM until a seat runs it - that is roomFromSlot's own rule.
    eq(rowRes.clock, "held", "A4 the resumed room opened running");
    eq(rowRes.holds, { blue: true, red: false }, "A4 the resumed room did not keep the recorded holds");
    must(rowRes.holdRoom === true, "A4 the resumed room is not held by the room");
    eq(resFrame.clock, "held", "A4 the page was told the wrong clock");
    eq(resFrame.hold, { you: true, other: false }, "A4 the page was told the wrong hold");

    // A5 — the slot's own seats come back (AC2, p.16): the human seat is the saver's, the bot side
    // stays a bot. The two-human rows (a saved war needs both seats; neither restarts it solo) are
    // pb205's (c)/(d), cited above.
    eq(rowRes.seats, rawRow.seats, "A5 the resumed seats are not the saved seats");
    eq(rowRes.seats.blue && rowRes.seats.blue.username, ALICE, "A5 the human seat did not come back");
    eq(rowRes.seats.blue && rowRes.seats.blue.kind, "human", "A5 the human seat changed kind");
    eq(rowRes.seats.red && rowRes.seats.red.kind, "bot", "A5 the bot seat did not come back a bot");
    eq(resFrame.blue.kind, "human", "A5 the page was told the wrong blue seat");
    eq(resFrame.red.kind, "bot", "A5 the page was told the wrong red seat");

    // A6 — both sides' purses (AC1). The income math is pb856's; this is the carry across the save.
    eq(rowRes.match.sides.blue.cash, rawRow.match.sides.blue.cash, "A6 a side's purse changed across the save (blue)");
    eq(rowRes.match.sides.red.cash, rawRow.match.sides.red.cash, "A6 a side's purse changed across the save (red)");

    // A7 — the saved order's path (AC1 orders), read off the LIVE pieces: a save-side drop never
    // reaches the store's own reading, so the row-vs-row arms cannot see it. The M-1 arm reds this
    // one by name.
    const rawWithPath = rawPiecesView.filter((p) => p.steps > 0);
    must(rawWithPath.length >= 1, "A7 fixture: the raw war carried no queued order");
    for (const piece of rawWithPath) {
      const again = (rr.pieces || []).find((p) => p.id === piece.id);
      must(again, "A7 a piece vanished from the resumed list: " + piece.id);
      eq(again.steps, piece.steps, "A7 the saved order's path did not survive for " + piece.id);
      eq(again.next, piece.next, "A7 the saved order's path did not survive for " + piece.id);
    }

    // A8 — every piece's strength (AC1 damage), off the same live reading. The M-2 arm reds this
    // one by name.
    for (const piece of rawPiecesView) {
      const again = (rr.pieces || []).find((p) => p.id === piece.id);
      must(again, "A8 a piece vanished from the resumed list: " + piece.id);
      eq(again.strength, piece.strength, "A8 a piece's strength did not survive for " + piece.id);
    }

    // A9 — the whole mapped piece list, field for field (AC1: id, kind, owner, position, strength,
    // orders, pinned state - every field the debug view maps, on both sides).
    eq(rr.pieces, rawPiecesView, "A9 the piece list drifted across the save");

    // A10 — city/site ownership (AC1). The statics half is the era's; the owners are the row's.
    eq(ownerMap(rowRes.match.sites), rawOwners, "A10 site ownership drifted across the save");
    eq((rowRes.match.sites || []).length, rawSiteCount, "A10 the resumed board changed size");

    // A11 — the slot's body IS what the resume restored (SAVE_FORMAT.md: the slot is the saved
    // ground; pb205 pins body-equals-packMatch on the save side, this pins it on the resume side).
    const slotBody = slotFor(ALICE, slot1.id).state.match;
    eq(slotBody.pieces, rowRes.match.pieces, "A11 the slot's body is not what the resume restored (pieces)");
    eq(slotBody.sides, rowRes.match.sides, "A11 the slot's body is not what the resume restored (purses)");
    eq(slotBody.round, rowRes.match.round, "A11 the slot's body is not what the resume restored (round)");
    eq(slotBody.siteOwners, ownerLists(rowRes.match.sites), "A11 the slot's body is not what the resume restored (owners)");

    // ---- C — the resumed war CONTINUES (AC4) ---------------------------------------------------------
    // The resume came back held (A4); the seat's own run press releases its hold (PB-134) and the
    // war moves on: rounds advance and the economy pays as before the save. The income math is
    // pb856's; the continuity is this card's.
    const runAgain = gate.handle(ALICE, { op: "run" });
    must(runAgain && !runAgain.error, "C1 the resumed seat's run was refused: " + JSON.stringify(runAgain));
    const t1 = Date.now();
    let moved = 0;
    for (let k = 1; k <= 60; k += 1) {
      gate.tickRooms(t1 + k * 5000);
      moved = Number(gate.debugRoom(resumedId).round) || 0;
      if (moved > rawRound) break;
    }
    must(moved > rawRound, "C2 the resumed war stopped advancing rounds: " + moved + " vs " + rawRound);
    const rowAfter = loadRooms().find((r) => r.id === resumedId);
    const cashNow = rowAfter && rowAfter.match ? Number(rowAfter.match.sides.blue.cash) : NaN;
    must(cashNow > Number(rawRow.match.sides.blue.cash),
      "C3 the economy stopped paying after the resume: " + cashNow + " vs " + rawRow.match.sides.blue.cash);

    // ---- D — the hand-written fixture ground (AC1 damage/orders/pinned/ownership) -------------------
    // The live war above carries whatever its rounds left it; this fixture forces the fields the
    // card names - damage below the cap, a queued order, a pinned piece, flipped owners, a ready
    // round, a known mark, a levelled site - and grades pack, round trip and room restore on it.
    // The base is the store's own reading of the live match (fixtureBase), so every site id is a
    // real board id.
    const FIXTURE = account("pb872_fixture");
    const fixture = JSON.parse(JSON.stringify(fixtureBase));
    fixture.round = 12;
    fixture.sides.blue.cash = 1234;
    fixture.sides.red.cash = 4321;
    const fLand = (fixture.pieces || []).find((p) => p.domain === "land");
    must(fLand, "D fixture: the war carried no land piece");
    fLand.strength = 88;
    fLand.pinned = true;
    fLand.path = [{ x: fLand.x + 1, y: fLand.y }, { x: fLand.x + 1, y: fLand.y + 1 }];
    if (fixture.pieces[1]) fixture.pieces[1].strength = 63;
    if (fixture.pieces[2]) fixture.pieces[2].strength = 41;
    const fs = fixture.sites || [];
    must(fs.length >= 3, "D fixture: the board carried no sites");
    // Clear whatever the live rounds left on the site rows first, so the three marks below are the
    // only ones the pack can carry.
    for (const site of fs) {
      if (site.readyRound !== undefined) delete site.readyRound;
      if (site.known !== undefined) delete site.known;
    }
    fs[0].owner = "red"; fs[0].readyRound = 15;
    fs[1].owner = "blue"; fs[1].known = 3;
    fs[2].owner = null; fs[2].type = 0;

    // D1 — the pack carries every field the format names (SAVE_FORMAT.md).
    const packed = packMatch(fixture);
    must(packed, "D1 packMatch returned nothing");
    eq(packed.round, 12, "D1 the pack dropped the round");
    eq(packed.siteIds, fs.map((s) => s.id), "D1 the pack dropped the site list");
    eq(packed.siteOwners, ownerLists(fs), "D1 the pack's owner lists are not the fixture's owners");
    const wantLevelled = fs.filter((s) => s.type === 0).map((s) => s.id);
    eq(packed.sitesLevelled, wantLevelled, "D1 the pack's levelled list is not the fixture's");
    eq(packed.siteReadyRounds, { [String(fs[0].id)]: 15 }, "D1 the pack dropped the ready round");
    eq(packed.siteKnown, { [String(fs[1].id)]: 3 }, "D1 the pack dropped the known mark");
    eq(packed.sitesUnready, [fs[0].id], "D1 the pack dropped the unready list");
    eq(packed.ownersSeeded, true, "D1 the pack dropped the seeded marker");
    eq(packed.moneyUnit, "millions", "D1 the pack dropped the money unit");

    // D2 — the round trip returns the fixture whole: round, every piece field, both purses, and
    // every site's owner/readyRound/known/levelled state. (roundTrip is SAVE_FORMAT.md's own
    // equality, as a function - slots.mjs exports it for the test and any repair tool.)
    const rt = roundTrip(fixture);
    must(rt, "D2 the round trip returned nothing");
    eq(rt.round, 12, "D2 the round trip changed the round");
    eq(rt.pieces, fixture.pieces, "D2 the round trip drifted the piece list");
    eq(rt.sides.blue.cash, 1234, "D2 the round trip drifted the blue purse");
    eq(rt.sides.red.cash, 4321, "D2 the round trip drifted the red purse");
    eq(ownerMap(rt.sites), ownerMap(fs), "D2 the round trip drifted the site ownership");
    eq((rt.sites || []).length, fs.length, "D2 the round trip changed the board size");
    const rtSite = (sid) => (rt.sites || []).find((s) => String(s.id) === String(sid));
    eq(rtSite(fs[0].id) && rtSite(fs[0].id).readyRound, 15, "D2 the round trip dropped the ready round");
    eq(rtSite(fs[1].id) && rtSite(fs[1].id).known, 3, "D2 the round trip dropped the known mark");
    for (const site of fs.filter((s) => s.type === 0)) {
      eq(rtSite(site.id) && rtSite(site.id).type, 0, "D2 the round trip gave a levelled site its subtype back");
    }

    // D3 — the slot restores the room: era, mode, speed, the held clock and its holds, the seats,
    // and the match whole. roomFromSlot is the resume's own function - what A1-A11 grade through
    // the lobby, this grades at the source.
    const fixtureRoom = {
      id: "pb872-fixture-room",
      mode: "bot",
      era: String(fixture.era),
      clock: "held",
      seats: { blue: { username: FIXTURE, kind: "human" }, red: { username: "Bot", kind: "bot" } },
      holds: { blue: true, red: false },
      holdRoom: true,
      speed: 5,
      match: fixture,
    };
    const savedFixture = saveSlot({ username: FIXTURE, name: "Fixture War", room: fixtureRoom, side: "blue" });
    must(savedFixture && savedFixture.ok && savedFixture.slot,
      "D3 the fixture save was refused: " + JSON.stringify(savedFixture));
    const found = slotFor(FIXTURE, savedFixture.slot.id);
    must(found && found.row && found.state, "D3 the fixture slot is not readable");
    const restored = roomFromSlot(found.row, found.state);
    eq(restored.era, String(fixture.era), "D3 the restored room changed era");
    eq(restored.mode, "bot", "D3 the restored room changed mode");
    eq(restored.speed, 5, "D3 the restored room changed speed");
    eq(restored.clock, "held", "D3 the restored room opened running");
    eq(restored.holds, { blue: true, red: false }, "D3 the restored room did not keep the holds");
    eq(restored.holdRoom, true, "D3 the restored room's hold flag did not come back");
    eq(restored.seats.blue && restored.seats.blue.username, FIXTURE, "D3 the restored seat is not the saver's");
    eq(restored.seats.red && restored.seats.red.kind, "bot", "D3 the restored bot seat changed kind");
    eq(restored.match.round, 12, "D3 the restored room changed round");
    eq(restored.match.pieces, fixture.pieces, "D3 the restored piece list drifted");
    eq(restored.match.sides.blue.cash, 1234, "D3 the restored purse drifted (blue)");
    eq(restored.match.sides.red.cash, 4321, "D3 the restored purse drifted (red)");
    eq(restored.resumedFrom, savedFixture.slot.id, "D3 the restored room did not name its slot");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    // Only remove the root when this node was the one that bound the store (pb810's guard).
    if (dataRootRef === dir) rmSync(dir, { recursive: true, force: true });
  }
}