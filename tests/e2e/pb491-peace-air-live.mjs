// PB-491 live leg: a peace-time air mission is refused with the exe's own line ("Only during war"),
// costs nothing, and the same target is accepted once the war is on.
//
//   node tests/e2e/pb491-peace-air-live.mjs --url=https://openchq-web-production.up.railway.app \
//        --expect=d7085ac
//
// The build gate (AC: "refuses to run on any build except the one it expects"): --expect is required
// and /api/version must name it, or the leg exits 2 before a browser is opened.
//
// A 1986 Blue bot room opens in the cold war and has no aircraft, so the leg does what a player
// does: Buy > Aircraft at a friendly city, then Air > Strike, then a target cell inside the
// restricted radius. The first order must come back as the server's sentence "Only during war"
// with the match byte-identical; then War > Begin Hostilities, the same order must fly (the plane
// goes away), which is what makes the first refusal a gate and not a page bug.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const EXPECT = String(argOf("expect", "")).trim().toLowerCase();
if (!BASE) { console.error("usage: node pb491-peace-air-live.mjs --url=<base> --expect=<sha>"); process.exit(2); }
if (!EXPECT) { console.error("BAD_BUILD: --expect=<sha> is required; this leg runs one build."); process.exit(2); }
const OUT = path.resolve(argOf("out", path.join(here, "pb491-live-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const LINE = "Only during war";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
}

const version = await fetch(BASE + "/api/version", { cache: "no-store" }).then((r) => r.json()).catch((e) => ({ error: String(e) }));
const served = String(version.commit || "").toLowerCase();
mark(served.startsWith(EXPECT), "the served build is the one this leg expects", served ? served.slice(0, 12) + " vs expect " + EXPECT : JSON.stringify(version));
if (!served.startsWith(EXPECT)) {
  console.log("BAD_BUILD: /api/version is " + (served || "unreadable") + ", expected " + EXPECT + "; no order was sent.");
  writeFileSync(path.join(OUT, "pb491-live.json"), JSON.stringify({ base: BASE, expect: EXPECT, version, rows }, null, 2) + "\n");
  process.exit(2);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));

const roomOf = () => page.evaluate(() => window.__chq.room());
const toast = () => page.evaluate(() => window.__chq.toast());
// The whole refusal surface: the line the player reads, the bar's own ring, the board hint.
const surface = () => page.evaluate(() => ({
  toast: window.__chq.toast(),
  bar: window.__chq.msgbar().lines.map((l) => l.text).slice(-4),
  note: (document.getElementById("boardNote") || {}).textContent || "",
}));

async function clickCell(cell) {
  const p = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (p.x < 0 || p.y < 0 || p.x > size.width || p.y > size.height) {
    await page.click("#camFit");
    await sleep(200);
    return clickCell(cell);
  }
  await page.mouse.click(p.x, p.y);
  return p;
}

// A stable view of everything a refused order must not touch. `clock` stays held in this room, so
// two reads seconds apart differ only if the order did something.
const SNAPSHOT = () => page.evaluate(() => {
  const r = window.__chq.room() || {};
  const canon = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
  const pieces = (r.pieces || []).map((p) => ({
    id: p.id, side: p.side, kind: p.kind, domain: p.domain, x: p.x, y: p.y,
    strength: p.strength ?? null, inactiveUntil: p.inactiveUntil ?? null,
  })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const sites = (r.sites || []).map((s) => ({
    id: s.id, owner: s.owner, kind: s.kind, x: s.x, y: s.y, unready: s.unready ?? null,
  })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return canon({
    round: r.round, clock: r.clock, peace: r.peace ? { active: r.peace.active, coldWar: r.peace.coldWar } : null,
    cash: r.seat && r.seat.cash, oil: r.seat && r.seat.oil ? { held: r.seat.oil.held, in: r.seat.oil.in, out: r.seat.oil.out } : null,
    air: r.seat && r.seat.air, pieces, sites,
  });
});

async function buyAircraft() {
  await page.click('#nav .navbtn[data-dialog="buy"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 15000 });
  const row = await page.evaluate(() => {
    const shop = (window.__chq.room() || {}).shop || [];
    const entry = shop.find((e) => String(e.kind) === "aircraft");
    return entry ? { kind: entry.kind, price: entry.price } : null;
  });
  mark(Boolean(row), "the 1986 shop sells an Aircraft", row ? JSON.stringify(row) : "no aircraft row");
  if (!row) return null;
  await page.click('button.buyrow[data-kind="aircraft"]');
  await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 20000 }).catch(() => {});
  const cells = await page.evaluate(() => window.__chq.legalCells(800));
  mark(cells.length > 0, "the server offers cells to place the aircraft", cells.length + " cell(s)");
  if (!cells.length) return null;
  const home = await page.evaluate(() => {
    const r = window.__chq.room() || {};
    const cap = r.capitals && r.capitals[r.you];
    return cap ? { x: cap.x, y: cap.y } : null;
  });
  const near = (c) => Math.abs(c.x - (home ? home.x : 0)) + Math.abs(c.y - (home ? home.y : 0));
  const spot = [...cells].sort((a, b) => near(a) - near(b))[0];
  await clickCell(spot);
  await page.waitForFunction(() => {
    const r = window.__chq.room() || {};
    return (r.pieces || []).some((p) => String(p.kind) === "aircraft");
  }, null, { timeout: 25000, polling: 100 }).catch(() => {});
  const after = await roomOf();
  const plane = (after.pieces || []).find((p) => String(p.kind) === "aircraft");
  mark(Boolean(plane), "the aircraft is on the board", plane ? plane.id + "@" + plane.x + "," + plane.y : "none");
  return plane || null;
}

async function armStrike(plane) {
  await page.click('#nav .navbtn[data-dialog="air"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 15000 });
  const hit = await page.evaluate((id) => {
    const buttons = [...document.querySelectorAll("#dialogBody button")];
    const b = buttons.find((x) => /^Strike\b/i.test(String(x.textContent || "").trim()));
    if (!b) return { ok: false, labels: buttons.map((x) => x.textContent.trim()).slice(0, 20) };
    if (b.disabled) return { ok: false, disabled: true, labels: buttons.map((x) => x.textContent.trim()).slice(0, 20) };
    b.click();
    return { ok: true, label: b.textContent.trim() };
  }, plane.id);
  mark(hit.ok, "the Air door offers Strike for the new aircraft", hit.ok ? hit.label : JSON.stringify(hit));
  if (!hit.ok) return false;
  await sleep(300);
  const sel = await page.evaluate(() => window.__chq.state().selected);
  mark(String(sel) === String(plane.id), "the Air door selected that aircraft", String(sel) + " vs " + plane.id);
  return String(sel) === String(plane.id);
}

// A target inside the restricted radius: 2 cells east of the plane's base, wrapped onto the board.
async function aim(plane) {
  const info = await page.evaluate((id) => {
    const air = ((window.__chq.room() || {}).seat || {}).air || [];
    const b = air.find((p) => String(p.id) === String(id));
    return b ? { reach: Number(b.restrictedReach) || 0, x: b.x, y: b.y, ready: b.ready !== false } : null;
  }, plane.id);
  if (!info) { mark(false, "the seat carries a briefing for the aircraft", "no briefing"); return null; }
  const W = 320;
  const away = Math.min(2, Math.max(1, info.reach || 1));
  const cell = { x: ((Number(info.x) + away) % W + W) % W, y: Number(info.y) };
  return { cell, info };
}

async function main() {
  const user = "e2e-pb491-" + Date.now().toString(36).slice(-6);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.fill("#register input[name=username]", user);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null, { timeout: 30000, polling: 100 });
  await sleep(800);

  const open = await roomOf();
  mark(Boolean(open.peace && open.peace.active && open.peace.coldWar), "the 1986 room opens in the cold war",
    JSON.stringify(open.peace));
  mark(Number(open.round) === 0, "round 0 before any order", "round " + open.round);

  const plane = await buyAircraft();
  if (!plane) { finish(); return; }

  // ---- ARM AT PEACE --------------------------------------------------------------------------
  const before = await SNAPSHOT();
  const aimed = await armStrike(plane);
  if (!aimed) { finish(); return; }
  const aimAt = await aim(plane);
  if (!aimAt) { finish(); return; }
  await clickCell(aimAt.cell);
  await page.waitForFunction((line) => (window.__chq.toast() || "").includes(line), LINE, { timeout: 15000, polling: 50 })
    .catch(() => {});
  const refusal = await surface();
  mark(refusal.toast === LINE, "the bar reads the exe's own line, exactly", refusal.toast || "(empty)");
  mark(refusal.bar.some((t) => t === LINE), "the message-bar ring carries the same line", JSON.stringify(refusal.bar));
  const after = await SNAPSHOT();
  const diff = [];
  for (const key of Object.keys(before)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) diff.push(key);
  }
  mark(diff.length === 0, "the refused order cost the whole match nothing", diff.length ? "changed: " + diff.join(",") : "round, cash, oil, air briefing, pieces and sites identical");
  const stillReady = await page.evaluate((id) => {
    const air = ((window.__chq.room() || {}).seat || {}).air || [];
    const b = air.find((p) => String(p.id) === String(id));
    return b ? { ready: b.ready, roundsLeft: b.roundsLeft } : null;
  }, plane.id);
  mark(Boolean(stillReady && stillReady.ready !== false), "the aircraft is still ready after the refusal", JSON.stringify(stillReady));
  await page.screenshot({ path: path.join(OUT, "pb491-peace-refusal.png") });

  // ---- THE WAR OPENS, THE SAME AIM FLIES -----------------------------------------------------
  await page.click('#nav .navbtn[data-dialog="war"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 15000 });
  await page.evaluate(() => {
    const b = [...document.querySelectorAll("#dialogBody button")].find((x) => /Begin Hostilities/i.test(x.textContent || ""));
    if (b && !b.disabled) b.click();
  });
  await page.waitForFunction(() => !((window.__chq.room() || {}).peace || {}).active, null, { timeout: 20000, polling: 100 })
    .catch(() => {});
  const war = await roomOf();
  mark(Boolean(war.peace) && war.peace.active !== true, "Begin Hostilities leaves the peace", JSON.stringify(war.peace));
  await page.click("#dialogClose").catch(() => {});
  await sleep(400);

  const aimed2 = await armStrike(plane);
  if (!aimed2) { finish(); return; }
  const aim2 = await aim(plane);
  if (!aim2) { finish(); return; }
  await clickCell(aim2.cell);
  await page.waitForFunction((id) => {
    const air = ((window.__chq.room() || {}).seat || {}).air || [];
    const b = air.find((p) => String(p.id) === String(id));
    return b && b.ready === false;
  }, plane.id, { timeout: 25000, polling: 100 }).catch(() => {});
  const flown = await page.evaluate((id) => {
    const air = ((window.__chq.room() || {}).seat || {}).air || [];
    const b = air.find((p) => String(p.id) === String(id));
    return { briefing: b ? { ready: b.ready, roundsLeft: b.roundsLeft } : null, toast: window.__chq.toast() };
  }, plane.id);
  const peaceLineBack = String(flown.toast || "") === LINE;
  mark(Boolean(flown.briefing && flown.briefing.ready === false) && !peaceLineBack,
    "the same aim is accepted at war (the plane goes away, no peace line)",
    JSON.stringify(flown));
  mark(String(flown.toast || "") !== LINE, "the war-time order is not refused with the peace sentence", flown.toast || "(empty)");
  await page.screenshot({ path: path.join(OUT, "pb491-war-strike.png") });

  mark(pageErrors.length === 0, "0 page errors", pageErrors.slice(0, 3).join(" | "));
}

let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  const verdict = {
    leg: "pb491-peace-air-live", base: BASE, expect: EXPECT, version,
    startedAt: new Date().toISOString(), rows,
    failed, passed: rows.length - failed,
  };
  writeFileSync(path.join(OUT, "pb491-live.json"), JSON.stringify(verdict, null, 2) + "\n");
  console.log("EVIDENCE " + path.join(OUT, "pb491-live.json"));
  console.log("PB491_LIVE_E2E " + (failed === 0 ? "OK " : "FAILED ") + (rows.length - failed) + "/" + rows.length +
    " (expect " + EXPECT + " served " + String(version.commit || "").slice(0, 12) + ")");
  process.exitCode = failed === 0 ? 0 : 1;
}

try {
  await main();
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  finish();
}
