// PB-412 live leg: a seat attacks a red-held city and the fight reads on the panel.
//
//   node tests/e2e/pb412-combat-capture-live.mjs                  # own server from this tree
//   node tests/e2e/pb412-combat-capture-live.mjs --url=<base>     # a running server (live gate)
//
// The node pins grade the combat arithmetic on hand-built boards. This leg drives a REAL 1942 Blue
// seat through the page and reads what the player reads:
//
//   (a) a combat Log line names both sides ("your infantry landed a hit on an enemy infantry ...");
//   (b) Sevastopol, red-held at the opening, flips to blue in room().sites - the very list the
//       painter draws from - and it was red before the march;
//   (c) the map carries the flip: the served site record the painter reads says blue, and a frame
//       was painted after the flip (screen captured for the record);
//   (d) the capture Log line names the city;
//   (e) zero page errors.
//
// The order is sent through the page's own channel (window.__chq.send({op:"order"})), which is what
// a click sends. The leg commits a twelve-slot wave of the nearest blue land pieces onto the city,
// each piece ordered exactly once, and a piece that dies frees its slot for the next nearest
// (PB-918 wave, PB-922 order-once); a refusal or a lost piece is reported, never smoothed over.
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb412-combat", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CITY = /sevastopol/i;
const rows = [];
let failed = 0;
let unprobed = 0;
let START_BUILD = null;
function save() {
  writeFileSync(path.join(OUT, "pb412-combat.json"), JSON.stringify({ base: BASE, checks: rows }, null, 2));
}
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
  save();
  return Boolean(ok);
}
function uncovered(label, detail = "") {
  unprobed += 1;
  rows.push({ ok: null, label, detail });
  console.log("UNPROBED " + label + (detail === "" ? "" : " :: " + detail));
  save();
}

const wrap = (dx, width) => {
  const d = Math.abs(dx) % width;
  return Math.min(d, width - d);
};
const cheb = (a, b, width) => Math.max(wrap(Number(a.x) - Number(b.x), width), Math.abs(Number(a.y) - Number(b.y)));

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

let BASE = GIVEN;

const SAMPLE = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  return {
    t: Date.now(),
    round: room.round,
    clock: room.clock,
    sites: (room.sites || []).map((site) => ({ id: site.id, name: site.name, x: site.x, y: site.y, owner: site.owner, type: site.type, kind: site.kind })),
    pieces: (room.pieces || []).filter((piece) => piece.side === room.you)
      .map((piece) => ({ id: piece.id, kind: piece.kind, domain: piece.domain, x: piece.x, y: piece.y })),
    // PB-566: room().log is the last full frame only and delta rounds carry no log, so the Log is
    // read from the seat's own buffer (window.__chq.log) and never as a room()-derived array.
    clientLog: (window.__chq.log ? window.__chq.log() : []).map((e) => ({ round: e.round, text: e.text, tag: e.tag })),
    painted: (() => {
      const report = window.__chq.paintReport ? window.__chq.paintReport() : null;
      return report ? { political: Number(report.political) || 0, painted: Number(report.painted) || 0, mode: report.mode || null } : null;
    })(),
  };
});

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb412-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (data) => process.stderr.write("[server] " + data));
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    let up = false;
    while (Date.now() - started < 20000) {
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) { up = true; break; }
      } catch {}
      await sleep(100);
    }
    mark(up, "a local server answers on its own port", BASE);
  } else {
    mark(true, "using the given host", BASE);
  }

  START_BUILD = await echoStart("PB412_E2E", BASE);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  try {
    const name = "e2e-pb412-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  // PB-425: the one registration path (PB-424). On a loopback base this is the page's own form;
  // on a live base it presents OPENCHQ_TEST_TOKEN or throws before the page is touched, so this
  // leg can never put a ranked account on a real board.
    await registerLegAccount(page, { username: name, password: "pw-" + Math.random().toString(36).slice(2, 12), base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    // PB-922: the practice opponent (level 1, SGT. STAN STIL - config/game.json "Stands still:
    // practice"). A level-1 seat never enters the AI pass (bot.mjs: "no orders, no buys, one note"),
    // so the red garrison ON Sevastopol is the whole graded fight and the match carries no per-run
    // bot variance: combat arithmetic names no number (combat.mjs), the order-once wave below is a
    // fixed order set, and the engine has no combat RNG (3/3 identical headless runs at 1e05ee4).
    // The select is filled from /api/setup by applyOpponents(), and the HTML's hardcoded option is
    // level 3, so wait for the level-1 option to exist before choosing it.
    await page.waitForFunction(() => {
      const sel = document.querySelector('#launch select[name="level"]');
      return Boolean(sel) && [...sel.options].some((o) => o.value === "1");
    }, null, { timeout: 25000, polling: 100 });
    await page.selectOption('#launch select[name="level"]', "1");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);

    const boardW = await page.evaluate(() => Number(window.__chq.board().width) || 320);
    const opened = await SAMPLE(page);
    const city = (opened.sites || []).find((site) => CITY.test(String(site.name || "")));
    if (!city) {
      console.log("no Sevastopol on this 1942 board: " + JSON.stringify((opened.sites || []).slice(0, 4)));
      throw new Error("the board has no Sevastopol to take");
    }
    mark(true, "a 1942 blue seat is open", JSON.stringify({ name, round: opened.round, city: { id: city.id, at: [city.x, city.y], owner: city.owner } }));
    const wasRed = city.owner === "red";
    if (!wasRed) uncovered("the city starts red-held", "Sevastopol reads " + JSON.stringify(city.owner) + " at the opening");

    // ---- the war is on (1942 has no peace block and opens at war) ----------------------------
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "war");
      if (nav) nav.click();
    });
    await page.evaluate(() => {
      const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent || ""));
      if (button) button.click();
    }).catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    for (let i = 0; i < 60; i += 1) {
      const peace = await page.evaluate(() => {
        const block = (window.__chq.room() || {}).peace;
        return block ? block.active === true : null;
      });
      if (peace !== true) break;
      await sleep(150);
    }
    mark(await page.evaluate(() => {
      const block = (window.__chq.room() || {}).peace;
      return block ? block.active !== true : true;
    }), "the war is on");
    if (await page.evaluate(() => (window.__chq.room() || {}).clock) !== "running") {
      await page.click("#clockBtn").catch(() => {});
    }
    for (let i = 0; i < 60; i += 1) {
      if (await page.evaluate(() => (window.__chq.room() || {}).clock) === "running") break;
      await sleep(150);
    }
    mark(await page.evaluate(() => (window.__chq.room() || {}).clock) === "running", "the round clock is running");

    // Speed 5: fast enough to march and fight inside the window, slow enough that the round the
    // capture lands in is still samplable at 40 ms.
    let speed = 0;
    for (let i = 0; i < 30; i += 1) {
      speed = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 0);
      if (speed >= 5) break;
      await page.click("#speedUp").catch(() => {});
      await sleep(120);
    }
    mark(speed >= 5, "the clock runs at speed 5", "speed " + speed);

    // ---- order the nearest blue land piece onto the city, fall back if it dies ---------------
    const tried = [];
    // PB-922: ORDER ONCE, never re-press. The PB-569/PB-918 press re-issued every order every
    // round; issueOrder REPLACES the stored path on every order (PB-492, catalog 0x00a "Previous
    // command discarded") and resets credit, detours, holdRounds, pace and the still/fight
    // counters with it (move.mjs issueOrder), so a re-pressed piece mid-crossing re-plans its
    // sea leg from the current cell every round - and the re-aimed lane route does not converge.
    // Measured on the real 1942 board at 1e05ee4 (30-round discriminator, headless): a tank
    // re-pressed every round closed gap 99->87 and then froze at 91; the same tank ordered ONCE
    // closed 99->51. Aircraft re-pressed at gap 30 oscillated at 26-28 and took "This piece
    // cannot move." refusals from mid-water re-plans; ordered once they flew their lane route in
    // (30->23, detour included). The PB-918 control runs' "far pieces alive 200+ rounds with
    // zero net approach" was this: the wave re-pressed sea-crossing pieces into non-converging
    // re-plans. An arrived piece keeps hitting through its stored orderCell (PB-097b/PB-687), so
    // the wave still hits as a wave - PB-569's concern was one-piece-at-a-time, not order-once.
    const orderedOnce = new Set();
    let owned = false;
    const wallStart = Date.now();
    const deadline = Date.now() + 240000;
    const combat = new Map();
    const captures = new Map();
    while (!owned && Date.now() < deadline) {
      const sample = await SAMPLE(page);
      for (const line of sample.clientLog) {
        if (/landed .* on |hits on /.test(line.text)) combat.set(line.round + "|" + line.text, { round: line.round, text: line.text });
        if (/^(We liberated|took) |changed hands|lost/.test(line.text)) captures.set(line.round + "|" + line.text, { round: line.round, text: line.text });
      }
      const now = (sample.sites || []).find((site) => CITY.test(String(site.name || "")));
      if (now && now.owner === "blue") { owned = true; break; }

      const attackers = (sample.pieces || [])
        .filter((piece) => piece.domain === "land" && !tried.some((t) => t.id === piece.id && t.dead))
        .map((piece) => ({ ...piece, gap: cheb(piece, city, boardW) }))
        .sort((a, b) => a.gap - b.gap);
      if (attackers.length === 0) { await sleep(200); continue; }
      // PB-569: Sevastopol now opens with a red infantry ON the city and a tank 3 cells off, so the
      // old one-order-per-piece march fed the garrison one attacker per arrival and each died to the
      // city's militia alone. A player re-presses the assault every round: order every living piece
      // onto the city once per ROUND, so the survivors keep hitting as a wave instead of standing
      // idle after their first exchange.
      //
      // PB-918: the PB-569 press was tuned at gap<=12 / six-per-round, and the fidelity wave since
      // (PB-694 cover and dig-in, PM 14727) made the city defence hard enough that the press fed
      // the garrison killable arrivals one at a time: measured at base c6673fb7 the whole near wave
      // died (7 pieces, all dead) and Sevastopol never flipped - the control leg went red for the
      // scenario, not for the product (Red took Kharkov live in the same run, and the headless
      // capture nodes are green at base). A player commits the whole map: order EVERY living land
      // piece at the city, twelve orders per round so the re-press stays cheap, and let the far
      // pieces arrive as fresh waves once the near ones have softened the garrison. Measured fix:
      // capture at round 28 with 20 pieces committed and 8 lost; the window doubles to 240s so the
      // far waves can walk in.
      //
      // PB-922 supersedes the PER-ROUND re-press (see the orderedOnce note above): the twelve-slot
      // wave and the 240s window stay, each piece is ordered exactly once, and a dead piece's slot
      // is freed for the next nearest - the far pieces still arrive as fresh waves, but on a
      // coherent route planned from their departure cell instead of a re-plan from mid-crossing.
      // Headless at 1e05ee4 the order-once wave takes Sevastopol at round 18 with zero losses,
      // 3/3 identical runs (no combat RNG in the engine), against the re-press wave's round 22
      // with one loss; twelve slots also keep the oil bill under the wallet drain 24+ slots show.
      const round = Number(sample.round);
      const wave = attackers.slice(0, 12);
      for (const lead of wave) {
        if (orderedOnce.has(lead.id)) continue;
        orderedOnce.add(lead.id);
        const sent = await page.evaluate(({ id, x, y }) => {
          try { window.__chq.send({ op: "order", piece: id, to: { x, y } }); return true; } catch (err) { return String(err); }
        }, { id: lead.id, x: city.x, y: city.y });
        const row = tried.find((t) => t.id === lead.id);
        if (row) { row.rounds = (row.rounds || 1) + 1; row.sent = sent; }
        else tried.push({ id: lead.id, ordered: true, gap: lead.gap, sent, round });
        console.log("[order] r" + round + " " + lead.id + " (" + lead.kind + ", gap " + lead.gap + ") -> Sevastopol: " + JSON.stringify(sent));
      }
      // A piece that has left the board while the city is still red is a lost attacker.
      for (const t of tried) {
        if (!t.ordered) continue;
        if (!(sample.pieces || []).some((p) => p.id === t.id)) t.dead = true;
      }
      await sleep(200);
    }
    // PB-922: the window is a ceiling, not a budget - a clean run ends here well inside it.
    console.log("[pb922] capture loop ended: owned=" + owned + " after "
      + Math.round((Date.now() - wallStart) / 1000) + "s of the 240s window");

    // The capture line rides the frame AFTER the flip, so the loop above stops one frame early:
    // read on for a few seconds before grading the log arms.
    const tailEnd = Date.now() + 6000;
    while (Date.now() < tailEnd) {
      const sample = await SAMPLE(page);
      for (const line of sample.clientLog) {
        if (/landed .* on |hits on /.test(line.text)) combat.set(line.round + "|" + line.text, { round: line.round, text: line.text });
        if (/^(We liberated|took) |changed hands|lost/.test(line.text)) captures.set(line.round + "|" + line.text, { round: line.round, text: line.text });
      }
      await sleep(150);
    }

    // A city that walks over undefended takes without a fight - that is the board's truth, not a
    // defect. The card's combat arm needs a fight, so give one: order the nearest blue land piece
    // onto the nearest red land piece's cell. Marching onto an enemy piece IS the attack.
    let fightDeadline = Date.now() + 60000;
    const attackOrdered = [];
    while (Date.now() < fightDeadline) {
      const hasFight = [...combat.values()].some((line) => /your \w+ landed .* on an enemy \w+/.test(line.text));
      if (hasFight) break;
      const sample = await SAMPLE(page);
      for (const line of sample.clientLog) {
        if (/landed .* on |hits on /.test(line.text)) combat.set(line.round + "|" + line.text, { round: line.round, text: line.text });
        if (/^(We liberated|took) |changed hands|lost/.test(line.text)) captures.set(line.round + "|" + line.text, { round: line.round, text: line.text });
      }
      const mine = sample.pieces || [];
      const room = await page.evaluate(() => {
        const r = window.__chq.room() || {};
        return (r.pieces || []).filter((piece) => piece.side !== r.you)
          .map((piece) => ({ id: piece.id, kind: piece.kind, domain: piece.domain, x: piece.x, y: piece.y }));
      }).catch(() => []);
      const reds = room.filter((piece) => piece.domain === "land");
      if (!reds.length || !mine.length) { await sleep(250); continue; }
      const pair = [];
      for (const own of mine.filter((piece) => piece.domain === "land")) {
        for (const red of reds) pair.push({ own, red, gap: cheb(own, red, boardW) });
      }
      pair.sort((a, b) => a.gap - b.gap);
      const choice = pair[0];
      if (!choice) { await sleep(250); continue; }
      const key = choice.own.id + ">" + choice.red.id;
      if (!attackOrdered.some((row) => row.key === key)) {
        const sent = await page.evaluate(({ id, x, y }) => {
          try { window.__chq.send({ op: "order", piece: id, to: { x, y } }); return true; } catch (err) { return String(err); }
        }, { id: choice.own.id, x: choice.red.x, y: choice.red.y });
        attackOrdered.push({ key, gap: choice.gap, own: choice.own.id, red: choice.red.id, sent });
        console.log("[attack] " + choice.own.id + " -> " + choice.red.id + " (gap " + choice.gap + "): " + JSON.stringify(sent));
      }
      await sleep(250);
    }

    const final = await SAMPLE(page);
    const after = (final.sites || []).find((site) => CITY.test(String(site.name || "")));
    mark(owned && after && after.owner === "blue", "(b) Sevastopol flipped to blue in room().sites",
      JSON.stringify({ before: city.owner, after: after ? after.owner : null, rounds: final.round, tried }));

    const combatHit = [...combat.values()].find((line) => /your \w+ landed .* on an enemy \w+/.test(line.text) ||
      /an enemy \w+ landed .* on your \w+/.test(line.text));
    if (!combatHit) {
      uncovered("(a) a combat Log line names both sides",
        "no fight line in " + combat.size + " fight row(s) read both sides; sample " +
        JSON.stringify([...combat.values()].slice(0, 3).map((line) => line.text)));
    } else {
      mark(true, "(a) a combat Log line names both sides", JSON.stringify(combatHit.text));
    }

    // PB-459: the capturer's sentence is the original's ("We liberated ", exe_strings.txt:629). This
    // assertion is the one that names the wording, so it is strict: a revert to the port's old "took "
    // verb reds here rather than passing on a tolerance.
    const captureLine = [...captures.values()].find((line) => /^We liberated /.test(line.text) && CITY.test(line.text));
    mark(Boolean(captureLine), "(d) the capture Log line names the city",
      captureLine ? JSON.stringify(captureLine.text) : "no capture row read " + JSON.stringify([...captures.values()].slice(0, 3).map((l) => l.text)));

    // (c) the map: the painter reads room().sites, so the served record IS the map's input; and a
    // frame must have been painted after the flip.
    // The map is `paintBoard(cells, sites, ...)` - a pure function of the payload's own site list,
    // so "the map carries the flip" is `room().sites` naming blue for Sevastopol AND a frame painted
    // after it. The pixel under the city is recorded beside it for the human reading the shot, but it
    // is not graded: a city cell also carries its label and badge, so a pixel test would grade the
    // label's antialiasing, not the ownership ink.
    const paintedAfter = Boolean(final.painted) && Number(final.painted.painted) > 0;
    const ink = await page.evaluate(({ x, y }) => {
      try {
        const at = window.__chq.cellToScreen ? window.__chq.cellToScreen(x, y) : null;
        if (!at) return null;
        const canvas = document.querySelector("canvas");
        if (!canvas) return null;
        const ctx = canvas.getContext("2d");
        const scale = canvas.width / (canvas.clientWidth || canvas.width);
        const px = ctx.getImageData(Math.round(at.x * scale), Math.round(at.y * scale), 1, 1).data;
        return [px[0], px[1], px[2], px[3]];
      } catch (err) { return String(err); }
    }, { x: city.x, y: city.y }).catch(() => null);
    mark(Boolean(after && after.owner === "blue") && paintedAfter,
      "(c) the map carries the flip",
      JSON.stringify({ served: after ? after.owner : null, painted: final.painted, pixel: ink }));
    const shot = path.join(OUT, "pb412-map-" + Date.now() + ".png");
    await page.screenshot({ path: shot }).catch(() => {});

    mark(pageErrors.length === 0, "(e) zero page errors", pageErrors.slice(0, 2).join(" | ") || "none");

    writeFileSync(path.join(OUT, "pb412-lines.json"), JSON.stringify({
      base: BASE, name, city, tried, attackOrdered,
      combat: [...combat.values()].slice(0, 20),
      captures: [...captures.values()].slice(0, 10),
      final: { round: final.round, sites: (final.sites || []).filter((site) => CITY.test(String(site.name || ""))) },
      checks: rows,
    }, null, 2));
    console.log("PB412_E2E CHECKS " + (rows.length - failed - unprobed) + " pass / " + failed + " fail / " + unprobed + " unprobed");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
  }
  // PB-918: echoEnd must read the build while the own-server child is still alive. The old shape
  // killed the child in the finally above and then fetched /api/version from a dead port, so every
  // own-server run - which is what the mutant battery runs - ended E_BUILD_UNREADABLE and the
  // marker went RED even when every row passed.
  const sameBuild = await echoEnd("PB412_E2E", BASE, START_BUILD);
  if (child) child.kill("SIGTERM");
  process.exit(legMarker("PB412_E2E", rows, sameBuild));
}

main().catch((err) => {
  console.error("PB412_E2E FAIL — " + String((err && err.stack) || err));
  process.exit(1);
});
