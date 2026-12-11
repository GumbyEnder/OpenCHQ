// Node pb743_dosbox_runbook — PB-743a: EVERY open needs-DOSBox ledger row has one runbook entry,
// linked from its own ledger row, and the entry either carries a runnable experiment or says
// exactly what is missing.
//
// What this node grades (the deliverable, not the exe):
//
//   (a) the OPEN set is read from the ledger's STATUS cell with `DOSBOX` in the METHOD cell — never
//       from the method column alone and never from the census, because two rows keep `DOSBOX` in
//       their method cell while their status is SETTLED (one verified, one retired) and several
//       settled rows still carry a leftover open hit;
//   (b) every open row has exactly one entry in docs/re/DOSBOX_RUNBOOK.md, and the entries are in
//       ledger order;
//   (c) every open row's own table line links to its entry (`[runbook](DOSBOX_RUNBOOK.md#r-02)`), and
//       no row that is not open carries such a link;
//   (d) an entry marked COMPLETE gives era/side/speed, the setup, a `seg:off` breakpoint, what to
//       read, and the expected reading for each candidate answer (at least two `if` arms); an entry
//       marked EXPERIMENT NOT YET DERIVED gives what is missing — the marker is ACCEPTED, not
//       failed;
//   (e) every `seg:off` in a COMPLETE entry is a cite that already exists in the tree (the ledger,
//       a module header, the generator), so no breakpoint can be invented in the book;
//   (f) the ledger's generator still keeps the runbook out of its own hit scan and still emits the
//       link cell, so a regeneration cannot silently mint a second copy of each row or drop the
//       links.
//
// What reds here: an open row with no entry, an entry for a row the ledger does not mark open, a
// missing or stale link, a COMPLETE entry that lost one of its fields or one of its candidate arms,
// a breakpoint no cite backs, and a generator that stopped skipping the book.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb743_dosbox_runbook";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const LEDGER = path.join(ROOT, "docs", "re", "UNVERIFIED_LEDGER.md");
const BOOK = path.join(ROOT, "docs", "re", "DOSBOX_RUNBOOK.md");
const GENERATOR = path.join(ROOT, "tools", "pb719-ledger.py");
const LINK = "(DOSBOX_RUNBOOK.md#";

const COMPLETE = "COMPLETE";
const DERIVE = "EXPERIMENT NOT YET DERIVED";
const SEG_OFF = /\b[0-9a-f]{4}:[0-9a-f]{4}\b/gi;

function must(ok, message) {
  if (!ok) throw new Error(message);
}

// ---- the ledger's table: id (possibly linked), method, status -------------------------------
function ledgerRows(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("| ")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const idCell = cells[1] || "";
    const id = (/^\[?(R-\d\d)\]?/.exec(idCell) || [])[1];
    if (!id) continue;
    // 8 columns plus the two split edges: status is the second from the end, method the third.
    // The runbook link rides inside the status cell, so the id cell stays bare for the banks that
    // parse this table with `| R-xx |`.
    rows.push({ id, line, linked: line.includes(LINK), method: cells[cells.length - 3] || "", status: cells[cells.length - 2] || "" });
  }
  return rows;
}

// ---- the book: one block per `### R-xx - title`, fields as `- **name**: value` ---------------
function bookEntries(text) {
  const entries = [];
  let cur = null;
  for (const line of text.split("\n")) {
    const head = /^### (R-\d\d) - (.+)$/.exec(line);
    if (head) {
      cur = { id: head[1], title: head[2].trim(), fields: {}, current: null };
      entries.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^#{1,3} /.test(line)) { cur.current = null; continue; }
    const field = /^- \*\*([^*]+)\*\*:(.*)$/.exec(line);
    if (field) {
      cur.current = field[1].trim().toLowerCase();
      cur.fields[cur.current] = field[2].trim();
      continue;
    }
    if (cur.current) {
      cur.fields[cur.current] += "\n" + line;
      continue;
    }
    cur.current = null;
  }
  for (const entry of entries) {
    for (const key of Object.keys(entry.fields)) entry.fields[key] = entry.fields[key].trim();
  }
  return entries;
}

// ---- the cite corpus: the places a `seg:off` can be CLAIMED - docs, product code, the generator.
// Deliberately NOT web/test: a test that names an address (a mutant's own anchor, a node's literal)
// is the instrument, and letting it count as a source would make every invented breakpoint "backed".
function citeCorpus(dir, out = [], claimSites = false) {
  if (claimSites) {
    for (const rel of ["docs", path.join("web", "server"), "tools"]) {
      const base = path.join(dir, rel);
      if (existsSync(base)) citeCorpus(base, out);
    }
    return out;
  }
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) { citeCorpus(full, out); continue; }
    if (!/\.(md|mjs|js|py|json|txt)$/.test(entry)) continue;
    if (path.resolve(full) === path.resolve(BOOK)) continue;
    if (path.resolve(full) === path.resolve(fileURLToPath(import.meta.url))) continue;
    out.push(full);
  }
  return out;
}

function citesOf(files) {
  const seen = new Set();
  for (const file of files) {
    const text = readFileSync(file, "utf8").toLowerCase();
    for (const hit of text.match(SEG_OFF) || []) seen.add(hit.toLowerCase());
  }
  return seen;
}

export async function run() {
  must(existsSync(LEDGER), "pb743: docs/re/UNVERIFIED_LEDGER.md is missing");
  must(existsSync(BOOK), "pb743: docs/re/DOSBOX_RUNBOOK.md is missing");

  const rows = ledgerRows(readFileSync(LEDGER, "utf8"));
  const open = rows.filter((row) => /^OPEN/.test(row.status) && /DOSBOX/i.test(row.method));
  must(open.length > 0, "pb743: the ledger marks no row open with a DOSBOX method - the predicate or the table changed");

  const entries = bookEntries(readFileSync(BOOK, "utf8"));
  const byId = new Map();
  for (const entry of entries) {
    must(!byId.has(entry.id), "pb743: " + entry.id + " has more than one runbook entry");
    byId.set(entry.id, entry);
  }

  // (a)/(b) one entry per open row, in ledger order, and none for a row that is not open
  const openIds = open.map((row) => row.id);
  for (const entry of entries) {
    must(openIds.includes(entry.id),
      "pb743: the runbook has an entry for " + entry.id + ", which the ledger does not mark open with a DOSBOX method (" +
      openIds.join(", ") + ")");
  }
  for (const id of openIds) {
    must(byId.has(id), "pb743: " + id + " is open and needs DOSBox but has no runbook entry");
  }
  must(entries.map((entry) => entry.id).join(",") === openIds.join(","),
    "pb743: the runbook's entries are not in ledger order: book " + entries.map((entry) => entry.id).join(",") +
    " vs ledger " + openIds.join(","));

  // (c) every open row links to its entry, and no other row carries a runbook link
  for (const row of rows) {
    const wants = openIds.includes(row.id);
    must(!wants || row.linked, "pb743: " + row.id + " is open but its ledger row carries no runbook link");
    must(wants || !row.linked, "pb743: " + row.id + " carries a runbook link but the ledger does not mark it open");
    if (wants) {
      must(row.line.includes(LINK + row.id.toLowerCase() + ")"),
        "pb743: " + row.id + "'s ledger link does not point at the #" + row.id.toLowerCase() + " anchor");
    }
  }

  // (d) complete entries carry every field; the marker is accepted
  const cited = citesOf(citeCorpus(ROOT, undefined, true));
  let complete = 0;
  let derived = 0;
  for (const entry of entries) {
    const status = String(entry.fields.status || "").toUpperCase();
    const where = "pb743: " + entry.id;
    if (status === DERIVE) {
      derived += 1;
      must(/[a-z]/i.test(String(entry.fields["what is missing"] || "")),
        where + " is marked " + DERIVE + " but names nothing missing");
      continue;
    }
    must(status === COMPLETE, where + " has no status: expected " + COMPLETE + " or " + DERIVE);
    complete += 1;
    for (const field of ["era/side/speed", "setup", "breakpoint", "read", "expected"]) {
      must(/[a-z0-9]/i.test(String(entry.fields[field] || "")), where + " is COMPLETE but has no " + field);
    }
    const segs = String(entry.fields.breakpoint).match(SEG_OFF) || [];
    must(segs.length > 0, where + " is COMPLETE but its breakpoint carries no seg:off");
    for (const seg of segs) {
      must(cited.has(seg.toLowerCase()),
        where + " breaks at " + seg + ", but no cite in the tree (docs/, web/server, tools/) backs that address");
    }
    const arms = String(entry.fields.expected).split("\n").filter((line) => /^\s*-\s+if\b/i.test(line));
    must(arms.length >= 2,
      where + " is COMPLETE but gives " + arms.length + " candidate answer(s); a run must settle the row, so at least two are needed");
  }

  // (f) the generator still skips the book and still emits the link cell
  must(existsSync(GENERATOR), "pb743: tools/pb719-ledger.py is missing");
  const generator = readFileSync(GENERATOR, "utf8");
  must(/RUNBOOK\s*=\s*"docs\/re\/DOSBOX_RUNBOOK\.md"/.test(generator),
    "pb743: the ledger generator no longer names the runbook, so the link cell has no source");
  must(/SKIP\s*=\s*\{[^}]*RUNBOOK/.test(generator),
    "pb743: the ledger generator no longer skips the runbook, so its rows would mint a second copy of themselves");
  must(/DOSBOX_RUNBOOK\.md#/.test(generator),
    "pb743: the ledger generator no longer emits the runbook link cell");

  console.log("pb743: " + entries.length + " entries, " + complete + " " + COMPLETE + ", " + derived + " " + DERIVE +
    "; open rows " + openIds.join(", "));
  console.log("pb743: every open needs-DOSBox row has one entry, linked from its own ledger row, in ledger order");
}
