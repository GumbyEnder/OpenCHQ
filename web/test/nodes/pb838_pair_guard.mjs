// Node pb838_pair_guard — PB-838: the loadrel base-file door has to refuse a pair mismatch.
//
// The defect (card 16987): relativeVerdict fell back to `t.pair || b.pair` and graded the sitting
// anyway, so a tip measured on pair 0,1 against a base measured on pair 2,3 came back as a code
// verdict - a machine change wearing a code change's clothes. The card's AC: (1) loadrel fails by
// name when the base pair differs from the tip pair; (2) a cross-pair red leg and a same-pair green
// leg; (3) PB-831's same-pair evidence still grades PASS; (4) suite GREEN with the relative arm
// graded.
//
// Arms, each graded on the line relativeVerdict returns or the door throws:
//   (a) RED: a cross-pair sitting whose samples would clear the margin is refused BY NAME - the
//       line carries "bench pair mismatch", both pairs, both shas, and refuses the whole sitting;
//   (b) GREEN: the same-pair sitting grades exactly as before, and a pair is a set of cores, so
//       "3,2" against "2,3" is one pair and never a mismatch;
//   (c) one side with no pair is the "unread" fallback, not a mismatch - the guard fires only when
//       BOTH sides name a pair;
//   (d) the refusal is the whole sitting: a cross-pair tip that reads as a REGRESSION is refused by
//       pair name, with the one named refusal and no margin table over two different benches;
//   (e) the wiring: the producer's sitting shape with cross-pair sides through the real SITTING
//       call load_test.mjs makes is refused by name, and a mutant that deletes the guard grades the
//       same sitting PASS through the same door - so arm (a) is load-bearing;
//   (f) PB-831's evidence - pair 0,1 on both sides, the exact readings pb831-recut kept - still
//       grades PASS through the same call.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { relativeVerdict } from "../loadrel.mjs";

const deck = (sha, pair, tick, round) => ({ sha, pair, tick, round: round || tick });
// PB-831's sitting, verbatim from /mnt/nas/host-ops/openchq/pb823/rel/pb831-recut/sitting.json:
// base 7314a9025 vs tip 7f90b6520, pair 0,1 pinned on both sides, the readings that graded 1.00x/1.00x.
const PB831_BASE = { sha: "7314a9025", pair: "0,1", tick: [9.8, 9.5, 9.6, 9.7, 9.5], round: [9.9, 9.8, 9.8, 9.8, 9.6] };
const PB831_TIP = { sha: "7f90b6520", pair: "0,1", tick: [9.5, 9.6, 9.6, 9.6, 9.6], round: [10, 9.8, 9.7, 9.6, 9.8] };
const BASE = deck("7314a9025", "2,3", [9.6, 9.8, 9.7, 9.9, 9.6]);
const TIP = deck("bc5ddb12c", "2,3", [9.5, 9.7, 9.6, 9.8, 9.5]);

export async function run(ctx) {
  const must = (ok, why) => { if (!ok) ctx.fail("pb838: " + why); };

  // ---- (a) RED: cross-pair is refused by name -------------------------------------------------
  const red = relativeVerdict(BASE, deck("bc5ddb12c", "0,1", [9.5, 9.7, 9.6, 9.8, 9.5]));
  must(!red.ok, "a tip on pair 0,1 against a base on pair 2,3 must be refused, read: " + red.line);
  must(red.line.includes("bench pair mismatch"), "the refusal must be named, read: " + red.line);
  must(red.line.includes("base 7314a9025 measured on pair 2,3") && red.line.includes("tip bc5ddb12c measured on pair 0,1"),
    "the refusal must name BOTH sides' pairs and shas, read: " + red.line);
  must(red.line.includes("on bench pair 0,1 != 2,3"),
    "the verdict must not claim the sitting ran on one pair; the pair slot must show both, read: " + red.line);

  // ---- (b) GREEN: same-pair grades as before, and a pair is a set ------------------------------
  const green = relativeVerdict(BASE, TIP);
  must(green.ok, "the same-pair sitting must still pass its margin, read: " + green.line);
  must(green.line.includes("bench pair 2,3") && !/mismatch/.test(green.line),
    "the same-pair verdict must name the sitting's pair and never talk about a mismatch: " + green.line);
  const reordered = relativeVerdict(deck("7314a9025", "3,2", [9.6, 9.8, 9.7, 9.9, 9.6]), TIP);
  must(reordered.ok && reordered.line.includes("bench pair 2,3"),
    "a pair is a set of cores: 3,2 against 2,3 is one pair, read: " + reordered.line);
  const spaced = relativeVerdict(BASE, deck("bc5ddb12c", "2, 3", [9.5, 9.7, 9.6, 9.8, 9.5]));
  must(spaced.ok, "whitespace in a pair is not a different pair, read: " + spaced.line);

  // ---- (c) one side with no pair is the fallback, not a mismatch -------------------------------
  const noPair = relativeVerdict(BASE, deck("bc5ddb12c", null, [9.5, 9.7, 9.6, 9.8, 9.5]));
  must(noPair.ok && !/mismatch/.test(noPair.line) && noPair.line.includes("bench pair 2,3"),
    "a tip that never wrote a pair falls back to the base's pair as before, read: " + noPair.line);
  const unread = relativeVerdict(deck("7314a9025", null, [9.6, 9.8, 9.7, 9.9, 9.6]), deck("bc5ddb12c", null, [9.5, 9.7, 9.6, 9.8, 9.5]));
  must(unread.ok && unread.line.includes("bench pair unread"),
    "two sides with no pair keep the 'unread' fallback, read: " + unread.line);

  // ---- (d) the refusal is the whole sitting ----------------------------------------------------
  const regression = relativeVerdict(BASE, deck("bc5ddb12c", "0,1", [4.8, 4.9, 4.7, 4.8, 4.9]));
  must(!regression.ok && regression.line.includes("bench pair mismatch"),
    "a cross-pair tip that reads as a regression is still refused by PAIR, not graded as code: " + regression.line);
  must(regression.fails.length === 1,
    "the mismatch must be the one named refusal - no margin table over two different benches: " + regression.fails.join(" | "));
  must(!regression.line.includes("below the"),
    "the refused sitting must not also grade a margin it never measured: " + regression.line);

  // ---- (e) the wiring: the real SITTING door refuses by name, and the guard is load-bearing ----
  const dir = mkdtempSync(path.join(os.tmpdir(), "pb838-"));
  const crossFile = path.join(dir, "sitting-cross-pair.json");
  writeFileSync(crossFile, JSON.stringify({
    pair: "0,1",
    margin: 0.9,
    base: { sha: "7314a9025", pair: "2,3", tick: [9.6, 9.8, 9.7, 9.9, 9.6], round: [9.5, 9.7, 9.6, 9.8, 9.7], host: { busy: 0.09, iowait: 0.1, load1: 2.0 } },
    tip: { sha: "bc5ddb12c", pair: "0,1", tick: [9.5, 9.7, 9.6, 9.8, 9.5], round: [9.6, 9.8, 9.7, 9.9, 9.6], host: { busy: 0.07, iowait: 0.1, load1: 1.8 } },
  }));

  // Run the SITTING door of a load_test module; return the verdict line it printed and the error it
  // threw (the door throws the FAIL line). The env door is the door; SITTING mode measures nothing.
  const runSittingDoor = async (href, sittingFile) => {
    const prevEnv = process.env.OPENCHQ_LOAD_RELATIVE_FILE;
    const prevLog = console.log;
    const lines = [];
    console.log = (...args) => lines.push(args.join(" "));
    process.env.OPENCHQ_LOAD_RELATIVE_FILE = sittingFile;
    try {
      const mod = await import(href + "?t=" + Date.now() + "-" + Math.random());
      await mod.run({ fail: (why) => { throw new Error(why); } });
      return { line: lines.find((l) => l.includes("relative gate")) || "", thrown: "" };
    } catch (err) {
      return { line: lines.find((l) => l.includes("relative gate")) || "", thrown: String((err && err.message) || err) };
    } finally {
      console.log = prevLog;
      if (prevEnv === undefined) delete process.env.OPENCHQ_LOAD_RELATIVE_FILE;
      else process.env.OPENCHQ_LOAD_RELATIVE_FILE = prevEnv;
    }
  };

  const loadTestPath = new URL("./load_test.mjs", import.meta.url);
  const refused = await runSittingDoor(loadTestPath.href, crossFile);
  must(refused.thrown.includes("bench pair mismatch") && refused.thrown.includes("pair 2,3") && refused.thrown.includes("pair 0,1"),
    "the SITTING door must refuse the cross-pair sitting by name; it threw: " + (refused.thrown || "(nothing)"));

  // The mutant: delete the guard from a copy of the module and the SAME sitting must grade PASS
  // through the SAME door - which proves arm (a) grades the guard, not the samples.
  const source = readFileSync(new URL("../loadrel.mjs", import.meta.url), "utf8");
  const guardAnchor = "const pairMismatch = b.pair !== null && t.pair !== null && pairSet(b.pair) !== pairSet(t.pair);";
  must(source.includes(guardAnchor), "the guard line this mutant edits moved - the arm would be dead");
  const mutantRel = path.join(dir, "loadrel-mutant.mjs");
  writeFileSync(mutantRel, source.replace(guardAnchor, "const pairMismatch = false; // PB-838 MUTANT: the guard removed"));
  const mutantLoadTest = path.join(dir, "load-test-mutant.mjs");
  writeFileSync(mutantLoadTest,
    readFileSync(loadTestPath, "utf8")
      .replace('"../loadrel.mjs"', JSON.stringify(pathToFileURL(mutantRel).href))
      .replace('"../loadfloor.mjs"', JSON.stringify(new URL("../loadfloor.mjs", import.meta.url).href)));
  const mutantDoor = await runSittingDoor(pathToFileURL(mutantLoadTest).href, crossFile);
  must(!mutantDoor.thrown && mutantDoor.line.includes("relative gate PASS"),
    "the guard-deleted mutant still refused the cross-pair sitting - arm (a) is not load-bearing: "
      + (mutantDoor.thrown || mutantDoor.line || "(no line)"));

  // ---- (f) PB-831's evidence still grades ------------------------------------------------------
  const evidence = relativeVerdict(PB831_BASE, PB831_TIP);
  must(evidence.ok, "PB-831's same-pair sitting must still grade PASS, read: " + evidence.line);
  must(evidence.line.includes("bench pair 0,1") && !/mismatch/.test(evidence.line),
    "PB-831's evidence must name pair 0,1 and never talk about a mismatch: " + evidence.line);

  console.log("pb838: a cross-pair sitting is refused by name with both pairs and both shas; the same-pair "
    + "sitting and PB-831's 0,1 evidence grade PASS; one side without a pair is the fallback, not a "
    + "mismatch; the real SITTING door refuses the cross-pair file and the guard-deleted mutant passes it");
}