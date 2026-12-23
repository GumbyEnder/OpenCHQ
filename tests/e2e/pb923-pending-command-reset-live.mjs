// PB-923 live leg: the command doors must not survive the match.
//
// PB-919's third open disclosure, verified by this card: the room handler's match-transition branch
// took the log, the bar, the economy view, the build cursor (PB-919) and the selection (PB-170),
// but not the three command doors - `pendingTool` (the aid/nuke picker, PB-226), `pendingMission`
// (the strike/transfer/bomb/drop door, PB-193) and `pendingLoad` (the armed loader pick, PB-296a).
// A quit or a room-switch that lands mid-arm carries the old match's command into the new map, and
// the new match's FIRST board click spends it: the click path takes an armed tool before anything
// else and is spent either way (app.js, the PB-226 block), and an armed mission door owns the first
// air click the same way. clearCommand - the disarm an Escape or an accepted order performs - takes
// all three; the transition branch did not, until PB-923.
//
// This leg walks the Quit -> New path from the real UI and grades the state the page holds plus the
// wire:
//
//   (a) a 1986 match arms BOTH doors from the real UI - the Kit row's Foreign aid button (the arm
//       gate: a tree that never armed proves nothing) and the Air door's Transfer button;
//   (b) the quit's own confirm is the page's quit sentence and the room:null answer takes the room;
//   (c) the new match's FIRST board click does not spend the old match's armed command - no
//       op:"tool" or op:"mission" frame leaves the page for a click the new match never ordered.
//       On the base build (e6fdb72) this is RED: the stale 1986 aid picker fires on the first
//       click of the fresh 1942 map;
//   (d) the page holds no armed command door in the new match (the PB-923 state export reads them;
//       on the base build the export does not exist yet, so the read says so and the arm is already
//       proven on the wire by (c));
//   (e) the whole run threw nothing.
//
// The leg walks Quit -> New live. New, resign-then-new and a room-switch all ride the same
// transition branch (its condition covers any room change), which the node pin
// (web/test/nodes/pb923_room_transition_pending_reset.mjs) grades for all four doors; the branch is
// the same code for every one of them.
//
//   node tests/e2e/pb923-pending-command-reset-live.mjs                    # starts its own server
//   node tests/e2e/pb923-pending-command-reset-live.mjs --url=<base>       # a running server
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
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
const OUT = evidenceDir("pb923-pending-command-reset", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
let failed = 0;
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ label, ok: Boolean(ok), detail });
  const tail = detail === "" ? "" : " — " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
  return Boolean(ok);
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

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb923-"));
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
    const started = Date.now();
    let up = false;
    while (Date.now() - started < 20000) {
      try {
        const res = await fetch(BASE + "/");
        if (res.ok) { up = true; break; }
      } catch {}
      await sleep(100);
    }
    mark("a local server answers on its own port", up, BASE);
  } else {
    mark("using the given host", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  // The page's own confirm() is part of the quit path; a real player accepts it.
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    dialog.accept().catch(() => {});
  });
  // The wire spy: every socket.send() the page makes, recorded on window. The command doors are
  // page state, so the leak is only visible where it matters - on the wire, as the new match's
  // first click spending the old match's command. Playwright's own websocket framessent events
  // miss this page's sends (measured on the base build: the in-page wrapper caught an op:"tool"
  // frame the page-level event did not), so the wrapper IS the instrument.
  await page.addInitScript(() => {
    const orig = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      (window.__sentSpy = window.__sentSpy || []).push(String(data));
      return orig.apply(this, arguments);
    };
  });
  const sentSends = () => page.evaluate(() => (window.__sentSpy || []).slice());

  // The PB-923 state export reads the doors; on the base build it does not exist yet, and a read
  // that cannot happen says so instead of pretending the slot is clear.
  const state = () => page.evaluate(() => {
    const s = window.__chq.state();
    const read = (v) => (v === undefined ? "(not-exported)" : v);
    return { armedTool: read(s.armedTool), armedMission: read(s.armedMission), armedLoad: read(s.armedLoad) };
  });

  try {
    const name = "e2e-pb923-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });

    // ---- the 1986 match: both command doors, armed from the real UI ------------------------------
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);
    const opened = await page.evaluate(() => {
      const room = window.__chq.room();
      return { era: room.era, you: room.you, round: room.round };
    });
    mark("the seat opens the 1986 match", opened.era === "1986" && opened.you === "blue",
      JSON.stringify(opened));

    // (a1) the Kit row's Foreign aid button arms the tool picker (PB-226).
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.dataset.dialog === "kit");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const aidArm = await page.evaluate(() => {
      const btn = [...document.querySelectorAll("#dialog button")]
        .find((b) => /foreign aid/i.test(b.textContent) && !b.disabled);
      if (!btn) return { ok: false, seen: [...document.querySelectorAll("#dialog button")].map((b) => b.textContent) };
      btn.click();
      return { ok: true };
    });
    await sleep(200);
    const aidToast = await page.evaluate(() => window.__chq.toast());
    mark("(a) the Kit row arms the foreign-aid picker", aidArm.ok && /foreign aid/i.test(aidToast),
      JSON.stringify({ arm: aidArm.ok, toast: aidToast.slice(0, 80) }));
    if (!aidArm.ok) throw new Error("no enabled Foreign aid button in the 1986 Kit row: " + JSON.stringify(aidArm));

    // (a2) the Air door's Transfer button arms the mission door (PB-193).
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.dataset.dialog === "air");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const missionArm = await page.evaluate(() => {
      const btn = [...document.querySelectorAll("#dialog button")]
        .find((b) => /^transfer/i.test(b.textContent) && !b.disabled);
      if (!btn) return { ok: false, seen: [...document.querySelectorAll("#dialog button")].map((b) => b.textContent).slice(0, 12) };
      btn.click();
      return { ok: true };
    });
    await sleep(200);
    const missionToast = await page.evaluate(() => window.__chq.toast());
    mark("(a) the Air door arms the transfer mission", missionArm.ok && /transfer/i.test(missionToast),
      JSON.stringify({ arm: missionArm.ok, toast: missionToast.slice(0, 80) }));
    if (!missionArm.ok) throw new Error("no enabled Transfer button in the 1986 Air door: " + JSON.stringify(missionArm));
    await page.screenshot({ path: path.join(OUT, "pb923-1986-armed.png") }).catch(() => {});

    // ---- quit with both doors armed --------------------------------------------------------------
    await page.click("#quitBtn");
    const left = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        if (await page.evaluate(() => window.__chq.room() === null)) return true;
        await sleep(60);
      }
      return false;
    })();
    mark("(b) the quit's confirm was the page's quit sentence and the room is cleared",
      dialogs.some((m) => /quit this game/i.test(m)) && left === true,
      JSON.stringify({ dialogs, left }));
    await sleep(300);
    await page.screenshot({ path: path.join(OUT, "pb923-after-quit.png") }).catch(() => {});

    // ---- the new 1942 match: the stale command must not ride, and must not fire -----------------
    await page.waitForSelector("#play:not(.hidden)", { timeout: 10000 });
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => {
      const room = window.__chq.room();
      return Boolean(room && room.era === "1942" && room.round !== undefined);
    }, null, { timeout: 25000, polling: 100 });
    await sleep(400);
    const fresh = await state();
    const era = await page.evaluate(() => (window.__chq.room() || {}).era);

    // (c) the wire arm: the new match's first board click. On the base build the stale 1986 aid
    // picker is still armed, and the click path spends it before anything else - an op:"tool" frame
    // leaves the page for a map that never asked for it.
    const cell = await page.evaluate(() => window.__chq.cameraCell());
    const point = await page.evaluate((c) => window.__chq.cellToScreen(c.x, c.y), cell);
    const before = (await sentSends()).length;
    await page.mouse.click(point.x, point.y);
    await sleep(800);
    const diff = (await sentSends()).slice(before);
    const spent = diff.filter((d) => /"op"\s*:\s*"(tool|mission)"/.test(d));
    mark("(c) the new match's first board click does not spend the old match's armed command",
      era === "1942" && spent.length === 0,
      JSON.stringify({ era, cell, framesAfterClick: diff.length, spentCommandFrames: spent.slice(0, 2) }));
    await page.screenshot({ path: path.join(OUT, "pb923-1942-fresh.png") }).catch(() => {});

    // (d) the page holds no armed command door in the new match. The PB-923 state export reads the
    // doors; on the base build it does not exist, and the read says so - the leak itself is already
    // proven on the wire by (c).
    mark("(d) the new match opens with no armed command door",
      fresh.armedTool === null && fresh.armedMission === "strike" && fresh.armedLoad === null,
      JSON.stringify({ era, ...fresh }));

    // (e) the whole run threw nothing.
    mark("(e) the run threw no page error", pageErrors.length === 0,
      pageErrors.slice(0, 2).join(" | ") || "none");

    writeFileSync(path.join(OUT, "pb923.json"), JSON.stringify({
      base: BASE, name, opened, aidArm, aidToast, missionArm, missionToast, dialogs, left,
      cell, point, framesAfterClick: diff.length, spentCommandFrames: spent, fresh, era, pageErrors, checks: rows,
    }, null, 2) + "\n");
    console.log("\nPB923_E2E " + (failed ? "FAIL" : "OK") + " — " + (rows.length - failed) + "/" + rows.length +
      " checks, " + pageErrors.length + " page error(s)");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("PB923_E2E FAIL — " + String(err && err.stack || err));
  process.exit(1);
});