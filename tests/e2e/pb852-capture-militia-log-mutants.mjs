// PB-852 mutants: the capture+militia leg is only teeth if a raw internal ID in a Log line reds
// it - and if the sentence arms alone cannot catch what the scan catches, the scan is the arm that
// must be proven.
//
//   node tests/e2e/pb852-capture-militia-log-mutants.mjs
//
// The card (PM 17408): the 1942 city capture + militia combat leg proves the seat's Log reads as
// prose - no raw internal IDs - PLUS mutants. Each product mutant is one textual flip applied to
// the real file (anchor exactly once - PB-425's rule: NOT FOUND x0 is a dead row, not a green),
// the leg runs against a server booted on the mutated tree, the file is restored from the bytes
// read before the run, and the md5 is checked after. A failed restore is a FAIL row. The clean
// tree must green the same leg (M-3), so every red is proven to come from the mutant and not from
// the harness.
//
// Both leaks are the port's own wire vocabulary, taken from the producers:
//   * the capture event carries site: field.id (economy.mjs), so a capture line that grew the
//     site id reads "We liberated Sevastopol (site 64)" - the sentence arm (unanchored) still
//     passes and ONLY the raw-ID scan can red it (M-1).
//   * the shot event carries pieceId: attacker.id, and the militia's is "militia:" + site.id
//     (combat.mjs), so a fight line that grew the piece id breaks the strict $-anchored exchange
//     and militia regexes AND the scan (M-2).
//
// Arms:
// M-0 structural - the leg carries the four scan patterns, pb590's two row pins verbatim, the
//   capture pin, and the EXPECTED count, so the arms below have teeth.
// M-1 capture-leak - log.mjs's capture push appends the raw site id; the leg must go RED on the
//   scan arm while the (p.23) sentence arm stays green.
// M-2 shot-leak - log.mjs's fight push appends the raw piece id; the leg must go RED on the
//   (p.22)/(p.10) row arms (and the scan).
// M-3 clean - the same leg on the restored tree must stay GREEN, rc 0.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const LEG = path.join(root, "tests", "e2e", "pb852-capture-militia-log.mjs");
const LOG = path.join(root, "web", "server", "log.mjs");
const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

// The leg, run alone against its own server. The verdict is the rc plus the summary line.
const runLeg = () => spawnSync(process.execPath, [LEG], { cwd: root, encoding: "utf8", timeout: 420000 });
const legVerdictOf = (run) => {
  const all = String(run.stdout || "") + "\n" + String(run.stderr || "");
  const summary = all.split("\n").find((line) => line.startsWith("PB852 summary")) || "(no summary)";
  const firstFail = all.split("\n").find((line) => line.startsWith("FAIL ")) || "";
  return { all, summary, firstFail: firstFail.slice(0, 240) };
};

// One flip on a real file: anchor exactly once, mutant written, leg run, file restored from the
// pre-read bytes with the md5 checked. A failed restore is a FAIL row.
function flip(file, anchor, mutant, label, expectRed) {
  const original = readFileSync(file);
  const before = md5(original);
  const text = original.toString("utf8");
  const hits = text.split(anchor).length - 1;
  if (hits !== 1) {
    mark(false, label + " applies exactly once", "found " + hits + " occurrences of the anchor");
    return;
  }
  try {
    writeFileSync(file, text.replace(anchor, mutant));
    const run = runLeg();
    const v = legVerdictOf(run);
    if (expectRed) {
      // A crash-red is not a graded red: the leg must REACH its summary and fail an arm.
      mark(run.status !== 0 && v.summary !== "(no summary)", label + " reds the leg",
        "rc=" + run.status + " " + v.summary + (v.firstFail ? " :: " + v.firstFail : ""));
    } else {
      mark(run.status === 0, label + " greens the leg", "rc=" + run.status + " " + v.summary);
    }
    return v;
  } finally {
    writeFileSync(file, original);
    const after = md5(readFileSync(file));
    mark(after === before, label + " restores " + path.basename(file) + " byte-identical", before + " -> " + after);
  }
}

// ---- M-0: the structural arms, before any product flip ------------------------------------------
{
  const legSrc = readFileSync(LEG, "utf8");
  const patterns = ["side:kind:serial shape", "bare numeric id reference", "hex wire token", "camelCase wire kind token"];
  mark(legSrc.includes("RAW_ID_PATTERNS") && patterns.every((needle) => legSrc.includes(needle)),
    "M-0 the leg carries all four raw-ID scan patterns",
    patterns.filter((needle) => !legSrc.includes(needle)).join(",") || "all four present");
  mark(legSrc.includes("landed (?:a hit|") && legSrc.includes('"We liberated "'),
    "M-0 the leg pins pb590's exchange+militia rows and the capture sentence verbatim");
  mark(legSrc.includes("window.__chq.log") && legSrc.includes("const EXPECTED = 6"),
    "M-0 the leg reads the seat's own Log buffer and declares its check count");
}

// ---- M-1: the capture line grows the raw site id -------------------------------------------------
// The sentence arm is unanchored (/We liberated Sevastopol/), so the leak must slip past it and
// only the scan may red: that is the scan's teeth, proven.
{
  const anchor = '          push(event.side === side ? "We liberated " + name + where : name + " was lost" + where, null, null, null, true);';
  const mutant = '          push(event.side === side ? "We liberated " + name + where + (event.site === null || event.site === undefined ? "" : " (site " + event.site + ")") : name + " was lost" + where, null, null, null, true);';
  const v = flip(LOG, anchor, mutant, "M-1 capture-leak", true);
  if (v) {
    mark(v.all.includes("FAIL (guard)") && !v.all.includes("FAIL (p.23)"),
      "M-1 the red lands on the scan arm while the (p.23) sentence arm stays green",
      v.firstFail);
  }
}

// ---- M-2: the fight line grows the raw piece id ----------------------------------------------------
// The strict $-anchored exchange/militia regexes break on the appended id, so the row arms red
// (and the scan reds with them).
{
  const anchor = '        push(who + " landed " + hits + " on " + whom + " for " + amount + left, null, null,';
  const mutant = '        push(who + " landed " + hits + " on " + whom + " for " + amount + left + (row.event.pieceId ? " (" + row.event.pieceId + ")" : ""), null, null,';
  const v = flip(LOG, anchor, mutant, "M-2 shot-leak", true);
  if (v) {
    mark(v.all.includes("FAIL (p.22)") || v.all.includes("FAIL (p.10)"),
      "M-2 the red lands on the row arms the leaked piece id breaks",
      v.firstFail);
  }
}

// ---- M-3: the clean tree greens the same leg -------------------------------------------------------
{
  const run = runLeg();
  const v = legVerdictOf(run);
  mark(run.status === 0, "M-3 clean", "rc=" + run.status + " " + v.summary);
}

console.log("PB852_MUTANTS " + rows.filter((row) => row.ok).length + " pass / " + rows.filter((row) => !row.ok).length + " fail");
process.exit(failed ? 1 : 0);