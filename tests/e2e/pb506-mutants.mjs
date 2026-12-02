// PB-506 mutants: each one puts back a piece of the defect the card removed, and the arm that exists to
// catch it must go red. A green arm battery that survives all five would be decoration.
//
//   node tests/e2e/pb506-mutants.mjs
//
// Each mutant is a single textual flip, applied to the real file, run, then restored from the bytes
// read before the run (md5 verified after restore). No mutant is left behind: this script is the only
// writer, and it exits non-zero if a restore fails.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ARMS = path.join(here, "pb506-leg-url-arms.mjs");
const BASE = path.join(here, "base.mjs");
const RUNNER = path.join(here, "live-with-token.sh");
const PB502 = path.join(here, "pb502-worldgen-live.mjs");

const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const MUTANTS = [
  {
    id: "M-1-conflict-allowed",
    file: BASE,
    from: "  if (distinct.length > 1) {",
    to: "  if (false) {",
    expect: "A-CONFLICT --url and CHQ_BASE on different hosts refuses with exit 65",
  },
  {
    id: "M-2-arg-ignored",
    file: BASE,
    from: '  const arg = normalizeBase(argOf("url", "", argv));',
    to: '  const arg = "";',
    expect: "A-ARG --url= wins and its trailing slash is normalised",
  },
  {
    id: "M-3-runner-stops-exporting",
    file: RUNNER,
    from: 'export CHQ_BASE="$URL"',
    to: 'export CHQ_BASE="${CHQ_BASE:-}"',
    expect: "A-RUNNER CHQ_BASE is the host the runner measured",
  },
  {
    id: "M-4-runner-tolerates-mismatch",
    file: RUNNER,
    from: "        exit 65",
    to: "        :",
    expect: "A-RUNNER-MISMATCH a leg --url that is not the runner's host exits 65",
  },
  {
    // The teeth behind "no default host": with the guard gone, a run that names no host proceeds to
    // grade "" instead of refusing - which is how the production fallback got to be the default in the
    // first place. pb502's is the process-level arm; A-NOBASE is the unit-level one.
    id: "M-5-no-base-guard",
    file: BASE,
    from: "  if (!base && required) {",
    to: "  if (false) {",
    expect: "A-LEG-NOBASE pb502 with no host exits 64",
  },
];

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

for (const mutant of MUTANTS) {
  const original = readFileSync(mutant.file);
  const before = md5(original);
  const text = original.toString("utf8");
  const hits = text.split(mutant.from).length - 1;
  try {
    if (hits !== 1) {
      mark(false, mutant.id + " applies exactly once", "found " + hits + " occurrences of the anchor");
      continue;
    }
    writeFileSync(mutant.file, text.replace(mutant.from, mutant.to));
    const run = spawnSync(process.execPath, [ARMS], { encoding: "utf8", env: { ...process.env, CHQ_BASE: "", OPENCHQ_BASE: "", E2E_URL: "" } });
    const out = String(run.stdout || "") + String(run.stderr || "");
    const reds = out.split("\n").filter((line) => line.startsWith("FAIL ")).map((line) => line.slice(5));
    const caught = run.status !== 0 && reds.some((line) => line.startsWith(mutant.expect));
    mark(caught, mutant.id + " reds " + mutant.expect, "rc=" + run.status + " reds=" + reds.length +
      (reds.length ? " first=" + reds[0].slice(0, 120) : ""));
    if (!caught) console.log("    arms said: " + (out.match(/PB506_ARMS[^\n]*/) || ["(no verdict)"])[0]);
  } finally {
    writeFileSync(mutant.file, original);
    const after = md5(readFileSync(mutant.file));
    mark(after === before, mutant.id + " the file is restored byte-identical", before + " -> " + after);
  }
}

const passed = rows.length - failed;
console.log("");
if (failed) {
  console.log("PB506_MUTANTS RED " + failed + " of " + rows.length + " (" + rows.filter((r) => !r.ok).map((r) => r.label).join("; ") + ")");
  process.exit(1);
}
console.log("PB506_MUTANTS OK " + passed + "/" + rows.length);
