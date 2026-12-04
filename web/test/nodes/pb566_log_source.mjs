// Node guard: PB-566 — a live leg reads Log lines from the seat buffer, never from room().log.
//
// Why: the room frame a leg receives is the last FULL frame. Rounds after the first arrive as deltas,
// and a delta carries no `log` array (lobby.mjs only sets `log` on a full room). A leg that reads
// `window.__chq.room().log` therefore sees round 0's lines and goes blind - the PB-226 trap, restated
// in PB-563's AC4 diagnosis (a leg that read room().log had 371/0/0 and still could not see a round-2
// line).
//
// The seat buffer `window.__chq.log()` accumulates every line the page was sent, delta or not. It is
// the only correct source for a multi-round assertion.
//
// The guard scans every tests/e2e leg with comments and strings respected on the line-comment cut:
//   - `room().log`, `roomOf(x).log`, `seatRoom(x).log`, `(await roomOf(x)).log`
//   - `room.log` (the local alias a SAMPLE task builds from window.__chq.room())
//   - `<alias>.log` where `<alias>` was assigned from a room helper (the `const now = await room()`
//     shape that hid in pb376/pb534/pb562: `now.log.blue` on an array, so the arm could never fire)
//
// A leg that legitimately needs a round-0 snapshot may carry `PB566-EXEMPT: <reason>` in a comment.
// The exemption is whole-file and has to name a reason; it is printed by this guard so the census
// stays visible.
//
// One mutant must red this guard: web/test/mutants/pb566_logaudit_mutants.py plants a late
// `room().log` read into a leg and expects the file:line report below.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb566_log_source";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const E2E = path.join(ROOT, "tests/e2e");

function fail(message) {
  throw new Error(message);
}

// Drop /* ... */ blocks, then cut each line at a // that is not inside a quote. A URL inside a string
// loses the rest of its line, which is harmless: this guard looks for member accesses, not URLs.
function stripComments(source) {
  const noBlocks = source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "));
  return noBlocks.split("\n").map((line) => {
    let quote = null;
    for (let i = 0; i < line.length; i += 1) {
      const c = line[i];
      const d = line[i + 1];
      if (quote) {
        if (c === "\\") { i += 1; continue; }
        if (c === quote) quote = null;
        continue;
      }
      if (c === "\"" || c === "'" || c === "`") { quote = c; continue; }
      if (c === "/" && d === "/") return line.slice(0, i);
    }
    return line;
  });
}

// A helper name that returns window.__chq.room(): the three conventional names plus any zero-arg
// const defined as a page.evaluate(() => window.__chq.room()) thunk.
function roomHelpers(lines) {
  const helpers = new Set(["room", "roomOf", "seatRoom"]);
  for (const line of lines) {
    const m = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(?\s*\)?\s*=>\s*.*__chq\.room\s*\(/.exec(line);
    if (m) helpers.add(m[1]);
    const n = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^=]*=>\s*[^;\n]*\.room\s*\(/.exec(line);
    if (n) helpers.add(n[1]);
  }
  return helpers;
}

function scan(file) {
  const raw = readFileSync(path.join(E2E, file), "utf8");
  if (/PB566-EXEMPT\s*:/.test(raw)) return { exempt: true, hits: [] };
  const lines = stripComments(raw);
  const helpers = roomHelpers(lines);
  const helpersAlt = [...helpers].map((h) => h.replace(/\$/g, "\\$")).join("|");
  const callDot = new RegExp("\\b(?:" + helpersAlt + ")\\s*\\([^;\\n]*?\\)\\s*\\)?\\s*\\.log\\b");
  const roomDot = /\broom\.log\b/;
  const hits = [];
  const aliases = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const m of line.matchAll(new RegExp("(?:const|let|var)?\\s*([A-Za-z_$][\\w$]*)\\s*=\\s*(?:await\\s+)?(?:" + helpersAlt + ")\\s*\\(", "g"))) {
      if (!helpers.has(m[1])) aliases.add(m[1]);
    }
    const aliasHit = [...aliases].find((id) => new RegExp("\\b" + id.replace(/\$/g, "\\$") + "\\.log\\b").test(line));
    if (callDot.test(line) || roomDot.test(line) || aliasHit) {
      hits.push({ line: i + 1, text: line.trim(), alias: aliasHit || null });
    }
  }
  return { exempt: false, hits };
}

export async function run() {
  const files = readdirSync(E2E).filter((file) => file.endsWith(".mjs")).sort();
  const violations = [];
  const exempt = [];
  for (const file of files) {
    const { exempt: isExempt, hits } = scan(file);
    if (isExempt) { exempt.push(file); continue; }
    for (const hit of hits) violations.push({ file, ...hit });
  }
  if (violations.length) {
    fail("(log source) a live leg reads room().log after round 1 (delta rounds carry no log; use "
      + "window.__chq.log() or tag the leg PB566-EXEMPT): "
      + violations.map((v) => v.file + ":" + v.line + " [" + (v.alias ? v.alias + ".log" : "room.log") + "] "
        + v.text.slice(0, 120)).join(" | "));
  }
  console.log("pb566_log_source: " + files.length + " legs scanned, 0 room().log reads"
    + (exempt.length ? "; exempt: " + exempt.join(", ") : "; no exemptions"));
  console.log("PB566_LOCALOG OK");
}
