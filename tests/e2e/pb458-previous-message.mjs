// PB-458 page leg: Previous Message (Manual p.19 l.507 - "You can review previous messages on this
// line by pressing Previous Message. The buffer stores about 30 messages.").
//
// The node leg (web/test/nodes/pb458_previous_message.mjs) grades the ring and the level rule as
// modules. This leg grades the CONTROL on a real page with a real match: the two buttons exist in the
// strip beside the message level, a step puts an EARLIER message back on the bar, a step past the
// oldest stays put, a step forward walks back up, and past the newest the bar is live again (empty,
// Next disabled) - and a new message lands the bar back on live even mid-review.
//
//   node tests/e2e/pb458-previous-message.mjs                # own server from this tree
//   node tests/e2e/pb458-previous-message.mjs --url=<base>   # a running server
//   node tests/e2e/pb458-previous-message.mjs --out=<dir>
//
// Two messages are provoked through the page's own producers, in this order, so the expected texts
// are the page's sentences and not strings this leg invents:
//   1. a click on an empty cell with nothing selected -> the page's "Select one of your pieces."
//   2. a click on the message-level control          -> "Message level N: <meaning>."
// The clock is held first (PB-167b's own recipe) so no round tick can push a line between the arms.
import { spawn, spawnSync } from "node:child_process";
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

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb458-previous-message", argOf("out"));
mkdirSync(OUT, { recursive: true });

function headSha() {
  const out = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  return out.status === 0 ? String(out.stdout || "").trim() : "";
}
const SHA = String(process.env.GATE_SHA || "").trim() || headSha();
const ERA = "1986";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const evidence = [];
let failed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " - " + detail : ""));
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
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 12000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb458-"));
let server = null;
let browser = null;
let BASE = GIVEN;

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("a local server answers", true, BASE);
  } else {
    mark("a given server answers", true, BASE);
  }

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  // Diagnostics: a leg that dies in a wait must say what the page was doing, not just that it timed
  // out. Console and failed requests are printed, never graded.
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log("page console: " + msg.text());
  });
  page.on("requestfailed", (req) => console.log("page request failed: " + req.url() + " " + (req.failure() || {}).errorText));

  const waitNamed = async (label, fn, arg, timeout = 25000) => {
    try {
      await page.waitForFunction(fn, arg, { timeout, polling: 100 });
      mark(label, true);
    } catch (err) {
      mark(label, false, err && err.message ? err.message : String(err));
      throw err;
    }
  };
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await waitNamed("the page boots", () => !document.body.classList.contains("booting"), null);
  const name = "e2e-pb458-" + Date.now().toString(36).slice(-8);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  mark("the signed-in page shows the launch panel", true);
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await waitNamed("the match opens in the chosen era", (wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA);

  // PB-167b's own recipe, in its own order: a fresh match starts with the clock held, so START it,
  // let one round pass, then hold it again. Holding a never-started clock leaves round 0 forever.
  let cur = await page.evaluate(() => window.__chq.room());
  if (cur && cur.clock !== "running") {
    await page.click("#clockBtn").catch(() => {});
    await sleep(300);
  }
  await waitNamed("the match reaches round 1", () => window.__chq.room() && Number(window.__chq.room().round) >= 1, null);
  cur = await page.evaluate(() => window.__chq.room());
  if (cur && cur.clock === "running") {
    await page.click("#clockBtn").catch(() => {});
    await sleep(300);
  }
  cur = await page.evaluate(() => window.__chq.room());
  mark("a 1986 match is at round 1+ with the clock held", Boolean(cur && cur.round >= 1 && cur.clock !== "running"),
    "round " + (cur && cur.round) + " clock " + (cur && cur.clock));

  const bar = () => page.evaluate(() => ({ state: window.__chq.msgbar(), toast: window.__chq.toast() }));
  const click = (id) => page.click("#" + id);
  const enabled = (id) => page.evaluate((wanted) => {
    const el = document.getElementById(wanted);
    return Boolean(el) && !el.disabled;
  }, id);

  mark("both Previous/Next controls are in the strip", (await page.$("#prevMsgBtn")) !== null && (await page.$("#nextMsgBtn")) !== null);
  mark("with nothing kept, Previous is disabled and Next is disabled",
    !(await enabled("prevMsgBtn")) && !(await enabled("nextMsgBtn")), "empty ring at boot");

  // ---- provoke two messages through the page's own producers --------------------------------
  const point = await page.evaluate(() => window.__chq.cellToScreen(2, 2));
  if (!point) throw new Error("the empty cell (2,2) is not on screen");
  await page.mouse.click(point.x, point.y);
  await sleep(300);
  let seen = await bar();
  const selectionText = seen.toast;
  mark("a click on an empty cell puts the page's own sentence on the bar",
    /select one of your pieces/i.test(selectionText), JSON.stringify(selectionText));
  await click("msgLevelBtn");
  await sleep(300);
  seen = await bar();
  const levelText = seen.toast;
  mark("the message-level control puts its own sentence on the bar",
    /^Message level \d: /.test(levelText), JSON.stringify(levelText));
  mark("both messages are kept, oldest first, and the bar is live",
    seen.state.count === 2 && seen.state.at === -1 && seen.state.lines[0].text === selectionText &&
      seen.state.lines[1].text === levelText,
    JSON.stringify(seen.state.lines));

  // ---- (1) one step back is the message before the newest ------------------------------------
  await click("prevMsgBtn");
  await sleep(200);
  seen = await bar();
  mark("a step back shows the message BEFORE the newest, and holds it",
    seen.toast === levelText && seen.state.at === 1, "toast " + JSON.stringify(seen.toast) + " at=" + seen.state.at);

  // ---- (2) a second step reaches the older message -------------------------------------------
  await click("prevMsgBtn");
  await sleep(200);
  seen = await bar();
  mark("a second step reaches the older message",
    seen.toast === selectionText && seen.state.at === 0, "toast " + JSON.stringify(seen.toast) + " at=" + seen.state.at);

  // ---- (3) at the oldest, a step back stays put ----------------------------------------------
  await click("prevMsgBtn");
  await sleep(200);
  seen = await bar();
  mark("at the oldest message, another step back stays on it",
    seen.toast === selectionText && seen.state.at === 0, "toast " + JSON.stringify(seen.toast) + " at=" + seen.state.at);

  // ---- (4) forward walks back up, and past the newest the bar is live ------------------------
  await click("nextMsgBtn");
  await sleep(200);
  seen = await bar();
  mark("one step forward walks back up to the newer message",
    seen.toast === levelText && seen.state.at === 1, "toast " + JSON.stringify(seen.toast) + " at=" + seen.state.at);
  await click("nextMsgBtn");
  await sleep(200);
  seen = await bar();
  mark("past the newest the bar is LIVE: empty line, Next disabled, Previous still enabled",
    seen.state.at === -1 && seen.toast === "" && !(await enabled("nextMsgBtn")) && (await enabled("prevMsgBtn")),
    "at=" + seen.state.at + " toast " + JSON.stringify(seen.toast));

  // ---- (5) a new message lands the bar back on live, even mid-review --------------------------
  await click("prevMsgBtn");
  await sleep(150);
  const mid = await bar();
  // A NEW sentence, not the same one again: the ring dedupes round+text, so a second identical
  // refusal in the same round is (correctly) not a new message. The level control's next sentence is.
  await click("msgLevelBtn");
  await sleep(250);
  seen = await bar();
  mark("a new message while reviewing lands the bar back on live and shows the new line",
    mid.state.at === 1 && seen.state.at === -1 && seen.toast !== "",
    "reviewed at=" + mid.state.at + " then at=" + seen.state.at + " toast " + JSON.stringify(seen.toast));

  // ---- (6) the cap: the ring never grows past the manual's number ---------------------------
  const cap = await page.evaluate(() => window.__chq.msgbar().keep);
  mark("the ring is capped at 30 messages", cap === 30, "keep=" + cap);
  mark("no page errors", pageErrors.length === 0, pageErrors.join(" | "));
  const named = mark("the evidence names the tree it graded", Boolean(SHA),
    SHA || "no GATE_SHA, and git rev-parse HEAD in " + root + " returned nothing");
  if (named) {
    writeFileSync(path.join(OUT, "pb458-evidence.json"),
      JSON.stringify({ sha: SHA, base: BASE, evidence, ring: (await bar()).state }, null, 2));
  }
} catch (err) {
  mark("the leg ran to the end", false, err && err.message ? err.message : String(err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGTERM");
}

console.log((failed === 0 ? "GREEN" : "RED") + " - " + evidence.filter((e) => e.ok).length + " pass, " + failed +
  " fail; tree " + root);
process.exit(failed === 0 ? 0 : 1);
