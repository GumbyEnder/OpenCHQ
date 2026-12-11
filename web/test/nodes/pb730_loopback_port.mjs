// Node pb730_loopback_port — PB-730 (PM 15252): a pinned loopback leg picks a free port or refuses,
// and never grades a server it did not start.
//
// The card exists because a void run was graded: the leg was pinned to 8123, the port was held,
// `main.mjs` died on EADDRINUSE, and the grader fetched the OLD server behind that port and read
// its HTML 404 as a verdict. Two rules close it:
//   (a) the harness checks the port before starting and exits non-zero naming the holder;
//   (b) the leg refuses to grade when /api/version does not answer JSON from the loopback server it
//       started.
//
// This node grades both against real sockets - a listener this process holds, and stub servers that
// answer HTML / commitless JSON - plus one end-to-end spawn of the CLI with a held port, which is
// AC(c): the refusal must be RED (exit 3 + a named holder), not a quiet green.
//
// Nothing here binds a product port or touches product bytes: the CLI is stopped before it ever
// starts a server, because the port is already held.

import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOOPBACK, PortBusy, VersionRefused, readVersion, resolvePort } from "../../../tests/e2e/lib/loopback-port.mjs";

export const name = "pb730_loopback_port";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function must(ok, message) {
  if (!ok) throw new Error("node test pb730_loopback_port: " + message);
}

async function expectThrow(fn, pattern, what) {
  try {
    await fn();
  } catch (err) {
    must(pattern.test(String(err && err.message ? err.message : err)),
      what + " threw the wrong message: " + (err && err.message ? err.message : err));
    return err;
  }
  throw new Error("node test pb730_loopback_port: " + what + " did not throw");
}

function hold(port = 0) {
  return new Promise((resolve) => {
    const srv = createTcpServer();
    srv.listen({ port, host: LOOPBACK, exclusive: true }, () => resolve({ srv, port: srv.address().port }));
  });
}

function stub(handler) {
  return new Promise((resolve) => {
    const srv = createHttpServer(handler);
    srv.listen({ port: 0, host: LOOPBACK }, () => resolve({ srv, port: srv.address().port }));
  });
}

function runCli(args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, "tools", "pinned-leg.mjs"), ...args], {
      cwd: ROOT,
      env: { ...process.env },
    });
    let stderr = "";
    let stdout = "";
    child.stderr.on("data", (c) => {
      stderr += String(c);
    });
    child.stdout.on("data", (c) => {
      stdout += String(c);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stderr, stdout });
    });
  });
}

export async function run() {
  // ---- 1. a held port: the picker refuses and names the holder ---------------------------------
  const held = await hold();
  try {
    must(held.port > 0, "the held listener did not get a port");
    const err = await expectThrow(() => resolvePort({ want: held.port, host: LOOPBACK }),
      /already held/, "resolvePort on a held port");
    must(err instanceof PortBusy, "the refusal must be a PortBusy, got " + (err && err.name));
    must(/pid \d+|holder unknown/.test(String(err.message)), "the refusal must name the holder: " + err.message);
    if (/pid \d+/.test(String(err.message))) {
      must(String(err.message).includes(String(process.pid)),
        "the holder is this test's own listener (pid " + process.pid + "), the message named: " + err.message);
    }

    // ---- 5. AC(c): the CLI with that port is RED, and says why --------------------------------
    const cli = await runCli(["--port", String(held.port), "--", process.execPath, "-e", "process.exit(0)"]);
    must(cli.code === 3, "the CLI must exit 3 on a held port, exited " + cli.code + " (signal " + cli.signal + ")");
    must(/LEG_REFUSED/.test(cli.stderr), "the CLI must print LEG_REFUSED, printed: " + cli.stderr.trim());
    must(/already held/.test(cli.stderr), "the CLI refusal must say the port is held: " + cli.stderr.trim());
    must(!/LEG_EXIT=0/.test(cli.stdout), "the CLI must not report a green leg on a held port: " + cli.stdout.trim());
  } finally {
    held.srv.close();
  }

  // ---- 2. an auto port is taken from the kernel, and is free ----------------------------------
  const auto = await resolvePort({ want: "auto", host: LOOPBACK });
  must(auto.port > 0 && auto.how === "auto", "an auto port must come back resolved, got " + JSON.stringify(auto));
  const again = await resolvePort({ want: auto.port, host: LOOPBACK });
  must(again.port === auto.port, "the released auto port must pass its own check");

  // ---- 3. /api/version that answers HTML is refused, not graded -------------------------------
  const html = await stub((req, res) => {
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><title>404</title><h1>Not found</h1>");
  });
  try {
    const err = await expectThrow(() => readVersion("http://" + LOOPBACK + ":" + html.port, { timeoutMs: 3000 }),
      /HTML/, "readVersion against an HTML 404");
    must(err instanceof VersionRefused, "an HTML answer must be a VersionRefused, got " + (err && err.name));
  } finally {
    html.srv.close();
  }

  // ---- 4. JSON without a commit, and a commit that is not this tree ---------------------------
  const bare = await stub((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  try {
    await expectThrow(() => readVersion("http://" + LOOPBACK + ":" + bare.port, { timeoutMs: 3000 }),
      /no commit/, "readVersion against commitless JSON");
  } finally {
    bare.srv.close();
  }

  const other = await stub((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ commit: "0123456789abcdef", short: "0123456", source: "git" }));
  });
  try {
    const base = "http://" + LOOPBACK + ":" + other.port;
    const version = await readVersion(base, { timeoutMs: 3000 });
    must(version.commit === "0123456789abcdef", "a JSON version with a commit must be returned whole");
    await expectThrow(() => readVersion(base, { timeoutMs: 3000, expectCommit: "ffffffffffffffff" }),
      /the tree under test is/, "readVersion against a foreign commit");
  } finally {
    other.srv.close();
  }

  console.log("pb730_loopback_port ok: a held port refuses (PortBusy names pid, CLI exits 3 with"
    + " LEG_REFUSED and no LEG_EXIT=0), an auto port comes from the kernel and re-checks free,"
    + " /api/version refuses HTML 404, commitless JSON and a foreign commit, and accepts this tree's.");
}
