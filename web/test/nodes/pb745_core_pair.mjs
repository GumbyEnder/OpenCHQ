// PB-745 node leg: the bench PAIR must be the box's fastest model, not only a quiet one.
//
// PM 15314 / frodo 15317: the same tree, minutes apart, read 10.6x on `taskset -c 12,13` (a 6.0 GHz
// P-core's two threads) and 5.6x on `taskset -c 16,17` (two 4.3 GHz E-cores, one thread each). Both
// pairs were QUIET, so PB-738's busy-share arm cannot split them and the 10x floor read the E-core
// number as a code regression. This node grades the fence that can:
//
//   (a) the pair's model comes from /sys cpufreq's cpuinfo_max_freq, and the topology map
//       (physical_package_id + core_id) names the pair when no frequency file answers;
//   (b) a pair that is not the box's fastest model is BUSY - the same skip-not-pass line, naming the
//       pair and both prices - and the run leaves BEFORE the probe, so its 5.6x is never a red;
//   (c) the floor is the PM 15788 calibration: DEFAULT_HEADROOM 9 (PB-779 moved it by name), and a fastest pair's 10.6x still
//       grades while 5.6x on the same pair still would not;
//   (d) the printed row says which pair it priced and where the price came from. The two measured
//       windows (12,13 at 10.6x, 16,17 at 5.6x) are the fixtures.
//
// The sysfs tree is a fixture under a temp dir (OPENCHQ_CPU_SYSFS is the door run() reads), shaped
// like this host: cpu0-15 at 6000000 kHz, cpu16-31 at 4300000 kHz, one package, 12 and 13 siblings
// of one physical core.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";

export const name = "pb745_core_pair";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "load_test.mjs");

const P_CORE = 6000000;   // this host's P-core ceiling, kHz
const E_CORE = 4300000;   // this host's E-core ceiling, kHz
const FAST_PAIR = [12, 13];
const SLOW_PAIR = [16, 17];

// A sysfs-shaped fixture: cpuN dirs, optional cpufreq, optional topology. The shape is the host's.
function fixture({ freqs = true, topology = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "pb745-sysfs-"));
  for (let cpu = 0; cpu < 32; cpu += 1) {
    const dir = path.join(root, "cpu" + cpu);
    mkdirSync(dir, { recursive: true });
    if (freqs) {
      mkdirSync(path.join(dir, "cpufreq"), { recursive: true });
      writeFileSync(path.join(dir, "cpufreq", "cpuinfo_max_freq"), String(cpu < 16 ? P_CORE : E_CORE) + "\n");
    }
    if (topology) {
      mkdirSync(path.join(dir, "topology"), { recursive: true });
      // 0-15: two threads a core (core_id = cpu/2, siblings cpu|cpu^1); 16-31: one thread a core.
      const core = cpu < 16 ? Math.floor(cpu / 2) : cpu;
      const siblings = cpu < 16 ? String(cpu % 2 === 0 ? cpu : cpu - 1) + "-" + String(cpu % 2 === 0 ? cpu + 1 : cpu) : String(cpu);
      writeFileSync(path.join(dir, "topology", "physical_package_id"), "0\n");
      writeFileSync(path.join(dir, "topology", "core_id"), String(core) + "\n");
      writeFileSync(path.join(dir, "topology", "thread_siblings_list"), siblings + "\n");
    }
  }
  return root;
}

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };
  // The suite imports load_test.mjs itself (pb234, pb736, pb738 do), so a plain import is cached:
  // cache-bust it, and read the fixture env through a fresh module.
  const mod = await import(pathToFileURL(target).href + "?pb745=" + Date.now());
  const { corePairModel, coreMaxFreq, coreTopology, boxCpus, pairVerdict, pairBusyMessage, benchCores, DEFAULT_HEADROOM } = mod;

  const fast = fixture();
  const topoOnly = fixture({ freqs: false });
  const empty = mkdtempSync(path.join(tmpdir(), "pb745-empty-"));
  mkdirSync(path.join(empty, "cpu12"), { recursive: true });
  mkdirSync(path.join(empty, "cpu13"), { recursive: true });

  // ---- (a) the frequency file is where the class comes from ------------------------------------
  if (boxCpus(fast).length !== 32) fail("pb745: (a) the fixture box enumerated " + boxCpus(fast).length + " cpus, expected 32");
  if (coreMaxFreq(12, fast) !== P_CORE) fail("pb745: (a) cpu12 priced " + coreMaxFreq(12, fast) + " kHz, expected " + P_CORE);
  if (coreMaxFreq(16, fast) !== E_CORE) fail("pb745: (a) cpu16 priced " + coreMaxFreq(16, fast) + " kHz, expected " + E_CORE);
  if (coreMaxFreq(99, fast) !== null) fail("pb745: (a) a cpu the fixture does not carry was priced instead of unreadable");
  const fastModel = corePairModel(FAST_PAIR, fast);
  if (!fastModel.known || fastModel.fastest !== true) {
    fail("pb745: (a) the 12,13 pair read " + JSON.stringify(fastModel) + ", expected known/fastest on a box whose ceiling is " + P_CORE);
  }
  if (fastModel.model !== P_CORE || fastModel.boxMax !== P_CORE) {
    fail("pb745: (a) the pair priced " + fastModel.model + " of a " + fastModel.boxMax + " kHz box, expected " + P_CORE + " of " + P_CORE);
  }
  if (!/cpufreq/.test(fastModel.priced)) fail("pb745: (a) the price did not say it came from cpufreq: " + fastModel.priced);

  // ---- (a2) the topology map names the pair when no frequency file answers ----------------------
  const topoPair = coreTopology(12, topoOnly);
  if (!topoPair || topoPair.package !== "0" || topoPair.core !== "6") {
    fail("pb745: (a2) cpu12's topology read " + JSON.stringify(topoPair) + ", expected package 0 core 6");
  }
  const topoModel = corePairModel(FAST_PAIR, topoOnly);
  if (topoModel.priced !== "topology (package:core)" || topoModel.model !== "0:6,0:6") {
    fail("pb745: (a2) with no cpufreq the pair was priced '" + topoModel.model + "' via '" + topoModel.priced + "', expected the topology map (0:6,0:6)");
  }
  if (topoModel.known !== false || topoModel.fastest !== null) {
    fail("pb745: (a2) a topology-only tree claimed a speed class; without a frequency there is no 'fastest' to claim");
  }
  if (pairVerdict(FAST_PAIR, topoOnly).busy) fail("pb745: (a2) a topology-only tree made the pair BUSY on a claim it could not make");
  const nothing = corePairModel(FAST_PAIR, empty);
  if (nothing.priced !== "nothing readable" || nothing.known || nothing.fastest !== null) {
    fail("pb745: (a2) a tree with no cpufreq and no topology read " + JSON.stringify(nothing) + ", expected 'nothing readable' and no claim");
  }

  // ---- (b) a pair that is not the fastest model is BUSY, with the skip-not-pass line ------------
  const slowVerdict = pairVerdict(SLOW_PAIR, fast);
  if (!slowVerdict.busy) {
    fail("pb745: (b) the 16,17 pair (priced " + slowVerdict.model.model + " of a " + slowVerdict.model.boxMax + " kHz box) was NOT BUSY");
  }
  const message = slowVerdict.message;
  for (const wanted of ["bench cores 16,17", "4300000 kHz", "6000000 kHz", "BUSY", "NOT a pass", "cpufreq"]) {
    if (!message.includes(wanted)) fail("pb745: (b) the BUSY line is missing '" + wanted + "': " + message);
  }
  if (!/^bench cores 16,17 priced 4300000 kHz via cpufreq cpuinfo_max_freq/.test(message)) {
    fail("pb745: (b) the BUSY line does not lead with the pair and its price: " + message);
  }
  if (pairVerdict(FAST_PAIR, fast).busy) {
    fail("pb745: (b) the box's fastest pair was read as BUSY");
  }
  if (pairVerdict(FAST_PAIR, fast).message !== "") {
    fail("pb745: (b) a fastest pair produced a BUSY line: " + pairVerdict(FAST_PAIR, fast).message);
  }

  // ---- (c) the floor is the PM 15788 calibration -----------------------------------------------
  // PB-779 moved it 10 -> 9 by name (PM 15788). The two windows below are re-read, not retyped: at 9
  // both still read true (10.6 clears, 5.6 does not), so the arm still proves the pair fence and not
  // a shifted constant.
  if (DEFAULT_HEADROOM !== 9) fail("pb745: (c) DEFAULT_HEADROOM moved to " + DEFAULT_HEADROOM + "; PM 15788 set the 9x floor and no later card has moved it");
  const fastPasses = 10.6 > DEFAULT_HEADROOM;   // the measured 12,13 window
  const slowShort = 5.6 > DEFAULT_HEADROOM;     // the measured 16,17 window
  if (!fastPasses) fail("pb745: (c) the measured 10.6x window no longer clears the floor");
  if (slowShort) fail("pb745: (c) the measured 5.6x window now clears the floor - the fixture stopped proving the point");
  if (!slowVerdict.busy) fail("pb745: (c) the 5.6x window would reach the floor as a red; the pair fence must stop it first");

  // ---- (d) end to end: run() leaves BUSY before the probe, and the row names the pair -----------
  // The fence reads the real affinity mask, so this arm can only run when the suite is pinned to the
  // pair the fixture prices. Unpinned (32 cores) it says so and grades the arms above only.
  const pin = benchCores();
  if (!pin || pin.length !== 2) {
    console.log("pb745: (d) the end-to-end arm did not run: this process is pinned to " + (pin ? pin.length + " cores" : "an unreadable mask") + ", not a pair");
    return;
  }
  const saved = {
    sysfs: process.env.OPENCHQ_CPU_SYSFS,
    load: process.env.OPENCHQ_LOAD_FIXTURE,
    core: process.env.OPENCHQ_CORE_FIXTURE,
    quiet: process.env.OPENCHQ_LOAD_QUIET_MS,
    poll: process.env.OPENCHQ_LOAD_POLL_MS,
    ownPin: process.env.OPENCHQ_LOAD_OWN_PIN,
  };
  const lines = [];
  const realLog = console.log;
  try {
    // The pair this process is pinned to, priced EITHER way: its own model from the fixture's
    // cpufreq, and the box ceiling from a cpu the fixture prices high.
    process.env.OPENCHQ_CPU_SYSFS = "";
    const slowTree = fixture();
    for (const cpu of pin) writeFileSync(path.join(slowTree, "cpu" + cpu, "cpufreq", "cpuinfo_max_freq"), String(E_CORE) + "\n");
    process.env.OPENCHQ_CPU_SYSFS = slowTree;
    process.env.OPENCHQ_LOAD_FIXTURE = "0";      // the host arm is quiet, so the pair arm is reached
    process.env.OPENCHQ_CORE_FIXTURE = "0";      // the cores are quiet: the busy-share arm must not fire
    process.env.OPENCHQ_LOAD_QUIET_MS = "0";
    process.env.OPENCHQ_LOAD_POLL_MS = "1";
    // PB-757 (b): the load leg now picks its own quiet pair from the box's fastest class, so this arm
    // would never grade the pinned slow pair. The own-pin door puts run() back on the affinity it
    // inherited, which is what the fence is about; the chooser itself is graded in pb757_quiet_pair.
    process.env.OPENCHQ_LOAD_OWN_PIN = "0";
    const fresh = await import(pathToFileURL(target).href + "?pb745run=" + Date.now());
    console.log = (...args) => { lines.push(args.join(" ")); };
    let threw = null;
    try {
      await fresh.run({ fail: (m) => { throw new Error(m); }, skip: (m) => { const err = new Error(m); err.skip = true; throw err; } });
    } catch (err) {
      threw = err;
    } finally {
      console.log = realLog;
    }
    if (!threw) fail("pb745: (d) a non-fastest pair ran the probe to completion - the slow pair became a PASS");
    const text = String((threw && threw.message) || "");
    if (!/^BUSY:/.test(text)) fail("pb745: (d) the pair exit printed '" + text.slice(0, 90) + "', expected a BUSY status");
    if (!threw.skip) fail("pb745: (d) the pair exit is not marked skip, so the suite would count it as a failure");
    if (!text.includes("NOT a pass")) fail("pb745: (d) the BUSY line does not say it is not a pass");
    if (!text.includes("bench cores " + pin.join(","))) fail("pb745: (d) the BUSY line does not name the pair it priced: " + text);
    if (lines.some((line) => line.startsWith("load_test: sample"))) {
      fail("pb745: (d) the probe ran before the pair fence: " + lines.filter((l) => l.startsWith("load_test: sample")).join(" | "));
    }
    if (!lines.some((line) => /bench pair .* priced .* via cpufreq/.test(line))) {
      fail("pb745: (d) the run never printed which pair it priced: " + lines.join(" | "));
    }
  } finally {
    for (const [key, value] of Object.entries({
      OPENCHQ_CPU_SYSFS: saved.sysfs,
      OPENCHQ_LOAD_FIXTURE: saved.load,
      OPENCHQ_CORE_FIXTURE: saved.core,
      OPENCHQ_LOAD_QUIET_MS: saved.quiet,
      OPENCHQ_LOAD_POLL_MS: saved.poll,
      OPENCHQ_LOAD_OWN_PIN: saved.ownPin,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
