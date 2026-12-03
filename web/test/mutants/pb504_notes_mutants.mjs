// PB-504 mutants: each one puts a wrong note back and the arm that pins it must go red. A notes card
// is exactly where a green suite lies - delete a line of prose and nothing breaks - so the pin is
// the test, and these prove the pin has teeth.
//
//   node web/test/mutants/pb504_notes_mutants.mjs [repo-root]
//
// Each mutant is a single textual flip applied to the real file, run through run-one-node.mjs on the
// node that owns the arm, then restored from the bytes read before the run (md5 verified after
// restore). This script is the only writer and it exits non-zero if a restore fails or if any
// mutant stays green.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(here, "..", "..", ".."));
const WORLDGEN = path.join(ROOT, "web", "server", "worldgen.mjs");
const PEACE = path.join(ROOT, "web", "server", "peace.mjs");
const OPENING = path.join(ROOT, "web", "test", "nodes", "opening_dispositions.mjs");
const RUNNER = path.join(ROOT, "web", "test", "run-one-node.mjs");
const NOTES_NODE = "pb504_notes.mjs";
const OPENING_NODE = "opening_dispositions.mjs";

const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const MUTANTS = [
  {
    // (a) the constant itself: a decimal guess in place of the exe's 0x5db (PB-511 re-anchor; the
    // old bare-"1499" comment form is now the SHIPPED wording, so the pin moved to the value)
    id: "M-1-capital-constant-decimal",
    file: WORLDGEN,
    from: "export const CAPITAL_MIN_DIST2 = 0x5db;   // 054c:16912 (1499)",
    to: "export const CAPITAL_MIN_DIST2 = 1500;   // 054c:16912 (1499)",
    node: NOTES_NODE,
    expect: "the capital-bound arm (0x5db = 1499 is the exe's squared floor, not a decimal guess)",
  },
  {
    // (a) the derivation itself: the port's own 50-tile figure presented as the exe's
    id: "M-2-sqrt-fifty",
    file: WORLDGEN,
    from: "sqrt(1499) = 38.7 tiles",
    to: "sqrt(1499) = 50 tiles",
    node: NOTES_NODE,
    expect: "the header arm (1499 is 38.7 tiles, the 50 is the port's linear artefact)",
  },
  {
    // (b) the score check: dropped, so the port looks like it copies all of 16900-16923
    id: "M-3-score-check-dropped",
    file: WORLDGEN,
    from: "SCORE CHECK (<0x10, 16913-16917)",
    to: "SCORE CHECK",
    node: NOTES_NODE,
    expect: "the score-check arm (the <0x10 test at 16913-16917 is named)",
  },
  {
    // (b) the restart: called reachable, which would ask for dead code
    id: "M-4-restart-reachable",
    file: WORLDGEN,
    from: "restart at 16930 is UNREACHABLE",
    to: "restart at 16930 is reachable",
    node: NOTES_NODE,
    expect: "the restart arm (0x15 at 16930 cannot fire)",
  },
  {
    // (c) the 1eb5 seed path: relabelled with 2023's seed, which is the opposite claim
    id: "M-5-1eb5-seed-swapped",
    file: PEACE,
    from: "1eb5:03FB hardcodes 0x1DDE",
    to: "1eb5:03FB hardcodes 0x4AAB",
    node: NOTES_NODE,
    expect: "the 1eb5 arm (the hardcoded branch carries 1986's 0x1DDE and tests no era)",
  },
  {
    // (d) the seat line: back to eraSeats() for every era, the exact defect 12329 named
    id: "M-6-seats-archive",
    file: OPENING,
    from: "const seats = rows.length ? eraSeats(era, match.sites) : matchSeats(match);",
    to: "const seats = eraSeats(era, match.sites);",
    node: OPENING_NODE,
    expect: "the seat arm (a generated/rolled era seats the pair the match holds)",
  },
];

function runNode(node) {
  const res = spawnSync("node", [RUNNER, ROOT, node], { encoding: "utf8", env: process.env });
  return { rc: res.status, out: (res.stdout || "") + (res.stderr || "") };
}

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok, label });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

// Control: both pinned nodes must be green unmutated, or a red mutant proves nothing.
for (const node of [NOTES_NODE, OPENING_NODE]) {
  const control = runNode(node);
  mark(control.rc === 0 && control.out.includes("ONE_CTX_OK"), "control " + node + " is green",
    control.out.trim().slice(-200));
}

for (const mutant of MUTANTS) {
  const original = readFileSync(mutant.file);
  const before = md5(original);
  const text = original.toString("utf8");
  const hits = text.split(mutant.from).length - 1;
  if (hits !== 1) {
    mark(false, mutant.id + " applies exactly once", "found " + hits + " occurrences of the anchor");
    continue;
  }
  try {
    writeFileSync(mutant.file, text.replace(mutant.from, mutant.to));
    const res = runNode(mutant.node);
    const red = res.rc !== 0;
    mark(red, mutant.id + " reds the arm",
      red ? (res.out.match(/ONE_CTX_[A-Z]+[^\n]*/) || [""])[0] : "stayed green: " + mutant.expect);
  } finally {
    writeFileSync(mutant.file, original);
    const after = md5(readFileSync(mutant.file));
    if (after !== before) mark(false, mutant.id + " restored", before + " != " + after);
  }
}

// The shipped tree must be green again after the last restore.
for (const node of [NOTES_NODE, OPENING_NODE]) {
  const control = runNode(node);
  mark(control.rc === 0 && control.out.includes("ONE_CTX_OK"),
    "control after restore is green (" + node + ")", control.out.trim().slice(-200));
}

const passed = rows.filter((row) => row.ok).length;
console.log("\nPB504_MUTANTS " + passed + "/" + rows.length + (failed ? " FAIL" : " OK"));
process.exit(failed ? 1 : 0);
