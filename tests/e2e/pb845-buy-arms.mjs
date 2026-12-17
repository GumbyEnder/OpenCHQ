// PB-845 page leg (PM 17216): the two buy arms on the 1942 opening board, played as the RED seat.
//
//   node tests/e2e/pb845-buy-arms.mjs                # starts its own server
//   node tests/e2e/pb845-buy-arms.mjs --url=<base>   # a running server (the shipped build)
//   node tests/e2e/pb845-buy-arms.mjs --out=<dir>
//
// The re-cut replaces the stale PB-845 leg, which graded a buy that could never land. The arms are
// measured against the opening board (probe ground truth, 1942):
//   - Bonn (155,32) already holds red aircraft:39, so a red aircraft buy there is REFUSED with
//     "already holds a unit"; aircraft:39 stays put, no new piece lands, and the seat is not charged.
//   - Tokyo (272,45) holds only a red infantry on the ground layer. Aircraft and ground units sit on
//     different placement layers (T-021), so the same buy LANDS: the piece appears at Tokyo and the
//     seat is charged the roster price.
//
// Each arm is graded two ways so neither a silent no-op nor a wrong-layer placement can pass:
//   1. the wire frame the red seat actually receives (op "bought" / op "error" with its sentence), and
//   2. the board state (room().pieces / room().seat.cash) before and after.
// The air-stacking LIMIT stays UNVERIFIED - these arms prove the layer split at a single cell, not a
// cap on how many aircraft may share a site.
//
// The game is opened directly as RED from the launch form (era 1942, side red, play a bot), so the
// human seat owns the opening red pieces without a two-human invite or a side switch. The clock is
// held so the blue bot cannot move the board under the arms.

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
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
const OUT = evidenceDir("pb845-buy-arms", argOf("out"));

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
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 10000);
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
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}

// PB-845: grade what the RED seat's socket actually delivered, not what the server holds. The tap
// wraps the page's WebSocket before the app boots and records the frames a buy answers with: the
// "bought" ack (piece, at, cash) on a landing, the "error" frame (its sentence) on a refusal. The
// id ties each frame to the buy that asked for it, so a stray frame cannot stand in for the answer.
const tapFrames = () => {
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
        if (message && message.id !== undefined) frame.id = message.id;
        if (message && message.error !== undefined) frame.error = String(message.error);
        if (message && message.piece !== undefined) frame.piece = message.piece;
        if (message && message.at && typeof message.at === "object") frame.at = { x: message.at.x, y: message.at.y };
        if (message && message.kind !== undefined) frame.kind = message.kind;
        if (message && message.cash !== undefined) frame.cash = message.cash;
        window.__frames.push(frame);
        if (window.__frames.length > 5000) window.__frames.splice(0, 1000);
      });
    }
  };
  window.WebSocket.CONNECTING = Native.CONNECTING;
  window.WebSocket.OPEN = Native.OPEN;
  window.WebSocket.CLOSING = Native.CLOSING;
  window.WebSocket.CLOSED = Native.CLOSED;
};

const roomOf = (page) => page.evaluate(() => window.__chq.room());

// Poll the tap for the frame that answers `id` with op `op`. A buy that is never answered (dropped,
// or answered with a different op) returns null and the arm fails on the missing witness.
async function waitForFrame(page, id, op, deadline = 9000) {
  const start = Date.now();
  while (Date.now() - start < deadline) {
    const hit = await page.evaluate(([fid, fop]) =>
      (window.__frames || []).find((f) => f.id === fid && f.op === fop) || null, [id, op]);
    if (hit) return hit;
    await sleep(100);
  }
  return null;
}

const isAircraft = (p) => p && (p.kind === "aircraft" || p.domain === "air");
const atCell = (p, x, y) => p && Number(p.x) === Number(x) && Number(p.y) === Number(y);

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb845-e2e-"));
let server = null;
let browser = null;
let BASE = GIVEN;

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

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(tapFrames);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));

  // ---- sign in --------------------------------------------------------------------------
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  const name = "e2e-pb845-" + Date.now().toString(36).slice(-6);
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });

  // ---- open the 1942 war as RED, straight from the launch form ---------------------------
  await page.selectOption('#launch select[name="era"]', "1942");
  await page.selectOption('#launch select[name="side"]', "red");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => {
    const r = window.__chq && window.__chq.room && window.__chq.room();
    return Boolean(r && (r.you === "red" || (r.seat && r.seat.side === "red")));
  }, null, { timeout: 25000, polling: 100 });

  // Hold the clock so the blue bot cannot move the board under the arms. A unit buy is not
  // clock-gated (only the Kit tools are), so the hold cannot refuse the buys below.
  const opened = await roomOf(page);
  if (opened && opened.clock === "running") {
    await page.click("#clockBtn").catch(() => {});
    await sleep(300);
  }

  // ---- the opening board the arms are measured against -----------------------------------
  const start = await roomOf(page);
  const sites = (start && start.sites) || [];
  const Bonn = sites.find((s) => s && s.name === "Bonn");
  const Tokyo = sites.find((s) => s && s.name === "Tokyo");
  mark("the 1942 opening carries a red-held Bonn and Tokyo",
    Boolean(Bonn && Tokyo && Bonn.owner === "red" && Tokyo.owner === "red"),
    JSON.stringify({ bonn: Bonn && { x: Bonn.x, y: Bonn.y, owner: Bonn.owner }, tokyo: Tokyo && { x: Tokyo.x, y: Tokyo.y, owner: Tokyo.owner } }));
  if (!Bonn || !Tokyo) throw new Error("pb845: the opening board has no Bonn/Tokyo to arm against");

  const pieces0 = (start && start.pieces) || [];
  const BonnPlane = pieces0.find((p) => p.side === "red" && isAircraft(p) && atCell(p, Bonn.x, Bonn.y));
  const TokyoPlanes0 = pieces0.filter((p) => p.side === "red" && isAircraft(p) && atCell(p, Tokyo.x, Tokyo.y));
  mark("Bonn already holds a red aircraft (the serial the refusal must leave untouched)",
    Boolean(BonnPlane && /aircraft:39$/.test(String(BonnPlane.id))),
    BonnPlane ? String(BonnPlane.id) : "no red aircraft at Bonn");
  mark("Tokyo holds no red aircraft before the buy (the landing adds exactly one)",
    TokyoPlanes0.length === 0,
    JSON.stringify({ tokyoRedAircraft: TokyoPlanes0.length }));

  // ---- ARM A: a Tokyo buy lands ----------------------------------------------------------
  const cashBeforeA = Number((start.seat || {}).cash);
  await page.evaluate(([x, y, id]) => window.__chq.send({ op: "buy", kind: "aircraft", x, y, id }),
    [Tokyo.x, Tokyo.y, "pb845-arm-a"]);
  const bought = await waitForFrame(page, "pb845-arm-a", "bought");
  await sleep(400);
  const afterA = await roomOf(page);
  const piecesA = (afterA && afterA.pieces) || [];
  const landed = bought && piecesA.find((p) => p.id === bought.piece && atCell(p, Tokyo.x, Tokyo.y));
  const TokyoPlanesA = piecesA.filter((p) => p.side === "red" && isAircraft(p) && atCell(p, Tokyo.x, Tokyo.y));
  const cashAfterA = Number((afterA.seat || {}).cash);

  mark("arm A: the wire answers the Tokyo buy with a bought ack naming the piece",
    Boolean(bought && bought.piece), bought ? JSON.stringify({ piece: bought.piece, at: bought.at, kind: bought.kind }) : "no bought frame");
  mark("arm A: the bought piece is a red aircraft standing at Tokyo",
    Boolean(landed && landed.side === "red" && isAircraft(landed)),
    landed ? JSON.stringify({ id: landed.id, x: landed.x, y: landed.y }) : "no such piece at Tokyo");
  mark("arm A: Tokyo's red aircraft count rises by exactly one (0 -> 1)",
    TokyoPlanes0.length === 0 && TokyoPlanesA.length === 1,
    JSON.stringify({ before: TokyoPlanes0.length, after: TokyoPlanesA.length }));
  mark("arm A: the seat is charged for the landed aircraft",
    Number.isFinite(cashBeforeA) && Number.isFinite(cashAfterA) && cashAfterA < cashBeforeA,
    cashBeforeA + " -> " + cashAfterA);

  // ---- ARM B: a Bonn buy is refused and aircraft:39 is untouched -------------------------
  const cashBeforeB = cashAfterA;
  const BonnPlanesBefore = piecesA.filter((p) => p.side === "red" && isAircraft(p) && atCell(p, Bonn.x, Bonn.y));
  await page.evaluate(([x, y, id]) => window.__chq.send({ op: "buy", kind: "aircraft", x, y, id }),
    [Bonn.x, Bonn.y, "pb845-arm-b"]);
  const refused = await waitForFrame(page, "pb845-arm-b", "error");
  await sleep(400);
  const afterB = await roomOf(page);
  const piecesB = (afterB && afterB.pieces) || [];
  const BonnPlanesAfter = piecesB.filter((p) => p.side === "red" && isAircraft(p) && atCell(p, Bonn.x, Bonn.y));
  const BonnPlaneAfter = piecesB.find((p) => p.id === (BonnPlane && BonnPlane.id));
  const cashAfterB = Number((afterB.seat || {}).cash);

  mark("arm B: the wire answers the Bonn buy with an error carrying the already-holds sentence",
    Boolean(refused && /already holds a unit/i.test(String(refused.error || ""))),
    refused ? JSON.stringify({ error: refused.error }) : "no error frame");
  mark("arm B: aircraft:39 is still the red aircraft at Bonn, unchanged",
    Boolean(BonnPlaneAfter && atCell(BonnPlaneAfter, Bonn.x, Bonn.y) && /aircraft:39$/.test(String(BonnPlaneAfter.id))),
    BonnPlaneAfter ? String(BonnPlaneAfter.id) : "aircraft:39 gone from Bonn");
  mark("arm B: no new red aircraft landed at Bonn (the refusal placed nothing)",
    BonnPlanesAfter.length === BonnPlanesBefore.length,
    JSON.stringify({ before: BonnPlanesBefore.length, after: BonnPlanesAfter.length }));
  mark("arm B: the refused buy was not charged",
    Number.isFinite(cashBeforeB) && Number.isFinite(cashAfterB) && cashAfterB === cashBeforeB,
    cashBeforeB + " -> " + cashAfterB);

  mark("no page error", pageErrors.length === 0, JSON.stringify(pageErrors));

  console.log("pb845 buy-arms leg: " + evidence.filter((row) => row.ok).length + " passed / " + failed + " failed");
  const verdict = { name: "pb845-buy-arms", base: BASE, mode: GIVEN ? "url" : "self-hosted", failed, checks: evidence };
  const fs = await import("node:fs");
  fs.writeFileSync(path.join(OUT, "pb845-buy-arms-verdict" + (GIVEN ? "-url" : "") + ".json"), JSON.stringify(verdict, null, 2));
} finally {
  if (browser) await browser.close();
  if (server) {
    server.kill("SIGTERM");
    await sleep(300);
    try { server.kill("SIGKILL"); } catch { /* gone */ }
  }
  process.exitCode = failed ? 1 : 0;
}