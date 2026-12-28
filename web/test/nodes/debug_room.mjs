// #4289: the room dump that diagnoses a stall is also a way to hand the server's whole match
// state to anyone who asks. So the endpoint exists only behind OPENCHQ_DEBUG, and with the flag
// absent it is a plain 404 -- the same answer an unknown path gets, so a public host does not
// even advertise that the route is there.
//
// This node pins both halves of that gate:
//   1. the harness server (no OPENCHQ_DEBUG) answers 404 with "debug is off" -- the default;
//   2. a server started with OPENCHQ_DEBUG=1 answers 404 with "no such room" for an id that is
//      not in its table, and 200-shaped JSON only for a room it actually holds. The second
//      phrase is the proof the flag was read: without it the handler never looks at the id.
//
// It does not open a match: the payload shape belongs to lobby.debugRoom, and the point here is
// the gate, not the dump. Read the dump contract from lobby.mjs if that changes.
export const name = "debug_room";

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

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

function startServer(port, dataDir, extraEnv) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
      ...extraEnv,
    };
    if (!extraEnv.OPENCHQ_DEBUG) delete env.OPENCHQ_DEBUG;
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 5000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

export async function run(ctx) {
  const { base, fail } = ctx;

  if (String(process.env.OPENCHQ_DEBUG || "") === "1") {
    fail("the suite is running with OPENCHQ_DEBUG=1; the default-off leg cannot be measured");
  }

  const off = await fetch(base + "/api/debug/room?id=whatever");
  const offBody = await off.json().catch(() => ({}));
  if (off.status !== 404) fail("debug room answered " + off.status + " with the flag absent");
  if (!/debug is off/.test(String(offBody.error || ""))) fail("default 404 does not say the debug route is off: " + JSON.stringify(offBody));

  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-debug-"));
  let child = null;
  try {
    const port = await freePort();
    // PB-440: the flag alone no longer opens the route - it is flag AND a test credential.
    // This host holds a fixture secret and the enabled probes send it; the bare probe proves the
    // credential is required even with the flag on.
    const token = "openchq-local-debug-room-pin-1";
    const headers = { "x-openchq-test-account": token };
    child = await startServer(port, dataDir, { OPENCHQ_DEBUG: "1", OPENCHQ_TEST_TOKEN: token });
    const onBase = "http://127.0.0.1:" + port;
    const bare = await fetch(onBase + "/api/debug/room?id=no-such-room");
    if (bare.status !== 403) fail("enabled debug route answered " + bare.status + " to a caller with no credential");
    const unknown = await fetch(onBase + "/api/debug/room?id=no-such-room", { headers });
    const unknownBody = await unknown.json().catch(() => ({}));
    if (unknown.status !== 404) fail("enabled debug route answered " + unknown.status + " for an unknown room");
    if (String(unknownBody.error || "") !== "no such room") {
      fail("enabled debug route did not reach the lookup: " + JSON.stringify(unknownBody));
    }
  } finally {
    if (child) child.kill("SIGTERM");
    rmSync(dataDir, { recursive: true, force: true });
  }
}

// PB-1025: wire-class node (census #19953, re-measured at base 3368367). First wire reach
// debug_room.mjs:68 (base); standalone under _only.mjs at base: TypeError: Failed to parse URL from undefined/api/debug/room?id=whatever. Class: server-wire.
// Declared at END-OF-FILE on purpose: a line inserted above any checked-in ledger anchor in
// this file would shift the anchor and stale the ledger (the PB-1020 EOF rule). The export is
// inert in-suite - runNodeTests never reads it - so in-suite counts cannot move; standalone,
// _only.mjs routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam) instead
// of the raw wire error.
export const requiresWire = true;
