// tests/e2e/pb855-restore-mutants.mjs
//
// PB-855 — restore-field mutant battery (card row 17438, tests-only).
//
// The parity leg (tests/e2e/pb855-save-reload-parity.mjs) proves the resumed
// state is byte-identical to the saved state. A guard that never goes red is
// decoration, so this battery TEMPORARILY mutates the restore path in
// web/server/rooms.mjs (the unpackMatch/migrateMatch rebuild) and requires the
// parity leg to FAIL on the named divergence for each mutant:
//
//   M-1  the purse comes back zeroed        -> "the resumed purse is the saved purse"
//   M-2  the cities come back ownerless     -> "the city ownership table is byte-identical"
//   M-3  the pieces come back a cell east   -> "every piece position is the saved one"
//   M-4  the pieces come back one light     -> "every piece strength is the saved one"
//
// Each mutant runs against a clean control leg first (must PASS), then the
// mutated leg (must FAIL on the named mark). After every mutant, rooms.mjs is
// restored from the in-memory original and md5-checked byte-identical; a
// failed restore is itself a battery FAIL and aborts the run.
//
// Run: node tests/e2e/pb855-restore-mutants.mjs
// Zero product bytes change: rooms.mjs is mutated only between reads, and the
// file on disk is byte-identical when this script exits (or the battery says so).

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { evidenceDir } from "./evidence.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const TARGET = path.join(root, "web", "server", "rooms.mjs");
const LEG = path.join(here, "pb855-save-reload-parity.mjs");
const OUT = evidenceDir("pb855-restore-mutants");

const md5 = (text) => createHash("md5").update(text).digest("hex");
const original = readFileSync(TARGET, "utf8");
const originalHash = md5(original);

// Anchor lines verified present exactly once at battery authoring time.
const RESTORE_ANCHOR = "  const match = migrateMatch({ ...rest, sites: rebuilt });";
const OWNER_ANCHOR = "    const owner = owners.get(key) ?? null;";

const flips = [
  {
    id: "M-1",
    label: "the purse comes back zeroed",
    anchor: RESTORE_ANCHOR,
    mutate: (t) =>
      t.replace(
        RESTORE_ANCHOR,
        RESTORE_ANCHOR +
          "\n  // PB-855 battery M-1 (TEMPORARY): the purse comes back zeroed.\n" +
          // The economic seat table lives at match.sides (economy.mjs seatOf reads match.sides),
          // NOT match.seats — the first cut of this flip wrote match.seats, matched nothing, and
          // the battery correctly called it: the leg stayed green (run of 2026-12-18T10-12-14).
          "  for (const side of SIDES) { if (match.sides && match.sides[side]) match.sides[side].cash = 0; }",
      ),
    expectFail: "the resumed purse is the saved purse",
  },
  {
    id: "M-2",
    label: "the cities come back ownerless",
    anchor: OWNER_ANCHOR,
    mutate: (t) =>
      t.replace(
        OWNER_ANCHOR,
        "    const owner = null; // PB-855 battery M-2 (TEMPORARY): cities come back ownerless",
      ),
    expectFail: "the city ownership table is byte-identical",
  },
  {
    id: "M-3",
    label: "the pieces come back a cell east",
    anchor: RESTORE_ANCHOR,
    mutate: (t) =>
      t.replace(
        RESTORE_ANCHOR,
        RESTORE_ANCHOR +
          "\n  // PB-855 battery M-3 (TEMPORARY): the pieces come back a cell east.\n" +
          "  for (const p of match.pieces || []) if (Number.isFinite(Number(p.x))) p.x = Number(p.x) + 1;",
      ),
    expectFail: "every piece position is the saved one",
  },
  {
    id: "M-4",
    label: "the pieces come back one light",
    anchor: RESTORE_ANCHOR,
    mutate: (t) =>
      t.replace(
        RESTORE_ANCHOR,
        RESTORE_ANCHOR +
          "\n  // PB-855 battery M-4 (TEMPORARY): the pieces come back one light.\n" +
          "  for (const p of match.pieces || []) p.strength = Math.max(0, Number(p.strength || 0) - 1);",
      ),
    expectFail: "every piece strength is the saved one",
  },
];

function runLeg() {
  // The leg waits out 1986's ~129 s peace window in real time plus war rounds
  // and the save/resume round trip; the ceiling below is the worst case with
  // every wait loop maxed, not the usual ~3 minutes.
  const r = spawnSync(process.execPath, [LEG], { cwd: root, encoding: "utf8", timeout: 600000, maxBuffer: 32 * 1024 * 1024 });
  return { status: r.status === null ? -1 : r.status, out: (r.stdout || "") + (r.stderr || "") };
}

function restoreOrDie(results, where) {
  writeFileSync(TARGET, original);
  const back = md5(readFileSync(TARGET, "utf8"));
  if (back !== originalHash) {
    results.push({ id: where + "-restore", ok: false, detail: "rooms.mjs NOT restored byte-identical: md5 " + back + " vs " + originalHash });
    return false;
  }
  return true;
}

const results = [];
let verdict = "PASS";

// ---- control: the leg must be green on the unmutated tree -------------------
console.log("control: parity leg on the unmutated tree");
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
        console.log("FAIL " + flip.id + "-restore — rooms.mjs not byte-identical after restore, aborting battery");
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
console.log((treeClean ? "PASS" : "FAIL") + " rooms.mjs restored byte-identical — md5 " + finalHash);

const summary = {
  verdict,
  control: results[0],
  mutants: results.slice(1),
  treeClean,
  originalHash,
  finalHash,
  out: OUT,
};
writeFileSync(path.join(OUT, "pb855-mutant-verdict.json"), JSON.stringify(summary, null, 2));
console.log("pb855 mutant battery: " + verdict + " (" + results.filter((r) => r.ok).length + "/" + results.length + " checks ok) — " + OUT);
process.exit(verdict === "PASS" ? 0 : 1);