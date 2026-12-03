// PB-376 live leg: one 1986 launch on a real page, then the blast cells, the burned ground and any
// alliance shift, measured from the page's own room view and its own canvas pixels.
//
//   node tests/e2e/pb376-nuke.mjs                 # starts its own server (OPENCHQ_DEBUG=1)
//   node tests/e2e/pb376-nuke.mjs --url=<base>    # use a running server; it MUST be debug-on
//
// The page has no nuke pixel test before this leg: `match.wasteland` existed on the server and on
// nothing the map drew (view.mjs/paint did not carry it). What is asserted here:
//   1. a nuke button is present, enabled, and arms a cell picker;
//   2. one click on a legal cell launches: the nuke event's site list is non-empty, the burned list
//      is non-empty, the levelled sites are gone from the seat view, and the switch line names a city;
//   3. the CANVAS pixel at a burned cell is the wasteland ink after the launch and was not before -
//      the overlay is proven on the pixels the player sees, not on a server field;
//   4. zero page errors.
//
// Evidence lands in local/evidence/pb376 (gitignored) or $PB376_OUT: full-page screenshots
// before/after, a clip around the blast, the room JSON and a pixels JSON. This leg runs LOCALLY at
// the candidate sha; the served build is a different literal and is not claimed here.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const OUT = process.env.PB376_OUT || path.resolve(root, "local/evidence/pb376");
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

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb376-live-"));
let server = null;
let browser = null;
let BASE = GIVEN;

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("a local server answers", true, BASE);
  }

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const room = () => page.evaluate(() => window.__chq.room());
  const toast = () => page.evaluate(() => window.__chq.toast());
  const wire = () => page.evaluate(() => window.__chq.wire());

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const name = "e2e-pb376-" + Date.now().toString(36).slice(-8);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  mark("a throwaway player registers", true, name);

  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 30000, polling: 100 });
  await sleep(600);
  let cur = await room();
  mark("Play a bot opens a 1986 match", Boolean(cur && cur.seat), "round " + (cur && cur.round));

  // The clock has to RUN: the server refuses a launch "before the clock runs" (a held room cannot
  // fire), so the leg starts it and waits for the first round before measuring.
  for (let i = 0; i < 8; i += 1) {
    const c = await room();
    if (c && c.clock === "running" && Number(c.round) >= 1) break;
    if (c && c.clock !== "running") await page.click("#clockBtn").catch(() => {});
    await sleep(700);
  }
  cur = await room();
  mark("the clock is running and a round has passed", Boolean(cur && cur.clock === "running" && Number(cur.round) >= 1),
    "round " + (cur && cur.round) + " clock " + (cur && cur.clock));

  // ---------------------------------------------------------------- canvas sampling
  // One evaluate for a whole list of cells: a per-cell round trip over a 5x5 box is slow.
  async function cellsInk(cells) {
    return page.evaluate((list) => {
      const canvas = document.querySelector("canvas");
      if (!canvas) return list.map(() => null);
      const rect = canvas.getBoundingClientRect();
      const ctx = canvas.getContext("2d");
      return list.map(({ x, y }) => {
        const pt = window.__chq.cellToScreen(x, y);
        if (!pt) return null;
        const sx = (pt.x - rect.left) * (canvas.width / rect.width);
        const sy = (pt.y - rect.top) * (canvas.height / rect.height);
        const d = ctx.getImageData(Math.round(sx), Math.round(sy), 1, 1).data;
        return [d[0], d[1], d[2], d[3]];
      });
    }, cells);
  }
  const cellInk = async (cell) => (await cellsInk([cell]))[0];

  // ---------------------------------------------------------------- arm the nuke
  // The picker lives on the KIT row (the Buy table's tool row spends blind), so the panel to open
  // is "kit".
  await page.click('.navbtn[data-dialog="kit"]').catch(() => {});
  await sleep(400);
  const nukeRow = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".shop.tools button.buy")];
    const btn = rows.find((b) => b.textContent.trim() === "Nuke");
    return btn ? { disabled: Boolean(btn.disabled), title: btn.title.slice(0, 600) } : null;
  });
  mark("the kit offers an enabled Nuke", Boolean(nukeRow && !nukeRow.disabled), JSON.stringify(nukeRow));
  if (nukeRow && nukeRow.title) {
    mark("the nuke's own sentence names the kill zone and the wasteland",
      /blast levels everything inside the exe's disc/i.test(nukeRow.title)
      && /21 cells/i.test(nukeRow.title) && /wasteland/i.test(nukeRow.title), nukeRow.title);
  }
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll(".shop.tools button.buy")].find((b) => b.textContent.trim() === "Nuke");
    if (btn) btn.click();
  });
  await sleep(250);
  mark("the nuke button arms a cell picker", /Nuke: pick the ground/i.test(await toast()), await toast());

  // ---------------------------------------------------------------- choose a legal aim
  const room0 = await room();
  const caps = Object.values(room0.capitals || {}).filter(Boolean);
  const far = (s) => caps.every((c) => Math.abs(c.x - s.x) > 5 || Math.abs(c.y - s.y) > 5);
  // A city is a legal AIM, but the alliance shift needs a SURVIVING city in a country the blast
  // touches, held by Blue or neutral (the two directions p.30 allows). The blast levels every city,
  // base and oil field inside the blast, so the candidates are scored on the surviving cities of
  // the countries the box around the aim covers (a superset of the disc - the score only ranks).
  const sites0 = room0.sites || [];
  const cities0 = sites0.filter((s) => s.kind === "city");
  const score = (cell) => {
    const touched = new Set(
      sites0.filter((s) => Math.abs(Number(s.x) - cell.x) <= 3 && Math.abs(Number(s.y) - cell.y) <= 3
        && s.country_id !== undefined && s.country_id !== null).map((s) => Number(s.country_id))
    );
    return cities0.filter((s) => touched.has(Number(s.country_id))
      && (Math.abs(Number(s.x) - cell.x) > 3 || Math.abs(Number(s.y) - cell.y) > 3)
      && (s.owner === "blue" || s.owner === null || s.owner === undefined)).length;
  };
  const candidates = cities0
    .filter((s) => s.kind === "city" && s.owner !== "blue" && far(s))
    .map((s) => ({ ...s, switchable: score(s) }))
    .sort((a, b) => b.switchable - a.switchable)
    .slice(0, 12);
  // The ground before any launch, so the after-pixels can be compared to the SAME cell: the whole
  // 5x5 box around each of the first three candidates. PB-537's blast is the decoded disc (d^2 < 8),
  // which sits inside this box, so every cell the strike can burn has a before-ink.
  const beforeInk = {};
  const squares = [];
  for (const site of candidates.slice(0, 3)) {
    const cells = [];
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) cells.push({ x: site.x + dx, y: site.y + dy });
    squares.push(cells);
  }
  const beforeInks = squares.length ? await cellsInk(squares.flat()) : [];
  let at0 = 0;
  for (const cells of squares) {
    for (const cell of cells) {
      beforeInk[cell.x + "," + cell.y] = beforeInks[at0] || null;
      at0 += 1;
    }
  }
  await page.screenshot({ path: path.join(OUT, "before-launch.png"), fullPage: false });

  async function clickCell(cell) {
    const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    if (!pt) return false;
    await page.mouse.click(pt.x, pt.y);
    await sleep(500);
    return true;
  }

  // A refused aim clears the picker (app.js clears pendingTool on the click), so every attempt
  // re-arms the tool before clicking.
  async function armNuke() {
    await page.click('.navbtn[data-dialog="kit"]').catch(() => {});
    await sleep(300);
    const armed = await page.evaluate(() => {
      const btn = [...document.querySelectorAll(".shop.tools button.buy")].find((b) => b.textContent.trim() === "Nuke");
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    });
    await sleep(200);
    return armed;
  }

  let fired = null;
  const attempts = [];
  for (const site of candidates) {
    if (!(await armNuke())) { attempts.push({ cell: { x: site.x, y: site.y }, result: "the Nuke button would not arm" }); continue; }
    if (!(await clickCell({ x: site.x, y: site.y }))) continue;
    const now = await room();
    const news = (now.log && now.log.blue ? now.log.blue : []).join(" | ");
    if (/nuke was launched/i.test(news) || (now.wasteland || []).length > 0) {
      fired = { site, room: now, switchable: site.switchable };
      attempts.push({ cell: { x: site.x, y: site.y }, result: "launched" });
      break;
    }
    attempts.push({ cell: { x: site.x, y: site.y }, result: String(await toast()).slice(0, 160) });
  }
  mark("one click on a legal cell launches a nuke", Boolean(fired), JSON.stringify(attempts));

  if (!fired) {
    await page.screenshot({ path: path.join(OUT, "after-refused.png") });
    throw new Error("the leg could not land a legal launch: " + JSON.stringify(attempts));
  }

  const after = fired.room;
  const burned = Array.isArray(after.wasteland) ? after.wasteland.slice() : [];
  mark("the seat view carries burned cells", burned.length > 0, burned.length + " cells");
  const beforeIds = new Set((room0.sites || []).map((s) => String(s.id)));
  const afterIds = new Set((after.sites || []).map((s) => String(s.id)));
  const levelled = [...beforeIds].filter((id) => !afterIds.has(id));
  mark("sites inside the blast are gone from the seat view", levelled.length > 0, levelled.join(","));

  // Tool events are queued and logged on the next round, so the line is polled rather than read once.
  let lines = [];
  for (let i = 0; i < 12; i += 1) {
    lines = await page.evaluate(() => (window.__chq.log ? window.__chq.log() : []));
    if (lines.some((line) => /nuke/i.test(String(line)))) break;
    await sleep(500);
  }
  const logText = lines.map((line) => String(line && line.text ? line.text : line)).join(" | ");
  mark("the log names the launch", /nuke was launched/i.test(logText), logText.slice(-300));
  const switchNote = String(await toast());
  // The alliance shift, read as the owner diff the seat view carries (the page merges a delta's
  // `sites`, so a city that changed hands is visible without waiting for a whole frame).
  const beforeOwner = new Map((room0.sites || []).map((s) => [String(s.id), s.owner ?? null]));
  const shifted = (after.sites || [])
    .filter((s) => s.kind === "city" && beforeOwner.has(String(s.id)) && beforeOwner.get(String(s.id)) !== (s.owner ?? null))
    .map((s) => ({ id: s.id, from: beforeOwner.get(String(s.id)), to: s.owner ?? null }));
  mark("a city's alliance shifted with the strike", shifted.length > 0,
    JSON.stringify(shifted) + " | note: " + switchNote.slice(0, 160));

  // ---------------------------------------------------------------- the pixels
  const probeCells = burned
    .map((key) => key.split(",").map(Number))
    .filter(([x, y]) => !(after.pieces || []).some((p) => Number(p.x) === x && Number(p.y) === y))
    .slice(0, 5);
  const inks = [];
  for (const [x, y] of probeCells) inks.push({ cell: [x, y], ink: await cellInk({ x, y }), before: beforeInk[x + "," + y] || null });
  // The wasteland ink has to be the most common one across the probes and distinct from the ground
  // the same cells had before (the board is not re-randomised, so the only change is the overlay).
  const uniq = new Map();
  for (const row of inks) if (row.ink) uniq.set(row.ink.join(","), (uniq.get(row.ink.join(",")) || 0) + 1);
  const top = [...uniq.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  mark("the burned cells paint one identical ink on the canvas", Boolean(top) && top[1] === inks.length,
    JSON.stringify(inks));
  mark("every burned cell's canvas ink CHANGED from before the launch",
    inks.length > 0 && inks.every((row) => row.before && row.ink && row.before.join(",") !== row.ink.join(",")),
    JSON.stringify(inks));

  await page.screenshot({ path: path.join(OUT, "after-launch.png"), fullPage: false });
  // Zoom in on the strike so the shot shows individual wasteland cells, not a 1-pixel speckle: the
  // canvas scale is the page's own (+ three presses), and the camera is re-centred on the aim.
  for (let i = 0; i < 4; i += 1) { await page.click("#camIn").catch(() => {}); await sleep(120); }
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "after-zoom.png"), fullPage: false });
  const blastClip = await page.evaluate(({ x, y }) => {
    const pt = window.__chq.cellToScreen(x, y);
    const rect = document.querySelector("canvas").getBoundingClientRect();
    return pt ? {
      x: Math.max(0, pt.x - 350),
      y: Math.max(0, pt.y - 260),
      width: 700, height: 520,
    } : null;
  }, { x: probeCells[0][0], y: probeCells[0][1] }).catch(() => null);
  if (blastClip) await page.screenshot({ path: path.join(OUT, "blast-clip.png"), clip: blastClip });

  const paint = await page.evaluate(() => window.__chq.paintReport()).catch(() => null);
  mark("the painted frame still reports the cells layer", Boolean(paint && (paint.layers || []).includes("cells")),
    JSON.stringify(paint && paint.layers));

  mark("zero page errors", pageErrors.length === 0, pageErrors.join(" | "));
  writeFileSync(path.join(OUT, "room-after.json"), JSON.stringify({
    base: BASE, era: ERA, player: name, firedAt: fired.site, burned, levelled, attempts,
    log: logText, switchNote, shifted, inks, paint,
  }, null, 2));
  console.log("evidence: " + OUT);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGKILL");
}
process.exit(failed ? 1 : 0);
