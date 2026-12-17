// node `load_test`: a thousand rooms inside one round.
//
// Runs the real capacity probe as a child process, so it gets its own throwaway SQLite file
// and cannot touch the harness database, then asserts the numbers the probe printed. The
// probe ticks real matches and stores them with rooms.saveRoom; nothing here is a stand-in.
//
// This node measures wall-clock headroom, so it measures the machine too: a concurrent Playwright
// run took the same commit from 12.2x to 8.9x and failed (69/1/0), while an idle box at load ~3.7
// read 12.2-12.7x three times running. A pin that goes red because another shell is busy is not a
// regression pin, so a short sample is re-taken -- a spike loses, a real slowdown does not -- and
// every number that can turn red says how busy the host was while it was taken.
//
// The instrument is the host's own busy fraction across the probe window, not the 1-minute load
// average. Calibrated on a 32-cpu box against 0/4/8/16/24/32 spinning cores: load1 read 8.1 while
// headroom collapsed to 5.7x, because a 0.14 s probe is invisible to a 60 s average; busy% tracked
// the collapse (8% -> 11.9x, 36% -> 5.7x, 83% -> 6.5x). So load1 is printed for context and busy%
// decides whether a red is trustworthy.

import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SHIPPED_LOAD_FLOOR } from "../loadfloor.mjs";
// PB-823: the relative verdict, the median, the 0.90x margin and the 5-sample floor all live in
// web/test/loadrel.mjs - this node only measures and prints.
import { RELATIVE_MARGIN, MIN_SAMPLES, METRICS, readBase, readSitting, relativeVerdict } from "../loadrel.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// A contended host is the likeliest cause of a short sample, so name it rather than guess: the
// bench medians five passes internally and still lost 3x of headroom to a parallel browser.
//
// PB-779 (PM 15889 option (i); the 9x half of 15788 is superseded and waits on PB-785 (c)'s numbers):
// best-of-2. The fifteen calibration samples (`0936ddb`, five pairs x three runs) read tick 8.2-10.8
// with the reds at 5.8-8.2% busy next to greens at 5.5-6.2%, so a SINGLE short read is the tick arm's
// luck, not a slowdown: one suite read tick 6.9x on sample 1 and 10.2x on sample 2 while three runs on
// the same pair the same hour read 10.3-10.7x. Two samples, best kept, and the leg line names which
// one was kept. A second clear is never bought: the loop still stops at the first sample that passes.
export const SAMPLES = 2;
// Above this share of the host's cores busy during the sample, a red says "re-run alone first".
const CONTENDED = 0.30; // calibration: ambient 8%, first collapse at 36%
// iowait gets its own arm. A core stalled on the disk is neither busy nor free, and folding it into
// idle (the old cpuTimes) is how a flush-bound sample printed "host busy 5%" and read as an idle
// box. PB-232 set this floor above THIS host's steady state, which is high: measured 2026-11-24,
// four 3 s idle windows read 18.7 / 20.4 / 20.4 / 22.7% iowait while busy read 4.8-6.6%, and
// neither an 8-way fsync storm (23.6-24.4%) nor an 8-way NAS read storm (17.8-18.8%) moved it off
// that floor -- so ~20% here is the box (NAS mount plus resident agents).
//
// PB-234: the fixed 0.40 is coarse in BOTH directions on such a host -- a window at 41% on a box
// already sitting at 30% is not the same evidence as 41% on a quiet one -- so the arm is now
// BASELINE-RELATIVE. A quiet window is sampled before any probe and the effective threshold is
// max(IOWAIT_FIXED, baseline + IOWAIT_MARGIN). The fixed floor stays: on a quiet box the cut is
// still 40%, so the PB-232 calibration keeps describing the arm.
export const IOWAIT_FIXED = 0.40;
// The margin is a STAND-IN: it is not decoded from anything and this host has not measured what a
// genuinely starved probe looks like above its own ~20% steady state. 15 points is half again the
// measured steady state, which is enough to keep an ordinary bad window from firing while a real
// disk stall (the fsync storm read 23.6-24.4% on an idle box) still clears it.
export const IOWAIT_MARGIN = 0.15;
// The quiet window at the start of the run. It is skipped, never faked, when /proc/stat is absent.
export const BASELINE_MS = 3000;
// The floor is a calibration, not a knob: the 10x budget still describes the same `busy` number.
// PB-779 (PM 15889 option (i)) takes the GRADING half only - SAMPLES 2, the kept sample named, both
// readings printed. The floor itself is untouched here: PM 15849 §2 keeps the shipped floor at 10x
// and PB-785 (d) leaves the 9-vs-10 decision to the (c) numbers, so the four pins that assert 10 stay
// as they are and this card never moves the constant.
//
// PB-803: the value is not DEFINED here. web/test/loadfloor.mjs is the one source - it prints the
// floor, gates WEB_OK with it, and gate-suite.sh reads it - so this is an alias. A literal here
// would be a second pin that can move with its twin and red nothing;
// web/test/nodes/pb803_load_floor_pins.mjs (a) fails by name if one comes back.
export const DEFAULT_HEADROOM = SHIPPED_LOAD_FLOOR;

// PB-779: the SAMPLE fixture door - the readings the probe would report, one "tick/round" pair per
// sample, comma-separated. A node leg that grades the GRADE must not run the 1000-room bench (it costs
// wall time and it measures the host), so this pins the numbers the loop consumes and the run says so.
// A test's own input, never a shipped default.
export function sampleFixture() {
  const raw = String(process.env.OPENCHQ_LOAD_SAMPLE || "").trim();
  if (!raw) return null;
  const pairs = raw.split(",").map((pair) => pair.trim().split("/").map(Number));
  if (!pairs.length) return null;
  if (pairs.some((pair) => pair.length !== 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]))) return null;
  return pairs;
}

// The sample a fixture stands in for. The shape is probe()'s, so the loop, the grade and the leg line
// cannot tell the difference - which is the point: the fixture grades the code that reads a sample.
function fixtureSample(pair) {
  const [tick, round] = pair;
  const report = {
    rooms: 1000, pieces: 8, tickHeadroom: tick, roundHeadroom: round,
    budgetMs: 140, heldWrites: 0, durable: 1000, roundTripSteps: 360,
  };
  return {
    report,
    score: Math.min(tick, round),
    contended: false,
    why: "",
    text: "FIXTURE (no bench run)",
  };
}

// PB-736: box load must never become a red OR a pass. A deploy window took the same commit to a
// tick 6.5x read at load1 4.86 - a red that said "regression" about a machine that was merely busy -
// and the honest answer to "was this sample taken on a quiet box?" that lands in neither column is a
// distinct BUSY, not a retry until green and not a pass on a contended host.
//
// The threshold is an absolute load1, calibrated on THIS box: idle reads 2.5-3.7, and the deploy
// window that produced the false red read 4.86. It is a gate on when a sample may start, never a
// relaxation of the 10x/8x floor, which is untouched below.
export const LOAD_BUSY = 4.0;
export const QUIET_DEADLINE_MS = 90000;
export const QUIET_POLL_MS = 5000;

export function loadBusyThreshold() {
  const n = Number(process.env.OPENCHQ_LOAD_BUSY);
  return Number.isFinite(n) && n > 0 ? n : LOAD_BUSY;
}

// The reading, with a fixture door: OPENCHQ_LOAD_FIXTURE pins load1 so the busy self-test can drive
// the gate without making the box busy. A fixture is a test's own input, never a shipped default.
export function load1Now() {
  const fake = Number(process.env.OPENCHQ_LOAD_FIXTURE);
  if (Number.isFinite(fake) && fake >= 0 && process.env.OPENCHQ_LOAD_FIXTURE !== "") return fake;
  return os.loadavg()[0];
}

export function busyVerdict(load1, threshold) {
  const value = Number(load1);
  const cut = Number(threshold);
  return { load1: value, threshold: cut, busy: Number.isFinite(value) && Number.isFinite(cut) && value > cut };
}

function quietDeadlineMs() {
  const n = Number(process.env.OPENCHQ_LOAD_QUIET_MS);
  return Number.isFinite(n) && n >= 0 ? n : QUIET_DEADLINE_MS;
}

function quietPollMs() {
  const n = Number(process.env.OPENCHQ_LOAD_POLL_MS);
  return Number.isFinite(n) && n > 0 ? n : QUIET_POLL_MS;
}

// Wait for the box to go quiet, up to the deadline. Returns the quiet reading, or null on timeout -
// never a fabricated "it probably settled" number.
async function waitForQuiet(threshold) {
  const deadline = quietDeadlineMs();
  const poll = quietPollMs();
  const started = Date.now();
  for (;;) {
    const now = load1Now();
    if (!busyVerdict(now, threshold).busy) return { load1: now, waitedMs: Date.now() - started };
    const left = deadline - (Date.now() - started);
    if (left <= 0) return null;
    await new Promise((resolve) => setTimeout(resolve, Math.min(poll, left)));
  }
}

const pct = (share) => (share * 100).toFixed(0) + "%";

// Busy fraction of the whole host over the window it is asked about. /proc/stat is instant, so it
// sees the probe's own 0.14 s round; loadavg does not. Falls back to load1/cpus where there is no
// /proc/stat (macOS), which is why `contended` is a hint and not an assertion.
// row[3] is idle and row[4] is iowait; they are different facts about a core, so they stay apart.
function cpuTimes() {
  try {
    const row = readFileSync("/proc/stat", "utf8").split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
    const total = row.reduce((a, b) => a + b, 0);
    return { total, idle: row[3] || 0, iowait: row[4] || 0 };
  } catch {
    return null;
  }
}

// Share of the host one /proc/stat field spent over the window. total is the same for every field,
// so one helper covers idle, iowait, and anything added later.
function shareOver(before, after, field) {
  if (!before || !after) return null;
  const dt = after.total - before.total;
  return dt > 0 ? (after[field] - before[field]) / dt : null;
}

// busy keeps its old meaning on purpose -- every point of idle OR iowait is a core this probe did
// not get -- so the calibration behind the 10x floor still describes this number.
function busyOver(before, after) {
  const idle = shareOver(before, after, "idle");
  const iowait = shareOver(before, after, "iowait");
  if (idle === null || iowait === null) return null;
  return 1 - idle - iowait;
}

// PB-234 AC2: the effective iowait cut. max(fixed, baseline + margin), and null when the baseline
// could not be read -- an unknown baseline must not silently become the fixed cut, or the verdict
// would claim a baseline-relative threshold it never computed.
export function iowaitThreshold(fixed, baseline, margin) {
  if (!Number.isFinite(baseline) || baseline < 0) return null;
  const f = Number.isFinite(fixed) ? fixed : IOWAIT_FIXED;
  const m = Number.isFinite(margin) ? margin : IOWAIT_MARGIN;
  return Math.max(f, baseline + m);
}

// The quiet window's numbers. null when either field is unreadable (no /proc/stat, or a window
// with no cpu time in it): the caller then SKIPS the baseline rather than inventing one.
export function baselineFrom(before, after) {
  const busy = busyOver(before, after);
  const iowait = shareOver(before, after, "iowait");
  if (busy === null || iowait === null) return null;
  return { busy, iowait };
}

// PB-234 AC2: the three numbers the sample is graded against, in one place so the pure pin and the
// bench run cannot drift apart. A null baseline is carried through as null -- the cut is then null
// and the iowait arm cannot fire, which is the honest answer for a host with no /proc/stat.
export function probeCuts(baseline, fixed = IOWAIT_FIXED, margin = IOWAIT_MARGIN) {
  const baselineIowait = baseline && Number.isFinite(baseline.iowait) ? baseline.iowait : null;
  return {
    fixed,
    margin,
    baseline: baselineIowait,
    threshold: iowaitThreshold(fixed, baselineIowait, margin),
  };
}

// The CONTENDED arms. Separate and pure so the branch pins can drive it without a bench run:
// busy keeps the fixed 0.30, iowait speaks its own arithmetic (fixed, baseline, margin, effective)
// because a label with no number beside it is a guess wearing a verdict.
export function contentionArms({ busy, iowait, load1, cpus, busyCut = CONTENDED, iowaitCut = null,
  iowaitFixed = IOWAIT_FIXED, iowaitBaseline = null, iowaitMargin = IOWAIT_MARGIN }) {
  const arms = [];
  if (busy === null || iowait === null) {
    if (cpus > 0 && load1 / cpus > 0.5) arms.push("load1 " + pct(load1 / cpus) + " of " + cpus + " cpus > 50%");
    return arms;
  }
  if (busy > busyCut) arms.push("busy " + pct(busy) + " > " + pct(busyCut));
  if (iowaitCut !== null && iowait > iowaitCut) {
    arms.push(
      "iowait " + pct(iowait) + " > " + pct(iowaitCut) +
        " (max(" + pct(iowaitFixed) + " fixed, " + pct(iowaitBaseline) + " baseline + " +
        pct(iowaitMargin) + " margin))"
    );
  }
  return arms;
}

// The sentence a red carries. It names the fixed value, the baseline and the effective threshold
// even when nothing fired, so the reader can re-derive the verdict instead of trusting the label.
export function hostText({ busy, iowait, load1, cpus, threshold, baseline, fixed = IOWAIT_FIXED,
  margin = IOWAIT_MARGIN }) {
  const head = busy === null || iowait === null
    ? "busy=unknown iowait=unknown"
    : "host busy " + pct(busy) + " iowait " + pct(iowait) + " during the sample";
  const cut = threshold === null
    ? "; iowait threshold unknown (no baseline window: the fixed " + pct(fixed) + " is NOT applied to a number it never sampled)"
    : "; iowait threshold " + pct(threshold) + " = max(" + pct(fixed) + " fixed, " + pct(baseline) +
      " baseline + " + pct(margin) + " margin)";
  return head + cut + " (load1=" + Number(load1).toFixed(2) + " cpus=" + cpus + ")";
}

// PB-738: the bench's OWN cores, not the whole box. load1 is a 60 s average over every core, so
// two windows with the same load1 can read 6.1x and 10.2x: the bench was pinned to a pair of
// logical CPUs whose SMT siblings were already spinning (`taskset -c 24,25` while 20,21 and 24,25
// are siblings read tick 22.32 ms -> 6.3x; the same tree at the same minute on 12,13 read
// 12.12 ms -> 11.6x, room 15194). A whole-box average cannot see that, and neither can load1 at
// 3.07 vs 3.08. What can is the busy share of the cores this process is ALLOWED to run on, sampled
// over a window when the probe is not running. That number describes the cores the next sample will
// actually get, so it gates the sample the way PB-736 gates the box.
export const CORE_BUSY = 0.35;
export const CORE_WINDOW_MS = 3000;

// The affinity mask, because that is where the bench will run. `taskset -c 12,13` is the shape the
// suite is pinned in; an unpinned run answers with every CPU, which is the whole-box reading the
// arm already had. Null (no /proc) is skipped, never faked.
export function benchCores(file = "/proc/self/status") {
  try {
    const line = String(readFileSync(file, "utf8")).split("\n").find((row) => row.startsWith("Cpus_allowed_list:"));
    if (!line) return null;
    const list = [];
    for (const part of line.slice(line.indexOf(":") + 1).trim().split(",")) {
      const [a, b] = part.split("-").map((value) => Number(value.trim()));
      if (!Number.isFinite(a)) continue;
      if (Number.isFinite(b) && b >= a) for (let cpu = a; cpu <= b; cpu += 1) list.push(cpu);
      else list.push(a);
    }
    return list.length ? list : null;
  } catch {
    return null;
  }
}

// Per-CPU cpu times, restricted to the cores asked for: { cpu: {total, idle, iowait} }.
export function coreTimes(cpus, file = "/proc/stat") {
  try {
    const out = {};
    for (const row of String(readFileSync(file, "utf8")).split("\n")) {
      const hit = /^cpu(\d+)\s+(.*)$/.exec(row);
      if (!hit) continue;
      const cpu = Number(hit[1]);
      if (!(cpus || []).includes(cpu)) continue;
      const fields = hit[2].trim().split(/\s+/).map(Number);
      // Fields 0..7 only: user nice system idle iowait irq softirq steal. `guest` and `guest_nice`
      // (8, 9) are ALREADY counted inside user/nice, so summing all ten double-counts them and a
      // core with guest time reads past 100% (measured 126% on this box before this line existed).
      const total = fields.slice(0, 8).reduce((a, b) => a + b, 0);
      out[cpu] = { total, idle: fields[3] || 0, iowait: fields[4] || 0 };
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

// Mean busy share of the allowed cores over the window. Idle and iowait are both "not this bench",
// the same meaning `busyOver` carries for the whole box, so one number covers both arms.
export function coreBusy(before, after, cpus) {
  if (!before || !after) return null;
  let sum = 0;
  let seen = 0;
  for (const cpu of cpus || []) {
    const a = before[cpu];
    const b = after[cpu];
    if (!a || !b) continue;
    const total = b.total - a.total;
    if (total <= 0) continue;
    sum += 1 - (b.idle - a.idle) / total - (b.iowait - a.iowait) / total;
    seen += 1;
  }
  return seen ? sum / seen : null;
}

export function coreBusyThreshold() {
  const n = Number(process.env.OPENCHQ_CORE_BUSY);
  return Number.isFinite(n) && n > 0 ? n : CORE_BUSY;
}

// The fixture door, the same shape as OPENCHQ_LOAD_FIXTURE: a test may pin the reading so the arm
// can be graded on the windows that produced the 6.1x/10.2x pair without making the box busy.
export function coreBusyNow(sample = null) {
  const fake = Number(process.env.OPENCHQ_CORE_FIXTURE);
  if (Number.isFinite(fake) && fake >= 0 && process.env.OPENCHQ_CORE_FIXTURE !== "") return fake;
  return sample;
}

export function coreBusyVerdict(busy, threshold) {
  const value = Number(busy);
  const cut = Number(threshold);
  return { busy: value, threshold: cut, contended: Number.isFinite(value) && Number.isFinite(cut) && value > cut };
}

// ---- PB-745: the pair's SPEED CLASS, not just its quiet share --------------------------------------
//
// A quiet pair is not necessarily a fast pair. Measured on this host (PM 15314 / frodo 15317):
// taskset -c 12,13 (a 6.0 GHz P-core's two threads) read 10.6x, and taskset -c 16,17 (two 4.3 GHz
// E-cores, each single-threaded) read 5.6x on the SAME tree minutes apart, with both pairs quiet.
// The busy share cannot see that - both pairs were idle - so a short sample on an E-core pair used to
// read as a code regression. The fence is the pair's own model: /sys cpufreq's cpuinfo_max_freq, with
// the topology map (physical_package_id + core_id) as the identity fallback when no frequency file
// answers. A pair that is not the box's fastest model leaves BUSY - the same skip, never a pass,
// because the number it would print measures the core, not the tree.
export const SYSFS_CPU = "/sys/devices/system/cpu";

export function cpuSysfsRoot(root = process.env.OPENCHQ_CPU_SYSFS || SYSFS_CPU) {
  return root;
}

// Every logical CPU the box advertises, in numeric order.
export function boxCpus(root = cpuSysfsRoot()) {
  try {
    return readdirSync(root)
      .map((entry) => /^cpu(\d+)$/.exec(entry))
      .filter(Boolean)
      .map((hit) => Number(hit[1]))
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

// A CPU's maximum clock in kHz. `cpuinfo_max_freq` is the hardware ceiling; `scaling_max_freq` is the
// governor's, used only when the first is absent (some kernels ship one and not the other).
export function coreMaxFreq(cpu, root = cpuSysfsRoot()) {
  for (const name of ["cpuinfo_max_freq", "scaling_max_freq"]) {
    try {
      const value = Number(String(readFileSync(path.join(root, "cpu" + cpu, "cpufreq", name), "utf8")).trim());
      if (Number.isFinite(value) && value > 0) return value;
    } catch (err) {
      // unreadable: try the next source
    }
  }
  return null;
}

// The pair's identity from the topology map, when no frequency file answers: package and core.
export function coreTopology(cpu, root = cpuSysfsRoot()) {
  const read = (name) => {
    try {
      return String(readFileSync(path.join(root, "cpu" + cpu, "topology", name), "utf8")).trim();
    } catch {
      return null;
    }
  };
  const pkg = read("physical_package_id");
  const core = read("core_id");
  if (pkg === null || core === null) return null;
  return { package: pkg, core, siblings: read("thread_siblings_list") };
}

// What the pair is, and whether it is the box's fastest model.
//   known    true only when the frequency files answered for the pair AND the box: that is the only
//            state in which "not the fastest" is a claim this arm is allowed to make.
//   fastest  true / false when known; null when the class could not be read (never guessed).
//   priced   which source named it, so the printed row says where its number came from.
export function corePairModel(cpus, root = cpuSysfsRoot()) {
  const list = (cpus || []).map(Number).filter((cpu) => Number.isFinite(cpu));
  if (!list.length) return { known: false, fastest: null, model: null, boxMax: null, priced: "no pair", cores: [] };
  const freqs = {};
  let boxMax = 0;
  for (const cpu of boxCpus(root)) {
    const freq = coreMaxFreq(cpu, root);
    if (freq === null) continue;
    freqs[cpu] = freq;
    if (freq > boxMax) boxMax = freq;
  }
  const pairFreqs = list.map((cpu) => (cpu in freqs ? freqs[cpu] : null));
  if (boxMax > 0 && pairFreqs.every((freq) => freq !== null)) {
    return {
      known: true,
      fastest: pairFreqs.every((freq) => freq === boxMax),
      model: pairFreqs[0],
      boxMax,
      priced: "cpufreq cpuinfo_max_freq",
      cores: list,
    };
  }
  const topo = list.map((cpu) => coreTopology(cpu, root));
  if (topo.every(Boolean)) {
    return {
      known: false,
      fastest: null,
      model: topo.map((entry) => entry.package + ":" + entry.core).join(","),
      boxMax: boxMax || null,
      priced: "topology (package:core)",
      cores: list,
      topology: topo,
    };
  }
  return { known: false, fastest: null, model: null, boxMax: boxMax || null, priced: "nothing readable", cores: list };
}

// PB-757 (a): the BUSY texts name the CLASS, not one pair. Hard-coding `taskset -c 12,13` in the
// advice is what put a resident browser's pair in front of the sample in the first place. The class is
// every sibling pair inside cpu0-15 (the 6.0 GHz P-core threads on this box); the quietest one is
// printed by the host script, which is not in the tree and is not meant to be.
export const QUIET_PAIR_HELP =
  "any sibling pair inside cpu0-15, the 6.0 GHz model - /mnt/nas/host-ops/openchq/pb736-quiet-pair.sh prints the quietest pair there";

// The BUSY line for a slower pair: the same shape as the busy-core exit, and it says NOT a pass.
export function pairBusyMessage(cpus, model) {
  const pair = (cpus || []).join(",");
  const mine = model && model.model !== null && model.model !== undefined ? model.model + " kHz" : "unpriced";
  const top = model && model.boxMax ? model.boxMax + " kHz" : "unknown";
  const via = (model && model.priced) || "unknown";
  return `bench cores ${pair} priced ${mine} via ${via} - not the box's fastest model (${top}), so the PAIR ` +
    `is BUSY: a slower core class measures the core, not this tree, and no headroom was graded on it. ` +
    `This is NOT a pass; re-pin to the box's fastest class (${QUIET_PAIR_HELP});`;
}

// The decision, in one place so a node can grade it without running the probe.
export function pairVerdict(cpus, root = cpuSysfsRoot()) {
  const model = corePairModel(cpus, root);
  const busy = Boolean(model.known && model.fastest === false);
  return { model, busy, message: busy ? pairBusyMessage(cpus, model) : "" };
}

// The window the verdict is taken on. Returns the reading (or null when the host cannot say), never
// a fabricated zero: an unknown reading is skipped and said so, exactly like the iowait baseline.
async function coreWindow(cpus, ms = CORE_WINDOW_MS) {
  const before = coreTimes(cpus);
  if (!before) return null;
  await new Promise((resolve) => setTimeout(resolve, ms));
  const after = coreTimes(cpus);
  return coreBusy(before, after, cpus);
}

export const name = "load_test";

// PB-757 (b): the pair the suite's runner holds is not a pair the bench can be graded on. The suite
// runs under `taskset -c 12,13`, the load node inherits that affinity, its own work is then what the
// core window measures (60% busy at a59d294, and the sample can never grade), and the pair is also
// where a resident browser sits. So the load leg picks its OWN pin: candidates are sibling pairs
// (N, N+1) inside the box's fastest class (cpu0-15 here - the 6.0 GHz P-core threads), with every
// pair touching the runner's affinity SUBTRACTED from the set. Subtracted, not swapped for a
// hard-coded replacement: nproc=32, so one named pair is never the whole window.
// The first candidate that reads quiet is the pair the child is pinned to.
export const PAIR_SCAN_MS = 1000;

// The own-pin door. Default on; `OPENCHQ_LOAD_OWN_PIN=0` makes the leg grade the affinity it inherited,
// which is how the PB-745 fence arm still proves end to end that a non-fastest pair leaves BUSY - that
// arm prices a slow pair in a sysfs fixture, and a fixture cannot also hide the class from the chooser.
export function ownPinEnabled() {
  const flag = String(process.env.OPENCHQ_LOAD_OWN_PIN || "").trim().toLowerCase();
  return !(flag === "0" || flag === "off" || flag === "false");
}

// The cpus whose maximum clock IS the box maximum, or null when no frequency file answers (never a
// guess: an unreadable class falls back to the inherited affinity and the old refusal).
export function fastestClassCpus(root = cpuSysfsRoot()) {
  const cpus = boxCpus(root);
  if (!cpus.length) return null;
  const freqs = cpus.map((cpu) => coreMaxFreq(cpu, root));
  if (freqs.some((freq) => freq === null)) return null;
  const boxMax = Math.max(...freqs);
  if (!(boxMax > 0)) return null;
  const fast = cpus.filter((cpu, i) => freqs[i] === boxMax);
  return fast.length >= 2 ? fast : null;
}

export function candidatePairs(window, taken) {
  const held = new Set((taken || []).map(Number));
  const list = (window || []).map(Number).slice().sort((a, b) => a - b);
  const out = [];
  // Sibling threads are (N, N+1) with N even: step by two, so the list gives 0,1 2,3 4,5 ... and each
  // cpu appears in at most one candidate.
  for (let i = 0; i < list.length - 1; i += 2) {
    const a = list[i];
    const b = list[i + 1];
    if (b !== a + 1) continue; // a gap in the class (an offline core) breaks the sibling pair
    if (held.has(a) || held.has(b)) continue; // the runner's own pair is subtracted, never graded
    out.push([a, b]);
  }
  return out;
}

// Sample each candidate with no probe running, and keep the first that clears the same cut the graded
// window uses. The pairs passed over are returned with their reading, so the log names them.
export async function quietPair(candidates, cut, ms = PAIR_SCAN_MS) {
  const skipped = [];
  for (const pair of candidates) {
    const reading = coreBusyNow(await coreWindow(pair, ms));
    if (reading !== null && !coreBusyVerdict(reading, cut).contended) return { pair, busy: reading, skipped };
    skipped.push({ pair, busy: reading });
  }
  return { pair: null, busy: null, skipped };
}

// One probe run. Bench-rooms exits 1 on a capacity failure but still prints BENCH_JSON, so keep
// the numbers: that lets the assertions name the exact budget instead of dying on the exit code.
function probe(baseline, pair = null) {
  const before = cpuTimes();
  // PB-757 (b): the child is pinned to the pair the load leg chose, not to whatever affinity the
  // suite's runner handed down. A box without taskset is not a reason to refuse: run unpinned, say so.
  const pin = Array.isArray(pair) && pair.length === 2 && process.platform === "linux";
  const benchArgs = ["tools/bench-rooms.mjs", "1000", "8"];
  let bench = pin
    ? spawnSync("taskset", ["-c", pair.join(","), process.execPath, ...benchArgs], { cwd: root, encoding: "utf8", timeout: 180000 })
    : spawnSync(process.execPath, benchArgs, { cwd: root, encoding: "utf8", timeout: 180000 });
  if (pin && bench.error && bench.error.code === "ENOENT") {
    bench = spawnSync(process.execPath, benchArgs, { cwd: root, encoding: "utf8", timeout: 180000 });
  }
  const after = cpuTimes();
  const output = String(bench.stdout || "");
  const line = output.split("\n").find((row) => row.startsWith("BENCH_JSON "));
  if (!line) {
    const text = String(bench.stderr || bench.error || "exit " + bench.status);
    throw new Error("bench-rooms failed: " + text.trim().split("\n").slice(-3).join(" | "));
  }
  const report = JSON.parse(line.slice("BENCH_JSON ".length));
  if (report.rooms !== 1000 || report.pieces !== 8) {
    throw new Error("bench measured " + report.rooms + " rooms x " + report.pieces + " pieces, not 1000 x 8");
  }
  // Correctness readings are not timing: they must hold on the first sample, and a retry must
  // never paper over a held room being written or a lost round trip.
  assertCorrect(report);
  // Measured across the probe's own window, so it describes the machine this sample raced.
  const busy = busyOver(before, after);
  const iowait = shareOver(before, after, "iowait");
  const [l1] = os.loadavg();
  const cpus = os.cpus().length;
  // The baseline is the quiet window's iowait, read once at the start of the run. A box with no
  // /proc/stat has no baseline and no iowait arm at all -- it falls back to load1/cpus, and the
  // threshold stays null rather than being faked from the fixed value.
  const cuts = probeCuts(baseline);
  const baselineIowait = cuts.baseline;
  const threshold = cuts.threshold;
  const arms = contentionArms({
    busy, iowait, load1: l1, cpus,
    busyCut: CONTENDED, iowaitCut: threshold,
    iowaitFixed: cuts.fixed, iowaitBaseline: baselineIowait, iowaitMargin: cuts.margin,
  });
  return {
    report,
    busy,
    iowait,
    baseline: baselineIowait,
    threshold,
    contended: arms.length > 0,
    why: arms.join(" and "),
    text: hostText({
      busy, iowait, load1: l1, cpus, threshold, baseline: baselineIowait,
      fixed: IOWAIT_FIXED, margin: IOWAIT_MARGIN,
    }),
  };
}

// PB-234 AC1: a quiet window at the START of the run, before any probe sample. It costs wall time
// by design (the card says so), and it is skipped, not faked, when the host has no /proc/stat.
async function quietWindow() {
  const before = cpuTimes();
  if (!before) return null;
  await new Promise((resolve) => setTimeout(resolve, BASELINE_MS));
  const after = cpuTimes();
  return baselineFrom(before, after);
}

function assertCorrect(report) {
  if (report.heldWrites !== 0) throw new Error("a held room was written " + report.heldWrites + " times");
  if (report.heldChanged !== 0) throw new Error("a held room's row changed");
  if (report.heldRoundsMoved !== 0) throw new Error("a held room's clock moved");
  if (report.durable !== 1000) {
    throw new Error("only " + report.durable + "/1000 rooms were durable inside " + report.flushRounds + " rounds");
  }
  if (!report.roundTrip) throw new Error("a saved room did not restore its routes and owners");
  if (!(report.roundTripSteps >= 6 * 60)) {
    throw new Error("round trip restored only " + report.roundTripSteps + " route steps");
  }
}

// PB-779: the host gates, gathered so a SAMPLE fixture run can skip them whole. A fixture is not a
// bench run, so there is no host reading to gate; asking anyway would let a busy box turn a grading
// leg into BUSY for a reason that has nothing to do with the grade. Returns null on a BUSY exit.
async function hostContext(ctx) {
  // PB-736 AC1: the load at START is a reading in the report, so a green can be read against the
  // box it was taken on. AC2: above the threshold, wait for quiet up to the deadline and then leave
  // with BUSY - a skip, never a pass, because no headroom number was measured.
  const startedLoad1 = load1Now();
  const busyCut = loadBusyThreshold();
  const deadlineS = (quietDeadlineMs() / 1000).toFixed(0);
  console.log(
    `load_test: load1 ${startedLoad1.toFixed(2)} at start, busy threshold ${busyCut.toFixed(2)} ` +
      `(quiet wait up to ${deadlineS} s before a BUSY exit)`
  );
  if (busyVerdict(startedLoad1, busyCut).busy) {
    const quiet = await waitForQuiet(busyCut);
    if (quiet === null) {
      const last = load1Now();
      const message =
        `load1 stayed above ${busyCut.toFixed(2)} (last ${last.toFixed(2)}) for the ${deadlineS} s deadline - ` +
        `the host is BUSY, so no headroom was graded and this is NOT a pass`;
      console.log("load_test: BUSY " + message);
      const busy = new Error("BUSY: " + message);
      busy.skip = true;
      if (ctx && typeof ctx.skip === "function") { ctx.skip("BUSY: " + message); return null; }
      throw busy;
    }
    console.log(
      `load_test: quiet after ${(quiet.waitedMs / 1000).toFixed(1)} s at load1 ${quiet.load1.toFixed(2)}`
    );
  }

  // PB-738: the cores this bench may run on, sampled over a window with no probe running. A sample
  // taken on cores an SMT sibling is spinning on is not a measurement of this tree; it leaves BUSY,
  // a skip, never a pass - the same rule PB-736 applies to the box, applied to the cores that matter.
  const held = benchCores();
  const coreCut = coreBusyThreshold();
  // PB-757 (b): pick the load leg's own pair before anything is measured. When the box's fastest class
  // is readable, the candidates are its sibling pairs minus the runner's affinity; the first quiet one
  // is pinned for the child. When no candidate clears, that is the BUSY skip, named with every reading.
  const window = ownPinEnabled() ? fastestClassCpus() : null;
  // Only a PAIR-shaped affinity is "the runner's pair" to subtract. A suite run that was not pinned
  // hands down 32 cpus; no single pair is the runner's then, so the leg picks from the whole class and
  // the child still gets its own pin - the pinned-pair collision this card exists for needs a pin.
  const runnerPair = held && held.length === 2 ? held : null;
  const candidates = window ? candidatePairs(window, runnerPair) : [];
  let cores = held;
  if (candidates.length) {
    const pick = await quietPair(candidates, coreCut);
    if (pick.pair) {
      cores = pick.pair;
      console.log(
        `load_test: bench pair ${cores.join(",")} chosen by the load leg (its own pin; runner holds ` +
          `${held ? held.join(",") : "unread"}${runnerPair ? "" : " - wider than a pair, so nothing is subtracted"}) ` +
          `from ${candidates.map((p) => p.join(",")).join(" ")} - the box's fastest class is ${window.length} cpus` +
          (pick.skipped.length
            ? `; skipped ${pick.skipped.map((s) => s.pair.join(",") + " busy " + (s.busy === null ? "unknown" : pct(s.busy))).join(", ")}`
            : "")
      );
    } else {
      const message =
        `bench cores ${candidates.map((p) => p.join(",")).join(" ")} each read busy over a ${(PAIR_SCAN_MS / 1000).toFixed(1)} s window ` +
        `(${pick.skipped.map((s) => s.pair.join(",") + " " + (s.busy === null ? "unknown" : pct(s.busy))).join(", ")}), and the ` +
        `runner's own affinity (${held ? held.join(",") : "unread"}) is subtracted from the set - so no headroom was graded ` +
        `and this is NOT a pass; ${QUIET_PAIR_HELP}`;
      console.log("load_test: BUSY " + message);
      const busy = new Error("BUSY: " + message);
      busy.skip = true;
      if (ctx && typeof ctx.skip === "function") { ctx.skip("BUSY: " + message); return null; }
      throw busy;
    }
  }
  let coreReading = null;
  if (cores) {
    const measured = await coreWindow(cores);
    coreReading = coreBusyNow(measured);
    console.log(
      `load_test: bench cores ${cores.join(",")} busy ${coreReading === null ? "unknown" : pct(coreReading)} ` +
        `over a ${(CORE_WINDOW_MS / 1000).toFixed(1)} s window, threshold ${pct(coreCut)}`
    );
    if (coreReading === null) {
      console.log("load_test: core window skipped: /proc/stat has no per-cpu rows here, so the cores' own busy share is not faked");
    } else if (coreBusyVerdict(coreReading, coreCut).contended) {
      const message =
        `bench cores ${cores.join(",")} read busy ${pct(coreReading)} > ${pct(coreCut)} over the ` +
        `${(CORE_WINDOW_MS / 1000).toFixed(1)} s window - the CORES are BUSY (an SMT sibling or another ` +
        `process owns them), so no headroom was graded and this is NOT a pass; re-pin to quiet cores in ` +
        `the box's fastest class (${QUIET_PAIR_HELP})`;
      console.log("load_test: BUSY " + message);
      const busy = new Error("BUSY: " + message);
      busy.skip = true;
      if (ctx && typeof ctx.skip === "function") { ctx.skip("BUSY: " + message); return null; }
      throw busy;
    }
  } else {
    console.log("load_test: bench cores unknown (no Cpus_allowed_list), so the per-core arm is skipped");
  }

  // PB-745: the pair must be the box's FASTEST model, not only a quiet one. Both pairs read quiet in
  // the 15314 window - 12,13 (6.0 GHz P-core threads) at 10.6x and 16,17 (4.3 GHz E-cores) at 5.6x -
  // so the busy share above cannot tell them apart and the floor would read the E-core number as a
  // code regression. BUSY again: a skip, never a pass, and the line names the pair and where its
  // price came from. When the class cannot be read the arm says so and does NOT claim a speed.
  let pairModel = null;
  if (cores && cores.length === 2) {
    pairModel = pairVerdict(cores);
    const model = pairModel.model;
    const priced = model.priced === "nothing readable" || model.priced === "no pair"
      ? model.priced
      : `${model.model === null ? "unread" : model.model}${/cpufreq/.test(model.priced) ? " kHz" : ""} via ${model.priced}`;
    console.log(
      `load_test: bench pair ${cores.join(",")} priced ${priced}` +
        (model.known
          ? (model.fastest ? ` - the box's fastest model (${model.boxMax} kHz)` : ` - NOT the box's fastest model (${model.boxMax} kHz)`)
          : " - speed class unknown, so no claim is made about it")
    );
    if (pairModel.busy) {
      console.log("load_test: BUSY " + pairModel.message);
      const busy = new Error("BUSY: " + pairModel.message);
      busy.skip = true;
      if (ctx && typeof ctx.skip === "function") { ctx.skip("BUSY: " + pairModel.message); return null; }
      throw busy;
    }
  } else if (cores) {
    // The fence is a PAIR's. An unpinned run answers with every CPU, and a whole-box affinity has no
    // single speed class to grade: say that rather than calling a mixed list "not the fastest".
    console.log(`load_test: bench pair not graded: affinity covers ${cores.length} cores, not a pair`);
  }

  // AC1/AC5: the baseline window first, and its own line so a reader sees the number the sample
  // will be graded against. No /proc/stat means it is skipped and said so -- never invented.
  const baseline = await quietWindow();
  if (baseline) {
    const threshold = iowaitThreshold(IOWAIT_FIXED, baseline.iowait, IOWAIT_MARGIN);
    console.log(
      `load_test: quiet window ${(BASELINE_MS / 1000).toFixed(1)} s at start: baseline iowait ${pct(baseline.iowait)} ` +
        `busy ${pct(baseline.busy)}; iowait threshold ${pct(threshold)} = max(${pct(IOWAIT_FIXED)} fixed, ` +
        `${pct(baseline.iowait)} baseline + ${pct(IOWAIT_MARGIN)} margin)`
    );
  } else {
    console.log("load_test: quiet window skipped: no /proc/stat, so busy/iowait stay unknown and the baseline is not faked");
  }
  return { startedLoad1, cores, coreReading, pairModel, baseline };
}

export async function run(ctx = {}) {
  const floor = Number(process.env.OPENCHQ_LOAD_HEADROOM) > 0
    ? Number(process.env.OPENCHQ_LOAD_HEADROOM)
    : DEFAULT_HEADROOM;

  // PB-823 (PM ruling, room 16806): the gate is RELATIVE. The 10x number is our own engineering
  // target, not a rule from the original game, so it stays in the output as a WARN line - with host
  // busy, iowait and load1 beside it - and it no longer fails the suite on its own. The verdict that
  // can fail the suite is the tip's median against the base sha's median, measured on the same bench
  // cores in one sitting, and web/test/loadrel.mjs is the only place that decides it.
  //
  // Two doors, both graded by that module:
  //   OPENCHQ_LOAD_RELATIVE_FILE  the WHOLE sitting (base + tip, N=5 each), graded from the file with
  //                               no bench run. The calibration and the mutant arm use this door.
  //   OPENCHQ_LOAD_BASE_FILE      the BASE's samples from this sitting; the node measures the tip
  //                               itself (N=5) and grades its medians against that base's median.
  const sitPath = String(process.env.OPENCHQ_LOAD_RELATIVE_FILE || "").trim();
  const basePath = String(process.env.OPENCHQ_LOAD_BASE_FILE || "").trim();

  // ---- the whole-sitting door: grade the bench script's two sides, measure nothing --------------
  if (sitPath) {
    const parsed = readSitting(sitPath);
    if (parsed.error) throw new Error("relative gate: " + parsed.error);
    // PB-835 wire (frodo 17042 arm (c)): the producer names its skips under base.skipped / tip.skipped
    // and says so itself - it writes no top-level list. The door builds the list the verdict reads and
    // hands it over; the module told the truth, the caller did not ask it to.
    const s = parsed.sitting;
    const skipped = [...(Array.isArray(s.skipped) ? s.skipped : []), ...(Array.isArray(s.base?.skipped) ? s.base.skipped : []), ...(Array.isArray(s.tip?.skipped) ? s.tip.skipped : [])];
    const verdict = relativeVerdict(s.base, s.tip, { ...s, skipped });
    console.log(`load_test: SITTING ${sitPath} - both sides graded from the file, no bench run`);
    console.log("load_test: " + verdict.line);
    for (const metric of METRICS) {
      const value = verdict.tip.median[metric];
      if (!Number.isFinite(value) || value > floor) continue;
      const host = parsed.sitting.tip.host || {};
      console.log(
        `load_test: WARN absolute ${metric} headroom ${fmt(value)} (tip median) is below the shipped ${floor}x floor ` +
          `- WARNING, not a failure (PB-823): host busy ${pctOf(host.busy)} iowait ${pctOf(host.iowait)} ` +
          `load1 ${Number.isFinite(Number(host.load1)) ? Number(host.load1).toFixed(2) : "unknown"}`
      );
    }
    if (!verdict.ok) throw new Error(verdict.line);
    return;
  }

  const baseFile = basePath ? readBase(basePath) : null;
  if (baseFile && baseFile.error) throw new Error("relative gate: " + baseFile.error);
  if (baseFile) {
    console.log(
      `load_test: RELATIVE arm armed - base ${baseFile.base.sha || "unread"} read from ${basePath}, ` +
        `tip measured here against its median (margin ${RELATIVE_MARGIN}x)`
    );
  }

  // PB-779: a sample fixture grades the GRADE, not the machine. It pins the readings the probe would
  // report and skips the host gates, because no host was measured - said out loud, never silently.
  const audit = sampleFixture();
  let host;
  if (audit) {
    console.log(
      `load_test: FIXTURE samples ${audit.map((pair) => pair[0] + "/" + pair[1]).join(", ")} - no bench run, host gates skipped`
    );
    host = { startedLoad1: load1Now(), cores: null, coreReading: null, pairModel: null, baseline: null };
  } else {
    host = await hostContext(ctx);
  }
  if (!host) return;
  const { startedLoad1, cores, coreReading, pairModel, baseline } = host;

  // PB-823: a relative run needs every sample (the verdict is a MEDIAN of them), so it does not stop
  // at the first clear. The absolute arm keeps PB-779's best-of-2: an idle run costs one probe, and
  // only a short one pays for the re-takes that tell a spike apart from a slowdown.
  const relative = Boolean(baseFile);
  const want = relative ? relativeSampleCount() : SAMPLES;
  const taken = [];
  for (let i = 1; i <= want; i++) {
    // A fixture carries one reading per sample; past its last entry there is nothing to stand in for,
    // so the loop ends rather than falling through to the 1000-room bench.
    const pinned = audit ? audit[i - 1] : null;
    if (audit && !pinned) break;
    const sample = pinned ? fixtureSample(pinned) : probe(baseline, cores);
    sample.score = Math.min(sample.report.tickHeadroom, sample.report.roundHeadroom);
    taken.push(sample);
    const budgetS = Number(sample.report.budgetMs) > 0 ? (Number(sample.report.budgetMs) / 1000).toFixed(2) : "the";
    console.log(
      `load_test: sample ${i}/${want} tick ${sample.report.tickHeadroom}x / round ${sample.report.roundHeadroom}x ` +
        `(${sample.score > floor ? "clears" : "short of"} >${floor}x in the ${budgetS} s round), ${sample.text}`
    );
    if (!relative && sample.score > floor) break;
  }

  // PB-779: best-of-2 keeps the better sample, and the leg line names WHICH one it kept. A count
  // alone ("best kept") cannot tell a reader whether the kept read was the first or the re-take, and
  // the re-take is the whole reason the second sample exists.
  const keptAt = taken.reduce((bestAt, sample, at) => (sample.score > taken[bestAt].score ? at : bestAt), 0);
  const best = taken[keptAt];
  const report = best.report;
  const tried = taken.length === 1 ? "1 sample" : taken.length + " samples";
  const kept = "kept sample " + (keptAt + 1) + "/" + taken.length + " tick " + report.tickHeadroom +
    "x / round " + report.roundHeadroom + "x";
  const readings = taken.map((sample, at) => "sample " + (at + 1) + " tick " + sample.report.tickHeadroom +
    "x / round " + sample.report.roundHeadroom + "x").join(", ");

  // The measured line prints BEFORE any grading now, so a WARN run still carries its own numbers
  // instead of dying on a throw that a reader would read as "no sample was taken".
  console.log(
    `load_test: headroom floor ${floor}x, ${report.rooms} rooms x ${report.pieces} pieces, tick ${report.tickHeadroom}x, ` +
      `round ${report.roundHeadroom}x, held ${report.heldWrites} writes, ` +
      `durable ${report.durable}/1000, ${report.roundTripSteps} route steps round-tripped, ` +
      `load1 ${startedLoad1.toFixed(2)} at start (${tried}` +
      (coreReading === null ? "" : `, bench cores ${cores.join(",")} busy ${pct(coreReading)}`) +
      (pairModel ? `, bench pair ${cores.join(",")} ${pairModel.model.model === null ? "unread" : pairModel.model.model}${/cpufreq/.test(pairModel.model.priced) ? " kHz" : ""} via ${pairModel.model.priced}` : "") +
      (taken.length > 1 ? ", " + kept : "") + ", " + best.text + ")" +
      (best.contended ? "; GREEN TAKEN ON A CONTENDED HOST (" + best.why + ") -- re-run alone to confirm the margin" : "")
  );

  // ---- the absolute arm: a WARN line, never a red ---------------------------------------------
  // PM 15849 §2 still keeps the shipped floor at 10x, so the NUMBER does not move here; what moves is
  // what a short read against it means. A reading under the floor on this box is the box's own mood
  // (four shas read 9.1-10.2x in one window, 12/12 red), so it is printed with the host state beside
  // it and the suite is not failed on it. Only the relative arm below can fail.
  const warned = [];
  for (const metric of ["tick", "round"]) {
    const value = metric === "tick" ? report.tickHeadroom : report.roundHeadroom;
    if (value > floor) continue;
    warned.push(metric);
    console.log(
      `load_test: WARN absolute ${metric} headroom ${fmt(value)} is below the shipped ${floor}x floor ` +
        `- WARNING, not a failure (PB-823: the gate is relative to a base sha on the same bench cores); ` +
        `${best.text}; best of ${tried} (${readings}; ${kept})`
    );
  }
  if (!warned.length) {
    console.log(`load_test: absolute ${floor}x floor cleared on both arms (tick ${report.tickHeadroom}x, round ${report.roundHeadroom}x)`);
  }

  // ---- the relative arm: the only thing that can fail the suite -------------------------------
  if (relative) {
    const tipSide = {
      sha: tipSha(),
      pair: cores ? cores.join(",") : null,
      tick: taken.map((sample) => sample.report.tickHeadroom),
      round: taken.map((sample) => sample.report.roundHeadroom),
      host: { busy: best.busy, iowait: best.iowait, load1: startedLoad1 },
    };
    // The base side needs the full MIN_SAMPLES (the margin describes a median of five); the tip side
    // here is what this suite run paid for, and the line prints both counts.
    // PB-835 wire (frodo 17042 arm (c)): baseFile.base.skipped now exists on the base file; hand it
    // to the verdict so a base that dropped a busy sample names it here too.
    const verdict = relativeVerdict(baseFile.base, tipSide, { minTip: 1, skipped: baseFile.base.skipped });
    console.log("load_test: " + verdict.line);
    if (!verdict.ok) throw new Error(verdict.line);
  } else {
    console.log(
      "load_test: WARN relative arm NOT graded - no base readings for this sitting " +
        "(set OPENCHQ_LOAD_BASE_FILE for a suite run, OPENCHQ_LOAD_RELATIVE_FILE for a whole sitting; " +
        "the bench pair and the alternation are the gate's, see the README)"
    );
  }
}

// 0.90x is the calibrated margin and 5 samples per sha is the shape it describes; a suite run that
// wants a longer tip side can ask for it, and this is the only knob (the margin is not one).
function relativeSampleCount() {
  const n = Number(process.env.OPENCHQ_LOAD_SAMPLES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : MIN_SAMPLES;
}

const fmt = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) / 100 + "x" : "unknownx");

// The tip's name for the relative line. A suite run knows the tree it is in, so it asks git; the env
// door stays for a host script that measures a tree it did not check out.
function tipSha() {
  const named = String(process.env.OPENCHQ_LOAD_TIP_SHA || "").trim();
  if (named) return named;
  try {
    const out = spawnSync("git", ["-C", root, "rev-parse", "--short=9", "HEAD"], { encoding: "utf8", timeout: 10000 });
    const sha = String(out.stdout || "").trim();
    return /^[0-9a-f]{7,}$/.test(sha) ? sha : "tip";
  } catch {
    return "tip";
  }
}

function pctOf(value) {
  const n = Number(value);
  return Number.isFinite(n) ? (n * 100).toFixed(0) + "%" : "unknown";
}
