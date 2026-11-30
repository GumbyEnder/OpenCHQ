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

let mod;
try {
  mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
} catch (err) {
  verdict("FAIL", err && err.message ? err.message : String(err));
  process.exit(1);
}
if (typeof mod.run !== "function") {
  verdict("FAIL", "no run(ctx) export");
  process.exit(1);
}

// The same factory the suite uses. The data dir is a pid-scoped name, created lazily by sqlite(),
// so importing the factory for a pure node leaves no directory behind.
const ctx = makeContext("", 0, { dataDir: path.join(tmpdir(), "openchq-one-node-" + process.pid) });
try {
  await mod.run(ctx);
} catch (err) {
  const why = err && err.message ? err.message : String(err);
  if (err && err.skip) {
    verdict("SKIP", why);
    process.exit(2);
  }
  verdict("FAIL", why);
  process.exit(1);
}
console.log("ONE_CTX_OK " + file);
