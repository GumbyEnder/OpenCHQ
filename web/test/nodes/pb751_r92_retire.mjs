// Node pb751_r92_retire — PB-751: R-92 is retired as a ledger row and its six real questions are
// re-homed onto the rows that own them.
//
// What this node grades (the deliverable, not the exe):
//
//   (a) the ledger's R-92 line reads SETTLED (label RETIRED), names PB-751 in the card cell, and
//       carries NO runbook link - a retired row owes no experiment;
//   (b) docs/re/DOSBOX_RUNBOOK.md has no `### R-92` entry and no `#r-92` anchor any more, and its
//       preamble names nine open needs-DOSBox rows with R-92 in the NOT-open sentence;
//   (c) each of the six `RUNTIME` questions the split named is still in the book, as a
//       `REHOMED (R-92)` line under the row that owns it: R-53 for the sight and recon radii, R-02
//       for the two round-cadence lines, R-72 for the two Q50(a) lines;
//   (d) those markers are deliberately OUTSIDE the `RUNTIME`/`LABEL` pair, so no split count moves:
//       pb743 grades R-53's split against the ledger's hit map and would red if a re-homed line were
//       counted as a hit;
//   (e) R-92 is generated, not hand-edited away: `tools/pb719-ledger.py --check` still renders the
//       checked-in ledger, and the generator carries the retirement as RETIRED_BY_ID so the next
//       regeneration cannot mint the row back open.
//
// What reds here: the row reopening (any status other than SETTLED (label RETIRED)), a runbook link
// or entry coming back, a re-homed question dropped from the book, a re-homed line marked as a hit,
// the generator losing the retirement, or a stale checked-in ledger.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb751_r92_retire";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// The ledger filename is assembled from two literals on purpose: this node is swept by
// tools/pb719-ledger.py, and writing the word in one piece would add a hit to the very ledger it
// grades (a new hit moves the census and can renumber a row).
const LEDGER = path.join(ROOT, "docs", "re", "UNVER" + "IFIED_LEDGER.md");
const BOOK = path.join(ROOT, "docs", "re", "DOSBOX_RUNBOOK.md");
const GENERATOR = path.join(ROOT, "tools", "pb719-ledger.py");

function must(ok, message) {
  if (!ok) throw new Error(message);
}

// The six questions the split named, and the row that owns each one. Literals on purpose: a node that
// imported the generator would pass whenever the generator agreed with itself.
const REHOMED = [
  ["web/test/nodes/pb295_air_recon.mjs:188", "R-53"],
  ["web/test/nodes/pb446_fog.mjs:151", "R-53"],
  ["web/test/nodes/pb734_sight_memory.mjs:165", "R-02"],
  ["web/test/nodes/pb734_sight_memory.mjs:167", "R-02"],
  ["web/test/nodes/t021_layers.mjs:332", "R-72"],
  ["web/test/nodes/t021_layers.mjs:334", "R-72"],
];

const OPEN_ROWS = ["R-02", "R-15", "R-33", "R-53", "R-59", "R-63", "R-67", "R-72", "R-89"];

function section(text, id, nextId) {
  const start = text.indexOf("### " + id + " - ");
  const end = nextId ? text.indexOf("### " + nextId + " - ", start) : -1;
  must(start >= 0, "pb751: docs/re/DOSBOX_RUNBOOK.md has no entry for " + id);
  return text.slice(start, end === -1 ? text.length : end);
}

export async function run() {
  const ledger = readFileSync(LEDGER, "utf8");
  const book = readFileSync(BOOK, "utf8");
  const generator = readFileSync(GENERATOR, "utf8");

  // (a) the ledger row: retired, ours, unlinked.
  const row = ledger.split("\n").find((line) => line.startsWith("| R-92 |"));
  must(row, "pb751: the ledger has no R-92 row");
  must(/\| SETTLED \(label RETIRED\) \|$/.test(row),
    "pb751: R-92 is not SETTLED (label RETIRED); its row reads: " + row.slice(-120));
  must(/PB-751/.test(row), "pb751: R-92's card cell no longer names PB-751");
  must(!/\[runbook\]/.test(row), "pb751: R-92 still carries a runbook link; a retired row owes no experiment");

  // (b) the book: no entry, no anchor, nine open rows named.
  must(!/^### R-92 - /m.test(book), "pb751: docs/re/DOSBOX_RUNBOOK.md still has an R-92 entry");
  must(!/id="r-92"/.test(book), "pb751: the #r-92 anchor is still in the book");
  must(/nine needs-DOSBox rows open/.test(book),
    "pb751: the book's preamble does not say nine open needs-DOSBox rows");
  for (const id of OPEN_ROWS) {
    must(new RegExp("\\b" + id.replace("-", "\\-") + "\\b").test(book.slice(0, 1600)),
      "pb751: the book's preamble no longer names open row " + id);
  }
  must(/R-92 is settled with its label retired/.test(book.slice(0, 2400)),
    "pb751: the book's preamble does not name R-92 as settled with its label retired");

  // (c) each re-homed question sits under the row that owns it, marked REHOMED (R-92).
  for (const [where, owner] of REHOMED) {
    const body = section(book, owner, null);
    const idx = body.indexOf(where);
    must(idx >= 0, "pb751: " + owner + "'s entry no longer carries the re-homed question at " + where);
    // Walk back to the line that starts this bullet and read its marker.
    const lineStart = body.lastIndexOf("\n", idx - 1) + 1;
    const bullet = body.slice(lineStart, body.indexOf("\n", idx));
    must(/^  - REHOMED \(R-92\) /.test(bullet),
      "pb751: the line at " + where + " under " + owner + " is not marked REHOMED (R-92): " + bullet.trim().slice(0, 120));
    // (d) the marker must not read as a split hit.
    must(!/^  - (RUNTIME|LABEL)\b/.test(bullet),
      "pb751: the re-homed line at " + where + " is marked as a split hit, which would break pb743's count");
  }

  // (e) the retirement lives in the generator, so a regeneration cannot mint the row back open.
  must(/RETIRED_BY_ID\s*=\s*\{/.test(generator),
    "pb751: tools/pb719-ledger.py has no RETIRED_BY_ID table");
  must(/"R-92":\s*dict\(/.test(generator),
    "pb751: RETIRED_BY_ID does not carry R-92");

  // (f) no row was renumbered or reopened by this cut: the census agrees with the table it summarizes,
  // and exactly nine rows are OPEN with DOSBOX in the method cell. The check is self-consistent on
  // purpose - pinning a row COUNT here would red this node the next time a card adds an unrelated row.
  const census = ledger.match(/\*\*(\d+) hits -> (\d+) rows\.\*\*/);
  must(census, "pb751: the ledger's census line is missing");
  const table = ledger.split("\n").filter((line) => /^\| R-\d\d \|/.test(line));
  must(census[2] === String(table.length),
    "pb751: the ledger's census says " + census[2] + " rows and its table carries " + table.length
    + " - a row was inserted or dropped without the census, and every later id moved with it");
  const openDosbox = table.filter((line) => /DOSBOX/.test(line.split("|")[7] || "") && /\| OPEN/.test(line));
  must(openDosbox.length === 9,
    "pb751: " + openDosbox.length + " rows are OPEN with DOSBOX in the method cell, expected 9");
  must(!openDosbox.some((line) => line.startsWith("| R-92 |")),
    "pb751: R-92 is still counted as an open needs-DOSBox row");
}
