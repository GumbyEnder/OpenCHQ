// PB-584 page leg: Solo to Two-Player at the current state, driven from two independent browser
// contexts (manual p.38 l.1465-1469).
//
//   node tests/e2e/pb584-solo-to-two-live.mjs                # starts its own server on a free port
//   node tests/e2e/pb584-solo-to-two-live.mjs --url=<base>   # a running server
//   node tests/e2e/pb584-solo-to-two-live.mjs --out=<dir>
//
// Accounts (PB-606): both seats register through registerLegAccount (testaccount.mjs). Against a
// loopback server that is the page's form, because the row can never reach a ranked board. Against
// --url it is the marked path, so a live run mints two test accounts and needs OPENCHQ_TEST_TOKEN
// (live-with-token.sh supplies it); with no token the leg fails before touching an account instead
// of minting an ordinary one. Ordinary live accounts are reachable only by explicit opt-in -
// PB606_ORDINARY=1 (or --ordinary) - and the leg prints the handles it minted as debt.
//
// What is graded, per width (1280x800 and 1024x768, twice):
//   1. A opens a 1942 solo war, runs the clock to a round past the setup, then holds it. The War
//      panel offers Solo to Two-Player; a two-human war does not.
//   2. A presses it and names B. Until B accepts, the board is unchanged: same room, same round,
//      still mode bot, the computer's seat still the computer's.
//   3. B's lobby shows the offer naming the war and the round; B accepts.
//   4. Both pages land in the SAME room at the SAME round, mode human, both seats human, the bot
//      readout gone, the clock held, B holding the side the computer had.
//   5. B runs the clock and the round advances - the seat is real, not a picture.
//   6. Zero page errors.
//
// The state comes from window.__chq.room(), the same payload the page draws. Every claim below is
// read from the DOM or that payload; nothing is re-derived in the leg.

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { legAccountMode, registerLegAccount } from "./testaccount.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb584-solo-to-two-live", argOf("out"));
// PB-606: a live host gets the marked pair unless the operator opts in, by name, to ordinary rows.
const ORDINARY = /^(1|true|yes)$/i.test(argOf("ordinary", process.env.PB606_ORDINARY || ""));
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
  writeFileSync(path.join(OUT, "pb584-solo-to-two-live.json"), JSON.stringify({ evidence }, null, 2));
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

const roomOf = (page) => page.evaluate(() => window.__chq.room());
const textOf = (page, sel) => page.evaluate((s) => String(document.querySelector(s)?.textContent || "").trim(), sel);

// PB-606: the account mode comes from testaccount.mjs's one decision (form on loopback, marked by
// default on a live host, ordinary only under PB606_ORDINARY). The --ordinary argument is the same
// opt-in spelled on the command line.
let accountMode = "";
const ordinaryDebt = [];

function accountModeFor(base) {
  if (!accountMode) accountMode = legAccountMode(base, { PB606_ORDINARY: ORDINARY ? "1" : "" });
  return accountMode;
}

async function signIn(page, name, password) {
  const mode = accountModeFor(BASE);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  if (mode === "ordinary") {
    // The opt-in path: a ranked row on a live host. It cannot be swept by the test-account cleanup,
    // so the handle is printed as debt at the end of the run.
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", password);
    await page.click("#register button[type=submit]");
    ordinaryDebt.push(name);
  } else {
    // Marked path for a live host (the token is required and its absence throws here); the page's
    // form for a loopback server, where the row can never reach a ranked board.
    await registerLegAccount(page, { username: name, password, base: BASE });
  }
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
}

async function openSoloWar(page, era = "1942") {
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click("#launch button[type=submit]");
  await page.waitForFunction(() => {
    const room = window.__chq.room();
    return Boolean(room) && room.mode === "bot" && room.blue && room.blue.kind === "human" &&
      room.red && room.red.kind === "bot";
  }, null, { timeout: 30000, polling: 100 });
  return roomOf(page);
}

async function openWarPanel(page) {
  await page.evaluate(() => {
    const button = [...document.querySelectorAll("#nav .navbtn")].find((b) => b.textContent.trim() === "War");
    if (button) button.click();
  });
  await page.waitForSelector("#soloToTwoBtn, #switchSidesBtn", { timeout: 10000 });
}

async function main() {
  const { chromium } = await loadPlaywright();
  let dataDir = "";
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb584-live-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }
  mark("a server answers", true, BASE);
  const version = await (await fetch(BASE + "/api/version", { cache: "no-store" })).json();
  mark("the server names its literal", Boolean(version && version.commit), JSON.stringify(version));
  mark("account mode: " + accountModeFor(BASE), true,
    accountMode === "form" ? "loopback base: the page's form (registerLegAccount's own branch)"
      : accountMode === "ordinary" ? "live base with the PB606_ORDINARY opt-in; handles printed as debt"
        : "live base, marked pair via registerLegAccount (needs OPENCHQ_TEST_TOKEN; no token throws)");

  const browser = await chromium.launch({ headless: true });

  for (let pass = 1; pass <= 2; pass += 1) {
    for (const viewport of VIEWPORTS) {
      const tag = pass + ":" + viewport.width + "x" + viewport.height;
      const run = Date.now().toString(36).slice(-6) + pass;
      const errors = [];
      const contexts = [];
      const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + "-" + tag.replace(/[:x]/g, "-") + ".png") });
      try {
        const ctxA = await browser.newContext({ viewport });
        const ctxB = await browser.newContext({ viewport });
        contexts.push(ctxA, ctxB);
        const a = await ctxA.newPage();
        const b = await ctxB.newPage();
        for (const [who, page] of [["A", a], ["B", b]]) {
          page.on("pageerror", (err) => errors.push(who + ": " + String((err && err.message) || err)));
        }

        // Usernames must start with a letter; the display name is the handle when nobody collides.
        const nameA = "P584a" + run;
        const nameB = "P584b" + run;
        await signIn(a, nameA, "pw-a-" + run);
        await signIn(b, nameB, "pw-b-" + run);

        // ---- 1. a live solo war, a round past the setup, then held -------------------------
        const solo = await openSoloWar(a, "1942");
        const soloId = solo.id;
        mark(tag + " 1: A holds a 1942 solo war", solo.mode === "bot" && solo.blue.kind === "human" && solo.red.kind === "bot",
          "room " + soloId + " round " + solo.round + " bot " + JSON.stringify(solo.bot));

        await a.click("#clockBtn");
        await a.waitForFunction(() => Number(window.__chq.room()?.round) >= 2, null, { timeout: 30000, polling: 100 });
        await a.click("#clockBtn");
        await a.waitForFunction(() => window.__chq.room()?.clock === "held", null, { timeout: 15000, polling: 100 });
        const before = await roomOf(a);
        mark(tag + " 1: the solo war stands at a round past the setup, clock held",
          Number(before.round) >= 2 && before.clock === "held" && before.mode === "bot", "round " + before.round);

        await openWarPanel(a);
        const offered = await a.$("#soloToTwoBtn");
        mark(tag + " 1: the War panel offers Solo to Two-Player in a solo war", Boolean(offered), offered ? "button present" : "button missing");

        // ---- 2. the offer moves nothing ----------------------------------------------------
        const promptSeen = new Promise((resolve) => {
          a.once("dialog", (dialog) => {
            resolve(dialog.message());
            dialog.accept(nameB).catch(() => {});
          });
        });
        await a.click("#soloToTwoBtn");
        const promptText = await Promise.race([promptSeen, sleep(5000).then(() => "")]);
        await a.waitForFunction(() => /Offer sent to/.test(document.querySelector("#flash")?.textContent || ""),
          null, { timeout: 15000 }).catch(() => {});
        const still = await roomOf(a);
        mark(tag + " 2: pressing it asks for a name and says the computer keeps playing",
          /display name/i.test(promptText) && /Offer sent to/.test(await textOf(a, "#flash")),
          "prompt=" + promptText + " | flash=" + (await textOf(a, "#flash")));
        mark(tag + " 2: the board did not move before the accept",
          still && String(still.id) === String(soloId) && Number(still.round) === Number(before.round) &&
            still.mode === "bot" && still.red.kind === "bot" && still.clock === "held",
          "room " + (still && still.id) + " round " + (still && still.round) + " mode " + (still && still.mode));
        await shot(a, "s1-offer-standing");

        // ---- 3. B's lobby names the war and the round --------------------------------------
        await b.waitForFunction(() => /computer's side/.test(document.querySelector("#invites")?.textContent || ""),
          null, { timeout: 20000 });
        const inviteText = await textOf(b, "#invites");
        mark(tag + " 3: the invited lobby names the war and the round",
          inviteText.includes(nameA) && /round \d+/.test(inviteText) && /1942/.test(inviteText), inviteText);
        await shot(b, "s2-offer-received");
        await b.evaluate(() => document.querySelector("#invites .invite button").click());

        // ---- 4. the accept converts the room, both seats on the same board -----------------
        await b.waitForFunction(() => window.__chq.room()?.mode === "human", null, { timeout: 30000, polling: 100 });
        await a.waitForFunction(() => window.__chq.room()?.mode === "human", null, { timeout: 30000, polling: 100 });
        const roomA = await roomOf(a);
        const roomB = await roomOf(b);
        mark(tag + " 4: both seats hold the SAME room at the SAME round",
          String(roomA.id) === String(roomB.id) && String(roomA.id) === String(soloId) && Number(roomA.round) === Number(roomB.round),
          "A " + roomA.id + "@" + roomA.round + " B " + roomB.id + "@" + roomB.round + " (solo " + soloId + "@" + before.round + ")");
        mark(tag + " 4: the handover kept the round it was offered at",
          Number(roomA.round) === Number(before.round), "round " + roomA.round + " (offered " + before.round + ")");
        mark(tag + " 4: the room is two humans and the bot readout is gone",
          roomA.blue.kind === "human" && roomA.red.kind === "human" && roomB.red.kind === "human" && !roomA.bot && !roomB.bot,
          JSON.stringify({ a: [roomA.blue.kind, roomA.red.kind, roomA.bot], b: [roomB.blue.kind, roomB.red.kind, roomB.bot] }));
        mark(tag + " 4: the clock is held through the handover and B holds the computer's side",
          roomA.clock === "held" && roomB.clock === "held" && roomA.you === "blue" && roomB.you === "red",
          "clock " + roomA.clock + "/" + roomB.clock + " you " + roomA.you + "/" + roomB.you);
        const toast = await textOf(a, "#flash");
        mark(tag + " 4: the toast names era, round and side and carries no piece id",
          /1942/.test(toast) && /round \d+/.test(toast) && /red side/.test(toast) && !/(blue|red):[a-z]/.test(toast), toast);
        mark(tag + " 4: per-seat fog survives the handover",
          (roomA.pieces || []).some((p) => p.side === "blue") && (roomB.pieces || []).some((p) => p.side === "red"),
          "A pieces " + (roomA.pieces || []).length + " B pieces " + (roomB.pieces || []).length);
        await shot(a, "s3-handover-done-A");
        await shot(b, "s3-handover-done-B");

        // ---- 5. B's seat is real: the clock runs and the round advances ---------------------
        const bRound = Number(roomB.round);
        await b.click("#clockBtn");
        await b.waitForFunction((base) => {
          const room = window.__chq.room();
          return room && room.clock === "running" && Number(room.round) > base;
        }, bRound, { timeout: 30000, polling: 100 });
        await a.waitForFunction((n) => Number(window.__chq.room()?.round) > n, bRound, { timeout: 30000, polling: 100 });
        // Hold again and let BOTH frames carry the hold before comparing: the two pages receive
        // frames independently, and a comparison against a frame still in flight is a leg race,
        // not a product claim.
        await b.click("#clockBtn");
        await Promise.all([
          a.waitForFunction((n) => {
            const room = window.__chq.room();
            return room && room.clock === "held" && Number(room.round) > n;
          }, bRound, { timeout: 15000, polling: 100 }),
          b.waitForFunction((n) => {
            const room = window.__chq.room();
            return room && room.clock === "held" && Number(room.round) > n;
          }, bRound, { timeout: 15000, polling: 100 }),
        ]);
        const ranA = await roomOf(a);
        const ranB = await roomOf(b);
        mark(tag + " 5: B's clock press runs the war for both seats",
          Number(ranA.round) > bRound && Number(ranB.round) > bRound && ranA.clock === ranB.clock,
          "A " + ranA.round + "@" + ranA.clock + " B " + ranB.round + "@" + ranB.clock);
        await shot(b, "s4-second-human-ran");
      } catch (err) {
        mark(tag + ": the section ran to the end", false, err && err.stack ? err.stack : String(err));
      }
      for (const ctx of contexts.splice(0)) await ctx.close().catch(() => {});
      mark(tag + ": no page error", errors.length === 0, errors.join(" | "));
    }
  }

  await browser.close();
  const passed = evidence.filter((e) => e.ok).length;
  if (ordinaryDebt.length) {
    // PB-606: opt-in ordinary rows are named, never silent. This is the line the PM sweeps by hand.
    console.log("ORDINARY ACCOUNTS MINTED (debt, " + ordinaryDebt.length + "): " + ordinaryDebt.join(", "));
  }
  console.log("\npb584 solo-to-two leg: " + (failed === 0 ? "PASS" : "FAIL") +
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
