// PB-372: the economy comparison, on the served page at 1280x800.
//
// Manual L282-283 / L487: the Alternate Function is "a comparison of resources owned by you and your
// opponent" - cities, oil fields and bases - plus units and income.
//
// This leg opens the Economy dialogue, switches to the Opponent view, and reads the three site rows
// against a census of the SAME public site table the page was sent (owner + type, counted in the page
// task that clicks the toggle, so the running clock cannot slip between the paint and the count). It
// also re-asserts the two things PB-372 must not break: the foe's unit row is a seen count (the
// fogged piece list), and their balance is still ??? - no cash figure, so the PB-367 pin holds.
//
//   node tests/e2e/pb372-opponent-compare.mjs --url=<base> --era=1942
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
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
  console.error("usage: node tests/e2e/pb372-opponent-compare.mjs --url=<base> [--era=1942] [--out=dir]");
  process.exit(2);
}
const ERA = String(argOf("era", "1942"));
const OUT = path.resolve(argOf("out", path.join(here, "pb372-" + ERA + "-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const results = [];
const pageErrors = [];
const check = (ok, label, detail = "") => {
  results.push({ ok: Boolean(ok), label, detail: String(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + detail : ""));
  return Boolean(ok);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));

async function served() {
  try {
    return await (await fetch(BASE + "/api/version", { cache: "no-store" })).json();
  } catch (err) {
    return { short: null, source: "unreachable", error: String(err) };
  }
}

try {
  const servedBefore = await served();
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = (process.env.E2E_PREFIX || "pb372") + Date.now().toString(36).slice(-8);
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
  // 1986 opens in the cold war; a peacetime board pays a tick, not a payday, and the comparison is a
  // war reading, so end it the way a player does.
  const peace = await page.evaluate(() => (window.__chq.room() || {}).peace || null);
  if (peace && peace.active) {
    await page.click('.navbtn[data-dialog="war"]');
    await page.waitForFunction(() => {
      const btn = [...document.querySelectorAll("#dialogBody button")].find((b) => /hostilit/i.test(b.textContent || ""));
      if (!btn) return false;
      btn.click();
      return true;
    }, null, { timeout: 15000 }).catch(() => {});
    await page.click("#dialogClose").catch(() => {});
    await sleep(800);
  }

  const reading = await page.evaluate(() => {
    const room = window.__chq.room() || {};
    const you = room.you || "blue";
    const foe = you === "blue" ? "red" : "blue";
    document.querySelector('#nav button[data-dialog="economy"]').click();
    const toggle = document.querySelector('button[data-economy-view="opponent"]');
    if (toggle) toggle.click();
    const rows = {};
    for (const dt of document.querySelectorAll("#dialogBody dt")) {
      const dd = dt.nextElementSibling;
      rows[dt.textContent] = dd ? dd.textContent : "";
    }
    const census = { city: 0, base: 0, oilfield: 0 };
    for (const site of room.sites || []) {
      if (site.owner !== foe) continue;
      const type = Number(site.type);
      if (type === 4) census.city += 1;
      else if (type === 3) census.base += 1;
      else if (type === 5) census.oilfield += 1;
    }
    return {
      rows,
      census,
      togglePresent: Boolean(toggle),
      seenFoeUnits: (room.pieces || []).filter((p) => p.side === foe).length,
      ownHoldings: (() => {
        const own = { city: 0, base: 0, oilfield: 0 };
        for (const site of room.sites || []) {
          if (site.owner !== you) continue;
          const type = Number(site.type);
          if (type === 4) own.city += 1;
          else if (type === 3) own.base += 1;
          else if (type === 5) own.oilfield += 1;
        }
        return own;
      })(),
      viewport: { w: window.innerWidth, h: window.innerHeight },
    };
  });

  check(reading.togglePresent, "the Economy dialogue offers the opponent view");
  // PB-372 rider (manual L283 / L487: ONE display comparing your resources with your opponent's, "the
  // number of each that you hold"): each held row prints the foe's count and yours, e.g.
  // "Cities held 16 (you 29)". Asserted as literal text AND parsed, so a row that dropped the
  // parenthetical or printed our count twice cannot pass.
  const pairOf = (text) => {
    const hit = /^(\d+) \(you (\d+)\)$/.exec(String(text || ""));
    return hit ? { foe: Number(hit[1]), you: Number(hit[2]) } : null;
  };
  for (const [label, key] of [["Cities held", "city"], ["Bases held", "base"], ["Oilfields held", "oilfield"]]) {
    const text = reading.rows[label];
    const pair = pairOf(text);
    check(pair !== null, label + " prints both sides as '<foe> (you <you>)'", String(text));
    if (!pair) continue;
    check(pair.foe === reading.census[key] && pair.you === reading.ownHoldings[key],
      label + " prints the foe's count and yours", text + " vs foe " + reading.census[key] + " / you " + reading.ownHoldings[key]);
  }
  check(!reading.rows["Opponent cities held"] && !reading.rows["Opponent bases held"] && !reading.rows["Opponent oilfields held"],
    "the old foe-only held rows are gone", Object.keys(reading.rows).join(","));
  check(reading.rows["Opponent units seen"] === String(reading.seenFoeUnits),
    "the foe's unit row is the seen count", reading.rows["Opponent units seen"] + " vs " + reading.seenFoeUnits);
  check(reading.rows["Opponent balance"] === "???",
    "the foe's balance is still ??? (no cash figure)", String(reading.rows["Opponent balance"]));
  check(!("Opponent pool" in reading.rows) && !("Opponent cash" in reading.rows),
    "no opponent pool or cash row exists", Object.keys(reading.rows).join(","));
  check(reading.viewport.w === 1280 && reading.viewport.h === 800, "the leg ran at 1280x800", JSON.stringify(reading.viewport));

  await page.screenshot({ path: path.join(OUT, "pb372-opponent-compare-" + ERA + "-1280x800.png") });
  check(pageErrors.length === 0, "0 page errors", pageErrors.join(" | "));

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb372-opponent-compare", base: BASE, era: ERA, served: servedBefore,
    rows: reading.rows, census: reading.census, ownHoldings: reading.ownHoldings,
    seenFoeUnits: reading.seenFoeUnits, pageErrors, checks: results,
    passed: results.length - failed.length, failed: failed.length, startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB372 summary (" + BASE + ", era " + ERA + ")");
  console.log("  served " + (servedBefore.short || "unreachable") + " source=" + (servedBefore.source || "?"));
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb372 leg threw: " + (err && err.stack ? err.stack : err));
  await browser.close().catch(() => {});
  process.exit(1);
}
