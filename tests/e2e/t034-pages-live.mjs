// T-034 steps 5-6 live leg: the public leaderboards and the player profile, on the served build.
//
//   node tests/e2e/t034-pages-live.mjs                    # starts its own server on an empty store
//   tests/e2e/live-with-token.sh --url=<live> --label=t034-pages -- \
//        node tests/e2e/t034-pages-live.mjs --url=<live>
//
// Why it exists: steps 5-6 are the first T-034 work a PLAYER sees without a session (PM 11560). The
// node leg proves the reads over a seeded store; this one proves the served document: that the routes
// exist on the host that is actually deployed, that the page and the JSON cannot disagree (the rated
// tbody's row count is the JSON's row count, the empty-state sentence appears exactly when the table
// is empty), that the era filter is a whitelist and an unknown era is ignored rather than a 500, that
// /player answers 200 for an account and 404 for a name, and that neither the HTML nor the JSON can
// carry a column the card forbids. It also registers ONE marked test account and asserts that account
// is on NEITHER table - the live board must not move because a leg ran.
//
// Rows:
//   h1  a server answers and names its literal (/api/version);
//   h2  /leaderboard is a 200 document, not the canvas app;
//   h3  the page's own stylesheet is served (/app.css);
//   p1  the era nav is the store's eras, with All eras first;
//   p2  the all-eras page says so and both tables' headers are present;
//   p3  the rated tbody's <tr> count equals the JSON rated rows;
//   p4  "No ranked matches yet." appears exactly when the rated table is empty;
//   p5  ?era=<era> 200: the subtitle names the era and that chip is the on-chip;
//   p6  an unknown ?era= is ignored (200, All eras), never a 500;
//   p7  /api/leaderboard?era= echoes the era and carries rated + vsBot;
//   p8  PB-421's six keys survive, and the payload has no key outside the allowlist;
//   j1  a rated row is exactly rank/username/rating/rated/wins/losses;
//   j2  a vs-bot row is exactly username/levels/wins/losses, a level cell exactly wins/losses/fastest;
//   j3  no private column name in the JSON (username_key/user_id/created_at/is_test/pass_hash);
//   j4  no private column name in the HTML;
//   r1  /player/<the leg's account> 200: rating 1200, rated 0, totals em dash, no films;
//   r2  /player/ names are case-insensitive;
//   r3  /player/<absent> 404 with its own sentence, as a document;
//   b1  the leg's test account is on neither the rated nor the vs-bot table;
//   b2  the board total did not move across the whole run, and a rendered /leaderboard at 1280x800
//       has no page error and no horizontal overflow (screenshot in the evidence dir).
//
// Count: EXPECTED is the whole run; a short or a long run is a FAIL, so a row that silently stops
// running cannot look like a clean leg.
//
// What this leg cannot see: a POPULATED rated table or profile on a build whose store holds no graded
// war. The row-count and empty-state consistency checks are exact in both cases, but the populated
// path is proven on a seeded store by web/test/nodes/t034_leaderboard.mjs. It also cannot see the
// pixels of a font it does not have; it measures overflow and errors, not typography.
import { mkdtempSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { baseOrExit } from "./base.mjs";
import { LOCAL_TEST_TOKEN, isLoopback, liveTestToken, localServerEnv } from "./testaccount.mjs";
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
const OUT = evidenceDir("t034-pages-live", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const EXPECTED = 20;

const TOP_KEYS = ["era", "opponent", "eras", "overall", "byEra", "rows", "total", "you", "youByEra", "rated", "vsBot"];
const RATED_KEYS = ["rank", "username", "rating", "rated", "wins", "losses"];
const BOT_KEYS = ["username", "levels", "wins", "losses"];
const BOT_LEVEL_KEYS = ["wins", "losses", "fastest"];
const PRIVATE = ["username_key", "user_id", "created_at", "is_test", "pass_hash"];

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
  writeFileSync(path.join(OUT, "t034-pages-live.json"), JSON.stringify({
    base: BASE || null, viewport: VIEWPORT, rows, failed, expected: EXPECTED,
    cannotSee: "a populated rated table/profile on a store with no graded war: the node leg proves that over a seeded store",
  }, null, 2));
  return Boolean(ok);
}

const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

async function get(pathname, init = {}) {
  const res = await fetch(BASE + pathname, { cache: "no-store", ...init });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

async function json(pathname) {
  const res = await get(pathname);
  let body = null;
  try { body = JSON.parse(res.text); } catch {}
  return { status: res.status, body, text: res.text };
}

function tbodyRows(html, id) {
  const table = html.match(new RegExp('<table id="' + id + '">[\\s\\S]*?</table>'));
  if (!table) return -1;
  const body = table[0].match(/<tbody>([\s\S]*?)<\/tbody>/);
  if (!body) return -2;
  return (body[1].match(/<tr/g) || []).length;
}

function thCount(html, id) {
  const head = html.match(new RegExp('<table id="' + id + '">[\\s\\S]*?<thead>([\\s\\S]*?)</thead>'));
  return head ? (head[1].match(/<th/g) || []).length : -1;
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

async function main() {
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-t034-pages-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }

  // The token rule is PB-422's: a live base with no token registers nothing, loudly, before a page is
  // read. A loopback base is the leg's own throwaway store and uses the fixture token.
  const token = isLoopback(BASE) ? LOCAL_TEST_TOKEN : liveTestToken();
  if (!token) {
    console.log("FAIL h0 t034-pages-live against " + BASE + " has no OPENCHQ_TEST_TOKEN; refusing to " +
      "register an unmarked account (run it through tests/e2e/live-with-token.sh)");
    process.exit(3);
  }

  // ---- host -------------------------------------------------------------------------------
  const versionRes = await get("/api/version");
  const version = JSON.parse(versionRes.text || "{}");
  mark("h1", "a server answers and names its literal", versionRes.status === 200 && Boolean(version.commit),
    JSON.stringify(version));

  const boardBefore = await json("/api/leaderboard");

  const pageRes = await get("/leaderboard");
  const html = pageRes.text;
  mark("h2", "/leaderboard is a 200 document, not the canvas app",
    pageRes.status === 200 && /^text\/html/.test(pageRes.headers.get("content-type") || "") &&
      html.includes("<h1>Leaderboards</h1>") && !html.includes('id="board"'),
    pageRes.status + " " + (pageRes.headers.get("content-type") || "") + " " + html.length + " B");

  const css = await get("/app.css");
  mark("h3", "the page's own stylesheet is served", css.status === 200 && css.text.length > 1000,
    css.status + " " + css.text.length + " B");

  // ---- the page and the JSON agree --------------------------------------------------------
  const eras = (boardBefore.body && boardBefore.body.eras) || [];
  const nav = html.match(/<nav aria-label="Era filter">([\s\S]*?)<\/nav>/);
  const chipHrefs = nav ? [...nav[1].matchAll(/href="([^"]+)"/g)].map((m) => m[1]) : [];
  mark("p1", "the era nav is the store's eras, All eras first",
    chipHrefs[0] === "/leaderboard" && eras.every((era) => chipHrefs.includes("/leaderboard?era=" + era)) &&
      chipHrefs.length === eras.length + 1,
    chipHrefs);

  mark("p2", "the all-eras page says so and both table headers are present",
    html.includes('<p class="sub">All eras.</p>') && thCount(html, "rated") === 6 &&
      thCount(html, "vsbot") === 3 + (boardBefore.body?.vsBot?.levels || []).length,
    "rated th " + thCount(html, "rated") + ", vsbot th " + thCount(html, "vsbot"));

  const ratedRows = boardBefore.body?.rated?.rows || [];
  mark("p3", "the rated tbody's row count equals the JSON rated rows",
    tbodyRows(html, "rated") === ratedRows.length,
    "html " + tbodyRows(html, "rated") + " vs json " + ratedRows.length);

  const emptySentence = html.includes("No ranked matches yet.");
  mark("p4", "\"No ranked matches yet.\" appears exactly when the rated table is empty",
    emptySentence === (ratedRows.length === 0),
    "empty=" + emptySentence + " rows=" + ratedRows.length);

  const era = eras[0];
  const eraRes = await get("/leaderboard?era=" + encodeURIComponent(era));
  mark("p5", "?era= is a 200 page whose subtitle and on-chip name the era",
    eraRes.status === 200 && eraRes.text.includes('<p class="sub">Wars in ' + era + '.</p>') &&
      eraRes.text.includes('<a class="era on" href="/leaderboard?era=' + encodeURIComponent(era) + '">'),
    era + " " + eraRes.status);

  const bogus = await get("/leaderboard?era=1999");
  mark("p6", "an unknown ?era= is ignored, never a 500",
    bogus.status === 200 && bogus.text.includes('<p class="sub">All eras.</p>') &&
      bogus.text.includes('<a class="era on" href="/leaderboard">All eras</a>'),
    bogus.status);

  const eraJson = await json("/api/leaderboard?era=" + encodeURIComponent(era));
  mark("p7", "/api/leaderboard?era= echoes the era and carries rated + vsBot",
    eraJson.status === 200 && eraJson.body?.era === era && eraJson.body?.rated?.era === era &&
      Array.isArray(eraJson.body?.vsBot?.rows),
    JSON.stringify({ era: eraJson.body?.era, ratedEra: eraJson.body?.rated?.era }));

  const wire = boardBefore.text;
  const keys = Object.keys(boardBefore.body || {});
  mark("p8", "PB-421's keys survive and the payload has no key outside the allowlist",
    ["rows", "overall", "byEra", "you", "youByEra"].every((key) => keys.includes(key)) &&
      keys.every((key) => TOP_KEYS.includes(key)) && keys.length === TOP_KEYS.length,
    keys);

  const ratedKeyBad = (boardBefore.body?.rated?.rows || []).filter((row) => !same(Object.keys(row).sort(), RATED_KEYS.slice().sort()));
  mark("j1", "a rated row is exactly " + RATED_KEYS.join("/"), ratedKeyBad.length === 0,
    ratedKeyBad.length ? ratedKeyBad[0] : (boardBefore.body?.rated?.rows?.length || 0) + " rows");

  const botRows = boardBefore.body?.vsBot?.rows || [];
  const botBad = botRows.filter((row) =>
    !same(Object.keys(row).sort(), BOT_KEYS.slice().sort()) ||
    Object.values(row.levels || {}).some((cell) => !same(Object.keys(cell).sort(), BOT_LEVEL_KEYS.slice().sort())));
  mark("j2", "a vs-bot row is exactly " + BOT_KEYS.join("/") + ", a level cell exactly " + BOT_LEVEL_KEYS.join("/"),
    botBad.length === 0, botBad.length ? botBad[0] : botRows.length + " rows");

  const leakedJson = PRIVATE.filter((name) => wire.toLowerCase().includes(name));
  mark("j3", "no private column name in the JSON", leakedJson.length === 0,
    leakedJson.length ? leakedJson : "scanned " + wire.length + " B");

  const leakedHtml = PRIVATE.filter((name) => html.toLowerCase().includes(name));
  mark("j4", "no private column name in the HTML", leakedHtml.length === 0,
    leakedHtml.length ? leakedHtml : "scanned " + html.length + " B");

  // ---- the profile ------------------------------------------------------------------------
  const run = Date.now().toString(36).slice(-6);
  const name = "Pg" + run;
  const reg = await fetch(BASE + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json", "x-openchq-test-account": token },
    body: JSON.stringify({ username: name, password: "pw-t034-pg-" + run }),
  });
  const regBody = await reg.json().catch(() => null);
  if (reg.status !== 200 || !regBody || regBody.test !== true) {
    console.log("FAIL registration: " + reg.status + " " + JSON.stringify(regBody));
    process.exit(1);
  }
  const profile = await get("/player/" + encodeURIComponent(name));
  mark("r1", "/player/<the leg's account> 200: 1200, rated 0, totals an em dash, no films",
    profile.status === 200 && profile.text.includes('<b id="rating">1200</b>') &&
      profile.text.includes('<b id="rated">0</b>') && profile.text.includes('<b id="cities">—</b>') &&
      profile.text.includes("No War Films yet."),
    profile.status);

  const upper = await get("/player/" + encodeURIComponent(name.toUpperCase()));
  mark("r2", "/player/ names are case-insensitive", upper.status === 200 && upper.text.includes(name),
    upper.status);

  const absent = await get("/player/t034NoSuchPlayer" + run);
  mark("r3", "/player/<absent> is a 404 document with its own sentence",
    absent.status === 404 && absent.text.includes('<h1>No such player</h1>') &&
      absent.text.includes('id="no-player"'),
    absent.status);

  // ---- the live board must not move --------------------------------------------------------
  const boardAfterReg = await json("/api/leaderboard");
  const onRated = (boardAfterReg.body?.rated?.rows || []).some((row) => String(row.username).toLowerCase() === name.toLowerCase());
  const onBot = (boardAfterReg.body?.vsBot?.rows || []).some((row) => String(row.username).toLowerCase() === name.toLowerCase());
  mark("b1", "the leg's test account is on neither table", !onRated && !onBot,
    JSON.stringify({ onRated, onBot, total: boardAfterReg.body?.total }));

  // ---- the rendered page -------------------------------------------------------------------
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  let overflow = null;
  try {
    await page.goto(BASE + "/leaderboard", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("table#rated", { timeout: 20000 });
    await page.screenshot({ path: path.join(OUT, "leaderboard-1280x800.png") });
    overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
      rated: document.querySelectorAll("#rated tbody tr").length,
      vsbot: document.querySelectorAll("#vsbot tbody tr").length,
    }));
  } finally {
    await browser.close();
    child?.kill();
  }
  mark("b2", "the board total did not move and the rendered page has no error or overflow",
    boardBefore.body?.total === boardAfterReg.body?.total && errors.length === 0 &&
      overflow && overflow.scroll <= overflow.inner + 1 && overflow.rated === ratedRows.length,
    JSON.stringify({ totalBefore: boardBefore.body?.total, totalAfter: boardAfterReg.body?.total, errors, overflow }));

  const verdict = failed === 0 && rows.length === EXPECTED
    ? "T034_PAGES_LIVE OK " + rows.length + "/" + EXPECTED
    : "T034_PAGES_LIVE FAIL " + (rows.length - failed) + " passed, " + failed + " failed, " + rows.length + "/" + EXPECTED + " rows";
  console.log("\n" + verdict);
  console.log("evidence: " + OUT);
  process.exit(verdict.includes(" OK ") ? 0 : 1);
}

main().catch((err) => {
  child?.kill();
  console.log("FAIL t034-pages-live: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});
