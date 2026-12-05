// PB-534 live leg: a nuke fired during the 1986 mandatory peace leaves the peace and its window
// alone, and Begin Hostilities is still the only door.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<served literal>] -- \
//     node tests/e2e/pb534-peace-nuke-live.mjs
//
// One 1986 Blue bot room on the served build, clock running at speed 1:
//   1. the deal reads peace.active true, units > 0, canResume false (the window is live);
//   2. one click on a legal cell launches a nuke (the served build accepts it: a nuke event / burned
//      ground appears). A refusal clears the picker, so every attempt re-arms the tool;
//   3. AFTER the strike the served room frame still reads peace.active true, canResume false, and
//      units never rose above the pre-strike reading - the window was not spent or zeroed;
//   4. two seconds later the units are LOWER again: the window kept spending through the strike;
//   5. begin Hostilities is still refused: the War panel's button is disabled and its title carries
//      the not-elapsed sentence, the panel prints "of mandatory peace left", and a press forced past
//      the page's own guard comes back from the SERVER as a refusal naming the mandatory peace,
//      with the peace still active after it;
//   6. zero page errors.
//
// This grades the served literal, not a candidate: the runner's --expect is the build this leg
// expects and /api/version is re-read here. Evidence (room frames + screenshots) lands in
// $PB534_OUT or local/evidence/pb534-peace-nuke.
import fs from "node:fs";
import path from "node:path";

import { baseOrExit } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const BASE = baseOrExit();
const EXPECT = process.env.CHQ_EXPECT || "";
const OUT = evidenceDir("pb534-peace-nuke", process.env.PB534_OUT || "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

let failed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}

const version = await (await fetch(BASE + "/api/version")).json();
const served = String(version.commit || "");
console.log("served", served, "expect", EXPECT || "(none)");
if (EXPECT && !served.startsWith(EXPECT)) {
  console.error("BAD_BUILD served", served, "expect", EXPECT);
  process.exit(2);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String((e && e.message) || e)));

const room = () => page.evaluate(() => window.__chq.room());
const toast = () => page.evaluate(() => window.__chq.toast());
const wire = () => page.evaluate(() => window.__chq.wire());
// PB-566: the seat's own Log buffer, never room().log - a delta round carries no log array, so a
// room().log read goes blind after round 1 (the PB-226 trap).
const seatLog = () => page.evaluate(() =>
  (window.__chq.log() || []).map((line) => String((line && line.text) || line)));
const waitSeatLine = (re, timeout = 2500) => page.waitForFunction(
  (source) => (window.__chq.log() || []).some((line) => new RegExp(source).test(String((line && line.text) || line))),
  re.source, { timeout, polling: 100 }).then(() => true).catch(() => false);
const peaceOf = () => page.evaluate(() => {
  const r = window.__chq.room() || {};
  const p = r.peace || null;
  return {
    round: r.round,
    clock: r.clock,
    speed: r.speed,
    over: r.over,
    active: p ? p.active : null,
    coldWar: p ? p.coldWar : null,
    units: p ? p.units : null,
    label: p ? p.label : null,
    seconds: p ? p.seconds : null,
    canResume: p ? p.canResume : null,
    cash: r.you ? r.you.cash : null,
  };
});

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (!signedIn) {
    const name = "pb534" + Date.now().toString(36).slice(-8);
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
  console.log("deal", JSON.stringify(deal));
  mark("the 1986 room opens at peace with a live window",
    deal.active === true && Number(deal.units) > 0 && deal.canResume === false, JSON.stringify(deal));

  // The clock has to RUN: a held room refuses tool ops and stepPeace only spends while running.
  for (let i = 0; i < 10; i += 1) {
    const cur = await room();
    if (cur && cur.clock === "running") break;
    await page.click("#clockBtn").catch(() => {});
    await sleep(500);
  }
  const running = await peaceOf();
  mark("the clock is running", running.clock === "running", "clock " + running.clock + " round " + running.round);

  const room0 = await room();
  const before = await peaceOf();
  console.log("before the strike", JSON.stringify(before));

  // ---------------------------------------------------------------- candidates
  // The AC's predicate (land, in a country, outside Blue's home and outside the capital shield) is
  // enforced by the server, so the leg offers foreign cities clear of every capital and lets the
  // server accept or refuse each one; a refusal clears the picker, so re-arm before every attempt.
  const caps = Object.values(room0.capitals || {}).filter(Boolean);
  const far = (s) => caps.every((c) => Math.abs(Number(c.x) - Number(s.x)) > 5 || Math.abs(Number(c.y) - Number(s.y)) > 5);
  const candidates = (room0.sites || [])
    .filter((s) => s.kind === "city" && s.owner !== "blue" && far(s))
    .slice(0, 25);
  mark("the seat view carries foreign cities clear of the capitals", candidates.length > 0, candidates.length + " candidates");

  async function armNuke() {
    await page.click('.navbtn[data-dialog="kit"]').catch(() => {});
    await sleep(300);
    const armed = await page.evaluate(() => {
      const btn = [...document.querySelectorAll(".shop.tools button.buy")].find((b) => b.textContent.trim() === "Nuke");
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    });
    await sleep(250);
    return armed;
  }
  async function clickCell(cell) {
    const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    if (!pt) return false;
    await page.mouse.click(pt.x, pt.y);
    await sleep(600);
    return true;
  }

  let fired = null;
  const attempts = [];
  for (const site of candidates) {
    if (!(await armNuke())) { attempts.push({ cell: { x: site.x, y: site.y }, result: "the Nuke button would not arm" }); break; }
    if (!(await clickCell({ x: site.x, y: site.y }))) { attempts.push({ cell: { x: site.x, y: site.y }, result: "no screen point" }); continue; }
    await waitSeatLine(/launched a nuke/i);
    const now = await room();
    const news = (await seatLog()).join(" | ");
    if (/launched a nuke/i.test(news) || (now.wasteland || []).length > 0) {
      fired = { site, room: now };
      attempts.push({ cell: { x: site.x, y: site.y }, result: "launched" });
      break;
    }
    attempts.push({ cell: { x: site.x, y: site.y }, result: String(await toast()).slice(0, 160) });
  }
  mark("one click on a legal cell launches a nuke at peace", Boolean(fired), JSON.stringify(attempts).slice(0, 700));

  if (fired) {
    const strike = fired.room;
    const burned = Array.isArray(strike.wasteland) ? strike.wasteland.length : 0;
    mark("the launched strike left burned ground in the seat view", burned > 0, burned + " cells");

    // ---- the peace is untouched by it -----------------------------------------------------------
    const after = await peaceOf();
    console.log("after the strike", JSON.stringify(after));
    mark("peace is STILL active after the strike", after.active === true, JSON.stringify(after));
    mark("the window was NOT spent or zeroed by the strike",
      Number(after.units) > 0 && Number(after.units) <= Number(before.units), before.units + " -> " + after.units);
    mark("the window still reads not-ready after the strike", after.canResume === false, "canResume " + after.canResume);
    mark("the round did not jump and the match is not over", strike.over !== true, "over " + strike.over + " round " + strike.round);

    await sleep(2500);
    const later = await peaceOf();
    console.log("2.5 s later", JSON.stringify(later));
    mark("the window KEPT spending through the strike", Number(later.units) < Number(after.units) || later.active === false,
      after.units + " -> " + later.units);
    mark("the label moved down", String(later.label) !== String(after.label) || Number(later.units) < Number(after.units),
      after.label + " -> " + later.label);
    mark("peace is still active after the countdown moved", later.active === true && later.canResume === false,
      JSON.stringify(later));

    // ---- Begin Hostilities is still the door ----------------------------------------------------
    const wireBefore = (await wire()).length;
    await page.click('#nav button[data-dialog="war"]');
    await sleep(400);
    const panel = await page.evaluate(() => {
      const box = document.getElementById("dialog");
      const button = box ? [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities") : null;
      return {
        present: Boolean(button),
        shown: Boolean(box && !box.classList.contains("hidden")),
        disabled: button ? button.disabled : null,
        title: button ? button.title : null,
        text: box ? box.textContent.replace(/\s+/g, " ").slice(0, 500) : "",
      };
    });
    console.log("war panel", JSON.stringify(panel));
    mark("begin Hostilities is present and REFUSED (disabled) after the strike",
      panel.present && panel.disabled === true, JSON.stringify({ disabled: panel.disabled, title: panel.title }));
    mark("the refusal names the mandatory peace", /mandatory peace has not elapsed/i.test(String(panel.title || "")),
      String(panel.title || ""));
    mark("the panel prints the window that is left", /of mandatory peace left/i.test(String(panel.text || "")),
      String(panel.text || "").slice(0, 240));

    // The page's own guard is the first refusal; the server's sentence is the one the card pins, so
    // force one press past the disabled attribute and read the ERROR label the server answers with.
    const pressed = await page.evaluate(() => {
      const box = document.getElementById("dialog");
      const button = box ? [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities") : null;
      if (!button) return false;
      button.disabled = false;
      button.click();
      return true;
    });
    let refusal = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const lines = (await wire()).slice(wireBefore);
      refusal = lines.find((line) => /mandatory peace/i.test(String(line)));
      if (refusal) break;
      await sleep(300);
    }
    mark("the SERVER refuses the forced press on the mandatory peace", Boolean(refusal),
      JSON.stringify(refusal || (await wire()).slice(wireBefore).slice(-4)));
    await page.keyboard.press("Escape").catch(() => {});
    const afterPress = await peaceOf();
    mark("the refused press left the peace alone",
      afterPress.active === true && Number(afterPress.units) > 0, JSON.stringify(afterPress));

    await page.screenshot({ path: path.join(OUT, "after-peace-nuke-" + stamp + ".png") });
    fs.writeFileSync(path.join(OUT, "pb534-live-" + stamp + ".json"), JSON.stringify({
      base: BASE, served, expect: EXPECT, deal, before, attempts, firedAt: fired.site,
      after, later, panel, refusal, afterPress, pageErrors,
    }, null, 2));
  }

  mark("zero page errors", pageErrors.length === 0, pageErrors.join(" | "));
  console.log("evidence: " + OUT);
} catch (err) {
  failed += 1;
  console.error("LEG_ERROR", err && err.stack || String(err));
  await page.screenshot({ path: path.join(OUT, "leg-error-" + stamp + ".png") }).catch(() => {});
} finally {
  await browser.close().catch(() => {});
}
console.log((failed ? "PB534LIVE FAILED — " : "PB534LIVE OK — ") + failed + " failed");
process.exit(failed ? 1 : 0);
