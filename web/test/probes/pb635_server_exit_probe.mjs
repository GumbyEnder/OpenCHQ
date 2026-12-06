#!/usr/bin/env node
// PB-635 probe: kill the suite server partway through a run.
//
// Before PB-635, run.mjs kept the child's output in a local `log` string and only ever printed it
// when the server failed to START. A child that died AFTER starting left no cause on the record:
// the run degraded into N anonymous "fetch failed" lines, which is how a transient instrument
// interruption gets laundered into a gate red.
//
// The probe runs the suite with OPENCHQ_SUITE_KILL_SERVER_AT=<n> - the harness fixture that kills
// the child between node tests n and n+1 - and grades four things:
//   (a) the summary names the exit and the test it interrupted ("suite server exited mid-run");
//   (b) the record file carries the exit code, the signal and the stderr tail;
//   (c) the dependent failures are collapsed: no anonymous "fetch failed" failure lines;
//   (d) the kill run exits red and never prints WEB_OK.
//
// Usage: node web/test/probes/pb635_server_exit_probe.mjs [--kill-after=<n>] [--keep]
// The probe deletes OPENCHQ_DATA / OPENCHQ_EXTRACT / OPENCHQ_CONFIG from the child's env so the
// inline suite skips and the kill lands within the first few node tests (seconds, not minutes).
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ARM_A = "(a) the summary names the suite server's exit and the test it interrupted";
const ARM_B = "(b) the exit record file carries exit code, signal and the stderr tail";
const ARM_C = "(c) the dependent failures are collapsed (no anonymous fetch-failed lines)";
const ARM_D = "(d) the kill run exits red and never reports WEB_OK";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const runner = path.join(root, "web", "test", "run.mjs");

let killAfter = 3;
let keep = false;
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith("--kill-after=")) {
    killAfter = Number(arg.slice("--kill-after=".length));
    if (!Number.isInteger(killAfter) || killAfter <= 0) {
      console.error("bad --kill-after: " + arg);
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
const fail = (arm, detail) => failures.push("FAIL " + arm + " :: " + detail);

const dir = mkdtempSync(path.join(tmpdir(), "pb635-probe-"));
const record = path.join(dir, "server-exit.log");
let rc = null;
let out = "";
let recordText = "";
try {
  const env = { ...process.env, OPENCHQ_SUITE_KILL_SERVER_AT: String(killAfter), OPENCHQ_SUITE_EXIT_LOG: record };
  delete env.OPENCHQ_DATA;
  delete env.OPENCHQ_EXTRACT;
  delete env.OPENCHQ_CONFIG;
  const proc = spawnSync(process.execPath, [runner], {
    cwd: root,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 10 * 60 * 1000,
  });
  rc = proc.status === null ? -1 : proc.status;
  out = (proc.stdout || "") + (proc.stderr || "");
  if (existsSync(record)) recordText = readFileSync(record, "utf8");
} finally {
  if (!keep) rmSync(dir, { recursive: true, force: true });
}

const lines = out.split("\n");
const summaryLine = (out.match(/^node tests: \d+ passed, \d+ failed, \d+ skipped$/m) || [null])[0];
const failureLines = lines.filter((line) => line.startsWith("failed: "));
const namedFailure = failureLines.find((line) => line.startsWith("failed: suite server exited mid-run"));
const named = namedFailure && namedFailure.match(
  /^failed: suite server exited mid-run at test (\d+) \((.+?)\).*exit code null, signal SIGKILL/
);

// (a) one named failure, at the test whose record would have landed next.
if (!lines.some((line) => /^suite server exited mid-run \(pid \d+, exit code null, signal SIGKILL\)/.test(line))) {
  fail(ARM_A, "the child's exit was never announced (the fixture kill was not observed)");
} else if (!named) {
  fail(ARM_A, "no 'failed: suite server exited mid-run at test N (label)' line; saw " +
    JSON.stringify(failureLines.slice(0, 3)));
} else {
  const at = lines.findIndex((line) => line.startsWith("node test failed: suite server exited mid-run"));
  const before = lines.slice(0, at < 0 ? lines.length : at)
    .filter((line) => /^node test (ok|skipped|failed): /.test(line)).length;
  const expectedNo = before + 1;
  if (Number(named[1]) !== expectedNo) {
    fail(ARM_A, "the summary says test " + named[1] + " but " + before +
      " test records had landed, so the interrupted test is " + expectedNo);
  }
  if (failureLines.length !== 1) {
    fail(ARM_A, "the summary carries " + failureLines.length + " failure lines, not one named line");
  }
}

// (b) the record file, as the AC names it.
if (!recordText) {
  fail(ARM_B, "no exit record file was written at " + record);
} else {
  if (!/^exit_code: null$/m.test(recordText)) fail(ARM_B, "exit_code is not recorded as null for SIGKILL");
  if (!/^signal: SIGKILL$/m.test(recordText)) fail(ARM_B, "signal is not recorded as SIGKILL");
  if (!/^stderr_tail_bytes: \d+$/m.test(recordText)) fail(ARM_B, "stderr_tail_bytes is missing");
  if (!/^--- stderr tail \(last \d+ bytes\) ---$/m.test(recordText)) fail(ARM_B, "the stderr tail section is missing");
  const detected = recordText.match(/^detected_at_test: (\d+) \((.+?)\)$/m);
  if (!detected) fail(ARM_B, "detected_at_test is missing or unlabelled");
  else if (named && detected[1] !== named[1]) {
    fail(ARM_B, "the file says test " + detected[1] + " but the summary says test " + named[1]);
  }
}

// (c) the pile of anonymous fetch failures is gone; the exit diagnostic is the one failure that
// carries the recorded cause, whatever wording a mutant gave it.
const isExitDiagnostic = (line) => /exit code null, signal SIGKILL/.test(line);
const anonymous = failureLines.filter((line) => !isExitDiagnostic(line));
if (anonymous.length > 0) {
  fail(ARM_C, anonymous.length + " anonymous failure line(s) survive, e.g. " + JSON.stringify(anonymous[0]));
}
const anonymousConsole = lines.filter((line) =>
  line.startsWith("node test failed: ") && !isExitDiagnostic(line));
if (anonymousConsole.length > 0) {
  fail(ARM_C, anonymousConsole.length + " node failure record(s) were filed one by one, e.g. " +
    JSON.stringify(anonymousConsole[0]));
}

// (d) a dead server is a red run, not a green with a note.
if (rc === 0) fail(ARM_D, "the kill run exited 0");
if (lines.includes("WEB_OK")) fail(ARM_D, "WEB_OK was printed by a run whose server was killed");
if (!summaryLine) fail(ARM_D, "no 'node tests: N passed, N failed, N skipped' summary");
else if (!/, [1-9]\d* failed, /.test(summaryLine)) fail(ARM_D, "the summary reports no failure: " + summaryLine);

console.log(
  "PB635_SERVER_EXIT_PROBE runner=" + runner + " kill_after=" + killAfter + " rc=" + rc +
  " bytes=" + Buffer.byteLength(out) + " record=" + (recordText ? record : "(none)") +
  " summary=" + JSON.stringify(summaryLine)
);
for (const line of failures) console.log(line);
if (failures.length === 0) {
  console.log("PB635_PROBE_OK");
  process.exit(0);
}
console.log("PB635_PROBE_FAIL - " + failures.length + " failed check" + (failures.length === 1 ? "" : "s"));
process.exit(1);
