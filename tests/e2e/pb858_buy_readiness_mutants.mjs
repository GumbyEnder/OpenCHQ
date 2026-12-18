// PB-858 mutants: the buy/readiness pin is only teeth if the price, the cooldown, the refusal
// and the ring each have a mutant that reddens them.
//
//   node tests/e2e/pb858_buy_readiness_mutants.mjs
//
// The card (PM 17483 AC4): >=3 targeted mutants - control leg green first, each mutant turns the
// guard RED on its named divergence (rc=1, the pin's own fail line names the producer), every
// mutated source file restored byte-identical (md5 before == after, clean worktree).
//
// The both-ways shape of PB-833/PB-850: each product mutant reddens the pin, and the clean tree
// greens the same pin, so the red is proven to come from the mutant and not from the harness.
//
// Arms:
// M-0 structural - the pin grades the ring from config's own radiusSq and the charge from
//   priceOf(), never literals written in the pin.
// M-1 wrong-kind price - economy.mjs buy() charges priceOf("infantry") for every kind; the pin's
//   AC1 tank/cruiser/aircraft arms must go RED (pb371 grades infantry only, so nothing else does).
// M-2 cooldown zeroed - readiness.mjs poolReadiness writes readyAt = round; the ring reads ready
//   and the unready-city refusal disappears; AC2 and AC3 must go RED.
// M-3 refusal bypass - placement.mjs canPlace skips the value !== 1 readiness refusal; a purchase
//   at an unready city succeeds; AC3 must go RED.
// M-4 radius ignored - readiness.mjs readinessNeighbours pools every owned record site; the far
//   cities go red; AC2's far-cities-stay-ready arm must go RED.
// M-5 clean - the same pin on the restored tree must stay GREEN, rc 0.
//
// Each product mutant is one textual flip applied to the real file, run, then restored from the
// bytes read before the run (md5 checked after restore). No mutant is left behind: this file is
// the only writer, and a failed restore is a FAIL row.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const PIN = "pb858_buy_readiness.mjs";
const ECONOMY = path.join(root, "web", "server", "economy.mjs");
const READINESS = path.join(root, "web", "server", "readiness.mjs");
const PLACEMENT = path.join(root, "web", "server", "placement.mjs");
const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

// The pin, run alone. The verdict line is the contract: ONE_CTX_OK rc 0, ONE_CTX_FAIL rc 1.
const runPin = () => spawnSync(process.execPath,
  [path.join(root, "web", "test", "run-one-node.mjs"), root, PIN],
  { cwd: root, encoding: "utf8", timeout: 300000 });

// One flip on a real file: anchor must occur exactly once (PB-425's rule - NOT FOUND x0 is a dead
// row, not a green), the mutant is written, the pin run, and the file restored from the pre-read
// bytes with the md5 checked. A failed restore is a FAIL row.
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
    const run = runPin();
    // run-one-node prints the verdict on stderr (console.error) for FAIL/SKIP, stdout for OK.
    const all = String(run.stdout || "") + "\n" + String(run.stderr || "");
    const verdict = all.split("\n").find((line) => line.startsWith("ONE_CTX_")) || "(no verdict)";
    const reason = all.split("\n")
      .filter((line) => line.startsWith("ONE_CTX_FAIL"))
      .map((line) => line.slice("ONE_CTX_FAIL ".length)).join(" | ").slice(0, 300);
    if (expectRed) {
      mark(run.status !== 0 && verdict.startsWith("ONE_CTX_FAIL"), label + " reds the pin",
        "rc=" + run.status + " " + verdict + (reason ? " :: " + reason : ""));
    } else {
      mark(run.status === 0 && verdict.startsWith("ONE_CTX_OK"), label + " greens the pin",
        "rc=" + run.status + " " + verdict);
    }
  } finally {
    writeFileSync(file, original);
    const after = md5(readFileSync(file));
    mark(after === before, label + " restores " + path.basename(file) + " byte-identical", before + " -> " + after);
  }
}

// ---- M-0: the structural arms, before any product flip ------------------------------------------
{
  const pinSrc = readFileSync(path.join(root, "web", "test", "nodes", PIN), "utf8");
  mark(/readinessRules\(\)/.test(pinSrc) && !/\b401\b/.test(pinSrc),
    "M-0 the pin reads the ring radius from config, never the literal radiusSq",
    /readinessRules\(\)/.test(pinSrc) ? "reads readinessRules()" : "does not read readinessRules()");
  mark(/priceOf\(/.test(pinSrc) && !/\b(10000|20000)\b/.test(pinSrc),
    "M-0 the pin grades the charge against priceOf(), never a literal price");
  mark(/from "\.\.\/\.\.\/server\/economy\.mjs"/.test(pinSrc) && /from "\.\.\/\.\.\/server\/placement\.mjs"/.test(pinSrc),
    "M-0 the pin buys and refuses through the product's own modules");
}

// ---- M-1: charging every kind the infantry price reddens AC1 -------------------------------------
{
  const anchor = '  const price = priceOf(unitKind);\n';
  flip(ECONOMY, anchor, '  const price = priceOf("infantry"); // PB-858 M-1: every kind, the infantry price\n', "M-1 wrong-kind price", true);
}

// ---- M-2: zeroing the cooldown reddens AC2's ring and AC3's refusal ------------------------------
{
  const anchor = '  const readyAt = round + timer;\n';
  flip(READINESS, anchor, '  const readyAt = round; // PB-858 M-2: the cooldown, zeroed\n', "M-2 cooldown zeroed", true);
}

// ---- M-3: bypassing the unready refusal reddens AC3 ----------------------------------------------
{
  const anchor = '  if (value !== 1 && options.allowUnreadySite !== true) {\n';
  flip(PLACEMENT, anchor, '  if (false && options.allowUnreadySite !== true) { // PB-858 M-3: the refusal, bypassed\n', "M-3 refusal bypass", true);
}

// ---- M-4: pooling every owned site reddens AC2's far-cities arm ----------------------------------
{
  const anchor = '    if (other !== site && distanceSq(other, site) >= radiusSq) continue;\n';
  flip(READINESS, anchor, '    if (other !== site && distanceSq(other, site) >= 1000000) continue; // PB-858 M-4: the radius, ignored\n', "M-4 radius ignored", true);
}

// ---- M-5: the clean tree greens the same pin (the both-ways control) ------------------------------
{
  const run = runPin();
  const all = String(run.stdout || "") + "\n" + String(run.stderr || "");
  const verdict = all.split("\n").find((line) => line.startsWith("ONE_CTX_")) || "(no verdict)";
  mark(run.status === 0 && verdict.startsWith("ONE_CTX_OK"), "M-5 clean control greens the pin",
    "rc=" + run.status + " " + verdict);
}

console.log("");
console.log(failed === 0
  ? "PB858_MUTANTS_OK " + rows.length + "/" + rows.length + " rows"
  : "PB858_MUTANTS_FAIL " + failed + " of " + rows.length + " rows");
process.exit(failed === 0 ? 0 : 1);