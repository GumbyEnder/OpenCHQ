// PB-388: the exit contract's own test. No browser, no server - the arms are the shapes that
// shipped a green leg which graded nothing.
//
//   node tests/e2e/pb388-leg-verdict.test.mjs
//
// Each arm names the defect it puts back. If the contract regresses to `failed === 0` or to
// `results.length > 0`, A2 (throw before the first check) or A3 (throw after 2 of 26) goes red.
import { legVerdict, reportLegVerdict } from "./legverdict.mjs";

let reds = 0;
const lines = [];
function arm(name, ok, detail) {
  if (!ok) reds += 1;
  lines.push((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

const rows = (n) => Array.from({ length: n }, () => ({ ok: true }));
const cases = {
  clean: legVerdict({ results: rows(26), expected: 26 }),
  shortByOne: legVerdict({ results: rows(25), expected: 26 }),
  empty: legVerdict({ results: [], expected: 26 }),
  threwBeforeFirst: legVerdict({ results: [], thrown: new Error("connect ECONNREFUSED 127.0.0.1:9"), expected: 26 }),
  threwAfterTwo: legVerdict({ results: rows(2), failed: 1, thrown: new Error("waitForSelector timeout"), expected: 26 }),
  oneRed: legVerdict({ results: rows(26), failed: 1, expected: 26 }),
  pageError: legVerdict({ results: rows(26), pageErrors: ["boom"], expected: 26 }),
  noExpectedClean: legVerdict({ results: rows(12) }),
  noExpectedEmpty: legVerdict({ results: [] }),
  tooMany: legVerdict({ results: rows(27), expected: 26 }),
  // PB-557: a start the leg cannot run is SKIP, and a skip must never read as clean or as red.
  skippedStart: legVerdict({ results: [{ ok: true }, { ok: null, status: "skip" }], expected: 26, skipped: "9999 start: 1 legal cell(s) in all, no friendly site offers 2 free" }),
  skippedNoExpected: legVerdict({ results: [], skipped: "no berth" }),
};

arm("A1 a clean run at EXPECTED exits 0", cases.clean.code === 0, cases.clean.reasons.join("; "));
arm("A2 a throw before the first check exits 1", cases.threwBeforeFirst.code === 1, cases.threwBeforeFirst.reasons.join("; "));
arm("A3 a throw after 2 of 26 exits 1", cases.threwAfterTwo.code === 1, cases.threwAfterTwo.reasons.join("; "));
arm("A4 25 of 26 checks exits 1", cases.shortByOne.code === 1, cases.shortByOne.reasons.join("; "));
arm("A5 zero results exits 1", cases.empty.code === 1, cases.empty.reasons.join("; "));
arm("A6 one red check exits 1", cases.oneRed.code === 1, cases.oneRed.reasons.join("; "));
arm("A7 a page error exits 1", cases.pageError.code === 1, cases.pageError.reasons.join("; "));
arm("A8 27 when 26 expected exits 1", cases.tooMany.code === 1, cases.tooMany.reasons.join("; "));
arm("A9 no EXPECTED declared still passes a clean full run", cases.noExpectedClean.code === 0, cases.noExpectedClean.reasons.join("; "));
arm("A10 no EXPECTED declared still fails on zero checks", cases.noExpectedEmpty.code === 1, cases.noExpectedEmpty.reasons.join("; "));
arm("A12 a SKIP is rc=3, never 0 and never 1", cases.skippedStart.code === 3 && cases.skippedNoExpected.code === 3,
  cases.skippedStart.reasons.join("; "));
arm("A13 a SKIP says why, in its own word", /^skipped: 9999 start: 1 legal cell/.test(cases.skippedStart.reasons[0] || ""),
  cases.skippedStart.reasons[0] || "no reason");

const printed = [];
reportLegVerdict("fixture-clean", cases.clean, (line) => printed.push(line));
arm("A11 the verdict line names the count and the rc", /LEG_VERDICT fixture-clean rc=0 checks=26 expected=26 failed=0 :: ok/.test(printed[0] || ""), printed[0] || "no line");

for (const line of lines) console.log(line);
console.log(reds === 0 ? "PB388_LEG_VERDICT_OK " + lines.length + " arms" : "PB388_LEG_VERDICT_FAILED reds=" + reds);
process.exit(reds === 0 ? 0 : 1);
