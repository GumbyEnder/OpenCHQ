// PB-828 live leg: the landing page a player actually gets - 200, its own build stamp, and no debug
// control.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<sha>] -- \
//     node tests/e2e/pb828-landing-smoke-live.mjs [--out=<dir>]
//   node tests/e2e/pb828-landing-smoke-live.mjs [--url=<host>] [--out=<dir>]   # own server when no host
//
// A landing smoke is not a war. Nothing is registered, no account is minted and no room is opened, so
// it can be run against a live host at any time without touching the ranked board - and the runner's
// BOARD read is what proves that, not the leg's promise.
//
// Rows:
//   1  GET / answers 200 with an HTML body (the host is serving the game, not a proxy page);
//   2  /api/version answers 200 and names its commit and short;
//   3  the page boots signed out: the gate is up and the footer is filled (no booting class left);
//   4  the footer's build stamp equals the served short, word for word ("build <short>"), and its
//      tooltip carries the full sha - the page and the wire name ONE build;
//   5  no Debug button: #debugToggle is hidden and carries no word (PB-449's door is ?debug=1 only);
//   6  the rendered page's visible text contains no "Debug" at all;
//   7  the control is not merely broken: /?debug=1 on the same host shows the toggle, labelled
//      "Debug", with the panel still closed. Without this row, row 5 could pass by deleting the
//      control instead of gating it;
//   8  0 page errors, one 1280x800 screenshot.
//   9  no ranked row moved. Both BOARD reads have to be NUMBERS and equal: a null read on either
//      side is RED, not a pass, because "the board was unreadable" is not "the board was unchanged"
//      (the null-passing form was measured green on a host whose /api/leaderboard answered no
//      total, room 16910 rider 1).
//
// The mutant (web/public/app.js, DEBUG_ARMED returns true) reds 5 and 6 by name and leaves 7 green:
// the door still opens, but every visitor is now standing in it. Second mutant (this file's
// readBoardTotal returns null) reds row 9 by name and leaves the landing rows green.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup, pinOrExit } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || process.env.CHQ_BASE || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb828-landing-smoke", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    const child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
    });
    let log = "";
    const timer = setTimeout(() => reject(new Error("server did not answer in 25 s: " + log)), 25000);
    child.stdout.on("data", (chunk) => { log += chunk.toString(); });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    (async () => {
      const started = Date.now();
      while (Date.now() - started < 25000) {
        try {
          const res = await fetch("http://127.0.0.1:" + port + "/api/version");
          if (res.ok) { clearTimeout(timer); resolve(child); return; }
        } catch { /* still booting */ }
        await sleep(120);
      }
    })();
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

const rows = [];
let failed = 0;
let BASE = GIVEN;
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail: String(detail === "" ? "" : detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === "" ? "" : " :: " + detail));
  writeFileSync(path.join(OUT, "pb828-landing-smoke.json"), JSON.stringify({ base: BASE, checks: rows }, null, 2));
  return Boolean(ok);
}

async function readBoardTotal() {
  try {
    const res = await fetch(BASE + "/api/leaderboard", { cache: "no-store" });
    if (!res.ok) return null;
    const body = await res.json();
    const total = body && (body.total ?? body.count);
    return Number.isFinite(Number(total)) ? Number(total) : null;
  } catch {
    return null;
  }
}

let server = null;
let browser = null;

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, mkdtempSync(path.join(tmpdir(), "openchq-pb828-e2e-")));
    BASE = "http://127.0.0.1:" + port;
    pinOrExit(BASE, "pb828-landing-smoke-live.mjs");
    mark("0: a local server answers", true, BASE);
  } else {
    mark("0: a given server answers", true, BASE);
  }

  const boardBefore = await readBoardTotal();

  // ---- 1. the host serves the game -----------------------------------------------------------
  const landing = await fetch(BASE + "/", { cache: "no-store" });
  const landingBody = await landing.text();
  const contentType = landing.headers.get("content-type") || "";
  mark("1: GET / answers 200 with an HTML body",
    landing.status === 200 && /text\/html/i.test(contentType) && landingBody.length > 2000,
    JSON.stringify({ status: landing.status, contentType, bytes: landingBody.length }));

  // ---- 2. the host names its own build -------------------------------------------------------
  const versionRes = await fetch(BASE + "/api/version", { cache: "no-store" });
  const version = await versionRes.json().catch(() => null);
  mark("2: /api/version answers 200 and names its commit and short",
    versionRes.status === 200 && Boolean(version && version.commit && version.short),
    JSON.stringify({ status: versionRes.status, version }));

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  // ---- 3. the signed-out landing page boots --------------------------------------------------
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.waitForFunction(() => {
    const line = document.getElementById("buildCommit");
    return Boolean(line) && String(line.textContent || "").trim() !== "";
  }, null, { timeout: 20000, polling: 100 });
  const gate = await page.evaluate(() => {
    const play = document.getElementById("play");
    return {
      playHidden: !play || play.classList.contains("hidden"),
      heading: String((document.querySelector("h1") || {}).textContent || "").trim(),
    };
  });
  mark("3: the signed-out landing page boots to the gate with a filled footer",
    gate.playHidden === true,
    JSON.stringify(gate));

  // ---- 4. the footer names the build the host serves ------------------------------------------
  const stamp = await page.evaluate(() => {
    const line = document.getElementById("buildCommit");
    return line ? { text: String(line.textContent || "").trim(), title: String(line.getAttribute("title") || "") } : null;
  });
  const wantText = "build " + String(version && version.short);
  mark("4: the page's build stamp equals /api/version's short, and its tooltip carries the full sha",
    Boolean(stamp) && stamp.text === wantText && stamp.title === String(version && version.commit),
    JSON.stringify({ stamp, wantText, wantTitle: version && version.commit }));

  // ---- 5 and 6. no debug control, and no debug word -----------------------------------------
  const debug = await page.evaluate(() => {
    const button = document.getElementById("debugToggle");
    const panel = document.getElementById("debugPanel");
    const visible = (el) => Boolean(el) && !el.classList.contains("hidden") && el.getBoundingClientRect().width > 0;
    return {
      exists: Boolean(button),
      hidden: button ? button.classList.contains("hidden") : null,
      visible: visible(button),
      text: button ? String(button.textContent || "").trim() : null,
      title: button ? String(button.getAttribute("title") || "") : null,
      panelHidden: panel ? panel.classList.contains("hidden") : null,
      bodyHasWord: /Debug/i.test(document.body.innerText || ""),
      bodyText: (document.body.innerText || "").slice(0, 400),
    };
  });
  mark("5: a public landing page shows no Debug button - the toggle is hidden and carries no word",
    debug.visible === false && debug.text === "" && debug.title === "",
    JSON.stringify(debug));
  mark("6: the rendered page's visible text contains no \"Debug\"",
    debug.bodyHasWord === false, JSON.stringify({ bodyHasWord: debug.bodyHasWord }));

  const shot = path.join(OUT, "01-landing.png");
  await page.screenshot({ path: shot });

  // ---- 7. the door still opens (the control is gated, not deleted) ---------------------------
  const doorPage = await context.newPage();
  const doorErrors = [];
  doorPage.on("pageerror", (err) => doorErrors.push(String(err)));
  await doorPage.goto(BASE + "/?debug=1", { waitUntil: "domcontentloaded" });
  await doorPage.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await doorPage.waitForFunction(() => {
    const button = document.getElementById("debugToggle");
    return Boolean(button) && !button.classList.contains("hidden") && String(button.textContent || "").trim() !== "";
  }, null, { timeout: 15000, polling: 100 });
  const door = await doorPage.evaluate(() => {
    const button = document.getElementById("debugToggle");
    const panel = document.getElementById("debugPanel");
    return {
      visible: Boolean(button) && !button.classList.contains("hidden") && button.getBoundingClientRect().width > 0,
      text: button ? String(button.textContent || "").trim() : null,
      panelHidden: panel ? panel.classList.contains("hidden") : null,
    };
  });
  mark("7: /?debug=1 still opens the support door - toggle visible, labelled Debug, panel closed",
    door.visible === true && door.text === "Debug" && door.panelHidden === true,
    JSON.stringify(door));
  await doorPage.close();

  // ---- 8. nothing broke ---------------------------------------------------------------------
  mark("8: 0 page errors on the landing page (and on the support door)",
    pageErrors.length === 0 && doorErrors.length === 0,
    JSON.stringify({ landing: pageErrors, door: doorErrors }));

  const boardAfter = await readBoardTotal();
  // Rider 1 (room 16910 / 16895): a null on either side is RED. An unreadable board is not an
  // unchanged board, and the old `=== null ||` form passed a host that answered no total.
  const boardRead = boardBefore !== null && boardAfter !== null;
  mark("9: no ranked row moved - this leg registers no account and opens no room",
    boardRead && boardBefore === boardAfter,
    JSON.stringify({ before: boardBefore, after: boardAfter, read: boardRead }));

  writeFileSync(path.join(OUT, "pb828-shots.json"), JSON.stringify({ shots: [shot] }, null, 2));
  await context.close();
} catch (err) {
  mark("leg threw", false, err && err.stack ? err.stack : String(err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) {
    server.kill("SIGTERM");
    await sleep(600);
  }
}

const verdict = failed === 0 ? "PASS" : "FAIL";
writeFileSync(path.join(OUT, "pb828-verdict.json"), JSON.stringify({ base: BASE, verdict, failed, passed: rows.length - failed, rows }, null, 2));
console.log("pb828 leg: " + verdict + " (" + (rows.length - failed) + " passed, " + failed + " failed) — " + OUT);
process.exit(failed === 0 ? 0 : 1);
