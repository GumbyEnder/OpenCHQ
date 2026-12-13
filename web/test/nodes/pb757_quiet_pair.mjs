// PB-757 node leg: the BUSY advice names the CLASS, and the load leg picks its OWN pair.
//
// (a) was a text bug with teeth: `pairBusyMessage()` and the inline coreBusy template both told the
// reader to "re-pin to the box's fastest pair (taskset -c 12,13 on this host)". On this box 12,13 is
// where a resident browser sits and where run.mjs itself is pinned, so the advice walked the next
// sample straight into the 60%-busy pair it had just refused. The texts now name the class - any
// sibling pair inside cpu0-15, the 6.0 GHz model - and point at the host script
// pb736-quiet-pair.sh, which is NOT in the tree and is not meant to be (frodo 15616: the arm asserts
// the message names the script, not that a file exists).
//
// (b) is the mechanism under it: the suite's runner pins run.mjs to 12,13, the load node inherits that
// affinity, and then grades the sample on the cores its own suite is hammering. The load leg now
// builds its candidates from the box's fastest class, SUBTRACTS every pair touching the runner's own
// affinity (subtract, never substitute: nproc=32, so one named pair is never the whole window),
// samples them with no probe running, and pins the child to the first quiet one.
//
// The pure arms below grade the chooser and the texts on fixtures; the last two arms grade the real
// host when it can be read, and skip - never pass - when it cannot.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb757_quiet_pair";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "load_test.mjs");

// A sysfs fixture: cpu0-15 priced at 6000000 kHz (the P-core threads) and cpu16-17 at 4300000 kHz
// (E-cores). The chip that made pairs 12,13 and 16,17 non-comparable, in two files.
function sysfsFixture(spec) {
  const root = mkdtempSync(path.join(tmpdir(), "pb757-sysfs-"));
  for (const [cpu, freq] of Object.entries(spec)) {
    const dir = path.join(root, "cpu" + cpu, "cpufreq");
    mkdirSync(dir, { recursive: true });
    if (freq !== null) writeFileSync(path.join(dir, "cpuinfo_max_freq"), String(freq) + "\n");
  }
  return root;
}

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };
  const skip = typeof ctx.skip === "function" ? ctx.skip : (message) => { const err = new Error(message); err.skip = true; throw err; };

  // A cache-busted import: the suite has already imported load_test.mjs without the env fixture.
  const mod = await import(pathToFileURL(target).href + "?pb757=" + Date.now());
  const { pairBusyMessage, candidatePairs, fastestClassCpus, quietPair, ownPinEnabled, QUIET_PAIR_HELP } = mod;

  // ---- the own-pin door -----------------------------------------------------------------------
  {
    const savedPin = process.env.OPENCHQ_LOAD_OWN_PIN;
    try {
      delete process.env.OPENCHQ_LOAD_OWN_PIN;
      if (ownPinEnabled() !== true) fail("pb757: the own pin is not on by default - the suite would grade its own pair again");
      for (const off of ["0", "off", "false", "FALSE"]) {
        process.env.OPENCHQ_LOAD_OWN_PIN = off;
        if (ownPinEnabled() !== false) fail("pb757: OPENCHQ_LOAD_OWN_PIN=" + off + " did not turn the own pin off");
      }
      process.env.OPENCHQ_LOAD_OWN_PIN = "1";
      if (ownPinEnabled() !== true) fail("pb757: OPENCHQ_LOAD_OWN_PIN=1 did not turn the own pin on");
    } finally {
      if (savedPin === undefined) delete process.env.OPENCHQ_LOAD_OWN_PIN;
      else process.env.OPENCHQ_LOAD_OWN_PIN = savedPin;
    }
  }

  // ---- (a) the slower-pair BUSY text names the class, never one pair ---------------------------
  const slowPair = pairBusyMessage([16, 17], { model: 4300000, boxMax: 6000000, priced: "cpufreq cpuinfo_max_freq" });
  for (const [needle, why] of [
    ["cpu0-15", "the class's cpu window"],
    ["6.0 GHz", "the class's clock"],
    ["pb736-quiet-pair.sh", "the host script that prints the quietest pair"],
  ]) {
    if (!slowPair.includes(needle)) fail(`pb757: pairBusyMessage() no longer names ${needle} (${why}); it reads: ${slowPair}`);
  }
  if (/taskset -c 12,13/.test(slowPair)) fail("pb757: pairBusyMessage() still tells the reader to re-pin to taskset -c 12,13, the pair this card removes");
  if (!/NOT a pass/i.test(slowPair)) fail("pb757: the slower-pair BUSY line stopped saying it is not a pass");

  // The coreBusy template is not exported, so its words are read at the source. Two exact sentences
  // the old advisory used are asserted GONE from the file, and the class sentence is asserted present.
  const source = await import("node:fs").then((fs) => fs.readFileSync(target, "utf8"));
  if (source.includes("taskset -c 12,13 on this box")) fail("pb757: the coreBusy BUSY template still names taskset -c 12,13");
  if (source.includes("the box's fastest pair (taskset -c 12,13")) fail("pb757: the pairBusy BUSY template still names taskset -c 12,13");
  if (!/re-pin to quiet cores in ` \+\s*\n?\s*`the box's fastest class \(\$\{QUIET_PAIR_HELP\}\)/.test(source)) {
    fail("pb757: the coreBusy BUSY template does not point at the class through QUIET_PAIR_HELP");
  }
  // The advice is the same string in both builders, so it cannot drift back to a named pair in one.
  if (!QUIET_PAIR_HELP.includes("pb736-quiet-pair.sh") || !QUIET_PAIR_HELP.includes("cpu0-15")) {
    fail("pb757: QUIET_PAIR_HELP does not carry the class and the script name: " + QUIET_PAIR_HELP);
  }

  // ---- (b) the candidates SUBTRACT the runner's own pair --------------------------------------
  const window = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  const all = candidatePairs(window, []);
  if (all.length !== 8) fail("pb757: 16 sibling cpus did not give 8 candidate pairs, gave " + all.length);
  const withoutRunner = candidatePairs(window, [12, 13]);
  if (withoutRunner.length !== 7) fail("pb757: subtracting the runner's pair left " + withoutRunner.length + " candidates, expected 7");
  if (withoutRunner.some((pair) => pair.includes(12) || pair.includes(13))) {
    fail("pb757: a candidate still touches the runner's own pair: " + JSON.stringify(withoutRunner));
  }
  if (candidatePairs(window, [0, 1, 2, 3]).some((pair) => pair.includes(0) || pair.includes(1) || pair.includes(2) || pair.includes(3))) {
    fail("pb757: a wider runner affinity was not subtracted from the candidates");
  }
  // E-cores are not candidates even when free: a quiet pair of the wrong class measures the core.
  if (candidatePairs(window, []) .some((pair) => pair[0] > 15)) fail("pb757: the candidate list left the fastest class");

  // ---- the class window comes from the frequency files, and is never guessed -------------------
  const fastRoot = sysfsFixture({ 0: 6000000, 1: 6000000, 2: 6000000, 3: 6000000, 16: 4300000, 17: 4300000 });
  const fast = fastestClassCpus(fastRoot);
  if (!fast || fast.join(",") !== "0,1,2,3") fail("pb757: fastestClassCpus() read " + JSON.stringify(fast) + ", expected 0,1,2,3 from the fixture");
  const blindRoot = sysfsFixture({ 0: 6000000, 1: 6000000, 16: null, 17: 4300000 });
  if (fastestClassCpus(blindRoot) !== null) fail("pb757: an unreadable frequency file still produced a class - the arm guessed");
  const singleRoot = sysfsFixture({ 0: 6000000, 16: 4300000 });
  if (fastestClassCpus(singleRoot) !== null) fail("pb757: one fast cpu produced a pair - a pair needs two threads");

  // ---- the picker takes the FIRST quiet candidate and says which ones it passed over -----------
  const saved = process.env.OPENCHQ_CORE_FIXTURE;
  try {
    process.env.OPENCHQ_CORE_FIXTURE = "0.5";
    const busy = await quietPair(withoutRunner, 0.35, 0);
    if (busy.pair !== null) fail("pb757: every candidate read 50% busy against a 35% cut and one was still chosen");
    if (busy.skipped.length !== withoutRunner.length) fail("pb757: the picker did not report every pair it passed over");
    process.env.OPENCHQ_CORE_FIXTURE = "0.05";
    const quiet = await quietPair(withoutRunner, 0.35, 0);
    if (!quiet.pair || quiet.pair.join(",") !== "0,1") fail("pb757: the picker took " + JSON.stringify(quiet.pair) + ", expected the first quiet candidate 0,1");
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_CORE_FIXTURE;
    else process.env.OPENCHQ_CORE_FIXTURE = saved;
  }

  // ---- the child is actually pinned -----------------------------------------------------------
  if (!/spawnSync\("taskset", \["-c", pair\.join\(","\), process\.execPath, \.\.\.benchArgs\]/.test(source)) {
    fail("pb757: probe() no longer spawns the bench under taskset with the chosen pair - the 'own pin' is a promise, not a mechanism");
  }

  // ---- the real box, when it can be read (skip, never pass, when it cannot) --------------------
  const realClass = fastestClassCpus();
  if (!realClass) {
    skip("no per-cpu frequency files on this host, so the real-box class window cannot be read (the fixture arms above did run)");
  }
  const { benchCores } = mod;
  const realHeld = benchCores();
  // run() subtracts only a PAIR-shaped affinity; a wider one is reported and nothing is subtracted.
  const realRunnerPair = realHeld && realHeld.length === 2 ? realHeld : null;
  const real = candidatePairs(realClass, realRunnerPair);
  if (!real.length) {
    skip("the real box's fastest class is " + realClass.join(",") + " and the runner holds the pair " + (realRunnerPair || []).join(",") + ", so there is no candidate to grade");
  }
  if (realRunnerPair && real.some((pair) => pair.includes(realRunnerPair[0]) || pair.includes(realRunnerPair[1]))) {
    fail("pb757: the real candidate set keeps the runner's pinned pair: " + JSON.stringify({ realHeld, real }));
  }
  if (real.some((pair) => !realClass.includes(pair[0]) || !realClass.includes(pair[1]))) {
    fail("pb757: a real candidate sits outside the fastest class: " + JSON.stringify({ realClass, real }));
  }
  if (!realRunnerPair && real.length !== realClass.length / 2) {
    fail("pb757: an unpinned run subtracted something anyway: " + JSON.stringify({ realClass, real }));
  }
  console.log(
    `pb757: real box class ${realClass[0]}..${realClass[realClass.length - 1]} (${realClass.length} cpus at the box max), ` +
      `runner affinity ${realHeld ? realHeld.length + " cpus" : "unread"}, candidates ${real.map((p) => p.join(",")).join(" ")}`
  );
}
