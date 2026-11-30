#!/usr/bin/env node
// PB-419 probe: run.mjs must run the suite when it is reached through a symlink.
//
// Node resolves the entry module to its real path, so import.meta.url names the real file while
// process.argv[1] keeps the path the caller typed. Before PB-419 the entry guard compared
// path.resolve(argv[1]) to fileURLToPath(import.meta.url), which is false for a symlink: the
// process exited 0 having run nothing and printed nothing - a green that never ran.
//
// Usage: node web/test/probes/pb419_symlink_probe.mjs [--expect-passed=<n>] [--keep]
// Inherits OPENCHQ_DATA (and every other env var) from the caller, runs from a temp cwd so the
// probe also proves the suite does not depend on being started inside the repo.
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ARM = "(a) node <symlink-to-run.mjs> runs the suite and prints the summary";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const runner = path.join(root, "web", "test", "run.mjs");

const argv = process.argv.slice(2);
let expectPassed = null;
let keep = false;
for (const arg of argv) {
  if (arg.startsWith("--expect-passed=")) {
    expectPassed = Number(arg.slice("--expect-passed=".length));
    if (!Number.isInteger(expectPassed) || expectPassed <= 0) {
      console.error("bad --expect-passed: " + arg);
      process.exit(64);
    }
  } else if (arg === "--keep") {
    keep = true;
  } else {
    console.error("unknown argument: " + arg);
    process.exit(64);
  }
}

const failures = [];
const fail = (detail) => failures.push("FAIL " + ARM + " :: " + detail);

const linkDir = mkdtempSync(path.join(tmpdir(), "pb419-link-"));
const link = path.join(linkDir, "run.mjs");
let rc = null;
let out = "";
try {
  symlinkSync(runner, link);
  const proc = spawnSync(process.execPath, [link], {
    cwd: linkDir,
    env: process.env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 20 * 60 * 1000,
  });
  rc = proc.status === null ? -1 : proc.status;
  out = (proc.stdout || "") + (proc.stderr || "");
} finally {
  if (!keep) rmSync(linkDir, { recursive: true, force: true });
}

const summaryLine = (out.match(/^node tests: \d+ passed, \d+ failed, \d+ skipped$/m) || [null])[0];
const summary = summaryLine ? summaryLine.match(/^node tests: (\d+) passed, (\d+) failed, (\d+) skipped$/) : null;
const okLines = out.split("\n").filter((line) => line.startsWith("node test ok: ")).length;

const started = okLines > 0 || Boolean(summary);
if (!started) {
  // The regression this probe exists for: the guard is false for a symlink, so node exits 0
  // without starting anything (only import-time warnings land on stderr). That is one verdict,
  // not a pile of dependent ones.
  fail("the suite never started (rc=" + rc + ", " + Buffer.byteLength(out) +
    " bytes, 0 'node test ok:' lines and no summary) - the entry guard did not fire for a symlink");
} else {
  if (rc !== 0) fail("the symlink run exited " + rc + ", not 0");
  if (!summary) {
    fail("no 'node tests: N passed, N failed, N skipped' summary in the symlink run's output");
  } else {
    if (summary[2] !== "0") fail("the symlink run reported " + summary[2] + " failed");
    if (summary[3] !== "0") fail("the symlink run reported " + summary[3] + " skipped");
    if (okLines !== Number(summary[1])) {
      fail("the summary claims " + summary[1] + " passed but the run printed " + okLines + " 'node test ok:' lines");
    }
    if (expectPassed !== null && Number(summary[1]) !== expectPassed) {
      fail("expected " + expectPassed + " passed, the symlink run reported " + summary[1]);
    }
  }
  if (!out.split("\n").includes("WEB_OK")) fail("WEB_OK is missing from the symlink run's output");
}

console.log(
  "PB419_SYMLINK_PROBE link=" + link + " -> " + runner + " cwd=" + linkDir +
  " rc=" + rc + " bytes=" + Buffer.byteLength(out) + " ok_lines=" + okLines +
  " summary=" + JSON.stringify(summaryLine) + (expectPassed === null ? "" : " expect_passed=" + expectPassed)
);
for (const line of failures) console.log(line);
if (failures.length === 0) {
  console.log("PB419_PROBE_OK");
  process.exit(0);
}
console.log("PB419_PROBE_FAIL - " + failures.length + " failed check" + (failures.length === 1 ? "" : "s"));
process.exit(1);
