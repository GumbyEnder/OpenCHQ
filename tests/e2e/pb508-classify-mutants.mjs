// PB-508 mutants: the classifier is only teeth if an unclassified leg (or a lying table entry) reds it.
//
//   node tests/e2e/pb508-classify-mutants.mjs
//
// Each mutant is one textual flip applied to the real classifier, run, then restored from the bytes
// read before the run (md5 checked after restore). No mutant is left behind: this file is the only
// writer, and a failed restore is a FAIL row.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ARMS = path.join(here, "pb424-live-leg-arms.test.mjs");
const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const MUTANTS = [
  {
    // Drop a leg out of NEVER_ENDS without putting it in ENDS: exactly the hole PB-508 closed.
    id: "M-1-drop-never-ends",
    from: '  "pb438-oil-warning.mjs": "read: opens a 2023 war and runs its clock to the oil edge; gives no order that ends the war",\n',
    to: "",
    expect: "A-EXH every --url leg is classified (ENDS or NEVER_ENDS by name)",
  },
  {
    // Drop a measured ENDS leg: the same hole from the other table, so neither table alone is a pass.
    id: "M-2-drop-ends",
    from: '  "pb465-end-banner.mjs": { rows: 2, how: "measured: one human 1986 resignation ends the war, 2 rows (blue resign / red win, end_reason resign)", log: "host-ops/openchq/pb508/pb465-end-banner.after.log" },\n',
    to: "",
    expect: "A-EXH every --url leg is classified (ENDS or NEVER_ENDS by name)",
  },
  {
    // A table entry that names no real leg: the classifier must not confuse "listed" with "exists".
    id: "M-3-ghost-entry",
    from: "const NEVER_ENDS = {\n",
    to: 'const NEVER_ENDS = {\n  "pb999-ghost-leg.mjs": "no such file",\n',
    expect: "A-EXH no NEVER_ENDS entry names a file that is gone or does not take --url",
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
  const original = readFileSync(ARMS);
  const before = md5(original);
  const text = original.toString("utf8");
  const hits = text.split(mutant.from).length - 1;
  try {
    if (hits !== 1) {
      mark(false, mutant.id + " applies exactly once", "found " + hits + " occurrences of the anchor");
      continue;
    }
    writeFileSync(ARMS, text.replace(mutant.from, mutant.to));
    const run = spawnSync(process.execPath, [ARMS], {
      encoding: "utf8",
      env: { ...process.env, OPENCHQ_TEST_TOKEN: "", OPENCHQ_TEST_TOKEN_FILE: "/nonexistent/openchq-test-token" },
    });
    const out = String(run.stdout || "") + String(run.stderr || "");
    const reds = out.split("\n").filter((line) => line.startsWith("FAIL ")).map((line) => line.slice(5));
    const caught = run.status !== 0 && reds.some((line) => line.startsWith(mutant.expect));
    mark(caught, mutant.id + " reds " + mutant.expect, "rc=" + run.status + " reds=" + reds.length +
      (reds.length ? " first=" + reds[0].slice(0, 160) : ""));
    if (!caught) console.log("    arms said: " + (out.match(/PB425_ARMS[^\n]*/) || ["(no verdict)"])[0]);
  } finally {
    writeFileSync(ARMS, original);
    const after = md5(readFileSync(ARMS));
    mark(after === before, mutant.id + " the classifier is restored byte-identical", before + " -> " + after);
  }
}

const passed = rows.length - failed;
console.log("");
if (failed) {
  console.log("PB508_MUTANTS RED " + failed + " of " + rows.length + " (" + rows.filter((r) => !r.ok).map((r) => r.label).join("; ") + ")");
  process.exit(1);
}
console.log("PB508_MUTANTS OK " + passed + "/" + rows.length);
