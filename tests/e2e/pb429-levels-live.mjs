// PB-429 live leg: no level column without a cell under it, on the served build.
//
//   node tests/e2e/pb429-levels-live.mjs                     # starts its own server on an empty store
//   tests/e2e/live-with-token.sh --url=<live> --label=pb429-levels -- \
//        node tests/e2e/pb429-levels-live.mjs --url=<live>
//
// Why it exists: the vs-bot table drew its level columns from DISTINCT level over the whole
// bot_results table, so a store whose only rows belong to marked test accounts printed "Lv 3" over
// an empty table. That is what the served build does today (vsBot.levels [3], rows 0). The columns
// must be the levels the SHOWN rows carry, so a column is always a promise a cell below it exists.
//
// Rows (EXPECTED is the whole run; a short or long run is a FAIL):
//   h1  a server answers and names its literal (/api/version);
//   v1  every vsBot row's level keys are inside the advertised columns, and every advertised column
//       has at least one row carrying it - in both directions, empty included;
//   v2  with no rows the JSON advertises no level at all;
//   v3  the table's header has exactly 3 base cells plus one per advertised level;
//   v4  the rendered page at 1280x800 prints no "Lv N" text and, when empty, says so;
//   v5  PB-421's payload keys and the rated-row whitelist did not move;
//   e6  0 page errors and no horizontal overflow at 1280x800 (screenshot in the evidence dir);
//   b1  the board total did not move across the run.
//
// What this leg cannot see: a POPULATED level column on the live host, because the live store holds
// no rows a test account did not write. The populated direction is graded by node arm (b)/(h) in
// web/test/nodes/t034_leaderboard.mjs; this leg grades the direction the host is actually in, and
// the consistency of both from the JSON.
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { baseOrExit } from "./base.mjs";
import { localServerEnv } from "./testaccount.mjs";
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
const OUT = evidenceDir("pb429-levels-live", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const EXPECTED = 8;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
let failed = 0;
let BASE = "";
let child = null;

function mark(id, label, ok, detail = "") {
  if (!ok) failed += 1;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  rows.push({ id, label, ok: Boolean(ok), detail: text.slice(0, 900) });
  console.log((ok ? "PASS " : "FAIL ") + id + " " + label + (text ? " — " + text.slice(0, 400) : ""));
  writeFileSync(path.join(OUT, "pb429-levels-live.json"), JSON.stringify({
    base: BASE || null, viewport: VIEWPORT, rows, failed, expected: EXPECTED,
    cannotSee: "a populated level column on the live host (no untested rows there); node arms (b)/(h) grade that direction",
  }, null, 2));
  return Boolean(ok);
}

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

async function getText(pathname) {
  const res = await fetch(BASE + pathname, { cache: "no-store" });
  return { status: res.status, text: await res.text() };
}

async function board() {
  const res = await fetch(BASE + "/api/leaderboard", { cache: "no-store" });
  return res.json().catch(() => null);
}

async function main() {
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb429-lv-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }

  const versionRes = await getText("/api/version");
  let version = {};
  try { version = JSON.parse(versionRes.text); } catch {}
  mark("h1", "a server answers and names its literal",
    versionRes.status === 200 && Boolean(version.commit), JSON.stringify(version));

  const before = await board();
  const bot = (before && before.vsBot) || { rows: [], levels: [] };
  const levels = (bot.levels || []).map(Number).sort((a, b) => a - b);
  const carried = new Set();
  for (const row of bot.rows || []) for (const key of Object.keys(row.levels || {})) carried.add(Number(key));
  const missingCell = levels.filter((level) => !carried.has(level));
  const hiddenCell = [...carried].filter((level) => !levels.includes(level));
  mark("v1", "every advertised column has a cell under it, and every cell has its column",
    levels.length === (bot.levels || []).length && missingCell.length === 0 && hiddenCell.length === 0,
    JSON.stringify({ levels, carried: [...carried].sort(), missingCell, hiddenCell, rows: (bot.rows || []).length }));

  mark("v2", "with no rows the JSON advertises no level at all",
    (bot.rows || []).length !== 0 || levels.length === 0,
    JSON.stringify({ levels, rows: (bot.rows || []).length }));

  const page = await getText("/leaderboard");
  const html = page.text;
  const table = html.match(/<table id="vsbot">[\s\S]*?<\/thead>/);
  const ths = table ? (table[0].replace(/<thead[^>]*>/g, "").match(/<th[ >]/g) || []).length : -1;
  mark("v3", "the header is 3 base cells plus one per advertised level",
    page.status === 200 && ths === 3 + levels.length,
    JSON.stringify({ ths, levels, expectedTh: 3 + levels.length }));

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const tab = await ctx.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(String(err)));

  let text = "";
  let overflow = null;
  try {
    await tab.goto(BASE + "/leaderboard", { waitUntil: "domcontentloaded" });
    await tab.waitForSelector('table[id="vsbot"]', { timeout: 20000 });
    text = await tab.evaluate(() => String(document.body.innerText || ""));
    overflow = await tab.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    await tab.screenshot({ path: path.join(OUT, "pb429-leaderboard-1280x800.png") });
  } catch (err) {
    overflow = { error: String(err && err.message ? err.message : err) };
  }
  const lv = /Lv\s*\d/.test(text);
  const emptySays = (bot.rows || []).length !== 0 || /No wars against the computer yet\./.test(text);
  mark("v4", "the rendered page prints no \"Lv N\" text, and the empty table says so",
    text.length > 0 && !lv && emptySays,
    JSON.stringify({ lv, emptySays, hit: (text.match(/Lv\s*\d[^\n]*/) || [""])[0].slice(0, 80) }));

  const keys = Object.keys(before || {});
  const TOP = ["era", "opponent", "eras", "overall", "byEra", "rows", "total", "you", "youByEra", "rated", "vsBot"];
  const RATED = ["rank", "username", "rating", "rated", "wins", "losses"];
  const badRated = (before && before.rated && before.rated.rows ? before.rated.rows : [])
    .filter((row) => Object.keys(row).sort().join(",") !== RATED.slice().sort().join(","));
  mark("v5", "PB-421's payload keys and the rated-row whitelist did not move",
    keys.length === TOP.length && keys.every((key) => TOP.includes(key)) && badRated.length === 0,
    keys);

  mark("e6", "0 page errors and no horizontal overflow at 1280x800",
    errors.length === 0 && overflow && !overflow.error && overflow.scroll <= overflow.inner + 1,
    JSON.stringify({ errors, overflow }));

  await browser.close();

  const after = await board();
  mark("b1", "the board total did not move across the run",
    before && after && before.total === after.total,
    JSON.stringify({ before: before && before.total, after: after && after.total }));

  child?.kill();

  const verdict = failed === 0 && rows.length === EXPECTED
    ? "PB429_LEVELS_LIVE OK " + rows.length + "/" + EXPECTED
    : "PB429_LEVELS_LIVE FAIL " + (rows.length - failed) + " passed, " + failed + " failed, " + rows.length + "/" + EXPECTED + " rows";
  console.log("\n" + verdict);
  console.log("evidence: " + OUT);
  process.exit(verdict.includes(" OK ") ? 0 : 1);
}

main().catch((err) => {
  child?.kill();
  console.log("FAIL pb429-levels-live: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});
