// Node pb731_ledger_rows — PB-731 (PM 15264 s4): the NEXT five UNVERIFIED ledger rows (R-06..R-10)
// are ruled, and the ruling is graded where a later edit would otherwise undo it.
//
// The card's close rule is PB-728's: every row either says SETTLED with the Ghidra function and line
// span that settles it, or says exactly which DOSBox experiment would. This node grades the LEDGER,
// not the exe (the exe is cited inside the ledger), so the deliverable stays checkable in the suite:
//
//   (1) R-06 reads SETTLED (label RETIRED) — the sweep minted it from AI.md's definition sentence,
//       which is not a claim — and its ruling still names the three defence routines;
//   (2) R-07..R-10 read SETTLED (VERIFIED) and each evidence cell names a FUN_ + a line span;
//   (3) the four rulings keep their load-bearing cites (R-07's 0xe47e / :1359, R-08's 7030-7137 and
//       9291-9296, R-09's :11271/:11276 undefined2->uint proof, R-10's 0x36cb0 name table);
//   (4) no UNVERIFIED / PORT DECISION line in the tree reopens one of the five, with three
//       documented exceptions that are other open questions - START_MONEY.md's ???? start-money
//       VALUE, and (PB-789) PB-780's AI.md question about which capitals 0x146a/0x146c name.
//
// What reds here: a row flipped back to OPEN without a ruling, a settled row whose evidence loses its
// function or line cite, a reopened hit naming one of the five, a THIRD out-of-bank hit (someone
// swallowed a new question into a settled row), and the generated "next five" section disappearing.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb731_ledger_rows";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");

// The same match families tools/pb719-ledger.py assigns first. Kept here as literals on purpose: a
// node that imported the generator would pass whenever the generator agreed with itself.
const FAMILIES = {
  "R-06": /site defence|T-015 Part B/i,
  "R-07": /player's seat|view's centre|0xe47e|local_28/i,
  "R-08": /on arrival|entrench flag|standing on a site/i,
  "R-09": /0x148e|0x2e16|0x1a01|DS:0x108/i,
  "R-10": /site's name|site name|0x36cb0|name table/i,
};

// The hits that belong to other rows: [file, text it is really about]. PB-737 ruled the second one
// (what the 0x10ae countdown means to the interface), so its parked hit is gone by design. PB-789
// parked the third: PB-780's AI.md Q3 question (which capitals 0x146a/0x146c name) sits on the same
// 0xe47e R-07 cites but asks R-07's question's neighbour, not it. A second hit beside any of them is
// still refused.
const OUT_OF_BANK = [
  ["docs/re/START_MONEY.md", /0x148e/i],
  // PB-789: PB-780's AI.md Q3 fold parks a SECOND question on the same `0xe47e` R-07 cites - WHICH
  // capitals 0x146a/0x146c name, which is PB-780's owed DOSBox read. R-07 rules WHOSE circle the 25
  // cells are; this line asks something R-07 never did, so the shared byte must not read as a reopen
  // of a settled row. The generator keeps the line in R-07's family and counts it in that row's
  // status cell ("(1 open hit)"), which is why R-07 still reads SETTLED (VERIFIED) here.
  ["docs/re/AI.md", /name the two capitals/i],
  // PB-815: two hits in bot.mjs's cite block ask questions R-06/R-07 do not answer, and both are
  // parked for the same reason PB-789 parked the AI.md one - the generator keeps each in its row's
  // family and counts it in that row's status cell, so the row id does not move and no generated id
  // renumbers. R-07 rules WHOSE circle the 25 cells are; the second limb of the -1 arm (0xcb46 /
  // local_6 / 0xe8de) is a different question about the same score body. R-06 is the site defence
  // read as three routines; the 1186/1191 write through local_e is the loop's own byte, not one of
  // those three.
  ["web/server/bot.mjs", /0xcb46|0xe8de/],
  ["web/server/bot.mjs", /1186\/1191|local_e/],
];

const VERIFIED = ["R-07", "R-08", "R-09", "R-10"];
const CITE = {
  "R-07": [/0xe47e/, /:1359|1359/],
  "R-08": [/7030-7137/, /9291-9296/],
  "R-09": [/11271/, /11276/],
  "R-10": [/0x36cb0/, /:17240|17240|18450/],
};
const HIT = /UNVERIFIED|PORT DECISION/;
const SCAN_DIRS = ["docs/re", "web/server", "web/test"];

function must(ok, message) {
  if (!ok) throw new Error("node test pb731_ledger_rows: " + message);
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

  // ---- 1. R-06 is retired, not verified: its hit was a preamble sentence -----------------------
  const r06 = rowCells(ledger, "R-06");
  must(r06, "R-06 is missing from the ledger table");
  must(/^SETTLED \(label RETIRED\)/.test(r06[r06.length - 1]),
    "R-06 must read SETTLED (label RETIRED) - AI.md:10 is a definition, not a claim - reads: "
      + r06[r06.length - 1]);
  const block = (id, next) => {
    const a = ledger.indexOf("### " + id + " - ");
    must(a >= 0, id + " has no ruling block");
    const b = next ? ledger.indexOf("### " + next + " - ") : ledger.length;
    return ledger.slice(a, b > a ? b : ledger.length);
  };
  const r06ruling = block("R-06", "R-07");
  for (const cite of ["FUN_107e_0bd6", "FUN_107e_1612", "FUN_107e_1750", "1173-1204", "1620-1652", "1695-1773"]) {
    must(r06ruling.includes(cite), "R-06's ruling lost its defence cite `" + cite + "`");
  }

  // ---- 2. the four static closes ---------------------------------------------------------------
  for (const id of VERIFIED) {
    const cells = rowCells(ledger, id);
    must(cells, id + " is missing from the ledger table");
    const status = cells[cells.length - 1];
    const evidence = cells[3] || "";
    must(/^SETTLED \(VERIFIED\)/.test(status), id + " must read SETTLED (VERIFIED), reads: " + status);
    must(/FUN_[0-9a-f]{4}_[0-9a-f]{4}/i.test(evidence), id + "'s evidence names no FUN_ function: " + evidence);
    must(/:?\d{3,5}/.test(evidence), id + "'s evidence names no decompiled line span: " + evidence);
    for (const pattern of CITE[id]) {
      must(pattern.test(evidence), id + "'s evidence lost the cite " + pattern + ": " + evidence);
    }
    const ruling = block(id, null);
    must(ruling.length > 200, id + "'s ruling block is empty or truncated");
  }

  // ---- 3. the section the generator writes -------------------------------------------------------
  must(/## The next five rows, ruled \(PB-731\)/.test(ledger),
    "the ledger lost its `## The next five rows, ruled (PB-731)` section");
  for (const id of ["R-06", "R-07", "R-08", "R-09", "R-10"]) {
    must(ledger.includes("### " + id + " - "), "the ruled section is missing " + id);
  }

  // ---- 4. nothing in the tree reopens one of the five -------------------------------------------
  const files = [];
  for (const dir of SCAN_DIRS) walk(path.join(ROOT, dir), files);
  const reopened = [];
  const outOfBank = [];
  const parked = OUT_OF_BANK.map(() => 0);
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
      const named = Object.entries(FAMILIES)
        .filter(([, pattern]) => pattern.test(line))
        .map(([id]) => id);
      if (!named.length) return;
      const slot = OUT_OF_BANK.findIndex(([prefix, about]) => rel === prefix && about.test(line));
      if (slot >= 0) {
        parked[slot] += 1;
        outOfBank.push(rel + ":" + (index + 1) + " " + named.join(","));
        return;
      }
      reopened.push(named.join(",") + " " + rel + ":" + (index + 1) + "  " + line.trim().slice(0, 90));
    });
  }
  must(reopened.length === 0, "open hit(s) still name a closed row:\n  " + reopened.join("\n  "));
  // Exactly ONE line per documented out-of-bank question: a second hit beside one of them is a new
  // question parked in a settled row's family, which is what this node exists to refuse.
  const missed = OUT_OF_BANK.filter((_, i) => !parked[i]);
  const doubled = OUT_OF_BANK.filter((_, i) => parked[i] > 1);
  must(missed.length === 0,
    "documented out-of-bank hit missing (was it ruled or edited?): " + missed.map(([f]) => f).join(", "));
  must(doubled.length === 0,
    "more than one hit parked beside " + doubled.map(([f]) => f).join(", ")
      + " - a new question was swallowed into a settled row's family");

  console.log("pb731_ledger_rows ok: R-06 SETTLED (label RETIRED) with the three defence routines,"
    + " R-07/R-08/R-09/R-10 SETTLED (VERIFIED) with FUN_ + line cites, 0 open hits naming a closed row"
    + " across " + files.length + " files, and the " + OUT_OF_BANK.length + " documented out-of-bank hit"
    + (OUT_OF_BANK.length === 1 ? "" : "s") + " still parked"
    + " (" + outOfBank.join("; ") + ").");
}
