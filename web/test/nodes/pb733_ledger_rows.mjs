// Node pb733_ledger_rows — PB-733: the third bank of UNVERIFIED ledger rows is ruled, and the ruling
// is graded where a later edit would otherwise undo it.
//
// The card's close rule is PB-728's, reused by PB-731: every row either says SETTLED with the Ghidra
// function and line span that settles it, or says exactly which DOSBox experiment would. This node
// grades the DELIVERABLE (the ledger and the cites inside it), so it runs with ctx = {} and no server:
//
//   (1) R-11..R-16 are all present, each with a ruling block and a `FUN_` + line-span cite:
//       R-11 / R-13 / R-16 SETTLED (VERIFIED), R-14 SETTLED (label RETIRED) because its only hit is
//       the ECONOMY.md preamble sentence, R-15 OPEN: needs DOSBox with the experiment written out,
//       R-12 carried at SETTLED (label RETIRED) so no id after the second bank moves;
//   (2) every cite `FUN_xxxx_yyyy :a-b` in those blocks names a function that exists in the archived
//       decompilation, with a span inside that function's own body (checked against decompiled.c when
//       the file is present; the file is ground truth, not a fixture, so it is optional);
//   (3) the out-of-bank hits are still counted BY NAME, both in the ledger header and in a live
//       scan of the tree, and nothing in the tree reopens one of the five settled rows;
//   (4) the generated third-bank section exists for all six ids.
//
// What reds here: a row whose ruling is stripped (status back to OPEN without the experiment), a cite
// pointing at a function the archive does not have, a cite span outside that function or past the end
// of the file, an out-of-bank hit silently swallowed into a ruled row, and the section disappearing.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb733_ledger_rows";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
const DECOMP = process.env.PB733_DECOMP
  || "/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c";

// The bank's ids and the status each one must carry. Kept as literals on purpose: a node that
// imported the generator would pass whenever the generator agreed with itself.
const STATUS = {
  "R-11": /^SETTLED \(VERIFIED\)/,
  "R-12": /^SETTLED \(label RETIRED\)/,
  "R-13": /^SETTLED \(VERIFIED\)/,
  "R-14": /^SETTLED \(label RETIRED\)/,
  "R-15": /^OPEN: needs DOSBox/,
  "R-16": /^SETTLED \(VERIFIED\)/,
};
const ORDER = ["R-11", "R-12", "R-13", "R-14", "R-15", "R-16"];
const RULED = ["R-11", "R-13", "R-14", "R-15", "R-16"];

// Load-bearing literals: each row must keep the cite that carries its verdict.
const CITE = {
  "R-11": [/8183/, /8955-8958/, /5277-5284/],
  "R-12": [/FUN_1c0d_00b4/, /9054-9074/],
  "R-13": [/8602-8606/, /8875-8903/, /8565-8569/],
  "R-14": [/docs\/re\/ECONOMY\.md:6/, /4699-4701/],
  "R-15": [/4699-4701/, /30855/],
  "R-16": [/4998-4999/, /4798/, /4802/],
};

// The same match families tools/pb719-ledger.py assigns to the third bank. A hit in the tree that
// still names one of them is a reopened row.
const FAMILIES = {
  "R-11": /ever stores 10\/11|Nothing in the dump writes them|0x2e22 holds only/i,
  "R-13": /Two circles, one reading|DOSBox arm runs|Two circles, one call chain/i,
  "R-14": /rather than filled in\.\s*$/i,
  "R-15": /DOSBox confirmation of the two-era behaviour|Live monitor capture for those two eras/i,
  "R-16": /RE-E5 MEASURED|The live side was measured/i,
};

// The hit that belongs to another row: [file, text it is really about, what it is]. PB-737 ruled the
// second one (what the 0x10ae countdown means to the interface) in the next commit, so this list
// carries only START_MONEY's ???? value; a second hit beside it is still refused.
const OUT_OF_BANK = [
  ["docs/re/START_MONEY.md", /0x148e/i, "the ???? era's start-money VALUE"],
];
const OUT_OF_BANK_WORD = OUT_OF_BANK.length === 1 ? "1 hit is out of bank" : OUT_OF_BANK.length + " hits are out of bank";

const HIT = /UNVERIFIED|PORT DECISION/;
const RETIRED_LINE = /RETIRED/;
const SCAN_DIRS = ["docs/re", "web/server", "web/test"];
const FUN_CITE = /FUN_([0-9a-f]{4})_([0-9a-f]{4})\s*:(\d+)(?:-(\d+))?/g;

function must(ok, message) {
  if (!ok) throw new Error("node test pb733_ledger_rows: " + message);
}

function rowCells(ledger, id) {
  for (const line of ledger.split("\n")) {
    if (line.startsWith("| " + id + " |")) {
      return line.split("|").map((cell) => cell.trim()).filter((cell) => cell.length > 0);
    }
  }
  return null;
}

function block(ledger, id) {
  const a = ledger.indexOf("### " + id + " - ");
  must(a >= 0, id + " has no ruling block in the ledger");
  let b = ledger.length;
  for (const other of ORDER) {
    if (other === id) continue;
    const at = ledger.indexOf("### " + other + " - ");
    if (at > a && at < b) b = at;
  }
  return ledger.slice(a, b);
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

// function banner -> [first body line, last body line], from the archived decompilation.
function functionSpans(text) {
  const consts = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    const m = /^\/\* ==== (FUN_[0-9a-f]{4}_[0-9a-f]{4}) @ /.exec(line);
    if (m) consts.push([m[1], index + 1]);
  });
  const spans = new Map();
  consts.forEach(([fn, start], i) => {
    const end = i + 1 < consts.length ? consts[i + 1][1] - 1 : lines.length;
    spans.set(fn, [start, end]);
  });
  return { spans, total: lines.length };
}

export async function run() {
  const ledger = readFileSync(LEDGER, "utf8");
  must(/\*\*\d+ hits -> \d+ rows\.\*\*/.test(ledger), "the ledger lost its generated header");

  // ---- 1. the six rows: a ruling and a cite each ------------------------------------------------
  const blocks = {};
  for (const id of Object.keys(STATUS)) {
    const cells = rowCells(ledger, id);
    must(cells, id + " is missing from the ledger table");
    const status = cells[cells.length - 1];
    const evidence = cells[3] || "";
    must(STATUS[id].test(status), id + " must read " + STATUS[id] + ", reads: " + status);
    // R-12 is carried unchanged from the sweep's generated row, so its evidence cell is that row's own
    // sentence; the five the card rules must name a function in the evidence cell itself.
    if (RULED.includes(id)) {
      must(/FUN_[0-9a-f]{4}_[0-9a-f]{4}/i.test(evidence),
        id + "'s evidence cell names no FUN_ function: " + evidence);
    }
    blocks[id] = block(ledger, id);
    must(blocks[id].length > 200, id + "'s ruling block is empty or truncated");
    const text = evidence + "\n" + blocks[id];
    must(/FUN_[0-9a-f]{4}_[0-9a-f]{4}\s*:\d+/.test(text),
      id + " carries no `FUN_ + line span` cite anywhere in its row");
    for (const pattern of CITE[id]) {
      must(pattern.test(text), id + " lost the cite " + pattern + ": " + text.slice(0, 220));
    }
  }
  // The DOSBox row must say exactly which experiment would close it.
  const r15 = blocks["R-15"];
  for (const [pattern, what] of [
    [/1918/, "the era"],
    [/Blue/, "the side"],
    [/speed 1/, "the speed"],
    [/bp 15f4:0664/, "the round-pass breakpoint"],
    [/bp 3711:031a/, "the monitor breakpoint"],
    [/20\/20/, "the expected count at the round pass"],
    [/10\/10/, "the expected count at the monitor"],
  ]) {
    must(pattern.test(r15), "R-15's experiment does not name " + what + " (" + pattern + ")");
  }

  // ---- 2. every cite must exist in the archive -----------------------------------------------
  let decompLines = 0;
  let citedSpans = 0;
  if (existsSync(DECOMP)) {
    const decomp = readFileSync(DECOMP, "utf8");
    const { spans, total } = functionSpans(decomp);
    decompLines = total;
    must(spans.size > 500, "the decompilation parsed as only " + spans.size + " functions");
    for (const id of Object.keys(STATUS)) {
      const text = blocks[id];
      for (const m of text.matchAll(FUN_CITE)) {
        const fn = "FUN_" + m[1] + "_" + m[2];
        const a = Number(m[3]);
        const b = m[4] ? Number(m[4]) : a;
        const span = spans.get(fn);
        must(span, id + " cites " + fn + ", which the decompilation does not define");
        must(a <= b, id + " cites " + fn + " backwards (: " + a + "-" + b + ")");
        must(b <= total, id + " cites " + fn + " :" + b + ", past the end of the file (" + total + " lines)");
        must(a >= span[0] && b <= span[1],
          id + " cites " + fn + " :" + a + "-" + b + ", outside that function's body ("
            + span[0] + "-" + span[1] + ")");
        citedSpans += 1;
      }
    }
    must(citedSpans >= 10, "only " + citedSpans + " cites were checkable - the ledger lost its spans");
  }

  // ---- 3. the out-of-bank hits, by name, in the ledger and in the tree -------------------------
  must(new RegExp("\\*\\*" + OUT_OF_BANK_WORD + "\\*\\*").test(ledger),
    "the ledger header no longer counts the " + OUT_OF_BANK.length + " out-of-bank hit(s)");
  for (const [file] of OUT_OF_BANK) {
    must(new RegExp("`" + file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":\\d+`").test(ledger),
      "the ledger header no longer names " + file + " among the out-of-bank hits");
  }
  const files = [];
  for (const dir of SCAN_DIRS) walk(path.join(ROOT, dir), files);
  const parked = OUT_OF_BANK.map(() => 0);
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
      if (RETIRED_LINE.test(line)) return; // the generator's own settled-label convention
      const slot = OUT_OF_BANK.findIndex(([prefix, about]) => rel === prefix && about.test(line));
      if (slot >= 0) {
        parked[slot] += 1;
        return;
      }
      const named = Object.entries(FAMILIES)
        .filter(([, pattern]) => pattern.test(line))
        .map(([id]) => id);
      if (named.length) {
        reopened.push(named.join(",") + " " + rel + ":" + (index + 1) + "  " + line.trim().slice(0, 90));
      }
    });
  }
  must(reopened.length === 0, "open hit(s) still name a ruled row:\n  " + reopened.join("\n  "));
  const missed = OUT_OF_BANK.filter((_, i) => parked[i] !== 1);
  must(missed.length === 0,
    "each documented out-of-bank hit must stand alone and be counted once; got "
      + OUT_OF_BANK.map(([f], i) => f + "=" + parked[i]).join(", ") + " (was one ruled away or duplicated?)");

  // ---- 4. the generated section ---------------------------------------------------------------
  must(/## The third bank, ruled \(PB-733\) - R-11\.\.R-16/.test(ledger),
    "the ledger lost its `## The third bank, ruled (PB-733) - R-11..R-16` section");
  for (const id of Object.keys(STATUS)) {
    must(ledger.includes("### " + id + " - "), "the ruled section is missing " + id);
  }

  const head = "pb733_ledger_rows ok: R-11/R-13/R-16 SETTLED (VERIFIED), R-14 SETTLED (label RETIRED),"
    + " R-15 OPEN with the 1918 Blue/speed-1 experiment and its breakpoints, R-12 carried at"
    + " SETTLED (label RETIRED)";
  const cites = decompLines
    ? ", " + citedSpans + " cites checked against " + decompLines
      + " decompiled lines and every one inside its own function"
    : " (decompilation not present: spans not checked)";
  console.log(head + cites + ", 0 open hits naming a ruled row across " + files.length
    + " files, and the " + OUT_OF_BANK.length + " out-of-bank hit(s) still counted by name ("
    + OUT_OF_BANK.map(([f]) => f).join(", ") + ").");
}
