// PB-851 mutants: the opening-budget leg is only teeth if dropping, zeroing or re-routing its
// figures reds it - and if the chooser's own click is dead, the leg must notice.
//
//   node tests/e2e/pb851-oil-budget-mutants.mjs
//
// The card (PM 17390): the 1986 opening oil budget + Setup chooser leg asserts seat.oil.uses ===
// true and the opening in/out/held/cap match server/config, PLUS mutants. Each product mutant is
// one textual flip applied to the real file (anchor exactly once - PB-425's rule: NOT FOUND x0 is
// a dead row, not a green), the leg runs against a server booted on the mutated tree, the file is
// restored from the bytes read before the run, and the md5 is checked after. A failed restore is a
// FAIL row. The clean tree must green the same leg (M-5), so every red is proven to come from the
// mutant and not from the harness.
//
// Arms:
// M-0 structural - the leg reads config/game.json's own terms (reserve / reserveCap / inPerWell)
//   AND pins the shipped opening figures, so the config arm below has teeth: a config edit alone
//   cannot keep the leg green.
// M-1 drop - view.mjs stops sending the seat's oil readout (`oil: null`); the leg must go RED.
// M-2 zero - view.mjs sends the seat's readout with held zeroed; the leg's held arm must go RED.
// M-3 config-shift - config/game.json's reserve moves 3000 -> 2999; the wire follows config, but
//   the leg's pinned opening figure does not, so the leg must go RED.
// M-4 chooser-dead - app.js's Standard-setup handler closes the question without sending the
//   launch; the war never opens and the leg must go RED.
// M-5 clean - the same leg on the restored tree must stay GREEN, rc 0.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const LEG = path.join(root, "tests", "e2e", "pb851-oil-budget.mjs");
const VIEW = path.join(root, "web", "server", "view.mjs");
const APP = path.join(root, "web", "public", "app.js");
const CONFIG = path.join(root, "config", "game.json");
const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
}

// The leg, run alone against its own server. The verdict is the rc plus the summary line.
const runLeg = () => spawnSync(process.execPath, [LEG], { cwd: root, encoding: "utf8", timeout: 300000 });
const legVerdict = (run) => {
  const all = String(run.stdout || "") + "\n" + String(run.stderr || "");
  const summary = all.split("\n").find((line) => line.startsWith("PB851 summary")) || "(no summary)";
  const firstFail = all.split("\n").find((line) => line.startsWith("FAIL ")) || "";
  return { all, summary, firstFail: firstFail.slice(0, 200) };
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
    const v = legVerdict(run);
    if (expectRed) {
      // A crash-red is not a graded red: the leg must REACH its summary and fail an arm.
      mark(run.status !== 0 && v.summary !== "(no summary)", label + " reds the leg",
        "rc=" + run.status + " " + v.summary + (v.firstFail ? " :: " + v.firstFail : ""));
    } else {
      mark(run.status === 0, label + " greens the leg", "rc=" + run.status + " " + v.summary);
    }
  } finally {
    writeFileSync(file, original);
    const after = md5(readFileSync(file));
    mark(after === before, label + " restores " + path.basename(file) + " byte-identical", before + " -> " + after);
  }
}

// ---- M-0: the structural arms, before any product flip ------------------------------------------
{
  const legSrc = readFileSync(LEG, "utf8");
  mark(legSrc.includes('path.join(root, "config", "game.json")') && legSrc.includes("resources.fuel"),
    "M-0 the leg reads config/game.json's own fuel spec");
  mark(/spec\.reserve\b/.test(legSrc) && /spec\.reserveCap\b/.test(legSrc) && /spec\.inPerWell\b/.test(legSrc),
    "M-0 the leg cross-checks reserve, reserveCap and inPerWell against the config");
  const pins = ["OPENING = { held: 3000", "cap: 10000", "in: 2200", "out: 1870"];
  mark(pins.every((needle) => legSrc.includes(needle)),
    "M-0 the leg pins the shipped opening figures (so a config edit alone cannot stay green)",
    pins.filter((needle) => !legSrc.includes(needle)).join(",") || "all four present");
}

// ---- M-1: dropping the seat's readout reds the leg ----------------------------------------------
{
  const anchor = '    oil: oilReadout(match, side),\n';
  flip(VIEW, anchor, "    oil: null, // PB-851 M-1: the seat's readout, dropped\n", "M-1 drop", true);
}

// ---- M-2: zeroing the reserve reds the held arm ---------------------------------------------------
{
  const anchor = '    oil: oilReadout(match, side),\n';
  flip(VIEW, anchor,
    '    oil: { ...oilReadout(match, side), held: 0 }, // PB-851 M-2\n',
    "M-2 zero", true);
}

// ---- M-3: a config edit follows the wire but not the pinned opening --------------------------------
// NOTE: the mutant must stay VALID JSON (a parse crash would red the leg for the wrong reason -
// the manual repro at reserve 2999 grades held-3000-vs-2999, not a throw).
{
  const anchor = '      "reserve": 3000,\n';
  flip(CONFIG, anchor, '      "reserve": 2999,\n', "M-3 config-shift", true);
}

// ---- M-4: a dead Standard-setup click never opens the war ------------------------------------------
{
  const anchor = '  const message = pendingLaunch;\n  pendingLaunch = null;\n  setupPanel.classList.add("hidden");\n  send(message);\n';
  flip(APP, anchor,
    '  const message = pendingLaunch;\n  pendingLaunch = null;\n  setupPanel.classList.add("hidden");\n  // PB-851 M-4: the click closes the question and sends nothing.\n',
    "M-4 chooser-dead", true);
}

// ---- M-5: the clean tree greens the same leg (the both-ways control) ---------------------------------
{
  const run = runLeg();
  const v = legVerdict(run);
  mark(run.status === 0 && v.summary.startsWith("PB851 summary"), "M-5 the clean tree greens the leg",
    "rc=" + run.status + " " + v.summary);
}

const passed = rows.length - failed;
console.log("");
if (failed) {
  console.log("PB851_MUTANTS RED " + failed + " of " + rows.length
    + " (" + rows.filter((r) => !r.ok).map((r) => r.label).join("; ") + ")");
  process.exit(1);
}
console.log("PB851_MUTANTS OK " + passed + "/" + rows.length);