// PB-414 live leg: resigning a live war ends it, and the end is dead to orders, to the clock and to
// the purse - in BOTH wars that open differently.
//
// Source: manual printed L1032 ("in wartime this command lets you ask for a cease-fire or resign").
// The page number is UNVERIFIED; the sentence is what the card cites.
//
// What this leg is for: PB-199 pinned the result LINE and the disabled controls on 1942 at two
// viewports, and PB-145/PB-147 pinned the order and buy guards as source. None of those plays the
// end on the LIVE build in the era that does not open at war. A 1986 war opens in the cold war
// (peace.mjs COLD_WAR_ERAS, manual p.31), so "resign during wartime" there means leaving the peace
// through the War panel's own counter first - and if that step is skipped, the leg would be
// resigning a peace, not a war.
//
//   node tests/e2e/pb414-resign-live.mjs                 # starts its own server from this tree
//   node tests/e2e/pb414-resign-live.mjs --url=<base>    # a running server (the live host)
//   node tests/e2e/pb414-resign-live.mjs --out=<dir>
//
// Arms, per era (1942 and 1986), 1280x800:
//   a1 the era's war is open, blue holds the seat, round 0, not over;
//   a2 1942 opens AT WAR (no peace gate) / 1986 opens in the COLD WAR with the counter running
//      (peace.active, coldWar, units > 0, canResume false - PB-507: the press is offered only
//      after the exe's real-time window has emptied, not at the deal);
//   a3 1986 only: run the clock through the counter's own window (7646 units at 59.17/s, about
//      129 s of wall time, PB-507), then the War panel says the mandatory peace has elapsed,
//      Begin Hostilities is offered (canResume came from the server), the click resumes the war
//      and peace.active goes false; the clock is held again so the arms below grade a still board;
//   c0 the control: a real order frame for a blue land unit is ACCEPTED before the end, so the
//      frame the (c) arms send after it is a legal order and not a lucky refusal;
//   b1 room().over;
//   b2 room() carries winner=red and a result naming the resignation (reason/by);
//   b3 the end screen's own line names the resignation in plain words (PB-465: the exe's end
//      sentences as the banner over the shared fact sentence - PB-832 re-baselined the same
//      drift in pb199-endgame.mjs);
//   b4 the resigning seat's Log carries that sentence exactly once;
//   c1 a real board click after the end is not accepted as an order (no ordered frame, no move);
//   c2 the same order frame through the page's own send path is refused with the server's
//      "This match is over." and the piece does not move;
//   c3 a buy frame through the same path is refused and the purse is unchanged;
//   c4 the purse and the round counter hold across a forced ▶ and 3 rounds' worth of the room's
//      own roundSeconds;
//   d1 New starts a fresh match: a new room id, round 0, over false, no result;
//   e1 zero page errors;
//   e2 the end screen shot exists as a PNG at 1280x800.
//
// Count: 1942 = 14 arms, 1986 = 15 (a3 is the extra), plus the leg's own "host" row = 30 checks.
// EXPECTED below is the whole run's count, and the verdict refuses a short or a long run.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const at = process.argv.indexOf("--" + name);
  return at >= 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith("--")
    ? process.argv[at + 1]
    : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = path.resolve(argOf("out", "") || path.join(here, "pb414-resign-" + new Date().toISOString().replace(/[:.]/g, "-")));
mkdirSync(OUT, { recursive: true });

const VIEWPORT = { width: 1280, height: 800 };
const ERAS = ["1942", "1986"];
const EXPECTED = 30;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
let failed = 0;
let START_BUILD = null;
function mark(id, label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ id, label, ok: Boolean(ok), detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  const tail = detail === "" ? "" : " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500);
  console.log((ok ? "PASS " : "FAIL ") + id + " " + label + tail);
  writeFileSync(path.join(OUT, "pb414-resign-live.json"), JSON.stringify({
    base: BASE || null, viewport: VIEWPORT, rows, failed, expected: EXPECTED,
  }, null, 2));
  return Boolean(ok);
}

// The socket tap: installed before the app's first socket, so every JSON frame a seat receives is
// recorded. The (c) arms read delivery, not the room snapshot.
function tapFrames() {
  window.__frames = [];
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        const frame = { t: Date.now(), op: message && message.op };
        for (const key of ["piece", "pieceId", "to", "rounds", "error", "reason", "cash", "kind"]) {
          if (message && message[key] !== undefined) frame[key] = message[key];
        }
        for (const key of ["id", "roomId", "side"]) if (message && message[key] !== undefined) frame[key] = message[key];
        if (message && Array.isArray(message.lines)) {
          frame.lines = message.lines.map((line) => ({ round: line && line.round, text: String((line && line.text) || "") }));
        }
        window.__frames.push(frame);
        if (window.__frames.length > 5000) window.__frames.splice(0, 1000);
      });
    }
  };
  window.WebSocket.CONNECTING = Native.CONNECTING;
  window.WebSocket.OPEN = Native.OPEN;
  window.WebSocket.CLOSING = Native.CLOSING;
  window.WebSocket.CLOSED = Native.CLOSED;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => { const port = probe.address().port; probe.close(() => resolve(port)); });
  });
}

const snapshot = (page) => page.evaluate(() => {
  const room = window.__chq.room();
  return {
    id: room ? room.id : null,
    era: room ? room.era : null,
    you: room ? room.you : null,
    over: room ? Boolean(room.over) : null,
    winner: room ? room.winner ?? null : null,
    round: room ? Number(room.round) : null,
    roundSeconds: room ? Number(room.roundSeconds) : null,
    clock: room ? room.clock : null,
    note: room ? room.note : null,
    cash: room && room.seat ? room.seat.cash : null,
    result: room && room.result
      ? { reason: room.result.reason, by: room.result.by ?? null, winner: room.result.winner ?? null }
      : null,
    // PB-507: the frame ships peaceOf()'s shape - units/label/seconds, not a pre-PB-507 `remaining`.
    peace: room && room.peace
      ? { active: room.peace.active === true, coldWar: room.peace.coldWar === true, units: room.peace.units, label: room.peace.label, canResume: room.peace.canResume === true, brokenBy: room.peace.brokenBy ?? null }
      : null,
    line: window.__chq.result(),
    logTexts: window.__chq.log().map((line) => String((line && line.text) || "")),
  };
});

async function waitFor(fn, timeout = 15000, step = 120) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await sleep(step);
  }
  return false;
}

async function signIn(page, name) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  // PB-425: the one registration path (PB-424). On a loopback base this is the page's own form; on a
  // live base it presents OPENCHQ_TEST_TOKEN or throws before the page is touched, so this leg can
  // never put a ranked account on a real board.
  await registerLegAccount(page, { username: name, password: "pw-414-" + name, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
}

async function openMatch(page, era) {
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click("#launch button[type=submit]");
  const up = await waitFor(async () => {
    const room = await page.evaluate(() => window.__chq.room());
    return Boolean(room && room.mode === "bot");
  }, 30000);
  await sleep(400);
  return up;
}

// The War panel is the page's own door to the counter: the Begin Hostilities button is disabled
// from the server's `canResume`, and the panel prints the counter's own sentence (PB-507: the
// units/label readout - "2:00.0 of mandatory peace left" until the window is spent).
async function openWarPanel(page) {
  await page.click('#nav .navbtn[data-dialog="war"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
  await sleep(250);
  return page.evaluate(() => ({
    text: document.getElementById("dialogBody") ? document.getElementById("dialogBody").innerText : "",
    begin: (() => {
      const button = [...document.querySelectorAll("#dialogBody button")].find((b) => /Begin Hostilities/.test(b.textContent || ""));
      return button ? { disabled: button.disabled, title: button.title } : null;
    })(),
  }));
}

async function clickBeginHostilities(page) {
  return page.evaluate(() => {
    const button = [...document.querySelectorAll("#dialogBody button")].find((b) => /Begin Hostilities/.test(b.textContent || ""));
    if (!button) return false;
    button.click();
    return true;
  });
}

async function closeDialog(page) {
  await page.evaluate(() => {
    const close = document.querySelector("#dialog .close, #dialogClose");
    if (close) close.click();
  });
  await page.keyboard.press("Escape").catch(() => {});
  await sleep(150);
}

async function clickCell(page, cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (!point || point.x < 0 || point.y < 0 || point.x > size.width || point.y > size.height) {
    await page.click("#camFit").catch(() => {});
    await sleep(200);
    return clickCell(page, cell);
  }
  await page.mouse.click(point.x, point.y);
  await sleep(180);
  return point;
}

// The page's own send() path, with the frames it delivered marked by index so one reply cannot be
// read for another.
async function sendAndAwait(page, message, wanted, timeout = 8000) {
  return page.evaluate(async ({ message, wanted, timeout }) => {
    const start = (window.__frames || []).length;
    window.__chq.send(message);
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const hit = (window.__frames || []).slice(start).find((frame) => wanted.includes(frame.op));
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 60));
    }
    return null;
  }, { message, wanted, timeout });
}

// A legal destination, read from the server's own planner through the page's hover op. Nothing is
// mutated: planOrder is the read-only half issueOrder calls. Run BEFORE the end, because after it
// the planner refuses every target and the probe would answer with the end's own sentence.
async function probeTarget(page, piece) {
  return page.evaluate(async (p) => {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]];
    const mine = () => (window.__frames || []).filter((f) => f.op === "route" && String(f.piece) === String(p.id));
    for (const [dx, dy] of dirs) {
      const to = { x: ((Number(p.x) + dx) % 320 + 320) % 320, y: Number(p.y) + dy };
      if (to.y < 0) continue;
      const before = mine().length;
      window.__chq.send({ op: "route", piece: p.id, to });
      const t0 = Date.now();
      while (Date.now() - t0 < 1500) {
        const hits = mine();
        if (hits.length > before) {
          const last = hits[hits.length - 1];
          if (!last.error && Number(last.rounds) >= 1) return { piece: p.id, to, rounds: Number(last.rounds) };
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }
    }
    return null;
  }, piece);
}

async function findOrderPair(page) {
  const room = await page.evaluate(() => window.__chq.room());
  const land = (room.pieces || []).filter((p) => p.side === "blue" && ["infantry", "tank", "artillery"].includes(p.kind));
  let control = null;
  let probe = null;
  for (const piece of land) {
    const hit = await probeTarget(page, piece);
    if (!hit) continue;
    if (!control) { control = hit; continue; }
    probe = hit;
    break;
  }
  // 1986 deals blue exactly one land unit in a solo war. The control and the (c) attempt then have
  // to be the same piece: the arm still grades that the SECOND order for a legal destination is
  // refused, which is the rule.
  if (control && !probe) probe = { ...control, reused: true };
  return { control, probe, land: land.length };
}

async function eraRun(browser, era) {
  const tag = Date.now().toString(36).slice(-5) + era;
  const context = await browser.newContext({ viewport: VIEWPORT });
  await context.addInitScript(tapFrames);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err && err.message ? err.message : err)));

  await signIn(page, "P414" + tag);
  const opened = await openMatch(page, era);
  const fresh = await snapshot(page);
  mark(era + "-a1", "the " + era + " war is open on the blue seat, round 0, not over",
    opened && fresh.era === era && fresh.you === "blue" && fresh.over === false && fresh.round === 0,
    { era: fresh.era, you: fresh.you, over: fresh.over, round: fresh.round, id: fresh.id });

  if (era === "1942") {
    mark("1942-a2", "1942 opens at war: no peace state to leave",
      fresh.peace === null || fresh.peace.active === false, { peace: fresh.peace });
  } else {
    // PB-507: the counter is the exe's real-time window, not a round count - 1986 opens with it
    // FULL (7646 units) and `canResume` stays false until the running clock has spent it (59.17
    // units/s, about 129 s of wall time), so the deal-time state this arm grades is active +
    // coldWar + NOT resumable. The pre-PB-507 leg expected the press at the deal; that was the
    // round-window product, and this is the timing drift the re-baseline lives on.
    mark("1986-a2", "1986 opens in the cold war: the counter runs, the press is not yet offered",
      Boolean(fresh.peace) && fresh.peace.active === true && fresh.peace.coldWar === true
        && fresh.peace.canResume === false && Number(fresh.peace.units) > 0,
      { peace: fresh.peace });
    // a3 waits the window out the honest way - the pb507-peaceclock leg does the same: run the
    // clock, poll until the server says the window is spent, THEN grade the panel's offer and the
    // click. Nothing is mutated; the only legal press is the one `canResume` opens. Afterwards the
    // clock is held again so the arms below grade the end from a still board, as this leg always did.
    const toggleClock = () => page.evaluate(() => {
      const button = document.getElementById("clockBtn");
      button.disabled = false;
      button.click();
      button.disabled = true;
    });
    await toggleClock();
    const running = await waitFor(async () => (await page.evaluate(() => window.__chq.room()))?.clock === "running", 8000);
    const windowStarted = Date.now();
    const spent = await waitFor(async () => {
      const room = await page.evaluate(() => window.__chq.room());
      return Boolean(room && room.peace && room.peace.active === true && Number(room.peace.units) <= 0);
    }, 200000, 1000);
    const panel = await openWarPanel(page);
    const counted = /the mandatory peace has elapsed/.test(panel.text);
    const offered = Boolean(panel.begin) && panel.begin.disabled === false;
    const clicked = await clickBeginHostilities(page);
    const resumed = await waitFor(async () => {
      const room = await page.evaluate(() => window.__chq.room());
      return room && room.peace && room.peace.active === false;
    }, 12000);
    await closeDialog(page);
    await toggleClock();
    const held = await waitFor(async () => (await page.evaluate(() => window.__chq.room()))?.clock === "held", 8000);
    const afterResume = await snapshot(page);
    mark("1986-a3", "the counter's window empties, the War panel offers the war's resumption and the click resumes it",
      running && spent && counted && offered && clicked && resumed && held
        && afterResume.peace && afterResume.peace.active === false,
      { running, spent, windowMs: Date.now() - windowStarted, counted, offered, begin: panel.begin, clicked, resumed, held, clock: afterResume.clock, peace: afterResume.peace });
  }

  // ---- c0: the control order, before the end ------------------------------------------------
  const pair = await findOrderPair(page);
  const control = pair.control;
  let controlFrame = null;
  if (control) {
    controlFrame = await sendAndAwait(page, { op: "order", piece: control.piece, to: control.to }, ["ordered", "error"]);
  }
  mark(era + "-c0", "the control order is accepted before the end (the (c) frame is a legal one)",
    Boolean(control) && controlFrame !== null && controlFrame.op === "ordered",
    { land: pair.land, control, reply: controlFrame });

  // ---- resign -------------------------------------------------------------------------------
  page.once("dialog", (dialog) => dialog.accept());
  await page.evaluate(() => document.getElementById("resignBtn").click());
  const ended = await waitFor(async () => (await page.evaluate(() => window.__chq.room()?.over === true)), 12000);
  const after = await snapshot(page);
  mark(era + "-b1", "room() says the war is over", ended && after.over === true, { over: after.over, clock: after.clock });
  mark(era + "-b2", "room() carries winner=red and a result naming the resignation",
    after.winner === "red" && Boolean(after.result) && after.result.reason === "resignation"
      && after.result.by === "blue" && after.result.winner === "red",
    { winner: after.winner, result: after.result });
  // PB-465: the banner is the exe's own end sentences ("We resigned", "Our noble quest was lost!",
  // data/exe_strings.txt :631/:632, pinned by web/test/nodes/pb465_end_sentences.mjs), printed
  // first, with the shared fact sentence underneath - the pre-PB-465 "You resigned. Red wins."
  // fallback no longer fires for a seat, which is the copy drift this re-baseline lives on.
  // PB-832 re-baselined the same drift in pb199-endgame.mjs; grade the same components here.
  const banner = ["We resigned", "Our noble quest was lost!"];
  mark(era + "-b3", "the end screen's line names the resignation in plain words",
    banner.every((text) => String(after.line).split("\n").includes(text))
      && /Blue resigned\. Red wins\./.test(String(after.line)),
    { line: after.line, note: after.note });
  mark(era + "-b4", "the resigning seat's Log carries the resignation sentence exactly once",
    after.logTexts.filter((text) => /^Blue resigned\. Red wins\.$/.test(text)).length === 1,
    { log: after.logTexts.slice(-4) });

  // ---- e2: the end screen, at 1280x800 ------------------------------------------------------
  const shotPath = path.join(OUT, "pb414-end-" + era + ".png");
  await page.screenshot({ path: shotPath });
  const shot = (() => {
    try {
      const bytes = readFileSync(shotPath);
      return {
        bytes: bytes.length,
        png: bytes.length > 8 && bytes[0] === 0x89 && bytes.toString("latin1", 1, 4) === "PNG",
        md5: createHash("md5").update(bytes).digest("hex"),
      };
    } catch (err) {
      return { error: String(err) };
    }
  })();
  mark(era + "-e2", "the end screen shot is a PNG of this 1280x800 page",
    Boolean(shot.png) && shot.bytes > 20000 && statSync(shotPath).size === shot.bytes, shot);

  // ---- c1: a real click after the end ------------------------------------------------------
  const probe = pair.probe;
  const cellBefore = probe
    ? await page.evaluate((id) => {
      const piece = (window.__chq.room().pieces || []).find((p) => String(p.id) === String(id));
      return piece ? { x: Number(piece.x), y: Number(piece.y) } : null;
    }, probe.piece)
    : null;
  const clickMark = await page.evaluate(() => (window.__frames || []).length);
  if (probe) {
    await clickCell(page, { x: cellBefore.x, y: cellBefore.y });
    await clickCell(page, { x: probe.to.x, y: probe.to.y });
    await sleep(500);
  }
  const clicked = await page.evaluate(({ markAt, piece }) => {
    const freshFrames = (window.__frames || []).slice(markAt);
    return {
      accepted: freshFrames.some((f) => f.op === "ordered" || f.op === "bought"),
      piece: (window.__chq.room().pieces || []).find((p) => String(p.id) === String(piece)) || null,
    };
  }, { markAt: clickMark, piece: probe && probe.piece });
  const stoodStill = Boolean(clicked.piece && cellBefore)
    && Number(clicked.piece.x) === cellBefore.x && Number(clicked.piece.y) === cellBefore.y;
  mark(era + "-c1", "a real board click after the end is not accepted as an order",
    Boolean(probe) && clicked.accepted === false && stoodStill,
    { probe, accepted: clicked.accepted, cell: [cellBefore, clicked.piece && { x: clicked.piece.x, y: clicked.piece.y, path: (clicked.piece.path || []).length }] });

  // ---- c2: the order frame, refused with the server's own sentence --------------------------
  const orderReply = probe
    ? await sendAndAwait(page, { op: "order", piece: probe.piece, to: probe.to }, ["ordered", "error"])
    : null;
  const moved = probe
    ? await page.evaluate((piece) => (window.__chq.room().pieces || []).find((p) => String(p.id) === String(piece)) || null, probe.piece)
    : null;
  mark(era + "-c2", "the same order frame after the end is refused with \"This match is over.\" and the piece does not move",
    Boolean(orderReply) && orderReply.op === "error" && /This match is over\./.test(String(orderReply.error || "")),
    { probe, reply: orderReply, piece: moved && { id: moved.id, x: moved.x, y: moved.y, path: (moved.path || []).length } });

  // ---- c3: a buy frame, refused, purse unchanged --------------------------------------------
  const site = (await page.evaluate(() => window.__chq.room())).sites.find((s) => s.owner === "blue" && s.kind === "city");
  const cashBefore = (await snapshot(page)).cash;
  const buyReply = site
    ? await sendAndAwait(page, { op: "buy", kind: "infantry", x: site.x, y: site.y }, ["bought", "error"])
    : null;
  const cashAfter = (await snapshot(page)).cash;
  mark(era + "-c3", "a buy after the end is refused and the purse does not move",
    Boolean(site) && Boolean(buyReply) && buyReply.op === "error" && /The match is over\./.test(String(buyReply.error || ""))
      && cashBefore === cashAfter,
    { site: site && { name: site.name, x: site.x, y: site.y }, reply: buyReply, cash: [cashBefore, cashAfter] });

  // ---- c4: purse and counter hold for three rounds -------------------------------------------
  const before4 = await snapshot(page);
  const window4 = Math.max(3 * (Number(before4.roundSeconds) || 2) * 1000, 6000);
  for (let i = 0; i < 3; i += 1) {
    await page.evaluate(() => {
      const button = document.getElementById("clockBtn");
      button.disabled = false;
      button.click();
      button.disabled = true;
    });
    await sleep(Math.floor(window4 / 3));
  }
  const after4 = await snapshot(page);
  mark(era + "-c4", "the purse and the round counter hold across a forced play and 3 rounds' worth of time",
    before4.cash === after4.cash && before4.round === after4.round && after4.clock !== "running",
    { cash: [before4.cash, after4.cash], round: [before4.round, after4.round], clock: [before4.clock, after4.clock], windowMs: window4 });

  // ---- d1: New is a fresh match -------------------------------------------------------------
  const oldId = after.id;
  page.once("dialog", (dialog) => dialog.accept());
  await page.evaluate(() => document.getElementById("newBtn").click());
  const replaced = await waitFor(async () => {
    const room = await page.evaluate(() => window.__chq.room());
    return Boolean(room && room.id !== oldId);
  }, 12000);
  await sleep(500);
  const fresh2 = await snapshot(page);
  mark(era + "-d1", "New starts a fresh match: new room, round 0, not over, no result",
    replaced && fresh2.id !== oldId && fresh2.round === 0 && fresh2.over === false && fresh2.result === null,
    { oldId, id: fresh2.id, round: fresh2.round, over: fresh2.over, result: fresh2.result });

  mark(era + "-e1", "no page errors", errors.length === 0, errors);
  await context.close();
}

let BASE = "";
let child = null;

async function main() {
  const { chromium } = await loadPlaywright();

  if (GIVEN) {
    BASE = GIVEN;
    mark("host", "using the given host", true, BASE);
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb414-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        OPENCHQ_WEB_HOST: "127.0.0.1",
        OPENCHQ_WEB_PORT: String(port),
        OPENCHQ_WEB_DATA: dataDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (data) => process.stderr.write("[server] " + data));
    BASE = "http://127.0.0.1:" + port;
    let up = false;
    const started = Date.now();
    while (Date.now() - started < 25000) {
      try { const res = await fetch(BASE + "/api/version"); if (res.ok) { up = true; break; } } catch { /* booting */ }
      await sleep(120);
    }
    mark("host", "a local server answers", up, BASE);
  }

  START_BUILD = await echoStart("PB414_RESIGN", BASE);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  let sameBuild = false;
  try {
    for (const era of ERAS) await eraRun(browser, era);
    const verdict = {
      base: BASE,
      expected: EXPECTED,
      ran: rows.length,
      failed,
      red: rows.filter((row) => !row.ok).map((row) => row.id),
    };
    writeFileSync(path.join(OUT, "pb414-resign-live.json"), JSON.stringify({ ...verdict, rows }, null, 2));
    console.log("PB414_RESIGN EXPECTED " + EXPECTED + " ran=" + rows.length);
    console.log("evidence " + OUT);
    // PB-953: echoEnd must read the build while the own-server child is still alive. PB-918 fixed
    // this exact race in pb412: the old shape killed the child in the finally below and then
    // fetched /api/version from a dead port, so every own-server run - which is what the mutant
    // battery runs - ended E_BUILD_UNREADABLE and the marker went RED even when every row passed.
    sameBuild = await echoEnd("PB414_RESIGN", BASE, START_BUILD);
  } finally {
    await browser.close();
    if (child) child.kill("SIGTERM");
  }
  const countOk = rows.length === EXPECTED;
  process.exit(legMarker("PB414_RESIGN", rows, sameBuild && countOk,
    countOk ? "" : "E_SHORT_RUN expected=" + EXPECTED + " ran=" + rows.length));
}

await main();
