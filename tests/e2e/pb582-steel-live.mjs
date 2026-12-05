// PB-582 live leg: the retired second resource kind, read off a served build's own page.
//
//   node tests/e2e/pb582-steel-live.mjs --url=<base url> --arm=absent|present [--rounds=10]
//        [--expect-sha=<short>] [--out=<dir>]
//
// D-003 (2026-12-04): the port carries the original's economy - cash from cities, oil from
// oilfields - and nothing else. PB-582 (commit ba89a1c, served as fa2e6aa) removed the second kind
// from config, from the server view and from the page.
//
// The node pin (web/test/nodes/pb582_steel_removed.mjs) proves the removal against a hand-built
// board. This leg proves it from a player's seat on whichever build is behind --url, and it is
// written to run in TWO arms so a green cannot be vacuous:
//
//   --arm=absent   the post-removal build. The room payload at round 0 and round 10 must carry no
//                  key or value naming the kind; the seat's reserves list must name no such kind;
//                  the Buy panel must be the manual's four columns (Unit/Count/Known/Cost) with
//                  every row's Cost a cash figure; the page text of Buy plus Economy must not name
//                  the kind (that surface is where the old build printed it); the Log must carry no
//                  line naming it; and the payroll must be unchanged: "paid 1.55b from 31 cities"
//                  every round, the purse strip's income leg +1.55b/rd, and the purse at round 10
//                  grown by exactly ten paydays.
//
//   --arm=present  a control build that still carries the kind (the PB-582 parent, 1a5461c). The
//                  SAME probe must FIND it - in the room payload, in the seat's reserves and in
//                  the Economy dialogue's Stocks line. Without this arm an "absent" green could be
//                  a probe that is simply blind.
//
// Exit: 0 every check passed, 1 a check failed, 2 bad invocation.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
// PB-422: the one registration path. On loopback it is the page's own form; against a live host it
// demands OPENCHQ_TEST_TOKEN and marks the account, so this leg can never mint a ranked account.
import { registerLegAccount } from "./testaccount.mjs";

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const BASE = String(argOf("url", process.env.CHQ_BASE || process.env.E2E_URL || "")).replace(/\/+$/, "");
const ARM = String(argOf("arm", "absent"));
const WANT_ROUNDS = Number(argOf("rounds", "10"));
const EXPECT_SHA = String(argOf("expect-sha", ""));
if (!BASE || (ARM !== "absent" && ARM !== "present") || !Number.isFinite(WANT_ROUNDS) || WANT_ROUNDS < 1) {
  console.error("usage: node tests/e2e/pb582-steel-live.mjs --url=<base url> --arm=absent|present [--rounds=10] [--expect-sha=<short>] [--out=<dir>]");
  process.exit(2);
}

const OUT = evidenceDir("pb582-steel-" + ARM, argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const rows = [];
let failed = 0;
function save() {
  writeFileSync(path.join(OUT, "pb582-steel-" + ARM + ".json"), JSON.stringify({
    base: BASE, arm: ARM, rounds: WANT_ROUNDS, expectSha: EXPECT_SHA, checks: rows,
  }, null, 2));
}
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ arm: ARM, ok: Boolean(ok), label, detail });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
  save();
  return Boolean(ok);
}

// Every path whose KEY names the kind, and every string VALUE that names it. A payload that kept a
// stale `steel: 0` would show up as a key even when the number is zero, and a briefing sentence
// that still mentions it would show up as a value; both are the same defect to this leg.
function steelHits(value, at = "room", out = []) {
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) {
    value.forEach((entry, index) => steelHits(entry, at + "[" + index + "]", out));
    return out;
  }
  if (typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      if (/steel/i.test(key)) out.push(at + "." + key);
      steelHits(entry, at + "." + key, out);
    }
    return out;
  }
  if (typeof value === "string" && /steel/i.test(value)) out.push(at + " = " + JSON.stringify(value.slice(0, 120)));
  return out;
}

const readVersion = async () => {
  const res = await fetch(BASE + "/api/version");
  if (!res.ok) throw new Error("/api/version answered " + res.status);
  return res.json();
};

const SAMPLE = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  const chip = document.querySelector(".pursechip") || document.getElementById("purseChip");
  return {
    round: room.round,
    clock: room.clock,
    speed: room.speed,
    cash: room.seat && Number.isFinite(Number(room.seat.cash)) ? Number(room.seat.cash) : null,
    income: room.seat && room.seat.income
      ? { cities: room.seat.income.cities, amount: room.seat.income.amount }
      : null,
    chipText: chip ? String(chip.textContent || "").trim() : "",
    log: (window.__chq.log ? window.__chq.log() || [] : []).map((entry) => ({ round: entry.round, text: entry.text })),
  };
});

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
page.on("dialog", (dialog) => dialog.accept());

const room = () => page.evaluate(() => window.__chq.room());

try {
  const before = await readVersion();
  mark("a build answers /api/version", Boolean(before && before.commit),
    { commit: before && before.commit, short: before && before.short, source: before && before.source });
  if (EXPECT_SHA) {
    mark("the served build is the one under test (" + EXPECT_SHA + ")", String(before.commit || "").startsWith(EXPECT_SHA),
      { served: before.commit, expectedPrefix: EXPECT_SHA });
  }

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });

  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    // The account name must not contain the probe token: a hit on room.blue.username would read as
    // a payload that still names the retired kind.
    const name = "pb582k" + Date.now().toString(36).slice(-8);
    const seat = await registerLegAccount(page, {
      username: name,
      password: "pw-" + Math.random().toString(36).slice(2, 12),
      base: BASE,
    });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    mark("registered a seat", true, { name, mode: seat && seat.local === true ? "loopback form" : "test token" });
  } else {
    mark("already signed in", true, "");
  }

  await page.selectOption('#launch select[name="era"]', "1942");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
    null, { timeout: 25000, polling: 100 });
  // Hold the clock so the round-0 read is round 0 for every surface.
  await page.evaluate(() => window.__chq.send({ op: "hold" }));
  await page.waitForFunction(() => (window.__chq.room() || {}).clock === "held", null, { timeout: 15000 }).catch(() => {});
  await sleep(300);

  const round0Room = await room();
  const round0 = await SAMPLE(page);
  mark("a 1942 Blue seat is open at round 0", String(round0.round) === "0" && String(round0Room.clock) === "held",
    { round: round0.round, clock: round0Room.clock, cash: round0.cash });

  // ---- the room payload ------------------------------------------------------------------
  const hits0 = steelHits(round0Room);
  const reserves0 = Array.isArray(round0Room.seat && round0Room.seat.reserves) ? round0Room.seat.reserves : [];
  const kinds0 = reserves0.map((entry) => String(entry && entry.kind));
  if (ARM === "present") {
    mark("(control) round 0 room payload carries the kind", hits0.length > 0, { hits: hits0.slice(0, 8), kinds: kinds0 });
    mark("(control) round 0 seat reserves name the kind", kinds0.includes("steel"), { kinds: kinds0 });
  } else {
    mark("round 0 room payload carries no steel key or value", hits0.length === 0, { hits: hits0.slice(0, 8), kinds: kinds0 });
    mark("round 0 seat reserves name no steel kind", !kinds0.includes("steel"), { kinds: kinds0 });
  }

  // ---- the Buy panel: the manual's four columns, cash only --------------------------------
  await page.click('#nav button[data-dialog="buy"]');
  await page.waitForSelector("#dialogBody .buyrow.head", { timeout: 10000 });
  const buy = await page.evaluate(() => {
    const head = [...document.querySelectorAll("#dialogBody .buyrow.head span")].map((span) => String(span.textContent || "").trim());
    const body = document.querySelector("#dialogBody") || document.body;
    const lineRows = [...document.querySelectorAll("#dialogBody button.buyrow")].map((row) => {
      const cells = [...row.querySelectorAll("span")].map((span) => String(span.textContent || "").trim());
      return { kind: row.dataset ? row.dataset.kind || "" : "", cells };
    });
    return { head, rows: lineRows, text: String(body.textContent || "") };
  });
  mark("the Buy panel's head is Unit/Count/Known/Cost, four columns", buy.head.join("/") === "Unit/Count/Known/Cost", { head: buy.head });
  const costs = buy.rows.map((row) => row.cells[row.cells.length - 1] || "");
  mark("the Buy panel lists " + buy.rows.length + " rows, every cost a cash figure",
    buy.rows.length === 6 && costs.every((cost) => /^\d+b$/.test(cost)),
    { rows: buy.rows.length, costs, kinds: buy.rows.map((row) => row.kind) });
  await page.screenshot({ path: path.join(OUT, "buy-round0-1280x800.png") });

  // ---- the Economy panel: the Stocks list is where the old build printed the kind ----------
  await page.click('#nav button[data-dialog="economy"]');
  await page.waitForSelector("#dialogBody", { timeout: 10000 });
  await sleep(150);
  const economy = await page.evaluate(() => {
    const body = document.querySelector("#dialogBody") || document.body;
    const stocks = [...document.querySelectorAll("#dialogBody .reserves li")].map((item) => ({
      text: String(item.textContent || "").trim(),
      title: String(item.getAttribute("title") || ""),
    }));
    return { stocks, text: String(body.textContent || ""), titles: stocks.map((item) => item.title) };
  });
  await page.screenshot({ path: path.join(OUT, "economy-round0-1280x800.png") });
  const pageTextHits = [...buy.text, ...economy.text, ...buy.head, ...economy.titles].filter((text) => /steel/i.test(String(text)));
  if (ARM === "present") {
    const steelStock = economy.stocks.find((item) => /^steel\b/i.test(item.text));
    mark("(control) the Economy dialogue prints a steel stock line", Boolean(steelStock),
      { stocks: economy.stocks });
  } else {
    mark("the page text of Buy plus Economy names no steel", pageTextHits.length === 0,
      { hits: pageTextHits.slice(0, 5), stocks: economy.stocks.map((item) => item.text) });
  }
  await page.keyboard.press("Escape").catch(() => {});

  // ---- ten rounds of clock: payroll, the Log, and the round-10 payload --------------------
  await page.click("#clockBtn").catch(() => {});
  for (let i = 0; i < 100; i += 1) {
    if (await page.evaluate(() => (window.__chq.room() || {}).clock) === "running") break;
    await sleep(150);
  }
  let speed = 0;
  for (let i = 0; i < 30; i += 1) {
    speed = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 0);
    if (speed >= 6) break;
    await page.click("#speedUp").catch(() => {});
    await sleep(120);
  }
  mark("the clock runs at speed 6", speed >= 6, { speed });

  const paydays = new Map(); // round|text -> line
  const logLines = new Map(); // round|text -> line
  let last = null;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const sample = await SAMPLE(page);
    last = sample;
    for (const line of sample.log) logLines.set(String(line.round) + "|" + line.text, line);
    for (const line of sample.log) {
      if (/^paid /.test(String(line.text))) paydays.set(String(line.round) + "|" + line.text, line);
    }
    if (Number(sample.round) >= WANT_ROUNDS) break;
    await sleep(60);
  }
  // The frame that first reports round N can land before that round's payday line is painted; keep
  // sampling until the last round's payday is in hand (or 3 s), so the round-10 read is settled.
  const settleUntil = Date.now() + 3000;
  while (Date.now() < settleUntil) {
    const sample = await SAMPLE(page);
    last = sample;
    for (const line of sample.log) logLines.set(String(line.round) + "|" + line.text, line);
    for (const line of sample.log) {
      if (/^paid /.test(String(line.text))) paydays.set(String(line.round) + "|" + line.text, line);
    }
    if ([...paydays.values()].some((line) => Number(line.round) === WANT_ROUNDS)) break;
    await sleep(60);
  }
  await page.evaluate(() => window.__chq.send({ op: "hold" })).catch(() => {});
  await sleep(250);
  const endSample = await SAMPLE(page);
  const endRoom = await room();
  // The per-round buffer can scroll past a payday; read it once more after the stop.
  const finalLog = await page.evaluate(() => (window.__chq.log ? window.__chq.log() || [] : [])).catch(() => []);
  for (const line of finalLog) {
    logLines.set(String(line.round) + "|" + line.text, line);
    if (/^paid /.test(String(line.text))) paydays.set(String(line.round) + "|" + line.text, line);
  }

  const round10 = Number(endSample.round) >= WANT_ROUNDS ? endSample : null;
  mark("the clock reached round " + WANT_ROUNDS, Boolean(round10), { round: endSample.round, clock: endSample.clock, speed: endSample.speed });

  const paid = [...paydays.values()].sort((a, b) => Number(a.round) - Number(b.round));
  const paidTexts = [...new Set(paid.map((line) => String(line.text)))];
  const wantedRounds = Array.from({ length: WANT_ROUNDS }, (_, i) => i + 1);
  const paidRounds = paid.map((line) => Number(line.round));
  const missingRounds = wantedRounds.filter((round) => !paidRounds.includes(round));
  if (ARM === "present") {
    mark("(control) the Log still pays a gold-standard 1.55b from 31 cities", paid.length >= WANT_ROUNDS && paidTexts.every((text) => text === "paid 1.55b from 31 cities"),
      { paydays: paid.length, texts: paidTexts.slice(0, 4), missingRounds });
  } else {
    mark("the Log pays 1.55b from 31 cities on every one of " + WANT_ROUNDS + " rounds",
      paid.length >= WANT_ROUNDS && paidTexts.length === 1 && paidTexts[0] === "paid 1.55b from 31 cities" && missingRounds.length === 0,
      { paydays: paid.length, texts: paidTexts.slice(0, 4), missingRounds });
  }

  // The strip: cash figure and income leg, read at the last sampled frame.
  const chip = String(round10 ? round10.chipText : endSample.chipText || "");
  const chipCash = /^([\d.]+)b/.exec(chip);
  const chipIncome = /\+([\d.]+)b\/rd/.exec(chip);
  mark("the purse strip's income leg is +1.55b/rd", Boolean(chipIncome) && Math.abs(Number(chipIncome[1]) * 1000 - 1550) < 0.5, { chip });
  // The strip prints whole billions (formatWholeBillions truncates), so 65.5b reads "65b"; grade the
  // truncation rule, not string equality, or every honest build fails this row.
  mark("the purse strip's cash leg is the seat's own cash, in whole billions",
    Boolean(chipCash) && round10 !== null && Number(chipCash[1]) === Math.floor(Number(round10.cash) / 1000),
    { chip, cash: round10 ? round10.cash : endSample.cash });

  // The purse grew by exactly the ten paydays that the Log printed.
  const cashDelta = round10 && round0.cash !== null && round10.cash !== null ? Number(round10.cash) - Number(round0.cash) : null;
  const paidAmount = paid.reduce((sum, line) => {
    const hit = /^paid ([\d.]+)b from/.exec(String(line.text));
    return sum + (hit ? Number(hit[1]) * 1000 : 0);
  }, 0);
  mark("the purse grew by exactly the paydays the Log printed",
    cashDelta !== null && Math.abs(cashDelta - paidAmount) < 0.5 && paidAmount > 0,
    { cash0: round0.cash, cashAtEnd: round10 ? round10.cash : endSample.cash, cashDelta, paidAmount });

  // ---- round-10 payload and the Log, scanned for the kind --------------------------------
  const hits10 = steelHits(endRoom);
  const logHits = [...logLines.values()].filter((line) => /steel/i.test(String(line.text)))
    .map((line) => ({ round: line.round, text: line.text }));
  if (ARM === "present") {
    mark("(control) the round-10 payload still carries the kind", hits10.length > 0, { hits: hits10.slice(0, 8) });
  } else {
    mark("the round-10 room payload carries no steel key or value", hits10.length === 0, { hits: hits10.slice(0, 8), round: endSample.round });
    mark("the Log carries no steel line", logHits.length === 0, { hits: logHits.slice(0, 5), lines: logLines.size });
  }

  const after = await readVersion();
  mark("the served build did not change during the run", after.commit === before.commit, { before: before.commit, after: after.commit });
  mark("the page raised no errors", pageErrors.length === 0, { errors: pageErrors.slice(0, 5) });

  writeFileSync(path.join(OUT, "pb582-steel-" + ARM + "-samples.json"), JSON.stringify({
    arm: ARM, round0, round10, chip, paid, logLines: [...logLines.values()], hits0, hits10, logHits,
  }, null, 2));
} catch (err) {
  mark("the leg ran to its end", false, { error: String(err && err.stack ? err.stack : err) });
} finally {
  await browser.close().catch(() => {});
}

console.log("pb582-steel summary arm=" + ARM + ": " + (rows.length - failed) + " passed / " + failed + " failed / " + rows.length + " checks");
save();
process.exit(failed === 0 ? 0 : 1);
