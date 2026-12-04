// PB-546 live leg: a levelled city keeps its row and its ground on the SERVED build.
//
// The node pin (web/test/nodes/pb546_ruin_row.mjs) proves the shape inside the server modules. This
// leg proves the same shape across the wire, through the page, on whatever build /api/version names:
//
//   1. a fresh 1986 Blue room is opened through the lobby (clock running);
//   2. a nuke is armed in the kit and fired at a foreign city clear of every capital;
//   3. after the strike the SERVED seat view still carries that row - same id, same owner - with
//      the exe's cleared subtype (`type` 0) and no site kind, while a city the strike did not touch
//      still reads `type` 4 and kind "city";
//   4. the territory paint (`ownership`, one entry per region) still answers the levelled city's
//      owner for every region that city owned, checked against the repo's own region->site map;
//   5. the owner stops paying: the enemy's public income count drops by the number of its own
//      cities the strike levelled;
//   6. the page draws no city hover line on the ruin, and still draws one on a live city;
//   7. a full page reload brings the ruin back from the room store: type 0, no kind, owner kept,
//      regions still owned by it;
//   8. zero page errors.
//
//   tests/e2e/live-with-token.sh --url=<host> --expect=<sha> -- node tests/e2e/pb546-ruin-live.mjs
//
// This grades the served literal, not a candidate: the runner's --expect is the build this leg
// expects and /api/version is re-read here. Evidence lands in $PB546_OUT or local/evidence/pb546-ruin.
import fs from "node:fs";
import path from "node:path";

import { baseOrExit } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { regionSites } from "../../web/server/territory.mjs";

const BASE = baseOrExit();
const EXPECT = process.env.CHQ_EXPECT || "";
const OUT = evidenceDir("pb546-ruin", process.env.PB546_OUT || "");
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
const sitesOf = (r) => (r && Array.isArray(r.sites) ? r.sites : []);
const siteById = (r, id) => sitesOf(r).find((s) => String(s.id) === String(id)) || null;
const siteAt = (r, cell) => sitesOf(r).find((s) => Number(s.x) === cell.x && Number(s.y) === cell.y) || null;

// The repo's own region -> site map, so "the ground keeps its owner" is checked on the same table
// the paint is derived from, not on a guessed neighbourhood.
const REGION_SITE = regionSites("1986") || [];
function regionsOfSite(id) {
  const out = [];
  for (let rid = 0; rid < REGION_SITE.length; rid += 1) {
    if (REGION_SITE[rid] !== null && REGION_SITE[rid] !== undefined && String(REGION_SITE[rid]) === String(id)) out.push(rid);
  }
  return out;
}
// The wire carries `ownership` in the server's own shape, `{ready, era, owners[], tally}` (view.mjs
// -> ownershipOf), and a delta/older view can hand a bare array. Read BOTH. v1 read only the array
// and answered `undefined` for every region, which printed as "the paint moved" on a build where
// the paint was correct - a leg that fails on its own reader is worse than no leg.
const ownersOf = (r) => {
  const o = r && r.ownership;
  if (Array.isArray(o)) return o;
  if (o && Array.isArray(o.owners)) return o.owners;
  return null;
};
const ownershipAt = (r, rid) => { const o = ownersOf(r); return o ? o[rid] : undefined; };

// The purse recomputed from the seat payload by the manual's published rule (every type-4 city
// plus each capital after the first, PB-150). This is a MEASUREMENT of what the wire says a side
// owns, not a second copy of the server's function: `payoutFor` reads the match, this reads the
// payload. If a levelled (type 0) row still paid, the served number would be one higher.
const payingFrom = (r, side) => {
  const rows = sitesOf(r).filter((s) => s && s.owner === side);
  const cities = rows.filter((s) => Number(s.type) === 4).length;
  const capitals = rows.filter((s) => Number(s.type) === 1 || Number(s.type) === 2).length;
  return { cities, capitals, paying: cities + Math.max(0, capitals - 1) };
};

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

async function hoverCell(cell) {
  const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  if (!pt) return null;
  await page.mouse.move(pt.x - 2, pt.y - 2);
  await sleep(80);
  await page.mouse.move(pt.x, pt.y);
  await sleep(700);
  return page.evaluate(() => {
    const tip = document.getElementById("siteTip");
    if (!tip) return { present: false, hidden: true, text: "" };
    return { present: true, hidden: tip.classList.contains("hidden"), text: (tip.textContent || "").trim() };
  });
}

async function awaitRoom() {
  await page.waitForFunction(() => window.__chq && typeof window.__chq.room === "function" && window.__chq.room(), null,
    { timeout: 30000, polling: 150 }).catch(() => {});
  await sleep(600);
  return room();
}

const evidence = { base: BASE, served, expect: EXPECT, pageErrors };

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (!signedIn) {
    const name = "pb546" + Date.now().toString(36).slice(-8);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    await registerLegAccount(page, { username: name, password, base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    console.log("registered live test account", name);
    evidence.account = name;
  }

  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null,
    { timeout: 30000, polling: 100 });
  await sleep(500);

  const room0 = await room();
  mark("the 1986 room is served on the build under test",
    String(room0.era) === "1986" && sitesOf(room0).length > 0,
    "era " + room0.era + " sites " + sitesOf(room0).length);

  for (let i = 0; i < 10; i += 1) {
    const cur = await room();
    if (cur && cur.clock === "running") break;
    await page.click("#clockBtn").catch(() => {});
    await sleep(500);
  }
  const running = await room();
  mark("the clock is running", running.clock === "running", "clock " + running.clock + " round " + running.round);

  // ---------------------------------------------------------------- candidates
  // Foreign cities clear of every capital; the server enforces the rest of the launch predicate and
  // a refusal clears the picker, so re-arm before every attempt.
  const caps = Object.values(room0.capitals || {}).filter(Boolean);
  const far = (s) => caps.every((c) => Math.abs(Number(c.x) - Number(s.x)) > 5 || Math.abs(Number(c.y) - Number(s.y)) > 5);
  const before = siteListSnapshot(room0);
  // A PAYING city, by subtype: `kind` is the asset list's word and disagrees with the subtype on 14
  // of 84 sites at 1986 (PB-360/PB-364). v1 filtered on kind and aimed at Archangel, whose kind is
  // "city" but whose subtype is 3 (a base) - so its level changed no purse byte and the income arm
  // could never pass. Type 4 is the city the purse counts (payingBucket).
  const candidates = sitesOf(room0)
    .filter((s) => Number(s.type) === 4 && s.owner && s.owner !== "blue" && far(s))
    .slice(0, 25);
  mark("the seat view carries foreign cities clear of the capitals", candidates.length > 0,
    candidates.length + " candidates, kinds " + JSON.stringify(candidates.map((s) => s.kind + "/type" + s.type).slice(0, 6)));

  // CONTROL for the income arm below: the payload recomputation must agree with the served purse
  // BEFORE the strike, or the arm's arithmetic is wrong and its verdict means nothing.
  const payBefore = (before_room_opponent(room0) || {}).income || null;
  const expectedBefore = payingFrom(room0, (candidates[0] && candidates[0].owner) || "red");
  mark("the recomputed purse agrees with the served purse before the strike",
    Boolean(payBefore) && Number(payBefore.cities) === expectedBefore.paying,
    JSON.stringify({ served: payBefore, recomputed: expectedBefore }));


  let fired = null;
  const attempts = [];
  for (const site of candidates) {
    if (!(await armNuke())) { attempts.push({ cell: { x: site.x, y: site.y }, result: "the Nuke button would not arm" }); break; }
    if (!(await clickCell({ x: site.x, y: site.y }))) { attempts.push({ cell: { x: site.x, y: site.y }, result: "no screen point" }); continue; }
    const now = await room();
    const news = ((now.log && now.log.blue) || []).join(" | ");
    if (/nuke was launched/i.test(news) || (now.wasteland || []).length > 0) {
      fired = { site, room: now };
      attempts.push({ cell: { x: site.x, y: site.y }, result: "launched" });
      break;
    }
    attempts.push({ cell: { x: site.x, y: site.y }, result: String(await toast()).slice(0, 160) });
  }
  mark("one click on a legal enemy city fires a nuke on the served build", Boolean(fired),
    JSON.stringify(attempts).slice(0, 700));
  evidence.attempts = attempts;

  if (fired) {
    const after = fired.room;
    evidence.firedAt = { id: fired.site.id, x: fired.site.x, y: fired.site.y, owner: fired.site.owner };
    const burned = Array.isArray(after.wasteland) ? after.wasteland.length : 0;
    mark("the strike burned ground at the served build", burned > 0, burned + " cells");

    // ---- the rows the strike levelled, read off the wire, not assumed ------------------------
    const levelled = [];
    for (const [id, was] of before) {
      const nowSite = siteById(after, id);
      if (!nowSite) { mark("every row the board had is still on the wire: " + id, false, "row left the payload"); continue; }
      if (Number(was.type) !== 0 && Number(nowSite.type) === 0) levelled.push({ was, now: nowSite });
    }
    mark("the strike levelled at least one site row", levelled.length > 0,
      levelled.map((l) => l.was.name + " #" + l.was.id).join(", ") || "(none)");
    mark("the board did not lose a single row",
      sitesOf(after).length === before.size, before.size + " -> " + sitesOf(after).length);

    for (const l of levelled) {
      mark("the levelled row keeps its id and owner: " + l.was.name,
        String(l.now.id) === String(l.was.id) && l.now.owner === l.was.owner,
        JSON.stringify({ id: [l.was.id, l.now.id], owner: [l.was.owner, l.now.owner] }));
      mark("the levelled row carries the exe's cleared subtype (type 0): " + l.was.name,
        Number(l.now.type) === 0, "type " + l.was.type + " -> " + l.now.type);
      mark("the levelled row reads as no site kind: " + l.was.name,
        String(l.now.siteKind || "") === "", JSON.stringify({ kind: l.now.kind, siteKind: l.now.siteKind }));
    }

    // a city the strike did not touch still reads as a city: the arm proves the reader, not the ruin
    const untouched = sitesOf(after).find((s) => Number(s.type) === 4 && String(s.siteKind) === "city"
      && s.owner && !levelled.some((l) => String(l.now.id) === String(s.id)));
    mark("an untouched city still reads type 4 / kind city", Boolean(untouched),
      untouched ? untouched.name + " #" + untouched.id : "no live city row left in the payload");

    // ---- the territory paint keeps the levelled city's ground --------------------------------
    mark("the wire carries a territory paint table",
      Array.isArray(ownersOf(after)) && ownersOf(after).length > 0,
      after && after.ownership ? Object.keys(after.ownership).join(",") : "no ownership key");
    for (const l of levelled) {
      const regions = regionsOfSite(l.now.id);
      mark("the levelled city owns regions in the repo's region map: " + l.was.name, regions.length > 0, regions.length + " regions");
      const moved = regions.filter((rid) => ownershipAt(after, rid) !== l.was.owner);
      mark("the served paint still answers the levelled city's owner on every region: " + l.was.name,
        regions.length > 0 && moved.length === 0,
        "owner " + l.was.owner + ", paint " + JSON.stringify(regions.slice(0, 6).map((rid) => [rid, ownershipAt(after, rid)])),
      );
    }

    // ---- the ruin stops paying: the purse recomputed from the wire ---------------------------
    // v1 compared the served purse before vs after the strike. That delta is not the card's
    // measurement: the aftermath pass switches live cities between sides in the same turn
    // (the page itself reports "4 cities switched after the strike"), so the enemy's count can
    // move for a reason that has nothing to do with the ruin. The read below is the card's own
    // question - does a type-0 row still pay - answered against the payload, with the pre-strike
    // control line above proving the arithmetic.
    const payAfter = (after.opponent || {}).income || null;
    const enemySide = (levelled[0] && levelled[0].was.owner) || "red";
    const expectedAfter = payingFrom(after, enemySide);
    const enemyLevelled = levelled.filter((l) => l.was.owner === enemySide);
    mark("the strike levelled a PAYING enemy city (the arm measures the purse, not a base)",
      enemyLevelled.length > 0 && enemyLevelled.every((l) => Number(l.was.type) === 4),
      enemyLevelled.map((l) => l.was.name + " type" + l.was.type).join(", ") || "(none)");
    mark("the levelled row is not one of the enemy's paying city rows on the wire",
      enemyLevelled.length > 0 && enemyLevelled.every((l) => Number((siteById(after, l.now.id) || {}).type) !== 4),
      JSON.stringify(enemyLevelled.map((l) => [l.now.id, (siteById(after, l.now.id) || {}).type])));
    mark("the served enemy income equals the payload's own paying count (a ruin adds nothing)",
      Boolean(payAfter) && Number(payAfter.cities) === expectedAfter.paying,
      JSON.stringify({ served: payAfter, recomputed: expectedAfter, enemySide }));
    evidence.income = { payBefore, payAfter, expectedBefore, expectedAfter, enemySide };

    // ---- the page draws no city hover on the ruin -------------------------------------------
    const ruin = siteAt(after, { x: fired.site.x, y: fired.site.y });
    if (ruin) {
      const tip = await hoverCell({ x: ruin.x, y: ruin.y });
      mark("the page shows NO city hover line on the ruin",
        Boolean(tip) && (tip.hidden === true || !/city/i.test(tip.text || "")), JSON.stringify(tip));
    } else {
      mark("the ruin row is addressable at the aimed cell", false, "no row at " + fired.site.x + "," + fired.site.y);
    }
    if (untouched) {
      const liveTip = await hoverCell({ x: untouched.x, y: untouched.y });
      mark("the page STILL shows a city hover line on a live city",
        Boolean(liveTip) && liveTip.hidden === false && /city/i.test(liveTip.text || ""), JSON.stringify(liveTip));
    }

    await page.keyboard.press("Escape").catch(() => {});
    await page.screenshot({ path: path.join(OUT, "after-ruin-strike-" + stamp + ".png") });

    // ---- the reload arm: the ruin comes back from the room store ----------------------------
    await page.reload({ waitUntil: "domcontentloaded" });
    const back = await awaitRoom();
    mark("the reloaded page is back in the same room",
      Boolean(back) && String(back.era) === "1986", back ? "era " + back.era + " round " + back.round : "no room");
    for (const l of levelled) {
      const again = siteById(back, l.now.id);
      mark("the reloaded room still carries the ruin: " + l.was.name, Boolean(again),
        again ? JSON.stringify({ type: again.type, siteKind: again.siteKind, owner: again.owner }) : "row missing");
      if (!again) continue;
      mark("the resumed ruin still reads type 0 / no kind / its old owner: " + l.was.name,
        Number(again.type) === 0 && String(again.siteKind || "") === "" && again.owner === l.was.owner,
        JSON.stringify({ type: again.type, siteKind: again.siteKind, owner: [l.was.owner, again.owner] }));
      const regions = regionsOfSite(again.id);
      const moved = regions.filter((rid) => ownershipAt(back, rid) !== l.was.owner);
      mark("the reloaded paint still answers the ruin's owner: " + l.was.name,
        regions.length > 0 && moved.length === 0, "moved " + JSON.stringify(moved.slice(0, 6)) + " of " + regions.length);
    }
    evidence.afterReload = { era: back && back.era, round: back && back.round };
  }

  mark("zero page errors", pageErrors.length === 0, pageErrors.join(" | "));
  evidence.pageErrors = pageErrors;
  fs.writeFileSync(path.join(OUT, "pb546-live-" + stamp + ".json"), JSON.stringify(evidence, null, 2));
  console.log("evidence: " + OUT);
} catch (err) {
  failed += 1;
  console.error("LEG_ERROR", (err && err.stack) || String(err));
  await page.screenshot({ path: path.join(OUT, "leg-error-" + stamp + ".png") }).catch(() => {});
  fs.writeFileSync(path.join(OUT, "pb546-live-" + stamp + ".json"), JSON.stringify({ ...evidence, pageErrors }, null, 2));
} finally {
  await browser.close().catch(() => {});
}
console.log((failed ? "PB546LIVE FAILED — " : "PB546LIVE OK — ") + failed + " failed");
process.exit(failed ? 1 : 0);

// The wire snapshot of every row, keyed by id, taken BEFORE the strike so "type changed 4 -> 0" is
// a measured transition and not a row that was already dead.
function siteListSnapshot(r) {
  const map = new Map();
  for (const s of sitesOf(r)) map.set(String(s.id), { id: s.id, name: s.name, x: s.x, y: s.y, owner: s.owner, kind: s.kind, type: s.type });
  return map;
}

function before_room_opponent(r) {
  return (r && r.opponent) || null;
}
