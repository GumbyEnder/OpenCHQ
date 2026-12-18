// tests/e2e/pb857_fog_peace_mutants.mjs
//
// PB-857 — fog/Intel Scan/mandatory-peace mutant battery (card row 17476, tests-only).
//
// The guard (web/test/nodes/pb857_fog_peace.mjs, run standalone through
// tests/e2e/pb857-fog-peace-guard-leg.mjs) pins Manual p.31's three sentences on the
// 1986 cold war: peacetime enemy invisibility on the seat wire, the Intel Scan as the
// one door that crosses the peace gate (reveal to the scanning seat only, bar-timed,
// opponent told), and the mandatory-peace lock that refuses Begin Hostilities until
// the window is spent — then lifts the hiding at war. A guard that never goes red is
// decoration, so this battery TEMPORARILY mutates the product and requires the guard
// to FAIL on the named divergence for each mutant:
//
//   M-1  view.mjs   the peace gate leaves liveSight  -> peacetime enemy visibility leak
//   M-2  late.mjs   the reveal stamp lands an old round -> Intel Scan reveal failure
//   M-3  late.mjs   the intel_seen alert never fires -> opponent alert failure
//   M-4  peace.mjs  the refusal threshold never trips -> mandatory-peace early-war bypass
//
// Each mutant runs against a clean control leg first (must PASS), then the mutated
// leg (must FAIL on the named mark). After every mutant, every mutated source file is
// restored from the in-memory original and md5-checked byte-identical; a failed
// restore is itself a battery FAIL and aborts the run. The final gate re-checks all
// three md5s and a clean worktree.
//
// Run: node tests/e2e/pb857_fog_peace_mutants.mjs
// Zero product bytes change: the files are mutated only between reads, and every file
// on disk is byte-identical when this script exits (or the battery says so).

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { evidenceDir } from "./evidence.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const LEG = path.join(here, "pb857-fog-peace-guard-leg.mjs");
const OUT = evidenceDir("pb857-fog-peace-mutants");

const md5 = (text) => createHash("md5").update(text).digest("hex");

const TARGETS = {
  view: path.join(root, "web", "server", "view.mjs"),
  late: path.join(root, "web", "server", "late.mjs"),
  peace: path.join(root, "web", "server", "peace.mjs"),
};
const originals = {};
const originalHashes = {};
for (const [key, file] of Object.entries(TARGETS)) {
  originals[key] = readFileSync(file, "utf8");
  originalHashes[key] = md5(originals[key]);
}

// Anchor lines verified present exactly once at battery authoring time.
const ANCHORS = {
  sightGate: "  if (peace || hidden) return false;",
  stamp: "      piece.revealedRound = round;",
  alert: '    events.push({ type: "intel_seen", side: side === "blue" ? "red" : "blue", by: side, round });',
  refusal: "  if (left > 0) {",
};

const flips = [
  {
    id: "M-1",
    label: "peacetime enemy visibility leak: ordinary sight crosses the peace gate",
    target: "view",
    anchor: ANCHORS.sightGate,
    mutate: (t) =>
      t.replace(
        ANCHORS.sightGate,
        "  if (hidden) return false; // PB-857 battery M-1 (TEMPORARY): peacetime sight leak",
      ),
    expectFail: "pb857 arm 1: peacetime must hide the enemy tank inside blue's sight radius",
  },
  {
    id: "M-2",
    label: "Intel Scan reveal failure: the stamp lands an old round",
    target: "late",
    anchor: ANCHORS.stamp,
    mutate: (t) =>
      t.replace(
        ANCHORS.stamp,
        "      piece.revealedRound = round - 1; // PB-857 battery M-2 (TEMPORARY): the stamp lands an old round",
      ),
    expectFail: "pb857 arm 2: the scan must record itself on the revealed piece",
  },
  {
    id: "M-3",
    label: "opponent alert failure: the opponent is never told about the scan",
    target: "late",
    anchor: ANCHORS.alert,
    mutate: (t) =>
      t.replace(
        ANCHORS.alert,
        '    if (side === "nobody") events.push({ type: "intel_seen", side: side === "blue" ? "red" : "blue", by: side, round }); // PB-857 battery M-3 (TEMPORARY): the opponent is never told',
      ),
    expectFail: "pb857 arm 2: the opponent must be told an Intel Scan is taking place",
  },
  {
    id: "M-4",
    label: "mandatory-peace early-war bypass: Begin Hostilities is never refused",
    target: "peace",
    anchor: ANCHORS.refusal,
    mutate: (t) =>
      t.replace(
        ANCHORS.refusal,
        "  if (left > 999999999) { // PB-857 battery M-4 (TEMPORARY): early-war bypass",
      ),
    expectFail: "pb857 arm 3: Begin Hostilities must be refused while the mandatory window holds units",
  },
];

function runLeg() {
  // The guard is pure node arithmetic on fixtures: milliseconds of work, a generous
  // ceiling so a hung child is a failure, not a stuck battery.
  const r = spawnSync(process.execPath, [LEG], {
    cwd: root, encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024,
  });
  return { status: r.status === null ? -1 : r.status, out: (r.stdout || "") + (r.stderr || "") };
}

function restoreAll(results, where) {
  for (const [key, file] of Object.entries(TARGETS)) {
    writeFileSync(file, originals[key]);
    const back = md5(readFileSync(file, "utf8"));
    if (back !== originalHashes[key]) {
      results.push({
        id: where + "-restore",
        ok: false,
        detail: key + " NOT restored byte-identical: md5 " + back + " vs " + originalHashes[key],
      });
      return false;
    }
  }
  return true;
}

const results = [];
let verdict = "PASS";

// ---- control: the guard must be green on the unmutated tree ------------------
console.log("control: fog/peace guard on the unmutated tree");
const control = runLeg();
const controlOk = control.status === 0;
if (!controlOk) verdict = "FAIL";
results.push({
  id: "control",
  ok: controlOk,
  detail: "rc=" + control.status + (controlOk ? "" : " — control leg red, battery meaningless: " + control.out.slice(-600)),
});
console.log((controlOk ? "PASS" : "FAIL") + " control leg — rc=" + control.status);

if (controlOk) {
  for (const flip of flips) {
    console.log(flip.id + ": " + flip.label);
    const file = TARGETS[flip.target];
    const text = readFileSync(file, "utf8");
    const hits = text.split(flip.anchor).length - 1;
    if (hits !== 1) {
      verdict = "FAIL";
      results.push({
        id: flip.id,
        ok: false,
        detail: "anchor hit " + hits + " times, expected 1 — tree moved, re-pin the anchor",
      });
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
    writeFileSync(file, mutated);
    let leg;
    try {
      leg = runLeg();
    } finally {
      if (!restoreAll(results, flip.id)) {
        verdict = "FAIL";
        console.log("FAIL " + flip.id + "-restore — a product file is not byte-identical after restore, aborting battery");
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

// Final gate: every product file byte-identical no matter how the run ended.
const finalHashes = {};
let treeClean = true;
for (const [key, file] of Object.entries(TARGETS)) {
  finalHashes[key] = md5(readFileSync(file, "utf8"));
  if (finalHashes[key] !== originalHashes[key]) treeClean = false;
}
if (!treeClean) verdict = "FAIL";
for (const key of Object.keys(TARGETS)) {
  console.log((finalHashes[key] === originalHashes[key] ? "PASS" : "FAIL") + " " + key + ".mjs restored byte-identical — md5 " + finalHashes[key]);
}

// And the worktree itself: no tracked byte moved (untracked evidence is gitignored).
const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: root, encoding: "utf8" });
const worktreeClean = status.status === 0 && String(status.stdout || "").trim() === "";
if (!worktreeClean) verdict = "FAIL";
console.log((worktreeClean ? "PASS" : "FAIL") + " worktree clean — " + JSON.stringify(String(status.stdout || "").trim()));

const summary = {
  verdict,
  control: results[0],
  mutants: results.slice(1),
  treeClean,
  worktreeClean,
  originalHashes,
  finalHashes,
  out: OUT,
};
writeFileSync(path.join(OUT, "pb857-mutant-verdict.json"), JSON.stringify(summary, null, 2));
console.log("pb857 fog/peace mutant battery: " + verdict + " (" + results.filter((r) => r.ok).length + "/" + results.length + " checks ok) — " + OUT);
process.exit(verdict === "PASS" ? 0 : 1);
