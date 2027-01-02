import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { colorForTerrain, PALETTE, paintBoard, SCHEMATIC } from "../public/paint.mjs";
import { buyMessage, purseText, shopDisabled, shopLabel } from "../public/command.mjs";
import { priceOf } from "../server/rules.mjs";
import { LOCAL_TEST_TOKEN } from "./localtoken.mjs";
import { floorLine, floorRefusal, webOkAllowed } from "./loadfloor.mjs";

// The keep-alive close race, and why the harness fetch retries once. The suite server closes an
// idle keep-alive connection after Node's default 5s keepAliveTimeout; a pooled connection reused
// inside that close window answers UND_ERR_SOCKET "other side closed" - the request never reached
// the handler, so the retry is side-effect free and the dead connection is already out of the pool
// by the time fetch rejects. pb118's static fetches carry no retry of their own, so one race in
// that window reddens the node for a reason that has nothing to do with what the node grades
// (measured: the pin that shifts the schedule into the window reddens it every run; the same tree
// without that pin, and the base, are green). ECONNREFUSED is deliberately NOT retried: a refused
// connect can be a state a node asserts (the restart leg kills and rebinds), not a race.
const RAW_FETCH = globalThis.fetch;
globalThis.fetch = async function keepAliveRaceRetryFetch(input, init) {
  try {
    return await RAW_FETCH(input, init);
  } catch (err) {
    const cause = err && err.cause;
    const dropped = cause && (cause.code === "UND_ERR_SOCKET" || cause.code === "ECONNRESET");
    if (!dropped) throw err;
    const url = typeof input === "string" ? input : (input && input.url) || String(input);
    console.error("fetch retry: " + url + " after " + cause.code + " - keep-alive close race absorbed");
    await new Promise((resolve) => setTimeout(resolve, 75));
    return await RAW_FETCH(input, init);
  }
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// PB-417: lazy, because run-one-node.mjs imports this module for makeContext and must not leave a
// throwaway suite dir behind just to hand one node a config.
let suiteDataDir = null;
function dataDir() {
  if (!suiteDataDir) suiteDataDir = mkdtempSync(path.join(tmpdir(), "openchq-web-"));
  return suiteDataDir;
}
// PB-422: a node pin that grades the registration route has to read the account row the route wrote,
// and the server it talks to holds this dir. Published in the environment when the suite starts its
// server (a probe that starts its own server publishes its own), so the pin can open the store
// without importing this module and guessing at a second temp dir.
function publishSuiteDataDir() {
  if (process.env.OPENCHQ_SUITE_DATA) return;
  process.env.OPENCHQ_SUITE_DATA = dataDir();
}
let child = null;

// PB-635: a suite server that dies AFTER it started used to leave no cause on the record. Its
// stderr was kept in a local `log` string that was only ever printed when the server failed to
// START, so one interruption after test N became dozens of anonymous "fetch failed" lines - a
// transient instrument fault that reads as a gate red. Keep the tails, record the exit once, and
// collapse every dependent failure into the one line that names it.
let serverExit = null; // { code, signal, pid } for an exit nobody asked for
let serverStdoutTail = "";
let serverStderrTail = "";
let serverStoppedOnPurpose = false;
let serverFailureRecorded = false;
let currentTestNo = 0;
let currentTestLabel = "";
const STDERR_TAIL_BYTES = 8192;

function tailOf(text, chunk) {
  return (text + chunk.toString()).slice(-STDERR_TAIL_BYTES);
}

function childIsGone() {
  if (!child) return false;
  if (child.exitCode !== null || child.signalCode !== null) return true;
  // A SIGKILLed child stays a zombie until Node reaps it, and that reap can lag minutes behind a
  // CPU-starved event loop. Read the kernel's state so a fetch failure on a dead child is not
  // mistaken for a test fault just because the exit event has not been delivered yet.
  if (process.platform === "linux" && child.pid) {
    try {
      const stat = readFileSync("/proc/" + child.pid + "/stat", "utf8");
      const close = stat.lastIndexOf(")");
      if (close > 0 && stat.slice(close + 2, close + 3) === "Z") return true;
    } catch (err) {
      if (err.code === "ENOENT") return true;
    }
  }
  return false;
}

function looksLikeDeadServer(err) {
  return /fetch failed|ECONNREFUSED|ECONNRESET|socket hang up|other side closed|terminated/i.test(
    errorText(err)
  );
}

function writeServerExitRecord() {
  const file =
    process.env.OPENCHQ_SUITE_EXIT_LOG ||
    path.join(tmpdir(), "openchq-suite-server-exit-" + process.pid + ".log");
  const code = serverExit && serverExit.code !== null && serverExit.code !== undefined ? serverExit.code : "null";
  const signal = (serverExit && serverExit.signal) || "none";
  writeFileSync(
    file,
    [
      "# PB-635: the suite server exited after it had started.",
      "recorded: " + new Date().toISOString(),
      "exit_code: " + code,
      "signal: " + signal,
      "pid: " + (serverExit && serverExit.pid ? serverExit.pid : "unknown"),
      "detected_at_test: " + currentTestNo + (currentTestLabel ? " (" + currentTestLabel + ")" : ""),
      "stdout_tail_bytes: " + Buffer.byteLength(serverStdoutTail),
      "stderr_tail_bytes: " + Buffer.byteLength(serverStderrTail),
      "--- stdout tail (last " + STDERR_TAIL_BYTES + " bytes) ---",
      serverStdoutTail,
      "--- stderr tail (last " + STDERR_TAIL_BYTES + " bytes) ---",
      serverStderrTail,
      "",
    ].join("\n")
  );
  return file;
}

// One named failure for a dead server, once. Every later dependent failure is this line's
// consequence, not a second finding.
async function noteServerExitIfAny(firstError) {
  if (serverFailureRecorded) return true;
  if (!serverExit) {
    const suspicious = firstError ? looksLikeDeadServer(firstError) : false;
    if (!childIsGone() && !suspicious) return false;
    // child.exitCode flips on the exit event; give the listener a beat so the signal and the
    // tail are complete. A fetch failure against a dead child waits here; an ordinary test error
    // that merely mentions a fetch does not, unless the child is actually gone.
    const deadline = Date.now() + 5000;
    while (!serverExit && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!serverExit && !childIsGone()) return false;
  }
  if (!serverExit) serverExit = { code: child.exitCode, signal: child.signalCode, pid: child.pid };
  let file = "";
  try {
    file = writeServerExitRecord();
  } catch (err) {
    file = "";
  }
  serverFailureRecorded = true;
  const where = currentTestNo > 0
    ? " at test " + currentTestNo + (currentTestLabel ? " (" + currentTestLabel + ")" : "")
    : "";
  const code = serverExit.code === null || serverExit.code === undefined ? "null" : serverExit.code;
  const cause =
    "exit code " + code + ", signal " + (serverExit.signal || "none") +
    (file ? ", stderr tail in " + file : ", and the exit record could not be written") +
    (firstError ? "; first error: " + errorText(firstError) : "");
  recordFail("suite server exited mid-run" + where, new Error(cause));
  return true;
}

function fail(message) {
  throw new Error(message);
}

// A module that needs the reference tree on a host that has none is not a pass. It throws
// SkipError, the runner counts it, and the summary names the reason. A silent `return` used to
// turn "I checked nothing" into a green line.
export class SkipError extends Error {
  constructor(reason) {
    super(reason);
    this.name = "SkipError";
    this.skip = true;
  }
}

const results = { passed: 0, failed: 0, skipped: 0, failedNames: [], skippedNames: [] };

function errorText(err) {
  return err && err.message ? err.message : String(err);
}

function recordPass(label) {
  results.passed += 1;
  console.log("node test ok: " + label);
}

function recordSkip(label, reason) {
  results.skipped += 1;
  results.skippedNames.push(label + " — " + reason);
  console.log("node test skipped: " + label + " (" + reason + ")");
}

function recordFail(label, err) {
  results.failed += 1;
  results.failedNames.push(label + " — " + errorText(err));
  console.error("node test failed: " + label + ": " + errorText(err));
}

function printSummary() {
  console.log(
    "node tests: " + results.passed + " passed, " + results.failed + " failed, " +
      results.skipped + " skipped"
  );
  // PB-785 (b): the counts are only attributable if the floor they were taken at is beside them.
  // The line is the loadfloor module's own producer, so no caller can print a different sentence.
  console.log(floorLine());
  for (const line of results.failedNames) console.log("failed: " + line);
  for (const line of results.skippedNames) console.log("skipped: " + line);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

async function choosePort() {
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    if (port !== 8787) return port;
  }
  fail("no free port other than 8787");
}

function startServer(port) {
  publishSuiteDataDir();
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        OPENCHQ_WEB_HOST: "127.0.0.1",
        OPENCHQ_WEB_PORT: String(port),
        OPENCHQ_WEB_DATA: dataDir(),
        // PB-422: the suite's server holds a fixture token so a node pin can prove the registration
        // route writes the test-account marker (and refuses a token it does not hold). Local only.
        OPENCHQ_TEST_TOKEN: LOCAL_TEST_TOKEN,
        // PB-468 step 2: a mission can now fail, so the suite's server pins the air stream to two
        // zero rolls. A socket pin that asserts a mission's damage is then not a coin toss, and
        // pb468_air_fail grades the odds directly (unforced) in the same run. The server is spawned
        // on 127.0.0.1 just above, which is half of the two-part gate in airRng(): the seed is
        // honoured only here (loopback bind) and beside OPENCHQ_TEST_TOKEN - never on a host that
        // binds 0.0.0.0, so the deployed service cannot fix the odds (PB-468 gate, 2026-12-01).
        OPENCHQ_AIR_SEED: "10359",
        // Short pings in the suite: three ping intervals still fit inside a test, while the
        // production default (15 s) is asserted separately.
        OPENCHQ_WS_PING_MS: "300",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    let started = false;
    const pid = child.pid;
    serverExit = null;
    serverStdoutTail = "";
    serverStderrTail = "";
    const timer = setTimeout(() => reject(new Error("server did not start: " + log)), 5000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      serverStdoutTail = tailOf(serverStdoutTail, chunk);
      if (!started && log.includes("OpenCHQ web shell")) {
        started = true;
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on("data", (chunk) => {
      log += chunk.toString();
      serverStderrTail = tailOf(serverStderrTail, chunk);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      if (!started) {
        reject(new Error("server exited " + code + ": " + log));
        return;
      }
      // A stop the suite asked for is not an exit to explain. Anything else is one failure with
      // a name: record the status now, write the file and record the failure where it is seen.
      if (serverStoppedOnPurpose) return;
      serverExit = { code, signal, pid };
      console.error(
        "suite server exited mid-run (pid " + pid + ", exit code " + code + ", signal " +
        (signal || "none") + "); the summary will name it"
      );
    });
  });
}

function stopServer() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const pid = child.pid;
  serverStoppedOnPurpose = true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          process.kill(pid, "SIGKILL");
        } catch (err) {
          if (err.code !== "ESRCH") throw err;
        }
      }
    }, 1000);
    child.once("exit", () => {
      clearTimeout(timer);
      serverStoppedOnPurpose = false;
      resolve();
    });
    try {
      process.kill(pid, "SIGTERM");
    } catch (err) {
      clearTimeout(timer);
      if (err.code === "ESRCH") {
        serverStoppedOnPurpose = false;
        resolve();
      } else throw err;
    }
  });
}

function cookieOf(res) {
  const line = (res.headers.getSetCookie?.() || [])[0] || "";
  const match = line.match(/openchq_session=([^;]+)/);
  if (!match) fail("missing session cookie");
  return match[1];
}

async function post(base, pathName, body) {
  const res = await fetch(base + pathName, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data, token: res.headers.get("set-cookie") ? cookieOf(res) : "" };
}

function listen(ws) {
  const box = [];
  ws.addEventListener("message", (event) => box.push(JSON.parse(event.data)));
  return box;
}

async function waitFor(box, from, pred, label) {
  const start = Date.now();
  while (Date.now() - start < 2000) {
    const hit = box.slice(from).find(pred);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  fail(label + " missing: " + JSON.stringify(box.slice(from)));
}

// A round is a tunable (config/game.json -> roundSeconds), so anything that waits for the
// shipped clock uses the configured length instead of the 2 s message cap.
async function waitUntil(box, from, pred, label, deadlineMs) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    const hit = box.slice(from).find(pred);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  fail(label + " missing within " + deadlineMs + "ms: " + JSON.stringify(
    box.slice(from).map((m) => (m.op === "room" && m.room
      ? { op: m.op, id: m.room.id, clock: m.room.clock, round: m.room.round }
      : m.op))
  ));
}

function openSocket(base, token) {
  return new WebSocket(base.replace("http", "ws") + "/ws", {
    headers: { cookie: "openchq_session=" + token },
  });
}

function expect401(port) {
  return new Promise((resolve, reject) => {
    const client = connect(port, "127.0.0.1", () => {
      client.write(
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
      );
    });
    let raw = "";
    client.on("data", (chunk) => {
      raw += chunk.toString();
      if (raw.includes("\r\n")) {
        client.end();
        if (!raw.startsWith("HTTP/1.1 401")) reject(new Error("unsigned socket: " + raw.split("\r\n")[0]));
        else resolve();
      }
    });
    client.on("error", reject);
  });
}

// ---- per-node test modules ---------------------------------------------------------------
// Every web/test/nodes/*.mjs exports { name, run(ctx) }. Parallel work adds files here, never
// edits this harness. A throwing module fails the suite.
async function runNodeTests(ctx) {
  // PB-486: the node modules are imported into THIS process, and the comment on startServer's
  // OPENCHQ_AIR_SEED below only covers a SOCKET pin - an in-process lobby (pb316's strike at speed 0,
  // the film nodes) draws from its room's own 32-bit seed now. Before PB-486 that stream was one
  // fixed roll per era (1942 opened on 49 and always flew), so a mission-grading node was
  // deterministic; with a per-match seed it became a coin toss and pb316 reddened about one run in
  // ten ("the strike did not resolve on the map at speed 0"). The same pin, through the same
  // two-part gate airRng already enforces (loopback bind + fixture token), is applied to the test
  // process so the suite keeps the determinism it had. A node that must grade the UNFORCED draw
  // (pb486_match_seed) clears these three for its arms and restores them.
  process.env.OPENCHQ_WEB_HOST = "127.0.0.1";
  process.env.OPENCHQ_TEST_TOKEN = LOCAL_TEST_TOKEN;
  process.env.OPENCHQ_AIR_SEED = "10359";
  const nodesDir = path.join(root, "web", "test", "nodes");
  let files = [];
  try {
    files = readdirSync(nodesDir).filter((file) => file.endsWith(".mjs") && !file.startsWith("_")).sort();
  } catch (err) {
    recordFail("node modules", err);
    return;
  }
  // PB-1007: OPENCHQ_NODES_ONLY=<file.mjs> scopes the node leg to one pin. The mutant battery uses
  // it to red ONE wire pin in-suite — through this same runNodeTests ctx the full suite passes —
  // without paying for all 558. Unset, the filter is a no-op and every pin runs as before.
  const onlyNode = process.env.OPENCHQ_NODES_ONLY;
  if (onlyNode) {
    const want = onlyNode.endsWith(".mjs") ? onlyNode : onlyNode + ".mjs";
    files = files.filter((file) => file === want);
  }
  // PB-635: OPENCHQ_SUITE_KILL_SERVER_AT=<n> is the probe's fixture - it kills the suite server
  // between node tests n and n+1, exactly like a lost child, so the diagnostic can be graded.
  const killAfter = Number(process.env.OPENCHQ_SUITE_KILL_SERVER_AT || 0);
  let attempted = 0;
  for (const file of files) {
    const fallback = file.replace(/\.mjs$/, "");
    // A test is numbered as its record lands, so "at test N" reads the same as the summary count.
    currentTestNo = results.passed + results.failed + results.skipped + 1;
    currentTestLabel = fallback;
    let mod;
    try {
      mod = await import(pathToFileURL(path.join(nodesDir, file)).href);
    } catch (err) {
      if (await noteServerExitIfAny(err)) return;
      recordFail(fallback, err);
      continue;
    }
    const label = String(mod.name || fallback);
    currentTestLabel = label;
    // A dead server makes every remaining fetch fail; one named line replaces the pile.
    if (await noteServerExitIfAny()) return;
    if (typeof mod.run !== "function") {
      recordFail(label, new Error(file + " has no run(ctx)"));
      continue;
    }
    try {
      await mod.run(ctx);
      recordPass(label);
    } catch (err) {
      if (await noteServerExitIfAny(err)) return;
      if (err && err.skip) recordSkip(label, err.message);
      else recordFail(label, err);
    }
    attempted += 1;
    if (killAfter > 0 && attempted === killAfter && child && !childIsGone()) {
      try {
        child.kill("SIGKILL");
      } catch (err) {
        if (err.code !== "ESRCH") throw err;
      }
    }
  }
}

export function makeContext(base, port, options = {}) {
  // The suite server may be running a fixture config (PB-507's suite config clears the peace
  // window); ctx.config must be the file the server actually reads, not the shipped default.
  const config = JSON.parse(readFileSync(process.env.OPENCHQ_CONFIG || path.join(root, "config", "game.json"), "utf8"));
  const dir = options.dataDir || dataDir();
  let serial = 0;
  return {
    base,
    port,
    dataDir: dir,
    config,
    fail,
    skip(reason) {
      throw new SkipError(String(reason || "skipped"));
    },
    waitFor,
    waitUntil,
    sqlite: () => new DatabaseSync(path.join(dir, "openchq.sqlite")),
    async register(name) {
      const user = name || "NodeTest" + (++serial) + Math.floor(Math.random() * 1000);
      const res = await post(base, "/api/register", { username: user, password: "node-test-pass" });
      if (res.status !== 200) fail("node test register " + user + ": " + JSON.stringify(res.data));
      return { token: res.token, user: res.data.user };
    },
    socket(token) {
      const ws = openSocket(base, token);
      const box = listen(ws);
      return {
        ws,
        box,
        send: (value) => ws.send(JSON.stringify(value)),
        wait: (pred, label, from = 0) => waitFor(box, from, pred, label),
        close: () => ws.close(),
      };
    },
  };
}

// PB-1020: the census ctx for PURE pins. _only.mjs used to hand every pure pin the bare {}
// census ctx, so a node that binds `const { fail } = ctx` crashed "TypeError: fail is not a
// function" on its first refusal instead of printing the node's own assertion message (frodo
// #19877 item 3 / #19903; the t033_oil reporter, game #19879). This hands the suite's OWN fail -
// the module-level function makeContext passes every pin verbatim - so the 192-node fail census
// is fixed at the harness and not node-by-node, and a pure pin that refuses prints its own
// message standalone. It deliberately stops at fail: skip is NOT handed, because the census's
// conditional-skip guards (pb555_loyalty_sweep:295, pb792_starting_air:257,
// pb799_layout_coverage:142) probe `typeof ctx.skip === "function"` to decide whether to skip
// honestly when their board / licensed-tree precondition is absent; handing skip would flip
// those pins' standalone verdict from continue to skip and redden the batteries that grade them
// (pb555_sweep, pb792_starting_air, pb799_layout_coverage), and the no-edit-nodes rule forbids
// touching the guards. A pin that needs the data dir (resources) or the wire (pb153) still opts
// in per-pin with requiresCtx/requiresWire: the harness cannot reach those without standing up a
// server, and the census stays serverless. run-one-node.mjs already hands the full makeContext
// (PB-417), so it never had this gap.
export function makeHelperCtx() {
  return { fail };
}

// PB-507: the shipped config now ARMS the mandatory peace window - 1986 opens with 7646 units
// that spend over 129.6 s of wall time, 2023 with 19115 over five minutes - and the cold war runs
// no round. The suite's socket legs are about WARTIME rounds and cannot wait two minutes for a
// war to open, so this suite config clears the window: a room deals at war, exactly as the
// pre-PB-507 shipped config did. The window itself is graded against the SHIPPED config by
// web/test/nodes/pb507_peaceclock.mjs and by tests/e2e/pb507-peaceclock-live.mjs on a served
// build; a caller that sets OPENCHQ_CONFIG (a gate's fixture) keeps its own file.
// PB-1007: extracted from main() verbatim so the standalone wire-pin runner sets the same config.
function ensureSuiteConfig() {
  if (!process.env.OPENCHQ_CONFIG) {
    const shipped = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
    shipped.peace = { ...(shipped.peace || {}), mandatoryUnits: {} };
    const suiteConfig = path.join(dataDir(), "suite-game.json");
    writeFileSync(suiteConfig, JSON.stringify(shipped, null, 2));
    process.env.OPENCHQ_CONFIG = suiteConfig;
  }
}

// PB-1007: run ONE wire-level node pin on a real server with the same ctx the suite passes.
// _only.mjs's bare {} census ctx cannot grade a pin whose arms are all HTTP/WS (pb205's save
// slots), so a pin that declares `requiresWire` gets the suite's own server lifecycle here
// instead of crashing on ctx.register or silently skipping. Pure pins never reach this path.
export async function runWireNodeStandalone(file) {
  const port = await choosePort();
  if (port === 8787) fail("refusing port 8787");
  if (dataDir().includes(".local/share/openchq")) fail("test data dir is the real account database");
  ensureSuiteConfig();
  // PB-486 determinism: the same three the suite sets on the test process before runNodeTests.
  process.env.OPENCHQ_WEB_HOST = "127.0.0.1";
  process.env.OPENCHQ_TEST_TOKEN = LOCAL_TEST_TOKEN;
  process.env.OPENCHQ_AIR_SEED = "10359";
  await startServer(port);
  const base = "http://127.0.0.1:" + port;
  try {
    const ctx = makeContext(base, port);
    const mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
    if (typeof mod.run !== "function") throw new Error(file + " has no run(ctx)");
    await mod.run(ctx);
  } finally {
    await stopServer();
    cleanSuiteDir();
  }
}

async function main() {
  const port = await choosePort();
  if (port === 8787) fail("refusing port 8787");
  if (dataDir().includes(".local/share/openchq")) fail("test data dir is the real account database");
  ensureSuiteConfig();
  await startServer(port);
  const base = "http://127.0.0.1:" + port;

  let boardRes;
  try {
    boardRes = await fetch(base + "/api/board");
  } catch (err) {
    // If the child died between "OpenCHQ web shell" and here, the summary still names it.
    if (await noteServerExitIfAny(err)) return;
    throw err;
  }
  if (boardRes.status !== 200) fail("board status " + boardRes.status);
  const boardText = await boardRes.text();
  const board = JSON.parse(boardText);
  if (board.source !== "extract") {
    // No extract on this host: the whole inline suite below reads the board, so it is skipped
    // with a reason rather than turned into a pass or a crash. The node modules still run and
    // skip their own extract-dependent halves by name.
    recordSkip("server suite", "no board extract (set OPENCHQ_DATA / OPENCHQ_EXTRACT); got source " + board.source);
    await runNodeTests(makeContext(base, port));
    return;
  }
  try {
  if (board.width !== 320 || board.height !== 136) fail("board size " + board.width + "x" + board.height);
  if (board.stride !== 162) fail("board stride " + board.stride);
  if (!Array.isArray(board.cells)) fail("board cells missing");
  if (board.cells.length !== 320 * 136) fail("board cell count " + board.cells.length);
  for (let i = 0; i < board.cells.length; i++) {
    const id = board.cells[i];
    if (!Number.isInteger(id) || id < 0 || id > 15) fail("cell " + i + " is " + JSON.stringify(id));
  }
  if (!Array.isArray(board.terrain) || board.terrain.length !== 16) fail("terrain table " + JSON.stringify(board.terrain));
  if (board.terrain[0] !== "ocean" || board.terrain[14] !== "wasteland" || board.terrain[15] !== "facility") {
    fail("terrain names moved: " + JSON.stringify(board.terrain));
  }
  const blue = board.capitals && board.capitals.blue;
  const red = board.capitals && board.capitals.red;
  if (!blue || !red) fail("board capitals missing " + JSON.stringify(board.capitals));
  if (blue.name !== "Washington" || blue.x !== 79 || blue.y !== 44) fail("blue capital " + JSON.stringify(blue));
  if (red.name !== "Moscow" || red.x !== 183 || red.y !== 25) fail("red capital " + JSON.stringify(red));
  const sites = Array.isArray(board.sites) ? board.sites : [];
  const named = (name) => sites.find((site) => site.name === name);
  if (!named("Washington") || named("Washington").kind !== "capital") fail("Washington is not a capital site");
  if (!named("Moscow") || named("Moscow").kind !== "capital") fail("Moscow is not a capital site");
  if (sites.filter((site) => site.kind === "capital").length !== 2) fail("capital count " + sites.filter((s) => s.kind === "capital").length);
  const capIndex = (x, y) => y * 320 + x;
  if (board.cells[capIndex(79, 44)] !== 4) fail("Washington cell id " + board.cells[capIndex(79, 44)]);
  if (board.cells[capIndex(183, 25)] !== 4) fail("Moscow cell id " + board.cells[capIndex(183, 25)]);
  const forbidden = ["WORLD_MAP", ".png", ".PNG", ".exe", ".EXE", "stills", "unpacked", "base64", "iVBOR", "/mnt" + "/nas"];
  for (const token of forbidden) {
    if (boardText.includes(token)) fail("board payload leaks " + token);
  }

  // --- board_paint: the pure painter draws cell ids, not the original picture.
  const paintModule = await fetch(base + "/paint.mjs");
  if (paintModule.status !== 200) fail("paint.mjs is not served: " + paintModule.status);
  if (!String(paintModule.headers.get("content-type") || "").includes("javascript")) {
    fail("paint.mjs content-type " + paintModule.headers.get("content-type"));
  }
  const recorder = () => {
    const fills = [];
    const ctx = {
      _style: "",
      set fillStyle(value) {
        this._style = value;
      },
      get fillStyle() {
        return this._style;
      },
      fillRect(x, y, w, h) {
        fills.push({ x, y, w, h, color: this._style });
      },
      clearRect() {},
    };
    return { ctx, fills };
  };
  const at = (fills, x, y) => fills.find((fill) => fill.x === x * 2 && fill.y === y * 2);
  const grid = recorder();
  const painted = paintBoard(grid.ctx, board, { scale: 2 });
  if (painted.mode !== "cells") fail("painter mode " + painted.mode);
  if (painted.painted < 320 * 136 * 0.5) fail("painter painted only " + painted.painted + " cells");
  const spots = [["ocean", 0], ["shallows", 2], ["city", 6], ["capital", 4]];
  const seen = {};
  for (const [name, id] of spots) {
    const index = board.cells.indexOf(id);
    if (index < 0) fail("board has no " + name + " cell");
    const x = index % 320;
    const y = Math.floor(index / 320);
    const fill = at(grid.fills, x, y);
    if (!fill) fail("painter skipped " + name + " at " + x + "," + y);
    if (fill.color !== PALETTE[name]) fail("painted " + name + " as " + fill.color + " not " + PALETTE[name]);
    seen[name] = fill.color;
  }
  if (new Set(Object.values(seen)).size !== 4) fail("paint colors are not distinct: " + JSON.stringify(seen));
  if (colorForTerrain("nonsense") !== null) fail("painter invented a color for an unknown terrain");
  if (colorForTerrain(board.terrain[0]) !== PALETTE.ocean) fail("terrain name lookup moved");

  const fallback = recorder();
  const schematic = paintBoard(fallback.ctx, {
    source: "missing",
    cells: null,
    width: 320,
    height: 136,
    capitals: { blue: { x: 79, y: 44 }, red: { x: 183, y: 25 } },
  }, { scale: 2 });
  if (schematic.mode !== "schematic") fail("missing extract did not fall back: " + schematic.mode);
  // PB-427: the fallback sentence is player copy - it must say the map is missing without the
  // pipeline's word for it.
  if (!/detailed map is not available here/i.test(String(schematic.message || "")) ||
      /extract/i.test(String(schematic.message || ""))) {
    fail("schematic does not tell the player the detailed map is missing: " + schematic.message);
  }
  const blueMark = at(fallback.fills, 79, 44);
  if (!blueMark || blueMark.color !== SCHEMATIC.blue) fail("schematic does not mark Washington");
  const redMark = at(fallback.fills, 183, 25);
  if (!redMark || redMark.color !== SCHEMATIC.red) fail("schematic does not mark Moscow");
  const schematicColors = Object.values(SCHEMATIC);
  if (fallback.fills.some((fill) => !schematicColors.includes(fill.color))) {
    fail("schematic used a color outside its palette: " + JSON.stringify([...new Set(fallback.fills.map((f) => f.color))]));
  }

  const shortPass = await post(base, "/api/register", { username: "Ada", password: "short" });
  if (shortPass.status !== 400) fail("short password was accepted");

  const ada = await post(base, "/api/register", { username: "Ada", password: "test-pass-1" });
  const gus = await post(base, "/api/register", { username: "Gus", password: "test-pass-1" });
  if (ada.status !== 200 || gus.status !== 200) fail("register failed " + JSON.stringify([ada.data, gus.data]));

  const duplicate = await post(base, "/api/register", { username: "ada", password: "test-pass-1" });
  if (duplicate.status !== 400) fail("duplicate name was accepted");

  const wrong = await post(base, "/api/login", { username: "Ada", password: "wrong-password" });
  if (wrong.status !== 400) fail("wrong password was accepted");

  await expect401(port);

  const wsAda = openSocket(base, ada.token);
  const wsGus = openSocket(base, gus.token);
  const adaBox = listen(wsAda);
  const gusBox = listen(wsGus);
  await Promise.all([
    new Promise((resolve) => wsAda.addEventListener("open", resolve)),
    new Promise((resolve) => wsGus.addEventListener("open", resolve)),
  ]);
  const present = await waitFor(
    adaBox,
    0,
    (message) => {
      if (message.op !== "welcome" && message.op !== "presence") return false;
      const names = (message.users || []).map((user) => user.username);
      return names.includes("Ada") && names.includes("Gus");
    },
    "both players present"
  );
  if (!present) fail("lobby missed a signed-in player");

  wsAda.send(JSON.stringify({ op: "bot", era: "1986", side: "blue" }));
  const botRoom = await waitFor(adaBox, 0, (message) => message.op === "room" && message.room && message.room.mode === "bot", "bot room");
  if (botRoom.room.you !== "blue" || botRoom.room.red.kind !== "bot" || botRoom.room.clock !== "held") {
    fail("bot room shape " + JSON.stringify(botRoom.room));
  }

  // --- pieces + sight: the match opens with 4 pieces, and a seat sees only its own.
  const opening = botRoom.room;
  if (opening.era !== "1986") fail("opening era " + opening.era);
  if (opening.round !== 0) fail("a new match starts at round " + opening.round);
  if (!Array.isArray(opening.pieces)) fail("the room view has no pieces: " + JSON.stringify(opening));
  // PB-633: 1986 opens on the original's HQLAYOUT.210 army (31 blue / 35 red), so the seat's own
  // view carries that roster cell for cell, and never a piece of the other side.
  const sheet = JSON.parse(readFileSync(path.join(root, "web", "data", "dispositions.json"), "utf8"));
  const roster = (sheet["1986"] && sheet["1986"].blue) || [];
  if (!roster.length) fail("dispositions.json carries no 1986 blue army");
  if (opening.pieces.length !== roster.length) {
    fail("a blue seat saw " + opening.pieces.length + " pieces at the opening, expected its own " + roster.length);
  }
  const wanted = new Set(roster.map((row) => row.kind + "@" + row.x + "," + row.y));
  for (const piece of opening.pieces) {
    if (piece.side !== "blue") fail("the other seat's pieces were sent to blue: " + JSON.stringify(piece));
    if (!wanted.has(piece.kind + "@" + piece.x + "," + piece.y)) {
      fail("an opening piece is not the disposed army: " + JSON.stringify(piece));
    }
  }
  if (JSON.stringify(opening).includes("hidden")) fail("a hidden piece was flagged instead of omitted");
  if (new Set(opening.pieces.map((piece) => piece.id)).size !== roster.length) fail("piece ids are not unique");

  const afterBot = adaBox.length;
  wsAda.send(JSON.stringify({ op: "run" }));
  const running = await waitFor(adaBox, afterBot, (message) => message.op === "room" && message.room && message.room.clock === "running", "run");
  if (running.room.clock !== "running") fail("clock did not run");

  const afterRun = adaBox.length;
  wsAda.send(JSON.stringify({ op: "hold" }));
  const held = await waitFor(adaBox, afterRun, (message) => message.op === "room" && message.room && message.room.clock === "held", "hold");
  if (held.room.clock !== "held") fail("clock did not hold");

  const afterHold = adaBox.length;
  wsAda.send(JSON.stringify({ op: "leave" }));
  const leftBot = await waitFor(adaBox, afterHold, (message) => message.op === "room" && message.room === null, "leave bot");
  if (!String(leftBot.reason || "").includes("Ada")) fail("leave reason " + leftBot.reason);

  // --- pieces: 2023 is the empty era, and its room view says so.
  const after1986 = adaBox.length;
  wsAda.send(JSON.stringify({ op: "bot", era: "2023", side: "blue" }));
  const empty2023 = await waitFor(
    adaBox,
    after1986,
    (message) => message.op === "room" && message.room && message.room.mode === "bot" && message.room.era === "2023",
    "2023 bot room"
  );
  if (!Array.isArray(empty2023.room.pieces)) fail("the 2023 view has no pieces field");
  if (empty2023.room.pieces.length !== 0) fail("2023 opened with " + empty2023.room.pieces.length + " pieces");

  // --- 2023 is the empty era, so the shop is the only way onto the board ----------------
  const city = (empty2023.room.sites || []).find((site) => site.kind === "city" && site.owner === "blue");
  if (!city) fail("2023 opened with no blue city, so the empty era cannot be bought into");
  const shop = empty2023.room.shop || [];
  const infantry = shop.find((entry) => entry.kind === "infantry");
  if (!infantry) fail("the shop has no infantry: " + JSON.stringify(shop));
  if (Number(infantry.price) !== priceOf("infantry")) fail("the shop price disagrees with config: " + infantry.price);

  const cashBefore = Number(empty2023.room.seat && empty2023.room.seat.cash);
  const beforeBuy = adaBox.length;
  wsAda.send(JSON.stringify({ op: "buy", kind: "infantry", x: city.x, y: city.y }));
  const bought = await waitFor(adaBox, beforeBuy, (message) => message.op === "bought", "buy");
  if (bought.kind !== "infantry") fail("the purchase answered with " + bought.kind);
  if (Number(bought.cash) !== cashBefore - Number(infantry.price)) {
    fail("cash did not fall by the configured price: " + cashBefore + " -> " + bought.cash);
  }
  const afterBuyRoom = await waitFor(adaBox, beforeBuy, (message) => message.op === "room" && message.room && (message.room.pieces || []).length === 1, "room after buy");
  if (afterBuyRoom.room.pieces[0].side !== "blue") fail("the bought piece is not the buyer's");

  // A second purchase in the same cell is refused, and a nuke is refused with a reason.
  wsAda.send(JSON.stringify({ op: "buy", kind: "infantry", x: city.x, y: city.y }));
  const occupied = await waitFor(adaBox, beforeBuy, (message) => message.op === "error" || message.op === "refused", "second buy");
  // T-021 PB-044: the refusal names the site now, so the shape is "Can't place infantry here:
  // New York already holds a unit." Ground-on-ground stacking is unchanged - still refused.
  if (!/share|occupied|already holds/i.test(String(occupied.error || occupied.reason || ""))) fail("a second buy in one cell was allowed");
  wsAda.send(JSON.stringify({ op: "buy", kind: "nuke", x: city.x, y: city.y }));
  const nuked = await waitFor(adaBox, beforeBuy, (message) => (message.op === "error" || message.op === "refused") && /nuke/i.test(String(message.error || message.reason)), "nuke buy");
  if (!nuked) fail("a nuke purchase was not refused with a reason");

  // The panel's half: the wallet reads as a pool, never as money, and a row the server refused
  // is disabled and explains itself. A price the server sent is what the row shows.
  const purse = purseText(empty2023.room.seat);
  if (!purse.includes("pool ")) fail("the wallet does not name the pool: " + purse);
  if (purse.includes("$")) fail("the wallet is written as money: " + purse);
  // PB-233 (f): the nuke row is ARMED under the shipped config now. The armed half is asserted
  // rather than skipped, so a regression that puts the refusal back still reds here.
  const nukeRow = shop.find((entry) => entry.kind === "nuke");
  if (!nukeRow || nukeRow.refused) fail("the shop still refuses a nuke under the shipped armed config: " + JSON.stringify(nukeRow));
  // PB-377: the satellite killer was the last row refused by design and it is a unit now, so the
  // panel's REFUSED-ROW contract is graded on a fixture row instead of borrowing another ticket's
  // refusal. The page's own helpers are what this block is about.
  const killerRow = shop.find((entry) => entry.kind === "killerSat");
  if (!killerRow || killerRow.refused) fail("the shop still refuses a satellite killer: " + JSON.stringify(killerRow));
  if (killerRow.domain !== "sat") fail("the satellite killer is not on the satellite aim door: " + JSON.stringify(killerRow));
  const refusedRow = { ...infantry, kind: "infantry", tool: undefined, domain: "land", refused: "A refusal sentence." };
  if (!shopLabel(refusedRow).includes(refusedRow.refused)) fail("a refused row does not say why: " + shopLabel(refusedRow));
  if (shopLabel(infantry) !== "Infantry " + (Number(infantry.price) / 1000) + "b") fail("a shop row does not name its price: " + shopLabel(infantry));
  if (!shopDisabled(infantry, Number(infantry.price) - 1)) fail("a row the seat cannot pay for is enabled");
  if (shopDisabled(infantry, Number(infantry.price))) fail("a row the seat can pay for is disabled");
  if (!shopDisabled(refusedRow, 1000000)) fail("a refused row is enabled with any pool");
  const intent = buyMessage("infantry", city);
  if (!intent || intent.op !== "buy" || intent.kind !== "infantry" || intent.x !== city.x || intent.y !== city.y) {
    fail("the page's purchase message is malformed: " + JSON.stringify(intent));
  }
  // ... and the page actually draws that panel from these helpers rather than its own text. The
  // purchase table lives in the dialogue module now, so the check reads both files the browser loads.
  const appText = readFileSync(path.join(root, "web", "public", "app.js"), "utf8");
  const dialogText = readFileSync(path.join(root, "web", "public", "dialogs.mjs"), "utf8");
  const pageText = appText + "\n" + dialogText;
  for (const call of ["paintPurse(purse", "shopLabel(entry)", "shopDisabled(entry, cash)", "buyMessage(buying, cell)"]) {
    if (!pageText.includes(call)) fail("the page does not use " + call);
  }
  const after2023 = adaBox.length;
  wsAda.send(JSON.stringify({ op: "leave" }));
  await waitFor(adaBox, after2023, (message) => message.op === "room" && message.room === null, "leave 2023");

  const afterLeave = adaBox.length;
  wsAda.send(JSON.stringify({ op: "invite", user: "Gus", era: "1942", side: "blue" }));
  const invited = await waitFor(gusBox, 0, (message) => message.op === "invite", "invite");
  if (invited.invite.from !== "Ada" || invited.invite.to !== "Gus") fail("invite " + JSON.stringify(invited.invite));
  wsGus.send(JSON.stringify({ op: "answer", id: invited.invite.id, accept: false }));
  const declined = await waitFor(adaBox, afterLeave, (message) => message.op === "declined", "decline");
  if (declined.by !== "Gus") fail("decline " + JSON.stringify(declined));

  const afterDecline = adaBox.length;
  wsAda.send(JSON.stringify({ op: "invite", user: "Gus", era: "1986", side: "blue" }));
  const invitedAgain = await waitFor(gusBox, 0, (message) => message.op === "invite" && message.invite.era === "1986", "second invite");
  wsGus.send(JSON.stringify({ op: "answer", id: invitedAgain.invite.id, accept: true }));
  const human = await waitFor(adaBox, afterDecline, (message) => message.op === "room" && message.room && message.room.mode === "human", "human room");
  if (human.room.you !== "blue" || human.room.red.username !== "Gus" || human.room.blue.username !== "Ada") {
    fail("human seats " + JSON.stringify(human.room));
  }
  const gusHuman = await waitFor(gusBox, 0, (message) => message.op === "room" && message.room && message.room.mode === "human", "gus room");
  if (gusHuman.room.you !== "red") fail("gus side " + gusHuman.room.you);
  // A human room opens the same measured army (PB-633: 31 blue / 35 red in 1986), and each seat
  // gets its own pieces plus nothing of the other side's.
  const redRows = (sheet["1986"] && sheet["1986"].red) || [];
  if (!Array.isArray(human.room.pieces) || human.room.pieces.length !== roster.length) {
    fail("1986 blue seat pieces " + human.room.pieces.length + ", expected " + roster.length);
  }
  if (human.room.pieces.filter((piece) => piece.side !== "blue").length !== 0) {
    fail("the human room leaked the other seat's pieces: " + JSON.stringify(human.room.pieces.map((p) => p.id)));
  }
  if (!Array.isArray(gusHuman.room.pieces) || gusHuman.room.pieces.length !== redRows.length ||
      gusHuman.room.pieces.filter((piece) => piece.side !== "red").length !== 0) {
    fail("gus's seat view " + gusHuman.room.pieces.length + ", expected " + redRows.length);
  }

  // ---- a dropped client pauses the game, it does not end it ----------------------------
  const survivedId = human.room.id;
  if (!survivedId) fail("human room has no id");

  // T-035 (RE-E4): 1986 opens in the cold war, and the cold war runs NO round - the money tick pays
  // instead. These legs are about WARTIME rounds, so blue presses Begin Hostilities first, which is
  // the press a player makes (manual printed p.31). Without it the room sits at round 0 for ever
  // and no round can arrive.
  const beforeWar = adaBox.length;
  wsAda.send(JSON.stringify({ op: "resume_war" }));
  const warRoom = await waitFor(adaBox, beforeWar,
    (m) => m.op === "room" && m.room && m.room.id === survivedId && m.room.peace && m.room.peace.active === false,
    "hostilities began", 4000);
  if (!warRoom) fail("the cold war never ended on the human room");
  const roundMs = Math.max(1, Number(JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8")).roundSeconds) || 5) * 1000;

  // Red queues a standing order before it drops, on a free land cell beside one of its own pieces.
  // A human room runs no bot, so this path can only have come from red's own socket. PB-633: the
  // 1986 opening is the measured 35-piece red army, so the piece and its step come from red's own
  // seat view instead of the old two-piece opening's red:land at Moscow.
  const cellAt = (x, y) => board.cells[y * 320 + x];
  const redHeld = new Set((gusHuman.room.pieces || []).map((piece) => piece.x + "," + piece.y));
  let redUnit = null;
  let RED_STEP = null;
  for (const piece of gusHuman.room.pieces || []) {
    if (piece.side !== "red" || piece.domain !== "land") continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const x = ((piece.x + dx) % 320 + 320) % 320;
      const y = piece.y + dy;
      if (y < 0 || y >= 136) continue;
      if (redHeld.has(x + "," + y)) continue;
      if (!(Number(cellAt(x, y)) > 2)) continue;
      redUnit = piece;
      RED_STEP = { x, y };
      break;
    }
    if (redUnit) break;
  }
  if (!redUnit) fail("no red land piece with a free land step in the human room");
  const RED_ID = redUnit.id;
  const RED_CAPITAL = { x: redUnit.x, y: redUnit.y };
  const beforeGusOrder = gusBox.length;
  wsGus.send(JSON.stringify({ op: "order", piece: RED_ID, x: RED_STEP.x, y: RED_STEP.y }));
  const redQueued = await waitFor(gusBox, beforeGusOrder, (m) => {
    if (m.op !== "room" || !m.room || m.room.id !== survivedId) return false;
    const red = (m.room.pieces || []).find((piece) => piece.id === RED_ID);
    return red && red.path.length > 0;
  }, "red standing order");
  const queuedRed = (redQueued.room.pieces || []).find((piece) => piece.id === RED_ID);
  if (queuedRed.x !== RED_CAPITAL.x || queuedRed.y !== RED_CAPITAL.y) fail("red moved before the clock ran: " + JSON.stringify(queuedRed));

  wsAda.send(JSON.stringify({ op: "run" }));
  const runningHuman = await waitFor(
    adaBox,
    0,
    (m) => m.op === "room" && m.room && m.room.id === survivedId && m.room.clock === "running",
    "human clock running"
  );
  if (!runningHuman) fail("the human clock never ran");

  const beforeClose = adaBox.length;
  wsGus.close();
  const paused = await waitFor(
    adaBox,
    beforeClose,
    (m) => m.op === "room" && m.room && m.room.id === survivedId && m.room.clock === "held",
    "gus dropped and the match paused"
  );
  if (!/disconnected/.test(String(paused.room.note || ""))) fail("pause note " + paused.room.note);
  if (paused.room.red.username !== "Gus" || paused.room.red.kind !== "human") {
    fail("the dropped seat was not kept: " + JSON.stringify(paused.room.red));
  }

  const store = new DatabaseSync(path.join(dataDir(), "openchq.sqlite"));
  const kept = store.prepare("SELECT clock, state FROM rooms WHERE id = ?").get(survivedId);
  if (!kept) fail("a dropped client deleted the stored game");
  if (kept.clock !== "held") fail("stored clock after a drop is " + kept.clock);
  const keptSeats = JSON.parse(kept.state).seats;
  if (keptSeats.blue.username !== "Ada" || keptSeats.red.username !== "Gus") {
    fail("stored seats after a drop " + JSON.stringify(keptSeats));
  }
  // The standing order was in the row the drop wrote: a pause is not a cancel.
  const keptRed = (JSON.parse(kept.state).match.pieces || []).find((piece) => piece.id === RED_ID);
  if (!keptRed || !Array.isArray(keptRed.path) || keptRed.path.length === 0) {
    fail("a drop dropped the absent seat's standing order: " + JSON.stringify(keptRed));
  }
  store.close();

  // ---- red comes back before anyone touches the clock ----------------------------------
  // The socket is closed and a new one is opened as the same account while the server is
  // still up: a returning player, not a process restart. The seat is handed back with the
  // same filtered view and the same board; the clock stays held, and the note a drop wrote
  // does not survive the return.
  const wsRed = openSocket(base, gus.token);
  const redBox = listen(wsRed);
  await new Promise((resolve) => wsRed.addEventListener("open", resolve));
  const back = await waitFor(redBox, 0, (m) => m.op === "welcome", "welcome after a reconnect");
  if (!back.room) fail("a returning socket got no room");
  if (back.room.id !== survivedId) fail("a returning socket landed in room " + back.room.id + " not " + survivedId);
  if (back.room.you !== "red") fail("a returning socket lost its side: " + back.room.you);
  if (back.room.clock !== "held") fail("a reconnect resumed the clock: " + back.room.clock);
  if (/disconnected/.test(String(back.room.note || ""))) fail("the drop note outlived the reconnect: " + back.room.note);
  const backPieces = Array.isArray(back.room.pieces) ? back.room.pieces : [];
  if (!backPieces.some((piece) => piece.id === RED_ID)) {
    fail("a returning seat did not get its own pieces: " + JSON.stringify(backPieces.map((piece) => piece.id)));
  }
  // The view is FOGGED, so it legitimately carries an enemy piece inside red's sight (PB-633's
  // measured army puts them there at round 0). The drop test is that the returning seat gets the
  // SAME filtered view it had before the socket closed - no piece gained, none of its own lost.
  const redBeforeIds = new Set((redQueued.room.pieces || []).map((piece) => piece.id));
  const gained = backPieces.filter((piece) => !redBeforeIds.has(piece.id)).map((piece) => piece.id);
  if (gained.length) {
    fail("a returning seat gained pieces it could not see before the drop: " + JSON.stringify(gained));
  }
  const ownBack = backPieces.filter((piece) => piece.side === "red").length;
  if (ownBack !== redRows.length) {
    fail("a returning seat got " + ownBack + " of its own pieces, expected " + redRows.length);
  }
  // The view is filtered, not the match: a returning seat sees what any seat sees.
  if (JSON.stringify(back.room).includes("hidden")) fail("a returning seat was sent a hidden flag");
  // The order queued before the drop is still on the piece, untouched by the return.
  const backQueued = backPieces.find((piece) => piece.id === RED_ID);
  if (backQueued.path.length === 0) fail("a return lost the seat's standing order: " + JSON.stringify(backQueued));
  // ... and the seat that stayed is told the game is whole again.
  await waitUntil(adaBox, 0, (m) => m.op === "room" && m.room && m.room.id === survivedId &&
    !/disconnected/.test(String(m.room.note || "")), "the waiting seat was told the player is back", 2000);

  // Red drops a second time and stays away while blue runs a round: the standing order
  // executes with nobody in the seat.
  wsRed.close();
  const pausedAgain = await waitUntil(adaBox, 0, (m) => m.op === "room" && m.room && m.room.id === survivedId &&
    m.room.clock === "held" && /disconnected/.test(String(m.room.note || "")), "red dropped again", 2000);
  const pausedRound = pausedAgain.room.round;
  const beforeResume = adaBox.length;
  wsAda.send(JSON.stringify({ op: "run" }));
  const resumed = await waitUntil(adaBox, beforeResume, (m) => m.op === "room" && m.room && m.room.id === survivedId && m.room.clock === "running", "resume after a drop", roundMs + 2000);
  if (resumed.room.red.username !== "Gus") fail("resume lost the other seat");
  // A round arrives either as a whole room or as the difference; both mean the clock moved.
  // PB-670: a fresh land piece walks on its own meter, so the first pass only fills it (tank 24 >
  // the 20 a desert step costs). The order still executes with nobody in the seat; it takes two
  // passes. The assertion below moved with the rule.
  await waitUntil(adaBox, beforeResume, (m) => (m.op === "room" && m.room && m.room.id === survivedId && m.room.round > pausedRound + 1) ||
    (m.op === "delta" && m.delta && m.delta.round > pausedRound + 1), "two rounds with red away", roundMs * 2 + 4000);
  const afterRound = adaBox.length;
  wsAda.send(JSON.stringify({ op: "hold" }));
  await waitUntil(adaBox, afterRound, (m) => m.op === "room" && m.room && m.room.id === survivedId && m.room.clock === "held", "hold after the absent round", roundMs + 2000);

  // ---- red comes back to a board that moved while it was gone --------------------------
  const wsRed2 = openSocket(base, gus.token);
  const redBox2 = listen(wsRed2);
  await new Promise((resolve) => wsRed2.addEventListener("open", resolve));
  const backAgain = await waitFor(redBox2, 0, (m) => m.op === "welcome", "welcome after the second reconnect");
  if (!backAgain.room) fail("a returning socket got no room the second time");
  if (backAgain.room.id !== survivedId) fail("a returning socket landed in room " + backAgain.room.id);
  if (backAgain.room.you !== "red") fail("a returning socket lost its side: " + backAgain.room.you);
  const moved = (backAgain.room.pieces || []).find((piece) => piece.id === RED_ID);
  if (!moved) fail("a returning seat did not get its army back");
  if (moved.x !== RED_STEP.x || moved.y !== RED_STEP.y || moved.path.length !== 0) {
    fail("the absent seat's standing order did not execute: " + JSON.stringify(moved));
  }
  wsRed2.close();

  // ---- and the game outlives the process ----------------------------------------------
  await stopServer();
  await startServer(port);

  const wsAfter = openSocket(base, ada.token);
  const boxAfter = listen(wsAfter);
  await new Promise((resolve) => wsAfter.addEventListener("open", resolve));
  const welcome = await waitFor(boxAfter, 0, (m) => m.op === "welcome", "welcome after restart");
  if (!welcome.room) fail("the game did not survive the restart");
  if (welcome.room.id !== survivedId) fail("reconnected to a different room " + welcome.room.id);
  if (welcome.room.clock !== "held") fail("a restart resumed the clock: " + welcome.room.clock);
  if (welcome.room.you !== "blue") fail("seat was lost across the restart: " + welcome.room.you);
  if (welcome.room.red.username !== "Gus") fail("the other seat was lost across the restart");
  wsAfter.close();

  // ---- drop_godot: this branch carries only the browser game --------------------------
  // This block sits inside the server-suite try and records no pass of its own, so on a host with
  // no extract it is never evaluated at all: main() has already recorded the "server suite" skip
  // and returned before this try is entered. That is why a no-extract run reports 8 skips, not 9 -
  // drop_godot is the missing one. Do not "fix" the 8 by hoisting this block: the no-extract skip
  // is the early return in main(), and the godot-tree assertion is the check that would catch the
  // tree coming back. If the extract gate ever moves off the server suite, this becomes 9.
  const godotLeftovers = ["project.godot", "scenes", "scripts", "icon.svg", "icon.svg.import", "run-windows.bat"];
  for (const leftover of godotLeftovers) {
    if (existsSync(path.join(root, leftover))) fail("the Godot tree is still on the web branch: " + leftover);
  }
  if (!existsSync(path.join(root, "web", "server", "main.mjs"))) fail("dropping the Godot tree took the web server with it");
  const archive = spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/desktop-godot"], {
    cwd: root,
    encoding: "utf8",
  });
  const remotes = spawnSync("git", ["remote"], { cwd: root, encoding: "utf8" });
  const hasRemote = remotes.status === 0 && String(remotes.stdout).trim() !== "";
  if (!hasRemote) {
    // A fresh clone with no remote configured has no archive branch to point at. That is a
    // missing fixture, not a broken build: name the reason and carry on.
    recordSkip("drop_godot", "no git remote, so origin/desktop-godot cannot be checked");
  } else if (archive.status !== 0 || !String(archive.stdout).trim()) {
    fail("origin/desktop-godot is gone: the archive branch must outlive the deletion");
  }
  recordPass("server suite");
  } catch (err) {
    if (!(await noteServerExitIfAny(err))) recordFail("server suite", err);
  }

  // ---- the node tests, one file per graph node ------------------------------------------
  await runNodeTests(makeContext(base, port));
}

function cleanSuiteDir() {
  if (suiteDataDir) rmSync(suiteDataDir, { recursive: true, force: true });
}

// PB-417: only the entry point runs the suite. run-one-node.mjs imports makeContext from here, and
// an unguarded top-level main() would start a whole suite to hand one node a ctx.
// PB-419: realpath both sides. Node resolves the entry module to its real path (import.meta.url)
// while process.argv[1] keeps the path the caller typed, so a symlink to this file made the old
// path.resolve comparison false: `node <symlink-to-run.mjs>` exited 0 having run and printed
// nothing, a green that never ran.
const invokedDirectly =
  Boolean(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  try {
    await main();
    await stopServer();
    cleanSuiteDir();
    printSummary();
    if (results.failed > 0) process.exit(1);
    // PB-785 (b): a run that inherited a lowered OPENCHQ_LOAD_HEADROOM is a calibration reading,
    // not a suite verdict. It gets no WEB_OK and a non-zero exit, so a gate cannot pass on it.
    if (!webOkAllowed()) {
      console.log(floorRefusal());
      process.exit(1);
    }
    console.log("WEB_OK");
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    await stopServer();
    cleanSuiteDir();
    printSummary();
    process.exit(1);
  }
}
