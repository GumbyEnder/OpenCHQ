// PB-376 live leg: one 1986 launch on a real page, then the blast cells, the burned ground and any
// alliance shift, measured from the page's own room view and its own canvas pixels.
//
//   node tests/e2e/pb376-nuke.mjs                 # starts its own server (loopback data dir)
//   node tests/e2e/pb376-nuke.mjs --url=<base>    # a running server; live runs go through
//                                                #   tests/e2e/live-with-token.sh, which supplies
//                                                #   the test-account token
//
// PB-548 (PM 12810): two things this leg used to get wrong on a host that runs at bot pace.
//   (a) it read the round after 8 x 700 ms and graded round 0. 1986 opens in the cold war, whose
//       counter is 129.2 s of real time, and a BOT seat never presses Begin Hostilities (PB-521 a),
//       so a round > 0 is unreachable until the leg presses it like a player. It now waits on the
//       server's own `peace.canResume`, presses the War Status button, and then WAITS (bounded) for
//       the round the server actually advances to.
//   (b) it matched the pre-PB-521 sentence `a nuke was launched`; the firing seat's own line is
//       `you (Blue) launched a nuke` (log.mjs:868), so the arm now matches that and nothing else.
//   (c) it asserted a levelled site LEFT the seat view. PB-546 (shipped c5c5e75) keeps the row and
//       the owner and clears only the type byte, so that arm redded on a correct product; it now
//       reads a kept row with the same owner (the type byte is pb546_ruin_row's to grade).
//   It also registers through registerLegAccount, so a --url run can never mint an unmarked,
//   ranked account (PB-422/PB-424); a loopback run keeps the page's own form.
//
// The page has no nuke pixel test before this leg: `match.wasteland` existed on the server and on
// nothing the map drew (view.mjs/paint did not carry it). What is asserted here:
//   1. a nuke button is present, enabled, and arms a cell picker;
//   2. one click on a legal cell launches: the nuke event's site list is non-empty, the burned list
//      is non-empty, the sites the blast covered keep their row and owner (PB-546), and the switch
//      line names a city;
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
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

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
// PB-521 (log.mjs:868): the FIRING seat's own line names the side that fired — "you (Blue)
// launched a nuke" — and every other seat reads "Blue launched a nuke". PB-548: the launch arm
// matches the firing seat's sentence only; the pre-PB-521 "a nuke was launched" is gone from the
// host, and a leg still grepping for it grades a line nothing prints.
const LAUNCH_LINE = /you \(Blue\) launched a nuke/;
// PB-548 (a): how long the leg will wait for the 1986 cold war to elapse before pressing Begin
// Hostilities. The window is 7646 units at 59.17 units/s = 129.2 s of wall time, so 180 s is 50 s
// of headroom; it is a measurement budget, not a tuning knob.
const PEACE_WAIT_MS = 180000;
// How long the leg will wait for the round the server advances to once the war is on. A round is
// 5 s at speed 1 (config.speeds); one minute covers a bot's first beat.
const ROUND_WAIT_MS = 60000;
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
  // PB-566: a Log line is graded from the seat's own buffer, never from room().log. The room frame
  // is the last full frame only; delta rounds carry no log array, so a room().log read goes blind
  // after round 1 (the PB-226 trap).
  const seatLog = () => page.evaluate(() =>
    (window.__chq.log() || []).map((line) => String((line && line.text) || line)));
  const waitSeatLine = (re, timeout = 2500) => page.waitForFunction(
    (source) => (window.__chq.log() || []).some((line) => new RegExp(source).test(String((line && line.text) || line))),
    re.source, { timeout, polling: 100 }).then(() => true).catch(() => false);
  const wire = () => page.evaluate(() => window.__chq.wire());

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const name = "e2e-pb376-" + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  // PB-548: one registration path. A --url run with no OPENCHQ_TEST_TOKEN throws here, before an
  // ordinary (ranked) account can be created; a loopback run keeps the page's own form.
  const reg = await registerLegAccount(page, { username: name, password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  mark("a throwaway player registers", true, name + (reg.test ? " (is_test via the host's token)" : " (loopback form)"));

  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 30000, polling: 100 });
  await sleep(600);
  let cur = await room();
  mark("Play a bot opens a 1986 match", Boolean(cur && cur.seat), "round " + (cur && cur.round));

  // ---------------------------------------------------------------- the cold war ends
  // 1986 opens in MANDATORY PEACE: the round counter does not move there (PB-507/T-035 measured
  // DS:0x157E at 7646 units, ~59.2 units/s, i.e. ~129.6 s of wall time), and PB-521 (a) measured
  // that a BOT seat never presses Begin Hostilities - the window ARMS the press and only a human
  // takes it. So a round > 0 is unreachable at bot pace until this leg presses it, which is exactly
  // what a player does.
  // PB-548 (a): the old shape spent 5.6 s and could grade round 0 (measured: it did, 120 s of
  // polling later, because the peace window is 129.6 s). This one waits on the server's own
  // canResume, presses once, confirms the war started, then waits for the round the server
  // actually advances to.
  let pressed = null;
  let peaceWaited = null;
  cur = await room();
  if (cur && cur.peace) {
    const peaceStart = Date.now();
    if (cur.clock !== "running") await page.click("#clockBtn").catch(() => {});
    while (Date.now() - peaceStart < PEACE_WAIT_MS) {
      cur = await room();
      if (!cur || !cur.peace || cur.peace.canResume === true) break;
      await sleep(1000);
    }
    peaceWaited = Date.now() - peaceStart;
    cur = await room();
    if (cur && cur.peace && cur.peace.canResume === true) {
      for (let i = 0; i < 4; i += 1) {
        await page.click('.navbtn[data-dialog="war"]').catch(() => {});
        await sleep(150);
        const clicked = await page.evaluate(() => {
          const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Begin Hostilities");
          if (!btn || btn.disabled) return false;
          btn.click();
          return true;
        });
        if (clicked) pressed = true;
        await sleep(900);
        const after = await room();
        if (!after || !after.peace || after.peace.active === false) break;
      }
    }
    const left = await room();
    mark("the cold war elapses at bot pace and Begin Hostilities was pressed", pressed === true,
      "waited " + peaceWaited + "ms, peace " + JSON.stringify(left && left.peace));
  } else if (cur && cur.clock !== "running") {
    await page.click("#clockBtn").catch(() => {});
  }

  // The clock has to RUN: the server refuses a launch "before the clock runs" (a held room cannot
  // fire), so the leg starts it and then WAITS on the round the server actually advances to. The
  // wait is bounded by ROUND_WAIT_MS and measured, so a red says how long it waited.
  const waitStart = Date.now();
  let roundNow = 0;
  while (Date.now() - waitStart < ROUND_WAIT_MS) {
    cur = await room();
    roundNow = cur ? Number(cur.round) || 0 : 0;
    if (cur && cur.clock === "running" && roundNow > 0) break;
    if (cur && cur.clock !== "running") await page.click("#clockBtn").catch(() => {});
    await sleep(500);
  }
  cur = await room();
  roundNow = cur ? Number(cur.round) || 0 : 0;
  mark("the clock is running and a round has passed", Boolean(cur && cur.clock === "running" && roundNow > 0),
    "round " + roundNow + " clock " + (cur && cur.clock) + " waited " + (Date.now() - waitStart) + "ms" +
    (peaceWaited === null ? "" : " after a " + peaceWaited + "ms peace window"));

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
    await waitSeatLine(LAUNCH_LINE);
    const now = await room();
    const news = (await seatLog()).join(" | ");
    if (LAUNCH_LINE.test(news) || (now.wasteland || []).length > 0) {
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
  // PB-546 (shipped at c5c5e75): a levelled site KEEPS its row and its owner in the seat view; the
  // strike clears only the exe's type byte. The old arm asserted the rows were GONE - that was the
  // PB-537 deviation (option b) and it is false at the served head, so the leg redded on a correct
  // product (measured: live run 1, 2026-12-04 01:4x ET). Read the loss the way the seat view shows
  // it: every site that stood in the box around the aim (a superset of the d2<8 disc, so no wrap
  // arithmetic and no exemption guess) is still on the board with the same owner. The cleared type
  // byte is graded by web/test/nodes/pb546_ruin_row.mjs; the seat DELTA carries owner changes only,
  // so this page cannot grade `type` on the strike's own frame.
  const aim = fired.site;
  const boxed = (room0.sites || []).filter((s) =>
    Math.abs(Number(s.x) - Number(aim.x)) <= 2 && Math.abs(Number(s.y) - Number(aim.y)) <= 2);
  const afterById = new Map((after.sites || []).map((s) => [String(s.id), s]));
  const kept = boxed.filter((s) => afterById.has(String(s.id))
    && (afterById.get(String(s.id)).owner ?? null) === (s.owner ?? null));
  mark("sites the blast covered keep their row and owner in the seat view",
    boxed.length > 0 && kept.length === boxed.length,
    boxed.length + " covered, " + kept.length + " kept: " +
    JSON.stringify(boxed.map((s) => ({ id: s.id, kind: s.kind, x: s.x, y: s.y, owner: s.owner }))));

  // Tool events are queued and logged on the next round, so the line is polled rather than read once.
  let lines = [];
  for (let i = 0; i < 12; i += 1) {
    lines = await page.evaluate(() => (window.__chq.log ? window.__chq.log() : []));
    if (lines.some((line) => /nuke/i.test(String(line)))) break;
    await sleep(500);
  }
  const logText = lines.map((line) => String(line && line.text ? line.text : line)).join(" | ");
  mark("the log names the launch", LAUNCH_LINE.test(logText), logText.slice(-300));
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
    base: BASE, era: ERA, player: name, firedAt: fired.site, burned,
    boxedSites: boxed.map((s) => s.id), keptSites: kept.map((s) => s.id), attempts,
    log: logText, switchNote, shifted, inks, paint,
  }, null, 2));
  console.log("evidence: " + OUT);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGKILL");
}
process.exit(failed ? 1 : 0);
