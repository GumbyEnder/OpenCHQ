// tests/e2e/pb855-save-reload-parity.mjs
//
// PB-855 — save/reload/resume state-parity leg (card row 17438, tests-only).
//
// Plays a 1986 bot match from its cold war into its war, then lets the state
// move, holds the clock, saves under a name, quits, resumes from the slot, and
// compares a canonical parity projection of the room payload taken BEFORE the
// save (P1) with the one taken AFTER the resume (P2). The projection is the
// card's list: round, held clock, seat purse, oil readout, city ownership +
// readiness table, piece count, piece position, piece strength, active orders,
// enemy sight — plus one byte-identical whole-projection check with a
// first-differing-path detail.
//
// Why the leg waits out the cold war instead of saving inside it: the 1986
// cold war runs NO round (T-035 RE-E4) and the bot issues NO orders there
// (lobby.mjs, PB-521), so a cold-war save carries round 0 and zero orders and
// the card's round/order fields would compare 0 to 0 and none to none. The
// window spends at a fixed 59.17 units/s at EVERY speed (PB-495), so the wait
// is real time (~129 s for 1986's 7646 units), and the war ends only on a
// human press (PB-521) — which this leg makes through the server's own wire
// name, the same op the War panel's button sends. After the press the leg
// plays rounds, holds the clock, and issues one order graded ON THE WIRE
// (issueOrder computes the route at issue time, move.mjs, and a held clock
// means nothing ticks between the order and the save), so the saved state
// carries a nonzero round AND a live order, both verified before P1.
//
// What the projection deliberately excludes, and why:
//   - enemy cash/reserves: not on the wire at all (the foe seat publishes
//     public numbers only), so parity of a field that does not exist is not
//     a guard. Enemy PIECES are likewise fog-gated (view.mjs is the per-seat
//     view): they ride the wire only when seen, so the foe arms grade whatever
//     the sight state carries, byte-identical, and the non-trivial gate never
//     demands a seen foe — a static sight state cannot produce one on demand.
//   - wall-clock-derived fields: the clock is held before the save, so the
//     round and every round-derived field are frozen across the resume.
//     Nothing here may depend on Date.now().
//
// Run:    node tests/e2e/pb855-save-reload-parity.mjs   (self-hosts a server)
// Battery: tests/e2e/pb855-restore-mutants.mjs mutates the load chokepoint in
// web/server/rooms.mjs (unpackMatch) and requires the node parity guard to go RED on each
// named divergence, then restores rooms.mjs byte-identical (md5-checked). The same flips
// corrupt the wire the projection below reads, so this leg is the wire-level witness of
// the same load-side regressions the battery grades at the node pin.
//
// Structural sibling of tests/e2e/pb205-save-resume.mjs (same harness:
// temp data dir, free port, headless chromium, window.__chq.room(), dialog
// auto-accept, mark()/evidence array). PB-205 already guards the save/resume
// UI flow and four scalar fields; this leg adds the whole-state byte-parity
// projection and is the RED instrument the mutant battery aims at.

import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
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
const OUT = evidenceDir("pb855-save-reload-parity", argOf("out"));
const ERA = "1986"; // an oil era (OIL_ERAS in web/server/late.mjs: 1986/2023/9999), so the oil readout is on the wire; 1942/1918 open at war but have no oil
const SLOT = "Parity War";
const VIEWPORT = { width: 1280, height: 800 }; // one viewport: this is a state leg, PB-205 owns the layout legs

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

// ---- canonical comparison ---------------------------------------------------
// Sorted-key canonical JSON, same discipline as web/test/nodes/pb205_save_slots.mjs:
// two projections are "byte-identical" when their canonical strings are equal.
function canon(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canon).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canon(value[k])).join(",") + "}";
}

function firstDiff(a, b, at = "$") {
  if (canon(a) === canon(b)) return "";
  const objish = (v) => v !== null && typeof v === "object";
  if (objish(a) && objish(b) && Array.isArray(a) === Array.isArray(b)) {
    if (Array.isArray(a)) {
      const n = Math.max(a.length, b.length);
      for (let i = 0; i < n; i += 1) {
        const d = firstDiff(a[i], b[i], at + "[" + i + "]");
        if (d) return d;
      }
      return at + ": length " + a.length + " vs " + b.length;
    }
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) {
      const d = firstDiff(a[k], b[k], at + "." + k);
      if (d) return d;
    }
    return at + ": shapes differ";
  }
  return at + ": " + canon(a) + " vs " + canon(b);
}

// ---- the parity projection ---------------------------------------------------
// Runs INSIDE the page (serialized by page.evaluate): projects the raw room
// payload down to the fields the card names, normalized so that only real
// divergences can show up (numbers via Number, ids via String, missing
// optional fields via null).
function projectionOf(r) {
  if (!r) return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const byId = (arr) => (arr || []).slice().sort((x, y) => String(x.id).localeCompare(String(y.id)));
  const sites = byId(r.sites).map((s) => ({
    id: String(s.id),
    owner: s.owner === undefined || s.owner === null ? null : String(s.owner),
    readyRound: num(s.readyRound),
  }));
  const all = byId(r.pieces);
  const mine = all
    .filter((p) => String(p.side) === "blue")
    .map((p) => ({
      id: String(p.id),
      side: String(p.side),
      domain: p.domain === undefined || p.domain === null ? null : p.domain,
      kind: p.kind === undefined || p.kind === null ? null : p.kind,
      x: num(p.x),
      y: num(p.y),
      path: Array.isArray(p.path) ? p.path.slice() : [],
      shots: num(p.shots),
      strength: num(p.strength),
      maxStrength: p.maxStrength === undefined || p.maxStrength === null ? null : num(p.maxStrength),
      state: p.state === undefined || p.state === null ? null : p.state,
    }));
  const foes = all
    .filter((p) => String(p.side) !== "blue")
    .map((p) => ({
      id: String(p.id),
      side: String(p.side),
      x: num(p.x),
      y: num(p.y),
      strength: num(p.strength),
      path: Array.isArray(p.path) ? p.path.slice() : [],
    }));
  const seat = r.seat || {};
  const rawRoutes = r.routes && typeof r.routes === "object" ? r.routes : {};
  const routes = {};
  for (const k of Object.keys(rawRoutes).sort()) routes[String(k)] = rawRoutes[k];
  return {
    round: num(r.round),
    era: String(r.era),
    clock: r.clock === "running" ? "running" : "held",
    purse: seat.cash === undefined || seat.cash === null ? null : num(seat.cash),
    oil: seat.oil === undefined || seat.oil === null ? null : seat.oil,
    foeOil: seat.foeOil === undefined || seat.foeOil === null ? null : seat.foeOil,
    sites,
    mine,
    foes,
    routes,
  };
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb855-e2e-"));
let server = null;
let browser = null;
let BASE = GIVEN;

try {
  if (!GIVEN) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("a self-hosted server answers", true, BASE);
  } else {
    mark("a given server answers", true, BASE);
  }

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });

  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  const dialogs = [];
  page.on("dialog", async (dialog) => {
    // Same reason as PB-205: Quit/New/Resign open a native confirm(); a headless
    // page auto-DISMISSES it, so accept and keep the text as evidence.
    dialogs.push(dialog.message());
    await dialog.accept();
  });

  const room = () => page.evaluate(() => window.__chq.room());
  const proj = async () => page.evaluate(projectionOf, await room());
  const shot = async (name) => {
    const file = path.join(OUT, name + ".png");
    await page.screenshot({ path: file }).catch(() => {});
    return file;
  };
  // ---- 1. register + launch a 1986 bot match --------------------------------
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  const password = "***" + Math.random().toString(36).slice(2, 12);
  await page.fill("#register input[name=username]", "parity-leg");
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA, { timeout: 25000, polling: 100 });

  // ---- 2. cold war: the money tick moves the state ----------------------------
  // T-035 (RE-E4 §1-2): a 1986 match opens with the mandatory peace window and
  // the COLD WAR RUNS NO ROUND — the round counter stays 0 while the money tick
  // lifts cash. A fresh room is dealt with the clock HELD (PB-611), and the
  // peace window only spends while the clock runs (peace.mjs stepPeace), so the
  // clock goes up first. Speed does not touch the peace rate (PB-495), it is
  // here for the war rounds that follow.
  const cashAtLaunch = Number((await room()).seat.cash);
  if ((await room()).clock !== "running") await page.click("#clockBtn");
  for (let i = 0; i < 5; i += 1) await page.click("#speedUp");
  let moved = false;
  let cashNow = cashAtLaunch;
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const r = await room();
    cashNow = Number(r && r.seat && r.seat.cash);
    if (Number.isFinite(cashNow) && cashNow > cashAtLaunch) { moved = true; break; }
    await sleep(250);
  }
  mark("cold-war state moved before the war (money tick)", moved, "cash " + cashAtLaunch + " -> " + cashNow);

  // ---- 2b. wait out the mandatory peace, then press Begin Hostilities --------
  // PB-521: the bot NEVER presses it — the cold war ends only on a human press,
  // and that press (resumeWarOp) launches the starting destinations for both
  // seats. The window is ~129 s of running clock for 1986 (7646 units at
  // 59.17 units/s), so the wait is real time; the server owns the counter and
  // the refusal, the leg only reads peace.canResume off the wire.
  let peaceDone = false;
  const tPeace = Date.now();
  while (Date.now() - tPeace < 200000) {
    const r = await room();
    const peace = r && r.peace;
    if (peace === null || peace.active !== true || peace.canResume === true) { peaceDone = true; break; }
    await sleep(500);
  }
  mark("the mandatory peace window elapsed", peaceDone, "waited " + Math.round((Date.now() - tPeace) / 1000) + "s");
  // The same wire op the War panel's button sends (app.js: begin -> send({op:
  // "resume_war"}); PB-584 precedent: a leg drives the server's own wire name
  // instead of clicking through the dialog).
  await page.evaluate(() => window.__chq.send({ op: "resume_war" }));
  let warOn = false;
  const tWar = Date.now();
  while (Date.now() - tWar < 15000) {
    const r = await room();
    if (!r.peace || r.peace.active !== true) { warOn = true; break; }
    await sleep(250);
  }
  mark("Begin Hostilities put the war on", warOn, "waited " + Math.round((Date.now() - tWar) / 1000) + "s");

  // ---- 2c. play rounds, then hold the clock -----------------------------------
  // The war is what gives the save a round and the bot a mind of its own; the
  // held clock is what makes the save a point in time.
  let roundNow = 0;
  const tRound = Date.now();
  while (Date.now() - tRound < 90000) {
    const r = await room();
    roundNow = Number(r && r.round) || 0;
    if (roundNow >= 3) break;
    await sleep(250);
  }
  mark("rounds are played before the save", roundNow >= 3, "round " + roundNow + " after " + Math.round((Date.now() - tRound) / 1000) + "s");
  await page.click("#clockBtn");
  await page.waitForFunction(() => window.__chq.room() && window.__chq.room().clock !== "running", null, { timeout: 8000 }).catch(() => {});

  // ---- 2d. one deterministic order, graded ON THE WIRE -------------------------
  // The card grades ACTIVE ORDERS across the round trip. issueOrder computes
  // the route at issue time (move.mjs) and there is no clock gate on the order
  // op, so under a held clock a piece with a non-empty path IS a piece with a
  // live order, and nothing ticks between the order and the save. Candidates
  // run far-to-near across four directions; the wire's own piece list is the
  // acceptance test, never the send. Pieces already walking from the war's
  // launch count, and are preferred as witnesses.
  const orderIssued = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const r0 = window.__chq.room();
    if (!r0 || !Array.isArray(r0.pieces)) return { ok: false, why: "no room" };
    const mine = r0.pieces.filter((p) => String(p.side) === "blue");
    const walking = mine.filter((p) => Array.isArray(p.path) && p.path.length > 0);
    if (walking.length) {
      return { ok: true, piece: walking[0].id, to: null, path: walking[0].path.length, why: "already walking from the war's launch" };
    }
    const fresh = mine.filter((p) => !Array.isArray(p.path) || p.path.length === 0).slice(0, 6);
    for (const dist of [8, 6, 4, 2, 1]) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (const p of fresh) {
          const to = { x: Number(p.x) + dx * dist, y: Number(p.y) + dy * dist };
          try { window.__chq.send({ op: "order", piece: p.id, to }); } catch (err) { /* refused: next candidate */ }
          for (let i = 0; i < 6; i += 1) {
            await sleep(250);
            const cur = (window.__chq.room().pieces || []).find((q) => String(q.id) === String(p.id));
            if (cur && Array.isArray(cur.path) && cur.path.length > 0) {
              return { ok: true, piece: p.id, to, path: cur.path.length, why: "" };
            }
          }
        }
      }
    }
    return { ok: false, why: "no candidate order stuck" };
  });
  mark(
    "an order is active at the save",
    orderIssued.ok,
    orderIssued.ok
      ? "piece " + orderIssued.piece + (orderIssued.to ? " -> " + JSON.stringify(orderIssued.to) : "") + ", path " + orderIssued.path + (orderIssued.why ? " (" + orderIssued.why + ")" : "")
      : orderIssued.why,
  );

  const saved = await room();
  const P1 = await proj();
  const savedRound = Number(saved.round);
  const ownedSites = (saved.sites || []).filter((s) => s.owner).length;
  const myPieces = (saved.pieces || []).filter((p) => String(p.side) === "blue").length;
  const foePieces = (saved.pieces || []).filter((p) => String(p.side) !== "blue").length;
  const orderCount = saved.routes ? Object.keys(saved.routes).length : 0;
  const walkingPieces = (saved.pieces || []).filter((p) => String(p.side) === "blue" && Array.isArray(p.path) && p.path.length > 0).length;
  mark(
    "the saved state is non-trivial",
    savedRound >= 1 && ownedSites > 0 && myPieces > 0 && P1.oil !== null && P1.purse !== null &&
      moved && (orderCount > 0 || walkingPieces > 0),
    "round " + savedRound + ", owned cities " + ownedSites + ", my pieces " + myPieces + ", seen foes " + foePieces +
      ", oil " + (P1.oil === null ? "null" : "present") + ", purse " + (P1.purse === null ? "null" : "present") +
      ", orders " + orderCount + ", walking " + walkingPieces,
  );
  await shot("01-saved-state");

  // ---- 3. save under a name ---------------------------------------------------
  await page.click("#saveBtn");
  await page.waitForSelector("#savePanel:not(.hidden)", { timeout: 8000 });
  await shot("02-save-open");
  await page.fill("#saveName", SLOT);
  await page.click("#saveGo");
  await page.waitForFunction(
    (name) => new RegExp('Saved war "' + name + '" at round \\d+\\.').test(document.body.innerText),
    SLOT,
    { timeout: 8000 },
  );
  // Same as PB-205: leave the save panel before Quit. The panel may auto-hide
  // right after the confirmation, so close it only when it is actually open.
  if (await page.locator("#savePanel").isVisible().catch(() => false)) {
    await page.click("#saveClose");
  }
  await page.waitForFunction(() => {
    const p = document.querySelector("#savePanel");
    return !p || p.classList.contains("hidden");
  }, null, { timeout: 8000 }).catch(() => {});

  // ---- 4. quit, then resume from the slot -------------------------------------
  await page.click("#quitBtn");
  await page.waitForFunction(() => window.__chq.room() === null, null, { timeout: 12000 });
  await page.click("#resumeWarBtn");
  await page.waitForSelector("#slotsPanel:not(.hidden)", { timeout: 8000 });
  await page.waitForFunction(() => document.querySelectorAll("#slotList .slotrow").length >= 1, null, { timeout: 10000 });
  const rows = await page.$$("#slotList .slotrow");
  let resumedClick = false;
  for (const row of rows) {
    const title = await row.$eval(".slottitle", (el) => el.textContent.trim()).catch(() => "");
    if (title === SLOT) {
      await row.click();
      resumedClick = true;
      break;
    }
  }
  mark("the saved war is listed for resume", resumedClick, "slot \"" + SLOT + "\"");
  await page.waitForFunction(
    (want) => {
      const r = window.__chq.room();
      return Boolean(r) && Number(r.round) === want;
    },
    savedRound,
    { timeout: 15000, polling: 100 },
  );
  const resumed = await room();
  const P2 = await proj();
  await shot("03-resumed");

  // ---- 5. the parity marks -----------------------------------------------------
  const posPairs = (arr) => canon(arr.map((p) => [p.id, p.x, p.y]));
  const strPairs = (arr) => canon(arr.map((p) => [p.id, p.strength]));

  mark("the resumed round is the saved round", Number(resumed.round) === savedRound, "round " + resumed.round + " (saved " + savedRound + ")");
  mark("the resumed clock is held", P2.clock === "held" && P1.clock === "held", "clock " + P1.clock + " -> " + P2.clock);
  mark("the resumed purse is the saved purse", P2.purse !== null && canon(P2.purse) === canon(P1.purse), "purse " + P1.purse + " -> " + P2.purse);
  mark(
    "the resumed oil budget is the saved one",
    P1.oil !== null && P2.oil !== null && canon(P2.oil) === canon(P1.oil) && canon(P2.foeOil) === canon(P1.foeOil),
    "oil " + (P1.oil === null ? "null" : "present") + " -> " + (P2.oil === null ? "null" : "present") + ", foeOil " + canon(P1.foeOil).slice(0, 80) + " -> " + canon(P2.foeOil).slice(0, 80),
  );
  mark("the city ownership table is byte-identical", canon(P1.sites) === canon(P2.sites), firstDiff(P1.sites, P2.sites, "$.sites") || (P1.sites.length + " sites"));
  mark("the piece count is the saved one", P1.mine.length + P1.foes.length === P2.mine.length + P2.foes.length, "pieces " + (P1.mine.length + P1.foes.length) + " -> " + (P2.mine.length + P2.foes.length));
  mark("every piece position is the saved one", posPairs(P1.mine) === posPairs(P2.mine) && posPairs(P1.foes) === posPairs(P2.foes), firstDiff(posPairs(P1.mine), posPairs(P2.mine), "$.mine") || firstDiff(posPairs(P1.foes), posPairs(P2.foes), "$.foes") || "positions match");
  mark("every piece strength is the saved one", strPairs(P1.mine) === strPairs(P2.mine) && strPairs(P1.foes) === strPairs(P2.foes), firstDiff(strPairs(P1.mine), strPairs(P2.mine), "$.mine") || firstDiff(strPairs(P1.foes), strPairs(P2.foes), "$.foes") || "strengths match");
  mark(
    "the active orders are the saved orders",
    canon(P1.mine.map((p) => [p.id, p.path])) === canon(P2.mine.map((p) => [p.id, p.path])) && canon(P1.routes) === canon(P2.routes),
    firstDiff(P1.routes, P2.routes, "$.routes") || (orderCount + " issued orders at save"),
  );
  mark("the enemy sight is the saved sight", canon(P1.foes) === canon(P2.foes), firstDiff(P1.foes, P2.foes, "$.foes") || (P1.foes.length + " seen foes"));
  mark("the full parity projection is byte-identical", canon(P1) === canon(P2), firstDiff(P1, P2) || "identical");
  mark("no page error", pageErrors.length === 0, pageErrors.join(" | "));

  await context.close();
} catch (err) {
  mark("leg threw", false, err && err.stack ? err.stack : String(err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) {
    server.kill("SIGTERM");
    await sleep(600);
  }
}

const verdict = failed === 0 ? "PASS" : "FAIL";
writeFileSync(path.join(OUT, "pb855-verdict.json"), JSON.stringify({ verdict, failed, evidence, out: OUT }, null, 2));
console.log("pb855 parity leg: " + verdict + " (" + (evidence.length - failed) + " passed, " + failed + " failed) — " + OUT);
process.exit(failed === 0 ? 0 : 1);