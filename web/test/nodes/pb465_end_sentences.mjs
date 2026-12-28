// PB-465: the end of a war reads the ORIGINAL's own sentences, per seat.
//
// PM 11913 ruling. The unpacked exe's string table carries four whole sentences with no argument:
//   data/exe_strings.txt:631 "We resigned"            :445 "Opponent resigned"
//                      :632 "We triumphed over villainy!"   :453 "Our noble quest was lost!"
// A resignation reads the resign line FIRST and the outcome second; every decided war reads one of
// the two outcome sentences; the shared fact sentence (view.resultNote) stays underneath as its own
// row. A cease fire has no winner, so it carries no outcome sentence at all.
//
// Arms:
//   (a) a resignation in a TWO-HUMAN room - in BOTH rooms the resigner is the seat that invited,
//       which is blue: the invite's `side` is the inviter's side (lobby.mjs:1925, seats written
//       :1940-1941) and both invites below carry side:"blue" (:96). The second room varies the
//       usernames, not the direction. The `over` frame hands each seat only its own two lines,
//       in order. The red-resign direction is pb1044_red_resign_end_lines.mjs (the end lines)
//       and pb335's room 2 (the fact line);
//   (b) the stored seat log carries the same order - resign line, outcome line, note row - on BOTH
//       seats, read back through a sync so it comes from room.log[side];
//   (c) a capital win: the winner reads "We triumphed over villainy!", the loser "Our noble quest was
//       lost!", and neither reads a resign line;
//   (d) a cease fire: neither seat reads an end sentence (no winner exists), and resultNote is
//       unchanged;
//   (e) a spectator's view carries no `end` key at all, and a bot seat's human opponent still reads
//       its own lines;
//   (f) the literals themselves: exact, no trailing space, and every line is one of the four.
//
// The lobby writes rooms to SQLite, so OPENCHQ_WEB_DATA points at a throwaway directory BEFORE
// lobby.mjs is imported - a pin must never read or write the operator's real store.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { END_SENTENCES, endLinesFor, forSeat, resultNote } from "../../server/view.mjs";

export const name = "pb465_end_sentences";

const RESIGNED = "We resigned";
const OPPONENT_RESIGNED = "Opponent resigned";
const TRIUMPHED = "We triumphed over villainy!";
const LOST = "Our noble quest was lost!";
const ALL = [RESIGNED, OPPONENT_RESIGNED, TRIUMPHED, LOST];

function fail(message) {
  throw new Error("pb465: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function fakePeer() {
  const box = [];
  return {
    box,
    closed: false,
    send(message) { box.push(message); },
    close() { this.closed = true; },
    onclose: null,
  };
}

function lastRoom(peer) {
  const frames = peer.box.filter((m) => m && (m.op === "room" || m.op === "welcome") && m.room);
  return frames.length ? frames[frames.length - 1].room : null;
}

function lastOver(peer) {
  const frames = peer.box.filter((m) => m && m.op === "over");
  return frames.length ? frames[frames.length - 1] : null;
}

function texts(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => String(row && row.text || ""));
}

export async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb465-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");

    // ---- (a) + (b) a resignation, in two rooms ------------------------------------------------
    // Two rooms with different usernames - NOT two directions: the invite's side is the inviter's
    // side (lobby.mjs:1925, seats :1940-1941) and both invites below carry side:"blue", so the
    // resigner is blue in both rooms. The red-resign direction is pb1044_red_resign_end_lines.mjs's
    // arm (the end lines) and pb335's room 2 (the fact line).
    const cases = [
      { resigner: "alice", observer: "bob", era: "1986" },
      { resigner: "carol", observer: "dave", era: "1986" },
    ];
    for (const [index, arm] of cases.entries()) {
      const gate = createLobby();
      const peers = {
        [arm.resigner]: fakePeer(),
        [arm.observer]: fakePeer(),
      };
      gate.join(arm.resigner, peers[arm.resigner], {});
      gate.join(arm.observer, peers[arm.observer], {});
      const inv = gate.handle(arm.resigner, { op: "invite", user: arm.observer, era: arm.era, side: "blue" });
      if (!inv || inv.error) fail("room " + index + ": the invite failed: " + JSON.stringify(inv));
      const invite = peers[arm.observer].box.filter((m) => m && m.op === "invite").pop();
      if (!invite) fail("room " + index + ": the observer never received the invite");
      const acc = gate.handle(arm.observer, { op: "answer", id: invite.invite.id, accept: true });
      if (!acc || acc.error) fail("room " + index + ": the accept failed: " + JSON.stringify(acc));
      const opening = lastRoom(peers[arm.resigner]);
      if (!opening) fail("room " + index + ": the inviter got no room frame");
      const resignerSide = seatSideOf(opening, arm.resigner);
      const observerSide = resignerSide === "blue" ? "red" : "blue";
      const who = resignerSide === "blue" ? "Blue" : "Red";
      const winner = observerSide === "blue" ? "Blue" : "Red";

      const res = gate.handle(arm.resigner, { op: "resign" });
      if (!res || res.error) fail("room " + index + ": the resignation failed: " + JSON.stringify(res));

      // (a) the frame a seat actually receives. A resignation ends the war through `tellRoom`, so the
      // per-seat payload arrives on the ROOM frame (that is also what a reload paints); the `over`
      // frame exists only on the absence and tick paths.
      const overResigner = lastRoom(peers[arm.resigner]);
      const overObserver = lastRoom(peers[arm.observer]);
      if (!overResigner || !overObserver) fail("room " + index + ": a seat got no room frame");
      eq("(a) the room frame says the war is over", overResigner.over, true);
      eq("(a) the resigner's frame carries its own two lines", overResigner.end, [RESIGNED, LOST]);
      eq("(a) the observer's frame carries its own two lines", overObserver.end, [OPPONENT_RESIGNED, TRIUMPHED]);
      eq("(a) the resigner never reads the opponent's resign sentence",
        (overResigner.end || []).includes(OPPONENT_RESIGNED), false);
      eq("(a) the observer never reads the resigner's own sentence",
        (overObserver.end || []).includes(RESIGNED), false);
      eq("(a) the shared fact sentence is still the note",
        String(overResigner.note || ""), who + " resigned. " + winner + " wins.");

      // (b) the stored log, both seats: resign line, outcome line, note last.
      gate.handle(arm.resigner, { op: "sync" });
      gate.handle(arm.observer, { op: "sync" });
      const storedResigner = texts((lastRoom(peers[arm.resigner]) || {}).log).slice(-3);
      const storedObserver = texts((lastRoom(peers[arm.observer]) || {}).log).slice(-3);
      eq("(b) the resigner's stored log ends with its own sentences then the note",
        storedResigner, [RESIGNED, LOST, who + " resigned. " + winner + " wins."]);
      eq("(b) the observer's stored log ends with its own sentences then the note",
        storedObserver, [OPPONENT_RESIGNED, TRIUMPHED, who + " resigned. " + winner + " wins."]);
    }

    // ---- (c) a decided war by capitals ---------------------------------------------------------
    const decided = { era: "1986", over: true, winner: "red", round: 12, pieces: [], sites: [], winReason: { kind: "capitals", siteId: 1, name: "London", round: 12 } };
    eq("(c) the loser reads the lost quest", endLinesFor(decided, "blue"), [LOST]);
    eq("(c) the winner reads the triumph", endLinesFor(decided, "red"), [TRIUMPHED]);
    eq("(c) a capital win prints no resign line",
      endLinesFor(decided, "red").includes(RESIGNED), false);

    // ---- (d) a cease fire has no winner, so no outcome sentence ---------------------------------
    const truce = { era: "1986", over: true, winner: null, round: 7, pieces: [], sites: [], winReason: { kind: "ceasefire", by: "blue", round: 7 } };
    eq("(d) the offerer reads no end sentence", endLinesFor(truce, "blue"), []);
    eq("(d) the answerer reads no end sentence", endLinesFor(truce, "red"), []);
    mustNote(truce);

    // ---- (e) spectator and bot seat -----------------------------------------------------------
    const watched = forSeat(decided, null);
    eq("(e) a spectator's view carries no end key", Object.prototype.hasOwnProperty.call(watched, "end"), false);
    eq("(e) a spectator's view is unchanged in shape", typeof watched.seat, "object");
    const botRoom = { era: "1986", over: true, winner: "blue", round: 5, pieces: [], sites: [], winReason: { kind: "capitals", siteId: 1, name: "London", round: 5 } };
    eq("(e) the human seat of a bot war still reads its own lines", forSeat(botRoom, "blue").end, [TRIUMPHED]);
    eq("(e) the bot's own side reads the loss", forSeat(botRoom, "red").end, [LOST]);

    // ---- (f) the literals ---------------------------------------------------------------------
    eq("(f) END_SENTENCES carries the four exe literals",
      END_SENTENCES, { resigned: RESIGNED, opponentResigned: OPPONENT_RESIGNED, triumphed: TRIUMPHED, lost: LOST });
    for (const line of ALL) {
      eq("(f) no end sentence has a trailing space: " + JSON.stringify(line), /\s$/.test(line), false);
      eq("(f) no end sentence has a leading space: " + JSON.stringify(line), /^\s/.test(line), false);
    }
    for (const side of ["blue", "red"]) {
      for (const line of endLinesFor({ era: "1986", over: true, winner: "blue", winReason: { kind: "resignation", side: "red", round: 3 }, round: 3, pieces: [], sites: [] }, side)) {
        eq("(f) every emitted line is one of the four: " + JSON.stringify(line), ALL.includes(line), true);
      }
    }

    console.log("pb465_end_sentences: resign -> ['We resigned','Our noble quest was lost!'] / " +
      "['Opponent resigned','We triumphed over villainy!']; capital win -> the outcome pair only; " +
      "cease fire -> no end sentence; spectator -> no end key");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a temp dir is not evidence */ }
  }
}

function mustNote(match) {
  const note = resultNote(match);
  if (!/cease fire/i.test(String(note))) fail("(d) the cease fire's shared sentence changed: " + note);
}

function seatSideOf(room, username) {
  const blue = room && room.blue && room.blue.username;
  const red = room && room.red && room.red.username;
  if (blue === username) return "blue";
  if (red === username) return "red";
  fail("the room does not seat " + username + ": " + JSON.stringify({ blue, red }));
  return null;
}

