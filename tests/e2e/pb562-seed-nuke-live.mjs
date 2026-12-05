// PB-555 s2b riders + PB-562 live leg: a nuke fired in a served 1986 room moves world opinion off a
// SEEDED table, and the event says exactly what is encoded and what is not.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<served literal>] -- \
//     node tests/e2e/pb562-seed-nuke-live.mjs
//
// One 1986 Blue bot room on the served build:
//   1. the deal opens in the mandatory peace with a live window;
//   2. the window is spent through its own door (Begin Hostilities), because a 1986 nuke is refused
//      while the cold war is on;
//   3. one click on a legal foreign city launches a nuke;
//   4. the launch's own `nuke_attitude` event, read from the page's ack seam, is graded:
//        - PB-562: the table OPENS SEEDED - at least one moved row's `before` is non-zero. On the
//          pre-PB-562 build every first-strike `before` was 0, so this is the live difference.
//        - the rider arithmetic: every moved row's shift is -weight or -trunc(weight/2) (the
//          seeded slot bias can halve), and NO row moves by anything else;
//        - the codec: draw/ladder "unencoded", verified false, nudge "unencoded", fixedMoved 21 of
//          eligible 36, weights "measured";
//        - the two belligerents (seats 0 and 1 in 1986) never appear in `moved`;
//        - the moved count never exceeds the entering count (21) - with no draw it can be smaller,
//          which is the halving the seeded table now makes visible.
//   5. the toast names the moved countries, and the page took zero errors.
//
// This grades the served literal, not a candidate: --expect is re-read from /api/version here.
// Evidence lands in $PB562_OUT or local/evidence/pb562-seed-nuke.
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
const OUT = evidenceDir("pb562-seed-nuke", process.env.PB562_OUT || "");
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

const room = () => page.evaluate(() => window.__chq.room());
const toast = () => page.evaluate(() => window.__chq.toast());
const events = () => page.evaluate(() => window.__chq.events());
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
    over: r.over,
    active: p ? p.active : null,
    canResume: p ? p.canResume : null,
    units: p ? p.units : null,
    label: p ? p.label : null,
  };
});

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (!signedIn) {
    const name = "pb562" + Date.now().toString(36).slice(-8);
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
  mark("the 1986 room opens in the cold war with a live window",
    deal.active === true && deal.canResume === false, JSON.stringify(deal));

  // The clock has to RUN: a held room refuses tool ops, and the window only spends while running.
  for (let i = 0; i < 10; i += 1) {
    const cur = await room();
    if (cur && cur.clock === "running") break;
    await page.click("#clockBtn").catch(() => {});
    await sleep(500);
  }
  mark("the clock is running", (await peaceOf()).clock === "running", JSON.stringify(await peaceOf()));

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
      const after = await peaceOf();
      if (after.active !== true) { resumed = true; console.log("hostilities", JSON.stringify(after)); break; }
    }
    await sleep(1000);
  }
  await page.keyboard.press("Escape").catch(() => {});
  mark("the mandatory peace was spent through Begin Hostilities", resumed, JSON.stringify(await peaceOf()));

  // ---------------------------------------------------------------- candidates
  const room0 = await room();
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
    await sleep(700);
    return true;
  }

  const eventsBefore = (await events()).length;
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
  mark("one click on a legal city launches a nuke", Boolean(fired), JSON.stringify(attempts).slice(0, 700));

  if (fired) {
    // The ack seam may lag the frame by a poll; give it a moment and then take the last sweep event.
    let sweep = null;
    const waitUntil = Date.now() + 8000;
    while (Date.now() < waitUntil) {
      const all = await events();
      sweep = [...all].reverse().find((e) => e && e.type === "nuke_attitude") || null;
      if (sweep) break;
      await sleep(300);
    }
    const after = (await events()).slice(eventsBefore);
    fs.writeFileSync(path.join(OUT, "pb562-live-" + stamp + ".json"), JSON.stringify({
      base: BASE, served, expect: EXPECT, deal, firedAt: fired.site, attempts, sweep, after, pageErrors,
      toast: await toast(),
    }, null, 2));

    const okSweep = mark("the launch carried a nuke_attitude event", Boolean(sweep),
      sweep ? "moved " + (sweep.moved || []).length : "none in " + after.length + " ack event(s)");
    if (okSweep) {
      const enc = sweep.encode || {};
      const moved = Array.isArray(sweep.moved) ? sweep.moved : [];
      mark("the weights are the measured 1986 row", sweep.weights === "measured", String(sweep.weights));
      mark("the codec says draw and ladder are unencoded",
        enc.draw === "unencoded" && enc.ladder === "unencoded", JSON.stringify({ draw: enc.draw, ladder: enc.ladder }));
      mark("the codec is marked unverified and the nudge unencoded",
        enc.verified === false && enc.nudge === "unencoded", JSON.stringify({ verified: enc.verified, nudge: enc.nudge }));
      mark("the fixed entering count is 21 of 36", enc.fixedMoved === 21 && enc.eligible === 36,
        JSON.stringify({ fixedMoved: enc.fixedMoved, eligible: enc.eligible }));
      mark("the sweep moved at least one country and never more than entered",
        moved.length > 0 && moved.length <= enc.fixedMoved, moved.length + " of " + enc.fixedMoved);
      // PB-562: the table opens seeded. Pre-PB-562 every before on a first strike was 0.
      const seeded = moved.filter((row) => Number(row.before) !== 0);
      mark("PB-562: the table OPENS SEEDED (a moved row's before is non-zero)",
        seeded.length > 0, JSON.stringify(moved.slice(0, 4)));
      const badShift = moved.filter((row) => Number(row.shift) !== -Number(row.weight)
        && Number(row.shift) !== -Math.trunc(Number(row.weight) / 2));
      mark("every move is the weight or its half, never anything else", badShift.length === 0,
        JSON.stringify(badShift.slice(0, 3)));
      const belligerent = moved.filter((row) => Number(row.country) === 0 || Number(row.country) === 1);
      mark("the two belligerents are not swept", belligerent.length === 0, JSON.stringify(belligerent));
      mark("the bias was read at a slot", Boolean(sweep.bias) && sweep.bias.index !== undefined,
        JSON.stringify(sweep.bias));
      // The page's toast at read time belongs to whatever spoke LAST, and a strike that switches
      // cities shows the city sentence after the opinion one (PB-563 is that recall problem). The
      // sweep's own sentence is on the event, which is what the Leg grades.
      const note = String(sweep.note || "");
      mark("the event's own sentence names the sweep", /World opinion turned against the launch/i.test(note),
        note.slice(0, 200));
      mark("... and it names them, not a count", /: [^,]+(,|\.)/.test(note) || /country \d/.test(note),
        note.slice(0, 200));
    }
    await page.screenshot({ path: path.join(OUT, "after-seed-nuke-" + stamp + ".png") });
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
console.log((failed ? "PB562LIVE FAILED — " : "PB562LIVE OK — ") + failed + " failed");
process.exit(failed ? 1 : 0);
