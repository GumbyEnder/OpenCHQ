// PB-490 + PB-484b live leg: a real 9999 Blue room's OWN payload, read off the page.
//
//   node tests/e2e/pb490-seat-view.mjs --url=<base url> [--out=<dir>]
//
// The node pins grade the filters; this leg grades what the served socket actually hands a Blue seat
// in the concealed era, on a real page, against whichever build is behind --url:
//
//   (1) capitalList carries the seat's OWN capital;
//   (2) capitalList carries NO enemy-held entry  <- the PB-490 defect: at d2754be it carried red's
//       capital name (Gorkiy / Novosibirsk / Smolensk) at round 0;
//   (3) capitals (the points the map draws) names no enemy capital;
//   (4) the site table carries no enemy-owned row  <- the PB-484b defect: every enemy row was dropped
//       while the capital was unfound, so a discovered city could never appear;
//   (5) CONTROL: the same page in 1942 - where nothing is concealed - does carry the enemy's capital
//       in the list and in `capitals`. Without it a green on (2)-(4) could be a page that never
//       loaded, and this leg would pass on any build.
//
// Exit: 0 all checks passed, 1 a check failed, 2 bad invocation.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
// PB-422: the one registration path. On loopback it is the page's own form; against a live host it
// demands OPENCHQ_TEST_TOKEN and marks the account, so this leg can never mint a ranked account.
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb490-seat-view.mjs --url=<base url> [--out=<dir>]");
  process.exit(2);
}
const OUT = evidenceDir("pb490-seat-view", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const evidence = [];
let failed = 0;
function mark(step, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail });
  console.log((ok ? "PASS " : "FAIL ") + step + " :: " + JSON.stringify(detail));
  writeFileSync(path.join(OUT, "pb490-seat-view.json"), JSON.stringify(evidence, null, 2));
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
page.on("dialog", (dialog) => dialog.accept());

const room = () => page.evaluate(() => window.__chq.room());

async function launch(era) {
  if (await room()) {
    await page.click("#quitBtn");
    await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
  }
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, era,
    { timeout: 20000, polling: 100 });
  // Hold the clock so every read is round 0: a discovery cannot move the numbers between checks.
  await page.evaluate(() => window.__chq.send({ op: "hold" }));
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().clock) === "held", null,
    { timeout: 15000 }).catch(() => {});
  await sleep(300);
}

function readSeat(view) {
  const list = Array.isArray(view.capitalList) ? view.capitalList : [];
  return {
    era: String(view.era),
    round: Number(view.round),
    capitalList: list.map((entry) => ({ name: entry.name, owner: entry.owner, siteId: entry.siteId })),
    enemiesNamed: list.filter((entry) => entry.owner && entry.owner !== "blue").map((entry) => entry.name),
    own: list.filter((entry) => entry.owner === "blue").length,
    capitals: Object.keys(view.capitals || {}),
    enemySites: (view.sites || []).filter((site) => site.owner === "red").length,
    sites: (view.sites || []).length,
  };
}

// PB-484b (a), the presence half: a site row is the seat's OWN knowledge, so the only live proof is
// a sweep - an enemy site this seat had no row for, and a row for it in the payload afterwards.
//
// Blue's payload cannot name a target (that is the rule the card is about), so this leg does not aim
// at an enemy position: it orders the opening submarine to the same WATER CELL at the eastern seam in
// every 9999 room - a cell, not a sighting - and reads what the sweep turns up. That cell is 8 cells,
// the sight radius, from the enemy-held Sakhalin field, which is the nearest enemy site to Blue's
// opening sea cell (0,15) on the concealed board (the Russian cities are 44+ cells away and the fuel
// budget goes dry first; measured 2026-12-02).
const SEAM = { x: 284, y: 44 };
const CHEB = (a, b) => Math.max(Math.min(Math.abs(a.x - b.x), 320 - Math.abs(a.x - b.x)), Math.abs(a.y - b.y));

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()));
  mark("build under test", Boolean(version && version.short), version);

  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "pb490" + Date.now().toString(36).slice(-8);
    const seat = await registerLegAccount(page, {
      username: name,
      password: "pw-" + Math.random().toString(36).slice(2, 12),
      base: BASE,
    });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    mark("registered", true, { name, mode: seat });
  } else {
    mark("already signed in", true, "");
  }

  // ---- the concealed room ---------------------------------------------------------------------
  await launch("9999");
  const sealed = readSeat(await room());
  mark("9999: the seat's own capital is listed", sealed.own >= 1, sealed);
  mark("9999: capitalList names NO enemy-held capital", sealed.enemiesNamed.length === 0, sealed.enemiesNamed);
  mark("9999: `capitals` names no enemy capital", !sealed.capitals.includes("red"), sealed.capitals);
  mark("9999: the site table carries no enemy-owned row", sealed.enemySites === 0,
    { enemySites: sealed.enemySites, sites: sealed.sites });

  // ---- PB-484b (a): the sweep, and the row it must leave behind ---------------------------------
  // The radius the page draws and the server sweeps with, read off the same board payload.
  const sight = Number(await page.evaluate(() => fetch("/api/board").then((r) => r.json()).then((b) => b.sightCells))) || 8;
  const beforeSweep = await room();
  const sub = (beforeSweep.pieces || []).find((piece) => piece.id === "blue:sea");
  mark("9999: the seat has its opening submarine to sweep with", Boolean(sub), sub && { id: sub.id, x: sub.x, y: sub.y, kind: sub.kind });

  await page.evaluate(() => window.__chq.send({ op: "speed", speed: 6 }));
  const ordered = await page.evaluate((to) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, why: "no path on the view" }), 6000);
    window.__chq.send({ op: "order", piece: "blue:sea", to });
    const poll = setInterval(() => {
      const piece = (window.__chq.room().pieces || []).find((x) => x.id === "blue:sea");
      if (piece && Array.isArray(piece.path) && piece.path.length) {
        clearInterval(poll);
        clearTimeout(timer);
        resolve({ ok: true, steps: piece.path.length });
      }
    }, 100);
  }), SEAM);
  mark("9999: the sweep is ordered to the seam", ordered.ok === true, { to: SEAM, ordered });

  await page.evaluate(() => window.__chq.send({ op: "run" }));
  let sweptRound = null;
  const sweepBy = Date.now() + 120000;
  while (Date.now() < sweepBy) {
    await sleep(300);
    const view = await room();
    if ((view.sites || []).some((site) => site.owner === "red")) { sweptRound = Number(view.round); break; }
    if (Number(view.round) >= 45) break;
  }
  await page.evaluate(() => window.__chq.send({ op: "hold" }));
  await sleep(400);
  const afterSweep = await room();
  const subAfter = (afterSweep.pieces || []).find((piece) => piece.id === "blue:sea");
  const redRows = (afterSweep.sites || []).filter((site) => site.owner === "red").map((site) => ({
    name: site.name, kind: site.kind, x: site.x, y: site.y,
    fromSub: subAfter ? CHEB(site, subAfter) : null,
  }));
  mark("9999: a swept enemy site now has a row on Blue's map", redRows.length >= 1,
    { sweptRound, redRows, sitesBefore: sealed.sites, sitesAfter: (afterSweep.sites || []).length });
  mark("9999: every swept row is inside the sight radius of the unit that swept it",
    redRows.length >= 1 && redRows.every((row) => Number(row.fromSub) <= sight),
    { sight, rows: redRows });
  mark("9999: the sweep did not hand the seat the enemy capital",
    !Object.keys(afterSweep.capitals || {}).includes("red"),
    { capitals: Object.keys(afterSweep.capitals || {}), capitalList: (afterSweep.capitalList || []).map((c) => c.name + ":" + c.owner) });

  // ---- the control: 1942 conceals nothing -----------------------------------------------------
  await launch("1942");
  const open = readSeat(await room());
  mark("1942 CONTROL: the enemy capital IS listed", open.enemiesNamed.length >= 1, open.capitalList);
  mark("1942 CONTROL: `capitals` names the enemy capital", open.capitals.includes("red"), open.capitals);
  mark("1942 CONTROL: enemy site rows are shipped", open.enemySites > 0,
    { enemySites: open.enemySites, sites: open.sites });

  mark("no page errors", pageErrors.length === 0, pageErrors.slice(0, 5));
} catch (err) {
  mark("leg ran to completion", false, String(err && err.message ? err.message : err));
} finally {
  await browser.close();
}

console.log("\npb490-seat-view: " + (failed === 0 ? "PASS" : "FAIL") + " - " +
  (evidence.length - failed) + "/" + evidence.length + " checks, evidence " + OUT);
process.exit(failed === 0 ? 0 : 1);
