// PB-296b page leg: Air > Paradrop picks the infantry, then a land cell, and the drop costs the
// infantry its loss while the plane stays home and goes unready.
//
//   node tests/e2e/pb296b-paradrop.mjs                # starts its own server
//   node tests/e2e/pb296b-paradrop.mjs --url=<base>   # a running server (the 296a tree: red)
//   node tests/e2e/pb296b-paradrop.mjs --out=<dir>
//
// PB-543 (PM 12752): this leg was red 18/3 at 62a2c01 and 364862b, and the cause was NOT a settle
// race - it was the 1986 era. 1986 opens inside the mandatory cold war (PB-507: 7646 units, about
// 130 s of wall time, and no round runs at peace), and PB-491's own gate refuses EVERY air mission
// while the cold war stands ("Only during war"), before the aircraft, the oil or the target is
// read. The leg ordered a drop at round 0 of a 1986 match, so the server refused it and the three
// result checks graded a board that had never been asked to change. The frame on the wire was
// correct, which is why the failure looked like a read that was one frame early.
//
// The leg now opens 9999: a war-era scenario (peace.mjs COLD_WAR_ERAS is 1986 and 2023 only), with
// an aircraft row and the same drop rules. Waiting out 1986's 130 s counter on LIVE would make this
// leg slower than the whole 71-check suite, and pressing Begin Hostilities early is refused by the
// counter (PB-245b AC2), so there is no honest shortcut through the cold war. The check below still
// grades the war state on the room, so if a future change opens 9999 at peace this leg says so
// instead of grading a refused order as if it were a product failure.
//
// PM 9855 §4 / manual printed p.25 rules 1-3. Server half: web/test/nodes/pb296b_paradrop.mjs.
// This leg pins the DOOR and the board:
//   1. an infantry and an aircraft are bought at one city at war;
//   1b. the room is at war, so an air mission is legal at all (PB-491's gate is not in the way);
//   2. Air > Paradrop is offered with a price in rounds;
//   3. clicking the infantry sends NO order and arms it as the load;
//   4. clicking a land cell puts exactly ONE mission frame on the wire,
//      {mode:"drop", to:{x,y,load:<infantry>}};
//   5. the infantry lands there at 100 - trunc(100 x combat.paradropLoss) (PB-542: the exe's
//      decompiled.c:8655, S - trunc(S/5)), the aircraft does not move, and
//      its AWAY cell reads the strike-priced rounds - graded only after the seat frame carries all
//      three effects (position, strength, readiness), not on the first frame after the click.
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
import { registerLegAccount } from "./testaccount.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const ERA = "9999"; // PB-543: a war era (1986/2023 open in the mandatory cold war, where PB-491 bars air missions)
const OUT = evidenceDir("pb296b-page", argOf("out"));
// PB-388: the leg's own check count as a constant. A throw after check 2 of N is red under the
// contract, which needs the exact count, not a floor of one. Measured on a good server at
// 75d3968 (two runs, both passes); PB-543 adds the war-state check (1b), so the count is 22.
const EXPECTED = 22;
mkdirSync(OUT, { recursive: true });

const CONFIG = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
const AIR = CONFIG.air || {};
const COMBAT = CONFIG.combat || {};
const DROP_ROUNDS = Number(AIR.strikeRounds);
const LOSS = Number(COMBAT.paradropLoss && COMBAT.paradropLoss.value !== undefined
  ? COMBAT.paradropLoss.value
  : COMBAT.paradropLoss);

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

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb296b-"));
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

  // ---------------------------------------------------------------- sign in and open a match
  // PB-550: registration goes through the ONE helper (PB-424), not the inline form. On --url the
  // helper presents OPENCHQ_TEST_TOKEN and the server writes users.is_test = 1; the inline form that
  // stood here minted ordinary ranked accounts 2590 and 2591 on the live board. On loopback the
  // helper fills the same form, so this leg's own throwaway server is unchanged.
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  const name = "e2e-pb296b-" + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await registerLegAccount(page, { username: name, password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 25000, polling: 100 });
  let cur = await room();
  mark("Play a bot opens a " + ERA + " match", Boolean(cur && cur.seat), "round " + (cur && cur.round));
  // PB-543 (1b): the drop is an AIR MISSION, and PB-491 refuses every one of those while the cold
  // war stands (exe :8305-8308 -> catalogue 0xba; :8399 -> 0x009 "Only during war"). A peace-era room
  // would make the three result checks below grade a refused order, which is exactly the 18/3 this
  // leg shipped. Grade the state the leg needs instead of assuming it. The seat frame carries no
  // `peace` object at all once the war is on (view.mjs ships it only while the peace stands), so
  // "at war" is the ABSENCE of an active peace, not a literal `false`.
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
  // PB-543: the loader gate (PB-540) refuses a drop when the infantry is three or more spaces from
  // the aircraft, and the exe's own metric is squared euclidean with x-wrap. This leg therefore buys
  // the aircraft INSIDE two spaces of the infantry (dist^2 <= 4, under the strict 9 compare), not
  // merely "at the same city": on a 9999 capital the start units crowd the whole ring, and two units
  // bought at one city can still sit four apart - a drop they would refuse for a reason that has
  // nothing to do with this card. The city itself is picked by how much room its two-cell ring has,
  // because a dense capital can leave no free cell for a second unit at all (measured: Paris left
  // zero, and the old pick-the-first-city code then threw "never appeared on the board").
  const paces2 = (a, b) => {
    const dx = Math.abs(Number(a.x) - Number(b.x));
    const wx = Math.min(dx, Math.abs(BOARD_W - dx));
    const dy = Math.abs(Number(a.y) - Number(b.y));
    return wx * wx + dy * dy;
  };
  const roomAt = (city) => ((cur && cur.pieces) || []).filter((p) => p.side === "blue" && awayOn(p, city) <= 2).length;
  const home = strips.slice().sort((a, b) => roomAt(a) - roomAt(b))[0] || null;
  mark("the board has a friendly city to buy at", Boolean(home),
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
      if (!still) return { error: "the " + kind + " purchase was refused: " + (await noteText()) };
    }
    return { error: "the " + kind + " never appeared on the board: " + scored.length + " free legal cells within "
      + Math.sqrt(reachSq) + " of " + anchor.x + "," + anchor.y + " (" + (cells || []).length + " legal in all)" };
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

  // ---------------------------------------------------------------- the drop cell: land, empty, no site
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
        // Two clear cells from the aircraft: at this zoom a marker is drawn across the cell edge, and
        // a click there would hit the plane instead of the cell.
        if (awayOn({ x, y }, boughtAir.piece) < 4) continue;
        // PB-543: the destination must sit inside the era's restricted circle (10 cells in 9999, the
        // same number PB-540 wired per era). The ring search reaches chebyshev 9, whose corners are
        // up to 12.7 euclidean, so a corner cell could be refused by the radius instead of exercising
        // the rules this leg grades. dist^2 <= 81 keeps the cell inside nine spaces, provably inside
        // a ten-cell circle.
        if (paces2({ x, y }, boughtAir.piece) > 81) continue;
        const ground = terrainNameAt(x, y);
        if (ground === null) continue;
        // PB-543: the drop lands on DRY ground by the SERVER's sea class, not by a name list of our
        // own. paradrop() calls overWater(), which is `terrain id <= 2` (move.mjs WATER_MAX_ID:
        // ocean, docks, shallows), so a shallows cell is refused. The first cut of this leg excluded
        // only "ocean" and "lake" and picked 83,129 shallows on LIVE - the room was at war, the frame
        // was right, and the drop died on "lands on land only": a map-seed flake that graded as a
        // product failure. Mirror the product's class exactly.
        if (ground === "ocean" || ground === "docks" || ground === "shallows") continue;
        dropCell = { x, y };
      }
    }
  }
  mark("an empty land cell stands inside the drop's reach for this leg", Boolean(dropCell),
    dropCell ? dropCell.x + "," + dropCell.y + " " + terrainNameAt(dropCell.x, dropCell.y) : "none found");

  // ---------------------------------------------------------------- Air > Paradrop
  const airSelected = await selectPiece(boughtAir.piece, planeId);
  mark("the aircraft is selected for the Air door", airSelected,
    "selected " + JSON.stringify(await page.evaluate(() => window.__chq.state().selected)));
  await page.click('.navbtn[data-dialog="air"]').catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll("#dialogBody .airtable .buyrow").length > 0, null, { timeout: 8000, polling: 100 }).catch(() => {});
  const armedDrop = await page.evaluate((id) => {
    const rows = [...document.querySelectorAll("#dialogBody .airtable .buyrow")].filter((r) => !r.classList.contains("head"));
    const row = rows.find((r) => { const c = r.children[0]; return Boolean(c) && String(c.dataset.piece || (c.textContent || "").trim()) === String(id); });
    if (!row) return { clicked: false, missing: true };
    // PB-338: a mission pill now prints "<name> · <rounds>", so the door is found by its NAME and
    // the arm below is stronger for it - the pill must carry the drop's own away figure.
    const button = [...row.querySelectorAll("button")].find((b) => String(b.textContent || "").trim().split(" · ")[0] === "Paradrop");
    if (!button) return { clicked: false, noDrop: true, labels: [...row.querySelectorAll("button")].map((b) => b.textContent.trim()) };
    if (button.disabled) return { clicked: false, disabled: true };
    const title = button.title || "";
    const label = (button.textContent || "").trim();
    button.click();
    return { clicked: true, title, label };
  }, planeId);
  await sleep(400);
  mark("the Air door offers Paradrop for a ready plane", Boolean(armedDrop.clicked), JSON.stringify(armedDrop));
  mark("the Paradrop pill prints the drop's away rounds beside its name (PB-338)",
    /^Paradrop · \d+$/.test(String(armedDrop.label || "")), JSON.stringify(armedDrop.label));
  mark("the Paradrop door names the rules before the player aims",
    /enemy city|land cell/i.test(String(armedDrop.title || "")), JSON.stringify(String(armedDrop.title || "").slice(0, 200)));

  const framesBefore = (await sentFrames()).length;
  await clickCell(boughtInf.cell);
  const afterLoader = (await sentFrames()).slice(framesBefore)
    .filter((line) => /"(op)"\s*:\s*"(mission|order|transfer)"/.test(String(line)));
  await sleep(250);
  const armedLoad = await page.evaluate(() => window.__chq.state().armedLoad);
  mark("clicking the infantry sends NO order (it is the load)", afterLoader.length === 0,
    "orders " + afterLoader.length + ": " + afterLoader.join(" | ").slice(0, 200));
  mark("the page holds the infantry as the armed load", String(armedLoad) === String(infId), "armedLoad " + JSON.stringify(armedLoad));
  const pickedShot = await shot("pb296b-1-loader-picked");

  const planeBefore = (await room()).pieces.find((p) => p.id === planeId);
  await clickCell(dropCell);
  const afterDest = (await sentFrames()).slice(framesBefore)
    .filter((line) => /"op"\s*:\s*"mission"/.test(String(line)));
  let frame = null;
  try { frame = afterDest.length === 1 ? JSON.parse(afterDest[0]) : null; } catch (err) { frame = null; }
  mark("exactly one mission frame goes on the wire for the drop", afterDest.length === 1,
    "frames " + afterDest.length + ": " + afterDest.join(" | ").slice(0, 240));
  mark("that frame is mode=drop carrying to.load = the infantry id",
    Boolean(frame) && String(frame.mode) === "drop" && String(frame.to && frame.to.load) === String(infId),
    frame ? "mode " + frame.mode + " to " + JSON.stringify(frame.to) : "no frame");

  // PB-543: wait for the seat frame to carry ALL THREE effects before grading any of them. The port
  // applies a drop at the order (lobby missionOp -> sendMission -> paradrop, PB-316), inside the
  // round it was ordered in, so there is no round to advance here: "resolved" means the frame the
  // page reads back carries the landed position, the strength cost and the aircraft's new
  // readiness. Waiting on the position alone left the other two reads racing the push, which is the
  // shape the old 18/3 hid behind a refusal that never moved anything.
  // PB-542: the exe's step is S - trunc(S/5), so a full bar lands on 80 exactly and a whole 20 is
  // what the event carries. Grading a rounded float here would hide the very drift the card closed.
  const expected = 100 - Math.trunc(Number((100 * LOSS).toFixed(6)));
  await page.waitForFunction(({ inf, plane, cell, want }) => {
    const room = window.__chq.room();
    const foot = (room.pieces || []).find((x) => x.id === inf);
    const air = ((room.seat && room.seat.air) || []).find((x) => x.id === plane);
    return Boolean(foot) && Number(foot.x) === cell.x && Number(foot.y) === cell.y &&
      Number(foot.strength) === want && Boolean(air) && air.ready === false;
  }, { inf: infId, plane: planeId, cell: dropCell, want: expected }, { timeout: 12000, polling: 150 }).catch(() => {});
  cur = await room();
  const infEnd = (cur.pieces || []).find((p) => p.id === infId) || null;
  const planeEnd = (cur.pieces || []).find((p) => p.id === planeId) || null;
  mark("the infantry lands on the drop cell", Boolean(infEnd) && infEnd.x === dropCell.x && infEnd.y === dropCell.y,
    infEnd ? infEnd.x + "," + infEnd.y : "gone");
  mark("the drop costs S - trunc(S/5) (PB-542: decompiled.c:8655, not p.50's 25%)",
    Boolean(infEnd) && Number(infEnd.strength) === expected,
    infEnd ? "strength " + infEnd.strength + " (100 - trunc(100 x " + LOSS + ") = " + expected + ")" : "gone");
  mark("the aircraft stays home (p.25 rule 2)",
    Boolean(planeEnd) && planeEnd.x === planeBefore.x && planeEnd.y === planeBefore.y,
    planeEnd ? planeEnd.x + "," + planeEnd.y : "gone");
  const line = ((cur.seat && cur.seat.air) || []).find((p) => p.id === planeId) || null;
  mark("the aircraft goes unready for a mission's flight",
    Boolean(line) && line.ready === false && Number(line.roundsLeft) === DROP_ROUNDS,
    line ? "ready " + line.ready + ", roundsLeft " + line.roundsLeft + " (config air.strikeRounds " + DROP_ROUNDS + ")" : "not in the briefing");
  const landedShot = await shot("pb296b-2-dropped");
  mark("evidence: armed loader + dropped screenshots", true, [pickedShot, landedShot].join(" + "));

  mark("no page error", pageErrors.length === 0, pageErrors.join(" | "));
  await context.close();
} catch (err) {
  // PB-388: record the throw. Before this, a throw before the first check fell into `finally` with an
  // empty evidence array, printed "0 passed / 0 failed" and exited 0 - a green row over a leg that
  // graded nothing.
  thrown = err;
  console.log("FAIL the leg threw: " + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close();
  if (server) server.kill("SIGKILL");
  writeFileSync(path.join(OUT, "pb296b-page.json"), JSON.stringify({ base: BASE, expected: EXPECTED, thrown: thrown ? String(thrown && thrown.message ? thrown.message : thrown) : null, evidence }, null, 2));
  console.log("");
  console.log("pb296b page leg: " + (evidence.length - failed) + " passed / " + failed + " failed; evidence " + OUT);
  console.log("arm base=" + BASE + " checks=" + evidence.length + "/" + EXPECTED
    + " rcClass=" + (thrown ? "threw" : (failed ? "red" : "clean")));
  process.exit(reportLegVerdict("pb296b", legVerdict({ results: evidence, pageErrors, thrown, failed, expected: EXPECTED })));
}
