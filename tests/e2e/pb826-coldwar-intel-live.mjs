// PB-826 live leg: the 1986 cold war's two rules, read from a real Blue seat at round 0.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<sha>] -- \
//     node tests/e2e/pb826-coldwar-intel-live.mjs [--out=<dir>]
//   node tests/e2e/pb826-coldwar-intel-live.mjs --url=<host> [--out=<dir>]
//
// Manual printed p.31: "At the start of the 1986 and 2023 scenarios ... peacetime conditions
// prevail. At the start of the game, this is called the cold war." And, in the same paragraph:
// "during peacetime, the opposing player's troops are 'invisible'" - except to an Intel Scan,
// which reveals the units beneath a bar crossing the board and tells the other side it was read.
// The code carries both halves: view.mjs's seenReason() answers sight with false while peace is on
// (liveSight's `if (peace || hidden) return false`) and consults the scan AFTER that gate, and
// log.mjs:843 prints "the mandatory peace has run out; either side may begin hostilities" when the
// window reaches zero.
//
// The two older page legs each hold one half and neither holds this one:
//   * pb245b-coldwar.mjs opens a 1986 cold war and proves the enemy is invisible, but transfers a
//     unit and presses Begin Hostilities - no Intel purchase, and the war ends before any window
//     runs out;
//   * pb409-reveal-live.mjs / pb394-intel-bar.mjs buy the Intel scan at WAR (the cold war is spent
//     first, precisely because a held board refuses every tool row), so the scan they grade is not
//     the peacetime door p.31 describes;
//   * pb507-peaceclock-live.mjs runs the window to zero and presses the press, but buys nothing and
//     reads no Intel line.
// So this leg is the missing combination, and it grades it at round 0 where the cold war actually
// is. It never presses Begin Hostilities: the run-out sentence is the counter's own report, and the
// press is PB-507's arm.
//
// THE ARMS, all read from the page the player sees (window.__chq.room() / .scan() / .log()):
//   1  the deal: 1986, Blue, round 0, the clock held, peace.active and coldWar;
//   2  the clock, proved RUNNING by two frames received after the click (peace-wait.mjs), because
//      lobby.mjs steps the window only for a running room and refuses every tool row on a held one;
//   3  FOG: over N samples at round 0, the seat's payload carries its own pieces and ZERO enemy
//      pieces - p.31's invisibility, measured on the wire, not counted off a picture;
//   4  the Kit takes the Intel row while the cold war is still on, and the ack charges the roster
//      price and names how many units it reveals;
//   5  REVEAL: at least one enemy piece reaches the seat with source "intel" and at least one Log
//      line says "revealed by Intel", while peace is STILL active - the one door through p.31's fog;
//   6  the fog closes again once the bar has passed (the reveal is the bar's lifetime, not the
//      round's), and the round is still 0 - no round runs in the cold war (T-035);
//   7  the window runs out and the seat reads "the mandatory peace has run out";
//   8  zero page errors, and one 1280x800 screenshot of the reveal.
//
// Every row names the value it read, and a row this board did not produce is FAILED, never skipped:
// the leg buys the scan itself, so the reveal is not a fixture waiting to be seen.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baseOrExit, argOf } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount, isLoopback } from "./testaccount.mjs";
import { ensurePeaceClock, waitForPeaceElapsed } from "./peace-wait.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = baseOrExit();
const OUT = evidenceDir("pb826-coldwar-intel", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
let failed = 0;
function save() {
  writeFileSync(path.join(OUT, "pb826-coldwar-intel.json"), JSON.stringify({ base: BASE, checks: rows }, null, 2));
}
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
  save();
  return Boolean(ok);
}

// One page task: the room, the bar, the seat's own Log buffer and the payload are read at one
// instant, so a line is graded against the board that was on screen when the page painted it.
// PB-566: the Log comes from the seat's buffer (window.__chq.log()), never room().log - a delta
// round carries no log array, so room().log cannot feed a multi-second sweep.
const SAMPLE = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  const scan = window.__chq.scan();
  const pieces = Array.isArray(room.pieces) ? room.pieces : [];
  const lines = window.__chq.log() || [];
  const text = (e) => String((e && e.text) || "");
  return {
    t: Date.now(),
    era: room.era || null,
    you: room.you || null,
    round: room.round,
    clock: room.clock || null,
    mode: room.mode || null,
    peace: room.peace
      ? { active: room.peace.active === true, coldWar: room.peace.coldWar === true, units: Number(room.peace.units), seconds: Number(room.peace.seconds) }
      : null,
    own: pieces.filter((p) => p && p.side === room.you).length,
    enemies: pieces.filter((p) => p && p.side !== room.you)
      .map((p) => ({ id: p.id, x: p.x, y: p.y, source: p.source || null })),
    scan: scan ? { lead: scan.lead, trail: scan.trail, done: scan.done === true, intelIds: scan.intelIds || [] } : null,
    intelLines: lines.filter((e) => /by Intel/.test(text(e))).map((e) => ({ round: e.round, text: text(e) })),
    peaceLines: lines.filter((e) => /mandatory peace has run out/i.test(text(e))).map((e) => ({ round: e.round, text: text(e) })),
  };
});

async function main() {
  const { chromium } = await loadPlaywright();
  const version = await (await fetch(BASE + "/api/version", { cache: "no-store" })).json().catch(() => null);
  mark("the host names its literal", Boolean(version && version.commit), JSON.stringify(version));

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: VIEWPORT });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  const shots = [];

  try {
    const name = "e2e-pb826-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    // The token door on BOTH base classes: a live host needs it (PB-422), and the loopback
    // pre-check takes the same path so the two runs grade the same registration.
    await registerLegAccount(page, {
      username: name,
      password: "pw-" + Math.random().toString(36).slice(2, 14),
      base: BASE,
      test: true,
    });
    if (isLoopback(BASE)) await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => {
      const room = window.__chq && window.__chq.room();
      return Boolean(room) && room.round !== undefined && room.mode === "bot";
    }, null, { timeout: 30000, polling: 100 });
    await sleep(500);

    // ---- 1. the deal -----------------------------------------------------------------------
    const opened = await SAMPLE(page);
    mark("1: the deal is a 1986 Blue bot room at round 0 in the cold war, clock held",
      opened.era === "1986" && opened.you === "blue" && opened.mode === "bot" &&
        Number(opened.round) === 0 && opened.peace !== null && opened.peace.active === true &&
        opened.peace.coldWar === true && opened.clock === "held",
      JSON.stringify({ era: opened.era, you: opened.you, round: opened.round, clock: opened.clock, peace: opened.peace }));

    // ---- 2. the clock, proved by state (lobby steps the window only for a running room) -----
    const clock = await ensurePeaceClock(page);
    mark("2: the clock reads RUNNING on a frame received after the click",
      clock.running === true && clock.clock === "running", JSON.stringify(clock));

    // ---- 3. fog at round 0 -----------------------------------------------------------------
    const fog = [];
    for (let i = 0; i < 8; i += 1) {
      fog.push(await SAMPLE(page));
      await sleep(350);
    }
    const fogFoes = fog.reduce((sum, s) => sum + s.enemies.length, 0);
    const fogOwn = Math.min(...fog.map((s) => s.own));
    const fogRound = Math.max(...fog.map((s) => Number(s.round) || 0));
    mark("3: p.31 fog - the seat holds its own pieces and reads ZERO enemy pieces at round 0",
      fogFoes === 0 && fogOwn > 0 && fogRound === 0 && fog.every((s) => s.peace && s.peace.active === true),
      JSON.stringify({ samples: fog.length, enemyPiecesSeen: fogFoes, ownPiecesMin: fogOwn, maxRound: fogRound }));

    // ---- 4. the Kit takes the Intel row while the cold war is still on ----------------------
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "kit");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 15000 });
    const took = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll("#dialogBody .shop.tools button, #dialog .shop.tools button")];
      const button = buttons.find((b) => /^intel$/i.test((b.textContent || "").trim()));
      if (!button) return { ok: false, seen: buttons.map((b) => (b.textContent || "").trim()) };
      if (button.disabled) return { ok: false, disabled: true, title: button.title };
      button.click();
      return { ok: true };
    });
    await page.keyboard.press("Escape").catch(() => {});
    const ack = await (async () => {
      for (let i = 0; i < 40; i += 1) {
        const hit = await page.evaluate(() => (window.__chq.events() || []).filter((e) => e && e.type === "intel").pop() || null);
        if (hit) return hit;
        await sleep(100);
      }
      return null;
    })();
    mark("4: the Kit takes the Intel row inside the cold war and the ack charges it",
      took.ok === true && Boolean(ack) && Number(ack.reveals) > 0 && Number(ack.cost) === 10000,
      JSON.stringify({ took, ack: ack ? { type: ack.type, reveals: ack.reveals, cost: ack.cost, note: ack.note } : null }));

    // ---- 5. the reveal, and 6. the fog closing again ---------------------------------------
    // The bar crosses in 15.85 s (Q51's measured span), so a 22 s window holds the whole pass
    // plus the frames that clear it.
    const pass = { firstEnemyAt: null, maxEnemies: 0, intelSources: 0, line: null, endedAt: null };
    const deadline = Date.now() + 22000;
    let revealed = false;
    while (Date.now() < deadline) {
      const sample = await SAMPLE(page);
      if (sample.enemies.length > 0) {
        if (pass.firstEnemyAt === null) pass.firstEnemyAt = sample.t;
        pass.maxEnemies = Math.max(pass.maxEnemies, sample.enemies.length);
        if (!revealed && sample.enemies.some((p) => p.source === "intel")) {
          const shot = path.join(OUT, "s1-intel-reveal-" + new Date().toISOString().replace(/[:.]/g, "-") + ".png");
          await page.screenshot({ path: shot });
          shots.push(shot);
          revealed = true;
        }
      }
      pass.intelSources = Math.max(pass.intelSources, sample.enemies.filter((p) => p.source === "intel").length);
      if (!pass.line && sample.intelLines.length) pass.line = sample.intelLines[0];
      if (pass.line && pass.intelSources > 0 && sample.scan && sample.scan.done) break;
      await sleep(300);
    }
    const atReveal = await SAMPLE(page);
    mark("5: the Intel scan is the one door through the fog - an enemy piece and its line reach the seat",
      pass.intelSources > 0 && Boolean(pass.line) && atReveal.peace !== null && atReveal.peace.active === true,
      JSON.stringify({ intelSourcePieces: pass.intelSources, maxEnemiesOnWire: pass.maxEnemies, line: pass.line,
        peaceAtReveal: atReveal.peace }));
    mark("6: the bar's lifetime is the reveal's - no round ran, and the fog closes when it has passed",
      Number(atReveal.round) === 0,
      JSON.stringify({ roundAtReveal: atReveal.round, scan: atReveal.scan }));
    const closed = await (async () => {
      const t0 = Date.now();
      let last = null;
      while (Date.now() - t0 < 12000) {
        last = await SAMPLE(page);
        const done = !last.scan || last.scan.done === true;
        if (done && last.enemies.length === 0) return { ok: true, waited: Date.now() - t0, sample: last };
        await sleep(300);
      }
      return { ok: false, waited: Date.now() - t0, sample: last };
    })();
    mark("6b: with the pass over and the peace still on, the enemy is invisible again",
      closed.ok === true && closed.sample.peace && closed.sample.peace.active === true,
      JSON.stringify({ waitedMs: closed.waited, enemies: closed.sample ? closed.sample.enemies.length : null,
        scan: closed.sample ? closed.sample.scan : null, peace: closed.sample ? closed.sample.peace : null }));

    // ---- 7. the window runs out and the seat is told ---------------------------------------
    const spent = await waitForPeaceElapsed(page, { timeout: 320000 });
    const told = await (async () => {
      const t0 = Date.now();
      let last = null;
      while (Date.now() - t0 < 15000) {
        last = await SAMPLE(page);
        if (last.peaceLines.length) return { ok: true, line: last.peaceLines[0], sample: last };
        await sleep(300);
      }
      return { ok: false, sample: last };
    })();
    mark("7: the mandatory peace runs out and the seat reads the line",
      spent.elapsed === true && told.ok === true && /mandatory peace has run out/i.test(told.line.text),
      JSON.stringify({ window: spent, line: told.ok ? told.line : null,
        peaceNow: told.sample ? told.sample.peace : null }));

    // ---- 8. the page, and the evidence -----------------------------------------------------
    mark("8: zero page errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
    const finalShot = path.join(OUT, "s2-peace-run-out.png");
    await page.screenshot({ path: finalShot });
    shots.push(finalShot);
    mark("8b: a 1280x800 shot of the seat (the reveal and the run-out are in the evidence dir)",
      shots.length >= 2, JSON.stringify(shots.map((p) => path.basename(p))));
  } finally {
    save();
    await browser.close().catch(() => {});
  }
  console.log("PB826 E2E " + (failed ? "RED " + failed + "/" + rows.length : "OK " + rows.length + "/" + rows.length));
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("LEG ERROR " + (err && err.stack ? err.stack : err));
  process.exit(2);
});
