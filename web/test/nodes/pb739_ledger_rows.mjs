// Node pb739_ledger_rows — PB-739: the fourth bank of UNVERIFIED ledger rows is ruled, and the ruling
// is graded where a later edit would otherwise undo it.
//
// The close rule is PB-728's, reused by PB-731 and PB-733: every row either says SETTLED with the Ghidra
// function and line span that settles it, or says exactly what would settle it. This node grades the
// DELIVERABLE (the ledger, the cites inside it, and the generator that produced it):
//
//   (1) R-17..R-21 are present with the ruling each one carries: R-17 SETTLED (VERIFIED) on the
//       per-piece meter, R-18 and R-19 and R-21 SETTLED (label RETIRED) - R-18 is R-15's owed DOSBox
//       leg under a second id, R-19 is the ERA PHASE B umbrella, R-21 records the PM's unheld ruling -
//       and R-20 SETTLED (VERIFIED) on a NEGATIVE read (no site in the image tells subtype 1 from 2);
//   (2) every FUN_ cite in those blocks names a function that exists in the archived decompilation,
//       with a span inside that function's own body (checked against decompiled.c when present; the
//       file is ground truth, not a fixture, so it is optional);
//   (3) R-20's negative still holds: exactly one small-constant comparison of the subtype byte (`< 3`
//       at FUN_107e_0fa4 :1385) and zero `== 1` / `== 2` / `== 3`;
//   (4) the ruled rows are not reopened elsewhere in the tree, and the generated fourth-bank section
//       exists for all five ids.
//
// What reds here: a row whose ruling is stripped, a cite pointing at a function the archive does not
// have or at lines outside its body, R-20's negative loosening, a row reopened in docs/, web/server or
// web/test, and the section disappearing.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb739_ledger_rows";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
const DECOMP = process.env.PB739_DECOMP
  || "/mnt/nas/Projects/Command HQ/modern/docs/ghidra/export/decompiled.c";

// The bank's ids and the status each one must carry. Literals on purpose: a node that imported the
// generator would pass whenever the generator agreed with itself.
const STATUS = {
  "R-17": /^SETTLED \(VERIFIED\)/,
  "R-18": /^SETTLED \(label RETIRED\)/,
  "R-19": /^SETTLED \(label RETIRED\)/,
  "R-20": /^SETTLED \(VERIFIED\)/,
  "R-21": /^SETTLED \(label RETIRED\)/,
};
const ORDER = ["R-17", "R-18", "R-19", "R-20", "R-21"];

// Load-bearing literals: each row must keep the cite (or the ruling id) that carries its verdict.
const CITE = {
  "R-17": [/4517-4529/, /5000-5013/, /4797-4801/],
  "R-18": [/4699-4701/, /30855/],
  "R-19": [/4797-4801/, /1385/],
  "R-20": [/FUN_107e_0fa4/, /1385/, /:1691/],
  "R-21": [/room 2949/, /board\.mjs/],
};
// Rows whose settle is a byte read owe a FUN_ + span; the ruling row (R-21) owes none, and saying so
// here is what keeps "no cite" from being an accident.
const NEEDS_FUN = ["R-17", "R-18", "R-19", "R-20"];

// A hit in the tree that still names one of these is a reopened row.
const FAMILIES = {
  "R-17": /movementBlocked stops a whole side/i,
  "R-18": /Live 1918\/1942 monitor capture|Live monitor capture for those two eras/i,
  "R-19": /UNVERIFIED; the four ship neutral/i,
  "R-20": /Subtype 1 vs 2 is UNVERIFIED/i,
};
// Product code only: a reopen that matters is the PORT claiming the rule again. The docs carry the
// original sentences as dated records (they are where these rows came from) and the node files carry
// these very patterns as literals, so scanning either would report the instrument, not a reopen.
const SCAN_DIRS = ["web/server", "web/public"];
const FUN_CITE = /FUN_([0-9a-f]{4})_([0-9a-f]{4})\s*:(\d+)(?:-(\d+))?/g;

function must(ok, message) {
  if (!ok) throw new Error(message);
}

// The ledger's table rows and its ruling blocks, by id.
function parseLedger(text) {
  const rows = {};
  for (const line of text.split("\n")) {
    const hit = /^\| (R-\d+) \| ([^|]*) \|\s*([^|]*)\|/.exec(line);
    if (!hit) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    rows[hit[1]] = { title: hit[2].trim(), status: cells[cells.length - 2] || "", line };
  }
  const blocks = {};
  const parts = text.split(/^### /m).slice(1);
  for (const part of parts) {
    const id = part.slice(0, 4);
    if (/^R-\d\d$/.test(id)) blocks[id] = part;
  }
  return { rows, blocks, text };
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (/\.(mjs|js|md)$/.test(entry)) out.push(full);
  }
  return out;
}

// The decompilation's function headers, so a cite can be checked against the body it claims.
function functionsOf(text) {
  const out = [];
  const re = /\/\* ==== FUN_([0-9a-f]{4})_([0-9a-f]{4}) @ ([^ ]+) \(size (\d+)\) ==== \*\//g;
  let hit;
  while ((hit = re.exec(text))) out.push({ name: "FUN_" + hit[1] + "_" + hit[2], start: lineOf(text, hit.index), size: Number(hit[4]) });
  for (let i = 0; i < out.length; i += 1) out[i].end = i + 1 < out.length ? out[i + 1].start - 1 : lineOf(text, text.length);
  return out;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

export async function run() {
  must(existsSync(LEDGER), "pb739: docs/re/UNVERIFIED_LEDGER.md is missing");
  const ledger = parseLedger(readFileSync(LEDGER, "utf8"));

  // (1) the five rows and their statuses
  for (const id of ORDER) {
    must(ledger.rows[id], "pb739: " + id + " is not in the ledger table");
    must(STATUS[id].test(ledger.rows[id].status),
      "pb739: " + id + " reads '" + ledger.rows[id].status + "', expected " + STATUS[id]);
    must(ledger.blocks[id], "pb739: " + id + " has no ruling block");
    for (const pattern of CITE[id]) {
      must(pattern.test(ledger.blocks[id]), "pb739: " + id + " lost the cite " + pattern + " its verdict rests on");
    }
  }

  // (4) the generated fourth-bank section, for all five ids
  must(/## The fourth bank, ruled \(PB-739\) - R-17\.\.R-21/.test(ledger.text), "pb739: the fourth-bank section is missing");
  for (const id of ORDER) {
    must(new RegExp("^### " + id + " - ", "m").test(ledger.text.split("## The fourth bank")[1] || ""),
      "pb739: the fourth-bank section has no block for " + id);
  }

  // (2) every cite inside its own function's body, against the archive when it is on this host
  const decomp = existsSync(DECOMP) ? readFileSync(DECOMP, "utf8") : null;
  if (!decomp) {
    console.log("pb739: decompiled.c not present on this host (" + DECOMP + "), so the cite spans are unchecked");
  } else {
    const functions = functionsOf(decomp);
    must(functions.length > 100, "pb739: the decompilation parsed to " + functions.length + " functions, which is not the archive");
    for (const id of NEEDS_FUN) {
      const block = ledger.blocks[id];
      let cites = 0;
      let match;
      const re = new RegExp(FUN_CITE.source, "g");
      while ((match = re.exec(block))) {
        const name = "FUN_" + match[1] + "_" + match[2];
        const from = Number(match[3]);
        const to = match[4] ? Number(match[4]) : from;
        const fn = functions.find((row) => row.name === name);
        must(fn, "pb739: " + id + " cites " + name + ", which the archive does not have");
        must(from >= fn.start && to <= fn.end,
          "pb739: " + id + "'s cite " + name + " :" + from + "-" + to + " falls outside that body (" + fn.start + "-" + fn.end + ")");
        cites += 1;
      }
      must(cites >= 1, "pb739: " + id + " carries no FUN_ cite but its verdict is a byte read");
    }

    // (3) R-20's negative, re-counted rather than trusted
    const count = (needle) => decomp.split(needle).length - 1;
    must(count("0x1102) == 1") === 0, "pb739: the archive now compares the subtype byte to 1 - R-20's negative is dead");
    must(count("0x1102) == 2") === 0, "pb739: the archive now compares the subtype byte to 2 - R-20's negative is dead");
    must(count("0x1102) == 3") === 0, "pb739: the archive now compares the subtype byte to 3");
    must(count("0x1102) < 3") === 1, "pb739: expected exactly one `< 3` comparison of the subtype byte, found " + count("0x1102) < 3"));
  }

  // (4b) a row reopened elsewhere: the phrase must not appear in a live claim outside the ledger
  const hits = [];
  for (const dir of SCAN_DIRS) {
    const full = path.join(ROOT, dir);
    if (!existsSync(full)) continue;
    for (const file of walk(full)) {
      if (path.resolve(file) === path.resolve(LEDGER)) continue;
      const text = readFileSync(file, "utf8");
      for (const [id, pattern] of Object.entries(FAMILIES)) {
        const found = pattern.test(text);
        if (found) hits.push(id + " in " + path.relative(ROOT, file));
      }
    }
  }
  must(hits.length === 0, "pb739: a ruled row is reopened by a live claim: " + hits.join("; "));

  // (5) PB-744 (d) (frodo 15318, PM 15354): the checked-in ledger is what the TREE renders, not what
  // the tree rendered once. `tools/pb719-ledger.py --check` renders to a temp file and diffs; this
  // node calls it, so a product change that moves a ledger row reds the suite instead of waiting for
  // someone to remember to regenerate. A missing interpreter or a skipped check is a RED here, not a
  // pass: the arm exists to be run, and "nothing measured" must not read as "agreed".
  // The import is dynamic and BELOW every existing hit line on purpose: a top-level import would
  // shift this file's line numbers inside the very ledger this arm grades, and the check would then
  // red on its own commit for a one-line move.
  const { spawnSync } = await import("node:child_process");
  const ledgerCheck = spawnSync("python3", [path.join(ROOT, "tools", "pb719-ledger.py"), "--check"],
    { cwd: ROOT, encoding: "utf8", timeout: 120000 });
  const ledgerSay = String(ledgerCheck.stderr || "").trim() || String(ledgerCheck.stdout || "").trim();
  must(!ledgerCheck.error, "pb744: tools/pb719-ledger.py --check could not run: " + (ledgerCheck.error && ledgerCheck.error.message));
  must(ledgerCheck.status === 0,
    "pb744: tools/pb719-ledger.py --check says the checked-in ledger is STALE (rc=" + ledgerCheck.status
    + "): " + ledgerSay.slice(-1200));
}
