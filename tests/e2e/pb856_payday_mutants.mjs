// tests/e2e/pb856_payday_mutants.mjs
//
// PB-856 — payday-ledger mutant battery (card row 17467, tests-only).
//
// The guard (web/test/nodes/pb856_payday_ledger.mjs, run standalone through
// tests/e2e/pb856-payday-guard-leg.mjs) pins the 1942 payday ledger: credit =
// payingCities x 50 on consecutive paydays, the purse strip's "/rd" leg equal to
// the real credit, and capture/loss repricing the next payday. A guard that never
// goes red is decoration, so this battery TEMPORARILY mutates the payday in
// web/server/economy.mjs and requires the guard to FAIL on the named divergence
// for each mutant:
//
//   M-1  the payday formula lands one unit light   -> "pb856 ledger: blue payday 1 credit must be payingCities x 50 (1550)"
//   M-2  one phantom city joins the count          -> "pb856 ledger: blue payingCities on payday 1 must be the measured 31"
//   M-3  the strip's gross runs one unit rich      -> "pb856 purse strip: the seat income amount must equal the actual payday credit"
//
// Each mutant runs against a clean control leg first (must PASS), then the
// mutated leg (must FAIL on the named mark). After every mutant, economy.mjs is
// restored from the in-memory original and md5-checked byte-identical; a
// failed restore is itself a battery FAIL and aborts the run.
//
// Run: node tests/e2e/pb856_payday_mutants.mjs
// Zero product bytes change: economy.mjs is mutated only between reads, and the
// file on disk is byte-identical when this script exits (or the battery says so).

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { evidenceDir } from "./evidence.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const TARGET = path.join(root, "web", "server", "economy.mjs");
const LEG = path.join(here, "pb856-payday-guard-leg.mjs");
const OUT = evidenceDir("pb856-payday-mutants");

const md5 = (text) => createHash("md5").update(text).digest("hex");
const original = readFileSync(TARGET, "utf8");
const originalHash = md5(original);

// Anchor lines verified present exactly once at battery authoring time.
const FORMULA_ANCHOR = "    const amount = Math.round(cities * perCity);";
const COUNT_ANCHOR = "    const counted = payingFromCounts(row.cities, row.capitals);";
const GROSS_ANCHOR = "  const gross = cities * perCity;";

const flips = [
  {
    id: "M-1",
    label: "the payday formula lands one unit light",
    anchor: FORMULA_ANCHOR,
    mutate: (t) =>
      t.replace(
        FORMULA_ANCHOR,
        FORMULA_ANCHOR.replace(";", " - 1;") +
          " // PB-856 battery M-1 (TEMPORARY): the credit lands one unit light",
      ),
    expectFail: "pb856 ledger: blue payday 1 credit must be payingCities x 50 (1550)",
  },
  {
    id: "M-2",
    label: "one phantom city joins the count",
    anchor: COUNT_ANCHOR,
    mutate: (t) =>
      t.replace(
        COUNT_ANCHOR,
        COUNT_ANCHOR.replace(";", " + 1;") +
          " // PB-856 battery M-2 (TEMPORARY): one phantom city pays",
      ),
    expectFail: "pb856 ledger: blue payingCities on payday 1 must be the measured 31",
  },
  {
    id: "M-3",
    label: "the strip's gross runs one unit rich",
    anchor: GROSS_ANCHOR,
    mutate: (t) =>
      t.replace(
        GROSS_ANCHOR,
        GROSS_ANCHOR.replace(";", " + 1;") +
          " // PB-856 battery M-3 (TEMPORARY): payoutFor runs one unit rich",
      ),
    expectFail: "pb856 purse strip: the seat income amount must equal the actual payday credit",
  },
];

function runLeg() {
  // The guard is pure node arithmetic on the era table: milliseconds of work, a
  // generous ceiling so a hung child is a failure, not a stuck battery.
  const r = spawnSync(process.execPath, [LEG], { cwd: root, encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  return { status: r.status === null ? -1 : r.status, out: (r.stdout || "") + (r.stderr || "") };
}

function restoreOrDie(results, where) {
  writeFileSync(TARGET, original);
  const back = md5(readFileSync(TARGET, "utf8"));
  if (back !== originalHash) {
    results.push({ id: where + "-restore", ok: false, detail: "economy.mjs NOT restored byte-identical: md5 " + back + " vs " + originalHash });
    return false;
  }
  return true;
}

const results = [];
let verdict = "PASS";

// ---- control: the guard must be green on the unmutated tree ------------------
console.log("control: payday ledger guard on the unmutated tree");
const control = runLeg();
const controlOk = control.status === 0;
if (!controlOk) verdict = "FAIL";
results.push({ id: "control", ok: controlOk, detail: "rc=" + control.status + (controlOk ? "" : " — control leg red, battery meaningless: " + control.out.slice(-600)) });
console.log((controlOk ? "PASS" : "FAIL") + " control leg — rc=" + control.status);

if (controlOk) {
  for (const flip of flips) {
    console.log(flip.id + ": " + flip.label);
    const text = readFileSync(TARGET, "utf8");
    const hits = text.split(flip.anchor).length - 1;
    if (hits !== 1) {
      verdict = "FAIL";
      results.push({ id: flip.id, ok: false, detail: "anchor hit " + hits + " times, expected 1 — tree moved, re-pin the anchor" });
      console.log("FAIL " + flip.id + " — anchor hit " + hits + " times");
      continue;
    }
    const mutated = flip.mutate(text);
    if (mutated === text) {
      verdict = "FAIL";
      results.push({ id: flip.id, ok: false, detail: "mutation produced no change" });
      console.log("FAIL " + flip.id + " — mutation produced no change");
      continue;
    }
    writeFileSync(TARGET, mutated);
    let leg;
    try {
      leg = runLeg();
    } finally {
      if (!restoreOrDie(results, flip.id)) {
        verdict = "FAIL";
        console.log("FAIL " + flip.id + "-restore — economy.mjs not byte-identical after restore, aborting battery");
        break;
      }
    }
    const wentRed = leg.status !== 0;
    const namedFail = leg.out.includes("FAIL " + flip.expectFail);
    const ok = wentRed && namedFail;
    if (!ok) verdict = "FAIL";
    results.push({
      id: flip.id,
      label: flip.label,
      ok,
      detail: "rc=" + leg.status + (wentRed ? "" : " — leg stayed green") + (namedFail ? "" : " — named mark missing: \"" + flip.expectFail + "\""),
    });
    console.log((ok ? "PASS" : "FAIL") + " " + flip.id + " — rc=" + leg.status + ", namedFail=" + namedFail);
  }
}

// Final gate: the tree must be byte-identical no matter how the run ended.
const finalHash = md5(readFileSync(TARGET, "utf8"));
const treeClean = finalHash === originalHash;
if (!treeClean) verdict = "FAIL";
console.log((treeClean ? "PASS" : "FAIL") + " economy.mjs restored byte-identical — md5 " + finalHash);

const summary = {
  verdict,
  control: results[0],
  mutants: results.slice(1),
  treeClean,
  originalHash,
  finalHash,
  out: OUT,
};
writeFileSync(path.join(OUT, "pb856-mutant-verdict.json"), JSON.stringify(summary, null, 2));
console.log("pb856 mutant battery: " + verdict + " (" + results.filter((r) => r.ok).length + "/" + results.length + " checks ok) — " + OUT);
process.exit(verdict === "PASS" ? 0 : 1);