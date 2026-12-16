// PB-830 live leg: a 1986 war actually STARTS when the cold war runs out - the round moves past 0
// and the opponent starts ordering.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<sha>] -- \
//     node tests/e2e/pb830-past-coldwar-live.mjs [--out=<dir>]
//   node tests/e2e/pb830-past-coldwar-live.mjs [--url=<host>] [--out=<dir>]   # own server when no host
//
// Manual printed p.31-32: peacetime "prevails" at the start of 1986 - the cold war - and a side that
// wants the war presses Begin Hostilities; l.996-998 and l.1032 are the door and the resume. Two legs
// already hold halves of this and neither holds it: pb245b presses Begin Hostilities at round 0 out of
// the deal but never lets the mandatory window elapse and never looks past the press; pb507 runs the
// window to zero and presses it, but stops at "peace.active false" - it never asks whether the war it
// just started actually runs. This leg is the missing half: the window really elapses, the press is
// really taken, and then the board is watched for ten rounds.
//
// Rows:
//   1  the deal: 1986 Blue vs a bot, round 0, peace.active and coldWar, the window above zero;
//   2  the clock is RUNNING, proved on a frame received after the click (peace-wait.mjs);
//   3  the mandatory window ELAPSES on its own - units reach 0 in wall time (~130 s), not by a press;
//   4  the War panel's Begin Hostilities enables at units 0, and the press is taken;
//   5  the seat reads the act: peace.active false, no cold-war counter on the strip, a Log line names
//      hostilities;
//   6  the ROUND moves past 0 within ten rounds of the press (T-035: no round runs in the cold war);
//   7  the OPPONENT moves: within the same window the owner's own botActions gains an order recorded
//      at a round after the press, or enemy pieces reach the seat's wire. This is the row a silent
//      bot fails, and it is graded on the seat's frame, not on the server console;
//   8  0 page errors, one 1280x800 screenshot of the war the press started.
//
// The mutant (web/server/bot.mjs, entersAiPass returns false) turns the bot's pass off: row 7 reds
// while 1-6 stay green, because the peace clock and the round stepping do not go through the AI pass.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount, isLoopback, LOCAL_TEST_TOKEN, localServerEnv } from "./testaccount.mjs";
import { pinAtStartup, pinOrExit } from "./pin.mjs";
import { ensurePeaceClock, waitForPeaceElapsed, peaceState } from "./peace-wait.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || process.env.CHQ_BASE || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb830-past-coldwar", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const ROUND_LIMIT = 10;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    const child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: localServerEnv({ ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir }),
    });
    let log = "";
    const timer = setTimeout(() => reject(new Error("server did not answer in 25 s: " + log)), 25000);
    child.stdout.on("data", (chunk) => { log += chunk.toString(); });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    (async () => {
      const started = Date.now();
      while (Date.now() - started < 25000) {
        try {
          const res = await fetch("http://127.0.0.1:" + port + "/api/version");
          if (res.ok) { clearTimeout(timer); resolve(child); return; }
        } catch { /* still booting */ }
        await sleep(120);
      }
    })();
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

const rows = [];
let failed = 0;
let BASE = GIVEN;
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail: String(detail === "" ? "" : detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === "" ? "" : " :: " + detail));
  writeFileSync(path.join(OUT, "pb830-past-coldwar.json"), JSON.stringify({ base: BASE, checks: rows }, null, 2));
  return Boolean(ok);
}

// The seat's own reading of the war: the round, the peace block, its botActions (owner only) and how
// many enemy pieces are on its wire. One instant, one payload.
const SAMPLE = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  const pieces = Array.isArray(room.pieces) ? room.pieces : [];
  const actions = Array.isArray(room.botActions) ? room.botActions : [];
  const lines = window.__chq.log() || [];
  const text = (e) => String((e && e.text) || "");
  return {
    t: Date.now(),
    round: Number(room.round),
    clock: room.clock || null,
    peace: room.peace ? { active: room.peace.active === true, coldWar: room.peace.coldWar === true, units: Number(room.peace.units) } : null,
    enemies: pieces.filter((p) => p && p.side !== room.you).length,
    enemyCells: pieces.filter((p) => p && p.side !== room.you)
      .map((p) => ({ id: String(p.id), x: Number(p.x), y: Number(p.y) })),
    botActions: actions.map((a) => ({ round: Number(a.round), type: String(a.type), kind: a.kind || null })),
    hostilityLines: lines.filter((e) => /hostilit/i.test(text(e))).map((e) => ({ round: e.round, text: text(e) })),
    strip: String((document.getElementById("info") || {}).textContent || ""),
  };
});

let server = null;
let browser = null;

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, mkdtempSync(path.join(tmpdir(), "openchq-pb830-e2e-")));
    BASE = "http://127.0.0.1:" + port;
    process.env.OPENCHQ_TEST_TOKEN = LOCAL_TEST_TOKEN;
    pinOrExit(BASE, "pb830-past-coldwar-live.mjs");
    mark("0: a local server answers", true, BASE);
  } else {
    mark("0: a given server answers", true, BASE);
  }

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  const dialogs = [];
  page.on("dialog", async (dialog) => { dialogs.push(dialog.message()); await dialog.accept(); });

  const name = "e2e-pb830-" + Date.now().toString(36).slice(-7);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await registerLegAccount(page, { username: name, password: "pw-" + Math.random().toString(36).slice(2, 14), base: BASE, test: true });
  if (isLoopback(BASE)) await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });

  // ---- 1. the deal ---------------------------------------------------------------------------
  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click("#launch button[type=submit]");
  await page.waitForFunction(() => {
    const room = window.__chq && window.__chq.room();
    return Boolean(room) && room.mode === "bot" && room.peace && room.peace.active === true;
  }, null, { timeout: 30000, polling: 100 });
  await sleep(500);
  const deal = await SAMPLE(page);
  mark("1: the deal is a 1986 Blue bot war at round 0 in the cold war, window above zero",
    deal.round === 0 && deal.peace !== null && deal.peace.active === true &&
      deal.peace.coldWar === true && deal.peace.units > 0 && deal.clock !== "running",
    JSON.stringify({ round: deal.round, clock: deal.clock, peace: deal.peace, botActions: deal.botActions.length }));

  // ---- 2. the clock, proved on a frame received after the click ------------------------------
  const started = await ensurePeaceClock(page);
  mark("2: the clock reads RUNNING on a frame received after the click",
    started.running === true && started.clock === "running", JSON.stringify(started));

  // ---- 3. the window elapses on its own ------------------------------------------------------
  const elapsed = await waitForPeaceElapsed(page, { timeout: 240000 });
  const atZero = await SAMPLE(page);
  mark("3: the mandatory window ELAPSES of its own accord - units reach 0 with no press",
    elapsed.elapsed === true && atZero.peace !== null && atZero.peace.active === true &&
      atZero.peace.units <= 0 && atZero.round === 0,
    JSON.stringify({ elapsed, units: atZero.peace && atZero.peace.units, round: atZero.round, waitedMs: elapsed.waited }));

  // ---- 4. the press --------------------------------------------------------------------------
  await page.click('.navbtn[data-dialog="war"]');
  await sleep(250);
  const panel = await page.evaluate(() => {
    const button = [...document.querySelectorAll("#dialogBody button")].find((b) => /Begin Hostilities/i.test(b.textContent));
    return { found: Boolean(button), disabled: button ? button.disabled : null,
      body: String((document.getElementById("dialogBody") || {}).textContent || "").replace(/\s+/g, " ").slice(0, 200) };
  });
  const pressed = await page.evaluate(() => {
    const button = [...document.querySelectorAll("#dialogBody button")].find((b) => /Begin Hostilities/i.test(b.textContent));
    if (!button || button.disabled) return false;
    button.click();
    return true;
  });
  await page.waitForFunction(() => {
    const room = window.__chq.room();
    return Boolean(room) && (!room.peace || room.peace.active !== true);
  }, null, { timeout: 10000, polling: 100 }).catch(() => {});
  await sleep(400);
  const war = await SAMPLE(page);
  mark("4: Begin Hostilities is enabled at units 0 and the press is taken",
    panel.found === true && panel.disabled === false && pressed === true,
    JSON.stringify({ panel, pressed }));
  mark("5: the seat reads the act - peace off, no cold-war counter, a Log line names hostilities",
    war.peace !== null && war.peace.active !== true && !/cold war/i.test(war.strip) && war.hostilityLines.length > 0,
    JSON.stringify({ peace: war.peace, strip: war.strip.trim().slice(0, 120), lines: war.hostilityLines.slice(-2) }));

  // ---- 6 and 7. the war runs: rounds move, and the opponent orders ---------------------------
  const pressRound = Number(war.round);
  const baseActionRounds = war.botActions.map((a) => a.round);
  const baseCells = new Map(war.enemyCells.map((p) => [p.id, p.x + "," + p.y]));
  const watch = { roundsSeen: [], maxEnemies: 0, newActions: [], moved: [], advancedAt: null, enemyFirstAt: null };
  const deadline = Date.now() + 90000;
  let last = war;
  while (Date.now() < deadline) {
    last = await SAMPLE(page);
    watch.roundsSeen.push(last.round);
    watch.maxEnemies = Math.max(watch.maxEnemies, last.enemies);
    if (watch.advancedAt === null && last.round > pressRound) watch.advancedAt = last.round;
    for (const piece of last.enemyCells) {
      const before = baseCells.get(piece.id);
      const now = piece.x + "," + piece.y;
      if (before !== undefined && before !== now && !watch.moved.some((m) => m.id === piece.id && m.to === now)) {
        watch.moved.push({ id: piece.id, from: before, to: now, round: last.round });
      }
    }
    const fresh = last.botActions.filter((a) => a.round > pressRound && !baseActionRounds.includes(a.round));
    if (fresh.length) watch.newActions = fresh;
    // Row 6's window is the card's own bound: stop sampling at pressRound + LIMIT, so a silent bot
    // cannot turn row 6 red just by keeping the watch open. Row 7 has the same window and no more.
    if (last.round > pressRound && last.round >= pressRound + ROUND_LIMIT &&
      (watch.newActions.length > 0 || watch.moved.length > 0)) break;
    if (last.round > pressRound + ROUND_LIMIT) break;
    await sleep(300);
  }
  const maxRound = Math.max(...watch.roundsSeen, last.round);
  mark("6: the round moves past 0 after the press - the war is running, not still held",
    watch.advancedAt !== null && watch.advancedAt <= pressRound + ROUND_LIMIT,
    JSON.stringify({ pressRound, firstRoundAfterPress: watch.advancedAt, maxRound, limit: ROUND_LIMIT, samples: watch.roundsSeen.length }));

  // The opponent's own ORDERS, read off the seat's wire: a red piece that changes cell, or a bot
  // action recorded at a later round. Enemy COUNT alone is not this row - production adds pieces to
  // a room whose AI never enters its pass, so a count delta would grade the wrong thing.
  mark("7: the opponent acts within ten rounds - a red piece MOVED to a new cell, or a bot order at a later round",
    watch.newActions.length > 0 || watch.moved.length > 0,
    JSON.stringify({ baseActionRounds, newActions: watch.newActions.slice(0, 5), moved: watch.moved.slice(0, 5), enemiesAtPress: war.enemies, maxEnemies: watch.maxEnemies }));

  const shot = path.join(OUT, "01-war-running.png");
  await page.screenshot({ path: shot });
  mark("8: 0 page errors for the whole run", pageErrors.length === 0, pageErrors.join(" | "));

  writeFileSync(path.join(OUT, "pb830-shots.json"), JSON.stringify({ shots: [shot], dialogs }, null, 2));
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
writeFileSync(path.join(OUT, "pb830-verdict.json"), JSON.stringify({ base: BASE, verdict, failed, passed: rows.length - failed, rows }, null, 2));
console.log("pb830 leg: " + verdict + " (" + (rows.length - failed) + " passed, " + failed + " failed) — " + OUT);
process.exit(failed === 0 ? 0 : 1);
