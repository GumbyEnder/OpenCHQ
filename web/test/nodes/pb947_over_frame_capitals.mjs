// PB-947 - the `{op:"over"}` WIRE frame on a real immediate last-capital end, and the fallback for a
// decisive capture that cannot name a capital.
//
// VERIFY-FIRST (PB-941 AC1 pattern), measured at 98694f2 before this branch was cut (#18824): the
// capital win is already graded at MATCH level and on the seat room view - capital_win.mjs (winner,
// winReason.kind "capitals", the site and name of the decisive capture, result.lastCapital.round,
// the end sentence, the seat's own list), pb403_capital_win (5 of 6 is not a victory; the reason
// names the last capture and nothing earlier). What no pin read is the frame the LOBBY actually
// puts on the wire when the tick ends the war:
//
//   lobby.mjs:3017  peer.send({ op: "over", roomId, winner, result: mine || result, note,
//                               end: endLinesFor(room.match, side) })
//
// Every node that reads an `op === "over"` frame today reads it for a DIFFERENT ending -
// pb200_ceasefire (a truce), pb465_end_sentences (the sentence pair on a resignation/capital
// fixture it builds itself), t034_absence (an absence). Not one of them drives the capitals reason
// through the frame. That is the hole this card closes, on two arms:
//
//   (pb947-over-frame-present)            the frame exists, exactly once per human seat, on the
//                                         immediate last-capital end - and NOT on a board where the
//                                         decisive capital is still held (the control arm, which is
//                                         what stops this passing on any tick at all);
//   (pb947-over-frame-capitals)           that frame carries winner, result.reason "capitals", the
//                                         decisive capture's site/name/from/round, the seat's own
//                                         capitals list, the note naming the capital, and the seat's
//                                         own end sentence - and its result is byte-identical to the
//                                         one the same seat's room frame carries (one producer, not
//                                         two);
//   (pb947-unnamed-decisive-capture)      a decisive capture that cannot name a capital does not
//                                         invent one and does not crash: winReason.name "" and
//                                         resultNote "<Side> wins." - the wire frame keeps working;
//   (pb947-match-over-sentence)           which shape owns "The match is over.", exactly: the
//                                         unfinished match and the finished war with NO winner. A
//                                         winner always gets a sentence, and a capitals row with no
//                                         siteId gets the bare one, never a fabricated capital;
//   (pb947-end-reason-control)            a resignation's room frame reads reason "resignation" and
//                                         lastCapital null, so arm (b)'s capitals assertions cannot
//                                         pass on a war that was not decided by a capital.
//
// MEASURED, and it corrects the card's own wording: the fallback for "winner set, no capital
// nameable" is the bare "<Side> wins." (view.mjs:962's ternary answers "The match is over." only
// when `winner` is null). This pin grades what ships; the PM's letter said "The match is over." for
// this shape and that is the no-winner sentence, reported on the card, not silently re-worded.
//
// Harness: the lobby is driven in-process exactly as pb945/pb946 drive it (createLobby + join +
// tickRooms + fake peers), and the room is seeded through rooms.saveRoom - the same store a deploy
// reloads from - so the end runs through the product's own tick path, not a hand-built frame. The
// store is a throwaway OPENCHQ_WEB_DATA pointed at BEFORE the server modules are imported (db.mjs
// resolves it at import). Time is moved by tickRooms(now): the first call seeds tickedAt, the second
// is the round. Nothing sleeps.
//
// Mutation: web/test/mutants/pb947_over_frame_capitals_mutants.py, six mutants, each of which must
// red a DECLARED arm by name and exactly.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb947_over_frame_capitals";

const ERA = "1942";
// The era's own victory list, as PB-403 measured it: six cities, three of them red at the open.
const CAPITAL_COUNT = 6;

function fakePeer() {
  const box = [];
  return { box, closed: false, send(message) { box.push(message); }, close() {}, onclose: null };
}

function foot(side, x, y, tag) {
  return {
    id: side + ":inf:" + tag, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
  };
}

export async function run() {
  const fails = [];
  // Every arm reports its own token instead of throwing on the first mismatch, so a mutant that
  // breaks two arms reds both by name and the battery's declared set can be exact.
  const eq = (label, actual, expected) => {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) fails.push(label + ": " + a + " !== " + b);
  };
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb947-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic imports so db.mjs binds the throwaway store, not the operator's (pb945's pattern).
    const { createLobby } = await import("../../server/lobby.mjs");
    const { loadRooms, saveRoom } = await import("../../server/rooms.mjs");
    const { matchSites } = await import("../../server/board.mjs");
    const { openMatch } = await import("../../server/match.mjs");
    const { seedOwners } = await import("../../server/economy.mjs");
    const { tickMatch } = await import("../../server/tick.mjs");
    const { peaceActive, resumeWar } = await import("../../server/peace.mjs");
    const { resultOf, resultNote, endLinesFor } = await import("../../server/view.mjs");
    const { db } = await import("../../server/db.mjs");

    const capitalsOf = (match) => (match.capitalSet && Array.isArray(match.capitalSet.list) ? match.capitalSet.list : []);
    const siteOf = (match, capital) => (match.sites || []).find((site) => Number(site.id) === Number(capital.siteId));

    // A wartime 1942 board (1986/2023 open in the mandatory cold war; 1942 does not, but the helper
    // is the tree's own so the fixture is not special-cased).
    function warBoard() {
      const match = openMatch(ERA, matchSites(ERA));
      if (match && peaceActive(match)) {
        match.peace.units = 0;
        match.peace.tickedAt = 0;
        resumeWar(match, "blue", Math.max(Number(match.round) || 0, 0));
      }
      seedOwners(match);
      match.pieces = [];
      match.round = 6;
      match.clock = "running";
      return match;
    }

    // One tick short of a capital win: blue holds every victory city but the LAST one, and a blue
    // land unit stands on it. `takeLast === false` is the control: every capital is already blue,
    // the board is not one capture from a win, and no frame may appear.
    function oneTickBoard({ takeLast = true } = {}) {
      const match = warBoard();
      const capitals = capitalsOf(match);
      if (capitals.length !== CAPITAL_COUNT) {
        fails.push("(pb947-harness) 1942's victory list carries " + capitals.length + " cities, the " +
          "PB-403 baseline says " + CAPITAL_COUNT);
      }
      for (const capital of capitals) siteOf(match, capital).owner = "blue";
      const last = capitals[capitals.length - 1] || { siteId: null, name: "" };
      const target = last.siteId === null ? null : siteOf(match, last);
      if (!target) {
        fails.push("(pb947-harness) the era's last victory city has no site row");
        return { match, capitals, last, target: { x: 0, y: 0 } };
      }
      if (takeLast) {
        target.owner = "red";
        match.pieces = [foot("blue", target.x, target.y, takeLast ? "decisive" : "control")];
      }
      return { match, capitals, last, target };
    }

    // ---- accounts: the rating/leaderboard seams key on users.id, so the seats are real accounts --
    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    let nextId = 94700;
    function account(handle) { insertUser.run(nextId, handle, handle); nextId += 1; return handle; }

    // Drive a seeded two-human room through the real lobby: the stored room comes back resume-marked
    // running, createLobby re-seats its humans, and one beat's tick ends the war.
    function driveRoom(tag, takeLast) {
      const arm = oneTickBoard({ takeLast });
      const blue = account("pb947_b_" + tag);
      const red = account("pb947_r_" + tag);
      const roomId = "pb947-" + tag;
      saveRoom({
        id: roomId, mode: "human", era: ERA, clock: "running", note: "", resume: true, speed: 1,
        seats: { blue: { username: blue, kind: "human" }, red: { username: red, kind: "human" } },
        holds: { blue: false, red: false }, holdRoom: false, match: arm.match,
      });
      const gate = createLobby();
      const peers = { blue: fakePeer(), red: fakePeer() };
      gate.join(blue, peers.blue, {});
      gate.join(red, peers.red, {});
      const t0 = Date.now();
      gate.tickRooms(t0);
      gate.tickRooms(t0 + 5000);
      const of = (box, op) => box.filter((frame) => frame && frame.op === op);
      return {
        arm, blue, red, roomId, gate,
        overs: { blue: of(peers.blue.box, "over"), red: of(peers.red.box, "over") },
        rooms: { blue: of(peers.blue.box, "room").pop() || null, red: of(peers.red.box, "room").pop() || null },
        stored: loadRooms().find((room) => room.id === roomId) || null,
      };
    }

    // ================= (pb947-over-frame-present) =============================================
    const win = driveRoom("win", true);
    const ctl = driveRoom("ctl", false);
    const lastCapital = { siteId: Number(win.arm.last.siteId), name: String(win.arm.last.name) };
    for (const side of ["blue", "red"]) {
      if (win.overs[side].length !== 1) {
        fails.push("(pb947-over-frame-present) the " + side + " seat read " + win.overs[side].length +
          " over frames on the immediate last-capital end, the frame is sent once per human seat");
      }
      if (ctl.overs[side].length !== 0) {
        fails.push("(pb947-over-frame-present) the control board (decisive capital still held) sent the " +
          side + " seat " + ctl.overs[side].length + " over frames - the frame is not an end");
      }
    }
    for (const side of ["blue", "red"]) {
      if (ctl.stored && ctl.stored.match && ctl.stored.match.over) {
        fails.push("(pb947-over-frame-present) the control board is over: the fixture took a capital it " +
          "was not supposed to hold");
      }
    }
    if (!win.stored || !win.stored.match || win.stored.match.over !== true) {
      fails.push("(pb947-over-frame-present) the ended war did not come back from the store as over");
    }

    // ================= (pb947-over-frame-capitals) =============================================
    for (const side of ["blue", "red"]) {
      const frame = win.overs[side][0];
      if (!frame) {
        fails.push("(pb947-over-frame-capitals) the " + side + " seat read no over frame to grade");
        continue;
      }
      const where = "(pb947-over-frame-capitals) the " + side + " seat's frame";
      eq(where + " names the winner", frame.winner, "blue");
      eq(where + " carries a result", Boolean(frame.result && typeof frame.result === "object"), true);
      if (frame.result && frame.result.reason !== "capitals") {
        fails.push(where + " reads reason " + JSON.stringify(frame.result.reason) + ", the tick ended it " +
          "on the capital set");
      }
      eq(where + " names the decisive capture", frame.result && frame.result.lastCapital, {
        siteId: lastCapital.siteId, name: lastCapital.name, from: "red", round: 7,
      });
      // The list is the seat's own capitals, all of them, and every one of them now blue.
      const list = (frame.result && Array.isArray(frame.result.capitals)) ? frame.result.capitals : [];
      if (list.length !== CAPITAL_COUNT) {
        fails.push(where + " carries " + list.length + " capitals, the era's set is " + CAPITAL_COUNT);
      }
      if (list.some((capital) => capital && capital.owner !== "blue")) {
        fails.push(where + " carries a capital the winner does not hold: " + JSON.stringify(list));
      }
      // The shared sentence names the capital AND the round, and the count it holds.
      const note = String(frame.note || "");
      if (!note.includes(lastCapital.name + " fell at round 7")) {
        fails.push(where + " note does not name the decisive capital and its round: " + JSON.stringify(note));
      }
      if (!note.includes("(" + CAPITAL_COUNT + " of " + CAPITAL_COUNT + ")")) {
        fails.push(where + " note does not carry the held-capital count: " + JSON.stringify(note));
      }
      // The seat's own end sentence: the winner triumphs, the loser loses the quest. Never both.
      const want = side === "blue" ? ["We triumphed over villainy!"] : ["Our noble quest was lost!"];
      eq(where + " end sentences", frame.end, want);
      // One producer: the same seat's room frame carries a byte-identical result.
      const room = win.rooms[side] && win.rooms[side].room;
      if (!room || JSON.stringify(room.result) !== JSON.stringify(frame.result)) {
        fails.push(where + " disagrees with the same seat's room frame result: " +
          JSON.stringify({ over: frame.result, room: room && room.result }));
      }
      // The stored match carries the same cause a reload paints.
      const stored = win.stored && win.stored.match && win.stored.match.winReason;
      eq(where + " came from a match whose winReason is the capitals reason", stored && stored.kind, "capitals");
      eq(where + " came from a match whose winReason names the same site",
        stored && Number(stored.siteId), lastCapital.siteId);
    }

    // ================= (pb947-unnamed-decisive-capture) ========================================
    // The store rebuilds every site row from the era board (rooms.mjs packMatch drops `sites`), so a
    // blanked name cannot ride a saved room - this arm is driven through the tick in-process, which
    // is the same tick the lobby calls. A site the exe's 64-name table does not cover is the shape
    // that reaches it in product (sitenames.siteNameOf returns null, capitals.mjs:116 stringifies it,
    // board.mjs:160 carries a generated-era site's name as null).
    {
      const arm = oneTickBoard();
      arm.target.name = "";
      const ticked = tickMatch(arm.match);
      const reason = arm.match.winReason || {};
      const where = "(pb947-unnamed-decisive-capture)";
      if (!Array.isArray(ticked.events) || !ticked.events.some((event) => event && event.type === "win")) {
        fails.push(where + " the winning tick emitted no win event - the unnamed arm did not end the war");
      }
      eq(where + " the match ends with the winner set", arm.match.winner, "blue");
      eq(where + " the reason is still the capitals reason", reason.kind, "capitals");
      eq(where + " the decisive site is still named by id", Number(reason.siteId), lastCapital.siteId);
      eq(where + " no capital name is invented", String(reason.name || ""), "");
      const result = resultOf(arm.match);
      if (!result) {
        fails.push(where + " a decided match carries no result");
      } else {
        eq(where + " the seat's result keeps the capitals reason", result.reason, "capitals");
        eq(where + " the seat's lastCapital invents no name", result.lastCapital && result.lastCapital.name, "");
        eq(where + " the seat's lastCapital keeps the real site",
          result.lastCapital && Number(result.lastCapital.siteId), lastCapital.siteId);
      }
      // The fallback sentence: the bare winner line. Not a capital sentence with a hole in it, and
      // not "The match is over." (that sentence belongs to a war with no winner - next arm).
      const note = resultNote(arm.match);
      eq(where + " the shared sentence is the bare winner line", note, "Blue wins.");
      if (/fell at round/.test(note)) {
        fails.push(where + " the sentence claims a capital fell when none can be named: " + JSON.stringify(note));
      }
      // The outcome pair still rides the seats: an unnamed cause does not silence the ending.
      eq(where + " the winner still reads the triumph", endLinesFor(arm.match, "blue"), ["We triumphed over villainy!"]);
      eq(where + " the loser still reads the loss", endLinesFor(arm.match, "red"), ["Our noble quest was lost!"]);
      // And the tick never writes a null site on this path: decisiveCapture answers a capture, and a
      // capture carries its site. A null here would mean the seed loop found nothing.
      if (reason.siteId === null) {
        fails.push(where + " the tick wrote siteId null - decisiveCapture found no capture to blame");
      }
    }

    // ================= (pb947-match-over-sentence) =============================================
    // Both directions of the sentence mapping: "The match is over." is the UNFINISHED match and the
    // finished war with no winner; a winner always gets a sentence of its own.
    {
      const where = "(pb947-match-over-sentence)";
      const unfinished = warBoard();
      eq(where + " an unfinished match carries no result", resultOf(unfinished), null);
      eq(where + " the unfinished match's sentence", resultNote(unfinished), "The match is over.");
      const noWinner = warBoard();
      noWinner.over = true;
      noWinner.winner = null;
      noWinner.winReason = { kind: "no-contest", round: 9 };
      noWinner.round = 9;
      eq(where + " a finished war with no winner is the match-over sentence", resultNote(noWinner), "The match is over.");
      // A capitals row whose site did not survive a store round-trip (siteId null, name "") still
      // says who won and names no capital: the port's `match.winner || null` write, read back.
      const orphan = warBoard();
      orphan.over = true;
      orphan.winner = "red";
      orphan.round = 11;
      orphan.winReason = { kind: "capitals", side: "red", siteId: null, name: "", from: null, round: 11 };
      eq(where + " a capitals row with no site says who won", resultNote(orphan), "Red wins.");
      eq(where + " and still reads as the capitals reason", resultOf(orphan).reason, "capitals");
    }

    // ================= (pb947-end-reason-control) ==============================================
    // A resignation is not a capital win: the same room-frame reader must see reason "resignation"
    // and no lastCapital, or arm (b) could pass on an ending that named no capital at all.
    {
      const where = "(pb947-end-reason-control)";
      const gate = createLobby();
      const peer = fakePeer();
      const handle = account("pb947_resign");
      gate.join(handle, peer, {});
      const opened = gate.handle(handle, { op: "bot", era: "1986", side: "blue" });
      if (!opened || opened.ok !== true) fails.push(where + " the bot war would not open: " + JSON.stringify(opened));
      const resigned = gate.handle(handle, { op: "resign" });
      if (!resigned || resigned.ok !== true) fails.push(where + " the resignation was refused: " + JSON.stringify(resigned));
      const overRoom = peer.box.filter((frame) => frame && frame.op === "room" && frame.room && frame.room.over === true).pop();
      const result = overRoom && overRoom.room && overRoom.room.result;
      if (!result) {
        fails.push(where + " the resigned war's room frame carries no result");
      } else {
        eq(where + " the reason is the resignation", result.reason, "resignation");
        eq(where + " no capital is named", result.lastCapital, null);
        eq(where + " the sentence names the resignation", /resigned\./.test(String(overRoom.room.note || "")), true);
        // And the frame is the ROOM frame, never a spurious `over` frame: a resignation ends through
        // tellRoom (pb465's arm (a) measured this), so this file's present arm grades the tick path.
        eq(where + " a resignation sends no over frame", peer.box.filter((frame) => frame && frame.op === "over").length, 0);
      }
    }

    if (fails.length) throw new Error("PB947_PIN FAIL: " + fails.join("; "));
    console.log("PB947_OK the over frame names the decisive capital on a real last-capital end " +
      "(site " + lastCapital.siteId + " " + lastCapital.name + "), the unnamed decisive capture falls back " +
      "to the bare winner line, and \"The match is over.\" stays with the no-winner shapes");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a test failure */ }
  }
}
