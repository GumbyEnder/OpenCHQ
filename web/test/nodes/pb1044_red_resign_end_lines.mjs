// pb1044_red_resign_end_lines — PB-1044: the end lines a RED resignation writes on both seats,
// as coded at base 3368367, pinned so the seat-keyed defect PB-1040's probe found dark (the
// sibling mutant PB1040-E) shows up as a deliberate red, not a silent drift.
//
// WHY THIS PIN EXISTS (PB-1040 honest #1/#5, PM ruling #20097): pb465_end_sentences grades a
// resignation "in both directions", but both of its rooms are BLUE resignations — the invite's
// `side` is the INVITER's side (lobby.mjs:1925 `const mine = inviteRow.side`, seats written
// :1940-1941) and both invites carry side:"blue" (pb465 :96), so the resigner sits blue in
// both rooms. pb594's arm 3 is a synthetic blue-resign. pb335's room 2 IS a red resignation,
// but it grades only the shared fact line ("Red resigned. Blue wins.") on both seats, not the
// per-seat end lines. The red-resign END-LINE direction was therefore dark: a seat-keyed
// assignment at view.mjs:921 — `side === "blue" ? resigned : opponentResigned`, confusing
// "which seat am I" with "who resigned" — passes pb465 + pb594 + pb335 all green (measured at
// base 3368367 under mutant PB1040-E; /mnt/nas/host-ops/openchq/pb1044/ac1-darkness.stdout).
//
// LABEL DISCIPLINE: the arm below carries the label
//   "remake characterization; PB-465 open, not confirmed from the exe"
// PB-465 stays OPEN (DOSBox owed): the four literals are the exe's own strings
// (data/exe_strings.txt:631-632/:445/:453), but which seat reads which pair when RED resigns
// is the remake's coding, characterized here, not confirmed from the exe.
//
// AC1 CENSUS at base 3368367:
//   LINES   view.mjs endLinesFor :915-925 — the resign guard :920 (reason "resignation" and a
//     named `by`), the resign line :921 keyed on `result.by === side` (WHO resigned, not which
//     seat reads), the outcome guard :923 and line :924 keyed on `result.winner === side`.
//     resultNote view.mjs:942-947 writes the shared fact sentence once ("Red resigned. Blue
//     wins."), so banner, log and film cannot disagree.
//   ROOM    lobby.mjs resignOp :1147-1184 — over=true, winner=other, winReason {kind:
//     "resignation", side: mine}; pushEndLine :811-830 feeds the banner and BOTH seats' logs
//     from the one producer (view.endLinesFor), the note row after the end rows.
//   SEATS   lobby.mjs:1925 the invite's `side` is the inviter's side; :1940-1941 write the
//     seats. An invite with side:"red" seats the INVITER red — the shape pb335's room 2
//     already uses for its fact-line grading.
//
// Arm (the card's, as coded):
//   A: red resigns in a real room (invite side:"red" seats the inviter red, and the red inviter
//      resigns): red's frame end = ["We resigned","Our noble quest was lost!"], blue's =
//      ["Opponent resigned","We triumphed over villainy!"], and "Red resigned. Blue wins."
//      closes both seats' stored logs. The seat-keyed mutant reds the frame-end assertions on
//      BOTH seats — the blue observer reads "We resigned" and the red resigner reads
//      "Opponent resigned" — while the note rows stay green (resultNote keys on `by`).
//
// Honest notes: the arm grades the FRAMES and the note per the card. The stored logs' END rows
// for the red direction come from the same producer (pushEndLine lobby.mjs:811-830 calls
// endLinesFor), so the mutant corrupts them too and the arm reds on the frames either way —
// grading the log rows would re-grade one door through a second read surface. pb335's room 2
// already grades the red-resign fact line on both seats (live push + stored log); this arm
// adds the end-line direction, which nothing in the tree graded. The room shape is pb465's and
// pb335's: the lobby writes rooms to SQLite, so OPENCHQ_WEB_DATA points at a throwaway
// directory BEFORE lobby.mjs is imported — a pin must never read or write the operator's real
// store.
//
// What fails if this node is removed: the red-resign end-line direction is ungraded — a
// seat-keyed end-line assignment (PB1040-E) passes every end-line pin in the tree (measured),
// and a swap of the two resign sentences for the red direction would pass silently.
//
// Mutants: web/test/mutants/pb1044_red_resign_end_lines_mutants.py
//   M-1-pb1040-E-seat-keyed-resign-line -> {A}.
//   standalone: node web/test/nodes/_only.mjs pb1044_red_resign_end_lines.mjs
//   suite-ctx:  node web/test/run-one-node.mjs <repo-root> pb1044_red_resign_end_lines.mjs
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb1044_red_resign_end_lines";

const LABEL = "remake characterization; PB-465 open, not confirmed from the exe";

// The four exe literals, hardcoded so a product-side reword reds the arm (importing
// END_SENTENCES would let a reword move the expectation with it).
const RESIGNED = "We resigned";
const OPPONENT_RESIGNED = "Opponent resigned";
const TRIUMPHED = "We triumphed over villainy!";
const LOST = "Our noble quest was lost!";
const NOTE = "Red resigned. Blue wins.";

// The arm collects its failures so the battery's red set is exact (pb416's arm-set equality).
const failures = [];
function armFail(arm, message) {
  failures.push(arm + ": " + message + " - " + LABEL);
}
function eq(arm, what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    armFail(arm, what + ", expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

// Room mechanics fail loudly and immediately — a broken room proves nothing about the lines.
function fail(message) {
  throw new Error("pb1044: " + message);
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

function seatSideOf(room, username) {
  const blue = room && room.blue && room.blue.username;
  const red = room && room.red && room.red.username;
  if (blue === username) return "blue";
  if (red === username) return "red";
  fail("the room does not seat " + username + ": " + JSON.stringify({ blue, red }));
  return null;
}

function texts(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => String(row && row.text || ""));
}

export async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb1044-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");

    // ---- A: red resigns in a real room -------------------------------------------------------
    // The invite's side is the inviter's side (lobby.mjs:1925, seats :1940-1941): side:"red"
    // seats the inviter RED — the shape pb335's room 2 uses. The inviter resigns; the invitee
    // holds blue and watches.
    const gate = createLobby();
    const inviter = "pb1044_inviter";
    const invitee = "pb1044_invitee";
    const peers = { [inviter]: fakePeer(), [invitee]: fakePeer() };
    gate.join(inviter, peers[inviter], {});
    gate.join(invitee, peers[invitee], {});
    const inv = gate.handle(inviter, { op: "invite", user: invitee, era: "1986", side: "red" });
    if (!inv || inv.error) fail("the invite failed: " + JSON.stringify(inv));
    const invite = peers[invitee].box.filter((m) => m && m.op === "invite").pop();
    if (!invite) fail("the invitee never received the invite");
    const acc = gate.handle(invitee, { op: "answer", id: invite.invite.id, accept: true });
    if (!acc || acc.error) fail("the accept failed: " + JSON.stringify(acc));
    const opening = lastRoom(peers[inviter]);
    if (!opening) fail("the inviter got no room frame");
    // The premise of the arm: the resigner holds RED and the observer holds blue.
    const inviterSide = seatSideOf(opening, inviter);
    const inviteeSide = seatSideOf(opening, invitee);
    if (inviterSide !== "red" || inviteeSide !== "blue") {
      fail("the room does not seat the resigner red and the observer blue: inviter=" +
        inviterSide + " invitee=" + inviteeSide);
    }

    const res = gate.handle(inviter, { op: "resign" });
    if (!res || res.error) fail("the resignation failed: " + JSON.stringify(res));

    // The frames the seats actually receive. A resignation ends the war through `tellRoom`, so
    // the per-seat payload arrives on the ROOM frame (that is also what a reload paints); the
    // `over` frame exists only on the absence and tick paths.
    const overInviter = lastRoom(peers[inviter]);
    const overInvitee = lastRoom(peers[invitee]);
    if (!overInviter || !overInvitee) fail("a seat got no room frame");
    eq("A", "the room frame says the war is over", overInviter.over, true);
    eq("A", "the red resigner's frame carries its own two lines", overInviter.end, [RESIGNED, LOST]);
    eq("A", "the blue observer's frame carries its own two lines", overInvitee.end, [OPPONENT_RESIGNED, TRIUMPHED]);

    // The shared fact sentence closes BOTH seats' stored logs, read back through a sync so it
    // comes from room.log[side].
    gate.handle(inviter, { op: "sync" });
    gate.handle(invitee, { op: "sync" });
    const storedInviter = texts((lastRoom(peers[inviter]) || {}).log);
    const storedInvitee = texts((lastRoom(peers[invitee]) || {}).log);
    eq("A", "the resigner's stored log ends with the shared fact sentence",
      storedInviter[storedInviter.length - 1], NOTE);
    eq("A", "the observer's stored log ends with the shared fact sentence",
      storedInvitee[storedInvitee.length - 1], NOTE);

    if (!failures.length) {
      console.log("pb1044_red_resign_end_lines: red resigns -> red reads ['We resigned'," +
        "'Our noble quest was lost!'], blue reads ['Opponent resigned'," +
        "'We triumphed over villainy!'], both logs close with 'Red resigned. Blue wins.'");
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a temp dir is not evidence */ }
  }
  if (failures.length) throw new Error(failures.join(" | "));
}