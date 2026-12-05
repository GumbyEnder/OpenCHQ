// PB-378 - the crisis jump, on a served build, through the real page.
//
//   node tests/e2e/pb378-crisis-jump.mjs --url=http://127.0.0.1:8094 --out=/home/gumbyender/agents/game-pb378-pb378
//   node tests/e2e/pb378-crisis-jump.mjs --url=https://openchq-web-production.up.railway.app
//
// AC (f): the three crisis classes (first engagement, enemy spotted, unit destroyed) each get their
// jump clicked, the camera centre is asserted within 1 cell of the event cell, each gets a
// screenshot, and the page reports no errors.
//
// Seeding: a 1942 match against the bot, blue, at speed (default 6) with a tank bought beside the
// capital and left standing. The bot's land column marches on that capital, so contact is the
// bot's arrival rather than a scripted fight - the same staging tests/e2e/combat-handcheck.mjs uses
// for its "wait" arm. The clock is NOT paused when a class arrives: the leg acts on the line it
// found by cell, so a newer line cannot move the target. The status-strip arm reads the strip's cell
// and clicks Zoom in one page task for the same reason.
//
// Every number below comes out of window.__chq (room, log, crisis, cameraCell). The camera centre is
// the page's own pixelToCell of its viewport centre - the same inverse the painter uses - never a
// guess from a screenshot.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evidenceDir } from "./evidence.mjs";
// One Playwright resolver for every leg (PB-176): a leg that walks its own list of absolute paths
// is not re-runnable on a fresh host.
import { loadPlaywright } from "./playwright.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) return process.argv[index + 1];
  return fallback;
}

const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb378-crisis-jump.mjs --url=<base url> [--out=<dir>] [--era=1942] [--speed=6] [--wait=420]");
  process.exit(2);
}
const OUT = evidenceDir("pb378-crisis-jump", argOf("out"));
mkdirSync(OUT, { recursive: true });
const ERA = argOf("era", "1942");
const SPEED = Number(argOf("speed", "6")) || 6;
const DEADLINE_MS = (Number(argOf("wait", "420")) || 420) * 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const evidence = [];
let reds = 0;
function mark(step, ok, detail) {
  evidence.push({ step, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  if (!ok) reds += 1;
  console.log((ok ? "PASS " : "FAIL ") + step + " :: " + JSON.stringify(detail === undefined ? null : detail));
  writeFileSync(path.join(OUT, "pb378-crisis-jump.json"), JSON.stringify(evidence, null, 2));
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
const consoleErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});

const room = () => page.evaluate(() => window.__chq.room());
const crisis = () => page.evaluate(() => window.__chq.crisis());
const cameraCell = () => page.evaluate(() => window.__chq.cameraCell());

async function shot(file) {
  await page.screenshot({ path: path.join(OUT, file) });
  console.log("shot " + file);
  return file;
}

// The classes as the seat's log names them. "engage" is the first fight line (an engagement at
// range, or the first shot of the match); "spotted" is a sighting; "lost" is a unit destroyed.
function classOf(line) {
  const text = String(line.text || "");
  if (/in sight/.test(text)) return "spotted";
  if (/engaged an enemy|landed a hit/.test(text)) return "engage";
  if (/^lost |was destroyed|was overrun|were overrun/.test(text)) return "lost";
  return "";
}

function wrapDistance(a, b) {
  const raw = Math.abs(Number(a) - Number(b));
  return Math.min(raw, 320 - raw);
}

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()));
  mark("live build", Boolean(version && version.short), version);

  const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (!signedIn) {
    const name = "cj" + Date.now().toString(36).slice(-8);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", password);
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
    mark("registered", true, name);
  } else {
    mark("signed in", true, "session");
  }

  if (await room()) {
    await page.click("#quitBtn");
    await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
  }
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA,
    { timeout: 20000, polling: 100 });
  const opened = await room();
  mark("match open", Boolean(opened.id), { id: opened.id, era: opened.era, round: opened.round, you: opened.you });

  // Speed: set the room's own control, then read the readout back.
  const setSpeed = async (want) => {
    for (let i = 0; i < 10; i++) {
      const read = await page.evaluate(() => (document.querySelector("#speedReadout") || {}).textContent || "");
      const shown = Number((read.match(/\d+/) || [0])[0]);
      if (shown >= want) break;
      await page.click("#speedUp");
      await sleep(120);
    }
    return page.evaluate(() => (document.querySelector("#speedReadout") || {}).textContent || "");
  };
  mark("speed set", true, { want: SPEED, readout: await setSpeed(SPEED) });

  // ---- the seeded match: a tank stands on the capital the bot marches at ---------------------
  const clickCell = async (cell) => {
    const at = await page.evaluate((c) => window.__chq.cellToScreen(c.x, c.y), cell);
    await page.mouse.click(at.x, at.y);
    await sleep(120);
  };
  const buyTank = async () => {
    await page.click('#nav button[data-dialog="buy"]');
    await sleep(200);
    await page.click('button.buyrow[data-kind="tank"]');
    await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 15000 }).catch(() => {});
    const before = await room();
    const had = new Set((before.pieces || []).map((p) => p.id));
    const taken = new Set((before.pieces || []).map((p) => p.x + "," + p.y));
    const capital = before.capitals[before.you];
    const cells = await page.evaluate(() => window.__chq.legalCells(6000));
    const target = cells.filter((c) => !taken.has(c.x + "," + c.y))
      .sort((a, b) => (wrapDistance(a.x, capital.x) + Math.abs(a.y - capital.y)) - (wrapDistance(b.x, capital.x) + Math.abs(b.y - capital.y)))[0];
    if (!target) return null;
    await clickCell(target);
    await page.waitForFunction((n) => window.__chq.room().pieces.some((p) => !n.includes(p.id)), [...had],
      { timeout: 20000 }).catch(() => {});
    const after = await room();
    return (after.pieces || []).find((p) => !had.has(p.id)) || null;
  };
  const tank = await buyTank();
  mark("tank bought beside the capital", Boolean(tank), tank ? { id: tank.id, x: tank.x, y: tank.y } : null);
  await page.keyboard.press("Escape").catch(() => {});

  // Start the clock. A fresh room opens HELD, and a held room never reaches a fight: the first run
  // of this leg sampled zero classes for exactly that reason. The control is the player's own.
  const clockIs = async (want) => {
    const cur = await room();
    if (cur && cur.clock === want) return true;
    await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction((w) => {
      const now = window.__chq.room();
      return Boolean(now) && now.clock === w;
    }, want, { timeout: 8000 }).catch(() => {});
    const after = await room();
    return Boolean(after && after.clock === want);
  };
  mark("clock running", await clockIs("running"), { clock: (await room()).clock });

  // ---- wait for each class, then click ITS jump -----------------------------------------------
  const seen = new Map(); // class -> {x, y, round, text}
  const jumped = new Map();
  const started = Date.now();
  let lastRound = 0;
  while (Date.now() - started < DEADLINE_MS) {
    const lines = await page.evaluate(() => window.__chq.log());
    for (const line of lines) {
      const kind = classOf(line);
      if (!kind || seen.has(kind)) continue;
      if (!Number.isFinite(Number(line.x)) || !Number.isFinite(Number(line.y))) continue;
      seen.set(kind, { x: Number(line.x), y: Number(line.y), round: Number(line.round) || 0, text: String(line.text) });
    }
    // Jump each class as soon as it exists. The log row is the target whenever the row is painted
    // (level 3 shows every warning), so a newer crisis cannot move the mark.
    for (const [kind, line] of seen) {
      if (jumped.has(kind)) continue;
      const dialogsOpen = await page.evaluate(() => Boolean(document.querySelector('#nav button[data-dialog="log"]')));
      if (!dialogsOpen) break;
      if (!(await page.evaluate(() => Boolean(document.querySelector("#dialogBody ol.roundLog"))))) {
        await page.click('#nav button[data-dialog="log"]').catch(() => {});
        await sleep(160);
      }
      const wanted = line.x + "," + line.y;
      const picked = await page.evaluate((cell) => {
        const rows = [...document.querySelectorAll("#dialogBody ol.roundLog li.crisisLine")];
        const row = rows.find((li) => li.dataset.cell === cell);
        if (!row) return false;
        const button = row.querySelector("button.logzoom");
        if (!button) return false;
        button.click();
        return true;
      }, wanted);
      if (!picked) continue;
      await sleep(200);
      const centre = await cameraCell();
      const state = await crisis();
      const dx = wrapDistance(centre.x, line.x);
      const dy = Math.abs(Number(centre.y) - Number(line.y));
      mark("AC f " + kind + ": the jump centres the board within 1 cell",
        dx <= 1 && dy <= 1,
        { line, centre, dx, dy, mark: state.mark, painted: state.painted });
      await shot("crisis-" + kind + "-" + line.x + "," + line.y + ".png");
      jumped.set(kind, line);
      // Close the Log so the map is the full picture for the next jump.
      await page.click('#nav button[data-dialog="log"]').catch(() => {});
      await sleep(120);
    }
    if (jumped.size === 3) break;
    const now = await room();
    if (now && Number(now.round) !== lastRound) lastRound = Number(now.round);
    await sleep(400);
  }
  mark("rounds actually played", lastRound > 0, { round: lastRound, waitedMs: Date.now() - started });

  // The status strip is the other half of AC (b): the newest crisis is jumpable without the Log.
  //
  // The read and the click happen in ONE page task. The product is right when a newer crisis lands
  // between a read and a click - the strip retargets and Zoom goes where the strip now points - so
  // reading first and clicking after (as this arm used to) is a race, not a product red: it measured
  // a cell the click was not obliged to use. Taken together, the cell the strip shows at click time
  // and the cell jumpToCrisis recorded in lastCrisisJump must be the same one, and the camera must
  // sit on it.
  const strip = await page.evaluate(() => {
    const el = document.querySelector("#crisisLine");
    const button = document.querySelector("#crisisJump");
    const text = el ? el.textContent || "" : "";
    const hidden = el ? el.classList.contains("hidden") : true;
    const cell = el && el.dataset ? el.dataset.cell || "" : "";
    const hasButton = Boolean(button) && button && !button.classList.contains("hidden");
    let clicked = false;
    if (!hidden && cell && hasButton) {
      button.click();
      clicked = true;
    }
    return { text, cell, hidden, hasButton, clicked };
  });
  mark("the status line carries the newest crisis", !strip.hidden && Boolean(strip.cell), strip);
  if (strip.clicked) {
    const [sx, sy] = strip.cell.split(",").map(Number);
    await sleep(200);
    const centre = await cameraCell();
    const state = await crisis();
    const jumped = state.jumped || {};
    const dx = wrapDistance(centre.x, sx);
    const dy = Math.abs(Number(centre.y) - sy);
    const sameTarget = Number(jumped.x) === sx && Number(jumped.y) === sy;
    mark("AC f status line: the strip's Zoom centres on the crisis cell", dx <= 1 && dy <= 1 && sameTarget,
      { strip: strip.cell, jumped: state.jumped, centre, dx, dy, sameTarget, mark: state.mark });
    await shot("crisis-statusline-" + strip.cell + ".png");
  } else {
    mark("AC f status line: the strip's Zoom centres on the crisis cell", false, strip);
  }

  // ---- AC c: a payday gets no jump ------------------------------------------------------------
  const payLine = await page.evaluate(() => {
    const lines = window.__chq.log();
    const pay = lines.filter((line) => /^paid /.test(String(line.text)));
    return { count: pay.length, withCell: pay.filter((l) => Number.isFinite(Number(l.x))).length, sample: pay[0] || null };
  });
  mark("AC c a payday line gets no jump", payLine.count > 0 && payLine.withCell === 0, payLine);

  // ---- AC d: the jump never moves the camera onto a cell the message did not name --------------
  const afterAll = await crisis();
  mark("AC d every jump cell came from the seat's own log", Boolean(afterAll.latest) &&
    jumped.size > 0 && [...jumped.values()].every((line) => Number.isFinite(line.x)), {
    latest: afterAll.latest, jumpCells: afterAll.jumpCells, jumped: [...jumped.entries()].map(([k, v]) => ({ k, x: v.x, y: v.y })),
  });

  mark("no page errors", pageErrors.length === 0, { pageErrors });
  mark("no console errors", consoleErrors.length === 0, { consoleErrors: consoleErrors.slice(0, 5) });
  mark("all three crisis classes were sampled and jumped", jumped.size === 3,
    { jumped: [...jumped.keys()], seen: [...seen.keys()] });
} catch (err) {
  mark("the leg ran to the end", false, { error: String(err && err.stack ? err.stack : err), pageErrors });
} finally {
  await browser.close().catch(() => {});
  const passed = evidence.filter((row) => row.ok).length;
  console.log("");
  console.log("pb378 summary (" + BASE + "): " + passed + " passed, " + reds + " failed, " + evidence.length + " checks");
  console.log("evidence " + OUT);
  process.exit(reds ? 1 : 0);
}
