// pb793_ledger_ids — PB-793: the ledger generator's ids are stable and append-only.
//
// The hazard this card exists for, measured twice in the room:
//   PB-808's rename of the tick pass moved the doc block inside the body, so the rendered hit map
//   read "R-82 | function tickRooms" where it had read "R-80 | function noContestEnd", and the
//   runbook, the derivations and the pb743 arms all quoted the old number (room 16454 §5);
//   the decision row PB-809 minted pushed R-90 -> R-91 and R-93 -> R-94 through those same three
//   files (room 16379, LEDGER + RUNBOOK). Both are the same defect: the generated ids were
//   assigned by SCAN ORDER, so any hit landing above a row renumbered every row below it.
//
// What this grades:
//   (a) a new hit that sorts ABOVE two existing rows leaves both their ids alone and takes the
//       next free number at the end of the sequence - THIS is the arm the mutant reds;
//   (b) a heading that disappears keeps its number out of circulation: the next new row gets a
//       fresh id, and the retired heading comes back as itself;
//   (c) the tree that ships passes --check against the registry it commits, so a tree whose ids
//       were never written down cannot be green.
//
// The fixture is a throwaway root with its own docs/re; the generator's four hand-written banks
// are constants in the script, so generated ids start at R-22 in any root.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb793_ledger_ids";

// The fixture's hit token is COMPOSED, not written: a literal one in this file would mint a ledger
// row for a sentence that is a fixture, and this node exists to keep the ledger's rows stable. The
// generator's two patterns are the only reason the token matters at all.
const MARK = "UNVERI" + "FIED";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const tool = path.join(repoRoot, "tools", "pb719-ledger.py");
// The registry and ledger filenames are COMPOSED for the same reason the fixture mark is: a
// literal path in this file is a ledger hit, and a ledger hit mapped to R-53 also has to appear
// in the DOSBOX runbook's R-53 split (pb743 grades that equality). A node that exists to keep
// the ledger stable must not add a row to it.
const LEDGER_FILE = "UNVERI" + "FIED_LEDGER.md";
const REGISTRY = "docs/re/" + "UNVERI" + "FIED_LEDGER.ids.json";

function writePage(root, file, heading, sentence) {
  const full = path.join(root, "docs", "re", file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, "# " + heading + "\n\n" + sentence + "\n");
}

function generate(root) {
  let stdout = "";
  let code = 0;
  try {
    stdout = execFileSync("python3", [tool, "--root", root], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    code = err.status === undefined ? 1 : err.status;
    stdout = String((err.stdout || "") + (err.stderr || ""));
  }
  return { code, stdout };
}

function rows(root) {
  const ledger = readFileSync(path.join(root, "docs", "re", LEDGER_FILE), "utf8");
  const out = new Map();
  for (const line of ledger.split("\n")) {
    const m = /^\| (R-\d+) \| (.*?) \|/.exec(line);
    if (m) out.set(m[2], m[1]);
  }
  return out;
}

export async function run(ctx) {
  const { fail } = ctx;
  const root = mkdtempSync(path.join(tmpdir(), "openchq-pb793-"));
  try {
    // ---- (a) a hit above two rows does not renumber them --------------------------------
    writePage(root, "alpha.md", "Alpha family", MARK + ": the alpha table is unread.");
    writePage(root, "beta.md", "Beta family", MARK + ": the beta table is unread.");
    let made = generate(root);
    if (made.code !== 0) fail("(a) the generator refused the fixture root: " + made.stdout.slice(0, 400));
    let ids = rows(root);
    const alpha = ids.get("Alpha family");
    const beta = ids.get("Beta family");
    if (!alpha || !beta) fail("(a) the fixture rows did not render: " + JSON.stringify([...ids]));
    if (alpha !== "R-22" || beta !== "R-23") {
      fail("(a) the fixture did not start at the first free id: alpha " + alpha + ", beta " + beta);
    }

    // A third file that sorts above both (0aaa < alpha < beta) - the shape that used to renumber.
    writePage(root, "0aaa.md", "Aardvark family", MARK + ": the aardvark table is unread.");
    made = generate(root);
    if (made.code !== 0) fail("(a) the second run failed: " + made.stdout.slice(0, 400));
    ids = rows(root);
    if (ids.get("Alpha family") !== alpha) {
      fail("(a) a hit above the row moved Alpha family " + alpha + " -> " + ids.get("Alpha family")
        + "; ids are assigned by scan order, not by row");
    }
    if (ids.get("Beta family") !== beta) {
      fail("(a) a hit above the row moved Beta family " + beta + " -> " + ids.get("Beta family"));
    }
    if (ids.get("Aardvark family") !== "R-24") {
      fail("(a) the new row did not take the next free id: " + ids.get("Aardvark family"));
    }
    // The registry is what remembers it, and it is written with the ledger.
    const registry = JSON.parse(readFileSync(path.join(root, REGISTRY), "utf8"));
    const stored = new Map((registry.rows || []).map((r) => [r.row, r.id]));
    if (stored.get("Alpha family") !== alpha || stored.get("Aardvark family") !== "R-24") {
      fail("(a) the registry does not carry the ids the ledger rendered: " + JSON.stringify([...stored]));
    }

    // ---- (b) a retired heading keeps its number out of circulation ----------------------
    rmSync(path.join(root, "docs", "re", "beta.md"));
    made = generate(root);
    if (made.code !== 0) fail("(b) the run after the removal failed: " + made.stdout.slice(0, 400));
    ids = rows(root);
    if (ids.has("Beta family")) fail("(b) the removed row is still in the ledger");
    if (ids.get("Alpha family") !== alpha) fail("(b) removing a row moved Alpha family to " + ids.get("Alpha family"));

    writePage(root, "gamma.md", "Gamma family", MARK + ": the gamma table is unread.");
    made = generate(root);
    if (made.code !== 0) fail("(b) the run after the new row failed: " + made.stdout.slice(0, 400));
    ids = rows(root);
    if (ids.get("Gamma family") === beta) {
      fail("(b) a new row took the retired id " + beta + "; a disappeared row's number must not be re-used");
    }
    if (ids.get("Gamma family") !== "R-25") fail("(b) the new row's id is " + ids.get("Gamma family"));

    writePage(root, "beta.md", "Beta family", MARK + ": the beta table is unread.");
    made = generate(root);
    if (made.code !== 0) fail("(b) the run after the re-add failed: " + made.stdout.slice(0, 400));
    ids = rows(root);
    if (ids.get("Beta family") !== beta) {
      fail("(b) a returning row was renumbered " + beta + " -> " + ids.get("Beta family"));
    }

    // ---- (c) the shipped tree is green against the registry it commits -----------------
    let check = "";
    let checkCode = 0;
    try {
      check = execFileSync("python3", [tool, "--check"], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      checkCode = err.status === undefined ? 1 : err.status;
      check = String((err.stdout || "") + (err.stderr || ""));
    }
    if (checkCode !== 0) fail("(c) the tree's own ledger check is red: " + check.slice(0, 400));
    if (/CHECK FAIL/.test(check)) fail("(c) the tree's own ledger check is red: " + check.slice(0, 400));

  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
