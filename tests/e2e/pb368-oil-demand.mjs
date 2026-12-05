// PB-368 page leg: the oil "Out" column's second bar on a REAL shortage — the demand the round
// asks for, shown separately from the oil the reserve actually supplied.
//
//   node tests/e2e/pb368-oil-demand.mjs                # starts its own server from this tree
//   node tests/e2e/pb368-oil-demand.mjs --url=<base>   # a running server
//
// manual_pages.txt l.171 (tutorial: the small bar in the "out" column): "All your reserves are gone by now (or soon will be) and a small bar has
// appeared in your 'out' column. This shows how much oil you need, as opposed to the solid bar that
// shows how much you have." p.27: "The red bar above the 'Out' oil column indicates how much oil you
// would be using if you had enough for all your units and cities."
//
// This leg does not fixture the shortage: it OPENS a real 2023 war, runs the clock at speed 6 until
// blue's reserve is actually 0 (the draw of 3000 at a 250-a-round deficit takes about twelve
// rounds), and then reads the page. So the state the screenshot shows is one the game reached.
//
// What is measured, all from the page's own view (window.__chq) and DOM:
//   1. the covered frame the match opens on: demand == out, no demand leg in either string;
//   2. the shortage frame: reserve 0, unmet true, demand > out (STRICTLY - a leg that reads equal
//      numbers has proved nothing and reds "arm vacuous");
//   3. the Economy dialogue's Stocks row prints "need <demand>" between In and Out, from the
//      server's own two figures;
//   4. the purse chip's title carries the same leg;
//   5. a 1280x800 screenshot of the shortage with the dialogue open, plus the readings to JSON.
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
const OUT = evidenceDir("pb368", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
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

// Everything this leg grades, read in one evaluate: the server's payload, the purse chip's title,
// and the Economy dialogue's Stocks rows.
async function readPage(page) {
  return page.evaluate(() => {
    const room = window.__chq.room();
    const oil = room && room.seat && room.seat.oil ? room.seat.oil : null;
    const chip = document.querySelector(".pursechip") || document.getElementById("purseChip");
    const stocks = [...document.querySelectorAll("ul.reserves li")].map((li) => (li.textContent || "").trim());
    const dialog = document.getElementById("dialog") || document.querySelector(".dialog");
    return {
      era: room ? String(room.era) : null,
      round: room ? Number(room.round) : null,
      speed: room ? Number(room.speed) : null,
      clock: room ? String(room.clock) : null,
      oil: oil ? {
        in: oil.in, out: oil.out, demand: oil.demand, supplied: oil.supplied,
        held: oil.held, cap: oil.cap, uses: oil.uses,
        unmet: oil.unmet === true, short: oil.short === true, dry: oil.dry === true,
      } : null,
      purseFuel: room && room.seat && Number.isFinite(Number(room.seat.fuel)) ? Number(room.seat.fuel) : null,
      chipTitle: chip ? String(chip.title || "") : "",
      chipText: chip ? (chip.textContent || "").trim().slice(0, 120) : null,
      stocks,
      dialogOpen: Boolean(dialog && !dialog.classList.contains("hidden")),
      viewport: { w: window.innerWidth, h: window.innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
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
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb368-"));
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

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  const name = "e2e-pb368-" + Date.now().toString(36).slice(-6);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', "2023");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "2023", null,
    { timeout: 25000, polling: 100 });
  await sleep(700);

  // ---- the covered frame: the reserve still pays the whole bill -------------------------------
  await page.click('.navbtn[data-dialog="economy"]').catch(() => {});
  await sleep(500);
  const covered = await readPage(page);
  readings.push({ state: "covered", ...covered });
  mark("the match opened on a covered reserve", Boolean(covered.oil) && covered.oil.held > 0,
    "held " + (covered.oil && covered.oil.held) + " of " + (covered.oil && covered.oil.cap));
  mark("covered: demand equals out", Boolean(covered.oil) && covered.oil.demand === covered.oil.out,
    "in " + (covered.oil && covered.oil.in) + " / out " + (covered.oil && covered.oil.out) +
    " / demand " + (covered.oil && covered.oil.demand));
  mark("covered: no second bar", Boolean(covered.oil) && covered.oil.unmet === false,
    "unmet " + (covered.oil && covered.oil.unmet));
  mark("covered: the dialogue prints no demand leg", covered.stocks.every((row) => !/\bneed\b/.test(row)),
    JSON.stringify(covered.stocks));
  mark("covered: the chip title prints no demand leg", !/\bneed\b/.test(covered.chipTitle),
    JSON.stringify(covered.chipTitle.slice(0, 160)));

  // ---- run the clock until the reserve is actually gone --------------------------------------
  await page.keyboard.press("Escape");
  await sleep(250);
  const speed = await setSpeed(page, 6);
  mark("the clock is at the fastest slot", speed >= 6, "speed " + speed);
  // The clock button is a toggle: click it, then prove the round counter actually moves (a second
  // click if the match opened already running, which would otherwise leave it paused).
  let advanced = false;
  for (let attempt = 0; attempt < 3 && !advanced; attempt += 1) {
    const before = await page.evaluate(() => Number(window.__chq.room().round));
    await page.click("#clockBtn").catch(() => {});
    await sleep(1600);
    const after = await page.evaluate(() => Number(window.__chq.room().round));
    advanced = after > before;
  }
  mark("the clock runs the rounds", advanced, "round advanced under speed " + speed);

  let starved = null;
  const started = Date.now();
  while (Date.now() - started < 120000) {
    const read = await readPage(page);
    if (read.oil && Number(read.oil.held) === 0) { starved = read; break; }
    await sleep(250);
  }
  if (!starved) {
    const last = await readPage(page);
    mark("the reserve ran out under the clock", false,
      "held stayed " + (last.oil && last.oil.held) + " at round " + last.round);
  } else {
    readings.push({ state: "starved", ...starved });
    mark("the reserve ran out under the clock", true,
      "round " + starved.round + " / held " + starved.oil.held + " / speed " + starved.speed);
    mark("starved: the readout carries a demand figure", Number.isFinite(starved.oil.demand),
      "demand " + starved.oil.demand + " / out " + starved.oil.out);
    mark("starved: demand is strictly above the supplied Out", starved.oil.demand > starved.oil.out,
      "demand " + starved.oil.demand + " > out " + starved.oil.out + " (equal would be vacuous)");
    mark("starved: demand is at least supplied", starved.oil.demand >= starved.oil.supplied,
      "demand " + starved.oil.demand + " >= supplied " + starved.oil.supplied);
    mark("starved: the server calls the state unmet", starved.oil.unmet === true,
      "unmet " + starved.oil.unmet + " / uses " + starved.oil.uses);
    mark("starved: supplied equals out (one figure, two names)", starved.oil.supplied === starved.oil.out,
      "supplied " + starved.oil.supplied + " / out " + starved.oil.out);

    // ---- the dialogue, opened on the shortage ------------------------------------------------
    await page.click('.navbtn[data-dialog="economy"]').catch(() => {});
    await sleep(700);
    const shown = await readPage(page);
    readings.push({ state: "starved-dialog", ...shown });
    const row = shown.stocks.find((text) => /^oil:/.test(text)) || "";
    mark("the dialogue's Stocks row is on the page", row.length > 0, JSON.stringify(shown.stocks));
    const want = "need " + shown.oil.demand;
    mark("the dialogue prints the demand the server sent", row.includes(want),
      "row " + JSON.stringify(row) + " wants " + JSON.stringify(want));
    mark("the dialogue still prints the supplied Out beside it", row.includes("Out " + shown.oil.out),
      "row " + JSON.stringify(row));
    mark("the demand leg sits between In and Out",
      row.indexOf("In " + shown.oil.in) < row.indexOf(want) && row.indexOf(want) < row.indexOf("Out " + shown.oil.out),
      "row " + JSON.stringify(row));
    mark("the purse chip's title carries the same leg", shown.chipTitle.includes(want),
      JSON.stringify(shown.chipTitle.slice(0, 200)));
    mark("the strip still fits at 1280x800", shown.scrollWidth <= shown.viewport.w,
      "scrollWidth " + shown.scrollWidth + " / viewport " + shown.viewport.w + "x" + shown.viewport.h);
    mark("no page errors while the reserve drained", pageErrors.length === 0,
      pageErrors.slice(0, 2).join(" | ") || "none");

    const shot = path.join(OUT, "pb368-oil-demand-shortage-1280x800.png");
    await page.screenshot({ path: shot });
    mark("captured the shortage state at 1280x800", true, shot);
  }

  await context.close();
  writeFileSync(path.join(OUT, "pb368-oil-demand.json"), JSON.stringify({ base: BASE, readings, evidence }, null, 2) + "\n");
  console.log("EVIDENCE " + path.join(OUT, "pb368-oil-demand.json"));
  await browser.close();
  if (child) child.kill("SIGTERM");
  console.log("PB368_E2E " + (failed === 0 ? "OK" : "FAILED " + failed));
  if (failed !== 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("PB368_E2E THREW " + (err && err.message ? err.message : err));
  process.exit(1);
});
