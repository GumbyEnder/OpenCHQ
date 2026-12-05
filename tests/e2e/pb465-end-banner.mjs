// PB-465 live/page leg (PM 11913): the end banner reads the ORIGINAL's sentences, per seat.
//
// The node pin (web/test/nodes/pb465_end_sentences.mjs) proves the producer and the Log rows on a
// fake-peer lobby. Only a page can prove the BANNER: `#result` is painted from the room frame's
// `end` array by sayResult(), with the shared fact sentence underneath on a second line.
//
// What this leg plays:
//   1. two throwaway accounts open a HUMAN 1986 match, blue and red each holding a seat;
//   2. blue presses Resign and accepts the confirm;
//   3. blue's banner must read exactly "We resigned" then "Our noble quest was lost!", and red's must
//      read "Opponent resigned" then "We triumphed over villainy!", each with the server's shared
//      sentence ("Blue resigned. Red wins.") underneath;
//   4. neither page may show the other seat's resign sentence;
//   5. both Log panels must carry the same three rows in that order;
//   6. neither page throws.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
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
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
let BASE = "";
const OUT = evidenceDir("pb465-end-banner", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
mkdirSync(OUT, { recursive: true });

const RESIGNED = "We resigned";
const OPPONENT_RESIGNED = "Opponent resigned";
const TRIUMPHED = "We triumphed over villainy!";
const LOST = "Our noble quest was lost!";
const SHARED = "Blue resigned. Red wins.";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
let failed = 0;
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ label, ok: Boolean(ok), detail: String(detail).slice(0, 1200) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === "" ? "" : " — " + String(detail).slice(0, 400)));
  writeFileSync(path.join(OUT, "pb465-end-banner.json"), JSON.stringify({ base: BASE, rows }, null, 2));
  return Boolean(ok);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => { const p = probe.address().port; probe.close(() => resolve(p)); });
  });
}

async function waitFor(fn, label, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await sleep(120);
  }
  console.log("TIMEOUT " + label);
  return false;
}

const snapshot = (page) => page.evaluate(() => ({
  line: window.__chq.result(),
  over: Boolean(window.__chq.room() && window.__chq.room().over),
  end: window.__chq.room() && Array.isArray(window.__chq.room().end) ? window.__chq.room().end : null,
  note: window.__chq.room() ? window.__chq.room().note : null,
  log: (window.__chq.log() || []).map((row) => String(row && row.text || "")),
  breaks: document.getElementById("result")
    ? String(getComputedStyle(document.getElementById("result")).whiteSpace)
    : null,
}));

async function register(page, name) {
  await page.goto(BASE + "/");
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  await registerLegAccount(page, {
    username: name,
    password: "pb465-Passw0rd-" + Math.floor(Math.random() * 1e6),
    base: BASE,
  });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
}

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  if (!GIVEN) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb465-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (data) => process.stderr.write("[server] " + data));
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    let up = false;
    while (Date.now() - started < 20000) {
      try { const res = await fetch(BASE + "/"); if (res.ok) { up = true; break; } } catch {}
      await sleep(100);
    }
    mark("a local server answers on its own port", up, BASE);
  } else {
    BASE = GIVEN;
    mark("using the given host", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const blueCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const redCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const blue = await blueCtx.newPage();
  const red = await redCtx.newPage();
  const pageErrors = [];
  for (const page of [blue, red]) page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  const stamp = Date.now().toString(36);
  const blueName = "pb465b" + stamp;
  const redName = "pb465r" + stamp;

  try {
    await register(red, redName);
    await sleep(400);
    await register(blue, blueName);
    await sleep(1200);
    await blue.selectOption('#launch select[name="era"]', "1986");
    await blue.selectOption('#launch select[name="side"]', "blue");
    const invited = await waitFor(async () => blue.evaluate((who) => {
      const row = [...document.querySelectorAll("#people li.person")]
        .find((li) => (li.querySelector("span") || {}).textContent === who);
      const button = row && row.querySelector("button");
      if (!button) return false;
      button.click();
      return true;
    }, redName), "the Invite row for " + redName, 30000);
    mark("blue found red and pressed Invite", invited, redName);
    if (!invited) throw new Error("no invite row for " + redName);
    await red.waitForSelector("#invites .invite button", { timeout: 20000 });
    await red.evaluate(() => {
      const button = [...document.querySelectorAll("#invites .invite button")].find((b) => /accept/i.test(b.textContent));
      (button || document.querySelector("#invites .invite button")).click();
    });
    const inRoom = (page, side) => waitFor(async () => {
      const state = await page.evaluate(() => Boolean(window.__chq.room() && window.__chq.room().seat));
      if (!state) return false;
      return page.evaluate((want) => Boolean(window.__chq.room() && window.__chq.room().you === want), side);
    }, "seat " + side, 25000);
    mark("both seats hold the match", (await inRoom(blue, "blue")) && (await inRoom(red, "red")));

    // ---- resign from blue ------------------------------------------------------------------
    blue.once("dialog", (dialog) => dialog.accept());
    await blue.click("#resignBtn");
    const over = await waitFor(async () => (await snapshot(blue)).over, "the resignation to land", 25000);
    mark("the resignation ended the war", over);
    await sleep(600);

    const b = await snapshot(blue);
    const r = await snapshot(red);

    // The banner is THREE lines: the seat's own two sentences, then the shared fact sentence, which
    // this build prints with its capital list appended (resultNote + "Capitals: ..."). So the shared
    // line is graded by prefix, and the two end sentences by exact equality.
    const lines = (text) => String(text || "").split("\n");
    const bl = lines(b.line);
    const rl = lines(r.line);
    mark("blue's banner reads 'We resigned' then 'Our noble quest was lost!'",
      bl[0] === RESIGNED && bl[1] === LOST, JSON.stringify(bl));
    mark("red's banner reads 'Opponent resigned' then 'We triumphed over villainy!'",
      rl[0] === OPPONENT_RESIGNED && rl[1] === TRIUMPHED, JSON.stringify(rl));
    mark("blue's banner carries the shared sentence underneath",
      bl.length >= 3 && bl[2].startsWith(SHARED), JSON.stringify(bl));
    mark("red's banner carries the shared sentence underneath",
      rl.length >= 3 && rl[2].startsWith(SHARED), JSON.stringify(rl));
    mark("blue never reads the observer's sentence", b.line.includes(OPPONENT_RESIGNED) === false, JSON.stringify(bl));
    mark("red never reads the resigner's own sentence", r.line.includes(RESIGNED) === false, JSON.stringify(rl));
    mark("the banner is painted with real line breaks (white-space: pre-line)",
      /pre-line/.test(String(b.breaks)), String(b.breaks));
    mark("the room frame carries blue's own two lines",
      JSON.stringify(b.end) === JSON.stringify([RESIGNED, LOST]), JSON.stringify(b.end));
    mark("the room frame carries red's own two lines",
      JSON.stringify(r.end) === JSON.stringify([OPPONENT_RESIGNED, TRIUMPHED]), JSON.stringify(r.end));

    const tail = (snap) => snap.log.slice(-3);
    mark("blue's Log carries resign, outcome, then the shared row",
      JSON.stringify(tail(b)) === JSON.stringify([RESIGNED, LOST, SHARED]), JSON.stringify(tail(b)));
    mark("red's Log carries the opponent's resign, outcome, then the shared row",
      JSON.stringify(tail(r)) === JSON.stringify([OPPONENT_RESIGNED, TRIUMPHED, SHARED]), JSON.stringify(tail(r)));

    // ---- a reload keeps the same banner ------------------------------------------------------
    await blue.reload({ waitUntil: "domcontentloaded" });
    await blue.waitForFunction(() => Boolean(window.__chq.room()), null, { timeout: 25000, polling: 120 });
    await sleep(500);
    const back = await snapshot(blue);
    mark("a reload paints the same banner",
      lines(back.line)[0] === RESIGNED && lines(back.line)[1] === LOST &&
      lines(back.line)[2].startsWith(SHARED), JSON.stringify(lines(back.line)));

    mark("neither page threw", pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 3)));
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }

  console.log("");
  console.log((failed === 0 ? "PB465_E2E OK" : "PB465_E2E FAIL") + " — " +
    (rows.length - failed) + "/" + rows.length + " checks, " + pageErrors.length + " page error(s)");
  console.log("  evidence " + OUT);
  if (failed) process.exitCode = 1;
}

await main();
