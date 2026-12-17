// Node pb835_verdict_text — PB-835: the relative gate's verdict is read as the record of a bench run,
// so the numbers on it have to be the ones the run actually kept.
//
// The defect (PM 16937 item 4, measured on real sittings): the line said "n tip 5" when 4 samples were
// kept and the busy skip was never retaken, and it said "bench pair 0,1" on a run that graded 2,3 -
// the pair and the count came from the PLAN, not from the samples.
//
// Arms, each graded on the line relativeVerdict returns:
//   (a) the kept n per side is printed - tip 4 / base 5 when four were kept - so a dropped sample reads
//       as four and never as the five that were planned;
//   (b) the pair comes from the sitting (2,3 here), not from a default the caller never measured on;
//   (c) a skipped sample is NAMED in the verdict, with the bench's own reason, on PASS and on FAIL;
//   (d) the mutant: hard-coding the pair to "0,1" in a copy of the module makes a 2,3 sitting print
//       0,1 - which is exactly the arm (b) defect, so (b) is load-bearing rather than a comment;
//   (e) the wiring (frodo 17042 bounce): the producer's sitting shape - skips under base.skipped /
//       tip.skipped, no top-level list - fed through readSitting and the SITTING call load_test.mjs
//       actually makes names the skip, and a mutant that reverts the door's wiring goes silent, so
//       the wiring is graded and not just the module.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { relativeVerdict } from "../loadrel.mjs";

const deck = (sha, pair, tick) => ({ sha, pair, tick, round: tick });
const BASE = deck("7314a9025", "2,3", [9.6, 9.8, 9.7, 9.9, 9.6]);
const TIP4 = deck("bc5ddb12c", "2,3", [9.5, 9.7, 9.6, 9.8]); // four kept: one busy skip, not retaken
const SKIP = [{ side: "tip", reason: "BUSY pair 2,3 read 58% over 3.0 s" }];

export async function run(ctx) {
  const must = (ok, why) => { if (!ok) ctx.fail("pb835: " + why); };

  // ---- (a) kept n, not planned n -------------------------------------------------------------
  const passed = relativeVerdict(BASE, TIP4, { minTip: 4, skipped: SKIP });
  must(passed.ok, "the four-kept sitting should pass its margin: " + passed.line);
  must(passed.line.includes("n tip 4/base 5"),
    "the verdict must print the KEPT count per side (n tip 4/base 5), read: " + passed.line);
  must(!passed.line.includes("n tip 5/base 5"),
    "the verdict printed the planned count as if all five were kept: " + passed.line);

  // ---- (b) the pair from the sitting ----------------------------------------------------------
  must(passed.line.includes("bench pair 2,3"),
    "the verdict must name the pair the samples carry (2,3), read: " + passed.line);
  must(!passed.line.includes("bench pair 0,1"),
    "the verdict named a pair the sitting did not grade on: " + passed.line);

  // ---- (c) a skip is either retaken or named --------------------------------------------------
  must(passed.line.includes("skipped 1 named: tip BUSY pair 2,3 read 58%"),
    "the skipped sample must be named with the bench's reason, read: " + passed.line);
  const failed = relativeVerdict(BASE, deck("bc5ddb12c", "2,3", [4.8, 4.9, 4.7, 4.8]), { minTip: 4, skipped: SKIP });
  must(!failed.ok, "a half-cost tip must FAIL the margin, read: " + failed.line);
  must(failed.line.includes("skipped 1 named: tip"), "the FAIL line must name the skip too: " + failed.line);
  const clean = relativeVerdict(BASE, TIP4, { minTip: 4 });
  must(!/skipped/.test(clean.line), "a sitting with no skip must not talk about skipping: " + clean.line);

  // ---- (d) the mutant: a hard-coded pair is detectable ---------------------------------------
  const dir = mkdtempSync(path.join(os.tmpdir(), "pb835-"));
  const source = readFileSync(new URL("../loadrel.mjs", import.meta.url), "utf8");
  const anchor = 'const pair = t.pair || b.pair || "unread";';
  must(source.includes(anchor), "the pair line this mutant edits moved - the arm would be dead");
  const mutant = path.join(dir, "loadrel-mutant.mjs");
  writeFileSync(mutant, source.replace(anchor, 'const pair = "0,1"; // PB-835 MUTANT: the pair from the plan'));
  const mod = await import(pathToFileURL(mutant).href + "?t=" + Date.now());
  const lied = mod.relativeVerdict(BASE, TIP4, { minTip: 4 });
  must(lied.line.includes("bench pair 0,1"),
    "the hard-coded-pair mutant did NOT print 0,1 - arm (b) is not load-bearing");
  must(!lied.line.includes("bench pair 2,3"),
    "the mutant still read the sitting's pair, so it did not mutate the thing (b) grades");

  // ---- (e) the wiring: the producer's shape through the SITTING call load_test actually makes ----
  // Frodo's 17042 bounce: the module names a skip only when a caller hands it one, and the SITTING
  // door handed it the sitting object itself. The producer (relbench, PB-840) writes its skips under
  // base.skipped / tip.skipped and says so itself - no top-level list exists - so a real sitting with
  // one BUSY skip printed "n tip 5/base 5" with no reason. This arm feeds the producer's exact shape
  // through readSitting and the call load_test.mjs makes in SITTING mode, and grades the line THAT
  // call prints: the wiring, not just the module.
  const wiringFile = path.join(dir, "sitting-producer-shape.json");
  const producerShape = {
    pair: "2,3",
    margin: 0.9,
    base: { sha: "7314a9025", pair: "2,3", tick: [9.6, 9.8, 9.7, 9.9, 9.6], round: [9.5, 9.7, 9.6, 9.8, 9.7], skipped: [] },
    tip: {
      sha: "3a79e712c", pair: "2,3", tick: [9.5, 9.7, 9.6, 9.8, 9.5], round: [9.6, 9.8, 9.7, 9.9, 9.6],
      skipped: [{ side: "tip", reason: "BUSY pair 2,3 read 58% over 3.0 s" }],
    },
  };
  writeFileSync(wiringFile, JSON.stringify(producerShape));

  // Run the SITTING door of a load_test module and return the verdict line it printed. The env door
  // is the door; SITTING mode measures nothing, so no bench runs inside a node.
  const runSittingDoor = async (href) => {
    const prevEnv = process.env.OPENCHQ_LOAD_RELATIVE_FILE;
    const prevLog = console.log;
    const lines = [];
    console.log = (...args) => lines.push(args.join(" "));
    process.env.OPENCHQ_LOAD_RELATIVE_FILE = wiringFile;
    try {
      const mod = await import(href + "?t=" + Date.now() + "-" + Math.random());
      await mod.run({ fail: (why) => { throw new Error(why); } });
      return lines.find((line) => line.includes("relative gate")) || "";
    } finally {
      console.log = prevLog;
      if (prevEnv === undefined) delete process.env.OPENCHQ_LOAD_RELATIVE_FILE;
      else process.env.OPENCHQ_LOAD_RELATIVE_FILE = prevEnv;
    }
  };

  const loadTestPath = new URL("./load_test.mjs", import.meta.url);
  const wired = await runSittingDoor(loadTestPath.href);
  must(wired.includes("skipped 1 named: tip BUSY pair 2,3 read 58%"),
    "the SITTING door must hand the sitting's own skipped lists to the verdict; the producer's shape printed: " + wired);

  // The mutant: revert the door to the pre-fix call and the same sitting must go silent on the skip -
  // which proves the arm above grades the WIRING, not just the module's normalizeSkipped.
  const loadTestSrc = readFileSync(loadTestPath, "utf8");
  const wiringAnchor = "const verdict = relativeVerdict(s.base, s.tip, { ...s, skipped });";
  must(loadTestSrc.includes(wiringAnchor), "the SITTING wiring this arm grades moved - the mutant would be dead");
  const reverted = loadTestSrc
    .replace(wiringAnchor, "const verdict = relativeVerdict(parsed.sitting.base, parsed.sitting.tip, parsed.sitting); // PB-835 MUTANT: the pre-fix call")
    .replace('"../loadrel.mjs"', JSON.stringify(new URL("../loadrel.mjs", import.meta.url).href))
    .replace('"../loadfloor.mjs"', JSON.stringify(new URL("../loadfloor.mjs", import.meta.url).href));
  const mutantFile = path.join(dir, "load-test-mutant.mjs");
  writeFileSync(mutantFile, reverted);
  const silent = await runSittingDoor(pathToFileURL(mutantFile).href);
  must(silent !== "" && !/skipped/.test(silent),
    "the reverted-wiring mutant still named the skip - arm (e) is not load-bearing: " + silent);

  console.log("pb835: kept n per side, the sitting's own pair, and the named skip are all in the verdict; "
    + "a hard-coded pair prints 0,1 on a 2,3 sitting; the producer's shape through the real SITTING call "
    + "names the skip, and the reverted wiring does not");
}
