#!/usr/bin/env node
// PB-756 mutant battery - the clock assertions in the ship leg, graded from the outside.
//
// The 21:31 run's failure was a lost release: ship-live.mjs setClock was a blind toggle whose answer
// no caller read, the room stayed HELD after the mid-crossing shot, and the 240 s deadline expired with
// 0 rounds played - so the leg reported "the cruiser did not arrive" when it had never been asked to
// sail. PB-756 re-cut drives the clock through the server op ({op:"run"}/{op:"hold"}) and confirms the
// server clock twice with a gap. This battery proves the assertions still have teeth, and that the
// battery itself grades the leg's own verdict rather than the runner's exit code:
//
//   M-1-release-skipped      the release before the sail is skipped, so the room is HELD when the
//                            arrival loop starts: the loop must red the named line in seconds
//   M-2-runner-green-leg-red the leg prints LEG_VERDICT rc=1 and still exits 0 (PM 15614 (c) /
//                            frodo 15615 (c)): the battery must call that run red from the leg's
//                            own verdict line, not from the runner's rc
//
// Graded on the LIVE leg (the same runner the ship leg uses), because a local mock would prove the
// mock. The clean leg runs first; each mutant must be red for its own reason and inside its cap.
//
//   node tests/e2e/pb756-setclock-mutants.mjs --url=<base> [--timeout=30]
//
// Exit 0 only when the clean leg is green (leg rc 0) AND every arm reports red as designed.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
const OUTDIR = argOf("outdir", "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb756-setclock-mutants.mjs --url=<live base> [--timeout=30]");
  process.exit(2);
}

const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");
const NAMED = "the clock is running while the ship sails";
const VERDICT_LINE = /^LEG_VERDICT ship-live rc=(\d+)/m;

// The leg's own exit contract (legverdict.mjs) as the battery reads it: the LEG_VERDICT line is the
// verdict. The runner's rc is a second, weaker reading - PB-756 shipped a battery that graded it, and
// a clean run that had lost the release was reported PASS. Never again: a run is green only when the
// runner said 0 AND the leg's own verdict said rc=0.
function gradeRun(result) {
  const match = String(result.out || "").match(VERDICT_LINE);
  const legRc = match ? Number(match[1]) : null;
  const reasons = [];
  if (result.killed) reasons.push("killed at the cap");
  if (legRc === null) reasons.push("no LEG_VERDICT line (the leg never reached its verdict)");
  else if (legRc !== 0) reasons.push("leg verdict rc=" + legRc);
  if (result.rc !== 0) reasons.push("runner rc=" + result.rc);
  return { ok: reasons.length === 0, legRc, runnerRc: result.rc, reasons };
}

const FINAL_LINE =
  '  process.exit(reportLegVerdict("ship-live", legVerdict({ results: rows, failed: summary.failed, thrown: summary.error ? new Error(summary.error) : null })));';

const MUTANTS = [
  {
    id: "M-1-release-skipped",
    cap: CAP_S,
    edits: [
      {
        from: '  const released = await setClock("running");',
        to: '  const released = { ok: true, want: "running", clock: "skipped" };  // MUTANT M-1: the release never happens',
      },
    ],
    // the arm: the leg itself must red, name the assertion, and do it inside the cap
    verdict(result, graded) {
      const named = String(result.out || "").includes(NAMED);
      const fast = result.seconds <= CAP_S;
      const red = graded.legRc !== null && graded.legRc !== 0;
      return { ok: red && named && fast, text: `red=${red} named=${named} ${result.seconds.toFixed(1)} s leg_rc=${graded.legRc} runner_rc=${graded.runnerRc}` };
    },
  },
  {
    id: "M-2-runner-green-leg-red",
    cap: 300,
    edits: [
      {
        from: '  mark(Boolean(version && version.short), "live build", version);',
        to: '  mark(Boolean(version && version.short), "live build", version);\n  mark(false, "M-2 forced a red row so the leg\'s verdict is rc=1");  // MUTANT M-2',
      },
      {
        from: FINAL_LINE,
        to: '  reportLegVerdict("ship-live", legVerdict({ results: rows, failed: summary.failed, thrown: summary.error ? new Error(summary.error) : null }));  // MUTANT M-2: verdict printed, exit code swallowed\n  process.exit(0);',
      },
    ],
    // the arm: the runner must say green, the leg's verdict must say red, and the grader must call it red
    verdict(result, graded) {
      const runnerGreen = graded.runnerRc === 0;
      const legRed = graded.legRc === 1;
      return {
        ok: runnerGreen && legRed && graded.ok === false,
        text: `grader_red=${graded.ok === false} runner_rc=${graded.runnerRc} leg_rc=${graded.legRc} ${result.seconds.toFixed(1)} s`,
      };
    },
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

// 1. the clean leg, with room for a real crossing, graded by the leg's own verdict
const clean = runLeg(300000, "pb756-setclock-clean");
const cleanGraded = gradeRun(clean);
const cleanOk = cleanGraded.ok && /SHIP_OK/.test(clean.out);
rows.push(["clean leg", cleanOk ? `PASS (${clean.seconds.toFixed(0)} s) leg_rc=0` : `FAIL ${cleanGraded.reasons.join("; ")}`, clean.rc]);
logs.push("===== clean leg\n" + clean.out);

// 2. the mutants: each must red for its own reason and restore ship-live.mjs byte for byte
for (const mutant of MUTANTS) {
  let text = original.toString("utf8");
  for (const edit of mutant.edits) {
    if (text.split(edit.from).length !== 2) {
      console.error("the " + mutant.id + " anchor was found " + (text.split(edit.from).length - 1) + " times in ship-live.mjs - refusing to guess");
      process.exit(1);
    }
    text = text.replace(edit.from, edit.to);
  }
  writeFileSync(LEG, text);
  let result;
  try {
    result = runLeg(mutant.cap * 1000 + 10000, "pb756-setclock-" + mutant.id);
  } finally {
    writeFileSync(LEG, original);
  }
  if (md5(readFileSync(LEG)) !== originalMd5) {
    console.error("ship-live.mjs was not restored byte for byte - refusing to report");
    process.exit(1);
  }
  const graded = gradeRun(result);
  const arm = mutant.verdict(result, graded);
  rows.push([mutant.id, (arm.ok ? "PASS" : "FAIL") + ` (${arm.text})`, result.rc]);
  logs.push("===== " + mutant.id + "\n" + result.out);
}

// PB-756b (frodo 15622 defect 1, PM 15625): --outdir is created by THIS script, before anything is
// written into it. The first battery into a fresh directory ran every arm and then died on
// writeFileSync ENOENT: rc=1, arm logs lost, and neither the table nor the PB756_MUTANTS line ever
// printed - the run had the verdict and threw it away on a missing directory. Order is now: create
// the directory, print the table, then write the per-arm files, so a write failure cannot eat a verdict.
if (OUTDIR) {
  const existed = existsSync(OUTDIR);
  mkdirSync(OUTDIR, { recursive: true });
  console.log(`OUTDIR ${OUTDIR} ${existed ? "already existed" : "created by this run"}`);
}

const width = Math.max(...rows.map((row) => row[0].length));
for (const [name, verdict, rc] of rows) console.log(`${name.padEnd(width)}  ${verdict}  rc=${rc}`);

// Every FAIL line and every verdict line of each run, so the log carries the reason and not just a
// table - written after the table is on stdout, for the reason above.
for (const log of logs) {
  const [header, ...body] = log.split("\n");
  const id = header.replace("===== ", "").trim().replace(/\s+/g, "-");
  if (OUTDIR) writeFileSync(path.join(OUTDIR, "pb756-arm-" + id + ".log"), log);
  for (const line of body) {
    if (/^(FAIL |LEG |BOARD |E2E summary|  served|  \d+ passed|HARNESS )/.test(line) || /E_CLOCK/.test(line)) console.log(line);
  }
}

// (d) the md5 pair: the blob at HEAD versus the file the battery left behind. The head blob alone is
// not the arm - the post-battery file is what a mutant can corrupt.
const headBlob = spawnSync("git", ["show", "HEAD:tests/e2e/ship-live.mjs"], { cwd: here, encoding: "buffer" });
const headMd5 = headBlob.status === 0 ? md5(headBlob.stdout) : "unreadable";
const postMd5 = md5(readFileSync(LEG));
console.log(`\nSHIP_LIVE_MD5 head=${headMd5} pre=${originalMd5} post_battery=${postMd5} restored=${postMd5 === originalMd5 ? "yes" : "NO"}`);

const bad = rows.filter((row) => !row[1].startsWith("PASS"));
console.log("\nPB756_MUTANTS " + (bad.length ? "FAIL" : "OK") + " - clean + " + MUTANTS.length + "/" + MUTANTS.length + " mutants");
if (bad.length || postMd5 !== originalMd5) process.exitCode = 1;
