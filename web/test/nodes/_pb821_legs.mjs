// PB-821 legs - the four id-map probes frodo froze in room 16652, and the map they grade.
//
// The property: an R-id is a CITATION ANCHOR. DOSBOX_RUNBOOK.md, DOSBOX_DERIVATIONS.md and the
// mutant batteries cite `R-xx` by hand, so adding a document, inserting a section or renaming a
// heading must never renumber a row somebody already cites. PB-818 built the pin map (a302524,
// room 16637); these legs are the thing that grades it, and the reasons the map can silently
// rot are the mutants in pb821_ledger_id_mutants.
//
// Shared by web/test/nodes/pb821_ledger_id_stability.mjs (the green arm the suite runs) and by
// web/test/nodes/pb821_ledger_id_mutants.mjs (the same legs, run against a mutated generator and a
// mutated pin source, each of which has to go red). The mutant battery therefore grades exactly the
// arms the suite runs, and a leg that cannot fail cannot be counted as evidence.
//
// Every leg runs the SHIPPED generator (or a mutant copy of it) against a throwaway copy of the
// tree via `--root`, so nothing here writes to the repository: the pin source is the ledger inside
// the copy, and the checked-in documents are read-only.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const GENERATOR = path.join(ROOT, "tools", "pb719-ledger.py");
// The marker the sweep scans for, assembled rather than spelled: this node lives in web/test, which
// the generator scans, and a bare marker here would mint ledger rows and move the very map it
// grades (arm 0 reds on exactly that).
export const MARK = "UNVER" + "IFIED";
export const LEDGER_REL = "docs/re/" + MARK + "_LEDGER.md";
export const SCAN_RELS = ["docs/re", "web/server", "web/test"];

// The map the repository ships. Every leg is judged against THIS, not against the probe tree's own
// ledger: "existing ids unmoved" means the ids a citation in the repository points at, and a leg
// that took its baseline from the tree under test could not see a pin being dropped from it.
export const SHIPPED = mapOf(readFileSync(path.join(ROOT, LEDGER_REL), "utf8"));
export const SHIPPED_BY_ID = byId(SHIPPED);
export const TOP_ID = Math.max(...SHIPPED.map((row) => Number(row.id.slice(2))));

export function mapOf(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    const m = /^\| (R-\d+) \| (.*?) \|/.exec(line);
    if (m) rows.push({ id: m[1], rule: m[2] });
  }
  return rows;
}

export function byId(rows) {
  const map = new Map();
  for (const row of rows) map.set(row.id, row.rule);
  return map;
}

export function fail(leg, message) {
  throw new Error("pb821_ledger_id_" + (leg.startsWith("M-") ? "mutants" : "stability")
    + " " + leg + ": " + message);
}

// A throwaway tree the generator can be pointed at. docs/re, web/server and web/test are copied
// whole: the id map is a function of EVERY hit in those three roots, so a partial copy would grade
// a tree nobody ships.
export function tempTree(tag) {
  const dir = mkdtempSync(path.join(tmpdir(), "pb821-" + tag + "-"));
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  mkdirSync(path.join(dir, "web"), { recursive: true });
  for (const rel of SCAN_RELS) {
    const res = spawnSync("cp", ["-a", path.join(ROOT, rel), path.join(dir, rel)], { encoding: "utf8" });
    if (res.error) fail(tag, "could not copy " + rel + " into the probe tree: " + res.error.message);
    if (res.status !== 0) fail(tag, "could not copy " + rel + " into the probe tree: " + (res.stderr || res.status));
  }
  return dir;
}

export function render(tree, generator = GENERATOR) {
  const res = spawnSync("python3", [generator, "--root", tree], { encoding: "utf8", cwd: ROOT });
  if (res.error) fail("render", "could not run the generator: " + res.error.message);
  if (res.status !== 0) {
    fail("render", "the generator refused the probe tree (rc=" + res.status + "): "
      + (res.stderr || "").trim().split("\n").slice(-3).join(" / "));
  }
  return readFileSync(path.join(tree, LEDGER_REL), "utf8");
}

// Every shipped id still points at the rule it pointed at, except the ones a leg is allowed to
// move (L4's renamed row). A row that VANISHED is a fail, not a silent gap: a citation to it would
// resolve to nothing.
export function unmoved(rows, leg, allow = []) {
  const got = byId(rows);
  const moved = [];
  for (const [id, rule] of SHIPPED_BY_ID) {
    if (allow.includes(id)) continue;
    if (!got.has(id)) moved.push(id + " lost its id (its rule is " + JSON.stringify(rule) + ")");
    else if (got.get(id) !== rule) {
      moved.push(id + " now reads " + JSON.stringify(got.get(id)) + " instead of " + JSON.stringify(rule));
    }
  }
  if (moved.length) {
    fail(leg, "an existing id moved - the map is not holding:\n  " + moved.slice(0, 8).join("\n  "));
  }
  return got;
}

export function freshRows(rows) {
  return rows.filter((row) => Number(row.id.slice(2)) > TOP_ID);
}

// L1 - IDEMPOTENCY. Two renders of one tree are byte-identical, and no two rows share an id. The
// second half is the pin-collision catch: a map that hands one id to two headings produces a table
// where a citation resolves to whichever row the reader happens to hit.
export function legL1(tree, generator = GENERATOR, opts = {}) {
  const leg = "L1 idempotency";
  const first = render(tree, generator);
  const second = render(tree, generator);
  if (first !== second) {
    const a = first.split("\n");
    const b = second.split("\n");
    let at = 0;
    while (at < a.length && a[at] === b[at]) at += 1;
    fail(leg, "the second render of one tree moved a row, at line " + (at + 1)
      + ":\n  first:  " + String(a[at]).slice(0, 140) + "\n  second: " + String(b[at]).slice(0, 140));
  }
  const rows = mapOf(second);
  const seen = new Map();
  const dupes = [];
  for (const row of rows) {
    if (seen.has(row.id)) dupes.push(row.id + " is shared by " + JSON.stringify(seen.get(row.id)) + " and " + JSON.stringify(row.rule));
    else seen.set(row.id, row.rule);
  }
  if (dupes.length) {
    fail(leg, "two headings share a pin, so a citation to it resolves to whichever row the reader "
      + "hits:\n  " + dupes.slice(0, 6).join("\n  "));
  }
  // The shipped map is the default arm. M-3 grades the shared-pin sentence on a pin source that has
  // been deliberately re-pointed, so that arm passes { shipped: false }: the forge moves ids on
  // purpose and asking it to hold the shipped map would red before the sentence under test.
  if (opts.shipped !== false) unmoved(rows, leg);
  return { rows, text: second };
}

// L2 - A NEW FILE THAT SORTS AHEAD OF docs/re/AI.md. The probe is the first document in the
// directory, so a scan-order allocator has to renumber the whole generated bank to fit it in; a
// map allocator leaves every existing id alone and mints the probe at the end.
export const L2_FILE = "docs/re/A0_PROBE.md";
export const L2_HEADING = "A0 probe - a document that sorts ahead of AI.md";

export function legL2(tree, generator = GENERATOR) {
  const leg = "L2 new file ahead of AI.md";
  writeFileSync(path.join(tree, L2_FILE),
    "# " + L2_HEADING + "\n\n## " + L2_HEADING + "\n\n"
    + "The exe's answer here is " + MARK + "; this probe exists only to see where a new document "
    + "mints an id.\n");
  const rows = mapOf(render(tree, generator));
  unmoved(rows, leg);
  const fresh = freshRows(rows);
  if (fresh.length !== 1) {
    fail(leg, "the probe should mint exactly one new row at the end of the table; it minted "
      + fresh.length + " (" + fresh.map((row) => row.id + " " + JSON.stringify(row.rule)).join(", ") + ")");
  }
  if (fresh[0].rule !== L2_HEADING) {
    fail(leg, "the new row " + fresh[0].id + " reads " + JSON.stringify(fresh[0].rule)
      + ", not the probe's heading " + JSON.stringify(L2_HEADING));
  }

  // ---- phase 2: the mint at the END is itself pinned, past R-99 --------------------------------
  // The same property one commit later: a document that sorts BETWEEN the mint and the rest must
  // not be able to take the mint's id. This is what a two-digit pin pattern loses - it stops
  // reading the map at R-100, so the next new section is allocated from document order and can
  // swap ids with the row that already holds R-100.
  const secondHeading = "A0-AA probe - a document that sorts ahead of the first probe";
  writeFileSync(path.join(tree, "docs/re/A0_AA_PROBE.md"),
    "# " + secondHeading + "\n\n## " + secondHeading + "\n\n"
    + "A second probe, sorting ahead of the first one, is " + MARK + " too.\n");
  const after = mapOf(render(tree, generator));
  unmoved(after, leg);
  const gotAfter = byId(after);
  if (gotAfter.get(fresh[0].id) !== L2_HEADING) {
    fail(leg, "the mint " + fresh[0].id + " moved onto " + JSON.stringify(gotAfter.get(fresh[0].id))
      + " when a second document sorted ahead of it - the mint at the end of the table is not pinned");
  }
  const freshAfter = after.filter((row) => Number(row.id.slice(2)) > Number(fresh[0].id.slice(2)));
  if (freshAfter.length !== 1 || freshAfter[0].rule !== secondHeading) {
    fail(leg, "the second probe should mint exactly one row at " + "R-" + (Number(fresh[0].id.slice(2)) + 1)
      + "; got " + freshAfter.map((row) => row.id + " " + JSON.stringify(row.rule)).join(", "));
  }
  return { rows: after, minted: fresh[0].id, second: freshAfter[0].id };
}

// L3 - A HEADING INSERTED MID-FILE in MOVEMENT.md. Same property, the other direction: the insert
// is in the middle of the scan, so everything after it in document order is what a scan-order
// allocator would push down one.
export const L3_FILE = "docs/re/MOVEMENT.md";
export const L3_HEADING = "A mid-file probe that must renumber nobody";

export function legL3(tree, generator = GENERATOR) {
  const leg = "L3 heading inserted mid-file";
  const file = path.join(tree, L3_FILE);
  const lines = readFileSync(file, "utf8").split("\n");
  let at = -1;
  for (let i = 60; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) { at = i; break; }
  }
  if (at < 0) fail(leg, "no mid-file heading to insert ahead of in " + L3_FILE);
  lines.splice(at, 0, "## " + L3_HEADING, "",
    "Whether the pass is paced by the round is " + MARK + " here; this heading is inserted mid-file.", "");
  writeFileSync(file, lines.join("\n"));
  const rows = mapOf(render(tree, generator));
  unmoved(rows, leg);
  const fresh = freshRows(rows);
  if (fresh.length !== 1) {
    fail(leg, "the mid-file heading should mint exactly one new row at the end; it minted "
      + fresh.length + " (" + fresh.map((row) => row.id + " " + JSON.stringify(row.rule)).join(", ") + ")");
  }
  if (fresh[0].rule !== L3_HEADING) {
    fail(leg, "the new row " + fresh[0].id + " reads " + JSON.stringify(fresh[0].rule)
      + ", not the inserted heading " + JSON.stringify(L3_HEADING));
  }
  return { rows, minted: fresh[0].id };
}

// L4 - ONE HEADING RENAMED. This is the residual frodo named in 16642: the pin is keyed by the
// heading text, so a typo-fix re-mints THAT row and nothing else. The renamed row's old id goes
// away - it has to, the heading it anchored is gone - and the new text lands at the end.
export const L4_FILE = "docs/re/ERA_SETUP.md";

export function legL4(tree, generator = GENERATOR) {
  const leg = "L4 one heading renamed";
  const oldHeading = "9. The layout loader, and the two eras with no layout file (PB-633)";
  const newHeading = oldHeading + " - typo fix";
  const oldId = SHIPPED.find((row) => row.rule === oldHeading);
  if (!oldId) fail(leg, "the shipped ledger has no row for " + JSON.stringify(oldHeading));
  const file = path.join(tree, L4_FILE);
  const text = readFileSync(file, "utf8");
  if (!text.includes("## " + oldHeading)) fail(leg, "no heading " + JSON.stringify(oldHeading) + " in " + L4_FILE);
  writeFileSync(file, text.replace("## " + oldHeading, "## " + newHeading));
  const rows = mapOf(render(tree, generator));
  const got = unmoved(rows, leg, [oldId.id]);
  if (got.has(oldId.id)) {
    fail(leg, oldId.id + " kept its id after its heading was renamed, so a citation to it now points "
      + "at " + JSON.stringify(got.get(oldId.id)) + " - the pin is not keyed by the heading text");
  }
  const fresh = freshRows(rows);
  if (fresh.length !== 1) {
    fail(leg, "the renamed row should re-mint alone; " + fresh.length + " row(s) minted ("
      + fresh.map((row) => row.id + " " + JSON.stringify(row.rule)).join(", ") + ")");
  }
  if (fresh[0].rule !== newHeading) {
    fail(leg, "the re-minted row " + fresh[0].id + " reads " + JSON.stringify(fresh[0].rule)
      + ", not the renamed heading " + JSON.stringify(newHeading));
  }
  return { rows, retired: oldId.id, minted: fresh[0].id };
}

export const LEGS = [
  ["L1", legL1],
  ["L2", legL2],
  ["L3", legL3],
  ["L4", legL4],
];
