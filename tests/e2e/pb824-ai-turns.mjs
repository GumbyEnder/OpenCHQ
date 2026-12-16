// PB-824 page leg: the AI opponent actually PLAYS its turns on the build under test.
//
//   node tests/e2e/pb824-ai-turns.mjs --url=https://openchq-web-production.up.railway.app --expect=8ba70dc
//   node tests/e2e/pb824-ai-turns.mjs                      # starts its own server at this tree's HEAD
//   node tests/e2e/pb824-ai-turns.mjs --rounds=20 --speed=4 --out=<dir>
//
// The defect this pins: every turn the bot takes is invisible to a seat-level test. The node suite
// drives bot.mjs directly, so a wiring break between "the clock ticks" and "the AI pass runs" - the
// guard in bot.mjs, the lobby's level stamp, the tick's call site - ships green. This leg plays a
// real 1942 war as Blue against COL. BUCK ZEAL (3) and measures the OPPONENT's behaviour off the
// seat's own wire: if red never moves, never orders and never grows, the AI is not playing.
//
// Measurement, stated once (AC1 names four numbers; these are the four definitions):
//   * visible red per round - enemy pieces in the seat's own view (room().pieces) at that round's
//     edge. 1942 is not the concealed era, but view.mjs gates enemy pieces on sight in every era,
//     so this is literally "red units the Blue seat can SEE", which is what the card asks.
//   * moved - distinct red piece ids whose (x,y) changed between two consecutive samples. A step is
//     the server's own evidence that the piece was given a destination.
//   * ordered - walking SPELLS, not rounds: an order is counted when a piece opens a spell (a route
//     appears where there was none, or the piece takes a step while it had none) and the spell is
//     closed again only after a sample in which the piece neither held a route nor moved. A unit
//     walking a four-cell route is ONE order, not four, and a one-cell order whose plan is spent
//     inside one tick at these speeds still counts: its step is the evidence, and a step with no
//     order is impossible on this board. (A re-target mid-walk is one spell, which is an undercount
//     against the server's own op log and is stated as such.)
//   * sight/threat lines - Log lines this seat received carrying tag spotted|threat|serious or a
//     key of the form sight:*. Those are the two crisis classes the AI's activity produces.
//
// The sampler runs INSIDE the page (window.__pb824, one read every 60 ms), not in a Node poll loop:
// a round is 1.6 s at speed 4 and a route can appear and be eaten between two roundtrips.
//
// Modes are labelled beside the counts because they are not comparable: a --url run grades the
// host it names (pinned by CHQ_EXPECT), a tree-mode run starts this worktree's server with
// OPENCHQ_COMMIT set to this tree's HEAD and pins that same short sha. Tree mode exists so the
// mutant (bot pass disabled) can red this leg without any product byte reaching a host.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinOrExit } from "./pin.mjs";
import { legVerdict, reportLegVerdict } from "./legverdict.mjs";

const LEG = "pb824-ai-turns.mjs";
const EXPECTED = 10; // host, war open, clock+speed, round 0, round 20, rise, moves, orders, log, errors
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

const GIVEN = (argOf("url", process.env.CHQ_BASE || process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const ROUNDS = Math.max(1, Number(argOf("rounds", "20")) || 20);
const SPEED = Math.min(6, Math.max(1, Number(argOf("speed", "4")) || 4));
const ERA = "1942";
const SIDE = "blue";
const LEVEL = "3"; // COL. BUCK ZEAL - the lobby's shipped default, and the level the card names
const OUT = evidenceDir("pb824-ai-turns", argOf("out"));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const rows = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  rows.push({ label, ok: Boolean(ok), detail: text.slice(0, 2000) });
  console.log((ok ? "PASS " : "FAIL ") + label + (text ? " — " + text.slice(0, 400) : ""));
}

function treeHead() {
  try {
    return execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function treeDirty() {
  try {
    return execFileSync("git", ["-C", root, "status", "--porcelain"], { encoding: "utf8" })
      .split("\n").filter((line) => line.trim()).length;
  } catch {
    return -1;
  }
}

let BASE = "";
let child = null;
let mode = GIVEN ? "live" : "tree";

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

// The clock and the speed are absolute OPS, never the page's toggle buttons (PB-756/PB-756b): the
// toggle picks which op to send from the page's own shadow of the room, so a click composed against
// a stale "held" can still land as the opposite op. {op:"run"}/{op:"speed",speed:N} cannot be read
// wrong, and each confirmation reads the SERVER's state twice with a gap.
const CLOCK_OP = { running: "run", held: "hold" };

async function readRoom(page) {
  return page.evaluate(() => window.__chq.room());
}

async function setClock(page, want) {
  const op = CLOCK_OP[want];
  let clock = String((await readRoom(page)).clock);
  for (let tries = 1; tries <= 8; tries++) {
    if (clock !== want) {
      await page.evaluate((message) => window.__chq.send(message), { op });
      await sleep(250);
    }
    const first = String((await readRoom(page)).clock);
    if (first !== want) { clock = first; continue; }
    await sleep(350);
    clock = String((await readRoom(page)).clock);
    if (clock === want) return { ok: true, want, op, tries };
  }
  return { ok: false, want, op, tries: 8, clock };
}

async function setSpeed(page, want) {
  let speed = Number((await readRoom(page)).speed);
  for (let tries = 1; tries <= 12; tries++) {
    if (speed !== want) {
      await page.evaluate((message) => window.__chq.send(message), { op: "speed", speed: want });
      await sleep(350);
    }
    const first = Number((await readRoom(page)).speed);
    if (first !== want) { speed = first; continue; }
    await sleep(400);
    speed = Number((await readRoom(page)).speed);
    if (speed === want) return { ok: true, want, speed, tries };
  }
  return { ok: false, want, speed, tries: 12 };
}

// The sampler: one read of the seat's view every 60 ms, kept in the page. `red` is every enemy piece
// the seat can see with the two facts the arms grade (where it is, and whether a route is live).
const INSTALL_SAMPLER = () => {
  const store = { samples: [], startedAt: Date.now() };
  window.__pb824 = store;
  store.timer = setInterval(() => {
    const room = window.__chq && window.__chq.room();
    if (!room || !Array.isArray(room.pieces)) return;
    const red = [];
    for (const piece of room.pieces) {
      if (!piece || piece.side === room.you) continue;
      red.push({
        id: String(piece.id),
        x: Number(piece.x),
        y: Number(piece.y),
        route: Array.isArray(piece.path) ? piece.path.length : 0,
      });
    }
    store.samples.push({ t: Date.now(), round: Number(room.round), clock: String(room.clock), red });
  }, 60);
};

// Fold one run's samples into the four AC1 numbers plus the series the report quotes.
function reduce(samples) {
  const moved = new Set();
  const spells = new Set(); // "<id>#<n>": one walking spell == one order
  const newIds = new Set();
  const byRound = new Map(); // round -> last sample's visible red count
  const prev = new Map();
  const open = new Map(); // id -> {spell, movedSince, routeSince}
  let firstSample = null;
  let width = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample.round)) continue;
    if (!firstSample) firstSample = sample;
    byRound.set(sample.round, sample.red.length);
    if (sample.red.length > width) width = sample.red.length;
    for (const piece of sample.red) {
      const before = prev.get(piece.id);
      const stepped = Boolean(before) && (before.x !== piece.x || before.y !== piece.y);
      if (!before && sample !== firstSample) newIds.add(piece.id);
      if (stepped) moved.add(piece.id);
      const live = open.get(piece.id);
      if (!live) {
        // Opening a spell: a route the last sample did not have, or a step with no route to read.
        if (piece.route > 0 || (stepped && piece.route === 0)) {
          const spell = piece.id + "#" + (spells.size + 1);
          spells.add(spell);
          open.set(piece.id, { spell, route: piece.route, moved: stepped });
        }
      } else if (piece.route > 0 || stepped) {
        live.route = piece.route;
        live.moved = live.moved || stepped;
      } else if (before && live.route === 0 && !stepped) {
        // Two samples in a row with no route and no step: the spell is over. The NEXT order is a
        // separate one, which is the whole point of closing here rather than counting rounds.
        open.delete(piece.id);
      }
      prev.set(piece.id, piece);
    }
    // A piece that left sight closes nothing: its order may still be walking out of view, and a
    // later re-entry must not read as a fresh order.
  }
  const rounds = [...byRound.keys()].sort((a, b) => a - b);
  const series = rounds.map((round) => ({ round, red: byRound.get(round) }));
  return {
    series,
    redFirst: series.length ? series[0].red : 0,
    redLast: series.length ? series[series.length - 1].red : 0,
    redPeak: width,
    movedIds: [...moved].sort(),
    orders: spells.size,
    orderSpells: [...spells],
    newIds: [...newIds].sort(),
    samples: samples.length,
  };
}

const SIGHT_KEY = /^sight:/;
const SIGHT_TAGS = new Set(["spotted", "threat", "serious"]);

let summary = { leg: LEG, era: ERA, side: SIDE, level: LEVEL, rounds: ROUNDS, speed: SPEED, out: OUT };

async function main() {
  // ---- the host under test ---------------------------------------------------------------
  let pinned = "";
  if (GIVEN) {
    BASE = GIVEN;
    mode = "live";
    pinned = process.env.CHQ_EXPECT || argOf("expect", "");
  } else {
    mode = "tree";
    const head = treeHead();
    if (!head) throw new Error("tree mode needs a git checkout: `git rev-parse HEAD` answered nothing");
    pinned = argOf("expect", "") || head;
    process.env.CHQ_EXPECT = pinned; // pinOrExit reads the env first; one literal for the whole run
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb824-"));
    const env = {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
      OPENCHQ_COMMIT: head,
    };
    child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    let up = false;
    while (Date.now() - started < 30000) {
      try { const res = await fetch(BASE + "/api/version"); if (res.ok) { up = true; break; } } catch { /* booting */ }
      await sleep(120);
    }
    if (!up) throw new Error("the local server did not answer /api/version within 30 s");
  }
  summary.base = BASE;
  summary.mode = mode;
  summary.pinned = pinned;
  summary.tree = { head: treeHead(), dirty: treeDirty() };
  console.log("mode " + mode + " base " + BASE + " pin " + (pinned || "(absent)"));

  const served = await pinOrExit(BASE, LEG);
  const version = await (await fetch(BASE + "/api/version")).json();
  summary.served = version;
  mark("the host under test serves the build this leg grades", Boolean(served && version && version.commit),
    { mode, base: BASE, served: version && version.short, pinned, tree: summary.tree });

  // ---- the war ---------------------------------------------------------------------------
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  let page = null;
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
    // A confirm() auto-dismisses in Playwright: accept by default so a quit/new door cannot hang.
    page.on("dialog", (dialog) => dialog.accept());

    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    const tag = Date.now().toString(36).slice(-8);
    await registerLegAccount(page, { username: "ai" + tag, password: "pw-ai-" + tag, base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    summary.user = "ai" + tag;

    // A previous war (a rerun in the same context) would keep this account in a room: leave first.
    if (await readRoom(page)) {
      await page.click("#quitBtn").catch(() => {});
      await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
    }
    await page.selectOption('#launch select[name="era"]', ERA);
    await page.selectOption('#launch select[name="side"]', SIDE);
    await page.selectOption('#launch select[name="level"]', LEVEL).catch(() => {});
    const lobbyLevel = await page.evaluate(() => {
      const select = document.querySelector('#launch select[name="level"]');
      return select ? String(select.value) : null;
    });
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(
      (era) => window.__chq.room() && String(window.__chq.room().era) === era,
      ERA,
      { timeout: 30000, polling: 100 }
    );
    const opened = await readRoom(page);
    summary.opened = { id: opened.id, era: opened.era, you: opened.you, round: opened.round, clock: opened.clock, level: opened.opponentLevel ?? null };
    mark("a solo " + ERA + " war is open as " + SIDE + " against the AI at L" + LEVEL,
      Boolean(opened.id) && String(opened.era) === ERA && String(opened.you) === SIDE &&
        lobbyLevel === LEVEL && (opened.opponentLevel === undefined || opened.opponentLevel === null || Number(opened.opponentLevel) === Number(LEVEL)),
      summary.opened);

    // Round 0, before the clock is released: the opening red pieces are already in sight or not.
    await page.evaluate(INSTALL_SAMPLER);
    await sleep(250);

    const speedSet = await setSpeed(page, SPEED);
    const released = await setClock(page, "running");
    summary.speed = speedSet;
    summary.released = released;
    mark("the clock runs and the war is at speed " + SPEED + " (the clock released, asserted)",
      speedSet.ok && released.ok, { speed: speedSet, clock: released });

    // ---- play to the round the card names --------------------------------------------------
    const perRound = (SPEED === 6 ? 0.6 : SPEED === 5 ? 1 : SPEED === 4 ? 1.6 : SPEED === 3 ? 2.4 : SPEED === 2 ? 3.5 : 5);
    const deadline = Date.now() + Math.ceil(ROUNDS * perRound * 1000) + 45000;
    let last = 0;
    while (Date.now() < deadline) {
      const room = await readRoom(page);
      if (!room) break;
      last = Number(room.round);
      if (room.over) break;
      if (last >= ROUNDS) break;
      await sleep(200);
    }
    const heldForRead = await setClock(page, "held");
    const finalRoom = await readRoom(page);
    summary.held = heldForRead;
    summary.lastRound = last;

    const samples = await page.evaluate(() => {
      const store = window.__pb824;
      if (!store) return [];
      clearInterval(store.timer);
      return store.samples;
    });
    const log = await page.evaluate(() => window.__chq.log());
    const reduced = reduce(samples);

    const firstRound = reduced.series.length ? reduced.series[0].round : null;
    mark("round 0 is on the board with red units the seat can see",
      firstRound === 0 && reduced.redFirst > 0,
      { round: firstRound, redVisible: reduced.redFirst, samples: reduced.samples });
    mark("the war played to round " + ROUNDS, last >= ROUNDS,
      { lastRound: last, over: Boolean(finalRoom && finalRoom.over), held: heldForRead.ok });

    mark("the number of red units visible rises over the run", reduced.redLast > reduced.redFirst,
      { from: reduced.redFirst, to: reduced.redLast, peak: reduced.redPeak, newIds: reduced.newIds.length,
        series: reduced.series.map((row) => row.round + ":" + row.red).join(" ") });
    mark("red made at least 5 moves", reduced.movedIds.length >= 5,
      { moved: reduced.movedIds.length, ids: reduced.movedIds });
    mark("red placed at least 10 orders", reduced.orders >= 10,
      { orders: reduced.orders, spells: reduced.orderSpells.length, walked: reduced.movedIds.length });

    const sightLines = log.filter((line) => SIGHT_TAGS.has(String(line && line.tag || "")) || SIGHT_KEY.test(String(line && line.key || "")));
    mark("threat or sight log lines appeared", sightLines.length > 0,
      { lines: sightLines.length, sample: sightLines.slice(-3).map((line) => (line.tag || "") + " r" + line.round + " " + line.text) });

    mark("no page error during the run", pageErrors.length === 0, pageErrors.slice(0, 5));

    summary.reduced = reduced;
    summary.sight = { count: sightLines.length, sample: sightLines.slice(-6).map((line) => ({ tag: line.tag || null, key: line.key || null, round: line.round, text: line.text })) };
    summary.log = { lines: log.length, last: log.slice(-6).map((line) => "r" + line.round + " " + line.text) };
    summary.pageErrors = pageErrors;
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }

  summary.rows = rows;
  summary.failed = failed;
  summary.endedAt = new Date().toISOString();
  writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  console.log("summary " + path.join(OUT, "summary.json"));
  const verdict = legVerdict({ results: rows, failed, expected: EXPECTED });
  process.exit(reportLegVerdict("pb824-ai-turns", verdict));
}

try {
  await main();
} catch (err) {
  mark("run threw", false, String(err && err.stack ? err.stack : err));
  summary.rows = rows;
  summary.failed = failed;
  summary.error = String(err && err.stack ? err.stack : err);
  writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  console.log("summary " + path.join(OUT, "summary.json"));
  const verdict = legVerdict({ results: rows, failed, thrown: err, expected: EXPECTED });
  process.exit(reportLegVerdict("pb824-ai-turns", verdict));
}
