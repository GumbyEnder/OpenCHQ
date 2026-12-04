// PB-569 4/4 AC4: the mutant. A helper that PAUSES instead of starting must go red.
//
//   node tests/e2e/pb569-peace-clock-mutant.mjs
//
// The mutant is the failure frodo measured live: a toggle whose click never starts the room, with
// a verdict that still says the clock is running. This script swaps tests/e2e/peace-wait.mjs for
// that helper, runs the probe (tests/e2e/pb569-peace-clock-probe.mjs), and requires:
//   * the probe's rc != 0, AND
//   * the probe's own sentence for the owned row on the output:
//     "a room frame received after the click reads running".
// Then it restores the clean helper and re-runs the probe on the clean tree, which must be green -
// a battery where every run is red cannot tell "the helper is broken" from "the probe is broken".
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const helper = path.join(here, "peace-wait.mjs");
const backup = path.join(here, "peace-wait.mjs.pb569mutant.bak");
const probe = path.join(here, "pb569-peace-clock-probe.mjs");

const OWNED = "a room frame received after the click reads running";

const MUTANT = `// MUTANT (PB-569 4/4 AC4): claims a start it never made. No click, no frame read, verdict true.
export async function peaceState(page) {
  return page.evaluate(() => {
    const cur = window.__chq.room() || {};
    const block = cur.peace;
    return block ? { active: block.active === true, units: Number(block.units), by: block.by || null, clock: cur.clock || null } : null;
  });
}

export async function ensurePeaceClock(page, opts) {
  void page; void opts;
  return { running: true, toggles: 1, clock: "held", proof: "MUTANT: no toggle, no frame" };
}

export async function waitForPeaceElapsed(page, { timeout = 180000, poll = 250 } = {}) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    const state = await peaceState(page);
    if (!state || state.active !== true) return { elapsed: true, waited: Date.now() - started, units: state ? state.units : null };
    last = state.units;
    if (Number.isFinite(last) && last <= 0) return { elapsed: true, waited: Date.now() - started, units: last };
    await new Promise((resolve) => setTimeout(resolve, poll));
  }
  return { elapsed: false, waited: Date.now() - started, units: last };
}
`;

function runProbe(label) {
  try {
    const out = execFileSync(process.execPath, [probe], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
    return { rc: 0, out };
  } catch (err) {
    return { rc: err.status === undefined || err.status === null ? 1 : err.status, out: String(err.stdout || "") + String(err.stderr || "") };
  }
}

let ok = true;
const say = (line) => { console.log(line); };

try {
  copyFileSync(helper, backup);
  writeFileSync(helper, MUTANT);

  say("== M-1 mutant: a helper that pauses instead of starting");
  const m = runProbe("mutant");
  const mutatedRow = m.out.split("\n").filter((l) => l.startsWith("FAIL " + OWNED));
  const reds = m.out.split("\n").filter((l) => l.startsWith("FAIL ")).length;
  say("   rc=" + m.rc + " red rows=" + reds);
  say("   " + (mutatedRow[0] || "(owned row not in output)"));
  const redAsRequired = m.rc !== 0 && mutatedRow.length > 0;
  say((redAsRequired ? "PASS " : "FAIL ") + "M-1 red as required on its own sentence");
  if (!redAsRequired) ok = false;

  writeFileSync(helper, readFileSync(backup, "utf8"));
  rmSync(backup, { force: true });

  say("== clean tree: the same probe must be green");
  const c = runProbe("clean");
  const cleanFails = c.out.split("\n").filter((l) => l.startsWith("FAIL "));
  say("   rc=" + c.rc + " fails=" + cleanFails.length);
  const cleanPass = c.rc === 0 && cleanFails.length === 0;
  say((cleanPass ? "PASS " : "FAIL ") + "clean helper is green on the same probe");
  if (!cleanPass) ok = false;

  say("");
  say("pb569 peace-clock mutants: " + (ok ? "OK (1/1 red as required, clean green)" : "NOT OK"));
} finally {
  if (!readFileSync(helper, "utf8").includes("MUTANT (PB-569 4/4 AC4)")) {
    // helper already restored
  } else {
    writeFileSync(helper, readFileSync(backup, "utf8"));
    rmSync(backup, { force: true });
  }
}

process.exit(ok ? 0 : 1);
