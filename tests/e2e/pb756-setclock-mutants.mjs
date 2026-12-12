#!/usr/bin/env node
// PB-756 mutant battery - the clock assertions in the ship leg, graded from the outside.
//
// The 21:31 run's failure was a lost release: ship-live.mjs setClock was a blind toggle whose answer
// no caller read, the room stayed HELD after the mid-crossing shot, and the 240 s deadline expired with
// 0 rounds played - so the leg reported "the cruiser did not arrive" when it had never been asked to
// sail. The fix marks the state setClock actually reached and asserts clock === "running" in the
// arrival loop. This battery proves those assertions have teeth:
//
//   M-1-release-skipped   the release before the sail is skipped, so the room is HELD when the arrival
//                         loop starts: the loop must red the named line in seconds, not at the deadline
//
// Graded on the LIVE leg (the same runner the ship leg uses), because a local mock would prove the
// mock. The clean leg runs first; the mutant must exit non-zero, in under 30 s, with the named line.
//
//   node tests/e2e/pb756-setclock-mutants.mjs [--url=<base>] [--timeout=30]
//
// Exit 0 only when the clean leg is green AND the mutant reds as named, inside the cap.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const LEG = path.join(here, "ship-live.mjs");
const RUNNER = path.join(here, "live-with-token.sh");
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const BASE = (argOf("url", process.env.CHQ_BASE || "") || "").replace(/\/+$/, "");
const CAP_S = Number(argOf("timeout", "30")) || 30;
if (!BASE) {
  console.error("usage: node tests/e2e/pb756-setclock-mutants.mjs --url=<live base> [--timeout=30]");
  process.exit(2);
}

const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");
const NAMED = "the clock is running while the ship sails";

const MUTANTS = [
  {
    id: "M-1-release-skipped",
    from: '  const released = await setClock("running");',
    to: '  const released = { ok: true, want: "running", clock: "skipped" };  // MUTANT M-1: the release never happens',
    expect: NAMED,
  },
];

function runLeg(limitMs, label) {
  const started = Date.now();
  const proc = spawnSync(RUNNER, [`--url=${BASE}`, `--label=${label}`, "--", "node", LEG, `--url=${BASE}`], {
    cwd: here, encoding: "utf8", timeout: limitMs,
    env: { ...process.env, CHQ_BASE: BASE },
  });
  const seconds = (Date.now() - started) / 1000;
  return { rc: proc.status, out: String(proc.stdout || "") + String(proc.stderr || ""), seconds, killed: proc.signal === "SIGTERM" };
}

const original = readFileSync(LEG);
const originalMd5 = md5(original);
const rows = [];
const logs = [];

// 1. the clean leg, with room for a real crossing
const clean = runLeg(300000, "pb756-setclock-clean");
const cleanOk = clean.rc === 0 && /SHIP_OK/.test(clean.out) && !clean.killed;
rows.push(["clean leg", cleanOk ? `PASS (${clean.seconds.toFixed(0)} s)` : `FAIL rc=${clean.rc}`, clean.rc]);
logs.push("===== clean leg\n" + clean.out);

// 2. the mutant: the release is skipped, the loop must catch it fast and name it
for (const mutant of MUTANTS) {
  const text = original.toString("utf8");
  if (text.split(mutant.from).length !== 2) {
    console.error("the mutant anchor was found " + (text.split(mutant.from).length - 1) + " times in ship-live.mjs - refusing to guess");
    process.exit(1);
  }
  writeFileSync(LEG, text.replace(mutant.from, mutant.to));
  let result;
  try {
    result = runLeg(CAP_S * 1000 + 10000, "pb756-setclock-mutant");
  } finally {
    writeFileSync(LEG, original);
  }
  if (md5(readFileSync(LEG)) !== originalMd5) {
    console.error("ship-live.mjs was not restored byte for byte - refusing to report");
    process.exit(1);
  }
  const named = result.out.includes(mutant.expect);
  const fast = result.seconds <= CAP_S;
  const red = result.rc !== 0 && !result.killed;
  rows.push([mutant.id, (red && named && fast ? "PASS" : "FAIL") + ` (red=${red} named=${named} ${result.seconds.toFixed(1)} s)`, result.rc]);
  logs.push("===== " + mutant.id + "\n" + result.out);
}

const width = Math.max(...rows.map((row) => row[0].length));
for (const [name, verdict, rc] of rows) console.log(`${name.padEnd(width)}  ${verdict}  rc=${rc}`);
const bad = rows.filter((row) => !row[1].startsWith("PASS"));
console.log("\nPB756_MUTANTS " + (bad.length ? "FAIL" : "OK") + " - clean + " + MUTANTS.length + "/" + MUTANTS.length + " mutants");
if (bad.length) process.exitCode = 1;
