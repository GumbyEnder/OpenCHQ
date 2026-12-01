// Node pb431_version_source: what /api/version answers on a machine that is not Railway.
//
// The defect: versionInfo() asked build.json BEFORE git, and build.json is a committed file. Every
// loopback server (and every gate log that quoted one) therefore answered the stamp that was
// committed when the tree was last shipped - `e2e5292` on this line - while the code under it was
// something else entirely. A gate row that reads "served build e2e5292" then names a build that is
// nowhere on the machine.
//
// The rule this pins, in both directions, from two servers this file starts itself:
//   1. Railway (RAILWAY_GIT_COMMIT_SHA present): answers that sha, source "railway", and the payload
//      is EXACTLY the three keys it has always had. A Railway deploy already names the pushed
//      commit, so there is no stale stamp to report - adding one would change the live answer.
//   2. No Railway, real checkout: answers `git rev-parse HEAD`, source "git", and - because the
//      committed stamp disagrees with the code - carries it in a separate `stamp` field instead of
//      letting it answer as the build.
//   3. If the tree has no readable HEAD either, build.json is still the last resort (source
//      "build.json"). That arm is only claimed when this file can make git unreadable, which a
//      worktree cannot do, so it is graded by reading the order in main.mjs - named here, not
//      counted as a pass.
export const name = "pb431_version_source";

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const RAILWAY_SHA = "0123456789abcdef0123456789abcdef01234567";

function fail(message) {
  throw new Error(message);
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

function startServer(port, dataDir, extraEnv) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir };
    // The two variables that decide the answer must be the ones this file sets, never inherited.
    delete env.OPENCHQ_COMMIT;
    delete env.RAILWAY_GIT_COMMIT_SHA;
    Object.assign(env, extraEnv);
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 8000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

async function stopServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const pid = child.pid;
  await new Promise((resolve) => {
    child.once("exit", resolve);
    try {
      process.kill(pid, "SIGTERM");
    } catch (err) {
      if (err.code === "ESRCH") resolve();
      else throw err;
    }
    setTimeout(() => {
      try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
      resolve();
    }, 2000);
  });
}

async function answer(extraEnv) {
  const port = await freePort();
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb431-"));
  let child = null;
  try {
    child = await startServer(port, dataDir, extraEnv);
    const res = await fetch("http://127.0.0.1:" + port + "/api/version");
    if (res.status !== 200) fail("/api/version status " + res.status);
    return await res.json();
  } finally {
    await stopServer(child);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

export async function run(ctx) {
  const stamp = JSON.parse(readFileSync(path.join(root, "web", "data", "build.json"), "utf8"));
  const stampCommit = String(stamp.commit || "").trim();
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  if (git.status !== 0) ctx.skip("this tree has no readable git HEAD to compare the stamp against");
  const head = String(git.stdout || "").trim();
  if (!/^[0-9a-f]{40}$/.test(head)) fail("git rev-parse HEAD did not name a sha: " + JSON.stringify(head));

  // 1. The Railway path, byte for byte the answer live gives.
  const rail = await answer({ RAILWAY_GIT_COMMIT_SHA: RAILWAY_SHA });
  if (rail.source !== "railway") fail("with RAILWAY_GIT_COMMIT_SHA set the source is " + JSON.stringify(rail.source) + ", not railway");
  if (rail.commit !== RAILWAY_SHA) fail("the railway answer names " + JSON.stringify(rail.commit) + ", not the deployed sha");
  if (rail.short !== RAILWAY_SHA.slice(0, 7)) fail("railway short is " + JSON.stringify(rail.short));
  const railKeys = Object.keys(rail).sort().join(",");
  if (railKeys !== "commit,short,source") {
    fail("the railway answer's keys moved: " + railKeys + " - live /api/version must stay commit/short/source");
  }

  // 2. No Railway on a real checkout: git HEAD wins, the stamp rides beside it.
  const local = await answer({});
  if (local.source !== "git") fail("on a checkout with no Railway env the source is " + JSON.stringify(local.source) + ", not git (the committed stamp still answers as the build: " + JSON.stringify(local.commit) + ")");
  if (local.commit !== head) fail("the git answer names " + JSON.stringify(local.commit) + ", not HEAD " + head);
  if (local.short !== head.slice(0, 7)) fail("git short is " + JSON.stringify(local.short) + ", not " + head.slice(0, 7));
  if (stampCommit && stampCommit !== head) {
    if (!local.stamp || local.stamp.commit !== stampCommit) {
      fail("the committed stamp " + stampCommit.slice(0, 7) + " is not reported in its own field: " + JSON.stringify(local.stamp));
    }
    if (local.commit === local.stamp.commit) fail("the stale stamp is answering as the build again");
  } else if ("stamp" in local) {
    fail("the tree's stamp agrees with HEAD (" + head.slice(0, 7) + ") but a stale stamp was still reported: " + JSON.stringify(local.stamp));
  }

  // The source order itself, so arm 3 above is named and not assumed.
  const main = readFileSync(path.join(root, "web", "server", "main.mjs"), "utf8");
  const at = (needle) => main.indexOf(needle);
  const order = [
    at('process.env.OPENCHQ_COMMIT'),
    at('process.env.RAILWAY_GIT_COMMIT_SHA'),
    at('spawnSync("git", ["rev-parse", "HEAD"]'),
    at('source = "build.json"'),
  ];
  if (order.some((n) => n < 0)) fail("versionInfo lost one of its four sources: " + JSON.stringify(order));
  if (!(order[0] < order[1] && order[1] < order[2] && order[2] < order[3])) {
    fail("versionInfo asks its sources out of order (env, railway, git, build.json): " + JSON.stringify(order));
  }
}
