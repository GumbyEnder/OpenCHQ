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
//   (b) best-of-2 never buys a green against the ABSOLUTE floor, but since PB-823 (PM 16806) the floor
//       is a WARN: 8.1/9.8 and 8.4/9.9 both print a WARN line carrying their own reading and the kept
//       sample, and the run is GREEN. Only the relative arm can fail the suite.
//   (c) the floor is untouched: DEFAULT_HEADROOM === 10 and SAMPLES === 2; 10.4x clears and prints no
//       WARN, 9.6x prints a WARN naming the 10x bar.
//   (d) one clear ends the loop: a first sample that clears means one probe, and the leg line says
//       `1 sample` - the re-take is paid only by a short read.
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
    relative: process.env.OPENCHQ_LOAD_RELATIVE_FILE,
    base: process.env.OPENCHQ_LOAD_BASE_FILE,
    count: process.env.OPENCHQ_LOAD_SAMPLES,
  };

  // Drive the real run() with one fixture, capturing its lines. Returns {lines, message, threw}.
  async function drive(sample) {
    process.env.OPENCHQ_LOAD_SAMPLE = sample;
    delete process.env.OPENCHQ_LOAD_HEADROOM;
    // PB-823: the relative doors are a gate run's, not this pin's. Left set (a suite run armed with a
    // base file), they would make the fixture run try to grade relative and this arm would measure the
    // harness instead of the floor rule.
    delete process.env.OPENCHQ_LOAD_RELATIVE_FILE;
    delete process.env.OPENCHQ_LOAD_BASE_FILE;
    delete process.env.OPENCHQ_LOAD_SAMPLES;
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
      // PB-1070: the grading half has its OWN observable, distinct from the naming clause below. The
      // kept sample is the BETTER of the two, and the better sample (10.2x tick) clears the 10x floor,
      // so this run prints no absolute WARN. A grade pinned to sample 1 keeps the worse 6.9x read and
      // prints a WARN - that is M-1's red, and it is not the leg-line clause M-2 also emits (frodo
      // #20278: key a row on the distinct clause, never on a message another mutant also emits).
      const keptWarns = lines.filter((line) => /^load_test: WARN absolute /.test(line));
      if (keptWarns.length) {
        fail("pb779: (a) the grade kept a short sample: the kept sample did not clear the 10x floor: " +
          JSON.stringify(keptWarns));
      }
      const leg = lines.find((line) => /^load_test: headroom floor /.test(line)) || "";
      if (!/kept sample 2\/2 tick 10\.2x \/ round 10\.6x/.test(leg)) {
        fail("pb779: (a) the leg line does not name the kept sample: " + JSON.stringify(leg));
      }
      if (!/2 samples/.test(leg)) fail("pb779: (a) the leg line does not say 2 samples: " + JSON.stringify(leg));
    }

    // ---- (b) two short samples are a WARN, not a red (PB-823) ------------------------------------
    // The absolute floor no longer fails the suite: PM 16806 rules the gate relative, so the same two
    // short readings must still print, and print as WARN lines carrying both samples, and the run must
    // come back GREEN. A pin that still expected a throw here is what would red the suite on a quiet box.
    {
      const { lines, threw, message } = await drive("8.1/9.8,8.4/9.9");
      if (threw) fail("pb779: (b) two short samples still failed the suite after PB-823 made the floor a WARN: " + message);
      const warns = lines.filter((line) => /^load_test: WARN absolute /.test(line));
      if (warns.length !== 2) {
        fail("pb779: (b) the short run printed " + warns.length + " absolute WARN lines, not one per arm: " +
          JSON.stringify(lines));
      }
      const all = warns.join("\n");
      if (!/tick 8\.4x/.test(all) || !/round 9\.9x/.test(all)) {
        fail("pb779: (b) the WARN lines do not carry both readings: " + all);
      }
      if (!/kept sample 2\/2/.test(all)) fail("pb779: (b) the WARN does not name the kept sample: " + all);
      if (!/WARNING, not a failure/.test(all)) fail("pb779: (b) the short line does not say it is not a failure: " + all);
      const leg = lines.find((line) => /^load_test: headroom floor /.test(line)) || "";
      if (!/tick 8\.4x/.test(leg) || !/round 9\.9x/.test(leg)) {
        fail("pb779: (b) the measured line lost the readings: " + JSON.stringify(leg));
      }
    }

    // ---- (c) the floor is untouched, and a short read against it is a WARN ----------------------
    if (mod.DEFAULT_HEADROOM !== 10) {
      fail("pb779: (c) DEFAULT_HEADROOM is " + mod.DEFAULT_HEADROOM + ", not the 10x PM 15849 §2 keeps");
    }
    if (mod.SAMPLES !== 2) fail("pb779: (c) SAMPLES is " + mod.SAMPLES + ", not the best-of-2 the ruling names");
    {
      const clear = await drive("10.4/10.6");
      if (clear.threw) fail("pb779: (c) a 10.4x tick sample did not clear a 10x floor: " + clear.message);
      if (clear.lines.some((line) => /^load_test: WARN absolute /.test(line))) {
        fail("pb779: (c) a 10.4x/10.6x sample warned against the 10x floor: " + JSON.stringify(clear.lines));
      }
      const short = await drive("9.6/9.8");
      if (short.threw) fail("pb779: (c) a 9.6x tick sample failed the suite: " + short.message);
      const warn = short.lines.find((line) => /^load_test: WARN absolute tick /.test(line)) || "";
      if (!/>?10x floor|10x floor/.test(warn)) fail("pb779: (c) the 9.6x WARN does not name the 10x bar: " + warn);
      if (!/9\.6x/.test(warn)) fail("pb779: (c) the 9.6x WARN does not carry its reading: " + warn);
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
  } finally {
    for (const [key, value] of Object.entries({
      OPENCHQ_LOAD_SAMPLE: saved.sample,
      OPENCHQ_LOAD_HEADROOM: saved.floor,
      OPENCHQ_LOAD_RELATIVE_FILE: saved.relative,
      OPENCHQ_LOAD_BASE_FILE: saved.base,
      OPENCHQ_LOAD_SAMPLES: saved.count,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
