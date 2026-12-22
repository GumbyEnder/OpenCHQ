// PB-400 live leg: a quit that lands while the intel bar is still sweeping.
//
// The node pin (web/test/nodes/pb400_quit_scan.mjs) proves the rule at the hand board and the call
// site in the source. Only a real page can hold a pass, though, so only a real page can prove the
// sentence a quitting player reads. This leg does exactly that:
//
//   1. a 1986 blue-vs-bot war, Begin Hostilities, the clock running (the Kit refuses a held board);
//      PB-507 gates the press behind the real-time 2:00 window, so the leg grades the gate, runs the
//      clock and waits it out to canResume before pressing (the PB-842 re-cut pattern);
//   2. buy "Intel" from the Kit panel, so `scan` is ARMED -- assert window.__chq.scan() is not null,
//      because a quit with no live pass never reaches the deref and would pass on the broken build;
//   3. click Quit and accept the confirm, inside the 15.85 s sweep;
//   4. the page must survive the `{op:"room", room:null, reason}` answer: room() null, scan() null,
//      zero page errors, and the server's own sentence ("… left the match.") on the toast.
//
// On the broken build (65f82d2) the throw is "Cannot read properties of null (reading 'round')",
// `scan` is left armed, and the toast is empty because `say(message.reason)` sits after the throw.
//
//   node tests/e2e/pb400-quit-live-scan.mjs                    # starts its own server from this tree
//   node tests/e2e/pb400-quit-live-scan.mjs --url=<base>       # a running server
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
const OUT = evidenceDir("pb400-quit", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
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
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb400-"));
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

  try {
    const name = "e2e-pb400-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);

    const opened = await page.evaluate(() => {
      const room = window.__chq.room();
      return {
        era: room.era, you: room.you, round: room.round, clock: room.clock,
        peace: room.peace && room.peace.active, scan: window.__chq.scan(),
      };
    });
    mark("the seat opens a 1986 cold war with the bar hook idle",
      opened.era === "1986" && opened.you === "blue" && opened.peace === true && opened.scan === null,
      JSON.stringify({ era: opened.era, peace: opened.peace, scan: opened.scan }));

    // ---- the cold war ends and the clock runs: the Kit refuses a held board -----------------
    // PB-507 gates Begin Hostilities behind the real-time window (7646 units / 59.17 per s ~= 129 s)
    // and the lobby only steps the window on a RUNNING clock, so this leg grades the gate at the open
    // (the button is disabled), runs the clock, waits the window out to canResume, then lets the seat
    // press - the PB-842 re-cut pattern (pb245b-coldwar). This leg missed the PB-842 table.
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "war");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const gated = await page.evaluate(() => {
      const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent || ""));
      if (!button) return { ok: false, seen: [...document.querySelectorAll("#dialog button")].map((b) => (b.textContent || "").trim()) };
      return { ok: true, disabled: button.disabled === true };
    });
    mark("War Status offers Begin Hostilities and gates it while the window holds units",
      gated.ok && gated.disabled === true, JSON.stringify(gated));
    await page.keyboard.press("Escape").catch(() => {});
    const clockUp = await page.evaluate(() => Boolean(window.__chq.room() && window.__chq.room().clock === "running"));
    if (!clockUp) await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction(() => {
      const peace = window.__chq.room() && window.__chq.room().peace;
      return Boolean(peace && peace.canResume === true);
    }, null, { timeout: 150000, polling: 500 });
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "war");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const began = await page.evaluate(() => {
      const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent || ""));
      if (!button) return { ok: false, seen: [...document.querySelectorAll("#dialog button")].map((b) => (b.textContent || "").trim()) };
      if (button.disabled) return { ok: false, disabled: true };
      button.click();
      return { ok: true };
    });
    mark("War Status offers Begin Hostilities and the seat presses it", began.ok, JSON.stringify(began));
    await page.keyboard.press("Escape").catch(() => {});
    const atWar = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        const state = await page.evaluate(() => {
          const room = window.__chq.room();
          return { peace: room.peace && room.peace.active, round: room.round, clock: room.clock };
        });
        if (state.peace === false) return state;
        await sleep(150);
      }
      return null;
    })();
    mark("the war is on", Boolean(atWar && atWar.peace === false), JSON.stringify(atWar));
    const running = await page.evaluate(() => (window.__chq.room() || {}).clock);
    if (running !== "running") await page.click("#clockBtn").catch(() => {});
    const clockRun = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 10000) {
        const clock = await page.evaluate(() => (window.__chq.room() || {}).clock);
        if (clock === "running") return clock;
        await sleep(150);
      }
      return null;
    })();
    mark("the round clock is running", clockRun === "running", String(clockRun));

    // ---- arm the pass from the Kit panel ----------------------------------------------------
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "kit");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const used = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll("#dialogBody .shop.tools button, #dialog .shop.tools button")];
      const button = buttons.find((b) => /^intel$/i.test((b.textContent || "").trim()));
      if (!button) return { ok: false, seen: buttons.map((b) => (b.textContent || "").trim()) };
      if (button.disabled) return { ok: false, disabled: true, title: button.title };
      button.click();
      return { ok: true };
    });
    mark("the Kit panel offers and takes the Intel scan row", used.ok, JSON.stringify(used));
    if (!used.ok) throw new Error("the Intel scan row was not taken: " + JSON.stringify(used));
    await page.keyboard.press("Escape").catch(() => {});

    // The pass must be LIVE at the quit. A quit with no armed pass never reaches the deref, so this
    // arm is what keeps the leg from passing on the broken build.
    const armed = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 6000) {
        const state = await page.evaluate(() => {
          const scan = window.__chq.scan();
          const room = window.__chq.room();
          return scan ? { side: scan.side, round: room && room.round, lead: scan.lead, trail: scan.trail } : null;
        });
        if (state) return state;
        await sleep(60);
      }
      return null;
    })();
    mark("the pass is armed: an intel bar is sweeping when the player quits",
      Boolean(armed), JSON.stringify(armed));
    if (!armed) throw new Error("window.__chq.scan() never reported a pass; the quit below would not test PB-400");

    // ---- quit inside the sweep --------------------------------------------------------------
    const before = await page.evaluate(() => ({
      pieces: (window.__chq.room().pieces || []).length,
      round: window.__chq.room().round,
      toast: window.__chq.toast(),
    }));
    await page.click("#quitBtn");
    const cleared = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        const state = await page.evaluate(() => ({
          room: window.__chq.room() === null ? null : "object",
          scan: window.__chq.scan() === null ? null : "object",
          toast: window.__chq.toast(),
        }));
        if (state.room === null) return state;
        await sleep(60);
      }
      return null;
    })();
    // One frame of quiet: the toast fade runs on a timer and must not be read mid-sentence.
    await sleep(500);
    const after = await page.evaluate(() => ({
      room: window.__chq.room() === null ? null : "object",
      scan: window.__chq.scan() === null ? null : "object",
      toast: window.__chq.toast(),
      lobby: !document.querySelector("#play")?.classList.contains("hidden"),
    }));

    mark("the quit's own confirm was the page's quit sentence", dialogs.some((m) => /quit this game/i.test(m)),
      JSON.stringify(dialogs));
    mark("the room is cleared by the quit answer", after.room === null, JSON.stringify({ cleared, after }));
    mark("the page threw nothing on the room:null answer", pageErrors.length === 0,
      pageErrors.slice(0, 2).join(" | ") || "none");
    mark("the armed pass is gone with the room (not left sweeping the lobby)", after.scan === null,
      JSON.stringify({ beforePass: armed, scanAfter: after.scan }));
    mark("the seat is told it left the match (the sentence after the throw)",
      new RegExp(name + " left the match").test(after.toast),
      JSON.stringify({ toast: after.toast, before: before.toast }));
    mark("the page is back at the lobby", after.lobby === true, String(after.lobby));

    await page.screenshot({ path: path.join(OUT, "pb400-after-quit.png") }).catch(() => {});
    writeFileSync(path.join(OUT, "pb400.json"), JSON.stringify({
      base: BASE, name, armed, before, after, dialogs, pageErrors, checks: rows,
    }, null, 2) + "\n");
    console.log("\nPB400_E2E " + (failed ? "FAIL" : "OK") + " — " + (rows.length - failed) + "/" + rows.length +
      " checks, " + pageErrors.length + " page error(s)");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("PB400_E2E FAIL — " + String(err && err.stack || err));
  process.exit(1);
});
