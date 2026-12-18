// PB-850 live leg: the Economy dialogue's Opponent view carries the opponent's oil budget in an
// oil-using era, and omits it in a free era - on the served page, at 1280x800 AND 1024x768.
//
//   node tests/e2e/pb850-opponent-oil.mjs                 # starts its own server
//   node tests/e2e/pb850-opponent-oil.mjs --url=<base>    # use a running server
//   [--out=dir]
//
// Manual p.11 l.280-281 / p.17 l.482 / p.27 l.844-845: the Alternate Function toggles between your
// oil situation and the opponent's, "a similar readout for your enemy's oil" - in games that use
// oil. The opponent's balance stays ??? (p.17 l.498 / p.27 l.838, PB-152/PB-367).
//
// What is measured, on a real page, in ONE page task per read (the pb372 pattern: the toggle click
// and the census come from the same instant, so the running clock cannot slip between the paint
// and the count):
//   1. an oil era (1986): the Opponent view prints "Opponent oil" in the player's own budget format,
//      and the figures inside it are the wire's own foeOil figures, read from the same room frame.
//   2. a free era (1942): the row is absent entirely - while the wire still carries the flagged
//      readout (pb366's boundary: the panel omits, the wire informs) - and the balance is ???.
//   3. 0 page errors at both viewports, and the viewport really is the one claimed.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OIL_ERA = "1986";
const FREE_ERA = "1942";
const OUT = evidenceDir("pb850-opponent-oil", argOf("out"));
mkdirSync(OUT, { recursive: true });
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const pageErrors = [];
const check = (ok, label, detail = "") => {
  results.push({ ok: Boolean(ok), label, detail: String(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + detail : ""));
  return Boolean(ok);
};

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

function startServer(port, dataDir) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 15000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

let server = null;
let BASE = GIVEN;

// One signed-in page at one viewport, one era opened, Economy -> Opponent read in a single task.
async function readOpponentView(browser, base, era, viewport, tag) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(tag + ": " + String(e && e.message ? e.message : e)));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "pb850" + era + viewport.width + Date.now().toString(36).slice(-6);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 10));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  }
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((w) => window.__chq.room() && String(window.__chq.room().era) === w, era, { timeout: 25000, polling: 100 });

  // 1986 opens in the cold war; the oil budget is read the way a player reads it in a war room,
  // so end the peace first (the pb372 dance).
  const peace = await page.evaluate(() => (window.__chq.room() || {}).peace || null);
  if (peace && peace.active) {
    await page.click('.navbtn[data-dialog="war"]');
    await page.waitForFunction(() => {
      const btn = [...document.querySelectorAll("#dialogBody button")].find((b) => /hostilit/i.test(b.textContent || ""));
      if (!btn) return false;
      btn.click();
      return true;
    }, null, { timeout: 15000 }).catch(() => {});
    await page.click("#dialogClose").catch(() => {});
    await sleep(800);
  }

  // The paint and the wire are read in ONE task: the toggle click re-renders from the current
  // frame, and room().seat.foeOil is the same frame's wire row - no clock can slip between.
  const reading = await page.evaluate(() => {
    const room = window.__chq.room() || {};
    const you = room.you || "blue";
    const foe = you === "blue" ? "red" : "blue";
    const wire = (room.seat && room.seat.foeOil) || null;
    document.querySelector('#nav button[data-dialog="economy"]').click();
    const toggle = document.querySelector('button[data-economy-view="opponent"]');
    if (toggle) toggle.click();
    const rows = {};
    for (const dt of document.querySelectorAll("#dialogBody dt")) {
      const dd = dt.nextElementSibling;
      rows[dt.textContent] = dd ? dd.textContent : "";
    }
    return {
      rows,
      wire,
      togglePresent: Boolean(toggle),
      round: Number(room.round),
      viewport: { w: window.innerWidth, h: window.innerHeight },
    };
  });
  await page.screenshot({ path: path.join(OUT, "pb850-" + era + "-" + tag + ".png") });
  await context.close();
  return reading;
}

try {
  if (!BASE) {
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb850-"));
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    check(true, "a local server answers", BASE);
  } else {
    const v = await fetch(BASE + "/api/version", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    check(Boolean(v), "the given host answers /api/version", JSON.stringify(v));
  }

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });

  try {
    for (const viewport of VIEWPORTS) {
      const tag = viewport.width + "x" + viewport.height;

      // ---- the oil era: the row prints, in the player's own format, with the wire's figures ----
      const oil = await readOpponentView(browser, BASE, OIL_ERA, viewport, tag + "-oil");
      check(oil.togglePresent, tag + ": the Economy dialogue offers the opponent view");
      check(oil.viewport.w === viewport.width && oil.viewport.h === viewport.height,
        tag + ": the leg ran at " + tag, JSON.stringify(oil.viewport));
      const rowText = oil.rows["Opponent oil"];
      check(typeof rowText === "string" && rowText.length > 0,
        tag + ": an oil era prints the Opponent oil row", String(rowText));
      check(/^\d+( of \d+)? held · In \d+ \/ Out \d+ a round( · short)?( · dry)?$/.test(String(rowText || "")),
        tag + ": the row reads as the oil budget, the player's own format", String(rowText));
      const wire = oil.wire;
      check(wire && typeof wire === "object" && wire.side !== "blue" && wire.uses === true,
        tag + ": the wire carries the foe's oil readout", JSON.stringify(wire && { side: wire.side, uses: wire.uses, in: wire.in, out: wire.out, held: wire.held }));
      if (wire) {
        check(String(rowText || "").includes("In " + wire.in) && String(rowText || "").includes("/ Out " + wire.out),
          tag + ": the row's flow is the wire's own flow", String(rowText) + " vs In " + wire.in + " / Out " + wire.out);
        if (wire.held !== null && wire.held !== undefined) {
          check(String(rowText || "").startsWith(String(wire.held)),
            tag + ": the row's reserve is the wire's reserve", String(rowText));
        }
      }
      check(oil.rows["Opponent balance"] === "???",
        tag + ": the foe's balance is still ??? (no cash figure)", String(oil.rows["Opponent balance"]));
      check(!("Opponent pool" in oil.rows) && !("Opponent cash" in oil.rows),
        tag + ": no opponent pool or cash row exists", Object.keys(oil.rows).join(","));

      // ---- the free era: the row is absent while the wire still carries the flagged readout ----
      const free = await readOpponentView(browser, BASE, FREE_ERA, viewport, tag + "-free");
      check(free.togglePresent, tag + ": the free era still offers the opponent view");
      check(!("Opponent oil" in free.rows),
        tag + ": a free era omits the Opponent oil row", Object.keys(free.rows).join(","));
      check(free.wire && free.wire.uses === false,
        tag + ": the wire still carries the flagged readout (pb366's boundary)", JSON.stringify(free.wire && { uses: free.wire.uses }));
      check(free.rows["Opponent balance"] === "???",
        tag + ": the free era's balance is still ???", String(free.rows["Opponent balance"]));
    }
    check(pageErrors.length === 0, "0 page errors", pageErrors.join(" | "));
  } finally {
    await browser.close().catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb850-opponent-oil", base: BASE, oilEra: OIL_ERA, freeEra: FREE_ERA,
    viewports: VIEWPORTS, pageErrors, checks: results,
    passed: results.length - failed.length, failed: failed.length, startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB850 summary (" + BASE + ")");
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  if (server) server.kill("SIGKILL");
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb850 leg threw: " + (err && err.stack ? err.stack : err));
  if (server) server.kill("SIGKILL");
  process.exit(1);
}