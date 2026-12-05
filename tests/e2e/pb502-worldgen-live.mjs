// PB-502 live leg: a standard 9999 Blue bot room, no orders, 20 rounds.
//
// The wire arm of (h) and the (i) oil arm, read off the server's own room frames - never the canvas:
// at round 0 Blue's seat list must be EXACTLY ONE site (its own capital, owner "blue"), its capitals
// map must carry blue only (red's capital is absent while hidden, PB-490), and seat.oil must read
// held 10000 / in 200 / out 200 / unmet false / dry false with zero pieces. Then 20 rounds with no
// orders: held stays 10000 and the seat keeps one site.
//
//   tests/e2e/live-with-token.sh --url=https://openchq-web-production.up.railway.app \
//     --expect=<the post-deploy /api/version literal> -- node tests/e2e/pb502-worldgen-live.mjs
//
// A leg against a build that does not carry the commit is red by construction: --expect is the
// served literal, never a branch head.
//
// Writes live-9999-worldgen-<stamp>.json into the leg's evidence dir (PB502_OUT overrides) and
// prints the rows.

import fs from "node:fs";
import path from "node:path";
import { baseOrExit } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

// PB-506: the host comes from --url, or from CHQ_BASE when live-with-token.sh exports it. There is no
// production default here any more: that fallback is what let a loopback run grade production
// (room 12345 §3). A run that names no host exits 64 before a browser is launched; a run whose --url
// and CHQ_BASE disagree exits 65.
const BASE = baseOrExit();
const EXPECT = process.env.CHQ_EXPECT || "";
const ROUNDS = Number(process.env.PB502_ROUNDS || 20);
const OUT_DIR = evidenceDir("pb502-worldgen", process.env.PB502_OUT || "");

const { chromium } = await loadPlaywright();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

const version = await (await fetch(BASE + "/api/version")).json();
if (EXPECT && !String(version.commit || "").startsWith(EXPECT)) {
  console.error("BAD_BUILD served", version.commit, "expect", EXPECT);
  process.exit(2);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e && e.message || e)));

// Both frame kinds, merged into ONE state. `sites` here is the SEAT's list (what the wire carries),
// not the board: that is the arm being graded.
const state = { round: 0, speed: null, clock: null, seat: null, pieces: new Map(), sites: new Map(), capitals: null };
const snapshots = new Map();
function snap() {
  const r = Number(state.round);
  if (!Number.isFinite(r)) return;
  const oil = (state.seat && state.seat.oil) || {};
  const mine = [...state.pieces.values()].filter((p) => p && p.side === "blue");
  const sites = [...state.sites.values()];
  snapshots.set(r, {
    round: r, speed: state.speed, clock: state.clock,
    held: oil.held, in: oil.in, out: oil.out, demand: oil.demand, supplied: oil.supplied,
    unmet: oil.unmet, dry: oil.dry, wells: oil.wells, cities: oil.cities,
    pieces: oil.pieces, air: oil.air,
    seatPieces: mine.length,
    seatSites: sites.length,
    seatSiteIds: sites.map((s) => s.id),
    seatSiteOwners: sites.map((s) => s.owner ?? null),
    seatSiteTypes: sites.map((s) => s.type),
    capitals: state.capitals ? Object.keys(state.capitals).sort() : null,
  });
}
page.on("websocket", (ws) => {
  ws.on("framereceived", (f) => {
    try {
      const t = String(f.payload);
      if (!t.startsWith("{")) return;
      const msg = JSON.parse(t);
      if (msg.op === "room" && msg.room) {
        const room = msg.room;
        state.round = room.round; state.speed = room.speed; state.clock = room.clock;
        if (room.seat) state.seat = room.seat;
        if (room.capitals && typeof room.capitals === "object") state.capitals = room.capitals;
        state.pieces = new Map((room.pieces || []).map((p) => [p.id, p]));
        state.sites = new Map((room.sites || []).map((s) => [String(s.id), s]));
        snap();
      } else if (msg.op === "delta" && msg.delta) {
        const d = msg.delta;
        if (d.round !== undefined) state.round = d.round;
        if (d.speed !== undefined) state.speed = d.speed;
        if (d.clock !== undefined) state.clock = d.clock;
        if (d.seat) state.seat = d.seat;
        if (d.capitals && typeof d.capitals === "object") state.capitals = d.capitals;
        for (const p of d.pieces || []) state.pieces.set(p.id, p);
        for (const id of d.gone || []) state.pieces.delete(id);
        for (const s of d.sites || []) state.sites.set(String(s.id), s);
        for (const id of d.sitesGone || []) state.sites.delete(String(id));
        snap();
      }
    } catch (e) {}
  });
});

await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
if (!signedIn) {
  const name = "pb502" + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await registerLegAccount(page, { username: name, password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  console.log("registered live test account", name);
}

await page.selectOption('#launch select[name="era"]', "9999");
await page.selectOption('#launch select[name="side"]', "blue");
await page.click('#launch button[type=submit]');
await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "9999", null, { timeout: 30000, polling: 100 });

// Round 0, before any clock press: the wire arms.
const r0 = await page.evaluate(() => {
  const room = window.__chq.room() || {};
  return {
    round: room.round, clock: room.clock, pieces: (room.pieces || []).length,
    sites: (room.sites || []).map((s) => ({ id: s.id, owner: s.owner ?? null, type: s.type })),
    capitals: room.capitals && typeof room.capitals === "object" ? Object.keys(room.capitals).sort() : null,
    oil: (room.seat && room.seat.oil) || null,
  };
});
console.log("r0 seat-list", JSON.stringify(r0.sites), "capitals", JSON.stringify(r0.capitals),
  "pieces", r0.pieces, "oil", JSON.stringify(r0.oil && {
    held: r0.oil.held, in: r0.oil.in, out: r0.oil.out, unmet: r0.oil.unmet, dry: r0.oil.dry,
    wells: r0.oil.wells, cities: r0.oil.cities, pieces: r0.oil.pieces,
  }));

// Speed 6 = 0.6 s a round, then Play. Each press waits for the server's own echo.
for (let i = 0; i < 8; i += 1) {
  const speed = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 1);
  if (speed >= 6) break;
  await page.click("#speedUp", { timeout: 5000 }).catch(() => {});
  await page.waitForFunction((prev) => Number((window.__chq.room() || {}).speed) > prev, speed,
    { timeout: 5000 }).catch(() => {});
}
for (let i = 0; i < 3; i += 1) {
  const clock = await page.evaluate(() => window.__chq.room() && window.__chq.room().clock);
  if (clock === "running") break;
  await page.click("#clockBtn");
  await sleep(400);
}
console.log("clock", await page.evaluate(() => window.__chq.room().clock),
  "speed", await page.evaluate(() => window.__chq.room().speed));

const started = Date.now();
await page.waitForFunction((n) => window.__chq.room() && Number(window.__chq.room().round) >= n, ROUNDS,
  { timeout: 180000, polling: 100 }).catch(() => {});

const rows = [...snapshots.keys()].sort((a, b) => a - b).filter((r) => r <= ROUNDS).map((r) => snapshots.get(r));
const room0 = { id: await page.evaluate(() => (window.__chq.room() || {}).id || null) };
fs.mkdirSync(OUT_DIR, { recursive: true });
const file = path.join(OUT_DIR, "live-9999-worldgen-" + stamp + ".json");
fs.writeFileSync(file, JSON.stringify({
  base: BASE, version, room: room0.id || null, r0, rows, pageErrors,
  roundsSeen: rows.length, startedAt: stamp, elapsedMs: Date.now() - started,
}, null, 2));

console.log("served", version.short, "room", room0.id || "(none)", "rows", rows.length,
  "pageErrors", pageErrors.length);
console.log("round held in out demand supplied dry wells cities pieces seatPieces seatSites capitals");
for (const r of rows) {
  console.log([r.round, r.held, r.in, r.out, r.demand, r.supplied, r.dry ? "dry" : "-", r.wells,
    r.cities, r.pieces, r.seatPieces, r.seatSites, JSON.stringify(r.capitals)].join(" "));
}
console.log("wrote", file);

// Hard verdicts on the wire arms, so a lane reading the log cannot miss them.
const problems = [];
if (r0.round !== 0) problems.push("r0 round is " + r0.round);
if (r0.pieces !== 0) problems.push("r0 seat pieces is " + r0.pieces + ", expected 0");
if (r0.sites.length !== 1) problems.push("r0 seat list carries " + r0.sites.length + " rows, expected 1");
else {
  if (r0.sites[0].owner !== "blue") problems.push("r0 seat row owner is " + r0.sites[0].owner);
  if (Number(r0.sites[0].type) !== 1) problems.push("r0 seat row type is " + r0.sites[0].type + ", expected 1");
}
if (JSON.stringify(r0.capitals) !== JSON.stringify(["blue"])) problems.push("r0 capitals " + JSON.stringify(r0.capitals));
if (!r0.oil) problems.push("r0 seat.oil is missing");
else {
  const want = { held: 10000, in: 200, out: 200, unmet: false, dry: false, wells: 0, cities: 0, pieces: 0 };
  for (const [key, value] of Object.entries(want)) {
    if (r0.oil[key] !== value) problems.push("r0 oil." + key + " is " + JSON.stringify(r0.oil[key]) + ", expected " + JSON.stringify(value));
  }
}
for (const row of rows) {
  if (row.round >= 1 && (row.held !== 10000 || row.in !== 200 || row.out !== 200 || row.unmet !== false || row.dry !== false)) {
    problems.push("round " + row.round + " moved the reserve: held " + row.held + " in " + row.in + " out " + row.out);
    break;
  }
  if (row.seatSites !== 1) {
    problems.push("round " + row.round + " seat list is " + row.seatSites + " rows, expected 1");
    break;
  }
}
// A short sample is a red arm, not a quiet pass: the clock catch above swallows a stall, so a run
// that only saw r0..r9 would otherwise print OK for "flat over 10 rows".
if (rows.length < ROUNDS + 1) {
  problems.push("sampled " + rows.length + " rows, expected " + (ROUNDS + 1) + " (r0..r" + ROUNDS + ")");
}
if (problems.length) {
  console.error("PB502_LIVE_FAIL " + problems.join(" | "));
} else {
  console.log("PB502_LIVE_OK r0 1 site/blue-only capitals, oil 10000 200/200, held flat over " + rows.length + " rows");
}
// The verdict must reach the runner as an rc: `live-with-token.sh` maps the leg's own rc through,
// and a FAIL that exits 0 reads green in the LEG line (room 12326, item 6). process.exitCode, not
// process.exit(), so the page still closes below.
process.exitCode = problems.length ? 1 : 0;

await page.click("#quitBtn").catch(() => {});
await browser.close();
