// PB-373: the "Repairs" cue on the served page, at 1280x800.
//
// Manual L700-703: "Each round the unit is in such a space, it recovers some of its lost strength...
// and the message 'Repairs' appears above the unit."
//
// A repairing unit is not reachable in a gate run - it takes a damaged piece standing on a friendly
// city/base/oil field across a tick - so this leg uses the page's own preview seam (the same shape as
// PB-323's stripPreview): __chq.repairTip(piece) runs the page's REAL producer (badgeGroups +
// badgeHoverText) and paints the page's REAL #badgeTip. The leg asserts the text the producer returns,
// the text the tooltip element carries, and that the tooltip is visible over the board; it does not
// compose the string itself.
//
//   node tests/e2e/pb373-repair-cue.mjs --url=<base> [--era=1986]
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
  console.error("usage: node tests/e2e/pb373-repair-cue.mjs --url=<base> [--era=1986] [--out=dir]");
  process.exit(2);
}
const ERA = String(argOf("era", "1986"));
const OUT = path.resolve(argOf("out", path.join(here, "pb373-" + ERA + "-" + new Date().toISOString().replace(/[:.]/g, "-"))));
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
    const name = (process.env.E2E_PREFIX || "pb373") + Date.now().toString(36).slice(-8);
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

  const reading = await page.evaluate(() => {
    const base = { side: "blue", domain: "land", kind: "infantry", x: 40, y: 40, path: [], pace: 1, facing: null, fighting: null, shots: 0, maxStrength: 100 };
    const hurt = { ...base, id: "blue:infantry:probe", strength: 80, repairing: true };
    const healthy = { ...base, id: "blue:infantry:whole", strength: 100, repairing: false };
    const hurtIdle = { ...base, id: "blue:infantry:idle", strength: 80, repairing: false };
    const tip = (piece) => window.__chq.repairTip(piece);
    const el = document.getElementById("badgeTip");
    const hurtText = tip(hurt);
    const painted = { text: el ? el.textContent : "", visible: Boolean(el) && !el.classList.contains("hidden") };
    const healthyText = tip(healthy);
    const idleText = tip(hurtIdle);
    const hiddenAfter = el ? el.classList.contains("hidden") : null;
    // Restore the frame the way a hover would leave it, then repaint the cue for the screenshot.
    const shot = tip(hurt);
    const shotEl = el ? { text: el.textContent, visible: !el.classList.contains("hidden"), rect: el.getBoundingClientRect().toJSON() } : null;
    return { hurtText, painted, healthyText, idleText, hiddenAfter, shot, shotEl, viewport: { w: window.innerWidth, h: window.innerHeight } };
  });

  check(reading.hurtText.includes("Repairs"), "the producer's tooltip carries the manual's word", JSON.stringify(reading.hurtText));
  check(reading.hurtText === "Infantry · strength 80/100 · Repairs", "the tooltip reads type, bar and the cue", JSON.stringify(reading.hurtText));
  check(reading.painted.visible && reading.painted.text === reading.hurtText, "the page's own #badgeTip paints that text", JSON.stringify(reading.painted));
  check(!reading.healthyText.includes("Repairs"), "a full-strength piece shows no cue", JSON.stringify(reading.healthyText));
  check(!reading.idleText.includes("Repairs"), "a damaged piece that is not repairing shows no cue", JSON.stringify(reading.idleText));
  check(reading.shotEl && reading.shotEl.visible && reading.shotEl.text.includes("Repairs"), "the cue is on the board when the frame is taken", JSON.stringify(reading.shotEl));
  check(reading.viewport.w === 1280 && reading.viewport.h === 800, "the leg ran at 1280x800", JSON.stringify(reading.viewport));

  await sleep(150);
  await page.screenshot({ path: path.join(OUT, "pb373-repair-cue-" + ERA + "-1280x800.png") });
  check(pageErrors.length === 0, "0 page errors", pageErrors.join(" | "));

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb373-repair-cue", base: BASE, era: ERA, served: servedBefore,
    hurtText: reading.hurtText, healthyText: reading.healthyText, idleText: reading.idleText,
    painted: reading.painted, shotEl: reading.shotEl, pageErrors, checks: results,
    passed: results.length - failed.length, failed: failed.length, startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB373 summary (" + BASE + ", era " + ERA + ")");
  console.log("  served " + (servedBefore.short || "unreachable") + " source=" + (servedBefore.source || "?"));
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb373 leg threw: " + (err && err.stack ? err.stack : err));
  await browser.close().catch(() => {});
  process.exit(1);
}
