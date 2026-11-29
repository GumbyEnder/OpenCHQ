// Runs ONE web/test/nodes/*.mjs with the ctx shape run.mjs passes.
//   node web/test/run-one-node.mjs <repo-root> <node-file-under-web/test/nodes>
//
// PB-382: this lived outside the tree under a host path, so the mutant battery could not run from
// a clone and would have graded whatever runner happened to sit at that path. It ships with the
// pin it runs.
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(process.argv[2] || process.cwd());
const file = process.argv[3];
if (!file) {
  console.error("usage: node web/test/run-one-node.mjs <repo-root> <node-file>");
  process.exit(64);
}
const mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
await mod.run({
  fail: (message) => {
    throw new Error(message);
  },
});
console.log("ONE_CTX_OK " + file);
