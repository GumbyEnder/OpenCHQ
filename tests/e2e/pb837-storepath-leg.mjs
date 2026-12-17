// PB-837 storepath leg: the end of a match survives a SERVER RESTART, not just a page reload.
//
//   node tests/e2e/pb837-storepath-leg.mjs                 # starts its own server
//   node tests/e2e/pb837-storepath-leg.mjs --out=<dir>
//
// The card (16983 ruling 2) asks: drop the end fields from the store, restart the local server
// (never the live service), reload - the end line must go red, and green when restored. pb199's
// reload is a page.reload() against the LIVE process: the reconnect re-attaches the in-memory room
// (holdRoom/seatView) and never round-trips the store, so a store mutation is invisible to it.
// This leg adds the missing instrument: resign -> SIGTERM (the drain writes every room row,
// main.mjs:803-822) -> restart the SAME port and data dir -> reload -> the room must come back
// from the STORE with its end intact.
//
// Arms (1280x800):
//   (s0a/s0b) sanity: the over frame is reached and carries the end line BEFORE the restart;
//   (s1) the room survives the restart under its own id;
//   (s2) the end line survives the restart byte-for-byte;
//   (s3) the room's note is still the fact sentence;
//   (s4) the clock is still held;
//   (s5) Resign and the clock are still disabled;
//   (s6) the result payload (reason/by/winner) survives;
//   no page errors.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const OUT = evidenceDir("pb837-storepath", argOf("out"));
const SENTENCE = "Blue resigned. Red wins.";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail: detail === undefined ? "" : String(detail).slice(0, 1200) });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + (detail === undefined ? "" : String(detail).slice(0, 400)));
  writeFileSync(path.join(OUT, "pb837-storepath.json"), JSON.stringify({ evidence }, null, 2));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => { const p = probe.address().port; probe.close(() => resolve(p)); });
  });
}

// One read of everything the arms grade, in ONE evaluate so the numbers describe one frame.
const snapshot = (page) => page.evaluate(() => {
  const room = window.__chq.room();
  const log = window.__chq.log();
  const clockBtn = document.getElementById("clockBtn");
  const resignBtn = document.getElementById("resignBtn");
  return {
    id: room ? room.id : null,
    over: room ? Boolean(room.over) : null,
    clock: room ? room.clock : null,
    note: room ? room.note : null,
    result: room && room.result ? { reason: room.result.reason, by: room.result.by ?? null, winner: room.result.winner ?? null } : null,
    line: window.__chq.result(),
    logCount: log.length,
    clockDisabled: clockBtn ? clockBtn.disabled : null,
    resignDisabled: resignBtn ? resignBtn.disabled : null,
  };
});

let BASE = "";

async function startServer(port, dataDir) {
  const child = spawn(process.execPath, ["web/server/main.mjs"], {
    cwd: root,
    env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const started = Date.now();
  while (Date.now() - started < 25000) {
    try { const res = await fetch(BASE + "/api/version"); if (res.ok) return child; } catch { /* still booting */ }
    await sleep(120);
  }
  child.kill("SIGKILL");
  throw new Error("server did not answer within 25 s");
}

// SIGTERM is the deploy path: the drain writes every room row (lobby.flushAll) and exits.
async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  const timeout = sleep(8000).then(() => "timeout");
  const outcome = await Promise.race([exited, timeout]);
  if (outcome === "timeout") {
    child.kill("SIGKILL");
    await Promise.race([exited, sleep(3000)]);
  }
}

async function signIn(page, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  await registerLegAccount(page, { username: name, password: password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
}

async function openMatch(page) {
  await page.selectOption('#launch select[name="era"]', "1942");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click("#launch button[type=submit]");
  await page.waitForFunction(() => window.__chq.room() && window.__chq.room().mode === "bot", null, { timeout: 30000, polling: 100 });
  await sleep(400);
}

async function main() {
  const { chromium } = await loadPlaywright();

  const port = await freePort();
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb837-page-"));
  BASE = "http://127.0.0.1:" + port;
  let child = await startServer(port, dataDir);
  mark("a local server answers", true, BASE + " data " + dataDir);

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const tag = Date.now().toString(36).slice(-5);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));

  try {
    await signIn(page, "P837" + tag, "pw-837-" + tag);
    await openMatch(page);
    const fresh = await snapshot(page);
    mark("a solo 1942 war is open", Boolean(fresh.id) && fresh.over === false, JSON.stringify({ id: fresh.id, clock: fresh.clock }));

    // ---- resign -------------------------------------------------------------------------
    page.once("dialog", (dialog) => dialog.accept());
    await page.evaluate(() => document.getElementById("resignBtn").click());
    const overOk = await (async () => {
      const start = Date.now();
      while (Date.now() - start < 12000) {
        const snap = await snapshot(page);
        if (snap.over) return snap;
        await sleep(120);
      }
      return null;
    })();
    mark("(s0a) the resign reaches the over frame", Boolean(overOk), overOk ? overOk.line : "no over frame within 12 s");
    const before = overOk || await snapshot(page);
    mark("(s0b) the end line is on the page before the restart", before.line.includes(SENTENCE), JSON.stringify(before.line));

    // ---- restart: SIGTERM drain writes the store, the same port and data dir come back ----
    await stopServer(child);
    mark("the server drained and exited", child.exitCode !== null, "exit " + child.exitCode);
    child = await startServer(port, dataDir);
    mark("the server answered again after the restart", true, BASE);

    // The page reconnects by itself (the drain said so), but this leg forces the frame read:
    // a reload is a fresh boot, and the welcome frame must carry the room back from the store.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    let back = true;
    try {
      await page.waitForFunction(() => Boolean(window.__chq.room()), null, { timeout: 30000, polling: 120 });
    } catch {
      back = false;
    }
    await sleep(700);
    mark("(s0c) the room frame comes back after the restart", back, back ? "room frame present" : "no room frame within 30 s");
    if (!back) {
      mark("(s1)-(s6) skipped: the room never came back", false, "no room frame");
    } else {
      const after = await snapshot(page);
      mark("(s1) the room survives the restart under its own id", Boolean(after.id) && after.id === before.id, JSON.stringify({ before: before.id, after: after.id }));
      mark("(s2) the end line survives the restart byte-for-byte", after.line === before.line && after.line.includes(SENTENCE), JSON.stringify({ before: before.line, after: after.line }));
      mark("(s3) the note survives the restart", after.note === SENTENCE, JSON.stringify(after.note));
      mark("(s4) the clock is still held", after.clock === "held", JSON.stringify(after.clock));
      mark("(s5) both controls are still disabled", after.clockDisabled === true && after.resignDisabled === true, JSON.stringify({ clock: after.clockDisabled, resign: after.resignDisabled }));
      mark("(s6) the result payload survives",
        Boolean(after.result) && after.result.reason === "resignation" && after.result.by === "blue" && after.result.winner === "red",
        JSON.stringify(after.result));
    }

    mark("no page errors", errors.length === 0, JSON.stringify(errors));
  } finally {
    await browser.close().catch(() => {});
    await context.close().catch(() => {});
    await stopServer(child);
  }

  console.log(failed === 0 ? "PB837_STOREPATH_OK " + evidence.length + "/0/" + evidence.length : "PB837_STOREPATH_RED " + failed + "/" + evidence.length);
  process.exit(failed === 0 ? 0 : 1);
}

await main();