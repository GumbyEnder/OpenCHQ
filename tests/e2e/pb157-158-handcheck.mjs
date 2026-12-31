// PB-157 / PB-158 hand-check: two real pages, one real socket each, one real match.
//
// The node pins (web/test/nodes/pb157_bomb.mjs, pb158_intel_server.mjs) prove the rules against a
// hand-built board. This leg proves the two cards from a player's seat: two throwaway accounts open
// a HUMAN 1986 match (blue invites red), blue buys aircraft and bombs a red city and a red oil
// field, red buys an Intel pass. Every number below is read from window.__chq.room() on the seat
// that can see it - blue's own purse and briefing for the raider's half, red's own purse, sites and
// round log for the victim's half. No debug endpoint, no server module, no stubbed board.
//
// The three facts the card asks for:
//   1. an empty red city: red's purse falls by exactly 125 M, the site is unready for exactly 5
//      rounds from the round the bomb landed in, and red's own round log says so;
//   2. a red oil field (kind facility, type 5): the loss is oil, not cash - red's log says
//      "oil cut next round", blue's says "oil loss queued", and red's next settlement takes
//      exactly 1000 raw units off the reserve (unless the reserve caps first, which is reported);
//   3. an Intel pass: every enemy piece that reaches red's socket while the pass runs sits inside
//      the moving bar's own span, sampled every 25 ms from the page's decoded state. PB-405: the
//      span is graded in two arms - "never ahead of the bar" with no tolerance (exact: the leading
//      edge only moves forward, so a piece at or past it was never covered), and "never behind the
//      trailing edge by more than the transport this run actually had", where the transport is
//      measured from the pass's own armed clock on the page, not assumed from the click.
//
//   node tests/e2e/pb157-158-handcheck.mjs --url=http://127.0.0.1:8094 --out=/mnt/nas/host-ops/openchq/pb157-158/handcheck
//
// RUNNING IT (PB-168 (d)): the browser module is resolved from PLAYWRIGHT_MODULE (an absolute path
// to a playwright `index.mjs`) or the same fallback list run.mjs uses, so a host without
// ./node_modules works:
//   PLAYWRIGHT_MODULE=/home/gumbyender/agents/agent-relay-beezilla/node_modules/playwright/index.mjs \
//     node tests/e2e/pb157-158-handcheck.mjs --url=http://127.0.0.1:8094 --out=<dir>
// PORT ASSUMPTION: --url is required and nothing is defaulted; the historical local target was
// 127.0.0.1:8094 (the port tools/fire.sh's sibling loop serves on), and a live run passes the
// deployed https URL instead. --out defaults to a directory beside the script's own run.
// The numbers below were produced by a real Chromium against a real server; a skipped browser is a
// failed run, not a pass.
//
// Playwright is resolved the same way run.mjs resolves it.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { ensurePeaceClock, ensurePeaceHeld, waitForPeaceElapsed } from "./peace-wait.mjs";
import { describeLost, insideEnemyAirCircle, lostAttacker, squaredAway } from "./air-target.mjs";

import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));

function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}

const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb157-158-handcheck.mjs --url=<base url> [--out=<dir>] [--era=1986]");
  process.exit(2);
}
const ERA = argOf("era", "1986");
const OUT = evidenceDir("pb157", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const rows = [];
let failed = 0;
let unprobed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
  writeFileSync(path.join(OUT, "handcheck.json"), JSON.stringify({ base: BASE, era: ERA, checks: rows }, null, 2));
  return Boolean(ok);
}

// PB-401: an arm whose fixture the shipped product no longer puts on the board is recorded, never
// turned green. `unprobed` is its own row and its own count: it does not red the run (the arm was
// not measured wrong), and it never reads as a pass (the rule it names is NOT covered).
function uncovered(label, detail = "") {
  unprobed += 1;
  rows.push({ ok: null, label, detail });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log("UNPROBED " + label + tail);
  writeFileSync(path.join(OUT, "handcheck.json"), JSON.stringify({ base: BASE, era: ERA, checks: rows }, null, 2));
}

const roomOf = (page) => page.evaluate(() => window.__chq.room());
const stateOf = (page) => page.evaluate(() => window.__chq.state());
const toast = (page) => page.evaluate(() => window.__chq.toast());
const logOf = (page) => page.evaluate(() => window.__chq.log() || []);
// PB-580 AC2: the ack's own events, where a lost attacker names its branch and roll.
const eventsOf = (page) => page.evaluate(() => (window.__chq.events ? window.__chq.events() : []));

async function clickCell(page, cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (!point || point.x < 0 || point.y < 0 || point.x > size.width || point.y > size.height) {
    await page.click("#camFit").catch(() => {});
    await sleep(150);
    return clickCell(page, cell);
  }
  await page.mouse.click(point.x, point.y);
  await sleep(120);
  return point;
}

async function waitFor(fn, label, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await sleep(100);
  }
  console.log("TIMEOUT " + label);
  return false;
}

// The nav buttons toggle their dialog. A hand-check that presses one when it is already open
// closes it, so every open goes through this.
async function openDialog(page, id) {
  const open = await page.evaluate(() => !document.querySelector("#dialog").classList.contains("hidden"));
  if (open) {
    const current = await page.evaluate(() => (document.querySelector("#dialog h2, #dialogTitle") || {}).textContent || "");
    if (!current) { /* fall through: reopen */ }
    await page.keyboard.press("Escape").catch(() => {});
    await page.evaluate(() => {
      const close = document.querySelector("#dialog .close, #dialogClose, #dialog button.ghost");
      if (close) close.click();
    });
    await sleep(200);
  }
  await page.click('#nav button[data-dialog="' + id + '"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
}

async function register(page, name) {
  await page.goto(BASE + "/");
  await page.waitForSelector("#register", { timeout: 20000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", "hc-Passw0rd-" + Math.floor(Math.random() * 1e6));
  const mail = page.locator("#register input[name=email]");
  if (await mail.count()) await mail.fill(name + "@example.com");
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const stamp = Date.now().toString(36);
let evidence = {};

try {
  // ---- two players, one human match --------------------------------------------------
  const ctxBlue = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const ctxRed = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const blue = await ctxBlue.newPage();
  const red = await ctxRed.newPage();
  const blueName = "hcb" + stamp;
  const redName = "hcr" + stamp;

  // Red first, so the invite has somebody to name in the people list.
  await register(red, redName);
  await sleep(600);
  await register(blue, blueName);
  await sleep(1200);
  mark(true, "two throwaway accounts are in the lobby", blueName + " / " + redName);

  await blue.selectOption('#launch select[name="era"]', ERA);
  await blue.selectOption('#launch select[name="side"]', "blue");
  const invited = await blue.evaluate((who) => {
    const rowsList = [...document.querySelectorAll("#people li.person")];
    const row = rowsList.find((li) => (li.querySelector("span") || {}).textContent === who);
    const button = row && row.querySelector("button");
    if (!button) return false;
    button.click();
    return true;
  }, redName);
  mark(invited, "blue found red in the people list and pressed Invite", blueName);
  if (!invited) throw new Error("no invite button for " + redName);

  await red.waitForSelector("#invites .invite button", { timeout: 20000 });
  await red.evaluate(() => {
    const button = [...document.querySelectorAll("#invites .invite button")].find((b) => /accept/i.test(b.textContent));
    (button || document.querySelector("#invites .invite button")).click();
  });

  const inRoom = async (page, side) => {
    await page.waitForFunction(() => Boolean(window.__chq.room() && window.__chq.room().seat), null, { timeout: 25000, polling: 100 }).catch(() => {});
    const room = await roomOf(page);
    return Boolean(room && room.you === side);
  };
  const blueIn = await inRoom(blue, "blue");
  const redIn = await inRoom(red, "red");
  mark(blueIn && redIn, "the invited match opened with blue and red each holding a seat",
    JSON.stringify({ blue: blueIn, red: redIn }));
  if (!blueIn || !redIn) throw new Error("the human match did not open");

  const room0 = await roomOf(blue);
  evidence.round0 = { round: room0.round, blue: room0.seat.cash, red: (await roomOf(red)).seat.cash, clock: room0.clock };

  // A human room starts held; hold it explicitly so no clock runs under the buying.
  if (room0.clock === "running") {
    await blue.click("#clockBtn").catch(() => {});
    await sleep(400);
  }

  // ---- the 1986 cold war (T-035, edab4ae) ------------------------------------------------
  // A 1986 match opens at peace, and while the peace holds NO round runs (T-035: the cold war pays
  // a flat money tick and never advances the round counter). The enemy is also invisible except to
  // an Intel Scan, which is why the intel arm below is graded HERE, at peace, before the war.
  {
    const cold = await roomOf(blue);
    const peace = cold.peace || {};
    mark(peace.active === true && Number(cold.round) === 0,
      "the 1986 room opens in the cold war at round 0", JSON.stringify(peace));
  }

  // ---- check 3: an Intel pass reveals nothing outside the bar ------------------------------
  {
    // Red scans blue. The sampler lives inside the page, so the bar's clock and every frame it
    // decodes share one Date.now(): 25 ms is under a fiftieth of the bar's own dwell over one
    // column-group, and the origin is the click that buys the pass (local round trip, a few ms).
    await red.evaluate(() => {
      window.__hc = { samples: [], passStart: null };
      window.__hc.timer = setInterval(() => {
        const room = window.__chq.room();
        if (!room) return;
        // PB-405: the pass's own armed clock, read with the SAME Date.now() as the frame it grades.
        // `scan()` is null outside a pass (and after PB-394 clears it at the end), so the armed
        // instant is kept in `passStart` while each sample carries the live span when it exists.
        const pass = window.__chq.scan ? window.__chq.scan() : null;
        if (pass && window.__hc.passStart === null) window.__hc.passStart = pass.startedAt;
        window.__hc.samples.push({
          t: Date.now(),
          startedAt: pass ? pass.startedAt : null,
          lead: pass ? pass.lead : null,
          trail: pass ? pass.trail : null,
          cps: pass ? pass.cellsPerSecond : null,
          barCells: pass ? pass.barCells : null,
          enemies: (room.pieces || []).filter((p) => p.side !== room.you).map((p) => ({ id: p.id, x: Number(p.x) })),
          round: room.round,
        });
      }, 25);
    });

    // The 1986 cold war arm, in two parts. The tool gate is the CLOCK, not a round count
    // (lobby.mjs refuses a tool while room.clock !== "running"). At peace the clock can run and no
    // round follows (T-035), which is exactly the state this arm grades; the round-running rule is
    // graded at war by the bombing arm's own clock closure. The old arm awaited a round here, which
    // no 1986 room can produce before the war starts, so it could never pass again.
    {
      const held = await roomOf(red);
      if (held.clock === "running") {
        await red.click("#clockBtn").catch(() => {});
        await sleep(400);
      }
      await openDialog(red, "kit");
      const refused = await red.evaluate(() => {
        const buttons = [...document.querySelectorAll("#dialogBody .shop.tools button")];
        const button = buttons.find((b) => /^intel$/i.test(b.textContent.trim()));
        if (!button) return { ok: false, seen: buttons.map((b) => b.textContent.trim()) };
        const cashBefore = (window.__chq.room() || {}).seat.cash;
        button.click();
        return { ok: true, cashBefore };
      });
      await sleep(700);
      const said = await toast(red);
      mark(refused.ok && /start the clock/i.test(said), "the Intel row is refused while the clock is held", said);
      mark(Number((await roomOf(red)).seat.cash) === Number(refused.cashBefore),
        "the refused pass was not charged", refused.cashBefore + " -> " + (await roomOf(red)).seat.cash);
      await red.evaluate(() => {
        const close = document.querySelector("#dialog .close, #dialogClose");
        if (close) close.click();
      });
      await sleep(200);
    }
    await blue.click("#clockBtn").catch(() => {});
    await sleep(3200);
    mark((await roomOf(blue)).clock === "running" && Number((await roomOf(blue)).round) === 0,
      "the clock runs at peace and no round follows it (T-035)",
      JSON.stringify({ clock: (await roomOf(blue)).clock, round: (await roomOf(blue)).round }));

    // Red buys the pass from the Kit panel, the way a player does.
    await openDialog(red, "kit");
    const used = await red.evaluate(() => {
      const buttons = [...document.querySelectorAll("#dialogBody .shop.tools button")];
      const button = buttons.find((b) => /^intel$/i.test(b.textContent.trim()));
      if (!button) return { ok: false, seen: buttons.map((b) => b.textContent.trim()) };
      if (button.disabled) return { ok: false, disabled: true, title: button.title };
      const cashBefore = (window.__chq.room() || {}).seat.cash;
      const tArm = Date.now();
      button.click();
      return { ok: true, cashBefore, tArm };
    });
    mark(used.ok, "red's Kit panel offers and takes the Intel row", JSON.stringify({ ok: used.ok, seen: used.seen }));
    const tArm = used.tArm;
    await sleep(600);
    mark(Number((await roomOf(red)).seat.cash) === Number(used.cashBefore) - 10000,
      "the pass was charged at the roster price (10b)", used.cashBefore + " -> " + (await roomOf(red)).seat.cash);

    // The pass crosses the board in 15.85 s; sample the whole crossing (three rounds at speed 1).
    await sleep(17500);
    const sampled = await red.evaluate(() => {
      clearInterval(window.__hc.timer);
      return { samples: window.__hc.samples, passStart: window.__hc.passStart };
    });
    // PB-578 AC3: this arm leaves its own hold on the clock. Prove the hold by state (the bare
    // click trusted a possibly stale `clock` and swallowed its error); the release below is then a
    // proved run from a known held board.
    const intelHold = await ensurePeaceHeld(blue);
    console.log("[peace] Intel-arm hold " + JSON.stringify(intelHold));
    mark(intelHold.clock === "held", "the Intel arm's hold is proved by state", JSON.stringify(intelHold));

    const boardW = 320;
    const barCells = 20;
    const specCps = boardW / 15.85;
    // The frame that carries a reveal is built by the lobby's own 250 ms sampler, not on the instant
    // of the click: a unit whose trailing edge has just cleared can ride one broadcast interval
    // longer. So the rule the payload must satisfy is "the bar covered it at some instant in the
    // last broadcast interval", not "at this millisecond".
    const cadenceMs = 250;
    const sampleMs = 25;
    const hopMs = 100;
    const tol = 1;
    // PB-405: this arm used to grade every frame against one wall-clock model (click + 300 ms) and
    // went red on live latency alone - 31/1 then 32/0 on one build and leg, base 71/4 at 00:38. The
    // shape was right and the budget was wrong: the click is not when the server armed the bar
    // (the order crosses the link first), and the frame crosses it again on the way back, so on a
    // live hop the bar is measurably behind the click-derived model and a correct build reds.
    //
    // The grade is split by which side of the bar can be exact:
    //   AHEAD keeps no tolerance. `lead = elapsed * cellsPerSecond` and the pass began no earlier
    //     than the click, so a piece at or past `lead(now)` was NEVER under the bar at any instant
    //     the server could have sampled. Transport cannot make that legal, so this arm cannot flap.
    //   TRAIL is a transport measurement, so it is graded against the transport this run MEASURED:
    //     the pass's own armed clock on the page (`__chq.scan().startedAt`, read with the same
    //     Date.now() as the span) minus the click, plus the sampler cadence, one sample and a hop.
    //     A build that sends outside the bar by more than the transport it actually had still reds.
    const passStart = Number.isFinite(sampled.passStart) ? Number(sampled.passStart) : null;
    const transportMs = passStart === null ? null : Math.max(0, passStart - tArm);
    const budgetMs = (transportMs === null ? 0 : transportMs) + cadenceMs + sampleMs + hopMs;
    // The pass's own geometry when the page reports it; the measured constants only for the
    // pre-ack window. `specCps` and `specBarCells` are what pb158_intel_server pins the config to.
    const specBarCells = barCells;
    const barCellsFor = (s) => (Number.isFinite(s.barCells) && s.barCells > 0 ? Number(s.barCells) : specBarCells);
    // For the AHEAD bound the server's speed is what matters: take the larger of the page's and the
    // pinned constant so a config that outruns the page's spec still cannot hide a forward reveal.
    const cpsFor = (s) => Math.max(specCps, Number.isFinite(s.cps) && s.cps > 0 ? Number(s.cps) : 0);
    const budgetCells = (budgetMs / 1000) * specCps + tol;
    const revealed = new Set();
    const ahead = [];
    const behind = [];
    const lateness = [];
    let before = 0;
    let beforeWithEnemies = 0;
    for (const s of sampled.samples) {
      if (s.t < tArm) {
        before += 1;
        if (s.enemies.length) beforeWithEnemies += 1;
        continue;
      }
      const cps = cpsFor(s);
      const leadNow = Math.max(0, ((s.t - tArm) / 1000) * cps);
      const trailAt = (((s.t - tArm - budgetMs) / 1000) * cps) - barCellsFor(s);
      for (const enemy of s.enemies) {
        revealed.add(enemy.id + "@" + enemy.x);
        const row = { t: s.t - tArm, id: enemy.id, x: enemy.x, trailAt: Number(trailAt.toFixed(2)), lead: Number(leadNow.toFixed(2)), round: s.round };
        if (enemy.x >= leadNow + tol) {
          ahead.push(row);
        } else if (enemy.x < trailAt - tol) {
          const late = (leadNow - barCells - enemy.x) / cps * 1000;
          lateness.push(Number(late.toFixed(0)));
          behind.push({ ...row, lateMs: Number(late.toFixed(0)) });
        }
      }
    }
    mark(beforeWithEnemies === 0, "control: the enemy board was withheld before the pass",
      beforeWithEnemies + " of " + before + " pre-pass samples carried an enemy piece");
    mark(revealed.size >= 1, "the pass revealed enemy pieces at all", revealed.size + " id@column");
    mark(ahead.length === 0,
      "no enemy piece arrived ahead of the intel bar's leading edge",
      ahead.length + " ahead of the bar; first " + JSON.stringify(ahead.slice(0, 3)));
    mark(behind.length === 0,
      "no enemy piece arrived behind the intel bar by more than this run's measured transport",
      behind.length + " behind; transport " + (transportMs === null ? "not armed" : transportMs + " ms") +
        ", budget " + Math.round(budgetMs) + " ms = " + budgetCells.toFixed(1) + " cells, latest " +
        (lateness.length ? Math.max(...lateness) : 0) + " ms; first " + JSON.stringify(behind.slice(0, 3)));
    const columns = [...revealed].map((key) => Number(key.split("@")[1]));
    mark(new Set(columns).size >= 2, "the reveal moved with the bar, not a single column",
      JSON.stringify([...new Set(columns)].sort((a, b) => a - b)));
    evidence.intel = {
      tArm, samples: sampled.samples.length, revealed: [...revealed].sort(),
      passStartedAt: passStart, transportMs, budgetMs: Math.round(budgetMs), budgetCells: Number(budgetCells.toFixed(1)),
      ahead: ahead.slice(0, 20), aheadCount: ahead.length,
      behind: behind.slice(0, 20), behindCount: behind.length,
    };
  }

  // ---- leave the cold war the way a player does ------------------------------------------
  // Begin Hostilities is the product's own control (PB-245b): the server owns the counter and the
  // refusal, the page only sends the order. Every bombing arm below needs the war - T-035 runs no
  // round at peace, and a mission's round cost and its log line are war facts.
  //
  // PB-569: 1986 opens inside a REAL-TIME window (peace.mandatoryUnits 7646 at 59.17 u/s = 2:00 of
  // wall clock), so the button is disabled until `peace.units` reaches 0. Pressing it on the first
  // frame graded the product's own refusal as a red. Wait the counter out, then press it.
  {
    // PB-569: the window only counts while the room clock runs (stepPeace is stamp-driven), and an
    // earlier arm leaves the clock held. The page's own `clock` can be a stale frame, so prove the
    // clock by watching the counter move before waiting it out.
    // PB-578 AC3: release the Intel arm's hold with a state-proved RUN, not a bare click.
    const clock = await ensurePeaceClock(blue);
    console.log("[peace] clock " + JSON.stringify(clock));
    mark(clock.running === true, "the Intel-arm hold is released by a state-proved run", JSON.stringify(clock));
    const peace = await waitForPeaceElapsed(blue);
    console.log("[peace] " + JSON.stringify(peace));
    mark(peace.elapsed, "the mandatory peace elapses before the war is declared",
      JSON.stringify({ waitedMs: peace.waited, units: peace.units }));
    // PB-578 AC3: a restart means the clock stalled under the wait. The leg now releases its own
    // hold and starts from a running room, so any restart is a red, not a tolerated repair.
    mark(peace.restarts === 0, "the peace wait never restarted the clock",
      JSON.stringify({ restarts: peace.restarts, waitedMs: peace.waited }));
  }
  {
    await openDialog(blue, "war");
    const began = await blue.evaluate(() => {
      const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent));
      if (!button) return { ok: false, seen: [...document.querySelectorAll("#dialog button")].map((b) => b.textContent.trim()) };
      if (button.disabled) return { ok: false, disabled: true, title: button.title };
      button.click();
      return { ok: true };
    });
    mark(began.ok, "the War panel offers Begin Hostilities and takes it", JSON.stringify(began));
    await sleep(700);
    await blue.evaluate(() => {
      const close = document.querySelector("#dialog .close, #dialogClose");
      if (close) close.click();
    });
    const away = await roomOf(blue);
    mark(!(away.peace && away.peace.active), "leaving the cold war clears the peace on the seat's own frame",
      JSON.stringify((away.peace && { active: away.peace.active, brokenBy: away.peace.brokenBy }) || null));
    // PB-569 4/4: hold the board for the money arms. The war's purchases read the seat's cash
    // before and after a buy, and a clock still running pays 500/s (T-035's accelerated peace
    // income does not stop the instant the war starts), so a running board shrank the measured
    // delta by 1550 on the first live run that reached this arm (92500 -> 74050 for a 20000
    // roster price). The hold is proved by state, the same way the start is.
    const heldNow = await ensurePeaceHeld(blue);
    mark(heldNow.clock === "held", "the board is held, by state, for the war's money arms", JSON.stringify(heldNow));
  }

  // ---- buy two aircraft, each on the legal cell nearest the target it will bomb ------------
  // PB-178b (8492a57): a mission's target must lie inside the RESTRICTED air radius (6 cells), so
  // "any red city is a bombing target" stopped being true the day that radius shipped. The berth is
  // therefore chosen FROM the target, not from the seat's own capital: a ready ring cell of a
  // friendly city, not a site cell, two cells clear of every own piece (so the click resolves to
  // the aircraft's icon rather than a neighbour's badge box), nearest the red site this raider will
  // bomb. Before PB-178b the leg walked red's first eight sites from a berth beside its capital and
  // every one of them answered, which is the drift PB-401 bisected.
  const spacing = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const redSites = (await roomOf(blue)).sites.filter((s) => s.owner === "red");
  const citySites = redSites.filter((s) => s.kind === "city" || s.kind === "base");
  const fieldSites = redSites.filter((s) => s.kind === "facility" && Number(s.type) === 5);
  // PB-580 AC1: red's own page is where red's aircraft are always visible, so it is the witness for
  // the enemy air circles a BLUE bomb resolves against. A city outside every one of them (dist^2 >=
  // 101, wrap-aware Euclidean - air-target.mjs, the server's own measure) is COLD: the mission never
  // reaches the scrambler, so the arm grades the 125 M and not the intercept roll.
  const redAircraft = async () => ((await roomOf(red)).pieces || [])
    .filter((p) => p && p.side === "red" && (p.domain === "air" || p.kind === "aircraft"));
  const coldCities = async () => {
    const air = await redAircraft();
    return citySites.filter((s) => !insideEnemyAirCircle(s, air, 320));
  };
  // PB-1079: PB-792 deals opening forces into both seats (1986: red opens with 14 tanks, 8
  // infantry, 7 subs, 6 cruisers, 6 aircraft). Two leg assumptions died with that deal:
  //  (a) the purchase-count rows counted every blue aircraft on the board, and the opening pool
  //      (blue:open:aircraft:31-36) is on the board from round 0 - it is not a purchase;
  //  (b) every red city was an empty bombing target. The server refuses a site a ground/sea
  //      defender stands on ("X is defended (...); a bombing run needs an empty target",
  //      air.mjs:935-942), and the handcheck-M-2 census caught it red-handed:
  //      "Cam Ranh is defended (Infantry 20)". The defender set is read from RED's own page,
  //      where fog never hides a unit - the same witness redAircraft() already uses.
  const isPurchasePlane = (p) => Boolean(p) && p.side === "blue" && p.kind === "aircraft"
    && !String(p.id).includes(":open:");
  const redDefendedCells = async () => {
    const pieces = (await roomOf(red)).pieces || [];
    const cells = new Set();
    for (const p of pieces) {
      if (p && p.side === "red" && !(p.domain === "air" || p.kind === "aircraft")) {
        cells.add(Number(p.x) + "," + Number(p.y));
      }
    }
    return cells;
  };
  const emptySite = (site, defended) => Boolean(site)
    && !defended.has(Number(site.x) + "," + Number(site.y));
  // PB-1079: siteSet marks the mask's SITE cells - the two-cells-clear spacing rule was written
  // for ring cells (click resolution, PB-178b); a blue city/base cell berth follows pb157a's
  // taken-only pattern and is not spacing-excluded.
  const nearestBerth = (cells, targets, mine, siteSet = null) => {
    let best = null;
    for (const site of targets) {
      for (const cell of cells) {
        if (!cell.ready) continue;
        const onSite = siteSet && siteSet.has(cell.x + "," + cell.y);
        if (!onSite && mine.some((p) => spacing(p, cell) < 2)) continue;
        const gap = spacing(cell, site);
        if (!best || gap < best.gap) best = { site, cell, gap };
      }
    }
    return best;
  };

  const bought = [];
  let cityTarget = null;
  let fieldTarget = null;
  for (let n = 0; n < 2; n += 1) {
    const before = await roomOf(blue);
    await openDialog(blue, "buy");
    await blue.click('button.buyrow[data-kind="aircraft"]');
    await waitFor(async () => (await stateOf(blue)).placement === true, "the aircraft placement mask");
    // PB-580: the mask lookup stops at its own `limit`, so ask for the whole board (see the same
    // note in buyReplacementAircraft) - a truncated list is why a berth search can pick the last row
    // it was handed instead of the nearest cell to its target.
    const cells = await blue.evaluate(() => window.__chq.legalCells(40000));
    const live = await roomOf(blue);
    const mine = (live.pieces || []).filter((p) => p.side === "blue");
    const siteCells = new Set((live.sites || []).map((s) => s.x + "," + s.y));
    const legal = cells.filter((c) => !siteCells.has(c.x + "," + c.y));
    // PB-1079: the city raider's berth follows the pattern pb157a-air-bomb.mjs buyAircraft proves
    // on this board - a READY, EMPTY BLUE city/base cell (PB-573 ready flag, taken filter) beside
    // the ring cells. The ring-cell-only search PB-178b wrote stops at blue's territory edge: the
    // front-line red cities (the only ones a ring cell reaches) are the defended ones PB-792
    // dealt, and the empty cities are interior - 21+ cells from every ring cell, outside the
    // product's 15-cell restricted radius. Measured at the 661763a battery: "That target is 27.7
    // cells from the aircraft; a bombing run must be inside the restricted air radius (15 cells)"
    // x3, landed:false - and the M-2 row's attacker never even flew. The field aircraft keeps the
    // ring-cell search: its arm stays measured-not-graded (PB-194), and a site-cell berth there
    // would activate oil rows this era has never run.
    const taken = new Set((live.pieces || []).map((p) => p.x + "," + p.y));
    const blueSiteCells = new Set((live.sites || []).filter((s) => s.owner === "blue")
      .map((s) => s.x + "," + s.y));
    const cityBerths = cells.filter((c) => c.ready === true && !taken.has(c.x + "," + c.y)
      && (!siteCells.has(c.x + "," + c.y) || blueSiteCells.has(c.x + "," + c.y)));
    // PB-1079: the target lists drop defended sites (the server refuses those by name), read
    // from red's own page. The counts ride in the detail so a board change is visible on the row.
    const defended = await redDefendedCells();
    const emptyCitySites = citySites.filter((s) => emptySite(s, defended));
    const emptyFieldSites = fieldSites.filter((s) => emptySite(s, defended));
    if (n === 0) {
      mark(emptyCitySites.length > 0, "red cities include an empty one (a defended site is refused)",
        "empty " + emptyCitySites.length + " of " + citySites.length + " red cities/bases"
        + " · empty fields " + emptyFieldSites.length + " of " + fieldSites.length);
    }
    // PB-1079: reach first. The brief's restrictedReach (1986: 15, PB-540) is the product's own
    // radius and a target outside every candidate berth's circle is refused before the wire. The
    // cold preference (PB-580 AC1) yields to reach: on this board the cold+empty cities are
    // interior (unreachable from a front-line berth) and the reachable empty cities are the hot
    // ones - pb157a-air-bomb.mjs flies the same shape (Warsaw hot; the replacement path carries
    // the intercept roll). coldNow feeds the reach filter below.
    const briefAir = ((await roomOf(blue)).seat || {}).air || [];
    const reachCells = Number(briefAir.find((b) => b && b.restrictedReach)?.restrictedReach) || 15;
    const reach2 = reachCells * reachCells;
    const coldNow = n === 0 ? (await coldCities()).filter((s) => emptySite(s, defended)) : [];
    let targets;
    if (n === 0) {
      const withinReach = (s) => cityBerths.some((c) => squaredAway(c, s, 320) <= reach2);
      const coldReach = coldNow.filter(withinReach);
      const emptyReach = emptyCitySites.filter(withinReach);
      targets = coldReach.length ? coldReach : (emptyReach.length ? emptyReach : emptyCitySites);
    } else {
      targets = emptyFieldSites.length ? emptyFieldSites : emptyCitySites;
    }
    const pick = nearestBerth(n === 0 ? cityBerths : legal, targets, mine, siteCells);
    if (!pick) throw new Error(n === 0
      ? "the board offered no empty red city or base to berth the city aircraft for"
      : "the board offered no empty red target to berth aircraft " + (n + 1) + " for");
    const kind = n === 0 ? "city or base" : "oil field";
    // PB-1079: grade the pick by the server's own measure - wrap-aware Euclidean distance
    // (squaredAway) against the brief's figure. The opening pool's briefs exist from round 0, so
    // the radius is readable before any purchase; the literal is only a fallback.
    const d2 = squaredAway(pick.cell, pick.site, 320);
    if (d2 <= reach2) {
      mark(true, "a ready cell inside the restricted air radius (" + reachCells + " cells) of a red " + kind,
        JSON.stringify({ target: pick.site.name || "#" + pick.site.id, berth: pick.cell.x + "," + pick.cell.y,
          gap: pick.gap, dist: Number(Math.sqrt(d2).toFixed(1)), reach: reachCells }));
    } else {
      // Nothing this seat can legally stand on reaches the target. Record the measurement; do not
      // bomb a far cell and call the product's refusal a drift.
      uncovered("a red " + kind + " inside the restricted air radius (" + reachCells + " cells) of a legal berth",
        JSON.stringify({ target: pick.site.name || "#" + pick.site.id, nearestBerth: pick.cell.x + "," + pick.cell.y,
          gap: pick.gap, dist: Number(Math.sqrt(d2).toFixed(1)), reach: reachCells, fieldsOnBoard: fieldSites.length }));
    }
    await clickCell(blue, pick.cell);
    const got = await waitFor(async () => {
      const room = await roomOf(blue);
      return (room.pieces || []).filter(isPurchasePlane).length > n;
    }, "the bought aircraft", 20000);
    const room = await roomOf(blue);
    const planes = (room.pieces || []).filter(isPurchasePlane);
    mark(got && planes.length === n + 1, "aircraft " + (n + 1) + " is on the board",
      JSON.stringify(planes.map((p) => p.id + "@" + p.x + "," + p.y)));
    mark(Number(room.seat.cash) === Number(before.seat.cash) - 20000,
      "the aircraft was charged at the roster price (20b)", before.seat.cash + " -> " + room.seat.cash);
    bought.push(planes[planes.length - 1]);
    if (n === 0) cityTarget = pick; else fieldTarget = pick;
    await blue.evaluate(() => {
      const close = document.querySelector("#dialog .close, #dialogClose");
      if (close) close.click();
    });
    await sleep(200);
    await settleBuyCursor("aircraft " + (n + 1));
  }

  // PB-1079: the purchase-count witness - the opening pool (blue:open:aircraft:*) is on the
  // board from round 0 and is never a purchase, so every blue-aircraft count in this leg reads
  // through isPurchasePlane.
  const planes = async () => (await roomOf(blue)).pieces.filter(isPurchasePlane);
  const briefing = async () => (await roomOf(blue)).seat.air || [];

  // PB-580 AC2: the replacement is berthed from the DEAD run's target, and the nearest free ready
  // cell can still stand outside the replacement's own circle (measured: the product refused the
  // retry click by name, "That target is 17.0 cells from the aircraft; a bombing run must be inside
  // the restricted air radius (15 cells)"). The fix is the one pb157a already carries: re-rank the
  // red cities against the REPLACEMENT's own brief and fly where it can reach, rather than reusing
  // the dead run's target. The circle is the 1986 fixture's 15 cells (config air.restrictedReach,
  // PB-540); the brief is the source, the literal only a fallback.
  const BOARD_W = 320;
  const awayCells = (a, b) => {
    const dx = Math.abs(Number(a.x) - Number(b.x));
    const wx = Math.min(dx, Math.abs(BOARD_W - dx));
    const dy = Math.abs(Number(a.y) - Number(b.y));
    return Math.sqrt(wx * wx + dy * dy);
  };
  async function planeReach(planeId) {
    const brief = (await briefing()).find((p) => String(p.id) === String(planeId));
    const cells = Math.floor(Number(brief && brief.restrictedReach));
    return Number.isFinite(cells) && cells > 0 ? cells : null;
  }
  async function reaimCity(plane) {
    const view = await roomOf(blue);
    // PB-1079: the server's defender test reads the BOARD, not blue's fog (air.mjs:935-942). The
    // old occupied set was built from blue's page, so a red defender blue could not see left the
    // site in the options and the retry click was refused by name ("Cam Ranh is defended
    // (Infantry 20)" - the M-2 census). Red's own page hides nothing.
    const defended = await redDefendedCells();
    const caps = view.capitals || {};
    const capCells = new Set(Object.values(caps).map((c) => Number(c.x) + "," + Number(c.y)));
    const air = await redAircraft();
    const reach = await planeReach(plane.id);
    const options = ((view.sites || []).filter((s) => s.owner === "red" && (s.kind === "city" || s.kind === "base")))
      .filter((s) => !capCells.has(Number(s.x) + "," + Number(s.y)))
      .filter((s) => emptySite(s, defended))
      .map((s) => ({ site: s, away: awayCells(plane, s), hot: insideEnemyAirCircle(s, air, BOARD_W) }))
      .filter((row) => reach === null || row.away <= reach)
      .sort((a, b) => (a.hot ? 1 : 0) - (b.hot ? 1 : 0) || a.away - b.away);
    const pick = options[0] || null;
    return { reach, options, pick };
  }
  const targetName = (site) => (site && (site.name || "#" + site.id)) || "none";

  // PB-580 AC2: a purchase is not settled when the PIECE appears - it is settled when the purchase
  // ACK disarms the page's buy cursor (`buying`). A canvas click inside that window is a buy order at
  // the clicked cell, not a mission, so the replacement retry flew nothing until this wait existed.
  async function settleBuyCursor(label) {
    const ok = await waitFor(async () => {
      const s = await stateOf(blue);
      return s.buying === null && s.placement === false;
    }, label + ": the buy cursor is disarmed", 8000);
    const s = await stateOf(blue);
    mark(ok && s.buying === null, label + ": the purchase is settled before the next map click",
      JSON.stringify({ buying: s.buying === undefined ? null : s.buying, placement: s.placement === true }));
    return ok;
  }

  // Order one bombing run through the page, the way a player does: select the plane on the map,
  // open Kit, press the Bomb row (which arms the target), then click the target cell.
  async function bomb(planeId, target, label) {
    const b0 = (await briefing()).find((p) => p.id === planeId);
    mark(Boolean(b0 && (b0.missions || []).some((m) => m.mode === "bomb")),
      label + ": the seat's own briefing offers a bombing run",
      JSON.stringify((b0 && b0.missions) || []));

    await blue.evaluate(() => {
      const close = document.querySelector("#dialog .close, #dialogClose");
      if (close) close.click();
    });
    await sleep(150);
    const piece = (await roomOf(blue)).pieces.find((p) => p.id === planeId);
    await clickCell(blue, { x: piece.x, y: piece.y });
    const selected = await stateOf(blue);
    mark(selected.selected === planeId, label + ": clicking the aircraft selects it", String(selected.selected));

    await openDialog(blue, "kit");
    const armed = await blue.evaluate(() => {
      const buttons = [...document.querySelectorAll("#dialogBody .shop.tools button")];
      const button = buttons.find((b) => /^bomb\b/i.test(b.textContent.trim()));
      if (!button) return { ok: false, seen: buttons.map((b) => b.textContent.trim()) };
      if (button.disabled) return { ok: false, disabled: true, title: button.title };
      button.click();
      return { ok: true, label: button.textContent.trim(), title: button.title };
    });
    mark(armed.ok, label + ": the Kit panel arms a bombing run", JSON.stringify(armed));
    if (!armed.ok) return { ok: false, stage: "arm" };
    await sleep(150);
    const said = await toast(blue);
    mark(/bomb/i.test(said), label + ": the page asks for an empty enemy city, base or oil field", said);
    // PB-580 AC2: the door's own hand-off, read after the handler ran. The Kit panel arms the CURRENT
    // selection, so "this aircraft is the selection and the dialog is closed" is the only witness that
    // the row pressed belongs to the plane this run means to fly. A retry that arms under a dialog
    // that never closed sends nothing, and this row reads it instead of hiding it.
    const armProof = await blue.evaluate(() => {
      const el = document.querySelector("#dialog");
      const sel = window.__chq.state().selected;
      return {
        dialogClosed: Boolean(el && el.classList.contains("hidden")),
        selected: sel === null || sel === undefined ? null : String(sel),
      };
    });
    mark(armProof.dialogClosed === true && String(armProof.selected) === String(planeId),
      label + ": the Kit panel handed the map back with this aircraft selected",
      "dialog " + (armProof.dialogClosed ? "closed" : "OPEN") + " \u00b7 selected " + (armProof.selected || "none")
      + " \u00b7 wanted " + planeId);

    const redBefore = await roomOf(red);
    const roundOfBomb = (await roomOf(blue)).round;
    const evBefore = (await eventsOf(blue)).length;
    const launched = async () => {
      const room = await roomOf(blue);
      const plane = (room.pieces || []).find((p) => p.id === planeId);
      const brief = ((room.seat && room.seat.air) || []).find((p) => p.id === planeId);
      return Boolean((plane && Number(plane.inactive) > 0) || !plane || !brief);
    };
    // PB-1079: re-arm the Bomb row after a click the server REFUSED. The page consumes the bomb
    // door when the click SENDS the order (app.js:1894, pendingMission = nextDoorMode(...,
    // "sent")), BEFORE the server answers - so a refused click (a defended target, a far reach)
    // leaves the door at its "strike" default and the old re-click flew a STRIKE: no charge, no
    // event, and the refusal read nowhere (handcheck-M-2 census at base: attempts on a Bomb-row
    // order carrying mode "strike", with "Cam Ranh is defended (Infantry 20)" in the toast). The
    // door's own state (PB-923 exposes armedMission) tells the two shapes apart: a swallowed click
    // (door still "bomb") re-clicks as-is; a refused click (door at "strike") re-arms first.
    const doorMode = () => blue.evaluate(() => window.__chq.state().armedMission ?? null);
    const rearmBomb = async () => {
      await blue.evaluate(() => {
        const close = document.querySelector("#dialog .close, #dialogClose");
        if (close) close.click();
      });
      await sleep(150);
      const p = (await roomOf(blue)).pieces.find((q) => q.id === planeId);
      if (p) await clickCell(blue, { x: p.x, y: p.y });
      await openDialog(blue, "kit");
      const pressed = await blue.evaluate(() => {
        const buttons = [...document.querySelectorAll("#dialogBody .shop.tools button")];
        const button = buttons.find((b) => /^bomb\b/i.test(b.textContent.trim()));
        if (!button || button.disabled) return false;
        button.click();
        return true;
      });
      await sleep(150);
      return pressed;
    };
    await clickCell(blue, target);
    // PB-580: the page's own refusal is a toast and it expires; read it at click time so a click
    // that wrote nothing names its own reason (measured: an out-of-circle target is refused by name).
    const saidAtClick = await toast(blue);
    let landed = await waitFor(launched, label + ": the accepted mission", 6000);
    let doorBefore = null;
    let rearmed = false;
    if (!landed) {
      // PB-580: one target click can be swallowed mid-settle (M-2's replacement retry: arm + note
      // passed, nothing flew). PB-1079: or the click was SENT and refused - the door's state says
      // which, and only a door no longer on "bomb" re-arms before the re-click.
      doorBefore = await doorMode();
      if (doorBefore !== "bomb") rearmed = await rearmBomb();
      await sleep(300);
      await clickCell(blue, target);
      landed = await waitFor(launched, label + ": the accepted mission (re-click)", 12000);
    }
    const doorAfter = await doorMode();
    const flown = (await eventsOf(blue)).slice(evBefore);
    const lost = lostAttacker(flown, planeId);
    const planeNow = (await roomOf(blue)).pieces.find((p) => p.id === planeId);
    // The refusal sentence lives on the board note as often as in the toast (a reach refusal is a
    // note), so a diagnostic that reads only the toast says "" and hides the reason.
    const saidAfter = (await toast(blue)) + " "
      + (await blue.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || ""));
    // PB-580 AC2: the run's wire outcome as rows, not as a re-derivation, plus the arm proof above.
    const wire = flown.filter((e) => e && (e.type === "air_mission_failed" || e.type === "destroyed"))
      .map((e) => e.type === "air_mission_failed"
        ? "air_mission_failed(killed=" + e.killed + ",branch=" + e.branch + ")"
        : "destroyed(airShootDown=" + e.airShootDown + ")");
    return {
      ok: landed && !lost, lost, events: flown, round: roundOfBomb, redBefore, saidAfter, saidAtClick,
      away: planeNow && Number(planeNow.inactive), doorBefore, doorAfter, rearmed,
      proof: { dialogClosed: armProof.dialogClosed, selected: armProof.selected, wire, saidAtClick,
        door: [doorBefore, doorAfter], rearmed },
    };
  }

  // PB-580 AC1's fallback: ONE replacement aircraft, berthed on the legal ready cell nearest ANY red
  // city, so the retry has a target inside the restricted circle at all. The dead run's own city is
  // usually no longer ready (its cell produced the lost aircraft), so aiming the berth at that one
  // cell is not enough - the reachable-target search and the berth have to be chosen together.
  async function buyReplacementAircraft(wantTargets, label) {
    if (!wantTargets || !wantTargets.length) return { error: "no red city to berth the replacement for" };
    const before = await roomOf(blue);
    const beforePlanes = (before.pieces || []).filter(isPurchasePlane);
    await openDialog(blue, "buy");
    await blue.click('button.buyrow[data-kind="aircraft"]');
    const armed = await waitFor(async () => (await stateOf(blue)).placement === true, "the replacement placement mask");
    if (!armed) return { error: "the replacement purchase did not arm a placement" };
    // PB-580: legalCells(limit) stops at the FIRST `limit` set cells in row-major order, so a low
    // limit truncates the mask at the top of the board (measured: 4000 ended near y~12 and the
    // replacement was berthed at 134,13, 32 cells from a target at y=30). Take the whole mask.
    const cells = await blue.evaluate(() => window.__chq.legalCells(40000));
    const live = await roomOf(blue);
    const mine = (live.pieces || []).filter((p) => p.side === "blue");
    const siteCells = new Set((live.sites || []).map((s) => s.x + "," + s.y));
    const legal = cells.filter((c) => !siteCells.has(c.x + "," + c.y));
    // PB-1079: the replacement flies the lost raider's CITY run, so it takes the same berth
    // pattern as the city aircraft above (ready, empty blue city/base cells beside the ring
    // cells) and is ranked against the EMPTY red cities only - a defended city is a refusal, not
    // a berth (the M-2 census: "Cam Ranh is defended (Infantry 20)").
    const taken = new Set((live.pieces || []).map((p) => p.x + "," + p.y));
    const blueSiteCells = new Set((live.sites || []).filter((s) => s.owner === "blue")
      .map((s) => s.x + "," + s.y));
    const berthCells = cells.filter((c) => c.ready === true && !taken.has(c.x + "," + c.y)
      && (!siteCells.has(c.x + "," + c.y) || blueSiteCells.has(c.x + "," + c.y)));
    const defended = await redDefendedCells();
    const emptyTargets = (wantTargets || []).filter((s) => emptySite(s, defended));
    const pick = nearestBerth(berthCells, emptyTargets.length ? emptyTargets : wantTargets, mine, siteCells);
    if (!pick) return { error: "no legal berth for the replacement" };
    await clickCell(blue, pick.cell);
    const got = await waitFor(async () => {
      const room = await roomOf(blue);
      return (room.pieces || []).filter(isPurchasePlane).length > beforePlanes.length;
    }, label, 20000);
    const room = await roomOf(blue);
    const plane = (room.pieces || []).filter(isPurchasePlane)
      .find((p) => !beforePlanes.some((old) => old.id === p.id)) || null;
    mark(Number(room.seat.cash) === Number(before.seat.cash) - 20000,
      label + ": the replacement was charged at the roster price (20b)", before.seat.cash + " -> " + room.seat.cash);
    await blue.evaluate(() => {
      const close = document.querySelector("#dialog .close, #dialogClose");
      if (close) close.click();
    });
    await sleep(200);
    await settleBuyCursor(label);
    return got && plane ? { plane } : { error: "the replacement never appeared on the board" };
  }

  // Tools are refused while the clock is held ("Start the clock first."): the pass and the round
  // tick are the same clock in the original. Mission orders do not need it, which is why the bombs
  // above were ordered with the board held.
  async function runRound(pages, label) {
    const round0 = (await roomOf(blue)).round;
    const clock = (await roomOf(blue)).clock;
    if (clock !== "running") await blue.click("#clockBtn").catch(() => {});
    const moved = await waitFor(async () => (await roomOf(blue)).round > round0, label, 30000);
    if ((await roomOf(blue)).clock === "running") await blue.click("#clockBtn").catch(() => {});
    await sleep(600);
    void pages;
    return moved;
  }

  // ---- check 1: an empty red city -------------------------------------------------------
  {
    // PB-178b (8492a57): the target is the red city the berth was chosen for, inside the 6-cell
    // restricted radius. A defended target is still refused by the server and says so, so the arm
    // reports the refusal instead of walking red's site list from an out-of-range berth.
    // PB-569: the mission's own odds are a DRAW (air.mjs resolveAirMission: with no interceptor the
    // fail band is roll > 100 - localA, ~9-19% for a city), so a legal run can abort with "Our air
    // mission failed". One aborted draw is not a product defect; the aircraft comes home in 8 rounds,
    // so wait for it and fly again (three attempts) and grade the run that lands. The purse row then
    // reports the landed mission, not a coin flip.
    // PB-580: a lost attacker is the third shape. The berth was chosen for a COLD city when the board
    // had one; if a run still loses its attacker (the no-interceptor shot-down survives even a cold
    // target), ONE replacement is bought and the run retried once. A second loss is UNPROBED, named
    // from the wire - never PASS, and no other outcome can reach it.
    const attempts = [];
    const lostRuns = [];
    let replacementUsed = false;
    let hit = null;
    const citySite = cityTarget ? cityTarget.site : null;
    if (citySite) {
      const airNow = await redAircraft();
      if (!insideEnemyAirCircle(citySite, airNow, 320)) {
        mark(true, "the bombing target stands outside every enemy air circle (dist^2 >= 101)",
          (citySite.name || "#" + citySite.id) + " vs " + airNow.length + " red aircraft");
      } else {
        console.log("[pb580] no cold city on this board: " + airNow.length
          + " red aircraft cover every reachable city - the replacement is the fallback, not a pass");
      }
    }
    if (citySite) {
      // PB-580: the city arm flies the CITY aircraft, never whichever plane happens to be ready.
      // Measured at the PB-580 tip (seat run 3): attempt 1 aborted (a legal draw), the loop then
      // grabbed the FIELD aircraft - berthed by the oil field, outside the city's restricted circle -
      // and spent attempts 2 and 3 on a product refusal that had nothing to do with the arm.
      const cityPlaneId = bought[0] ? bought[0].id : null;
      let sparePlaneId = null;
      // PB-580 AC2: the target is not frozen to the dead run's. After a lost attacker the
      // replacement is re-aimed at a red city inside ITS OWN circle (see reaimCity above), and
      // every later attempt flies that target.
      let cityRunTarget = citySite;
      const cityReady = async () => {
        const list = await planes();
        return list.find((p) => p.id === cityPlaneId && Number(p.inactive || 0) === 0)
          || list.find((p) => sparePlaneId && p.id === sparePlaneId && Number(p.inactive || 0) === 0)
          || null;
      };
      for (let attempt = 1; attempt <= 3 && !hit; attempt += 1) {
        let ready = await cityReady();
        for (let waited = 0; !ready && waited < 10; waited += 1) {
          await runRound([blue, red], "the round that returns the city aircraft for attempt " + attempt);
          ready = await cityReady();
        }
        if (!ready) { attempts.push({ attempt, plane: null, said: "no city aircraft came back ready" }); break; }
        // PB-1079: the board moves between attempts (the abort wait plays rounds and the red bot
        // acts). A target that was empty when berthed can gain a defender, and the server refuses
        // a defended site by name. Re-check against red's own page before spending the attempt;
        // if it is defended now, re-pick the nearest empty red city this plane can reach.
        const defendedNow = await redDefendedCells();
        if (!emptySite(cityRunTarget, defendedNow)) {
          const alt = await reaimCity(ready.id);
          if (alt.pick) {
            mark(true, "the city target was defended now, so the attempt re-picked an empty one",
              targetName(cityRunTarget) + " -> " + targetName(alt.pick.site)
              + " (" + alt.pick.away.toFixed(1) + " cells" + (alt.pick.hot ? ", HOT" : ", cold") + ")");
            cityRunTarget = alt.pick.site;
          } else {
            uncovered("the city arm found no empty target to re-pick before attempt " + attempt,
              targetName(cityRunTarget) + " is defended now and no empty red city is inside this plane's circle");
            continue;
          }
        }
        const res = await bomb(ready.id, { x: cityRunTarget.x, y: cityRunTarget.y },
          attempt === 1 ? "city" : "city retry " + attempt);
        if (res.lost) {
          lostRuns.push({ attempt, plane: ready.id, lost: res.lost, proof: res.proof });
          attempts.push({ attempt, plane: ready.id, lost: res.lost });
          if (replacementUsed) break;
          replacementUsed = true;
          const spare = await buyReplacementAircraft(citySites, "city replacement");
          if (spare.error) { attempts.push({ attempt, error: spare.error }); break; }
          sparePlaneId = spare.plane.id;
          // M-2's retry: the replacement stands where the buy could place it, which need not be
          // inside the dead run's circle. Re-rank against its own brief and name the page's own
          // sentence at the click that did NOT fly.
          const reaim = await reaimCity(spare.plane);
          mark(Boolean(reaim.pick), "the replacement retry aims inside the replacement's own air circle",
            "replacement " + spare.plane.id + " at " + spare.plane.x + "," + spare.plane.y
            + " · reach " + (reaim.reach === null ? "?" : reaim.reach) + " cells"
            + " · dead-run target " + targetName(cityRunTarget) + " -> "
            + (reaim.pick ? targetName(reaim.pick.site) + " (" + reaim.pick.away.toFixed(1) + " cells"
              + (reaim.pick.hot ? ", HOT" : ", cold") + ")" : "no reachable enemy city")
            + " · said-at-click " + JSON.stringify((res.proof && res.proof.saidAtClick) || "")
            + " · options " + JSON.stringify(reaim.options.map((row) => targetName(row.site)
              + "@" + row.away.toFixed(1) + (row.hot ? " hot" : " cold"))));
          if (reaim.pick) cityRunTarget = reaim.pick.site;
          continue;
        }
        // PB-1079: the attempt row carries the click-time toast, the door's own state across the
        // click and whether the row was re-armed - the three witnesses that separate "the product
        // refused" from "the leg clicked a strike".
        if (!res.ok) { attempts.push({ attempt, plane: ready.id, accepted: false, said: res.saidAfter,
          saidAtClick: res.saidAtClick, door: [res.doorBefore, res.doorAfter], rearmed: res.rearmed }); continue; }
        const cashAfter = Number((await roomOf(red)).seat.cash);
        const fell = Number(res.redBefore.seat.cash) - cashAfter === 125;
        attempts.push({ attempt, plane: ready.id, accepted: true, landed: fell, round: res.round,
          saidAtClick: res.saidAtClick, door: [res.doorBefore, res.doorAfter], rearmed: res.rearmed });
        if (fell) hit = { site: cityRunTarget, res, cashAfter, attempts };
      }
    }
    // PB-580 AC2: one line per lost run - the piece and branch the wire named, the wire rows, and the
    // door's own hand-off. The UNPROBED reading below is reachable ONLY when the replacement's run was
    // armed with this aircraft selected and the door closed; otherwise the arm reds.
    const runProof = (row) => describeLost(row.lost)
      + " | wire " + (row.proof && row.proof.wire && row.proof.wire.length ? row.proof.wire.join("+") : "none")
      + " | dialog " + (row.proof && row.proof.dialogClosed ? "closed" : "OPEN")
      + " | selected " + (row.proof ? (row.proof.selected || "none") : "?")
      + " | said-at-click " + JSON.stringify((row.proof && row.proof.saidAtClick) || "");
    const retryRun = lostRuns.length >= 2 ? lostRuns[1] : null;
    const retryArmed = Boolean(retryRun && retryRun.proof && retryRun.proof.dialogClosed
      && String(retryRun.proof.selected) === String(retryRun.plane));
    if (!hit && retryRun && retryArmed) {
      // AC2: the attacker AND its replacement were destroyed by the server. The 125 M was never
      // resolved, so the arm reads UNPROBED with both pieces, both branches and both wire rows.
      uncovered("a red city accepted the bombing run (UNPROBED: the attacker and its replacement were lost)",
        lostRuns.map(runProof).join(" || replacement "));
    } else if (!hit && retryRun && !retryArmed) {
      mark("a red city accepted the bombing run", false,
        "the replacement retry was never armed :: " + lostRuns.map(runProof).join(" | "));
    } else {
      mark(Boolean(hit), "a red city accepted the bombing run",
        hit ? (hit.site.name || "#" + hit.site.id) + " at d=" + cityTarget.gap + " on attempt " + hit.attempts.length
          : "none accepted :: " + (cityTarget ? JSON.stringify(attempts) : "no red city inside the restricted radius"));
    }
    if (hit) {
      mark(Number(hit.res.redBefore.seat.cash) - Number(hit.cashAfter) === 125,
        "red's own purse fell by exactly 125 M",
        hit.res.redBefore.seat.cash + " -> " + hit.cashAfter);
      const redRoom = await roomOf(red);
      const site = (redRoom.sites || []).find((s) => s.id === hit.site.id);
      // PB-580: the same max() as the air-panel arm — max(bomb round, the site's own timer read
      // from red's pre-click frame) + 5. The server keeps the site's production timer.
      const siteBefore = ((hit.res.redBefore && hit.res.redBefore.sites) || []).find((s) => s.id === hit.site.id) || null;
      const readyWant = Math.max(Number(hit.res.round), Number(siteBefore && siteBefore.readyRound) || 0) + 5;
      mark(Boolean(site) && Number(site.readyRound) === readyWant,
        "red's own site record is unready for exactly 5 rounds",
        JSON.stringify({ readyRound: site && site.readyRound, want: readyWant,
          round: hit.res.round, siteBefore: siteBefore && siteBefore.readyRound }));
      // The round log is written when the round closes, not when the order lands.
      const ticked = await runRound([blue, red], "the round that writes the bombing into the logs");
      mark(ticked, "the clock closed the round the bombing landed in", "");
      const redLog = (await logOf(red)).map((line) => line.text || line);
      const ownerLine = redLog.find((text) => /Our city bombed/i.test(text));
      mark(Boolean(ownerLine) && /lost 0\.125b/.test(ownerLine) && /unready 5 rounds/.test(ownerLine),
        "red's own round log reads the loss and the readiness", ownerLine || JSON.stringify(redLog.slice(-3)));
      const blueLog = (await logOf(blue)).map((line) => line.text || line);
      const raiderLine = blueLog.find((text) => /Enemy city bombed/i.test(text));
      mark(Boolean(raiderLine) && /0\.125b taken/.test(raiderLine) && /unready 5 rounds/.test(raiderLine),
        "blue's own round log reads what it took", raiderLine || JSON.stringify(blueLog.slice(-3)));
      const firstPlane = (await planes())[0];
      void firstPlane;
      mark(Number(hit.res.away) === 8, "the aircraft is away for the strike's 8 rounds at the moment it flies", String(hit.res.away));
      evidence.city = { site: hit.site, round: hit.res.round, redCash: hit.cashAfter, readyRound: site && site.readyRound, attempts };
    }
  }

  // ---- check 2: an oil field takes oil, not cash -----------------------------------------
  {
    mark(fieldSites.length > 0, "red owns a type-5 oil field on this board", String(fieldSites.length));
    // PB-580: the field aircraft is the one bought for the field, by id. A city replacement is
    // appended after it, so index arithmetic would have handed this arm the wrong plane.
    const fieldPlane = bought[1] || null;
    const plane = (await planes()).find((p) => fieldPlane && p.id === fieldPlane.id) || (await planes())[1];
    // PB-1079: the gate is the product's own measure - wrap-aware Euclidean distance from the
    // berth to the field (squaredAway) against the brief's restrictedReach (1986: 15, PB-540) -
    // not the leg's stale Chebyshev-6 literal (PB-178b era). The field must also be EMPTY at fly
    // time: PB-792's opening forces stand on sites, and the server refuses a defended site by
    // name (the same rule the city arm now re-checks per attempt).
    const briefAirField = ((await roomOf(blue)).seat || {}).air || [];
    const fieldReach = Number(briefAirField.find((b) => b && b.restrictedReach)?.restrictedReach) || 15;
    const fieldD2 = fieldTarget ? squaredAway(fieldTarget.cell, fieldTarget.site, 320) : null;
    const fieldDist = fieldD2 === null ? null : Math.sqrt(fieldD2);
    const fieldInReach = fieldD2 !== null && fieldD2 <= fieldReach * fieldReach;
    const fieldDefended = fieldTarget
      ? (await redDefendedCells()).has(Number(fieldTarget.site.x) + "," + Number(fieldTarget.site.y))
      : true;
    let res = { ok: false, saidAfter: "no red oil field inside the restricted radius" };
    if (fieldInReach && !fieldDefended && plane) res = await bomb(plane.id, { x: fieldTarget.site.x, y: fieldTarget.site.y }, "field");
    const hit = res.ok ? { site: fieldTarget.site, res } : null;
    if (res.lost) {
      // AC2: the oil arm never PASSES on a lost attacker either; the 1000-oil loss was not resolved.
      uncovered("a red oil field accepted the bombing run (UNPROBED: the attacker was lost)",
        describeLost(res.lost) + " | wire " + (res.proof && res.proof.wire && res.proof.wire.length ? res.proof.wire.join("+") : "none")
        + " | dialog " + (res.proof && res.proof.dialogClosed ? "closed" : "OPEN")
        + " | selected " + (res.proof ? (res.proof.selected || "none") : "?"));
    } else if (fieldTarget && (!fieldInReach || fieldDefended)) {
      // PB-1079: measured, not graded, for one of two measured reasons - no legal berth reaches a
      // red type-5 field inside the product's restricted radius (Euclidean, vs the brief's figure),
      // or the nearest field is DEFENDED now (PB-792's opening forces; the server refuses a
      // defended site by name). The oil branch of PB-158 is NOT covered by this run and must not
      // be cited as green. It is proved under PB-194 instead (PM 11211 §3), on a seeded fixture
      // that puts a red oil field inside the circle.
      uncovered("PB-158's oil branch is measured, not graded: "
        + (fieldDefended ? "the nearest field is defended now (a defended site is refused)"
          : "no legal berth reaches a red type-5 oil field inside the product's restricted air radius (" + fieldReach + " cells)")
        + " (proof owed under PB-194: a seeded fixture with a red oil field inside the circle, one 1000-oil loss)",
        JSON.stringify({ fieldsOnBoard: fieldSites.length, nearest: { id: fieldTarget.site.id, x: fieldTarget.site.x, y: fieldTarget.site.y },
          berth: fieldTarget.cell.x + "," + fieldTarget.cell.y, gap: fieldTarget.gap,
          dist: fieldDist === null ? null : Number(fieldDist.toFixed(1)), reach: fieldReach, defended: fieldDefended }));
    } else {
      mark(Boolean(hit), "a red oil field accepted the bombing run",
        hit ? "#" + hit.site.id + "@" + hit.site.x + "," + hit.site.y : "none accepted :: " + res.saidAfter);
    }
    if (hit) {
      // A hit implies the reach/empty gate above held (the bomb only flew through it).
      const cashAfter = (await roomOf(red)).seat.cash;
      mark(Number(cashAfter) === Number(hit.res.redBefore.seat.cash),
        "the oil field took no cash (the facility branch is oil, not money)",
        hit.res.redBefore.seat.cash + " -> " + cashAfter);
      // The queued loss lands on red's next settlement: one round of the clock, and red's own oil
      // readout must fall by exactly 1000 raw units relative to what its own flow says it should be.
      // The round log is written when that round closes, so both log lines are read here too.
      const oilBefore = (await roomOf(red)).seat.oil;
      const roundBefore = (await roomOf(red)).round;
      await blue.click("#clockBtn").catch(() => {});
      await waitFor(async () => (await roomOf(red)).round > roundBefore, "the round after the bombing", 30000);
      await blue.click("#clockBtn").catch(() => {});
      await sleep(400);
      const redRoom = await roomOf(red);
      const oilAfter = redRoom.seat.oil;
      if (oilBefore && oilAfter) {
        const flowIn = Number(oilAfter.in);
        const flowOut = Number(oilAfter.out);
        const cap = Number(oilAfter.cap);
        const expected = Math.min(cap, Number(oilBefore.held) + flowIn - flowOut);
        const expectedWithBomb = Math.max(0, expected - 1000);
        const clamped = expected - 1000 < 0;
        mark(clamped || Number(oilAfter.held) === expectedWithBomb,
          "red's own reserve fell by exactly 1000 on the settlement",
          JSON.stringify({ heldBefore: oilBefore.held, heldAfter: oilAfter.held, in: flowIn, out: flowOut, cap, expected, expectedWithBomb }));
        evidence.field = { site: hit.site, oilBefore: oilBefore.held, oilAfter: oilAfter.held, flowIn, flowOut, cap };
        const redLog = (await logOf(red)).map((line) => line.text || line);
        const ownerLine = redLog.find((text) => /Our oil site bombed/i.test(text) && /oil cut next round/i.test(text));
        mark(Boolean(ownerLine), "red's own round log says the oil was cut", ownerLine || JSON.stringify(redLog.slice(-3)));
        const blueLog = (await logOf(blue)).map((line) => line.text || line);
        const raiderLine = blueLog.find((text) => /Enemy oil site bombed/i.test(text) && /oil loss queued/i.test(text));
        mark(Boolean(raiderLine), "blue's own round log says the oil loss was queued", raiderLine || JSON.stringify(blueLog.slice(-3)));
      } else {
        mark(false, "red's own oil readout was available to compare", JSON.stringify({ oilBefore, oilAfter }));
      }
    }
  }

  const shot = path.join(OUT, "pb157-158-two-seats.png");
  await blue.screenshot({ path: shot }).catch(() => {});
  writeFileSync(path.join(OUT, "handcheck.json"), JSON.stringify({ base: BASE, era: ERA, checks: rows, evidence }, null, 2));
  console.log("\nhandcheck (" + BASE + ", era " + ERA + ")");
  console.log("  " + (rows.length - failed - unprobed) + " passed, " + failed + " failed, " + unprobed + " unprobed, " + rows.length + " checks");
  console.log("  evidence " + OUT + "/handcheck.json");
} finally {
  await browser.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
