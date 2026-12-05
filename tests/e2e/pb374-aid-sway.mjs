// PB-374 live leg - foreign aid in 1986 at 1280x800, on the served page.
//
// Manual p.30-31: aid moves a NATION one step (hostile -> neutral -> allied), a nation with more
// cities takes more gifts, and a city inside the opponent's home country can never be a target.
// This leg walks the player's own door (Kit -> Foreign aid -> click a city) in a real 1986 match
// against the bot and reads the room, the notes and the log - no synthetic fixture, no re-implemented
// price.
//
//   node tests/e2e/pb374-aid-sway.mjs --url=<base> [--era=1986] [--out=dir]
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};
const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb374-aid-sway.mjs --url=<base> [--era=1986] [--out=dir]");
  process.exit(2);
}
const ERA = String(argOf("era", "1986"));
const OUT = path.resolve(argOf("out", path.join(here, "pb374-" + ERA + "-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const results = [];
const pageErrors = [];
const check = (ok, label, detail = "") => {
  results.push({ ok: Boolean(ok), label, detail: String(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + detail : ""));
  return Boolean(ok);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function served() {
  try {
    return await (await fetch(BASE + "/api/version", { cache: "no-store" })).json();
  } catch (err) {
    return { short: null, source: "unreachable", error: String(err) };
  }
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));

const room = () => page.evaluate(() => window.__chq.room());
const said = () => page.evaluate(() => window.__chq.toast());

async function clickCell(cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const vp = page.viewportSize();
  if (!point || point.x < 2 || point.y < 2 || point.x > vp.width - 2 || point.y > vp.height - 2) {
    await page.click("#camFit").catch(() => {});
    await sleep(250);
    const again = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    if (!again) return false;
    await page.mouse.click(again.x, again.y);
    await sleep(180);
    return true;
  }
  await page.mouse.click(point.x, point.y);
  await sleep(180);
  return true;
}

async function openKit() {
  if (!(await page.isVisible("div.shop.tools button.buy"))) {
    await page.click('.navbtn[data-dialog="kit"]').catch(() => {});
    await page.waitForSelector("div.shop.tools button.buy", { timeout: 8000 }).catch(() => {});
  }
}

async function armAid() {
  await openKit();
  await page.click("div.shop.tools button.buy:has-text('Foreign aid')");
  await sleep(150);
}

let failed = 0;
try {
  const before = await served();
  console.log("served before the leg: " + JSON.stringify(before));

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = (process.env.E2E_PREFIX || "pb374") + Date.now().toString(36).slice(-8);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 10));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  }
  check(true, "signed in");
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((w) => window.__chq.room() && String(window.__chq.room().era) === w, ERA, { timeout: 25000, polling: 100 });
  check(true, "Play a bot opens a " + ERA + " match");

  const view = await room();
  const myTurn = view && view.seat;
  check(Boolean(myTurn), "the page is seated in the match", "round " + (view && view.round));

  // The clock must run: a held clock refuses a tool.
  for (let i = 0; i < 6; i += 1) {
    const cur = await room();
    if (!cur) break;
    if (cur.clock === "running") break;
    await page.click("#clockBtn").catch(() => {});
    await sleep(400);
  }
  check((await room()).clock === "running", "the clock runs, so a tool is not refused for the pause");

  // The target: a red city OUTSIDE red's home country, in the largest such nation this board has,
  // so "several uses" is more than two and the nation's size is visible in the count.
  const sites = (view.sites || []).slice();
  const redCities = sites.filter((site) => site.owner === "red" && site.kind === "city");
  const redSeat = (view.capitals && view.capitals.red) || null;
  const seatSite = redSeat ? sites.find((s) => Number(s.x) === Number(redSeat.x) && Number(s.y) === Number(redSeat.y)) : null;
  const redHome = seatSite && seatSite.country_id !== undefined && seatSite.country_id !== null ? Number(seatSite.country_id) : null;
  const inHome = (site) => redHome !== null && Number(site.country_id) === redHome;
  const abroad = redCities.filter((site) => !inHome(site));
  if (!abroad.length) throw new Error("the " + ERA + " board has no red city outside red's home country");
  const sizeOf = (site) => sites.filter((s) => s.kind === "city" && Number(s.country_id) === Number(site.country_id)).length;
  const target = abroad.slice().sort((a, b) => sizeOf(b) - sizeOf(a) || Number(a.id) - Number(b.id))[0];
  const needed = Math.max(1, sizeOf(target));
  const homeCity = redCities.filter(inHome).sort((a, b) => Number(a.id) - Number(b.id))[0] || null;
  console.log("target " + target.name + " (id " + target.id + ", nation of " + needed + " cities); home-city refusal target "
    + (homeCity ? homeCity.name : "none"));

  await armAid();
  const armed = await said();
  check(/pick the city you want to sway/i.test(armed), "the Aid button arms a city picker", armed);
  await clickCell({ x: target.x, y: target.y });
  await sleep(400);
  const firstNote = await said();
  check(/Foreign aid to /.test(String(firstNote)), "the first gift answers with the aid sentence", firstNote);
  check(new RegExp("gifts banked; \\d+ more to turn|has gone neutral").test(String(firstNote)),
    "the first gift reports what is banked, what remains, or its step", firstNote);

  let cur = await room();
  let gifts = 1;
  const notes = [firstNote];
  let sawNeutral = /has gone neutral/.test(String(firstNote));
  // Gifts until the nation is allied. The ceiling is the staged arithmetic (2 steps x nation size)
  // plus slack for a counter-gift the bot may bank; the loop stops the moment the city is ours.
  while (gifts < 2 * needed + 3) {
    const here = (cur.sites || []).find((site) => site.id === target.id);
    if (here && here.owner === "blue") break;
    if (await page.isVisible("div.shop.tools button.buy")) {
      await page.click("div.shop.tools button.buy:has-text('Foreign aid')");
      await sleep(150);
    } else {
      await armAid();
    }
    await clickCell({ x: target.x, y: target.y });
    await sleep(450);
    notes.push(await said());
    gifts += 1;
    cur = await room();
    if (/has gone neutral/.test(String(notes[notes.length - 1]))) sawNeutral = true;
  }

  const mine = (cur.sites || []).find((site) => site.id === target.id);
  check(Boolean(mine && mine.owner === "blue"), "the nation comes over to the player",
    target.name + " owner " + (mine && mine.owner) + " after " + gifts + " gifts (nation of " + needed + ")");
  check(sawNeutral, "the nation passed through the neutral step first",
    "neutral note seen: " + sawNeutral);
  check(/come over to your side/.test(String(notes[notes.length - 1])),
    "the allied step has its own sentence", notes[notes.length - 1]);
  check(gifts >= 2, "the campaign took more than one use of foreign aid", gifts + " gifts");
  // A tool's line belongs to the round that follows it, and the round is 5 s, so wait for one tick.
  const logged = await page.waitForFunction(
    () => (window.__chq.log() || []).some((row) => /aid reached /.test(String(row.text || ""))),
    null, { timeout: 15000, polling: 200 }).then(() => true).catch(() => false);
  const logRows = await page.evaluate(() => window.__chq.log() || []);
  check(logged, "the round log names the aid that landed",
    logRows.map((r) => String(r.text)).filter((t) => /aid/.test(t)).slice(-2).join(" | "));
  const alliedShot = path.join(OUT, "pb374-aid-allied-1280x800.png");
  await page.screenshot({ path: alliedShot });

  // A second campaign on the board's largest NEUTRAL nation: the manual's "the more cities it has,
  // the more it will take to sway it" is visible in the count, and a neutral nation goes straight to
  // the allied step (there is no other side to unseat).
  const neutralCities = sites.filter((site) => site.kind === "city" && (site.owner === null || site.owner === undefined));
  const neutralByNation = new Map();
  for (const site of neutralCities) {
    const key = String(site.country_id);
    if (!neutralByNation.has(key)) neutralByNation.set(key, []);
    neutralByNation.get(key).push(site);
  }
  const biggest = [...neutralByNation.values()].sort((a, b) => b.length - a.length)[0] || [];
  if (biggest.length >= 2) {
    const pick = biggest.slice().sort((a, b) => Number(a.id) - Number(b.id))[0];
    const want = biggest.length;
    let n = 0;
    let rows = [];
    while (n < want + 2) {
      const here = (await room()).sites.find((site) => site.id === pick.id);
      if (here && here.owner === "blue") break;
      await armAid();
      await clickCell({ x: pick.x, y: pick.y });
      await sleep(400);
      rows.push(await said());
      n += 1;
      if (/has come over to your side/.test(String(rows[rows.length - 1]))) break;
    }
    const done = (await room()).sites.find((site) => site.id === pick.id);
    check(Boolean(done && done.owner === "blue"), "a neutral nation of " + want + " cities comes over",
      pick.name + " owner " + (done && done.owner) + " after " + n + " gifts");
    check(n >= want, "the neutral campaign costs at least one gift per city (the bot may counter-gift)",
      n + " gifts for " + want + " cities");
    check(rows.slice(0, -1).every((note) => /gifts banked; \d+ more to turn/.test(String(note))),
      "the gifts before the threshold all report what is banked and what remains", rows.slice(0, -1).map(String).join(" | ").slice(0, 200));
  } else {
    check(false, "the board offers no neutral nation of two or more cities");
  }

  // The home-country refusal, on the served page's own sentence.
  if (homeCity) {
    await armAid();
    await clickCell({ x: homeCity.x, y: homeCity.y });
    await sleep(450);
    const refused = await said();
    check(/inside the opponent's home country/i.test(String(refused)),
      "a city inside the opponent's home country is refused", refused);
    const after = await room();
    const still = (after.sites || []).find((site) => site.id === homeCity.id);
    check(Boolean(still) && still.owner === "red", "the refused pick changed no owner", homeCity.name + " " + (still && still.owner));
  } else {
    check(false, "the board names no red city in red's home country to refuse");
  }

  const shot = path.join(OUT, "pb374-aid-refusal-1280x800.png");
  await page.screenshot({ path: shot });
  writeFileSync(path.join(OUT, "notes.json"), JSON.stringify({ target: target.name, needed, gifts, notes, pageErrors }, null, 2));
  const after = await served();
  check(before.short === after.short, "the served literal did not move during the leg",
    String(before.short) + " -> " + String(after.short));
  check(pageErrors.length === 0, "0 page errors", JSON.stringify(pageErrors).slice(0, 200));
  check(results.filter((r) => !r.ok).length === 0, "all checks passed");
} catch (err) {
  failed += 1;
  console.log("FAIL the leg threw: " + (err && err.stack ? err.stack : err));
} finally {
  const bad = results.filter((r) => !r.ok).length + failed;
  const summary = results.length + " passed, " + bad + " failed, " + (results.length + bad) + " checks";
  console.log(summary);
  console.log("evidence " + OUT);
  await browser.close();
  if (bad) process.exit(1);
  console.log("PB374_OK " + summary);
}
