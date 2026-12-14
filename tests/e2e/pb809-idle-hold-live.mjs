// PB-809 (d) stage A: open a real 1942 room against a REAL server, start its clock at speed 6, prove
// the round is advancing, and print the room id + the two rounds. The shell then kills the server
// (a deploy), closes this browser (the seat never comes back), restarts the server on the same store
// and reads the round twice more. What the leg proves is the part a browser can see: the room opens,
// the clock runs, and it is the same room id in every later read.
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount, liveTestToken } from "./testaccount.mjs";

const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const at = process.argv.indexOf("--" + name);
  return at >= 0 && process.argv[at + 1] && !String(process.argv[at + 1]).startsWith("--")
    ? process.argv[at + 1] : fallback;
};
const BASE = (argOf("url") || process.env.CHQ_BASE || "").replace(/\/+$/, "");
const OUT = argOf("out", "/tmp/pb809-leg-a.json");
if (!BASE) { console.error("usage: node pb809-idle-hold-live.mjs --url=<base> --out=<file>"); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = liveTestToken();
if (!token) { console.error("no OPENCHQ_TEST_TOKEN"); process.exit(3); }

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));

await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
await registerLegAccount(page, {
  username: "pb809idle-" + Date.now().toString(36).slice(-6),
  password: "pw-" + Math.random().toString(36).slice(2, 12),
  base: BASE,
});
await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
await page.selectOption('#launch select[name="era"]', "1942");
await page.selectOption('#launch select[name="side"]', "blue");
await page.click('#launch button[type=submit]');
await page.waitForFunction(() => {
  const room = window.__chq && window.__chq.room && window.__chq.room();
  return room && room.id && room.seat;
}, null, { timeout: 30000, polling: 100 });

const roundOf = () => page.evaluate(() => {
  const r = window.__chq.room() || {};
  return { round: Number(r.round) || 0, clock: r.clock || null, id: r.id || null };
});
const opened = await roundOf();
await page.evaluate(() => window.__chq.send({ op: "speed", speed: 6 })).catch(() => {});
await page.evaluate(() => window.__chq.send({ op: "run" })).catch(() => {});
await sleep(20000);
const first = await roundOf();
await sleep(15000);
const second = await roundOf();

const out = {
  base: BASE, room: opened.id, clock: opened.clock,
  round_open: opened.round, round_first: first.round, round_second: second.round,
  advanced: second.round > first.round,
  pageErrors,
  stage: "A",
};
writeFileSync(path.resolve(OUT), JSON.stringify(out, null, 2) + "\n");
console.log("PB809_LEG_A " + JSON.stringify(out));
// Hold the page open until the shell says the server is already dead, then leave. That is the whole
// point: at exit no live process receives this socket's close, which is the deploy's own shape.
const marker = argOf("marker", "/tmp/pb809-kill.done");
const until = Date.now() + 180000;
while (Date.now() < until) {
  if (existsSync(marker)) break;
  await sleep(500);
}
process.exit(out.advanced ? 0 : 1);
