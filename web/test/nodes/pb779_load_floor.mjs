// PB-779 node leg: the load floor is 9x and a leg is graded best-of-2, with the kept sample named.
//
// PM 15788 from frodo's fifteen calibration samples (`0936ddb`, five pairs x three runs): tick min
// 8.2 / median 10.6, round min 9.7 / median 10.3. 9x clears 15/15 on both arms where 10x cleared
// 12/15, and the three reds sat at 5.8-8.2% busy next to greens at 5.5-6.2%, so they were the tick
// arm's noise, not contention. Best-of-2 answers the single-read case: one suite read tick 6.9x on
// sample 1 and 10.2x on sample 2 on the same pair the same hour.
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
//   (c) the shipped floor: DEFAULT_HEADROOM === 9 and SAMPLES === 2; 9.2x clears, 8.6x does not.
//   (d) one clear ends the loop: a first sample that clears means one probe, and the leg line says
//       `1 sample` - the re-take is paid only by a short read.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";

export const name = "pb779_load_floor";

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
        }
      }
    } finally {
      console.log = say;
    }
    return { lines, message, threw: message !== null };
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
    {
      const { threw, message } = await drive("8.1/9.8,8.4/9.9");
      if (!threw) fail("pb779: (b) two short samples were graded GREEN - best-of-2 bought a pass");
      if (!/best of 2 samples/.test(message)) fail("pb779: (b) the red does not say 'best of 2 samples': " + message);
      if (!/sample 1 tick 8\.1x \/ round 9\.8x/.test(message) || !/sample 2 tick 8\.4x \/ round 9\.9x/.test(message)) {
        fail("pb779: (b) the red does not carry both readings: " + message);
      }
      if (!/kept sample 2\/2/.test(message)) fail("pb779: (b) the red does not name the kept sample: " + message);
    }

    // ---- (c) the shipped floor -------------------------------------------------------------------
    if (mod.DEFAULT_HEADROOM !== 9) {
      fail("pb779: (c) DEFAULT_HEADROOM is " + mod.DEFAULT_HEADROOM + ", not the 9x PM 15788 ruled");
    }
    if (mod.SAMPLES !== 2) fail("pb779: (c) SAMPLES is " + mod.SAMPLES + ", not the best-of-2 the ruling names");
    {
      const clear = await drive("9.2/9.4");
      if (clear.threw) fail("pb779: (c) a 9.2x tick sample did not clear a 9x floor: " + clear.message);
      const short = await drive("8.6/8.8");
      if (!short.threw) fail("pb779: (c) an 8.6x tick sample cleared a 9x floor");
      if (!/>9x/.test(short.message)) fail("pb779: (c) the 8.6x red does not name the 9x bar: " + short.message);
    }

    // ---- (d) one clear ends the loop -------------------------------------------------------------
    {
      const { lines, threw, message } = await drive("9.5/9.6");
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
