// PB-421 live leg: the board's computer-vs-human split, driven through the page.
//
// The node pin (web/test/nodes/pb421_opponent_split.mjs) proves the split's rules inside results.mjs.
// This leg proves the two things a module test cannot: that /api/leaderboard applies the stored
// opponent over HTTP for a real finished war, and that the lobby's Leaderboard panel offers the
// split and reads the selected side.
//
// What a player does here, through the page and its own socket, nothing stubbed:
//   1. a new account registers at 1280x800 and opens a 1942 war against the bot;
//   2. it resigns; the war ends with a result row whose stored opponent is a bot kind;
//   3. the whole board counts it, the computer side counts it, and the human side does not;
//      the signed-in caller reads 0/0/0 on the human side instead of vanishing;
//   4. the panel offers "All wars / vs a human / vs the computer"; choosing a side re-reads and
//      the empty human side says so; the panel screenshots at 1280x800.
//
//   node tests/e2e/pb421-opponent-split-live.mjs                 # starts its own server from this tree
//   node tests/e2e/pb421-opponent-split-live.mjs --url=<base>    # a running server (the LIVE leg)
//   node tests/e2e/pb421-opponent-split-live.mjs --out=<dir>
//
// Registration (PB-424): the leg registers through testaccount.mjs's registerLegAccount. On a loopback
// base that is the page's own form and the account is ranked, so the war is read back as a row. On a
// non-loopback base the account is a server-marked TEST account, so the board's `total` stays where
// it was and the same war is read back through `you` (the server's pre-filter own row).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const argOf = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb421-opponent-split", argOf("out", ""));
mkdirSync(OUT, { recursive: true });

const VIEWPORT = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
let failed = 0;

function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ label, ok: Boolean(ok), detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400);
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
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

async function waitFor(fn, timeout = 15000, step = 120) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await sleep(step);
  }
  return false;
}

// The board as the page's own session sees it: credentials are the cookie /api/me already set, so
// `you` is resolved server-side instead of the leg telling the server who it is.
async function readBoard(page, { era = "", opponent = "" } = {}) {
  const query = [];
  if (era) query.push("era=" + encodeURIComponent(era));
  if (opponent) query.push("opponent=" + encodeURIComponent(opponent));
  const qs = query.length ? "?" + query.join("&") : "";
  return page.evaluate(async (q) => {
    const res = await fetch("/api/leaderboard" + q, { headers: { accept: "application/json" } });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }, qs);
}

const findRow = (board, name) => (board && Array.isArray(board.rows) ? board.rows.find((row) => row.username === name) || null : null);

let BASE = "";
let child = null;
// Set by the registration step: true only when the base was non-loopback and the server marked the
// account as a test account. The verdict records it, so a reader can tell which arm ran.
let TEST = false;
let START_BUILD = null;

async function main() {
  const { chromium } = await loadPlaywright();
  const name = "lbs" + Date.now().toString(36).slice(-6);

  if (GIVEN) {
    BASE = GIVEN;
    mark("host", "using the given host", true, BASE);
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb421-lb-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        OPENCHQ_WEB_HOST: "127.0.0.1",
        OPENCHQ_WEB_PORT: String(port),
        OPENCHQ_WEB_DATA: dataDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (data) => process.stderr.write("[server] " + data));
    BASE = "http://127.0.0.1:" + port;
    let up = false;
    const started = Date.now();
    while (Date.now() - started < 25000) {
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) { up = true; break; }
      } catch { /* booting */ }
      await sleep(120);
    }
    mark("host", "a local server answers", up, BASE);
  }

  START_BUILD = await echoStart("PB421_LB", BASE);
  let sameBuild = false;
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    page.on("console", (msg) => { if (msg.type() === "error") errors.push("console: " + msg.text()); });

    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    // PB-424's one registration path. A loopback base (this leg's own throwaway server) registers
    // through the page's form - that row can never reach a ranked board. A non-loopback base
    // registers a server-marked TEST account through the token, so a live run leaves the board's
    // total where it was and this leg proves the split through `you` instead of through a ranked row.
    const reg = await registerLegAccount(page, { username: name, password: "pw-pb421-" + name, base: BASE });
    TEST = reg.test === true;
    console.log((TEST ? "TEST ACCOUNT " : "LOCAL ACCOUNT ") + name + " on " + BASE);
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });

    // ---- (a) the account has no row on any side before it finishes a war -------------------
    const before = await readBoard(page, {});
    mark("(a) an account that has not finished a war has no row on the board",
      before.status === 200 && findRow(before.body, name) === null,
      { status: before.status, row: findRow(before.body, name) });

    // ---- the war, then the resign ---------------------------------------------------------
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    const opened = await waitFor(async () => {
      const room = await page.evaluate(() => window.__chq.room());
      return Boolean(room && room.mode === "bot" && room.era === "1942");
    }, 30000);
    mark("(a) a 1942 war against the bot is open", opened, await page.evaluate(() => {
      const room = window.__chq.room();
      return room ? { era: room.era, mode: room.mode, round: room.round } : null;
    }));

    page.once("dialog", (dialog) => dialog.accept());
    await page.evaluate(() => document.getElementById("resignBtn").click());
    const ended = await waitFor(async () => (await page.evaluate(() => window.__chq.room()?.over === true)), 15000);
    mark("(a) the resign ends the war", ended, await page.evaluate(() => {
      const room = window.__chq.room();
      return room ? { over: room.over, winner: room.winner ?? null } : null;
    }));

    // ---- (a) the stored opponent puts the war on the computer side only --------------------
    // A loopback run's account is ranked, so the war appears as a row. A live run's account is a
    // server-marked TEST account, so it is out of every table AND out of `total`: the same war is
    // counted through `you`, which the server reads before the ranking filter. Both modes prove the
    // split; only the loopback mode proves it through a ranked row, and a live run leaves the
    // board's total where it was.
    const settled = TEST
      ? (body) => Boolean(body && body.you && body.you.resigns === 1)
      : (body) => Boolean(findRow(body, name));
    const seeded = await waitFor(() => readBoard(page, {}).then((read) => settled(read.body)), 10000);
    const overall = await readBoard(page, {});
    const mine = findRow(overall.body, name);
    const computer = await readBoard(page, { opponent: "computer" });
    const computerMine = findRow(computer.body, name);
    const human = await readBoard(page, { opponent: "human" });
    const humanMine = findRow(human.body, name);
    mark("(a) the whole board counts the finished war",
      overall.status === 200 && seeded && (TEST
        ? mine === null && overall.body.total === 0 &&
            Boolean(overall.body.you) && overall.body.you.resigns === 1 && overall.body.you.played === 1
        : Boolean(mine) && mine.resigns === 1 && mine.played === 1),
      { testAccount: TEST, seeded, row: mine, total: overall.body && overall.body.total, you: overall.body && overall.body.you });
    mark("(a) the computer side counts it and echoes the split",
      computer.status === 200 && computer.body.opponent === "computer" && (TEST
        ? computerMine === null && computer.body.total === 0 &&
            Boolean(computer.body.you) && computer.body.you.resigns === 1 && computer.body.you.played === 1
        : Boolean(computerMine) && computerMine.resigns === 1),
      { testAccount: TEST, opponent: computer.body && computer.body.opponent, row: computerMine,
        total: computer.body && computer.body.total, you: computer.body && computer.body.you });
    mark("(b) the human side does not, and the caller reads 0/0/0 there",
      human.status === 200 && human.body.opponent === "human" && humanMine === null &&
        human.body.you && human.body.you.rank === null &&
        human.body.you.wins === 0 && human.body.you.losses === 0 && human.body.you.resigns === 0 &&
        human.body.you.played === 0,
      { row: humanMine, you: human.body && human.body.you, total: human.body && human.body.total });

    // ---- (c) the lobby view at 1280x800 ---------------------------------------------------
    page.once("dialog", (dialog) => dialog.accept()); // Quit confirms like Resign does
    await page.evaluate(() => document.getElementById("quitBtn").click());
    await waitFor(async () => (await page.evaluate(() => window.__chq.room())) === null, 15000);
    await page.waitForFunction(() => !document.body.classList.contains("in-match"), null, { timeout: 15000 });
    await sleep(400);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    await page.click("#leaderboardBtn");
    const panelShown = await waitFor(() => page.evaluate(() => {
      const dialog = document.getElementById("dialog");
      return Boolean(dialog && !dialog.classList.contains("hidden") && document.querySelector("#dialogBody .lbrow"));
    }), 10000);
    const tabs = await page.evaluate(() => [...document.querySelectorAll("#dialogBody .lbtab")].map((tab) => ({
      text: tab.textContent, side: tab.dataset.opponent || "all", on: tab.classList.contains("on"),
    })));
    mark("(c) the panel offers the two-sided split",
      panelShown && tabs.some((tab) => tab.side === "all") && tabs.some((tab) => tab.side === "human") &&
        tabs.some((tab) => tab.side === "computer"),
      tabs);
    mark("(c) the panel opens on All wars",
      tabs.some((tab) => tab.side === "all" && tab.on === true),
      tabs.filter((tab) => tab.on));

    // Pick the human side: no war there is ranked, and the caller's own row is still shown unranked
    // (rank dash, 0/0/0) - PB-422's own-row rule applied to this split.
    await page.evaluate(() => document.querySelector('#dialogBody .lbtab[data-opponent="human"]').click());
    const humanView = await waitFor(() => page.evaluate((who) => {
      const on = document.querySelector('#dialogBody .lbvs .lbtab.on');
      const note = document.querySelector("#dialogBody .dialogfoot");
      const row = document.querySelector('#dialogBody .lbrow[data-player="' + who + '"]');
      const cells = row ? [...row.querySelectorAll("span")].map((span) => span.textContent) : [];
      return Boolean(on && on.dataset.opponent === "human" &&
        note && /0 ranked account\(s\) in all wars against a human/.test(note.textContent) &&
        row && cells[0] === "—" && cells[2] === "0" && cells[3] === "0" && cells[4] === "0");
    }, name), 10000);
    const humanCopy = await page.evaluate((who) => {
      const note = document.querySelector("#dialogBody .dialogfoot");
      const row = document.querySelector('#dialogBody .lbrow[data-player="' + who + '"]');
      const cells = row ? [...row.querySelectorAll("span")].map((span) => span.textContent) : [];
      return { note: note ? note.textContent : "", cells, rows: document.querySelectorAll("#dialogBody .lbrow").length };
    }, name);
    mark("(c) choosing vs a human re-reads and shows the caller's unranked 0/0/0 row",
      humanView, humanCopy);

    // Back to the computer side: the finished war's row is there again, marked yours.
    await page.evaluate(() => document.querySelector('#dialogBody .lbtab[data-opponent="computer"]').click());
    const computerView = await waitFor(() => page.evaluate((who) => {
      const on = document.querySelector('#dialogBody .lbvs .lbtab.on');
      const row = document.querySelector('#dialogBody .lbrow[data-player="' + who + '"]');
      return Boolean(on && on.dataset.opponent === "computer" && row && row.classList.contains("you"));
    }, name), 10000);
    mark("(c) choosing vs the computer shows the war and marks the caller's row",
      computerView, await page.evaluate((who) => {
        const row = document.querySelector('#dialogBody .lbrow[data-player="' + who + '"]');
        return row ? [...row.querySelectorAll("span")].map((span) => span.textContent) : null;
      }, name));

    const shotPath = path.join(OUT, "pb421-opponent-split.png");
    await page.screenshot({ path: shotPath });
    const panelPath = path.join(OUT, "pb421-opponent-split-panel.png");
    await page.locator("#dialog").screenshot({ path: panelPath });
    const shot = (() => {
      try {
        const bytes = readFileSync(shotPath);
        return {
          bytes: bytes.length,
          md5: createHash("md5").update(bytes).digest("hex"),
          png: bytes.length > 8 && bytes[0] === 0x89 && bytes.toString("latin1", 1, 4) === "PNG",
        };
      } catch (err) {
        return { error: String(err) };
      }
    })();
    mark("(c) the panel screenshots at 1280x800",
      shot.png && shot.bytes > 20000,
      { shot, viewport: VIEWPORT, path: shotPath, panel: panelPath });

    mark("(d) no page errors", errors.length === 0, errors);
    await context.close();
    // PB-958: echoEnd must read the build while the own-server child is still alive. This leg
    // carried the old shape PB-918 fixed in pb412 and PB-953 fixed in pb414: the child was killed
    // in the finally below, the end echo then fetched /api/version from a dead port, and every
    // own-server run - which is what the mutant battery runs - ended E_BUILD_UNREADABLE and the
    // marker went RED even when every row passed. The read now happens inside the try; the
    // finally keeps the kill, so a throwing run still does not orphan the server.
    sameBuild = await echoEnd("PB421_LB", BASE, START_BUILD);
  } finally {
    await browser.close();
    if (child) child.kill("SIGTERM");
  }

  const verdict = {
    base: BASE,
    testAccount: TEST,
    viewport: VIEWPORT,
    ran: rows.length,
    failed,
    red: rows.filter((row) => !row.ok).map((row) => row.label),
  };
  writeFileSync(path.join(OUT, "pb421-opponent-split-live.json"), JSON.stringify({ ...verdict, rows }, null, 2));
  console.log("evidence " + OUT);
  process.exit(legMarker("PB421_LB", rows, sameBuild));
}

await main();
