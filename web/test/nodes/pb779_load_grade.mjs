// PB-779 node leg: a load leg is graded best-of-2 and names the sample it kept, at the shipped 10x floor.
//
// PM 15889 option (i) rules the GRADING half only. The card as filed in 15788 also moved the floor to
// 9x; 15849 §2 keeps the shipped floor at 10x and PB-785 (d) leaves the 9-vs-10 call to the (c)
// numbers, so that half is superseded and this leg asserts the constant did NOT move. What is graded:
// two samples instead of three, the better kept, the leg line naming WHICH sample was kept, and every
// reading printed so a red can never read as if a sample went missing.
//
// The arm drives the REAL run() with OPENCHQ_LOAD_SAMPLE pinned - the readings the probe would
// report - so no 1000-room bench runs and no host is measured. A fixture run says so on its own line
// and skips the host gates; the grade, the kept-sample choice and both printed lines are the code
// under test.
//
// Arms:
//   (a) the kept sample is the better of two: 6.9/10.4 then 10.2/10.6 keeps sample 2, both sample
//       lines carry their own tick and round, and the leg line names `kept sample 2/2`.
//   (b) best-of-2 does not buy a green: 8.1/9.8 and 8.4/9.9 are both short, the run is still red,
//       and the message names `best of 2 samples` with BOTH readings - it must not read as if a
//       sample were missing.
//   (c) the floor is untouched: DEFAULT_HEADROOM === 10 and SAMPLES === 2; 10.4x clears, 9.6x does not.
//   (d) one clear ends the loop: a first sample that clears means one probe, and the leg line says
//       `1 sample` - the re-take is paid only by a short read.
//   (e),(f) PB-823: the host-ceiling band. The shipped floor sits ON this box's ceiling (12 runs over
//       four SHAs, /mnt/nas/host-ops/openchq/pb823/), so a reading in [0.6 x floor, floor] SKIPs with
//       its numbers instead of REDing, and only a reading below the band is a code regression. (e)
//       pins the constant, the edge and eight grade cases; (f) drives the real run() twice - the band
//       leaves ctx.skip carrying its readings/kept sample/pair and prints no green leg line, and a
//       4.8x tick (a ~2x slowdown) throws a NON-skip error naming the regression. This card's pin
//       lives HERE rather than in a node of its own so the suite total stays the card's +0.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";

export const name = "pb779_load_grade";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "load_test.mjs");

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };
  const mod = await import(pathToFileURL(target).href + "?pb779=" + Date.now());

  // The fixture env is this arm's own input; a leaked value would make every later leg of the suite
  // grade a pinned reading, so it is restored in a finally.
  const saved = {
    sample: process.env.OPENCHQ_LOAD_SAMPLE,
    floor: process.env.OPENCHQ_LOAD_HEADROOM,
  };

  // Drive the real run() with one fixture, capturing its lines. Returns {lines, message, threw}.
  async function drive(sample) {
    process.env.OPENCHQ_LOAD_SAMPLE = sample;
    delete process.env.OPENCHQ_LOAD_HEADROOM;
    const lines = [];
    const say = console.log;
    console.log = (...args) => { lines.push(args.map(String).join(" ")); };
    let message = null;
    let skipped = false;
    try {
      msg: {
        try {
          await mod.run({
            fail: (text) => { throw new Error(text); },
            skip: (text) => { const skip = new Error(String(text)); skip.skip = true; throw skip; },
          });
          break msg;
        } catch (err) {
          message = String((err && err.message) || err);
          skipped = Boolean(err && err.skip);
        }
      }
    } finally {
      console.log = say;
    }
    return { lines, message, threw: message !== null, skipped };
  }

  try {
    // ---- (a) the kept sample is the better of two ------------------------------------------------
    {
      const { lines, threw, message } = await drive("6.9/10.4,10.2/10.6");
      if (threw) fail("pb779: (a) the two-sample fixture left red: " + message);
      const sampleLines = lines.filter((line) => /^load_test: sample \d\/2 /.test(line));
      if (sampleLines.length !== 2) {
        fail("pb779: (a) the run printed " + sampleLines.length +
          " sample lines, not both of them: " + JSON.stringify(lines));
      }
      if (!/\btick 10\.2x \/ round 10\.6x\b/.test(sampleLines[1]) || !/\btick 6\.9x \/ round 10\.4x\b/.test(sampleLines[0])) {
        fail("pb779: (a) a sample line lost its own tick/round reading: " +
          JSON.stringify(sampleLines));
      }
      const leg = lines.find((line) => /^load_test: headroom floor /.test(line)) || "";
      if (!/kept sample 2\/2 tick 10\.2x \/ round 10\.6x/.test(leg)) {
        fail("pb779: (a) the leg line does not name the kept sample: " + JSON.stringify(leg));
      }
      if (!/2 samples/.test(leg)) fail("pb779: (a) the leg line does not say 2 samples: " + JSON.stringify(leg));
    }

    // ---- (b) best-of-2 does not buy a green ------------------------------------------------------
    // PB-823 re-anchored this arm: 8.1x and 8.4x are inside the host-ceiling band, so two short
    // samples now leave SKIP-with-reason instead of RED. The arm's claim - best-of-2 is not a pass -
    // is the same claim, and it must still carry both readings so a skip cannot read as a missing sample.
    {
      const { threw, skipped, message } = await drive("8.1/9.8,8.4/9.9");
      if (!threw) fail("pb779: (b) two short samples were graded GREEN - best-of-2 bought a pass");
      if (!skipped) fail("pb779: (b) two in-band samples were graded a RED, not the host-ceiling SKIP: " + message);
      if (!/host ceiling/.test(message)) fail("pb779: (b) the skip does not name the host ceiling: " + message);
      if (!/best of 2 samples/.test(message)) fail("pb779: (b) the skip does not say 'best of 2 samples': " + message);
      if (!/sample 1 tick 8\.1x \/ round 9\.8x/.test(message) || !/sample 2 tick 8\.4x \/ round 9\.9x/.test(message)) {
        fail("pb779: (b) the skip does not carry both readings: " + message);
      }
      if (!/kept sample 2\/2/.test(message)) fail("pb779: (b) the skip does not name the kept sample: " + message);
    }

    // ---- (c) the floor is untouched --------------------------------------------------------------
    if (mod.DEFAULT_HEADROOM !== 10) {
      fail("pb779: (c) DEFAULT_HEADROOM is " + mod.DEFAULT_HEADROOM + ", not the 10x PM 15849 §2 keeps");
    }
    if (mod.SAMPLES !== 2) fail("pb779: (c) SAMPLES is " + mod.SAMPLES + ", not the best-of-2 the ruling names");
    {
      const clear = await drive("10.4/10.6");
      if (clear.threw) fail("pb779: (c) a 10.4x tick sample did not clear a 10x floor: " + clear.message);
      // PB-823: 9.6x is still not a pass, but it is now the host-ceiling SKIP rather than a RED -
      // the floor is the bar, and the band is where this box's ceiling sits against it.
      const short = await drive("9.6/9.8");
      if (!short.threw) fail("pb779: (c) a 9.6x tick sample cleared a 10x floor");
      if (!short.skipped) fail("pb779: (c) a 9.6x tick was graded a RED, not the host-ceiling SKIP: " + short.message);
      if (!/>10x/.test(short.message)) fail("pb779: (c) the 9.6x skip does not name the 10x bar: " + short.message);
    }

    // ---- (d) one clear ends the loop -------------------------------------------------------------
    {
      const { lines, threw, message } = await drive("10.5/10.6");
      if (threw) fail("pb779: (d) a first-sample clear left red: " + message);
      const sampleLines = lines.filter((line) => /^load_test: sample /.test(line));
      if (sampleLines.length !== 1) {
        fail("pb779: (d) a clearing first sample still paid for " + sampleLines.length +
          " probes: " + JSON.stringify(sampleLines));
      }
      const leg = lines.find((line) => /^load_test: headroom floor /.test(line)) || "";
      if (!/\(1 sample,/.test(leg)) fail("pb779: (d) the leg line does not say '1 sample': " + JSON.stringify(leg));
      if (/kept sample/.test(leg)) fail("pb779: (d) a single sample was named as kept out of several: " + JSON.stringify(leg));
    }

    // ---- (e) PB-823: the host-ceiling band, and its arithmetic ------------------------------------
    // The 12-run per-SHA table (/mnt/nas/host-ops/openchq/pb823/) read tick 9.3-10.0x / round
    // 9.5-10.2x over four SHAs with no SHA separable, so the band is where this box's ceiling sits
    // against the shipped floor. The constant and the edge are pinned here; the floor above is not
    // this card's to move.
    if (mod.CEILING_SHARE !== 0.6) {
      fail("pb779: (e) CEILING_SHARE is " + mod.CEILING_SHARE + ", not the 0.6 the 36-sample calibration names");
    }
    {
      const atShipped = mod.headroomGrade(10.5, 10.6, mod.DEFAULT_HEADROOM);
      if (atShipped.edge !== 6) {
        fail("pb779: (e) the band's edge at the shipped floor is " + atShipped.edge + "x, not 6x");
      }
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
          fail("pb779: (e) " + tick + "x/" + round + "x graded " + got.verdict + ", not " + want + " (" + why + ")");
        }
        const armWant = tick <= round ? "tick" : "round";
        if (got.arm !== armWant) fail("pb779: (e) " + tick + "x/" + round + "x named the " + got.arm + " arm, not " + armWant);
      }
    }

    // ---- (f) PB-823: the band SKIPs with its numbers, and a ~2x tick is still RED -----------------
    {
      const band = await drive("9.4/9.8,9.8/10.0");
      if (!band.skipped) fail("pb779: (f) the band did not SKIP (threw=" + band.threw + "): " + band.message);
      const m = band.message || "";
      for (const want of ["host ceiling", "band [6x, 10x]", "sample 1 tick 9.4x", "sample 2 tick 9.8x",
        "kept sample 2/2", "bench pair", "NOT a pass"]) {
        if (!m.includes(want)) fail("pb779: (f) the skip reason does not carry '" + want + "': " + m);
      }
      if (band.lines.some((line) => /^load_test: headroom floor /.test(line))) {
        fail("pb779: (f) a band reading printed the green leg line: " + JSON.stringify(band.lines));
      }
      if (!band.lines.some((line) => /^load_test: SKIP \(host ceiling\)/.test(line))) {
        fail("pb779: (f) the skip is not on the run's own log line: " + JSON.stringify(band.lines));
      }

      const slow = await drive("4.8/9.8");
      if (!slow.threw) fail("pb779: (f) a 4.8x tick was graded a pass");
      if (slow.skipped) fail("pb779: (f) a 4.8x tick left SKIP - the band swallowed a real slowdown");
      const r = slow.message || "";
      for (const want of ["need >10x", "code regression", "band [6x, 10x]"]) {
        if (!r.includes(want)) fail("pb779: (f) the red does not carry '" + want + "': " + r);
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
