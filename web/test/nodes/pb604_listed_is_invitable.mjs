// pb604_listed_is_invitable - a name the lobby puts on the wire is a name the server can invite.
//
// PB-604 (PM 13537): the PM's W4 hand-check on live 6fbb13b read its second seat's name off the
// People list (busy false, roomId ""), sent the handover, and got "That player is not online."
// for an account the server had just listed as online. Two separate defects could say that:
//
//   (1) the lookup and the list disagree about names. presence() prints nameOf(account) for every
//       socket, while accountFor() searches displayOf - a different population. frodo's cross-check
//       (PM 13542) showed the lookup itself was correct, so this card does NOT change accountFor;
//       arms (b) and (c) keep that finding pinned, including the collision suffix and mixed case.
//   (2) the pairing rule refuses a MIXED pair (one account carries users.is_test, the other does
//       not) with the offline sentence on purpose (PB-437). A marked account used to be shown
//       ordinary players it can never invite, so its own list contradicted the refusal. The list
//       is symmetric now: a leg sees legs (PB-467), a player sees players (PB-422/437), and every
//       row on the wire passes the pairing rule. Arm (e) is the fix and the control.
//
// What each arm names, so a mutant can red exactly one:
//   (a) listed      an ordinary peer is listed with busy false and an empty roomId
//   (b) invite      the invite, addressed by the LISTED display name ("W4.Bravo 2"), reaches it
//   (c) case        the same name in another case ("W4.ABRAVO 2") still reaches it
//   (d) handover    solo_to_two by the listed name lands a handover row at that account, and its
//                   accept converts the room to two humans on the same round
//   (e) marker      a marked viewer is not handed an ordinary peer, an ordinary viewer is not
//                   handed a leg, and the mixed refusal keeps PB-437's offline sentence
//   (f) two legs    two marked accounts still see each other and still pair (PB-467)
//
// The fixture is a lobby with no server and no browser: fake peers record the frames the server
// writes, which is what app.js renderPeople() and renderInvites() read.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb604_listed_is_invitable";

function fakePeer() {
  const frames = [];
  return {
    frames,
    closed: false,
    send(value) {
      frames.push(value);
      return true;
    },
    close() {
      this.closed = true;
    },
    onclose: null,
  };
}

function lastPresence(peer) {
  const frames = peer.frames.filter((frame) => frame && frame.op === "presence");
  const last = frames[frames.length - 1];
  return last ? last.users || [] : null;
}

function inviteFrames(peer) {
  return peer.frames.filter((frame) => frame && frame.op === "invite");
}

function rowFor(peer, account) {
  return (lastPresence(peer) || []).find((user) => String(user.username).toLowerCase() === String(account).toLowerCase());
}

export async function run({ fail } = {}) {
  const boom = fail || ((message) => {
    throw new Error(name + ": " + message);
  });
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb604-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();

    // Two ORDINARY accounts whose local names collide: the second one is listed with the collision
    // suffix ("W4.Bravo 2"). Mixed case is on purpose - the list prints the display name, and a
    // lookup that compares it case-sensitively would fail on the very string the page shows.
    const A = "W4.Alpha@one.example";
    const B = "W4.Bravo@one.example";
    const B2 = "W4.Bravo@two.example";
    const peerA = fakePeer();
    const peerB = fakePeer();
    const peerB2 = fakePeer();
    gate.join(A, peerA, { test: false });
    gate.join(B, peerB, { test: false });
    gate.join(B2, peerB2, { test: false });

    // ---- (a) the list: B2 is on the wire, not busy, no room -----------------------------------
    const listed = rowFor(peerA, "W4.Bravo 2");
    if (!listed) {
      boom("(a): the second account is not in the first account's People list: " + JSON.stringify(lastPresence(peerA)));
    }
    if (listed.busy !== false) boom("(a): the listed row does not read busy false: " + JSON.stringify(listed));
    if (listed.roomId !== "") boom("(a): the listed row carries a roomId: " + JSON.stringify(listed));

    // ---- (b) the invite, by exactly the name the list showed ----------------------------------
    const sent = gate.handle(A, { op: "invite", user: listed.username, era: "1942", side: "red" });
    if (!sent || sent.error) {
      boom("(b): an invite to a listed, not-busy peer was refused: " + JSON.stringify(sent) + " (name " + JSON.stringify(listed.username) + ")");
    }
    const firstRow = inviteFrames(peerB2).find((frame) => frame.invite && frame.invite.to === listed.username);
    if (!firstRow) {
      boom("(b): the listed peer never got the invite frame: " + JSON.stringify(inviteFrames(peerB2)));
    }
    gate.handle(B2, { op: "answer", id: firstRow.invite.id, accept: false });

    // ---- (c) the same name in another case ----------------------------------------------------
    const upper = String(listed.username).toUpperCase();
    const sentCase = gate.handle(A, { op: "invite", user: upper, era: "1942", side: "red" });
    if (!sentCase || sentCase.error) {
      boom("(c): the listed name in another case was refused: " + JSON.stringify(sentCase) + " (name " + JSON.stringify(upper) + ")");
    }
    const caseRow = inviteFrames(peerB2).find((frame) => frame.invite && frame.invite.to === listed.username
      && frame.invite.id !== (firstRow && firstRow.invite.id));
    if (!caseRow) boom("(c): the differently-cased name did not reach the listed peer: " + JSON.stringify(inviteFrames(peerB2)));
    gate.handle(B2, { op: "answer", id: caseRow.invite.id, accept: false });

    // ---- (d) solo to two-player, by the listed name ------------------------------------------
    const started = gate.handle(A, { op: "bot", era: "1942", side: "blue" });
    if (!started || started.error) boom("(d): the solo war did not start: " + JSON.stringify(started));
    const offer = gate.handle(A, { op: "solo_to_two", user: listed.username });
    if (!offer || offer.error) {
      boom("(d): the handover to a listed, not-busy peer was refused: " + JSON.stringify(offer));
    }
    const handoverRow = inviteFrames(peerB2).find((frame) => frame.invite && frame.invite.handover);
    if (!handoverRow) {
      boom("(d): the listed peer never got the handover frame: " + JSON.stringify(inviteFrames(peerB2)));
    }
    if (Number(handoverRow.invite.handover.round) !== 0) {
      boom("(d): the handover row names round " + handoverRow.invite.handover.round + ", not 0");
    }
    const accepted = gate.handle(B2, { op: "answer", id: handoverRow.invite.id, accept: true });
    if (!accepted || accepted.error) boom("(d): the handover accept was refused: " + JSON.stringify(accepted));
    // The frame the invited page is handed on accept: the far seat is now THIS human, the room is
    // two-human, and the round did not move. These are the same fields app.js paints.
    const seatFrames = peerB2.frames.filter((frame) => frame && frame.op === "room" && frame.room);
    const converted = seatFrames[seatFrames.length - 1];
    if (!converted) boom("(d): the accepting page was never handed the converted room");
    if (converted.room.mode !== "human") boom("(d): the converted room is not two-human: mode " + converted.room.mode);
    if (converted.room.you !== "red") boom("(d): the accepting page is not on the handed-over side: " + converted.room.you);
    if (!converted.room.red || converted.room.red.kind !== "human") {
      boom("(d): the far seat is still not human: " + JSON.stringify(converted.room.red));
    }
    if (converted.room.red.username !== listed.username) {
      boom("(d): the far seat is not the named account: " + JSON.stringify(converted.room.red.username));
    }
    if (Number(converted.room.round) !== 0) boom("(d): the handover moved the war to round " + converted.room.round);
    const room = gate.debugRoom(handoverRow.invite.handover.roomId);
    if (!room) boom("(d): the handed-over room is gone");
    if (room.seats.blue !== "human" || room.seats.red !== "human") {
      boom("(d): the room's seat kinds are " + JSON.stringify(room.seats));
    }
    const busy = Object.fromEntries(gate.debugPresence().map((row) => [row.account, row.busy]));
    if (busy[A] !== true || busy[B2] !== true) {
      boom("(d): both seats must read busy after the accept: " + JSON.stringify(busy));
    }

    // ---- (e) the marker control: no listed row may fail the mixed-pair rule -------------------
    const leg1 = fakePeer();
    const player = fakePeer();
    gate.join("w4.leg-one", leg1, { test: true });
    gate.join("w4.player", player, { test: false });
    const legSees = (lastPresence(leg1) || []).map((user) => String(user.username).toLowerCase());
    if (legSees.includes("w4.player")) {
      boom("(e): a marked account was handed an ordinary player it can never invite: " + JSON.stringify(legSees));
    }
    const playerSees = (lastPresence(player) || []).map((user) => String(user.username).toLowerCase());
    if (playerSees.includes("w4.leg-one")) {
      boom("(e): an ordinary player can see a leg: " + JSON.stringify(playerSees));
    }
    const mixed = gate.handle("w4.leg-one", { op: "invite", user: "w4.player", era: "1942", side: "red" });
    if (!mixed || mixed.error !== "That player is not online.") {
      boom("(e): a mixed pair must keep PB-437's offline sentence: " + JSON.stringify(mixed));
    }
    const mixedBack = gate.handle("w4.player", { op: "invite", user: "w4.leg-one", era: "1942", side: "red" });
    if (!mixedBack || mixedBack.error !== "That player is not online.") {
      boom("(e): a player's invite to a leg must keep the offline sentence: " + JSON.stringify(mixedBack));
    }

    // ---- (f) PB-467: two legs still see each other and still pair ------------------------------
    const leg2 = fakePeer();
    gate.join("w4.leg-two", leg2, { test: true });
    const legPair = (lastPresence(leg1) || []).map((user) => String(user.username).toLowerCase());
    if (!legPair.includes("w4.leg-two")) {
      boom("(f): a marked account cannot see its second seat: " + JSON.stringify(legPair));
    }
    const legInvite = gate.handle("w4.leg-two", { op: "invite", user: "w4.leg-one", era: "1942", side: "red" });
    if (!legInvite || legInvite.error) boom("(f): a leg-to-leg invite must be accepted: " + JSON.stringify(legInvite));
    if (!inviteFrames(leg1).length) boom("(f): the second leg never got the invite frame");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* a temp dir is not evidence */
    }
  }
}
