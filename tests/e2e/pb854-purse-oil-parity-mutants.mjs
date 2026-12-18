// PB-854 mutants: the parity pin is only teeth if a DIVERGENCE between the two doors reddens it.
//
//   node tests/e2e/pb854-purse-oil-parity-mutants.mjs
//
// The card (PM 17423): a deterministic guard proving the opponent-oil readout stays in parity
// between the purse-chip / Ctrl+V trigger and the Economy-dialogue trigger, PLUS a divergence
// mutant (RED + byte-identical restore). The both-ways shape of PB-833: each product mutant
// reddens the pin, and the clean tree greens the same pin, so the red is proven to come from the
// mutant and not from the harness.
//
// The divergence each mutant mints (the two doors telling different stories from one frame):
// M-0 structural - the pin grades eras derived from config and imports BOTH producers; a pin that
//   hard-codes a free-era name or grades one door only is a dead row.
// M-1 dialogue-side swap - dialogs.mjs foeOilRow reads model.oil instead of model.foeOil, so the
//   Opponent view prints the PLAYER's own budget under the "Opponent oil" label while the chip
//   prints the foe's: the pin's figure-parity arms must go RED.
// M-2 chip-side swap - command.mjs purseText reads seat.oil in foe mode, so the chip's "foe oil"
//   clause carries the player's own figures: arm (b)'s asymmetry precondition and the parity
//   arms must go RED.
// M-3 gate-flip - command.mjs's figure guard flips to `uses !== true`, so a free era's chip paints
//   oil words the dialogue refuses (and an oil era's chip goes silent): the omission-parity arm
//   must go RED.
// M-4 clean - the same pin on the restored tree must stay GREEN, rc 0.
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
const PIN = "pb854_purse_oil_parity.mjs";
const COMMAND = path.join(root, "web", "public", "command.mjs");
const DIALOGS = path.join(root, "web", "public", "dialogs.mjs");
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
      .map((line) => line.slice("ONE_CTX_FAIL ".length)).join(" | ").slice(0, 240);
    if (expectRed) {
      mark(run.status !== 0 && verdict.startsWith("ONE_CTX_FAIL"), label + " reddens the pin",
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
  const eraNames = ["1918", "1942", "1986", "2023"].filter((era) => pinSrc.includes('"' + era + '"'));
  // 1986 is allowed once: the pin's precondition demands an oil era exists outside freeEras and
  // arm (b)'s fixture is that era (pb850's M-0 holds the same line).
  const allowed = eraNames.filter((era) => era === "1986");
  const banned = eraNames.filter((era) => era !== "1986");
  mark(banned.length === 0 && allowed.length <= 1,
    "M-0 the pin derives eras from config, never a free-era name written here",
    "found: " + (banned.concat(allowed).join(",") || "none"));
  mark(/oilSpec\(\)/.test(pinSrc) && /freeEras/.test(pinSrc),
    "M-0 the pin reads the era gate from the config's own oil spec");
  mark(/import \{[^}]*\bpurseText\b[^}]*\} from "\.\.\/\.\.\/public\/command\.mjs";/.test(pinSrc)
    && /import \{ economyModel, foeOilRow \} from "\.\.\/\.\.\/public\/dialogs\.mjs";/.test(pinSrc),
    "M-0 the pin imports BOTH doors' producers - a one-door pin cannot grade parity");
}

// ---- M-1: the dialogue reads the player's own oil as the foe's -----------------------------------
{
  const anchor = "  const oil = model && model.foeOil;\n";
  flip(DIALOGS, anchor, "  const oil = model && model.oil; // PB-854 M-1: the player's own oil, mislabelled\n", "M-1 dialogue-swap", true);
}

// ---- M-2: the chip's foe mode reads the player's own oil ------------------------------------------
{
  const anchor = "  const budget = showFoe ? seat.foeOil : seat.oil;\n";
  flip(COMMAND, anchor, "  const budget = seat.oil; // PB-854 M-2: the foe mode reads the player's own oil\n", "M-2 chip-swap", true);
}

// ---- M-3: the chip's figure gate flips, so the doors disagree about WHEN oil exists ---------------
{
  const anchor = "  if (budget && budget.uses !== false) parts.push(oilText(budget, showFoe === true));\n";
  flip(COMMAND, anchor, "  if (budget && budget.uses !== true) parts.push(oilText(budget, showFoe === true)); // PB-854 M-3: gate flipped\n", "M-3 gate-flip", true);
}

// ---- M-4: the clean tree greens the same pin (the both-ways control) ------------------------------
{
  const run = runPin();
  const all = String(run.stdout || "") + "\n" + String(run.stderr || "");
  const verdict = all.split("\n").find((line) => line.startsWith("ONE_CTX_")) || "(no verdict)";
  mark(run.status === 0 && verdict.startsWith("ONE_CTX_OK"), "M-4 the clean tree greens the pin",
    "rc=" + run.status + " " + verdict);
}

const passed = rows.length - failed;
console.log("");
if (failed) {
  console.log("PB854_MUTANTS RED " + failed + " of " + rows.length
    + " (" + rows.filter((r) => !r.ok).map((r) => r.label).join("; ") + ")");
  process.exit(1);
}
console.log("PB854_MUTANTS OK " + passed + "/" + rows.length);