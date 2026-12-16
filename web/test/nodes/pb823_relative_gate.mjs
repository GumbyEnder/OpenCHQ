// PB-823 node leg: the load gate is RELATIVE, and 0.90x of the base's median is the line it draws.
//
// PM ruling, room 16806: the fix is in the bench setup and in how the gate compares - not in a new
// floor. The 10x number is our own engineering target, so it stays printed and stops being a verdict;
// what can fail the suite is the tip's median tick or round headroom falling below 0.90x the base sha's
// median, both measured on the same bench cores in one sitting. pb779 (b) and (c) were re-anchored to
// the WARN shape; this node grades the relative half.
//
// Arms:
//   (a) the median, not the best sample: five readings with one high outlier land on the middle value,
//       so a single lucky sample cannot lift the tip's number and a single spike cannot sink it.
//   (b) the same tree on both sides is GREEN: identical readings, ratio 1.0, no false red - this is
//       the AC's "base vs base", in the code that decides it.
//   (c) ~half the tick cost FAILS the tick arm, and the line names both medians, the ratio and the
//       margin. A regime that doubles the tick cannot pass by being inside the host's own spread.
//   (d) the edge is graded at the margin: 0.91x passes, 0.89x fails, on both arms.
//   (e) an under-sampled side is REFUSED by name (4 samples, need 5) instead of graded on four numbers.
//   (f) the file door, driven through the REAL run(): OPENCHQ_LOAD_RELATIVE_FILE is read, both sides
//       graded, the table printed, PASS/FAIL decided - and the mutant sitting throws.
//   (g) the base-file door, driven through the REAL run() with a sample fixture (no bench): the tip's
//       own five readings are graded against the sitting's base median.
//   (h) a base file older than 2 h is REFUSED by name (age and limit in the message) and spends no
//       bench samples; the same file at 1.9 h still grades. Freshness is the gate's own condition.
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { MIN_SAMPLES, RELATIVE_MARGIN, median, relativeVerdict } from "../loadrel.mjs";

export const name = "pb823_relative_gate";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "load_test.mjs");

const side = (sha, tick, round) => ({ sha, pair: "2,3", tick, round });

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };

  // ---- (a) the median, and the constants the margin is read against ----------------------------
  if (RELATIVE_MARGIN !== 0.9) fail("pb823: the margin is " + RELATIVE_MARGIN + ", not the calibrated 0.90");
  if (MIN_SAMPLES !== 5) fail("pb823: the sample floor is " + MIN_SAMPLES + ", not the ruled N=5");
  if (median([9.4, 9.8, 9.6, 10.4, 9.5]) !== 9.6) {
    fail("pb823: (a) median of 9.4/9.8/9.6/10.4/9.5 is " + median([9.4, 9.8, 9.6, 10.4, 9.5]) + ", not 9.6");
  }
  if (median([9.4, 9.8, 9.6, 10.4]) !== 9.7) fail("pb823: (a) an even count is not the mean of the middle pair");
  if (median([]) !== null) fail("pb823: (a) an empty side answered a number instead of null");

  // ---- (b) base vs base is GREEN ---------------------------------------------------------------
  {
    const readings = [9.4, 9.8, 9.6, 10.1, 9.5];
    const verdict = relativeVerdict(side("8ba70dc", readings, readings), side("8ba70dc", readings, readings));
    if (!verdict.ok) fail("pb823: (b) the same tree on both sides went RED: " + verdict.line);
    for (const row of verdict.rows) {
      if (row.ratio !== 1) fail("pb823: (b) " + row.metric + " ratio for identical sides is " + row.ratio);
    }
    if (!/^relative gate PASS: /.test(verdict.line)) fail("pb823: (b) the pass line does not name itself: " + verdict.line);
    if (!/margin 0\.9x/.test(verdict.line)) fail("pb823: (b) the pass line does not print the margin: " + verdict.line);
  }

  // ---- (c) a doubled tick cost FAILS the tick arm ----------------------------------------------
  {
    const base = side("8ba70dc", [9.4, 9.8, 9.6, 10.1, 9.5], [9.8, 10, 9.9, 10.1, 9.7]);
    const tip = side("mutant", [4.7, 4.9, 4.8, 5.0, 4.8], [9.7, 9.9, 9.8, 10, 9.6]);
    const verdict = relativeVerdict(base, tip);
    if (verdict.ok) fail("pb823: (c) a ~2x tick cost passed the relative gate: " + verdict.line);
    if (!/^relative gate FAIL: /.test(verdict.line)) fail("pb823: (c) the fail line does not name itself: " + verdict.line);
    if (!/tick 4\.8x \/ base 9\.6x = 0\.5x is below the 0\.9x margin/.test(verdict.line)) {
      fail("pb823: (c) the fail line does not name the tick medians, the ratio and the margin: " + verdict.line);
    }
    if (/round/.test(verdict.fails.join(" "))) fail("pb823: (c) the round arm reds too, so this arm proves nothing about the tick: " + verdict.line);
    const tickRow = verdict.rows.find((row) => row.metric === "tick");
    if (!tickRow || tickRow.pass !== false || Math.abs(tickRow.ratio - 0.5) > 0.001) {
      fail("pb823: (c) the tick row is not a 0.5x fail: " + JSON.stringify(tickRow));
    }
  }

  // ---- (d) the edge is the margin --------------------------------------------------------------
  {
    const base = side("b", [10, 10, 10, 10, 10], [10, 10, 10, 10, 10]);
    const over = relativeVerdict(base, side("t", [9.1, 9.1, 9.1, 9.1, 9.1], [9.1, 9.1, 9.1, 9.1, 9.1]));
    if (!over.ok) fail("pb823: (d) 0.91x of the base median went RED: " + over.line);
    const under = relativeVerdict(base, side("t", [8.9, 8.9, 8.9, 8.9, 8.9], [8.9, 8.9, 8.9, 8.9, 8.9]));
    if (under.ok) fail("pb823: (d) 0.89x of the base median passed: " + under.line);
    if (under.fails.length !== 2) fail("pb823: (d) 0.89x on both arms produced " + under.fails.length + " fails, not 2: " + under.line);
  }

  // ---- (e) an under-sampled side is refused by name --------------------------------------------
  {
    const verdict = relativeVerdict(
      side("base", [9.6, 9.6, 9.6, 9.6], [9.6, 9.6, 9.6, 9.6]),
      side("tip", [9.6, 9.6, 9.6, 9.6], [9.6, 9.6, 9.6, 9.6])
    );
    if (verdict.ok) fail("pb823: (e) two 4-sample sides passed a 5-sample margin: " + verdict.line);
    if (!/has 4 tick samples, not the 5/.test(verdict.line)) fail("pb823: (e) the refusal does not name the count: " + verdict.line);
  }

  // ---- (f) and (g) both doors, driven through the real run() -----------------------------------
  const dir = mkdtempSync(path.join(os.tmpdir(), "pb823-"));
  const saved = {
    sample: process.env.OPENCHQ_LOAD_SAMPLE,
    floor: process.env.OPENCHQ_LOAD_HEADROOM,
    sitting: process.env.OPENCHQ_LOAD_RELATIVE_FILE,
    base: process.env.OPENCHQ_LOAD_BASE_FILE,
    count: process.env.OPENCHQ_LOAD_SAMPLES,
    tipSha: process.env.OPENCHQ_LOAD_TIP_SHA,
  };
  const restore = () => {
    for (const [key, value] of Object.entries({
      OPENCHQ_LOAD_SAMPLE: saved.sample,
      OPENCHQ_LOAD_HEADROOM: saved.floor,
      OPENCHQ_LOAD_RELATIVE_FILE: saved.sitting,
      OPENCHQ_LOAD_BASE_FILE: saved.base,
      OPENCHQ_LOAD_SAMPLES: saved.count,
      OPENCHQ_LOAD_TIP_SHA: saved.tipSha,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };

  // Run the node and keep its lines; a throw is returned, not raised.
  async function drive(mod) {
    const lines = [];
    const say = console.log;
    console.log = (...args) => { lines.push(args.map(String).join(" ")); };
    let message = null;
    try {
      await mod.run({
        fail: (text) => { throw new Error(text); },
        skip: (text) => { const skip = new Error(String(text)); skip.skip = true; throw skip; },
      });
    } catch (err) {
      message = String((err && err.message) || err);
    } finally {
      console.log = say;
    }
    return { lines, message, threw: message !== null };
  }

  try {
    const mod = await import(pathToFileURL(target).href + "?pb823=" + Date.now());

    // (f) the whole-sitting door: no bench run, both sides graded from the file.
    const good = path.join(dir, "sitting-good.json");
    writeFileSync(good, JSON.stringify({
      margin: RELATIVE_MARGIN,
      base: { sha: "8ba70dc", tick: [9.4, 9.8, 9.6, 10.1, 9.5], round: [9.8, 10, 9.9, 10.1, 9.7] },
      tip: { sha: "352a3e5", tick: [9.7, 9.5, 9.9, 9.6, 9.8], round: [9.9, 9.8, 10, 9.7, 9.9] },
    }));
    delete process.env.OPENCHQ_LOAD_SAMPLE;
    delete process.env.OPENCHQ_LOAD_BASE_FILE;
    delete process.env.OPENCHQ_LOAD_SAMPLES;
    process.env.OPENCHQ_LOAD_RELATIVE_FILE = good;
    {
      const { lines, threw, message } = await drive(mod);
      if (threw) fail("pb823: (f) a passing sitting threw: " + message);
      if (!lines.some((line) => /^load_test: SITTING /.test(line))) {
        fail("pb823: (f) the run did not say it graded the sitting: " + JSON.stringify(lines));
      }
      const line = lines.find((entry) => /^load_test: relative gate /.test(entry)) || "";
      if (!/PASS/.test(line)) fail("pb823: (f) the sitting did not pass: " + JSON.stringify(lines));
      if (!/tip 352a3e5 vs base 8ba70dc/.test(line)) fail("pb823: (f) the line does not name both shas: " + line);
      if (!/tick 9\.7x\/9\.6x = 1\.01x/.test(line)) fail("pb823: (f) the tick row is not the sitting's medians: " + line);
    }

    const bad = path.join(dir, "sitting-mutant.json");
    writeFileSync(bad, JSON.stringify({
      base: { sha: "8ba70dc", tick: [9.4, 9.8, 9.6, 10.1, 9.5], round: [9.8, 10, 9.9, 10.1, 9.7] },
      tip: { sha: "mutant", tick: [4.7, 4.9, 4.8, 5.0, 4.8], round: [9.7, 9.9, 9.8, 10, 9.6] },
    }));
    process.env.OPENCHQ_LOAD_RELATIVE_FILE = bad;
    {
      const { threw, message } = await drive(mod);
      if (!threw) fail("pb823: (f) a double-tick sitting was graded GREEN");
      if (!/relative gate FAIL/.test(message) || !/below the 0\.9x margin/.test(message)) {
        fail("pb823: (f) the mutant sitting did not fail on the margin by name: " + message);
      }
    }
    delete process.env.OPENCHQ_LOAD_RELATIVE_FILE;

    // (g) the base-file door: the tip is measured here, the base is the sitting's median.
    const baseFile = path.join(dir, "base.json");
    writeFileSync(baseFile, JSON.stringify({
      sha: "8ba70dc", pair: "2,3",
      tick: [9.4, 9.8, 9.6, 10.1, 9.5], round: [9.8, 10, 9.9, 10.1, 9.7],
    }));
    process.env.OPENCHQ_LOAD_BASE_FILE = baseFile;
    process.env.OPENCHQ_LOAD_TIP_SHA = "352a3e5";
    process.env.OPENCHQ_LOAD_SAMPLE = "9.7/9.9,9.5/9.8,9.9/10,9.6/9.7,9.8/9.9";
    delete process.env.OPENCHQ_LOAD_SAMPLES;
    {
      const { lines, threw, message } = await drive(mod);
      if (threw) fail("pb823: (g) a base-file run with a matching tip threw: " + message);
      if (!lines.some((line) => /^load_test: RELATIVE arm armed - base 8ba70dc /.test(line))) {
        fail("pb823: (g) the run did not say the relative arm was armed: " + JSON.stringify(lines));
      }
      const samples = lines.filter((line) => /^load_test: sample \d\/5 /.test(line));
      if (samples.length !== 5) {
        fail("pb823: (g) the relative run took " + samples.length + " samples, not the 5 the margin describes: " +
          JSON.stringify(lines));
      }
      const line = lines.find((entry) => /^load_test: relative gate /.test(entry)) || "";
      if (!/PASS/.test(line)) fail("pb823: (g) the matching tip did not pass: " + JSON.stringify(lines));
      if (!/n tip 5\/base 5/.test(line)) fail("pb823: (g) the line does not print both counts: " + line);
    }

    process.env.OPENCHQ_LOAD_SAMPLE = "4.8/9.9,4.7/9.8,4.9/10,4.8/9.7,4.7/9.9";
    {
      const { threw, message } = await drive(mod);
      if (!threw) fail("pb823: (g) a tip reading half the base's tick passed the base-file door");
      if (!/tick .* below the 0\.9x margin/.test(message)) {
        fail("pb823: (g) the doubled-tick tip did not fail on the margin by name: " + message);
      }
    }
    // (h) a base file from an EARLIER sitting is refused by name, not graded (PM, room 16820).
    // The host moves 9.1-10.2x between windows, so an old base compares two moods. Freshness is the
    // gate's own condition; a stale file must say its age and the limit instead of producing a ratio.
    process.env.OPENCHQ_LOAD_SAMPLE = "9.7/9.9,9.5/9.8,9.9/10,9.6/9.7,9.8/9.9";
    {
      const stale = path.join(dir, "base-stale.json");
      writeFileSync(stale, JSON.stringify({
        sha: "8ba70dc", pair: "2,3",
        tick: [9.4, 9.8, 9.6, 10.1, 9.5], round: [9.8, 10, 9.9, 10.1, 9.7],
      }));
      const threeHoursAgo = (Date.now() - 3 * 3600 * 1000) / 1000;
      utimesSync(stale, threeHoursAgo, threeHoursAgo);
      process.env.OPENCHQ_LOAD_BASE_FILE = stale;
      const { lines, threw, message } = await drive(mod);
      if (!threw) fail("pb823: (h) a 3 h old base file was graded instead of refused: " + JSON.stringify(lines));
      if (!message.includes("past the 2 h limit")) {
        fail("pb823: (h) the refusal does not name the 2 h limit: " + message);
      }
      if (!message.includes("3 h old")) fail("pb823: (h) the refusal does not name the file's age: " + message);
      if (!message.includes("same sitting as this tip") || !message.includes("re-bench the base")) {
        fail("pb823: (h) the refusal does not say what to do instead: " + message);
      }
      if (lines.some((line) => line.startsWith("load_test: sample "))) {
        fail("pb823: (h) a stale base still spent bench samples: " + JSON.stringify(lines));
      }
      // The edge: the same file under the limit is still a base (1.9 h reads, it does not refuse).
      const fresh = path.join(dir, "base-fresh-edge.json");
      writeFileSync(fresh, JSON.stringify({
        sha: "8ba70dc", pair: "2,3",
        tick: [9.4, 9.8, 9.6, 10.1, 9.5], round: [9.8, 10, 9.9, 10.1, 9.7],
      }));
      const nearlyTwoHoursAgo = (Date.now() - 1.9 * 3600 * 1000) / 1000;
      utimesSync(fresh, nearlyTwoHoursAgo, nearlyTwoHoursAgo);
      process.env.OPENCHQ_LOAD_BASE_FILE = fresh;
      const edge = await drive(mod);
      if (edge.threw) fail("pb823: (h) a 1.9 h old base file was refused: " + edge.message);
      if (!edge.lines.some((line) => line.startsWith("load_test: relative gate PASS"))) {
        fail("pb823: (h) a 1.9 h old base did not grade: " + JSON.stringify(edge.lines));
      }
    }
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
}