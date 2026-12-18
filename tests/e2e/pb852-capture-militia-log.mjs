// PB-852 live leg: a real 1942 city capture WITH the militia fight on the way in, and the Log's
// raw-ID guard over the whole buffer the war leaves behind.
//
//   node tests/e2e/pb852-capture-militia-log.mjs                 # starts its own server
//   node tests/e2e/pb852-capture-militia-log.mjs --url=<base>    # use a running server
//   [--out=dir]
//
// Coverage map (the verify-first half of the card, PM 17408):
//   * pb590-combat-log-live.mjs already grades the exchange row (p.22) and the militia row (p.10)
//     BY NAME on a live 1942 fight - this leg keeps both regex pins so the militia beat is graded,
//     not merely witnessed, but it does NOT re-own the named-pair grading.
//   * pb412-combat-capture-live.mjs already grades the capture flip - but its Run 5 proved the
//     board's truth about Sevastopol: the opening wave dies there (246 rounds, every piece dead,
//     owner still red - "not a product defect"). So this leg picks its target from the opening
//     census instead: the nearest UNGARRISONED red city (Yokohama on the shipped board, gap 8 from
//     a blue infantry). A walk-in attacker takes the city's 2 on arrival (the militia is the city's
//     producer, garrison or not - combat.mjs (a): "every enemy piece standing inside the city,
//     defender or not"), and the capture lands the round after (economy.mjs: holder bit on the
//     cell, no hold required).
//   * NEITHER leg scans the seat's Log buffer for what the manual forbids: raw internal IDs in a
//     line the player reads. That is the arm this leg adds. The guard is the WHOLE buffer, not the
//     graded rows: a capture line that grew a site id, a fight line that grew a piece id, or a
//     wire kind leaking through unitNoun's fallback (units.mjs: "A kind the table has never heard
//     of still reads as a noun rather than as a bare wire id") would ride past every per-row regex
//     and only a buffer-wide scan reds it.
//
// The p.22 exchange is forced, not waited for: after the capture, pb412's own fallback recipe
// orders the nearest blue land piece onto the nearest red piece's cell ("marching onto an enemy
// piece IS the attack"), so the fight line is deterministic inside the phase deadline.
//
// What the player reads is the line's TEXT: logview.mjs paints {round, text} and the key/tag/cell
// fields are dedupe/jump metadata the panel never prints, so the scan grades text alone.
//
// The pin is pin.mjs's: CHQ_EXPECT must prefix the served commit, or the leg exits 2 before the
// browser opens. A self-started server has no --url, so the pin is a NAMED skip there.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { unitNoun } from "../../web/public/units.mjs";

import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const argOf = (name, fallback = "") => {
  const flag = "--" + name + "=";
  const hit = process.argv.find((value) => value.startsWith(flag));
  if (hit) return hit.slice(flag.length);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};
const BASE0 = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb852-capture-militia-log", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const EXPECTED = 6;

const EXCHANGE = /^your ([\w ]+?) landed (?:a hit|\d+ hits) on an enemy ([\w ]+?) for [\d.]+(?: \(\d+ left\))?$/;
const MILITIA = /^an enemy militia landed (?:a hit|\d+ hits) on your ([\w ]+?) for [\d.]+(?: \(\d+ left\))?$/;

// The raw-ID guard: four shapes a raw internal ID takes in this port's wire vocabulary, and the
// promise each one pins. A line the player reads carries place names and unit nouns and NOTHING
// else - no piece id ("blue:open:infantry:24", "militia:64"), no bare numeric site/field reference,
// no hex token, no camelCase wire kind.
const RAW_ID_PATTERNS = [
  { re: /\b(?:blue|red|militia):[a-z0-9][a-z0-9:-]*/i, what: "piece or militia wire id (side:kind:serial shape)" },
  { re: /\b(?:site|field|piece|unit|slot)\s*#?\d+\b/i, what: "bare numeric id reference" },
  { re: /\b0x[0-9a-fA-F]{2,}\b/, what: "hex wire token" },
  { re: /\b[a-z]+[A-Z][a-zA-Z]*\b/, what: "camelCase wire kind token" },
];

function rawIdHit(text) {
  const line = String(text || "");
  for (const pattern of RAW_ID_PATTERNS) {
    const hit = pattern.re.exec(line);
    if (hit) return { what: pattern.what, token: hit[0] };
  }
  return null;
}

const results = [];
function check(ok, label, detail = "") {
  results.push({ ok: Boolean(ok), label, detail: detail === "" ? "" : String(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + detail : ""));
  return Boolean(ok);
}

const wrap = (dx, width) => {
  const d = Math.abs(dx) % width;
  return Math.min(d, width - d);
};
const cheb = (a, b, width) => Math.max(wrap(Number(a.x) - Number(b.x), width), Math.abs(Number(a.y) - Number(b.y)));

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

const SAMPLE = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  return {
    t: Date.now(),
    round: Number(room.round) || 0,
    clock: room.clock,
    speed: Number(room.speed) || 0,
    you: room.you,
    width: Number(window.__chq.board().width) || 320,
    sites: (room.sites || []).map((site) => ({ id: site.id, name: site.name, kind: site.kind, x: site.x, y: site.y, owner: site.owner })),
    pieces: (room.pieces || []).map((piece) => ({ id: piece.id, side: piece.side, kind: piece.kind, domain: piece.domain, x: piece.x, y: piece.y })),
    // PB-566: room().log is the last full frame only and delta rounds carry no log, so the Log is
    // read from the seat's own buffer (window.__chq.log), never as a room()-derived array.
    clientLog: (window.__chq.log ? window.__chq.log() : []).map((line) => ({ round: line.round, text: line.text, tag: line.tag })),
  };
});

// The opening census: red-held cities (never a capital - taking one ends the war before the
// exchange phase can run), ungarrisoned first, then by the reach of a blue GROUND piece (domain
// land, not aircraft - air cannot take a city and only noises the order log).
function pickTarget(sample) {
  const ground = (sample.pieces || []).filter((piece) => piece.side === sample.you && piece.domain === "land" && piece.kind !== "aircraft");
  const candidates = [];
  for (const site of sample.sites || []) {
    if (!site.owner || site.owner === sample.you) continue;
    if (String(site.kind) !== "city") continue;
    const garrison = (sample.pieces || []).filter((piece) => piece.side && piece.side !== sample.you
      && Number(piece.x) === Number(site.x) && Number(piece.y) === Number(site.y));
    let nearest = null;
    for (const piece of ground) {
      const gap = cheb(piece, site, sample.width);
      if (!nearest || gap < nearest.gap) nearest = { id: piece.id, kind: piece.kind, gap };
    }
    candidates.push({ site, garrison, nearest });
  }
  const open = candidates.filter((row) => row.nearest && row.garrison.length === 0 && row.nearest.gap <= 15);
  const pool = open.length ? open : candidates.filter((row) => row.nearest);
  pool.sort((a, b) => (a.garrison.length - b.garrison.length) || (a.nearest.gap - b.nearest.gap));
  return pool[0] || null;
}

let BASE = BASE0;
let server = null;
try {
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb852-"));
    server = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stderr.on("data", (data) => process.stderr.write("[server] " + data));
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    while (Date.now() - started < 20000) {
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) break;
      } catch {}
      await sleep(100);
    }
  }

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String((err && err.message) || err)));

  try {
    const name = "e2e-pb852-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await registerLegAccount(page, { username: name, password: "pw-" + Math.random().toString(36).slice(2, 12), base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);

    // A 1942 seat opens at war, but the peace door is pressed if the board says otherwise (it is a
    // no-op on this era and keeps the leg honest on a board that ever gains a cold war).
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "war");
      if (nav) nav.click();
    });
    await page.evaluate(() => {
      const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent || ""));
      if (button) button.click();
    }).catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    if (await page.evaluate(() => (window.__chq.room() || {}).clock) !== "running") {
      await page.click("#clockBtn").catch(() => {});
    }
    for (let i = 0; i < 30; i += 1) {
      const speed = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 0);
      if (speed >= 5) break;
      await page.click("#speedUp").catch(() => {});
      await sleep(120);
    }

    // ---- arm 1: the opening subject ---------------------------------------------------------------
    const opening = await SAMPLE(page);
    const target = pickTarget(opening);
    check(Boolean(target && target.site && target.nearest),
      "the 1942 blue seat opens with a red-held city a blue ground piece can reach",
      target ? JSON.stringify({ round: opening.round, city: { name: target.site.name, at: [target.site.x, target.site.y], owner: target.site.owner, garrison: target.garrison.length }, nearest: target.nearest })
        : "no red-held city within a ground piece's 15 cells");

    const city0 = target ? target.site : null;
    const orderedRound = new Map();
    const orderedNouns = new Set();
    const seenLines = new Map(); // round|text -> line, every line the buffer ever showed us
    const scan = (sample) => { for (const line of sample.clientLog) seenLines.set(line.round + "|" + line.text, line); };

    let owned = false;
    let finalSample = opening;

    if (city0) {
      // ---- the wave (PB-412/PB-569 recipe): every living blue ground piece inside 12 cells, once per round
      const tried = [];
      const deadline = Date.now() + 150000;
      while (!owned && Date.now() < deadline) {
        const sample = await SAMPLE(page);
        finalSample = sample;
        scan(sample);
        const now = (sample.sites || []).find((site) => site.name === city0.name);
        if (now && now.owner === sample.you) { owned = true; break; }

        const attackers = (sample.pieces || [])
          .filter((piece) => piece.side === sample.you && piece.domain === "land" && piece.kind !== "aircraft" && !tried.some((t) => t.id === piece.id && t.dead))
          .map((piece) => ({ ...piece, gap: cheb(piece, city0, sample.width) }))
          .sort((a, b) => a.gap - b.gap);
        const round = Number(sample.round);
        const wave = attackers.filter((piece) => piece.gap <= 12).slice(0, 6);
        for (const lead of wave) {
          if (orderedRound.get(lead.id) === round) continue;
          const sent = await page.evaluate(({ id, x, y }) => {
            try { window.__chq.send({ op: "order", piece: id, to: { x, y } }); return true; } catch (err) { return String(err); }
          }, { id: lead.id, x: city0.x, y: city0.y });
          orderedRound.set(lead.id, round);
          orderedNouns.add(unitNoun(lead.kind));
          const row = tried.find((t) => t.id === lead.id);
          if (row) { row.rounds = (row.rounds || 1) + 1; row.sent = sent; }
          else tried.push({ id: lead.id, kind: lead.kind, ordered: true, gap: lead.gap, sent, round });
          console.log("[order] r" + round + " " + lead.id + " (" + lead.kind + ", gap " + lead.gap + ") -> " + city0.name + ": " + JSON.stringify(sent));
        }
        for (const t of tried) {
          if (!t.ordered) continue;
          if (!(sample.pieces || []).some((p) => p.id === t.id)) t.dead = true;
        }
        await sleep(200);
      }

      // ---- the forced exchange (pb412's own fallback): march a ground piece onto a red piece -------
      // The walk-in target is ungarrisoned, so p.22 needs its own fight: order the nearest blue
      // ground piece onto the nearest red piece's cell, once per pair, until the buffer carries an
      // exchange line. The fight fires on the contact round (pb590's r5 shape), seeded and
      // deterministic.
      const attackOrdered = new Set();
      let exchangeSeen = false;
      const fightDeadline = Date.now() + 60000;
      while (!exchangeSeen && Date.now() < fightDeadline) {
        const sample = await SAMPLE(page);
        finalSample = sample;
        scan(sample);
        exchangeSeen = [...seenLines.values()].some((line) => EXCHANGE.test(String(line.text || "")));
        if (exchangeSeen) break;

        const mine = (sample.pieces || []).filter((piece) => piece.side === sample.you && piece.domain === "land" && piece.kind !== "aircraft");
        const reds = (sample.pieces || []).filter((piece) => piece.side && piece.side !== sample.you && piece.domain === "land");
        if (!mine.length || !reds.length) { await sleep(250); continue; }
        const pair = [];
        for (const own of mine) {
          for (const red of reds) pair.push({ own, red, gap: cheb(own, red, sample.width) });
        }
        pair.sort((a, b) => a.gap - b.gap);
        const choice = pair.find((row) => !attackOrdered.has(row.own.id + ">" + row.red.id));
        if (!choice) { await sleep(250); continue; }
        attackOrdered.add(choice.own.id + ">" + choice.red.id);
        const sent = await page.evaluate(({ id, x, y }) => {
          try { window.__chq.send({ op: "order", piece: id, to: { x, y } }); return true; } catch (err) { return String(err); }
        }, { id: choice.own.id, x: choice.red.x, y: choice.red.y });
        orderedNouns.add(unitNoun(choice.own.kind));
        console.log("[attack] " + choice.own.id + " -> " + choice.red.id + " (gap " + choice.gap + "): " + JSON.stringify(sent));
        await sleep(250);
      }
    }

    // The capture line rides the frame AFTER the flip, so the wave loop above stops one frame
    // early: read on for a few seconds before grading the log arms.
    const tailEnd = Date.now() + 5000;
    while (Date.now() < tailEnd) {
      const sample = await SAMPLE(page);
      finalSample = sample;
      scan(sample);
      await sleep(250);
    }

    const allLines = [...seenLines.values()];

    // ---- arm 2 (p.10): the militia row - the city's producer beating the attacker ------------------
    // pb590's pin, verbatim: the militia is first-party news to the piece taking the 2. The target
    // noun must be a piece this seat ordered - the beat lands on the walk-in, not on a bystander.
    const militiaRows = [];
    for (const line of allLines) {
      const hit = MILITIA.exec(String(line.text || ""));
      if (!hit) continue;
      if (!orderedNouns.has(hit[1])) continue;
      militiaRows.push({ round: line.round, text: line.text, target: hit[1] });
    }
    check(militiaRows.length > 0, "(p.10) the militia row names the ordered attacker taking the city's 2",
      militiaRows.length > 0
        ? JSON.stringify(militiaRows[0])
        : "no militia row in " + allLines.length + " lines");

    // ---- arm 3 (p.23): the flip and the sentence that names it --------------------------------------
    const flipped = city0 ? (finalSample.sites || []).find((site) => site.name === city0.name) : null;
    const captureRe = city0 ? new RegExp("We liberated " + city0.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : /never match/;
    const captureRows = allLines.filter((line) => captureRe.test(String(line.text || "")));
    check(owned && Boolean(flipped && flipped.owner === "blue") && captureRows.length > 0,
      city0 ? '(p.23) the city flips and the Log says "We liberated ' + city0.name + '"' : "(p.23) the city flips and the Log names it",
      JSON.stringify({ owned, owner: flipped && flipped.owner, capture: captureRows.length ? captureRows[0].text : null }));

    // ---- arm 4 (p.22): the exchange row - the forced fight fired ------------------------------------
    const exchangeRows = [];
    for (const line of allLines) {
      const hit = EXCHANGE.exec(String(line.text || ""));
      if (!hit) continue;
      exchangeRows.push({ round: line.round, text: line.text, attacker: hit[1], defender: hit[2] });
    }
    check(exchangeRows.length > 0, "(p.22) the forced fight left an exchange row in the seat Log",
      exchangeRows.length > 0
        ? JSON.stringify(exchangeRows[0])
        : "no exchange row in " + allLines.length + " lines");

    // ---- arm 5: the raw-ID guard over EVERY line the war left in the buffer -------------------------
    const offenders = [];
    for (const line of allLines) {
      const hit = rawIdHit(line.text);
      if (hit) offenders.push({ round: line.round, text: line.text, what: hit.what, token: hit.token });
    }
    check(allLines.length > 0 && offenders.length === 0,
      "(guard) every Log line the war left reads as prose - no raw internal IDs",
      offenders.length === 0
        ? allLines.length + " lines scanned, 0 offenders"
        : JSON.stringify(offenders.slice(0, 3)) + " of " + offenders.length + " offending, " + allLines.length + " scanned");

    // ---- arm 6: zero page errors ---------------------------------------------------------------------
    check(pageErrors.length === 0, "zero page errors", pageErrors.slice(0, 2).join(" | ") || "none");

    await page.screenshot({ path: path.join(OUT, "pb852-war.png") }).catch(() => {});
  } finally {
    await browser.close().catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb852-capture-militia-log", base: BASE, viewport: { width: 1280, height: 800 },
    pageErrors, checks: results,
    passed: results.length - failed.length, failed: failed.length, startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB852 summary (" + BASE + ")");
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " - " + row.detail);
  if (server) server.kill("SIGKILL");
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb852 leg threw: " + (err && err.stack ? err.stack : err));
  if (server) server.kill("SIGKILL");
  process.exit(1);
}