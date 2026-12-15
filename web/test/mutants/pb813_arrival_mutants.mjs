// PB-813 mutants: the arrival-word pin and the standing-drain pin must both have teeth.
//
//   node web/test/mutants/pb813_arrival_mutants.mjs [repo-root]
//
// Each mutant is one textual flip on the real file, run through run-one-node.mjs on the node that
// owns the arm, then restored from the bytes read before the run (md5 verified). This script is the
// only writer; it exits non-zero if a restore fails or a mutant stays green.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(here, "..", "..", ".."));
const VIEW = path.join(ROOT, "web", "server", "view.mjs");
const MOVE = path.join(ROOT, "web", "server", "move.mjs");
const RUNNER = path.join(ROOT, "web", "test", "run-one-node.mjs");
const NODE = "pb813_arrival_moving.mjs";

const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const MUTANTS = [
  {
    // (a) the arrival word itself: the settle arm removed, so the round that landed reads "idle"
    // and the unit list is one round behind the move a hand-check is looking for.
    id: "M-1-arrival-word-dropped",
    file: VIEW,
    from: '  if (movedThisRound(unit, { round })) return "moving";\n',
    to: "",
    expect: "the arrival arm (the arrival round reads moving, 4519-4522)",
  },
  {
    // (a) the other direction: the word kept for one round TOO LONG, so the arrival round and the
    // settled one both read moving. A pin that only checked \"moving somewhere\" would miss it.
    id: "M-2-arrival-word-sticky",
    file: VIEW,
    from: "  if (movedThisRound(unit, { round })) return \"moving\";",
    to: "  if (movedThisRound(unit, { round: Number(round) - 1 }) || movedThisRound(unit, { round })) return \"moving\";",
    expect: "the settle arm (the round AFTER arrival reads idle)",
  },
  {
    // (b) the drain turned into a MOVEMENT effect: attrition only for a piece still carrying a
    // path. That is the reading PB-813 is testing and the exe contradicts - 4532 is outside the
    // 0x40 branch, so a parked piece pays every pass.
    id: "M-3-drain-only-while-walking",
    file: MOVE,
    from: "    if (!name) continue;\n    const rate = Number(combat.attritionPerRound[name] || 0);",
    to: "    if (!name) continue;\n    if (!Array.isArray(piece.path) || piece.path.length === 0) continue;\n    const rate = Number(combat.attritionPerRound[name] || 0);",
    expect: "the standing-drain arm (a parked unit on the lake pays every round, 4532)",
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

const control = runNode(NODE);
mark(control.rc === 0 && control.out.includes("ONE_CTX_OK"), "control " + NODE + " is green",
  control.out.trim().slice(-200));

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
    const res = runNode(NODE);
    const red = res.rc !== 0;
    mark(red, mutant.id + " reds the arm",
      red ? (res.out.match(/ONE_CTX_[A-Z]+[^\n]*/) || [""])[0] : "stayed green: " + mutant.expect);
  } finally {
    writeFileSync(mutant.file, original);
    const after = md5(readFileSync(mutant.file));
    if (after !== before) mark(false, mutant.id + " restored", before + " != " + after);
  }
}

const again = runNode(NODE);
mark(again.rc === 0 && again.out.includes("ONE_CTX_OK"), "control after restore is green",
  again.out.trim().slice(-200));

const passed = rows.filter((row) => row.ok).length;
console.log("\nPB813_MUTANTS " + passed + "/" + rows.length + (failed ? " FAIL" : " OK"));
process.exit(failed ? 1 : 0);
