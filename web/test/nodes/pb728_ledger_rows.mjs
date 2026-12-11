// Node pb728_ledger_rows — PB-728 (PM 15229/15252): the five cheapest UNVERIFIED ledger rows are
// ruled, and the ruling is graded where a later edit would otherwise undo it.
//
// The card's close rule: every row either says VERIFIED with the Ghidra function and line span that
// settles it, or says exactly which DOSBox experiment would. This node grades the LEDGER, not the
// exe (the exe is cited inside the ledger), so the deliverable stays checkable in the suite:
//
//   (1) R-01, R-03, R-04, R-05 read SETTLED (VERIFIED) and name a FUN_ + a line span;
//   (2) R-02 reads OPEN: needs DOSBox and carries the experiment (breakpoint, era, speed, expected
//       pass count) - it does NOT get to read settled because the pass is settled while the
//       pass-to-round cadence is not;
//   (3) none of the five's own match families still has an open UNVERIFIED / PORT DECISION hit in
//       the tree outside the generated ledger (that is what would silently reopen a row), except
//       R-02, whose remaining work is the measurement itself.
//
// What reds here: a row flipped back to OPEN without a ruling, a settled row whose evidence loses
// its function or line cite, R-02 losing its experiment text, and a new UNVERIFIED line that names
// one of the five rules (a reopened hit).

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb728_ledger_rows";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");

// The same match families tools/pb719-ledger.py assigns first. Kept here as literals on purpose: a
// node that imported the generator would pass whenever the generator agreed with itself.
const FAMILIES = {
  "R-01": /intercept|rangeStart|ten spaces|dist\^2 < 101/i,
  "R-03": /exchangeMoveLoss|move-point bill|moveLoss|moveDebt|7096-7102|7197-7202|per-shot effect on PACING|movement ability is lost/i,
  "R-04": /sighting.memory|seenMemory|fog memory|0xc46 & 7/i,
  "R-05": /transferRounds|air transfer|plane\.transfer|0xed39|1ac5_09c4/i,
};

const VERIFIED = ["R-01", "R-03", "R-04", "R-05"];
const HIT = /UNVERIFIED|PORT DECISION/;
const SCAN_DIRS = ["docs/re", "web/server", "web/test"];

function must(ok, message) {
  if (!ok) throw new Error("node test pb728_ledger_rows: " + message);
}

function rowCells(ledger, id) {
  for (const line of ledger.split("\n")) {
    if (line.startsWith("| " + id + " |")) {
      return line.split("|").map((cell) => cell.trim()).filter((cell) => cell.length > 0);
    }
  }
  return null;
}

function walk(dir, out) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (/\.(md|mjs|js|py)$/.test(entry)) out.push(full);
  }
  return out;
}

export async function run() {
  const ledger = readFileSync(LEDGER, "utf8");
  must(/\*\*\d+ hits -> \d+ rows\.\*\*/.test(ledger), "the ledger lost its generated header");

  // ---- 1. the four static closes --------------------------------------------------------------
  for (const id of VERIFIED) {
    const cells = rowCells(ledger, id);
    must(cells, id + " is missing from the ledger table");
    const status = cells[cells.length - 1];
    const evidence = cells[3] || "";
    must(/^SETTLED \(VERIFIED\)/.test(status), id + " must read SETTLED (VERIFIED), reads: " + status);
    must(/FUN_[0-9a-f]{4}_[0-9a-f]{4}/i.test(evidence), id + "'s evidence names no FUN_ function: " + evidence);
    must(/:\d{3,4}/.test(evidence), id + "'s evidence names no decompiled line span: " + evidence);
  }

  // ---- 2. R-02 is open on purpose, with the experiment written out ----------------------------
  const r02 = rowCells(ledger, "R-02");
  must(r02, "R-02 is missing from the ledger table");
  must(/^OPEN: needs DOSBox/.test(r02[r02.length - 1]),
    "R-02 must stay OPEN: needs DOSBox (the cadence is not in the bytes), reads: " + r02[r02.length - 1]);
  must(/FUN_15f4_0002/.test(r02[3]) && /4517-4529/.test(r02[3]),
    "R-02 must keep the settled pass cite (FUN_15f4_0002 :4517-4529): " + r02[3]);
  const r02ruling = ledger.slice(ledger.indexOf("### R-02 - "), ledger.indexOf("### R-03 - "));
  for (const piece of ["bp 15f4:4526", "speed 1", "1986", "0x6fe", "11.75"]) {
    must(r02ruling.includes(piece), "R-02's ruling lost its experiment piece `" + piece + "`");
  }

  // ---- 3. nothing in the tree reopens one of the five ----------------------------------------
  // R-02 is exempt: its remaining work IS a measurement, and the hit that reports it is the point.
  const files = [];
  for (const dir of SCAN_DIRS) walk(path.join(ROOT, dir), files);
  const reopened = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    if (rel === "docs/re/UNVERIFIED_LEDGER.md") continue;
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    text.split("\n").forEach((line, index) => {
      if (!HIT.test(line)) return;
      for (const [id, pattern] of Object.entries(FAMILIES)) {
        if (pattern.test(line)) reopened.push(id + " " + rel + ":" + (index + 1) + "  " + line.trim().slice(0, 90));
      }
    });
  }
  must(reopened.length === 0, "open hit(s) still name a closed row:\n  " + reopened.join("\n  "));

  console.log("pb728_ledger_rows ok: R-01/R-03/R-04/R-05 SETTLED (VERIFIED) with FUN_ + line cites,"
    + " R-02 OPEN with its DOSBox cadence experiment (bp 15f4:4526, speed 1, 1986, 0x6fe, 11.75 s/pass),"
    + " 0 open hits naming a closed row across " + files.length + " files.");
}
