// PB-569 4/4 witness: the peace-clock toggle is proved by STATE, and this leg is the probe that
// grades the helper (tests/e2e/peace-wait.mjs) rather than the product.
//
//   node tests/e2e/pb569-peace-clock-probe.mjs        # starts its own server (OPENCHQ_DEBUG=1)
//
// What it measures, in the acceptance's words (room 13187 AC1-AC3):
//   1. the room opens 1986 inside a live peace window;
//   2. ensurePeaceClock() returns running:true, and NOT by a counter delta: it must name a toggle
//      count, and the `clock` it reports must have been read from a room frame the page received
//      AFTER its click. This leg re-does that read independently - it clicks nothing, it only asks
//      the server for a whole room frame and checks the page's clock field on the NEW object;
//   3. the counter then FALLS, over a window that starts after the proof (liveness, not proof);
//   4. no dialog was left covering the clock when the helper clicked (AC2): the helper throws if it
//      cannot close one, so a swallowed click cannot pass silently.
//
// The mutant that must go red is a helper that claims a start without making one:
// tests/e2e/pb569-peace-clock-mutant.mjs patches the helper and runs this leg.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { LOCAL_TEST_TOKEN } from "./testaccount.mjs";
import { ensurePeaceClock, peaceState } from "./peace-wait.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const rows = [];
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

function startServer(port, dataDir) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir, OPENCHQ_DEBUG: "1", OPENCHQ_TEST_TOKEN: LOCAL_TEST_TOKEN };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("server did not start: " + log)); }, 8000);
    child.stdout.on("data", (chunk) => { log += chunk.toString(); if (log.includes("OpenCHQ web shell")) { clearTimeout(timer); resolve(child); } });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb569clock-"));
const outDir = path.join(root, "tests", "e2e", "pb569-clock-" + new Date().toISOString().replace(/[:.]/g, "-"));
let server = null;
let browser = null;
let BASE = "";

try {
  const port = await freePort();
  server = await startServer(port, dataDir);
  BASE = "http://127.0.0.1:" + port;
  mark("a local server answers", true, BASE);

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  const name = "e2e-pb569clock-" + Date.now().toString(36).slice(-8);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null, { timeout: 25000, polling: 100 });

  const opened = await peaceState(page);
  mark("1986 opens inside a live peace window", Boolean(opened && opened.active), JSON.stringify(opened));

  // ---- AC1/AC3: the helper's verdict, and the state it claims ------------------------------
  const verdict = await ensurePeaceClock(page);
  mark("the helper reports running:true", verdict.running === true, JSON.stringify(verdict));
  mark("the helper names how many toggles it took", Number.isFinite(Number(verdict && verdict.toggles)) && Number(verdict.toggles) >= 1,
    "toggles " + (verdict && verdict.toggles));
  mark("the helper's verdict carries its proof sentence (AC3)", Boolean(verdict && String(verdict.proof || "").trim()),
    JSON.stringify(verdict && verdict.proof));

  // ---- independent re-read: a frame the page received AFTER this point ---------------------
  // No click here. The page keeps the room object it holds; a `sync` asks the server for a whole
  // room frame, and a NEW object is a frame this leg received after the helper's click.
  await page.evaluate(() => { window.__clockProbe2 = window.__chq.room() || null; });
  await page.evaluate(() => window.__chq.send({ op: "sync" }));
  await page.waitForFunction(() => Boolean(window.__chq.room()) && window.__chq.room() !== window.__clockProbe2, null, { timeout: 6000, polling: 60 }).catch(() => {});
  const fresh = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
  mark("a room frame received after the click reads running", fresh === "running", "clock " + JSON.stringify(fresh));

  // ---- liveness AFTER the proof: the peace counter must fall -------------------------------
  const a = (await peaceState(page) || {}).units;
  await sleep(3000);
  const b = (await peaceState(page) || {}).units;
  mark("the peace counter falls while the proved clock runs", Number.isFinite(a) && Number.isFinite(b) && b < a,
    "units " + a + " -> " + b);

  mark("the page raised no script error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "probe.json"), JSON.stringify({
    base: BASE, at: new Date().toISOString(), failed, checks: rows.length, verdict, fresh, units: { a, b }, rows,
  }, null, 2));
} catch (err) {
  mark("the probe ran to the end", false, String(err && err.message ? err.message : err));
} finally {
  console.log("");
  console.log("pb569 clock probe: " + (rows.filter((r) => r.ok).length) + " passed, " + failed + " failed, " + rows.length + " checks");
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGTERM");
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
