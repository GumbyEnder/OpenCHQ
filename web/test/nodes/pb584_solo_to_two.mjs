// PB-584 (manual p.38 l.1465-1469): "You can turn this solo game into a two-player game by
// pressing Solo to Two-Player." The original moved the war by transferring a saved file to the
// opponent. This port is one server with both accounts on it, so the handover is a seat transfer
// on the SAME room (PB-306 §2's recorded PORT CHOICE). This pin proves the card's AC 1-6 on the
// real lobby:
//   1. the offer exists only in a live solo war (page gate + the server's own refusals);
//   2. the offer moves nothing - the stored match is byte-identical and the bot keeps driving;
//   3. the accept converts the ROOM, not the game: mode human, far seat human, bot level gone,
//      the clock held, both seats on the same room id and round, per-seat fog still different;
//   4. every refusal leaves the solo war byte-identical;
//   5. a decline is a no-op;
//   6. a Film-to-Game fork converts at the frame that was on screen, not at the film's start.
//
// The lobby writes rooms to SQLite, so this node points OPENCHQ_WEB_DATA at a throwaway directory
// BEFORE importing lobby.mjs. Time is moved by calling tickRooms(now); nothing here sleeps.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb584_solo_to_two";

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

function latestInvite(peer) {
  const frames = peer.box.filter((m) => m && m.op === "invite" && m.invite);
  return frames.length ? frames[frames.length - 1].invite : null;
}

function inviteCount(peer) {
  return peer.box.filter((m) => m && m.op === "invite").length;
}

export async function run(ctx) {
  const { fail } = ctx;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb584-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    // Dynamic imports so db.mjs and rooms.mjs see the isolated data directory, not the operator's
    // room store.
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db } = await import("../../server/db.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");
    const { startFilm, appendFrame, finishFilm } = await import("../../server/history.mjs");
    const { warControls } = await import("../../public/dialogs.mjs");

    const gate = createLobby();
    const ok = (condition, why) => { if (!condition) fail(why); };
    const eq = (actual, expected, why) => {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        fail(why + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
      }
    };
    // The stored row IS the durable board. An offer/refusal/decline that writes nothing leaves
    // this string exactly as the last accepted save left it.
    const stateOf = (id) => {
      const row = db.prepare("SELECT state FROM rooms WHERE id = ?").get(String(id));
      return row ? row.state : null;
    };

    const peers = new Map();
    const join = (user) => {
      const peer = fakePeer();
      peers.set(user, peer);
      gate.join(user, peer);
      return peer;
    };

    // ---- AC1: the door is a solo war's, and only a solo war's --------------------------------
    const A = "pb584_blue";
    const B = "pb584_red";
    const aPeer = join(A);
    const bPeer = join(B);
    const started = gate.handle(A, { op: "bot", era: "1942", side: "blue", level: "3" });
    ok(!started.error, "the solo war did not start: " + started.error);
    const solo = lastRoom(aPeer);
    ok(solo && solo.id, "the solo seat got no room frame");
    const roomId = solo.id;
    eq(solo.mode, "bot", "the solo war is not a bot room");
    eq([solo.blue.kind, solo.red.kind], ["human", "bot"], "the solo war's seats are not human vs computer");
    ok(solo.bot && solo.bot.level === 3, "the solo war's frame does not name the computer's level");
    eq(warControls(solo, false).twoPlayer, true, "the War panel does not offer Solo to Two-Player in a solo war");
    eq(warControls({ ...solo, mode: "human" }, false).twoPlayer, false,
      "the War panel offers Solo to Two-Player in a two-player war");
    eq(warControls(solo, true).twoPlayer, false, "the War panel offers Solo to Two-Player in a layout");

    // ---- AC2: the offer names the far side and moves nothing ---------------------------------
    const boardBeforeOffer = stateOf(roomId);
    const offer = gate.handle(A, { op: "solo_to_two", user: B });
    ok(!offer.error, "the offer was refused: " + offer.error);
    eq(stateOf(roomId), boardBeforeOffer, "the offer moved the board");
    const invite = latestInvite(bPeer);
    ok(invite && invite.handover, "the invited seat got no handover offer");
    eq(invite.side, "red", "the offer does not name the computer's side");
    eq(invite.handover.round, Number(solo.round) || 0, "the offer does not name the current round");
    eq(invite.handover.roomId, roomId, "the offer does not name the solo war");
    eq(lastRoom(aPeer).mode, "bot", "the offer converted the room");
    eq([lastRoom(aPeer).blue.kind, lastRoom(aPeer).red.kind], ["human", "bot"], "the offer moved a seat");
    eq(latestInvite(bPeer).handover && Object.keys(latestInvite(bPeer).handover).sort(),
      ["roomId", "round"], "the offer frame carries more than the room and the round");

    // ---- AC2b: the bot keeps driving while the offer stands -----------------------------------
    gate.handle(A, { op: "run" });
    let now = Date.now() + 6000;
    gate.tickRooms(now);
    gate.tickRooms(now + 6000);
    let dbg = gate.debugRoom(roomId);
    ok(dbg.botActions.length > 0, "the computer issued no action while the offer stood");
    const roundAtAccept = dbg.round;
    ok(roundAtAccept >= 1, "the round did not advance while the offer stood");

    // ---- AC3: the accept converts the room, not the game --------------------------------------
    const fullRedIds = dbg.pieces.filter((p) => p.side === "red").map((p) => p.id);
    const accept = gate.handle(B, { op: "answer", id: invite.id, accept: true });
    ok(!accept.error, "the accept was refused: " + accept.error);
    ok(accept.id === roomId, "the accept answered with a different room");
    const redRoom = lastRoom(bPeer);
    ok(redRoom, "the accepting seat got no room frame");
    const blueRoom = lastRoom(aPeer);
    ok(blueRoom, "the originator got no room frame after the accept");
    eq(redRoom.id, roomId, "the handover opened a different room");
    eq(blueRoom.id, redRoom.id, "the two seats do not see the same room");
    eq(blueRoom.round, redRoom.round, "the two seats do not see the same round");
    eq(redRoom.round, roundAtAccept, "the handover changed the round");
    eq(redRoom.mode, "human", "the accept did not convert the room");
    eq([blueRoom.blue.kind, blueRoom.red.kind], ["human", "human"], "the far seat is still the computer's");
    eq(redRoom.bot, null, "the bot's level survived the handover");
    eq(redRoom.clock, "held", "the clock was not held through the handover");
    eq(redRoom.you, "red", "the accepting seat does not hold the computer's side");
    eq(blueRoom.you, "blue", "the originator lost the side they held");

    // Per-seat fog is still per-seat: the blue frame must not carry the whole red army.
    const blueSeesRed = new Set(blueRoom.pieces.filter((p) => p.side === "red").map((p) => p.id));
    ok(fullRedIds.length > 0, "the board has no red piece to hide");
    ok(fullRedIds.some((id) => !blueSeesRed.has(id)), "the blue frame carries every red piece (no fog)");
    ok(redRoom.pieces.some((p) => p.side === "red"), "the red seat's own frame carries none of its pieces");

    // The note is the toast, and it says what the manual's transfer did without naming a piece.
    const toast = gate.debugRoom(roomId).note;
    ok(toast.includes("Solo to Two-Player"), "the handover note does not say what happened");
    ok(toast.includes("round " + roundAtAccept), "the handover note does not name the round");
    ok(toast.includes("1942"), "the handover note does not name the era");
    ok(toast.includes("red side"), "the handover note does not name the side");
    ok(!/[a-z]+:(?:land|sea|air|sat|open):/i.test(toast) && !/\bbed:/i.test(toast),
      "the handover note carries a raw piece id");

    // ---- AC3b: the bot stops even when the clock runs again -----------------------------------
    const bRun = gate.handle(B, { op: "run" });
    ok(!bRun.error, "the new human could not run the clock: " + bRun.error);
    const actionsBefore = gate.debugRoom(roomId).botActions.length;
    const roundBefore = gate.debugRoom(roomId).round;
    now = Date.now() + 6000;
    gate.tickRooms(now);
    const after = gate.debugRoom(roomId);
    eq(after.botActions.length, actionsBefore, "the bot took an action after the handover");
    ok(after.round > roundBefore, "the clock did not run after the handover");

    // ---- AC4: every refusal leaves the solo war byte-identical -------------------------------
    const E = "pb584_offer";
    const F = "pb584_busy";
    const G = "pb584_layout";
    const H = "pb584_none";
    const I = "pb584_declines";
    const ePeer = join(E);
    const fPeer = join(F);
    const gPeer = join(G);
    const hPeer = join(H);
    const iPeer = join(I);
    gate.handle(E, { op: "bot", era: "1942", side: "red", level: "2" });
    const eRoom = lastRoom(ePeer);
    const eId = eRoom.id;
    const eBaseline = stateOf(eId);
    const refusals = [];

    // unknown display name
    refusals.push([E, "a name nobody holds", gate.handle(E, { op: "solo_to_two", user: "pb584_ghost" }), "not online"]);
    // inviting yourself
    refusals.push([E, "the player themselves", gate.handle(E, { op: "solo_to_two", user: E }), "Invite someone else"]);
    // target already in a match
    gate.handle(F, { op: "bot", era: "1942", side: "blue", level: "2" });
    refusals.push([E, "a player already in a match", gate.handle(E, { op: "solo_to_two", user: F }), "already in a match"]);
    // a layout is not a war
    gate.handle(G, { op: "layout", era: "1986", side: "blue" });
    refusals.push([G, "a layout", gate.handle(G, { op: "solo_to_two", user: E }), "layout"]);
    // a two-human war has no computer side
    refusals.push([A, "a two-player war", gate.handle(A, { op: "solo_to_two", user: E }), "already has two players"]);
    // a "no opponent" game has nobody in the far seat
    gate.handle(H, { op: "bot", era: "1942", side: "blue", level: "none" });
    refusals.push([H, "a game against no opponent", gate.handle(H, { op: "solo_to_two", user: I }), "no computer opponent"]);

    for (const [user, what, result, phrase] of refusals) {
      ok(result && result.error, "the refusal for " + what + " was accepted instead of refused");
      ok(String(result.error).toLowerCase().includes(phrase.toLowerCase()),
        "the refusal for " + what + " does not say why (" + phrase + "): " + (result && result.error));
    }
    eq(stateOf(eId), eBaseline, "a refusal changed the solo war");
    eq(gate.debugRoom(eId).seats, { blue: "bot", red: "human" }, "a refusal moved a seat in the solo war");
    ok(inviteCount(fPeer) === 0 && inviteCount(gPeer) === 0 && inviteCount(hPeer) === 0,
      "a refusal still put an offer on the wire");
    eq(lastRoom(fPeer).mode, "bot", "a refusal converted the busy player's own war");

    // ---- AC5: a decline is a no-op ------------------------------------------------------------
    const offer2 = gate.handle(E, { op: "solo_to_two", user: I });
    ok(!offer2.error, "the second offer was refused: " + offer2.error);
    const invite2 = latestInvite(iPeer);
    ok(invite2 && invite2.handover, "the declining seat got no handover offer");
    const beforeDecline = stateOf(eId);
    const decline = gate.handle(I, { op: "answer", id: invite2.id, accept: false });
    ok(!decline.error, "the decline was refused: " + decline.error);
    eq(stateOf(eId), beforeDecline, "the decline changed the solo war");
    eq(gate.debugRoom(eId).seats, { blue: "bot", red: "human" }, "the decline moved a seat");
    eq(gate.debugRoom(eId).note, eRoom.note, "the decline rewrote the solo war's note");
    ok(ePeer.box.some((m) => m && m.op === "declined"), "the originator was not told the offer was declined");

    // ---- AC6: the film fork feeds it directly -------------------------------------------------
    const J = "pb584_film";
    const K = "pb584_frame";
    const jPeer = join(J);
    const kPeer = join(K);
    gate.handle(J, { op: "bot", era: "1942", side: "blue", level: "3" });
    const filmRoomId = lastRoom(jPeer).id;
    gate.handle(J, { op: "run" });
    now = Date.now() + 6000;
    gate.tickRooms(now);
    gate.tickRooms(now + 6000);
    gate.flushAll();
    const stored = loadRooms().find((room) => room.id === filmRoomId);
    ok(stored && stored.match, "the film's room was not stored");
    const forkRound = Number(stored.match.round) || 0;
    ok(forkRound >= 1, "the film has no round past the setup to fork at");
    ok(startFilm(stored), "the film header was not written");
    ok(appendFrame(stored, []), "the film's frame was not written");
    ok(finishFilm(stored), "the film was not closed");
    gate.handle(J, { op: "leave" });
    const fork = gate.forkFilmOp(J, filmRoomId, forkRound);
    ok(!fork.error, "the film did not fork: " + (fork.error || ""));
    const forkedRoom = lastRoom(jPeer);
    ok(forkedRoom && forkedRoom.id === fork.id, "the fork did not open the room it reported");
    eq(forkedRoom.mode, "bot", "the fork is not a solo war");
    eq(forkedRoom.round, forkRound, "the fork did not open at the frame's round");
    const forkOffer = gate.handle(J, { op: "solo_to_two", user: K });
    ok(!forkOffer.error, "the forked war refused the offer: " + forkOffer.error);
    const forkInvite = latestInvite(kPeer);
    const forkAccept = gate.handle(K, { op: "answer", id: forkInvite.id, accept: true });
    ok(!forkAccept.error, "the forked war refused the accept: " + forkAccept.error);
    const kRoom = lastRoom(kPeer);
    ok(kRoom && kRoom.id === forkedRoom.id, "the second human did not land in the forked room");
    eq(kRoom.round, forkRound, "the second human did not see the frame that was on screen");
    eq(kRoom.mode, "human", "the forked war did not convert");
    eq([lastRoom(jPeer).blue.kind, lastRoom(jPeer).red.kind], ["human", "human"],
      "the forked war's far seat is still the computer's");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a temp dir is not evidence */ }
  }
}
