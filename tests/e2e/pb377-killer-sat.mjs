// PB-377 live leg: one killer satellite bought on a real 1986 page, aimed at empty space, watched
// across real rounds, re-targeted in flight onto the red recon satellite, and seen to burst only on
// arrival - measured from the page's own room view and its own log.
//
//   node tests/e2e/pb377-killer-sat.mjs                 # starts its own server (OPENCHQ_DEBUG=1)
//   node tests/e2e/pb377-killer-sat.mjs --url=<base>    # use a running server; it MUST be debug-on
//
// What is asserted (PM 10938 AC1-AC7):
//   1. the 1986 Buy table offers an ENABLED killer row (the "not in this build" refusal is gone) and
//      its own sentence names the explosion point;
//   2. one click arms it, and the pick is the DESTINATION: the record appears over the buyer's home
//      capital, not at the picked cell, with that cell as `target`;
//   3. it TRAVELS: its x,y advances over successive real rounds and it does not burst on the way;
//   4. a second destination in flight replaces the first (the order costs no fuel and does not need a
//      second purchase);
//   5. it bursts only on arrival, destroys the red recon satellite inside radius 6, and leaves orbit;
//   6. the log names the burst and the loss for the seat that lost it;
//   7. zero page errors, with shots of the aim, the flight and the burst.
//
// Evidence lands in local/evidence/pb377 (gitignored) or $PB377_OUT. This leg runs LOCALLY at the
// candidate sha; the served build is a different literal and is not claimed here.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const OUT = process.env.PB377_OUT || path.resolve(root, "local/evidence/pb377");
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const GIVEN = (argOf("url") || "").replace(/\/+$/, "");
const ERA = "1986";

let failed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

function startServer(port, dataDir) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir, OPENCHQ_DEBUG: "1" };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("server did not start: " + log)); }, 10000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) { clearTimeout(timer); resolve(child); }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb377-live-"));
let server = null;
let browser = null;
let BASE = GIVEN;
const evidence = { base: "", era: ERA, bought: null, travel: [], retarget: null, burst: null, log: [], shots: [] };

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("a local server answers", true, BASE);
  }
  evidence.base = BASE;

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const room = () => page.evaluate(() => window.__chq.room());
  const toast = () => page.evaluate(() => window.__chq.toast());
  const logLines = () => page.evaluate(() => (window.__chq.log ? window.__chq.log() : []));
  const sats = async () => {
    const r = await room();
    return Array.isArray(r && r.satellites) ? r.satellites : [];
  };
  const satById = async (id) => (await sats()).find((sat) => String(sat.id) === String(id)) || null;

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const player = "e2e-pb377-" + Date.now().toString(36).slice(-8);
  await page.fill("#register input[name=username]", player);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  evidence.player = player;
  mark("a throwaway player registers", true, player);

  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 30000, polling: 100 });
  await sleep(600);
  mark("Play a bot opens a 1986 match", Boolean((await room()) && (await room()).seat));

  // The clock has to RUN for the killer to fly (a held room ticks nothing).
  for (let i = 0; i < 10; i += 1) {
    const c = await room();
    if (c && c.clock === "running" && Number(c.round) >= 1) break;
    if (c && c.clock !== "running") await page.click("#clockBtn").catch(() => {});
    await sleep(700);
  }
  let cur = await room();
  mark("the clock is running and a round has passed", Boolean(cur && cur.clock === "running" && Number(cur.round) >= 1),
    "round " + (cur && cur.round) + " clock " + (cur && cur.clock));

  // ---------------------------------------------------------------- the red bird, before anything
  const redBefore = (await sats()).filter((sat) => sat.side === "red" && String(sat.kind) === "reconSat");
  mark("the seat view carries the red recon satellite", redBefore.length > 0,
    JSON.stringify(redBefore.map((s) => ({ id: s.id, x: s.x, y: s.y }))));
  if (!redBefore.length) throw new Error("no red recon satellite on this 1986 board");
  const red = redBefore[0];

  // ---------------------------------------------------------------- the row
  await page.click('.navbtn[data-dialog="buy"]').catch(() => {});
  await sleep(400);
  const row = await page.evaluate(() => {
    const btn = document.querySelector('.buytable button.buyrow[data-kind="killerSat"]');
    return btn ? {
      disabled: Boolean(btn.disabled),
      title: String(btn.title || ""),
      text: String(btn.textContent || "").trim().slice(0, 120),
    } : null;
  });
  mark("the 1986 Buy table offers an ENABLED killer row", Boolean(row && !row.disabled), JSON.stringify(row));
  mark("the killer row's own sentence names the explosion point",
    Boolean(row && /point in space where the killer should explode/i.test(row.title)), row && row.title);

  // Arm it: the pick is the DESTINATION, so this click does not move the record to the cell.
  await page.evaluate(() => {
    const btn = document.querySelector('.buytable button.buyrow[data-kind="killerSat"]');
    if (btn) btn.click();
  });
  await sleep(250);
  const armLine = String(await toast());
  mark("arming the killer names the point it will explode at", /point in space where it should explode/i.test(armLine), armLine);

  async function clickCell(cell) {
    const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    if (!pt) return false;
    await page.mouse.click(pt.x, pt.y);
    await sleep(600);
    return true;
  }
  const sleepRound = async (n = 1) => {
    const from = Number((await room()).round) || 0;
    const until = Date.now() + Math.max(6000, n * 6500);
    while (Date.now() < until) {
      const c = await room();
      if ((Number(c && c.round) || 0) >= from + n) return c;
      await sleep(300);
    }
    return room();
  };

  // Aim FAR out over empty ocean first, so the flight spans more than one round and the "no early
  // burst" rule is actually sampled rather than skipped by a one-round hop.
  const launchGuess = (await sats()).find((sat) => sat.side === "blue") || null;
  const west = { x: Math.max(2, Number(red.x) - 38), y: Number(red.y) };
  const bought = await clickCell(west);
  mark("one click on empty space buys a killer", bought, "aim " + west.x + "," + west.y);
  await sleep(400);
  let killer = (await sats()).find((sat) => sat.side === "blue" && String(sat.kind) === "killerSat") || null;
  mark("the killer exists as its own kind on the wire", Boolean(killer),
    JSON.stringify(killer && { id: killer.id, kind: killer.kind, x: killer.x, y: killer.y }));
  if (!killer) throw new Error("the killer was not bought: " + JSON.stringify(await toast()));
  const launch = { x: Number(killer.x), y: Number(killer.y) };
  mark("it starts over the buyer's home capital, NOT at the picked cell",
    !(launch.x === west.x && launch.y === west.y), "launch " + launch.x + "," + launch.y + " pick " + west.x + "," + west.y);
  const homes = ((await room()).capitals) || {};
  mark("the launch cell IS this side's home capital on the board",
    Boolean(homes.blue) && launch.x === Number(homes.blue.x) && launch.y === Number(homes.blue.y),
    JSON.stringify({ home: homes.blue, launch }));
  mark("the pick is carried as its destination",
    Boolean(killer.target) && Number(killer.target.x) === Number(((west.x % 320) + 320) % 320) && Number(killer.target.y) === west.y,
    JSON.stringify(killer.target));
  evidence.bought = { id: killer.id, launch, target: killer.target, priceRow: row && row.text };
  await page.screenshot({ path: path.join(OUT, "1-bought.png") });
  evidence.shots.push("1-bought.png");

  // ---------------------------------------------------------------- flight
  const id = killer.id;
  // Satellite Mode is where a player watches the flight and the inset reports its destination.
  async function enterSatellites() {
    for (let i = 0; i < 3; i += 1) {
      const on = await page.evaluate(() => {
        const b = document.getElementById("satelliteModeBtn");
        return b ? b.getAttribute("aria-pressed") === "true" : false;
      });
      if (on) return true;
      await page.evaluate(() => {
        const b = document.getElementById("satelliteModeBtn");
        if (b) b.click();
      });
      await sleep(400);
    }
    return false;
  }
  const satView = await enterSatellites();
  const modeReport = await page.evaluate(() => window.__chq.paintReport());
  const modeNote = await page.evaluate(() => window.__chq.note());
  evidence.satelliteView = { pressed: satView, rings: modeReport && modeReport.satelliteRings, note: modeNote };
  mark("Satellite Mode is on and paints the flight", satView && Number(modeReport && modeReport.satelliteRings) >= 1,
    JSON.stringify({ pressed: satView, rings: modeReport && modeReport.satelliteRings }));

  let moved = false;
  let burstEarly = false;
  for (let i = 0; i < 2; i += 1) {
    const c = await sleepRound(1);
    const s = (c && Array.isArray(c.satellites) ? c.satellites : []).find((sat) => String(sat.id) === String(id)) || null;
    const lines = (await logLines()).map((line) => String(line && line.text ? line.text : line));
    if (lines.some((line) => /killer satellite exploded/i.test(line))) burstEarly = true;
    evidence.travel.push({ round: Number(c && c.round), sat: s ? { x: s.x, y: s.y, orbit: s.orbit } : null });
    if (s && (Number(s.x) !== launch.x || Number(s.y) !== launch.y)) moved = true;
  }
  mark("it travels across rounds instead of appearing at the destination", moved, JSON.stringify(evidence.travel));
  mark("it does NOT burst on the way", !burstEarly, JSON.stringify(evidence.travel));
  await page.screenshot({ path: path.join(OUT, "2-in-flight.png") });
  evidence.shots.push("2-in-flight.png");

  // ---------------------------------------------------------------- retarget in flight
  const mid = await satById(id);
  const redNow = await satById(red.id);
  const before = mid ? { x: Number(mid.x), y: Number(mid.y), target: { ...(mid.target || {}) } } : null;
  if (mid && redNow) {
    // A retarget is an ORDER on the satellite already in flight: select it in Satellite Mode, then
    // click the new point. That is the page's own path (board click -> {op:"order"}), so the leg
    // drives the player's clicks, not a private seam.
    await enterSatellites();
    await sleep(300);
    const from = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), { x: before.x, y: before.y });
    if (from) { await page.mouse.click(from.x, from.y); await sleep(400); }
    const to = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), { x: Number(redNow.x), y: Number(redNow.y) });
    if (to) { await page.mouse.click(to.x, to.y); await sleep(700); }
    const after = await satById(id);
    evidence.retarget = { before, after: after ? { x: after.x, y: after.y, target: after.target } : null, red: { x: redNow.x, y: redNow.y } };
    mark("a new destination in flight replaces the old one",
      Boolean(after && after.target && Number(after.target.x) === Number(redNow.x) && Number(after.target.y) === Number(redNow.y)),
      JSON.stringify(evidence.retarget));
  } else {
    mark("a new destination in flight replaces the old one", false, "killer or red bird vanished before the retarget");
  }

  // ---------------------------------------------------------------- the burst
  let burst = null;
  for (let i = 0; i < 8 && !burst; i += 1) {
    const c = await sleepRound(1);
    const gone = !((c && Array.isArray(c.satellites) ? c.satellites : []).some((sat) => String(sat.id) === String(id)));
    const redGone = !((c && Array.isArray(c.satellites) ? c.satellites : []).some((sat) => String(sat.id) === String(red.id)));
    if (gone) burst = { round: Number(c && c.round), redGone, sats: (c && c.satellites) || [] };
  }
  evidence.burst = burst ? { round: burst.round, redGone: burst.redGone } : null;
  mark("the killer is gone after the burst (one shot)", Boolean(burst), JSON.stringify(evidence.burst));
  mark("the red recon satellite inside the radius is destroyed", Boolean(burst && burst.redGone),
    JSON.stringify((burst && burst.sats || []).map((s) => ({ id: s.id, side: s.side, kind: s.kind }))));

  let lines = [];
  for (let i = 0; i < 10; i += 1) {
    lines = (await logLines()).map((line) => String(line && line.text ? line.text : ""));
    if (lines.some((line) => /killer satellite exploded/i.test(line))) break;
    await sleep(400);
  }
  const logText = lines.join(" | ");
  evidence.log = lines;
  mark("the log names the burst", /your killer satellite exploded/i.test(logText), logText.slice(-400));
  mark("the log tells the loser its satellite was destroyed by a killer",
    /enemy recon satellite was destroyed by a killer satellite/i.test(logText), logText.slice(-400));

  // ---------------------------------------------------------------- shots
  await enterSatellites();
  await sleep(300);
  for (let i = 0; i < 2; i += 1) { await page.click("#camIn").catch(() => {}); await sleep(150); }
  await page.screenshot({ path: path.join(OUT, "2-burst-satellite-view.png") });
  evidence.shots.push("2-burst-satellite-view.png");
  const clip = await page.evaluate(({ x, y }) => {
    const pt = window.__chq.cellToScreen(x, y);
    return pt ? { x: Math.max(0, pt.x - 320), y: Math.max(0, pt.y - 240), width: 640, height: 480 } : null;
  }, { x: Number(red.x), y: Number(red.y) }).catch(() => null);
  if (clip) { await page.screenshot({ path: path.join(OUT, "3-burst-clip.png"), clip }); evidence.shots.push("3-burst-clip.png"); }

  const paint = await page.evaluate(() => window.__chq.paintReport()).catch(() => null);
  mark("the painted frame still reports the cells layer", Boolean(paint && (paint.layers || []).includes("cells")),
    JSON.stringify(paint && paint.layers));
  mark("zero page errors", pageErrors.length === 0, pageErrors.join(" | "));

  writeFileSync(path.join(OUT, "pb377-live.json"), JSON.stringify({ ...evidence, redBefore, pageErrors }, null, 2));
  console.log("evidence: " + OUT);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGKILL");
}
process.exit(failed ? 1 : 0);
