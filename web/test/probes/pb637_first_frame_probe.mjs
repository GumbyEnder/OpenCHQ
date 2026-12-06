// PB-637 probe - the same three arms the suite node runs, against a server of this tree's own.
//
//   node web/test/probes/pb637_first_frame_probe.mjs
//
// It boots web/server/main.mjs on a loopback port with a throwaway data dir and the SAME suite
// config web/test/run.mjs writes (the mandatory peace window cleared), then builds the ctx shape
// run.mjs hands a node: { register(name), socket(token) }. One line per arm and one verdict line:
//
//   PASS <arm> :: <detail>       the arm held
//   FAIL <arm> :: <detail>       it did not; the mutant battery reads exactly this line
//   PB637_PROBE_OK               all three arms green, rc 0
//
// The tidy-up is deliberate: a mutated tree that reds an arm still has to leave no listener behind.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runArms } from "../nodes/_pb637_arms.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const dataDir = mkdtempSync(path.join(tmpdir(), "pb637-probe-"));
const port = 8300 + (process.pid % 200);
const base = "http://127.0.0.1:" + port;

const shipped = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
shipped.peace = { ...(shipped.peace || {}), mandatoryUnits: {} };
const suiteConfig = path.join(dataDir, "suite-game.json");
writeFileSync(suiteConfig, JSON.stringify(shipped, null, 2));

const child = spawn(process.execPath, ["web/server/main.mjs"], {
  cwd: root,
  env: {
    ...process.env,
    OPENCHQ_WEB_HOST: "127.0.0.1",
    OPENCHQ_WEB_PORT: String(port),
    OPENCHQ_WEB_DATA: dataDir,
    OPENCHQ_CONFIG: suiteConfig,
    OPENCHQ_WS_PING_MS: "300",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
child.stdout.on("data", (chunk) => { serverLog += chunk.toString(); });
child.stderr.on("data", (chunk) => { serverLog += chunk.toString(); });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function up() {
  for (let i = 0; i < 150; i += 1) {
    try {
      const res = await fetch(base + "/api/version");
      if (res.ok) return;
    } catch (err) { /* not listening yet */ }
    if (child.exitCode !== null) throw new Error("server exited before it listened:\n" + serverLog.slice(-1500));
    await sleep(100);
  }
  throw new Error("server did not start:\n" + serverLog.slice(-1500));
}

function openSocket(token) {
  const ws = new WebSocket(base.replace("http", "ws") + "/ws", { headers: { cookie: token } });
  const box = [];
  const breaker = (label, detail) => {
    const err = new Error(label + " " + detail);
    err.ctxFail = true;
    throw err;
  };
  ws.addEventListener("message", (event) => {
    try { box.push(JSON.parse(event.data)); } catch (err) { /* not JSON: not a frame */ }
  });
  return {
    ws,
    box,
    send: (value) => ws.send(JSON.stringify(value)),
    async wait(pred, label, from = 0) {
      const start = Date.now();
      while (Date.now() - start < 4000) {
        const hit = box.slice(from).find(pred);
        if (hit) return hit;
        await sleep(20);
      }
      return breaker(label + " missing:", JSON.stringify(box.slice(from).map((m) => m.op)));
    },
    close: () => { try { ws.close(); } catch (err) { /* already gone */ } },
  };
}

const ctx = {
  base,
  port,
  config: shipped,
  dataDir,
  fail(message) { return breaker("ctx", String(message)); },
  skip(message) { return breaker("skip", String(message)); },
  async register(name) {
    const user = (name || "Probe637") + Math.floor(Math.random() * 100000);
    const res = await fetch(base + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: user, password: "probe-637-pass" }),
    });
    if (!res.ok) breaker("register " + user + ":", "status " + res.status);
    return { token: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), user };
  },
  socket: openSocket,
};

async function main() {
  let failures = 0;
  const report = {
    async fail(arm, detail) {
      failures += 1;
      console.log("FAIL " + arm + " :: " + detail);
    },
    pass(arm, detail) {
      console.log("PASS " + arm + " :: " + detail);
    },
  };
  try {
    await up();
    await runArms(ctx, report);
  } catch (err) {
    failures += 1;
    const where = err && err.ctxFail ? "ctx" : "probe";
    console.log("FAIL (" + where + ") :: " + String((err && err.message) || err).split("\n")[0]);
    if (process.env.PB637_VERBOSE) console.log(serverLog.slice(-4000));
  } finally {
    child.kill("SIGKILL");
    try { rmSync(dataDir, { recursive: true, force: true }); } catch (err) { /* best effort */ }
  }
  if (failures) {
    console.log("PB637_PROBE_FAIL " + failures + " arm(s) red");
    return 1;
  }
  console.log("PB637_PROBE_OK");
  return 0;
}

process.exit(await main());
