// t034_stats - the per-match totals and the bot record (T-034 step 4, card §1/§3/§5).
// Owner: game.
//
// What breaks if this is removed:
//   - a capture is credited to the wrong seat, or a loss to the killer      -> (a) red;
//   - attrition (a loss with no attacker) credits somebody else             -> (a) red;
//   - a finished bot war writes no bot_results row, or the wrong result     -> (b), (c) red;
//   - a second finish duplicates a row or moves a total                     -> (d) red;
//   - a match with no frames writes zeros instead of no row                 -> (e) red;
//   - walking out of a live bot war writes no loss                          -> (f) red;
//   - a human-vs-human war writes a bot_results row, or only one seat's
//     totals                                                               -> (g) red.
//
// The same store rule as t034_absence: OPENCHQ_WEB_DATA points at a throwaway directory BEFORE the
// lobby is imported, so this node never reads or writes the operator's room store.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "t034_stats";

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
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-t034stats-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const lobbyMod = await import("../../server/lobby.mjs");
    const { createLobby, recordFinishedResult } = lobbyMod;
    const { db } = await import("../../server/db.mjs");
    const { framesOf, startFilm, appendFrame } = await import("../../server/history.mjs");
    const { tallyEvents, recordMatchStats, recordBotResult } = await import("../../server/stats.mjs");
    const gate = createLobby();

    const insertUser = db.prepare(
      "INSERT INTO users (id, username, username_key, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, 'x', 'x', '2026-12-01T00:00:00.000Z')"
    );
    // The suite's store is shared with every other node in the same run, so ids are allocated above
    // the highest row already there and handles carry a per-run tag: a fixed id 1 collided with an
    // account another node had registered (UNIQUE constraint failed: users.id).
    const ids = {};
    const tag = Math.random().toString(36).slice(2, 8);
    let nextId = Number(db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM users").get().n) + 1;
    function account(name) {
      const handle = name + "_" + tag;
      ids[handle] = nextId;
      insertUser.run(nextId, handle, handle);
      nextId += 1;
      return handle;
    }
    const solo = account("pb_t034s_solo");
    const A = account("pb_t034s_blue");
    const B = account("pb_t034s_red");

    const statsRow = (matchId, handle) =>
      db.prepare("SELECT side, cities_captured, units_lost, units_killed FROM match_stats WHERE match_id = ? AND user_id = ?")
        .get(matchId, ids[handle]) || null;
    const botRow = (matchId) => db.prepare("SELECT user_id, era, level, result, rounds FROM bot_results WHERE match_id = ?").get(matchId) || null;

    // ---- (a) the six numbers, from the vocabulary combat actually writes ---------------------
    {
      const totals = tallyEvents([
        { type: "capture", site: 1, side: "blue" },
        { type: "capture", site: 2, side: "blue" },
        { type: "destroyed", side: "red", pieceId: "x1", by: "b9" },      // blue killed red
        { type: "destroyed", side: "red", pieceId: "x2", by: "nuke" },    // blue nuked red
        { type: "destroyed", side: "blue", pieceId: "b9", by: "attrition" }, // nobody killed it
        { type: "shot", side: "blue", pieceId: "b9" },                     // not a tally event
      ]);
      if (totals.blue.cities !== 2) fail("(a) blue captured " + totals.blue.cities + ", not 2");
      if (totals.blue.lost !== 1) fail("(a) blue lost " + totals.blue.lost + ", not 1");
      if (totals.blue.killed !== 2) fail("(a) blue killed " + totals.blue.killed + ", not 2");
      if (totals.red.cities !== 0) fail("(a) red captured " + totals.red.cities + ", not 0");
      if (totals.red.lost !== 2) fail("(a) red lost " + totals.red.lost + ", not 2");
      if (totals.red.killed !== 0) fail("(a) attrition credited red a kill: " + totals.red.killed);
    }

    // ---- (b) a real bot war: resigning it is a bot_results loss ------------------------------
    {
      const peer = fakePeer();
      gate.join(solo, peer);
      const started = gate.handle(solo, { op: "bot", era: "1942", side: "blue", level: 2 });
      if (!started || started.error) fail("(b) the bot game failed to start: " + JSON.stringify(started));
      const roomFrame = peer.box.filter((m) => m && m.op === "room" && m.room).pop();
      const id = roomFrame.room.id;
      gate.handle(solo, { op: "run" });
      const t0 = Date.now();
      for (let i = 0; i < 12; i += 1) gate.tickRooms(t0 + i * 20000);
      const live = gate.debugRoom(id);
      if (!live || live.over) fail("(b) the bot war ended before it was resigned");
      const resigned = gate.handle(solo, { op: "resign" });
      if (!resigned || resigned.error) fail("(b) the resign was refused: " + JSON.stringify(resigned));
      const row = botRow(id);
      if (!row) fail("(b) a finished bot war wrote no bot_results row");
      if (row.result !== "loss") fail("(b) the human's result is " + row.result + ", not loss");
      if (Number(row.user_id) !== ids[solo]) fail("(b) the bot row is not the human's: " + JSON.stringify(row));
      if (Number(row.level) !== 2) fail("(b) the bot row's level is " + row.level + ", not 2");
      if (!(Number(row.rounds) >= 1)) fail("(b) the bot row's rounds are " + row.rounds);
      // The human's totals exist and agree with an INDEPENDENT recount of the same frames.
      const mine = statsRow(id, solo);
      if (!mine) fail("(b) the bot war wrote no match_stats row for the human");
      const recount = { cities: 0, lost: 0, killed: 0 };
      for (const { frame } of framesOf(id)) {
        for (const ev of frame.events || []) {
          if (ev.type === "capture" && ev.side === "blue") recount.cities += 1;
          else if (ev.type === "destroyed" && ev.side === "blue") recount.lost += 1;
          else if (ev.type === "destroyed" && ev.side !== "blue" && ev.by !== "attrition") recount.killed += 1;
        }
      }
      if (Number(mine.cities_captured) !== recount.cities || Number(mine.units_lost) !== recount.lost
        || Number(mine.units_killed) !== recount.killed) {
        fail("(b) the stored totals disagree with the frames: " + JSON.stringify([mine, recount]));
      }
      if (botRow(id).result === "win") fail("(b) a resigned bot war was recorded as a win");
      // The finished seat is still held (PB-199/PB-305), so the next arm leaves it first.
      gate.handle(solo, { op: "leave" });
    }

    // ---- (c) a won bot war, and the query the leaderboard will use --------------------------
    {
      const id = "stats_bot_win_1";
      const blueSeat = { kind: "human", username: solo };
      const redSeat = { kind: "bot" };
      const won = {
        id, era: "1942",
        seats: { blue: blueSeat, red: redSeat },
        match: { over: true, winner: "blue", era: "1942", round: 7, opponentLevel: 2 },
      };
      recordFinishedResult(won);
      const row = botRow(id);
      if (!row || row.result !== "win") fail("(c) a won bot war is not a win: " + JSON.stringify(row));
      if (Number(row.rounds) !== 7) fail("(c) the won bot war's rounds are " + row.rounds + ", not 7");
      // A second war at the same level ends slower; the fastest win is the MIN the table will show.
      recordBotResult({ ...won, id: "stats_bot_win_2", match: { ...won.match, round: 11 } });
      const fastest = db.prepare("SELECT MIN(rounds) AS best FROM bot_results WHERE user_id = ? AND level = ? AND result = 'win'").get(ids[solo], 2);
      if (Number(fastest.best) !== 7) fail("(c) the fastest win at level 2 is " + fastest.best + ", not 7");
    }

    // ---- (d) a second finish writes nothing twice -------------------------------------------
    {
      const id = "stats_twice_1";
      const room = {
        id, era: "1942",
        seats: { blue: { kind: "human", username: A }, red: { kind: "human", username: B } },
        match: { over: true, winner: "blue", era: "1942", round: 3, winReason: { kind: "capitals", round: 3 } },
      };
      startFilm(room);
      appendFrame(room, [
        { type: "capture", site: 10, side: "blue" },
        { type: "destroyed", side: "red", pieceId: "r1", by: "b1" },
      ]);
      recordFinishedResult(room);
      const first = statsRow(id, A);
      if (!first) fail("(d) the first finish wrote no totals");
      if (Number(first.cities_captured) !== 1 || Number(first.units_killed) !== 1) fail("(d) the first totals are wrong: " + JSON.stringify(first));
      recordFinishedResult(room);
      const rows = db.prepare("SELECT COUNT(*) AS n FROM match_stats WHERE match_id = ?").get(id).n;
      if (rows !== 2) fail("(d) a second finish wrote " + rows + " rows, not 2 (one per seat)");
      const again = statsRow(id, A);
      if (Number(again.cities_captured) !== 1) fail("(d) the second finish moved a total: " + JSON.stringify(again));
    }

    // ---- (e) no frames: no row, not a zero row ----------------------------------------------
    {
      const room = {
        id: "stats_filmless_1", era: "1942",
        seats: { blue: { kind: "human", username: A }, red: { kind: "human", username: B } },
        match: { over: true, winner: "red", era: "1942", round: 2 },
      };
      const done = recordMatchStats(room);
      if (done.rows !== 0) fail("(e) a filmless match wrote " + done.rows + " totals rows");
      if (!/no frames/.test(String(done.reason || ""))) fail("(e) the refusal does not say why: " + JSON.stringify(done));
      if (db.prepare("SELECT COUNT(*) AS n FROM match_stats WHERE match_id = ?").get("stats_filmless_1").n !== 0) {
        fail("(e) a filmless match left a zero row behind");
      }
    }

    // ---- (f) walking out of a LIVE bot war is a loss ----------------------------------------
    {
      const peer = fakePeer();
      gate.join(solo, peer);
      const started = gate.handle(solo, { op: "bot", era: "1942", side: "red", level: 1 });
      if (!started || started.error) fail("(f) the second bot game failed to start: " + JSON.stringify(started));
      const id = peer.box.filter((m) => m && m.op === "room" && m.room).pop().room.id;
      gate.handle(solo, { op: "run" });
      const t0 = Date.now();
      for (let i = 0; i < 6; i += 1) gate.tickRooms(t0 + i * 20000);
      const left = gate.handle(solo, { op: "leave" });
      if (!left || left.error) fail("(f) the bot-war leave was refused: " + JSON.stringify(left));
      const row = botRow(id);
      if (!row) fail("(f) walking out of a live bot war wrote no loss");
      if (row.result !== "loss") fail("(f) the abandoned bot war is " + row.result + ", not loss");
      if (db.prepare("SELECT COUNT(*) AS n FROM match_stats WHERE match_id = ?").get(id).n !== 0) {
        fail("(f) the abandoned bot war was given match_stats credit");
      }
      if (gate.debugRoom(id)) fail("(f) the bot room was not thrown away");
    }

    // ---- (g) a human-vs-human war: both seats' totals, and no bot row ------------------------
    {
      const a = fakePeer();
      const b = fakePeer();
      gate.join(A, a);
      gate.join(B, b);
      const inv = gate.handle(A, { op: "invite", user: B, era: "1942", side: "blue" });
      if (!inv || inv.error) fail("(g) the invite failed: " + JSON.stringify(inv));
      const invite = b.box.filter((m) => m && m.op === "invite").pop();
      gate.handle(B, { op: "answer", id: invite.invite.id, accept: true });
      const id = a.box.filter((m) => m && m.op === "room" && m.room).pop().room.id;
      gate.handle(A, { op: "run" });
      const t0 = Date.now();
      for (let i = 0; i < 8; i += 1) gate.tickRooms(t0 + i * 20000);
      gate.handle(B, { op: "resign" });
      const blueRow = statsRow(id, A);
      const redRow = statsRow(id, B);
      if (!blueRow || !redRow) fail("(g) the two-human war did not write both seats' totals: " + JSON.stringify([blueRow, redRow]));
      if (blueRow.side !== "blue" || redRow.side !== "red") fail("(g) the side columns are swapped: " + JSON.stringify([blueRow.side, redRow.side]));
      if (botRow(id)) fail("(g) a two-human war wrote a bot_results row");
      // The independent recount, again, on the blue seat.
      const recount = { cities: 0, lost: 0, killed: 0 };
      for (const { frame } of framesOf(id)) {
        for (const ev of frame.events || []) {
          if (ev.type === "capture" && ev.side === "blue") recount.cities += 1;
          else if (ev.type === "destroyed" && ev.side === "blue") recount.lost += 1;
          else if (ev.type === "destroyed" && ev.side !== "blue" && ev.by !== "attrition") recount.killed += 1;
        }
      }
      if (Number(blueRow.cities_captured) !== recount.cities || Number(blueRow.units_lost) !== recount.lost
        || Number(blueRow.units_killed) !== recount.killed) {
        fail("(g) blue's stored totals disagree with the frames: " + JSON.stringify([blueRow, recount]));
      }
      // The store keeps ids, never handles (card §6's privacy rule, at the row level).
      const columns = db.prepare("PRAGMA table_info(match_stats)").all().map((c) => c.name);
      if (columns.some((name) => /username|handle|email/i.test(name))) fail("(g) match_stats carries a handle column: " + columns.join(","));
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}
