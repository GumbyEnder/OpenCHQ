// PB-919 live leg: the build cursor must not survive the match.
//
// The playtest that filed this card (91b5a64, 2026-12-22 23:35 ET): the Buy build cursor was left
// armed in a 1942 match, the player clicked Quit, launched a new 1986 match, and the new map opened
// with the OLD match's green legal-cell placement highlights painted before any unit was selected.
//
// The client keeps `buying` (which unit is on the cursor) and `placement` (the server's legal-cell
// mask) as page state (app.js), and the room handler's match-transition branch resets the selection,
// the preview, the tool and the load slots - but NOT the build cursor. The quit button only sends
// {op:"quit"}; the clearing would have to ride the room:null answer, and that branch does not clear
// it. So the cursor rides Quit -> New match, and paintPlacement paints the stale mask over the new
// board (render.mjs paintPlacement reads placement.mask byte for byte).
//
// This leg walks the playtest's exact path and grades the state the page holds:
//
//   (a) a 1942 Buy row arms the build cursor and the server's placement mask arrives (the arm is
//       what keeps the leg from passing on a tree that never armed anything);
//   (b) the quit clears the room AND the build cursor with it - the cursor is match-scoped state,
//       so the room:null answer must take it the way it takes the selection;
//   (c) the new 1986 match opens with no armed cursor, no placement mask and no placement box -
//       no legal-cell highlights before any unit is selected;
//   (d) the whole run threw nothing.
//
// On the base build (5052dc6b) arms (b) and (c) are RED: the cursor survives the quit and the stale
// 1942 mask paints the 1986 board. On the fixed build all four are green.
//
//   node tests/e2e/pb919-buy-cursor-reset-live.mjs                    # starts its own server
//   node tests/e2e/pb919-buy-cursor-reset-live.mjs --url=<base>       # a running server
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
const OUT = evidenceDir("pb919-buy-cursor", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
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
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb919-"));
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

  const state = () => page.evaluate(() => {
    const s = window.__chq.state();
    return { buying: s.buying, placement: s.placement, placementBox: s.placementBox, placementSnap: s.placementSnap };
  });

  try {
    const name = "e2e-pb919-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });

    // ---- the 1942 match, the playtest's first half ---------------------------------------------
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);
    const opened = await page.evaluate(() => {
      const room = window.__chq.room();
      return { era: room.era, you: room.you, round: room.round };
    });
    mark("the seat opens the 1942 match", opened.era === "1942" && opened.you === "blue",
      JSON.stringify(opened));

    // ---- arm the build cursor from the Buy table ------------------------------------------------
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "buy")
        || document.querySelector('.navbtn[data-dialog="buy"]');
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const armed = await page.evaluate(() => {
      const lines = [...document.querySelectorAll("#dialog button.buyrow")].filter((b) => !b.classList.contains("head"));
      const row = lines.find((b) => !b.disabled);
      if (!row) return { ok: false, seen: lines.map((b) => ({ kind: b.dataset.kind || null, disabled: b.disabled, title: b.title || "" })) };
      const kind = row.dataset.kind || null;
      row.click();
      return { ok: true, kind };
    });
    mark("(a) the Buy table offers a row and the seat takes it", armed.ok, JSON.stringify(armed));
    if (!armed.ok) throw new Error("no enabled Buy row in the 1942 match: " + JSON.stringify(armed));

    // The cursor is armed and the server's mask has landed: state().buying names the unit, the mask
    // paints. A tree that never armed would pass every arm below vacuously, so this is the gate.
    const cursor = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        const s = await state();
        if (s.buying && s.placement) return s;
        await sleep(80);
      }
      return await state();
    })();
    mark("(a) the build cursor is armed and the server's placement mask is painted",
      Boolean(cursor.buying) && cursor.placement === true,
      JSON.stringify({ ...cursor, toast: await page.evaluate(() => window.__chq.toast()) }));
    if (!(cursor.buying && cursor.placement)) {
      throw new Error("the build cursor never armed in the 1942 match: " + JSON.stringify(cursor));
    }
    await page.screenshot({ path: path.join(OUT, "pb919-1942-cursor-armed.png") }).catch(() => {});

    // ---- quit with the cursor armed --------------------------------------------------------------
    await page.click("#quitBtn");
    const left = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        if (await page.evaluate(() => window.__chq.room() === null)) return true;
        await sleep(60);
      }
      return false;
    })();
    mark("the quit's own confirm was the page's quit sentence", dialogs.some((m) => /quit this game/i.test(m)),
      JSON.stringify(dialogs));
    mark("the room is cleared by the quit answer", left === true, String(left));
    await sleep(300);
    const afterQuit = await state();
    // (b) the build cursor is match-scoped command state: the room:null answer takes it the way it
    // takes the selection. On the base build `buying`/`placement` survive here.
    mark("(b) the quit takes the build cursor with the room",
      afterQuit.buying === null && afterQuit.placement === false,
      JSON.stringify(afterQuit));
    await page.screenshot({ path: path.join(OUT, "pb919-after-quit.png") }).catch(() => {});

    // ---- the new 1986 match, the playtest's second half ------------------------------------------
    await page.waitForSelector("#play:not(.hidden)", { timeout: 10000 });
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => {
      const room = window.__chq.room();
      return Boolean(room && room.era === "1986" && room.round !== undefined);
    }, null, { timeout: 25000, polling: 100 });
    await sleep(400);
    const fresh = await state();
    const era = await page.evaluate(() => (window.__chq.room() || {}).era);
    // (c) the new map opens clean: no armed cursor, no mask, no box - no legal-cell highlights
    // before any unit is selected. On the base build the stale 1942 mask is still here and paints.
    mark("(c) the new 1986 match opens with no build cursor and no placement highlights",
      era === "1986" && fresh.buying === null && fresh.placement === false && fresh.placementBox === null,
      JSON.stringify({ era, ...fresh }));
    await page.screenshot({ path: path.join(OUT, "pb919-1986-fresh-map.png") }).catch(() => {});

    // (d) the whole run threw nothing.
    mark("(d) the run threw no page error", pageErrors.length === 0,
      pageErrors.slice(0, 2).join(" | ") || "none");

    writeFileSync(path.join(OUT, "pb919.json"), JSON.stringify({
      base: BASE, name, opened, armedRow: armed, cursor, afterQuit, fresh, era, dialogs, pageErrors, checks: rows,
    }, null, 2) + "\n");
    console.log("\nPB919_E2E " + (failed ? "FAIL" : "OK") + " — " + (rows.length - failed) + "/" + rows.length +
      " checks, " + pageErrors.length + " page error(s)");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("PB919_E2E FAIL — " + String(err && err.stack || err));
  process.exit(1);
});