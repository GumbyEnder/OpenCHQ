// PB-578 AC1/AC2 witness: the peace-clock proof must survive a click whose own op lands one frame
// LATE. This probe starts its own server, opens a solo 1986 room, optionally installs the late-hold
// page (PB578_LATE_HOLD=1), and grades whichever helper PB578_HELPER names (default: the shipped
// tests/e2e/peace-wait.mjs). The mutant battery runs it three times: clean 5/5, late-hold 4/4 (must
// be red), late-hold 5/5 (must be green).
//
//   node tests/e2e/pb578-late-hold-probe.mjs
//   PB578_LATE_HOLD=1 PB578_HELPER=/tmp/peace-wait-4of4.mjs node tests/e2e/pb578-late-hold-probe.mjs
//
// The late-hold page is a WebSocket.send shim: an {op:"hold"|"run"} waits for the next animation
// frame, while the helper's {op:"sync"} goes out at once. On loopback the sync therefore reaches the
// room first, and the frame it returns still carries the PRE-click clock - the exact false pass the
// 4/4 helper made (PB-577, 13208). A helper that settles 250 ms and takes a SECOND frame sees the
// post-click state and needs one toggle; a helper that reads the first frame toggles twice.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { LOCAL_TEST_TOKEN } from "./testaccount.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HELPER_PATH = process.env.PB578_HELPER
  ? path.resolve(process.env.PB578_HELPER)
  : path.join(here, "peace-wait.mjs");
const LATE_HOLD = process.env.PB578_LATE_HOLD === "1";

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
    const env = {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
      OPENCHQ_DEBUG: "1",
      OPENCHQ_TEST_TOKEN: LOCAL_TEST_TOKEN,
    };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("server did not start: " + log)); }, 8000);
    child.stdout.on("data", (chunk) => { log += chunk.toString(); if (log.includes("OpenCHQ web shell")) { clearTimeout(timer); resolve(child); } });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

// One server frame late: the clock op is held for 120 ms, while the helper's {op:"sync"} goes out at
// once. On loopback the sync therefore reaches the room first (the page's broadcast cadence is 250 ms,
// so 120 ms is inside one frame), and the frame it returns still carries the PRE-click clock - the
// exact false pass the 4/4 helper made (PB-577, 13208). rAF alone was too early to lose that race.
async function installLateHold(page) {
  await page.evaluate(() => {
    const real = window.WebSocket.prototype.send;
    window.WebSocket.prototype.send = function lateHoldSend(data) {
      let message = null;
      try { message = JSON.parse(String(data)); } catch { /* not a JSON frame */ }
      if (message && (message.op === "hold" || message.op === "run")) {
        const socket = this;
        const timer = setTimeout(() => real.call(socket, data), 120);
        void timer;
        return undefined;
      }
      return real.call(this, data);
    };
  });
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb578hold-"));
const outDir = path.join(root, "tests", "e2e", "pb578-hold-" + new Date().toISOString().replace(/[:.]/g, "-"));
let server = null;
let browser = null;

try {
  const helper = await import(pathToFileURL(HELPER_PATH).href + "?pb578=" + Date.now());
  mark("the helper under test loads", typeof helper.ensurePeaceClock === "function", HELPER_PATH);

  const port = await freePort();
  server = await startServer(port, dataDir);
  const BASE = "http://127.0.0.1:" + port;
  mark("a local server answers", true, BASE);

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  const name = "e2e-pb578hold-" + Date.now().toString(36).slice(-8);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null, { timeout: 25000, polling: 100 });

  const opened = await helper.peaceState(page);
  mark("1986 opens inside a live peace window", Boolean(opened && opened.active), JSON.stringify(opened));
  if (LATE_HOLD) await installLateHold(page);

  // ---- the helper's verdict -----------------------------------------------------------------
  const verdict = await helper.ensurePeaceClock(page);
  mark("the helper reports running:true", verdict.running === true, JSON.stringify(verdict));
  mark("the helper's verdict carries a second frame", verdict.secondFrame === true, JSON.stringify({ firstFrame: verdict.firstFrame, secondFrame: verdict.secondFrame }));
  // The whole point of PB-578: a stale first frame must not cost a second toggle.
  mark("the helper proved the click with one toggle", Number(verdict.toggles) === 1, "toggles " + verdict.toggles);

  // ---- independent read AFTER the verdict: settle, sync, new object, read the clock ----------
  await sleep(250);
  await page.evaluate(() => { window.__clockProbe3 = window.__chq.room() || null; });
  await page.evaluate(() => window.__chq.send({ op: "sync" }));
  await page.waitForFunction(() => Boolean(window.__chq.room()) && window.__chq.room() !== window.__clockProbe3, null, { timeout: 6000, polling: 60 }).catch(() => {});
  const after = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
  mark("the clock still reads running after the verdict", after === "running", "clock " + JSON.stringify(after));

  mark("the page raised no script error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "probe.json"), JSON.stringify({
    base: BASE, at: new Date().toISOString(), helper: HELPER_PATH, lateHold: LATE_HOLD,
    failed, checks: rows.length, verdict, after, rows,
  }, null, 2));
} catch (err) {
  mark("the probe ran to the end", false, String(err && err.message ? err.message : err));
} finally {
  console.log("");
  console.log("pb578 late-hold probe: " + rows.filter((r) => r.ok).length + " passed, " + failed + " failed, " + rows.length + " checks"
    + " [" + (LATE_HOLD ? "late-hold page" : "clean page") + ", helper " + path.basename(HELPER_PATH) + "]");
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGTERM");
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
