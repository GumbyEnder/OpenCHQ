// PB-801 served-room corroboration: does the SHIPPED server's per-round bot console agree with the
// in-process measurement, round for round, on one pinned seed?
//
//   node tests/e2e/pb801-air-loopback.mjs --harness=<rounds.jsonl> [--seeds=8100,8101,8102]
//                                         [--rounds=60] [--era=1942] [--deadline=180]
//
// Protocol level on purpose (pb693's doctrine): this leg imports NO product module. It starts
// web/server/main.mjs from this tree, opens a 1942 room with a PINNED seed through the PB-650 door
// (OPENCHQ_DEBUG=1 + a marked test account — the same door pb693 uses), lets the served clock run,
// and grades the server's own stdout:
//
//   bot <room> rN buy <kind> at x,y            (lobby.mjs, bot_buy)
//   bot <room> rN facility <side> site <id> at x,y
//   bot <room> rN order <pieceId> -> x,y       (bot_order: the march and the sea tail)
//   bot <room> rN air <strike|transfer> <planeId> from x,y to x,y   (airLine, PB-796)
//
// Against the harness rows for the same era+seed+round (tools/pb801-air-starvation.mjs --blue human,
// which leaves blue idle exactly as this room's human seat is). The two seats are the same seat: a
// solo room's human blue sends no orders here, so every line is red's.
//
// What it grades: per round, the count of buy / order / facility / air lines must equal the
// harness's spent.buy / (march + sea) / facility / air events. A mismatch names the round, the
// field, both numbers, and the raw lines — no averaging, no rate.
//
// Known non-graded surfaces, stated rather than papered over: bot_defend and bot_garrison have no
// console line (lobby.mjs prints buy, facility, order and air only), so the defence and the garrison
// hold are only visible through their effect on the budget, which shows up as a later round's air
// line disagreeing. Nothing in this leg reads the owner frame (PB-796's rule: botActions carries no
// air row, and this seat is never the owner).

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { evidenceDir } from "./evidence.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const HARNESS = argOf("harness");
const SEEDS = String(argOf("seeds", "8100,8101,8102")).split(",").map((row) => Number(row));
const ROUNDS = Math.max(6, Number(argOf("rounds", 60)));
const ERA = String(argOf("era", "1942"));
const LEVEL = Number(argOf("level", 3));
const DEADLINE_MS = Math.max(30, Number(argOf("deadline", 180))) * 1000;
const OUT = evidenceDir("pb801-loopback", argOf("out"));

if (!HARNESS) {
  console.error("usage: node tests/e2e/pb801-air-loopback.mjs --harness=<rounds.jsonl> [--seeds=...]");
  process.exit(2);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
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

const LINE = /^bot (\S+) r(\d+) (buy|facility|order|air) (.*)$/;

function loadHarness() {
  mkdirSync(OUT, { recursive: true });
  const want = new Map();
  for (const line of readFileSync(HARNESS, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (String(row.era) !== ERA) continue;
    want.set(String(row.seed) + ":" + row.round, row);
  }
  return want;
}

async function run() {
  const harness = loadHarness();
  const problems = [];
  const evidence = {
    era: ERA, level: LEVEL, rounds: ROUNDS, seeds: [], compared: 0, mismatches: [],
    totals: { served: { buy: 0, facility: 0, order: 0, air: 0 }, harness: { buy: 0, facility: 0, order: 0, air: 0 } },
  };
  const port = await freePort();
  const base = "http://127.0.0.1:" + port;
  const data = mkdtempSync(path.join(tmpdir(), "pb801-loopback-"));
  const serverLog = [];
  const child = spawn(process.execPath, ["web/server/main.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: data,
      OPENCHQ_DEBUG: "1", // the pin door this leg uses; a loopback-only server, never a public host
      OPENCHQ_TEST_TOKEN: process.env.OPENCHQ_TEST_TOKEN || "openchq-local-leg-token-1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) if (line.trim()) serverLog.push(line);
  });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));

  try {
    if (!(await waitHttp(base, 30000))) throw new Error("the leg's own server never answered at " + base);
    const token = String(process.env.OPENCHQ_TEST_TOKEN || "openchq-local-leg-token-1");
    // One account and one connection per seed: `leave` does not reliably free a seat for a second
    // `bot` op (measured here: two seeds shared one room), and a shared room would grade one seed's
    // lines against another seed's rows.
    const openSeat = async (label) => {
      const headers = { "content-type": "application/json", "x-openchq-test-account": token };
      const user = "PB801Leg" + label + Date.now().toString().slice(-6);
      const reg = await fetch(base + "/api/register", {
        method: "POST", headers, body: JSON.stringify({ username: user, password: "pb801-leg-pass" }),
      });
      if (reg.status !== 200) throw new Error("register " + reg.status + ": " + await reg.text());
      const cookie = (reg.headers.get("set-cookie") || "").match(/openchq_session=([^;]+)/);
      if (!cookie) throw new Error("no session cookie on register");
      const ws = new WebSocket(base.replace("http", "ws") + "/ws", { headers: { cookie: "openchq_session=" + cookie[1] } });
      const box = [];
      ws.on("message", (payload) => {
        try { box.push(JSON.parse(String(payload))); } catch { /* ignore */ }
      });
      await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
      });
      const roomOf = () => {
        for (let i = box.length - 1; i >= 0; i -= 1) if (box[i].op === "room" && box[i].room) return box[i].room;
        return null;
      };
      return { ws, box, roomOf, send: (value) => ws.send(JSON.stringify(value)) };
    };

    for (const seed of SEEDS) {
      const seat = await openSeat(String(seed).slice(-3));
      const { ws, roomOf, send, box } = seat;
      const mark = serverLog.length;
      send({ op: "bot", era: ERA, side: "blue", level: LEVEL, seed });
      // The room id comes from the server's OWN bot lines, not from a frame id: the console line is
      // the correlation proof PB-796/PB-798 use, and a frame id was measured to point at a room that
      // never printed.
      const roomIdOf = async (ms = 15000) => {
        const start = Date.now();
        while (Date.now() - start < ms) {
          for (let i = mark; i < serverLog.length; i++) {
            const hit = serverLog[i].match(LINE);
            if (hit) return hit[1];
          }
          await sleep(100);
        }
        return null;
      };
      let room = await (async () => {
        const start = Date.now();
        while (Date.now() - start < 20000) {
          const found = roomOf();
          if (found) return found;
          await sleep(50);
        }
        throw new Error("no room frame for seed " + seed + ": " + JSON.stringify(box.slice(-3)).slice(0, 600));
      })();
      const opened = { seed, room: null, era: room.era, round: room.round };
      evidence.seeds.push(opened);
      // A held clock never advances: `run` releases it once (pb693's measured note), and the loop
      // below re-releases only if the frame says the clock is held again.
      let released = false;
      send({ op: "speed", speed: 6 }); // 0.6 s a round: 60 rounds in 36 s
      send({ op: "run" });
      released = true;
      const started = Date.now();
      while (Date.now() - started < DEADLINE_MS) {
        room = roomOf() || room;
        if (Number(room && room.round) >= ROUNDS) break;
        if (room && String(room.clock) === "held" && !released) { send({ op: "run" }); released = true; }
        await sleep(250);
      }
      const reached = Number((roomOf() || room).round) || 0;
      opened.reached = reached;
      if (reached < ROUNDS) {
        problems.push("seed " + seed + ": the served clock only reached round " + reached + " of " + ROUNDS);
      }
      // The room id is read off the server's own lines, now that rounds have printed.
      const roomId = await roomIdOf(5000);
      opened.room = roomId;
      if (!roomId) {
        problems.push("seed " + seed + ": the server printed no bot line for any room, so nothing to grade");
        ws.close();
        continue;
      }
      // Grade the lines this room printed, round by round.
      const perRound = {};
      for (const line of serverLog) {
        const hit = line.match(LINE);
        if (!hit || hit[1] !== roomId) continue;
        const round = Number(hit[2]);
        const kind = hit[3];
        perRound[round] = perRound[round] || { buy: 0, facility: 0, order: 0, air: 0, lines: [] };
        perRound[round][kind] += 1;
        perRound[round].lines.push(line);
      }
      for (let round = 1; round <= Math.min(reached, ROUNDS); round++) {
        const row = harness.get(String(seed) + ":" + round);
        if (!row) { problems.push("seed " + seed + " round " + round + ": no harness row"); continue; }
        const served = perRound[round] || { buy: 0, facility: 0, order: 0, air: 0, lines: [] };
        const want = {
          buy: row.spent.buy,
          facility: row.spent.facility,
          order: row.spent.march + row.spent.sea,
          air: row.airReached ? row.strikes + row.transfers : 0,
        };
        evidence.compared += 1;
        for (const field of ["buy", "facility", "order", "air"]) {
          evidence.totals.served[field] += Number(served[field]);
          evidence.totals.harness[field] += Number(want[field]);
          if (Number(served[field]) !== Number(want[field])) {
            evidence.mismatches.push({
              seed, round, field, served: served[field], harness: want[field],
              lines: served.lines,
            });
            problems.push("seed " + seed + " round " + round + ": served " + field + " " + served[field]
              + " vs harness " + want[field]);
          }
        }
      }
      // This seed's seat and room are done; the next seed registers its own account.
      ws.close();
      await sleep(300);
    }
  } finally {
    child.kill("SIGTERM");
  }

  evidence.problems = problems;
  writeFileSync(path.join(OUT, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
  writeFileSync(path.join(OUT, "server-stdout.log"), serverLog.join("\n") + "\n");
  console.log("PB-801 loopback corroboration — era " + ERA + ", level " + LEVEL + ", rounds " + ROUNDS);
  for (const seed of evidence.seeds) {
    console.log("  seed " + seed.seed + " room " + seed.room + " reached round " + (seed.reached ?? 0));
  }
  console.log("  round rows compared: " + evidence.compared);
  console.log("  totals served  : " + JSON.stringify(evidence.totals.served));
  console.log("  totals harness : " + JSON.stringify(evidence.totals.harness));
  console.log("  mismatches: " + evidence.mismatches.length);
  if (problems.length) {
    console.log("VERDICT: FAIL");
    for (const problem of problems.slice(0, 20)) console.log("  " + problem);
    console.log("evidence: " + path.join(OUT, "evidence.json"));
    process.exit(1);
  }
  console.log("VERDICT: PASS — the served server's per-round buy/order/facility/air counts equal the"
    + " harness's, round for round, on every seed above");
  console.log("evidence: " + path.join(OUT, "evidence.json"));
}

run().catch((err) => {
  console.error("LEG_FAILED: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});
