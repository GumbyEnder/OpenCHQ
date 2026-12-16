// PB-823 node leg: the load leg has three verdicts, and the host cannot turn a SHA red by itself.
//
// The card's premise (measured 2026-12-16, `/mnt/nas/host-ops/openchq/pb823/`): on this box the
// shipped 10x floor sits ON the probe's ceiling. 12 load-node runs over four SHAs (8ba70dc live,
// 352a3e5, 5755830, 0236850) read tick 9.3-10.0x / round 9.5-10.2x with the host 6-7% busy, 0 GREEN,
// no SHA separable; one hour earlier the same pin read the BASE 10.4x and the TIP 10.3x. A reading
// in that band is a fact about the machine, so PB-823 grades it SKIP-with-reason instead of RED and
// keeps RED for a reading no host mood explains.
//
// Arms:
//   (a) the band is pinned: CEILING_SHARE 0.6 on the shipped 10x floor is an edge at 6.0x, and the
//       floor itself did not move.
//   (b) the grade: a clear is a pass; 9.6x / 6.6x / exactly 6.0x are the band; 5.9x and the ~2x
//       slowdown's 4.8x are red. 9.6x tick beside a 12x round is the band on the TICK arm, not a pass.
//   (c) driven through the real run() with a pinned sample: the band leaves ctx.skip with the
//       readings, the kept sample, the band and the pair in the sentence, and prints NO green leg line.
//   (d) driven through the real run() with a ~2x-slow tick: it throws a NON-skip error that says code
//       regression and names the band, so the skip path cannot swallow a real slowdown.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const name = "pb823_load_ceiling";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "load_test.mjs");

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };
  const mod = await import(pathToFileURL(target).href + "?pb823=" + Date.now());

  // ---- (a) the band is pinned ------------------------------------------------------------------
  if (mod.CEILING_SHARE !== 0.6) {
    fail("pb823: (a) CEILING_SHARE is " + mod.CEILING_SHARE + ", not the 0.6 the 36-sample calibration names");
  }
  if (mod.DEFAULT_HEADROOM !== 10) {
    fail("pb823: (a) DEFAULT_HEADROOM is " + mod.DEFAULT_HEADROOM + "; the 10x floor is not this card's to move");
  }
  const atShipped = mod.headroomGrade(10.5, 10.6, mod.DEFAULT_HEADROOM);
  if (atShipped.edge !== 6) {
    fail("pb823: (a) the band's edge at the shipped floor is " + atShipped.edge + "x, not 6x");
  }

  // ---- (b) the grade, arm by arm ---------------------------------------------------------------
  const cases = [
    [10.4, 10.6, "pass", "a clear on both arms"],
    [9.6, 9.8, "ceiling", "the live SHA's own reading"],
    [6.6, 9.9, "ceiling", "the worst honest sample (a host spike)"],
    [6.0, 9.9, "ceiling", "the band's edge, inclusive"],
    [5.9, 9.9, "red", "just below the band"],
    [4.8, 9.8, "red", "a tick slowed ~2x"],
    [9.6, 12.0, "ceiling", "a short tick beside a long round"],
    [12.0, 9.6, "ceiling", "a short round beside a long tick"],
  ];
  for (const [tick, round, want, why] of cases) {
    const got = mod.headroomGrade(tick, round, 10);
    if (got.verdict !== want) {
      fail("pb823: (b) " + tick + "x/" + round + "x graded " + got.verdict + ", not " + want + " (" + why + ")");
    }
    const armWant = tick <= round ? "tick" : "round";
    if (got.arm !== armWant) fail("pb823: (b) " + tick + "x/" + round + "x named the " + got.arm + " arm, not " + armWant);
  }

  // ---- drive the real run() with a pinned sample ----------------------------------------------
  const saved = {
    sample: process.env.OPENCHQ_LOAD_SAMPLE,
    floor: process.env.OPENCHQ_LOAD_HEADROOM,
  };
  async function drive(sample) {
    process.env.OPENCHQ_LOAD_SAMPLE = sample;
    delete process.env.OPENCHQ_LOAD_HEADROOM;
    const lines = [];
    const say = console.log;
    console.log = (...args) => { lines.push(args.map(String).join(" ")); };
    let message = null;
    let skipped = false;
    try {
      await mod.run({
        fail: (text) => { throw new Error(text); },
        skip: (text) => { const skip = new Error(String(text)); skip.skip = true; throw skip; },
      });
    } catch (err) {
      message = String((err && err.message) || err);
      skipped = Boolean(err && err.skip);
    } finally {
      console.log = say;
    }
    return { lines, message, skipped, threw: message !== null };
  }

  try {
    // ---- (c) the band SKIPs, with its numbers --------------------------------------------------
    {
      const band = await drive("9.4/9.8,9.8/10.0");
      if (!band.skipped) {
        fail("pb823: (c) the band did not SKIP (threw=" + band.threw + "): " + band.message);
      }
      const m = band.message || "";
      for (const want of ["host ceiling", "band [6x, 10x]", "sample 1 tick 9.4x", "sample 2 tick 9.8x",
        "kept sample 2/2", "bench pair", "NOT a pass"]) {
        if (!m.includes(want)) fail("pb823: (c) the skip reason does not carry '" + want + "': " + m);
      }
      if (band.lines.some((line) => /^load_test: headroom floor /.test(line))) {
        fail("pb823: (c) a band reading printed the green leg line: " + JSON.stringify(band.lines));
      }
      if (!band.lines.some((line) => /^load_test: SKIP \(host ceiling\)/.test(line))) {
        fail("pb823: (c) the skip is not on the run's own log line: " + JSON.stringify(band.lines));
      }
    }

    // ---- (d) a ~2x slowdown is still RED, and never a skip -------------------------------------
    {
      const slow = await drive("4.8/9.8");
      if (!slow.threw) fail("pb823: (d) a 4.8x tick was graded a pass");
      if (slow.skipped) fail("pb823: (d) a 4.8x tick left SKIP - the band swallowed a real slowdown");
      const m = slow.message || "";
      for (const want of ["need >10x", "code regression", "band [6x, 10x]"]) {
        if (!m.includes(want)) fail("pb823: (d) the red does not carry '" + want + "': " + m);
      }
    }
  } finally {
    for (const [key, value] of Object.entries({
      OPENCHQ_LOAD_SAMPLE: saved.sample,
      OPENCHQ_LOAD_HEADROOM: saved.floor,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
