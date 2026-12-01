// PB-435 AC3: the readiness wait in tests/e2e/live-with-token.sh, proven against a stubbed host.
//
// The defect: the BEFORE board read could land inside a Railway restart, and the log then carried
// "total=undefined" as if it were the old state (frodo, room 11623). The runner now polls until
// /api/version answers 200 with the expected sha (when given) AND /api/leaderboard answers a numeric
// total, for at most 120 s, and refuses the run with E_BUILD_NOT_READY otherwise.
//
// Three arms, each a real invocation of the shell harness against a stub on 127.0.0.1:
//   A 503 x3 then 200    -> waits through the restart, then runs the leg, board 0 -> 0
//   B 503 forever        -> exit 4, E_BUILD_NOT_READY, the leg never ran, no "undefined" anywhere
//   C 200 with another sha than --expect -> exit 4, E_BUILD_NOT_READY, the leg never ran
//
//   node tests/e2e/pb435-readiness.test.mjs
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const HARNESS = path.join(here, "live-with-token.sh");
const LEG = path.join(here, "pb435-arm-leg.mjs");
const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "fedcba9876543210fedcba9876543210fedcba98";

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

function stub({ downFor = 0, commit = SHA, total = 0 }) {
  const state = { versionRequests: 0, boardRequests: 0 };
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/api/version")) {
      state.versionRequests += 1;
      if (state.versionRequests <= downFor) {
        res.writeHead(503, { "content-type": "text/plain" });
        res.end("deploying");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ commit, short: commit.slice(0, 7), source: "stub" }));
      return;
    }
    if (req.url.startsWith("/api/leaderboard")) {
      state.boardRequests += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ total, rows: [] }));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("no");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    resolve({ server, url: "http://127.0.0.1:" + server.address().port, state });
  }));
}

function runHarness(url, extra) {
  const args = [HARNESS, "--url=" + url, "--label=pb435-arm", ...extra, "--", process.execPath, LEG];
  return new Promise((resolve) => {
    const child = spawn("bash", args, { env: { ...process.env, OPENCHQ_TEST_TOKEN: "arm-token" } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (rc) => resolve({ rc, out }));
  });
}

const withStub = async (spec, fn) => {
  const s = await stub(spec);
  try { return await fn(s); } finally { await new Promise((r) => s.server.close(r)); }
};

// ---- Arm A: the restart window. Three 503s, then the build answers.
await withStub({ downFor: 3, commit: SHA, total: 0 }, async (s) => {
  const { rc, out } = await runHarness(s.url, ["--expect=" + SHA, "--wait=30"]);
  mark(rc === 0, "A: the run proceeds once the host is ready", "rc=" + rc);
  mark(/HARNESS live-with-token ready after \d+s tries=\d+: \/api\/version 0123456 commit=0123456789abcdef0123456789abcdef01234567 source=stub total=0/.test(out),
    "A: the HARNESS line names the sha it waited for and the total it read", (out.match(/HARNESS[^\n]*/) || ["none"])[0]);
  mark(s.state.versionRequests >= 4, "A: the poll really went through the 503s before it read", "version requests=" + s.state.versionRequests);
  mark(/total 0 -> 0/.test(out), "A: the board is measured 0 -> 0", (out.match(/BOARD[^\n]*/) || ["none"])[0]);
  mark(/ARM_LEG OK 2\/2/.test(out), "A: the leg ran and saw the host and the token", (out.match(/ARM_LEG[^\n]*/) || ["none"])[0]);
  mark(!/undefined/.test(out), "A: no " + "\"undefined\"" + " anywhere in the log", "");
});

// ---- Arm B: the host never comes back.
await withStub({ downFor: 1e9, commit: SHA, total: 0 }, async (s) => {
  const { rc, out } = await runHarness(s.url, ["--expect=" + SHA, "--wait=2"]);
  mark(rc === 4, "B: a host that never readies exits 4", "rc=" + rc);
  mark(/E_BUILD_NOT_READY/.test(out), "B: the named error is E_BUILD_NOT_READY", (out.match(/E_BUILD_NOT_READY[^\n]*/) || ["none"])[0].slice(0, 160));
  mark(!/ARM_LEG/.test(out), "B: the leg never started", /ARM_LEG/.test(out) ? "the leg ran" : "no ARM_LEG line");
  mark(!/undefined/.test(out), "B: no " + "\"undefined\"" + " logged as a reading", "");
});

// ---- Arm C: the host answers, but not with the sha we were promised.
await withStub({ downFor: 0, commit: SHA, total: 0 }, async (s) => {
  const { rc, out } = await runHarness(s.url, ["--expect=" + OTHER, "--wait=2"]);
  mark(rc === 4, "C: a served sha other than --expect exits 4", "rc=" + rc);
  mark(/E_BUILD_NOT_READY/.test(out) && /as commit fedcba9/.test(out), "C: the error names the sha it waited for",
    (out.match(/E_BUILD_NOT_READY[^\n]*/) || ["none"])[0].slice(0, 160));
  mark(!/ARM_LEG/.test(out), "C: the leg never started", /ARM_LEG/.test(out) ? "the leg ran" : "no ARM_LEG line");
});

const passed = rows.length - failed;
console.log("PB435_ARMS " + (failed ? "RED" : "OK") + " " + passed + "/" + rows.length);
process.exit(failed ? 1 : 0);
