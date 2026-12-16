// Node pb821_ledger_id_mutants - the PB-821 battery (frodo 16652 item 3). Each mutant is a real
// edit to the allocator or to the pin source, and each has to make the SAME legs the suite runs go
// red BY ITS OWN SENTENCE. The control runs on the pristine generator and the same tree before and
// after the mutant, and every mutant copy is restored byte-identically (md5 checked) and re-run, so
// a mutant that failed to revert cannot pass as red.
//
//   M-1  a pin is dropped from the pin map -> an existing heading loses its id; L2 must red.
//   M-2  the pin map is ignored, scan-order allocation restored -> L2 and L3 must red.
//   M-3  the pin map is re-used (the used_ids guard removed) so one id can be handed to two
//        headings -> L1's shared-pin sentence must red.
//   M-4  the pin pattern is narrowed back to two digits -> R-100 stops being pinned. On the PB-821
//        tree R-100 was the probe's own mint, so L2's phase 2 red; PB-822 ships R-100 as a real row,
//        so the same narrowing loses a SHIPPED row first and L2 reds on "an existing id moved" at
//        its first render. Same mutation, same card subject, the sentence the tree now says. (Beyond
//        the frozen minimum: it is the arm that grades the one-line tools/ change this card
//        carries.)
//
// Nothing here writes to the repository: the generator is copied to a scratch dir before it is
// mutated, and the pin source lives in a throwaway tree.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  GENERATOR, LEDGER_REL, ROOT, fail, legL1, legL2, legL3, tempTree,
} from "./_pb821_legs.mjs";

export const name = "pb821_ledger_id_mutants";

const PRISTINE = readFileSync(GENERATOR);
const PRISTINE_MD5 = createHash("md5").update(PRISTINE).digest("hex");

function md5(file) {
  return createHash("md5").update(readFileSync(file)).digest("hex");
}

// A mutated copy of the SHIPPED generator. The repository file is never touched; the copy is the
// thing that is restored and re-run.
function mutantGenerator(tag, from, to) {
  const text = PRISTINE.toString("utf8");
  if (!text.includes(from)) {
    fail(tag, "the shipped generator no longer contains the arm this mutant edits: " + JSON.stringify(from));
  }
  const dir = mkdtempSync(path.join(tmpdir(), "pb821-gen-" + tag + "-"));
  const file = path.join(dir, "pb719-ledger.py");
  writeFileSync(file, text.replace(from, to));
  return file;
}

function restoreGenerator(file) {
  writeFileSync(file, PRISTINE);
  const sum = md5(file);
  if (sum !== PRISTINE_MD5) fail("restore", "the mutant copy did not revert byte-identically (md5 " + sum + ")");
  return sum;
}

// Run a leg and require it to throw, and to name the thing it caught.
function red(tag, label, leg, tree, generator, mustSay) {
  try {
    leg(tree, generator);
  } catch (err) {
    const said = String(err && err.message || err);
    if (mustSay && !said.includes(mustSay)) {
      fail(tag, label + " went red for the wrong reason - it did not name " + JSON.stringify(mustSay)
        + ":\n  " + said.split("\n")[0]);
    }
    return said;
  }
  fail(tag, label + " stayed GREEN under this mutation, so it is not grading it");
}

function green(tag, label, leg, tree, generator) {
  try {
    leg(tree, generator);
  } catch (err) {
    fail(tag, label + " is not green on the control: " + String(err && err.message || err));
  }
}

// Drop one row from the pin map (the pin source is the ledger inside the probe tree).
function dropPin(tree, id) {
  const file = path.join(tree, LEDGER_REL);
  const before = readFileSync(file, "utf8");
  const after = before.split("\n").filter((line) => !line.startsWith("| " + id + " |")).join("\n");
  if (after === before) fail("M-1", "no row " + id + " to drop from the pin map");
  writeFileSync(file, after);
  return before;
}

// Two headings pinned to one id: re-point one EXISTING row at the other's id. Appending a forged
// row would not do it - the pin map is keyed by heading with setdefault, so the real row for a
// heading (read first) would win and the forged one would be ignored.
function forgeSharedPin(tree, id, heading) {
  const file = path.join(tree, LEDGER_REL);
  const lines = readFileSync(file, "utf8").split("\n");
  let hit = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startsWith("| R-") && lines[i].split(" | ")[1] === heading) { hit = i; break; }
  }
  if (hit < 0) fail("M-3", "no row in the pin map for " + JSON.stringify(heading));
  lines[hit] = lines[hit].replace(/^\| R-\d+ \|/, "| " + id + " |");
  writeFileSync(file, lines.join("\n"));
}

export async function run() {
  const rows = [];

  // Every arm gets its OWN throwaway tree: the leg renders into the tree it grades, so a tree that
  // has already been rendered under a mutant carries the mutant's ledger as its pin source and
  // would poison the control that follows.
  const fresh = (tag, mutate) => {
    const tree = tempTree(tag);
    if (mutate) mutate(tree);
    return tree;
  };

  // ---- M-1: a pin is dropped ---------------------------------------------------------------
  {
    const tag = "M-1";
    green(tag, "L2 on the pristine tree", legL2, fresh("m1-control"), GENERATOR);
    const tree = fresh("m1", (t) => dropPin(t, "R-27"));
    const ledger = path.join(tree, LEDGER_REL);
    const original = readFileSync(ledger);
    const said = red(tag, "L2", legL2, tree, GENERATOR, "R-27 lost its id");
    // Restore the pin (and the ledger the leg just re-rendered), byte-identically, and re-run.
    writeFileSync(ledger, original);
    if (createHash("md5").update(readFileSync(ledger)).digest("hex")
      !== createHash("md5").update(original).digest("hex")) fail(tag, "the pin was not restored byte-identically");
    green(tag, "L2 after restoring the dropped pin", legL2, fresh("m1-restored"), GENERATOR);
    rows.push(tag + " RED - a pin dropped from the map: " + said.split("\n")[0]);
  }

  // ---- M-2: the pin map is ignored ---------------------------------------------------------
  {
    const tag = "M-2";
    green(tag, "L2 on the control generator", legL2, fresh("m2-control"), GENERATOR);
    const mutant = mutantGenerator(tag, "        rid = pinned.get(heading)", "        rid = None  # M-2: pin map ignored");
    const said2 = red(tag, "L2", legL2, fresh("m2-l2"), mutant, "an existing id moved");
    const said3 = red(tag, "L3", legL3, fresh("m2-l3"), mutant, "an existing id moved");
    const sum = restoreGenerator(mutant);
    green(tag, "L2 after restoring the generator", legL2, fresh("m2-restored"), mutant);
    rows.push(tag + " RED - pin map ignored, scan order restored: " + said2.split("\n")[0]
      + " / L3: " + said3.split("\n")[0] + " (generator restored, md5 " + sum + ")");
  }

  // ---- M-3: one id handed to two headings --------------------------------------------------
  {
    const tag = "M-3";
    const forge = (t) => forgeSharedPin(t, "R-27", "6. Era rows — what matched, and what did not");
    green(tag, "L1 on the control generator (the guard splits the shared pin)", (t, g) => legL1(t, g, { shipped: false }),
      fresh("m3-control", forge), GENERATOR);
    const mutant = mutantGenerator(tag, "        if rid and rid not in used_ids:", "        if rid:  # M-3: pin re-used");
    const said = red(tag, "L1", (t, g) => legL1(t, g, { shipped: false }), fresh("m3", forge), mutant, "two headings share a pin");
    const sum = restoreGenerator(mutant);
    green(tag, "L1 after restoring the generator", (t, g) => legL1(t, g, { shipped: false }),
      fresh("m3-restored", forge), mutant);
    rows.push(tag + " RED - pin re-used for a second heading: " + said.split("\n")[0]
      + " (generator restored, md5 " + sum + ")");
  }

  // ---- M-4: the pin pattern narrowed to two digits ------------------------------------------
  {
    const tag = "M-4";
    green(tag, "L2 on the control generator", legL2, fresh("m4-control"), GENERATOR);
    // PB-822 moved the shipped pin pattern from \d+ to \d{2,} (one vocabulary with RUNBOOK_ENTRY).
    // The mutant edits the SHIPPED literal, so it now narrows that shipped form back to exactly two
    // digits - the same arm, aimed at the line the generator actually carries.
    const mutant = mutantGenerator(tag, String.raw`m = re.match(r"\|\s*(R-\d{2,})\s*\|\s*(.*?)\s*\|", line)`,
      String.raw`m = re.match(r"\|\s*(R-\d\d)\s*\|\s*(.*?)\s*\|", line)  # M-4`);
    const said = red(tag, "L2", legL2, fresh("m4"), mutant, "an existing id moved");
    const sum = restoreGenerator(mutant);
    green(tag, "L2 after restoring the generator", legL2, fresh("m4-restored"), mutant);
    rows.push(tag + " RED - pin pattern narrowed to two digits: " + said.split("\n")[0]
      + " (generator restored, md5 " + sum + ")");
  }

  const after = md5(GENERATOR);
  if (after !== PRISTINE_MD5) fail("control", "the shipped generator changed during the battery (md5 " + after + ")");

  console.log("pb821_ledger_id_mutants ok: 4/4 mutant rows red by their own sentence, control green before and "
    + "after each restore, tools/pb719-ledger.py md5 " + after + " unchanged - " + rows.join("; "));
}