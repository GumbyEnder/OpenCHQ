// PB-507 mutants: each one puts back a piece of the round-count window the card replaced, and the
// arm that exists to catch it must go red. A battery that survives all of these would be decoration.
//
//   node web/test/mutants/pb507_peaceclock_mutants.mjs [repo-root]
//
// Each mutant is a single textual flip applied to the real file, run through run-one-node.mjs, then
// restored from the bytes read before the run (md5 verified after restore). This script is the only
// writer and it exits non-zero if a restore fails or if any mutant stays green.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(here, "..", "..", ".."));
const PEACE = path.join(ROOT, "web", "server", "peace.mjs");
const LOBBY = path.join(ROOT, "web", "server", "lobby.mjs");
const NODE = "pb507_peaceclock.mjs";
const RUNNER = path.join(ROOT, "web", "test", "run-one-node.mjs");

const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const MUTANTS = [
  {
    // (a) the seed: a dealt match that no longer carries the exe's units
    id: "M-1-seed-dropped",
    file: PEACE,
    from: "    units: mandatoryUnitsForEra(year),",
    to: "    units: 0,",
    expect: "the seed arm (1986 opens holding 0x1DDE) and the 2:00.0 readout",
  },
  {
    // (b) the rate: a window that never counts down
    id: "M-2-rate-zero",
    file: PEACE,
    from: "  const rate = peaceRules().unitsPerSecond;\n  const next = Math.max(0, units - ((now - last) / 1000) * rate);",
    to: "  const rate = 0;\n  const next = Math.max(0, units - ((now - last) / 1000) * rate);",
    expect: "the rate arm (one running second spends 59.17 units)",
  },
  {
    // (b) the wiring that matters most: the step below the speed-0 branch is the leak the card copies
    id: "M-3-speed0-freeze",
    file: LOBBY,
    from: "      if (stamp !== null && peaceActive(room.match)) {",
    to: "      if (stamp !== null && peaceActive(room.match) && speedOf(room) > 0) {",
    expect: "the lobby arm (a speed-0 room's window runs, the exe's clock does not stop)",
  },
  {
    // (c) a held clock must pause the window, and the pause must not be charged on the resume
    id: "M-4-held-spends",
    file: PEACE,
    from: "  if (running !== true) {\n    // Held clock: the window is paused, and the pause must not be spent on the resume.",
    to: "  if (false) {\n    // Held clock: the window is paused, and the pause must not be spent on the resume.",
    expect: "the held-room arm (a held window spends nothing)",
  },
  {
    // (c) never re-arm: the seed is armed once, at the deal
    id: "M-5-ceasefire-rearms",
    file: PEACE,
    from: "    units: 0,\n    tickedAt: 0,\n    by: SIDES.includes(by) ? by : null,",
    to: "    units: mandatoryUnitsFor(match),\n    tickedAt: 0,\n    by: SIDES.includes(by) ? by : null,",
    expect: "the never-re-arm arm (an agreed cease fire carries no mandatory units)",
  },
  {
    // the 0 guard: a stale gap is a reload, not play
    id: "M-6-backlog-spent",
    file: PEACE,
    from: "  if (now - last > PEACE_BEAT_MAX_MS) {",
    to: "  if (false) {",
    expect: "the reload arm (a 60 s gap spends nothing)",
  },
  {
    // (d) the readout divisor: the 0.926x display rate
    id: "M-7-display-rate",
    file: PEACE,
    from: "  const seconds = rate > 0 ? units / rate : 0;",
    to: "  const seconds = rate > 0 ? units / 59.17 : 0;",
    expect: "the readout arm (2:00.0 at the deal, 5:00.0 in 2023)",
  },
  {
    // the refusal must carry the clock, not just the rule
    id: "M-8-refusal-no-clock",
    file: PEACE,
    from: '      error: PEACE_NOT_ELAPSED + ": " + label + " left.",',
    to: "      error: PEACE_NOT_ELAPSED,",
    expect: "the refusal arm (the sentence names the time left)",
  },
];

function runNode() {
  const res = spawnSync("node", [RUNNER, ROOT, NODE], { encoding: "utf8", env: process.env });
  return { rc: res.status, out: (res.stdout || "") + (res.stderr || "") };
}

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok, label });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

// Control: the unmutated tree must be green, or a red mutant proves nothing.
{
  const control = runNode();
  mark(control.rc === 0 && control.out.includes("ONE_CTX_OK"), "control " + NODE + " is green", control.out.trim().slice(-200));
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
    const res = runNode();
    const red = res.rc !== 0;
    mark(red, mutant.id + " reds the arm", red ? (res.out.match(/ONE_CTX_[A-Z]+[^\n]*/) || [""])[0] : "stayed green: " + mutant.expect);
  } finally {
    writeFileSync(mutant.file, original);
    const after = md5(readFileSync(mutant.file));
    if (after !== before) mark(false, mutant.id + " restored", before + " != " + after);
  }
}

// The shipped tree must be green again after the last restore.
{
  const control = runNode();
  mark(control.rc === 0 && control.out.includes("ONE_CTX_OK"), "control after restore is green", control.out.trim().slice(-200));
}

const passed = rows.filter((row) => row.ok).length;
console.log("\nPB507_MUTANTS " + passed + "/" + rows.length + (failed ? " FAIL" : " OK"));
process.exit(failed ? 1 : 0);
