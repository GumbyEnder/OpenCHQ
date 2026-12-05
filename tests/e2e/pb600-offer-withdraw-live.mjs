// PB-600 page leg: a re-made offer withdraws the earlier recipient's lobby row LIVE, from three
// independent browser contexts (A offers B, then A offers C).
//
//   node tests/e2e/pb600-offer-withdraw-live.mjs                # starts its own server on a free port
//   node tests/e2e/pb600-offer-withdraw-live.mjs --url=<base>   # a running server
//   node tests/e2e/pb600-offer-withdraw-live.mjs --out=<dir>
//
// What is graded, per width (1280x800 and 1024x768):
//   1. A invites B from the lobby; B's page draws ONE row naming A.
//   2. CONTROL: that row is still there after the page sits idle - a single offer is not withdrawn
//      until it is answered.
//   3. A invites C. B's page drops the row with NO reload (a page marker set before the re-offer is
//      still set after) and B reads the withdrawal sentence.
//   4. C's page draws the re-made row and B's offers list is empty.
//   5. B sends the same `answer` frame the Accept button sends with the stale id: the server's
//      sentence "That invite is gone." reaches B's flash, and B is still outside every room.
//   6. C accepts from the row; A and C land in the SAME two-human room; B is still outside it.
//   7. Zero page errors.
//
// The state comes from window.__chq, the same payload and the same send() path the page uses.

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb600-offer-withdraw-live", argOf("out"));
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail: detail === undefined ? "" : String(detail).slice(0, 900) });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + (detail === undefined ? "" : String(detail).slice(0, 300)));
  writeFileSync(path.join(OUT, "pb600-offer-withdraw-live.json"), JSON.stringify({ evidence }, null, 2));
}

let BASE = "";
let child = null;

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
    env: {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const started = Date.now();
  while (Date.now() - started < 20000) {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/api/version");
      if (res.ok) return;
    } catch { /* still booting */ }
    await sleep(120);
  }
  throw new Error("the server did not answer on " + port);
}

const textOf = (page, sel) => page.evaluate((s) => String(document.querySelector(s)?.textContent || "").trim(), sel);
const rowsOf = (page) => page.evaluate(() => document.querySelectorAll("#invites .invite").length);
const offersOf = (page) => page.evaluate(() => (window.__chq.invites ? window.__chq.invites() : []));
const roomOf = (page) => page.evaluate(() => window.__chq.room());
const toastOf = (page) => page.evaluate(() => window.__chq.toast());

async function signIn(page, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
}

// The player path: the Invite button on the OTHER player's row in #people, which is the same op a
// human presses. Names are exact display names, so the row is found by its own text.
async function inviteFromLobby(page, displayName) {
  const clicked = await page.evaluate((name) => {
    const rows = [...document.querySelectorAll("#people li.person")];
    const row = rows.find((li) => String(li.querySelector("span")?.textContent || "").trim() === name);
    const button = row && row.querySelector("button");
    if (!button) return false;
    button.click();
    return true;
  }, displayName);
  if (!clicked) throw new Error("no Invite button on the row for " + displayName);
}

async function main() {
  const { chromium } = await loadPlaywright();
  let dataDir = "";
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb600-live-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }
  mark("a server answers", true, BASE);
  const version = await (await fetch(BASE + "/api/version", { cache: "no-store" })).json();
  mark("the server names its literal", Boolean(version && version.commit), JSON.stringify(version));

  const browser = await chromium.launch({ headless: true });

  for (const viewport of VIEWPORTS) {
    const tag = viewport.width + "x" + viewport.height;
    const run = Date.now().toString(36).slice(-6) + viewport.width;
    const errors = [];
    const contexts = [];
    const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + "-" + tag + ".png") });
    try {
      const ctxA = await browser.newContext({ viewport });
      const ctxB = await browser.newContext({ viewport });
      const ctxC = await browser.newContext({ viewport });
      contexts.push(ctxA, ctxB, ctxC);
      const a = await ctxA.newPage();
      const b = await ctxB.newPage();
      const c = await ctxC.newPage();
      for (const [who, page] of [["A", a], ["B", b], ["C", c]]) {
        page.on("pageerror", (err) => errors.push(who + ": " + String((err && err.message) || err)));
      }

      // Usernames must start with a letter; the display name is the handle when nobody collides.
      const nameA = "P600a" + run;
      const nameB = "P600b" + run;
      const nameC = "P600c" + run;
      await signIn(a, nameA, "pw-a-" + run);
      await signIn(b, nameB, "pw-b-" + run);
      await signIn(c, nameC, "pw-c-" + run);
      mark(tag + " 0: three accounts are on the lobby",
        (await a.evaluate(() => window.__chq.me())) === nameA &&
          (await b.evaluate(() => window.__chq.me())) === nameB &&
          (await c.evaluate(() => window.__chq.me())) === nameC,
        nameA + " / " + nameB + " / " + nameC);

      // ---- 1. A invites B from the lobby -----------------------------------------------------
      await a.waitForFunction((n) => window.__chq.users().some((u) => u.username === n), nameB, { timeout: 15000 });
      await inviteFromLobby(a, nameB);
      await b.waitForFunction(() => document.querySelectorAll("#invites .invite").length === 1, null, { timeout: 20000 });
      const rowB = await textOf(b, "#invites");
      mark(tag + " 1: B's lobby draws one row naming A", rowB.includes(nameA), rowB);
      const oldRow = (await offersOf(b))[0];
      mark(tag + " 1: the page holds the row's own id", Boolean(oldRow && oldRow.id), JSON.stringify(oldRow || null));
      await shot(b, "s1-row-standing");

      // ---- 2. control: a single offer's row stays until it is answered -----------------------
      await sleep(1500);
      mark(tag + " 2: the un-re-made row is still there after the page sits idle",
        (await rowsOf(b)) === 1 && (await offersOf(b)).length === 1,
        "rows " + (await rowsOf(b)) + " held " + (await offersOf(b)).length);

      // ---- 3. A invites C; B's page drops the row without a reload --------------------------
      await b.evaluate(() => { window.__pb600Marker = "alive"; });
      await a.waitForFunction((n) => window.__chq.users().some((u) => u.username === n), nameC, { timeout: 15000 });
      await inviteFromLobby(a, nameC);
      await b.waitForFunction(() => {
        const invites = window.__chq.invites ? window.__chq.invites() : [];
        return invites.length === 0 && document.querySelectorAll("#invites .invite").length === 0;
      }, null, { timeout: 20000 });
      const markerStill = await b.evaluate(() => window.__pb600Marker === "alive");
      const withdrawnToast = await toastOf(b);
      mark(tag + " 3: B's row is gone from the page", (await rowsOf(b)) === 0 && (await offersOf(b)).length === 0,
        "rows " + (await rowsOf(b)) + " held " + (await offersOf(b)).length);
      mark(tag + " 3: the page did not reload to drop it", markerStill, "marker " + (markerStill ? "alive" : "lost"));
      mark(tag + " 3: B reads the withdrawal sentence", /withdrew the offer/.test(withdrawnToast) && withdrawnToast.includes(nameA),
        withdrawnToast);
      await shot(b, "s2-row-withdrawn");

      // ---- 4. C holds the re-made row -------------------------------------------------------
      await c.waitForFunction(() => document.querySelectorAll("#invites .invite").length === 1, null, { timeout: 20000 });
      const rowC = await textOf(c, "#invites");
      const cRow = (await offersOf(c))[0];
      mark(tag + " 4: C's lobby draws the re-made row naming A", rowC.includes(nameA) && Boolean(cRow && cRow.id), rowC);
      mark(tag + " 4: C's row is not the withdrawn row", Boolean(cRow && oldRow && cRow.id !== oldRow.id),
        "old " + (oldRow && oldRow.id) + " new " + (cRow && cRow.id));

      // ---- 5. B's stale Accept gets the gone sentence and no room ----------------------------
      await b.evaluate((id) => window.__chq.answer(id, true), oldRow.id);
      await b.waitForFunction(() => /That invite is gone\./.test(document.querySelector("#flash")?.textContent || ""),
        null, { timeout: 15000 });
      const goneToast = await toastOf(b);
      mark(tag + " 5: the stale Accept is refused with the gone sentence", /That invite is gone\./.test(goneToast), goneToast);
      mark(tag + " 5: the stale Accept leaves B outside every room", (await roomOf(b)) === null,
        JSON.stringify(await roomOf(b)));
      mark(tag + " 5: B's page still has no row", (await rowsOf(b)) === 0, "rows " + (await rowsOf(b)));

      // ---- 6. C accepts; A and C share the room, B stays out --------------------------------
      await c.evaluate(() => document.querySelector("#invites .invite button").click());
      await Promise.all([
        a.waitForFunction(() => Boolean(window.__chq.room()?.id), null, { timeout: 30000, polling: 100 }),
        c.waitForFunction(() => Boolean(window.__chq.room()?.id), null, { timeout: 30000, polling: 100 }),
      ]);
      const roomA = await roomOf(a);
      const roomC = await roomOf(c);
      mark(tag + " 6: A and C hold the SAME room",
        Boolean(roomA && roomC && roomA.id === roomC.id), "A " + (roomA && roomA.id) + " C " + (roomC && roomC.id));
      mark(tag + " 6: the room is two humans",
        Boolean(roomA && roomC && roomA.blue.kind === "human" && roomA.red.kind === "human" && roomC.you !== roomA.you),
        JSON.stringify({ a: [roomA && roomA.blue.kind, roomA && roomA.red.kind, roomA && roomA.you],
          c: [roomC && roomC.blue.kind, roomC && roomC.red.kind, roomC && roomC.you] }));
      mark(tag + " 6: B is still outside it", (await roomOf(b)) === null, JSON.stringify(await roomOf(b)));
      await shot(a, "s3-room-A");
      await shot(c, "s3-room-C");
      await shot(b, "s3-still-lobby");
    } catch (err) {
      mark(tag + ": the section ran to the end", false, err && err.stack ? err.stack : String(err));
    }
    for (const ctx of contexts.splice(0)) await ctx.close().catch(() => {});
    mark(tag + ": no page error", errors.length === 0, errors.join(" | "));
  }

  await browser.close();
  const passed = evidence.filter((e) => e.ok).length;
  console.log("\npb600 offer-withdraw leg: " + (failed === 0 ? "PASS" : "FAIL") +
    " (" + passed + " passed, " + failed + " failed) at " + BASE + " — " + OUT);
  return failed === 0 ? 0 : 1;
}

main()
  .then((code) => { if (child) child.kill(); process.exit(code); })
  .catch((err) => {
    mark("leg threw", false, err && err.stack ? err.stack : String(err));
    if (child) child.kill();
    process.exit(1);
  });
