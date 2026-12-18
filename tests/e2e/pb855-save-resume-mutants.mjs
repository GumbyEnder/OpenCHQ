// pb855-save-resume-mutants.mjs — the mutant battery for the PB-855 save/resume state-parity guard.
// Pattern: pb850-oil-mutants.mjs — one textual flip per mutant against the REAL product file, run
// the pin through web/test/run-one-node.mjs, restore from the bytes read before any arm ran, and
// md5-check the file after every restore. No mutant is ever left behind; a failed restore is a
// FAIL row, not a quiet pass.
//
// The flip target is web/server/rooms.mjs, the single reader chokepoint every resume passes
// through: unpackMatch rebuilds the match from the saved slot row (owner remap, ready rounds,
// migrateMatch, then the capital/levelled row-fact writes). Each mutant corrupts ONE restored
// field family and requires the guard (web/test/nodes/pb855_save_resume_parity.mjs) to go RED:
//
//   M-0 clean           no flip — the guard must be GREEN on the shipped product
//   M-1 owner-drop      the rebuilt site's owner becomes null (owners.get(key) ?? null -> null)
//   M-2 readiness-zero  the rebuilt site's readyRound becomes 0 (the ternary -> 0)
//   M-3 cash-zero       a seat's cash is zeroed on load
//   M-4 strength-cell   every piece's strength and x are corrupted on load
//   M-5 orders-drop     every planted order (path) is emptied on load
//   M-6 oil-drop        the seat fuel/dry/resources meters are dropped on load
//   M-7 round-bump      the round number is bumped by one on load
//
// Verdict lines: one "PB855_ARM <id> <expect> <got> <detail>" per arm, then "PB855_MUTANTS n/n".
// Exit 0 only when every arm graded as expected. Evidence JSON lands in
// /mnt/nas/host-ops/openchq/pb855/mutants-<sha>.json (scratch copy on NAS write failure).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const PIN = "pb855_save_resume_parity.mjs";
const PATCH_FILE = path.join(ROOT, "web/server/rooms.mjs");
const EVIDENCE_DIR = "/mnt/nas/host-ops/openchq/pb855";
const SCRATCH_DIR = "/home/gumbyender/.hermes/profiles/game/cache/scratch";

// The three anchors, each verified unique in the file before any arm runs.
const OWNER_LINE = "    const owner = owners.get(key) ?? null;";
const READY_LINE = "    const readyRound = legacy ? (Number(rest.round) || 0) + 1 : Number(readyRounds[key]);";
const ANCHOR = "  const match = migrateMatch({ ...rest, sites: rebuilt });";

function md5(buf) {
  return createHash("md5").update(buf).digest("hex");
}

// Read the product bytes ONCE, before any arm. Every restore writes these exact bytes back.
const originalBytes = readFileSync(PATCH_FILE);
const originalText = originalBytes.toString("utf8");
const originalMd5 = md5(originalBytes);

for (const [label, line] of [["owner", OWNER_LINE], ["readyRound", READY_LINE], ["migrateMatch", ANCHOR]]) {
  const hits = originalText.split(line).length - 1;
  if (hits !== 1) {
    console.error("PB855_ANCHOR_LOST " + label + ": " + hits + " occurrences (need exactly 1); no arm ran, tree untouched");
    process.exit(2);
  }
}

// Each arm: a textual flip on rooms.mjs (null = the clean arm), the verdict the guard must earn.
const arms = [
  {
    id: "M-0-clean", expect: "GREEN", flip: null,
    why: "the shipped product must pass the guard",
  },
  {
    id: "M-1-owner-drop", expect: "RED",
    flip: [OWNER_LINE, "    const owner = null;"],
    why: "a resumed city that lost its owner",
  },
  {
    id: "M-2-readiness-zero", expect: "RED",
    flip: [READY_LINE, "    const readyRound = 0;"],
    why: "a resumed city that lost its unready countdown",
  },
  {
    id: "M-3-cash-zero", expect: "RED",
    flip: [ANCHOR, ANCHOR + "\n  if (match.sides && match.sides.blue) match.sides.blue.cash = 0;"],
    why: "a resumed seat that lost its cash",
  },
  {
    id: "M-4-strength-cell", expect: "RED",
    flip: [ANCHOR, ANCHOR + "\n  for (const p of match.pieces || []) { if (p.strength !== undefined) p.strength = 1; if (p.x !== undefined) p.x = (Number(p.x) + 3) % 320; }"],
    why: "resumed pieces that lost their strength or moved cells",
  },
  {
    id: "M-5-orders-drop", expect: "RED",
    flip: [ANCHOR, ANCHOR + "\n  for (const p of match.pieces || []) if (Array.isArray(p.path) && p.path.length) p.path = [];"],
    why: "a resumed war that lost the planted order",
  },
  {
    id: "M-6-oil-drop", expect: "RED",
    flip: [ANCHOR, ANCHOR + "\n  for (const s of Object.keys(match.sides || {})) { const seat = match.sides[s]; if (seat) { delete seat.fuel; delete seat.dry; delete seat.resources; } }"],
    why: "a resumed seat that lost the oil budget",
  },
  {
    id: "M-7-round-bump", expect: "RED",
    flip: [ANCHOR, ANCHOR + "\n  match.round = (Number(match.round) || 0) + 1;"],
    why: "a resumed war on the wrong round",
  },
];

function runPin() {
  const r = spawnSync(process.execPath, [path.join(ROOT, "web/test/run-one-node.mjs"), ROOT, PIN], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 180000,
  });
  return {
    status: r.status,
    stdout: String(r.stdout || ""),
    stderr: String(r.stderr || ""),
  };
}

function grade(arm, out) {
  // run-one-node prints ONE_CTX_OK to stdout but ONE_CTX_FAIL to stderr (console.error); read both.
  const all = out.stdout + "\n" + out.stderr;
  const okLine = all.includes("ONE_CTX_OK");
  const failLine = all.includes("ONE_CTX_FAIL");
  if (arm.expect === "GREEN") {
    if (out.status === 0 && okLine) return { got: "GREEN", ok: true, detail: "guard passed on the clean product" };
    return { got: out.status === 0 ? "GREEN?" : "RED", ok: false, detail: "clean run did not pass: " + all.slice(0, 300) };
  }
  if (out.status === 1 && failLine) {
    const why = (all.split("\n").find((l) => l.includes("ONE_CTX_FAIL")) || "").replace("ONE_CTX_FAIL", "").trim();
    return { got: "RED", ok: true, detail: why.slice(0, 300) };
  }
  return { got: out.status === 0 ? "GREEN" : "OTHER(" + out.status + ")", ok: false,
    detail: "mutant survived or runner misbehaved: " + all.slice(0, 300) };
}

const rows = [];
for (const arm of arms) {
  // Apply the flip.
  if (arm.flip) {
    const [from, to] = arm.flip;
    const mutated = originalText.split(from).join(to);
    if (mutated === originalText) {
      rows.push({ arm: arm.id, expect: arm.expect, got: "ANCHOR_LOST", ok: false, detail: "flip text not found; tree untouched" });
      continue;
    }
    writeFileSync(PATCH_FILE, mutated);
  }
  const out = runPin();
  const graded = grade(arm, out);

  // Restore from the pre-read bytes, always, and prove it.
  writeFileSync(PATCH_FILE, originalBytes);
  const restoredMd5 = md5(readFileSync(PATCH_FILE));
  const restoreOk = restoredMd5 === originalMd5;
  rows.push({
    arm: arm.id, expect: arm.expect, got: graded.got, ok: graded.ok && restoreOk,
    detail: restoreOk ? graded.detail : ("RESTORE FAILED: md5 " + restoredMd5 + " != " + originalMd5 + "; " + graded.detail),
  });
  console.log("PB855_ARM " + arm.id + " expect=" + arm.expect + " got=" + graded.got + (restoreOk ? "" : " RESTORE-FAILED") + " :: " + (restoreOk ? graded.detail : "the tree was put back but the bytes differ"));
}

// The tree must be byte-identical to how it arrived, full stop.
const finalMd5 = md5(readFileSync(PATCH_FILE));
const treeClean = finalMd5 === originalMd5;
if (!treeClean) {
  console.log("PB855_TREE_DIRTY " + finalMd5 + " != " + originalMd5);
}

const passed = rows.filter((r) => r.ok).length;
console.log("PB855_TREE " + (treeClean ? "CLEAN" : "DIRTY") + " md5=" + finalMd5);
console.log("PB855_MUTANTS " + passed + "/" + rows.length);

// Evidence: NAS first (house convention), scratch copy if the NAS write fails.
const sha = spawnSync("git", ["-C", ROOT, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout.trim() || "unknown";
const evidence = {
  card: "PB-855", sha, pin: PIN, patchFile: "web/server/rooms.mjs",
  originalMd5, finalMd5, treeClean,
  passed, total: rows.length, rows,
};
const json = JSON.stringify(evidence, null, 2);
let landed = null;
try {
  if (!existsSync(EVIDENCE_DIR)) mkdirSync(EVIDENCE_DIR, { recursive: true });
  const nasPath = path.join(EVIDENCE_DIR, "mutants-" + sha + ".json");
  writeFileSync(nasPath, json);
  landed = nasPath;
} catch {
  landed = null;
}
if (!landed) {
  const scratchPath = path.join(SCRATCH_DIR, "pb855-mutants-" + sha + ".json");
  writeFileSync(scratchPath, json);
  landed = scratchPath;
}
console.log("PB855_EVIDENCE " + landed);

process.exit(passed === rows.length && treeClean ? 0 : 1);