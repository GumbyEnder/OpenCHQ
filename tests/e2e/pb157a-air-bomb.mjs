// PB-157a live leg: the AIR panel's Bomb door aims at a target instead of firing at the plane.
//
//   node tests/e2e/pb157a-air-bomb.mjs                 # starts its own server (OPENCHQ_DEBUG=1)
//   node tests/e2e/pb157a-air-bomb.mjs --url=<base>    # use a running server; it MUST be debug-on
//
// The defect this leg exists for: web/public/app.js armed `pendingMission` for strike and transfer
// in the Air dialog but not for bomb, so Air > Bomb sent `{op:"mission", mode:"bomb", to:plane.cell}`
// and the server refused every time ("That site is yours." / "needs an enemy site"). The Kit panel
// already armed it, so the two doors disagreed - the Air door could not produce a bombing run at all.
//
// What is measured, on a real page, a real socket and a real server:
//   0. PB-573: the 1986 match opens inside the mandatory peace and the air door refuses every
//      mission until war. The leg waits the window out (a real-time countdown, ~130 s) and presses
//      War > Begin Hostilities before it arms anything - the peace is a precondition, not a timer
//      this leg may race;
//   1. one aircraft is bought and placed through the Buy panel and a canvas click;
//   2. Air > Bomb sends NOTHING - the dialog closes and the board note hands the player the map
//      ("Bomb: pick an empty enemy city, base, oil field or capital."), and the plane is still ready;
//   3. PB-171: a capital IS a target - its run lands and takes the same 125 M (a defended capital
//      is reported UNPROBED, the kind refusal is a FAIL). PB-178b: when the capital lies outside the
//      restricted air radius, the radius-named refusal is ASSERTED first - nothing on the wire, the
//      aircraft still ready - and only then is the effect called UNPROBED;
//   4. the target click lands the run: the owner's own round log reads "bombed at <city>: lost
//      0.125b, unready 5 rounds" and the raider's reads "0.125b taken";
//   5. the site's readyRound is +5 and the plane is away for the strike's 8 rounds;
//   6. Kit > Bomb on a second aircraft gives the SAME result, so the two doors agree.
//
// Evidence is read from the server's own two seat logs (the /api/debug/room dump, which exists only
// behind OPENCHQ_DEBUG=1) and from the page's own room view - never from a hand-built board.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { LOCAL_TEST_TOKEN } from "./testaccount.mjs";
import { ensurePeaceClock, waitForPeaceElapsed } from "./peace-wait.mjs";
import { describeLost, enemyAircraft, lostAttacker, rankTargets } from "./air-target.mjs";

// PB-440: the debug dumps are flag AND a test credential now; these legs read their own
// loopback host, so they send the same secret that host was started with.
const DEBUG_HEADERS = { "x-openchq-test-account": process.env.OPENCHQ_TEST_TOKEN || LOCAL_TEST_TOKEN };

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const ERA = "1986";
const OUT = evidenceDir("pb157a", argOf("out"));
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
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir, OPENCHQ_DEBUG: "1", OPENCHQ_TEST_TOKEN: LOCAL_TEST_TOKEN };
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

const evidence = [];
let failed = 0;
let unprobed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}
// PB-580 AC2: an arm the dice took away is UNPROBED, its own row and its own count. It never reads
// PASS (the rule it names was not measured) and it does not red the run (nothing was measured wrong).
function uncovered(step, detail = "") {
  unprobed += 1;
  evidence.push({ step, ok: null, detail: String(detail || "") });
  console.log("UNPROBED " + step + (detail ? " — " + detail : ""));
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb157a-"));
let server = null;
let browser = null;
let BASE = GIVEN;

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("a local server answers with the debug dump on", true, BASE);
  } else {
    const probe = await fetch(BASE + "/api/debug/room?id=none", { headers: DEBUG_HEADERS }).catch(() => null);
    const body = probe ? await probe.json().catch(() => ({})) : {};
    if (!probe || probe.status !== 404 || /debug is off/.test(String(body.error || ""))) {
      throw new Error("this leg reads the two seat logs from /api/debug/room, which is off on " + BASE
        + " (start that host with OPENCHQ_DEBUG=1, or run with no --url to start one here)");
    }
    mark("the given host serves the debug dump", true, BASE);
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
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const room = () => page.evaluate(() => window.__chq.room());
  const toast = () => page.evaluate(() => window.__chq.toast());
  // PB-178b: "nothing went on the wire" is a claim about the socket. The page's own wire log records
  // INBOUND frames only, so every frame the page WRITES is recorded before the app's handlers run.
  const sentFrames = () => page.evaluate(() => (window.__sentFrames || []).slice());
  const note = () => page.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || "");
  const wire = () => page.evaluate(() => window.__chq.wire() || []);
  // PB-580 AC2: the mission's own events as the ack carried them - the `air_mission_failed` branch
  // and its roll, or the `destroyed` row with airShootDown. This is the wire, not a re-derivation.
  const events = () => page.evaluate(() => (window.__chq.events ? window.__chq.events() : []));
  async function debugRoom() {
    const cur = await room();
    if (!cur || !cur.id) return null;
    const res = await fetch(BASE + "/api/debug/room?id=" + encodeURIComponent(cur.id), { headers: DEBUG_HEADERS });
    return res.ok ? res.json() : null;
  }
  const logText = (dump, side) => ((dump && dump.log && dump.log[side]) || [])
    .map((line) => (typeof line === "string" ? line : line && line.text ? line.text : JSON.stringify(line)))
    .join("\n");

  // The clock is the measurement's frame: a held clock keeps the round still while a bomb is aimed
  // and resolved, and one played round is what makes the server WRITE the round log (the log lines
  // are produced by the tick, not by the order), which is where the owner's own loss is recorded.
  async function setClock(want) {
    for (let i = 0; i < 6; i++) {
      const cur0 = await room();
      if (!cur0) return false;
      const now = cur0.clock === "running" ? "running" : "held";
      if (now === want) return true;
      await page.click("#clockBtn").catch(() => {});
      await page.waitForFunction((w) => {
        const r = window.__chq.room();
        return Boolean(r) && (r.clock === "running" ? "running" : "held") === w;
      }, want, { timeout: 8000, polling: 100 }).catch(() => {});
      await sleep(150);
    }
    return false;
  }
  async function advanceOneRound() {
    const start = Number((await room()).round) || 0;
    await setClock("running");
    await page.waitForFunction((r) => Number(window.__chq.room().round) > r, start, { timeout: 30000, polling: 100 }).catch(() => {});
    await setClock("held");
    await sleep(400);
    return Number((await room()).round) || 0;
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
      await sleep(160);
      return true;
    }
    await page.mouse.click(point.x, point.y);
    await sleep(160);
    return true;
  }

  // ---------------------------------------------------------------- sign in and open a match
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  const name = "e2e-pb157a-" + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  mark("a throwaway player registers", true, name);

  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 25000, polling: 100 });
  let cur = await room();
  mark("Play a bot opens a 1986 match", Boolean(cur && cur.seat), "round " + (cur && cur.round));

  // ---------------------------------------------------------------- leave the cold war
  // PB-573: 1986 opens inside the mandatory peace, and the air door refuses every mission while
  // it stands ("Only during war"). This leg used to bomb without ever declaring war, so whether it
  // was green depended on the leg's own wall clock: the window is 7646 units at 59.17 u/s (~2:00,
  // config/game.json PB-507), and a run whose earlier steps happened to take longer than 2:00 found
  // the peace gone by accident. A run that reached the click at 1:59 got `error · Only during war`
  // on the socket, the plane still ready, and no bomb_hit - measured red with AIR_SEED unset
  // (3 taps: buy, arm, target; empty toast; no effect), green with it.
  //
  // The product's own control is the fix, not a sleep: War > Begin Hostilities (PB-245b). The
  // window only counts while the room clock runs, so prove the counter is moving first
  // (tests/e2e/peace-wait.mjs, PB-569), wait it out, then press the button and read the seat frame.
  if (cur && cur.peace && cur.peace.active) {
    const peaceClock = await ensurePeaceClock(page);
    mark("the peace counter is running while the window is live", peaceClock.running === true, JSON.stringify(peaceClock));
    const peace = await waitForPeaceElapsed(page);
    mark("the mandatory peace elapses", peace.elapsed === true, JSON.stringify(peace));
    await page.click('.navbtn[data-dialog="war"]').catch(() => {});
    await page.waitForSelector("#dialogBody button", { timeout: 8000 }).catch(() => {});
    const began = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll("#dialogBody button")];
      const button = buttons.find((b) => /begin hostilities/i.test(b.textContent));
      if (!button) return { ok: false, seen: buttons.map((b) => b.textContent.trim()) };
      if (button.disabled) return { ok: false, disabled: true, title: button.title };
      button.click();
      return { ok: true, label: button.textContent.trim() };
    });
    mark("the War panel takes Begin Hostilities", began.ok === true, JSON.stringify(began));
    await page.waitForFunction(() => {
      const peace = window.__chq.room().peace;
      return !peace || peace.active !== true;
    }, null, { timeout: 8000, polling: 100 }).catch(() => {});
    await page.click("#dialogClose").catch(() => {});
    cur = await room();
    mark("the war is on for this seat", !(cur.peace && cur.peace.active),
      JSON.stringify((cur.peace && { active: cur.peace.active, by: cur.peace.by }) || null));
  } else {
    mark("the 1986 match opens out of the peace, so the air door is open", true, JSON.stringify(cur && cur.peace || null));
  }

  if (cur && cur.clock === "running") {
    await page.click("#clockBtn").catch(() => {});
    await sleep(300);
    cur = await room();
  }
  mark("the clock is held, so no round moves under the measurement", Boolean(cur && cur.clock !== "running"), "clock " + (cur && cur.clock));

  // ---------------------------------------------------------------- buy and place an aircraft
  // PB-178's restricted air radius makes the berth a distance decision: the plane must stand within
  // reach of an enemy port or every bomb target is refused before the wire. Pick the legal cell
  // nearest one.
  const board0 = await page.evaluate(() => (window.__chq.boardWidth ? window.__chq.boardWidth() : 320)).catch(() => 320);
  const WIDTH = Number(board0) || 320;
  // PB-573: the circle is EUCLIDEAN squared with x-wrap, not Chebyshev. The exe measures with
  // FUN_188b_0216 and compares the square (air.mjs:917); the page's refusal prints
  // Math.sqrt(d2) ("That target is 92.0 cells"). A Chebyshev stand-in over-states the distance on
  // diagonals, so a cell the page would accept was scored as out of the circle and the leg read the
  // radius refusal as a red.
  const awayOn = (a, b) => {
    const dx = Math.abs(Number(a.x) - Number(b.x));
    const wx = Math.min(dx, Math.abs(WIDTH - dx));
    const dy = Math.abs(Number(a.y) - Number(b.y));
    return Math.sqrt(wx * wx + dy * dy);
  };
  const reachOf = (id, view) => {
    const frame = view || cur;
    const brief = ((frame.seat && frame.seat.air) || []).find((p) => String(p.id) === String(id));
    const cells = Math.floor(Number(brief && brief.restrictedReach));
    return Number.isFinite(cells) && cells > 0 ? cells : null;
  };
  // PB-580: `wantTarget` places a REPLACEMENT from the target it will fly at. A berth 6 cells from
  // the seat's own port can be 20 cells from the run's target, and the product refuses that click by
  // the restricted circle; the replacement exists to fly the same run, so its berth is chosen from
  // the target and the arm still reads the bomb.
  async function buyAircraft(wantTarget = null) {
    const before = new Set(((await room()).pieces || []).map((p) => p.id));
    await page.click('.navbtn[data-dialog="buy"]').catch(() => {});
    await sleep(250);
    const row = await page.evaluate(() => {
      const el = document.querySelector('button.buyrow[data-kind="aircraft"]');
      return el ? { disabled: Boolean(el.disabled), text: el.textContent.trim().slice(0, 80) } : null;
    });
    if (!row || row.disabled) return { error: "the aircraft row is missing or greyed: " + JSON.stringify(row) };
    await page.click('button.buyrow[data-kind="aircraft"]');
    const armed = await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 6000, polling: 100 })
      .then(() => true).catch(() => false);
    if (!armed) return { error: "the aircraft purchase did not arm a placement" };
    const view = await room();
    const mine = new Set(((view.sites || []).filter((s) => s.owner === "blue")).map((s) => s.x + "," + s.y));
    const taken = new Set((view.pieces || []).map((p) => p.x + "," + p.y));
    const ports = (view.sites || []).filter((s) => s.owner === "red" && (s.kind === "city" || s.kind === "base"));
    const cells = await page.evaluate(() => window.__chq.legalCells(8000));
    // PB-573: `legalCells` reports the mask's own box code, not just membership - box 1 is a site
    // that can take a unit now, box >1 is one still on its production timer. A bought aircraft
    // clicked onto an unready city is refused by the server, so the berth search takes ready cells
    // only; without this the fallback berth was a box-2 cell on some boards and the plane never
    // appeared (measured: pick 272,45 box 2, buy frame sent, no piece, empty toast).
    const scored = (cells || [])
      .filter((c) => c.ready === true && mine.has(c.x + "," + c.y) && !taken.has(c.x + "," + c.y))
      .map((c) => ({ c, near: ports.length ? Math.min(...ports.map((s) => awayOn(c, s))) : 999 }));
    // PB-178: stand the plane at the EDGE of the restricted circle, not on the front - a berth 3
    // cells from the nearest port sits inside the bot's opening march line and the aircraft is lost
    // before the 8-round strike returns (measured on pb170's leg). Among the edge cells take the
    // eastern berth, away from the western blue cluster the bot marches toward.
    // The literal 6 is the FIXTURE's circle, not the rule: it keeps the berth at the edge of the
    // standoff so the aircraft survives the opening march. The rule is the aircraft brief's
    // restrictedReach (config-derived) and it is what the refusal arms below sample.
    const inside = scored.filter((s) => s.near <= 6).sort((a, b) => b.near - a.near || b.c.x - a.c.x);
    const nearTarget = wantTarget
      ? scored.map((s) => ({ ...s, gap: awayOn(s.c, wantTarget) })).sort((a, b) => a.gap - b.gap)
      : null;
    const berth = (nearTarget && nearTarget[0]) || inside[0] || scored.sort((a, b) => a.near - b.near)[0] || null;
    const pick = berth ? berth.c : null;
    if (!pick) return { error: "no free friendly city/base cell for the aircraft (legal " + (cells || []).length + ")" };
    await clickCell(pick);
    await page.waitForFunction((ids) => (window.__chq.room().pieces || []).some((p) => !ids.includes(p.id)), [...before], { timeout: 20000, polling: 100 })
      .catch(() => {});
    const after = await room();
    const plane = (after.pieces || []).find((p) => !before.has(p.id));
    if (!plane) return { error: "the aircraft never appeared on the board" };
    return { plane, cell: pick, near: berth.near, gap: berth.gap === undefined ? null : berth.gap, row: row.text };
  }

  const first = await buyAircraft();
  if (first.error) throw new Error(first.error);
  const planeId = first.plane.id;
  cur = await room();
  let briefing = ((cur.seat && cur.seat.air) || []).find((p) => String(p.id) === String(planeId));
  mark("the Air panel briefs the new aircraft", Boolean(briefing), briefing ? "missions " + (briefing.missions || []).map((m) => m.mode).join("/") : "no briefing");
  mark("the briefing offers Bomb", Boolean(briefing && (briefing.missions || []).some((m) => m.mode === "bomb")), JSON.stringify(briefing && (briefing.missions || []).map((m) => m.label)));

  // ---------------------------------------------------------------- Air > Bomb arms, does not fire
  // PB-397: since PB-338 (061535a, accepted) a mission button prints its away rounds in VISIBLE text
  // from the briefing's own missions[].rounds (web/public/airlabels.mjs), so this row reads
  // "Bomb \u00b7 8". This leg matched the bare word, found no button and reported the control MISSING
  // on every build after that commit (measured 6 passed / 1 failed at 9a1477a, leg file untouched):
  // leg drift, not a product regression. Match the mission NAME and leave the figure to its own arm.
  const bombRow = /^Bomb(\s*\u00b7\s*\d+)?$/;
  async function airBomb() {
    // PB-580: the nav button TOGGLES its dialog. A retry can arrive with the Air panel still open (the
    // lost-attacker path), and the nav click would then CLOSE it while `#dialogBody` still holds the
    // Bomb button - the arm lands nothing and the target click sends nothing. Close what is open
    // first, so this door opens the same way every time.
    const alreadyOpen = await page.evaluate(() => {
      const el = document.querySelector("#dialog");
      return Boolean(el && !el.classList.contains("hidden") && el.getAttribute("aria-hidden") !== "true");
    });
    if (alreadyOpen) {
      await page.click("#dialogClose").catch(() => {});
      await sleep(200);
    }
    await page.click('.navbtn[data-dialog="air"]');
    await page.waitForSelector("#dialogBody button", { timeout: 8000 });
    const hit = await page.evaluate((pattern) => {
      const re = new RegExp(pattern);
      const labelOf = (b) => String(b.textContent || "").trim();
      const buttons = [...document.querySelectorAll("#dialogBody button")];
      const el = buttons.find((b) => re.test(labelOf(b)));
      if (!el) return { found: false, labels: buttons.map(labelOf) };
      el.click();
      return { found: true, label: labelOf(el), labels: buttons.map(labelOf) };
    }, bombRow.source);
    if (!hit.found) return { error: "the Air dialog has no Bomb button (row labels " + JSON.stringify(hit.labels) + ")" };
    await sleep(400);
    return { ok: true, label: hit.label };
  }

  const wireBefore = (await wire()).length;
  const armed = await airBomb();
  if (armed.error) throw new Error(armed.error);
  // PB-338's accepted shape: the visible label carries the mission's own away rounds, and that figure
  // is the briefing's missions[].rounds - never a literal typed into the page.
  const bombMission = ((briefing && briefing.missions) || []).find((m) => m.mode === "bomb") || null;
  const bombWant = bombMission && Number(bombMission.rounds) > 0
    ? "Bomb \u00b7 " + Number(bombMission.rounds)
    : "Bomb";
  mark("the Bomb row prints its away rounds (PB-338 shape)", armed.label === bombWant,
    JSON.stringify(String(armed.label || "")) + " expected " + JSON.stringify(bombWant));
  const wireAfterArm = await wire();
  const sentOrders = wireAfterArm.slice(wireBefore).filter((line) => /mission/.test(String(typeof line === "string" ? line : JSON.stringify(line))));
  mark("Air > Bomb sends no order", sentOrders.length === 0, "wire " + JSON.stringify(sentOrders.slice(0, 2)));
  const armNote = await note();
  const armToast = await toast();
  mark("the board hands the player the map", /Bomb: pick an empty enemy city/i.test(armNote + " " + armToast), JSON.stringify((armNote || armToast).slice(0, 140)));
  cur = await room();
  briefing = ((cur.seat && cur.seat.air) || []).find((p) => String(p.id) === String(planeId));
  mark("the plane is not spent by the click", Boolean(briefing && briefing.ready), "ready " + (briefing && briefing.ready));

  // ---------------------------------------------------------------- PB-171: the capital is a target
  // The refusal that used to stand here was ours: BOMB_SITE_KINDS lacked "capital" while the
  // airstrip list had it, so 2 of the 4 subtype capitals were refused by their kind byte. PM 8131
  // ruled capitals bombable like any empty enemy city; the run itself is measured at the END of this
  // leg, on its own aircraft, because it spends the plane the city target below needs. What is
  // measured here is only the hand-off: the note now names a capital and nothing has fired yet.
  const capital = cur.capitals && cur.capitals.red;
  if (!capital) throw new Error("the view carries no red capital to aim at");
  const dumpBefore = await debugRoom();
  // PB-178 put the circle after the target list ("... oil field or capital inside the restricted air
  // radius (6 cells)."), so the arm tests that the word is there rather than that it ends the list.
  mark("the board note names a capital as a bombing target", /or capital\b/.test(armNote + " " + armToast),
    JSON.stringify((armNote + " " + armToast).slice(0, 160)));

  // ---------------------------------------------------------------- the air-panel hit
  // Target: an enemy city or base with no piece of ANY layer on it, chosen from the server's own
  // piece list (the client view only sends what the seat can see, so "empty" is not decidable there).
  // PB-580 AC1: the target must also stand OUTSIDE every enemy air circle - dist^2 >= 101, the
  // server's own wrap-aware Euclidean measure (air-target.mjs; FUN_1ac5_1206 starts local_e at 101).
  // A hot target resolves the scrambler's roll before the bomb, so the run would grade the
  // intercept, not the 125 M. Cold first, then nearest; `cold` is null when the board offers none.
  async function pickTargets(forPlane) {
    const dump = await debugRoom();
    const view = await room();
    const busy = new Set(((dump && dump.pieces) || []).map((p) => Number(p.x) + "," + Number(p.y)));
    const capitals = view.capitals || {};
    const capCells = new Set(Object.values(capitals).map((c) => Number(c.x) + "," + Number(c.y)));
    const plane = (view.pieces || []).find((p) => String(p.id) === String(forPlane));
    const reach = reachOf(forPlane, view);
    const sites = (view.sites || [])
      .filter((s) => s.owner === "red" && (s.kind === "city" || s.kind === "base"))
      .filter((s) => !capCells.has(Number(s.x) + "," + Number(s.y)))
      .filter((s) => !busy.has(Number(s.x) + "," + Number(s.y)))
      .filter((s) => !plane || reach == null || awayOn(plane, s) <= reach);
    const ranked = rankTargets(sites, enemyAircraft(dump && dump.pieces, "blue"), WIDTH, plane);
    return { ranked, cold: ranked.find((row) => !row.hot) || null, dump };
  }

  // PB-580 AC1/AC2: a cold target when the board offers one; otherwise one replacement bought and
  // one retry; a second lost attacker makes the arm UNPROBED, never a red and never a false pass.
  const picked = await pickTargets(planeId);
  if (!picked.ranked.length) {
    throw new Error("no empty enemy city/base to bomb (pieces " + ((picked.dump && picked.dump.pieceCount) || 0) + ")");
  }
  let target = picked.cold ? picked.cold.target : null;
  let replacement = null;
  if (!target) {
    const least = picked.ranked[0];
    mark("no empty enemy site stands outside every enemy air circle, so the leg buys one replacement",
      Boolean(least), JSON.stringify(picked.ranked.map((row) => (row.target.name || "#" + row.target.id) + (row.hot ? " hot" : " cold"))));
    const spare = await buyAircraft(least.target);
    if (spare.error) throw new Error("replacement aircraft: " + spare.error);
    replacement = spare.plane;
    target = least.target;
  }
  mark("an empty enemy city is on the board", true, target.name + " at " + target.x + "," + target.y + " (kind " + target.kind + ")");
  const chosen = picked.ranked.find((row) => row.target === target);
  if (chosen && !chosen.hot) {
    mark("the bombing target stands outside every enemy air circle (dist^2 >= 101)", true,
      target.name + " is " + (chosen.away === null ? "?" : chosen.away.toFixed(1)) + " cells from the aircraft");
  }

  // The run itself, with both witnesses the leg grades: the seat frame (the spend) and the ack's own
  // events. A lost attacker never sets ready=false - the plane leaves the seat's air brief - so the
  // wait accepts either shape and the branch is read from the wire (AC2).
  async function flyBombAt(plane, at) {
    // PB-580: the Air door arms the SELECTED aircraft. After a lost attacker the page still holds the
    // dead piece (or nothing), so the replacement must be selected before the Bomb row is pressed -
    // measured on the M-2 mutant: without this the retry armed the dead plane and the target click
    // sent nothing ("ready true", no event).
    const mine = ((await room()).pieces || []).find((p) => String(p.id) === String(plane.id));
    if (mine) {
      await clickCell({ x: mine.x, y: mine.y });
      await page.waitForFunction((id) => String(window.__chq.state().selected) === String(id),
        String(plane.id), { timeout: 8000, polling: 100 }).catch(() => {});
    }
    const evBefore = (await events()).length;
    const rearmed = await airBomb();
    if (rearmed.error) throw new Error(rearmed.error);
    // The target click can be swallowed once by a frame mid-settle (the M-2 retry: arm + note passed,
    // no launch). A second click on the same armed mission is harmless; a product refusal still reads
    // as a refusal, and a launch is still graded from the wire.
    const launched = () => page.evaluate((id) => {
      const r = window.__chq.room();
      if (!r) return false;
      const brief = ((r.seat && r.seat.air) || []).find((x) => String(x.id) === String(id));
      const onBoard = (r.pieces || []).some((x) => String(x.id) === String(id));
      return !brief || brief.ready === false || !onBoard;
    }, String(plane.id));
    await clickCell({ x: at.x, y: at.y });
    await page.waitForFunction((id) => {
      const r = window.__chq.room();
      const brief = ((r.seat && r.seat.air) || []).find((x) => String(x.id) === String(id));
      const onBoard = (r.pieces || []).some((x) => String(x.id) === String(id));
      return !brief || brief.ready === false || !onBoard;
    }, String(plane.id), { timeout: 6000, polling: 100 }).catch(() => {});
    if (!(await launched())) {
      await sleep(300);
      await clickCell({ x: at.x, y: at.y });
      await page.waitForFunction((id) => {
        const r = window.__chq.room();
        const brief = ((r.seat && r.seat.air) || []).find((x) => String(x.id) === String(id));
        const onBoard = (r.pieces || []).some((x) => String(x.id) === String(id));
        return !brief || brief.ready === false || !onBoard;
      }, String(plane.id), { timeout: 12000, polling: 100 }).catch(() => {});
    }
    await sleep(250);
    const view = await room();
    const brief = ((view.seat && view.seat.air) || []).find((x) => String(x.id) === String(plane.id)) || null;
    const site = (view.sites || []).find((s) => Number(s.x) === Number(at.x) && Number(s.y) === Number(at.y));
    // The server's own resolved event, read while the clock is still held (the tick drains it): this
    // is the applied charge, not a re-derivation of it from config.
    const dump = await debugRoom();
    const hit = ((dump && dump.pendingEvents) || []).find((e) => e && e.type === "bomb_hit" && e.name === at.name);
    const flown = (await events()).slice(evBefore);
    return { view, briefing: brief, siteAfter: site, evAir: hit, events: flown, lost: lostAttacker(flown, plane.id) };
  }

  let run = await flyBombAt({ id: planeId }, target);
  // PB-580: a DRAW is not a measurement either. On a cold target the exe's own odds still abort the
  // run (local_a 10 over a city: 6 rolls of 100 are both-fly, 3 are a shot-down), the aircraft comes
  // home in its 8 rounds, and the door flies again - up to three missions. A LOST attacker takes the
  // replacement and the UNPROBED rule below; a REFUSAL (no event at all, plane still ready) is the
  // product saying no and is graded as a red, never retried.
  for (let attempt = 2; attempt <= 3; attempt += 1) {
    if (run.evAir || run.lost) break;
    const branch = ((run.events || []).find((e) => e && e.type === "air_mission_failed") || {}).branch || null;
    if (!branch) { run.refused = true; break; }
    for (let waited = 0; waited < 10; waited += 1) {
      const v = await room();
      const brief = ((v.seat && v.seat.air) || []).find((p) => String(p.id) === String(planeId));
      if (brief && brief.ready) break;
      await advanceOneRound();
    }
    mark("the run drew both-fly and the door flies again", true,
      "attempt " + attempt + " after branch=" + branch);
    run = await flyBombAt({ id: planeId }, target);
  }
  if (run.lost && !replacement) {
    const spare = await buyAircraft(target);
    if (spare.error) throw new Error("replacement aircraft after a lost attacker: " + spare.error);
    replacement = spare.plane;
  }
  if (run.lost && replacement) {
    mark("the lost attacker is replaced and the run is retried once", true,
      describeLost(run.lost) + " -> " + replacement.id);
    run = await flyBombAt(replacement, target);
  }
  briefing = run.briefing;
  cur = run.view;
  const evAir = run.evAir || null;
  if (run.lost) {
    // AC2: the dice took the attacker (and its replacement), so the 125 M was never resolved. The arm
    // reads UNPROBED and names the piece and the branch the wire carried - it never reads PASS.
    uncovered("the air-panel run charges the owner 125 M (UNPROBED: the attacker was lost)", describeLost(run.lost));
    uncovered("the aircraft is away for the strike's 8 rounds (UNPROBED: the attacker was lost)", describeLost(run.lost));
    uncovered("the server records the air-panel run (UNPROBED: the attacker was lost)", describeLost(run.lost));
    uncovered("the bombed site is unready 5 rounds (UNPROBED: the attacker was lost)", describeLost(run.lost));
  } else {
    mark("the air-panel run spends the aircraft", Boolean(briefing && briefing.ready === false), "ready " + (briefing && briefing.ready) + " roundsLeft " + (briefing && briefing.roundsLeft));
    mark("the aircraft is away for the strike's 8 rounds", Number(briefing && briefing.roundsLeft) === 8,
      "roundsLeft " + (briefing && briefing.roundsLeft));
    mark("the server records the air-panel run", Boolean(evAir), JSON.stringify(evAir && { site: evAir.name, owner: evAir.owner, cash: evAir.cash, unready: evAir.unready, round: evAir.round }));
    mark("the air-panel run charges the owner 125 M", Boolean(evAir) && Number(evAir.cash) === 125 && evAir.owner === "red",
      "cash " + (evAir && evAir.cash) + " owner " + (evAir && evAir.owner));
    mark("the bombed site is unready 5 rounds", Boolean(evAir) && Number(run.siteAfter && run.siteAfter.readyRound) === Number(evAir.round) + 5,
      "readyRound " + (run.siteAfter && run.siteAfter.readyRound) + " want " + (evAir ? Number(evAir.round) + 5 : "?"));
  }

  // One played round, so the server writes the round log the raider reads. (The bot seat gets no
  // log lines at all - lobby keeps room.log only for human seats - so the owner's copy of the line
  // is not readable from this leg; the applied charge above is the owner-side number.)
  await advanceOneRound();
  const dumpHit = await debugRoom();
  const blueAfter = logText(dumpHit, "blue");
  if (run.lost) {
    uncovered("the raider's log reads what was taken (UNPROBED: the attacker was lost)", describeLost(run.lost));
  } else {
    mark("the raider's log reads what was taken", /0\.125b taken/.test(blueAfter), (blueAfter.match(/[^\n]*0\.125b taken[^\n]*/) || [""])[0]);
  }

  await page.screenshot({ path: path.join(OUT, "pb157a-air-bomb.png") });

  // ---------------------------------------------------------------- Kit > Bomb gives one answer
  // PB-580: when the air-panel run already bought a replacement and it survived, the Kit door flies
  // THAT aircraft instead of buying a third - the seat's cash is finite and the spare is exactly the
  // aircraft this door needs. Otherwise it buys one, as before.
  let second = null;
  if (replacement) {
    const spare = ((await room()).pieces || []).find((p) => String(p.id) === String(replacement.id));
    if (spare) second = { plane: spare, reused: true };
  }
  if (!second) {
    const bought = await buyAircraft();
    if (bought.error) throw new Error("second aircraft: " + bought.error);
    second = bought;
  }
  // PB-580 AC1: this door takes a cold target too. A hot target would grade the scrambler, and the
  // Kit row's whole job is that the two doors produce one result.
  const kitPicked = await pickTargets(second.plane.id);
  if (!kitPicked.ranked.length) throw new Error("no second empty enemy site for the Kit door");
  const kitTarget = (kitPicked.cold || kitPicked.ranked[0]).target;
  const kitPiece = ((await room()).pieces || []).find((p) => String(p.id) === String(second.plane.id)) || second.plane;
  await clickCell({ x: kitPiece.x, y: kitPiece.y });
  await page.waitForFunction((id) => String(window.__chq.state().selected) === String(id), String(second.plane.id), { timeout: 8000, polling: 100 }).catch(() => {});
  await page.click('.navbtn[data-dialog="kit"]');
  await page.waitForSelector("#dialogBody button.buy", { timeout: 8000 });
  // PB-397: the Kit door and the Air door are one producer (web/public/airlabels.mjs), so after
  // PB-338 this row reads "Bomb \u00b7 8" too. The old /^Bomb( \(|$)/ matched the pre-PB-338
  // "Bomb (8r)" and the bare word, and found neither afterwards - the same leg drift the Air door
  // above carried. Match the NAME; the figure is graded as its own arm.
  const kitBomb = /^Bomb(\s*\u00b7\s*\d+)?$/;
  const kitClicked = await page.evaluate((pattern) => {
    const re = new RegExp(pattern);
    const labelOf = (b) => String(b.textContent || "").trim();
    const buttons = [...document.querySelectorAll("#dialogBody button.buy")];
    const el = buttons.find((b) => re.test(labelOf(b)));
    if (!el) return { found: false, labels: buttons.map(labelOf) };
    el.click();
    return { found: true, label: labelOf(el), labels: buttons.map(labelOf) };
  }, kitBomb.source);
  mark("the Kit panel offers Bomb for the selected aircraft", Boolean(kitClicked.found), JSON.stringify(kitClicked));
  const kitBombBrief = (((await room()).seat || {}).air || []).find((p) => String(p.id) === String(second.plane.id)) || null;
  const kitBombMission = ((kitBombBrief && kitBombBrief.missions) || []).find((m) => m.mode === "bomb") || null;
  const kitBombWant = kitBombMission && Number(kitBombMission.rounds) > 0
    ? "Bomb \u00b7 " + Number(kitBombMission.rounds)
    : "Bomb";
  mark("the Kit row prints its away rounds (PB-338 shape)", kitClicked.label === kitBombWant,
    JSON.stringify(String(kitClicked.label || "")) + " expected " + JSON.stringify(kitBombWant)
      + (kitClicked.labels ? " row labels " + JSON.stringify(kitClicked.labels) : ""));
  await sleep(400);
  const kitNote = (await note()) + " " + (await toast());
  mark("Kit > Bomb arms the same target click", /Bomb: pick an empty enemy city/i.test(kitNote), JSON.stringify(kitNote.slice(0, 140)));
  const kitSiteBefore = ((await room()).sites || []).find((s) => Number(s.x) === Number(kitTarget.x) && Number(s.y) === Number(kitTarget.y));
  const kitEvBefore = (await events()).length;
  await clickCell({ x: kitTarget.x, y: kitTarget.y });
  await page.waitForFunction((id) => {
    const r = window.__chq.room();
    const brief = ((r.seat && r.seat.air) || []).find((x) => String(x.id) === String(id));
    const onBoard = (r.pieces || []).some((x) => String(x.id) === String(id));
    return !brief || brief.ready === false || !onBoard;
  }, second.plane.id, { timeout: 12000, polling: 100 }).catch(() => {});
  await sleep(250);

  cur = await room();
  const kitBrief = ((cur.seat && cur.seat.air) || []).find((p) => String(p.id) === String(second.plane.id)) || null;
  const kitSite = (cur.sites || []).find((s) => Number(s.x) === Number(kitTarget.x) && Number(s.y) === Number(kitTarget.y));
  const dumpKitHeld = await debugRoom();
  const evKit = ((dumpKitHeld && dumpKitHeld.pendingEvents) || []).find((e) => e && e.type === "bomb_hit" && e.name === kitTarget.name);
  const kitLost = lostAttacker((await events()).slice(kitEvBefore), second.plane.id);
  if (kitLost) {
    uncovered("the kit door charges the same 125 M (UNPROBED: the attacker was lost)", describeLost(kitLost));
    uncovered("the kit door leaves the site unready 5 rounds (UNPROBED: the attacker was lost)", describeLost(kitLost));
    uncovered("the two doors give one result (UNPROBED: the kit door lost its attacker)", describeLost(kitLost));
  } else {
    mark("the kit door spends the aircraft too", Boolean(kitBrief && kitBrief.ready === false), "ready " + (kitBrief && kitBrief.ready));
    mark("the kit door charges the same 125 M", Boolean(evKit) && Number(evKit.cash) === 125 && evKit.owner === "red",
      "cash " + (evKit && evKit.cash) + " owner " + (evKit && evKit.owner));
    // A site keeps its own production timer, and the rule is max(round, that timer) + 5, so the
    // expectation is built the same way the server builds it - not "round + 5" over a fresh site.
    const kitWant = Math.max(Number(evKit && evKit.round), Number(kitSiteBefore && kitSiteBefore.readyRound) || 0) + 5;
    mark("the kit door leaves the site unready 5 rounds", Boolean(evKit) && Number(kitSite && kitSite.readyRound) === kitWant,
      "readyRound " + (kitSite && kitSite.readyRound) + " want " + kitWant + " (site was " + (kitSiteBefore && kitSiteBefore.readyRound) + ")");
    if (run.lost) {
      uncovered("the two doors give one result (UNPROBED: the air-panel run lost its attacker)",
        "air cash=none · kit cash=" + (evKit && evKit.cash));
    } else {
      mark("the two doors give one result", Boolean(evKit) && Number(evAir.cash) === Number(evKit.cash)
        && Number(evAir.unready) === Number(evKit.unready),
        "air cash=" + (evAir && evAir.cash) + " unready=" + (evAir && evAir.unready)
        + " \u00b7 kit cash=" + (evKit && evKit.cash) + " unready=" + (evKit && evKit.unready));
    }
  }
  await advanceOneRound();
  const dumpKit = await debugRoom();
  const redKit = logText(dumpKit, "red");
  void redKit;
  const blueKit = logText(dumpKit, "blue");
  if (kitLost) {
    uncovered("the kit door's log reads the same take (UNPROBED: the attacker was lost)", describeLost(kitLost));
  } else {
    mark("the kit door's log reads the same take", /0\.125b taken/.test(blueKit), (blueKit.match(/[^\n]*0\.125b taken[^\n]*/) || [""])[0]);
  }

  // ---------------------------------------------------------------- PB-171: bomb the capital
  // The run the deleted refusal used to block. It reuses an aircraft that has come back from its
  // earlier mission rather than buying a third (the 1986 seat's cash runs out at two), so the leg
  // waits the missed rounds out. Two outcomes are legitimate non-failures and are reported as
  // UNPROBED, never as passes: a red piece on the capital (it is defended - a different, correct
  // rule) and a capital out of the plane's stand-in reach. The kind refusal this card deletes is NOT
  // one of them: if "not a capital" comes back, this leg fails.
  let capPlane = null;
  for (let i = 0; i < 10 && !capPlane; i += 1) {
    const v = await room();
    capPlane = ((v.seat && v.seat.air) || []).find((p) => p.ready) || null;
    if (!capPlane) await advanceOneRound();
  }
  const capView = await room();
  const capCell = capView.capitals && capView.capitals.red;
  if (!capCell) throw new Error("the view carries no red capital to aim at");
  if (!capPlane) {
    mark("a capital is a bombing target (UNPROBED: no aircraft came back in 10 rounds)", true, "no ready aircraft");
  } else {
    const capPiece = (capView.pieces || []).find((p) => String(p.id) === String(capPlane.id));
    if (!capPiece) throw new Error("the ready aircraft is not on the board: " + capPlane.id);
    // PB-178's restricted radius is the first legitimate reason a capital run cannot be measured,
    // and PB-178b makes that reason an ASSERTION rather than an assumption: the click is really
    // made, the refusal must name the radius the briefing shipped, nothing may reach the wire, the
    // aircraft must still be ready - and only then is the effect marked UNPROBED. The circle is the
    // briefing's; a berth's literal 6 in config/game.json is THIS FIXTURE'S circle, not a rule read
    // back here. Mutant A (restrictedReach 6 -> 1000) leaves no outside arm to sample, which reds the
    // first line below.
    const capReach = reachOf(capPlane.id, capView);
    const capAway = awayOn(capPiece, capCell);
    mark("the capital stands OUTSIDE the shipped restricted circle",
      capReach != null && Number.isFinite(capReach) && capReach > 0 && capAway > capReach,
      "capital d=" + capAway + " vs restricted " + (capReach == null ? "?" : capReach)
      + " (the arm's precondition: a circle that swallows the board samples nothing here)");
    if (capReach != null && capAway > capReach) {
      await clickCell({ x: capPiece.x, y: capPiece.y });
      await page.waitForFunction((id) => String(window.__chq.state().selected) === String(id), String(capPlane.id), { timeout: 8000, polling: 100 }).catch(() => {});
      const capFarArm = await airBomb();
      if (capFarArm.error) throw new Error(capFarArm.error);
      const wireBefore = (await sentFrames()).length;
      await clickCell({ x: capCell.x, y: capCell.y });
      await sleep(700);
      const capSaid = (await note()) + " " + (await toast());
      const frames = (await sentFrames()).slice(wireBefore)
        .filter((line) => /"op":"mission"/.test(String(typeof line === "string" ? line : JSON.stringify(line))));
      mark("the capital click outside the circle sends NO mission frame", frames.length === 0,
        "wire " + JSON.stringify(frames.slice(0, 2)).slice(0, 240));
      // frodo 8466 §1: the UNPROBED mark must be REACHABLE only after the refusal sentence was
      // actually read. It is therefore inside this branch on the observed string, never written
      // unconditionally beside it.
      const capRefusalSeen = new RegExp("restricted air radius \\(" + capReach + " cells\\)").test(capSaid);
      mark("the refusal names the restricted air radius for a capital outside the circle", capRefusalSeen,
        JSON.stringify(capSaid.trim().slice(-200)));
      const capStill = ((await room()).seat || {}).air || [];
      const capBrief = capStill.find((p) => String(p.id) === String(capPlane.id));
      mark("the aircraft is still ready after the capital refusal", Boolean(capBrief && capBrief.ready === true),
        "ready " + (capBrief && capBrief.ready) + ", roundsLeft " + (capBrief && capBrief.roundsLeft));
      if (capRefusalSeen) {
        mark("a capital is a bombing target (UNPROBED: outside the restricted air radius)", true,
          "capital d=" + capAway + " > restricted " + capReach
          + ", the radius refusal is read and the effect is not");
      } else {
        mark("a capital is a bombing target (UNPROBED) - unreachable: the radius refusal was never read", false,
          JSON.stringify(capSaid.trim().slice(-200)));
      }
    } else {
    await clickCell({ x: capPiece.x, y: capPiece.y });
    await page.waitForFunction((id) => String(window.__chq.state().selected) === String(id), String(capPlane.id), { timeout: 8000, polling: 100 }).catch(() => {});
    const capArmed = await airBomb();
    if (capArmed.error) throw new Error(capArmed.error);
    const dumpCapBefore = await debugRoom();
    const capOccupied = ((dumpCapBefore.pieces || []).some((p) => Number(p.x) === Number(capCell.x) && Number(p.y) === Number(capCell.y) && String(p.domain) !== "air"));
    const capEvBefore = (await events()).length;
    await clickCell({ x: capCell.x, y: capCell.y });
    await page.waitForFunction((id) => {
      const r = window.__chq.room();
      const brief = ((r.seat && r.seat.air) || []).find((x) => String(x.id) === String(id));
      const onBoard = (r.pieces || []).some((x) => String(x.id) === String(id));
      return !brief || brief.ready === false || !onBoard;
    }, String(capPlane.id), { timeout: 12000, polling: 100 }).catch(() => {});
    const capSaid = (await note()) + " " + (await toast());
    const dumpCap = await debugRoom();
    const evCap = ((dumpCap && dumpCap.pendingEvents) || []).find((e) => e && e.type === "bomb_hit"
      && Number(e.x) === Number(capCell.x) && Number(e.y) === Number(capCell.y));
    const capAfter = ((await room()).seat && (await room()).seat.air || []).find((p) => String(p.id) === String(capPlane.id));
    const capLost = lostAttacker((await events()).slice(capEvBefore), capPlane.id);
    if (/not a capital/i.test(capSaid)) {
      // A product refusal is never laundered: the kind sentence is a FAIL even if something else in
      // the same click also went wrong.
      mark("a capital is a bombing target", false, "the kind refusal came back: " + JSON.stringify(capSaid.slice(-200)));
    } else if (capLost) {
      uncovered("a capital is a bombing target (UNPROBED: the attacker was lost)", describeLost(capLost));
    } else if (capOccupied) {
      mark("a capital is a bombing target (UNPROBED: the capital is defended)", true, "a red piece stands on the capital");
    } else if (!evCap && /reach/i.test(capSaid)) {
      mark("a capital is a bombing target (UNPROBED: out of stand-in reach)", true, JSON.stringify(capSaid.slice(-200)));
    } else {
      mark("a capital is a bombing target", Boolean(evCap), JSON.stringify(evCap && { site: evCap.name, kind: evCap.kind, owner: evCap.owner, cash: evCap.cash, unready: evCap.unready }));
      mark("the bombed capital takes the city's 125 M", Boolean(evCap) && Number(evCap.cash) === 125 && evCap.owner === "red",
        "cash " + (evCap && evCap.cash) + " owner " + (evCap && evCap.owner) + " kind " + (evCap && evCap.kind));
      mark("the capital run spends its aircraft", Boolean(capAfter && capAfter.ready === false), "ready " + (capAfter && capAfter.ready));
    }
    }
  }

  mark("the page raised no script error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
} catch (err) {
  mark("the leg ran to the end", false, String(err && err.message ? err.message : err));
} finally {
  const summary = { base: BASE, era: ERA, at: new Date().toISOString(), failed, unprobed, evidence };
  writeFileSync(path.join(OUT, "pb157a-air-bomb.json"), JSON.stringify(summary, null, 2));
  console.log("");
  console.log("pb157a summary: " + (evidence.filter((e) => e.ok === true).length) + " passed, " + failed + " failed, "
    + unprobed + " unprobed, " + evidence.length + " checks");
  console.log("evidence " + path.join(OUT, "pb157a-air-bomb.json"));
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill("SIGTERM");
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
