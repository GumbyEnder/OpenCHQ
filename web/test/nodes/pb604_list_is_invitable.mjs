// pb604_list_is_invitable - the People list and the invite rule are ONE predicate.
//
// PB-604 (PM 13537, live 6fbb13b): a lobby handed a viewer a People row for an account its own
// invite path then refused with "That player is not online." The two rules had drifted apart:
// PB-437 kept a marked (test) account off every other viewer's list, and PB-467 refused only a
// MIXED pairing. Between them sat one viewer nobody had looked at - the marked account itself,
// which was handed every ordinary player and could invite none of them.
//
// What breaks if this test's rule is removed (each arm names the line it grades):
//   - presence() filters only the TARGET's marker (the one-directional PB-437 form)
//                                                             -> (b) and (d) red: the marked
//     viewer is handed an ordinary row that the invite path refuses;
//   - presence() hides everybody, so a lobby is always empty  -> (a), (c), (e) red;
//   - the marker decides by NAME instead of users.is_test     -> (b) red: an unmarked account
//     with a marked-looking name is still a row it can invite;
//   - two marked accounts stop seeing each other              -> (c) red: PB-467's live pb402
//     leg opens a human match between two legs and needs the rows;
//   - the handover path stops resolving a listed row          -> (e) red.
//
// The fixture is a lobby with no server and no browser: fake peers record the frames the server
// writes, which is exactly what app.js renderPeople() reads out of the `presence` op. Time is
// moved by calling tickRooms(now); nothing here sleeps.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb604_list_is_invitable";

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

function rowsOf(peer) {
  const list = peer.frames.filter((frame) => frame && frame.op === "presence");
  const last = list[list.length - 1];
  return last ? last.users : [];
}

function names(rows) {
  return (rows || []).map((row) => row.username);
}

function inviteTo(peer) {
  const list = peer.frames.filter((frame) => frame && frame.op === "invite");
  return list.length ? list[list.length - 1].invite : null;
}

export async function run({ fail } = {}) {
  const boom = fail || ((message) => { throw new Error(name + ": " + message); });
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb604-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();

    const join = (account, marked) => {
      const peer = fakePeer();
      gate.join(account, peer, marked ? { test: true } : {});
      return peer;
    };

    // ---- (a) PB-437 unchanged: an ordinary viewer never sees a marked account -----------------
    const leg = join("e2e-pb604-leg", true);
    const player = join("pb604_PlayerOne", false);
    const other = join("pb604_PlayerTwo", false);
    if (names(rowsOf(player)).some((value) => /e2e-pb604-leg/i.test(String(value)))) {
      boom("(a): an ordinary viewer was handed the marked account: " + JSON.stringify(names(rowsOf(player))));
    }
    if (!names(rowsOf(player)).includes("pb604_PlayerTwo")) {
      boom("(a): an ordinary viewer must still be handed the other ordinary account: " + JSON.stringify(names(rowsOf(player))));
    }

    // ---- (b) PB-604: a marked viewer is handed NO ordinary row --------------------------------
    // The row it used to get was a dead end: every invite it sent came back "That player is not
    // online." The list must not offer what the invite path refuses.
    const markedRows = rowsOf(leg);
    const dead = markedRows.filter((row) => !/^e2e-pb604-/.test(String(row.username)));
    if (dead.length) {
      boom("(b): a marked viewer was handed rows its invites are refused for: " + JSON.stringify(dead.map((row) => row.username)));
    }
    // Its own row stays: a leg reads its own name off the same frame.
    if (!names(markedRows).includes("e2e-pb604-leg")) {
      boom("(b): a marked viewer must still see itself: " + JSON.stringify(names(markedRows)));
    }

    // ---- (b2) the marker is users.is_test, not a name -----------------------------------------
    // A marked account is off an ordinary viewer's list whatever it is called, and an unmarked
    // account with a leg-looking name is still a row an ordinary player can invite. Both halves
    // are PB-422's marker rule; a name pattern would pass the arms above and fail these two.
    const plainNamedLeg = join("pb604_marked_plain", true);
    if (names(rowsOf(player)).includes("pb604_marked_plain")) {
      boom("(b2): a marked account with an ordinary-looking name reached a player's list");
    }
    const legNamedPlayer = join("e2e-pb604-unmarked", false);
    if (!names(rowsOf(player)).includes("e2e-pb604-unmarked")) {
      boom("(b2): an unmarked account must stay visible whatever it is called: " + JSON.stringify(names(rowsOf(player))));
    }
    const namedInvite = gate.handle("pb604_PlayerOne", { op: "invite", user: "e2e-pb604-unmarked", era: "1986", side: "blue" });
    if (!namedInvite || namedInvite.error) {
      boom("(b2): an unmarked account with a leg-looking name must be invitable: " + JSON.stringify(namedInvite));
    }
    gate.handle("e2e-pb604-unmarked", { op: "answer", id: inviteTo(legNamedPlayer).id, accept: false });

    // ---- (c) PB-467's leg guard: two marked accounts still see and invite each other ----------
    const legTwo = join("e2e-pb604-leg2", true);
    if (!names(rowsOf(leg)).includes("e2e-pb604-leg2")) {
      boom("(c): two marked accounts must see each other: " + JSON.stringify(names(rowsOf(leg))));
    }
    const legInvite = gate.handle("e2e-pb604-leg", { op: "invite", user: "e2e-pb604-leg2", era: "1986", side: "blue" });
    if (!legInvite || legInvite.error) {
      boom("(c): an invite between two marked accounts must land for PB-467's live leg: " + JSON.stringify(legInvite));
    }
    if (!inviteTo(legTwo)) boom("(c): the marked peer never received the invite frame");
    gate.handle("e2e-pb604-leg2", { op: "answer", id: inviteTo(legTwo).id, accept: false });

    // ---- (d) the property: every free row a viewer is handed accepts an invite ----------------
    // This is the card in one sentence. Run it for both kinds of viewer, on a fresh gate so the
    // arms above leave no invite behind that a later one could read.
    const check = async (label, viewerAccount, viewerMarked, peers) => {
      const fresh = createLobby();
      const viewerPeer = fakePeer();
      fresh.join(viewerAccount, viewerPeer, viewerMarked ? { test: true } : {});
      const box = new Map();
      for (const [account, marked] of peers) {
        const peer = fakePeer();
        box.set(account, peer);
        fresh.join(account, peer, marked ? { test: true } : {});
      }
      const rows = (rowsOf(viewerPeer) || []).filter((row) => row.username !== viewerAccount);
      for (const row of rows) {
        if (row.busy) continue;
        const target = box.get(row.username) || null;
        if (!target) {
          boom("(" + label + "): " + viewerAccount + " was handed a row for nobody it could address: " + row.username);
        }
        const before = inviteTo(target);
        const verdict = fresh.handle(viewerAccount, { op: "invite", user: row.username, era: "1942", side: "blue" });
        if (!verdict || verdict.error) {
          boom("(" + label + "): a row the lobby handed " + viewerAccount + " was refused by its own invite path: " +
            row.username + " -> " + JSON.stringify(verdict));
        }
        const after = inviteTo(target);
        if (!after || after === before) {
          boom("(" + label + "): the invite to the listed row " + row.username + " never reached that user");
        }
      }
      return rows;
    };
    const ordinaryRows = await check("d-ordinary", "pb604_Listing", false,
      [["pb604_Row1", false], ["e2e-pb604-hid", true]]);
    if (!ordinaryRows.length) boom("(d-ordinary): the ordinary viewer was handed no rows at all, so nothing was graded");
    const markedRowsAgain = await check("d-marked", "e2e-pb604-listing", true,
      [["e2e-pb604-Row1", true], ["pb604_hid", false]]);
    if (!markedRowsAgain.length) boom("(d-marked): the marked viewer was handed no peer rows, so nothing was graded");

    // ---- (e) the handover: a solo player reaches the peer its lobby row names -----------------
    // PB-584's door with PB-604's rule: the target is picked off the People list, exactly as the
    // page does it, and the offer must land on that account.
    const handover = (label, account, marked, target, targetMarked) => {
      const fresh = createLobby();
      const peer = fakePeer();
      fresh.join(account, peer, marked ? { test: true } : {});
      const heir = fakePeer();
      fresh.join(target, heir, targetMarked ? { test: true } : {});
      const started = fresh.handle(account, { op: "bot", era: "1942", side: "blue", level: "3" });
      if (!started || started.error) boom("(" + label + "): the solo war did not start: " + JSON.stringify(started));
      const listed = (rowsOf(peer) || []).find((row) => row.username === target);
      if (!listed) boom("(" + label + "): the heir is not on the People list");
      const offered = fresh.handle(account, { op: "solo_to_two", user: listed.username });
      if (!offered || offered.error) {
        boom("(" + label + "): a handover to a listed, free row was refused: " + JSON.stringify(offered));
      }
      const row = inviteTo(heir);
      if (!row || !row.handover) boom("(" + label + "): the handover offer never reached " + target);
      return row;
    };
    handover("e-marked", "pb604_solo_leg", true, "pb604_solo_leg2", true);
    handover("e-ordinary", "pb604_SoloOne", false, "pb604_SoloTwo", false);

    // ---- (f) a name that is NOT on the list is still refused, and still with that sentence ----
    // The privacy rule is untouched: the refusal is the offline sentence, so it never confirms
    // whether the account exists.
    const ghost = gate.handle("pb604_PlayerOne", { op: "invite", user: "pb604_nobody_here", era: "1986", side: "blue" });
    if (!ghost || ghost.error !== "That player is not online.") {
      boom("(f): an unknown name must keep the offline sentence: " + JSON.stringify(ghost));
    }
    // And a marked account reaching for an ordinary one by name is refused, not confirmed.
    const crossed = gate.handle("e2e-pb604-leg", { op: "invite", user: "pb604_PlayerOne", era: "1986", side: "blue" });
    if (!crossed || crossed.error !== "That player is not online.") {
      boom("(f): a marked account must not be able to confirm an ordinary account exists: " + JSON.stringify(crossed));
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}
