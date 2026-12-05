// PB-535 live leg: the oil chip's red flash follows the manual's two-clause state, on the served
// build, and eras without oil draw no oil chip at all.
//
//   tests/e2e/live-with-token.sh --url=<base> --expect=<sha> \
//        -- node tests/e2e/pb535-oil-flash-live.mjs --url=<base> --expect=<sha>
//
// Four rooms, each opened in its own signed-in context through the lobby's own Play-a-bot form,
// and each chip read exactly once:
//   9999  Blue: the card's own room, measured rather than assumed. It opens at In 200 == Out 200 with
//         held 10000 (PB-496 raised the seed; the 600-vs-854 deficit room the card remembers is not
//         what the live build opens), so its chip is QUIET - the leg checks the flag still equals
//         the manual's predicate there instead of asserting a flash the board cannot produce;
//   2023  Blue: In 600 < Out 850 with a reserve in hand -> the flash, on a board the era table ships,
//         and its aria sentence names consumption above production (manual p.6 l.117-118);
//   1986  Blue: In 2200 > Out 1754 -> no `oilshort`, no OIL word, and the title still prints the
//         in/out/reserve figures (the readout is unchanged; only the warning is off);
//   1942  Blue: the era spends no reserve (`uses: false`) -> no warning state, and the purse carries
//         no oil figures at all (PB-365).
//
// The leg grades the chip against the seat's own readout, not against a hard-coded figure: every row
// asserts the flag equals the manual's predicate (in < out, held > 0, uses) AND that the DOM mirrors
// the flag. A build that flashes on In <= Out, or that stops blinking, reds row 1 or row 2.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const EXPECT = String(argOf("expect", "")).trim().toLowerCase();
if (!BASE) { console.error("usage: node pb535-oil-flash-live.mjs --url=<base> --expect=<sha>"); process.exit(2); }
if (!EXPECT) { console.error("BAD_BUILD: --expect=<sha> is required; this leg runs one build."); process.exit(2); }
const OUT = path.resolve(argOf("out", path.join(here, "pb535-live-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
const pageErrors = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label
    + (detail ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
}

const version = await fetch(BASE + "/api/version", { cache: "no-store" }).then((r) => r.json()).catch((e) => ({ error: String(e) }));
const served = String(version.commit || "").toLowerCase();
mark(served.startsWith(EXPECT), "the served build is the one this leg expects",
  served ? served.slice(0, 12) + " vs expect " + EXPECT : JSON.stringify(version));
if (!served.startsWith(EXPECT)) {
  console.log("BAD_BUILD: /api/version is " + (served || "unreadable") + ", expected " + EXPECT + "; no room was opened.");
  writeFileSync(path.join(OUT, "pb535-live.json"), JSON.stringify({ base: BASE, expect: EXPECT, version, rows }, null, 2) + "\n");
  process.exit(2);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ args: ["--no-sandbox"] });

// The manual's predicate, spelled once. The server owns the flag; this leg checks it still MEANS the
// sentence the chip says, rather than trusting either side alone.
function predicate(oil) {
  return Boolean(oil && oil.uses !== false && Number(oil.held) > 0
    && Number.isFinite(Number(oil.in)) && Number.isFinite(Number(oil.out)) && Number(oil.in) < Number(oil.out));
}

// The chip must mirror the flag in every room: the class and the word exist exactly when `short` is
// on. This is the arm that holds for a room whose board is quiet as well as for one that bleeds.
function chipMirrors(read) {
  const short = Boolean(read.oil && read.oil.short === true);
  const hasClass = Boolean(read.classes && read.classes.includes("oilshort"));
  const words = read.words || [];
  return hasClass === short && (words.length === (short ? 1 : 0))
    && (short ? /^OIL$/.test(String(words[0])) : true);
}

// One room, one signed-in context, one read of the chip and the seat it is drawn from.
async function readRoom(era) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(era + ": " + String(e && e.message ? e.message : e)));
  page.on("dialog", (d) => d.accept().catch(() => {}));
  const user = "e2e-pb535-" + era + "-" + Date.now().toString(36).slice(-6);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  // PB-422/PB-424: a live base needs the host's test token, or the account is ranked and unmarked.
  // registerLegAccount throws when the token is missing, and reloads the page signed in.
  await page.waitForSelector("#register, #play", { timeout: 30000 });
  await registerLegAccount(page, { username: user, password: "pw-" + Math.random().toString(36).slice(2, 12), base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  await page.waitForSelector('#launch select[name="era"]', { timeout: 30000 });
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((want) => {
    const r = window.__chq.room();
    return r && String(r.era) === String(want) && r.seat && r.seat.oil;
  }, era, { timeout: 45000, polling: 100 });
  await page.waitForSelector("#purseChip", { timeout: 15000 });
  await sleep(600);
  const read = await page.evaluate(() => {
    const el = document.getElementById("purseChip");
    const seat = (window.__chq.room() || {}).seat || {};
    const oil = seat.oil || null;
    return {
      oil: oil ? { in: oil.in, out: oil.out, held: oil.held, uses: oil.uses, short: oil.short } : null,
      classes: el ? [...el.classList] : null,
      words: el ? [...el.querySelectorAll(".oilword")].map((w) => w.textContent) : null,
      title: el ? el.title : null,
      aria: el ? el.getAttribute("aria-label") : null,
    };
  });
  await page.screenshot({ path: path.join(OUT, "pb535-" + era + ".png") }).catch(() => {});
  await context.close();
  return read;
}

async function main() {
  // ---- row 1: the card's room, 9999 — In < Out with the reserve in hand ----------------------
  const concealed = await readRoom("9999");
  mark(Boolean(concealed.oil), "the 9999 room carries an oil readout", JSON.stringify(concealed.oil));
  mark(Boolean(concealed.oil) && concealed.oil.short === predicate(concealed.oil),
    "9999's flag equals the manual's predicate on the board it actually opens",
    JSON.stringify(concealed.oil));
  mark(chipMirrors(concealed), "the 9999 chip mirrors its flag (class + word)",
    JSON.stringify({ classes: concealed.classes, words: concealed.words }));

  // ---- row 2: In < Out with a reserve in hand — the flash on a table board --------------------
  const bleeding = await readRoom("2023");
  mark(Boolean(bleeding.oil), "the 2023 room carries an oil readout", JSON.stringify(bleeding.oil));
  mark(predicate(bleeding.oil), "2023 Blue is in the manual's flash state (in < out, reserve in hand)",
    JSON.stringify(bleeding.oil));
  mark(bleeding.oil && bleeding.oil.short === true, "the server flags that room short", bleeding.oil && bleeding.oil.short);
  mark(Boolean(bleeding.classes && bleeding.classes.includes("oilshort")),
    "the chip carries the oilshort class (red + blink)", JSON.stringify(bleeding.classes));
  mark(Boolean(bleeding.words && bleeding.words.length === 1 && /^OIL$/.test(bleeding.words[0])),
    "the word OIL is on the chip exactly once", JSON.stringify(bleeding.words));
  mark(/consumption is more than production/i.test(String(bleeding.aria || "")),
    "the chip's own sentence names the rule", bleeding.aria);
  mark(chipMirrors(bleeding), "the 2023 chip mirrors its flag (class + word)",
    JSON.stringify({ classes: bleeding.classes, words: bleeding.words }));

  // ---- row 2: In >= Out — quiet, figures unchanged ------------------------------------------
  const quiet = await readRoom("1986");
  mark(Boolean(quiet.oil), "the 1986 room carries an oil readout", JSON.stringify(quiet.oil));
  mark(Boolean(quiet.oil) && Number(quiet.oil.in) >= Number(quiet.oil.out),
    "1986 Blue is not in the flash state (in >= out)", JSON.stringify(quiet.oil));
  mark(quiet.oil && quiet.oil.short === false, "the server does not flag that room short", quiet.oil && quiet.oil.short);
  mark(Boolean(quiet.classes && !quiet.classes.includes("oilshort")),
    "the chip carries no oilshort class", JSON.stringify(quiet.classes));
  mark(Boolean(quiet.words && quiet.words.length === 0), "the word OIL is absent", JSON.stringify(quiet.words));
  mark(/oil in \d+/i.test(String(quiet.title || "")),
    "the chip still prints the in/out/reserve figures when quiet", quiet.title);
  mark(chipMirrors(quiet), "the 1986 chip mirrors its flag (no class, no word)",
    JSON.stringify({ classes: quiet.classes, words: quiet.words }));

  // ---- row 3: an era that spends no reserve — no oil chip at all ----------------------------
  const early = await readRoom("1942");
  mark(Boolean(early.oil) && early.oil.uses === false, "1942 carries no oil use", JSON.stringify(early.oil));
  mark(early.oil && early.oil.short === false, "1942 never enters the warning", early.oil && early.oil.short);
  mark(Boolean(early.classes && !early.classes.includes("oilshort")),
    "1942's chip carries no oilshort class", JSON.stringify(early.classes));
  mark(!/oil in \d+/i.test(String(early.title || "")),
    "1942's chip prints no oil figures (no chip change)", early.title);
  mark(chipMirrors(early), "the 1942 chip mirrors its flag (no class, no word)",
    JSON.stringify({ classes: early.classes, words: early.words }));

  mark(pageErrors.length === 0, "no page errors", JSON.stringify(pageErrors.slice(0, 3)));
  writeFileSync(path.join(OUT, "pb535-live.json"),
    JSON.stringify({ base: BASE, expect: EXPECT, served, rows, pageErrors }, null, 2) + "\n");
  await browser.close();
  const total = rows.length;
  console.log("\nPB535_LIVE " + (failed === 0 ? "OK" : "FAIL") + " — " + (total - failed) + " passed, "
    + failed + " failed, " + total + " checks");
  console.log("evidence: " + OUT);
  process.exit(failed === 0 ? 0 : 1);
}

await main();
