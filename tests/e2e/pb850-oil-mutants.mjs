// PB-850 mutants: the opponent-oil row is only teeth if dropping or zeroing it reds the pin.
//
//   node tests/e2e/pb850-oil-mutants.mjs
//
// The card (PM 17365 AC3): a node test pinning that an oil-using era exposes the opponent oil
// matching the server's oilReadout, a non-oil era omits it, opponent cash stays secret, PLUS a
// mutant that drops/zeros opponent oil and fails the test. The both-ways shape of PB-833: each
// product mutant reddens the pin, and the clean tree greens the same pin, so the red is proven to
// come from the mutant and not from the harness.
//
// Arms:
// M-0 structural - the pin grades eras derived from config, never a name written in the pin.
// M-1 drop - view.mjs stops sending foeOil at all (`foeOil: null`); the pin must go RED.
// M-2 zero - view.mjs sends the foe's readout with held zeroed; the pin must go RED.
// M-3 gate-flip - dialogs.mjs foeOilRow gates on `uses !== false` instead of `uses !== true`, so a
//   free era paints an oil row; the pin's (b) arm must go RED.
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
const PIN = "pb850_opponent_oil.mjs";
const VIEW = path.join(root, "web", "server", "view.mjs");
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
      .map((line) => line.slice("ONE_CTX_FAIL ".length)).join(" | ").slice(0, 200);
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

// ---- M-0: the structural arm, before any product flip ------------------------------------------
{
  const pinSrc = readFileSync(path.join(root, "web", "test", "nodes", PIN), "utf8");
  const eraNames = ["1918", "1942", "1986", "2023"].filter((era) => pinSrc.includes('"' + era + '"'));
  // 1986 is allowed once: the pin demands an oil era exists outside freeEras (pb812's contrast).
  const allowed = eraNames.filter((era) => era === "1986");
  const banned = eraNames.filter((era) => era !== "1986");
  mark(banned.length === 0 && allowed.length <= 1,
    "M-0 the pin derives eras from config, never a free-era name written here",
    "found: " + (banned.concat(allowed).join(",") || "none"));
  mark(/oilSpec\(\)/.test(pinSrc) && /freeEras/.test(pinSrc),
    "M-0 the pin reads the era gate from the config's own oil spec");
}

// ---- M-1: dropping the opponent's row reds the pin ---------------------------------------------
{
  const anchor = '    foeOil: oilReadout(match, side === "blue" ? "red" : "blue"),\n';
  flip(VIEW, anchor, "    foeOil: null, // PB-850 M-1: the opponent's row, dropped\n", "M-1 drop", true);
}

// ---- M-2: zeroing the opponent's held reds the pin ----------------------------------------------
{
  const anchor = '    foeOil: oilReadout(match, side === "blue" ? "red" : "blue"),\n';
  flip(VIEW, anchor,
    '    foeOil: { ...oilReadout(match, side === "blue" ? "red" : "blue"), held: 0 }, // PB-850 M-2\n',
    "M-2 zero", true);
}

// ---- M-3: flipping the client's gate paints oil in a free era ------------------------------------
{
  const anchor = "  if (!oil || oil.uses !== true) return null;\n";
  flip(DIALOGS, anchor, "  if (!oil || oil.uses !== false) return null; // PB-850 M-3: gate flipped\n", "M-3 gate-flip", true);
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
  console.log("PB850_MUTANTS RED " + failed + " of " + rows.length
    + " (" + rows.filter((r) => !r.ok).map((r) => r.label).join("; ") + ")");
  process.exit(1);
}
console.log("PB850_MUTANTS OK " + passed + "/" + rows.length);