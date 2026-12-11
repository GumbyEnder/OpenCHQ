// PB-735 node leg: no mutant or test harness may put tracked files back with git.
//
// Why: a mutant harness that restored its subject with `git checkout -- <file>` threw away the
// uncommitted work in that file (an AI.md went missing that way). A harness may only ever touch a
// file it owns, and the safe restore is the snapshot it took with `cp` before it mutated anything.
//
// The rule this node enforces, over `web/test/**` and `tools/**`:
//   * `git checkout` is banned (branch creation `-b`/`-B` is not a file restore but a harness has no
//     business switching branches either, so it is banned too);
//   * `git restore` and `git stash` are banned outright;
//   * a line may opt out with the marker `git-ok: <reason>` (a comment), for the rare tool that
//     really is driving a throwaway clone rather than the working tree.
//
// AC: the scanner finds a banned call in a FIXTURE that has one (so a future edit cannot make the
// node vacuous), passes the fixture that only carries the marker, and finds nothing in this tree.
// Nothing here shells out to git: the rule is read from text, so it cannot mutate what it grades.

import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb735_git_guard";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCAN_DIRS = ["web/test", "tools"];
const SCAN_EXT = new Set([".sh", ".bash", ".mjs", ".js", ".cjs", ".py", ".mk", ".yml", ".yaml"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "coverage"]);
// This node is the rule's own prose: it has to NAME the banned verbs to explain them, and the
// offending spellings it tests are built at run time inside a temp fixture. Excluding exactly this
// file is narrower than a marker, and the fixture arm above is what proves the scanner still bites.
const SKIP_FILES = new Set(["web/test/nodes/pb735_git_guard.mjs"]);
// The banned verbs. `git -C dir checkout -- f` and `git -c k=v restore f` must both match, so a
// run of option words is allowed between `git` and the verb.
export const BANNED = /\bgit\b(?:\s+(?:-[Cc]\s+\S+|-\S+))*\s+(checkout|restore|stash)\b/;
// The argv spelling Python harnesses use: ["git", "checkout", "--", path].
export const BANNED_ARGV = /["']git["']\s*,\s*["'](checkout|restore|stash)["']/;
export const MARKER = /git-ok:/;

// One text in, the offending lines out. The marker excuses the line it is on; it does not excuse a
// block, so a harness that thinks it needs two restores needs two reasons.
export function scanText(text, label = "<text>") {
  const hits = [];
  const lines = String(text || "").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!BANNED.test(line) && !BANNED_ARGV.test(line)) continue;
    if (MARKER.test(line)) continue;
    hits.push({ file: label, line: i + 1, text: line.trim().slice(0, 160) });
  }
  return hits;
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") && entry.name !== ".") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, out);
      continue;
    }
    if (SCAN_EXT.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

export function scanTree(base, dirs = SCAN_DIRS) {
  const hits = [];
  for (const dir of dirs) {
    const abs = path.join(base, dir);
    let isDir = false;
    try { isDir = statSync(abs).isDirectory(); } catch { isDir = false; }
    if (!isDir) continue;
    for (const file of walk(abs)) {
      const rel = path.relative(base, file).split(path.sep).join("/");
      if (SKIP_FILES.has(rel)) continue;
      hits.push(...scanText(readFileSync(file, "utf8"), rel));
    }
  }
  return hits;
}

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };

  // ---- fixture: a tree with ONE banned call must be reported (the node cannot go vacuous) ------
  const fixture = mkdtempSync(path.join(os.tmpdir(), "pb735-"));
  try {
    mkdirSync(path.join(fixture, "web", "test", "mutants"), { recursive: true });
    mkdirSync(path.join(fixture, "tools"), { recursive: true });
    writeFileSync(
      path.join(fixture, "web", "test", "mutants", "bad.py"),
      "import subprocess\nsubprocess.run(['git', 'checkout', '--', 'docs/re/AI.md'])\n",
      "utf8"
    );
    writeFileSync(
      path.join(fixture, "tools", "ok.sh"),
      "#!/usr/bin/env bash\necho 'git checkout -- x'  # git-ok: documentation of the ban, never executed\n",
      "utf8"
    );
    const found = scanTree(fixture, ["web/test", "tools"]);
    if (found.length !== 1) {
      fail("pb735: the fixture has one banned `git checkout` and the scanner reported " + found.length + " hit(s); the rule would be vacuous");
    }
    if (!found[0].file.endsWith("bad.py")) {
      fail("pb735: the fixture hit was read from " + found[0].file + ", expected web/test/mutants/bad.py");
    }
    if (!/checkout/.test(found[0].text)) fail("pb735: the fixture hit does not name the verb: " + found[0].text);
    // The marker must excuse the line, and the clean fixture must be clean.
    const clean = mkdtempSync(path.join(os.tmpdir(), "pb735-clean-"));
    try {
      mkdirSync(path.join(clean, "tools"), { recursive: true });
      writeFileSync(path.join(clean, "tools", "cp.sh"), "cp a b\n", "utf8");
      const none = scanTree(clean, ["tools"]);
      if (none.length !== 0) fail("pb735: a clean fixture produced " + none.length + " hit(s)");
    } finally {
      rmSync(clean, { recursive: true, force: true });
    }
    // The verb matcher itself: the two spellings a harness actually uses.
    if (scanText("git -C sub restore src/x.mjs").length !== 1) fail("pb735: `git -C <dir> restore` is not caught");
    if (scanText("git stash pop").length !== 1) fail("pb735: `git stash` is not caught");
    if (scanText("git checkout -b pb733-ledger").length !== 1) fail("pb735: `git checkout -b` is not caught (branch switching has no place in a harness)");
    if (scanText("git show HEAD:web/data/build.json").length !== 0) fail("pb735: a read-only `git show` is reported as a mutation");
    if (scanText('subprocess.run(["git", "restore", path])').length !== 1) fail("pb735: the argv spelling [\"git\", \"restore\"] is not caught");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }

  // ---- the real tree ------------------------------------------------------------------------
  const hits = scanTree(root, SCAN_DIRS);
  if (hits.length) {
    const first = hits.slice(0, 5).map((hit) => hit.file + ":" + hit.line + "  " + hit.text).join("\n  ");
    fail("pb735: " + hits.length + " harness line(s) still restore with git instead of a cp snapshot:\n  " + first);
  }
}
