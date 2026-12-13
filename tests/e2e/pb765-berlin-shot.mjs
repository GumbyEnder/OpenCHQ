// PB-765 page leg: the 1280x800, 1918, round-0, blue frame draws Berlin's name beside its ring.
//
//   node tests/e2e/pb765-berlin-shot.mjs --url=http://127.0.0.1:49696 --out=<dir>
//
// The node pin (pb641_berlin_label) measures the gap: 12.5 px against the 2r (14.4 px) bar, through
// the real module and the real board payload. This leg is the PIXEL record the PM asked for: a real
// page, a real socket, the lobby fit, era 1918, side blue, clock held at round 0 - and a screenshot.
// It asserts the frame's own marker set carries London, Berlin and Paris (the reported drop) and that
// the board canvas is the lobby fit (scale 3) - a 1280x800 shot of the wrong zoom would not be
// evidence of anything.
import { mkdirSync, writeFileSync } from "node:fs";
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
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
page.on("dialog", (dialog) => dialog.accept());

const room = () => page.evaluate(() => window.__chq.room());
const labels = () => page.evaluate(() => window.__chq.capitalLabels());

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()));
  mark("build under test", Boolean(version && version.short), version);

  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "pb765" + Date.now().toString(36).slice(-8);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    mark("registered", true, name);
  } else {
    mark("signed in", true, "session");
  }

  await page.evaluate(() => { try { localStorage.setItem("openchq.theme", "C"); } catch (err) { void err; } });
  await page.selectOption('#launch select[name="era"]', "1918");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1918", null,
    { timeout: 30000, polling: 100 });
  await page.evaluate(() => window.__chq.send({ op: "hold" }));
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().clock) === "held", null,
    { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.keyboard.press("0"); // the lobby fit
  await sleep(600);

  const frame = await room();
  mark("1918 held at round 0, seat blue",
    String(frame.era) === "1918" && Number(frame.round) === 0 && frame.clock === "held" && frame.you === "blue",
    { era: frame.era, round: frame.round, clock: frame.clock, you: frame.you });

  const canvas = await page.evaluate(() => {
    const el = document.querySelector("#board");
    const rect = el.getBoundingClientRect();
    return { width: el.width, height: el.height, cssWidth: Math.round(rect.width), cssHeight: Math.round(rect.height) };
  });
  // The canvas backing store is board cells x the fit's scale (320 x 136 at 3 == 960 x 408); the CSS
  // box is the 1280x800 lobby's board area (~1252 x 532). A shot of the wrong zoom would fail here.
  mark("the shot is the 1280x800 lobby fit (3 px cell, 960x408 backing store)",
    canvas.width === 960 && canvas.height === 408 && canvas.cssWidth <= 1280 && canvas.cssHeight <= 800,
    canvas);

  const marks = await labels();
  const names = marks.map((m) => m.name);
  mark("the frame's capital set is London, Berlin, Paris",
    names.length === 3 && ["London", "Berlin", "Paris"].every((n) => names.includes(n)), names);
  const berlin = marks.find((m) => m.name === "Berlin");
  mark("Berlin's marker is still on 161,30 (the reported ring)", Boolean(berlin) &&
    Number(berlin.x) === 161 && Number(berlin.y) === 30, berlin || null);
  mark("no page errors", pageErrors.length === 0, pageErrors.slice(0, 5));

  const shot = path.join(OUT, "pb765-1918-r0-blue-1280x800.png");
  await page.screenshot({ path: shot, fullPage: false });
  console.log("shot " + shot);
} finally {
  await browser.close();
}

console.log(failed === 0 ? "PB765_SHOT_OK" : `PB765_SHOT_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
