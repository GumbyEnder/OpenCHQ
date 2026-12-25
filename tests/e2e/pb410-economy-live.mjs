// PB-410 live leg: what a 1942 Blue seat is PAID, read off the panel the player reads.
//
//   node tests/e2e/pb410-economy-live.mjs                  # starts its own server from this tree
//   node tests/e2e/pb410-economy-live.mjs --url=<base>     # a running server (live gate)
//
// The payroll rule is manual p.27: every city produces 50 million a round (0.05 b), one of a side's
// capitals is free, and the payday lands once a round. The node pins read the numbers a hand-built
// board produces; this leg reads the three surfaces a player actually uses, on a served build,
// through the real page, in ONE page task per sample so a line is graded against the board that was
// on screen when the page painted it:
//
//   a) the Log: "paid 1.55b from 31 cities", once per round;
//   b) a payday line's own arithmetic: the amount is 0.05 b x the count the line itself names;
//   c) the purse strip's income leg ("+1.55b/rd") is that same number;
//   d) the count is the BOARD's: the seat payload's `income.cities` equals payingCount() over the
//      seat's own site table - the product's own mapping (web/server/sitetype.mjs), imported here so
//      the leg never keeps a second copy of the subtype rule;
//   e) when the board's census moves (a city taken or lost inside the window), the paying count
//      moves with it; if the census never moves the row is UNPROBED with the counts seen, never
//      greened on a fixture the product does not serve;
//   f) the cash actually moved by the payday: between two consecutive paydays with no capture and no
//      purchase, the purse grows by exactly the amount the line names.
//
// The run is 18 rounds at speed 6, which is what the card asks for. Nothing is bought and no order
// is given, so the only money moving is the payroll.
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
// The product's own subtype-to-purse mapping. Importing it is deliberate: a leg that re-derived the
// rule would grade its own copy of it, and a changed rule would keep both green.
import { payingCount } from "../../web/server/sitetype.mjs";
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
const OUT = evidenceDir("pb410-economy", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Manual p.27, the same 50 million the server reads from config `economy.cityIncome`.
const PER_CITY_MILLIONS = 50;
const WANT_ROUNDS = 18;

const rows = [];
let failed = 0;
let unprobed = 0;
let START_BUILD = null;
function save() {
  writeFileSync(path.join(OUT, "pb410-economy.json"), JSON.stringify({ base: BASE, checks: rows }, null, 2));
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
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log("UNPROBED " + label + tail);
  save();
}

// The server's own money text (log.mjs billionsText): integer millions to billions, trailing zeros
// trimmed. Kept byte-identical in shape so "0.05 x N" can be compared to a printed sentence.
function billions(millions) {
  const text = (Number(millions) / 1000).toFixed(3).replace(/\.?0+$/, "");
  return (text === "" || text === "-0" ? "0" : text) + "b";
}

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

// One page task: the Log buffer, the purse chip, the seat's income block and its own site table are
// read at one instant.
const SAMPLE = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  const chip = document.querySelector(".pursechip") || document.getElementById("purseChip");
  return {
    t: Date.now(),
    round: room.round,
    clock: room.clock,
    speed: room.speed,
    cash: room.seat ? room.seat.cash : null,
    payIn: room.seat ? room.seat.payIn : null,
    income: room.seat && room.seat.income
      ? { cities: room.seat.income.cities, amount: room.seat.income.amount, perCity: room.seat.income.perCity }
      : null,
    chipText: chip ? String(chip.textContent || "").trim() : "",
    sites: (room.sites || []).map((site) => ({ id: site.id, owner: site.owner, type: site.type, kind: site.kind })),
    // PB-566: the Log comes from the seat's own buffer. room().log is only the last full frame and
    // a delta round carries no log array, so a room().log read goes blind after round 1.
    log: (window.__chq.log() || []).map((e) => ({ round: e.round, text: e.text, tag: e.tag })),
  };
});

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb410-"));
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

  START_BUILD = await echoStart("PB410_E2E", BASE);
  let sameBuild = false;
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  try {
    const name = "e2e-pb410-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);
    const opened = await SAMPLE(page);
    const ownSites = opened.sites.filter((site) => site.owner === "blue");
    mark(String(opened.round) === "0" || String(opened.round) === "1",
      "a 1942 blue seat is open", JSON.stringify({ name, round: opened.round, sites: ownSites.length }));

    // ---- the war is on (1942 may start at war: the dialogue is offered only when it is not) ----
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "war");
      if (nav) nav.click();
    });
    const began = await page.evaluate(() => {
      const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent || ""));
      if (!button) return false;
      button.click();
      return true;
    }).catch(() => false);
    await page.keyboard.press("Escape").catch(() => {});
    // 1986 runs a cold war that has to be ended; 1942 has no peace block at all and opens at war.
    // "At war" is therefore "no peace block, or a peace block that is not active" - never a strict
    // === false on a field the era does not send.
    for (let i = 0; i < 100; i += 1) {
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
    }), "the war is on", began ? "Begin Hostilities was pressed" : "1942 opened at war");
    if (await page.evaluate(() => (window.__chq.room() || {}).clock) !== "running") {
      await page.click("#clockBtn").catch(() => {});
    }
    for (let i = 0; i < 100; i += 1) {
      if (await page.evaluate(() => (window.__chq.room() || {}).clock) === "running") break;
      await sleep(150);
    }
    mark(await page.evaluate(() => (window.__chq.room() || {}).clock) === "running", "the round clock is running");

    let speed = 0;
    for (let i = 0; i < 30; i += 1) {
      speed = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 0);
      if (speed >= 6) break;
      await page.click("#speedUp").catch(() => {});
      await sleep(120);
    }
    mark(speed >= 6, "the clock runs at speed 6", "speed " + speed);

    // ---- read paydays until WANT_ROUNDS rounds have been paid, or the budget runs out ----
    const byRound = new Map(); // round -> merged sample for that round
    const paidLines = new Map(); // round|text -> { round, text }
    const captureLines = new Map();
    const deadline = Date.now() + 150000;
    let samples = 0;
    while (Date.now() < deadline) {
      const sample = await SAMPLE(page);
      samples += 1;
      const key = String(sample.round);
      const prev = byRound.get(key) || {};
      byRound.set(key, { ...prev, ...sample, t: sample.t });
      for (const line of sample.log) {
        if (/^paid /.test(line.text)) paidLines.set(line.round + "|" + line.text, { round: line.round, text: line.text });
        // PB-459: the capturer's line is "We liberated <place>" now, so the sampling predicate has to
        // carry it or a capture round is invisible to this leg's pair search.
        if (/capture reward|We liberated|captured|took /.test(line.text)) captureLines.set(line.round + "|" + line.text, { round: line.round, text: line.text });
      }
      if (paidLines.size >= WANT_ROUNDS) break;
      await sleep(50);
    }
    // The Log buffer is per round and short: read the whole match log once more at the end, which
    // carries the rounds the sampling window scrolled past.
    const finalLog = await page.evaluate(() => (window.__chq.log ? window.__chq.log() : [])).catch(() => []);
    for (const line of finalLog) {
      if (/^paid /.test(line.text)) paidLines.set(line.round + "|" + line.text, { round: line.round, text: line.text });
    }
    const paydays = [...paidLines.values()].sort((a, b) => Number(a.round) - Number(b.round));

    mark(paydays.length >= WANT_ROUNDS,
      "(a) the Log paid " + WANT_ROUNDS + " rounds at speed",
      paydays.length + " payday line(s) over " + samples + " samples; first " +
      (paydays[0] ? JSON.stringify(paydays[0].text) : "none") + " round " + (paydays[0] ? paydays[0].round : "?"));

    // (b) the line's own arithmetic: amount is 0.05 b x the count it names.
    const parsePaid = (text) => {
      const m = /^paid ([\d.]+)b from (\d+) cit(y|ies)$/.exec(text);
      return m ? { amount: Number(m[1]) * 1000, cities: Number(m[2]) } : null;
    };
    const parsed = paydays.map((hit) => ({ ...hit, parsed: parsePaid(hit.text) })).filter((hit) => hit.parsed);
    const arithmetic = parsed.filter((hit) => Math.abs(hit.parsed.amount - hit.parsed.cities * PER_CITY_MILLIONS) < 0.5);
    const offBase = parsed.filter((hit) => Math.abs(hit.parsed.amount - hit.parsed.cities * PER_CITY_MILLIONS) >= 0.5);
    mark(parsed.length > 0 && offBase.length === 0,
      "(b) every payday line is 0.05b x the cities it names",
      parsed.length + " line(s) parsed, " + offBase.length + " off the rule; " +
      (parsed[0] ? JSON.stringify(parsed[0].text) + " = " + parsed[0].parsed.cities + " cities x 0.05b" : "none parsed") +
      (offBase.length ? " :: " + JSON.stringify(offBase.slice(0, 2).map((hit) => hit.text)) : ""));

    // (c) the purse strip's income leg is that same number.
    const incomes = [];
    for (const hit of parsed) {
      const sample = byRound.get(String(hit.round));
      if (!sample) continue;
      const m = /\+([\d.]+)b\/rd/.exec(sample.chipText);
      if (!m) continue;
      incomes.push({ round: hit.round, line: hit.text, cities: hit.parsed.cities, chip: Number(m[1]) * 1000, chipText: sample.chipText });
    }
    const chipWrong = incomes.filter((hit) => Math.abs(hit.chip - hit.cities * PER_CITY_MILLIONS) >= 0.5);
    if (incomes.length === 0) {
      uncovered("(c) the purse strip's income leg is the same payday",
        "no sample carried both a payday line and a +Nb/rd leg; chip texts seen " +
        JSON.stringify([...new Set([...byRound.values()].map((s) => s.chipText))].slice(0, 3)));
    } else {
      mark(chipWrong.length === 0, "(c) the purse strip's income leg is the same payday",
        incomes.length + " round(s) compared, " + chipWrong.length + " disagreeing; " +
        (incomes[0] ? JSON.stringify(incomes[0].chipText) : "") +
        (chipWrong.length ? " :: " + JSON.stringify(chipWrong.slice(0, 2)) : ""));
    }

    // (d) the count is the BOARD's, counted with the product's own payingCount over the seat's sites.
    const censusRows = [];
    for (const [round, sample] of byRound) {
      if (!sample.income) continue;
      const board = payingCount(sample.sites.filter((site) => site.owner === "blue"));
      censusRows.push({ round: Number(round), board, payload: Number(sample.income.cities) });
    }
    censusRows.sort((a, b) => a.round - b.round);
    const censusWrong = censusRows.filter((row) => row.board !== row.payload);
    mark(censusRows.length > 0 && censusWrong.length === 0,
      "(d) the paying count is the board's own count",
      censusRows.length + " round(s); " + (censusRows.length ? "board " + censusRows[0].board : "none") +
      (censusWrong.length ? " :: " + JSON.stringify(censusWrong.slice(0, 3)) : ", no round disagreed"));

    // (e) when the census moves, the payday moves with it.
    const moves = [];
    for (let i = 1; i < censusRows.length; i += 1) {
      if (censusRows[i].board !== censusRows[i - 1].board) moves.push({ from: censusRows[i - 1], to: censusRows[i] });
    }
    const movePaid = moves.map((move) => {
      const line = parsed.find((hit) => Number(hit.round) === move.to.round);
      return { ...move, line: line ? line.text : null, cities: line ? line.parsed.cities : null };
    });
    if (movePaid.length === 0) {
      uncovered("(e) a city taken or lost moves the payday with it",
        "the board census never moved in " + censusRows.length + " round(s) sampled; held the whole window at " +
        (censusRows.length ? censusRows[0].board : "?") + " paying cities");
    } else {
      const badMoves = movePaid.filter((move) => move.cities !== move.to.board);
      mark(badMoves.length === 0, "(e) a city taken or lost moves the payday with it",
        movePaid.length + " move(s); " + JSON.stringify(movePaid.slice(0, 3)) +
        (badMoves.length ? " :: " + JSON.stringify(badMoves.slice(0, 2)) : ""));
    }

    // (f) the money actually arrived: consecutive paydays with nothing else moving the purse.
    const purseRows = [];
    for (const hit of parsed) {
      const before = byRound.get(String(Number(hit.round) - 1));
      const at = byRound.get(String(hit.round));
      if (!before || !at) continue;
      if (Number.isFinite(Number(before.cash)) === false || Number.isFinite(Number(at.cash)) === false) continue;
      const noisy = [...captureLines.values()].some((line) => Number(line.round) === Number(hit.round) ||
        Number(line.round) === Number(hit.round) - 1);
      if (noisy) continue;
      purseRows.push({
        round: hit.round,
        delta: Number(at.cash) - Number(before.cash),
        paid: Number(hit.parsed.amount),
        from: before.cash,
        to: at.cash,
      });
    }
    const purseWrong = purseRows.filter((row) => Math.abs(row.delta - row.paid) >= 0.5);
    if (purseRows.length === 0) {
      uncovered("(f) the purse grew by exactly the payday",
        "no quiet pair of consecutive rounds was sampled (captures or the window edges took them all)");
    } else {
      mark(purseWrong.length === 0, "(f) the purse grew by exactly the payday",
        purseRows.length + " quiet round(s), " + purseWrong.length + " disagreeing; " +
        JSON.stringify(purseRows.slice(0, 2)) + (purseWrong.length ? " :: " + JSON.stringify(purseWrong.slice(0, 2)) : ""));
    }

    if (paydays.length) {
      await page.screenshot({ path: path.join(OUT, "pb410-log-" + Date.now() + ".png") }).catch(() => {});
    }
    mark(pageErrors.length === 0, "zero page errors", pageErrors.slice(0, 2).join(" | ") || "none");

    writeFileSync(path.join(OUT, "pb410-samples.json"), JSON.stringify({
      base: BASE, name,
      paydays: paydays.slice(0, 40),
      parsed: parsed.slice(0, 20),
      incomes: incomes.slice(0, 20),
      census: censusRows.slice(0, 40),
      moves: movePaid.slice(0, 10),
      purse: purseRows.slice(0, 20),
      samples,
      checks: rows,
    }, null, 2));
    console.log("PB410_E2E CHECKS " + (rows.length - failed - unprobed) + " pass / " + failed + " fail / " + unprobed + " unprobed");
    console.log("  evidence " + OUT);
    // PB-958: echoEnd must read the build while the own-server child is still alive. This leg
    // carried the old shape PB-918 fixed in pb412 and PB-953 fixed in pb414: the child was killed
    // in the finally below, the end echo then fetched /api/version from a dead port, and every
    // own-server run - which is what the mutant battery runs - ended E_BUILD_UNREADABLE and the
    // marker went RED even when every row passed. The read now happens inside the try; the
    // finally keeps the kill, so a throwing run still does not orphan the server.
    sameBuild = await echoEnd("PB410_E2E", BASE, START_BUILD);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(legMarker("PB410_E2E", rows, sameBuild));
}

main().catch((err) => {
  console.error("PB410_E2E FAIL — " + String((err && err.stack) || err));
  process.exit(1);
});
