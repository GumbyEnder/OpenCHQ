// PB-839 node leg: the gate suite must not be armed with OPENCHQ_LOAD_BASE_FILE.
//
// Why this arm exists: load_test.mjs has two doors for the relative arm. OPENCHQ_LOAD_RELATIVE_FILE
// grades the WHOLE sitting from a file; OPENCHQ_LOAD_BASE_FILE arms the BASE-file door, and its
// readBase refusal - thrown as "relative gate: ..." at the door, BEFORE hostContext and before the
// BUSY exit - fires whenever the key is non-empty. The pb736/pb738 busy fixtures drive mod.run()
// with a fixture and never save or restore OPENCHQ_LOAD_BASE_FILE, so a stale base path left in the
// operator's shell turns their BUSY run into a door refusal: pb736 reads it as an "expected a BUSY
// status" failure, not as BUSY. The fix is at the suite's door: run.mjs's disarmSuiteEnv() strips
// the key BY NAME at the top of main() - before the server child inherits the environment
// wholesale - and says so out loud, naming the key, the value and the reason. Nodes that
// legitimately need a base file (pb823's own base-file arm) set it inside their own run, after the
// disarm, and are untouched.
//
// AC (row 17005): (1) the suite refuses or ignores the env by name; (2) pb736/pb738 stay green with
// a stale base path set; (3) the bench sitting path still grades.
//
// Arms:
// (a) unit - disarmSuiteEnv strips the key, returns the named line, is surgical to the other
//     OPENCHQ_LOAD_* keys and unrelated keys, is idempotent, and reads process.env by default.
//     PB-853: the default-arg arm reads the disarm's effect inside the try, before the finally
//     restores the caller's own value, so the pin passes under run-one-node.mjs with a clean,
//     stale (OPENCHQ_LOAD_BASE_FILE=/tmp/x) AND empty (OPENCHQ_LOAD_BASE_FILE=) caller env;
//     the restore itself is graded too - the pin must not leak its probe into the caller's env;
// (b) wiring - run.mjs's main() calls disarmSuiteEnv before it spawns the server child;
// (c) AC(2) - a child spawned WITH the stale base path armed disarms exactly as main() does, then
//     pb736 + pb738 both stay green and the base-file door is never armed;
// (d) mutant - the same child WITHOUT the disarm leaves BUSY: both fixtures fail reading the door's
//     refusal instead of exiting BUSY, so the stale base path is load-bearing, not cosmetic;
// (e) AC(3) - the disarmed child still grades the bench sitting through the real door.
// The stale reproduction is a real base file aged 3 h past MAX_BASE_AGE_HOURS (2 h) with
// utimesSync: "stale" means old, and the age door is what an operator hits when a bench session
// outlives its base.

// The shape of the fix matters as much as the fix: this node used to import disarmSuiteEnv from
// ../run.mjs - the suite's own entry module. The entry ends in a top-level `await main()`, so
// while the suite runs it sits suspended mid-evaluation, and a node that imports it (statically or
// dynamically) blocks the suite's `await import(node)` behind that suspension - the entry cannot
// finish evaluating until main() returns, and main() is awaiting the node's import. Node names it
// ("Detected unsettled top-level await"); inside the suite it is a silent hang, because the
// server's WS pings keep the event loop alive. The suite hung at test 431 with this node in the
// list. So the disarm lives in ./suite-env.mjs - no top-level await, evaluates instantly in every
// context - and this node, the suite entry and the child scripts all import it from there. The
// suite run itself is the integration proof: if this node ever grows an import of the entry again,
// the suite deadlocks at this node's import and never prints it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, utimesSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { disarmSuiteEnv } from "../suite-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const runPath = path.join(here, "..", "run.mjs");
const suiteEnvPath = path.join(here, "..", "suite-env.mjs");

// The child scripts: spawned with the stale base path ARMED in their env, they exercise the fix the
// way a real suite run does - the child calls the same exported disarmSuiteEnv main() calls, then
// drives the fixtures. The mutant child deliberately skips the disarm.
const childCode = (mode, sittingFile) => `
import { pathToFileURL } from "node:url";
import path from "node:path";
const HERE = ${JSON.stringify(here)};
const SUITE_ENV = ${JSON.stringify(suiteEnvPath)};
const MODE = ${JSON.stringify(mode)};
const SITTING = ${JSON.stringify(sittingFile)};
const throwCtx = () => ({
  fail: (message) => { throw new Error(message); },
  skip: (message) => { const err = new Error(message); err.skip = true; throw err; },
});
if (MODE === "green") {
  const suiteEnv = await import(pathToFileURL(SUITE_ENV).href);
  const line = suiteEnv.disarmSuiteEnv(process.env);
  if (!line || !String(line).includes("OPENCHQ_LOAD_BASE_FILE")) {
    console.log("PB839_CHILD_ERR: the disarm did not name the key: " + line);
    process.exit(2);
  }
  if (process.env.OPENCHQ_LOAD_BASE_FILE !== undefined) {
    console.log("PB839_CHILD_ERR: the stale key survived the disarm");
    process.exit(2);
  }
  const pb736 = await import(pathToFileURL(path.join(HERE, "pb736_load_busy.mjs")).href);
  await pb736.run(throwCtx());
  const pb738 = await import(pathToFileURL(path.join(HERE, "pb738_core_busy.mjs")).href);
  await pb738.run(throwCtx());
  console.log("PB839_CHILD_DISARMED_GREEN");
} else if (MODE === "mutant") {
  // deliberately NO disarm - the stale key stays armed exactly as it would without the PB-839 fix.
  const out = [];
  for (const [node, tag] of [["pb736_load_busy", "PB736"], ["pb738_core_busy", "PB738"]]) {
    const mod = await import(pathToFileURL(path.join(HERE, node + ".mjs")).href);
    let message = "(ran to completion - no throw)";
    try {
      await mod.run(throwCtx());
    } catch (err) {
      message = String((err && err.message) || err);
    }
    out.push("PB839_MUTANT_" + tag + ": " + message);
  }
  console.log(out.join("\\n"));
} else if (MODE === "sitting") {
  const suiteEnv = await import(pathToFileURL(SUITE_ENV).href);
  suiteEnv.disarmSuiteEnv(process.env);
  if (process.env.OPENCHQ_LOAD_BASE_FILE !== undefined) {
    console.log("PB839_CHILD_ERR: the stale key survived the disarm");
    process.exit(2);
  }
  process.env.OPENCHQ_LOAD_RELATIVE_FILE = SITTING;
  const lt = await import(pathToFileURL(path.join(HERE, "load_test.mjs")).href + "?pb839=" + Date.now());
  await lt.run(throwCtx());
  console.log("PB839_CHILD_SITTING_OK");
}
`;

export const name = "pb839_suite_env_guard";

export async function run(ctx = {}) {
  const must = (ok, why) => { if (!ok) ctx.fail("pb839: " + why); };

  const dir = mkdtempSync(path.join(os.tmpdir(), "pb839-"));
  try {
    // ---- the stale base: a real base file aged 3 h, past the 2 h limit --------------------------
    const staleBase = path.join(dir, "stale-base.json");
    writeFileSync(staleBase, JSON.stringify({
      sha: "7314a9025", pair: "0,1",
      tick: [9.8, 9.5, 9.6, 9.7, 9.5], round: [9.9, 9.8, 9.8, 9.8, 9.6],
    }));
    const aged = new Date(Date.now() - 3 * 3600 * 1000);
    utimesSync(staleBase, aged, aged);

    // ---- the bench sitting: PB-831's evidence, written fresh ------------------------------------
    const sittingFile = path.join(dir, "sitting-pb831.json");
    writeFileSync(sittingFile, JSON.stringify({
      pair: "0,1",
      margin: 0.9,
      base: { sha: "7314a9025", pair: "0,1", tick: [9.8, 9.5, 9.6, 9.7, 9.5], round: [9.9, 9.8, 9.8, 9.8, 9.6], host: { busy: 0.09, iowait: 0.1, load1: 2.0 } },
      tip: { sha: "7f90b6520", pair: "0,1", tick: [9.5, 9.6, 9.6, 9.6, 9.6], round: [10, 9.8, 9.7, 9.6, 9.8], host: { busy: 0.07, iowait: 0.1, load1: 1.8 } },
    }));

    // ---- (a) unit: the disarm is surgical, named, idempotent -------------------------------------
    const env = {
      OPENCHQ_LOAD_BASE_FILE: "/tmp/pb839/some-stale-base.json",
      OPENCHQ_LOAD_RELATIVE_FILE: "/tmp/pb839/some-sitting.json",
      OPENCHQ_LOAD_HEADROOM: "12",
      OPENCHQ_LOAD_FIXTURE: "9.5",
      OPENCHQ_CORE_FIXTURE: "0.6",
      PATH: process.env.PATH || "/usr/bin",
    };
    const line = disarmSuiteEnv(env);
    must(line && String(line).includes("OPENCHQ_LOAD_BASE_FILE") && String(line).includes("/tmp/pb839/some-stale-base.json"),
      "the refusal line must name the key and the value it dropped, read: " + line);
    must(line && String(line).includes("PB-839") && String(line).includes("bench sitting"),
      "the refusal line must name the card and the rule (bench sitting only), read: " + line);
    must(!("OPENCHQ_LOAD_BASE_FILE" in env), "the key must be deleted from the env, not blanked");
    must(env.OPENCHQ_LOAD_RELATIVE_FILE === "/tmp/pb839/some-sitting.json" && env.OPENCHQ_LOAD_HEADROOM === "12"
      && env.OPENCHQ_LOAD_FIXTURE === "9.5" && env.OPENCHQ_CORE_FIXTURE === "0.6" && env.PATH === (process.env.PATH || "/usr/bin"),
      "the disarm must be surgical: the sitting door, the headroom and the fixture keys survive");
    must(disarmSuiteEnv(env) === null, "a second disarm with the key gone must return null, not a phantom line");
    must(disarmSuiteEnv({}) === null, "a clean env must return null - a green suite prints nothing");
    const prevBase = process.env.OPENCHQ_LOAD_BASE_FILE;
    process.env.OPENCHQ_LOAD_BASE_FILE = "/tmp/pb839/default-arg-probe.json";
    let defaultLine = null;
    let afterDisarm = "not-run";
    try {
      defaultLine = disarmSuiteEnv();
      // PB-853 (PM 17368): read the disarm's effect INSIDE the try. The finally restores the
      // caller's own value, so the old post-finally read graded the RESTORE, not the disarm: with
      // a stale or empty caller env it red this arm for the wrong reason, and the pin only passed
      // under run-one-node.mjs when the operator's shell happened to be clean.
      afterDisarm = process.env.OPENCHQ_LOAD_BASE_FILE;
    } finally {
      if (prevBase === undefined) delete process.env.OPENCHQ_LOAD_BASE_FILE;
      else process.env.OPENCHQ_LOAD_BASE_FILE = prevBase;
    }
    must(defaultLine !== null && afterDisarm === undefined,
      "the default argument must read process.env, the way main() calls it");
    must(process.env.OPENCHQ_LOAD_BASE_FILE === prevBase,
      "the probe must restore the caller's own value, not leave the pin's probe behind");

    // ---- (b) wiring: main() disarms before anything spawns or reads the env ----------------------
    const runSrc = readFileSync(runPath, "utf8");
    const suiteEnvSrc = readFileSync(suiteEnvPath, "utf8");
    must(suiteEnvSrc.includes("export function disarmSuiteEnv"), "suite-env.mjs must export disarmSuiteEnv");
    must(runSrc.includes('import { disarmSuiteEnv } from "./suite-env.mjs"'), "run.mjs must import the disarm from suite-env.mjs");
    must(!runSrc.includes('from "../run.mjs"') && !suiteEnvSrc.includes("run.mjs\""), "the disarm module must not import the suite entry back");
    const mainAt = runSrc.indexOf("async function main()");
    const disarmAt = runSrc.indexOf("disarmSuiteEnv(process.env)", mainAt);
    const serverAt = runSrc.indexOf("await startServer", mainAt);
    must(mainAt >= 0 && disarmAt > mainAt, "main() must call disarmSuiteEnv - a unit test cannot see a deleted call");
    must(serverAt > disarmAt, "the disarm must run before the server child is spawned (it inherits the env wholesale)");

    // ---- the children: spawned with the stale base path ARMED ------------------------------------
    const childEnv = { ...process.env, OPENCHQ_LOAD_BASE_FILE: staleBase, OPENCHQ_LOAD_RELATIVE_FILE: "" };
    const spawnChild = (mode) => {
      const file = path.join(dir, "child-" + mode + ".mjs");
      writeFileSync(file, childCode(mode, sittingFile));
      return spawnSync(process.execPath, [file], { env: childEnv, encoding: "utf8", timeout: 180000 });
    };

    // ---- (c) AC(2): disarmed, the busy fixtures stay green with the stale base armed -------------
    const green = spawnChild("green");
    must(green.status === 0, "the disarmed child must exit 0; stderr: " + String(green.stderr).slice(-300));
    must(String(green.stdout).includes("PB839_CHILD_DISARMED_GREEN"),
      "pb736 + pb738 must stay green after the disarm; child said: " + String(green.stdout).slice(-300));
    must(!String(green.stdout).includes("RELATIVE arm armed"),
      "the disarmed child must never arm the base-file door");

    // ---- (d) mutant: without the disarm, the stale base leaves BUSY ------------------------------
    const mutant = spawnChild("mutant");
    must(mutant.status === 0, "the mutant child must survive to print both readings; stderr: " + String(mutant.stderr).slice(-300));
    const mLines = String(mutant.stdout).split("\n");
    const m736 = mLines.find((l) => l.startsWith("PB839_MUTANT_PB736:")) || "";
    const m738 = mLines.find((l) => l.startsWith("PB839_MUTANT_PB738:")) || "";
    must(m736.includes("relative gate") && m736.includes("expected a BUSY status"),
      "pb736 must fail reading the door's refusal, not exit BUSY - that is the defect; child said: " + (m736 || "(no line)"));
    must(m738.includes("relative gate") && m738.includes("expected a BUSY status"),
      "pb738 must fail reading the door's refusal, not exit BUSY - that is the defect; child said: " + (m738 || "(no line)"));
    must(!m736.startsWith("PB839_MUTANT_PB736: BUSY") && !m738.startsWith("PB839_MUTANT_PB738: BUSY"),
      "the mutant fixtures must NOT reach the BUSY exit while the stale base is armed");

    // ---- (e) AC(3): the disarmed child still grades the bench sitting ----------------------------
    const sitting = spawnChild("sitting");
    must(sitting.status === 0, "the sitting child must exit 0; stderr: " + String(sitting.stderr).slice(-300));
    must(String(sitting.stdout).includes("relative gate PASS"),
      "the bench sitting must still grade with the stale base disarmed; child said: " + String(sitting.stdout).slice(-300));
    must(String(sitting.stdout).includes("PB839_CHILD_SITTING_OK"), "the sitting door must run to completion");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  console.log("pb839: a stale OPENCHQ_LOAD_BASE_FILE is dropped by name at the suite door - the busy fixtures stay green with it armed, the no-disarm mutant shows both of them leaving BUSY, and the bench sitting still grades");
}