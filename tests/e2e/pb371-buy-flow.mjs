// PB-371: the buy flow, against the manual's own sentence.
//
// Manual p.28 (manual_pages.txt L852): "The money is instantly subtracted from your funds and the
// production screen vanishes. You are then asked to place the new unit."
//
// The remake's order is ARM -> place -> charge, and that is a PORT DECISION (PB-371 report): the
// panel closes and the prompt appears when the row is armed, and the pool drops in the same server
// operation that puts the piece on the board. This leg measures exactly that, and reds if the panel
// is still open after the arm, if the arm spends money, or if the charge and the piece do not land
// on the same painted frame.
//
//   node tests/e2e/pb371-buy-flow.mjs --url=https://openchq-web-production.up.railway.app
//   node tests/e2e/pb371-buy-flow.mjs --url=http://127.0.0.1:8094 --era=1986
//
// Evidence: a JSON verdict, the frame samples around the buy, and a 1280x800 screenshot.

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
  console.error("usage: node tests/e2e/pb371-buy-flow.mjs --url=<local or live base url> [--era=1942] [--out=dir]");
  process.exit(2);
}
const ERA = String(argOf("era", "1942"));
const OUT = path.resolve(argOf("out", path.join(here, "pb371-buy-flow-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(ok, label, detail = "") {
  results.push({ ok: Boolean(ok), label, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail && (!ok || typeof detail === "string") ? " — " + detail : ""));
  return Boolean(ok);
}

const pageErrors = [];
const consoleErrors = [];

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});

const roomOf = () => page.evaluate(() => window.__chq.room());
const toast = () => page.evaluate(() => window.__chq.toast());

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
  const name = (process.env.E2E_PREFIX || "pb371") + Date.now().toString(36).slice(-8);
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
  return roomOf();
}

// 1986 and 2023 open in the cold war (PB-245b): a peacetime board refuses orders, so the leg leaves
// it the way a player does. A 1918/1942 run has no peace and this is a no-op.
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

async function clickCell(cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (point.x < 0 || point.y < 0 || point.x > size.width || point.y > size.height) {
    await page.click("#camFit");
    return clickCell(cell);
  }
  await page.mouse.click(point.x, point.y);
  return point;
}

// One sample per painted frame: the pool the page holds, the purse the strip prints, the piece count
// and whether the dialogue is open. Same-frame claims are read off this, never off two awaits.
const START_SAMPLER = () => page.evaluate(() => {
  const frames = [];
  window.__pb371 = frames;
  const sample = () => {
    const room = window.__chq.room() || {};
    const you = room.you || "";
    const purse = document.getElementById("purseChip");
    const dialog = document.getElementById("dialog");
    frames.push({
      t: Math.round(performance.now()),
      cash: room.seat && Number.isFinite(Number(room.seat.cash)) ? Number(room.seat.cash) : null,
      purse: purse ? String(purse.textContent || "") : "",
      own: (room.pieces || []).filter((piece) => piece.side === you).length,
      dialog: dialog ? !dialog.classList.contains("hidden") : null,
    });
    if (frames.length < 4000) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
});

const FRAMES = () => page.evaluate(() => (window.__pb371 || []).slice());

async function main() {
  const servedBefore = await servedVersion();
  const user = await signIn();
  check(true, "signed in (" + (user === "session" ? "existing session" : user) + ")");
  const room = await playBot(ERA);
  check(Boolean(room && room.seat), "Play a bot opens a " + ERA + " match");
  const leftPeace = await beginHostilities();
  if (leftPeace) {
    check(true, "the " + ERA + " cold war was ended the way a player ends it (Begin Hostilities)");
    await sleep(600);
  }

  // ---- ARM ---------------------------------------------------------------------------------
  await page.click('#nav button[data-dialog="buy"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
  const headCells = await page.evaluate(() => [...document.querySelectorAll("#dialogBody .buyrow.head span")].map((s) => s.textContent));
  check(headCells.join("/") === "Unit/Count/Known/Cost", "the buy panel's head reads Unit/Count/Known/Cost (PB-370)", headCells.join("/"));

  const before = await roomOf();
  const cashBefore = Number(before.seat.cash);
  // The cheapest affordable land row is the one a player reaches for; its price is the drop the
  // pool must show.
  const row = (before.shop || []).find((entry) => entry.domain === "land" && Number(entry.price) <= cashBefore) || null;
  check(Boolean(row), "the " + ERA + " shop sells an affordable land unit", row ? row.kind + " " + row.price : "none");
  if (!row) return;
  await START_SAMPLER();
  const purseBefore = await page.evaluate(() => String((document.getElementById("purseChip") || {}).textContent || ""));
  await page.click('button.buyrow[data-kind="' + row.kind + '"]');
  await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 15000 }).catch(() => {});
  await sleep(250);

  const armed = await page.evaluate(() => ({
    dialogOpen: !document.getElementById("dialog").classList.contains("hidden"),
    state: window.__chq.state(),
    toast: window.__chq.toast(),
    cash: (window.__chq.room().seat || {}).cash,
    purse: String((document.getElementById("purseChip") || {}).textContent || ""),
  }));
  check(!armed.dialogOpen, "the Buy panel is gone after the row is armed (manual: 'the production screen vanishes')");
  check(Boolean(armed.state.placement), "the server's placement mask is armed");
  check(/^Buy /.test(armed.toast) && /click one of the highlighted/i.test(armed.toast),
    "the page asks the player to place the unit", armed.toast);
  // PORT DECISION, measured rather than assumed: arming costs nothing.
  check(Number(armed.cash) === cashBefore,
    "arming does not spend money (PORT DECISION: the remake charges at the placement click)", "cash " + armed.cash + " vs " + cashBefore);
  check(armed.purse === purseBefore, "the strip's purse is unchanged by the arm", armed.purse);

  // ---- PLACE (the buy) ---------------------------------------------------------------------
  const cells = await page.evaluate(() => window.__chq.legalCells(600));
  check(cells.length > 0, "the server offers cells for the placement", cells.length);
  if (!cells.length) return;
  const capital = (before.capitals && before.capitals[before.you]) || { x: 0, y: 0 };
  const near = (cell) => Math.abs(cell.x - capital.x) + Math.abs(cell.y - capital.y);
  const target = [...cells].sort((a, b) => near(a) - near(b))[0];
  await clickCell(target);
  await page.waitForFunction(
    (cash) => {
      const room = window.__chq.room();
      return room && room.seat && Number(room.seat.cash) < cash;
    },
    cashBefore,
    { timeout: 20000, polling: 30 }
  ).catch(() => {});
  await sleep(300);

  const after = await roomOf();
  const cashAfter = Number(after.seat && after.seat.cash);
  check(cashAfter === cashBefore - Number(row.price),
    "the pool drops by the row's own price", cashBefore + " -> " + cashAfter + " (price " + row.price + ")");
  const bought = (after.pieces || []).filter(
    (piece) => piece.side === after.you && piece.kind === row.kind && String(piece.id).startsWith(after.you + ":" + row.kind + ":")
  );
  check(bought.length >= 1, "the piece is on the board after the click", bought.map((p) => p.id + "@" + p.x + "," + p.y).join(","));
  const stateAfter = await page.evaluate(() => window.__chq.state());
  check(stateAfter.buying === null && stateAfter.placement === false, "the cursor is cleared after the purchase",
    JSON.stringify({ buying: stateAfter.buying, placement: stateAfter.placement }));
  const saidAfter = await toast();
  check(new RegExp("Bought ").test(saidAfter), "the purchase line names the purchase", saidAfter);

  // ---- SAME FRAME --------------------------------------------------------------------------
  const frames = await FRAMES();
  const ownBefore = (before.pieces || []).filter((piece) => piece.side === before.you).length;
  // The drop is identified by BOTH facts at once: the new pool and one more of our pieces. A payday
  // landing mid-leg moves the cash too, so the cash alone is not the signature of the buy.
  const firstDrop = frames.findIndex((f) => f.cash === cashAfter && f.own > ownBefore);
  const beforeDrop = firstDrop > 0 ? frames[firstDrop - 1] : null;
  const dropped = firstDrop >= 0 ? frames[firstDrop] : null;
  check(Boolean(dropped), "the sampler caught the frame the pool dropped", frames.length + " frames");
  if (dropped) {
    check(dropped.own >= bought.length, "the piece is in the same frame as the drop",
      JSON.stringify({ own: dropped.own, bought: bought.length }));
    check(dropped.purse !== purseBefore,
      "the strip's purse repaints in that frame", purseBefore + " -> " + dropped.purse);
    check(dropped.dialog === false, "the panel is closed in the frame the pool drops");
  }
  if (beforeDrop) {
    check(beforeDrop.cash === cashBefore, "the frame before the drop still held the old pool", String(beforeDrop.cash));
  }
  writeFileSync(path.join(OUT, "frames.json"), JSON.stringify({
    cashBefore, cashAfter, price: Number(row.price),
    purseBefore, purseAfter: dropped ? dropped.purse : null,
    around: frames.slice(Math.max(0, firstDrop - 3), firstDrop + 4),
  }, null, 2));

  // ---- mistakes ----------------------------------------------------------------------------
  await page.screenshot({ path: path.join(OUT, "pb371-buy-flow-" + ERA + "-1280x800.png") });
  check(pageErrors.length === 0, "0 page errors", pageErrors.join(" | "));
  check(consoleErrors.length === 0, "0 console errors", consoleErrors.join(" | "));

  const servedAfter = await servedVersion();
  check(servedBefore.commit === servedAfter.commit, "the served build did not move during the leg",
    String(servedBefore.short) + " -> " + String(servedAfter.short));

  // ---- verdict -----------------------------------------------------------------------------
  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb371-buy-flow",
    base: BASE,
    era: ERA,
    served: { before: servedBefore, after: servedAfter },
    viewport: page.viewportSize(),
    price: Number(row.price),
    cash: { before: cashBefore, after: cashAfter },
    frames: { sampled: frames.length, firstDrop },
    startedAt: new Date().toISOString(),
    passed: results.length - failed.length,
    failed: failed.length,
    checks: results,
    pageErrors,
    consoleErrors,
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try {
    md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex");
  } catch { /* leave the placeholder */ }
  let git = "no-git";
  try {
    git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { /* a leg copied out of the repo */ }
  console.log("");
  console.log("PB371 summary (" + BASE + ", era " + ERA + ")");
  console.log("  served " + (servedAfter.short || "unreachable") + " source=" + (servedAfter.source || "?"));
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
}

try {
  await main();
} catch (err) {
  console.error("pb371 leg threw: " + (err && err.stack ? err.stack : err));
  await browser.close().catch(() => {});
  process.exit(1);
}
