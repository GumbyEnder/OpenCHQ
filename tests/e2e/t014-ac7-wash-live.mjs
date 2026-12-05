// T-014 AC7 live shot: the cyan placement wash, with unit badges on the board, captured on the
// production URL while the mask is actually armed. No camera move between arm and capture, so the
// frame the player sees is the frame in the PNG.
//
//   node t014-ac7-wash-live.mjs --url=https://openchq-web-production.up.railway.app \
//        --out=<dir> --tag=live-ac7
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const arg = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const BASE = (arg("url", "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("t014-shots", arg("out", ""));
const TAG = arg("tag", "live-ac7");
const ERA = arg("era", "1942");
const ZOOM = Number(arg("zoom", "2"));
if (!BASE) { console.error("usage: node t014-ac7-wash-live.mjs --url=<base> --out=<dir> [--tag=live-ac7]"); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GRAB = () => {
  const canvas = document.getElementById("board");
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  window.__beforeShot = { data: img.data, width: img.width, height: img.height };
  return { width: img.width, height: img.height };
};

const SAMPLE_LEGAL = () => {
  const canvas = document.getElementById("board");
  const ctx = canvas.getContext("2d");
  const rect = canvas.getBoundingClientRect();
  const ratio = canvas.width / Math.max(1, rect.width);
  const before = window.__beforeShot;
  const out = [];
  for (const cell of window.__chq.legalCells(400)) {
    const at = window.__chq.cellToScreen(cell.x, cell.y);
    const px = Math.round((at.x - rect.left) * ratio);
    const py = Math.round((at.y - rect.top) * ratio);
    if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
    const now = ctx.getImageData(px, py, 1, 1).data;
    const i = (py * before.width + px) * 4;
    const was = [before.data[i], before.data[i + 1], before.data[i + 2]];
    const changed = Math.abs(now[0] - was[0]) + Math.abs(now[1] - was[1]) + Math.abs(now[2] - was[2]);
    out.push({ x: cell.x, y: cell.y, ready: cell.ready, unready: cell.unready, px, py,
      before: was, after: [now[0], now[1], now[2]], changed });
  }
  return out;
};

// Box 4 is measured at the zoom, where the fit-time baseline is stale (the camera moved). The same
// offered cells are read while the purchase is armed, Escape disarms it, and they are read again a
// draw later: a wash that is not painted leaves the two frames identical, so this row cannot pass on
// a board that draws no wash under the zoom.
const ZOOM_ARMED = () => {
  const canvas = document.getElementById("board");
  const ctx = canvas.getContext("2d");
  const rect = canvas.getBoundingClientRect();
  const ratio = canvas.width / Math.max(1, rect.width);
  const pts = [];
  for (const cell of window.__chq.legalCells(400)) {
    const at = window.__chq.cellToScreen(cell.x, cell.y);
    const px = Math.round((at.x - rect.left) * ratio);
    const py = Math.round((at.y - rect.top) * ratio);
    if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
    const now = ctx.getImageData(px, py, 1, 1).data;
    pts.push({ x: cell.x, y: cell.y, px, py, armed: [now[0], now[1], now[2]] });
  }
  return pts;
};

const ZOOM_AFTER = (pts) => {
  const canvas = document.getElementById("board");
  const ctx = canvas.getContext("2d");
  const out = pts.map((p) => {
    const now = ctx.getImageData(p.px, p.py, 1, 1).data;
    const changed = Math.abs(now[0] - p.armed[0]) + Math.abs(now[1] - p.armed[1]) + Math.abs(now[2] - p.armed[2]);
    return { x: p.x, y: p.y, armed: p.armed, disarmed: [now[0], now[1], now[2]], changed };
  });
  return {
    sampled: out.length,
    changed: out.filter((s) => s.changed > 12).length,
    armedAfter: window.__chq.state().placement === true,
    cells: out.slice(0, 5),
  };
};

async function main() {
  mkdirSync(OUT, { recursive: true });
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const rows = [];
  let failed = 0;
  const mark = (ok, label, detail = "") => {
    if (!ok) failed += 1;
    rows.push({ ok: Boolean(ok), label, detail });
    console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
  };

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "ac7w" + Date.now().toString(36).slice(-8);
  // PB-425: the one registration path (PB-424). On a loopback base this is the page's own form;
  // on a live base it presents OPENCHQ_TEST_TOKEN or throws before the page is touched, so this
  // leg can never put a ranked account on a real board.
    await registerLegAccount(page, { username: name, password: "pw-" + Math.random().toString(36).slice(2, 12), base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  }
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((e) => window.__chq.room() && String(window.__chq.room().era) === e, ERA,
    { timeout: 30000, polling: 100 });
  await page.waitForFunction(() => (window.__chq.room().pieces || []).length > 0, null, { timeout: 30000, polling: 100 });
  const version = await page.evaluate(async () => (await fetch("/api/version")).json());

  await page.evaluate(() => document.getElementById("camFit").click());
  await sleep(400);
  const shots = [];
  const shot = async (name, note) => {
    const file = path.join(OUT, TAG + "-" + name + ".png");
    await page.screenshot({ path: file });
    shots.push({ name, file, note });
    return file;
  };

  const badgesBefore = await page.evaluate(() => {
    const r = window.__chq.room();
    return { pieces: r.pieces.length, own: r.pieces.filter((p) => p.side === r.you).length,
      kinds: [...new Set(r.pieces.map((p) => p.kind || "untyped"))] };
  });
  const grab = await page.evaluate(GRAB);
  mark(Boolean(grab && grab.width > 0 && grab.height > 0), "box 1: the board canvas is drawn",
    grab ? grab.width + "x" + grab.height : "no canvas");
  mark(Boolean(badgesBefore && badgesBefore.pieces > 0 && badgesBefore.own > 0),
    "box 2: unit badges are on the board at the fit",
    badgesBefore ? badgesBefore.pieces + " pieces, " + badgesBefore.own + " own" : "no badges");
  await shot("wash-off-fit", "live, 1942 round 0, full-map fit, no placement armed (control)");

  await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "Buy");
    button.click();
  });
  await sleep(350);
  const row = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".buytable .buyrow:not(.head)")].filter((r) => !r.disabled);
    const land = rows.find((r) => !/sub|carrier|cruiser|ship|hull/i.test(r.dataset.kind || ""));
    const pick = land || rows[0];
    if (!pick) return { ok: false };
    pick.click();
    return { ok: true, kind: pick.dataset.kind || null };
  });
  await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 15000, polling: 100 });
  // Let one full draw land, then measure and capture without touching the camera.
  await sleep(500);
  // PB-436 / T-014 AC7: the four boxes this leg's JSON already carries are PASS/FAIL rows now.
  // A leg that only emits JSON asserts nothing - T-014a's own follow-up found this leg reporting
  // "washZoom sampled 0 / changed 0" as if it had measured. The thresholds are the ones the JSON
  // records: a box that sampled no legal cell graded nothing, and a box whose cells did not change
  // shows no wash. The T014_AC7_LIVE marker is the verdict; rc is its code.
  const washBox = (label, snap) => {
    const hot = snap.filter((s) => s.changed > 12);
    mark(snap.length > 0 && hot.length > 0, label,
      snap.length + " legal cells sampled, " + hot.length + " changed (>12)");
    return hot;
  };
  const samples = await page.evaluate(SAMPLE_LEGAL);
  const changed = washBox("box 3: the wash is on screen over the offered cells at the full-map fit (T-014 AC7)", samples);
  const armedShot = await shot("wash-fit", "live, full-map fit, infantry armed: cyan ready wash over held city cells, unit badges still drawn");

  // Zoom while still armed; the mask repaints under the camera, so the same wash is measured again.
  // Two steps, not four: four lands past the legal cells and the leg samples nothing (T-014a proof fix).
  // --zoom=<n> exists so the 0-sample guard can be demonstrated: node ... --zoom=6 must exit 1.
  for (let i = 0; i < ZOOM; i++) { await page.evaluate(() => document.getElementById("camIn").click()); await sleep(90); }
  await page.mouse.move(8, 8);
  await sleep(500);
  const zoomSamples = await page.evaluate(SAMPLE_LEGAL);
  const zoomShot = await shot("wash-zoom-armed", "live, close zoom, still armed: wash on the offered city cells with badges on the board");
  const zoomArmed = await page.evaluate(ZOOM_ARMED);
  await page.keyboard.press("Escape");
  await sleep(500);
  const zoomWash = await page.evaluate(ZOOM_AFTER, zoomArmed);
  mark(zoomWash.sampled > 0 && zoomWash.changed > 0,
    "box 4: the wash is still painted under the close zoom: the same offered cells change when the purchase is disarmed (T-014 AC7)",
    zoomWash.sampled + " legal cells sampled armed vs disarmed, " + zoomWash.changed + " changed (>12); disarmed=" + !zoomWash.armedAfter);

  const summary = {
    url: BASE, version, tag: TAG, era: ERA, canvas: grab, armedRow: row, badges: badgesBefore,
    placementCells: samples.length,
    readyCells: samples.filter((s) => s.ready).length,
    unreadyCells: samples.filter((s) => s.unready).length,
    washFit: { sampled: samples.length, changed: changed.length,
      cells: samples.slice(0, 5).map((s) => ({ x: s.x, y: s.y, before: s.before, after: s.after, changed: s.changed })) },
    washZoom: { sampled: zoomSamples.length, changed: zoomSamples.filter((s) => s.changed > 12).length,
      cells: zoomSamples.slice(0, 5).map((s) => ({ x: s.x, y: s.y, before: s.before, after: s.after, changed: s.changed })) },
    zoomWash,
    shots, pageErrors: errors, at: new Date().toISOString(),
  };
  mark(errors.length === 0, "box 5: no page errors", errors.slice(0, 2).join(" | ") || "none");
  summary.rows = rows;
  summary.failed = failed;
  summary.verdict = failed ? "T014_AC7_LIVE RED " + (rows.length - failed) + "/" + rows.length
    : "T014_AC7_LIVE OK " + rows.length + "/" + rows.length;
  writeFileSync(path.join(OUT, TAG + "-wash-summary.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  await browser.close();
  console.log("T014_AC7_LIVE " + (failed ? "RED" : "OK") + " " + (rows.length - failed) + "/" + rows.length);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("FAIL " + (e && e.stack ? e.stack : e)); process.exit(1); });
