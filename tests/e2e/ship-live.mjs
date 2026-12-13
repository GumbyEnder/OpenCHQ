// T-010 AC4 / PB-004: a warship ordered across open sea on the LIVE build, and arriving.
//
//   node tests/e2e/ship-live.mjs --url=https://openchq-web-production.up.railway.app
//
// A 1942 blue seat buys a cruiser, orders it to a sea cell roughly twenty cells away, and the run
// reads the server's own path: every step must be water on the board payload (no dry cell, no jump),
// and the piece must arrive on the cell it was sent to. Screenshots: the order with its route drawn,
// the crossing, and the arrival.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { legVerdict, reportLegVerdict } from "./legverdict.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const BASE = (arg("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) { console.error("usage: node ship-live.mjs --url=<live base>"); process.exit(2); }
const ERA = arg("era", "1942");
const OUT = path.join(here, "t010-ship-" + new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
const summary = { base: BASE, era: ERA, startedAt: new Date().toISOString() };
const mark = (ok, label, detail = "") => {
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
};
const W = 320;
const wrapX = (x) => ((x % W) + W) % W;
const dist = (a, b) => {
  const raw = Math.abs(a.x - b.x);
  return Math.max(Math.min(raw, W - raw), Math.abs(a.y - b.y));
};

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(String(err.message)));
// PB-756b (frodo 15622 defect 2, PM 15625): the server's own replies, read off the page's socket by
// the TEST's ear (page.on("websocket")), not by a product hook - no web/server or web/public byte.
// When a speed window exhausts, the red has to distinguish "the wire never answered the op" from "the
// client's read had not caught up", and only the inbound frame tells them apart.
const wire = [];
page.on("websocket", (ws) => {
  ws.on("framereceived", (frame) => {
    const text = String(frame.payload || "");
    if (!text.startsWith("{")) return;
    try {
      wire.push({ at: Date.now(), msg: JSON.parse(text) });
      while (wire.length > 60) wire.shift();
    } catch {
      // not a JSON frame: the room sends none, and a malformed one is not evidence either way
    }
  });
});
const lastOpReply = (op) => {
  for (let i = wire.length - 1; i >= 0; i--) {
    const msg = wire[i].msg;
    if (String(msg.op || "") === op) {
      return { at: wire[i].at, op, speed: msg.speed ?? null, roundSeconds: msg.roundSeconds ?? null, round: msg.round ?? null, clock: msg.clock ?? null };
    }
  }
  return null;
};
const room = () => page.evaluate(() => window.__chq.room());
async function shot(name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file });
  console.log("shot " + file);
  return file;
}
async function clickCell(cell) {
  // The board is at fit zoom for this run, so every cell of the world is on the canvas: no pan is
  // needed and the click is on the cell the server named.
  await page.click("#camFit").catch(() => {});
  await sleep(150);
  const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  await page.mouse.click(pt.x, pt.y);
  return true;
}
async function orderTo(pieceId, cell) {
  const cur = await room();
  const me = (cur.pieces || []).find((p) => p.id === pieceId);
  if (!me) return { ok: false, why: "piece not in the view" };
  await clickCell({ x: me.x, y: me.y });
  await page.waitForFunction(() => window.__chq.state().selected !== null, null, { timeout: 6000 }).catch(() => {});
  const selected = await page.evaluate(() => window.__chq.state().selected);
  if (String(selected) !== String(pieceId)) return { ok: false, why: "not selected" };
  const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  await page.mouse.move(pt.x, pt.y);
  await sleep(300);
  const note = await page.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || "");
  await clickCell(cell);
  await page
    .waitForFunction(
      (id) => {
        const r = window.__chq.room();
        const p = (r.pieces || []).find((x) => x.id === id);
        return p && Array.isArray(p.path) && p.path.length > 0;
      },
      pieceId,
      { timeout: 8000, polling: 100 }
    )
    .catch(() => {});
  const after = await room();
  const piece = (after.pieces || []).find((p) => p.id === pieceId);
  return { ok: Boolean(piece && Array.isArray(piece.path) && piece.path.length > 0), note: note.slice(0, 160), path: piece ? piece.path.length : 0 };
}
// Frame the ship: the fit view is the whole world at ~5 px a cell, which is honest for the route
// but unreadable for a marker. Zoom in and follow the selected piece, the way a player would.
async function focusShip() {
  await page.click("#camIn").catch(() => {});
  await sleep(150);
  await page.click("#camIn").catch(() => {});
  await sleep(150);
  await page.click("#camFollow").catch(() => {});
  await sleep(400);
}
// PB-756: this used to be a blind toggle loop whose answer was thrown away at every call site. On the
// 21:31 run the release after the mid-crossing screenshot was lost, the room stayed HELD, and the 240 s
// deadline expired with 0 rounds played - the leg then read as "the cruiser did not arrive" when the
// piece had never been asked to sail. It now answers with the state it actually reached, and every
// caller marks that answer, so a lost release reds in seconds with a named line.
//
// PB-756 re-cut (PM 15614, option 2): the clock is driven by the SERVER's own op, not by the page's
// #clockBtn toggle. The toggle picks which op to send from the page's shadow of the room, so a click
// composed against a stale "held" can still be in flight when a later "running" read confirms: the
// client believes running, the server ends up held, and the ship never sails (15609: round 4,
// heldReads 3 - one clean run in two). {op:"run"}/{op:"hold"} are absolute (lobby.mjs setClock(user,
// bool)), so no read can flip the direction of the next send, and the confirmation reads the SERVER's
// clock TWICE with a gap so a reply still crossing the wire cannot be read as the settled state.
const CLOCK_OP = { running: "run", held: "hold" };
async function setClock(want) {
  const op = CLOCK_OP[want];
  if (!op) throw new Error("E_CLOCK_WANT_UNKNOWN " + JSON.stringify(want));
  let clock = String((await room()).clock);
  for (let tries = 1; tries <= 8; tries++) {
    if (clock !== want) {
      await page.evaluate((message) => window.__chq.send(message), { op });
      await sleep(300);
    }
    const first = String((await room()).clock);
    if (first !== want) {
      clock = first;
      continue;
    }
    await sleep(350); // the gap: a second, later read of the server's own clock
    clock = String((await room()).clock);
    if (clock === want) return { ok: true, want, op, clock, reads: 2, tries };
  }
  return { ok: false, want, op, clock, reads: 2, tries: 8 };
}
// PB-756 re-cut: the speed is an absolute op too ({op:"speed", speed:N} - lobby.mjs setSpeed reads
// message.speed through clampSpeed), for the same reason as the clock. The old loop stepped the page's
// #speedUp/#speedDown buttons from its own snapshot, and on the 23:55:59 clean run it settled at 5 and
// red the leg while every clock assertion was green. Confirmed twice with a gap, like the clock.
// PB-756b (frodo 15622 defect 2, PM 15625): this row red once in 14 invocations with no diagnostic -
// "FAIL speed 6 — 1" - while the op had in fact landed (that run played 41 rounds in 47.3 s, and speed
// 1 is 5 s a round, so the room was at 6). The client's own room read simply had not caught up inside
// the old 6-try / ~3.6 s window. So: a ~10 s window (12 tries x 400 + 450 ms), each send's server reply
// kept, and on exhaustion the socket state, the last speed reply and one late re-read are reported. A
// late arrival earns the row (the room really is at the speed the op asked for) instead of a false red.
async function setSpeed(want) {
  let speed = Number((await room()).speed);
  const sends = [];
  for (let tries = 1; tries <= 12; tries++) {
    if (speed !== want) {
      sends.push(tries);
      await page.evaluate((message) => window.__chq.send(message), { op: "speed", speed: want });
      await sleep(400);
    }
    const first = Number((await room()).speed);
    if (first !== want) {
      speed = first;
      continue;
    }
    await sleep(450);
    speed = Number((await room()).speed);
    if (speed === want) return { ok: true, want, speed, tries, sends: sends.length, late: false };
  }
  const socketState = await page.evaluate(() => window.__chq.socketState()).catch(() => "unreadable");
  const lastReply = lastOpReply("speed");
  await sleep(900);
  const lateReRead = Number((await room()).speed);
  return { ok: lateReRead === want, want, speed, tries: 12, sends: sends.length, socketState, lastOpReply: lastReply, lateReRead, late: true };
}

let shipId = null;
try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()));
  summary.version = version;
  mark(Boolean(version && version.short), "live build", version);

  const name = "sh" + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  summary.user = name;
  mark(true, "registered a throwaway user", name);

  if (await room()) {
    await page.click("#quitBtn");
    await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
  }
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((e) => window.__chq.room() && String(window.__chq.room().era) === e, ERA, { timeout: 30000, polling: 100 });
  await page.click("#camFit").catch(() => {});
  const speedSet = await setSpeed(6);
  mark(speedSet.ok, "speed 6", speedSet);

  // Buy a cruiser as near the open Atlantic as the mask allows: the western third of the board is
  // water and no land unit can contest it, so the crossing is a sea leg and nothing else.
  // Arm a cruiser the way a player does, retrying the click while the strip settles: the nav and
  // the Buy rows are built after the room frame, and a click that lands too early does nothing.
  // PB-756 re-cut: the pre-buy start is the same asserted op path, not a bare toggle click.
  await setClock("running");
  let armed = false;
  for (let attempt = 0; attempt < 6 && !armed; attempt++) {
    await page.waitForSelector('#nav button[data-dialog="buy"]', { timeout: 15000 }).catch(() => {});
    await page.click('#nav button[data-dialog="buy"]').catch(() => {});
    await sleep(400);
    await page.click('button.buyrow[data-kind="cruiser"]').catch(() => {});
    armed = await page
      .waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 6000, polling: 100 })
      .then(() => true)
      .catch(() => false);
    if (!armed) await sleep(1000);
  }
  mark(armed, "the cruiser row armed a placement", { armed, cash: (await room()).seat.cash });
  const cells = await page.evaluate(() => window.__chq.legalCells(6000));
  const cur = await room();
  const taken = new Set((cur.pieces || []).map((p) => p.x + "," + p.y));
  const site = new Set((cur.sites || []).map((s) => s.x + "," + s.y));
  const pick = cells
    .filter((c) => !taken.has(c.x + "," + c.y) && !site.has(c.x + "," + c.y) && c.x < 120)
    .sort((a, b) => a.x - b.x)[0] || cells[0];
  mark(Boolean(pick), "a cruiser is armed and the mask names a legal sea cell", pick);
  const had = new Set((cur.pieces || []).map((p) => p.id));
  await clickCell(pick);
  await page.waitForFunction((n) => window.__chq.room().pieces.some((p) => !n.includes(p.id)), [...had], { timeout: 20000 }).catch(() => {});
  const after = await room();
  const ship = (after.pieces || []).find((p) => !had.has(p.id));
  mark(Boolean(ship && ship.domain === "sea" && ship.transport !== true), "the bought piece is a warship", ship && { id: ship.id, kind: ship.kind, domain: ship.domain, transport: ship.transport, x: ship.x, y: ship.y });
  shipId = ship && ship.id;
  await page.keyboard.press("Escape").catch(() => {});

  // Destination: a water cell about twenty cells away, preferring a different sea area. The board
  // payload's cells are the authority on what is water, so the ship is never sent onto land.
  const board = await page.evaluate(() => window.__chq.board());
  // The server's own sea rule is move.mjs WATER_MAX_ID = 2: ocean (0), docks (1) and shallows (2)
  // are water for a hull. A berth is a dock cell, so a route that leaves port crosses id 1; the old
  // `id === 0 || id === 2` read every departure as a dry step (PB-399).
  // PB-399: the sea accepts every cell class 0 names — ocean (0), docks (1), shallows (2).
  // `server/rules.mjs seaAccepts(0, id)` is `id <= 2` and `server/board.mjs TERRAIN` lists them in
  // that order. This predicate used to read `id === 0 || id === 2`, so a legal dock step on a real
  // route was called dry (PB-399 dump: step {182,12} id 1 = docks in a 70-step crossing). The route
  // was right and the leg's copy of the rule was stale. Names, not ids, so a reordered TERRAIN
  // table cannot reopen the same drift.
  const seaNames = new Set(["ocean", "docks", "shallows"]);
  const terrainNames = Array.isArray(board.terrain) ? board.terrain : [];
  const water = (x, y) => {
    const id = board.cells[y * W + wrapX(x)];
    return seaNames.has(terrainNames[id]);
  };
  const start = { x: Number(ship.x), y: Number(ship.y) };
  const candidates = [];
  for (let y = 4; y < 130; y++) {
    for (let x = 0; x < W; x++) {
      if (!water(x, y)) continue;
      const d = dist(start, { x, y });
      if (d >= 18 && d <= 30) candidates.push({ x, y, d });
    }
  }
  candidates.sort((a, b) => b.d - a.d);
  const target = candidates[0];
  mark(Boolean(target), "a sea destination ~20 cells away exists", target);
  summary.ship = { id: shipId, start, target };

  const ordered = await orderTo(shipId, target);
  mark(ordered.ok, "the cruiser accepted an order across open sea", ordered);
  // Hold the clock the moment the order lands, or the route is eaten one cell per round before it
  // can be read back (speed 6 is 0.6 s a round): the path is the evidence, not a screenshot alone.
  await setClock("held");
  await focusShip();
  await shot("01-ordered-with-route.png");

  // The path itself: every step is water, and no step is a jump.
  const withPath = (await room()).pieces.find((p) => p.id === shipId);
  const steps = (withPath && withPath.path) || [];
  // The piece may already have eaten a step or two before the clock was held (speed 6 is 0.6 s a
  // round), so a jump is measured from where the piece IS now, not from the cell it was bought on.
  const nowAt = withPath ? { x: Number(withPath.x), y: Number(withPath.y) } : start;
  const terrainId = (x, y) => board.cells[y * W + wrapX(x)];
  const dry = steps.filter((s) => !water(s.x, s.y));
  const jumps = steps.filter((s, i) => {
    const prev = i === 0 ? nowAt : steps[i - 1];
    return dist(prev, s) > 1;
  });
  summary.pathStart = { orderedFrom: start, pieceNow: nowAt, eaten: dist(start, nowAt) };
  summary.pathCells = steps.map((s) => ({ x: s.x, y: s.y, pace: s.pace ?? null, id: terrainId(s.x, s.y) }));
  summary.path = { steps: steps.length, dry: dry.length, jumps: jumps.length };
  mark(steps.length > 0, "the server's route has steps", steps.length);
  mark(dry.length === 0, "every step of the sea route is water", dry.slice(0, 5));
  mark(jumps.length === 0, "the route never jumps a cell", jumps.slice(0, 5));

  // Sail it: watch until the piece arrives on the target with an empty path.
  // PB-756: the release is asserted, and the loop asserts the clock it needs. A held room cannot sail,
  // so it reds in about a second of sampling instead of burning the whole 240 s deadline.
  const released = await setClock("running");
  mark(released.ok, "the clock is running when the ship is ordered to sail", released);
  if (!released.ok) throw new Error("E_CLOCK_NOT_RUNNING " + JSON.stringify(released));
  const deadline = Date.now() + 240000;
  let arrived = false;
  let midShot = false;
  let heldReads = 0;
  while (Date.now() < deadline) {
    const snap = await room();
    const now = snap.pieces.find((p) => p.id === shipId);
    if (!now) break;
    if (!midShot && dist(start, { x: now.x, y: now.y }) >= 8) {
      midShot = true;
      const held = await setClock("held");
      mark(held.ok, "the clock is held for the mid-crossing shot", held);
      if (!held.ok) throw new Error("E_CLOCK_NOT_HELD " + JSON.stringify(held));
      await focusShip();
      await shot("02-crossing.png");
      summary.crossingAt = { x: now.x, y: now.y, round: snap.round, left: (now.path || []).length };
      const resumed = await setClock("running");
      mark(resumed.ok, "the clock is running again after the mid-crossing shot", resumed);
      if (!resumed.ok) throw new Error("E_CLOCK_NOT_RESUMED " + JSON.stringify(resumed));
    }
    if (String(snap.clock) !== "running") {
      heldReads += 1;
      if (heldReads >= 3) {
        mark(false, "the clock is running while the ship sails", { clock: snap.clock, round: snap.round, heldReads });
        throw new Error("E_CLOCK_HELD_WHILE_SAILING " + JSON.stringify({ clock: snap.clock, round: snap.round }));
      }
    } else {
      heldReads = 0;
    }
    if (now.x === target.x && now.y === target.y && (!now.path || now.path.length === 0)) { arrived = true; break; }
    await sleep(300);
  }
  const fin = (await room()).pieces.find((p) => p.id === shipId);
  summary.arrival = fin && { x: fin.x, y: fin.y, path: (fin.path || []).length, round: (await room()).round };
  mark(arrived, "the cruiser arrived on the sea cell it was sent to", summary.arrival);
  await focusShip();
  await shot("03-arrived.png");
  mark(errors.length === 0, "no page error during the crossing", errors);
} catch (err) {
  mark(false, "run threw", String(err && err.message ? err.message : err));
  summary.error = String(err && err.stack ? err.stack : err);
} finally {
  summary.rows = rows;
  summary.failed = rows.filter((x) => !x.ok).length;
  summary.endedAt = new Date().toISOString();
  writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  console.log("summary " + path.join(OUT, "summary.json"));
  console.log(summary.failed === 0 ? "SHIP_OK" : "SHIP_FAILED rows=" + summary.failed);
  await browser.close();
  process.exit(reportLegVerdict("ship-live", legVerdict({ results: rows, failed: summary.failed, thrown: summary.error ? new Error(summary.error) : null })));
}
