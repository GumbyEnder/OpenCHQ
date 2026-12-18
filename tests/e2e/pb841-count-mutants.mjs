// PB-841 mutants: the seat's-own-piece count is only teeth if a double-place reds it.
//
//   node tests/e2e/pb841-count-mutants.mjs
//
// The card (PM 17022, gate frodo 17029): the pb165 readiness leg's "a ready cell places the
// piece" row must count the seat's own pieces, not room().pieces - the measured false red was
// "pieces 54 -> 56" on a run whose own count was 37 -> 38 while the other side ordered on the
// same stepped second. The both-ways shape of PB-833: M-1 reddens the real arm, M-2 greens it
// on the clean tree, so the red is proven to come from the mutant and not from the harness.
//
// Arms:
// M-3 structural - no arm of the leg may prove a piece count off room() or any all-seats total:
//   the leg's source carries no all-seats length count and the graded rows go through the
//   own-side filter; the OLD shape (the false red verbatim) is fed through the same predicate
//   and demanded to be caught, because a grep is only evidence when it can red (PB-425's rule).
// M-1 double-place - the product's buy handler (economy.mjs) pushes the placed piece a second
//   time under a distinct id; the leg's graded row must go RED (own +2, not +1) and rc != 0.
// M-2 clean - the same leg on the restored tree must stay GREEN on the same row, rc 0.
//
// Each product mutant is one textual flip applied to the real file, run, then restored from the
// bytes read before the run (md5 checked after restore). No mutant is left behind: this file is
// the only writer, and a failed restore is a FAIL row.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync, existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const LEG = path.join(here, "pb165-readiness-boxes.mjs");
const ECONOMY = path.join(root, "web", "server", "economy.mjs");
const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");
const GRADED_STEP = "a ready cell places the piece";

// The all-seats counting shape the card forbids: a count taken off room().pieces (or any
// all-seats total) directly, with no seat filter.
const ALL_SEATS = /\.pieces\s*\|\|\s*\[\]\)\.length/;
// The fix's own shape: the graded counts filter by the launched side.
const OWN_FILTER = /p\.side === SIDE/;

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

const runLeg = (out) => spawnSync(process.execPath, [LEG, "--out=" + out], {
  cwd: root, encoding: "utf8", timeout: 1800000,
});
const graded = (out) => {
  const file = path.join(out, "pb165-page-leg.json");
  if (!existsSync(file)) return null;
  try {
    const evidence = JSON.parse(readFileSync(file, "utf8"));
    return evidence.find((row) => row.step === GRADED_STEP) || null;
  } catch {
    return null;
  }
};

// ---- M-3: the structural arm, before any product flip ------------------------------------------
{
  const src = readFileSync(LEG, "utf8");
  const hits = src.split("\n").filter((line) => ALL_SEATS.test(line));
  mark(hits.length === 0, "M-3 no arm counts pieces off room() or any all-seats total",
    hits.length ? "found: " + hits[0].trim().slice(0, 120) : "0 all-seats length counts in the leg");
  mark(OWN_FILTER.test(src), "M-3 the graded counts filter by the launched side",
    "ownCount filters p.side === SIDE");
  // The fixture: the false red verbatim, from the pre-fix leg. The same predicate must catch it.
  const fixture = '  const before = ((await room()).pieces || []).length;\n'
    + '  mark("a ready cell places the piece", bought === before + 1, "pieces " + before + " -> " + bought);';
  mark(ALL_SEATS.test(fixture), "M-3-fixture the old shape is caught by the same predicate",
    "the false red verbatim reds the predicate");
}

// ---- M-1: double-place reds the real arm ---------------------------------------------------------
{
  const original = readFileSync(ECONOMY);
  const before = md5(original);
  const text = original.toString("utf8");
  const anchor = "  match.pieces.push(piece);\n";
  const hits = text.split(anchor).length - 1;
  const out = mkdtempSync(path.join(tmpdir(), "pb841-mutant-"));
  try {
    if (hits !== 1) {
      mark(false, "M-1 double-place applies exactly once", "found " + hits + " occurrences of the anchor");
    } else {
      const mutant = anchor
        + '  // PB-841 M-1: the same piece a second time, under a distinct id.\n'
        + '  match.pieces.push({ ...piece, id: id + "-pb841" });\n';
      writeFileSync(ECONOMY, text.replace(anchor, mutant));
      const run = runLeg(out);
      const row = graded(out);
      const reds = String(run.stdout || "").split("\n").filter((line) => line.startsWith("FAIL ")).map((line) => line.slice(5));
      const caught = run.status !== 0 && row && row.ok === false;
      mark(caught, 'M-1 double-place reds "' + GRADED_STEP + '"',
        "rc=" + run.status + " graded=" + (row ? JSON.stringify(row.ok) : "(no evidence row)")
        + " detail=" + (row ? String(row.detail).slice(0, 140) : "-")
        + (reds.length ? " first=" + reds[0].slice(0, 140) : ""));
    }
  } finally {
    writeFileSync(ECONOMY, original);
    const after = md5(readFileSync(ECONOMY));
    mark(after === before, "M-1 economy.mjs is restored byte-identical", before + " -> " + after);
    rmSync(out, { recursive: true, force: true });
  }
}

// ---- M-2: the clean tree greens the same arm (the both-ways control) ------------------------------
{
  const out = mkdtempSync(path.join(tmpdir(), "pb841-clean-"));
  try {
    const run = runLeg(out);
    const row = graded(out);
    mark(run.status === 0 && row && row.ok === true, 'M-2 the clean tree greens "' + GRADED_STEP + '"',
      "rc=" + run.status + " graded=" + (row ? JSON.stringify(row.ok) : "(no evidence row)")
      + " detail=" + (row ? String(row.detail).slice(0, 140) : "-"));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const passed = rows.length - failed;
console.log("");
if (failed) {
  console.log("PB841_MUTANTS RED " + failed + " of " + rows.length
    + " (" + rows.filter((r) => !r.ok).map((r) => r.label).join("; ") + ")");
  process.exit(1);
}
console.log("PB841_MUTANTS OK " + passed + "/" + rows.length);