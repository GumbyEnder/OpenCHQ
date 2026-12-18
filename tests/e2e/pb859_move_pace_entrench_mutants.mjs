// PB-859 mutants: the pace/entrenchment pin is only teeth if dropping the terrain gate, the
// clear-on-order, the digging state word or the step price reddens it.
//
//   node tests/e2e/pb859_move_pace_entrench_mutants.mjs
//
// The card (PM 17495 §3): movement pace and infantry entrenchment, tests-only — terrain speed
// differences, entrench rate, wire exposure, move-order clear, damage reduction (the reduction
// itself stays with combat_rules AC7 / combat_vs_doc s4, cited in the pin header). Both-ways
// shape of PB-833: each product mutant reddens the pin, and the clean tree greens the same pin,
// so the red is proven to come from the mutant and not from the harness.
//
// Arms:
// CONTROL   the pin on the unmutated tree must be GREEN, rc 0, before any flip.
// M-0 structural - the pin reads the rate and the step price from config (combatRules(),
//   stepCostFor()), never a literal rate or a hard-coded step-cost vector.
// M-1 gate-drop - combat.mjs tickEntrench stops testing the dig-in terrain row, so infantry
//   entrenches on lake/polar ground; the PB859-gate arm must go RED.
// M-2 clear-drop - move.mjs issueOrder stops clearing `entrenched`, so a move order leaves the
//   piece dug in; the PB859-wire arm must go RED.
// M-3 word-drop - view.mjs stateOf stops returning "digging", so the wire loses the state word;
//   the PB859-wire arm must go RED.
// M-4 price-flat - rules.mjs stepCostFor returns a flat 20 for every terrain, so dearer ground
//   stops costing more; the PB859-terrain-pace ordering arms must go RED.
// M-5 bonus-bypass - combat.mjs defenderDamageCode stops mapping a dug-in infantry to the
//   entrench column (code 3), so the defensive bonus is bypassed and the identical attack costs
//   the standing price; the PB859-entrench-damage arm must go RED.
// M-6 clean - the same pin on the restored tree must stay GREEN, rc 0.
//
// Each product mutant is one textual flip applied to the real file, run, then restored from the
// bytes read before the run (md5 checked after restore). No mutant is left behind: this file is
// the only writer, and a failed restore is a FAIL row.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const PIN = "pb859_move_pace_entrench.mjs";
const COMBAT = path.join(root, "web", "server", "combat.mjs");
const MOVE = path.join(root, "web", "server", "move.mjs");
const VIEW = path.join(root, "web", "server", "view.mjs");
const RULES = path.join(root, "web", "server", "rules.mjs");
const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

// The pin, run alone. The verdict line is the contract: ONE_CTX_OK rc 0, ONE_CTX_FAIL rc 1.
const runPin = () => spawnSync(process.execPath,
  [path.join(root, "web", "test", "run-one-node.mjs"), root, PIN],
  { cwd: root, encoding: "utf8", timeout: 600000 });

const verdictOf = (run) => {
  const all = String(run.stdout || "") + "\n" + String(run.stderr || "");
  const verdict = all.split("\n").find((line) => line.startsWith("ONE_CTX_")) || "(no verdict)";
  const reason = all.split("\n")
    .filter((line) => line.startsWith("ONE_CTX_FAIL"))
    .map((line) => line.slice("ONE_CTX_FAIL ".length)).join(" | ").slice(0, 220);
  return { verdict, reason };
};

// One flip on a real file: anchor must occur exactly once (PB-425's rule - NOT FOUND x0 is a dead
// row, not a green), the mutant is written, the pin run, and the file restored from the pre-read
// bytes with the md5 checked. A failed restore is a FAIL row.
function flip(file, anchor, mutant, label, expectRed) {
  const original = readFileSync(file);
  const before = md5(original);
  const text = original.toString("utf8");
  const hits = text.split(anchor).length - 1;
  if (hits !== 1) {
    mark(false, label + " applies exactly once", "found " + hits + " occurrences of the anchor");
    return;
  }
  try {
    writeFileSync(file, text.replace(anchor, mutant));
    const run = runPin();
    const { verdict, reason } = verdictOf(run);
    if (expectRed) {
      mark(run.status !== 0 && verdict.startsWith("ONE_CTX_FAIL"), label + " reds the pin",
        "rc=" + run.status + " " + verdict + (reason ? " :: " + reason : ""));
    } else {
      mark(run.status === 0 && verdict.startsWith("ONE_CTX_OK"), label + " greens the pin",
        "rc=" + run.status + " " + verdict);
    }
  } finally {
    writeFileSync(file, original);
    const after = md5(readFileSync(file));
    mark(after === before, label + " restores " + path.basename(file) + " byte-identical", before + " -> " + after);
  }
}

// ---- CONTROL: the clean tree greens the pin before any flip ------------------------------------
{
  const run = runPin();
  const { verdict } = verdictOf(run);
  mark(run.status === 0 && verdict.startsWith("ONE_CTX_OK"), "CONTROL greens the pin on the unmutated tree",
    "rc=" + run.status + " " + verdict);
}

// ---- M-0: the structural arm, before any product flip ------------------------------------------
{
  const pinSrc = readFileSync(path.join(root, "web", "test", "nodes", PIN), "utf8");
  mark(pinSrc.includes("combatRules()") && pinSrc.includes("stepCostFor("),
    "M-0 the pin reads the rate and the step price from config",
    "combatRules() " + pinSrc.includes("combatRules()") + ", stepCostFor( " + pinSrc.includes("stepCostFor("));
  const banned = [/entrenchRounds\s*===?\s*1\b/, /entrenchRounds\s*!==?\s*1\b/, /\[\s*20\s*,\s*30\s*,\s*40\s*,\s*60\s*\]/];
  const hit = banned.find((re) => re.test(pinSrc));
  mark(!hit, "M-0 the pin carries no hard-coded rate or step-cost vector", hit ? String(hit) : "");
}

// ---- M-1: the dig-in terrain gate stops gating --------------------------------------------------
flip(COMBAT,
  "if (terrain !== null && terrain !== undefined && !digInIds().has(Number(terrainRowId(terrain)))) {",
  "if (false) {",
  "M-1 gate-drop (tickEntrench entrenches anywhere)",
  true);

// ---- M-2: a move order stops clearing the dug-in state -------------------------------------------
flip(MOVE,
  "if (piece.entrenched === true) piece.entrenched = false;",
  "if (piece.entrenched === true && false) piece.entrenched = false;",
  "M-2 clear-drop (issueOrder leaves the piece dug in)",
  true);

// ---- M-3: the wire loses the "digging" state word --------------------------------------------------
flip(VIEW,
  'if (unit.entrenched === true) return "digging";',
  'if (false) return "digging";',
  "M-3 word-drop (stateOf never says digging)",
  true);

// ---- M-4: every terrain prices the same -------------------------------------------------------------
flip(RULES,
  "return Number.isFinite(cost) && cost > 0 ? cost : 0;",
  "return 20;",
  "M-4 price-flat (stepCostFor charges 20 everywhere)",
  true);

// ---- M-5: the defensive bonus is bypassed ---------------------------------------------------------------
// The two-line anchor is unique to defenderDamageCode: billKindCode (:167) carries the same
// entrenched->3 line but with a comment between it and the transport line above, so this
// adjacency only occurs in the defender's code path (:529).
flip(COMBAT,
  '  if (piece.transport === true) return transportDamageKindFor(piece, block);\n  if (piece.entrenched === true && String(piece.kind) === "infantry") return 3;',
  '  if (piece.transport === true) return transportDamageKindFor(piece, block);\n  if (false) return 3;',
  "M-5 bonus-bypass (a dug-in defender reads the standing column)",
  true);

// ---- M-6: the restored tree greens the pin again ----------------------------------------------------------
{
  const run = runPin();
  const { verdict } = verdictOf(run);
  mark(run.status === 0 && verdict.startsWith("ONE_CTX_OK"), "M-6 clean greens the pin after restore",
    "rc=" + run.status + " " + verdict);
}

console.log("");
console.log(failed === 0
  ? "PB859_MUTANTS PASS " + rows.length + "/" + rows.length + " checks"
  : "PB859_MUTANTS FAIL " + failed + " of " + rows.length + " checks");
process.exit(failed === 0 ? 0 : 1);