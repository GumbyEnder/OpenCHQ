// PB-437 live/loopback leg: the lobby never shows a player anything owned by a test account.
//
// The PM read a gold, bordered row named "e2e-pb409-x4edko5" in a signed-in lobby, between the
// side text and War films. That gap holds #people, and `busy` draws in --gold while the account's
// seat is in a match - so the row was a live leg's throwaway account, listed to everybody because
// the lobby read presence out of the socket map and never asked users.is_test.
//
// Rows, all read from the real page:
//   (a) a marked test account, idle, is in no ordinary player's #people;
//   (b) the same account IN A MATCH (the gold/busy state the PM photographed) is still absent;
//   (c) PB-604: a marked account is never handed a player it cannot invite - there is no such row
//       to click, the list says "nobody else is online", and no invite row lands on the player;
//   (d) after the leg's page closes, the server holds no socket for it (debug census) and the
//       player's lobby is still clean - the "removed at the end, pass or fail" row;
//   (e) no "e2e-" text anywhere in #lobby at 1280x800, and zero page errors on both pages.
//
// Loopback (no --url): the leg starts its own server with OPENCHQ_DEBUG=1 and the fixture token, and
// registers BOTH accounts - the leg's marked account through the token path, the player through the
// page's own form, which is legal only because that store is a throwaway data dir (PB-424).
//
//   node tests/e2e/pb437-lobby-clean.mjs
//   node tests/e2e/pb437-lobby-clean.mjs --url=<base>     # live: marked viewer, no player account
//
// A live run cannot mint an ordinary account (PB-422), so on --url the player half is UNPROBED with
// that reason printed - never turned green by signing in a second throwaway.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { LOCAL_TEST_TOKEN, liveTestToken, registerTestAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb437-lobby", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let BASE = GIVEN;
let child = null;
const rows = [];
let failed = 0;
let unprobed = 0;
function save() {
  writeFileSync(path.join(OUT, "pb437-lobby.json"), JSON.stringify({ base: BASE, checks: rows }, null, 2));
}
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === "" ? "" : " :: " + detail));
  save();
  return Boolean(ok);
}
function uncovered(label, detail = "") {
  unprobed += 1;
  rows.push({ ok: null, label, detail });
  console.log("UNPROBED " + label + (detail === "" ? "" : " :: " + detail));
  save();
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

const LOBBY_TEXT = (page) => page.evaluate(() => {
  const lobby = document.getElementById("lobby");
  const people = document.getElementById("people");
  const invites = document.getElementById("invites");
  const personRows = [...document.querySelectorAll("#people li.person")].map((li) => ({
    text: (li.innerText || "").replace(/\s+/g, " ").trim(),
    name: (li.querySelector("span")?.textContent || "").trim(),
    gold: li.querySelector("span.busy") ? getComputedStyle(li.querySelector("span")).color : null,
  }));
  return {
    lobby: lobby ? (lobby.innerText || "").replace(/\s+/g, " ").trim() : "",
    people: people ? (people.innerText || "").replace(/\s+/g, " ").trim() : "",
    invites: invites ? (invites.innerText || "").replace(/\s+/g, " ").trim() : "",
    personRows,
    viewport: [window.innerWidth, window.innerHeight],
  };
});

async function main() {
  const { chromium } = await loadPlaywright();
  const live = Boolean(BASE);
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb437-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        OPENCHQ_WEB_HOST: "127.0.0.1",
        OPENCHQ_WEB_PORT: String(port),
        OPENCHQ_WEB_DATA: dataDir,
        OPENCHQ_TEST_TOKEN: LOCAL_TEST_TOKEN,
        OPENCHQ_DEBUG: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (data) => process.stderr.write("[server] " + data));
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    let up = false;
    while (Date.now() - started < 20000) {
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) { up = true; break; }
      } catch {}
      await sleep(100);
    }
    mark(up, "a local server answers on its own port", BASE);
  } else {
    mark(true, "using the given host", BASE);
  }
  const version = await fetch(BASE + "/api/version").then((res) => res.json()).catch(() => null);
  console.log("  build " + JSON.stringify(version));

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const stamp = Math.random().toString(36).slice(2, 9);
  const legName = "e2e-pb437-" + stamp;
  const playerName = "Player" + stamp.slice(0, 5);
  const pageErrors = [];
  let leg = null;
  let player = null;

  try {
    // ---- the leg's account: a marked test account, exactly the kind a live leg registers -------
    leg = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    leg.on("pageerror", (err) => pageErrors.push("leg: " + String(err)));
    // The lobby refuses to start a match while a native confirm is open, and Quit asks one.
    leg.on("dialog", (dialog) => dialog.accept().catch(() => {}));
    await leg.goto(BASE, { waitUntil: "domcontentloaded" });
    await leg.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    // The marker comes from the TOKEN path in both modes: a loopback server holds its own fixture
    // token, and a live host holds the deploy's secret. The page's own form would mint an ordinary
    // account, which is the one thing this leg must not be.
    const token = live ? liveTestToken() : LOCAL_TEST_TOKEN;
    if (!token) throw new Error("pb437: no test token for " + BASE + " (set OPENCHQ_TEST_TOKEN)");
    await registerTestAccount(leg, { username: legName, password: "pw-" + stamp + stamp, token });
    console.log("  leg account " + legName + " registered through the token path");
    await leg.reload({ waitUntil: "domcontentloaded" });
    await leg.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await leg.waitForSelector("#play:not(.hidden)", { timeout: 25000 });

    // ---- the player: an ordinary account at 1280x800 (loopback only) --------------------------
    if (!live) {
      player = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      player.on("pageerror", (err) => pageErrors.push("player: " + String(err)));
      await player.goto(BASE, { waitUntil: "domcontentloaded" });
      await player.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
      await player.fill("#register input[name=username]", playerName);
      await player.fill("#register input[name=password]", "pw-" + stamp + "player");
      await player.click("#register button[type=submit]");
      await player.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
      await sleep(600);
      const at = await LOBBY_TEXT(player);
      mark(at.viewport[0] === 1280 && at.viewport[1] === 800, "the player signs in at 1280x800",
        JSON.stringify(at.viewport));
      mark(!/e2e-/i.test(at.lobby), "an idle test account is not in the player's lobby", at.people);
      mark(/nobody else is online/i.test(at.people), "the player's People list says nobody else is online", at.people);
      writeFileSync(path.join(OUT, "player-idle.png"), await player.screenshot());
    } else {
      uncovered("an ordinary account reads the lobby", "a live host cannot mint a non-test account (PB-422)");
    }

    // ---- (b) the leg takes a seat: the gold, busy row the PM photographed ----------------------
    await leg.selectOption('#launch select[name="era"]', "1986");
    await leg.selectOption('#launch select[name="side"]', "blue");
    await leg.click("#launch button[type=submit]");
    await leg.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    const inMatch = await leg.evaluate(() => Boolean(window.__chq.room()));
    mark(inMatch, "the test account opens a 1986 war (its seat is busy)");

    if (player) {
      await sleep(800);
      const busy = await LOBBY_TEXT(player);
      const gold = busy.personRows.filter((row) => row.name && /e2e-/i.test(row.name));
      mark(gold.length === 0, "a busy test account is not in the player's People list", JSON.stringify(busy.personRows));
      mark(!/e2e-/i.test(busy.lobby), "no e2e- text in the player's lobby while the leg holds a seat");
      writeFileSync(path.join(OUT, "player-leg-busy.png"), await player.screenshot());
    }

    // ---- (c) a marked account is never handed a player it cannot invite (PB-604) ---------------
    if (player) {
      // Back to the lobby first: an invitation is a lobby act, and the server refuses a seated sender.
      // Quit asks a native confirm, which the page handler above accepts.
      await leg.click("#quitBtn");
      await leg.waitForFunction(() => !document.body.classList.contains("in-match"), null, { timeout: 20000 });
      await sleep(600);
      const seen = await LOBBY_TEXT(leg);
      // PB-604: this arm used to click the player's row and grade the offline refusal. The list is
      // symmetric now, so there is no such row: a marked account is never shown a player it cannot
      // invite, and the button that could only fail is gone. That is the stronger claim, and it is
      // what keeps a page from announcing an account the same server will answer "not online".
      // The refusal on the wire (a leg naming a player) stays pinned by
      // web/test/nodes/pb437_lobby_test_names.mjs arm (c) and pb604_listed_is_invitable.mjs arm (e).
      const row = seen.personRows.find((item) => item.name === playerName);
      mark(!row, "a test account is not handed a player it cannot invite", JSON.stringify(seen.personRows));
      mark(/nobody else is online/i.test(seen.people), "the test account's People list offers no ordinary player", seen.people);
      await sleep(400);
      const after = await LOBBY_TEXT(player);
      mark(after.invites === "", "no invite row reached the player", after.invites);
    } else {
      uncovered("a test account's People list is honest about what it can invite", "no player account on this host");
    }

    // ---- (d) the leg goes away: the lobby object is removed, pass or fail ----------------------
    await leg.close().catch(() => {});
    leg = null;
    await sleep(900);
    if (!live) {
      // PB-440: the census is flag AND a test credential now, so the leg sends the same
      // secret its own server was started with.
      const census = await fetch(BASE + "/api/debug/presence",
        { headers: { "x-openchq-test-account": process.env.OPENCHQ_TEST_TOKEN || LOCAL_TEST_TOKEN } })
        .then((res) => (res.ok ? res.json() : null)).catch(() => null);
      if (!census || !Array.isArray(census.online)) {
        uncovered("the leg's socket is gone from the server", "no debug presence census on this host");
      } else {
        const held = census.online.filter((rowItem) => /e2e-pb437-/i.test(String(rowItem.account)));
        mark(held.length === 0, "the leg's socket is gone from the server", JSON.stringify(census.online));
      }
      if (player) {
        const after = await LOBBY_TEXT(player);
        mark(after.invites === "" && !/e2e-/i.test(after.lobby), "the player's lobby is still clean after the leg exits",
          JSON.stringify({ people: after.people, invites: after.invites }));
      }
    } else {
      uncovered("the leg's socket is gone from the server", "debug is off on a deployed host");
    }

    mark(pageErrors.length === 0, "zero page errors", pageErrors.slice(0, 2).join(" | ") || "none");
    writeFileSync(path.join(OUT, "pb437-lobby.json"), JSON.stringify({ base: BASE, build: version, checks: rows }, null, 2));
    console.log("\nPB437_LOBBY " + (failed ? "FAIL" : "OK") + " — " + (rows.length - failed - unprobed) + " pass / " +
      failed + " fail / " + unprobed + " unprobed");
    console.log("  evidence " + OUT);
  } finally {
    if (leg) await leg.close().catch(() => {});
    if (player) await player.close().catch(() => {});
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("PB437_LOBBY FAIL — " + String((err && err.stack) || err));
  process.exit(1);
});
