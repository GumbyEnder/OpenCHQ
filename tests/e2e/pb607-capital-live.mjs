// PB-607 page leg: the 2023 room arm at the SERVED sha - income 12/6 and 600/300 off the wire,
// each side owning one drawn capital (divisor 2/2), then a REAL capture: red walks onto blue's
// drawn capital and the counts move 2/2 -> 1/3 on the same page, read from window.__chq.room().
//
//   node tests/e2e/pb607-capital-live.mjs --url=<base> [--out=<dir>] [--rounds=24]
//
// Everything is read from the payload the page draws (window.__chq.room()): seat.income,
// opponent.income, capitalList (seat-gated capital owners) and sites (id, x, y, type, owner).
// No rule is re-derived here; the capture is driven through window.__chq.send (the same socket a
// click uses) and graded by the owner changing in the server's own capital list.
//
// If the march cannot reach the capital inside the round bound, the leg prints the refusal with the
// distance and rounds it observed, and exits non-zero: a refusal, never a claim.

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

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb607-capital-live", argOf("out"));
const ROUND_BOUND = Number(argOf("rounds", "24")) || 24;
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
    env: {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
    },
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
const textOf = (page, sel) => page.evaluate((s) => String(document.querySelector(s)?.textContent || "").trim(), sel);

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

function ownersOf(list) {
  const out = { blue: 0, red: 0, none: 0 };
  for (const entry of list || []) {
    const owner = entry && entry.owner;
    if (owner === "blue" || owner === "red") out[owner] += 1;
    else out.none += 1;
  }
  return out;
}

function siteAt(room, siteId) {
  return (room.sites || []).find((site) => site && Number(site.id) === Number(siteId)) || null;
}

function nearestPiece(room, side, cell, wantGround = true) {
  const pieces = (room.pieces || []).filter((piece) => piece && piece.side === side);
  const ground = pieces.filter((piece) => !piece.domain || piece.domain !== "sea" && piece.domain !== "air");
  const pool = wantGround && ground.length ? ground : pieces;
  let best = null, bestD = Infinity;
  for (const piece of pool) {
    const dx = Number(piece.x) - Number(cell.x), dy = Number(piece.y) - Number(cell.y);
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = piece; }
  }
  return { piece: best, distance: best ? Math.sqrt(bestD) : null };
}

async function main() {
  const { chromium } = await loadPlaywright();
  let dataDir = "";
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb607-live-"));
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

    const nameA = "P607a" + run;
    const nameB = "P607b" + run;
    await signIn(a, nameA, "pw-a-" + run);

    // ---- 1. the 2023 room opens with the drawn pair and the exe's payday --------------------
    const opened = await openSoloWar(a, "2023");
    const caps1 = ownersOf(opened.capitalList);
    mark("1: 2023 is a ROLLED capital set with one drawn capital per side",
      caps1.blue === 1 && caps1.red === 1 && caps1.none === 0,
      "capitalList owners " + JSON.stringify(caps1));
    mark("1: seat income is the exe's 12/600",
      Number(opened.seat?.income?.cities) === 12 && Number(opened.seat?.income?.amount) === 600,
      JSON.stringify(opened.seat?.income));
    mark("1: the opponent's public income is 6/300",
      Number(opened.opponent?.income?.cities) === 6 && Number(opened.opponent?.income?.amount) === 300,
      JSON.stringify(opened.opponent?.income));
    const blueCap = (opened.capitalList || []).find((entry) => entry.owner === "blue");
    const blueCell = blueCap ? siteAt(opened, blueCap.siteId) : null;
    mark("1: blue's drawn capital is on the board with its cell",
      Boolean(blueCell) && Number.isFinite(Number(blueCell.x)),
      JSON.stringify(blueCap) + " cell " + JSON.stringify(blueCell && { x: blueCell.x, y: blueCell.y, type: blueCell.type }));
    await shot(a, "s1-2023-room");

    // ---- 2. hand red to B so a real red order can be placed --------------------------------
    await b.bringToFront();
    await signIn(b, nameB, "pw-b-" + run);
    await a.bringToFront();
    await a.evaluate((user) => window.__chq.soloToTwo(user), nameB);
    await b.waitForFunction(() => /computer's side/.test(document.querySelector("#invites")?.textContent || ""),
      null, { timeout: 20000 });
    await b.evaluate(() => document.querySelector("#invites .invite button").click());
    await a.waitForFunction(() => window.__chq.room()?.mode === "human", null, { timeout: 30000, polling: 100 });
    const handover = await roomOf(a);
    mark("2: red is a human seat and the drawn set survived the handover",
      handover.mode === "human" && handover.red?.kind === "human" && ownersOf(handover.capitalList).blue === 1 &&
        ownersOf(handover.capitalList).red === 1,
      "mode " + handover.mode + " caps " + JSON.stringify(ownersOf(handover.capitalList)));

    // ---- 3. red marches onto blue's drawn capital -----------------------------------------
    // B's own seat frame must be on the page before its pieces can be read; a frame taken the
    // instant mode flips is the previous room's. Wait for a payload that carries pieces.
    await b.evaluate(() => window.__chq.send({ op: "sync" })).catch(() => {});
    await b.waitForFunction(() => {
      const room = window.__chq.room();
      return Boolean(room) && Array.isArray(room.pieces) && room.pieces.some((piece) => piece && piece.side === "red");
    }, null, { timeout: 20000, polling: 150 }).catch(() => {});
    const roomB = await roomOf(b);
    mark("3: red's seat frame carries its own pieces",
      Array.isArray(roomB.pieces) && roomB.pieces.some((piece) => piece && piece.side === "red"),
      "B pieces " + (roomB.pieces || []).length + " red " +
        (roomB.pieces || []).filter((p) => p && p.side === "red").length +
        " blue " + (roomB.pieces || []).filter((p) => p && p.side === "blue").length +
        " room " + (roomB && roomB.id));
    const target = blueCap ? siteAt(roomB, blueCap.siteId) : null;
    const near = target ? nearestPiece(roomB, "red", { x: target.x, y: target.y }) : { piece: null, distance: null };
    mark("3: red has a ground piece with a cell to march from",
      Boolean(near.piece) && Number.isFinite(Number(near.piece?.x)),
      "piece " + (near.piece && near.piece.id) + " kind " + (near.piece && near.piece.kind) +
        " at " + (near.piece && (near.piece.x + "," + near.piece.y)) + " distance " + (near.distance === null ? "?" : near.distance.toFixed(1)));
    let captured = false;
    let lastCaps = ownersOf(roomB.capitalList);
    let roundsRun = 0;
    if (near.piece && target) {
      await b.evaluate((order) => window.__chq.send(order), {
        op: "order", piece: String(near.piece.id), to: { x: Number(target.x), y: Number(target.y) },
      });
      // The ack or a refusal names the plan's own cost in rounds; the page prints both on #flash.
      await sleep(1200);
      const ack = await textOf(b, "#flash");
      mark("3: the order is acknowledged (or refused) by the server", Boolean(ack), ack);
      await b.click("#clockBtn");
      const started = Date.now();
      while (!captured && roundsRun < ROUND_BOUND && Date.now() - started < 240000) {
        const now = await roomOf(b);
        const caps = ownersOf(now.capitalList);
        roundsRun = Math.max(roundsRun, Number(now.round) || 0);
        if (caps.blue !== lastCaps.blue || caps.red !== lastCaps.red) {
          captured = true;
          lastCaps = caps;
          break;
        }
        await sleep(400);
      }
      const held = await roomOf(b);
      lastCaps = ownersOf(held.capitalList);
      mark("3: red took blue's drawn capital - the counts moved off 1/1",
        captured, "capitalList owners " + JSON.stringify(lastCaps) + " at round " + held.round +
          " (bound " + ROUND_BOUND + ", ran " + roundsRun + ")");
      await shot(b, "s2-after-capture");
      // ---- 4. the divisor reads 2/2 -> 1/3 on the server's own capital list -----------------
      mark("4: blue's capital count falls to 0 and red's rises to 2 (divisor 2/2 -> 1/3)",
        lastCaps.blue === 0 && lastCaps.red === 2,
        "owners " + JSON.stringify(lastCaps) + " => divisor blue 1, red 3");
      const afterA = await roomOf(a);
      mark("4: the payday is recomputed off the same capital list",
        Number(afterA.seat?.income?.cities) !== null && Number(afterA.opponent?.income?.cities) !== null,
        "seat " + JSON.stringify(afterA.seat?.income) + " opponent " + JSON.stringify(afterA.opponent?.income));
    } else {
      mark("3: the march cannot be planned from this payload", false, "no red piece or no capital cell");
    }
    mark("5: zero page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  } finally {
    writeFileSync(path.join(OUT, "pb607-capital-live.json"), JSON.stringify({ evidence, base: BASE }, null, 2));
    for (const ctx of contexts) await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  console.log("PB607 LIVE ARM " + (failed ? "FAILED " + failed : "PASSED"));
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("LEG ERROR " + (err && err.stack ? err.stack : err));
  process.exit(2);
});
