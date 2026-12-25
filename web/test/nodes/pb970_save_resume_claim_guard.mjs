// pb970_save_resume_claim_guard — PB-970 (re-cut per ruling #19232 item 4): the four DARK rungs
// of the two-seat resume-CLAIM lifecycle in web/server/lobby.mjs — cancel, expiry, disconnect,
// and claim-replaces-prior. Manual p.36-37 (l.1142-1150): a two-player war is not resumable
// until BOTH seats saved it, and a resume arrives as a selection the lobby may hold as a pending
// claim before any room exists. The census (ruling #19231, verified at base 25b6e1f9 by @frodo
// and re-verified here): pb205_save_slots (blob 729d5baeae1ec9c87615f6f44a51a82e192048a8,
// identical at web 91b5a64e and base 25b6e1f9) already pins the joint-open path in block (d)
// lines 470-501 — the first selection waits with no room and no id, the second selection opens
// one room at the saved round, and the claim does not survive the room it opened — so those
// rungs are cited, not re-pinned, alongside pb942 (98694f29, corrupt-row door), pb946 (5dcc850,
// readableSaveState fix), pb872/pb915 (round trip + meters), pb928 (terminal lock), pb716
// (SIGKILL durability), pb741 (film door) and pb810 (write throttle). What NOTHING names at
// base, per the same census: /api/slots/cancel, the PENDING_MINUTES expiry (prunePending),
// the dropPending inside peer.onclose (lobby.mjs:1062 — "a claim staked from a page that is now
// gone is not a selection"), and the dropPending(username) before a fresh pick is staked
// (lobby.mjs:1718 — a claim replacing an earlier claim). Those four rungs are the arms below;
// each is the port's own contract pinned here as shipped, and no ledger mark is minted
// (ruling #19232 item 6 — the ledger stays 305 hits / 104 rows at tip and parent).
//
// Arms (the battery's exact-set unit is the arm token; one FAIL line per token):
//   pb970-claim-cancel-drops          cancelSlotOp empties the staked claim, and the other
//                                     seat's claim then WAITS instead of pairing with a
//                                     cancelled claim (asserts the drop, not just the read)
//   pb970-claim-expires               an unanswered claim past PENDING_MINUTES is pruned (Date.now
//                                     stubbed forward, restored in a finally), and the re-claim
//                                     waits again instead of pairing with the stale pick
//   pb970-claim-drops-on-disconnect   closing the claiming socket drops its claim (lobby.mjs:1062),
//                                     so the other seat's claim waits instead of opening a room
//                                     the dead tab never reached
//   pb970-claim-replaces-prior        a second claim from the same seat replaces the first (the
//                                     dropPending at lobby.mjs:1718): the pending read names the
//                                     fresh claim only, the other seat's claim on the replaced
//                                     war waits, and the A+B pair opens the fresh war
//
// Fixture discipline (the battery's exact arm-set depends on it): must() guards ONLY fixture
// ground the mutants never touch (war creation, hold, saves, leaves); every claim- and
// pending-result check is armFail, so a mutant reddens its named arm instead of crashing the
// node and blanking the arm set.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb970_save_resume_claim_guard";

const USERS = [
  [970011, "pb970alice"],
  [970012, "pb970bob"],
  [970013, "pb970carol"],
  [970014, "pb970dave"],
  [970015, "pb970erin"],
  [970016, "pb970frank"],
  [970017, "pb970gala"],
  [970018, "pb970hank"],
];
const [ALICE, BOB, CAROL, DAVE, ERIN, FRANK, GALA, HANK] = USERS.map((u) => u[1]);

export async function run(ctx) {
  // The lobby writes rooms and slots to SQLite, so OPENCHQ_WEB_DATA points at a throwaway
  // directory BEFORE the server modules are imported (db.mjs opens the store at import). Same
  // pattern as pb872/pb915: the root is only removed when this node was the one that bound it.
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb970-claim-"));
  let dataRootRef = null;
  const saved = process.env.OPENCHQ_WEB_DATA;
  const realNow = Date.now;
  process.env.OPENCHQ_WEB_DATA = dir;
  const fails = [];
  const armFail = (token, message) => fails.push(token + " :: " + message);
  const must = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db, dataRoot } = await import("../../server/db.mjs");
    dataRootRef = dataRoot;

    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    for (const [id, username] of USERS) insertUser.run(id, username, username);

    const gate = createLobby();
    const peers = {};
    for (const [, username] of USERS) {
      const box = [];
      peers[username] = { box, send(message) { box.push(message); }, onclose: null };
      gate.join(username, peers[username]);
    }

    // The probe's fixture, op for op: a bot war invited to two humans, answered, held, saved by
    // both seats, then both left - the claim door only runs for players out of the live match.
    const twoHumanWar = (a, b) => {
      const made = gate.handle(a, { op: "bot", era: "1942", side: "blue", level: 1 });
      must(made && !made.error, "L0 the 1942 bot war was refused: " + JSON.stringify(made));
      const offer = gate.handle(a, { op: "solo_to_two", user: b });
      must(offer && !offer.error, "L0 solo_to_two was refused: " + JSON.stringify(offer));
      const invite = [...peers[b].box].reverse().find((m) => m && m.op === "invite");
      must(invite && invite.invite && invite.invite.id, "L0 the invite never arrived for " + b);
      const answered = gate.handle(b, { op: "answer", id: invite.invite.id, accept: true });
      must(answered && !answered.error && answered.id, "L0 the invite answer was refused: " + JSON.stringify(answered));
      return answered.id;
    };
    const holdAndSave = (a, b, nameA, nameB) => {
      const held = gate.handle(a, { op: "hold" });
      must(held && !held.error, "L0 hold was refused: " + JSON.stringify(held));
      const saveA = gate.saveSlotOp(a, { name: nameA });
      must(saveA && saveA.ok && saveA.slot && saveA.slot.id, "L0 the first save was refused: " + JSON.stringify(saveA));
      const saveB = gate.saveSlotOp(b, { name: nameB });
      must(saveB && saveB.ok && saveB.slot && saveB.slot.id, "L0 the second save was refused: " + JSON.stringify(saveB));
      const leftA = gate.handle(a, { op: "leave" });
      must(leftA && (leftA.ok || /not in a match/.test(String(leftA.error))), "L0 leave was refused: " + JSON.stringify(leftA));
      const leftB = gate.handle(b, { op: "leave" });
      must(leftB && (leftB.ok || /not in a match/.test(String(leftB.error))), "L0 the second leave was refused: " + JSON.stringify(leftB));
      return { saveA, saveB };
    };

    // pb970-claim-cancel-drops - cancel empties the staked claim, and the other seat's claim
    // then WAITS instead of pairing with a cancelled claim.
    const war1 = twoHumanWar(ALICE, BOB);
    const saves1 = holdAndSave(ALICE, BOB, "PB970 Cancel A", "PB970 Cancel B");
    gate.resumeSlotOp(ALICE, saves1.saveA.slot.id);
    const cancelled = gate.cancelSlotOp(ALICE);
    const T1 = "pb970-claim-cancel-drops";
    if (!cancelled || cancelled.waiting !== false) {
      armFail(T1, "cancel did not answer waiting:false: " + JSON.stringify(cancelled));
    }
    const pending1 = gate.pendingSlotOp(ALICE);
    if (!pending1 || pending1.waiting !== false) {
      armFail(T1, "the cancelled claim still reads as staked: " + JSON.stringify(pending1));
    }
    const claimB1 = gate.resumeSlotOp(BOB, saves1.saveB.slot.id);
    if (!claimB1 || claimB1.waiting !== true || claimB1.id !== undefined) {
      armFail(T1, "the other seat's claim paired with a cancelled claim instead of waiting: " + JSON.stringify(claimB1));
    }

    // pb970-claim-expires - an unanswered claim past PENDING_MINUTES is pruned, and the re-claim
    // waits again. Date.now is stubbed forward deterministically and restored in the finally.
    const war2 = twoHumanWar(CAROL, DAVE);
    const saves2 = holdAndSave(CAROL, DAVE, "PB970 Expires A", "PB970 Expires B");
    gate.resumeSlotOp(CAROL, saves2.saveA.slot.id);
    Date.now = () => realNow() + 11 * 60 * 1000;
    const T2 = "pb970-claim-expires";
    const pending2 = gate.pendingSlotOp(CAROL);
    if (!pending2 || pending2.waiting !== false) {
      armFail(T2, "the unanswered claim survived the expiry window: " + JSON.stringify(pending2));
    }
    const reClaim2 = gate.resumeSlotOp(CAROL, saves2.saveA.slot.id);
    if (!reClaim2 || reClaim2.waiting !== true || reClaim2.id !== undefined) {
      armFail(T2, "the re-claim after expiry did not wait again: " + JSON.stringify(reClaim2));
    }

    // pb970-claim-drops-on-disconnect - the claiming socket closes, its claim goes with it
    // (lobby.mjs:1062), and the other seat's claim waits instead of opening a room the dead tab
    // never reached.
    const war3 = twoHumanWar(ERIN, FRANK);
    const saves3 = holdAndSave(ERIN, FRANK, "PB970 Disconnect A", "PB970 Disconnect B");
    gate.resumeSlotOp(ERIN, saves3.saveA.slot.id);
    peers[ERIN].onclose();
    const T3 = "pb970-claim-drops-on-disconnect";
    const pending3 = gate.pendingSlotOp(ERIN);
    if (!pending3 || pending3.waiting !== false) {
      armFail(T3, "the claim of the gone socket survived the close: " + JSON.stringify(pending3));
    }
    const claimB3 = gate.resumeSlotOp(FRANK, saves3.saveB.slot.id);
    if (!claimB3 || claimB3.waiting !== true || claimB3.id !== undefined) {
      armFail(T3, "the other seat opened a room the dead tab never reached: " + JSON.stringify(claimB3));
    }

    // pb970-claim-replaces-prior - a second claim from the same seat replaces the first: the
    // pending read names the fresh claim only, the other seat's claim on the replaced war waits,
    // and the A+B pair opens the fresh war.
    const warA4 = twoHumanWar(GALA, HANK);
    const savesA4 = holdAndSave(GALA, HANK, "PB970 Replaces A", "PB970 Replaces A B");
    const warB4 = twoHumanWar(GALA, HANK);
    const savesB4 = holdAndSave(GALA, HANK, "PB970 Replaces B", "PB970 Replaces B B");
    gate.resumeSlotOp(GALA, savesA4.saveA.slot.id);
    gate.resumeSlotOp(GALA, savesB4.saveA.slot.id);
    const T4 = "pb970-claim-replaces-prior";
    const pending4 = gate.pendingSlotOp(GALA);
    if (!pending4 || pending4.waiting !== true || pending4.war !== warB4 || pending4.name !== "PB970 Replaces B") {
      armFail(T4, "the pending read does not name the fresh claim only: " + JSON.stringify(pending4));
    }
    const claimA4 = gate.resumeSlotOp(HANK, savesA4.saveB.slot.id);
    if (!claimA4 || claimA4.waiting !== true || claimA4.id !== undefined) {
      armFail(T4, "the other seat opened the replaced war off a claim that was replaced: " + JSON.stringify(claimA4));
    }
    const claimB4 = gate.resumeSlotOp(HANK, savesB4.saveB.slot.id);
    if (!claimB4 || claimB4.ok !== true || !claimB4.id || claimB4.war !== warB4) {
      armFail(T4, "the A+B pair did not open the fresh war: " + JSON.stringify(claimB4));
    }
  } finally {
    Date.now = realNow;
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    // Only remove the root when this node was the one that bound the store (pb915's guard).
    if (dataRootRef === dir) rmSync(dir, { recursive: true, force: true });
  }
  // One FAIL line per arm token: the battery grades with exact arm-SET equality, so a token
  // failing twice is still one red arm.
  if (fails.length) {
    const byToken = new Map();
    for (const line of fails) {
      const cut = line.indexOf(" :: ");
      const token = line.slice(0, cut);
      const message = line.slice(cut + 4);
      if (!byToken.has(token)) byToken.set(token, []);
      byToken.get(token).push(message);
    }
    for (const [token, messages] of byToken) {
      console.error("FAIL " + token + " :: " + messages.join(" | "));
    }
    throw new Error("pb970: " + byToken.size + " arm(s) red: " + [...byToken.keys()].join(", "));
  }
}