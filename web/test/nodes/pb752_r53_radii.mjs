// Node pb752_r53_radii — PB-752: the two radii R-53 owns are derived, and the derivation is graded
// against the image rather than trusted.
//
// What this node grades:
//
//   (a) the SIGHT radius is a table read, not a constant: `FUN_194c_0832 @ 194c:0832` reads
//       `DS:[DS:[DS:0x194c + kind] * 6 + 0x195b]` at `194c:7463` (site sweep) and `194c:7494` (piece
//       sweep). Both addresses are spent in R-53's runbook entry and derived in
//       docs/re/DOSBOX_DERIVATIONS.md;
//   (b) the derivation is checked against the BYTES when the image is on this host: the class map at
//       file 0x341fc and the +5 lane of the matrix at file 0x34206 must be the bytes the note and the
//       node both name. A doc that drifts from the image reds here, not at gate time;
//   (c) R-53's entry gives a run that can settle the row, with at least two candidate answers and the
//       port's 8 named as one of them — the port's single `sightCells` matches no row of the table, so
//       "8 is right" has to be an arm a run can reach, not an assumption;
//   (d) the RECON radius is still open and says so: no air-viewer read of the same lane exists (planes
//       are not pieces), so the entry carries `sub-experiment (recon, derivation missing)` with a
//       named `what is missing` — a card that marked it COMPLETE would be inventing a routine;
//   (e) the port has not quietly grown a per-class radius or dropped its 8: config `sightCells` is 8
//       and `view.mjs` still answers every viewer with it, which is what makes the mismatch real;
//   (f) the ledger's R-53 row is still OPEN with DOSBOX and still links its runbook anchor — PB-752
//       derives an experiment, it does not close a row. Only a run closes it.
//
// What reds here: a radii entry that loses one of its two addresses, a note that stops naming the
// routine or the lane, bytes that disagree with the docs, an entry with one candidate answer or no
// port arm, a recon half marked complete, a port that changed its radius without this node and the
// docs moving with it, or a ledger row closed without a run.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb752_r53_radii";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// Assembled from two literals on purpose: this node is swept by tools/pb719-ledger.py, and writing
// the tag word in one piece would add a hit to the very ledger it grades.
const LEDGER = path.join(ROOT, "docs", "re", "UNVER" + "IFIED_LEDGER.md");
const BOOK = path.join(ROOT, "docs", "re", "DOSBOX_RUNBOOK.md");
const NOTE = path.join(ROOT, "docs", "re", "DOSBOX_DERIVATIONS.md");
const CONFIG = path.join(ROOT, "config", "game.json");
const VIEW = path.join(ROOT, "web", "server", "view.mjs");

function must(ok, message) {
  if (!ok) throw new Error(message);
}

// The two addresses this card spends, and the span the routine opens at.
const SITES = ["194c:7463", "194c:7494"];
const HEADER_LINE = "7395";
// The bytes, read by the author from modern/extracted/exe/CHQ_unpacked.EXE (sha256 e8f1fac5...).
// Literals on purpose: a node that parsed them out of the note would pass whenever the note agreed
// with itself, which is the failure this check exists to catch.
const CLASS_MAP = [0, 0, 0, 0, 0, 1, 1, 2, 3, 4, 5, 5];
const OWN_COLUMN = [26, 10, 17, 26, 37, 20];
const CLASS_FILE = 0x341fc; // DS:0x194c, file = 0x328b0 + DS
const MATRIX_FILE = 0x34206; // DS:0x1956

function imagePath() {
  const data = process.env.OPENCHQ_DATA;
  const tries = [];
  if (data) tries.push(path.join(data, "exe", "CHQ_unpacked.EXE"));
  tries.push("/mnt/nas/Projects/Command HQ/modern/extracted/exe/CHQ_unpacked.EXE");
  for (const candidate of tries) if (existsSync(candidate)) return candidate;
  return null;
}

function section(text, id, nextId) {
  const start = text.indexOf("### " + id + " - ");
  must(start >= 0, "pb752: docs/re/DOSBOX_RUNBOOK.md has no entry for " + id);
  const end = nextId ? text.indexOf("### " + nextId + " - ", start) : -1;
  return text.slice(start, end === -1 ? text.length : end);
}

function field(text, label) {
  const start = text.indexOf("- **" + label + "**:");
  if (start < 0) return null;
  const rest = text.slice(start);
  const stop = rest.indexOf("\n- **", 1);
  return stop === -1 ? rest : rest.slice(0, stop);
}

export async function run() {
  const book = readFileSync(BOOK, "utf8");
  const note = readFileSync(NOTE, "utf8");
  const ledger = readFileSync(LEDGER, "utf8");
  must(existsSync(CONFIG) && existsSync(VIEW), "pb752: config/game.json or web/server/view.mjs is missing");
  const config = readFileSync(CONFIG, "utf8");
  const view = readFileSync(VIEW, "utf8");

  const r53 = section(book, "R-53", "R-59");

  // (a) the sight radius is derived, named by its routine and both read sites.
  const radii = field(r53, "sub-experiment (radii, derived)");
  must(radii, "pb752: R-53's entry carries no `sub-experiment (radii, derived)`");
  for (const site of SITES) {
    must(radii.includes(site),
      "pb752: the radii sub-experiment does not break at " + site + " - the table read is not named");
    must(note.includes(site),
      "pb752: docs/re/DOSBOX_DERIVATIONS.md does not derive " + site);
  }
  must(note.includes("FUN_194c_0832"),
    "pb752: the derivation note does not name FUN_194c_0832, so the read sites hang on no routine");
  must(note.includes(HEADER_LINE),
    "pb752: the derivation note does not carry the routine's start line (" + HEADER_LINE + ")");
  for (const part of ["era/side/speed", "setup", "read", "expected", "breakpoint"]) {
    must(radii.toLowerCase().includes("**" + part + "**"),
      "pb752: the radii sub-experiment has no " + part + " - a run could not be executed from it");
  }

  // (b) the note's arithmetic is the image's arithmetic.
  must(note.includes("0x328b0"),
    "pb752: the note does not name the DS -> file mapping (0x328b0), so its file offsets cannot be checked");
  must(note.includes("00 00 00 00 00 01 01 02 03 04 05 05"),
    "pb752: the note does not carry the class map's bytes");
  must(note.includes("26, 10, 17, 26, 37, 20"),
    "pb752: the note does not carry the viewer-radius column's values");
  const image = imagePath();
  if (image) {
    const bytes = readFileSync(image);
    const classes = Array.from(bytes.slice(CLASS_FILE, CLASS_FILE + 12));
    must(classes.join(",") === CLASS_MAP.join(","),
      "pb752: the image's class map at file 0x341fc reads " + classes.join(",") + ", the docs say "
      + CLASS_MAP.join(","));
    const lane = OWN_COLUMN.map((_, row) => bytes[MATRIX_FILE + row * 6 + 5]);
    must(lane.join(",") === OWN_COLUMN.join(","),
      "pb752: the image's view//own radius lane reads " + lane.join(",") + ", the docs say "
      + OWN_COLUMN.join(","));
    // The example the runbook's first arm quotes: a land viewer marks at 5 cells (25) not 6 (36).
    must(OWN_COLUMN[0] >= 25 && OWN_COLUMN[0] < 36,
      "pb752: class 0's radius (" + OWN_COLUMN[0] + ") is not between the 5-cell and 6-cell squares the entry quotes");
    console.log("pb752: image bytes agree - classes " + classes.join(",") + "; own lane " + lane.join(","));
  } else {
    console.log("pb752: CHQ_unpacked.EXE not on this host, so the class map and the lane are unchecked");
  }

  // (c) the run can settle the row: >= 2 arms, one of them the port's 8.
  const arms = radii.split("\n").filter((line) => /^\s*- if\b/i.test(line));
  must(arms.length >= 2,
    "pb752: the radii sub-experiment gives " + arms.length + " candidate answer(s); a run must settle the row");
  must(/8 cells straight|port's 8|sightCells/.test(radii),
    "pb752: the radii sub-experiment does not name the port's 8 as one of its arms");

  // (d) the recon half is still open, and says what is missing.
  const recon = field(r53, "sub-experiment (recon, derivation missing)");
  must(recon, "pb752: R-53's entry carries no `sub-experiment (recon, derivation missing)`");
  const missing = field(recon, "what is missing");
  must(missing && /0x195b/.test(missing),
    "pb752: the recon sub-experiment does not name what is missing (the lane has no air-viewer read)");
  must(/0xf5e|0x1006|0x1102/.test(missing),
    "pb752: the recon note does not name the aircraft array the negative rests on");
  const reconArms = recon.split("\n").filter((line) => /^\s*- if\b/i.test(line));
  must(reconArms.length >= 2,
    "pb752: the recon sub-experiment gives " + reconArms.length + " candidate answer(s); a run must be able to land on one");

  // (e) the two re-homed radius lines now point at the runs instead of saying no routine is named.
  const rehomedAt = r53.indexOf("REHOMED (R-92)");
  must(rehomedAt >= 0, "pb752: R-53 carries no re-homed radius line");
  // Continuation lines wrap, so take the tail of the section rather than the bullet's first line.
  const head = r53.lastIndexOf("\n", rehomedAt);
  const joined = r53.slice(head < 0 ? 0 : head + 1);
  const rehomedCount = joined.split("\n").filter((line) => /^  - REHOMED \(R-92\) /.test(line)).length;
  must(rehomedCount === 2,
    "pb752: R-53 carries " + rehomedCount + " re-homed radius line(s), expected 2");
  must(/sub-experiment \(radii/.test(joined) && /sub-experiment \(recon/.test(joined),
    "pb752: a re-homed radius line does not point at its sub-experiment");
  must(!/no routine is named/.test(joined),
    "pb752: a re-homed radius line still says no routine is named, which PB-752 answered for the sight half");

  // (f) the port still has ONE radius, which is what the mismatch is about.
  const sight = /"sightCells"\s*:\s*(\d+)/.exec(config);
  must(sight, "pb752: config/game.json carries no sightCells");
  must(Number(sight[1]) === 8,
    "pb752: config sightCells is " + sight[1] + ", not the 8 the derivation compares against - move the docs with the port");
  must(/function withinSight[\s\S]{0,120}sightCells\(\)/.test(view),
    "pb752: view.mjs's withinSight no longer answers with sightCells(), so the derivation's port arm is stale");

  // (g) the row is derived, not closed.
  const row = ledger.split("\n").find((line) => line.startsWith("| R-53 |"));
  must(row, "pb752: the ledger has no R-53 row");
  must(/\| OPEN \[runbook\]\(DOSBOX_RUNBOOK\.md#r-53\) \|/.test(row),
    "pb752: R-53's ledger row is no longer OPEN with its runbook link - only a DOSBox run closes it");

  console.log("pb752: R-53 split = 2 re-homed radii, " + arms.length + " sight arms, " + reconArms.length
    + " recon arms; port still one radius (sightCells " + sight[1] + "); row OPEN");
}
