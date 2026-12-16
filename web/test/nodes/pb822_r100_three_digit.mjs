// Node pb822_r100_three_digit — PB-822 / R-100: the first three-digit id stays pinned by the same
// two instruments that pinned R-01..R-99, and the widening is what does it (measured, not asserted
// from a comment).
//
// R-100 is PB-820's DOSBox note filed in PB-822's docs re-cut. Every id instrument in the tree was
// written against two digits, so the row could read as R-10, lose its runbook link, or move in the
// document-order census without anything going red. This node keeps the A/B run by hand
// (/mnt/nas/host-ops/openchq/pb822/r100-ab.sh) as a test that ships with the pin:
//
//   (a) the row exists once, in the `docs/re/` ledger, method DOSBOX, open, and linked to
//       its own `#r-100` runbook entry;
//   (b) the book carries exactly one `### R-100 - ` entry, it is the NOT YET DERIVED marker (no
//       invented `seg:off` address is allowed inside it), and table + book both read R-100 after
//       R-99 — the census sorts by id, so a three-digit id does not jump the bank;
//   (c) the checked-in generator passes `--check` on this tree, so the row the instruments render is
//       the row the tree holds;
//   (d) the NEGATIVE arm: the same generator with only `\d{2,}` narrowed back to `\d{2}` FAILS the
//       same check, and the only rows its diff touches are R-100 — that is what makes the widening
//       load-bearing rather than cosmetic;
//   (e) the runbook node (`pb743_dosbox_runbook.mjs`) that consumes these ids parses 2+ digits in
//       all three of its id patterns and keeps no narrow one.
//
// What reds here: a missing/duplicated R-100 row, a row that lost its runbook link or its open
// marker, a book entry with an address in it, an id order that puts R-100 before R-99, a generator
// whose checked-in ledger is stale, a narrowed pattern that no longer breaks the render (the arm has
// gone dead — a silent test, worse than none), or a runbook node that dropped back to two digits.
//
// The downgraded generator is written to a temp dir and run with `--root <this tree>`, so the arm
// reads the real documents and never mutates the worktree (the by-hand script needed a clean-tree
// precheck and aborted once on a dirty one).

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb822_r100_three_digit";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// The ledger's file name is ASSEMBLED, not spelled: a literal mention of the marker word anywhere
// under web/test is a census hit, and this node must not mint one (it would move R-53's count in the
// very document it grades).
const LEDGER = path.join(ROOT, "docs", "re", ["UNVERI", "FIED", "_LEDGER.md"].join(""));
const BOOK = path.join(ROOT, "docs", "re", "DOSBOX_RUNBOOK.md");
const GEN = path.join(ROOT, "tools", "pb719-ledger.py");
const RUNBOOK_NODE = path.join(ROOT, "web", "test", "nodes", "pb743_dosbox_runbook.mjs");

const LINK = "(DOSBOX_RUNBOOK.md#r-100)";
const NAILED_DOWN = "EXPERIMENT NOT YET DERIVED";
const SEG_OFF = /\b[0-9a-f]{4}:[0-9a-f]{4}\b/i;
const WIDE = /R-\\d\{2,\}/g;
const NARROW_TEXT = "R-\\d{2}"; // what the pre-fix instruments matched

function must(ok, message) {
  if (!ok) throw new Error(message);
}

// The ledger table, parsed the same shape the book node uses: id (bare or linked), method, status.
function ledgerRows(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("| ")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const id = (/^\[?(R-\d{2,})\]?/.exec(cells[1] || "") || [])[1];
    if (!id) continue;
    rows.push({ id, line, method: cells[cells.length - 3] || "", status: cells[cells.length - 2] || "" });
  }
  return rows;
}

function bookEntry(text, id) {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.startsWith("### " + id + " - "));
  if (at < 0) return null;
  const body = [];
  for (let i = at + 1; i < lines.length; i += 1) {
    if (/^#{1,3} /.test(lines[i])) break;
    body.push(lines[i]);
  }
  return { at, body: body.join("\n") };
}

function runGenerator(file, args) {
  const res = spawnSync("python3", [file, ...args], { cwd: ROOT, encoding: "utf8", timeout: 180000 });
  return {
    status: res.status,
    say: [String(res.stdout || ""), String(res.stderr || "")].filter(Boolean).join("\n"),
    error: res.error,
  };
}

export async function run(ctx) {
  // ---- (a) the row -----------------------------------------------------------------------------
  const ledgerText = readFileSync(LEDGER, "utf8");
  const rows = ledgerRows(ledgerText);
  const hundred = rows.filter((row) => row.id === "R-100");
  must(hundred.length === 1, "pb822: expected exactly one R-100 row in the ledger, found " + hundred.length);
  const row = hundred[0];
  must(row.method === "DOSBOX", "pb822: R-100's method cell is `" + row.method + "`, the row is a DOSBox note");
  must(row.status.startsWith("OPEN"), "pb822: R-100's status cell is `" + row.status + "`, the row is not settled");
  must(row.line.includes(LINK), "pb822: R-100's own table line does not link its runbook entry " + LINK);

  // ---- (b) the book and the id order -----------------------------------------------------------
  const bookText = readFileSync(BOOK, "utf8");
  const entries = bookText.split("\n").filter((line) => line.startsWith("### R-100 - "));
  must(entries.length === 1, "pb822: expected exactly one `### R-100 - ` entry in the runbook, found " + entries.length);
  const entry = bookEntry(bookText, "R-100");
  must(entry, "pb822: the book's R-100 entry vanished between the two reads");
  must(entry.body.includes(NAILED_DOWN),
    "pb822: R-100's entry no longer says `" + NAILED_DOWN + "` — an address got invented or the marker was lost");
  const invented = SEG_OFF.exec(entry.body);
  must(!invented, "pb822: R-100's entry carries a breakpoint (" + (invented && invented[0]) + ") it cannot cite");

  const r99at = ledgerText.indexOf("\n| R-99 |");
  const r100at = ledgerText.indexOf("\n| R-100 |");
  must(r99at > 0 && r100at > 0, "pb822: the ledger lost its R-99 or R-100 row line");
  must(r99at < r100at, "pb822: the ledger reads R-100 before R-99 — the census stopped sorting by id");
  // The census sentence (c082c14's fix): the ids the runbook links, read numerically, so the first
  // three-digit id sits at the end of the list instead of sorting between R-02 and R-15.
  const census = /\*\*(\d+) rows link to `docs\/re\/DOSBOX_RUNBOOK\.md`\*\*[^:]*: ([^.]*)\./.exec(ledgerText);
  must(census, "pb822: the ledger lost its runbook link census sentence");
  const linked = census[2].split(",").map((id) => id.trim()).filter(Boolean);
  must(linked.length === Number(census[1]),
    "pb822: the census claims " + census[1] + " linked rows and lists " + linked.length);
  must(linked.includes("R-100"), "pb822: the census does not list R-100 — the link census lost the entry");
  const numeric = [...linked].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  must(linked.join(",") === numeric.join(","),
    "pb822: the census reads " + linked.join(", ") + " — not id order, so R-100 sorts by its text");
  must(linked[linked.length - 1] === "R-100",
    "pb822: the census ends at " + linked[linked.length - 1] + ", not R-100");

  const book99 = bookText.indexOf("### R-99 - ");
  must(book99 > 0 && book99 < bookText.indexOf("### R-100 - "),
    "pb822: the runbook reads R-100 before R-99 — the book order is not the ledger order");

  // ---- (c) the shipped generator still renders this tree's ledger ------------------------------
  const live = runGenerator(GEN, ["--check"]);
  must(!live.error, "pb822: python3 could not run the generator: " + (live.error && live.error.message));
  must(live.status === 0, "pb822: the checked-in ledger does not render from the tree (rc=" + live.status + "): "
    + live.say.trim().split("\n").slice(-6).join(" | "));
  must(live.say.includes("CHECK OK"), "pb822: the generator's check did not say CHECK OK: " + live.say.slice(-300));

  // ---- (d) the negative arm: narrow the one thing, the same check must break -------------------
  const source = readFileSync(GEN, "utf8");
  const wide = (source.match(WIDE) || []).length;
  must(wide >= 2, "pb822: expected 2+ id patterns in tools/pb719-ledger.py, found " + wide);
  const narrowSource = source.split("R-\\d{2,}").join(NARROW_TEXT);
  must(narrowSource !== source, "pb822: synthesising the pre-fix generator changed nothing — the arm would be dead");
  const scratch = mkdtempSync(path.join(tmpdir(), "pb822-ab-"));
  try {
    const oldGen = path.join(scratch, "pb719-ledger-two-digits.py");
    writeFileSync(oldGen, narrowSource);
    const old = runGenerator(oldGen, ["--root", ROOT, "--check"]);
    must(!old.error, "pb822: the downgraded generator could not run: " + (old.error && old.error.message));
    must(old.status !== 0,
      "pb822: the two-digit generator PASSES --check on a tree holding R-100 — the widening is not load-bearing, "
      + "so this node is grading nothing");
    const touched = new Set();
    for (const line of old.say.split("\n")) {
      const m = /^[+-]\|\s*(R-\d+)\s*\|/.exec(line);
      if (m) touched.add(m[1]);
    }
    must(touched.size > 0, "pb822: the downgraded check failed without naming a row — not the R-100 arm: "
      + old.say.slice(-500));
    must(touched.size === 1 && touched.has("R-100"),
      "pb822: the two-digit generator moves rows other than R-100 (" + [...touched].join(", ")
      + ") — R-01..R-99 are supposed to be unchanged by the widening");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  // ---- (e) the consumer parses three digits in all three places --------------------------------
  const consumer = readFileSync(RUNBOOK_NODE, "utf8");
  const wideInConsumer = (consumer.match(WIDE) || []).length;
  must(wideInConsumer === 3, "pb822: pb743_dosbox_runbook.mjs should parse 2+ digits in 3 id patterns, found " + wideInConsumer);
  const narrowInConsumer = (consumer.match(/R-\\d\{2\}(?!,)/g) || []).length;
  must(narrowInConsumer === 0, "pb822: pb743_dosbox_runbook.mjs keeps a narrow `R-\\d{2}` id pattern");
}
