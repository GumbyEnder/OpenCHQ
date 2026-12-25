// PB-590 live leg: a real 1942 fight, and the two Log rows it must leave.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<served literal>] -- \
//     node tests/e2e/pb590-combat-log-live.mjs
//   node tests/e2e/pb590-combat-log-live.mjs                 # starts its own server from this tree
//
// The 1942 opening is fixed, so the pair is named before the fight: a blue land piece is ordered
// onto a red-held city that opens with a red land piece standing on it (Kiev, Sevastopol, Paris...
// carry one). That single act asks for both rows of the manual:
//
//   exchange row (p.22)  "your infantry landed 2 hits on an enemy infantry for 24 (76 left)"
//   militia row  (p.10)  "an enemy militia landed a hit on your infantry for 2 (98 left)"
//
// The militia row is the ATTACKER's read (log.mjs PB-211: the city that fired and the piece that
// took the 2 are first-party news; the row is pushed with `militia: true`, event.side = the city's
// owner). Both rows come from the seat's own buffer (window.__chq.log()), never room().log, because
// a delta round carries no log (PB-566).
//
// The leg grades the NAMED pair: the exchange row's two nouns must be the ordered attacker and the
// garrison that stood on the city, and the militia row's target noun must be the attacker. Amounts
// are printed but not graded - the combat rolls are seeded per match, and this leg is a LOG master,
// not a damage pin (PB-581 is the combat baseline).
//
// The pin is pin.mjs's: CHQ_EXPECT must prefix the served commit, or the leg exits 2 before the
// browser opens. A self-started server has no --url, so the pin is a NAMED skip there.
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
import { legVerdict, reportLegVerdict } from "./legverdict.mjs";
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
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb590-combat-log", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const EXPECTED = 6;

const EXCHANGE = /^your ([\w ]+?) landed (?:a hit|\d+ hits) on an enemy ([\w ]+?) for [\d.]+(?: \(\d+ left\))?$/;
const MILITIA = /^an enemy militia landed (?:a hit|\d+ hits) on your ([\w ]+?) for [\d.]+(?: \(\d+ left\))?$/;

let BASE = GIVEN;
const rows = [];

function mark(ok, label, detail = "") {
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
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
    round: Number(room.round) || 0,
    clock: room.clock,
    you: room.you,
    width: Number(window.__chq.board().width) || 320,
    sites: (room.sites || [])
      .filter((site) => ["city", "capital", "base"].includes(String(site.kind)))
      .map((site) => ({ id: site.id, name: site.name, kind: site.kind, x: site.x, y: site.y, owner: site.owner })),
    pieces: (room.pieces || []).map((piece) => ({ id: piece.id, side: piece.side, kind: piece.kind, domain: piece.domain, x: piece.x, y: piece.y })),
    log: (window.__chq.log ? window.__chq.log() : []).map((line) => ({ round: line.round, text: line.text })),
  };
});

// The pair: the nearest living blue land piece to a red-held city whose cell holds a red land
// piece. Each round both sides move, so the pair is recomputed, never remembered.
function pickPair(sample) {
  const mine = sample.pieces.filter((piece) => piece.side === sample.you && piece.domain === "land");
  const reds = sample.pieces.filter((piece) => piece.side !== sample.you && piece.domain === "land");
  const held = sample.sites.filter((site) => site.owner && site.owner !== sample.you);
  const out = [];
  for (const site of held) {
    const garrison = reds.find((piece) => Number(piece.x) === Number(site.x) && Number(piece.y) === Number(site.y));
    if (!garrison) continue;
    for (const own of mine) out.push({ site, garrison, own, gap: cheb(own, site, sample.width) });
  }
  out.sort((a, b) => a.gap - b.gap);
  return out[0] || null;
}

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb590-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (data) => process.stderr.write("[server] " + data));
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

  const START_BUILD = await echoStart("PB590_E2E", BASE);
  let sameBuild = false;
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String((err && err.message) || err)));

  let pair = null;
  let exchangeRow = null;
  let militiaRow = null;
  let ordered = 0;
  const sentRounds = [];

  try {
    const name = "e2e-pb590-" + Date.now().toString(36).slice(-7);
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
      let speed = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 0);
      if (speed >= 5) break;
      await page.click("#speedUp").catch(() => {});
      await sleep(120);
    }

    const opening = await SAMPLE(page);
    pair = pickPair(opening);
    mark(Boolean(pair), "a 1942 blue seat opens with a red garrisoned city in reach",
      pair ? JSON.stringify({ name, round: opening.round, pair: { own: pair.own.id, garrison: pair.garrison.id, city: pair.site.name, at: [pair.site.x, pair.site.y], gap: pair.gap } })
        : "no red land piece stands on a red-held city");

    const orderedThisRound = new Map();
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline && !(exchangeRow && militiaRow)) {
      const sample = await SAMPLE(page);
      for (const line of sample.log) {
        if (!exchangeRow && EXCHANGE.test(line.text)) {
          const hit = EXCHANGE.exec(line.text);
          if (pair && hit[1] === unitNoun(pair.own.kind) && hit[2] === unitNoun(pair.garrison.kind)) {
            exchangeRow = { round: line.round, text: line.text, attacker: hit[1], defender: hit[2] };
          }
        }
        if (!militiaRow && MILITIA.test(line.text)) {
          const hit = MILITIA.exec(line.text);
          if (pair && hit[1] === unitNoun(pair.own.kind)) {
            militiaRow = { round: line.round, text: line.text, target: hit[1] };
          }
        }
      }
      if (exchangeRow && militiaRow) break;

      // Re-press the assault every round: a militia beat pins the occupant, and a pinned piece
      // stands until it is re-ordered.
      const target = pickPair(sample) || pair;
      if (target && orderedThisRound.get(target.own.id) !== sample.round) {
        const sent = await page.evaluate(({ id, x, y }) => {
          try { window.__chq.send({ op: "order", piece: id, to: { x, y } }); return true; } catch (err) { return String(err); }
        }, { id: target.own.id, x: target.site.x, y: target.site.y });
        orderedThisRound.set(target.own.id, sample.round);
        ordered += sent === true ? 1 : 0;
        sentRounds.push({ round: sample.round, own: target.own.id, city: target.site.name, sent });
        console.log("[order] r" + sample.round + " " + target.own.id + " (" + target.own.kind + ", gap " + target.gap + ") -> " + target.site.name + ": " + JSON.stringify(sent));
        if (!pair) pair = target;
      }
      await sleep(150);
    }

    mark(ordered > 0, "the assault was sent through the page's own order channel", JSON.stringify(sentRounds.slice(0, 4)));

    const pairOk = Boolean(pair && exchangeRow && exchangeRow.attacker === unitNoun(pair.own.kind) && exchangeRow.defender === unitNoun(pair.garrison.kind));
    mark(pairOk, "(p.22) the exchange row names the named pair",
      exchangeRow ? JSON.stringify(exchangeRow) : "no exchange row for " + JSON.stringify(pair && { own: pair.own.id, garrison: pair.garrison.id }));

    mark(Boolean(militiaRow), "(p.10) the militia row names the attacker taking the city's 2",
      militiaRow ? JSON.stringify(militiaRow) : "no militia row in " + rows.length + " checks");

    // Both rows on the record, in the seat's own buffer. The rounds are printed, not required to be
    // equal: the militia's first beat is the arrival beat, the exchange may precede it by one.
    const both = Boolean(exchangeRow && militiaRow) && Number.isFinite(Number(exchangeRow.round)) && Number.isFinite(Number(militiaRow.round));
    mark(both, "both rows carry a round in the seat Log", JSON.stringify({ exchange: exchangeRow && exchangeRow.round, militia: militiaRow && militiaRow.round }));

    mark(pageErrors.length === 0, "zero page errors", pageErrors.slice(0, 2).join(" | ") || "none");

    const shot = path.join(OUT, "pb590-log-" + Date.now() + ".png");
    await page.screenshot({ path: shot }).catch(() => {});
    const final = await SAMPLE(page);
    writeFileSync(path.join(OUT, "pb590-combat-log.json"), JSON.stringify({
      base: BASE, name, pair, ordered, sentRounds, exchangeRow, militiaRow,
      logTail: final.log.slice(-12), checks: rows,
    }, null, 2));
    console.log("PB590_E2E CHECKS " + rows.filter((row) => row.ok).length + " pass / " + rows.filter((row) => !row.ok).length + " fail");
    console.log("BOARD 0 -> 0 (open defects before -> after; this leg files none)");
    console.log("  evidence " + OUT);
    // PB-958: echoEnd must read the build while the own-server child is still alive. This leg
    // carried the old shape PB-918 fixed in pb412 and PB-953 fixed in pb414: the child was killed
    // in the finally below, the end echo then fetched /api/version from a dead port, and every
    // own-server run - which is what the mutant battery runs - ended E_BUILD_UNREADABLE and the
    // marker went RED even when every row passed. The read now happens inside the try; the
    // finally keeps the kill, so a throwing run still does not orphan the server.
    sameBuild = await echoEnd("PB590_E2E", BASE, START_BUILD);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  const verdict = legVerdict({ results: rows, pageErrors, expected: EXPECTED });
  // PB-388's contract first; the build-change marker can only make it worse, never greener.
  const rc = reportLegVerdict("pb590-combat-log", verdict);
  const marker = legMarker("PB590_E2E", rows, sameBuild);
  process.exit(rc || marker);
}

main().catch((err) => {
  console.error("PB590_E2E FAIL - " + String((err && err.stack) || err));
  process.exit(1);
});
