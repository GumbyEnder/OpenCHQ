// pb437_lobby_test_names - PB-422's marker reaches the LOBBY, not just the board.
//
// What breaks if the filter is removed (each arm names the line it grades):
//   - presence() lists an is_test socket to an ordinary account      -> (a) red, the PM's card;
//   - sendPresence() goes back to one shared frame for every socket  -> (a) red, the frame arm;
//   - join() forgets the marker main.mjs hands it                    -> (a) red, same line;
//   - the rule is a NAME pattern ("e2e-") instead of the marker      -> (b) red: an unmarked
//     account with an e2e- name stays visible, because the fix is users.is_test, not a string;
//   - a test account may invite a player (or be invited)             -> (c) red;
//   - the filter hides everybody, so a lobby is always empty         -> (d) red: two ordinary
//     accounts still see each other and a real invite still lands.
//
// The fixture is a lobby with no server and no browser: fake peers record the frames the server
// writes, which is exactly what app.js renderPeople() reads out of the `presence` op.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb437_lobby_test_names";

function fakePeer() {
  const frames = [];
  return {
    frames,
    closed: false,
    send(value) { frames.push(value); return true; },
    close() { this.closed = true; },
    onclose: null,
  };
}

function presenceOf(peer) {
  const frames = peer.frames.filter((frame) => frame && frame.op === "presence");
  const last = frames[frames.length - 1];
  return last ? last.users : null;
}

function welcomeOf(peer) {
  const frame = peer.frames.find((value) => value && value.op === "welcome");
  return frame || null;
}

function names(users) {
  return (users || []).map((user) => user.username);
}

export async function run({ fail } = {}) {
  const boom = fail || ((message) => { throw new Error(name + ": " + message); });
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb437-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();

    // ---- (a) a marked socket is in no one else's lobby -----------------------------------------
    const leg = fakePeer();
    gate.join("e2e-pb437-leg1", leg, { test: true });
    const player = fakePeer();
    gate.join("PlayerOne", player, { test: false });

    const welcome = welcomeOf(player);
    if (!welcome) boom("(a): the player never got a welcome frame");
    if (names(welcome.users).some((value) => /e2e-pb437-leg1/i.test(String(value)))) {
      boom("(a): the welcome frame hands the player the leg's account: " + JSON.stringify(names(welcome.users)));
    }
    // The frame the join itself broadcast: this is the one that paints #people while a leg runs.
    const afterJoin = presenceOf(player);
    if (!afterJoin) boom("(a): the player never got a presence frame after joining");
    if (names(afterJoin).some((value) => /e2e-pb437-leg1/i.test(String(value)))) {
      boom("(a): the presence frame lists the leg: " + JSON.stringify(names(afterJoin)));
    }
    // A third ordinary account joining is the moment the leg would have been re-broadcast.
    const other = fakePeer();
    gate.join("PlayerTwo", other, { test: false });
    const onThird = presenceOf(player);
    if (names(onThird).some((value) => /e2e-pb437-leg1/i.test(String(value)))) {
      boom("(a): a later presence frame lists the leg: " + JSON.stringify(names(onThird)));
    }
    // A test account still sees itself, so a leg can read its own row if it ever wants to.
    const legWelcome = welcomeOf(leg);
    if (!legWelcome || !names(legWelcome.users).some((value) => /e2e-pb437-leg1/i.test(String(value)))) {
      boom("(a): the leg must still see its own row: " + JSON.stringify(legWelcome && names(legWelcome.users)));
    }

    // ---- (b) the marker decides, not the name -------------------------------------------------
    const named = fakePeer();
    gate.join("e2e-pb437-unmarked", named, {});   // an e2e- name on an ORDINARY account
    const withNamed = presenceOf(player);
    if (!names(withNamed).some((value) => /e2e-pb437-unmarked/i.test(String(value)))) {
      boom("(b): an unmarked account must stay visible whatever it is called: " + JSON.stringify(names(withNamed)));
    }

    // ---- (c) an invite cannot cross the line --------------------------------------------------
    const sent = gate.handle("e2e-pb437-leg1", { op: "invite", user: "PlayerOne", era: "1986", side: "blue" });
    if (!sent || sent.error !== "That player is not online.") {
      boom("(c): a test account's invite must be refused with the offline sentence: " + JSON.stringify(sent));
    }
    if (player.frames.some((frame) => frame && frame.op === "invite")) {
      boom("(c): the player was handed an invite from a test account");
    }
    // The other direction: a player cannot invite a test account it cannot see.
    const back = gate.handle("PlayerOne", { op: "invite", user: "e2e-pb437-leg1", era: "1986", side: "blue" });
    if (!back || back.error !== "That player is not online.") {
      boom("(c): an invite addressed to a test account must be refused the same way: " + JSON.stringify(back));
    }
    if (leg.frames.some((frame) => frame && frame.op === "invite")) {
      boom("(c): the test account was handed an invite");
    }

    // ---- (d) control: two ordinary accounts still see and invite each other --------------------
    const mine = presenceOf(player) || [];
    if (!names(mine).includes("PlayerTwo")) {
      boom("(d): an ordinary account must still be listed: " + JSON.stringify(names(mine)));
    }
    const real = gate.handle("PlayerOne", { op: "invite", user: "PlayerTwo", era: "1986", side: "blue" });
    if (!real || real.error) boom("(d): a player-to-player invite must still work: " + JSON.stringify(real));
    if (!other.frames.some((frame) => frame && frame.op === "invite")) {
      boom("(d): the invited player never got the invite frame");
    }

    // ---- (e) PB-467: two LEGS see each other; a real player still never sees either ------------
    // The live pb402 leg opens a HUMAN match between two test accounts, and on 6afab35 it could not:
    // both accounts were marked, so `#people` read "Nobody else is online." for 30 s and the invite
    // was refused. The rule PB-422 needs is that no leg is visible to a PLAYER; two legs are one
    // run, and hiding them from each other made every two-seat live leg un-passable.
    const leg2 = fakePeer();
    gate.join("e2e-pb437-leg2", leg2, { test: true });
    const legPeer = presenceOf(leg) || [];
    if (!names(legPeer).includes("e2e-pb437-leg2")) {
      boom("(e): a test account must see a test peer: " + JSON.stringify(names(legPeer)));
    }
    const playerNow = presenceOf(player) || [];
    if (names(playerNow).some((value) => /e2e-pb437-leg2/i.test(String(value)))) {
      boom("(e): a real player must still never see a leg: " + JSON.stringify(names(playerNow)));
    }
    const legInvite = gate.handle("e2e-pb437-leg2", { op: "invite", user: "e2e-pb437-leg1", era: "1986", side: "red" });
    if (!legInvite || legInvite.error) {
      boom("(e): a leg-to-leg invite must be accepted: " + JSON.stringify(legInvite));
    }
    if (!leg.frames.some((frame) => frame && frame.op === "invite")) {
      boom("(e): the other leg never got the invite frame");
    }
    // The MIXED pairing stays refused in this direction too - arm (c) proved test -> player.
    const mixed = gate.handle("e2e-pb437-leg2", { op: "invite", user: "PlayerTwo", era: "1986", side: "blue" });
    if (!mixed || mixed.error !== "That player is not online.") {
      boom("(e): a leg must not invite a player: " + JSON.stringify(mixed));
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a temp dir is not evidence */ }
  }
}
