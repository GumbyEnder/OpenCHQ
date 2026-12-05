// PB-386: does the peace-break sentence name the side that LAUNCHED?
//
// The card's question (PM 10964, from a live 1986 hand-check): "with blue firing, the log reads
// 'Red has broken the peace: the war is on again.'" — is the line naming the firer, or the reader?
//
// This leg plays the reporter's exact shape and both fire arms on the shipped sha:
//   arm A  a 1986 solo game, human BLUE, held clock, the HUMAN presses Begin Hostilities at round 0
//          -> the human's own pane must read "you began hostilities"; brokenBy must be "blue".
//   arm B  a 1986 solo game, human BLUE, the CLOCK is started and nobody presses: the bot (RED)
//          begins hostilities on its own tick -> the human pane must read "Red has broken the
//          peace: the war is on again." with brokenBy "red". This is the sentence the reporter
//          saw, and it names the BOT because the bot is the side that launched.
//   arm C  a 1986 two-human game where RED presses: blue's pane must read "Red has broken..."
//          (the mirrored arm, so the sentence is proven to follow the firer and not the seat).
//
//   node tests/e2e/pb386-peace-names-firer.mjs                  # starts its own server from this tree
//   node tests/e2e/pb386-peace-names-firer.mjs --url=<base>     # a running server (the LIVE arm)
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb386-peace-names-firer", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + detail);
}

async function softWait(page, fn, arg, opts) {
  try {
    await page.waitForFunction(fn, arg, opts || { timeout: 25000, polling: 100 });
    return true;
  } catch {
    return false;
  }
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

async function signIn(page, BASE, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
}

async function pressBeginHostilities(page) {
  await page.click('.navbtn[data-dialog="war"]');
  await page.waitForSelector("#dialogBody", { timeout: 10000 });
  return page.evaluate(() => {
    const begin = [...document.querySelectorAll("#dialogBody button")]
      .find((b) => /^Begin Hostilities$/.test(b.textContent.trim()));
    if (!begin) return { pressed: false, disabled: null };
    const disabled = Boolean(begin.disabled);
    if (!disabled) begin.click();
    return { pressed: !disabled, disabled };
  });
}

// Open the Log dialog so the screenshot carries the sentence a player would read. The panel is a
// dialog over the map (nav -> Log), not a side rail; the JSON rows above already quote __chq.log().
async function openLog(page) {
  return page.evaluate(() => {
    const button = [...document.querySelectorAll("#nav button")]
      .find((b) => /^Log$/.test((b.textContent || "").trim()));
    if (!button) return false;
    button.click();
    return true;
  });
}

async function logPanel(page) {
  await openLog(page);
  await new Promise((resolve) => setTimeout(resolve, 350));
  return page.evaluate(() => {
    const body = document.getElementById("dialogBody");
    return body ? (body.textContent || "").replace(/\s+/g, " ").trim() : "";
  });
}

async function paneOf(page) {
  return page.evaluate(() => {
    const room = window.__chq.room() || {};
    return {
      era: room.era,
      round: room.round,
      seat: room.seat ? room.seat.side || room.seat : null,
      peace: room.peace || null,
      lines: window.__chq.log().map((line) => line.text),
      toast: window.__chq.toast(),
      note: window.__chq.note(),
    };
  });
}

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (BASE) {
    mark("using the given host", true, BASE);
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb386-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    while (Date.now() - started < 20000) {
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) break;
      } catch {}
      await sleep(120);
    }
    mark("a local server answers", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const tag = Date.now().toString(36).slice(-6);
  const pageErrors = [];
  const watch = (p, tagName) => p.on("pageerror", (err) => pageErrors.push(tagName + ": " + String(err)));

  // ---------------------------------------------------------------- arm A: human blue fires at r0
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctxA.newPage();
  watch(a, "A");
  await signIn(a, BASE, "FireBlue" + tag, "pw-fb-" + tag);
  await a.selectOption('#launch select[name="era"]', "1986");
  await a.selectOption('#launch select[name="side"]', "blue");
  await a.click("#launch button[type=submit]");
  await softWait(a, () => Boolean(window.__chq.room() && window.__chq.room().match));
  await sleep(700);
  const openA = await paneOf(a);
  mark("A: the 1986 solo game opens in the cold war, human seat blue",
    Boolean(openA.peace) && openA.peace.active === true && openA.peace.coldWar === true && openA.round === 0,
    "peace=" + JSON.stringify(openA.peace) + " round=" + openA.round + " seat=" + openA.seat);
  const markA = openA.lines.length;
  const pressA = await pressBeginHostilities(a);
  mark("A: blue's Begin Hostilities press lands on the held clock at round 0", pressA.pressed,
    JSON.stringify(pressA));
  await softWait(a, () => {
    const r = window.__chq.room();
    return Boolean(r && r.peace && r.peace.active === false);
  });
  await sleep(600);
  const afterA = await paneOf(a);
  const newA = afterA.lines.slice(markA);
  mark("A: the state names BLUE as the side that launched",
    Boolean(afterA.peace) && afterA.peace.active === false && afterA.peace.brokenBy === "blue",
    JSON.stringify(afterA.peace));
  mark("A: the firer's own pane reads its own act",
    newA.some((t) => /^you began hostilities; the war is on again$/.test(t)),
    JSON.stringify(newA.slice(-4)));
  mark("A: the firer's own pane is never told it broke the peace",
    !newA.some((t) => /broken the peace/i.test(t)),
    JSON.stringify(newA.slice(-4)));
  const panelA = await logPanel(a);
  mark("A: the Log panel a player reads carries the firer's own line",
    /you began hostilities/.test(panelA) && !/broken the peace/i.test(panelA), panelA.slice(0, 200));
  const shotA = path.join(OUT, "A-blue-fired-1280x800.png");
  await a.screenshot({ path: shotA });
  await ctxA.close();

  // ------------------------------------------- arm B: nobody presses, the BOT (red) breaks the cold war
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const b = await ctxB.newPage();
  watch(b, "B");
  await signIn(b, BASE, "ClockBlue" + tag, "pw-cb-" + tag);
  await b.selectOption('#launch select[name="era"]', "1986");
  await b.selectOption('#launch select[name="side"]', "blue");
  await b.click("#launch button[type=submit]");
  await softWait(b, () => Boolean(window.__chq.room() && window.__chq.room().match));
  await sleep(700);
  const openB = await paneOf(b);
  const markB = openB.lines.length;
  await b.click("#clockBtn");
  const botBroke = await softWait(b, () => {
    const r = window.__chq.room();
    return Boolean(r && r.peace && r.peace.active === false);
  });
  await sleep(900);
  const afterB = await paneOf(b);
  const newB = afterB.lines.slice(markB);
  mark("B: starting the clock ends the 1986 cold war without a human press", botBroke,
    "peace=" + JSON.stringify(afterB.peace));
  mark("B: the state names RED as the side that launched (the bot holds red)",
    Boolean(afterB.peace) && afterB.peace.brokenBy === "red",
    "brokenBy=" + (afterB.peace && afterB.peace.brokenBy) + " seat=" + afterB.seat);
  const botLine = newB.find((t) => /broken the peace/i.test(t)) || null;
  mark("B: the human pane's sentence names RED — the side that actually launched",
    botLine !== null && /^Red has broken the peace: the war is on again\.$/.test(botLine),
    JSON.stringify(newB.slice(-4)));
  mark("B: the human (blue) pane is never told that BLUE broke the peace",
    !newB.some((t) => /^Blue has broken the peace/i.test(t)),
    JSON.stringify(newB.slice(-4)));
  const panelB = await logPanel(b);
  mark("B: the Log panel a player reads carries 'Red has broken the peace' and nothing blaming Blue",
    /Red has broken the peace: the war is on again\./.test(panelB) && !/Blue has broken the peace/.test(panelB),
    panelB.slice(0, 220));
  const shotB = path.join(OUT, "B-bot-red-fired-1280x800.png");
  await b.screenshot({ path: shotB });
  await ctxB.close();

  // ------------------------------------------------------- arm C: two humans, RED presses, blue reads
  const ctxC1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxC2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cBlue = await ctxC1.newPage();
  const cRed = await ctxC2.newPage();
  watch(cBlue, "C-blue");
  watch(cRed, "C-red");
  const blueName = "MirrorBlue" + tag;
  const redName = "MirrorRed" + tag;
  await signIn(cBlue, BASE, blueName, "pw-mb-" + tag);
  await signIn(cRed, BASE, redName, "pw-mr-" + tag);
  await cBlue.selectOption('#launch select[name="era"]', "1986");
  await cBlue.selectOption('#launch select[name="side"]', "blue");
  await cBlue.waitForSelector("li.person", { timeout: 25000 });
  await cBlue.evaluate((name) => {
    const row = [...document.querySelectorAll("li.person")].find((li) => li.textContent.includes(name));
    row.querySelector("button").click();
  }, redName);
  await cRed.waitForSelector("#invites .invite button", { timeout: 25000 });
  await cRed.evaluate(() => document.querySelector("#invites .invite button").click());
  await softWait(cBlue, () => window.__chq.room() && String(window.__chq.room().era) === "1986");
  const roomId = await cBlue.evaluate(() => window.__chq.room().id);
  await softWait(cRed, (id) => window.__chq.room() && window.__chq.room().id === id, roomId);
  await sleep(600);
  const openC = await paneOf(cBlue);
  const markC = openC.lines.length;
  const pressC = await pressBeginHostilities(cRed);
  mark("C: red's Begin Hostilities press lands on the held clock at round 0", pressC.pressed, JSON.stringify(pressC));
  await softWait(cBlue, () => {
    const r = window.__chq.room();
    return Boolean(r && r.peace && r.peace.active === false);
  });
  await sleep(600);
  const afterC = await paneOf(cBlue);
  const newC = afterC.lines.slice(markC);
  mark("C: the blue pane's sentence names RED, the side that launched",
    newC.some((t) => /^Red has broken the peace: the war is on again\.$/.test(t)),
    JSON.stringify(newC.slice(-4)));
  mark("C: the state names RED", Boolean(afterC.peace) && afterC.peace.brokenBy === "red",
    JSON.stringify(afterC.peace));
  const panelC = await logPanel(cBlue);
  mark("C: blue's Log panel names Red, the side that pressed",
    /Red has broken the peace: the war is on again\./.test(panelC) && !/Blue has broken the peace/.test(panelC),
    panelC.slice(0, 220));
  const shotC = path.join(OUT, "C-red-fired-blue-pane-1280x800.png");
  await cBlue.screenshot({ path: shotC });
  await ctxC1.close();
  await ctxC2.close();

  mark("no page errors on any seat", pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 3)));

  const summary = {
    base: BASE,
    sha: process.env.GRADED_SHA || null,
    arms: { A: { open: openA.peace, after: afterA.peace, lines: newA, panel: panelA },
      B: { open: openB.peace, after: afterB.peace, lines: newB, panel: panelB },
      C: { roomId, after: afterC.peace, lines: newC, panel: panelC } },
    evidence,
    failed,
    finishedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "pb386-peace-names-firer.json"), JSON.stringify(summary, null, 2));
  console.log((failed ? "FAIL " : "PASS ") + failed + " failed / " + evidence.length + " checks");
  console.log("evidence " + path.join(OUT, "pb386-peace-names-firer.json"));
  await browser.close();
  if (child) child.kill();
  if (failed) process.exit(1);
}

await main();
