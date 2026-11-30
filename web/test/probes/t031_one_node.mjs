#!/usr/bin/env node
// T-031 probe: run ONE web/test/nodes module against a live server, the way the suite's runner does.
//
// Why this exists: t031_leaderboard.mjs reads /api/leaderboard over HTTP, so it cannot run through
// run-one-node.mjs (which deliberately has no server behind it). The mutant battery needs to drive
// that one node without paying for the 297-test suite each row.
//
// Usage: node web/test/probes/t031_one_node.mjs <root> <base> <node-file>
// Prints the node's own PASS/FAIL lines; the last line is T031_NODE_OK or T031_NODE_FAIL <n>.
import path from "node:path";
import { pathToFileURL } from "node:url";

const [root, base, file] = process.argv.slice(2);
if (!root || !base || !file) {
  console.error("usage: node web/test/probes/t031_one_node.mjs <root> <base> <node-file>");
  process.exit(64);
}

const mod = await import(pathToFileURL(path.join(root, "web/test/nodes", file)).href);
if (typeof mod.run !== "function") {
  console.log("FAIL (harness): " + file + " does not export run()");
  console.log("T031_NODE_FAIL 1");
  process.exit(1);
}

let failed = 0;
const fail = (message) => {
  failed += 1;
  console.log("FAIL " + message);
};
try {
  await mod.run({ fail, base, root });
} catch (err) {
  failed += 1;
  console.log("FAIL (harness): the node threw before its verdict: " + (err && err.stack ? err.stack : err));
}
console.log(failed === 0 ? "T031_NODE_OK" : "T031_NODE_FAIL " + failed);
process.exit(failed === 0 ? 0 : 1);
