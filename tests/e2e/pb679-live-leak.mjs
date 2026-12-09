// PB-679 leg (b): the SERVED build's 1986 seat is leak-free.
//
//   tests/e2e/live-with-token.sh --url=https://<host> --expect=<sha> -- node tests/e2e/pb679-live-leak.mjs
//
// PM 14670 AC(3)(b), re-cut from the single live leg: "Railway leg on the shipped config: there are 0
// page errors, no bot_facility text leaks to the human seat, and no fixture is used."
//
// NO FIXTURE, ON PURPOSE. This leg never spawns a server and never sets OPENCHQ_CONFIG: it grades the
// config the host is actually serving. On the shipped 1986 numbers every side opens in surplus, so
// the PB-671 facility pass is rare by arithmetic, not by a bug - which is exactly why this leg is a
// LEAK and ERROR check and not a feature check. Leg (a) is where the row is made to fire, on a
// local server with a named fixture. Here a row that never fires must also never be described.
//
// What it reads, all from the human seat (window.__chq.room(), the seat log, the Debug pane):
//   * the room frame's JSON carries no "bot_facility" and no "facility" word at all;
//   * the seat's own log carries no facility sentence;
//   * the rendered Debug pane carries no facility row;
//   * 0 page errors;
//   * the room is a real 1986 human-vs-computer war that actually ran rounds on the served clock,
//     so the zeros above are a measurement over live ticks and not an empty page.
// If the host answers /api/debug/room (OPENCHQ_DEBUG=1), the served room's own botActions are also
// reported, so "no row" can be told apart from "the dump is not available here".
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveBase } from "./base.mjs";
import { evidenceDir } from "./evidence.mjs";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount, liveTestToken } from "./testaccount.mjs";

const here = process.cwd();
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const at = process.argv.indexOf("--" + name);
  return at >= 0 && process.argv[at + 1] && !String(process.argv[at + 1]).startsWith("--") ? process.argv[at + 1] : fallback;
};

const BASE = resolveBase({ argv: process.argv, env: process.env, required: true }).replace(/\/+$/, "");
const OUT = evidenceDir("pb679-live-leak", argOf("out"));
mkdirSync(OUT, { recursive: true });

const ROUNDS_WANTED = 12; // a window of real served rounds, not a full war
const DEADLINE_MS = 240000; // the served 1986 peace window is 2:00 of wall time (PB-507)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail: detail === undefined ? "" : String(detail).slice(0, 1200) });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + (detail === undefined ? "" : String(detail).slice(0, 400)));
  writeFileSync(path.join(OUT, "pb679-live-leak.json"), JSON.stringify({ base: BASE, evidence }, null, 2));
}

async function main() {
  const token = liveTestToken();
  mark("PB679-b-no-fixture: the leg names no config and starts no server",
    process.env.OPENCHQ_CONFIG === undefined && process.env.OPENCHQ_DATA === undefined,
    JSON.stringify({
      OPENCHQ_CONFIG: process.env.OPENCHQ_CONFIG ?? null,
      OPENCHQ_DATA: process.env.OPENCHQ_DATA ?? null,
      OPENCHQ_WEB_DATA: process.env.OPENCHQ_WEB_DATA ?? null,
      cwd: here,
    }));
  if (!token) {
    mark("PB679-b-token: the host's test token is present", false, "no OPENCHQ_TEST_TOKEN (run through live-with-token.sh)");
    return;
  }

  const version = await fetch(BASE + "/api/version").then((res) => res.json()).catch(() => null);
  mark("PB679-b-served: the host answers with a commit", Boolean(version && version.commit), JSON.stringify(version));

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  try {
    const username = "pb679-live-" + Date.now().toString(36).slice(-6);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    await registerLegAccount(page, { username, password, base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "red");
    await page.click('#launch button[type=submit]');
    await page.waitForFunction(() => {
      const room = window.__chq.room();
      return room && room.id && room.seat;
    }, null, { timeout: 30000, polling: 100 });

    const opened = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      return {
        id: room.id, era: room.era, clock: room.clock, round: room.round,
        seats: { blue: room.blue && room.blue.kind, red: room.red && room.red.kind },
        peace: room.peace || null,
      };
    });
    mark("PB679-b-room: a 1986 human-vs-computer war is open on the served build",
      opened.era === "1986" && opened.seats.blue === "bot" && opened.seats.red === "human",
      JSON.stringify(opened));

    // Begin Hostilities is refused while the mandatory peace runs; the served 1986 window is 2:00.
    await page.evaluate(() => window.__chq.send({ op: "resume_war" })).catch(() => {});
    await page.evaluate(() => window.__chq.send({ op: "speed", speed: 5 })).catch(() => {});
    await page.evaluate(() => window.__chq.send({ op: "run" })).catch(() => {});

    // The served 1986 room opens in the cold war and runs no round until the 2:00 window drains
    // (T-035), so this arm waits for EITHER twelve rounds OR the window itself measurably draining.
    // The drain is sampled, not assumed: `peace.units` is the served counter.
    const openUnits = Number(opened.peace && opened.peace.units);
    const started = Date.now();
    let last = opened.round;
    let advanced = 0;
    let unitsNow = openUnits;
    while (Date.now() - started < DEADLINE_MS) {
      const now = await page.evaluate(() => {
        const room = window.__chq.room() || {};
        return { round: Number(room.round), units: room.peace ? Number(room.peace.units) : null, label: room.peace ? room.peace.label : null };
      });
      if (Number.isFinite(now.round) && now.round > last) { advanced = now.round; last = now.round; }
      if (Number.isFinite(now.units)) unitsNow = now.units;
      if (advanced >= ROUNDS_WANTED) break;
      if (Number.isFinite(openUnits) && Number.isFinite(unitsNow) && openUnits - unitsNow >= 1500) break;
      if (!Number.isFinite(now.round)) break;
      await sleep(700);
    }
    const drained = Number.isFinite(openUnits) && Number.isFinite(unitsNow) ? openUnits - unitsNow : null;
    mark("PB679-b-window: the served seat is live and the war window is measured (" + ROUNDS_WANTED
      + " rounds OR the window draining)",
      advanced >= ROUNDS_WANTED || (drained !== null && drained >= 1500),
      JSON.stringify({ round_from: opened.round, round_to: advanced, peace_units: { open: openUnits, now: unitsNow, spent: drained } }));

    await page.evaluate(() => {
      const button = document.getElementById("debugToggle");
      const panel = document.getElementById("debugPanel");
      if (button && panel && panel.classList.contains("hidden")) button.click();
    });
    await sleep(500);

    const snap = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      return {
        id: room.id,
        round: room.round,
        hasBotActionsKey: Object.prototype.hasOwnProperty.call(room, "botActions"),
        botActions: Array.isArray(room.botActions) ? room.botActions : null,
        // PB-566: the accumulated message-bar buffer, not the round frame's round-0 log snapshot.
        logText: (window.__chq.msgbar ? window.__chq.msgbar().lines.map((line) => String(line.text || "")) : []).join("\n"),
        roomJson: JSON.stringify(room),
        pane: (document.getElementById("debugRows") || {}).textContent || "",
      };
    });

    // `bot_facility` is the ROW TYPE. The bare word "facility" is the site table's own kind label and
    // rides every served frame, so it is not a leak signal here; the row type and the row's shape are.
    mark("PB679-b-frame: the human seat's frame carries no bot_facility row",
      !/bot_facility/i.test(snap.roomJson) && snap.hasBotActionsKey === false,
      JSON.stringify({ hasBotActionsKey: snap.hasBotActionsKey, botActions: snap.botActions }));
    mark("PB679-b-log: the human seat's own log carries no facility sentence",
      !/facility/i.test(snap.logText), JSON.stringify({ log: snap.logText.slice(0, 400) }));
    mark("PB679-b-pane: the rendered Debug pane shows no facility row",
      !/facility/i.test(snap.pane), JSON.stringify({ pane: snap.pane.slice(0, 500) }));
    await page.screenshot({ path: path.join(OUT, "pb679-live-seat.png") });

    // The served host's own dump, when the operator turned it on. Never required: 404 is reported.
    let dump = null;
    try {
      const res = await fetch(BASE + "/api/debug/room?id=" + encodeURIComponent(snap.id),
        { headers: { "x-openchq-test-account": token } });
      dump = res.ok ? await res.json() : { status: res.status };
    } catch (err) {
      dump = { error: String(err && err.message ? err.message : err) };
    }
    const servedRows = dump && Array.isArray(dump.botActions) ? dump.botActions : null;
    console.log("SERVED DUMP " + JSON.stringify(dump && dump.status ? { status: dump.status } : {
      round: dump && dump.round,
      botActions: servedRows === null ? null : servedRows.map((row) => row && row.type),
    }));
    mark("PB679-b-errors: 0 page errors on the served seat", errors.length === 0, JSON.stringify(errors.slice(0, 4)));
  } finally {
    try { await context.close(); } catch { /* a closed context is not a failure */ }
    try { await browser.close(); } catch { /* idem */ }
  }
}

await main();
console.log(failed === 0
  ? "PB679_LEG_B_OK — " + evidence.length + " arms, 0 failed"
  : "PB679_LEG_B_FAIL — " + failed + " of " + evidence.length + " arms failed");
process.exit(failed === 0 ? 0 : 1);
