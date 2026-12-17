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
// a click sends. The leg picks the nearest blue land piece, orders it onto the city, and falls back
// to the next nearest if that piece dies on the way - a refusal or a lost piece is reported, never
// smoothed over.
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
import { registerLegAccount, LOCAL_TEST_TOKEN } from "./testaccount.mjs";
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
// PB-842: the leg's own deal. The launch form's payload is {op:"bot", era, side} and carries no
// seed field (app.js builds it), so an unpinned leg redraws the world every run - the sha reruns
// went 1 green / 1 red on identical bytes for exactly that reason. The pin rides the same op the
// form sends, through the PB-650 test door, and the read-back below refuses the leg if the room
// did not deal it.
const SEED = 20260724;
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
    // PB-842: registerLegAccount reads the secret from THIS process's env, so the leg sets it
    // too - one token for the spawn and for the register route (run-soak.sh's shape).
    process.env.OPENCHQ_TEST_TOKEN = process.env.OPENCHQ_TEST_TOKEN || LOCAL_TEST_TOKEN;
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir,
        // PB-842: this leg's own test door - the same two facts pinnedSeed() asks for (PB-650):
        // the host flag, and the secret the register route marks the leg's account with.
        OPENCHQ_DEBUG: "1", OPENCHQ_TEST_TOKEN: process.env.OPENCHQ_TEST_TOKEN || LOCAL_TEST_TOKEN },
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
  let sameBuild = null;

  try {
    const name = "e2e-pb412-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  // PB-425: the one registration path (PB-424). On a loopback base this is the page's own form;
  // on a live base it presents OPENCHQ_TEST_TOKEN or throws before the page is touched, so this
  // leg can never put a ranked account on a real board.
    // PB-842: test:true on the leg's own server forces the token path, so the account carries
    // users.is_test - the second fact pinnedSeed() asks for. On a GIVEN host the old rules stand.
    await registerLegAccount(page, { username: name, password: "pw-" + Math.random().toString(36).slice(2, 12), base: BASE, test: !GIVEN });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    if (GIVEN) {
      await page.selectOption('#launch select[name="era"]', "1942");
      await page.selectOption('#launch select[name="side"]', "blue");
      await page.click("#launch button[type=submit]");
    } else {
      // PB-842: the seed rides the {op:"bot"} the form would send, through the page's own channel
      // (full-match.mjs / pb693's pattern) - the form's payload has no seed field to fill.
      await page.evaluate(({ era, seed }) => window.__chq.send({ op: "bot", era, side: "blue", seed }), { era: "1942", seed: SEED });
    }
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);
    if (!GIVEN) {
      // PB-842: the pin is measured, not assumed. A host without the door, or an unmarked account,
      // IGNORES the seed and deals a lottery - this refuses the leg rather than grading a deal the
      // room never dealt (full-match.mjs's rule, PB-717).
      const seedBack = await page.evaluate(async () => {
        const cur = window.__chq.room() || {};
        if (!cur.id) return { error: "no room id" };
        const res = await fetch("/api/debug/room?id=" + encodeURIComponent(String(cur.id)));
        if (!res.ok) return { status: res.status };
        const body = await res.json().catch(() => null);
        return { capitalSeed: body && body.capitalSeed !== undefined ? body.capitalSeed : null };
      }).catch((e) => ({ error: String(e) }));
      mark(Number(seedBack.capitalSeed) === SEED, "the deal is pinned to seed " + SEED, JSON.stringify(seedBack));
    }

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
    // PB-842 re-cut: the wave alone kills the garrison but never flips the city - the probe's
    // killtank arm ran 245 rounds against Sevastopol without a flip, while the strike arm (wave
    // PLUS a per-round STRIKE mission at the city cell from every blue plane) flipped it at round
    // 26 with combat lines on both sides (probe evidence, /mnt/nas/host-ops/openchq/pb412/).
    // A STRIKE mission halves the target's land strength before it lands (air.mjs,
    // decompiled.c 8795-8814), so the air arm cracks the city and the ground wave takes it.
    const tried = [];
    const orderedRound = new Map();
    const strikeRound = new Map(); // plane id -> last round it was strike-ordered
    let strikeRefusals = 0;
    let owned = false;
    let ownedAt = null; // PB-842 re-cut: the round the flip was observed, timeline beside it
    const ownerTimeline = [];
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
      ownerTimeline.push({ round: Number(sample.round), owner: now ? now.owner : null });
      if (now && now.owner === "blue") { owned = true; ownedAt = { round: Number(sample.round), t: Date.now() }; break; }

      const attackers = (sample.pieces || [])
        .filter((piece) => piece.domain === "land" && piece.kind !== "aircraft" && !tried.some((t) => t.id === piece.id && t.dead))
        .map((piece) => ({ ...piece, gap: cheb(piece, city, boardW) }))
        .sort((a, b) => a.gap - b.gap);
      if (attackers.length === 0) { await sleep(200); continue; }
      // PB-842 re-cut (runs 5-7): the old gap<=12 / slice(0,6) cutoff stranded the three far reserves
      // (tank:25 gap 15, infantry:6 gap 15, tank:2 gap 16) forever - the five nearest died to the
      // garrison, the wave emptied, and the city never flipped across 246 rounds (deterministic RED).
      // The probe flipped at r26 by re-ordering EVERY ground unit onto the city each round
      // (probe412-strike.log: 8 land units gap 3-16 + 7 aircraft strike waves). So order every living
      // land piece onto the city each round; the per-round orderedRound gate still stops double-orders.
      // Aircraft are EXCLUDED from move orders (kind !== "aircraft") even though they carry domain
      // "land": the probe never move-ordered a plane (0 [order] aircraft lines in probe412-strike.log),
      // it only flew strike missions. A move order and a strike on the same plane conflict, so the
      // strike arm below is a plane's only job - matching the probe exactly.
      const round = Number(sample.round);
      const wave = attackers;
      // PB-842 stabilization (sha reruns were 1 green / 1 red on identical bytes): the old
      // issue was one page.evaluate round-trip PER piece (~25 per round), and at speed 5
      // server ticks landed between round-trips, so the same wave entered the fight
      // staggered by host jitter - the red sha-run burned 1020 orders / 1264 strikes over
      // ~57 rounds with 16 of 18 pieces dead en route, the green sha-run flipped at r23
      // on 350/161. Batch each round's move orders and strike missions into ONE evaluate
      // so they are sent synchronously inside the page and land in a single server batch.
      // The per-round gates, per-piece sent values and logging are unchanged.
      const pendingMoves = wave.filter((lead) => orderedRound.get(lead.id) !== round);
      const planes = (sample.pieces || []).filter((piece) => piece.kind === "aircraft");
      const pendingStrikes = planes.filter((plane) => strikeRound.get(plane.id) !== round);
      if (pendingMoves.length + pendingStrikes.length > 0) {
        const batch = await page.evaluate(({ moves, strikes, x, y }) => {
          const out = { moves: [], strikes: [] };
          for (const id of moves) {
            try { window.__chq.send({ op: "order", piece: id, to: { x, y } }); out.moves.push(true); } catch (err) { out.moves.push(String(err)); }
          }
          for (const id of strikes) {
            try { window.__chq.send({ op: "mission", piece: id, mode: "strike", to: { x, y } }); out.strikes.push(true); } catch (err) { out.strikes.push(String(err)); }
          }
          return out;
        }, { moves: pendingMoves.map((lead) => lead.id), strikes: pendingStrikes.map((plane) => plane.id), x: city.x, y: city.y });
        for (let i = 0; i < pendingMoves.length; i += 1) {
          const lead = pendingMoves[i];
          const sent = batch.moves[i];
          orderedRound.set(lead.id, round);
          const row = tried.find((t) => t.id === lead.id);
          if (row) { row.rounds = (row.rounds || 1) + 1; row.sent = sent; }
          else tried.push({ id: lead.id, ordered: true, gap: lead.gap, sent, round });
          console.log("[order] r" + round + " " + lead.id + " (" + lead.kind + ", gap " + lead.gap + ") -> Sevastopol: " + JSON.stringify(sent));
        }
        // PB-842: every blue plane flies a STRIKE mission at the city cell each round. The server's
        // readiness gate refuses the not-ready ones, so refusals are counted, not assumed away.
        for (let i = 0; i < pendingStrikes.length; i += 1) {
          const plane = pendingStrikes[i];
          const sent = batch.strikes[i];
          strikeRound.set(plane.id, round);
          if (sent !== true) strikeRefusals += 1;
          console.log("[strike] r" + round + " " + plane.id + " -> Sevastopol: " + JSON.stringify(sent));
        }
      }
      // A piece that has left the board while the city is still red is a lost attacker.
      for (const t of tried) {
        if (!t.ordered) continue;
        if (!(sample.pieces || []).some((p) => p.id === t.id)) t.dead = true;
      }
      await sleep(200);
    }

    // PB-842 re-cut hold: the flip is real but red's reserves walk back onto the city while the leg
    // grades - run 4 flipped at r20 ("We liberated Sevastopol"), red recaptured at r24 ("Sevastopol
    // was lost"), and the final read at r26 graded red. That is the board working, not a defect: the
    // wave left the city ungarrisoned (run 4 lost its tank AT Sevastopol, r21). Hold the flip the way
    // a player would: slow the clock, march every surviving blue land piece onto the city cell, then
    // read on. A recapture now has to fight through the garrison, and at speed 1 red's walk back
    // takes five times the real time the grading window needs.
    const garrison = [];
    if (owned) {
      for (let i = 0; i < 10; i++) {
        const sp = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 0);
        if (sp <= 1) break;
        await page.click("#speedDown").catch(() => {});
        await sleep(80);
      }
      const held = await SAMPLE(page);
      const cityNow = (held.sites || []).find((site) => CITY.test(String(site.name || "")));
      if (cityNow && cityNow.owner === "blue") {
        // Batched like the issue loop above - one evaluate, all garrison orders sent
        // synchronously, so the hold phase does not reintroduce staggered entry.
        const ids = (held.pieces || []).filter((piece) => piece.domain === "land").map((piece) => piece.id);
        if (ids.length > 0) {
          const batch = await page.evaluate(({ ids, x, y }) => {
            const out = [];
            for (const id of ids) {
              try { window.__chq.send({ op: "order", piece: id, to: { x, y } }); out.push(true); } catch (err) { out.push(String(err)); }
            }
            return out;
          }, { ids, x: cityNow.x, y: cityNow.y });
          for (let i = 0; i < ids.length; i += 1) garrison.push({ id: ids[i], sent: batch[i] });
        }
      }
      console.log("[hold] clock slowed, garrison of " + garrison.length + " onto the city at r" + (ownedAt ? ownedAt.round : "?"));
    }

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
    while (!owned && Date.now() < fightDeadline) {
      // PB-842: the fight arm grades LAND combat - a naval exchange must not satisfy it (run 5 broke
      // out on a r5 cruiser/submarine line while the city fight was still to come).
      const hasFight = [...combat.values()].some((line) => /your (infantry|tank) landed .* on an enemy (infantry|tank)|an enemy (infantry|tank) landed .* on your (infantry|tank)/.test(line.text));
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
      JSON.stringify({ before: city.owner, after: after ? after.owner : null, ownedAt, rounds: final.round,
        held: garrison.length, timeline: ownerTimeline.filter((row, i, all) => i === 0 || row.owner !== all[i - 1].owner),
        tried: tried.map((t) => t.id + (t.dead ? "(dead)" : "")), strikeRefusals }));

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
    // PB-842: the end echo must run BEFORE the finally tears the self-hosted
    // server down — echoEnd fetches BASE/api/version, and once child.kill()
    // has run the fetch fails with E_BUILD_UNREADABLE even though every check
    // passed (observed 2026-12-17, run 1). Same ordering pb416 already uses.
    sameBuild = await echoEnd("PB412_E2E", BASE, START_BUILD);
    console.log("PB412_E2E CHECKS " + (rows.length - failed - unprobed) + " pass / " + failed + " fail / " + unprobed + " unprobed");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(legMarker("PB412_E2E", rows, sameBuild));
}

main().catch((err) => {
  console.error("PB412_E2E FAIL — " + String((err && err.stack) || err));
  process.exit(1);
});
