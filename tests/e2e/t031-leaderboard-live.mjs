// T-031 live leg: a resign played from a real seat moves a real leaderboard row.
//
// The rule this leg exists for (PM 11373 §4): every FINISHED match writes one result row per account,
// and GET /api/leaderboard reads the record back as per-account wins/losses/resigns. The node pin
// (web/test/nodes/t031_leaderboard.mjs) proves the rules inside the module; this leg proves the two
// things a unit test cannot: that the ONE close-time seam in the lobby actually calls the writer, and
// that the lobby's Leaderboard panel shows the row the API returned.
//
// What a player does here, through the page and its own socket, nothing stubbed:
//   1. a new account registers at 1280x800 and reads the board - it has no row;
//   2. it opens a 1942 war against the bot (1942 opens at war, so the resign is a wartime act);
//   3. it resigns from the page's own Resign control; the war ends with winner=red;
//   4. the board now carries exactly one row for that account: 1 resign, 0 wins, 0 losses, and the
//      signed-in caller is told which row is theirs (`you`);
//   5. the bot seat is not ranked - no row names it;
//   6. the lobby's Leaderboard button opens the panel, lists that row, marks it as yours, offers the
//      era tabs, and the panel screenshots at 1280x800.
//
//   node tests/e2e/t031-leaderboard-live.mjs                 # starts its own server from this tree
//   node tests/e2e/t031-leaderboard-live.mjs --url=<base>    # a running server (the LIVE leg)
//   node tests/e2e/t031-leaderboard-live.mjs --out=<dir>
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { LOCAL_TEST_TOKEN, liveTestToken, localServerEnv, registerTestAccount } from "./testaccount.mjs";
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
const OUT = evidenceDir("t031-leaderboard", argOf("out", ""));
mkdirSync(OUT, { recursive: true });

const VIEWPORT = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
let failed = 0;

// The arm text is the battery's contract: the mutant rows name exactly these sentences, so the
// detail rides after " :: " and never becomes part of the arm.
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
async function readBoard(page, era = "") {
  return page.evaluate(async (query) => {
    const res = await fetch("/api/leaderboard" + query, { headers: { accept: "application/json" } });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }, era ? "?era=" + encodeURIComponent(era) : "");
}

const findRow = (board, name) => (board && Array.isArray(board.rows) ? board.rows.find((row) => row.username === name) || null : null);

let BASE = "";
let child = null;
let START_BUILD = null;

async function main() {
  const { chromium } = await loadPlaywright();
  const name = "lb" + Date.now().toString(36).slice(-6);
  // PB-422: this leg's account is a TEST account. The token is the one the host it talks to holds:
  // a host this leg spawns uses the fixture, a deployed host must hand its own in the environment.
  const token = GIVEN ? liveTestToken() : LOCAL_TEST_TOKEN;

  if (GIVEN) {
    BASE = GIVEN;
    mark("host", "using the given host", true, BASE);
    mark("token", "the live host's test-account token is in this environment", Boolean(token),
      token ? "OPENCHQ_TEST_TOKEN is set" : "OPENCHQ_TEST_TOKEN is not set");
    if (!token) {
      writeFileSync(path.join(OUT, "t031-leaderboard-live.json"), JSON.stringify({ base: BASE, rows }, null, 2));
      console.error("T031_LB E_NO_TEST_TOKEN the live host's test-account token is not in this environment");
      process.exit(legMarker("T031_LB", rows, true));
    }
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-t031-lb-"));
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

  START_BUILD = await echoStart("T031_LB", BASE);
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
    // The account is registered as a TEST account: the server marks it, the board leaves it out, and
    // the leg still reads its own row through `you`. That is the whole point of this leg after PB-422.
    await registerTestAccount(page, { username: name, password: "pw-t031-" + name, token });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });

    // ---- (a) the account has no row before it finishes a war -------------------------------
    const before = await readBoard(page, "1942");
    mark("(a) an account that has not finished a war has no row on the board",
      before.status === 200 && findRow(before.body, name) === null,
      { status: before.status, row: findRow(before.body, name), total: before.body && before.body.total });

    // ---- the war, then the resign --------------------------------------------------------
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    const opened = await waitFor(async () => {
      const room = await page.evaluate(() => window.__chq.room());
      return Boolean(room && room.mode === "bot" && room.era === "1942");
    }, 30000);
    mark("(a) a 1942 war against the bot is open at round 0", opened, await page.evaluate(() => {
      const room = window.__chq.room();
      return room ? { era: room.era, mode: room.mode, round: room.round, over: room.over } : null;
    }));

    page.once("dialog", (dialog) => dialog.accept());
    await page.evaluate(() => document.getElementById("resignBtn").click());
    const ended = await waitFor(async () => (await page.evaluate(() => window.__chq.room()?.over === true)), 15000);
    const afterRoom = await page.evaluate(() => {
      const room = window.__chq.room();
      return room ? {
        over: room.over, winner: room.winner ?? null, round: room.round,
        result: room.result ? { reason: room.result.reason, by: room.result.by ?? null } : null,
      } : null;
    });
    mark("(a) the resign ends the war with winner=red and a resignation reason",
      ended && afterRoom && afterRoom.over === true && afterRoom.winner === "red"
        && afterRoom.result && afterRoom.result.reason === "resignation" && afterRoom.result.by === "blue",
      afterRoom);

    // ---- (a) the war is recorded, and a test account is not ranked ----------------------
    // PB-422: the account this leg registered carries the server's test marker, so its finished war
    // must be absent from every ranked table - and still readable by the account that played it.
    const moved = await waitFor(() => readBoard(page, "1942").then((read) => Boolean(read.body && read.body.you && read.body.you.resigns === 1)), 10000);
    const board = await readBoard(page, "1942");
    const mine = board.body ? board.body.you : null;
    mark("(a) the resigning test account's war is recorded and reads 0/0/1 through `you`",
      Boolean(moved) && Boolean(mine) && mine.resigns === 1 && mine.wins === 0 && mine.losses === 0 && mine.played === 1,
      mine);
    mark("(a) the test account is not in the ranked table it just wrote to",
      findRow(board.body, name) === null && ((board.body && board.body.rows) || []).every((row) => row.username !== name)
        && Number(board.body && board.body.total) === ((board.body && board.body.rows) || []).length,
      { name, ranked: findRow(board.body, name), total: board.body && board.body.total });
    const overall = await readBoard(page);
    const overallMine = overall.body ? overall.body.you : null;
    mark("(b) the test account is absent from the overall table and the ranked count",
      findRow(overall.body, name) === null && Boolean(overallMine) && overallMine.resigns >= 1
        && overallMine.rank === null
        && Number(overall.body && overall.body.total) === ((overall.body && overall.body.rows) || []).length,
      { overall: overallMine, total: overall.body && overall.body.total, rows: overall.body && (overall.body.rows || []).length });

    // ---- (d) guests are not ranked ------------------------------------------------------
    const named = [...(board.body.rows || []), ...(overall.body.rows || [])].map((row) => String(row.username));
    mark("(d) the bot seat is not on the board",
      named.every((who) => !/^(bot|computer|layout|no opponent)$/i.test(who)),
      { names: named });

    // ---- (b) the signed-in caller is told which row is theirs ---------------------------
    mark("(b) the signed-in caller's own row is resolved server-side",
      Boolean(mine) && mine.rank === null && mine.username === name
        && ((board.body && board.body.rows) || []).every((row) => row.username !== name),
      { you: mine });

    // ---- (c) the lobby view at 1280x800 -------------------------------------------------
    // A finished war keeps its room up, and the strip hides the lobby buttons in a match, so the
    // player returns to the lobby first: Quit is the page's own door back, and the row must
    // survive the room that wrote it.
    page.once("dialog", (dialog) => dialog.accept()); // Quit confirms like Resign does
    await page.evaluate(() => document.getElementById("quitBtn").click());
    await waitFor(async () => (await page.evaluate(() => window.__chq.room())) === null, 15000);
    await page.waitForFunction(() => !document.body.classList.contains("in-match"), null, { timeout: 15000 });
    await sleep(400);
    // A fresh boot: the board is server state, so nothing is lost, and the page is not carrying any
    // native popup layer from the launch form into the evidence PNG.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    const backInLobby = await page.evaluate(() => !window.__chq.room());
    await page.click("#leaderboardBtn");
    mark("(a) quitting the finished war returns the player to the lobby", backInLobby === true, { backInLobby });
    const panelShown = await waitFor(() => page.evaluate(() => {
      const dialog = document.getElementById("dialog");
      return Boolean(dialog && !dialog.classList.contains("hidden") && document.querySelector("#dialogBody .lbrow"));
    }), 10000);
    const view = await page.evaluate((who) => {
      const body = document.getElementById("dialogBody");
      const table = body ? body.querySelector(".lbtable") : null;
      const own = body ? body.querySelector('.lbrow[data-player="' + who + '"]') : null;
      const cells = own ? [...own.querySelectorAll("span")].map((span) => span.textContent) : [];
      const tabs = body ? [...body.querySelectorAll(".lbtab")].map((tab) => tab.textContent) : [];
      return {
        title: document.getElementById("dialogTitle") ? document.getElementById("dialogTitle").textContent : "",
        tabs,
        head: table && table.querySelector(".lbrow.head") ? [...table.querySelectorAll(".lbrow.head span")].map((s) => s.textContent) : [],
        own: own ? { you: own.classList.contains("you"), cells } : null,
        rows: body ? body.querySelectorAll(".lbrow").length : 0,
        note: body ? (body.querySelector(".dialogfoot") || body.lastElementChild || {}).textContent || "" : "",
        box: table ? { w: Math.round(table.getBoundingClientRect().width), h: Math.round(table.getBoundingClientRect().height) } : null,
      };
    }, name);
    mark("(c) the lobby's Leaderboard panel shows the test account's own row, unranked",
      panelShown && view.own && view.own.you === true && view.own.cells[1] === name
        && view.own.cells[0] === "—" && /not ranked/i.test(view.note),
      { own: view.own, note: view.note });
    mark("(c) the panel offers the era tabs and the W/L/Resigned header",
      view.tabs.includes("Overall") && view.tabs.includes("1942") && view.head.join(",") === "Rank,Player,W,L,Resigned",
      { tabs: view.tabs, head: view.head });

    // The evidence is taken from a SECOND page that boots straight into the lobby and opens the
    // board. Same server, same session, no history: the first page is still carrying the "left the
    // match" toast's composited layer, and a stale layer in a PNG reads as a panel defect.
    const page2 = await context.newPage();
    await page2.goto(BASE, { waitUntil: "domcontentloaded" });
    await page2.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page2.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    await page2.click("#leaderboardBtn");
    const secondView = await page2.waitForSelector('#dialogBody .lbrow[data-player="' + name + '"]', { timeout: 15000 })
      .then(() => true).catch(() => false);
    mark("(c) a fresh page reads the same unranked row from the server",
      secondView && (await page2.evaluate((who) => {
        const row = document.querySelector('#dialogBody .lbrow[data-player="' + who + '"]');
        return Boolean(row && row.classList.contains("you"));
      }, name)),
      { secondView });
    const shotPath = path.join(OUT, "t031-leaderboard.png");
    await page2.screenshot({ path: shotPath });
    const panelPath = path.join(OUT, "t031-leaderboard-panel.png");
    await page2.locator("#dialog").screenshot({ path: panelPath });
    await page2.close();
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

    mark("(e) no page errors", errors.length === 0, errors);
    await context.close();
    // PB-958: echoEnd must read the build while the own-server child is still alive. This leg
    // carried the old shape PB-918 fixed in pb412 and PB-953 fixed in pb414: the child was killed
    // in the finally below, the end echo then fetched /api/version from a dead port, and every
    // own-server run - which is what the mutant battery runs - ended E_BUILD_UNREADABLE and the
    // marker went RED even when every row passed. The read now happens inside the try; the
    // finally keeps the kill, so a throwing run still does not orphan the server.
    sameBuild = await echoEnd("T031_LB", BASE, START_BUILD);
  } finally {
    await browser.close();
    if (child) child.kill("SIGTERM");
  }

  const verdict = {
    base: BASE,
    viewport: VIEWPORT,
    ran: rows.length,
    failed,
    red: rows.filter((row) => !row.ok).map((row) => row.label),
  };
  writeFileSync(path.join(OUT, "t031-leaderboard-live.json"), JSON.stringify({ ...verdict, rows }, null, 2));
  console.log("evidence " + OUT);
  process.exit(legMarker("T031_LB", rows, sameBuild));
}

await main();
