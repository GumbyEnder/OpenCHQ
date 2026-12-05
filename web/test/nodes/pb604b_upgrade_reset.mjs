// pb604b_upgrade_reset - a refused websocket upgrade must not kill the server.
//
// PB-604b (found while grading PB-604, measured on the 6fbb13b tree): main.mjs answered an unsigned
// /ws upgrade with `socket.end("HTTP/1.1 401 ...")` on a raw socket that nothing was reading and
// nothing was listening to. A peer that resets instead of reading that refusal raises 'error' on
// that socket, and an uncaught 'error' on a socket takes the PROCESS down. One packet, no session:
// the live game goes away and every war in it drops. The same refusal is written for an upgrade to
// a path other than /ws, so the 404 arm is graded too.
//
// This pin spawns the real server, does the packet, and reads /api/version afterwards. A process
// that survived answers 200; a dead one answers nothing. What breaks if the refusal path is put
// back to a bare socket.end (the mutant): both arms below go red on "the server is still up".

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

export const name = "pb604b_upgrade_reset";

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function version(port) {
  try {
    const res = await fetch("http://127.0.0.1:" + port + "/api/version", { signal: AbortSignal.timeout(1500) });
    return res.status;
  } catch {
    return 0;
  }
}

// One upgrade, then a reset instead of reading the refusal.
function refusedUpgradeReset(port, target) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port }, () => {
      socket.write(
        "GET " + target + " HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      );
      setTimeout(() => { socket.resetAndDestroy(); resolve(); }, 20);
    });
    socket.on("error", () => resolve());
  });
}

export async function run({ fail } = {}) {
  const boom = fail || ((message) => { throw new Error(name + ": " + message); });
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb604b-"));
  const port = await freePort();
  const server = spawn(process.execPath, [path.join("web", "server", "main.mjs")], {
    cwd: path.resolve(process.cwd()),
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", OPENCHQ_WEB_DATA: dir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  server.stdout.on("data", (c) => { out += c; });
  server.stderr.on("data", (c) => { out += c; });
  let died = null;
  server.on("exit", (code, signal) => { died = { code, signal }; });
  try {
    // Ready = /api/version answers 200 (the tree can be told to listen on a busy port, and that is
    // a different failure than this one).
    let ready = false;
    for (let i = 0; i < 120 && !ready && !died; i += 1) {
      await wait(100);
      if (await version(port) === 200) ready = true;
    }
    if (!ready) boom("the server never came up on port " + port + ": " + out.slice(-400));

    // ---- (a) an unsigned upgrade, reset before the 401 is read -------------------------------
    await refusedUpgradeReset(port, "/ws");
    await wait(400);
    if (died) boom("(a) an unsigned upgrade that reset killed the server: " + JSON.stringify(died));
    if (await version(port) !== 200) boom("(a) the server stopped answering after an unsigned upgrade reset");

    // ---- (b) the same on an upgrade to a path that is not /ws -------------------------------
    await refusedUpgradeReset(port, "/not-the-socket");
    await wait(400);
    if (died) boom("(b) an upgrade to another path that reset killed the server: " + JSON.stringify(died));
    if (await version(port) !== 200) boom("(b) the server stopped answering after a 404 upgrade reset");

    // ---- (c) a real session still works afterwards ------------------------------------------
    const reg = await fetch("http://127.0.0.1:" + port + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "pb604b_" + port, password: "pb604b-pass" }),
    }).catch(() => null);
    if (!reg || reg.status !== 200) boom("(c) the server no longer takes a registration after the resets");
  } finally {
    try { server.kill("SIGKILL"); } catch { /* already gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
}
