// PB-388: one exit contract for the browser legs.
//
// The defect this closes: a leg that throws before its first check reached `finally` with an
// empty results array, printed "0 passed / 0 failed" and exited 0. A gate lane then reads a green
// leg that graded nothing. `failed === 0` is not enough, and `results.length > 0` is not enough
// either - a leg that throws after check 2 of 26 also exits 0 under a floor of one.
//
// So the contract is stated once, here:
//   rc 0  iff  no throw, no recorded error, no page error, 0 failed checks,
//               at least one check ran, and the count equals the leg's own EXPECTED when declared.
//
// EXPECTED is the leg's check count as a constant beside its other constants. A leg that declares
// none still cannot pass on an empty or short run, but only a declared EXPECTED pins the exact
// count; PB-388 converts legs one at a time and the sweep in the card names the ones still open.
//
//   import { legVerdict, reportLegVerdict } from "./legverdict.mjs";
//   const v = legVerdict({ results, pageErrors, thrown, expected: EXPECTED });
//   process.exit(reportLegVerdict("pb385-oil-nations", v));

export function legVerdict(facts = {}) {
  const results = facts.results || facts.rows || [];
  const errors = facts.errors || [];
  const pageErrors = facts.pageErrors || [];
  const failed = Number(facts.failed || 0);
  const expected = facts.expected == null ? null : Number(facts.expected);
  const thrown = facts.thrown || null;
  const total = results.length;
  // PB-557: a leg that could not run its subject at all (a start with no berth, a board the leg is
  // not meant to grade) reports SKIP, never a pass. Its own code is 3 so a suite can tell a skip
  // from a green (0) and from a red (1) without reading the text.
  const skipped = facts.skipped == null || facts.skipped === false ? null : String(facts.skipped);
  const reasons = [];
  if (skipped) {
    reasons.push("skipped: " + skipped);
    if (pageErrors.length) reasons.push("page errors: " + pageErrors.length);
    return { code: 3, reasons, total, failed, expected, skipped };
  }
  if (thrown) reasons.push("threw: " + (thrown && thrown.message ? thrown.message : String(thrown)));
  if (errors.length) reasons.push("errors recorded: " + errors.length);
  if (pageErrors.length) reasons.push("page errors: " + pageErrors.length);
  if (failed > 0) reasons.push("failed checks: " + failed);
  if (total === 0) reasons.push("no checks ran");
  if (expected !== null && total !== expected) reasons.push("ran " + total + " of " + expected + " checks");
  return { code: reasons.length ? 1 : 0, reasons, total, failed, expected };
}

export function reportLegVerdict(name, verdict, out = console.log) {
  out("LEG_VERDICT " + name + " rc=" + verdict.code + " checks=" + verdict.total
    + (verdict.expected === null ? "" : " expected=" + verdict.expected)
    + " failed=" + verdict.failed
    + (verdict.reasons.length ? " :: " + verdict.reasons.join("; ") : " :: ok"));
  return verdict.code;
}
