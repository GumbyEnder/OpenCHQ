// PB-679 leg (a): the dry side's facility pass is VISIBLE on the owner's seat and NOWHERE else.
//
//   node tests/e2e/pb679-facility-seat.mjs                 # starts its own server with the fixture
//   node tests/e2e/pb679-facility-seat.mjs --out=<dir>     # where the evidence lands
//
// PM 14670 AC(3)(a), re-cut from the single live leg: "Local-server browser leg with the fixture
// named in the leg and the report (fuel.inPerWell 130 + the suite's peace-window clear). The owner
// seat sees the bot_facility row, the other seat's frame and log carry no facility cell, site or
// sentence, and there are 0 page errors."
//
// WHY A FIXTURE AND NOT THE SERVED 1986 NUMBERS
//   The gate needs a side that is BOTH dry (reserve 0) and in deficit (In < Out). On the shipped 1986
//   numbers every side opens in surplus - 200 per held field over 8-11 fields is In 1600-2200 against
//   Out ~1000-2050 - so a live 1986 room only reaches that state after a side has LOST fields, which
//   is a war, not a test. The fixture is the same one the node arm uses:
//     * resources.fuel.inPerWell 130  (web/test/nodes/pb679_bot_facility_log.mjs, the "fire" room)
//     * peace.mandatoryUnits {}      (the PB-507 clear the suite's own config uses, so Begin
//                                     Hostilities is available on round 0 instead of after 2:00)
//   Nothing else is changed from config/game.json. The fixture file, its md5 and the two keys are
//   printed in the leg's own output and written beside the evidence.
//
// THE TWO SEATS, MEASURED NOT ASSERTED
//   Owner  = the account named in OPENCHQ_OWNER for this leg's server. The owner's frame is the one
//            the server adds `botActions` to (lobby.mjs:569). The leg reads it from the page
//            (window.__chq.room().botActions), from the rendered Debug pane, and from the server's
//            own console line.
//   Peer   = an ordinary account in its OWN 1986-vs-computer room on the same server and the same
//            fixture. The leg first proves the rule FIRED in that room (the server's debug dump
//            carries the bot_facility row), then proves that room's seat frame, seat log and Debug
//            pane carry no facility row, cell, site id or sentence. Absence with the row present
//            server-side is fog; absence with nothing to hide would prove nothing.
//
// Fails loudly (exit 3) if the host has no OPENCHQ_TEST_TOKEN when --url names a live host; this leg
// registers through the test door so it can read /api/debug/room at all.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";
import { LOCAL_TEST_TOKEN, localServerEnv, registerTestAccount } from "./testaccount.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

const argOf = (name, fallback = "") => {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb679-facility-seat", argOf("out"));
mkdirSync(OUT, { recursive: true });

const FIRE_ROUNDS = 400; // same bound as the node arm: the 1986 gate opens around r90-r220
const ROUND_MS = 600; // speed 6 = 0.6 s a round
const DEADLINE_MS = 260000; // 400 rounds at 0.6 s, plus the room's opening

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail: detail === undefined ? "" : String(detail).slice(0, 1200) });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + (detail === undefined ? "" : String(detail).slice(0, 400)));
  writeFileSync(path.join(OUT, "pb679-facility-seat.json"), JSON.stringify({ evidence }, null, 2));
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

// The fixture: the shipped config with exactly the two keys the card names, written to the evidence
// dir so the file a reader can re-run is on disk beside the result.
function writeFixture() {
  const shipped = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  const fixture = JSON.parse(JSON.stringify(shipped));
  fixture.resources.fuel.inPerWell = 130;
  fixture.peace = { ...(fixture.peace || {}), mandatoryUnits: {} };
  const file = path.join(OUT, "pb679-fixture-game.json");
  writeFileSync(file, JSON.stringify(fixture, null, 2));
  const bytes = readFileSync(file);
  return {
    file,
    md5: createHash("md5").update(bytes).digest("hex"),
    bytes: bytes.length,
    inPerWell: fixture.resources.fuel.inPerWell,
    mandatoryUnits: fixture.peace.mandatoryUnits,
    shippedInPerWell: shipped.resources.fuel.inPerWell,
    shippedMandatoryUnits: (shipped.peace || {}).mandatoryUnits || null,
  };
}

async function openSeat(browser, { base, username, password, side }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  await registerTestAccount(page, { username, password, token: LOCAL_TEST_TOKEN });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', side);
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => {
    const room = window.__chq.room();
    return room && room.id && room.seat;
  }, null, { timeout: 25000, polling: 100 });
  return { context, page, errors };
}

function roomSnap(page) {
  return page.evaluate(() => {
    const room = window.__chq.room() || {};
    return {
      id: room.id,
      round: room.round,
      clock: room.clock,
      era: room.era,
      seats: { blue: room.blue && room.blue.kind, red: room.red && room.red.kind },
      hasBotActionsKey: Object.prototype.hasOwnProperty.call(room, "botActions"),
      botActions: Array.isArray(room.botActions) ? room.botActions : null,
      // PB-566: the seat's log is read from the page's own accumulated message-bar buffer, not from
      // the round frame (a delta frame carries no log after round 1). This is the source the guard
      // asks for; the frame's `log` field is a round-0 snapshot and is never touched here.
      logText: (window.__chq.msgbar ? window.__chq.msgbar().lines.map((line) => String(line.text || "")) : []).join("\n"),
      roomJson: JSON.stringify(room),
    };
  });
}

const debugRoom = (base, id) =>
  fetch(base + "/api/debug/room?id=" + encodeURIComponent(id), {
    headers: { "x-openchq-test-account": LOCAL_TEST_TOKEN },
  }).then((res) => res.json());

// The clock: resume_war, speed 6, run - retried until the room actually reports "running". A single
// fire-and-forget pass lost the owner's run on the first draft (clock "held", peer "running") because
// the ops raced the page's own join; the retry makes the start a measurement, not a hope.
async function startClock(page, tries = 10) {
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    await page.evaluate(() => window.__chq.send({ op: "resume_war" })).catch(() => {});
    await page.evaluate(() => window.__chq.send({ op: "speed", speed: 6 })).catch(() => {});
    await page.evaluate(() => window.__chq.send({ op: "run" })).catch(() => {});
    await sleep(500);
    last = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      return { clock: room.clock, round: room.round, toast: window.__chq.toast ? window.__chq.toast() : "" };
    });
    if (last.clock === "running") return last;
  }
  return last;
}

const rowsOf = (actions) => (Array.isArray(actions) ? actions.filter((row) => row && row.type === "bot_facility") : []);

async function main() {
  if (GIVEN) {
    console.log("this leg starts its own server: --url=" + GIVEN + " is not used (a live host cannot hold the fixture)");
  }
  const fixture = writeFixture();
  console.log("FIXTURE " + fixture.file + " " + fixture.bytes + " B md5 " + fixture.md5
    + " — resources.fuel.inPerWell " + fixture.inPerWell + " (shipped " + fixture.shippedInPerWell + ")"
    + ", peace.mandatoryUnits " + JSON.stringify(fixture.mandatoryUnits)
    + " (shipped " + JSON.stringify(fixture.shippedMandatoryUnits) + ")");
  mark("the leg's fixture is the card's (inPerWell 130 + the peace-window clear)",
    fixture.inPerWell === 130 && JSON.stringify(fixture.mandatoryUnits) === "{}",
    fixture.file + " md5 " + fixture.md5);

  const port = await freePort();
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb679-data-"));
  const owner = "pb679-owner-" + Date.now().toString(36).slice(-5);
  const peer = "pb679-peer-" + Date.now().toString(36).slice(-5);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  const consoleLines = [];
  const child = spawn(process.execPath, ["web/server/main.mjs"], {
    cwd: root,
    env: localServerEnv({
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
      OPENCHQ_CONFIG: fixture.file,
      OPENCHQ_DEBUG: "1",
      OPENCHQ_OWNER: owner,
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) if (line.trim()) consoleLines.push(line.trim());
  });
  child.stderr.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) if (line.trim()) consoleLines.push("[stderr] " + line.trim());
  });

  let BASE = "";
  const started = Date.now();
  while (Date.now() - started < 25000) {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/api/version");
      if (res.ok) { BASE = "http://127.0.0.1:" + port; break; }
    } catch { /* still booting */ }
    await sleep(150);
  }
  mark("a local server answers", Boolean(BASE), BASE);
  if (!BASE) return;

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  let ownerSeat = null;
  let peerSeat = null;
  try {
    // Both rooms open on the same fixture: one held by the owner account, one by an ordinary seat.
    ownerSeat = await openSeat(browser, { base: BASE, username: owner, password, side: "red" });
    peerSeat = await openSeat(browser, { base: BASE, username: peer, password, side: "red" });
    const ownerStart = await startClock(ownerSeat.page);
    const peerStart = await startClock(peerSeat.page);
    const ownerSnap0 = await roomSnap(ownerSeat.page);
    const peerSnap0 = await roomSnap(peerSeat.page);
    mark("both rooms are 1986 human-red vs computer-blue and the clock is running",
      ownerSnap0.era === "1986" && ownerSnap0.seats.blue === "bot" && ownerSnap0.seats.red === "human"
      && peerSnap0.era === "1986" && peerSnap0.seats.blue === "bot" && peerSnap0.seats.red === "human"
      && ownerSnap0.clock === "running" && peerSnap0.clock === "running",
      JSON.stringify({ owner: { id: ownerSnap0.id, era: ownerSnap0.era, seats: ownerSnap0.seats, clock: ownerSnap0.clock },
        peer: { id: peerSnap0.id, era: peerSnap0.era, seats: peerSnap0.seats, clock: peerSnap0.clock },
        starts: { owner: ownerStart, peer: peerStart } }));

    const ownerRoom = ownerSnap0.id;
    const peerRoom = peerSnap0.id;
    let ownerSeen = null;
    let peerFired = null;
    const waitStarted = Date.now();
    while (Date.now() - waitStarted < DEADLINE_MS && (!ownerSeen || !peerFired)) {
      if (!ownerSeen) {
        const snap = await roomSnap(ownerSeat.page);
        const rows = rowsOf(snap.botActions);
        if (rows.length) ownerSeen = { round: Number(snap.round), rows, row: rows[rows.length - 1], snap };
      }
      if (!peerFired) {
        const dump = await debugRoom(BASE, peerRoom).catch(() => null);
        const rows = rowsOf(dump && dump.botActions);
        if (rows.length) peerFired = { round: Number(dump.round), rows, row: rows[rows.length - 1] };
      }
      if (!ownerSeen || !peerFired) await sleep(120);
    }

    // ---- the OWNER seat ------------------------------------------------------------------------
    mark("PB679-a-owner-entry: the owner's frame carries a bot_facility row",
      Boolean(ownerSeen), ownerSeen ? JSON.stringify(ownerSeen.row) : "no row within " + FIRE_ROUNDS + " rounds");
    if (ownerSeen) {
      const row = ownerSeen.row;
      mark("PB679-a-owner-fields: the row is exactly {round, type, side, siteId, cell}, side blue",
        JSON.stringify(Object.keys(row).sort()) === JSON.stringify(["cell", "round", "side", "siteId", "type"])
        && row.side === "blue" && !/"path"|"to"|"pieceId"|"piece"/.test(JSON.stringify(row))
        && Number.isInteger(Number(row.siteId)) && row.cell && Number.isInteger(Number(row.cell.x)),
        JSON.stringify(row));
      const wanted = "bot " + ownerRoom + " r" + Number(row.round) + " facility " + row.side
        + " site " + Number(row.siteId) + " at " + Number(row.cell.x) + "," + Number(row.cell.y);
      const facilityLines = consoleLines.filter((line) => /^bot /.test(line) && / facility /.test(line));
      mark("PB679-a-owner-console: the server printed the operator line",
        facilityLines.includes(wanted), JSON.stringify({ wanted, seen: facilityLines.slice(-4) }));

      // The rendered Debug pane is the owner's own view of the same row.
      await ownerSeat.page.evaluate(() => {
        const button = document.getElementById("debugToggle");
        const panel = document.getElementById("debugPanel");
        if (button && panel && panel.classList.contains("hidden")) button.click();
      });
      await sleep(400);
      const pane = await ownerSeat.page.evaluate(() => (document.getElementById("debugRows") || {}).textContent || "");
      const paneRow = "facility " + row.side + " site " + Number(row.siteId) + " @ " + Number(row.cell.x) + "," + Number(row.cell.y);
      mark("PB679-a-owner-pane: the Debug pane renders the row on the owner's page",
        pane.toLowerCase().includes(paneRow.toLowerCase()), JSON.stringify({ paneRow, pane: pane.slice(0, 500) }));
      await ownerSeat.page.screenshot({ path: path.join(OUT, "pb679-owner-pane.png") });
    }
    mark("PB679-a-owner-errors: 0 page errors on the owner seat",
      ownerSeat.errors.length === 0, JSON.stringify(ownerSeat.errors.slice(0, 4)));

    // ---- the PEER seat -------------------------------------------------------------------------
    // First: the rule FIRED in the peer's room. Without this the absence below would be idleness.
    mark("PB679-a-peer-fired: the facility pass fired in the peer's room too (server dump)",
      Boolean(peerFired), peerFired ? JSON.stringify({ round: peerFired.round, row: peerFired.row }) : "no row in the peer's room");

    const peerSnap = await roomSnap(peerSeat.page);
    mark("PB679-a-peer-frame: the peer's frame carries no botActions key at all",
      peerSnap.hasBotActionsKey === false && !/bot_facility/.test(peerSnap.roomJson),
      JSON.stringify({ hasBotActionsKey: peerSnap.hasBotActionsKey, botActions: peerSnap.botActions }));

    const peerRow = peerFired && peerFired.row ? peerFired.row : null;
    const peerCell = peerRow && peerRow.cell ? Number(peerRow.cell.x) + "," + Number(peerRow.cell.y) : null;
    const peerDump = await debugRoom(BASE, peerRoom).catch(() => null);
    const logText = (lines) => (Array.isArray(lines) ? lines : [])
      .map((line) => String(line && line.text ? line.text : line)).join("\n");
    const peerLogs = peerDump && peerDump.log
      ? logText(peerDump.log.red) + "\n" + logText(peerDump.log.blue) : "";
    mark("PB679-a-peer-log: the peer's own log carries no facility sentence, site id or cell",
      (!/facility/i.test(peerSnap.logText)
        && (peerCell === null || !peerSnap.logText.includes(peerCell))
        && (peerRow === null || !peerSnap.logText.includes("site " + Number(peerRow.siteId)))),
      JSON.stringify({ frameLog: peerSnap.logText.slice(0, 300), serverLogs: peerLogs.slice(0, 300) }));

    await peerSeat.page.evaluate(() => {
      const button = document.getElementById("debugToggle");
      const panel = document.getElementById("debugPanel");
      if (button && panel && panel.classList.contains("hidden")) button.click();
    });
    await sleep(400);
    const peerPane = await peerSeat.page.evaluate(() => (document.getElementById("debugRows") || {}).textContent || "");
    const peerLeak = /facility/i.test(peerPane)
      || (peerCell !== null && peerPane.includes(peerCell))
      || (peerRow !== null && peerPane.includes("site " + Number(peerRow.siteId)));
    mark("PB679-a-peer-pane: the peer's Debug pane shows no facility row, cell or site",
      !peerLeak, JSON.stringify({ page: peerPane.slice(0, 500) }));
    await peerSeat.page.screenshot({ path: path.join(OUT, "pb679-peer-pane.png") });
    mark("PB679-a-peer-errors: 0 page errors on the peer seat",
      peerSeat.errors.length === 0, JSON.stringify(peerSeat.errors.slice(0, 4)));

    writeFileSync(path.join(OUT, "pb679-console.txt"), consoleLines.join("\n"));
  } finally {
    try { if (peerSeat) await peerSeat.context.close(); } catch { /* a closed context is not a failure */ }
    try { if (ownerSeat) await ownerSeat.context.close(); } catch { /* idem */ }
    try { await browser.close(); } catch { /* idem */ }
    child.kill("SIGTERM");
  }
}

await main();
console.log(failed === 0
  ? "PB679_LEG_A_OK — " + evidence.length + " arms, 0 failed"
  : "PB679_LEG_A_FAIL — " + failed + " of " + evidence.length + " arms failed");
process.exit(failed === 0 ? 0 : 1);
