#!/usr/bin/env node
// PB-730 — run a pinned loopback leg, or refuse. Never grade a port you did not bind.
//
//   node tools/pinned-leg.mjs [--port N|auto] [--data DIR] [--node web/server/main.mjs] \
//                             [--timeout MS] [--server-log PATH] -- <leg command ...>
//
// --server-log (PB-798): append every chunk the child server writes to stdout to PATH, and hand the
// leg the path in OPENCHQ_SERVER_LOG. Before this, `watchForListen` was the only reader of that pipe
// and it detaches when the listen line arrives, so nothing drained the child's stdout and a leg could
// not read the server's own `bot … air …` lines from it. The tee is a second, permanent listener; the
// watch still owns only its own handler, so neither removes the other. stderr goes to PATH + ".err",
// keeping the air lines in a file whose every line is stdout.
//
// What it refuses (each with its own exit code, and a line a log can be read from):
//   3  the port handed to us is already held (names the holder: ss, then lsof)
//   4  the child server never bound it (EADDRINUSE inside the child, boot crash, wrong listen line)
//   5  /api/version did not answer JSON with this tree's commit from the child we started
//   6  the child died while the leg was running (a verdict measured against a corpse is void)
// Whatever the leg exits with is this script's exit when none of the above happened.
//
// The point is the difference between "the leg ran" and "the leg ran against the server I started":
// before this, a taken port left the grader talking to whoever already owned it, and an HTML 404
// from that server graded as a result.

import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LOOPBACK, PortBusy, VersionRefused, readVersion, resolvePort, watchForListen,
} from "../tests/e2e/lib/loopback-port.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parse(argv) {
  const opts = { port: "auto", data: null, node: "web/server/main.mjs", timeout: 30000, serverLog: null, leg: [] };
  let i = 0;
  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      i += 1;
      break;
    }
    if (arg === "--port") opts.port = argv[++i];
    else if (arg === "--data") opts.data = argv[++i];
    else if (arg === "--node") opts.node = argv[++i];
    else if (arg === "--timeout") opts.timeout = Number(argv[++i]);
    else if (arg === "--server-log") opts.serverLog = argv[++i];
    else break;
  }
  opts.leg = argv.slice(i);
  return opts;
}

function headCommit() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

function refuse(code, message) {
  console.error("LEG_REFUSED: " + message);
  process.exit(code);
}

async function main() {
  const opts = parse(process.argv.slice(2));
  if (!opts.leg.length) refuse(2, "no leg command (usage: node tools/pinned-leg.mjs [--port N|auto] -- <cmd ...>)");

  let resolved;
  try {
    resolved = await resolvePort({ want: opts.port, host: LOOPBACK });
  } catch (err) {
    if (err instanceof PortBusy) {
      refuse(3, err.message + " - refusing to start a second server behind it (ss: the holder is "
        + (err.holder || "unknown") + ")");
    }
    throw err;
  }
  const port = resolved.port;
  const base = "http://" + LOOPBACK + ":" + port;
  const data = opts.data || path.join(process.env.TMPDIR || os.tmpdir(), "openchq-pinned-leg");
  if (opts.data === "fresh") rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });

  console.log("LEG_PORT=" + port + " (how=" + resolved.how + ")");
  const serverLog = opts.serverLog ? path.resolve(opts.serverLog) : null;
  if (serverLog) {
    mkdirSync(path.dirname(serverLog), { recursive: true });
    writeFileSync(serverLog, "");
    console.log("LEG_SERVER_LOG=" + serverLog);
  }
  const child = spawn(process.execPath, [opts.node], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: LOOPBACK,
      OPENCHQ_DATA: data,
      OPENCHQ_DEBUG: process.env.OPENCHQ_DEBUG || "1",
      OPENCHQ_TEST_TOKEN: process.env.OPENCHQ_TEST_TOKEN || "pinned-leg-token",
      OPENCHQ_COMMIT: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  console.log("LEG_PID=" + child.pid);
  // PB-798: drain the child's pipes for the whole run. `watchForListen` detaches after the listen
  // line, so without this the server's own `bot …` lines were written into a pipe nobody read.
  if (serverLog) {
    const outLog = createWriteStream(serverLog, { flags: "a" });
    const errLog = createWriteStream(serverLog + ".err", { flags: "a" });
    child.stdout.on("data", (chunk) => outLog.write(chunk));
    child.stderr.on("data", (chunk) => errLog.write(chunk));
    child.once("exit", () => {
      outLog.end();
      errLog.end();
    });
  }

  let exited = null;
  child.once("exit", (code, signal) => {
    exited = { code, signal };
  });

  try {
    await watchForListen(child, port, LOOPBACK, opts.timeout);
    const version = await readVersion(base, { timeoutMs: opts.timeout, expectCommit: headCommit() });
    console.log("LEG_VERSION=" + JSON.stringify(version));
    if (exited) throw new VersionRefused("the child exited (code " + exited.code + ") right after answering");
  } catch (err) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
    refuse(4 + (err instanceof VersionRefused && /api\/version/.test(err.message) ? 1 : 0), err.message);
  }

  const leg = spawn(opts.leg[0], opts.leg.slice(1), {
    cwd: ROOT,
    env: {
      ...process.env,
      BASE: base,
      PORT: String(port),
      OPENCHQ_DATA: data,
      // The leg registers its throwaway account with the same token the child was started with.
      OPENCHQ_TEST_TOKEN: process.env.OPENCHQ_TEST_TOKEN || "pinned-leg-token",
      ...(serverLog ? { OPENCHQ_SERVER_LOG: serverLog } : {}),
    },
    stdio: "inherit",
  });
  const code = await new Promise((resolve) => leg.once("exit", (c, s) => resolve(c === null ? s : c)));
  if (exited) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
    refuse(6, "the server exited (code " + exited.code + ") while the leg was running - the verdict is void, not green");
  }
  try {
    child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
  console.log("LEG_EXIT=" + code + " base=" + base);
  process.exit(typeof code === "number" ? code : 1);
}

main().catch((err) => refuse(1, err && err.stack ? err.stack : String(err)));
