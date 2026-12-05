// T-034 step 3 live leg: leaving a LIVE two-human war is an abandonment the page warns about - and a
// bot war still gets the old "not kept" question.
//
//   node tests/e2e/t034-absence-live.mjs                 # starts its own server from this tree
//   tests/e2e/live-with-token.sh --url=<live> --label=t034-absence -- \
//        node tests/e2e/t034-absence-live.mjs --url=<live>
//
// Why it exists: the step-3 change is PLAYER-VISIBLE (PM 11546 §3). The node leg proves the server's
// decisions; this one proves what a player at a browser is told before the click that costs them a
// rated loss, on the served build, and that the live finish actually writes the result:
//
//   h1 the host answers and names its literal (/api/version);
//   h2 the served page carries BOTH questions and the predicate that chooses between them;
//   a1 two accounts hold one LIVE 1942 war (a round thrown);
//   a2 the room card's Leave asks the abandonment question, not "not kept";
//   a3 declining it leaves the war standing (nothing ended by a question);
//   a4 accepting it puts the leaver out of the room;
//   a5 the opponent's end screen names the abandonment in the server's own sentence;
//   a6 the opponent's room is a red win whose result is reason=forfeit, by=blue;
//   a7 the LIVE finish moved the leaver's own row: played +1, losses +1;
//   a8 and the winner's: wins +1;
//   b1 a bot war's Quit still asks the old "not kept" question;
//   b2 the bot quit discards the room and writes no row (the own row does not move);
//   e1 zero page errors.
//
// Count: EXPECTED below is the whole run; the verdict refuses a short or a long run.
//
// What this leg cannot see: the stored `match_results.end_reason` string. No live route exposes it
// (the leaderboard is aggregate), so the non-NULL value is a read-only SQL check on the host, not a
// wire fact. The leg says that in its JSON rather than implying it measured it.
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { baseOrExit } from "./base.mjs";
import { localServerEnv, registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const at = process.argv.indexOf("--" + name);
  return at >= 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith("--")
    ? process.argv[at + 1]
    : fallback;
}

// PB-506: one rule for the base (tests/e2e/base.mjs). --url wins, CHQ_BASE/E2E_URL are the
// fallbacks live-with-token.sh exports, a disagreement between them refuses (65), and a leg with
// no host named keeps its own local-server mode (required:false) instead of defaulting anywhere.
const GIVEN = baseOrExit({ required: false });
const OUT = evidenceDir("t034-absence-live", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const EXPECTED = 14;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
let failed = 0;
function mark(id, label, ok, detail = "") {
  if (!ok) failed += 1;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  rows.push({ id, label, ok: Boolean(ok), detail: text.slice(0, 900) });
  console.log((ok ? "PASS " : "FAIL ") + id + " " + label + (text ? " — " + text.slice(0, 400) : ""));
  writeFileSync(path.join(OUT, "t034-absence-live.json"), JSON.stringify({
    base: BASE || null, viewport: VIEWPORT, rows, failed, expected: EXPECTED,
    cannotSee: "match_results.end_reason string: no live route exposes it; that is a read-only SQL check on the host",
  }, null, 2));
  return Boolean(ok);
}

let BASE = "";
let child = null;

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

async function startServer(port, dataDir) {
  child = spawn(process.execPath, ["web/server/main.mjs"], {
    cwd: root,
    env: localServerEnv({
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const started = Date.now();
  while (Date.now() - started < 25000) {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/api/version");
      if (res.ok) return;
    } catch {}
    await sleep(120);
  }
  throw new Error("the server did not answer on " + port);
}

const roomOf = (page) => page.evaluate(() => window.__chq.room());
const textOf = (page, sel) => page.evaluate((s) => String(document.querySelector(s)?.textContent || "").trim(), sel);

async function signIn(page, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const reg = await registerLegAccount(page, { username: name, password, base: BASE });
  if (reg.local) {
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  }
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
}

// The one place the leg reads the caller's own row, over the same cookie the page holds.
const ownRow = (page) => page.evaluate(() =>
  fetch("/api/leaderboard", { credentials: "same-origin", cache: "no-store" })
    .then((res) => res.json())
    .then((body) => body && body.you ? body.you : null));

// Capture the page's own confirmation instead of dismissing it: the question is the deliverable.
async function captureConfirm(page, accept = true) {
  await page.evaluate((ok) => {
    window.__confirms = [];
    window.confirm = (message) => {
      window.__confirms.push(String(message));
      return ok;
    };
  }, accept);
}
const lastConfirm = (page) => page.evaluate(() => (window.__confirms || []).slice(-1)[0] || "");

async function openTwoHumanWar(a, b, nameB, era) {
  await a.selectOption('#launch select[name="era"]', era);
  await a.selectOption('#launch select[name="side"]', "blue");
  await a.waitForSelector("li.person", { timeout: 30000 });
  await a.evaluate((name) => {
    const row = [...document.querySelectorAll("li.person")].find((li) => li.textContent.includes(name));
    row.querySelector("button").click();
  }, nameB);
  await b.waitForSelector("#invites .invite button", { timeout: 30000 });
  await b.evaluate(() => document.querySelector("#invites .invite button").click());
  await a.waitForFunction(() => {
    const r = window.__chq.room();
    return Boolean(r) && r.blue && r.red && r.blue.kind === "human" && r.red.kind === "human";
  }, null, { timeout: 30000, polling: 100 });
  const warId = await a.evaluate(() => window.__chq.room().id);
  await b.waitForFunction((id) => String(window.__chq.room()?.id) === String(id), warId, { timeout: 30000, polling: 100 });
  return warId;
}

// One round thrown: speed 6 first, so the wait is a second and not a round's worth of seconds.
async function runOneRound(page) {
  for (let i = 0; i < 5; i += 1) await page.click("#speedUp").catch(() => {});
  await page.click("#clockBtn");
  await page.waitForFunction(() => {
    const r = window.__chq.room();
    return Boolean(r) && r.clock === "running" && Number(r.round) >= 1;
  }, null, { timeout: 45000, polling: 100 });
}

async function clickRoomLeave(page) {
  await page.evaluate(() => {
    const box = document.querySelector("#room");
    const button = [...box.querySelectorAll("div.actions button")]
      .find((btn) => /^Leave$/.test(String(btn.textContent || "").trim()));
    if (!button) throw new Error("the room card has no Leave button");
    button.click();
  });
}

async function main() {
  const { chromium } = await loadPlaywright();
  let dataDir = "";
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    dataDir = mkdtempSync(path.join(tmpdir(), "openchq-t034-abs-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }
  mark("h1", "a server answers and names its literal", true, BASE);
  const version = await (await fetch(BASE + "/api/version", { cache: "no-store" })).json();
  mark("h1b", "the served build is the one this leg grades", Boolean(version && version.commit), JSON.stringify(version));
  const page1 = await (await fetch(BASE + "/app.js", { cache: "no-store" })).text();
  const copyOk = page1.includes("Leave this war? It counts as abandoned: your opponent wins it.")
    && page1.includes("Leave this match? The war counts as abandoned: your opponent wins it.")
    && page1.includes("Quit this war? It counts as abandoned: your opponent wins it.")
    && page1.includes("Quit this game and return to the lobby? It is not kept.")
    && /function forfeitLive\(room\)/.test(page1);
  mark("h2", "the served page carries both questions and the predicate that chooses", copyOk,
    "app.js " + page1.length + " B");

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const errors = [];
  const run = Date.now().toString(36).slice(-6);
  const nameA = "AbsA" + run;
  const nameB = "AbsB" + run;
  const ctxA = await browser.newContext({ viewport: VIEWPORT });
  const ctxB = await browser.newContext({ viewport: VIEWPORT });
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  for (const [who, page] of [["A", a], ["B", b]]) {
    page.on("pageerror", (err) => errors.push(who + ": " + String(err)));
    page.on("dialog", (dialog) => { dialog.accept().catch(() => {}); });
  }

  try {
    await signIn(a, nameA, "pw-t034-a-" + run);
    await signIn(b, nameB, "pw-t034-b-" + run);

    const warId = await openTwoHumanWar(a, b, nameB, "1942");
    await runOneRound(a);
    const live = await roomOf(a);
    mark("a1", "two accounts hold one LIVE 1942 war",
      Boolean(live) && Number(live.round) >= 1 && live.clock === "running" && !live.over,
      "room " + warId + " round " + live.round + " clock " + live.clock);

    const beforeA = await ownRow(a);
    await captureConfirm(a, false);
    await clickRoomLeave(a);
    await sleep(400);
    const asked = await lastConfirm(a);
    mark("a2", "the room card's Leave asks the abandonment question, not 'not kept'",
      /counts as abandoned: your opponent wins it/.test(asked) && !/It is not kept/.test(asked), asked);

    const standing = await roomOf(a);
    mark("a3", "declining the question leaves the war standing",
      Boolean(standing) && !standing.over && String(standing.id) === String(warId),
      "room " + (standing && standing.id) + " over " + (standing && standing.over));

    await captureConfirm(a, true);
    await clickRoomLeave(a);
    await a.waitForFunction(() => window.__chq.room() === null, null, { timeout: 25000, polling: 100 });
    mark("a4", "accepting it puts the leaver out of the room", true, nameA + " room null");

    await b.waitForFunction(() => {
      const r = window.__chq.room();
      return Boolean(r) && r.over === true;
    }, null, { timeout: 25000, polling: 100 });
    const endLine = await textOf(b, "#result");
    mark("a5", "the opponent's end screen names the abandonment",
      /Blue abandoned the war\. Red wins\./.test(endLine), endLine);

    const overRoom = await roomOf(b);
    mark("a6", "the opponent's room is a red win whose result is reason=forfeit by=blue",
      overRoom && overRoom.over === true && overRoom.winner === "red" &&
        overRoom.result && overRoom.result.reason === "forfeit" && overRoom.result.by === "blue",
      JSON.stringify(overRoom && overRoom.result));

    // An account with no finished war yet has NO own row (the route answers null, not zeros), so the
    // "before" side of the delta is a zero record, not a missing measurement.
    const zeroRow = (row) => ({ played: 0, wins: 0, losses: 0, resigns: 0, ...(row || {}) });
    const afterA = await ownRow(a);
    mark("a7", "the LIVE finish moved the leaver's own row: played +1, losses +1",
      Boolean(afterA) && afterA.played === zeroRow(beforeA).played + 1 && afterA.losses === zeroRow(beforeA).losses + 1,
      "before " + JSON.stringify(beforeA) + " after " + JSON.stringify(afterA));

    const afterB = await ownRow(b);
    mark("a8", "and the winner's: wins +1",
      Boolean(afterB) && afterB.wins >= 1,
      JSON.stringify(afterB));

    // ---- the bot arm: the OLD question is still the one a bot war asks -------------------------
    await a.selectOption('#launch select[name="era"]', "1942");
    await a.selectOption('#launch select[name="side"]', "blue");
    await a.click("#launch button[type=submit]");
    await a.waitForFunction(() => {
      const r = window.__chq.room();
      return Boolean(r) && r.red && r.red.kind === "bot";
    }, null, { timeout: 30000, polling: 100 });
    const beforeBot = await ownRow(a);
    await captureConfirm(a, true);
    await a.click("#quitBtn");
    await sleep(400);
    const botAsked = await lastConfirm(a);
    mark("b1", "a bot war's Quit still asks the old 'not kept' question",
      /It is not kept/.test(botAsked) && !/counts as abandoned/.test(botAsked), botAsked);

    await a.waitForFunction(() => window.__chq.room() === null, null, { timeout: 25000, polling: 100 });
    const afterBot = await ownRow(a);
    mark("b2", "the bot quit discards the room and writes no row",
      String(beforeBot && beforeBot.played) === String(afterBot && afterBot.played),
      "played " + (beforeBot && beforeBot.played) + " -> " + (afterBot && afterBot.played));

    mark("e1", "zero page errors", errors.length === 0, errors.join(" | "));
  } catch (err) {
    mark("e2", "the leg ran to its end", false, err && err.message ? err.message : String(err));
  } finally {
    await browser.close().catch(() => {});
  }

  console.log("");
  console.log("T034_ABSENCE_LIVE " + (failed === 0 && rows.length === EXPECTED ? "OK" : "FAIL") +
    " - " + (rows.length - failed) + "/" + rows.length + " rows, expected " + EXPECTED);
  if (child) child.kill("SIGTERM");
  process.exit(failed === 0 && rows.length === EXPECTED ? 0 : 1);
}

main();
