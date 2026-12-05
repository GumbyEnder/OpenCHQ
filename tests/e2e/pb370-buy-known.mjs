// PB-370: the Buy panel's live leg - the column words and the Known census, on the served page.
//
// Manual p.28 (manual_pages.txt L850): "the numbers of each unit type which you possess ("Count"),
// and the number of enemy units that are visible ("Known") ... includes only those units currently
// visible to you."
//
// What this reads off the PAGE, not the module: the head cells' own words, each row's Known number
// against a census of the enemy pieces the page was actually sent (its fogged room), and the
// footnote. A census the page cannot see - a hidden enemy - cannot be compared here; the node pin
// (web/test/nodes/pb370_buy_known.mjs) is the arm that holds the fog, and this leg reports how many
// enemy pieces the fog left visible so the two can be read together.
//
//   node tests/e2e/pb370-buy-known.mjs --url=https://openchq-web-production.up.railway.app --era=1942
//
// Evidence: verdict.json (per-row Known, the census, page errors) and a 1280x800 screenshot.

import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return fallback;
}

const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb370-buy-known.mjs --url=<local or live base url> [--era=1942] [--out=dir]");
  process.exit(2);
}
const ERA = String(argOf("era", "1942"));
const OUT = path.resolve(argOf("out", path.join(here, "pb370-buy-known-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const results = [];
function check(ok, label, detail = "") {
  results.push({ ok: Boolean(ok), label, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
  return Boolean(ok);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pageErrors = [];

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));

async function servedVersion() {
  try {
    const res = await fetch(BASE + "/api/version", { cache: "no-store" });
    return await res.json();
  } catch (err) {
    return { commit: null, short: null, source: "unreachable", error: String(err) };
  }
}

async function signIn() {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (await page.evaluate(() => Boolean(window.__chq && window.__chq.me()))) return "session";
  const user = process.env.E2E_USER || "";
  const pass = process.env.E2E_PASS || "";
  if (user && pass) {
    await page.fill("#login input[name=username]", user);
    await page.fill("#login input[name=password]", pass);
    await page.click("#login button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
    return user;
  }
  const name = (process.env.E2E_PREFIX || "pb370") + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  return name;
}

async function playBot(era) {
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(
    (wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted,
    era,
    { timeout: 25000, polling: 100 }
  );
}

// 1986 and 2023 open in the cold war (PB-245b), where every enemy is hidden by rule rather than by
// the sight radius; the leg ends it the way a player does so the census is a war's fog, not a peace.
async function beginHostilities() {
  const peace = await page.evaluate(() => (window.__chq.room() || {}).peace || null);
  if (!peace || peace.active !== true) return false;
  await page.click('.navbtn[data-dialog="war"]');
  await page.waitForFunction(() => {
    const btn = [...document.querySelectorAll("#dialogBody button")].find((b) => /hostilit/i.test(b.textContent || ""));
    if (!btn) return false;
    btn.click();
    return true;
  }, null, { timeout: 15000 }).catch(() => {});
  await page.waitForFunction(() => !((window.__chq.room() || {}).peace || {}).active, null, { timeout: 30000, polling: 100 })
    .catch(() => {});
  await page.click("#dialogClose").catch(() => {});
  return true;
}

async function main() {
  const served = await servedVersion();
  const user = await signIn();
  check(true, "signed in (" + (user === "session" ? "existing session" : user) + ")");
  await playBot(ERA);
  check(true, "Play a bot opens a " + ERA + " match");
  await beginHostilities();
  await sleep(800);

  // Open the panel and read it in ONE page task. The Buy table is painted from the room the page
  // held at the click, and the clock keeps running underneath: an open->await->read sequence compares
  // a snapshot against a board that has moved (the bot walks out of sight and the panel's numbers go
  // stale in seconds). Clicking inside the evaluate makes the census and the paint the same instant.
  const panel = await page.evaluate(() => {
    const openButton = document.querySelector('#nav button[data-dialog="buy"]');
    if (openButton) openButton.click();
    const head = [...document.querySelectorAll("#dialogBody .buyrow.head span")].map((span) => span.textContent);
    const rows = [...document.querySelectorAll("#dialogBody .buyrow[data-kind]")].map((row) => {
      // The row's DIRECT span children are the four columns; the Unit cell nests the badge's own
      // spans, and a descendant query catches those and shifts every column by two.
      const cells = [...row.children].filter((el) => el.tagName === "SPAN").map((span) => span.textContent);
      return { kind: row.dataset.kind, label: cells[0], count: cells[1], known: cells[2], cost: cells[3] };
    });
    const foot = [...document.querySelectorAll("#dialogBody .dialogfoot")].map((p) => p.textContent);
    const room = window.__chq.room() || {};
    const you = room.you || "";
    const paintedAt = room.round;
    const enemy = you === "blue" ? "red" : "blue";
    const census = {};
    for (const piece of room.pieces || []) {
      if (piece.side !== enemy || !piece.kind) continue;
      census[piece.kind] = (census[piece.kind] || 0) + 1;
    }
    const orbit = {};
    for (const sat of room.satellites || []) {
      if (!sat || sat.side !== enemy || sat.orbit === false) continue;
      orbit[sat.kind] = (orbit[sat.kind] || 0) + 1;
    }
    return {
      head, rows, foot, census, orbit,
      enemyVisible: (room.pieces || []).filter((piece) => piece.side === enemy).length,
      ownPieces: (room.pieces || []).filter((piece) => piece.side === you).length,
      round: room.round,
      paintedAt,
      viewport: { w: window.innerWidth, h: window.innerHeight },
    };
  });

  check(panel.head.join("/") === "Unit/Count/Known/Cost",
    "the head cells read Unit / Count / Known / Cost", panel.head.join("/"));
  check(panel.rows.length > 0, "the panel lists shop rows", panel.rows.length);
  check(panel.foot.some((line) => /Known counts only enemy units you can see now\./.test(line)),
    "the footnote says Known counts only enemy units you can see now", panel.foot.join(" | "));
  check(!panel.foot.some((line) => /^Seen counts only/.test(line)),
    "the old footnote sentence is gone", panel.foot.join(" | "));

  // Every row's Known is the per-type count of enemy pieces the page holds; a satellite row counts
  // the enemy's satellites in orbit, which is the one enemy object its payload carries on purpose.
  const mismatches = [];
  for (const row of panel.rows) {
    const wanted = Object.hasOwn(panel.orbit, row.kind) || /Sat$/.test(row.kind)
      ? (panel.orbit[row.kind] || 0)
      : (panel.census[row.kind] || 0);
    if (Number(row.known) !== wanted) mismatches.push(row.kind + " panel " + row.known + " census " + wanted);
  }
  check(mismatches.length === 0, "every row's Known equals the visible enemy census", mismatches.join("; ") || "all rows match");
  check(panel.viewport.w === 1280 && panel.viewport.h === 800, "the leg ran at 1280x800", JSON.stringify(panel.viewport));

  await page.screenshot({ path: path.join(OUT, "pb370-buy-panel-" + ERA + "-1280x800.png") });
  check(pageErrors.length === 0, "0 page errors", pageErrors.join(" | "));

  const failed = results.filter((row) => !row.ok);
  const verdict = {
    leg: "pb370-buy-known",
    base: BASE,
    era: ERA,
    served,
    round: panel.round,
    head: panel.head,
    rows: panel.rows,
    census: panel.census,
    orbit: panel.orbit,
    enemyVisible: panel.enemyVisible,
    ownPieces: panel.ownPieces,
    pageErrors,
    checks: results,
    passed: results.length - failed.length,
    failed: failed.length,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try {
    md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex");
  } catch { /* placeholder */ }
  let git = "no-git";
  try {
    git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { /* copied leg */ }
  console.log("");
  console.log("PB370 summary (" + BASE + ", era " + ERA + ")");
  console.log("  served " + (served.short || "unreachable") + " source=" + (served.source || "?"));
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
}

try {
  await main();
} catch (err) {
  console.error("pb370 leg threw: " + (err && err.stack ? err.stack : err));
  await browser.close().catch(() => {});
  process.exit(1);
}
