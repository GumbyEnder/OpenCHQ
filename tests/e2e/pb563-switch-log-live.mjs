// PB-563 live leg: the city-switch sentence outlives the toast.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<served literal>] -- \
//     node tests/e2e/pb563-switch-log-live.mjs
//
// One 1986 Blue room on the served build:
//   1. the deal opens in the mandatory peace, and the clock runs;
//   2. the window is spent through its own door (Begin Hostilities), because a 1986 nuke is refused
//      while the cold war is on;
//   3. one click on a legal foreign city launches a nuke;
//   4. the seat Log (room().log, the server's own lines) gains ONE "N cities switched after the
//      strike: ..." row that names cities;
//   5. the flash line (toast) is allowed to time out, and the Log row is STILL there afterwards -
//      that is the card: the sentence is recallable, not only flashing.
//
// The leg grades the served literal, not a candidate: --expect is re-read from /api/version here.
// Evidence lands in $PB563_OUT or local/evidence/pb563-switch-log.
import fs from "node:fs";
import path from "node:path";

import { baseOrExit } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";

import { pinAtStartup } from "./pin.mjs";

const pinned = await pinAtStartup(import.meta.url);

const BASE = baseOrExit();
const EXPECT = process.env.CHQ_EXPECT || "";
const OUT = evidenceDir("pb563-switch-log", process.env.PB563_OUT || "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const SWITCH_LINE = /^\d+ cit(y|ies) switched after the strike: .+\.$/;

let failed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}

// PB-560: the served literal comes from the module-head pin (pin.mjs), which already refused a
// mismatch with both shas; this leg does not fetch /api/version a second time.
const served = String(pinned || "");
console.log("served", served, "expect", EXPECT || "(none)");

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String((e && e.message) || e)));

// The seat's Log as the PLAYER reads it: the page's own buffer, which merges both the room
// snapshot and every live {op:"log"} frame. `room().log` is only the last FULL room frame (deltas
// carry no log), so a round delivered as a delta never shows there - the trap PB-226 named.
const seatLog = () => page.evaluate(() => {
  const rows = window.__chq.log() || [];
  return rows.map((row) => (row && typeof row === "object" ? row : { text: String(row) }));
});
const toast = () => page.evaluate(() => window.__chq.toast());
const switchRows = async () => (await seatLog()).filter((row) => SWITCH_LINE.test(String(row.text || "").trim()));
const peaceOf = () => page.evaluate(() => {
  const r = window.__chq.room() || {};
  const p = r.peace || null;
  return { round: r.round, clock: r.clock, over: r.over, active: p ? p.active : null, canResume: p ? p.canResume : null };
});

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (!signedIn) {
    const name = "pb563" + Date.now().toString(36).slice(-8);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    await registerLegAccount(page, { username: name, password, base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    console.log("registered live test account", name);
  }

  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null,
    { timeout: 30000, polling: 100 });

  const deal = await peaceOf();
  mark("the 1986 room opens in the cold war with a live window",
    deal.active === true && deal.canResume === false, JSON.stringify(deal));

  for (let i = 0; i < 10; i += 1) {
    const cur = await page.evaluate(() => (window.__chq.room() || {}).clock);
    if (cur === "running") break;
    await page.click("#clockBtn").catch(() => {});
    await sleep(500);
  }
  mark("the clock is running", (await peaceOf()).clock === "running");

  // ---- the peace is spent through its own door -----------------------------------------------
  let resumed = false;
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    const state = await peaceOf();
    if (state.active !== true) { resumed = true; break; }
    if (state.canResume === true) {
      await page.click('#nav button[data-dialog="war"]').catch(() => {});
      await sleep(300);
      await page.evaluate(() => {
        const box = document.getElementById("dialog");
        const button = box ? [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities") : null;
        if (button && !button.disabled) button.click();
      });
      await sleep(1200);
      if ((await peaceOf()).active !== true) { resumed = true; break; }
    }
    await sleep(1000);
  }
  await page.keyboard.press("Escape").catch(() => {});
  mark("the mandatory peace was spent through Begin Hostilities", resumed, JSON.stringify(await peaceOf()));

  // ---------------------------------------------------------------- candidates
  const room0 = await page.evaluate(() => window.__chq.room() || {});
  const caps = Object.values(room0.capitals || {}).filter(Boolean);
  const far = (s) => caps.every((c) => Math.abs(Number(c.x) - Number(s.x)) > 5 || Math.abs(Number(c.y) - Number(s.y)) > 5);
  const candidates = (room0.sites || [])
    .filter((s) => s.kind === "city" && s.owner !== "blue" && far(s))
    .slice(0, 25);
  mark("the seat view carries foreign cities clear of the capitals", candidates.length > 0, candidates.length + " candidates");

  async function armNuke() {
    await page.click('.navbtn[data-dialog="kit"]').catch(() => {});
    await sleep(300);
    return page.evaluate(() => {
      const btn = [...document.querySelectorAll(".shop.tools button.buy")].find((b) => b.textContent.trim() === "Nuke");
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    });
  }
  async function clickCell(cell) {
    const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    if (!pt) return false;
    await page.mouse.click(pt.x, pt.y);
    await sleep(700);
    return true;
  }

  let fired = null;
  const attempts = [];
  for (const site of candidates) {
    if (!(await armNuke())) { attempts.push({ cell: { x: site.x, y: site.y }, result: "the Nuke button would not arm" }); break; }
    if (!(await clickCell({ x: site.x, y: site.y }))) { attempts.push({ cell: { x: site.x, y: site.y }, result: "no screen point" }); continue; }
    const now = await page.evaluate(() => window.__chq.room() || {});
    const pageTexts = await page.evaluate(() => (window.__chq.log() || []).map((row) => String((row && row.text) || "")).join(" | "));
    if (/launched a nuke/i.test(pageTexts) || (now.wasteland || []).length > 0) {
      fired = { site, room: now };
      attempts.push({ cell: { x: site.x, y: site.y }, result: "launched" });
      break;
    }
    attempts.push({ cell: { x: site.x, y: site.y }, result: String(await toast()).slice(0, 160) });
  }
  mark("one click on a legal city launches a nuke", Boolean(fired), JSON.stringify(attempts).slice(0, 700));
  if (!fired) throw new Error("no launch: the rest of the leg grades a strike that never happened");

  // ---- 4. the switch line lands in the seat Log ----------------------------------------------
  let rows = [];
  const found = Date.now() + 25000;
  while (Date.now() < found) {
    rows = await switchRows();
    if (rows.length) break;
    await sleep(300);
  }
  mark("the seat Log carries the city-switch sentence", rows.length === 1,
    rows.length + " row(s): " + JSON.stringify(rows.map((row) => row.text)).slice(0, 300)
      + (rows.length ? "" : " | last rows: " + JSON.stringify((await seatLog()).slice(-12).map((row) => row.text)).slice(0, 900)));
  if (rows.length) {
    const text = String(rows[0].text);
    mark("the sentence names the cities, not only a count", /: .+\.$/.test(text) && !/: \.$/.test(text), text.slice(0, 240));
    mark("the sentence carries no maintainer tag", !/UNVERIFIED|UNMEASURED|STAND-IN/.test(text), text.slice(0, 240));
    mark("the line is a warning-class row (tagged), so Msg level 0 hides it", rows[0].tag === "serious",
      JSON.stringify({ tag: rows[0].tag, key: rows[0].key }));
  }

  // ---- 5. after the toast fades, the line is still there -------------------------------------
  const toastAt = String(await toast());
  const fadeDeadline = Date.now() + 15000;
  let toastNow = toastAt;
  while (Date.now() < fadeDeadline) {
    toastNow = String(await toast());
    const gone = toastNow.trim() === "" || (rows.length && !toastNow.includes(String(rows[0].text)));
    if (gone) break;
    await sleep(500);
  }
  const afterFade = await switchRows();
  mark("the toast has faded or moved on", toastNow.trim() !== toastAt.trim() || toastNow.trim() === "",
    JSON.stringify({ before: toastAt.slice(0, 160), after: toastNow.slice(0, 160) }));
  mark("the Log row survives the toast (AC4)", afterFade.length === 1,
    afterFade.length + " row(s) after the flash line: " + JSON.stringify(afterFade.map((row) => row.text)).slice(0, 240));

  fs.writeFileSync(path.join(OUT, "pb563-live-" + stamp + ".json"), JSON.stringify({
    base: BASE, served, expect: EXPECT, deal, firedAt: fired.site, attempts,
    rows, afterFade, toastAt, toastNow, pageErrors,
  }, null, 2));
  await page.screenshot({ path: path.join(OUT, "after-switch-" + stamp + ".png") });
  mark("zero page errors", pageErrors.length === 0, pageErrors.join(" | "));
  console.log("evidence: " + OUT);
} catch (err) {
  failed += 1;
  console.error("LEG_ERROR", (err && err.stack) || String(err));
  await page.screenshot({ path: path.join(OUT, "leg-error-" + stamp + ".png") }).catch(() => {});
} finally {
  await browser.close().catch(() => {});
}
console.log(failed ? "PB563_LIVE_FAIL " + failed : "PB563_LIVE_OK");
process.exit(failed ? 1 : 0);
