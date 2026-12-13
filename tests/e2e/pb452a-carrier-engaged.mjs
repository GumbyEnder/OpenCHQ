// PB-452a page leg: the two submarine crisis lines, read off a real page with a real socket.
//
//   "Enemy sub spotted"    - the exe's "Enemy sub spotted in the " (exe_strings.txt:255), manual
//                            p.19 l.504. The sea half is PB-455's; the port prints the part it can
//                            prove and no guessed region.
//   "Our carrier engaged"  - the exe's "Our carrier engaged in the " (exe_strings.txt:450), manual
//                            p.44 l.1280 ("an enemy sub, not yet spotted, has been detected
//                            somewhere in the area").
//
// The node leg (web/test/nodes/pb452a_carrier.mjs) proves the producer on a real board. This leg
// proves the browser half: the lines reach the seat's Log, they carry their tags, the crisis strip
// names the carrier warning, and the Message Level control hides BOTH at 2/1/0 and brings them back
// at 3 with no reload (AC3).
//
//   node tests/e2e/pb452a-carrier-engaged.mjs                 # own server from this tree
//   node tests/e2e/pb452a-carrier-engaged.mjs --url=<base>    # a running server (staging half is
//                                                             # skipped: it writes the room row)
//
// The staging half is PB-283's: a two-human 1942 room is created through the invite/accept flow,
// the server is stopped, and the stored match gets one blue carrier and one red submarine two cells
// apart (inside the sub's own fire range). Both pieces carry `lastShotRound: -1`, so the pair is DUE
// and the first tick is a real exchange - PB-761 moved the carrier warning onto the exchange trigger
// (decompiled.c 7123/7126), so contact alone no longer raises it. Their 9999 strength keeps the
// exchange from sinking either piece while the leg runs.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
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
const OUT = evidenceDir("pb452a-carrier-engaged", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === undefined ? "" : " - " + detail));
  writeFileSync(path.join(OUT, "pb452a-carrier-engaged.json"), JSON.stringify({ base: BASE, evidence }, null, 2));
}

const CARRIER = "blue:stage:carrier:0";
const SUB = "red:stage:submarine:0";
const CARRIER_CELL = { x: 150, y: 60 };
const SUB_CELL = { x: 152, y: 60 };

let BASE = GIVEN;
let child = null;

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

async function stopServer() {
  if (!child) return;
  const dying = child;
  child = null;
  await new Promise((resolve) => {
    dying.once("exit", resolve);
    dying.kill();
    setTimeout(resolve, 4000);
  });
  await sleep(250);
}

async function signIn(page, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
}

const seatRoom = (page) => page.evaluate(() => window.__chq.room());

async function waitForSeat(page, roomId) {
  await page.waitForFunction((id) => {
    const room = window.__chq.room();
    return room && String(room.id) === String(id);
  }, roomId, { timeout: 25000, polling: 100 });
  await sleep(300);
}

// One carrier and one sub, two cells apart, with the pair's shot clock DUE (`lastShotRound: -1`), so
// the first tick after the restart is a real exchange: PB-761 made the warning an exchange, not
// proximity, so a parked clock would now stage a silent room. Both pieces carry 9999 strength so the
// room can keep ticking at speed 6 through the whole leg without sinking either of them. Anything
// else in the stored match (sites, seats, lanes) is left alone.
function stageRoom(dataDir, roomId) {
  const db = new DatabaseSync(path.join(dataDir, "openchq.sqlite"));
  try {
    const row = db.prepare("SELECT state FROM rooms WHERE id = ?").get(roomId);
    if (!row) throw new Error("the room row is missing: " + roomId);
    const state = JSON.parse(row.state);
    if (!state.match) throw new Error("the room row has no match to stage");
    const piece = (id, side, kind, x, y) => ({
      id, side, domain: "sea", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
      shots: 0, strength: 9999, maxStrength: 9999, credit: 0, transport: false, lastShotRound: -1,
    });
    state.match.pieces = [
      piece(CARRIER, "blue", "carrier", CARRIER_CELL.x, CARRIER_CELL.y),
      piece(SUB, "red", "submarine", SUB_CELL.x, SUB_CELL.y),
    ];
    state.match.round = 0;
    state.match.sightSeen = {};
    state.match.over = false;
    state.clock = "running";
    state.speed = 6;
    state.log = { blue: [], red: [] };
    state.tickedAt = Date.now();
    // rooms.loadRooms() always restores a room PAUSED unless the row is the deploy-resume shape
    // (state.resume + row.clock = running). This leg stages the deploy path on purpose: the clock
    // has to advance without a player pressing run, or the warning would never be produced.
    state.resume = true;
    db.prepare("UPDATE rooms SET state = ?, clock = 'running' WHERE id = ?").run(JSON.stringify(state), roomId);
    const readBack = JSON.parse(db.prepare("SELECT state FROM rooms WHERE id = ?").get(roomId).state);
    return (readBack.match.pieces || []).map((p) => p.id);
  } finally {
    db.close();
  }
}

const painted = (page) => page.evaluate(() => [...document.querySelectorAll("#roundLog li")].map((li) => ({
  tag: li.dataset.tag || null,
  text: (li.textContent || "").trim(),
})));
const stripText = (page) => page.evaluate(() => {
  const el = document.getElementById("crisisText");
  const line = document.getElementById("crisisLine");
  if (!line || line.classList.contains("hidden")) return "";
  return el ? (el.textContent || "").trim() : "";
});
const readout = (page) => page.evaluate(() => {
  const el = document.getElementById("msgLevelReadout");
  return el ? (el.textContent || "").trim() : null;
});
async function clickLevel(page) {
  await page.click("#msgLevelBtn");
  await sleep(260);
}

async function openLog(page) {
  for (let i = 0; i < 40; i += 1) {
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll(".navbtn")].find((b) => /^log$/i.test((b.textContent || "").trim()));
      if (btn) btn.click();
    });
    await sleep(300);
    if (await page.$("#roundLog")) return true;
    await page.keyboard.press("Escape");
  }
  return false;
}

async function main() {
  const { chromium } = await loadPlaywright();
  const port = await freePort();
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb452a-"));
  BASE = "http://127.0.0.1:" + port;
  await startServer(port, dataDir);
  mark("a local server answers", true, BASE + " data=" + dataDir);

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const tag = Date.now().toString(36).slice(-6);
  const blueName = "CarBlue" + tag;
  const redName = "CarRed" + tag;
  const ctxBlue = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxRed = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const blue = await ctxBlue.newPage();
  const red = await ctxRed.newPage();
  const pageErrors = [];
  blue.on("pageerror", (err) => pageErrors.push("blue: " + String(err)));
  red.on("pageerror", (err) => pageErrors.push("red: " + String(err)));

  await signIn(blue, blueName, "pw-blue-" + tag);
  await signIn(red, redName, "pw-red-" + tag);
  await blue.selectOption('#launch select[name="era"]', "1942");
  await blue.selectOption('#launch select[name="side"]', "blue");
  await blue.waitForSelector("li.person", { timeout: 25000 });
  await blue.evaluate((name) => {
    const row = [...document.querySelectorAll("li.person")].find((li) => li.textContent.includes(name));
    row.querySelector("button").click();
  }, redName);
  await red.waitForSelector("#invites .invite button", { timeout: 25000 });
  await red.evaluate(() => document.querySelector("#invites .invite button").click());
  await blue.waitForFunction(() => window.__chq.room() && window.__chq.room().red && window.__chq.room().red.kind === "human",
    null, { timeout: 25000, polling: 100 });
  const roomId = await blue.evaluate(() => window.__chq.room().id);
  await waitForSeat(red, roomId);
  mark("a real two-human 1942 room exists", true, "room " + roomId);

  // ---- stage the contact and let the clock run ------------------------------------------------
  await stopServer();
  const ids = stageRoom(dataDir, roomId);
  mark("the stored room carries the carrier and the submarine", ids.includes(CARRIER) && ids.includes(SUB), ids.join(","));
  await startServer(port, dataDir);
  await blue.goto(BASE, { waitUntil: "domcontentloaded" });
  await waitForSeat(blue, roomId);

  const frame = await seatRoom(blue);
  mark("the restarted server ticks the staged room", String(frame.clock) === "running", "clock " + frame.clock + " speed " + frame.speed);

  // The seat's OWN buffer carries both lines: the carrier warning and the sub sighting, this round.
  // PB-566: read window.__chq.log(), never room().log - a delta round carries no log array, so a
  // room().log read goes blind after round 1 (the PB-226 trap).
  await blue.waitForFunction(() => {
    const lines = window.__chq.log() || [];
    return lines.some((line) => line.text === "Our carrier engaged") && lines.some((line) => line.text === "Enemy sub spotted");
  }, null, { timeout: 30000, polling: 100 });
  const seatLog = await blue.evaluate(() => window.__chq.log() || []);
  const carrierLine = seatLog.find((line) => line.text === "Our carrier engaged");
  const subLine = seatLog.find((line) => line.text === "Enemy sub spotted");
  mark("the seat's log carries \"Our carrier engaged\"", Boolean(carrierLine), JSON.stringify(carrierLine || null));
  mark("the carrier warning is tagged \"engaged\" and sits on the carrier's own cell",
    Boolean(carrierLine) && carrierLine.tag === "engaged" && Number(carrierLine.x) === CARRIER_CELL.x && Number(carrierLine.y) === CARRIER_CELL.y,
    JSON.stringify(carrierLine || null));
  mark("the sub sighting reads \"Enemy sub spotted\" with no place clause",
    Boolean(subLine) && !/\d/.test(String(subLine.text)) && subLine.tag === "spotted", JSON.stringify(subLine || null));

  // ---- the page: the Log list and the crisis strip ---------------------------------------------
  const opened = await openLog(blue);
  mark("the Log dialogue opened", opened, opened ? "#roundLog present" : "no #roundLog after 40 tries");
  const at3 = await painted(blue);
  const engaged3 = at3.filter((line) => line.tag === "engaged");
  mark("the Log paints the carrier warning at level 3", engaged3.length === 1 && engaged3[0].text.includes("Our carrier engaged"),
    JSON.stringify(engaged3));
  mark("the Log paints the sub sighting at level 3", at3.some((line) => line.tag === "spotted" && line.text.includes("Enemy sub spotted")),
    JSON.stringify(at3.filter((line) => line.tag === "spotted")));
  const strip3 = await stripText(blue);
  mark("the crisis strip names the carrier warning at level 3", /Our carrier engaged/.test(strip3), JSON.stringify(strip3));

  // ---- the level control: 3 -> 2 -> 1 -> 0 -> 3 ------------------------------------------------
  await clickLevel(blue);
  mark("the control reaches level 2", (await readout(blue)) === "Msg 2", String(await readout(blue)));
  let lines2 = await painted(blue);
  mark("level 2 hides the carrier warning", !lines2.some((line) => line.tag === "engaged"), JSON.stringify(lines2.filter((l) => l.tag)));
  mark("level 2 hides the sub sighting", !lines2.some((line) => line.tag === "spotted"), JSON.stringify(lines2.filter((l) => l.tag)));
  mark("the crisis strip drops the hidden warning at level 2", !/Our carrier engaged/.test(await stripText(blue)), JSON.stringify(await stripText(blue)));
  mark("level 2 keeps untagged news", lines2.some((line) => !line.tag), String(lines2.length) + " painted lines");

  await clickLevel(blue);
  await clickLevel(blue);
  mark("the control reaches level 0", (await readout(blue)) === "Msg 0", String(await readout(blue)));
  const lines0 = await painted(blue);
  mark("level 0 paints no tagged warning at all", !lines0.some((line) => line.tag), JSON.stringify(lines0.filter((l) => l.tag)));
  mark("level 0 still paints untagged news", lines0.some((line) => !line.tag), String(lines0.length) + " painted lines");

  await clickLevel(blue);
  mark("the control returns to level 3", (await readout(blue)) === "Msg 3", String(await readout(blue)));
  const back = (await painted(blue)).filter((line) => line.tag === "engaged");
  mark("back at 3 the SAME carrier warning is painted again with no reload",
    back.length === 1 && back[0].text.includes("Our carrier engaged"), JSON.stringify(back));

  mark("the pages report no error", pageErrors.length === 0, pageErrors.join(" | ") || "none");
  await ctxRed.close();
  await ctxBlue.close();
  await browser.close();
  await stopServer();
}

try {
  await main();
} catch (err) {
  mark("the leg reached its summary", false, String(err && err.message ? err.message : err));
}
const summary = "PB-452a carrier engaged: " + evidence.filter((r) => r.ok).length + " passed / " + failed +
  " failed / " + evidence.length + " checks";
console.log(summary);
writeFileSync(path.join(OUT, "pb452a-carrier-engaged.json"), JSON.stringify({ base: BASE, summary, evidence }, null, 2));
await stopServer();
process.exit(failed ? 1 : 0);
