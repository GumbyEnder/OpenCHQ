// PB-511 live leg: five fresh 9999 rooms, both capitals read off the FINISHED FILM, and each pair's
// squared tile distance measured on the exe's own wrapped metric.
//
// The card (PM 12462 §4): "5 fresh 9999 rooms with --expect=<served sha>, reading both capitals from
// the finished film or spectator payload, each pair's squared tile distance > 1499 (exe wrap
// metric)." The 1499 is CAPITAL_MIN_DIST2 = 0x5db and the exe's compare is strict (`0x5db < uVar9`,
// 054c:16912), so a legal pair is d^2 > 1499 - not >= and not a linear tile count.
//
// Why the film and not the live room: PB-490 gates the enemy capital out of a seat's live payload
// while the war is concealed, so a live 9999 room can only ever show ONE capital to this account. The
// film is the record of the war as it was fought and is fog-off (history.mjs framesFor), carrying
// `start.capitals` for both seats. So each room is created, one round is played, the seat resigns,
// and the film's start state is the payload graded.
//
// The metric is the exe's, spelled out here on purpose rather than imported: a leg that imported the
// product's own distanceSquared could not catch the product getting the wrap wrong. FUN_188b_0216
// (decompiled.c 6496-6519): when |dx| > 0xa0 (160) it adds the map width (0x140 = 320) to the nearer
// x before squaring, so the horizontal distance is min(|dx|, 320 - |dx|). dy is plain.
//
//   tests/e2e/live-with-token.sh --url=https://openchq-web-production.up.railway.app \
//     --expect=<served sha> -- node tests/e2e/pb511-capital-dist-live.mjs
//
// Writes live-9999-capital-dist-<stamp>.json into the leg's evidence dir (PB511_OUT overrides).
import fs from "node:fs";
import path from "node:path";
import { baseOrExit } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const BASE = baseOrExit();
const EXPECT = process.env.CHQ_EXPECT || "";
const ROOMS = Number(process.env.PB511_ROOMS || 5);
const MIN_DIST2 = 0x5db;           // 1499, FUN_2dfc_2132's strict floor (054c:16912)
const MAP_WIDTH = 320;             // 0x140 tiles
const WRAP_THRESHOLD = 160;        // 0xa0
const OUT_DIR = evidenceDir("pb511-capital-dist", process.env.PB511_OUT || "");

// The exe's metric, independent of the product's helper (see the header).
function exeDistanceSquared(a, b) {
  let dx = Math.abs(Number(a.x) - Number(b.x));
  if (dx > WRAP_THRESHOLD) dx = MAP_WIDTH - dx;
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return dx * dx + dy * dy;
}

const { chromium } = await loadPlaywright();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

const version = await (await fetch(BASE + "/api/version")).json();
if (EXPECT && !String(version.commit || "").startsWith(EXPECT)) {
  console.error("BAD_BUILD served", version.commit, "expect", EXPECT);
  process.exit(2);
}
console.log("served", version.short || version.commit, "base", BASE);

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String((e && e.message) || e)));
// Resign and Quit both ask a confirm(); Playwright dismisses an unhandled dialog, which reads as
// "the click did nothing". Accept them.
page.on("dialog", (dialog) => dialog.accept().catch(() => {}));

await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
if (!signedIn) {
  const name = "pb511" + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await registerLegAccount(page, { username: name, password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  console.log("registered live test account", name);
}

const rows = [];
for (let i = 1; i <= ROOMS; i += 1) {
  const row = { room: i, id: null, era: null, round: null, capitals: null, dist2: null,
    tiles: null, ok: false, why: null, filmRounds: null };
  try {
    // A fresh room per arm: the era is chosen in the launch form, so a New press is not enough if
    // the form still holds the previous era.
    const onBoard = await page.evaluate(() => Boolean(window.__chq && window.__chq.room && window.__chq.room()));
    if (onBoard) {
      await page.click("#quitBtn").catch(() => {});
      await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
    }
    // A fresh page per room: after a war ends the lobby comes back in the over-state layout, where
    // the launch form is not the one a new player sees. Reloading is what a new player does.
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    await page.selectOption('#launch select[name="era"]', "9999");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click('#launch button[type=submit]');
    await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "9999",
      null, { timeout: 30000, polling: 100 });
    const id = await page.evaluate(() => String((window.__chq.room() || {}).id || ""));
    row.id = id || null;
    row.era = await page.evaluate(() => String(window.__chq.room().era));
    if (!row.id) throw new Error("the room carries no id");
    // One round on the clock, so the film has a war and not only a lobby: a resign at round 0 must
    // still store a film, but this leg will not lean on that.
    await page.click("#speedUp").catch(() => {});
    await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction(() => Number((window.__chq.room() || {}).round) >= 1, null,
      { timeout: 30000, polling: 100 }).catch(() => {});
    await page.evaluate(() => document.getElementById("resignBtn").click());
    await page.waitForFunction(() => Boolean(window.__chq.room() && window.__chq.room().over), null,
      { timeout: 30000, polling: 100 });
    row.round = await page.evaluate(() => Number(window.__chq.room().round));
    // The film, read through the page's own session cookie. A 404 is reported, never papered over.
    const film = await page.evaluate(async (roomId) => {
      const res = await fetch("/api/matches/" + encodeURIComponent(roomId), { credentials: "same-origin" });
      if (!res.ok) return { status: res.status, body: null };
      return { status: res.status, body: await res.json() };
    }, row.id);
    if (film.status !== 200 || !film.body || !film.body.film) {
      throw new Error("no film for room " + row.id + " (HTTP " + film.status + ")");
    }
    const start = film.body.film.start || {};
    row.filmRounds = film.body.film.rounds ?? null;
    row.capitals = start.capitals || null;
    const blue = row.capitals && row.capitals.blue;
    const red = row.capitals && row.capitals.red;
    if (!blue || !red || !Number.isFinite(Number(blue.x)) || !Number.isFinite(Number(red.x))) {
      throw new Error("the film's start.capitals lacks both seats: " + JSON.stringify(row.capitals));
    }
    row.dist2 = exeDistanceSquared(blue, red);
    row.tiles = Math.sqrt(row.dist2);
    row.ok = row.dist2 > MIN_DIST2;
    if (!row.ok) row.why = "d^2 " + row.dist2 + " <= " + MIN_DIST2;
  } catch (err) {
    row.why = String((err && err.message) || err);
    row.ok = false;
  }
  rows.push(row);
  console.log(["room", i, row.id, "round", row.round, "capitals",
    JSON.stringify(row.capitals), "d2", row.dist2, "tiles", row.tiles === null ? null : row.tiles.toFixed(4),
    row.ok ? "OK" : "FAIL " + row.why].join(" "));
  await sleep(250);
}

const file = path.join(OUT_DIR, "live-9999-capital-dist-" + stamp + ".json");
fs.writeFileSync(file, JSON.stringify({
  base: BASE, version, expect: EXPECT, minDist2: MIN_DIST2, rows, pageErrors, wroteAt: stamp,
}, null, 2));

const problems = [];
if (rows.length !== ROOMS) problems.push("ran " + rows.length + " rooms, expected " + ROOMS);
for (const row of rows) {
  if (!row.ok) problems.push("room " + row.room + " (" + (row.id || "no id") + "): " + (row.why || "not measured"));
}
if (pageErrors.length) problems.push(pageErrors.length + " page errors: " + pageErrors.slice(0, 3).join(" | "));

console.log("wrote", file);
if (problems.length) {
  console.error("PB511_LIVE_FAIL " + problems.join(" ; "));
} else {
  const min = Math.min(...rows.map((r) => r.dist2));
  console.log("PB511_LIVE_OK " + rows.length + " fresh 9999 rooms, both capitals off the film, " +
    "min d^2 " + min + " (tiles " + Math.sqrt(min).toFixed(4) + ") > " + MIN_DIST2 + ", " +
    pageErrors.length + " page errors");
}
process.exitCode = problems.length ? 1 : 0;

await browser.close();
