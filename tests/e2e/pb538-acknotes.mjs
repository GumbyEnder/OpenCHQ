// PB-538 page leg: two ack notes that the Log does not carry must each reach the bar exactly once.
//
//   node tests/e2e/pb538-acknotes.mjs                # starts its own server
//   node tests/e2e/pb538-acknotes.mjs --url=<base>   # a running server (the live build)
//   node tests/e2e/pb538-acknotes.mjs --out=<dir>
//
// WHY (PM 12707, PB-538): PB-532's acceptance ended at "structural, not clicked" - the hand-check
// saw the paradrop sentence once on a live bar, but no leg clicked a mission and counted the note.
// The ack path (app.js:5361-5367) suppresses a mission event's note when the ack settles the seat's
// OWN mission, because the Log line already says it; three event types are exempt because the Log
// carries NOTHING for them (app.js:241-253, ACK_NOTE_KEEPS):
//   paradrop          the drop writes no Log row at all, so the bar is the only carrier;
//   cap_while_inactive a CAP flown while away stacks its rounds; the Log has no case for it.
// This leg flies both - one drop, then one CAP while the plane is still away from the drop - and
// grades each note on the bar exactly once, twice sampled three seconds apart so a replay or a
// second emitter cannot hide behind the ring's same-round dedupe (msgbar.mjs:pushMessage drops a
// duplicate signature, so a repeat would otherwise leave the count at one).
//
// The notes are imported from the server, not retyped: air.mjs is the producer, and a leg that
// composed its own sentence would grade itself.
//
// PB-543's lesson is kept: 1986/2023 open inside the mandatory cold war, where PB-491 refuses every
// air mission; this leg opens the war era 9999 and grades that state (check 3).
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { terrainNameAt } from "../../web/server/move.mjs";
import { evidenceDir } from "./evidence.mjs";
import { legVerdict, reportLegVerdict } from "./legverdict.mjs";
import { INACTIVE_CAP_NOTE, PARADROP_NOTE } from "../../web/server/air.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const ERA = "9999"; // a war era (1986/2023 open in the mandatory cold war)
const OUT = evidenceDir("pb538-acknotes", argOf("out"));
const EXPECTED = 22;
mkdirSync(OUT, { recursive: true });

const CONFIG = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
const AIR = CONFIG.air || {};
const PATROL_ROUNDS = Number(AIR.patrolRounds);
const DROP_ROUNDS = Number(AIR.strikeRounds);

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
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir };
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

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb538-"));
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
    mark("a given server answers", true, BASE);
  }

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });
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
  const sentFrames = () => page.evaluate(() => (window.__sentFrames || []).slice());
  const noteText = () => page.evaluate(() => {
    const el = document.querySelector("#flashLine") || document.querySelector("#boardNote");
    return el ? String(el.textContent || "") : "";
  });
  // The message bar's own ring (app.js window.__chq.msgbar, PB-458): lines oldest-first, and the
  // count of lines the current message level admits. This leg reads the RING, not the one visible
  // line, so a note that was replaced by a later sentence is still graded as delivered.
  const bar = () => page.evaluate(() => window.__chq.msgbar());
  const countText = (text) => bar().then((state) => (state.lines || []).filter((line) => String(line.text) === text).length);
  const send = (message) => page.evaluate((m) => window.__chq.send(m), message);
  const BOARD_W = await page.evaluate(() => (window.__chq.boardWidth ? window.__chq.boardWidth() : 320)).catch(() => 320);
  async function shot(name) {
    const file = path.join(OUT, name + ".png");
    await page.screenshot({ path: file });
    return file;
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

  // ---------------------------------------------------------------- sign in and open a war match
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  const name = "e2e-pb538-" + Date.now().toString(36).slice(-8);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 25000, polling: 100 });
  let cur = await room();
  mark("Play a bot opens a " + ERA + " match", Boolean(cur && cur.seat), "round " + (cur && cur.round));
  mark("the match opens at war, so an air mission is legal at all (PB-491)",
    Boolean(cur) && !(cur.peace && cur.peace.active === true),
    "peace " + JSON.stringify((cur && cur.peace) || null));
  for (let i = 0; i < 6; i += 1) {
    const c0 = await room();
    if (!c0 || c0.clock !== "running") break;
    await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction(() => (window.__chq.room().clock === "running" ? "running" : "held") === "held", null, { timeout: 8000, polling: 100 }).catch(() => {});
    await sleep(150);
  }
  cur = await room();
  mark("the clock is held, so no round moves under the measurement", Boolean(cur && cur.clock !== "running"), "clock " + (cur && cur.clock));

  const sites = (cur && cur.sites) || [];
  const strips = sites.filter((s) => s.owner === "blue" && ["city", "capital", "base"].includes(String(s.kind)));
  const awayOn = (a, b) => {
    const dx = Math.abs(Number(a.x) - Number(b.x));
    return Math.max(Math.min(dx, Math.abs(BOARD_W - dx)), Math.abs(Number(a.y) - Number(b.y)));
  };
  const paces2 = (a, b) => {
    const dx = Math.abs(Number(a.x) - Number(b.x));
    const wx = Math.min(dx, Math.abs(BOARD_W - dx));
    const dy = Math.abs(Number(a.y) - Number(b.y));
    return wx * wx + dy * dy;
  };
  const roomAt = (city) => ((cur && cur.pieces) || []).filter((p) => p.side === "blue" && awayOn(p, city) <= 2).length;
  const home = strips.slice().sort((a, b) => roomAt(a) - roomAt(b))[0] || null;
  mark("the board has a friendly city to buy at", Boolean(home),
    home ? home.name + " @ " + home.x + "," + home.y + " (" + strips.length + " friendly)" : "none");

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
      if (!still) return { error: "the " + kind + " purchase was refused: " + (await noteText()) };
    }
    return { error: "the " + kind + " never appeared on the board: " + scored.length + " free legal cells" };
  }

  const boughtInf = await buyAt("infantry", home, 4);
  if (boughtInf.error) throw new Error(boughtInf.error);
  const infId = boughtInf.piece.id;
  mark("an infantry is bought at the city", true, infId + " at " + boughtInf.cell.x + "," + boughtInf.cell.y);
  const boughtAir = await buyAt("aircraft", boughtInf.piece, 4);
  if (boughtAir.error) throw new Error(boughtAir.error);
  const planeId = boughtAir.piece.id;
  mark("an aircraft is bought within two spaces of that infantry (PB-540's loader gate)",
    paces2(boughtAir.piece, boughtInf.piece) <= 4,
    planeId + " at " + boughtAir.cell.x + "," + boughtAir.cell.y + ", dist^2 " + paces2(boughtAir.piece, boughtInf.piece));

  // ---------------------------------------------------------------- the drop cell
  const occupied = new Set(((await room()).pieces || []).map((p) => p.x + "," + p.y));
  const siteCells = new Set(sites.map((s) => s.x + "," + s.y));
  let dropCell = null;
  for (let r = 4; r <= 9 && !dropCell; r += 1) {
    for (let dy = -r; dy <= r && !dropCell; dy += 1) {
      for (let dx = -r; dx <= r && !dropCell; dx += 1) {
        const x = ((Number(home.x) + dx) % BOARD_W + BOARD_W) % BOARD_W;
        const y = Number(home.y) + dy;
        if (y < 1 || y > 134) continue;
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (occupied.has(x + "," + y) || siteCells.has(x + "," + y)) continue;
        if (awayOn({ x, y }, boughtAir.piece) < 4) continue;
        if (paces2({ x, y }, boughtAir.piece) > 81) continue;
        if (terrainNameAt(x, y) === null) continue;
        if (terrainNameAt(x, y) === "ocean" || terrainNameAt(x, y) === "lake") continue;
        dropCell = { x, y };
      }
    }
  }
  mark("an empty land cell stands inside the drop's reach", Boolean(dropCell),
    dropCell ? dropCell.x + "," + dropCell.y + " " + terrainNameAt(dropCell.x, dropCell.y) : "none");

  // ---------------------------------------------------------------- mission 1: the paradrop
  const airSelected = await selectPiece(boughtAir.piece, planeId);
  mark("the aircraft is selected for the Air door", airSelected,
    "selected " + JSON.stringify(await page.evaluate(() => window.__chq.state().selected)));
  await page.click('.navbtn[data-dialog="air"]').catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll("#dialogBody .airtable .buyrow").length > 0, null, { timeout: 8000, polling: 100 }).catch(() => {});
  const armedDrop = await page.evaluate((id) => {
    const rows = [...document.querySelectorAll("#dialogBody .airtable .buyrow")].filter((r) => !r.classList.contains("head"));
    const row = rows.find((r) => { const c = r.children[0]; return Boolean(c) && String(c.dataset.piece || (c.textContent || "").trim()) === String(id); });
    if (!row) return { clicked: false, missing: true };
    const button = [...row.querySelectorAll("button")].find((b) => String(b.textContent || "").trim().split(" · ")[0] === "Paradrop");
    if (!button) return { clicked: false, noDrop: true };
    if (button.disabled) return { clicked: false, disabled: true };
    button.click();
    return { clicked: true };
  }, planeId);
  await sleep(400);
  mark("the Air door offers Paradrop for a ready plane", Boolean(armedDrop.clicked), JSON.stringify(armedDrop));

  const framesBefore = (await sentFrames()).length;
  await clickCell(boughtInf.cell);
  const armedLoad = await page.evaluate(() => window.__chq.state().armedLoad);
  mark("the page holds the infantry as the armed load", String(armedLoad) === String(infId), "armedLoad " + JSON.stringify(armedLoad));

  await clickCell(dropCell);
  const dropFrames = (await sentFrames()).slice(framesBefore).filter((line) => /"op"\s*:\s*"mission"/.test(String(line)));
  let dropFrame = null;
  try { dropFrame = dropFrames.length === 1 ? JSON.parse(dropFrames[0]) : null; } catch (err) { dropFrame = null; }
  mark("exactly one mission frame goes on the wire for the drop", dropFrames.length === 1,
    "frames " + dropFrames.length + ": " + dropFrames.join(" | ").slice(0, 240));
  mark("that frame is mode=drop carrying to.load = the infantry id",
    Boolean(dropFrame) && String(dropFrame.mode) === "drop" && String(dropFrame.to && dropFrame.to.load) === String(infId),
    dropFrame ? "mode " + dropFrame.mode + " to " + JSON.stringify(dropFrame.to) : "no frame");

  await page.waitForFunction(({ inf, plane, cell }) => {
    const r = window.__chq.room();
    const foot = (r.pieces || []).find((x) => x.id === inf);
    const air = ((r.seat && r.seat.air) || []).find((x) => x.id === plane);
    return Boolean(foot) && Number(foot.x) === cell.x && Number(foot.y) === cell.y && Boolean(air) && air.ready === false;
  }, { inf: infId, plane: planeId, cell: dropCell }, { timeout: 12000, polling: 150 }).catch(() => {});
  const dropShot = await shot("pb538-1-dropped");

  // The note the Log does not carry: PARADROP_NOTE, once. Counted on the ring, sampled twice three
  // seconds apart. The second sample is the one that matters: a resync or a second emitter that
  // replayed the ack would land after the first read.
  const paraOnce = await countText(PARADROP_NOTE);
  mark("the paradrop note reaches the bar exactly once", paraOnce === 1,
    "ring rows " + paraOnce + " for " + JSON.stringify(PARADROP_NOTE).slice(0, 120));
  await sleep(3000);
  const paraAgain = await countText(PARADROP_NOTE);
  mark("the paradrop note is still once three seconds later", paraAgain === 1, "ring rows " + paraAgain);

  // ---------------------------------------------------------------- mission 2: a CAP while away
  cur = await room();
  const planeLine = ((cur.seat && cur.seat.air) || []).find((p) => p.id === planeId) || null;
  mark("the drop left the aircraft away, so the next CAP is an inactive one",
    Boolean(planeLine) && planeLine.ready === false && Number(planeLine.roundsLeft) === DROP_ROUNDS,
    planeLine ? "ready " + planeLine.ready + ", roundsLeft " + planeLine.roundsLeft : "not in the briefing");

  await page.click('.navbtn[data-dialog="air"]').catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll("#dialogBody .airtable .buyrow").length > 0, null, { timeout: 8000, polling: 100 }).catch(() => {});
  const capLabels = await page.evaluate((id) => {
    const rows = [...document.querySelectorAll("#dialogBody .airtable .buyrow")].filter((r) => !r.classList.contains("head"));
    const row = rows.find((r) => { const c = r.children[0]; return Boolean(c) && String(c.dataset.piece || "") === String(id); });
    return row ? [...row.querySelectorAll("button")].map((b) => ({ label: String(b.textContent || "").trim(), disabled: Boolean(b.disabled) })) : [];
  }, planeId);
  mark("an away aircraft is offered the scramble, not the aimed missions",
    capLabels.some((b) => b.label.split(" · ")[0] === "Scramble (CAP)" && !b.disabled)
      && !capLabels.some((b) => ["Strike", "Bomb", "Paradrop"].includes(b.label.split(" · ")[0])),
    JSON.stringify(capLabels));

  const capBefore = (await sentFrames()).length;
  const capClicked = await page.evaluate((id) => {
    const rows = [...document.querySelectorAll("#dialogBody .airtable .buyrow")].filter((r) => !r.classList.contains("head"));
    const row = rows.find((r) => { const c = r.children[0]; return Boolean(c) && String(c.dataset.piece || "") === String(id); });
    if (!row) return false;
    const button = [...row.querySelectorAll("button")].find((b) => String(b.textContent || "").trim().split(" · ")[0] === "Scramble (CAP)");
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }, planeId);
  await sleep(600);
  const capFrames = (await sentFrames()).slice(capBefore).filter((line) => /"op"\s*:\s*"mission"/.test(String(line)));
  let capFrame = null;
  try { capFrame = capFrames.length === 1 ? JSON.parse(capFrames[0]) : null; } catch (err) { capFrame = null; }
  mark("the scramble sends exactly one mission frame, mode=patrol",
    Boolean(capClicked) && capFrames.length === 1 && Boolean(capFrame) && String(capFrame.mode) === "patrol",
    "frames " + capFrames.length + ": " + capFrames.join(" | ").slice(0, 200));
  await page.waitForFunction(({ plane, want }) => {
    const r = window.__chq.room();
    const air = ((r.seat && r.seat.air) || []).find((x) => x.id === plane);
    return Boolean(air) && Number(air.roundsLeft) === want;
  }, { plane: planeId, want: DROP_ROUNDS + PATROL_ROUNDS }, { timeout: 12000, polling: 150 }).catch(() => {});
  const capShot = await shot("pb538-2-capped");

  const capOnce = await countText(INACTIVE_CAP_NOTE);
  mark("the inactive-CAP note reaches the bar exactly once", capOnce === 1,
    "ring rows " + capOnce + " for " + JSON.stringify(INACTIVE_CAP_NOTE).slice(0, 120));
  await sleep(3000);
  const capAgain = await countText(INACTIVE_CAP_NOTE);
  mark("the inactive-CAP note is still once three seconds later", capAgain === 1, "ring rows " + capAgain);
  mark("no page error", pageErrors.length === 0, pageErrors.join(" | "));
  mark("evidence: dropped + capped screenshots", true, [dropShot, capShot].join(" + "));
  await context.close();
} catch (err) {
  thrown = err;
  console.log("FAIL the leg threw: " + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close();
  if (server) server.kill("SIGKILL");
  writeFileSync(path.join(OUT, "pb538-acknotes.json"), JSON.stringify({ base: BASE, expected: EXPECTED, thrown: thrown ? String(thrown && thrown.message ? thrown.message : thrown) : null, evidence }, null, 2));
  console.log("");
  console.log("pb538 page leg: " + (evidence.length - failed) + " passed / " + failed + " failed; evidence " + OUT);
  console.log("arm base=" + BASE + " checks=" + evidence.length + "/" + EXPECTED
    + " rcClass=" + (thrown ? "threw" : (failed ? "red" : "clean")));
  process.exit(reportLegVerdict("pb538", legVerdict({ results: evidence, pageErrors, thrown, failed, expected: EXPECTED })));
}
