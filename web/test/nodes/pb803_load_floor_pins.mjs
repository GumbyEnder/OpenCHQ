// PB-803 node leg: one floor pin, one rule about what a mutant row may edit, one stale header.
//
// (a) THE ONE SOURCE. `SHIPPED_LOAD_FLOOR` in web/test/loadfloor.mjs is the floor: it prints the
//     summary line, gates WEB_OK, and gate-suite.sh reads it. web/test/nodes/load_test.mjs used to
//     carry its own `DEFAULT_HEADROOM = 10` beside it, which is what a second pin always does - both
//     can be edited together and still agree, so nothing reds when the floor moves, and every reader
//     of either name sees a number that was never graded. load_test now ALIASES the constant and
//     defines no literal; this arm reds by name if one comes back, and the planted source below
//     proves the predicate catches one rather than passing everything.
//
// (b) THE SELF_MUTATION RULE. A battery's row edits a file in the tree and requires its node to red.
//     A row whose file IS that node moves the grader: it can green by deleting the assertion it
//     fails, or red by carrying the arm token its own edit just wrote, and "red as required" then
//     says nothing about the tree. web/test/mutants/_harness.py::refuse_self_mutation answers with
//     SELF_MUTATION and exit 65, naming the row and the node. Both halves are RUN here: the refusal
//     on a planted self-mutating row, and the clean battery (pb803_load_floor_pins_mutants.py) as
//     the control that legitimate rows - files that are not the node - still pass.
//
// (c) THE pb787 HEADER. web/test/nodes/pb787_attack_tail.mjs still said the `0x157e` gate was
//     "read-not-modelled"; the re-cut COMBAT.md:702-724 says the 1224/1228 arms are READ + ENFORCED
//     (bot.mjs ROUND_CLOCK_GATE + roundClockOpen, the `bot_skip` and the `if (!clockOpen) break`)
//     and only 1256's ENTRY CADENCE is the recorded-not-coded stand-in. So the header is graded
//     against the CODE in the same arm: the words cannot outlive the behaviour they describe.

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SHIPPED_LOAD_FLOOR } from "../loadfloor.mjs";
import { DEFAULT_HEADROOM } from "./load_test.mjs";
import { ROUND_CLOCK_GATE, roundClockOpen } from "../../server/bot.mjs";

export const name = "pb803_load_floor_pins";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");

// A headroom value DEFINED in load_test.mjs, i.e. a literal pin. `DEFAULT_HEADROOM = SHIPPED_LOAD_FLOOR`
// is an alias and does not match; `= 10` and `= 9` do.
const HEADROOM_LITERAL = /DEFAULT_HEADROOM\s*=\s*-?[0-9]/;
const FLOOR_DEF = /export const SHIPPED_LOAD_FLOOR\s*=\s*([0-9]+(?:\.[0-9]+)?)/;

const MUTANTS_DIR = path.join(root, "web", "test", "mutants");
const BATTERY = "pb803_load_floor_pins_mutants.py";

// The rule itself, run as it ships: a python child imports _harness and hands it rows.
function askHarness(rows, graded) {
  const script = [
    "import sys",
    "sys.path.insert(0, " + JSON.stringify(MUTANTS_DIR) + ")",
    "from _harness import refuse_self_mutation",
    "refuse_self_mutation('pb803_rule_probe', " + JSON.stringify(graded) + ", [",
    rows.map((row) => "    " + JSON.stringify(row) + ",").join("\n"),
    "])",
    "print('SELF_MUTATION_OK')",
  ].join("\n");
  return spawnSync("python3", ["-c", script], { cwd: root, encoding: "utf8", timeout: 120000 });
}

export async function run(ctx = {}) {
  const ok = typeof ctx.ok === "function" ? ctx.ok : (condition, message) => { if (!condition) throw new Error(message); };
  const fail = (message) => ok(false, message);

  // ---- (a) one pin ---------------------------------------------------------
  const loadTestSrc = readFileSync(path.join(here, "load_test.mjs"), "utf8");
  const floorSrc = readFileSync(path.join(root, "web", "test", "loadfloor.mjs"), "utf8");

  if (HEADROOM_LITERAL.test(loadTestSrc)) {
    fail("pb803 (a): web/test/nodes/load_test.mjs DEFINES its own headroom literal again. The floor is "
      + "web/test/loadfloor.mjs::SHIPPED_LOAD_FLOOR; a literal beside it is a second pin, and two pins "
      + "can move together and red nothing. Alias the constant instead.");
  }
  ok(/from\s+[\"']\.\.\/loadfloor\.mjs[\"']/.test(loadTestSrc),
    "pb803 (a): load_test.mjs does not import from ../loadfloor.mjs, so its DEFAULT_HEADROOM has another source");
  ok(/export const DEFAULT_HEADROOM\s*=\s*SHIPPED_LOAD_FLOOR\s*;/.test(loadTestSrc),
    "pb803 (a): load_test.mjs no longer aliases SHIPPED_LOAD_FLOOR as DEFAULT_HEADROOM");
  ok(HEADROOM_LITERAL.test("export const DEFAULT_HEADROOM = 10;\n") === true,
    "pb803 (a): the literal predicate does not even catch a planted `export const DEFAULT_HEADROOM = 10`, "
    + "so the arm above would pass any tree");

  const pin = FLOOR_DEF.exec(floorSrc);
  ok(pin !== null,
    "pb803 (a): web/test/loadfloor.mjs no longer defines SHIPPED_LOAD_FLOOR, so there is no one source left");
  const sourceValue = Number(pin[1]);
  ok(DEFAULT_HEADROOM === SHIPPED_LOAD_FLOOR && SHIPPED_LOAD_FLOOR === sourceValue,
    "pb803 (a): the floor readings disagree: loadfloor module " + SHIPPED_LOAD_FLOOR + ", text " + sourceValue
    + ", load_test " + DEFAULT_HEADROOM + " - one of the pins has drifted");
  ok(DEFAULT_HEADROOM === 10,
    "pb803 (a): the shipped floor is " + DEFAULT_HEADROOM + "x, not the 10x PM 15849 §2 keeps - this card does not move it");

  // ---- (b) the SELF_MUTATION rule -----------------------------------------
  const selfRow = ["M-1-edits-its-own-node", "web/test/nodes/pb803_probe_node.mjs", "old", "new", "arm"];
  const refused = askHarness([selfRow], "web/test/nodes/pb803_probe_node.mjs");
  const refusalText = String(refused.stderr || "") + String(refused.stdout || "");
  ok(refused.status === 65,
    "pb803 (b): a row that edits its own node was not refused with exit 65 (rc=" + refused.status + ")"
    + (refused.error ? ": " + refused.error.message : ": " + refusalText.trim().slice(0, 300)));
  ok(refusalText.includes("SELF_MUTATION"),
    "pb803 (b): the refusal does not name the rule: " + JSON.stringify(refusalText.trim().slice(0, 300)));
  ok(refusalText.includes("M-1-edits-its-own-node"),
    "pb803 (b): the refusal does not name the offending row by name: " + JSON.stringify(refusalText.trim().slice(0, 300)));
  ok(refusalText.includes("web/test/nodes/pb803_probe_node.mjs"),
    "pb803 (b): the refusal does not name the node the row edits: " + JSON.stringify(refusalText.trim().slice(0, 300)));

  // ...and the control: a row that edits a product file passes the guard untouched.
  const productRow = ["M-2-product-only", "web/server/bot.mjs", "old", "new", "arm"];
  const allowed = askHarness([productRow], "web/test/nodes/pb803_probe_node.mjs");
  ok(allowed.status === 0 && String(allowed.stdout).includes("SELF_MUTATION_OK"),
    "pb803 (b): the guard refuses a row that edits a product file, so every battery would be refused "
    + "(rc=" + allowed.status + "): " + JSON.stringify((String(allowed.stderr || "") + String(allowed.stdout || "")).trim().slice(0, 300)));

  // The clean battery: the rule is wired into a real battery, and its legitimate rows still run.
  const battery = spawnSync("python3", [path.join(MUTANTS_DIR, BATTERY), "--worktree", root],
    { cwd: root, encoding: "utf8", timeout: 600000 });
  const batteryOut = String(battery.stdout || "") + String(battery.stderr || "");
  ok(battery.status === 0,
    "pb803 (b): the clean battery " + BATTERY + " is not green (rc=" + battery.status + ")"
    + (battery.error ? ": " + battery.error.message : ": " + batteryOut.trim().slice(-600)));
  ok(batteryOut.includes("PB803_MUTANTS OK"),
    "pb803 (b): the clean battery ran without its own verdict line: " + JSON.stringify(batteryOut.trim().slice(-300)));

  // ---- (c) the pb787 header ----------------------------------------------
  const pb787 = readFileSync(path.join(here, "pb787_attack_tail.mjs"), "utf8");
  const cut = pb787.indexOf("\nimport ");
  const header = cut > 0 ? pb787.slice(0, cut) : pb787;

  ok(!/read-not-modelled/.test(header),
    "pb803 (c): the pb787 header still calls the 0x157e gate read-not-modelled; the re-cut COMBAT.md:702-724 "
    + "has the 1224/1228 arms READ + ENFORCED and only 1256's entry cadence recorded-not-coded");
  ok(/\bROUND_CLOCK_GATE\b/.test(header) && /\broundClockOpen\b/.test(header),
    "pb803 (c): the pb787 header does not name the two symbols that enforce the gate (ROUND_CLOCK_GATE, roundClockOpen)");
  ok(/\bENFORCED\b/.test(header),
    "pb803 (c): the pb787 header does not say the gate is enforced");
  ok(/\(a9\)/.test(pb787),
    "pb803 (c): the header's (a9) tripwire arm is gone from the node, so the enforcement it describes is ungraded here");

  // The words are graded against the behaviour, not against a previous sentence.
  ok(ROUND_CLOCK_GATE === 2000,
    "pb803 (c): bot.mjs ROUND_CLOCK_GATE is " + ROUND_CLOCK_GATE + ", not 2000 - the header cites 2000");
  ok(roundClockOpen({ roundClock: 1999 }) === true,
    "pb803 (c): the gate refuses a clock of 1999, which is below 2000 - the header says enforced, this says shut early");
  ok(roundClockOpen({ roundClock: ROUND_CLOCK_GATE }) === false && roundClockOpen({ roundClock: 2001 }) === false,
    "pb803 (c): a clock at or above 2000 does not refuse the tail, so the header's ENFORCED is false");
  ok(roundClockOpen({ roundClock: -1 }) === true,
    "pb803 (c): a stopped clock (-1) does not leave the tail open, so the signed compare the header cites is gone");
  ok(roundClockOpen({}) === true && roundClockOpen(null) === true,
    "pb803 (c): an absent clock does not leave the tail open, so the port's own round-end shape is refused");
}
