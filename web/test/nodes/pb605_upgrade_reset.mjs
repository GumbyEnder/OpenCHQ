// pb605_upgrade_reset - a refused /ws upgrade owns its socket; a reset after the 401 must not take
// the process with it.
//
// PB-605 (PM 13546, HIGH): on the 6fbb13b tree an unsigned upgrade followed by a reset raised
// 'error' (ECONNRESET) on the raw socket AFTER socket.end() wrote the 401. Nothing was listening,
// so the uncaught error killed the server process: one packet, every live room gone. frodo
// reproduced it twice locally.
//
// The fix is an 'error' handler (and a drain) on the refusal path in web/server/main.mjs. This pin
// grades it over a real server, because the defect only exists on the raw socket: a lobby fixture
// or an HTTP fetch cannot produce the reset.
//
// What each arm names, so a mutant can red exactly one:
//   (a) control     a fresh server answers /api/version
//   (b) refusal     an unsigned upgrade a client READS is answered 401 (the sentence is unchanged)
//   (c) abort       an unsigned upgrade written and then RESET in the same tick (no read) - the
//                   measured shape: the server's refusal write fails with ECONNRESET
//   (d) same pid    the pid that owns the listening socket after the reset is the pid that owned
//                   it before the reset ("still answering" is not the claim; a restarted server
//                   answers just as well)
//   (e) signed      a signed upgrade on the SAME server upgrades and gets a welcome frame
//   (f) http        an ordinary request on that same server still answers
//   (g) 400 path    a SIGNED but malformed upgrade (no Sec-WebSocket-Key) aborted the same way -
//                   acceptWebSocket's refusal, the third socket this server ends by hand
//   (h) same pid    the pid survived that one too, unchanged, and still answers
//
// WHY THE CHILD IS SUPERVISED (PM 13564/13562: "a restarted server would pass 'alive'").
// The pin runs main.mjs under a 250 ms respawner so that a restart is a state this pin can actually
// reach. Without one, a killed server leaves child.exitCode set and a same-pid arm could never fire:
// the assertion would be true by construction. With it, the unfixed tree answers every liveness
// probe from a NEW process after the reset, and only the pid arm tells the restart apart from a
// survivor. The pid is read out of /proc (the owner of the listening socket), not out of the pin's
// own spawn handle, so it is a measurement rather than bookkeeping.
//
// (c) must not wait for the 401: a client that reads the response first lets the server finish the
// close, and the reset then hits a dead socket - measured on the unfixed tree, that shape passes
// the pin and proves nothing. The RST has to race the refusal write.
// Arms (d)-(f) are the sentence the card is about: after the abort the server must still answer.
// The child's stderr is quoted on failure, so a red run names the crash instead of a timeout.

import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { createServer as createNetServer, connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb605_upgrade_reset";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WS_KEY = "dGhlIHNhbXBsZSBub25jZQ==";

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

function upgradeRequest(cookie, withKey = true) {
  return (
    "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
    (withKey ? "Sec-WebSocket-Key: " + WS_KEY + "\r\n" : "") + "Sec-WebSocket-Version: 13\r\n" +
    (cookie ? "Cookie: openchq_session=" + cookie + "\r\n" : "") + "\r\n"
  );
}

// A client that READS the refusal: proves the sentence is still 401 after the fix.
function readRefusal(port, waitMs) {
  return new Promise((resolve) => {
    let buf = "";
    const client = connect(port, "127.0.0.1", () => client.write(upgradeRequest("")));
    const finish = () => resolve(buf.slice(0, 120));
    const timer = setTimeout(() => { client.destroy(); finish(); }, waitMs);
    client.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (buf.includes("\r\n\r\n")) {
        clearTimeout(timer);
        client.end();
        finish();
      }
    });
    client.on("error", () => { clearTimeout(timer); finish(); });
    client.on("close", () => { clearTimeout(timer); finish(); });
  });
}

// The measured shape: send the upgrade and RESET in the same tick, without reading.
// The request bytes reach the server, the server writes the 401 into a stream the peer already
// aborted, and on the unfixed tree that write raises an uncaught ECONNRESET and exits the process.
function abortUpgrade(port, waitMs, cookie = "", withKey = true) {
  return new Promise((resolve) => {
    const client = connect(port, "127.0.0.1", () => {
      client.write(upgradeRequest(cookie, withKey));
      try { client.resetAndDestroy(); } catch { /* already gone */ }
      resolve();
    });
    client.on("error", () => { /* the aborting client's own error is not the subject */ });
    setTimeout(resolve, waitMs);
  });
}

// A signed upgrade over the same server: 101 plus the server's welcome frame.
function signedUpgrade(port, token, waitMs) {
  return new Promise((resolve) => {
    let buf = "";
    let status = "";
    const client = connect(port, "127.0.0.1", () => client.write(upgradeRequest(token)));
    const timer = setTimeout(() => {
      client.destroy();
      resolve({ status, welcome: /"op"\s*:\s*"welcome"/.test(buf) });
    }, waitMs);
    client.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const head = buf.indexOf("\r\n\r\n");
      if (!status && head >= 0) status = buf.slice(0, buf.indexOf("\r\n"));
      if (head >= 0 && /"op"\s*:\s*"welcome"/.test(buf.slice(head))) {
        clearTimeout(timer);
        client.destroy();
        resolve({ status, welcome: true });
      }
    });
    client.on("error", (err) => {
      clearTimeout(timer);
      resolve({ status, welcome: false, error: err && err.message ? err.message : String(err) });
    });
  });
}

// The pid that owns the listening socket, read out of /proc: an identity the pin did not hand the
// server and a restarted server cannot keep. Returns null when no process is listening yet.
function listenOwnerPid(port) {
  const want = port.toString(16).toUpperCase().padStart(4, "0");
  let inode = null;
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text = "";
    try { text = readFileSync(file, "utf8"); } catch { continue; }
    for (const line of text.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 10 || cols[3] !== "0A") continue; // 0A = LISTEN
      if (!cols[1].endsWith(":" + want)) continue;
      inode = cols[9];
      break;
    }
    if (inode) break;
  }
  if (!inode) return null;
  const needle = "socket:[" + inode + "]";
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let fds = [];
    try { fds = readdirSync("/proc/" + entry + "/fd"); } catch { continue; }
    for (const fd of fds) {
      try {
        if (readlinkSync("/proc/" + entry + "/fd/" + fd) === needle) return Number(entry);
      } catch { /* the fd closed under us */ }
    }
  }
  return null;
}

// The respawner described in the header: main.mjs, restarted 250 ms after an exit until SIGTERM.
const SUPERVISOR = [
  'const { spawn } = require("node:child_process");',
  "let kid = null;",
  "let stopping = false;",
  "function boot() {",
  '  kid = spawn(process.execPath, ["web/server/main.mjs"], { env: process.env, stdio: ["ignore", "inherit", "inherit"] });',
  '  kid.on("exit", () => { if (!stopping) setTimeout(boot, 250); });',
  "}",
  'process.on("SIGTERM", () => { stopping = true; if (kid) { try { kid.kill("SIGKILL"); } catch {} } process.exit(0); });',
  'process.on("exit", () => { if (kid) { try { kid.kill("SIGKILL"); } catch {} } });',
  "boot();",
].join("\n");

async function startServer(port, dataDir, stderrTail) {
  const child = spawn(process.execPath, ["-e", SUPERVISOR], {
    cwd: root,
    env: {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const collect = (chunk) => {
    stderrTail.text = (stderrTail.text + chunk.toString("utf8")).slice(-4000);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const started = Date.now();
  while (Date.now() - started < 25000) {
    if (child.exitCode !== null) {
      throw new Error("the server exited before it answered (code " + child.exitCode + "): " + stderrTail.text.slice(-800));
    }
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/api/version");
      if (res.ok && listenOwnerPid(port)) return child;
    } catch {
      /* still booting */
    }
    await sleep(120);
  }
  throw new Error("the server did not answer on " + port + ": " + stderrTail.text.slice(-800));
}

async function register(port, username, password) {
  const res = await fetch("http://127.0.0.1:" + port + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (res.status !== 200) {
    throw new Error("registration refused (" + res.status + "): " + (await res.text()).slice(0, 300));
  }
  const cookie = String(res.headers.get("set-cookie") || "");
  const hit = /openchq_session=([^;]+)/.exec(cookie);
  if (!hit) throw new Error("registration did not set a session cookie: " + cookie.slice(0, 200));
  return hit[1];
}

export async function run({ fail } = {}) {
  const boom = fail || ((message) => {
    throw new Error(name + ": " + message);
  });
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb605-"));
  const stderrTail = { text: "" };
  let child = null;
  let port = null;
  let pidBefore = null;
  try {
    port = await freePort();
    child = await startServer(port, dir, stderrTail);

    // ---- (a) control: the server answered before anything aborted --------------------------
    const first = await fetch("http://127.0.0.1:" + port + "/api/version");
    if (!first.ok) boom("(a): the server was not answering before the abort: " + first.status);
    pidBefore = listenOwnerPid(port);
    if (!pidBefore) boom("(a): no process owns the listening socket before the abort");

    const token = await register(port, "pb605.player@one.example", "pb605-password");

    // ---- (b) the refusal sentence is unchanged for a client that reads it -----------------
    const refusal = await readRefusal(port, 3000);
    if (!/^HTTP\/1\.1 401/.test(refusal)) {
      boom("(b): an unsigned upgrade was not answered with 401 (read " + JSON.stringify(refusal) + ")");
    }

    // ---- (c) the abort: unsigned upgrade, then RST in the same tick ------------------------
    await abortUpgrade(port, 3000);

    // The PID is a process, not a socket: give the RST a moment to be delivered and read.
    await sleep(700);

    // ---- (d) same pid: the process serving the port after the reset is the one that served it
    // before. `child` is the supervisor, so a restart shows up here as a new pid and nothing else:
    // the supervisor is alive, the port answers, and (e)-(f) below would all pass. ------------
    if (child.exitCode !== null) {
      boom("(d): the supervisor for the server exited after the reset (exit code " + child.exitCode + "): " + stderrTail.text.slice(-800));
    }
    try {
      process.kill(child.pid, 0);
    } catch (err) {
      boom("(d): the supervisor is gone after the abort: " + (err && err.message ? err.message : String(err)));
    }
    const pidAfter = listenOwnerPid(port);
    if (!pidAfter) boom("(d): no process owns the listening socket after the reset (the server did not come back)");
    if (pidAfter !== pidBefore) {
      boom("(d): the server is a DIFFERENT process after the reset: pid " + pidBefore + " -> " + pidAfter +
        " - it restarted instead of surviving: " + stderrTail.text.slice(-800));
    }

    // ---- (e) signed: a real socket on the SAME server still upgrades -----------------------
    const signed = await signedUpgrade(port, token, 8000);
    if (!/^HTTP\/1\.1 101/.test(signed.status)) {
      boom("(e): a signed upgrade on the same server did not upgrade (status " + JSON.stringify(signed.status) +
        ", error " + JSON.stringify(signed.error || "") + ", exit " + child.exitCode + "): " + stderrTail.text.slice(-800));
    }
    if (!signed.welcome) boom("(e): the signed socket never got a welcome frame");

    // ---- (f) http: and the plain request path is still there -------------------------------
    const after = await fetch("http://127.0.0.1:" + port + "/api/version");
    if (!after.ok) boom("(f): an ordinary request after the abort answered " + after.status);
    if (child.exitCode !== null) boom("(f): the server died after serving the signed socket");

    // ---- (g) the third refusal path: signed session, malformed upgrade ---------------------
    await abortUpgrade(port, 3000, token, false);
    await sleep(700);

    // ---- (h) same pid again, and still answering -----------------------------------------
    if (child.exitCode !== null) {
      boom("(h): the supervisor exited after the malformed upgrade's reset (exit code " + child.exitCode + "): " +
        stderrTail.text.slice(-800));
    }
    const pidAgain = listenOwnerPid(port);
    if (!pidAgain) boom("(h): no process owns the listening socket after the 400-path abort");
    if (pidAgain !== pidBefore) {
      boom("(h): the server is a DIFFERENT process after the 400-path reset: pid " + pidBefore + " -> " + pidAgain +
        " - it restarted instead of surviving: " + stderrTail.text.slice(-800));
    }
    const last = await fetch("http://127.0.0.1:" + port + "/api/version");
    if (!last.ok) boom("(h): an ordinary request after the 400-path abort answered " + last.status);
  } finally {
    if (child && child.exitCode === null) {
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
      await sleep(300);
      try { child.kill("SIGKILL"); } catch { /* already gone */ }
    }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a temp dir is not evidence */ }
  }
}
