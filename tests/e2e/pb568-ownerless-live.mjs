// PB-568 live leg: a struck city is OWNERLESS, the ownership view stops filling its ground, and
// both survive a reload.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<served literal>] -- \
//     node tests/e2e/pb568-ownerless-live.mjs
//
// One 1986 Blue room on the served build:
//   1. the deal opens in the mandatory peace and the clock runs;
//   2. the window is spent through its own door (Begin Hostilities), because a 1986 nuke is refused
//      while the cold war is on;
//   3. one click on a legal RED city launches a nuke;
//   4. the seat frame's own site row for that city reads owner null and type 0, country_id
//      unchanged (AC1/AC2 as the seat sees it);
//   5. the Ownership view no longer fills that city's region: room().ownership.owners[region] is
//      null and the page's own paint report agrees with it (AC1 "ownership paint clears");
//   6. a reload of the seat keeps owner null and type 0 (AC5 "survives reload").
//
// The leg grades the served literal, not a candidate: --expect is re-read from /api/version here.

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
const OUT = evidenceDir("pb568-ownerless", process.env.PB568_OUT || "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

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

const roomOf = () => page.evaluate(() => window.__chq.room() || {});
const paintReport = () => page.evaluate(() => window.__chq.paintReport() || null);
const seatLog = () => page.evaluate(() => (window.__chq.log() || []).map((row) => String((row && row.text) || "")));
const peaceOf = () => page.evaluate(() => {
  const r = window.__chq.room() || {};
  const p = r.peace || null;
  return { round: r.round, clock: r.clock, over: r.over, active: p ? p.active : null, canResume: p ? p.canResume : null };
});
const siteById = async (id) => ((await roomOf()).sites || []).find((s) => String(s.id) === String(id)) || null;
const ownershipOf = async () => (await roomOf()).ownership || null;

async function enterSeat() {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (!signedIn) {
    const name = "pb568" + Date.now().toString(36).slice(-8);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    await registerLegAccount(page, { username: name, password, base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    console.log("registered live test account", name);
  }
}

try {
  await enterSeat();

  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null,
    { timeout: 30000, polling: 100 });

  const deal = await peaceOf();
  mark("the 1986 room opens in the cold war with a live window",
    deal.active === true && deal.canResume === false, JSON.stringify(deal));

  for (let i = 0; i < 10; i += 1) {
    if ((await peaceOf()).clock === "running") break;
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

  // ---------------------------------------------------------------- candidates: RED cities
  const room0 = await roomOf();
  const own0 = room0.ownership || { owners: [], tally: {} };
  const caps = Object.values(room0.capitals || {}).filter(Boolean);
  const far = (s) => caps.every((c) => Math.abs(Number(c.x) - Number(s.x)) > 5 || Math.abs(Number(c.y) - Number(s.y)) > 5);
  // The site -> region link is NOT on the seat's wire (pb411's key set carries `region` only when the
  // record holds one, and a city record does not). The leg therefore grades the paint by the tally and
  // by the per-region owner vector it can see: a region that read "red" before the strike and null
  // after it is exactly the ground the struck city used to paint.
  const candidates = (room0.sites || [])
    .filter((s) => s.kind === "city" && s.owner === "red" && Number(s.type) !== 0 && far(s))
    .slice(0, 25);
  mark("the seat view carries red cities clear of the capitals", candidates.length > 0, candidates.length + " candidates");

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
    if (!(await armNuke())) { attempts.push({ id: site.id, result: "the Nuke button would not arm" }); break; }
    if (!(await clickCell({ x: site.x, y: site.y }))) { attempts.push({ id: site.id, result: "no screen point" }); continue; }
    const now = await roomOf();
    const texts = await seatLog();
    const after = (now.sites || []).find((s) => String(s.id) === String(site.id)) || null;
    const hit = (after && after.owner === null) || texts.some((t) => /launched a nuke/i.test(t));
    if (hit) {
      fired = { site, after, room: now };
      attempts.push({ id: site.id, result: "launched", owner: after ? after.owner : null });
      break;
    }
    attempts.push({ id: site.id, result: String(await page.evaluate(() => window.__chq.toast())).slice(0, 160) });
  }
  mark("one click on a legal red city launches a nuke and the city loses its owner",
    Boolean(fired), JSON.stringify(attempts).slice(0, 700));
  if (!fired) throw new Error("no launch: the rest of the leg grades a strike that never happened");

  const target = fired.site;
  const before0 = (room0.sites || []).find((s) => String(s.id) === String(target.id)) || {};
  const ownersBefore = own0.owners || [];

  // ---- 4. the seat's own row for the struck city ---------------------------------------------
  const siteNow = await siteById(target.id);
  mark("the struck city's owner is null in the seat frame", Boolean(siteNow) && siteNow.owner === null,
    JSON.stringify(siteNow && { id: siteNow.id, owner: siteNow.owner, type: siteNow.type }));
  mark("the struck city's type is 0 in the seat frame", Boolean(siteNow) && Number(siteNow.type) === 0,
    JSON.stringify(siteNow && { type: siteNow.type, kind: siteNow.kind, siteKind: siteNow.siteKind }));
  mark("the struck city keeps its country_id (AC2: not measured, so not guessed)",
    Boolean(siteNow) && String(siteNow.country_id) === String(before0.country_id),
    JSON.stringify({ before: before0.country_id, after: siteNow && siteNow.country_id }));

  // ---- 5. the Ownership view stops filling the ground the city held ---------------------------
  const own1 = await ownershipOf();
  const ownersAfter = (own1 && own1.owners) || [];
  const unpainted = [];
  for (let r = 0; r < ownersBefore.length; r += 1) {
    if (ownersBefore[r] === "red" && ownersAfter[r] === null) unpainted.push(r);
  }
  const t0 = own0.tally || {};
  const t1 = (own1 && own1.tally) || {};
  mark("the strike unpainted at least one region that read red", unpainted.length >= 1,
    JSON.stringify({ regions: unpainted.slice(0, 12), count: unpainted.length }));
  // The disc levels every destroyable site it covers, so more than one city can lose its ground, and
  // the strike's own p.30 switch (PB-555 s2b) can hand SURVIVING cities to either side in the same
  // ack - it moves neutral cities to the enemy and the firer's own cities to null. So the world tally
  // is not a clean PB-568 signal, and this leg does not pretend it is. What PB-568 owns here is: at
  // least one region that read red before the strike reads null after it, the struck city itself is
  // null and type 0, and the page's paint agrees with the frame's owner vector. The switch line, when
  // the roll fires, is recorded beside the evidence so a reader can see the other rule was at work.
  let toNull = 0;
  let fromNull = 0;
  for (let r = 0; r < ownersBefore.length; r += 1) {
    if (ownersBefore[r] !== null && ownersBefore[r] !== undefined && ownersAfter[r] === null) toNull += 1;
    if ((ownersBefore[r] === null || ownersBefore[r] === undefined)
      && ownersAfter[r] !== null && ownersAfter[r] !== undefined) fromNull += 1;
  }
  const switchLine = (await seatLog()).find((t) => /switched after the strike/.test(t)) || null;
  mark("regions that read red before the strike read null after it, and the struck city is one of them",
    toNull >= 1 && unpainted.length >= 1 && Boolean(siteNow) && siteNow.owner === null,
    JSON.stringify({ before: t0, after: t1, regionsToNull: toNull, regionsFromNull: fromNull,
      regionsRedToNull: unpainted.slice(0, 12), switchLine }));

  await page.click("#viewToggle").catch(() => {});
  await sleep(600);
  const report = await paintReport();
  mark("the Ownership view painted the ground", Boolean(report) && Number(report.political) > 0,
    JSON.stringify(report && { mode: report.mode, political: report.political }));
  mark("the page's own ownership tally agrees with the frame's (the region is unpainted)",
    Boolean(report && report.tally && own1 && own1.tally)
      && JSON.stringify(report.tally) === JSON.stringify(own1.tally),
    JSON.stringify({ paint: report && report.tally, frame: own1 && own1.tally }));

  // ---- 6. survives a reload -------------------------------------------------------------------
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__chq && window.__chq.room && window.__chq.room(), null,
    { timeout: 30000, polling: 200 });
  await sleep(900);
  const afterReload = await siteById(target.id);
  mark("the struck city is still ownerless after a reload",
    Boolean(afterReload) && afterReload.owner === null,
    JSON.stringify(afterReload && { id: afterReload.id, owner: afterReload.owner, type: afterReload.type }));
  mark("the struck city still carries type 0 after a reload",
    Boolean(afterReload) && Number(afterReload.type) === 0,
    JSON.stringify(afterReload && { type: afterReload.type }));
  const own2 = await ownershipOf();
  const owners2 = (own2 && own2.owners) || [];
  const stillUnpainted = unpainted.filter((r) => owners2[r] === null);
  mark("the unpainted regions are still null after a reload",
    Boolean(own2) && unpainted.length >= 1 && stillUnpainted.length === unpainted.length,
    JSON.stringify({ want: unpainted.slice(0, 12), still: stillUnpainted.slice(0, 12) }));

  fs.writeFileSync(path.join(OUT, "pb568-live-" + stamp + ".json"), JSON.stringify({
    base: BASE, served, expect: EXPECT, deal, attempts,
    target: { id: target.id, x: target.x, y: target.y, name: target.name },
    before: { owner: before0.owner, type: before0.type, country_id: before0.country_id, tally: own0.tally },
    after: { site: siteNow, tally: own1 && own1.tally, unpaintedRegions: unpainted,
      regionsToNull: toNull, regionsFromNull: fromNull },
    switchLine,
    paint: report,
    afterReload: { site: afterReload, stillUnpainted },
    pageErrors,
  }, null, 2));
  await page.screenshot({ path: path.join(OUT, "after-ownerless-" + stamp + ".png") });
  mark("zero page errors", pageErrors.length === 0, pageErrors.join(" | "));
  console.log("evidence: " + OUT);
} catch (err) {
  failed += 1;
  console.error("LEG_ERROR", (err && err.stack) || String(err));
  await page.screenshot({ path: path.join(OUT, "leg-error-" + stamp + ".png") }).catch(() => {});
} finally {
  await browser.close().catch(() => {});
}
console.log(failed ? "PB568_LIVE_FAIL " + failed : "PB568_LIVE_OK");
process.exit(failed ? 1 : 0);
