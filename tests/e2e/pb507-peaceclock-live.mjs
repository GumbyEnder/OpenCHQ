// PB-507 live leg: the mandatory peace window is a real-time clock, and the war opens when it
// reaches zero.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<served literal>] -- \
//     node tests/e2e/pb507-peaceclock-live.mjs
//
// A 1986 Blue bot room, clock running at speed 1:
//   1. the deal reads peace.active, units 7646, label 2:00.0;
//   2. eight seconds later the label has moved DOWN and the units have spent ~8 x 59.17;
//   3. Begin Hostilities is refused while units > 0 (the War panel keeps the button disabled);
//   4. the window reaches zero after ~129.6 s of wall time (120.0 s of displayed time), the button
//      enables, the press is accepted and both seats read peace.active false.
//
// Writes live-1986-peaceclock-<stamp>.json into the leg's evidence dir (PB507_OUT overrides) and
// prints the samples, so the log names every number this leg graded.

import fs from "node:fs";
import path from "node:path";
import { baseOrExit } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

// PB-508: this leg was written with a hard-coded production fallback and never read argv, which is the
// PB-506 defect in a new file - a run told one host would have graded another. It now takes the one
// resolver in base.mjs like every other live leg: --url / CHQ_BASE / OPENCHQ_BASE / E2E_URL, conflict
// refuses 65, no host refuses 64, and there is no default host anywhere.
const BASE = baseOrExit();
const EXPECT = process.env.CHQ_EXPECT || "";
const OUT_DIR = evidenceDir("pb507-peaceclock", process.env.PB507_OUT || "");
const UNITS = 7646;
const RATE = 59.17;
const DISPLAY = 63.717;
const WINDOW_S = UNITS / RATE; // 129.25 s of wall time at the measured rate

const { chromium } = await loadPlaywright();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

const version = await (await fetch(BASE + "/api/version")).json();
if (EXPECT && !String(version.commit || "").startsWith(EXPECT)) {
  console.error("BAD_BUILD served", version.commit, "expect", EXPECT);
  process.exit(2);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String((e && e.message) || e)));

const peaceOf = () => page.evaluate(() => {
  const room = window.__chq.room() || {};
  const peace = room.peace || null;
  return {
    round: room.round,
    clock: room.clock,
    speed: room.speed,
    active: peace ? peace.active : null,
    units: peace ? peace.units : null,
    label: peace ? peace.label : null,
    seconds: peace ? peace.seconds : null,
    canResume: peace ? peace.canResume : null,
  };
});

await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
if (!signedIn) {
  const name = "pb507" + Date.now().toString(36).slice(-8);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await registerLegAccount(page, { username: name, password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  console.log("registered live test account", name);
}

await page.selectOption('#launch select[name="era"]', "1986");
await page.selectOption('#launch select[name="side"]', "blue");
await page.click('#launch button[type=submit]');
await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null,
  { timeout: 30000, polling: 100 });

const atDeal = await peaceOf();
console.log("deal", JSON.stringify(atDeal));

// Speed 1, then Play. Each press waits for the server's own echo.
for (let i = 0; i < 3; i += 1) {
  const clock = await page.evaluate(() => window.__chq.room() && window.__chq.room().clock);
  if (clock === "running") break;
  await page.click("#clockBtn");
  await sleep(400);
}
const startedAt = Date.now();
const early = await peaceOf();
await sleep(8000);
const later = await peaceOf();
console.log("after 8 s", JSON.stringify(later));

// The refused press: the War panel's button must be disabled while the counter runs.
await page.click('#nav button[data-dialog="war"]');
await page.waitForSelector("#dialog .dialogbuttons button", { timeout: 10000 }).catch(() => {});
const panel = () => page.evaluate(() => {
  const box = document.getElementById("dialog");
  const button = box ? [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities") : null;
  return {
    present: Boolean(button),
    shown: Boolean(box && !box.classList.contains("hidden")),
    disabled: button ? button.disabled : null,
    title: button ? button.title : null,
    text: box ? box.textContent.replace(/\s+/g, " ").slice(0, 400) : "",
  };
});
const beginDisabled = await panel();
const panelText = beginDisabled.text;
await page.keyboard.press("Escape").catch(() => {});
console.log("war panel", JSON.stringify(beginDisabled), "copy", JSON.stringify(panelText));

// Wait for the window to reach zero, sampling once a second.
const samples = [];
let zeroAt = null;
const deadline = startedAt + (WINDOW_S + 45) * 1000;
while (Date.now() < deadline) {
  const now = await peaceOf();
  if (!samples.length || samples[samples.length - 1].label !== now.label) samples.push({ ...now, t: Date.now() });
  if (Number(now.units) <= 0) { zeroAt = Date.now(); break; }
  await sleep(1000);
}
const elapsedS = zeroAt ? (zeroAt - startedAt) / 1000 : null;
console.log("samples", samples.length, "first", samples[0] && samples[0].label, "last", samples[samples.length - 1] && samples[samples.length - 1].label,
  "zero after", elapsedS === null ? "(never)" : elapsedS.toFixed(1) + " s");

// The press: open War, click Begin Hostilities, wait for both seats' state.
let press = { clicked: false };
if (zeroAt) {
  await page.click('#nav button[data-dialog="war"]');
  const enabled = await page.waitForFunction(() => {
    const box = document.getElementById("dialog");
    const button = box ? [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities") : null;
    return Boolean(button && button.disabled === false);
  }, null, { timeout: 10000 }).then(() => true).catch(() => false);
  if (enabled) {
    await page.evaluate(() => {
      const box = document.getElementById("dialog");
      const button = [...box.querySelectorAll("button")].find((el) => el.textContent === "Begin Hostilities");
      button.click();
    });
    press = { clicked: true };
  }
  await page.waitForFunction(() => window.__chq.room() && window.__chq.room().peace && window.__chq.room().peace.active === false,
    null, { timeout: 15000, polling: 100 }).catch(() => {});
  await sleep(500);
}
const afterPress = await peaceOf();
console.log("press", JSON.stringify(press), "after", JSON.stringify(afterPress));

fs.mkdirSync(OUT_DIR, { recursive: true });
const file = path.join(OUT_DIR, "live-1986-peaceclock-" + stamp + ".json");
fs.writeFileSync(file, JSON.stringify({
  base: BASE, version, atDeal, early, later, samples, elapsedS, beginDisabled, panelText, press, afterPress,
  pageErrors, startedAt: new Date(startedAt).toISOString(), wroteAt: stamp,
}, null, 2));

// Hard verdicts, so a lane reading the log cannot miss them.
const problems = [];
if (!atDeal.active) problems.push("the deal is not at peace");
if (Number(atDeal.units) !== UNITS) problems.push("the deal holds " + atDeal.units + " units, expected " + UNITS);
if (atDeal.label !== "2:00.0") problems.push("the deal prints " + JSON.stringify(atDeal.label) + ", expected 2:00.0");
const spent = Number(early.units) - Number(later.units);
if (!(spent > 8 * RATE * 0.5)) problems.push("8 s of running peace spent only " + spent + " units");
if (!(String(later.label) < String(early.label))) problems.push("the label did not move down: " + early.label + " -> " + later.label);
if (!beginDisabled.shown) problems.push("the War panel did not open");
else if (!beginDisabled.present) problems.push("the War panel has no Begin Hostilities button: " + JSON.stringify(panelText.slice(0, 200)));
else {
  if (beginDisabled.disabled !== true) problems.push("Begin Hostilities was enabled while " + early.units + " units remained");
  if (!/[12]:\d\d\.\d of mandatory peace left/.test(panelText)) {
    problems.push("the War panel does not print the M:SS.d counter: " + JSON.stringify(panelText.slice(0, 200)));
  }
}
if (zeroAt === null) problems.push("the window never reached zero within " + (WINDOW_S + 45).toFixed(0) + " s");
else if (elapsedS < 118 || elapsedS > 145) problems.push("the window reached zero after " + elapsedS.toFixed(1) + " s of wall time, expected ~" + WINDOW_S.toFixed(1));
if (samples.length < 20) problems.push("only " + samples.length + " distinct counter values were observed");
if (afterPress.active !== false) problems.push("the press left the peace standing: " + JSON.stringify(afterPress));
if (afterPress.canResume !== false) problems.push("canResume reads " + afterPress.canResume + " after the war opened");
if (pageErrors.length) problems.push("page errors: " + JSON.stringify(pageErrors.slice(0, 3)));

console.log("served", version.short, "elapsed", elapsedS === null ? "(never)" : elapsedS.toFixed(1) + " s",
  "units spent", spent.toFixed(1), "displayed", atDeal.label, "->", samples[samples.length - 1].label,
  "pageErrors", pageErrors.length);
console.log("wrote", file);
if (problems.length) {
  for (const problem of problems) console.log("PB507_LIVE_FAIL", problem);
  process.exit(1);
}
console.log("PB507_LIVE_OK window", elapsedS.toFixed(1) + " s", "wall,", ((UNITS / DISPLAY)).toFixed(1) + " s displayed, war opened at zero");
process.exit(0);
