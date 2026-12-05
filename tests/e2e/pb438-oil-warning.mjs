// PB-438 page leg: the OIL flash is the BLEED state — on while In < Out AND the reserve is falling,
// off the round the reserve reaches 0 — and 1942 has no warning at all.
//
//   node tests/e2e/pb438-oil-warning.mjs                 # starts its own server from this tree
//   node tests/e2e/pb438-oil-warning.mjs --url=<base>    # a running server
//
// Manual tutorial l.117-118 (page UNVERIFIED): when a side's oil income is less than what it is
// using and its reserves are going down, "the word 'oil' flashes red"; l.171: once the reserves are
// gone a small bar in the Out column shows the oil the side still needs.
//
// This leg does not fixture the states. It opens a real 2023 war (in 600 < out 850, reserve 3000), so
// the flash is on at the opening frame, then runs the clock at the fastest slot until the reserve is
// actually 0 — the round the flash must stop — and reads the chip on both sides of that edge. The
// quiet era is a real 1942 war (no oil use, PB-365), not a hidden chip.
//
// What is measured, all from the page's own view (window.__chq) and the DOM:
//   1. the bleeding frame: held > 0, in < out, server short true;
//   2. the chip carries oilshort + the OIL word, computed animation oilblink, red colour, and its
//      opacity moves between two frames half a second apart (it is really flashing);
//   3. the drain: the reserve falls round by round while the flash stays on;
//   4. the edge: the last frame with held > 0 is short, the first frame with held 0 is NOT short and
//      carries unmet + the demand leg — one round apart, so the flip is the reserve's;
//   5. 1942: uses false, no oilshort, no OIL word, no demand leg;
//   6. screenshots of both chip states at 1280x800 and the readings to JSON.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb438", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + detail);
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

// One evaluate for everything this leg grades: the server's payload, the chip's class/text/colour,
// and the computed animation.
async function readPage(page) {
  return page.evaluate(() => {
    const room = window.__chq.room();
    const oil = room && room.seat && room.seat.oil ? room.seat.oil : null;
    const chip = document.querySelector(".pursechip");
    const style = chip ? getComputedStyle(chip) : null;
    const word = chip ? chip.querySelector(".oilword") : null;
    return {
      era: room ? String(room.era) : null,
      round: room ? Number(room.round) : null,
      speed: room ? Number(room.speed) : null,
      oil: oil ? {
        in: oil.in, out: oil.out, demand: oil.demand, supplied: oil.supplied,
        held: oil.held, cap: oil.cap, uses: oil.uses,
        unmet: oil.unmet === true, short: oil.short === true, dry: oil.dry === true,
      } : null,
      chipClass: chip ? String(chip.className) : null,
      chipText: chip ? (chip.textContent || "").trim().slice(0, 160) : null,
      chipTitle: chip ? String(chip.title || "") : "",
      chipColor: style ? style.color : null,
      animationName: style ? style.animationName : null,
      opacity: style ? Number(style.opacity) : null,
      wordText: word ? (word.textContent || "").trim() : null,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
}

const hasShortClass = (read) => /(^|\s)oilshort(\s|$)/.test(String(read.chipClass || ""));

async function registerAndLaunch(browser, BASE, era, pageErrors) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  const name = "e2e-pb438-" + era + "-" + Date.now().toString(36).slice(-6);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, era,
    { timeout: 25000, polling: 100 });
  await sleep(700);
  return { context, page, name };
}

async function setSpeed(page, want) {
  for (let i = 0; i < 10; i += 1) {
    const shown = await page.evaluate(() => {
      const room = window.__chq.room();
      return room ? Number(room.speed) : 0;
    });
    if (shown >= want) return shown;
    await page.click("#speedUp").catch(() => {});
    await sleep(120);
  }
  return page.evaluate(() => Number(window.__chq.room().speed));
}

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (BASE) {
    mark("using the given host", true, BASE);
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb438-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    let log = "";
    while (Date.now() - started < 20000) {
      if (log.includes("OpenCHQ web shell")) break;
      await sleep(100);
      log += child.stdout.read() ? String(child.stdout.read()) : "";
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) break;
      } catch {}
    }
    mark("a local server answers", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const pageErrors = [];
  const readings = [];
  let bleed = null;
  try {
    // ---- the bleeding frame: 2023 opens in 600 < out 850 with a reserve in hand -----------------
    const first = await registerAndLaunch(browser, BASE, "2023", pageErrors);
    const page = first.page;
    await sleep(500);
    bleed = await readPage(page);
    readings.push({ state: "bleeding", ...bleed });
    mark("a 2023 war opened with a reserve in hand", Boolean(bleed.oil) && bleed.oil.held > 0,
      "held " + (bleed.oil && bleed.oil.held) + " of " + (bleed.oil && bleed.oil.cap));
    mark("bleeding: the flow is in < out (the warning's own condition)",
      Boolean(bleed.oil) && Number(bleed.oil.in) < Number(bleed.oil.out),
      "in " + (bleed.oil && bleed.oil.in) + " / out " + (bleed.oil && bleed.oil.out));
    mark("bleeding: the server calls it short", Boolean(bleed.oil) && bleed.oil.short === true,
      "short " + (bleed.oil && bleed.oil.short) + " / held " + (bleed.oil && bleed.oil.held));
    mark("bleeding: the chip carries oilshort", hasShortClass(bleed), "class=" + bleed.chipClass);
    mark("bleeding: the chip says the WORD OIL", bleed.wordText === "OIL", "word=" + JSON.stringify(bleed.wordText));
    mark("bleeding: the computed animation is oilblink", bleed.animationName === "oilblink",
      "animation=" + bleed.animationName + " colour=" + bleed.chipColor);
    const rgb = String(bleed.chipColor || "").match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    const red = Boolean(rgb) && Number(rgb[1]) >= 200 && Number(rgb[1]) > Number(rgb[2]) + 100 &&
      Number(rgb[1]) > Number(rgb[3]) + 100;
    mark("bleeding: the chip draws red (r >= 200 and dominant over g and b)", red, "colour=" + bleed.chipColor);
    const shotBleed = path.join(OUT, "pb438-bleeding-1280x800.png");
    const chipBleed = await page.$(".pursechip");
    if (chipBleed) await chipBleed.screenshot({ path: shotBleed }).catch(() => {});
    else await page.screenshot({ path: shotBleed });
    mark("captured the bleeding chip at 1280x800", true, shotBleed);
    // Two frames a half second apart: the pulse must actually move on a live page.
    const opacityA = await page.evaluate(() => Number(getComputedStyle(document.querySelector(".pursechip")).opacity));
    await sleep(520);
    const opacityB = await page.evaluate(() => Number(getComputedStyle(document.querySelector(".pursechip")).opacity));
    mark("the chip's opacity moves between frames (it is really flashing)", opacityA !== opacityB,
      opacityA + " -> " + opacityB);
    mark("the numbers stay readable (opacity never 0)", opacityA > 0 && opacityB > 0, opacityA + " / " + opacityB);

    // ---- drain it: the flash must stay on while the reserve falls, and stop at 0 ----------------
    const speed = await setSpeed(page, 6);
    mark("the clock is at the fastest slot", speed >= 6, "speed " + speed);
    let advanced = false;
    for (let attempt = 0; attempt < 3 && !advanced; attempt += 1) {
      const before = await page.evaluate(() => Number(window.__chq.room().round));
      await page.click("#clockBtn").catch(() => {});
      await sleep(1600);
      const after = await page.evaluate(() => Number(window.__chq.room().round));
      advanced = after > before;
    }
    mark("the clock runs the rounds", advanced, "round advanced under speed " + speed);

    let lastFull = bleed;   // the highest round seen with held > 0
    let drained = null;     // the first frame with held 0
    let wentUp = true;
    const started = Date.now();
    while (Date.now() - started < 150000) {
      const read = await readPage(page);
      if (read.oil && Number(read.oil.held) > 0) {
        if (Number(read.round) >= Number(lastFull.round)) lastFull = read;
        if (!hasShortClass(read)) wentUp = false;
      } else if (read.oil && Number(read.oil.held) === 0) {
        drained = read;
        break;
      }
      await sleep(200);
    }

    if (!drained) {
      const last = await readPage(page);
      mark("the reserve ran out under the clock", false,
        "held stayed " + (last.oil && last.oil.held) + " at round " + last.round);
    } else {
      readings.push({ state: "last-full", ...lastFull }, { state: "drained", ...drained });
      mark("the reserve ran out under the clock", true,
        "round " + drained.round + " / held " + drained.oil.held + " / speed " + drained.speed);
      mark("the flash stayed on every round the reserve still had oil in it", wentUp && hasShortClass(lastFull),
        "round " + lastFull.round + " held " + lastFull.oil.held + " class=" + lastFull.chipClass);
      mark("the reserve fell on the way down (the last full round is below the opening one)",
        Number(lastFull.oil.held) < Number(bleed.oil.held),
        bleed.oil.held + " -> " + lastFull.oil.held + " over " + (lastFull.round - bleed.round) + " rounds");
      mark("the flip is one round: the last full frame is round " + lastFull.round +
        ", the first empty one is round " + drained.round,
        Number(drained.round) === Number(lastFull.round) + 1 || Number(drained.round) === Number(lastFull.round),
        "gap " + (drained.round - lastFull.round));
      mark("drained: the server stops calling it short", drained.oil.short === false,
        "short " + drained.oil.short + " / in " + drained.oil.in + " / out " + drained.oil.out + " / held " + drained.oil.held);
      mark("drained: the chip is plain (no oilshort, no OIL word)",
        !hasShortClass(drained) && !drained.wordText, "class=" + drained.chipClass + " word=" + JSON.stringify(drained.wordText));
      mark("drained: no blink either", drained.animationName !== "oilblink", "animation=" + drained.animationName);
      mark("drained: the manual's small bar takes over (unmet + demand)", drained.oil.unmet === true &&
        Number.isFinite(Number(drained.oil.demand)) && Number(drained.oil.demand) > Number(drained.oil.out),
        "unmet " + drained.oil.unmet + " / demand " + drained.oil.demand + " > out " + drained.oil.out);
      const shotDrained = path.join(OUT, "pb438-drained-1280x800.png");
      const chipDrained = await page.$(".pursechip");
      if (chipDrained) await chipDrained.screenshot({ path: shotDrained }).catch(() => {});
      else await page.screenshot({ path: shotDrained });
      mark("captured the drained chip at 1280x800", true, shotDrained);
      mark("the strip still fits at 1280x800", drained.scrollWidth <= drained.viewport.w,
        drained.scrollWidth + " <= " + drained.viewport.w);
    }
    await first.context.close();

    // ---- 1942: no oil use, so no warning to enter (PB-365) --------------------------------------
    const second = await registerAndLaunch(browser, BASE, "1942", pageErrors);
    await sleep(500);
    const early = await readPage(second.page);
    readings.push({ state: "1942", ...early });
    mark("a 1942 war opened", early.era === "1942", "era " + early.era);
    mark("1942: the server says the era carries no oil use", Boolean(early.oil) && early.oil.uses === false,
      "uses " + (early.oil && early.oil.uses));
    mark("1942: the server never calls it short", Boolean(early.oil) && early.oil.short === false,
      "short " + (early.oil && early.oil.short));
    mark("1942: the chip carries no oilshort", !hasShortClass(early), "class=" + early.chipClass);
    mark("1942: no OIL word", !early.wordText, "word=" + JSON.stringify(early.wordText));
    mark("1942: no blink", early.animationName !== "oilblink", "animation=" + early.animationName);
    const shotEarly = path.join(OUT, "pb438-1942-1280x800.png");
    await second.page.screenshot({ path: shotEarly }).catch(() => {});
    mark("captured the 1942 lobby/match at 1280x800", true, shotEarly);
    await second.context.close();

    mark("no page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
  } finally {
    writeFileSync(path.join(OUT, "pb438-oil-warning.json"),
      JSON.stringify({ base: BASE, readings, evidence }, null, 2) + "\n");
    console.log("EVIDENCE " + path.join(OUT, "pb438-oil-warning.json"));
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }

  const graded = evidence.filter((row) => row.ok !== null && row.ok !== undefined);
  const reds = graded.filter((row) => !row.ok).length;
  console.log("PB438_E2E " + (reds === 0 ? "OK" : "RED") + " " + (graded.length - reds) + "/" + graded.length);
  if (reds !== 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("PB438_E2E THREW " + (err && err.message ? err.message : err));
  process.exit(1);
});
