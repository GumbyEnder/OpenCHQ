// PB-428 live leg: the concealed era is called what the lobby calls it, on the served build.
//
//   node tests/e2e/pb428-era-name-live.mjs                    # starts its own server on an empty store
//   tests/e2e/live-with-token.sh --url=<live> --label=pb428-era -- \
//        node tests/e2e/pb428-era-name-live.mjs --url=<live>
//
// Why it exists: 9999 is an era ID, and PB-428 is about the NAME a player reads. The ID must stay in
// the chip's href and in the JSON (the contract), while the chip, the ?era= subtitle and the profile
// print "Concealed (fog of war)" - the same words the lobby's setup select already uses. A node arm
// grades the words against the lobby's own option text; this leg grades the served host.
//
// Rows (EXPECTED is the whole run; a short or long run is a FAIL):
//   h1  a server answers and names its literal (/api/version);
//   e1  the served /leaderboard carries no bare 9999 in its visible text;
//   e2  the concealed chip is present, named "Concealed (fog of war)", and its href keeps ?era=9999;
//   e3  ?era=9999 is a 200 page whose subtitle names the era, and its chip is the on-chip;
//   e4  the JSON keeps the ID (era "9999") and the chips are exactly the JSON's eras;
//   e5  a signed-in player's own page shows no bare 9999 (a fresh account has no favourite era yet -
//       the favourite-era wording is graded by web/test/nodes/t034_leaderboard.mjs arm (g));
//   e6  0 page errors and no horizontal overflow at 1280x800 (screenshot in the evidence dir);
//   b1  registering the marked test account did not move the board.
//
// What this leg cannot see: a profile whose favourite era IS 9999. The live store holds no graded war,
// so no account carries that favourite; arm (g) grades that sentence, and the words it grades are the
// same eraLabel() the served page prints.
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { baseOrExit } from "./base.mjs";
import { isLoopback, localServerEnv, registerLegAccount } from "./testaccount.mjs";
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
const OUT = evidenceDir("pb428-era-name-live", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const EXPECTED = 8;
const NAME = "Concealed (fog of war)";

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
  writeFileSync(path.join(OUT, "pb428-era-name-live.json"), JSON.stringify({
    base: BASE || null, viewport: VIEWPORT, rows, failed, expected: EXPECTED,
    cannotSee: "a profile whose favourite era IS 9999: the live store holds no graded war; arm (g) grades that sentence",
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

async function boardTotal() {
  const res = await fetch(BASE + "/api/leaderboard", { cache: "no-store" });
  const body = await res.json().catch(() => null);
  return body ? body.total : null;
}

async function main() {
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb428-era-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }

  const versionRes = await getText("/api/version");
  let version = {};
  try { version = JSON.parse(versionRes.text); } catch {}
  mark("h1", "a server answers and names its literal",
    versionRes.status === 200 && Boolean(version.commit), JSON.stringify(version));

  const boardBefore = await boardTotal();

  const page = await getText("/leaderboard");
  const html = page.text;
  const errDate = page.status !== 200;
  const bare = />9999</.test(html);
  mark("e1", "the served /leaderboard carries no bare 9999 in its visible text",
    !errDate && !bare, JSON.stringify({ status: page.status, bare9999: bare, bytes: html.length }));

  const chip = html.match(/<a class="era[^"]*" href="\/leaderboard\?era=9999">([^<]*)<\/a>/);
  mark("e2", "the concealed chip is named and its href keeps the ID",
    Boolean(chip) && chip[1].trim() === NAME && html.includes(">Concealed (fog of war)</a>"),
    JSON.stringify({ chip: chip ? chip[1] : null }));

  const eraPage = await getText("/leaderboard?era=9999");
  mark("e3", "?era=9999 is 200 and its subtitle names the era, with its chip on",
    eraPage.status === 200 && eraPage.text.includes('<p class="sub">Wars in ' + NAME + '.</p>') &&
      eraPage.text.includes('href="/leaderboard?era=9999">' + NAME + "</a>"),
    eraPage.status);

  const api = await (await fetch(BASE + "/api/leaderboard", { cache: "no-store" })).json();
  const chipsInPage = [...html.matchAll(/href="\/leaderboard\?era=([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
  mark("e4", "the JSON keeps the ID and the chips are exactly the JSON's eras",
    api && api.era !== undefined && (api.eras || []).includes("9999") &&
      chipsInPage.length === (api.eras || []).length && (api.eras || []).every((era) => chipsInPage.includes(String(era))),
    JSON.stringify({ jsonEras: api && api.eras, chipsInPage }));

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const tab = await ctx.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(String(err)));

  const run = Date.now().toString(36).slice(-6);
  const name = "Ce" + run;
  let reg = null;
  try {
    await tab.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    reg = await registerLegAccount(tab, { username: name, password: "pw-pb428-" + run, base: BASE });
    if (!isLoopback(BASE)) {
      await tab.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    }
    await tab.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  } catch (err) {
    reg = { error: String(err && err.message ? err.message : err) };
  }

  let profileText = "";
  try {
    await tab.goto(BASE + "/player/" + encodeURIComponent(name), { waitUntil: "domcontentloaded" });
    await tab.waitForSelector("#rating", { timeout: 20000 });
    profileText = await tab.evaluate(() => String(document.body.innerText || ""));
    await tab.screenshot({ path: path.join(OUT, "pb428-player-1280x800.png") });
  } catch (err) {
    profileText = "";
  }
  mark("e5", "a signed-in player's own page shows no bare 9999",
    profileText.length > 0 && !/\b9999\b/.test(profileText),
    JSON.stringify({ chars: profileText.length, hit: (profileText.match(/[^\n]*9999[^\n]*/) || [""])[0].slice(0, 120) }));

  let boardText = "";
  let overflow = null;
  try {
    await tab.goto(BASE + "/leaderboard", { waitUntil: "domcontentloaded" });
    await tab.waitForSelector("table#rated, p.empty", { timeout: 20000 });
    boardText = await tab.evaluate(() => String(document.body.innerText || ""));
    overflow = await tab.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    await tab.screenshot({ path: path.join(OUT, "pb428-leaderboard-1280x800.png") });
  } catch (err) {
    overflow = { error: String(err && err.message ? err.message : err) };
  }
  mark("e6", "0 page errors, no horizontal overflow, and the rendered board names the era",
    errors.length === 0 && overflow && !overflow.error && overflow.scroll <= overflow.inner + 1 &&
      boardText.includes(NAME) && !/\b9999\b/.test(boardText),
    JSON.stringify({ errors, overflow, hit: (boardText.match(/[^\n]*9999[^\n]*/) || [""])[0].slice(0, 120) }));

  await browser.close();

  const boardAfter = await boardTotal();
  mark("b1", "registering the marked test account did not move the board",
    boardBefore === boardAfter && (reg && (reg.test === true || reg.local === true)),
    JSON.stringify({ before: boardBefore, after: boardAfter, reg: reg && { test: reg.test, local: reg.local, error: reg.error } }));

  child?.kill();

  const verdict = failed === 0 && rows.length === EXPECTED
    ? "PB428_ERA_NAME_LIVE OK " + rows.length + "/" + EXPECTED
    : "PB428_ERA_NAME_LIVE FAIL " + (rows.length - failed) + " passed, " + failed + " failed, " + rows.length + "/" + EXPECTED + " rows";
  console.log("\n" + verdict);
  console.log("evidence: " + OUT);
  process.exit(verdict.includes(" OK ") ? 0 : 1);
}

main().catch((err) => {
  child?.kill();
  console.log("FAIL pb428-era-name-live: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});
