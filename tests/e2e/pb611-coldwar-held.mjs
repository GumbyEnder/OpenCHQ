// PB-611 page leg (PM 13668 arms 1+2): a 2023 cold war dealt HELD, handed over before any press,
// must carry the computer's setup army into the taker's own seat frame.
//
//   node tests/e2e/pb611-coldwar-held.mjs --url=<base> [--out=<dir>]
//   tests/e2e/live-with-token.sh --url=https://openchq-web-production.up.railway.app \
//     --expect=<sha> -- node tests/e2e/pb611-coldwar-held.mjs
//
// THE ARMS, all read from the page the player sees (window.__chq.room()):
//   1  a fresh 2023 solo room is dealt with the clock HELD, round 0, and its 5:00 cold war intact;
//      nothing is pressed and no order is sent - the state the PM's run was in;
//   2  Solo to Two-Player from that untouched room: B's own frame carries red pieces (count > 0)
//      and the clock is still held, so the second human is not handed an empty seat;
//   3  zero page errors.
//
// A's frame cannot be used to count red's army: p.31 hides enemy troops during peacetime (that is
// why arm 1 is a clock/window read, and why the count is taken from B's frame after the handover).
// The leg prints A's red count as evidence of that gate, not as a failure.

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || process.env.CHQ_BASE || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb611-coldwar-held", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail: detail === undefined ? "" : String(detail).slice(0, 900) });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + (detail === undefined ? "" : String(detail).slice(0, 400)));
}

let BASE = "";
let child = null;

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

async function startServer(port, dataDir) {
  child = spawn(process.execPath, ["web/server/main.mjs"], {
    cwd: root,
    env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const started = Date.now();
  while (Date.now() - started < 20000) {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/api/version");
      if (res.ok) return;
    } catch { /* still booting */ }
    await sleep(120);
  }
  throw new Error("the server did not answer on " + port);
}

const roomOf = (page) => page.evaluate(() => window.__chq.room());
const redsIn = (room) => (room && room.pieces ? room.pieces.filter((piece) => piece && piece.side === "red").length : -1);

async function signIn(page, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const haveForm = await page.evaluate(() => Boolean(document.querySelector("#register input[name=username]")));
  if (!haveForm) {
    await page.fill("#login input[name=username]", name);
    await page.fill("#login input[name=password]", password);
    await page.click("#login button[type=submit]");
  } else {
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", password);
    await page.click("#register button[type=submit]");
  }
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
}

async function openSoloWar(page, era = "2023") {
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click("#launch button[type=submit]");
  await page.waitForFunction(() => {
    const room = window.__chq.room();
    return Boolean(room) && room.mode === "bot" && room.blue && room.blue.kind === "human" &&
      room.red && room.red.kind === "bot";
  }, null, { timeout: 30000, polling: 100 });
  return roomOf(page);
}

function peaceSeconds(room) {
  const seconds = Number(room && room.peace && room.peace.seconds);
  return Number.isFinite(seconds) ? seconds : null;
}

async function main() {
  const { chromium } = await loadPlaywright();
  let dataDir = "";
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb611-held-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }
  mark("a server answers", true, BASE);
  const version = await (await fetch(BASE + "/api/version", { cache: "no-store" })).json();
  mark("the server names its literal", Boolean(version && version.commit), JSON.stringify(version));

  const browser = await chromium.launch({ headless: true });
  const run = Date.now().toString(36).slice(-6);
  const errors = [];
  const contexts = [];
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + ".png") });
  try {
    const ctxA = await browser.newContext({ viewport: VIEWPORT });
    const ctxB = await browser.newContext({ viewport: VIEWPORT });
    contexts.push(ctxA, ctxB);
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    for (const [who, page] of [["A", a], ["B", b]]) {
      page.on("pageerror", (err) => errors.push(who + ": " + String((err && err.message) || err)));
    }

    const nameA = "P611a" + run;
    const nameB = "P611b" + run;
    await signIn(a, nameA, "pw-a-" + run);

    // ---- 1. the deal: held clock, round 0, the 5:00 cold war intact ---------------------------
    const opened = await openSoloWar(a, "2023");
    const seconds = peaceSeconds(opened);
    mark("1: the 2023 room is dealt with the clock HELD at round 0",
      opened.clock === "held" && Number(opened.round) === 0,
      "clock " + opened.clock + " round " + opened.round);
    mark("1: the mandatory cold war is intact (5:00 window, not running)",
      opened.peace?.active === true && seconds !== null && seconds > 295,
      "peace " + JSON.stringify(opened.peace));
    mark("1: A's own frame does not reveal red's army (p.31 peacetime fog, not a failure)",
      redsIn(opened) === 0, "A frame red pieces " + redsIn(opened));
    await shot(a, "s1-2023-held");

    // ---- 2. hand over from that untouched room -------------------------------------------------
    await b.bringToFront();
    await signIn(b, nameB, "pw-b-" + run);
    await a.bringToFront();
    await a.evaluate((user) => window.__chq.soloToTwo(user), nameB);
    await b.waitForFunction(() => /computer's side/.test(document.querySelector("#invites")?.textContent || ""),
      null, { timeout: 20000 });
    await b.evaluate(() => document.querySelector("#invites .invite button").click());
    await a.waitForFunction(() => window.__chq.room()?.mode === "human", null, { timeout: 30000, polling: 100 });
    await b.evaluate(() => window.__chq.send({ op: "sync" })).catch(() => {});
    const reds = await b
      .waitForFunction(() => {
        const room = window.__chq.room();
        return Boolean(room) && room.you === "red" && Array.isArray(room.pieces) &&
          room.pieces.some((piece) => piece && piece.side === "red");
      }, null, { timeout: 20000, polling: 150 })
      .then(() => true)
      .catch(() => false);
    const roomB = await roomOf(b);
    mark("2: the taker holds red in the same room",
      roomB.you === "red" && roomB.mode === "human",
      "you " + roomB.you + " mode " + roomB.mode + " room " + (opened.id === roomB.id ? "same" : "DIFFERENT"));
    mark("2: B's own frame carries red pieces after a handover with no order and no press",
      reds === true && redsIn(roomB) > 0,
      "B frame red pieces " + redsIn(roomB) + " round " + roomB.round + " clock " + roomB.clock);
    mark("2: the clock is still held and the round is still 0 after the handover",
      roomB.clock === "held" && Number(roomB.round) === 0,
      "clock " + roomB.clock + " round " + roomB.round);
    mark("2: the cold war is still at 5:00 (the handover spent none of it)",
      peaceSeconds(roomB) !== null && peaceSeconds(roomB) > 295,
      "peace seconds " + peaceSeconds(roomB));
    await shot(b, "s2-after-handover");

    mark("3: zero page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  } finally {
    writeFileSync(path.join(OUT, "pb611-coldwar-held.json"), JSON.stringify({ evidence, base: BASE }, null, 2));
    for (const ctx of contexts) await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  console.log("PB611 HELD ARM " + (failed ? "FAILED " + failed : "PASSED"));
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("LEG ERROR " + (err && err.stack ? err.stack : err));
  process.exit(2);
});
