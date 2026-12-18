// PB-851 live leg: the 1986 opening oil budget, reached through the Setup chooser (PM 17390 AC).
//
//   node tests/e2e/pb851-oil-budget.mjs                 # starts its own server
//   node tests/e2e/pb851-oil-budget.mjs --url=<base>    # use a running server
//   [--out=dir]
//
// The card: click Standard setup, assert seat.oil.uses === true and the opening in/out/held/cap
// match server/config, 0 page errors. Manual p.37 (PB-304): a 1986 war asks standard vs saved
// layout, and the question is only asked when the account has a saved layout - so this leg first
// stages one (a real sandbox transfer, so the saved row differs from the standard opening), then
// clicks Standard setup and grades the war the chooser opened.
//
// The opening figures are the shipped ones, read two ways so neither can drift alone:
//   - the wire's own figures (room.seat.oil, view.mjs -> resources.oilReadout);
//   - config/game.json's resources.fuel spec (reserve / reserveCap / inPerWell), read by this leg
//     from the same file the server boots on.
// held 3000 = reserve; cap 10000 = reserveCap; in 2200 = 11 wells x inPerWell 200 (the bundled
// 1986 board, pb162's opening census); out 1870 = PB-659's measured round-0 frame (pb535 arm (d):
// 31 x 50 + 200 + 6 x 20). The bot war opens with the clock HELD, so the first frame IS the
// opening frame - round 0 is asserted, not assumed.
//
// The chooser click is load-bearing, not decorative: the staged layout moved a unit, so a war that
// opened on the SAVED row would carry that piece at its destination. The standard-opening war must
// carry it back at its original cell.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
const OUT = evidenceDir("pb851-oil-budget", argOf("out"));
mkdirSync(OUT, { recursive: true });
const VIEWPORT = { width: 1280, height: 800 };
const ERA = "1986";
const LAYOUT_NAME = "PB-851 Budget";
// The shipped opening, as server/config defines it for the bundled 1986 board.
const OPENING = { held: 3000, cap: 10000, in: 2200, out: 1870, wells: 11 };
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [0, 2], [-2, 0], [0, -2]];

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

// The server's own tunables file, read the way the server boots on it: the leg grades the wire
// against the SAME numbers, so a wire figure that stops agreeing with config goes red here.
const cfg = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
const spec = (cfg.resources && cfg.resources.fuel) || {};

let server = null;
let BASE = GIVEN;

try {
  if (!BASE) {
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb851-"));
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
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));
    const dialogs = [];
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.accept();
    });
    const room = () => page.evaluate(() => window.__chq.room());
    const toast = () => page.evaluate(() => document.querySelector("#flash")?.textContent || "");
    const texts = (selector) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => String(el.textContent || "").trim()), selector);
    const waitToast = async (pattern, deadline = 12000) => {
      const start = Date.now();
      while (Date.now() - start < deadline) {
        const line = await toast();
        if (pattern.test(String(line))) return String(line);
        await sleep(80);
      }
      return null;
    };
    async function waitRoomMode(mode, deadline = 25000) {
      const start = Date.now();
      while (Date.now() - start < deadline) {
        const cur = await room();
        if (cur && cur.mode === mode) return cur;
        await sleep(100);
      }
      return null;
    }
    async function clickCell(x, y) {
      const point = await page.evaluate(([cx, cy]) => window.__chq.cellToScreen(cx, cy), [x, y]);
      await page.mouse.click(point.x, point.y);
      return point;
    }

    // ---- sign in --------------------------------------------------------------------------
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
    if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
      const name = "pb851" + Date.now().toString(36).slice(-8);
      await page.fill("#register input[name=username]", name);
      await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 10));
      await page.click("#register button[type=submit]");
      await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
    }

    // ---- stage a saved layout that differs from the standard opening -------------------------
    // The sandbox is the ordinary 1986 opening roster with a held clock; one friendly transfer
    // (the pb304 dance) makes the saved row something the standard opening does NOT carry.
    await page.selectOption('#launch select[name="era"]', ERA);
    await page.click("#layoutBtn");
    const sandbox = await waitRoomMode("layout");
    check(Boolean(sandbox), "Lay Out Armies opens the 1986 sandbox", sandbox ? "clock " + sandbox.clock : "no room");
    if (!sandbox) throw new Error("pb851: the sandbox never opened");
    const blueLand = (sandbox.pieces || []).find((p) => p.side === sandbox.you && p.domain === "land");
    let staged = null;
    if (blueLand) {
      await clickCell(blueLand.x, blueLand.y);
      await sleep(250);
      for (const [dx, dy] of DIRS) {
        const to = { x: blueLand.x + dx, y: blueLand.y + dy };
        await page.evaluate(() => { const el = document.querySelector("#flash"); if (el) el.textContent = ""; });
        await clickCell(to.x, to.y);
        await waitToast(/./, 2500);
        const now = await room();
        const piece = now && (now.pieces || []).find((p) => p.id === blueLand.id);
        if (piece && Number(piece.x) === Number(to.x) && Number(piece.y) === Number(to.y)) {
          staged = { id: blueLand.id, kind: blueLand.kind, from: { x: blueLand.x, y: blueLand.y }, to };
          break;
        }
        await clickCell(blueLand.x, blueLand.y);
        await sleep(150);
      }
    }
    check(Boolean(staged), "a staged transfer moves a unit inside friendly territory",
      staged ? JSON.stringify(staged) : "no friendly neighbour accepted a transfer");

    // ---- Save Setup, so the chooser will be asked -------------------------------------------
    await page.click("#layoutSaveBtn");
    await page.waitForSelector("#layoutSavePanel:not(.hidden)", { timeout: 8000 });
    await page.fill("#layoutName", LAYOUT_NAME);
    await page.click("#layoutGo");
    const savedLine = await waitToast(new RegExp('Saved layout "' + LAYOUT_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '" with \\d+ units?'));
    check(Boolean(savedLine), "Save Setup writes the staged layout", String(savedLine));

    // ---- Quit, launch 1986, and the chooser asks --------------------------------------------
    await page.click("#quitBtn");
    await page.waitForFunction(() => window.__chq.room() === null, null, { timeout: 12000 });
    await page.selectOption('#launch select[name="era"]', ERA);
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click('#launch button[type=submit]');
    const asked = await page.waitForSelector("#setupPanel:not(.hidden)", { timeout: 12000 }).then(() => true).catch(() => false);
    check(asked, "a 1986 war with a saved layout asks standard vs saved (manual p.37)", String(asked));
    if (!asked) throw new Error("pb851: the setup question never opened");
    const chooserRows = await texts("#setupList .slottitle");
    check(chooserRows.some((line) => line.toLowerCase() === LAYOUT_NAME.toLowerCase()),
      "the question carries the account's saved row", JSON.stringify(chooserRows));
    const standardVisible = await page.evaluate(() => {
      const el = document.getElementById("setupStandard");
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    check(standardVisible, "Standard setup is on the question");
    await page.screenshot({ path: path.join(OUT, "pb851-chooser.png") });

    // ---- click Standard setup: the war must open on the STANDARD opening ---------------------
    await page.click("#setupStandard");
    const war = await waitRoomMode("bot");
    check(Boolean(war), "Standard setup opens the 1986 war", war ? "mode " + war.mode + " era " + war.era : "no room");
    check(Boolean(war) && String(war.era) === ERA, "the war is the 1986 era", war ? String(war.era) : "-");
    const panelHidden = await page.evaluate(() => document.getElementById("setupPanel").classList.contains("hidden"));
    check(panelHidden, "the chooser closes on the click");
    if (staged && war) {
      const piece = (war.pieces || []).find((p) => p.id === staged.id);
      check(Boolean(piece) && Number(piece.x) === staged.from.x && Number(piece.y) === staged.from.y,
        "the standard opening carries the staged piece at its ORIGINAL cell (not the saved row's)",
        JSON.stringify({ staged: staged.to, war: piece ? { x: piece.x, y: piece.y } : null }));
    }

    // ---- the opening oil budget: the wire's figures, against server/config ---------------------
    // One read, one instant: the clock is held, so the frame cannot age between the checks.
    const frame = await page.evaluate(() => {
      const r = window.__chq.room() || {};
      return {
        round: Number(r.round),
        clock: r.clock,
        oil: (r.seat && r.seat.oil) || null,
        viewport: { w: window.innerWidth, h: window.innerHeight },
      };
    });
    const oil = frame.oil;
    check(Boolean(oil) && typeof oil === "object", "the wire carries the seat's oil readout",
      oil ? JSON.stringify({ uses: oil.uses, held: oil.held, cap: oil.cap, in: oil.in, out: oil.out }) : "no seat.oil");
    check(frame.round === 0, "the frame is the opening frame (round 0, clock held)",
      "round " + frame.round + " clock " + frame.clock);
    check(frame.viewport.w === VIEWPORT.width && frame.viewport.h === VIEWPORT.height,
      "the leg ran at " + VIEWPORT.width + "x" + VIEWPORT.height, JSON.stringify(frame.viewport));
    if (oil) {
      check(oil.uses === true, "seat.oil.uses === true (1986 spends the reserve)", String(oil.uses));
      check(oil.held === OPENING.held, "held is the opening reserve " + OPENING.held, String(oil.held));
      check(oil.held === Number(spec.reserve), "held agrees with config/game.json resources.fuel.reserve",
        String(oil.held) + " vs " + String(spec.reserve));
      check(oil.cap === OPENING.cap, "cap is the opening reserve cap " + OPENING.cap, String(oil.cap));
      check(oil.cap === Number(spec.reserveCap), "cap agrees with config/game.json resources.fuel.reserveCap",
        String(oil.cap) + " vs " + String(spec.reserveCap));
      check(oil.in === OPENING.in, "in is the opening production " + OPENING.in, String(oil.in));
      check(oil.in === Number(oil.wells) * Number(spec.inPerWell), "in is wells x config inPerWell",
        String(oil.in) + " vs " + oil.wells + " x " + String(spec.inPerWell));
      check(Number(oil.wells) === OPENING.wells, "the bundled 1986 board carries " + OPENING.wells + " blue oil fields", String(oil.wells));
      check(oil.out === OPENING.out, "out is the shipped round-0 frame " + OPENING.out + " (pb535 arm d)", String(oil.out));
    }
    check(pageErrors.length === 0, "0 page errors", pageErrors.join(" | "));
    await page.screenshot({ path: path.join(OUT, "pb851-war.png") });
    await context.close();
  } finally {
    await browser.close().catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb851-oil-budget", base: BASE, viewport: VIEWPORT, opening: OPENING,
    config: { reserve: spec.reserve, reserveCap: spec.reserveCap, inPerWell: spec.inPerWell },
    pageErrors, checks: results,
    passed: results.length - failed.length, failed: failed.length, startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB851 summary (" + BASE + ")");
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  if (server) server.kill("SIGKILL");
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb851 leg threw: " + (err && err.stack ? err.stack : err));
  if (server) server.kill("SIGKILL");
  process.exit(1);
}