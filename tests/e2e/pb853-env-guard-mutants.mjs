// PB-853 mutants: the repaired arm (a) is only teeth if a broken default-arg disarm still reds it.
//
//   node tests/e2e/pb853-env-guard-mutants.mjs
//
// The card (PM 17368): PB-839's pin graded the default-argument arm AFTER the finally restored the
// caller's env, so under run-one-node.mjs it passed only with a clean shell and red with a stale
// (OPENCHQ_LOAD_BASE_FILE=/tmp/x) or empty (OPENCHQ_LOAD_BASE_FILE=) one. The fix reads the
// disarm's effect inside the try and grades the restore separately. AC(2): keep arm (a)
// load-bearing - a broken disarm mutant still reds - plus the gate suite GREEN.
//
// The both-ways shape of PB-833: M-3 reddens the pin on the mutant, M-0/M-1/M-2 green it on the
// clean tree across the three caller-env states the card names, and M-4 greens it again after the
// restore, so the red is proven to come from the mutant and not from the harness.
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
const PIN = "pb839_suite_env_guard.mjs";
const SUITE_ENV = path.join(root, "web", "test", "suite-env.mjs");
const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

// The pin, run alone under one caller-env state. The verdict line is the contract: ONE_CTX_OK
// rc 0, ONE_CTX_FAIL rc 1 (the verdict goes to stderr for FAIL, stdout for OK).
const runPin = (envOverrides) => {
  const env = { ...process.env };
  for (const key of ["OPENCHQ_LOAD_BASE_FILE"]) delete env[key];
  Object.assign(env, envOverrides);
  const run = spawnSync(process.execPath,
    [path.join(root, "web", "test", "run-one-node.mjs"), root, PIN],
    { cwd: root, env, encoding: "utf8", timeout: 600000 });
  const all = String(run.stdout || "") + "\n" + String(run.stderr || "");
  const verdict = all.split("\n").find((line) => line.startsWith("ONE_CTX_")) || "(no verdict)";
  return { run, verdict, all };
};

// ---- M-0/M-1/M-2: the three caller-env states the card names, all green on the clean tree -------
{
  const clean = runPin({});
  mark(clean.run.status === 0 && clean.verdict.startsWith("ONE_CTX_OK"),
    "M-0 the pin greens with a clean caller env", "rc=" + clean.run.status + " " + clean.verdict);
  const stale = runPin({ OPENCHQ_LOAD_BASE_FILE: "/tmp/x" });
  mark(stale.run.status === 0 && stale.verdict.startsWith("ONE_CTX_OK"),
    "M-1 the pin greens with a stale caller env (OPENCHQ_LOAD_BASE_FILE=/tmp/x)",
    "rc=" + stale.run.status + " " + stale.verdict);
  const empty = runPin({ OPENCHQ_LOAD_BASE_FILE: "" });
  mark(empty.run.status === 0 && empty.verdict.startsWith("ONE_CTX_OK"),
    "M-2 the pin greens with an empty caller env (OPENCHQ_LOAD_BASE_FILE=)",
    "rc=" + empty.run.status + " " + empty.verdict);
}

// ---- M-3: a broken default-arg disarm reds the pin, on the default-arg contract specifically ----
{
  const original = readFileSync(SUITE_ENV);
  const before = md5(original);
  const text = original.toString("utf8");
  const anchor = "export function disarmSuiteEnv(env = process.env) {\n";
  const hits = text.split(anchor).length - 1;
  if (hits !== 1) {
    mark(false, "M-3 broken-disarm applies exactly once", "found " + hits + " occurrences of the anchor");
  } else {
    try {
      writeFileSync(SUITE_ENV, text.replace(anchor,
        "export function disarmSuiteEnv(env = {}) { // PB-853 M-3: the default-arg read is broken\n"));
      const { run, verdict, all } = runPin({});
      const reason = all.split("\n").find((line) => line.includes("default argument must read process.env")) || "";
      mark(run.status !== 0 && verdict.startsWith("ONE_CTX_FAIL") && reason !== "",
        "M-3 the broken default-arg disarm reds the pin on arm (a)'s contract",
        "rc=" + run.status + " " + verdict.slice(0, 160));
    } finally {
      writeFileSync(SUITE_ENV, original);
      const after = md5(readFileSync(SUITE_ENV));
      mark(after === before, "M-3 restores suite-env.mjs byte-identical", before + " -> " + after);
    }
  }
}

// ---- M-4: the clean tree greens the same pin again (the both-ways control) -----------------------
{
  const { run, verdict } = runPin({ OPENCHQ_LOAD_BASE_FILE: "/tmp/x" });
  mark(run.status === 0 && verdict.startsWith("ONE_CTX_OK"),
    "M-4 the restored tree greens the pin under the stale env again",
    "rc=" + run.status + " " + verdict);
}

const passed = rows.length - failed;
console.log("");
if (failed) {
  console.log("PB853_MUTANTS RED " + failed + " of " + rows.length
    + " (" + rows.filter((r) => !r.ok).map((r) => r.label).join("; ") + ")");
  process.exit(1);
}
console.log("PB853_MUTANTS OK " + passed + "/" + rows.length);