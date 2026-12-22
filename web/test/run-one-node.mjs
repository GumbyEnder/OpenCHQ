// Runs ONE web/test/nodes/*.mjs with the ctx shape run.mjs passes.
//   node web/test/run-one-node.mjs <repo-root> <node-file-under-web/test/nodes>
//
// PB-382: this lived outside the tree under a host path, so the mutant battery could not run from
// a clone and would have graded whatever runner happened to sit at that path. It ships with the
// pin it runs.
//
// PB-417: the ctx is run.mjs's own makeContext (config + skip + fail), not a bare {fail}. A pin
// that reads ctx.config (pb283_sub_hide) died here on "Cannot read properties of undefined
// (reading 'sightCells')", and a runner that counts skips could still call that ok. There is no
// server behind this runner, so base and port are empty on purpose: a node that needs the wire
// fails honestly instead of finding a stranger's port.
//
// Verdict lines, one per run, and they are the contract:
//   ONE_CTX_OK <file>            rc 0   the node ran and asserted nothing false
//   ONE_CTX_FAIL <file>: <why>   rc 1   it threw or failed, INCLUDING a throw before its first
//                                       assert - a throw is never ok and never skip
//   ONE_CTX_SKIP <file>: <why>   rc 2   the node called ctx.skip(): not a pass, and not a fail
import { rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { makeContext } from "./run.mjs";

const root = path.resolve(process.argv[2] || process.cwd());
const file = process.argv[3];
if (!file) {
  console.error("usage: node web/test/run-one-node.mjs <repo-root> <node-file>");
  process.exit(64);
}

function verdict(word, why) {
  console.error("ONE_CTX_" + word + " " + file + (why ? ": " + why : ""));
}

// PB-908 (frodo #18279): web/server/db.mjs resolves OPENCHQ_WEB_DATA || ~/.local/share/openchq
// at IMPORT time, and this runner exported nothing - so a door-level node that persists (pb903's
// createLobby pin) wrote its rooms to the real dev store, and a second consecutive run died on
// its own leftover ("The match is already over."). run.mjs guards itself (the spawned server gets
// OPENCHQ_WEB_DATA=dataDir() and cleanSuiteDir() removes it); this runner is a fresh process per
// node with an empty module cache, so the guard belongs here - before the node import can reach
// db.mjs. The dir is pid-scoped; the runner owns it only when the caller did not set
// OPENCHQ_WEB_DATA, and a caller-set dir is used as-is and never torn down. A pure node that
// never imports the server chain leaves the dir uncreated, and the teardown is a no-op on a
// missing dir.
const webDataDir = path.join(tmpdir(), "openchq-one-node-" + process.pid);
const ownsWebData = !process.env.OPENCHQ_WEB_DATA;
if (ownsWebData) process.env.OPENCHQ_WEB_DATA = webDataDir;

function teardownWebData() {
  if (ownsWebData) rmSync(webDataDir, { recursive: true, force: true });
}

let mod;
try {
  mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
} catch (err) {
  verdict("FAIL", err && err.message ? err.message : String(err));
  teardownWebData();
  process.exit(1);
}
if (typeof mod.run !== "function") {
  verdict("FAIL", "no run(ctx) export");
  teardownWebData();
  process.exit(1);
}

// The same factory the suite uses; ctx.dataDir and the store root are one pid-scoped dir.
const ctx = makeContext("", 0, { dataDir: webDataDir });
try {
  await mod.run(ctx);
} catch (err) {
  const why = err && err.message ? err.message : String(err);
  teardownWebData();
  if (err && err.skip) {
    verdict("SKIP", why);
    process.exit(2);
  }
  verdict("FAIL", why);
  process.exit(1);
}
teardownWebData();
console.log("ONE_CTX_OK " + file);
