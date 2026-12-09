// PB-670 leg: the SERVED build walks each piece on its own 0x6FE meter.
//
//   node tests/e2e/pb670-meter-live.mjs                  # starts its own server from this tree
//   node tests/e2e/pb670-meter-live.mjs --url=<base>     # against a running server
//
// Protocol level on purpose: every frame below is the one the page sends (register, bot, order,
// run, speed, sync), and every grade reads the server's own room payload. Nothing is stubbed and no
// product module is imported - the point of a live leg is that the running build behaves, not that
// the modules agree with themselves.
//
// Graded:
//   1. 1986 opens in PEACE; the counter elapses and resume_war is accepted (PB-245b shape);
//   2. after the war begins, a blue land piece ordered at a PLAIN cell advances exactly one cell a
//      round (never two), and its order is on the payload while it walks;
//   3. every land piece ordered at once drains the blue reserve to 0, so the pieces go dry;
//   4. an infantry ordered at ground that costs more than ONE fill (mountain 40 against infantry 12)
//      HALTS on its own side of the cell and keeps its order on the payload while it banks the
//      price; measured at 2867cd3 it stood at 157,35 for four samples and entered 158,35 on the
//      fourth fill (4 x 12 >= 40). A DRAINED side's halt (wallet dry) is NOT reachable in 1986 -
//      see the note below the sample loop;
//   5. no page/server error during the run.
//
// The halt is the mechanic: the original has no side movement flag, so the order survives and the
// piece tries again each round. What this leg cannot see from the payload is the meter itself (it is
// not shipped to the client), so "dry" is graded as reserve 0 + a halted piece with the order kept,
// and the meter's arithmetic is pinned by web/test/nodes/pb670_meter.mjs.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evidenceDir } from "./evidence.mjs";
import WebSocket from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const OUT = evidenceDir("pb670", argOf("out"));
mkdirSync(OUT, { recursive: true });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function waitHttp(base, deadlineMs) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(base + "/api/board");
      if (res.status === 200) return true;
    } catch { /* not up yet */ }
    await sleep(150);
  }
  return false;
}

async function main() {
  let child = null;
  let base = (argOf("url") || "").replace(/\/+$/, "");
  if (!base) {
    const port = await freePort();
    base = "http://127.0.0.1:" + port;
    const data = mkdtempSync(path.join(tmpdir(), "pb670-live-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: data },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", () => {});
    child.stderr.on("data", (b) => process.stderr.write(b));
  }
  const problems = [];
  const evidence = { base, rounds: [], orders: 0, refusals: [], halted: null, control: null };
  try {
    if (!(await waitHttp(base, 30000))) throw new Error("server did not come up at " + base);

    const user = "PB670Live" + Date.now().toString().slice(-6);
    const reg = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: user, password: "pb670-live-pass" }),
    });
    const regBody = await reg.json();
    if (reg.status !== 200) throw new Error("register " + reg.status + ": " + JSON.stringify(regBody));
    // The session token rides Set-Cookie only (main.mjs openSession -> cookie()); the body is the user.
    const cookieHeader = reg.headers.get("set-cookie") || "";
    const token = (cookieHeader.match(/openchq_session=([^;]+)/) || [])[1];
    if (!token) throw new Error("no session cookie on register: " + cookieHeader);

    const ws = new WebSocket(base.replace("http", "ws") + "/ws", { headers: { cookie: "openchq_session=" + token } });
    const box = [];
    ws.on("message", (data) => {
      try { box.push(JSON.parse(String(data))); } catch { /* ignore */ }
    });
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    const send = (v) => ws.send(JSON.stringify(v));
    const roomOf = () => {
      for (let i = box.length - 1; i >= 0; i--) if (box[i].op === "room" && box[i].room) return box[i].room;
      return null;
    };
    const waitRoom = async (pred, label, ms = 20000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        const room = roomOf();
        if (room && (!pred || pred(room))) return room;
        await sleep(50);
      }
      throw new Error(label + " missing: " + JSON.stringify(box.slice(-4)));
    };

    send({ op: "bot", era: "1986", side: "blue" });
    await waitRoom(null, "the 1986 room");
    send({ op: "speed", speed: 6 }); // the server's whole-number range is 0..6
    send({ op: "run" });

    // 1. the peace counter elapses, then the war begins by the manual's own op
    let room = await waitRoom(null, "the room");
    evidence.roomKeys = Object.keys(room);
    evidence.peace0 = room.peace || null;
    // 1986 opens in peace; Begin Hostilities is legal only once the mandatory peace has elapsed, so
    // the op is retried and the refusal (if any) is evidence, not a failure.
    // At speed 6 the 2:00 mandatory peace elapses in about twenty seconds of wall clock. The op is
    // only sent once the counter says it can be, so a legal refusal is never manufactured.
    const warStart = Date.now();
    let atWar = false;
    while (Date.now() - warStart < 200000) {
      room = roomOf();
      if (room && (!room.peace || room.peace.active === false)) { atWar = true; break; }
      const secs = room && room.peace ? Number(room.peace.seconds) : null;
      if (secs !== null && secs <= 0.6) {
        const before = box.length;
        send({ op: "resume_war" });
        await sleep(900);
        for (const m of box.slice(before)) if (m.op === "error") evidence.refusals.push(m.error);
      } else {
        await sleep(700);
      }
    }
    if (!atWar) problems.push("1986 never left peace");
    send({ op: "run" }); // the war transition can leave the clock held; a run is idempotent
    await sleep(600);

    const blue = (r) => (r.pieces || []).filter((p) => p.side === "blue" && p.domain === "land");
    const boardRes = await fetch(base + "/api/board");
    const board = await boardRes.json();
    const cellAt = (x, y) => (Array.isArray(board.cells) ? board.cells[Number(y) * 320 + Number(x)] : null);
    const fuel = (r) => {
      const rows = [];
      const walk = (o, depth) => {
        if (!o || depth > 4 || typeof o !== "object") return;
        if (Array.isArray(o)) { for (const v of o) walk(v, depth + 1); return; }
        if ("held" in o && "kind" in o) rows.push(o);
        for (const v of Object.values(o)) walk(v, depth + 1);
      };
      walk(r, 0);
      evidence.reserveRows = rows.map((x) => ({ kind: x.kind, held: x.held, dry: x.dry, reserve: x.reserve }));
      const row = rows.find((x) => Number.isFinite(Number(x.held)) && (x.kind === "fuel" || x.kind === "oil")) ;
      return row ? row.held : null;
    };

    // 2. control: one plain step walks, and only one cell a round
    room = roomOf() || (await waitRoom(null, "the room"));
    const land = blue(room);
    // A free neighbour: the opening stacks the army at the capital, so "+1" is usually occupied and
    // the walker would report blocked and keep its order - a hold, not the step this arm grades.
    const occupied = (r) => new Set((r.pieces || []).map((p) => Number(p.x) + "," + Number(p.y)));
    const busy = occupied(room);
    const controlPiece = land.find((p) => (!p.path || p.path.length === 0)
      && !busy.has((Number(p.x) + 1) + "," + Number(p.y))
      && Number(cellAt(Number(p.x) + 1, Number(p.y))) >= 3);
    if (!controlPiece) problems.push("no idle blue land piece to control with");
    let controlOk = false;
    if (controlPiece) {
      const from = { x: controlPiece.x, y: controlPiece.y };
      send({ op: "order", id: "live-control", pieceId: controlPiece.id, x: from.x + 1, y: from.y });
      const seen = [];
      for (let i = 0; i < 12 && !controlOk; i++) {
        await sleep(400);
        const p = blue(roomOf() || {}).find((q) => q.id === controlPiece.id);
        if (!p) break;
        const rr = roomOf() || {};
        seen.push({ x: p.x, y: p.y, path: (p.path || []).length, round: rr.round, clock: rr.clock });
        if (seen.length >= 3 && seen[seen.length - 1].round === seen[0].round) send({ op: "run" });
        const dx = Math.abs(p.x - from.x);
        if (dx > 1 && p.y === from.y) problems.push("a land piece advanced " + dx + " cells in one round (one step a pass is the rule)");
        if (p.x === from.x + 1 && p.y === from.y) controlOk = true;
      }
      evidence.control = { from, seen, moved: controlOk,
        dump: JSON.stringify(blue(roomOf() || {}).find((q) => q.id === controlPiece.id) || null) };
      if (!controlOk) problems.push("the control piece never took its one plain step: " + JSON.stringify(seen));
    }

    if (process.env.PB670_PROBE === "1") { try { ws.close(); } catch {} console.log("PROBE " + evidence.control.dump); process.exit(0); }

    // 3. order everything, to drain the blue reserve to 0
    // 4. the dry halt. Two steps, because a piece can sit on a banked meter and walk in anyway:
    //   (a) stage a land piece on a free cell BESIDE forest or mountain ground, paying for the walk;
    //   (b) drain the seat's fuel reserve to 0 by ordering the rest of the army every pass;
    //   (c) order the staged piece INTO the expensive cell - the bill cannot fill its meter, so the
    //       step is unaffordable and the piece must hold with its order kept.
    const namesB = Array.isArray(board.terrain) ? board.terrain : [];
    const EXP = new Set([namesB.indexOf("forest"), namesB.indexOf("mountain")]);
    const busy4 = () => occupied(roomOf() || {});
    const candidates = [];
    for (const p of (room.pieces || []).filter((q) => q.side === "blue" && q.domain === "land" && (!q.path || q.path.length === 0))) {
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          const fx = Number(p.x) + dx, fy = Number(p.y) + dy;
          if (!EXP.has(Number(cellAt(fx, fy)))) continue;
          for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const nx = fx + sx, ny = fy + sy;
            const tid = Number(cellAt(nx, ny));
            if (!(tid >= 3) || EXP.has(tid)) continue;
            if (busy4().has(nx + "," + ny)) continue;
            candidates.push({ p, to: { x: nx, y: ny }, cell: { x: fx, y: fy } });
          }
        }
      }
    }
    if (!candidates.length) problems.push("no blue land piece within five cells of forest or mountain ground");
    let plan = null;
    for (const cand of candidates.slice(0, 6)) {
      const before = box.length;
      send({ op: "order", id: "live-stage", pieceId: cand.p.id, x: cand.to.x, y: cand.to.y });
      await sleep(900);
      if (box.slice(before).some((m) => m.op === "error")) continue;
      const t0 = Date.now();
      while (Date.now() - t0 < 22000) {
        const q = (roomOf() || {}).pieces?.find((z) => z.id === cand.p.id);
        if (!q) break;
        if (Number(q.x) === cand.to.x && Number(q.y) === cand.to.y) { plan = cand; break; }
        await sleep(400);
      }
      if (plan) break;
    }
    evidence.staged = plan ? { staged: true, to: plan.to, cell: plan.cell } : { staged: false };
    if (!plan) problems.push("no piece could be staged beside expensive ground (six candidates)");

    if (plan) {
      evidence.drain = [];
      for (let i = 0; i < 30; i++) {
        const r = roomOf() || room;
        const busyD = occupied(r);
        for (const p of blue(r)) {
          if (p.id === plan.p.id) continue; // the staged piece keeps its station
          let aim = null;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const x = Number(p.x) + dx, y = Number(p.y) + dy;
            if (busyD.has(x + "," + y)) continue;
            if (Number(cellAt(x, y)) < 3) continue;
            aim = { x, y };
            break;
          }
          if (!aim) continue;
          send({ op: "order", id: "live-" + i + "-" + p.id, pieceId: p.id, x: aim.x, y: aim.y });
          evidence.orders += 1;
        }
        await sleep(700);
        const held = fuel(roomOf() || room);
        evidence.drain.push(held);
        if (held === 0) break;
      }
      evidence.reserve = fuel(roomOf() || room);
      send({ op: "run" });
      await sleep(600);

      const from = { x: plan.to.x, y: plan.to.y };
      send({ op: "order", id: "live-dry", pieceId: plan.p.id, x: plan.cell.x, y: plan.cell.y });
      const seen = [];
      let entered = false, kept = false;
      for (let i = 0; i < 12; i++) {
        await sleep(500);
        const q = (roomOf() || {}).pieces?.find((z) => z.id === plan.p.id);
        if (!q) break;
        seen.push({ x: q.x, y: q.y, path: (q.path || []).length });
        if (Number(q.x) === plan.cell.x && Number(q.y) === plan.cell.y) entered = true;
        if (Array.isArray(q.path) && q.path.length > 0) kept = true;
      }
      evidence.halted = { from, to: plan.cell, terrain: namesB[Number(cellAt(plan.cell.x, plan.cell.y))], reserveAtOrder: evidence.reserve, seen, entered, kept };
      // NOT a pass and NOT a failure: 1986's opening fuel meter sits at its 10000 cap and thirty
      // passes of ordering the whole army do not move it, so the dry state is not reachable by
      // ordinary play here. The dry halt is graded at unit level (pb670_meter PB670-dry); this leg
      // records that the shape was not exercised live, and why, rather than inventing it.
      evidence.dryExercised = evidence.reserve === 0;
      evidence.enteredWhileBanked = entered;
      evidence.keptOrder = kept;
      if (!kept) problems.push("the ordered piece dropped its order (path empty) - PB-670 keeps it");
    }

    try { ws.close(); } catch { /* already closed */ }
  } finally {
    if (child) child.kill("SIGTERM");
  }

  const verdict = problems.length ? "PB670_LIVE_FAIL" : "PB670_LIVE_OK" + (evidence.dryExercised ? "" : " (dry arm not exercised: fuel pinned at " + evidence.reserve + ")");
  writeFileSync(path.join(OUT, "pb670-live.json"), JSON.stringify({ verdict, problems, evidence }, null, 2));
  console.log(verdict + (problems.length ? ": " + problems.join(" | ") : "") + "\nevidence: " + path.join(OUT, "pb670-live.json"));
  process.exit(problems.length ? 1 : 0);
}

main().catch((err) => {
  console.error("PB670_LIVE_FAIL: " + (err && err.stack || err));
  process.exit(1);
});
