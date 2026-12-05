// PB-427 live leg: the player's copy on the served build - no pipeline word, no manual page cite,
// no debug control in a player's header.
//
//   node tests/e2e/pb427-copy-live.mjs                       # starts its own server on an empty store
//   tests/e2e/live-with-token.sh --url=<live> --label=pb427-copy -- \
//        node tests/e2e/pb427-copy-live.mjs --url=<live>
//
// Why it exists: PB-427's AC is "no 'extract', 'manual p.' or Debug visible to a normal signed-in
// player at 1280x800". A node test can pin the strings a helper returns; only a served host can show
// what a player's browser is actually given. So this leg reads BOTH layers:
//   - the SERVED BYTES (the document, render.mjs, paint.mjs, app.js) - the grep the ticket names;
//   - the RENDERED PAGE at 1280x800, signed in as a marked test account, including the film dialog
//     (the one player surface that carried "manual p.35, p.38" and only renders when it is opened).
// The debug control is graded as VISIBILITY, not as bytes: app.js legitimately contains the word
// (ids, helpers, storage key), so a source grep for /debug/ would be an instrument that cannot pass
// while any debug panel exists. What a player can see is the question the AC asks.
//
// Rows (EXPECTED is the whole run; a short or long run is a FAIL):
//   h1  a server answers and names its literal (/api/version);
//   c1  the served document (/) carries no "extract" and no "manual p.", and ships the toggle hidden;
//   c2  the served render.mjs builds the player's legend ("Map ...") and carries no "map extract";
//   c3  the served paint.mjs fallback sentence is player copy (no "extract");
//   c4  the served app.js keeps every "manual p." inside a comment, and carries the ?debug=1 rule;
//   d0  a marked test account registers and the board total does not move;
//   d1  the signed-in page at 1280x800 shows no "extract";
//   d2  the signed-in page shows no "manual p." - lobby, and the War films dialog opened;
//   d3  a signed-in player's header carries no visible debug control (toggle hidden, no Debug text);
//   d4  the support door still works: /?debug=1 signed in shows the toggle, panel still closed;
//   d5  0 page errors and no horizontal overflow at 1280x800 (screenshot in the evidence dir);
//   b1  the board total did not move across the whole run.
//
// What this leg cannot see: the legend's rendered position in a live match (it needs a war). The
// string itself is proven served (c2) and its node pin is web/test/nodes/unit_icons.mjs; the match
// footer's geometry is graded by the existing pb279/pb167b legs in the 66 on the shipped build.
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { baseOrExit } from "./base.mjs";
import { isLoopback, localServerEnv, registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const at = process.argv.indexOf("--" + name);
  return at >= 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith("--")
    ? process.argv[at + 1]
    : fallback;
}

// PB-506: one rule for the base (tests/e2e/base.mjs). --url wins, CHQ_BASE/E2E_URL are the
// fallbacks live-with-token.sh exports, a disagreement between them refuses (65), and a leg with
// no host named keeps its own local-server mode (required:false) instead of defaulting anywhere.
const GIVEN = baseOrExit({ required: false });
const OUT = evidenceDir("pb427-copy-live", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const EXPECTED = 12;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
let failed = 0;
let BASE = "";
let child = null;

function mark(id, label, ok, detail = "") {
  if (!ok) failed += 1;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  rows.push({ id, label, ok: Boolean(ok), detail: text.slice(0, 900) });
  console.log((ok ? "PASS " : "FAIL ") + id + " " + label + (text ? " — " + text.slice(0, 400) : ""));
  writeFileSync(path.join(OUT, "pb427-copy-live.json"), JSON.stringify({
    base: BASE || null, viewport: VIEWPORT, rows, failed, expected: EXPECTED,
    cannotSee: "the legend's rendered position in a live match (needs a war): c2 pins the served string",
  }, null, 2));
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

async function startServer(port, dataDir) {
  child = spawn(process.execPath, ["web/server/main.mjs"], {
    cwd: root,
    env: localServerEnv({
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const started = Date.now();
  while (Date.now() - started < 25000) {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/api/version");
      if (res.ok) return;
    } catch {}
    await sleep(120);
  }
  throw new Error("the server did not answer on " + port);
}

async function getText(pathname) {
  const res = await fetch(BASE + pathname, { cache: "no-store" });
  return { status: res.status, type: res.headers.get("content-type") || "", text: await res.text() };
}

async function boardTotal() {
  const res = await fetch(BASE + "/api/leaderboard", { cache: "no-store" });
  const body = await res.json().catch(() => null);
  return body ? body.total : null;
}

async function main() {
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb427-copy-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }

  // ---- host -------------------------------------------------------------------------------
  const versionRes = await getText("/api/version");
  let version = {};
  try { version = JSON.parse(versionRes.text); } catch {}
  mark("h1", "a server answers and names its literal",
    versionRes.status === 200 && Boolean(version.commit), JSON.stringify(version));

  const boardBefore = await boardTotal();

  // ---- the served bytes -------------------------------------------------------------------
  const doc = await getText("/");
  const extractInDoc = /extract/i.test(doc.text);
  const citeInDoc = /manual p\./i.test(doc.text);
  const hiddenToggle = /id="debugToggle"[^>]*class="debugtoggle hidden"/.test(doc.text);
  mark("c1", "the served document carries no \"extract\" and no \"manual p.\", and ships the toggle hidden",
    doc.status === 200 && /^text\/html/.test(doc.type) && !extractInDoc && !citeInDoc && hiddenToggle,
    JSON.stringify({ status: doc.status, bytes: doc.text.length, extractInDoc, citeInDoc, hiddenToggle }));

  const renderSrc = await getText("/render.mjs");
  mark("c2", "the served render.mjs builds the player's legend and carries no \"map extract\"",
    renderSrc.status === 200 && renderSrc.text.includes("`Map · ${seen}") && !/map extract/i.test(renderSrc.text),
    renderSrc.status + " " + renderSrc.text.length + " B");

  const paintSrc = await getText("/paint.mjs");
  mark("c3", "the served paint.mjs fallback sentence is player copy",
    paintSrc.status === 200 && /detailed map is not available here/i.test(paintSrc.text) &&
      !/map extract/i.test(paintSrc.text),
    paintSrc.status + " " + paintSrc.text.length + " B");

  const appSrc = await getText("/app.js");
  const citeLines = appSrc.text.split("\n").map((line, i) => ({ line, at: i + 1 }))
    .filter((entry) => /manual p\./i.test(entry.line));
  const codeLines = citeLines.filter((entry) => !/^\s*(\/\/|\*|\/\*)/.test(entry.line));
  mark("c4", "every \"manual p.\" in the served app.js is inside a comment, and the ?debug=1 rule is there",
    appSrc.status === 200 && codeLines.length === 0 &&
      /get\("debug"\) === "1"/.test(appSrc.text),
    JSON.stringify({ citeLines: citeLines.length, codeLines: codeLines.map((e) => e.at), bytes: appSrc.text.length }));

  // ---- a marked account, then the player's own page ---------------------------------------
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));

  const run = Date.now().toString(36).slice(-6);
  const name = "Pc" + run;
  let reg = null;
  try {
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    reg = await registerLegAccount(page, { username: name, password: "pw-pb427-" + run, base: BASE });
    if (!isLoopback(BASE)) {
      await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    }
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  } catch (err) {
    mark("d0", "a marked test account registers and the board total does not move",
      false, String(err && err.message ? err.message : err));
  }
  const boardAfterReg = await boardTotal();
  if (reg) {
    mark("d0", "a marked test account registers and the board total does not move",
      (reg.test === true || reg.local === true) && boardBefore === boardAfterReg,
      JSON.stringify({ reg: { test: reg.test, local: reg.local }, before: boardBefore, after: boardAfterReg }));
  }

  // The signed-in page, exactly what a player sees at 1280x800.
  let visible = "";
  try {
    await page.waitForSelector("#debugToggle", { state: "attached", timeout: 15000 });
    visible = await page.evaluate(() => String(document.body.innerText || ""));
  } catch (err) {
    visible = "";
  }

  mark("d1", "the signed-in page at 1280x800 shows no \"extract\"",
    visible.length > 0 && !/extract/i.test(visible),
    JSON.stringify({ chars: visible.length, hit: (visible.match(/[^\n]*extract[^\n]*/i) || [""])[0].slice(0, 200) }));

  // The film dialog is the surface that carried "manual p.35, p.38". Its note only renders for an
  // account with at least one finished war, so a fresh marked account grades the dialog's own text
  // and c4 grades the note template in the served bytes (every cite inside a comment).
  let filmText = "";
  let filmOpened = false;
  let filmErr = "";
  try {
    await page.click("#filmsBtn");
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 15000 });
    await page.waitForFunction(() => {
      const body = document.getElementById("dialogBody");
      const text = body ? String(body.innerText || "") : "";
      return text.length > 0 && !/Reading your films/.test(text);
    }, null, { timeout: 20000 });
    filmText = await page.evaluate(() => {
      const body = document.getElementById("dialogBody");
      return body ? String(body.innerText || "") : "";
    });
    filmOpened = filmText.length > 0;
    await page.evaluate(() => document.getElementById("dialogClose").click());
    await page.waitForFunction(() => document.getElementById("dialog").classList.contains("hidden"), null, { timeout: 10000 });
  } catch (err) {
    filmOpened = false;
    filmErr = String(err && err.message ? err.message : err).slice(0, 200);
  }
  const citeOnScreen = /manual p\./i.test(visible) || /manual p\./i.test(filmText);
  mark("d2", "the signed-in page and the War films dialog show no \"manual p.\"",
    filmOpened && !citeOnScreen,
    JSON.stringify({ filmOpened, filmChars: filmText.length, filmErr, citeOnScreen,
      filmSays: filmText.slice(0, 80) }));

  const debugState = await page.evaluate(() => {
    const button = document.getElementById("debugToggle");
    const panel = document.getElementById("debugPanel");
    const shown = (node) => {
      if (!node) return false;
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
    };
    const named = [...document.querySelectorAll("header *, body > button, body > div")]
      .filter((node) => String(node.textContent || "").trim() === "Debug" && shown(node))
      .map((node) => node.id || node.className || node.tagName);
    return { buttonVisible: shown(button), panelVisible: shown(panel), named, accounts: Boolean(document.getElementById("account").textContent) };
  });
  mark("d3", "a signed-in player's header carries no visible debug control",
    debugState.accounts && !debugState.buttonVisible && !debugState.panelVisible && debugState.named.length === 0,
    JSON.stringify(debugState));

  // The support door: ?debug=1 is how field support (and this leg's own siblings) still reach the wire.
  const normalShot = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  await page.screenshot({ path: path.join(OUT, "pb427-signed-in-1280x800.png") });
  let armed = null;
  try {
    await page.goto(BASE + "/?debug=1", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    armed = await page.evaluate(() => {
      const button = document.getElementById("debugToggle");
      const panel = document.getElementById("debugPanel");
      const rect = button ? button.getBoundingClientRect() : null;
      const style = button ? getComputedStyle(button) : null;
      return {
        visible: Boolean(rect && style && style.display !== "none" && style.visibility !== "hidden" && rect.width > 0),
        // PB-449: the word is written by app.js behind the door, so the armed page is the one place
        // it exists. An unarmed page has an empty button (pb340's PB449 arm grades that).
        label: button ? String(button.textContent || "").trim() : "",
        panelClosed: Boolean(panel && panel.classList.contains("hidden")),
        signedIn: Boolean(document.getElementById("account").textContent),
      };
    });
    await page.screenshot({ path: path.join(OUT, "pb427-signed-in-debug-armed-1280x800.png") });
  } catch (err) {
    armed = { error: String(err && err.message ? err.message : err) };
  }
  mark("d4", "the support door still works: /?debug=1 signed in shows the toggle, labelled Debug, panel closed",
    Boolean(armed && armed.visible && armed.label === "Debug" && armed.panelClosed && armed.signedIn),
    JSON.stringify(armed));

  const overflow = normalShot;
  mark("d5", "0 page errors and no horizontal overflow at 1280x800",
    errors.length === 0 && overflow.scroll <= overflow.inner + 1 && dotOk(visible),
    JSON.stringify({ errors, overflow }));

  function dotOk(text) {
    // A page whose body text never arrived (a failed sign-in) would pass every "no token" row.
    return String(text).includes("War films");
  }

  const boardAfter = await boardTotal();
  mark("b1", "the board total did not move across the whole run", boardBefore === boardAfter,
    JSON.stringify({ before: boardBefore, after: boardAfter }));

  await browser.close();
  child?.kill();

  const verdict = failed === 0 && rows.length === EXPECTED
    ? "PB427_COPY_LIVE OK " + rows.length + "/" + EXPECTED
    : "PB427_COPY_LIVE FAIL " + (rows.length - failed) + " passed, " + failed + " failed, " + rows.length + "/" + EXPECTED + " rows";
  console.log("\n" + verdict);
  console.log("evidence: " + OUT);
  process.exit(verdict.includes(" OK ") ? 0 : 1);
}

main().catch((err) => {
  child?.kill();
  console.log("FAIL pb427-copy-live: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});
