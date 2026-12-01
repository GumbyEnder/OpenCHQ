// t034_absence - the three ways an absence ends a war (T-034 step 3, card §3; PM rulings 1-3 in 11510).
// Owner: game.
//
// What breaks if this is removed:
//   - leaving a live two-human war throws it away instead of forfeiting it    -> (a) red;
//   - leaving a SETUP (round 0, never run) is rated as an abandonment          -> (b) red;
//   - a dropped socket does not open the grace window, or opens one that is
//     not the configured 120 s                                              -> (c), (i) red;
//   - a reconnect inside the window does not close it (the seat forfeits
//     while it is standing there)                                           -> (d) red;
//   - window expiry scores nothing, or scores twice                           -> (e), (g) red;
//   - both seats gone is scored as a forfeit (a winner invented)              -> (f) red;
//   - a no-contest writes a match_results row or a ledger row                 -> (f) red;
//   - a bot war's absence is neither recorded nor left unrated                -> (h) red;
//   - the page's Leave asks nothing about the abandonment the click now costs -> (j) red;
//   - New walks out of a live two-human war with no result (the rated-loss dodge) -> (k) red.
//
// Every arm uses its OWN accounts: a handle that still holds a finished room cannot be invited into
// another one (the lobby keeps the seat so the result stays readable), so reusing a pair across arms
// would make the second invite fail for the wrong reason.
//
// The lobby writes rooms to SQLite, so this node points OPENCHQ_WEB_DATA at a throwaway directory
// BEFORE importing lobby.mjs: a test must never read or write the operator's real room store. Time is
// moved by calling lobby.sweepGraces(now) / tickRooms(now) - nothing here sleeps 120 s. The era is
// 1942 throughout: 1986 and 2023 open in the mandatory cold-war peace, whose beat runs no round.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "t034_absence";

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

export async function run(ctx) {
  const { fail } = ctx;
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-t034abs-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { db } = await import("../../server/db.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");
    const { ratingConfig } = await import("../../server/rating.mjs");
    const { resultOf, resultNote } = await import("../../server/view.mjs");
    const gate = createLobby();

    // Real accounts, because the rating keys on users.id and the rows resolve through the account
    // store - a handle with no row is a guest and writes nothing (T-034 §1).
    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    const ids = {};
    let nextId = 1;
    function account(handle) {
      ids[handle] = nextId;
      insertUser.run(nextId, handle, handle);
      nextId += 1;
      return handle;
    }
    const PAIRS = {
      abandon: [account("pb_t034_a1"), account("pb_t034_b1")],
      setup: [account("pb_t034_a2"), account("pb_t034_b2")],
      window: [account("pb_t034_a3"), account("pb_t034_b3")],
      both: [account("pb_t034_a4"), account("pb_t034_b4")],
      renew: [account("pb_t034_a5"), account("pb_t034_b5")],
    };
    const solo = account("pb_t034_solo");

    const rating = (handle) => {
      const row = db.prepare("SELECT rating, rated, wins, losses FROM ratings WHERE user_id = ?").get(ids[handle]);
      return row ? { rating: Number(row.rating), rated: Number(row.rated), wins: Number(row.wins), losses: Number(row.losses) } : null;
    };
    const rowsFor = (matchId) => db.prepare("SELECT user_key, side, outcome, opponent, end_reason FROM match_results WHERE match_id = ? ORDER BY side").all(matchId);
    const ledgerFor = (matchId) => db.prepare("SELECT match_id, end_reason, winner, blue_before, blue_after, red_before, red_after FROM rating_ledger WHERE match_id = ?").all(matchId);
    const stored = (id) => loadRooms().find((room) => room.id === id) || null;

    // One two-human room, moved to a war that has thrown a round: `run`, then two beats (the first
    // seeds the room's tickedAt, the second is due at speed 1).
    function pairRoom(tag, [blueHandle, redHandle]) {
      const blue = fakePeer();
      const red = fakePeer();
      gate.join(blueHandle, blue);
      gate.join(redHandle, red);
      const inv = gate.handle(blueHandle, { op: "invite", user: redHandle, era: "1942", side: "blue" });
      if (!inv || inv.error) fail(tag + ": the invite failed: " + JSON.stringify(inv));
      const invite = red.box.filter((m) => m && m.op === "invite").pop();
      if (!invite) fail(tag + ": the second seat never received the invite frame");
      const acc = gate.handle(redHandle, { op: "answer", id: invite.invite.id, accept: true });
      if (!acc || acc.error) fail(tag + ": the accept failed: " + JSON.stringify(acc));
      const roomFrame = blue.box.filter((m) => m && m.op === "room" && m.room).pop();
      if (!roomFrame) fail(tag + ": no room frame after the accept");
      const id = roomFrame.room.id;
      const ran = gate.handle(blueHandle, { op: "run" });
      if (!ran || ran.error) fail(tag + ": the run failed: " + JSON.stringify(ran));
      const t0 = Date.now();
      gate.tickRooms(t0);
      gate.tickRooms(t0 + 60000);
      const live = gate.debugRoom(id);
      if (!live || live.over) fail(tag + ": the room did not start a war");
      if (!(Number(live.round) >= 1)) fail(tag + ": the war has thrown no round (round " + live.round + ")");
      return { id, blue, red, blueHandle, redHandle };
    }

    // ---- (i) the window is the configured one, not a literal --------------------------------
    const cfgGrace = ratingConfig().disconnectGraceMs;

    // ---- (a) explicit leave of a live human-vs-human war is an abandoned war ----------------
    {
      const [A, B] = PAIRS.abandon;
      const room = pairRoom("(a)", [A, B]);
      const out = gate.handle(A, { op: "leave" });
      if (!out || out.error) fail("(a) the leave was refused: " + JSON.stringify(out));
      if (out.forfeit !== true) fail("(a) the leave did not forfeit, it threw the war away: " + JSON.stringify(out));
      const rows = rowsFor(room.id);
      if (rows.length !== 2) fail("(a) the abandoned war wrote " + rows.length + " match_results rows, not 2");
      const aRow = rows.find((r) => r.user_key === A);
      const bRow = rows.find((r) => r.user_key === B);
      if (!aRow || aRow.outcome !== "loss" || aRow.end_reason !== "abandon") {
        fail("(a) the leaver's row is not a loss 'abandon': " + JSON.stringify(aRow));
      }
      if (!bRow || bRow.outcome !== "win" || bRow.end_reason !== "abandon") {
        fail("(a) the opponent's row is not a win 'abandon': " + JSON.stringify(bRow));
      }
      const ledger = ledgerFor(room.id);
      if (ledger.length !== 1) fail("(a) the abandoned war has " + ledger.length + " ledger rows, not 1");
      if (ledger[0].end_reason !== "abandon" || ledger[0].winner !== "red") {
        fail("(a) the ledger does not carry the abandoned war: " + JSON.stringify(ledger[0]));
      }
      const a = rating(A);
      const b = rating(B);
      if (!a || !b || a.rating !== 1184 || b.rating !== 1216) {
        fail("(a) ratings after the abandon are not 1184/1216: " + JSON.stringify([a, b]));
      }
      const after = gate.debugRoom(room.id);
      if (!after || !after.over || after.winner !== "red") fail("(a) the room is not a finished red win: " + JSON.stringify(after));
      if (!/abandoned the war/i.test(String(after.note || ""))) fail("(a) the room's note is not the abandonment sentence: " + JSON.stringify(after.note));
      const over = room.red.box.filter((m) => m && m.op === "over").pop();
      if (!over || over.winner !== "red") fail("(a) the opponent got no red-win over frame");
      if (!/abandoned the war/i.test(String(over.note || ""))) fail("(a) the over frame's note is not the sentence");
      // The leaver is sent out of the room, with the reason, the way a discarded match answers.
      const leaverFrame = room.blue.box.filter((m) => m && m.op === "room" && m.room === null).pop();
      if (!leaverFrame || !/abandoned/i.test(String(leaverFrame.reason || ""))) {
        fail("(a) the leaver was not sent out of the room with the reason: " + JSON.stringify(leaverFrame));
      }
      // The leaver is out of the room: the seat is released, so a new game starts clean.
      const again = gate.handle(A, { op: "leave" });
      if (!again || !again.error) fail("(a) the leaver still holds a seat after abandoning the war");
      // The end screen reads the server's own sentence, not a resignation.
      const match = stored(room.id);
      const seen = resultOf(match && match.match);
      if (!seen || seen.reason !== "forfeit" || seen.by !== "blue") fail("(a) resultOf does not name the forfeit: " + JSON.stringify(seen));
      if (!/^Blue abandoned the war\. Red wins\.$/.test(resultNote(match.match))) {
        fail("(a) resultNote is not the abandonment sentence: " + JSON.stringify(resultNote(match.match)));
      }
      // The record is the FILM, not the room: the war is closed in `matches` with its end written down.
      const film = db.prepare("SELECT winner, final_digest FROM matches WHERE id = ?").get(room.id);
      if (!film || !film.final_digest) fail("(a) the abandoned war has no closed film");
      // The winner keeps the seat until they leave (the shipped PB-199/PB-305 rule): the end screen is
      // theirs to read, and a second war over it is refused. Leaving it closes the room, not the film.
      const claimed = gate.handle(B, { op: "bot", era: "1942", side: "red", level: 1 });
      if (!claimed || !claimed.error) fail("(a) the winner was let into a second war without leaving the end screen");
      gate.handle(B, { op: "leave" });
      if (stored(room.id)) fail("(a) leaving the end screen did not close the finished room");
      if (!db.prepare("SELECT 1 AS ok FROM matches WHERE id = ?").get(room.id)) {
        fail("(a) closing the finished room took its film with it");
      }
    }

    // ---- (b) leaving a SETUP is still the old discard: no rows, no rating -------------------
    {
      const [A, B] = PAIRS.setup;
      const blue = fakePeer();
      const red = fakePeer();
      gate.join(A, blue);
      gate.join(B, red);
      const inv = gate.handle(A, { op: "invite", user: B, era: "1942", side: "blue" });
      if (!inv || inv.error) fail("(b) the invite failed: " + JSON.stringify(inv));
      const invite = red.box.filter((m) => m && m.op === "invite").pop();
      if (!invite) fail("(b) the second seat never received the invite frame");
      gate.handle(B, { op: "answer", id: invite.invite.id, accept: true });
      const id = blue.box.filter((m) => m && m.op === "room" && m.room).pop().room.id;
      const out = gate.handle(B, { op: "leave" });
      if (!out || out.error) fail("(b) the setup leave was refused: " + JSON.stringify(out));
      if (out.forfeit === true) fail("(b) leaving a round-0 setup was scored as an abandonment");
      if (rowsFor(id).length) fail("(b) a setup leave wrote match_results rows");
      if (ledgerFor(id).length) fail("(b) a setup leave wrote a ledger row");
      if (gate.debugRoom(id)) fail("(b) a setup leave did not throw the room away");
      if (rating(A) || rating(B)) fail("(b) a setup leave created a rating row");
    }

    // ---- (c)/(d)/(e)/(g) the disconnect window: armed, cleared by a rejoin, scored on expiry --
    {
      const [A, B] = PAIRS.window;
      const room = pairRoom("(c)", [A, B]);
      const beforeRows = rowsFor(room.id).length;
      const t = Date.now();
      room.red.onclose();
      const held = stored(room.id);
      if (!held || !held.grace || !Number.isFinite(Number(held.grace.red))) {
        fail("(c) the dropped seat left no grace window in the store: " + JSON.stringify(held && held.grace));
      }
      const deadline = Number(held.grace.red);
      if (Math.abs(deadline - (t + cfgGrace)) > 3000) {
        fail("(i) the window is not the configured " + cfgGrace + " ms from the drop: " + (deadline - t) + " ms");
      }
      if (rowsFor(room.id).length !== beforeRows) fail("(c) a drop wrote a match_results row before the window was up");
      if (ledgerFor(room.id).length) fail("(c) a drop rated the war before the window was up");
      if (rating(B)) fail("(c) a drop created a rating row before the window was up");
      // The dropped seat's window survives a restart with its ORIGINAL deadline (rooms.mjs).
      const fromDisk = stored(room.id);
      if (Math.round(Number(fromDisk.grace.red)) !== deadline) fail("(c) the stored window did not survive a reload");

      // Inside the window nothing happens - the seat may still come back.
      const early = gate.sweepGraces(deadline - 1);
      if (early.find((row) => row.roomId === room.id)) fail("(c) the sweep ended the war inside its window: " + JSON.stringify(early));
      if (gate.debugRoom(room.id).over) fail("(c) the war ended inside the window");

      // A rejoin inside the window closes it and the war carries on.
      const red2 = fakePeer();
      gate.join(B, red2);
      const reopened = stored(room.id);
      if (reopened && reopened.grace && Number.isFinite(Number(reopened.grace.red))) {
        fail("(d) the rejoin left the window armed: " + JSON.stringify(reopened.grace));
      }
      const afterRejoin = gate.sweepGraces(deadline + 1000);
      if (afterRejoin.find((row) => row.roomId === room.id)) fail("(d) the sweep ended a war whose seat came back: " + JSON.stringify(afterRejoin));
      if (gate.debugRoom(room.id).over) fail("(d) the war is over after a rejoin inside the window");

      // Drop again and let the window run out: the dropped side forfeits, rated as a disconnect.
      red2.onclose();
      const again = stored(room.id);
      const deadline2 = Number(again && again.grace && again.grace.red);
      if (!Number.isFinite(deadline2)) fail("(e) the second drop left no window");
      const ended = gate.sweepGraces(deadline2);
      if (!ended.find((row) => row.roomId === room.id)) fail("(e) the sweep did not end the war at its deadline: " + JSON.stringify(ended));
      const rows = rowsFor(room.id);
      if (rows.length !== 2) fail("(e) the disconnect end wrote " + rows.length + " rows, not 2");
      const bRow = rows.find((r) => r.user_key === B);
      if (!bRow || bRow.outcome !== "loss" || bRow.end_reason !== "disconnect") {
        fail("(e) the dropped seat's row is not a loss 'disconnect': " + JSON.stringify(bRow));
      }
      const ledger = ledgerFor(room.id);
      if (ledger.length !== 1 || ledger[0].end_reason !== "disconnect" || ledger[0].winner !== "blue") {
        fail("(e) the ledger does not carry the disconnect: " + JSON.stringify(ledger));
      }
      const a = rating(A);
      const b = rating(B);
      if (!a || !b || a.rating !== 1216 || b.rating !== 1184) {
        fail("(e) ratings after the disconnect are not 1216/1184: " + JSON.stringify([a, b]));
      }
      // (g) the sweep is idempotent: a later pass finds no window and moves nothing.
      const later = gate.sweepGraces(deadline2 + 600000);
      if (later.find((row) => row.roomId === room.id)) fail("(g) a later sweep ended the same war again: " + JSON.stringify(later));
      if (ledgerFor(room.id).length !== 1) fail("(g) a later sweep wrote a second ledger row");
      if (rating(A).rating !== 1216) fail("(g) a later sweep moved the winner's rating again: " + JSON.stringify(rating(A)));
      if (stored(room.id).grace && Object.keys(stored(room.id).grace).length) fail("(g) a finished war left a window in the store");
    }

    // ---- (f) both seats gone inside their windows is a no-contest: no winner, no rows --------
    {
      const [A, B] = PAIRS.both;
      const beforeRows = db.prepare("SELECT COUNT(*) AS n FROM match_results").get().n;
      const beforeLedger = db.prepare("SELECT COUNT(*) AS n FROM rating_ledger").get().n;
      const beforeA = rating(A);
      const beforeB = rating(B);
      const room = pairRoom("(f)", [A, B]);
      room.blue.onclose();
      const one = stored(room.id);
      const deadlineA = Number(one && one.grace && one.grace.blue);
      room.red.onclose();
      const two = stored(room.id);
      const deadlineB = Number(two && two.grace && two.grace.red);
      if (!Number.isFinite(deadlineA) || !Number.isFinite(deadlineB)) {
        fail("(f) both drops did not arm two windows: " + JSON.stringify(two && two.grace));
      }
      // The earlier deadline alone does NOT decide the war: the later seat still owns its window.
      if (deadlineA !== deadlineB) {
        const partial = gate.sweepGraces(Math.min(deadlineA, deadlineB));
        if (partial.find((row) => row.roomId === room.id)) {
          fail("(f) the first window's expiry scored a winner while the other seat's window was open: " + JSON.stringify(partial));
        }
        if (gate.debugRoom(room.id).over) fail("(f) the war ended while one seat still owned its window");
      }
      const ended = gate.sweepGraces(Math.max(deadlineA, deadlineB));
      const mine = ended.find((row) => row.roomId === room.id);
      if (!mine || mine.status !== "no-contest") fail("(f) both gone did not end as a no-contest: " + JSON.stringify(ended));
      const after = gate.debugRoom(room.id);
      if (!after || !after.over) fail("(f) the no-contest room is not over");
      if (after.winner !== null) fail("(f) the no-contest invented a winner: " + JSON.stringify(after.winner));
      if (/wins\./.test(String(after.note || ""))) fail("(f) the no-contest note names a winner: " + JSON.stringify(after.note));
      if (rowsFor(room.id).length) fail("(f) the no-contest wrote match_results rows: " + JSON.stringify(rowsFor(room.id)));
      if (db.prepare("SELECT COUNT(*) AS n FROM match_results").get().n !== beforeRows) fail("(f) the no-contest wrote a match_results row");
      if (db.prepare("SELECT COUNT(*) AS n FROM rating_ledger").get().n !== beforeLedger) fail("(f) the no-contest wrote a ledger row");
      if (ledgerFor(room.id).length) fail("(f) the no-contest has a ledger row");
      const a = rating(A);
      const b = rating(B);
      if (JSON.stringify(a) !== JSON.stringify(beforeA) || JSON.stringify(b) !== JSON.stringify(beforeB)) {
        fail("(f) the no-contest moved a rating: " + JSON.stringify([beforeA, a, beforeB, b]));
      }
      // The end screen says "no contest", not a winner.
      const match = stored(room.id);
      const seen = resultOf(match && match.match);
      if (!seen || seen.winner !== null) fail("(f) resultOf invents a winner for the no-contest: " + JSON.stringify(seen));
      if (/wins\./.test(resultNote(match.match))) fail("(f) resultNote names a winner for the no-contest");
      // "Recorded" is the film: the war is closed with no winner, and the room's end is written down.
      const film = db.prepare("SELECT winner, final_digest FROM matches WHERE id = ?").get(room.id);
      if (!film || !film.final_digest) fail("(f) the no-contest was not recorded as a closed film");
      if (String(film.winner || "") !== "") fail("(f) the no-contest film names a winner: " + JSON.stringify(film.winner));
    }

    // ---- (h) a bot war's leave is still the old discard (step 4 owns bot_results) ------------
    {
      const alice = fakePeer();
      gate.join(solo, alice);
      const bot = gate.handle(solo, { op: "bot", era: "1942", side: "blue", level: 2 });
      if (!bot || bot.error) fail("(h) the bot game failed to start: " + JSON.stringify(bot));
      const roomFrame = alice.box.filter((m) => m && m.op === "room" && m.room).pop();
      if (!roomFrame) fail("(h) no room frame for the bot game");
      const id = roomFrame.room.id;
      gate.handle(solo, { op: "run" });
      const t0 = Date.now();
      gate.tickRooms(t0);
      gate.tickRooms(t0 + 60000);
      const out = gate.handle(solo, { op: "leave" });
      if (!out || out.error) fail("(h) the bot-war leave was refused: " + JSON.stringify(out));
      if (out.forfeit === true) fail("(h) a bot war was scored as a rated forfeit: " + JSON.stringify(out));
      if (rowsFor(id).length) fail("(h) a bot-war leave wrote match_results rows: " + JSON.stringify(rowsFor(id)));
      if (ledgerFor(id).length) fail("(h) a bot war wrote a ledger row");
      if (gate.debugRoom(id)) fail("(h) a bot-war leave did not throw the room away");
      if (rating(solo)) fail("(h) the bot war created a rating row: " + JSON.stringify(rating(solo)));
    }
    // ---- (k) New over a live two-human war forfeits it, then opens the new bot war ----------
    {
      const [A, B] = PAIRS.renew;
      const room = pairRoom("(k)", [A, B]);
      const out = gate.handle(A, { op: "newgame" });
      if (!out || out.error) fail("(k) New over a live two-human war was refused: " + JSON.stringify(out));
      const old = stored(room.id);
      if (!old || !old.match || old.match.over !== true) fail("(k) New did not end the war it walked out of");
      const rows = rowsFor(room.id);
      if (rows.length !== 2) fail("(k) New wrote " + rows.length + " rows for the abandoned war, not 2");
      const aRow = rows.find((r) => r.user_key === A);
      if (!aRow || aRow.outcome !== "loss" || aRow.end_reason !== "abandon") {
        fail("(k) the caller's row is not a loss 'abandon': " + JSON.stringify(aRow));
      }
      if (ledgerFor(room.id).length !== 1) fail("(k) New abandoned the war without one rating");
      // The caller is in a NEW room, against the computer - and its own seat was released.
      const fresh = room.blue.box.filter((m) => m && m.op === "room" && m.room).map((m) => m.room).pop();
      if (!fresh || String(fresh.id) === String(room.id)) fail("(k) New opened no new room: " + JSON.stringify(fresh && fresh.id));
      if (!(fresh.blue && fresh.blue.kind === "human" && fresh.red && fresh.red.kind === "bot")) {
        fail("(k) the new room is not a bot war for the caller: " + JSON.stringify([fresh.blue, fresh.red]));
      }
      if (fresh.over || Number(fresh.round) !== 0) fail("(k) the new war did not open at round 0: " + JSON.stringify([fresh.round, fresh.over]));
      const over = room.red.box.filter((m) => m && m.op === "over").pop();
      if (!over || over.winner !== "red") fail("(k) the opponent got no red-win over frame for the abandoned war");
    }

    // ---- (j) the page asks, because the click is a rated loss now ---------------------------
    {
      const page = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
      if (!/function forfeitLive\(room\)/.test(page)) fail("(j) the page has no forfeit predicate");
      if (!page.includes("Leave this war? It counts as abandoned: your opponent wins it.")) {
        fail("(j) the room box's Leave asks nothing about the abandonment");
      }
      if (!page.includes("Leave this match? The war counts as abandoned: your opponent wins it.")) {
        fail("(j) the War panel's Leave still promises the war is not kept");
      }
      if (!page.includes("Quit this war? It counts as abandoned: your opponent wins it.")) {
        fail("(j) Quit still promises the war is not kept");
      }
      if (!page.includes("Start a new game? This war counts as abandoned: your opponent wins it.")) {
        fail("(j) New still lets a war be walked out of with no consequence");
      }
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}
