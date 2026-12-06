// PB-604 page leg: two ORDINARY browser sessions, the lobby invite and the Solo to Two-Player
// handover, end to end.
//
//   node tests/e2e/pb604-invite-handover-live.mjs                       # own server, page-form accounts
//   node tests/e2e/pb604-invite-handover-live.mjs --url=<local>        # a running loopback server
//   PB604_ORDINARY=1 node tests/e2e/pb604-invite-handover-live.mjs --url=<live host>
//
// What is graded, in one pass at 1280x800 (PM 13537 is the card):
//   1. B is in A's People list with a name and an Invite button, and the server accepts the invite
//      A's button sends; B's lobby shows the row and the invite names the era.
//   2. B declines; A opens a 1942 solo war and the War panel offers Solo to Two-Player.
//   3. A names B; B's lobby names the war and the round; B accepts; both pages land in the SAME
//      room at the SAME round, mode human, B holding the side the computer had.
//   4. Zero page errors.
//
// WHY THE LIVE RUN IS OPT-IN. Both accounts are registered through the page's own form, i.e. as
// ordinary (unmarked) accounts - the only way to grade what a player sees. PB-424 forbids a standing
// leg from minting unmarked accounts on a deployed host: such a row shows in a real player's People
// list while it is connected and can never be cleaned up by the marker. So a --url run against a
// non-loopback host refuses to start unless PB604_ORDINARY=1 is set on purpose, and it prints the
// exact handles it minted so the record names the debt. The loopback arm needs no flag: that data
// dir is throwaway.
//
// The marked/invite rule itself is pinned without a browser by
// web/test/nodes/pb604_listed_is_invitable.mjs; this leg grades the page a player actually uses.

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { isLoopback } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb604-invite-handover-live", argOf("out"));
const ORDINARY_LIVE = process.env.PB604_ORDINARY === "1";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evidence = [];
let failed = 0;
let unprobed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok: Boolean(ok), detail: detail === undefined ? "" : String(detail).slice(0, 900) });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + (detail === undefined ? "" : String(detail).slice(0, 300)));
  writeFileSync(path.join(OUT, "pb604-invite-handover.json"), JSON.stringify({ evidence }, null, 2));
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
    } catch {
      /* still booting */
    }
    await sleep(120);
  }
  throw new Error("the server did not answer on " + port);
}

const roomOf = (page) => page.evaluate(() => window.__chq.room());
const flashOf = (page) => page.evaluate(() => String(document.getElementById("flash")?.textContent || "").trim());
const peopleOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#people li.person")].map((li) => ({
      name: String(li.querySelector("span")?.textContent || "").trim(),
      button: li.querySelector("button") ? String(li.querySelector("button").textContent).trim() : "",
    }))
  );
const invitesOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#invites .invite")].map((li) => ({
      text: String(li.textContent || "").replace(/\s+/g, " ").trim(),
      buttons: [...li.querySelectorAll("button")].map((b) => String(b.textContent).trim()),
    }))
  );

async function signIn(page, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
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
  await page.waitForSelector("#soloToTwoBtn", { timeout: 10000 });
}

async function main() {
  if (GIVEN && !isLoopback(GIVEN) && !ORDINARY_LIVE) {
    console.error(
      "PB604_SKIP ordinary sessions on a live host need PB604_ORDINARY=1 (PB-424: a standing leg " +
        "must not mint unmarked accounts). The marked-pair live leg is " +
        "tests/e2e/pb584-solo-to-two-live.mjs; the server rule is pinned by " +
        "web/test/nodes/pb604_listed_is_invitable.mjs."
    );
    process.exit(2);
  }

  const { chromium } = await loadPlaywright();
  let dataDir = "";
  if (GIVEN) {
    BASE = GIVEN;
  } else {
    const port = await freePort();
    dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb604-leg-"));
    BASE = "http://127.0.0.1:" + port;
    await startServer(port, dataDir);
  }
  const version = await fetch(BASE + "/api/version", { cache: "no-store" }).then((res) => res.json()).catch(() => null);
  mark("a server answers and names its literal", Boolean(version && version.commit), JSON.stringify(version));

  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const stamp = Math.random().toString(36).slice(2, 8);
  const nameA = "PB604a" + stamp;
  const nameB = "PB604b" + stamp;
  console.log("  ordinary sessions: A=" + nameA + " B=" + nameB + (GIVEN ? "" : " (loopback)"));
  const errors = [];
  let ctxA = null;
  let ctxB = null;
  try {
    const viewport = { width: 1280, height: 800 };
    ctxA = await browser.newContext({ viewport });
    ctxB = await browser.newContext({ viewport });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    for (const [who, page] of [["A", a], ["B", b]]) {
      page.on("pageerror", (err) => errors.push(who + ": " + String((err && err.message) || err)));
    }
    a.on("dialog", (dialog) => dialog.accept(nameB).catch(() => {}));

    await signIn(a, nameA, "pw-a-" + stamp);
    await signIn(b, nameB, "pw-b-" + stamp);
    // The invite a People row sends names the era the launch form holds, so set it first.
    await a.selectOption('#launch select[name="era"]', "1942");

    // ---- 1. the People row, and the invite its own button sends -------------------------------
    const row = (await peopleOf(a)).find((item) => item.name === nameB);
    mark("1: B is in A's People list with an Invite button", Boolean(row) && /invite/i.test(row.button),
      JSON.stringify(await peopleOf(a)));
    if (!row || !/invite/i.test(row.button)) throw new Error("no invitable People row for " + nameB);
    await a.evaluate((wanted) => {
      const li = [...document.querySelectorAll("#people li.person")]
        .find((item) => String(item.querySelector("span")?.textContent || "").trim() === wanted);
      const button = li && li.querySelector("button");
      if (button) button.click();
    }, nameB);
    await a.waitForFunction((wanted) => new RegExp("Invite sent to " + wanted).test(document.getElementById("flash")?.textContent || ""),
      nameB, { timeout: 15000 }).catch(() => {});
    const sentFlash = await flashOf(a);
    mark("1: the invite is accepted for the name the list showed", new RegExp("Invite sent to " + nameB).test(sentFlash), sentFlash);
    await b.waitForFunction(() => document.querySelectorAll("#invites .invite").length > 0, null, { timeout: 15000 });
    const got = await invitesOf(b);
    mark("1: the invite row reaches B and names the era", got.length > 0 && /invited you/i.test(got[0].text) && /1942/.test(got[0].text),
      JSON.stringify(got));

    // The refusal sentence must never be what a click on a listed row produces.
    mark("1: no \"not online\" answer for a listed, idle peer", !/not online/i.test(sentFlash), sentFlash);

    // ---- 2. B declines; A opens a solo war ----------------------------------------------------
    await b.evaluate(() => {
      const li = document.querySelector("#invites .invite");
      const button = li && [...li.querySelectorAll("button")].find((item) => /decline/i.test(item.textContent));
      if (button) button.click();
    });
    await b.waitForFunction(() => document.querySelectorAll("#invites .invite").length === 0, null, { timeout: 15000 });
    const solo = await openSoloWar(a, "1942");
    mark("2: A holds a 1942 solo war", solo.mode === "bot" && solo.blue.kind === "human" && solo.red.kind === "bot",
      "room " + solo.id + " round " + solo.round);
    await openWarPanel(a);
    mark("2: the War panel offers Solo to Two-Player", Boolean(await a.$("#soloToTwoBtn")), "button present");

    // ---- 3. the handover, named by the same display name --------------------------------------
    const promptSeen = new Promise((resolve) => {
      a.once("dialog", (dialog) => {
        resolve(dialog.message());
        dialog.accept(nameB).catch(() => {});
      });
    });
    await a.click("#soloToTwoBtn");
    const promptText = await Promise.race([promptSeen, sleep(5000).then(() => "")]);
    mark("3: the handover prompt asks for the display name", /display name/i.test(promptText), promptText);
    await a.waitForFunction((wanted) => new RegExp("Offer sent to " + wanted).test(document.getElementById("flash")?.textContent || ""),
      nameB, { timeout: 15000 }).catch(() => {});
    const offerFlash = await flashOf(a);
    mark("3: the handover is accepted for the listed name", new RegExp("Offer sent to " + nameB).test(offerFlash), offerFlash);
    mark("3: no \"not online\" answer for the handover to a listed, idle peer", !/not online/i.test(offerFlash), offerFlash);
    await b.waitForFunction(() => /take the computer's side/i.test(document.querySelector("#invites")?.textContent || ""),
      null, { timeout: 15000 });
    const offer = await invitesOf(b);
    mark("3: B's lobby names the war and the round", offer.length > 0 && /1942 war, round \d+/i.test(offer[0].text), JSON.stringify(offer));
    await b.evaluate(() => {
      const li = document.querySelector("#invites .invite");
      const button = li && [...li.querySelectorAll("button")].find((item) => /accept/i.test(item.textContent));
      if (button) button.click();
    });
    await b.waitForFunction((id) => window.__chq.room() && String(window.__chq.room().id) === String(id), solo.id,
      { timeout: 20000, polling: 100 });
    const after = await roomOf(b);
    mark("3: both seats hold the SAME room", after && String(after.id) === String(solo.id), "B room " + (after && after.id) + " solo " + solo.id);
    mark("3: the room is two humans on the same round", after && after.mode === "human" && after.blue.kind === "human" &&
      after.red.kind === "human" && Number(after.round) === Number(solo.round),
      "mode " + (after && after.mode) + " round " + (after && after.round));
    mark("3: B holds the side the computer had", after && after.you === "red" && after.red.kind === "human", "you " + (after && after.you));
    const onA = await roomOf(a);
    mark("3: A's page converted with it", onA && String(onA.id) === String(solo.id) && onA.mode === "human" && onA.you === "blue",
      "room " + (onA && onA.id) + " mode " + (onA && onA.mode));

    mark("4: zero page errors", errors.length === 0, errors.join(" | "));
  } catch (err) {
    mark("the leg completed", false, err && err.message ? err.message : String(err));
  } finally {
    try {
      if (ctxA) await ctxA.close();
      if (ctxB) await ctxB.close();
      await browser.close();
    } catch {
      /* closing is not evidence */
    }
    if (child) child.kill("SIGTERM");
  }

  const summary = "pb604 invite+handover leg: " + (failed === 0 ? "PASS" : "FAIL") + " (" +
    (evidence.length - failed) + " passed, " + failed + " failed, " + unprobed + " unprobed) at " + BASE;
  console.log("\n" + summary + " — " + OUT);
  if (GIVEN && !isLoopback(GIVEN)) console.log("ORDINARY ACCOUNTS MINTED: " + nameA + " " + nameB);
  process.exit(failed === 0 && unprobed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("pb604 leg crashed: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});
