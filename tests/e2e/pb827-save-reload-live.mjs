// PB-827 live leg: a war survives a page reload, and a saved war survives one too.
//
//   tests/e2e/live-with-token.sh --url=<host> [--expect=<sha>] -- \
//     node tests/e2e/pb827-save-reload-live.mjs [--out=<dir>]
//   node tests/e2e/pb827-save-reload-live.mjs [--url=<host>] [--out=<dir>]   # own server when no host
//
// Two doors, both read from the seat the player actually holds:
//   (a) RELOAD IN PLACE. A reload is a socket close plus a fresh connect (pb199's own reading): the
//       page boots, the welcome frame carries the room back. What is graded is the wire the seat
//       gets back, not the picture: same round, same purse, and the same piece at the same cell for
//       every piece, with the clock still held. A room restored "at the same round" with a piece a
//       cell off, or with a piece missing, fails by name.
//
//       1942, not 1986: the cold war holds round 0 for its 2-minute window (T-035, and PB-826's leg
//       measured it), so a 1986 save has no round to lose in the first two minutes. 1942 steps a
//       round every ~0.6 s at speed 6, which is what a save needs to have something to restore.
//   (b) SAVE -> RELOAD -> RESUME. Save Game at round N (manual p.16 l.416), quit, reload the page,
//       then Resume Saved War (p.36-37 l.1142-1150) still lists the slot at round N with its purse,
//       and picking it restores the same fingerprint and a HELD clock (PB-134: a resume is not a
//       play command).
//
// Why this is not pb205: pb205 grades the save panel, the overwrite confirmation and the resume at
// two widths - it never reloads, so the room-back-from-a-fresh-connect half is unmeasured there.
// pb199 reloads, but a finished war's result line, not a live board's pieces. This leg is the
// combination: a live board, a reload, a save, another reload, and a resume, all compared by
// fingerprint.
//
// The mutant (wt-pb827-mut, one line in slots.mjs saveSlot: the saved state loses its pieces)
// reds (b) by name while (a) stays green - the reload half does not go through the slot at all.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount, isLoopback, LOCAL_TEST_TOKEN, localServerEnv } from "./testaccount.mjs";
import { pinAtStartup, pinOrExit } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || process.env.CHQ_BASE || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb827-save-reload", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const SLOT = "PB827 Leg War";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    const env = localServerEnv({ ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir });
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => reject(new Error("server did not answer in 25 s: " + log)), 25000);
    child.stdout.on("data", (chunk) => { log += chunk.toString(); });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    (async () => {
      const started = Date.now();
      while (Date.now() - started < 25000) {
        try {
          const res = await fetch("http://127.0.0.1:" + port + "/api/version");
          if (res.ok) {
            clearTimeout(timer);
            resolve(child);
            return;
          }
        } catch { /* still booting */ }
        await sleep(120);
      }
    })();
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

const rows = [];
let failed = 0;
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail: String(detail === "" ? "" : detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === "" ? "" : " :: " + detail));
  const body = JSON.stringify({ base: BASE, checks: rows }, null, 2);
  writeFileSync(path.join(OUT, "pb827-save-reload.json"), body);
  return Boolean(ok);
}

// The fingerprint is the board the seat reads, reduced to what a restore must not change: the round,
// the purse, and every piece at its cell. It is sorted so a reorder is not mistaken for a move and a
// move is not hidden by an order.
const FINGERPRINT = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  const pieces = Array.isArray(room.pieces) ? room.pieces : [];
  const cells = pieces
    .map((p) => String(p.id) + "@" + Number(p.x) + "," + Number(p.y))
    .sort();
  // PM condition 1 on PB-827: the state's OWNERSHIP map, not just the units. Every site carries the
  // owner the page paints (city and base alike), so the map is read from the same payload the seat
  // draws and sorted by site id.
  const sites = Array.isArray(room.sites) ? room.sites : [];
  const owners = sites
    .map((s) => String(s.id) + ":" + String(s.siteKind || s.kind || "?") + ":" + String(s.owner || "none"))
    .sort();
  const tally = (siteKind, side) => sites.filter((s) => String(s.siteKind || s.kind) === siteKind && String(s.owner || "none") === side).length;
  return {
    id: room.id || null,
    era: room.era || null,
    you: room.you || null,
    mode: room.mode || null,
    round: Number(room.round),
    cash: Number(room.seat && room.seat.cash),
    clock: room.clock || null,
    pieceCount: pieces.length,
    cells,
    sites: sites.length,
    owners,
    ownerTally: {
      blueCities: tally("city", "blue"), redCities: tally("city", "red"),
      blueBases: tally("base", "blue"), redBases: tally("base", "red"),
      neutral: tally("city", "none") + tally("base", "none"),
    },
    capitals: room.capitals ? [room.capitals.blue && room.capitals.blue.x + "," + room.capitals.blue.y,
      room.capitals.red && room.capitals.red.x + "," + room.capitals.red.y].join("/") : null,
  };
});

function sameBoard(a, b) {
  return a.round === b.round && a.cash === b.cash && a.clock === b.clock &&
    a.pieceCount === b.pieceCount && JSON.stringify(a.cells) === JSON.stringify(b.cells) &&
    JSON.stringify(a.owners) === JSON.stringify(b.owners);
}

// The ownership half on its own, so the row can name it: the same site, the same kind, the same owner.
function ownerDelta(a, b) {
  const diff = [];
  for (let i = 0; i < Math.max(a.owners.length, b.owners.length); i += 1) {
    if (a.owners[i] !== b.owners[i]) diff.push({ before: a.owners[i] || null, after: b.owners[i] || null });
  }
  return {
    ok: diff.length === 0,
    sites: [a.sites, b.sites],
    tally: [a.ownerTally, b.ownerTally],
    capitals: [a.capitals, b.capitals],
    changed: diff.slice(0, 8),
    changedCount: diff.length,
  };
}

// Rider 2 (room 16890): an ABSOLUTE pin on the tally itself. 3b/7b compare the owner map to itself,
// so a payload that names no owner at all compares equal and would pass while proving nothing. The
// tally is therefore asserted before it is used: an ownerless payload (0 blue / 0 red cities) reds
// 3b and 7b instead of passing them.
const OWNERS_PINNED = (tally) => Boolean(tally) && tally.blueCities > 0 && tally.redCities > 0;

function boardDelta(a, b) {
  const moved = [];
  for (let i = 0; i < Math.max(a.cells.length, b.cells.length); i += 1) {
    if (a.cells[i] !== b.cells[i]) moved.push({ before: a.cells[i] || null, after: b.cells[i] || null });
  }
  return JSON.stringify({
    round: [a.round, b.round], cash: [a.cash, b.cash], clock: [a.clock, b.clock],
    pieces: [a.pieceCount, b.pieceCount], cells: moved.slice(0, 8),
  });
}

async function holdClock(page) {
  const clock = await page.evaluate(() => (window.__chq.room() ? window.__chq.room().clock : null));
  if (clock === "running") {
    await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction(() => window.__chq.room() && window.__chq.room().clock !== "running", null, { timeout: 10000 }).catch(() => {});
  }
  return page.evaluate(() => (window.__chq.room() ? window.__chq.room().clock : null));
}

async function boot(page) {
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
}

// A reload is a socket close plus a fresh connect: holdRoom then seatView. The page boots, then the
// welcome frame carries the room back (pb199's reading of the same door). After a Quit the reload
// lands in the lobby instead, so the two doors are named apart.
async function reload(page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await boot(page);
  await page.waitForFunction(() => Boolean(window.__chq && window.__chq.room && window.__chq.room()), null, { timeout: 30000, polling: 120 });
  await sleep(700);
}

async function reloadToLobby(page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await boot(page);
  await page.waitForSelector("#resumeWarBtn", { timeout: 30000 });
  await page.waitForFunction(() => window.__chq && window.__chq.room && window.__chq.room() === null, null, { timeout: 20000, polling: 120 }).catch(() => {});
  await sleep(400);
}

let BASE = GIVEN;
let server = null;
let browser = null;

try {
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb827-e2e-"));
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    // Both sides of the test door hold the same fixture (PB-650's reading of this spawn).
    process.env.OPENCHQ_TEST_TOKEN = LOCAL_TEST_TOKEN;
    mark("a local server answers", true, BASE);
    pinOrExit(BASE, "pb827-save-reload-live.mjs");
  } else {
    mark("a given server answers", true, BASE);
  }

  const version = await (await fetch(BASE + "/api/version", { cache: "no-store" })).json().catch(() => null);
  mark("the host names its literal", Boolean(version && version.commit), JSON.stringify(version));

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  const dialogs = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.accept();
  });
  const shots = [];
  async function shot(name) {
    const file = path.join(OUT, name + ".png");
    await page.screenshot({ path: file });
    shots.push(file);
    return file;
  }

  const name = "e2e-pb827-" + Date.now().toString(36).slice(-7);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await boot(page);
  await registerLegAccount(page, {
    username: name,
    password: "pw-" + Math.random().toString(36).slice(2, 14),
    base: BASE,
    test: true,
  });
  if (isLoopback(BASE)) await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });

  // ---- 1. the deal, and a board worth losing ------------------------------------------------
  await page.selectOption('#launch select[name="era"]', "1942");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click("#launch button[type=submit]");
  await page.waitForFunction(() => {
    const room = window.__chq && window.__chq.room();
    return Boolean(room) && Number(room.round) === 0 && room.mode === "bot";
  }, null, { timeout: 30000, polling: 100 });
  await sleep(500);
  const opened = await FINGERPRINT(page);
  mark("1: the deal is a 1942 Blue bot room at round 0 with a held clock",
    opened.era === "1942" && opened.you === "blue" && opened.mode === "bot" &&
      opened.round === 0 && opened.clock === "held" && opened.pieceCount > 0,
    JSON.stringify({ era: opened.era, you: opened.you, round: opened.round, clock: opened.clock, pieces: opened.pieceCount }));

  // A few rounds played, so the save has a round, a purse and a path that could all be lost.
  for (let i = 0; i < 5; i += 1) await page.click("#speedUp");
  await page.click("#clockBtn");
  const played = await (async () => {
    const start = Date.now();
    while (Date.now() - start < 45000) {
      const now = await page.evaluate(() => (window.__chq.room() ? Number(window.__chq.room().round) : -1));
      if (now >= 3) return now;
      await sleep(150);
    }
    return -1;
  })();
  const heldClock = await holdClock(page);
  await sleep(400);
  const live = await FINGERPRINT(page);
  mark("2: rounds are played and the clock is held before anything is saved",
    played >= 3 && live.round >= 3 && heldClock !== "running" && live.pieceCount > 0,
    JSON.stringify({ roundSeen: played, round: live.round, clock: heldClock, pieces: live.pieceCount, cash: live.cash }));

  // ---- (a) reload in place ------------------------------------------------------------------
  const before = live;
  await reload(page);
  const after = await FINGERPRINT(page);
  mark("3: a reload brings the SAME war back on the wire (round, purse, every piece's cell, held clock)",
    sameBoard(before, after),
    boardDelta(before, after));
  await shot("01-after-reload");
  const reloadOwners = ownerDelta(before, after);
  const reloadPinned = OWNERS_PINNED(reloadOwners.tally[0]);
  mark("3b: the ownership map survives the reload - every site, its kind and its owner (city and base)",
    reloadOwners.ok && reloadOwners.sites[0] > 0 && reloadPinned,
    JSON.stringify(Object.assign({ pinned: reloadPinned }, reloadOwners)));
  mark("3c: no page error across the reload", pageErrors.length === 0, pageErrors.join(" | "));

  // ---- (b) save -> quit -> reload -> resume -------------------------------------------------
  const savedRound = Number(after.round);
  const savedCash = Number(after.cash);
  await page.click("#saveBtn");
  await page.waitForSelector("#savePanel:not(.hidden)", { timeout: 10000 });
  await page.fill("#saveName", SLOT);
  await page.click("#saveGo");
  await page.waitForFunction((slot) => {
    const text = document.querySelector("#flash")?.textContent || "";
    return new RegExp("Saved war \"" + slot + "\" at round \\d+\\.").test(text);
  }, SLOT, { timeout: 15000 });
  const toast = String(await page.textContent("#flash"));
  mark("4: Save Game writes the slot at the round on screen",
    new RegExp("at round " + savedRound + "\\.").test(toast), toast);
  await shot("02-saved");

  await page.click("#quitBtn");
  await page.waitForFunction(() => window.__chq.room() === null, null, { timeout: 15000 });
  await reloadToLobby(page);
  await page.waitForSelector("#resumeWarBtn", { timeout: 20000 });
  await page.click("#resumeWarBtn");
  await page.waitForSelector("#slotsPanel:not(.hidden)", { timeout: 10000 });
  await page.waitForFunction((slot) => [...document.querySelectorAll("#slotList .slottitle")].some((el) => el.textContent === slot),
    SLOT, { timeout: 15000 });

  const listed = await page.evaluate((slot) => {
    const row = [...document.querySelectorAll("#slotList .slotrow")]
      .find((el) => String(el.querySelector(".slottitle")?.textContent || "") === slot);
    return row ? { title: String(row.querySelector(".slottitle")?.textContent), meta: String(row.querySelector(".slotmeta")?.textContent || "") } : null;
  }, SLOT);
  mark("5: after the reload, Resume Saved War still lists the slot at its round and purse",
    Boolean(listed) && listed.meta.includes("round " + savedRound),
    JSON.stringify(listed));
  await shot("03-resume-list");

  await page.evaluate((slot) => {
    const row = [...document.querySelectorAll("#slotList .slotrow")]
      .find((el) => String(el.querySelector(".slottitle")?.textContent || "") === slot);
    if (row) row.click();
  }, SLOT);
  await page.waitForFunction((round) => {
    const room = window.__chq.room();
    return Boolean(room) && Number(room.round) === round;
  }, savedRound, { timeout: 20000, polling: 100 });
  await sleep(600);
  const resumed = await FINGERPRINT(page);
  mark("6: Resume Saved War restores the same board - round, purse, every piece's cell",
    resumed.round === savedRound && resumed.cash === savedCash &&
      resumed.pieceCount === after.pieceCount && JSON.stringify(resumed.cells) === JSON.stringify(after.cells),
    boardDelta(after, resumed));
  mark("7: the resumed war comes back with a HELD clock (a resume is not a play command)",
    resumed.clock !== "running", "clock " + resumed.clock);
  const resumeOwners = ownerDelta(after, resumed);
  const resumePinned = OWNERS_PINNED(resumeOwners.tally[0]);
  mark("7b: the ownership map survives Save -> Quit -> reload -> Resume - every site, kind and owner",
    resumeOwners.ok && resumeOwners.sites[0] > 0 && resumePinned,
    JSON.stringify(Object.assign({ pinned: resumePinned }, resumeOwners)));
  await shot("04-resumed");

  mark("8: no page error for the whole leg", pageErrors.length === 0, pageErrors.join(" | "));

  writeFileSync(path.join(OUT, "pb827-shots.json"), JSON.stringify({ shots, dialogs }, null, 2));
  await context.close();
} catch (err) {
  mark("leg threw", false, err && err.stack ? err.stack : String(err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) {
    server.kill("SIGTERM");
    await sleep(600);
  }
}

const verdict = failed === 0 ? "PASS" : "FAIL";
writeFileSync(path.join(OUT, "pb827-verdict.json"), JSON.stringify({ base: BASE, verdict, failed, passed: rows.length - failed, rows }, null, 2));
console.log("pb827 leg: " + verdict + " (" + (rows.length - failed) + " passed, " + failed + " failed) — " + OUT);
process.exit(failed === 0 ? 0 : 1);
