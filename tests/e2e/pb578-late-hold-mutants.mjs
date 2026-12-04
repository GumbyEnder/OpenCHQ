// PB-578 AC2: the mutant battery. A page whose click op lands ONE FRAME LATE must be red on the
// 4/4 helper and green on the 5/5 helper.
//
//   node tests/e2e/pb578-late-hold-mutants.mjs
//
// The late-hold page is PB578_LATE_HOLD=1 in pb578-late-hold-probe.mjs (WebSocket.send waits one
// animation frame for {op:"hold"|"run"}; {op:"sync"} goes immediately). The 4/4 helper is the shape
// PB-569 shipped: click, ONE sync, read that frame. It reads the pre-click clock, decides its click
// missed, and toggles a second time - the measured false pass. The 5/5 helper settles 250 ms and
// takes a second frame, so it sees the post-click state and needs one toggle.
//
// A battery where every run is red proves nothing, so the clean page runs first and must be green.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const probe = path.join(here, "pb578-late-hold-probe.mjs");
const shippedHelper = path.join(here, "peace-wait.mjs");

const OWNED = "the helper proved the click with one toggle";

const HELPER_4OF4 = `// PB-578 MUTANT FIXTURE: the PB-569 4/4 peace helper (click, ONE sync, read that frame).
export async function peaceState(page) {
  return page.evaluate(() => {
    const cur = window.__chq.room() || {};
    const block = cur.peace;
    return block ? { active: block.active === true, units: Number(block.units), by: block.by || null, clock: cur.clock || null } : null;
  });
}

async function clearDialogs(page) {
  const open = () => page.evaluate(() => {
    const el = document.querySelector("#dialog");
    return Boolean(el && !el.classList.contains("hidden") && el.getAttribute("aria-hidden") !== "true");
  });
  if (!(await open())) return { closed: false };
  const close = page.locator("#dialogClose");
  if ((await close.count()) < 1) throw new Error("a dialog covers the clock and there is no #dialogClose to close it");
  await close.first().click();
  await page.waitForFunction(() => {
    const el = document.querySelector("#dialog");
    return !el || el.classList.contains("hidden") || el.getAttribute("aria-hidden") === "true";
  }, null, { timeout: 5000 });
  if (await open()) throw new Error("a dialog still covers the clock after #dialogClose - refusing to toggle blind");
  return { closed: true };
}

export async function ensurePeaceClock(page, { tries = 4, frameTimeout = 6000 } = {}) {
  let toggles = 0;
  for (let i = 1; i <= tries; i += 1) {
    await clearDialogs(page);
    await page.evaluate(() => { window.__clockProbe = window.__chq.room() || null; });
    await page.click("#clockBtn");
    await page.evaluate(() => window.__chq.send({ op: "sync" }));
    let firstFrame = false;
    try {
      await page.waitForFunction(() => {
        const cur = window.__chq.room();
        return Boolean(cur) && cur !== window.__clockProbe;
      }, null, { timeout: frameTimeout, polling: 60 });
      firstFrame = true;
    } catch { /* fall through */ }
    const clock = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
    toggles = i;
    if (clock === "running") {
      return { running: true, clock, toggles, want: "running", firstFrame, proof: "a room frame received after the click reads running" };
    }
  }
  const clock = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
  return { running: clock === "running", clock, toggles, want: "running", firstFrame: false, proof: "no frame received after a click read running" };
}
`;

function runProbe(label, env) {
  try {
    const out = execFileSync(process.execPath, [probe], {
      cwd: path.resolve(here, "..", ".."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 600000,
      env: { ...process.env, ...env },
    });
    return { rc: 0, out };
  } catch (err) {
    return {
      rc: err.status === undefined || err.status === null ? 1 : err.status,
      out: String(err.stdout || "") + String(err.stderr || ""),
    };
  }
}

const say = (line) => { console.log(line); };
let ok = true;
const scratch = mkdtempSync(path.join(tmpdir(), "pb578-4of4-"));
const helper4 = path.join(scratch, "peace-wait-4of4.mjs");
writeFileSync(helper4, HELPER_4OF4);

try {
  say("== M0 clean page + 5/5 helper (must be green)");
  const clean = runProbe("clean", { PB578_HELPER: shippedHelper });
  const cleanFails = clean.out.split("\n").filter((l) => l.startsWith("FAIL "));
  const cleanPass = clean.rc === 0 && cleanFails.length === 0;
  say("   rc=" + clean.rc + " fails=" + cleanFails.length);
  say((cleanPass ? "PASS " : "FAIL ") + "M0 the clean page is green on the 5/5 helper");
  if (!cleanPass) ok = false;

  say("== M-1 late-hold page + 4/4 helper (must be red on the owned row)");
  const late4 = runProbe("late-4of4", { PB578_LATE_HOLD: "1", PB578_HELPER: helper4 });
  const ownedRow = late4.out.split("\n").filter((l) => l.startsWith("FAIL " + OWNED));
  say("   rc=" + late4.rc + " red rows=" + late4.out.split("\n").filter((l) => l.startsWith("FAIL ")).length);
  say("   " + (ownedRow[0] || "(owned row not in output)"));
  const late4Red = late4.rc !== 0 && ownedRow.length > 0;
  say((late4Red ? "PASS " : "FAIL ") + "M-1 the 4/4 helper is red on the late-hold page");
  if (!late4Red) ok = false;

  say("== M-2 late-hold page + 5/5 helper (must be green)");
  const late5 = runProbe("late-5of5", { PB578_LATE_HOLD: "1", PB578_HELPER: shippedHelper });
  const late5Fails = late5.out.split("\n").filter((l) => l.startsWith("FAIL "));
  const late5Green = late5.rc === 0 && late5Fails.length === 0;
  say("   rc=" + late5.rc + " fails=" + late5Fails.length);
  say((late5Green ? "PASS " : "FAIL ") + "M-2 the 5/5 helper is green on the late-hold page");
  if (!late5Green) ok = false;

  say("");
  say("pb578 late-hold mutants: " + (ok ? "OK (1/1 red as required, clean and 5/5 green)" : "NOT OK"));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

process.exit(ok ? 0 : 1);
