// PB-544 page leg: the 1986 war door, and the drop that is only legal after it.
//
//   node tests/e2e/pb544-paradrop-1986.mjs                          # starts its own server
//   node tests/e2e/pb544-paradrop-1986.mjs --url=<base> --expect=<sha>   # a served build
//   node tests/e2e/pb544-paradrop-1986.mjs --out=<dir>
//
// PB-543 moved the paradrop page leg (tests/e2e/pb296b-paradrop.mjs) from 1986 to 9999, because a
// 1986 room opens inside the mandatory cold war and PB-491 refuses every air mission while the peace
// stands. That fix left the 1986 door ungraded, which is where the defect lived. This leg is the
// second door, and it is deliberately NOT part of the 71-check live house leg: the 1986 window is a
// measured 7646 units at ~59.17 units/s, so 129.6 s of wall time (PB-507) - longer than the suite.
//
// Three arms, graded from the page's own view (window.__chq) and real clicks:
//   arm 1  a 1986 Blue bot room opens in the cold war; an infantry, a plane and a second infantry are
//          bought at peace; Air > Paradrop is ordered at a land cell inside the circle and the server
//          answers with the era's own sentence "Only during war" (PB-491's gate, 0x009), leaving the
//          seat frame byte-identical and the plane ready;
//   arm 2  the counter is run out at the bot's pace ({op:"run"} - a held room never elapses; PB-245b's
//          early press is refused by design), Begin Hostilities is disabled while units remain and
//          accepted at zero, and the seat reads peace.active false;
//   arm 3  a fresh plane is bought at war and the same page path drops the second infantry: it lands,
//          pays the exe's S - trunc(S/5) (PB-542: decompiled.c:8655, `- *(byte *)(local_4 + 0x89e) / 5`;
//          config combat.paradropLoss 0.2 only sizes that divisor), the plane stays home and goes unready for
//          config air.strikeRounds - all three effects graded on ONE waitForFunction.
//
// The peace pair and the war pair are separate on purpose: the gate mutant below lets the drop fire at
// peace, which moves the peace infantry and tires the peace plane. If the war arm reused them it would
// cascade into arm 3 and the battery could not tell which gate broke. The war drop cell is therefore
// chosen from the live board at war time, not pinned at peace.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { localServerEnv, registerLegAccount } from "./testaccount.mjs";
import { terrainNameAt } from "../../web/server/move.mjs";
import { evidenceDir } from "./evidence.mjs";
import { legVerdict, reportLegVerdict } from "./legverdict.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const EXPECT = String(argOf("expect", process.env.CHQ_EXPECT || "")).trim().toLowerCase();
const ERA = "1986"; // PB-544: the era the cold war lives in, and the door PB-543 had to leave
const OUT = evidenceDir("pb544-warleg", argOf("out"));
mkdirSync(OUT, { recursive: true });

const CONFIG = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
const AIR = CONFIG.air || {};
const COMBAT = CONFIG.combat || {};
const PEACE = CONFIG.peace || {};
const DROP_ROUNDS = Number(AIR.strikeRounds);
const LOSS = Number(COMBAT.paradropLoss && COMBAT.paradropLoss.value !== undefined
  ? COMBAT.paradropLoss.value
  : COMBAT.paradropLoss);
const REACH = Number((AIR.restrictedReach || {})[ERA]);
const UNITS = Number((PEACE.mandatoryUnits || {})[ERA]);
const RATE = Number(PEACE.unitsPerSecond || 59.17);
const WINDOW_S = UNITS / RATE; // 129.2 s of wall time at the measured rate
// PB-388: the leg's own check count as a constant; a throw after check 2 of N is red under the
// contract, which needs the exact count, not a floor of one.
const EXPECTED = 31;

const LINE = "Only during war"; // PB-491 / card 0x009, the era's own refusal sentence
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
    const env = localServerEnv({ ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir });
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("server did not start: " + log)); }, 8000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) { clearTimeout(timer); resolve(child); }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

const evidence = [];
let failed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb544-"));
let server = null;
let browser = null;
let BASE = GIVEN;
let thrown = null;
let pageErrors = [];

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("a local server answers", true, BASE);
  } else {
    const version = await fetch(BASE + "/api/version", { cache: "no-store" }).then((r) => r.json()).catch((e) => ({ error: String(e) }));
    const served = String(version.commit || "").toLowerCase();
    mark("a given server answers" + (EXPECT ? " with the build this leg expects" : ""),
      !EXPECT || served.startsWith(EXPECT), served ? served.slice(0, 12) + (EXPECT ? " vs expect " + EXPECT : "") : JSON.stringify(version));
  }

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send;
    window.__sentFrames = [];
    WebSocket.prototype.send = function (data) {
      try { window.__sentFrames.push(String(data)); } catch (err) { void err; }
      return send.call(this, data);
    };
  });
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const room = () => page.evaluate(() => window.__chq.room());
  const toast = () => page.evaluate(() => window.__chq.toast());
  const sentFrames = () => page.evaluate(() => (window.__sentFrames || []).slice());
  const BOARD_W = 320;
  async function shot(name) {
    const file = path.join(OUT, name + ".png");
    await page.screenshot({ path: file });
    return file;
  }

  // Everything a refused order must not touch. The clock is HELD for arm 1, so two reads seconds
  // apart differ only if the order did something.
  const SNAPSHOT = () => page.evaluate(() => {
    const r = window.__chq.room() || {};
    const pieces = (r.pieces || []).map((p) => ({
      id: p.id, side: p.side, kind: p.kind, x: p.x, y: p.y, strength: p.strength ?? null,
    })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const air = (r.seat && r.seat.air ? r.seat.air : []).map((p) => ({
      id: p.id, x: p.x, y: p.y, ready: p.ready ?? null, roundsLeft: p.roundsLeft ?? null,
    })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const sites = (r.sites || []).map((s) => ({
      id: s.id, owner: s.owner, kind: s.kind, x: s.x, y: s.y, unready: s.unready ?? null,
    })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    return {
      round: r.round, cash: r.seat && r.seat.cash,
      peace: r.peace ? { active: r.peace.active, coldWar: r.peace.coldWar, units: Math.floor(Number(r.peace.units) || 0) } : null,
      air, pieces, sites,
    };
  });

  const paces2 = (a, b) => {
    const dx = Math.abs(Number(a.x) - Number(b.x));
    const wx = Math.min(dx, Math.abs(BOARD_W - dx));
    const dy = Math.abs(Number(a.y) - Number(b.y));
    return wx * wx + dy * dy;
  };
  const awayOn = (a, b) => Math.max(
    Math.min(Math.abs(Number(a.x) - Number(b.x)), BOARD_W - Math.abs(Number(a.x) - Number(b.x))),
    Math.abs(Number(a.y) - Number(b.y)));

  async function clickCell(cell) {
    const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    const vp = page.viewportSize();
    if (!point || point.x < 2 || point.y < 2 || point.x > vp.width - 2 || point.y > vp.height - 2) {
      await page.click("#camFit").catch(() => {});
      await sleep(250);
      const again = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
      if (!again) return false;
      await page.mouse.click(again.x, again.y);
      await sleep(180);
      return true;
    }
    await page.mouse.click(point.x, point.y);
    await sleep(200);
    return true;
  }
  async function selectPiece(cell, id) {
    await page.keyboard.press("Escape").catch(() => {});
    for (let i = 0; i < 5; i += 1) {
      await clickCell(cell);
      const sel = await page.evaluate(() => window.__chq.state().selected);
      if (String(sel) === String(id)) return true;
      await sleep(120);
    }
    return false;
  }

  // ---------------------------------------------------------------- open the 1986 door
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  // PB-422/PB-550: the ONE register path. A loopback base may use the form (that row can never reach
  // a ranked board); a live base goes through the token and is marked is_test=1, or throws before the
  // page is touched. This leg registered through the form on two live runs before the conversion -
  // the debt is named in the room, not hidden.
  await registerLegAccount(page, {
    username: "e2e-pb544-" + Date.now().toString(36).slice(-8),
    password: "pw-" + Math.random().toString(36).slice(2, 12),
    base: BASE,
  });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 30000, polling: 100 });
  await sleep(800);

  let cur = await room();
  mark("the 1986 room opens in the cold war", Boolean(cur && cur.peace && cur.peace.active === true && cur.peace.coldWar === true),
    JSON.stringify((cur && cur.peace) || null));
  mark("the deal holds the measured counter (" + UNITS + " units)", Boolean(cur && cur.peace) && Number(cur.peace.units) === UNITS,
    "units " + (cur && cur.peace && cur.peace.units) + ", label " + (cur && cur.peace && cur.peace.label));
  mark("round 0, clock held, so no round moves under the measurement",
    Boolean(cur) && Number(cur.round) === 0 && cur.clock !== "running",
    "round " + (cur && cur.round) + ", clock " + (cur && cur.clock));

  // ---------------------------------------------------------------- arm 1: the peace refusal
  const sites = (cur && cur.sites) || [];
  const strips = sites.filter((s) => s.owner === "blue" && ["city", "capital", "base"].includes(String(s.kind)));
  const roomAt = (city) => ((cur && cur.pieces) || []).filter((p) => p.side === "blue" && awayOn(p, city) <= 2).length;
  const home = strips.slice().sort((a, b) => roomAt(a) - roomAt(b))[0] || null;
  mark("arm 1: the board has a friendly city to buy at", Boolean(home),
    home ? home.name + " @ " + home.x + "," + home.y + " (" + strips.length + " friendly, this one has the most room in two cells)" : "none");

  async function buyAt(kind, anchor, reachSq) {
    const before = new Set(((await room()).pieces || []).map((p) => p.id));
    await page.click('.navbtn[data-dialog="buy"]').catch(() => {});
    await sleep(250);
    const row = await page.evaluate((k) => {
      const el = document.querySelector('button.buyrow[data-kind="' + k + '"]');
      return el ? { disabled: Boolean(el.disabled) } : null;
    }, kind);
    if (!row || row.disabled) return { error: "the " + kind + " row is missing or greyed: " + JSON.stringify(row) };
    await page.click('button.buyrow[data-kind="' + kind + '"]');
    const armed = await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 6000, polling: 100 })
      .then(() => true).catch(() => false);
    if (!armed) return { error: "the " + kind + " purchase did not arm a placement" };
    const cells = await page.evaluate(() => window.__chq.legalCells(20000));
    const taken = new Set(((await room()).pieces || []).map((p) => p.x + "," + p.y));
    const scored = (cells || [])
      .filter((c) => paces2(c, anchor) <= reachSq && !taken.has(c.x + "," + c.y))
      .sort((a, b) => paces2(a, anchor) - paces2(b, anchor));
    for (const cell of scored.slice(0, 8)) {
      await clickCell(cell);
      await page.waitForFunction((ids) => (window.__chq.room().pieces || []).some((p) => !ids.includes(p.id) && p.kind !== undefined), [...before], { timeout: 6000, polling: 100 }).catch(() => {});
      const after = await room();
      const piece = (after.pieces || []).find((p) => !before.has(p.id) && p.kind === kind);
      if (piece) return { piece, cell };
      const still = await page.evaluate(() => window.__chq.state().placement === true);
      if (!still) return { error: "the " + kind + " purchase was refused: " + (await toast()) };
    }
    return { error: "the " + kind + " never appeared on the board: " + scored.length + " free legal cells within "
      + Math.sqrt(reachSq) + " of " + anchor.x + "," + anchor.y + " (" + (cells || []).length + " legal in all)" };
  }

  // The peace pair plus a second infantry, all bought while production does not tire the site
  // (manual p.31), so the war arm has its own unspent infantry and can buy its own plane.
  const boughtInf = await buyAt("infantry", home, 4);
  if (boughtInf.error) throw new Error(boughtInf.error);
  const infA = boughtInf.piece;
  const boughtAir = await buyAt("aircraft", infA, 4);
  if (boughtAir.error) throw new Error(boughtAir.error);
  const planeA = boughtAir.piece;
  const boughtInf2 = await buyAt("infantry", home, 4);
  if (boughtInf2.error) throw new Error(boughtInf2.error);
  const infB = boughtInf2.piece;
  mark("arm 1: an infantry and a plane are bought within two spaces of one another at peace (PB-540's loader gate)",
    paces2(planeA, infA) <= 4, infA.id + " @ " + boughtInf.cell.x + "," + boughtInf.cell.y + " / " + planeA.id
    + " @ " + boughtAir.cell.x + "," + boughtAir.cell.y + ", dist^2 " + paces2(planeA, infA));
  mark("arm 1: a second infantry stands by for the war arm", Boolean(infB),
    infB.id + " @ " + boughtInf2.cell.x + "," + boughtInf2.cell.y);

  // A drop cell chosen at peace: land, empty, no site, at least two clear cells from the plane, and
  // inside 1986's restricted circle (15 cells, PB-540).
  const occupied = new Set(((await room()).pieces || []).map((p) => p.x + "," + p.y));
  const siteCells = new Set(sites.map((s) => s.x + "," + s.y));
  let peaceCell = null;
  for (let r = 4; r <= REACH && !peaceCell; r += 1) {
    for (let dy = -r; dy <= r && !peaceCell; dy += 1) {
      for (let dx = -r; dx <= r && !peaceCell; dx += 1) {
        const x = ((Number(home.x) + dx) % BOARD_W + BOARD_W) % BOARD_W;
        const y = Number(home.y) + dy;
        if (y < 1 || y > 134) continue;
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (occupied.has(x + "," + y) || siteCells.has(x + "," + y)) continue;
        if (awayOn({ x, y }, planeA) < 4) continue;
        if (paces2({ x, y }, planeA) > REACH * REACH) continue;
        if (terrainNameAt(x, y) === null) continue;
        if (terrainNameAt(x, y) === "ocean" || terrainNameAt(x, y) === "lake") continue;
        peaceCell = { x, y };
      }
    }
  }
  mark("arm 1: an empty land cell stands inside 1986's " + REACH + "-cell circle", Boolean(peaceCell),
    peaceCell ? peaceCell.x + "," + peaceCell.y + " " + terrainNameAt(peaceCell.x, peaceCell.y) : "none found");
  if (!peaceCell) throw new Error("no land cell inside the 1986 circle; the peace refusal cannot be ordered");

  const before = await SNAPSHOT();
  const airSelected = await selectPiece(planeA, planeA.id);
  await page.click('.navbtn[data-dialog="air"]').catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll("#dialogBody .airtable .buyrow").length > 0, null, { timeout: 8000, polling: 100 }).catch(() => {});
  const armedDrop = await page.evaluate((id) => {
    const rows = [...document.querySelectorAll("#dialogBody .airtable .buyrow")].filter((r) => !r.classList.contains("head"));
    const row = rows.find((r) => { const c = r.children[0]; return Boolean(c) && String(c.dataset.piece || (c.textContent || "").trim()) === String(id); });
    if (!row) return { clicked: false, missing: true };
    const button = [...row.querySelectorAll("button")].find((b) => String(b.textContent || "").trim().split(" · ")[0] === "Paradrop");
    if (!button) return { clicked: false, noDrop: true, labels: [...row.querySelectorAll("button")].map((b) => b.textContent.trim()) };
    if (button.disabled) return { clicked: false, disabled: true };
    button.click();
    return { clicked: true, label: (button.textContent || "").trim(), title: button.title || "" };
  }, planeA.id);
  await sleep(400);
  mark("arm 1: the Air door offers Paradrop for a ready plane at peace", airSelected && Boolean(armedDrop.clicked),
    "selected " + airSelected + " " + JSON.stringify(armedDrop));

  const framesBefore = (await sentFrames()).length;
  await clickCell(infA);
  const afterLoader = (await sentFrames()).slice(framesBefore)
    .filter((line) => /"op"\s*:\s*"(mission|order|transfer)"/.test(String(line)));
  await sleep(250);
  const armedLoad = await page.evaluate(() => window.__chq.state().armedLoad);
  mark("arm 1: clicking the infantry arms it as the load and sends no order",
    afterLoader.length === 0 && String(armedLoad) === String(infA.id),
    "orders " + afterLoader.length + ", armedLoad " + JSON.stringify(armedLoad));

  await clickCell(peaceCell);
  const afterDest = (await sentFrames()).slice(framesBefore)
    .filter((line) => /"op"\s*:\s*"mission"/.test(String(line)));
  let frame = null;
  try { frame = afterDest.length === 1 ? JSON.parse(afterDest[0]) : null; } catch (err) { frame = null; }
  mark("arm 1: exactly one drop frame goes on the wire at peace", afterDest.length === 1 && Boolean(frame)
    && String(frame.mode) === "drop" && String(frame.to && frame.to.load) === String(infA.id),
    "frames " + afterDest.length + ": " + afterDest.join(" | ").slice(0, 240));

  const line = await page.waitForFunction((want) => (window.__chq.toast() || "").includes(want), LINE, { timeout: 15000, polling: 50 })
    .then(() => toast()).catch(async () => toast());
  const surface = await page.evaluate(() => ({
    toast: window.__chq.toast(),
    bar: window.__chq.msgbar().lines.map((l) => l.text).slice(-4),
  }));
  mark("arm 1: the bar reads the exe's own line, exactly (PB-491's 0x009)", surface.toast === LINE,
    JSON.stringify(surface.toast || "(empty)"));
  mark("arm 1: the refused drop moved nothing (pieces, round, cash, air briefing, sites identical)",
    JSON.stringify(before) === JSON.stringify(await SNAPSHOT()), "line read " + JSON.stringify(line));
  const stillReady = await page.evaluate((id) => {
    const air = ((window.__chq.room() || {}).seat || {}).air || [];
    const b = air.find((p) => String(p.id) === String(id));
    return b ? { ready: b.ready, roundsLeft: b.roundsLeft } : null;
  }, planeA.id);
  mark("arm 1: the aircraft is still ready after the refusal", Boolean(stillReady) && stillReady.ready !== false,
    JSON.stringify(stillReady));
  const refusalShot = await shot("pb544-1-peace-refusal");

  await page.keyboard.press("Escape").catch(() => {});

  // ---------------------------------------------------------------- arm 2: the counter, at bot pace
  let early = null;
  for (let i = 0; i < 4 && !early; i += 1) {
    await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction(() => (window.__chq.room() || {}).clock === "running", null, { timeout: 6000, polling: 100 })
      .then(() => true).catch(() => false);
    const now = await room();
    if (now && now.clock === "running") early = now;
    await sleep(300);
  }
  mark("arm 2: the 1986 clock runs (a held room never spends its peace window)", Boolean(early),
    "clock " + (early && early.clock));
  const unitsEarly = Number(early && early.peace && early.peace.units);
  await sleep(8000);
  const later = await room();
  const unitsLater = Number(later && later.peace && later.peace.units);
  mark("arm 2: the running counter spends the window", unitsLater < unitsEarly - 200,
    "units " + unitsEarly + " -> " + unitsLater + " in 8 s at " + RATE + "/s");

  // The refused press, while the window still holds: the War panel keeps the button disabled.
  await page.click('.navbtn[data-dialog="war"]').catch(() => {});
  await sleep(400);
  const beginPanel = await page.evaluate(() => {
    const box = document.getElementById("dialog");
    const button = box ? [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities") : null;
    return {
      present: Boolean(button), disabled: button ? button.disabled : null,
      text: box ? box.textContent.replace(/\s+/g, " ").slice(0, 300) : "",
    };
  });
  mark("arm 2: Begin Hostilities is refused while the counter holds", beginPanel.present && beginPanel.disabled === true,
    "disabled " + beginPanel.disabled + " :: " + beginPanel.text.slice(0, 160));
  await page.keyboard.press("Escape").catch(() => {});

  const startedAt = Date.now();
  const samples = [];
  let zeroAt = null;
  const deadline = startedAt + (WINDOW_S + 70) * 1000;
  while (Date.now() < deadline) {
    const now = await room();
    const p = now && now.peace;
    if (p && (!samples.length || samples[samples.length - 1].label !== p.label)) samples.push({ label: p.label, units: p.units, t: Date.now() });
    if (p && Number(p.units) <= 0) { zeroAt = Date.now(); break; }
    await sleep(1000);
  }
  const elapsedS = zeroAt ? (zeroAt - startedAt) / 1000 : null;
  mark("arm 2: the 1986 window reaches zero at the bot's pace", zeroAt !== null && elapsedS >= 115 && elapsedS <= WINDOW_S + 65,
    zeroAt ? elapsedS.toFixed(1) + " s wall from the 8 s sample (about " + (elapsedS + 8).toFixed(1)
      + " s from the deal; PB-507 measured " + WINDOW_S.toFixed(1) + " s), " + samples.length + " distinct labels"
      : "never reached zero in " + (WINDOW_S + 70).toFixed(0) + " s");

  // Hold the clock BEFORE the press. The window spends only while running, but attrition is a
  // WARTIME round cost: a round that slips between Begin Hostilities and the hold shaves the
  // standby infantry (0.5 on polar), and the drop would then cost trunc(99.5/5) = 19, not 20. Holding
  // first freezes round 0, so the arithmetic in arm 3 is the card's own.
  for (let i = 0; i < 4; i += 1) {
    const now = await room();
    if (now && now.clock !== "running") break;
    await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction(() => (window.__chq.room() || {}).clock !== "running", null, { timeout: 6000, polling: 100 }).catch(() => {});
    await sleep(200);
  }
  const heldAtZero = await room();
  mark("arm 2: the clock is held at zero, so the war opens on a frozen round", Boolean(heldAtZero) && heldAtZero.clock !== "running",
    "clock " + (heldAtZero && heldAtZero.clock) + ", round " + (heldAtZero && heldAtZero.round));
  if (!heldAtZero || heldAtZero.clock === "running") throw new Error("the clock would not hold at zero; a war round could shave the standby infantry");

  await page.click('.navbtn[data-dialog="war"]').catch(() => {});
  const enabled = await page.waitForFunction(() => {
    const box = document.getElementById("dialog");
    const button = box ? [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities") : null;
    return Boolean(button && button.disabled === false);
  }, null, { timeout: 12000, polling: 100 }).then(() => true).catch(() => false);
  mark("arm 2: Begin Hostilities is enabled at zero", enabled, "enabled " + enabled);
  if (!enabled) throw new Error("Begin Hostilities never enabled after the window reached zero");
  await page.evaluate(() => {
    const box = document.getElementById("dialog");
    const button = [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities");
    if (button) button.click();
  });
  await page.waitForFunction(() => !((window.__chq.room() || {}).peace || {}).active, null, { timeout: 20000, polling: 100 }).catch(() => {});
  const war = await room();
  mark("arm 2: one Begin Hostilities press leaves the peace for this seat",
    Boolean(war && war.peace) && war.peace.active !== true, JSON.stringify(war && war.peace));
  await page.keyboard.press("Escape").catch(() => {});
  await sleep(300);

  // ---------------------------------------------------------------- arm 3: the drop at war
  const boughtWarAir = await buyAt("aircraft", infB, 4);
  if (boughtWarAir.error) throw new Error("the war aircraft: " + boughtWarAir.error);
  const planeB = boughtWarAir.piece;
  mark("arm 3: a fresh aircraft is bought at war within two spaces of the standby infantry",
    paces2(planeB, infB) <= 4, planeB.id + " @ " + boughtWarAir.cell.x + "," + boughtWarAir.cell.y
    + ", dist^2 " + paces2(planeB, infB));

  // The drop cell is read from the LIVE board at war time, not pinned at peace: the gate mutant below
  // lands the peace infantry, and a war arm that graded a cell now holding a piece would cascade.
  const warRoom = await room();
  const occupiedNow = new Set(((warRoom && warRoom.pieces) || []).map((p) => p.x + "," + p.y));
  const siteNow = new Set(((warRoom && warRoom.sites) || []).map((s) => s.x + "," + s.y));
  let warCell = null;
  for (let r = 4; r <= REACH && !warCell; r += 1) {
    for (let dy = -r; dy <= r && !warCell; dy += 1) {
      for (let dx = -r; dx <= r && !warCell; dx += 1) {
        const x = ((Number(home.x) + dx) % BOARD_W + BOARD_W) % BOARD_W;
        const y = Number(home.y) + dy;
        if (y < 1 || y > 134) continue;
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (occupiedNow.has(x + "," + y) || siteNow.has(x + "," + y)) continue;
        if (awayOn({ x, y }, planeB) < 4) continue;
        if (paces2({ x, y }, planeB) > REACH * REACH) continue;
        if (terrainNameAt(x, y) === null) continue;
        if (terrainNameAt(x, y) === "ocean" || terrainNameAt(x, y) === "lake") continue;
        warCell = { x, y };
      }
    }
  }
  mark("arm 3: an empty land cell stands inside 1986's " + REACH + "-cell circle after the war opens", Boolean(warCell),
    warCell ? warCell.x + "," + warCell.y + " " + terrainNameAt(warCell.x, warCell.y) : "none found");
  if (!warCell) throw new Error("no land cell inside the 1986 circle for the war drop");

  const warSelected = await selectPiece(planeB, planeB.id);
  await page.click('.navbtn[data-dialog="air"]').catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll("#dialogBody .airtable .buyrow").length > 0, null, { timeout: 8000, polling: 100 }).catch(() => {});
  const armedWar = await page.evaluate((id) => {
    const rows = [...document.querySelectorAll("#dialogBody .airtable .buyrow")].filter((r) => !r.classList.contains("head"));
    const row = rows.find((r) => { const c = r.children[0]; return Boolean(c) && String(c.dataset.piece || (c.textContent || "").trim()) === String(id); });
    if (!row) return { clicked: false, missing: true };
    const button = [...row.querySelectorAll("button")].find((b) => String(b.textContent || "").trim().split(" · ")[0] === "Paradrop");
    if (!button) return { clicked: false, noDrop: true };
    if (button.disabled) return { clicked: false, disabled: true };
    button.click();
    return { clicked: true, label: (button.textContent || "").trim() };
  }, planeB.id);
  await sleep(400);
  mark("arm 3: the Air door offers Paradrop at war", warSelected && Boolean(armedWar.clicked), JSON.stringify(armedWar));

  const warFrames = (await sentFrames()).length;
  await clickCell(infB);
  await sleep(250);
  const warLoad = await page.evaluate(() => window.__chq.state().armedLoad);
  mark("arm 3: clicking the standby infantry arms it as the load", String(warLoad) === String(infB.id),
    "armedLoad " + JSON.stringify(warLoad));

  const preDrop = await room();
  const planeBefore = (preDrop.pieces || []).find((p) => p.id === planeB.id) || null;
  const infBefore = (preDrop.pieces || []).find((p) => p.id === infB.id) || null;
  await clickCell(warCell);
  const warSent = (await sentFrames()).slice(warFrames).filter((line2) => /"op"\s*:\s*"mission"/.test(String(line2)));
  let warFrame = null;
  try { warFrame = warSent.length === 1 ? JSON.parse(warSent[0]) : null; } catch (err) { warFrame = null; }
  mark("arm 3: exactly one drop frame goes on the wire at war", warSent.length === 1 && Boolean(warFrame)
    && String(warFrame.mode) === "drop" && String(warFrame.to && warFrame.to.load) === String(infB.id),
    "frames " + warSent.length + ": " + warSent.join(" | ").slice(0, 240));

  // AC3: ONE waitForFunction over all three effects - position, strength, readiness - before any of
  // them is graded. Waiting on the position alone left the other two reads racing the push.
  const expected = 100 - Math.trunc(Number((100 * LOSS).toFixed(6)));
  await page.waitForFunction(({ inf, plane, cell, want, cost }) => {
    const roomNow = window.__chq.room();
    const foot = (roomNow.pieces || []).find((x) => x.id === inf);
    const air = ((roomNow.seat && roomNow.seat.air) || []).find((x) => x.id === plane);
    return Boolean(foot) && Number(foot.x) === cell.x && Number(foot.y) === cell.y &&
      Number(foot.strength) === want && Boolean(air) && air.ready === false && Number(air.roundsLeft) === cost;
  }, { inf: infB.id, plane: planeB.id, cell: warCell, want: expected, cost: DROP_ROUNDS }, { timeout: 15000, polling: 150 }).catch(() => {});

  const after = await room();
  const infEnd = (after.pieces || []).find((p) => p.id === infB.id) || null;
  const planeEnd = (after.pieces || []).find((p) => p.id === planeB.id) || null;
  const airEnd = ((after.seat && after.seat.air) || []).find((p) => p.id === planeB.id) || null;
  mark("arm 3: the infantry lands on the drop cell", Boolean(infEnd) && Number(infEnd.x) === warCell.x && Number(infEnd.y) === warCell.y,
    infEnd ? infEnd.x + "," + infEnd.y + " wanted " + warCell.x + "," + warCell.y : "gone");
  mark("arm 3: the drop costs S - trunc(S/5) (PB-542: decompiled.c:8655, not p.50's 25%)",
    Boolean(infEnd) && Number(infEnd.strength) === expected,
    infEnd ? "before " + (infBefore && infBefore.strength) + ", strength " + infEnd.strength + " (100 - trunc(100 x " + LOSS + ") = " + expected + ")" : "gone");
  mark("arm 3: the aircraft stays home (p.25 rule 2)",
    Boolean(planeEnd && planeBefore) && Number(planeEnd.x) === Number(planeBefore.x) && Number(planeEnd.y) === Number(planeBefore.y),
    planeEnd ? planeEnd.x + "," + planeEnd.y + " from " + (planeBefore ? planeBefore.x + "," + planeBefore.y : "?") : "gone");
  mark("arm 3: the aircraft goes unready for a mission's flight (air.strikeRounds)",
    Boolean(airEnd) && airEnd.ready === false && Number(airEnd.roundsLeft) === DROP_ROUNDS,
    airEnd ? "ready " + airEnd.ready + ", roundsLeft " + airEnd.roundsLeft + " (config " + DROP_ROUNDS + ")" : "not in the briefing");
  const warShot = await shot("pb544-3-war-drop");

  mark("no page error", pageErrors.length === 0, pageErrors.join(" | "));
  evidence.push({ step: "evidence", ok: true, detail: [refusalShot, warShot].join(" + ") });
  await context.close();
} catch (err) {
  thrown = err;
  console.log("FAIL the leg threw: " + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close();
  if (server) server.kill("SIGKILL");
  writeFileSync(path.join(OUT, "pb544-warleg.json"), JSON.stringify({ base: BASE, expect: EXPECT, units: UNITS, windowS: WINDOW_S, expected: EXPECTED, thrown: thrown ? String(thrown && thrown.message ? thrown.message : thrown) : null, evidence }, null, 2));
  console.log("");
  console.log("pb544 war leg: " + (evidence.filter((row) => row.step !== "evidence").length - failed) + " passed / " + failed + " failed; evidence " + OUT);
  console.log("arm base=" + BASE + " checks=" + evidence.filter((row) => row.step !== "evidence").length + "/" + EXPECTED
    + " rcClass=" + (thrown ? "threw" : (failed ? "red" : "clean")));
  process.exit(reportLegVerdict("pb544", legVerdict({ results: evidence.filter((row) => row.step !== "evidence"), pageErrors, thrown, failed, expected: EXPECTED })));
}
