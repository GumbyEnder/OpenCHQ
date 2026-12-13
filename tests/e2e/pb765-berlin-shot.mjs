// PB-765 page leg: the 1280x800 round-0 blue frames for 1918, 1942 and 1986, as pixels.
//
//   node tests/e2e/pb765-berlin-shot.mjs --url=http://127.0.0.1:49696 --out=<dir>
//
// The node pin (pb641_berlin_label) measures the gap: 12.5 px against the 2r (14.4 px) bar, through
// the real module and the real board payload. This leg is the PIXEL record the PM asked for (15700):
// a real page, a real socket, the lobby fit, each of the three file eras, side blue, clock held at
// round 0 - and a screenshot per era. PM 15700: "every label moves under the fan", so one era is not
// evidence; the same placer has to hold on all three capital sets.
//
// What this leg asserts is the frame's own marker set: for each era the page's `capitalLabels()` hook
// must carry exactly the era's own type-1/2 rows from `board.capitalsByEra` (the same source the
// painter reads), every one of them with a finite cell inside the board and an ink colour, and the
// canvas must be the lobby fit (3 px cell, 960x408 backing store) - a 1280x800 shot of the wrong zoom
// would not be evidence of anything. Plate legibility and separation are judged on the PNGs this leg
// writes; the geometry rule itself is pb138_ring_reserve's (1918 + 1942 sets at five scales) and the
// 1986 set's record is the third shot.
import { mkdirSync, writeFileSync, statSync } from "node:fs";
import path from "node:path";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb765-berlin-shot.mjs --url=<base url> [--out=<dir>]");
  process.exit(2);
}
const OUT = evidenceDir("pb765-berlin-shot", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ERAS = ["1918", "1942", "1986"];

const evidence = [];
let failed = 0;
function mark(step, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail });
  console.log((ok ? "PASS " : "FAIL ") + step + " :: " + JSON.stringify(detail));
  writeFileSync(path.join(OUT, "pb765-berlin-shot.json"), JSON.stringify(evidence, null, 2));
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });

try {
  // The build assertion is global: every era's shot must be of the same served SHA.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()));
    mark("build under test", Boolean(version && version.short), version);
    await context.close();
  }

  for (const era of ERAS) {
    // One fresh seat per era: the arm opens three rooms and a shared account's launch state would be
    // whatever the last era left behind.
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
    page.on("dialog", (dialog) => dialog.accept());

    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    const name = "pb765" + era + Date.now().toString(36).slice(-6);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });

    await page.evaluate(() => { try { localStorage.setItem("openchq.theme", "C"); } catch (err) { void err; } });
    await page.selectOption('#launch select[name="era"]', era);
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click('#launch button[type=submit]');
    await page.waitForFunction((want) => window.__chq.room() && String(window.__chq.room().era) === want, era,
      { timeout: 30000, polling: 100 });
    await page.evaluate(() => window.__chq.send({ op: "hold" }));
    await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().clock) === "held", null,
      { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    await page.keyboard.press("0"); // the lobby fit
    await sleep(600);

    const frame = await page.evaluate(() => window.__chq.room());
    mark(era + " held at round 0, seat blue",
      String(frame.era) === String(era) && Number(frame.round) === 0 && frame.clock === "held" && frame.you === "blue",
      { era: frame.era, round: frame.round, clock: frame.clock, you: frame.you });

    const canvas = await page.evaluate(() => {
      const el = document.querySelector("#board");
      const rect = el.getBoundingClientRect();
      return { width: el.width, height: el.height, cssWidth: Math.round(rect.width), cssHeight: Math.round(rect.height) };
    });
    // The canvas backing store is board cells x the fit's scale (320 x 136 at 3 == 960 x 408); the CSS
    // box is the 1280x800 lobby's board area (~1252 x 532). A shot of the wrong zoom would fail here.
    mark(era + ": the shot is the 1280x800 lobby fit (3 px cell, 960x408 backing store)",
      canvas.width === 960 && canvas.height === 408 && canvas.cssWidth <= 1280 && canvas.cssHeight <= 800,
      canvas);

    const { marks, want, board } = await page.evaluate((year) => {
      const payload = window.__chq.board();
      const rows = payload && payload.capitalsByEra && Array.isArray(payload.capitalsByEra[year])
        ? payload.capitalsByEra[year] : [];
      return {
        marks: window.__chq.capitalLabels(),
        want: rows.map((row) => row.name),
        board: { width: Number(payload && payload.width) || 320, height: Number(payload && payload.height) || 136 },
      };
    }, era);
    const names = marks.map((m) => m.name).sort();
    const wanted = want.slice().sort();
    mark(era + ": the frame's capital set is the era's own type-1/2 rows",
      names.length === wanted.length && JSON.stringify(names) === JSON.stringify(wanted), { names, want: wanted });
    const bad = marks.filter((m) => !Number.isFinite(Number(m.x)) || !Number.isFinite(Number(m.y)) ||
      Number(m.x) < 0 || Number(m.x) >= board.width || Number(m.y) < 0 || Number(m.y) >= board.height ||
      !/^#[0-9a-f]{6}$/i.test(String(m.color || "")));
    mark(era + ": every capital marker is on the board with an ink colour", marks.length > 0 && bad.length === 0,
      bad.length ? bad : marks);
    mark(era + ": no page errors", pageErrors.length === 0, pageErrors.slice(0, 5));

    const shot = path.join(OUT, "pb765-" + era + "-r0-blue-1280x800.png");
    await page.screenshot({ path: shot, fullPage: false });
    const bytes = statSync(shot).size;
    mark(era + ": the 1280x800 PNG is on disk", bytes > 20000, { shot, bytes });
    console.log("shot " + shot);
    await context.close();
  }
} finally {
  await browser.close();
}

console.log(failed === 0 ? "PB765_SHOT_OK" : `PB765_SHOT_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
