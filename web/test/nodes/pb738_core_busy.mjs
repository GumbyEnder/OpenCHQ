// PB-738 node leg: the sample is graded on the BUSY SHARE OF ITS OWN CORES, and a busy core is a
// SKIP, never a pass.
//
// Why this arm exists: load1 is a 60 s average over every core on the box, so two windows with the
// same load1 can read 6.1x and 10.2x (room 15194: the same tree at the same minute read 12.12 ms ->
// 11.6x on 12,13 and 22.79 ms -> 6.1x on 20,21, because another process owned 20,21). PB-736's
// load1 gate cannot see that and must not be relaxed to hide it. What sees it is /proc/stat's
// per-CPU rows restricted to the affinity mask: the cores the next probe will actually get.
//
// The three fixtures at the top are MEASURED windows from this host (PB-738 probe, 2026-12-11, one
// bench-rooms 1000x8 run each, the core window taken immediately before it). They are pair means,
// not the arithmetic lecture: the separate /proc/stat fixture below (core 20 busy, core 21 idle)
// is what teaches the 0.5 mean.
//   measured quiet      12,13, no spinner:  coreBusy 0.0813, load1 3.59, tick 10.8x / round 10.1x -> graded
//   measured contended  20,21, one spinner: coreBusy 0.5084, load1 3.48, tick  5.4x / round  5.4x -> BUSY
//   measured heavy      20,21, two spinners: coreBusy 1.0000, load1 3.56, tick  2.5x / round  2.8x -> BUSY
// All three were taken at load1 3.48-3.59, i.e. inside a 0.11 band that load1 cannot split - while
// the headroom ranges 10.8x to 2.5x. The arm must split them on the core reading ALONE.
//
// A fourth fixture is arithmetic, not a measurement: a core carrying guest time (PB-744, frodo
// 15310 M3). `guest`/`guest_nice` (fields 8,9) are ALREADY inside user/nice, so coreTimes sums
// fields 0..7 only. The fixture reads 0.5 that way and 0.615 (over CORE_BUSY) if the sum is widened
// to ten fields - the guest fix's teeth.

import { pathToFileURL } from "node:url";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb738_core_busy";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "load_test.mjs");

// The measured windows, as readings. A window is one sample: the core busy share the arm sees and
// the headroom bench-rooms measured right after it on that same pair.
export const WINDOWS = [
  { label: "quiet 12,13", cores: [12, 13], coreBusy: 0.0813, load1: 3.59, tickHeadroom: 10.8, roundHeadroom: 10.1 },
  { label: "contended 20,21 (one spinner)", cores: [20, 21], coreBusy: 0.5084, load1: 3.48, tickHeadroom: 5.4, roundHeadroom: 5.4 },
  { label: "heavy 20,21 (two spinners)", cores: [20, 21], coreBusy: 1.0, load1: 3.56, tickHeadroom: 2.5, roundHeadroom: 2.8 },
];

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };
  const skip = typeof ctx.skip === "function" ? ctx.skip : (message) => { const err = new Error(message); err.skip = true; throw err; };

  // A cache-busted import: the fixture env below has to be read by a fresh module, and the suite has
  // already imported load_test.mjs (pb234_threshold, pb736_load_busy do), so a plain import is stale.
  const mod = await import(pathToFileURL(target).href + "?pb738=" + Date.now());
  const { coreBusyVerdict, coreBusy, coreTimes, benchCores, coreBusyThreshold, CORE_BUSY, DEFAULT_HEADROOM } = mod;

  // ---- the header label is PINNED, not a promise (PB-744, frodo 15321) ------------------------
  // The three measured pair means and the arithmetic fixture are different evidence; the header
  // must keep saying which is which. These strings are the label's own words, so a reword reds here.
  // Only the HEADER lines are read: the assertion text below must not be able to satisfy itself.
  const header = readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(0, 30).join("\n");
  for (const pinned of [
    "measured quiet      12,13, no spinner:",
    "measured contended  20,21, one spinner:",
    "measured heavy      20,21, two spinners:",
    "the separate /proc/stat fixture below (core 20 busy, core 21 idle)",
  ]) {
    if (!header.includes(pinned)) fail("pb738: the header label lost its pinned string: " + JSON.stringify(pinned));
  }
  if (header.includes("contended 20,21 (one spinner):")) {
    fail("pb738: the header calls the measured window the arithmetic lecture again (old 'contended 20,21 (one spinner)' label)");
  }

  // ---- the pure decision ---------------------------------------------------------------------
  // The measured windows, graded by their own reading. This is the split the card asks for: the two
  // windows whose load1 differs by 0.03 are 10.3x and 5.5x, and the arm must tell them apart.
  for (const window of WINDOWS) {
    const verdict = coreBusyVerdict(window.coreBusy, CORE_BUSY);
    const expected = window.coreBusy > CORE_BUSY;
    if (verdict.contended !== expected) {
      fail("pb738: " + window.label + " at coreBusy " + window.coreBusy + " was read as " +
        (verdict.contended ? "BUSY" : "graded") + ", expected " + (expected ? "BUSY" : "graded"));
    }
  }
  const quietWindow = WINDOWS[0];
  const loudWindow = WINDOWS[1];
  // The premise, asserted: on load1 these windows are the same box. If a re-measurement ever moves
  // them apart, the fixture stops being evidence that load1 cannot split them and this reds.
  if (Math.abs(loudWindow.load1 - quietWindow.load1) > 0.2) {
    fail("pb738: the fixture windows no longer share a load1 band (" + quietWindow.load1 + " vs " + loudWindow.load1 + "), so they no longer prove the point");
  }
  if (!(quietWindow.tickHeadroom > loudWindow.tickHeadroom * 1.5)) {
    fail("pb738: the fixture windows no longer differ on headroom (" + quietWindow.tickHeadroom + "x vs " + loudWindow.tickHeadroom + "x)");
  }
  if (!(quietWindow.coreBusy < loudWindow.coreBusy)) fail("pb738: the fixture windows do not differ on the core reading");
  if (coreBusyVerdict(CORE_BUSY, CORE_BUSY).contended) fail("pb738: the threshold must be exclusive - a reading exactly at the cut is not BUSY");
  if (coreBusyVerdict(Number.NaN, CORE_BUSY).contended) fail("pb738: an unreadable core reading was read as BUSY instead of unknown");

  // ---- the arithmetic, on a fixture /proc/stat ------------------------------------------------
  // Core 20 fully busy and core 21 fully idle over the window: the mean of the pair is 0.5, which is
  // what "one spinner on one of the bench's two cores" means (measured 0.5067 above).
  const statDir = mkdtempSync(path.join(tmpdir(), "pb738-stat-"));
  const beforeFile = path.join(statDir, "before");
  const afterFile = path.join(statDir, "after");
  writeFileSync(beforeFile, "cpu  0 0 0 0 0 0 0 0 0 0\ncpu20 100 0 0 100 0 0 0 0 0 0\ncpu21 100 0 0 100 0 0 0 0 0 0\n");
  writeFileSync(afterFile, "cpu  0 0 0 0 0 0 0 0 0 0\ncpu20 1100 0 0 100 0 0 0 0 0 0\ncpu21 100 0 0 900 0 0 0 0 0 0\n");
  const before = coreTimes([20, 21], beforeFile);
  const after = coreTimes([20, 21], afterFile);
  const mean = coreBusy(before, after, [20, 21]);
  if (mean === null || Math.abs(mean - 0.5) > 1e-9) fail("pb738: one busy core of a pair read " + mean + ", expected 0.5");
  const one = coreBusy(before, after, [20]);
  if (one === null || Math.abs(one - 1) > 1e-9) fail("pb738: the busy core alone read " + one + ", expected 1");
  if (coreBusy(before, after, [30]) !== null) fail("pb738: a core the fixture does not carry was averaged as if it were 0");
  if (coreBusy(null, after, [20, 21]) !== null) fail("pb738: a missing window was read as an idle one");

  // ---- guest time is already inside user: sum fields 0..7 only (PB-744, frodo 15310 M3) ------
  // Guest time (fields 8,9) is accounted INSIDE user/nice by the kernel, so summing all ten fields
  // double-counts it; on this box a guest core read 126% before slice(0,8) existed. The fixture:
  // over the window user grows by 100 (60 of that guest) and idle grows by 100. Fields 0..7 give
  // 100/200 = 0.5 busy (quiet); fields 0..9 would give 160/260 = 0.615, over CORE_BUSY, i.e. a
  // spurious BUSY on a core with a third of its time idle. Widening the slice must red here.
  const guestBefore = path.join(statDir, "guest-before");
  const guestAfter = path.join(statDir, "guest-after");
  writeFileSync(guestBefore, "cpu20 1000 0 0 100 0 0 0 0 600 0\n");
  writeFileSync(guestAfter, "cpu20 1100 0 0 200 0 0 0 0 660 0\n");
  const guestShare = coreBusy(coreTimes([20], guestBefore), coreTimes([20], guestAfter), [20]);
  if (guestShare === null || Math.abs(guestShare - 0.5) > 1e-9) {
    fail("pb738: guest time was counted twice - the core read " + guestShare + ", expected 0.5 with fields 0..7 (user 1000/guest 600 -> user 1100/guest 660, idle +100)");
  }
  const tenFieldShare = 1 - 100 / 260;   // the same rows summed over fields 0..9
  if (!(tenFieldShare > CORE_BUSY)) {
    fail("pb738: the guest fixture no longer separates the two sums (" + tenFieldShare + " does not cross " + CORE_BUSY + "), so it cannot prove the fix");
  }

  // ---- the affinity mask is where the bench will run -----------------------------------------
  const maskFile = path.join(statDir, "status");
  writeFileSync(maskFile, "Name:\tnode\nCpus_allowed_list:\t12,13\n");
  const pair = benchCores(maskFile);
  if (JSON.stringify(pair) !== JSON.stringify([12, 13])) fail("pb738: taskset -c 12,13 parsed as " + JSON.stringify(pair));
  writeFileSync(maskFile, "Name:\tnode\nCpus_allowed_list:\t12-13,20\n");
  const mixed = benchCores(maskFile);
  if (JSON.stringify(mixed) !== JSON.stringify([12, 13, 20])) fail("pb738: 12-13,20 parsed as " + JSON.stringify(mixed));
  const real = benchCores();
  if (real !== null && !Array.isArray(real)) fail("pb738: the live affinity mask did not parse to a list");

  // ---- BUSY is a skip, never a pass ----------------------------------------------------------
  const saved = {
    core: process.env.OPENCHQ_CORE_FIXTURE,
    load: process.env.OPENCHQ_LOAD_FIXTURE,
    quiet: process.env.OPENCHQ_LOAD_QUIET_MS,
    poll: process.env.OPENCHQ_LOAD_POLL_MS,
  };
  try {
    if (real === null) {
      skip("no Cpus_allowed_list on this host, so the BUSY fixture arm cannot run (the pure arms above did)");
    }
    process.env.OPENCHQ_CORE_FIXTURE = String(CORE_BUSY + 0.25);
    process.env.OPENCHQ_LOAD_FIXTURE = "1";        // the box arm must not fire first
    process.env.OPENCHQ_LOAD_QUIET_MS = "0";
    process.env.OPENCHQ_LOAD_POLL_MS = "1";
    if (coreBusyThreshold() !== CORE_BUSY) fail("pb738: the fixture did not change the reading the arm sees");
    let threw = null;
    try {
      await mod.run({ fail: (message) => { throw new Error(message); }, skip: (message) => { const err = new Error(message); err.skip = true; throw err; } });
    } catch (err) {
      threw = err;
    }
    if (!threw) fail("pb738: a BUSY core fixture ran the probe to completion - a busy core became a PASS");
    const message = String((threw && threw.message) || "");
    if (!/^BUSY:/.test(message)) fail("pb738: the busy-core exit printed '" + message.slice(0, 80) + "', expected a BUSY status");
    if (!threw.skip) fail("pb738: the busy-core exit is not marked skip, so the suite would count it as a failure");
    if (!/NOT a pass/i.test(message)) fail("pb738: the BUSY line does not say it is not a pass");
    if (!/bench cores/.test(message)) fail("pb738: the BUSY line does not name the cores it measured");
  } finally {
    for (const [key, value] of Object.entries({
      OPENCHQ_CORE_FIXTURE: saved.core,
      OPENCHQ_LOAD_FIXTURE: saved.load,
      OPENCHQ_LOAD_QUIET_MS: saved.quiet,
      OPENCHQ_LOAD_POLL_MS: saved.poll,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  // ---- the floor is the PM 15788 calibration --------------------------------------------------
  // PB-779 moved it 10 -> 9 by name (PM 15788); the pin still reds on any other number.
  if (DEFAULT_HEADROOM !== 9) fail("pb738: DEFAULT_HEADROOM moved to " + DEFAULT_HEADROOM + "; PM 15788 set the 9x floor and no later card has moved it");
  if (CORE_BUSY !== 0.35) fail("pb738: the core threshold moved to " + CORE_BUSY + " without a calibration behind it");
}
