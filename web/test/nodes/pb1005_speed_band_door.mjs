// pb1005_speed_band_door — the T-004 speed band at the PERSISTENCE door (PB-1005).
//
// The seam is the two lines that move a room's clock speed (Manual p.34-35, 70-page edition,
// verified verbatim: "By pressing Speed Up or Speed Down, you can alter the game from speed 6 down
// through speed 0." / "At speed 0, game-time does not pass at all. It is similar to a pause, but
// units can still be given orders, and air strikes can still be carried out."):
//
//   - rooms.mjs:385 (saveRoom): the row write is integer-or-one -
//     `speed: Number.isInteger(room.speed) ? room.speed : 1`. The table's columns are the room's
//     identity; the speed lives in the row's state JSON because "a bad speed must not invent a
//     clock" (lobby.mjs:234-236).
//   - rooms.mjs:533 (loadRooms): the row read BAND-CLAMPS the integer into [0, 6] -
//     `Number.isInteger(state.speed) ? Math.min(6, Math.max(0, state.speed)) : 1` - and everything
//     else falls back to 1, the old single clock.
//
// The wire door is already pinned and is NOT re-graded here: setSpeed validates through
// clampSpeed (out-of-range errors, a step past the end is a no-op - pb129), a held clock still
// takes a step (pb164), and the real gate's progression is clock_gate's (speed 0 never advances,
// speed 6 outruns speed 1). The config orderings are speeds.mjs's. The readout width is
// speed_row_pin's (PB-143). What NO pin at base grades is the persistence door's own contract for
// speeds the wire door cannot produce: a hand-edited or foreign row carrying 7, -1, "3", 2.5,
// null or nothing at all. The real writer cannot carry those (setSpeed validates; saveRoom's
// integer filter rewrites the rest), so the rows here are planted directly into the store - the
// same argument PB-1003 makes for the legacy sitesUnready shape.
//
// What fails if this node is removed (each arm names its own regression):
//   - the band clamp is deleted (M-1 shape) -> an out-of-band row rides through as its illegal
//     integer: speed 7 loads as 7 and the page's readout shows a number the Manual does not have,
//     while the live gate (speedOf -> clampSpeed -> null) silently falls the room back to 1 - the
//     row's intent and the room's clock disagree (A red); speed -1 loads as -1 and the room is
//     neither held nor running - it is nonsense with a number (B red).
//   - the clamp becomes a constant 1 (M-2 shape) -> EVERY restored room plays at the old single
//     clock whatever its row legally carried: a resumed war loses its speed setting, 6 and 0
//     included (A, B, E red). This is the door-level face of the fact pb872's A3 grades over the
//     full resume door with a valid 4.
//   - the integer gate is deleted for a Number() coercion (M-3 shape) -> strings and fractions
//     become real clocks ("3" -> 3, 2.5 -> 2.5), null becomes a HELD room (Number(null) = 0) and
//     a missing speed becomes NaN - a NaN speed is exactly the invented clock the fallback exists
//     to prevent (C red).
//   - the row-write integer filter is deleted (M-4 shape) -> a live room with a non-integer speed
//     writes it raw into the row ("x", 2.5): the state JSON stops being integer-or-one and the
//     load door inherits junk it was never told to expect (D red).
//
// Arms (5):
//   (pb1005-speed-above-band-clamps-to-max)
//       A. a row carrying 7 comes back at the band maximum 6 - clamped, not passed through, not
//          defaulted - and the clamped value is what a re-save writes (the band crossing does not
//          survive a second save).
//   (pb1005-speed-below-band-clamps-to-min)
//       B. a row carrying -1 comes back at the band minimum 0, and speed 0 means game-time does
//          not pass at all (speedSeconds 0, never due) while orders are still accepted - the
//          orders half is clock_gate's, cited not re-graded.
//   (pb1005-speed-unusable-falls-back-to-one)
//       C. rows carrying "3", 2.5, null or nothing come back at 1, the old single clock: a bad
//          speed must not invent a clock.
//   (pb1005-speed-row-writes-integer-or-one)
//       D. the write side: a live room with a non-integer speed writes row speed 1; an in-band
//          integer writes as itself.
//   (pb1005-speed-in-band-survives-unchanged)
//       E. rows carrying 0, 3, 6 come back unchanged - the clamp eats nothing legal, band
//          endpoints included. (pb872's A3 owns the full-door valid path at 4; E grades the door
//          level and the endpoints.)
//
// Census (this card; AC1): the clamp path is dark at base 25b6e1f9 - no pin at base plants an
// out-of-band or non-integer speed row (pb872 carries 4, pb205 carries 2/6, pb124 carries 1, all
// in-band through the wire door). Unmerged siblings scanned by token grep of base..tip diffs:
// pb174-speed-row-leg bbfb6942, pb267-speedsync 3be78d12, pb323-round-readout 3843da96 and
// b6705c22, pb577-hold 1764064d, pb232-load-iowait 45eb4892, pb246-live65-reload 679a1cad,
// pb322-transfer-clamp 6a11a86f - zero clamp-territory hits. Corroboration probe (ten
// loadRooms/saveRoom-driving pins under each mutant, pb205 excluded as a suite-only pin that
// crashes under _only.mjs - PB-1007's subject; log /mnt/nas/host-ops/openchq/pb1005/
// corroboration.txt): M-1/M-3/M-4 measured 0 reactions across all ten - the clamp path is read by
// nothing - and M-2 reddens pb872's A3 and pb810's (c) row-speed assertion, proving the instrument
// live (the PB-1002 F-1/F-2 shape).
//
// The store: db.mjs opens SQLite at import, so this node points OPENCHQ_WEB_DATA at a throwaway
// directory BEFORE importing (pb915/clock_gate's shape) and deletes its own rows in the finally -
// under the suite the store is shared and a planted row must not outlive the pin. The root is
// only removed when this node was the one that bound the store (pb915's guard).
//
// Honest notes: JSON cannot carry NaN, so C's coercion cases are "3"/2.5/null/missing - null is
// the JSON neighbourhood of NaN and M-3's Number(null) = 0 reddens C the same way. The clamp's
// band-edge policy (7 -> 6, -1 -> 0) is the door's contract as written, graded here; whether a
// foreign row SHOULD instead fall back to 1 is a product question this card does not ruling on
// (tests-only). The speed-0 "orders still accepted" half of the p.35 sentence is clock_gate's.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb1005_speed_band_door";

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb1005-"));
  let dataRootRef = null;
  let dbRef = null;
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { dataRoot, db } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;
    dbRef = db;
    const { loadRooms, saveRoom } = await import("../../server/rooms.mjs");
    const { speedSeconds, speedDue } = await import("../../server/rules.mjs");

    const STAMP = "2026-12-26T00:00:00.000Z";
    const plant = (id, state) => {
      db.prepare(
        "INSERT INTO rooms (id, mode, era, clock, note, state, created_at, saved_at) "
        + "VALUES (?, 'bot', '1986', 'held', '', ?, ?, ?)"
      ).run(id, JSON.stringify(state), STAMP, STAMP);
    };
    const loaded = (id) => loadRooms().find((room) => room.id === id) || null;
    const rowSpeed = (id) => {
      const row = db.prepare("SELECT state FROM rooms WHERE id = ?").get(id);
      return row ? JSON.parse(row.state).speed : undefined;
    };

    // ---- A. an out-of-band integer clamps to the band maximum, and the clamp is what persists ----
    {
      const arm = "pb1005-speed-above-band-clamps-to-max";
      plant("pb1005-a", { seats: {}, speed: 7 });
      const room = loaded("pb1005-a");
      want(room, arm, "loadRooms lost the planted row pb1005-a");
      want(room && room.speed === 6, arm,
        "a row carrying speed 7 must come back at the band maximum 6 (Manual p.34: \"from speed 6 "
        + "down through speed 0\") - clamped, not passed through as 7 and not defaulted to 1 - got "
        + (room && room.speed));
      if (room) {
        saveRoom(room);
        want(rowSpeed("pb1005-a") === 6, arm,
          "re-saving the loaded room must write the clamped 6, got " + rowSpeed("pb1005-a"));
      }
    }

    // ---- B. below the band clamps to the band minimum: speed 0, and game-time does not pass ----
    {
      const arm = "pb1005-speed-below-band-clamps-to-min";
      plant("pb1005-b", { seats: {}, speed: -1 });
      const room = loaded("pb1005-b");
      want(room && room.speed === 0, arm,
        "a row carrying speed -1 must come back at the band minimum 0, got " + (room && room.speed));
      want(speedSeconds(0) === 0, arm,
        "speed 0 must be 0 seconds a round, got " + speedSeconds(0));
      want(speedDue(0, 1e9) === false, arm,
        "at speed 0 game-time must not pass at all (Manual p.35), got due after 1e9 ms");
    }

    // ---- C. an unusable speed falls back to 1: a bad speed must not invent a clock ----
    {
      const arm = "pb1005-speed-unusable-falls-back-to-one";
      const cases = [["pb1005-c1", "3"], ["pb1005-c2", 2.5], ["pb1005-c3", null], ["pb1005-c4", undefined]];
      for (const [id, value] of cases) {
        const state = { seats: {} };
        if (value !== undefined) state.speed = value; // JSON.stringify drops undefined: the missing key
        plant(id, state);
      }
      for (const [id, value] of cases) {
        const room = loaded(id);
        want(room && room.speed === 1, arm,
          "a row carrying an unusable speed (" + JSON.stringify(value === undefined ? "missing" : value)
          + ") must play at the old single clock 1, got " + (room && room.speed));
      }
    }

    // ---- D. the row write is integer-or-one (the pack side) ----
    {
      const arm = "pb1005-speed-row-writes-integer-or-one";
      saveRoom({ id: "pb1005-d1", mode: "bot", era: "1986", clock: "held", speed: "x" });
      saveRoom({ id: "pb1005-d2", mode: "bot", era: "1986", clock: "held", speed: 2.5 });
      saveRoom({ id: "pb1005-d3", mode: "bot", era: "1986", clock: "held", speed: 3 });
      want(rowSpeed("pb1005-d1") === 1, arm,
        "a live room with a non-integer speed must write row speed 1, got " + rowSpeed("pb1005-d1"));
      want(rowSpeed("pb1005-d2") === 1, arm,
        "a live room with a fractional speed must write row speed 1, got " + rowSpeed("pb1005-d2"));
      want(rowSpeed("pb1005-d3") === 3, arm,
        "an in-band integer must write as itself, got " + rowSpeed("pb1005-d3"));
    }

    // ---- E. in-band integers survive the door unchanged: the clamp eats nothing legal ----
    {
      const arm = "pb1005-speed-in-band-survives-unchanged";
      plant("pb1005-e0", { seats: {}, speed: 0 });
      plant("pb1005-e3", { seats: {}, speed: 3 });
      plant("pb1005-e6", { seats: {}, speed: 6 });
      for (const [id, value] of [["pb1005-e0", 0], ["pb1005-e3", 3], ["pb1005-e6", 6]]) {
        const room = loaded(id);
        want(room && room.speed === value, arm,
          "a row carrying the legal speed " + value + " must come back unchanged (band endpoints "
          + "included), got " + (room && room.speed));
      }
    }

    if (fails.length) throw new Error("pb1005: " + fails.join(" | "));
    console.log("pb1005: an out-of-band row speed clamps to the band (7 -> 6, and -1 -> 0 where "
      + "game-time does not pass at all while orders are still accepted), an unusable speed falls "
      + "back to the old single clock 1, the row write is integer-or-one, and in-band speeds "
      + "survive the door unchanged (Manual p.34 \"from speed 6 down through speed 0\"; p.35 \"At "
      + "speed 0, game-time does not pass at all\"; 70-page edition)");
  } finally {
    // The suite shares one store: the pin's rows must not outlive the pin.
    try {
      if (dbRef) dbRef.prepare("DELETE FROM rooms WHERE id LIKE 'pb1005-%'").run();
    } catch { /* the store may never have opened */ }
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (dataRootRef === dir) rmSync(dir, { recursive: true, force: true });
  }
}
