// PB-165 page leg: does the page receive and PAINT the original's three readiness-box states off
// the readiness timer, and does the rule still refuse anything but the ready state?
//
//   node tests/e2e/pb165-readiness-boxes.mjs                      # starts its own server from this tree
//   node tests/e2e/pb165-readiness-boxes.mjs --url=<base>          # use a running server
//   node tests/e2e/pb165-readiness-boxes.mjs --expect=<sha>        # require that sha at /api/version
//
// Method. A real page on a real socket against the real server: legalCells() carries `box` 1/2/3
// straight off the server's placement mask; the board's own pixels are classified against the
// three VGA 16 inks the original paints (FUN_2c85_1022 @ 2c85:1022 and FUN_2c85_1254 @ 2c85:1254:
// palette 10 #55ff55 green / 14 #ffff55 yellow / 12 #ff5555 red); a soon cell is refused with the
// round it comes back; the timer decays one state per round (long -> soon -> green).
//
// Reference-pixel rule (the defect this tracked version fixes). The gate harness sampled ONE
// arbitrary box-1 cell for its "green ready ink" reference and got rgba 17,32,30 — dark, unpainted,
// so its yellow-vs-green check compared yellow against a dark sample and proved nothing. Here the
// green reference is the first box-1 cell that actually classifies GREEN by hue, the sample is the
// most saturated pixel of a 3x3 probe around the cell centre, and the ready ink is asserted on its
// own check instead of being assumed. A cell that is not painted cannot become the reference.
//
// The "sample the reference from the city's own cell right after placement" shape was measured and
// does not work on the live renderer: that cell's centre is the city glyph (rgba 27,63,143, hue 221
// blue), and a ring probe at +-8 px reaches the adjacent cell's box. Both readings are printed by
// this leg; the reference stays on a painted box-1 cell.
//
// Same-cell clause (room 8246 ruling, 2026-11-23). "pxReady from the city's own cell at placement"
// was refused as measured: that cell's centre is the city glyph (27,63,143) and a ring probe at +-8 px
// reads a neighbouring cell's box. The clause is therefore "assert rgba 61,185,65 on the same cell when
// it becomes ready", and it is asserted on ONE cell by coordinate - the cell that reads box 3 (red) is
// the cell that reads box 2 (yellow) is the cell that reads box 1 and paints 61,185,65. The yellow
// check's reference stays a separately measured green cell (hue 120), plus an assertion that the built
// cell is NOT green.
//
// Lives in tests/e2e/, not web/test/nodes/: run.mjs imports every nodes/*.mjs as {name, run(ctx)}
// and counts it inside the 137-test suite, so a browser leg parked there would either join the suite
// (Chromium in every gate run) or need a skip hook. Every other tracked page leg (pb169, pb170,
// pb172, pb179) lives here. Tracked either way, so a re-base costs a re-run.
//
// The server is pinned: OPENCHQ_COMMIT is set from this tree's HEAD (main.mjs versionInfo precedence
// env > railway > build.json > git), so /api/version reports the sha being graded, not the stamp
// left in web/data/build.json by whoever built the tree last.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";

import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return fallback;
}

let HEAD_SHA = "";
try {
  HEAD_SHA = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
} catch (err) { void err; }

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const ERA = argOf("era", "1986");
// PB-841: the side this leg launches as - both launch forms select it from this one constant, so
// the counted side and the launched side cannot drift. The piece counts below are
// THIS seat's own: room().pieces also carries every enemy piece the seat can see (view.mjs forSeat
// ships own + visible-enemy), so an all-seats count moves when the other side orders on the same
// second - the PB-841 false red, measured: "pieces 54 -> 56" on a row whose own count was 37 -> 38.
const SIDE = "blue";
const ownCount = (r) => (r && Array.isArray(r.pieces) ? r.pieces : []).filter((p) => p && p.side === SIDE).length;
const boardCount = (r) => (r && Array.isArray(r.pieces) ? r.pieces : []).length;
// Same default as the pb182 leg: a tests-only branch's HEAD is never the served sha, so pinning it by
// default reds a correct page. Gate callers pass --expect=<live sha>; no flag = "any sha" + prints it.
const EXPECT = argOf("expect", "");
// PB-190 (PM 8441 §1): the served sha may be quoted as the full commit, the 7-char short, or any
// prefix of either. Comparing `short === EXPECT` alone reds a CORRECT build when the caller passes
// the full sha, which is what the first run of this pin did.
function servedMatches(version) {
  const want = String(EXPECT || "").toLowerCase();
  if (!want) return true;
  const commit = String((version && version.commit) || "").toLowerCase();
  const short = String((version && version.short) || "").toLowerCase();
  // The full commit is the witness whenever the host publishes one, and a disagreeing commit is not
  // rescued by a short that happens to share its first 7 characters: EXPECT must be a prefix of the
  // commit, or a longer form of it (a gate caller may pass the full sha; the host may answer with it).
  // A prefix test only identifies a commit at 7 characters or more (the shortest git short sha); a
  // 1-3 char EXPECT matches every sha and would pass a wrong build (frodo 8452 §2).
  const PREFIX_MIN = 7;
  if (commit) {
    if (commit === want) return true;
    if (want.length > commit.length) return want.startsWith(commit);
    return want.length >= PREFIX_MIN && commit.startsWith(want);
  }
  if (!short) return false;
  if (short === want) return true;
  if (want.length > short.length) return want.startsWith(short);
  return want.length >= PREFIX_MIN && short.startsWith(want);
}

const OUT = evidenceDir("pb165", argOf("out"));
console.log("out dir: " + OUT + " (pass --out=<dir> or --out <dir> to move it)");
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    const env = {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
      ...(HEAD_SHA ? { OPENCHQ_COMMIT: HEAD_SHA } : {}),
    };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 8000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

// Playwright comes from ./playwright.mjs (PB-176). This leg carried its own two-path candidate
// list until a re-cut reverted it; without PLAYWRIGHT_MODULE it fell through to bare
// `import("playwright")` and threw CANNOT_FIND_PACKAGE from a clean worktree.

const evidence = [];
let failed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  writeFileSync(path.join(OUT, "pb165-page-leg.json"), JSON.stringify(evidence, null, 2));
  return Boolean(ok);
}

// The three inks, in hue terms: red 0, yellow 60, green 120. Blending with the dark board keeps the
// hue and drops the value, so classification is hue + saturation, never an exact triple.
function classifyInPage() {
  window.__chqClassify = (px) => {
    const [r, g, b] = px;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max ? (max - min) / max : 0;
    if (max < 40 || sat < 0.12) return { ink: "unpainted", h: null, s: +sat.toFixed(2), v: max };
    const d = max - min;
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
    const ink = h < 30 || h > 330 ? "red" : h < 80 ? "yellow" : h < 170 ? "green" : "other";
    return { ink, h: Math.round(h), s: +sat.toFixed(2), v: max };
  };
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb165-"));
let server = null;
let browser = null;
let BASE = GIVEN;

// A leg that exits before its own finally (loadPlaywright calls process.exit(1) when the module is
// missing) leaves that server process behind: two such orphans were found on this host, one from a
// resolver check on a clean worktree. Load Playwright FIRST, before anything is spawned, and keep an
// exit hook as a backstop so no path can strand a listener.
process.on("exit", () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    try {
      server.kill("SIGKILL");
    } catch (err) {
      void err;
    }
  }
});

try {
  const { chromium } = await loadPlaywright();

  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("a local server answers", true, BASE + " (tree HEAD " + (HEAD_SHA || "unknown") + ")");
  }

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(classifyInPage);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const room = () => page.evaluate(() => window.__chq.room());
  const legal = () => page.evaluate(() => window.__chq.legalCells(6000));
  const counts = (cells) => cells.reduce((m, c) => ((m[c.box] = (m[c.box] || 0) + 1), m), {});
  const classify = (px) => page.evaluate((p) => window.__chqClassify(p), px);

  // Most saturated pixel of a 3x3 probe: the box ink is a thin ring, so the centre pixel alone can
  // land on the terrain between strokes and read dark — the exact failure the gate harness hit.
  async function sample(cell) {
    return page.evaluate(({ x, y }) => {
      const centre = window.__chq.cellToScreen(x, y);
      const cv = document.getElementById("board");
      const rect = cv.getBoundingClientRect();
      const g = cv.getContext("2d");
      let best = [0, 0, 0, 0];
      let bestSat = -1;
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dy = -2; dy <= 2; dy += 1) {
          const px = g.getImageData(
            Math.round((centre.x + dx - rect.left) * (cv.width / rect.width)),
            Math.round((centre.y + dy - rect.top) * (cv.height / rect.height)),
            1, 1,
          ).data;
          const max = Math.max(px[0], px[1], px[2]);
          const min = Math.min(px[0], px[1], px[2]);
          const sat = max ? (max - min) / max : 0;
          if (sat > bestSat && max > 40) {
            bestSat = sat;
            best = [px[0], px[1], px[2], px[3]];
          }
        }
      }
      return best;
    }, cell);
  }

  // PB-165f: the box's INTERIOR fill, which the window above cannot see. It takes the most
  // saturated pixel of a 5x5 window around the cell centre, and that pixel is always the 0.95
  // PLACEMENT_BOX outline (measured: M1, which collapses only the 0.62 PLACEMENT_FILL to the ready
  // ink, still reads 20/20). This probe stays inside the box and inside the cell: radius is the
  // smaller of the box's inner edge (side/2 - 3, clear of the 3 px casing and the 1.5 px bright
  // stroke) and the cell's own half-width, so it samples the fill under the stroke, never the
  // stroke and never a neighbour's fill.
  async function fillSample(cell) {
    return page.evaluate(({ x, y }) => {
      const cv = document.getElementById("board");
      const rect = cv.getBoundingClientRect();
      const ratio = cv.width / Math.max(1, rect.width);
      const centre = window.__chq.cellToScreen(x, y);
      let stepBack = Math.abs(window.__chq.cellToScreen(x + 1, y).x - centre.x) * ratio;
      if (!(stepBack > 0.5)) stepBack = Math.abs(window.__chq.cellToScreen(x, y + 1).y - centre.y) * ratio;
      const scaleBack = stepBack > 0.5 ? stepBack : 1;
      const box = (window.__chq.state().placementBox || {});
      const boxPx = Number(box.px);
      const sideBack = Math.max(10, Number.isFinite(boxPx) ? boxPx : 0, Math.round(scaleBack));
      const radius = Math.max(0, Math.min(sideBack / 2 - 3, scaleBack / 2 - 0.5));
      const g = cv.getContext("2d");
      const pixels = [];
      const edge = Math.max(0, Math.floor(radius));
      const grid = [];
      for (let dy = -edge; dy <= edge; dy += 1) {
        const row = [];
        for (let dx = -edge; dx <= edge; dx += 1) {
          const px = g.getImageData(
            Math.round((centre.x + dx - rect.left) * ratio),
            Math.round((centre.y + dy - rect.top) * ratio),
            1, 1,
          ).data;
          row.push([px[0], px[1], px[2]].join(","));
          const max = Math.max(px[0], px[1], px[2]);
          const min = Math.min(px[0], px[1], px[2]);
          const sat = max ? (max - min) / max : 0;
          if (max > 40 && sat >= 0.2) pixels.push({ px: [px[0], px[1], px[2], px[3]], max, sat });
        }
        grid.push(row.join(" | "));
      }
      // PB-165f: the FILL, not the stroke. At this seed the box (11 px) is almost three cells wide,
      // so a neighbouring cell's 0.95 outline can cross this cell's own bounds and a max-saturation
      // probe (the old sample()) always lands on it. The 0.62 fill is the DARK half of the ink set;
      // the median-value saturated pixel inside the box is the fill, on both the reference tree and
      // the M1 mutant (measured grid: outline 235-249, fill 183-188).
      pixels.sort((a, b) => a.max - b.max);
      const median = pixels.length ? pixels[Math.floor((pixels.length - 1) / 2)] : { px: [0, 0, 0, 0], max: 0, sat: 0 };
      const best = median.px;
      best.side = Math.round(sideBack / ratio);
      best.cell = Math.round(scaleBack / ratio);
      best.radius = +radius.toFixed(1);
      return { rgba: best.slice(0, 4), side: best.side, cell: best.cell, radius: best.radius, grid, counted: pixels.length };
    }, cell);
  }

  async function clickCell(cell) {
    const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    const vp = page.viewportSize();
    if (!point || point.x < 2 || point.y < 2 || point.x > vp.width - 2 || point.y > vp.height - 2) {
      await page.click("#camFit").catch(() => {});
      await sleep(250);
      const again = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
      if (!again) return false;
      await page.mouse.click(again.x, again.y);
      await sleep(600);
      return true;
    }
    await page.mouse.click(point.x, point.y);
    await sleep(600);
    return true;
  }

  async function arm(kind) {
    await page.click('#nav button[data-dialog="buy"]');
    await sleep(250);
    await page.click('button.buyrow[data-kind="' + kind + '"]');
    await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 15000 }).catch(() => {});
    await sleep(350);
    return legal();
  }

  async function waitRound(target, timeout = 120000) {
    await page.waitForFunction((t) => window.__chq.room() && Number(window.__chq.room().round) >= t, target, { timeout, polling: 100 });
    await sleep(300);
  }

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()).catch(() => null));
  mark("the page is served " + (EXPECT || "any sha"), Boolean(version) && servedMatches(version),
    JSON.stringify(version));

  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    await page.fill("#register input[name=username]", "pb165" + Date.now().toString(36).slice(-7));
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  }
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', SIDE);
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((w) => window.__chq.room() && String(window.__chq.room().era) === w, ERA, { timeout: 20000, polling: 100 });
  const r0 = await room();
  mark("1986 blue match open", Boolean(r0 && r0.id), "id " + (r0 && r0.id) + " round " + (r0 && r0.round));

  // --- 0. the cold war has to be spent before production can be graded -----------------------
  //
  // Measured on web head 8ba70dc, 2026-12-16: a 1986 buy does NOT tire its site while the peace
  // is on. Buying an infantry at Reykjavik (site 1, 133,14) at round 0, clock held, charges the
  // pool 50000 -> 40000 and places the piece (37 -> 38), and the site's `readyRound` is written
  // by NOTHING: the 1986 mask stays {1:4825} and the same read in 1942 writes readyRound 12 on
  // the city it bases. That is the shipped rule, not a defect in this leg's subject:
  // config/game.json placement.readiness says "Peacetime is N/A: this build has no peace state,
  // so every production tires its site", and 1986 OPENS in the cold war (PB-245b/T-035). The
  // three-box arm therefore needs a war, and this leg starts one the same way a player does -
  // wait the window out, then press Begin Hostilities - before it grades a single box.
  let peaceRow = "era holds no peace";
  if (r0 && r0.peace && r0.peace.active) {
    const t0 = Date.now();
    // The window is spent in WALL time only while the clock is RUNNING (PB-830 row 2/3: the seat's
    // clock was started, and units reached 0 after 129.1 s with no press). This leg's own flow used
    // to press the clock later; it presses it here first, because a held clock freezes the window
    // and Begin Hostilities never enables.
    if (["held", "paused"].includes(String(r0.clock))) {
      await page.click("#clockBtn").catch(() => {});
      await sleep(600);
    }
    await page.click('.navbtn[data-dialog="war"]').catch(() => {});
    await sleep(500);
    let pressed = false;
    for (let i = 0; i < 100 && !pressed; i += 1) {
      pressed = await page.evaluate(() => {
        const b = [...document.querySelectorAll("#dialogBody button")].find((x) => /Begin Hostilities/i.test(x.textContent));
        if (!b || b.disabled) return false;
        b.click();
        return true;
      });
      if (!pressed) await sleep(2000);
    }
    await page.waitForFunction(() => {
      const r = window.__chq.room();
      return Boolean(r) && (!r.peace || r.peace.active === false);
    }, null, { timeout: 30000, polling: 200 }).catch(() => {});
    await page.click("#dialogClose").catch(() => {});
    await sleep(600);
    const afterPress = await room();
    const off = !(afterPress.peace && afterPress.peace.active);
    peaceRow = "window spent in " + ((Date.now() - t0) / 1000).toFixed(1) + " s, Begin Hostilities pressed " + pressed
      + ", peace.active " + String(afterPress.peace && afterPress.peace.active) + ", round " + afterPress.round;
    mark("the cold war is spent and the war is on before a box is graded", pressed && off, peaceRow);
  } else {
    mark("the era opens at war, so production tires a site", true, peaceRow);
  }

  // --- 1. a fresh board: every legal cell is state 1 -------------------------------------------
  const inf = await arm("infantry");
  const h = counts(inf);
  mark("legalCells carries the mask's box byte", inf.length > 0 && Object.keys(h).every((k) => ["1", "2", "3"].includes(String(k))),
    JSON.stringify(h));
  mark("a fresh board is all state 1", (h[1] || 0) > 0 && !h[2] && !h[3], JSON.stringify(h));

  // The green reference is a cell that is actually painted green, not the first cell in the list.
  let pxReady = null;
  let readyCell = null;
  let tried = 0;
  for (const cell of inf.filter((c) => c.box === 1).slice(0, 40)) {
    tried += 1;
    const px = await sample(cell);
    const ink = await classify(px);
    if (ink.ink === "green") {
      pxReady = px;
      readyCell = cell;
      break;
    }
  }
  mark("a ready cell carries the green box ink (VGA 10 #55ff55)", Boolean(pxReady),
    pxReady ? "rgba " + pxReady.join(",") + " on cell " + readyCell.x + "," + readyCell.y + " after " + tried + " probes"
      : "no green classification in " + tried + " box-1 probes");

  // --- 2. one infantry build: it places, and the radius goes to the LONG state (22 rounds) -----
  // PB-841: the graded count is the seat's OWN pieces; the board total rides the detail line so a
  // same-second enemy order shows up as board+2/own+1 instead of reddening the row.
  const rBefore = await room();
  const before = ownCount(rBefore);
  if (readyCell) await clickCell(readyCell);
  await sleep(1000);
  const rAfter = await room();
  const bought = ownCount(rAfter);
  mark("a ready cell places the piece", bought === before + 1,
    "pieces own " + before + " -> " + bought + " (board " + boardCount(rBefore) + " -> " + boardCount(rAfter) + ")");

  // The placed city's OWN cell, sampled the instant the piece lands. It is not a green reference:
  // the city it just created is 22 rounds out, so the same cell that was box 1 a moment ago now
  // paints the long-wait ink. Recorded here so the reference claim is tied to the placement and not
  // to a cell that happened to be green by accident.
  // FACT, measured twice: the built cell's centre is the city's own glyph (rgba 27,63,143, hue 221),
  // so it is NOT a green reference and CANNOT become one — the box ink on that cell survives only in
  // its ring, which reads red. That is why the reference in this leg is a painted box-1 cell instead.
  const pxCity = readyCell ? await sample(readyCell) : [0, 0, 0, 0];
  const inkCity = await classify(pxCity);
  mark("the built cell's centre is the city's own ink, not the box ink",
    inkCity.ink !== "green" && inkCity.h !== null,
    "rgba " + pxCity.join(",") + " -> " + JSON.stringify(inkCity));
  // A ring probe at +-8 px was tried and is not usable here: the default zoom puts adjacent cells
  // inside that radius, so the probe reads a neighbour's box (measured: rgba 46,151,66, hue 131
  // green) and cannot isolate the built cell's own stroke. The reference therefore comes from a
  // distinct painted box-1 cell, which is measured rather than assumed.

  const inf3 = await arm("infantry");
  const h3 = counts(inf3);
  mark("the built city's radius reads the long-wait state (3)", (h3[3] || 0) > 0, JSON.stringify(h3));
  const longCell = inf3.find((c) => c.box === 3);
  // Same-cell pin (room 8246 ruling, 2026-11-23): one cell, held by coordinate, from the red read
  // through the yellow read to the ready read. Without it each read takes the first cell carrying
  // its box byte, so "the same cell" is an ordering coincidence, not an assertion.
  const cell = longCell ? { x: longCell.x, y: longCell.y } : null;
  const pxLong = longCell ? await sample(longCell) : [0, 0, 0, 0];
  const inkLong = await classify(pxLong);
  mark("a long-wait cell paints RED (VGA 12 #ff5555)", inkLong.ink === "red",
    "rgba " + pxLong.join(",") + " -> " + JSON.stringify(inkLong));

  // PB-165f: the OUTLINE has been asserted above since PB-165; this is the fill under it. One
  // assertion, on the same long-wait cell, sampled at the box interior. Grader is M1 — the fill
  // alone collapsed to the ready ink — which reads 21/0 on the outline-only leg and must red here.
  //
  // Zoom first, and that is measured, not cosmetic: at the leg's fit zoom the camera scale is 4,
  // so the box (10 px floor) is one cell wide times 2.5 and the 3 px casing of the neighbouring
  // boxes covers almost every fill pixel — with PLACEMENT_FILL forced to magenta only a handful of
  // pixels changed in a 15x15 dump, and the rest of the cell read as antialiased stroke (183-188).
  // At scale >= 14 the box is exactly one cell, its stroke sits on the cell's own edge, and the
  // interior is solid fill. The wheel anchors on the cursor, so the cell stays where it was.
  async function zoomTo(want) {
    for (let i = 0; i < 16; i += 1) {
      const cam = await page.evaluate(() => window.__chq.state().camera);
      if (cam && Number(cam.scale) >= want) return cam;
      const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), longCell);
      await page.evaluate(([x, y]) => {
        document.getElementById("board").dispatchEvent(new WheelEvent("wheel", {
          deltaY: -100, clientX: x, clientY: y, bubbles: true, cancelable: true,
        }));
      }, [point.x, point.y]);
      await sleep(160);
    }
    return page.evaluate(() => window.__chq.state().camera);
  }
  const camFill = longCell ? await zoomTo(14) : null;
  const fillLong = longCell ? await fillSample(longCell) : { rgba: [0, 0, 0, 0], side: 0, cell: 0, radius: 0 };
  const inkFillLong = await classify(fillLong.rgba);
  mark("the long-wait cell's INTERIOR fill paints RED (VGA 12 #ff5555)",
    inkFillLong.ink === "red" && inkFillLong.h !== null,
    "rgba " + fillLong.rgba.join(",") + " -> " + JSON.stringify(inkFillLong)
      + " inside side " + fillLong.side + " px / cell " + fillLong.cell + " px, radius " + fillLong.radius
      + " camera scale " + (camFill ? camFill.scale : "none"));
  await page.click("#camFit").catch(() => {});
  await sleep(200);

  const blueTired = ((await room()).sites || []).filter((s) => s.owner === "blue" && Number(s.readyRound) >= 21);
  mark("the server says that radius is >= 21 rounds out", blueTired.length > 0,
    blueTired.map((s) => s.name + " readyRound " + s.readyRound).slice(0, 4).join(", "));
  const siteLong = blueTired[0];
  await page.screenshot({ path: path.join(OUT, "pb165-red-box.png") });

  // --- 3. run the clock: the same cell decays to yellow, and yellow is still refused -----------
  const clockState = (await room()).clock;
  if (clockState === "held" || clockState === "paused") {
    await page.click("#clockBtn");
    await sleep(400);
  }
  await page.click("#speedUp").catch(() => {});
  await sleep(120);
  mark("the clock is running", (await room()).clock === "running",
    clockState + " -> " + (await room()).clock + " speed " + (await room()).speed);

  await waitRound(3);
  const inf2 = await arm("infantry");
  const h2 = counts(inf2);
  mark("the same radius reads the soon state (2) as the timer decays", (h2[2] || 0) > 0,
    "round " + (await room()).round + " " + JSON.stringify(h2));
  const soonCell = inf2.find((c) => cell && c.x === cell.x && c.y === cell.y);
  mark("the same cell is the one that decays to the soon state (2)", Boolean(soonCell) && soonCell.box === 2,
    "cell " + (cell ? cell.x + "," + cell.y : "none") + " box " + (soonCell ? soonCell.box : "absent")
      + " frame " + JSON.stringify(h2));
  const pxSoon = soonCell ? await sample(soonCell) : [0, 0, 0, 0];
  const inkSoon = await classify(pxSoon);
  const greenRef = pxReady ? await classify(pxReady) : { ink: "none", h: null };
  mark("a soon cell paints YELLOW against the green ready ink (VGA 14 #ffff55)",
    inkSoon.ink === "yellow" && inkSoon.h !== null && greenRef.h !== null
      && Math.abs(inkSoon.h - 60) <= 15 && Math.abs(greenRef.h - 120) <= 20 && Math.abs(inkSoon.h - greenRef.h) >= 30,
    "soon " + JSON.stringify(inkSoon) + " / green reference rgba " + (pxReady ? pxReady.join(",") : "none")
      + " " + JSON.stringify(greenRef));

  // PB-841: the refusal is graded on the seat's OWN count too - this section runs with the clock
  // stepping, so an enemy order between the two reads would move an all-seats count as well.
  const rRefusalBefore = await room();
  const beforeRefusal = ownCount(rRefusalBefore);
  if (soonCell) await clickCell(soonCell);
  const note = await page.evaluate(() => [
    window.__chq.toast ? window.__chq.toast() : "",
    document.getElementById("boardNote") ? document.getElementById("boardNote").textContent : "",
  ].join(" | "));
  const rRefusalAfter = await room();
  const afterRefusal = ownCount(rRefusalAfter);
  mark("a soon cell places nothing", afterRefusal === beforeRefusal,
    "pieces own " + beforeRefusal + " -> " + afterRefusal + " (board " + boardCount(rRefusalBefore) + " -> " + boardCount(rRefusalAfter) + ")");
  mark("the refusal names the round", /isn't ready/.test(note) && /ready at round/.test(note),
    note.slice(0, 180).replace(/\s+/g, " "));
  await page.screenshot({ path: path.join(OUT, "pb165-yellow-box.png") });

  // --- 4. run to the ready round: the box returns to green ------------------------------------
  const readyAt = Number(siteLong && siteLong.readyRound) || 0;
  await waitRound(readyAt);
  const inf4 = await arm("infantry");
  const h4 = counts(inf4);
  mark("the long-wait cells are gone once their round arrives", !h4[3],
    "round " + (await room()).round + " " + JSON.stringify(h4));
  const backCell = inf4.find((c) => cell && c.x === cell.x && c.y === cell.y);
  const pxBack = backCell ? await sample(backCell) : [0, 0, 0, 0];
  const inkBack = await classify(pxBack);
  // The clause's pixel, asserted rather than printed: the ready ink on the SAME cell is 61,185,65.
  // +-10 per channel absorbs the probe's edge pixel, not the colour.
  const nearInk = (px, want) => px.slice(0, 3).every((v, i) => Math.abs(v - want[i]) <= 10);
  mark("the same cell is back to the ready ink rgba 61,185,65",
    Boolean(backCell) && backCell.box === 1 && inkBack.ink === "green" && nearInk(pxBack, [61, 185, 65]),
    "cell " + (cell ? cell.x + "," + cell.y : "none") + " box " + (backCell ? backCell.box : "absent")
      + " rgba " + pxBack.join(",") + " -> " + JSON.stringify(inkBack));

  // --- 5. PB-831 arm: the readiness timer, not the stack rule, on a SECOND unit at one city -----
  //
  // The card's shape: 1942 Blue, a tank, both buys in the SAME round with no clock tick between
  // them, and the second click on a NAMED FREE footprint cell of the SAME city. A different cell
  // rather than the one the first unit stands on, because placement.mjs tests occupancy first
  // (~:710) and the site timer second (~:752): clicking the occupied cell answers "already holds a
  // unit" and would pass this arm while grading the wrong rule. The clock is never pressed, so the
  // round cannot step between the two clicks and the refusal cannot be a decayed-timer artefact.
  //
  // Mutant: `value !== 1` at placement.mjs:751 dropped -> an unready site accepts the buy, a second
  // piece lands, the pool is charged, and the rows below go red.
  // A SEPARATE CONTEXT, not a second page in the 1986 one: a page in the same context shares the
  // seat's cookies, so it comes up already signed in to the match the first page opened and the
  // launch form is not there (measured: page.selectOption('#launch select[name="era"]') timed out
  // 30 s on arm-local-r4). A fresh context gets a fresh seat, which is what a second player is.
  const context2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context2.addInitScript(classifyInPage);
  const page2 = await context2.newPage();
  const errors2 = [];
  page2.on("pageerror", (err) => errors2.push("1942 arm: " + String(err)));
  const room1942 = () => page2.evaluate(() => window.__chq.room());
  const legal1942 = () => page2.evaluate(() => window.__chq.legalCells(6000));
  const clickIn1942 = async (cell) => {
    const point = await page2.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    if (!point) {
      await page2.click("#camFit").catch(() => {});
      await sleep(250);
      const again = await page2.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
      if (!again) return false;
      await page2.mouse.click(again.x, again.y);
      await sleep(900);
      return true;
    }
    await page2.mouse.click(point.x, point.y);
    await sleep(900);
    return true;
  };
  const buyArm1942 = async (kind) => {
    await page2.click('#nav button[data-dialog="buy"]');
    await sleep(300);
    await page2.click('button.buyrow[data-kind="' + kind + '"]');
    await page2.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 15000 }).catch(() => {});
    await sleep(350);
    return legal1942();
  };
  const noteOf1942 = () => page2.evaluate(() => [
    window.__chq.toast ? window.__chq.toast() : "",
    document.getElementById("boardNote") ? document.getElementById("boardNote").textContent : "",
  ].join(" | "));

  await page2.goto(BASE, { waitUntil: "domcontentloaded" });
  await page2.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (!(await page2.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    await page2.fill("#register input[name=username]", "pb831" + Date.now().toString(36).slice(-7));
    await page2.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page2.click("#register button[type=submit]");
    await page2.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  }
  await page2.selectOption('#launch select[name="era"]', "1942");
  await page2.selectOption('#launch select[name="side"]', SIDE);
  await page2.click('#launch button[type=submit]');
  await page2.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1942",
    null, { timeout: 30000, polling: 100 });
  const seat0 = await room1942();
  mark("1942 blue match open with the clock held",
    Boolean(seat0 && seat0.id) && Number(seat0.round) === 0 && ["held", "paused"].includes(String(seat0.clock)),
    "id " + (seat0 && seat0.id) + " round " + (seat0 && seat0.round) + " clock " + (seat0 && seat0.clock)
      + " cash " + (seat0 && seat0.seat && seat0.seat.cash));

  const tankMask = await buyArm1942("tank");
  const hat = counts(tankMask);
  const readyCell1942 = tankMask.filter((c) => c.box === 1)[Math.floor(tankMask.filter((c) => c.box === 1).length / 2)];
  const cash0 = Number(seat0.seat.cash);
  // PB-841: own-seat counts here too - the clock is held in this room, but the count must not
  // depend on that hold staying true.
  const pieces0 = ownCount(seat0);
  mark("a 1942 board offers ready tank cells", Boolean(readyCell1942) && (hat[1] || 0) > 0, JSON.stringify(hat));
  if (readyCell1942) await clickIn1942(readyCell1942);
  await sleep(1400);
  const afterFirst = await room1942();
  const cash1 = Number(afterFirst.seat.cash);
  const pieces1 = ownCount(afterFirst);
  mark("the first tank is bought: one piece, the pool charged, no tick",
    pieces1 === pieces0 + 1 && cash1 < cash0 && Number(afterFirst.round) === 0,
    "pieces " + pieces0 + " -> " + pieces1 + ", cash " + cash0 + " -> " + cash1 + ", round " + afterFirst.round);

  // The city that buy created its timer on: the nearest blue city to the cell that was clicked.
  const boughtCity = (afterFirst.sites || [])
    .filter((s) => s.owner === "blue" && String(s.kind) === "city" && Number(s.readyRound) > 0)
    .map((s) => ({ ...s, d: Math.max(Math.abs(s.x - readyCell1942.x), Math.abs(s.y - readyCell1942.y)) }))
    .filter((s) => s.d <= 3)
    .sort((a, b) => a.d - b.d)[0] || null;
  mark("the bought city carries the timer its own poolReadiness wrote", Boolean(boughtCity),
    boughtCity ? boughtCity.name + " (" + boughtCity.x + "," + boughtCity.y + ") readyRound " + boughtCity.readyRound
      : "no blue city within 3 cells of " + readyCell1942.x + "," + readyCell1942.y);

  const tankMask2 = await buyArm1942("tank");
  const hat2 = counts(tankMask2);
  // A NAMED free footprint cell of the same city: the nearest mask cell that is NOT ready and is
  // not the cell the first unit stands on. The refusal sentence below must name this same city,
  // which is what proves the cell belongs to it rather than to a neighbour.
  const secondCell = tankMask2
    .filter((c) => c.box !== 1 && !(c.x === readyCell1942.x && c.y === readyCell1942.y)
      && Math.max(Math.abs(c.x - readyCell1942.x), Math.abs(c.y - readyCell1942.y)) <= 2)
    .sort((a, b) => Math.max(Math.abs(a.x - readyCell1942.x), Math.abs(a.y - readyCell1942.y))
      - Math.max(Math.abs(b.x - readyCell1942.x), Math.abs(b.y - readyCell1942.y)))[0] || null;
  mark("the same city still offers an unready free cell, and it is not the occupied one",
    Boolean(secondCell) && (hat2[2] || 0) + (hat2[3] || 0) > 0,
    secondCell ? "cell " + secondCell.x + "," + secondCell.y + " box " + secondCell.box
      : "no unready mask cell within 2 cells " + JSON.stringify(hat2));

  let cash2 = cash1;
  let pieces2 = pieces1;
  let round2 = Number(afterFirst.round);
  let sentence = "";
  if (secondCell) {
    await clickIn1942(secondCell);
    await sleep(1200);
    const refused = await room1942();
    cash2 = Number(refused.seat.cash);
    pieces2 = ownCount(refused);
    round2 = Number(refused.round);
    sentence = await noteOf1942();
  }
  const named = /isn't ready: it will be ready at round (\d+)/.exec(sentence);
  mark("the second buy in the same round is refused with the ready round named",
    Boolean(named) && Boolean(boughtCity) && Number(named[1]) === Number(boughtCity.readyRound),
    "\"" + sentence.slice(0, 160).replace(/\s+/g, " ") + "\"" + (named ? " vs readyRound " + boughtCity.readyRound : ""));
  mark("the refusal names THIS city, not a neighbour and not the stack rule",
    Boolean(boughtCity) && sentence.includes(boughtCity.name + " isn't ready")
      && !/already holds a unit/.test(sentence),
    "city " + (boughtCity ? boughtCity.name : "none"));
  mark("the refused click charges nothing and places nothing",
    cash2 === cash1 && pieces2 === pieces1,
    "cash " + cash1 + " -> " + cash2 + ", pieces " + pieces1 + " -> " + pieces2);
  mark("no clock tick between the two buys", round2 === 0,
    "round " + Number(afterFirst.round) + " -> " + round2);
  await page2.screenshot({ path: path.join(OUT, "pb831-same-round-second-buy.png") });

  mark("the page raised no script error",
    pageErrors.length === 0 && errors2.length === 0,
    pageErrors.concat(errors2).join(" ; ").slice(0, 300));
} catch (err) {
  mark("leg threw", false, err && err.message ? err.message : String(err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGTERM");
  writeFileSync(path.join(OUT, "pb165-page-leg.json"), JSON.stringify(evidence, null, 2));
  const passed = evidence.filter((r) => r.ok).length;
  console.log("pb165 page leg: " + passed + " passed, " + (evidence.length - passed) + " failed, " + evidence.length + " checks");
  process.exit(failed === 0 && evidence.length >= 14 ? 0 : 1);
}
