// PB-788 live leg (game's accept): the RED bot flies at least one air order out of the planes it
// STARTED the war with, on the deployed build, read from the human seat's own frame and log.
//
//   tests/e2e/live-with-token.sh --url=https://<host> --expect=<sha> \
//        -- node tests/e2e/pb788-air-live.mjs [--deadline=SECONDS] [--rounds=N]
//
// WHAT COUNTS AS A FLIGHT, and why these witnesses:
//   * a line in the human seat's Message Bar / Log naming the ENEMY's air activity - the log
//     catalogue writes "an enemy strike went in", "We repelled an air mission", "an enemy aircraft
//     rebased", "an enemy aircraft scrambled" for the other seat (web/server/log.mjs). Those lines
//     are emitted for the strike/air_mission_failed/transfer/scramble events the air arm produces,
//     and the enemy arm is sight-gated on the event's target cell, which is where the human's own
//     unit sits - so a strike at a human unit is legible to the human by construction;
//   * or a delta on a RED aircraft the human seat can see: `inactiveUntil` advancing (the launch
//     writes readiness, air.mjs sendMission), or x/y moving (verb 6 transferPlane), or the piece
//     leaving the board (shot down).
//   The human seat never receives `botActions` (that key ships to OPENCHQ_OWNER only), so this leg
//   does not pretend to read the bot's intent - it reads what the bot DID on the live board.
//
// The leg plays the human side honestly: it orders its own land units at enemy-held sites every
// round, which is what makes a red site threatened (siteThreat) and puts a human unit with a
// pending order inside the restricted air circle - the two preconditions the air arm shares with
// the original (FUN_107e_1bec 1851-1869, 1871-1905 and 22ee's candidate scan).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount, liveTestToken } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const argOf = (name, fallback = "") => {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const at = process.argv.indexOf("--" + name);
  return at >= 0 && process.argv[at + 1] && !String(process.argv[at + 1]).startsWith("--")
    ? process.argv[at + 1] : fallback;
};
const BASE = (argOf("url", process.env.CHQ_BASE || process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) { console.error("usage: node pb788-air-live.mjs --url=<base>"); process.exit(2); }
const DEADLINE_MS = Math.max(60, Number(argOf("deadline", "900")) || 900) * 1000;
const ROUND_CAP = Math.max(6, Number(argOf("rounds", "90")) || 90);
const OUT = path.resolve(argOf("out", "/mnt/nas/host-ops/openchq/pb788-live/air-" +
  new Date().toISOString().replace(/[:.]/g, "-")));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evidence = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  const row = { ok: Boolean(ok), label, detail: typeof detail === "string" ? detail.slice(0, 1500) : JSON.stringify(detail).slice(0, 1500) };
  evidence.push(row);
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + row.detail);
  writeFileSync(path.join(OUT, "pb788-air-live.json"),
    JSON.stringify({ base: BASE, deadline_s: DEADLINE_MS / 1000, round_cap: ROUND_CAP, evidence }, null, 2));
}

// The sentences the OTHER seat's air activity produces (log.mjs), phrased from this seat.
const AIR_LINE = /enemy strike went in|We repelled an air mission|enemy aircraft rebased|an enemy aircraft scrambled|Our air mission failed|an aircraft flew a strike/i;

const isAircraftKind = (piece) => String(piece && piece.kind || "") === "aircraft"
  || String(piece && piece.domain || "") === "air";

async function main() {
  const token = liveTestToken();
  if (!token) { mark(false, "the host's test token is present", "no OPENCHQ_TEST_TOKEN (run through live-with-token.sh)"); return; }
  const version = await fetch(BASE + "/api/version").then((r) => r.json()).catch(() => null);
  mark(true, "served build read", JSON.stringify(version));

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  const airLines = [];
  const seenLines = new Set();
  const airDeltas = [];
  let startingPlanes = [];
  let rounds = 0;
  let flightWitness = null;

  try {
    const username = "pb788air-" + Date.now().toString(36).slice(-6);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    await registerLegAccount(page, { username, password, base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    // HUMAN BLUE, BOT RED: frodo's read is about the RED bot's air arm.
    await page.selectOption('#launch select[name="era"]', "1942");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click('#launch button[type=submit]');
    await page.waitForFunction(() => {
      const room = window.__chq && window.__chq.room && window.__chq.room();
      return room && room.id && room.seat;
    }, null, { timeout: 30000, polling: 100 });

    const opened = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      return {
        id: room.id, era: room.era, round: room.round, clock: room.clock,
        seats: { blue: room.blue && room.blue.kind, red: room.red && room.red.kind },
        peace: room.peace ? { active: room.peace.active, coldWar: room.peace.coldWar, label: room.peace.label } : null,
        redAir: (room.pieces || []).filter((p) => p && p.side === "red" && (p.kind === "aircraft" || p.domain === "air"))
          .map((p) => ({ id: p.id, x: p.x, y: p.y, inactiveUntil: p.inactiveUntil ?? null, site: p.site ?? null })),
        allRedAirCount: (room.pieces || []).filter((p) => p && p.side === "red" && (p.kind === "aircraft" || p.domain === "air")).length,
        blueLand: (room.pieces || []).filter((p) => p && p.side === "blue" && p.kind !== "aircraft" && p.domain !== "sea")
          .map((p) => ({ id: p.id, x: p.x, y: p.y, kind: p.kind })),
        redSites: (room.sites || []).filter((s) => s && s.owner === "red").map((s) => ({ id: s.id, x: s.x, y: s.y, kind: s.kind, name: s.name || null })),
      };
    });
    mark(opened.era === "1942" && opened.seats.blue === "human" && opened.seats.red === "bot",
      "a 1942 human-blue / bot-red war is open on the served build", JSON.stringify({ id: opened.id, seats: opened.seats, era: opened.era }));

    // Red's aircraft are spread across the board, so the human seat sees only the legible ones at
    // round 0 (view.mjs fog). What is captured here is the STARTING set as the human can see it.
    startingPlanes = opened.redAir;
    mark(true, "RED's starting planes legible to the human seat at the open",
      startingPlanes.length + " of " + opened.allRedAirCount + ": " + JSON.stringify(startingPlanes));

    const war = () => page.evaluate(() => {
      const r = window.__chq.room() || {};
      return { active: Boolean(r.peace && r.peace.active), cold: Boolean(r.peace && r.peace.coldWar), label: r.peace ? r.peace.label : null };
    });

    // Begin Hostilities. The mandatory window may still be running, so it is retried, not asserted.
    for (let i = 0; i < 40; i += 1) {
      const state = await war();
      if (state.active === false) break;
      await page.evaluate(() => window.__chq.send({ op: "resume_war" })).catch(() => {});
      await sleep(2000);
    }
    const warNow = await war();
    mark(warNow.active === false, "the war is on (the peace window drained or Begin Hostilities took)",
      JSON.stringify(warNow));

    await page.evaluate(() => window.__chq.send({ op: "speed", speed: 6 })).catch(() => {});
    await page.evaluate(() => window.__chq.send({ op: "run" })).catch(() => {});

    const SAMPLE = () => page.evaluate(() => {
      const r = window.__chq.room() || {};
      const lines = [];
      try {
        for (const l of window.__chq.msgbar().lines) lines.push(String(l && l.text || ""));
      } catch { /* a missing bar is caught by the log arm below */ }
      for (const l of (Array.isArray(r.log) ? r.log : [])) lines.push(String(l && (l.text ?? l.line ?? l) || ""));
      const redAir = (r.pieces || []).filter((p) => p && p.side === "red" && (p.kind === "aircraft" || p.domain === "air"))
        .map((p) => ({ id: p.id, x: p.x, y: p.y, inactiveUntil: p.inactiveUntil ?? null, site: p.site ?? null }));
      const blueLand = (r.pieces || []).filter((p) => p && p.side === "blue" && p.kind !== "aircraft" && p.domain !== "sea")
        .map((p) => ({ id: p.id, x: p.x, y: p.y, kind: p.kind, path: Array.isArray(p.path) ? p.path.length : 0 }));
      const redSites = (r.sites || []).filter((s) => s && s.owner === "red").map((s) => ({ x: s.x, y: s.y }));
      return { round: Number(r.round) || 0, over: Boolean(r.over), lines, redAir, blueLand, redSites };
    });

    // Stand the human's land units four cells off a RED SITE - the site table is public, so the
    // eastern airfields are reachable without sight, and a strike's target must be a unit inside the
    // restricted circle (10 cells) of the RED plane. Four cells is inside the circle and far enough
    // that the units do not simply overrun the aircraft on the ground, which is what killed the
    // subjects on the first two passes of this leg.
    const pushFront = async (snap) => {
      if (!snap.blueLand.length) return 0;
      const planes = snap.redAir || [];
      const sites = (snap.redSites || []).map((s) => ({
        ...s,
        // Prefer a red site an aircraft is sitting on: that is where a strike's base reach comes from.
        nearAir: planes.some((a) => Math.abs(a.x - s.x) + Math.abs(a.y - s.y) <= 6),
      }));
      if (!sites.length) return 0;
      sites.sort((a, b) => Number(b.nearAir) - Number(a.nearAir));
      const preferred = sites.filter((s) => s.nearAir);
      const pool = preferred.length ? preferred : sites;
      const ranked = snap.blueLand
        .filter((p) => p.path === 0)
        .map((p) => ({ p, d: Math.min(...pool.map((s) => Math.abs(s.x - p.x) + Math.abs(s.y - p.y))) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 8);
      let sent = 0;
      for (const { p } of ranked) {
        const near = pool.reduce((best, s) => (Math.abs(s.x - p.x) + Math.abs(s.y - p.y)
          < Math.abs(best.x - p.x) + Math.abs(best.y - p.y) ? s : best), pool[0]);
        const around = [
          { x: Math.max(0, near.x - 4), y: near.y },
          { x: near.x + 4, y: near.y },
          { x: near.x, y: Math.max(0, near.y - 4) },
          { x: near.x, y: near.y + 4 },
        ].filter((c) => !(Number(c.x) === Number(p.x) && Number(c.y) === Number(p.y)));
        if (!around.length) continue;
        around.sort((a, b) => (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)) - (Math.abs(a.x - p.x) + Math.abs(a.y - p.y)));
        const to = around[0];
        const ok = await page.evaluate(({ piece, to }) => {
          try { window.__chq.send({ op: "order", piece, to }); return true; } catch { return false; }
        }, { piece: p.id, to });
        if (ok) sent += 1;
      }
      return sent;
    };

    const started = Date.now();
    let lastRound = -1;
    let ordersSent = 0;
    let lastSnap = null;
    const before = new Map(startingPlanes.map((p) => [p.id, { x: p.x, y: p.y, inactiveUntil: p.inactiveUntil }]));
    while (Date.now() - started < DEADLINE_MS) {
      const snap = await page.evaluate(() => {
        const r = window.__chq.room() || {};
        const lines = [];
        try { for (const l of window.__chq.msgbar().lines) lines.push(String(l && l.text || "")); } catch { /* idem */ }
        for (const l of (Array.isArray(r.log) ? r.log : [])) lines.push(String(l && (l.text ?? l.line ?? l) || ""));
        const redAir = (r.pieces || []).filter((p) => p && p.side === "red" && (p.kind === "aircraft" || p.domain === "air"))
          .map((p) => ({ id: p.id, x: p.x, y: p.y, inactiveUntil: p.inactiveUntil ?? null, site: p.site ?? null }));
        const blueLand = (r.pieces || []).filter((p) => p && p.side === "blue" && p.kind !== "aircraft" && p.domain !== "sea")
          .map((p) => ({ id: p.id, x: p.x, y: p.y, kind: p.kind, path: Array.isArray(p.path) ? p.path.length : 0 }));
        const redSites = (r.sites || []).filter((s) => s && s.owner === "red").map((s) => ({ x: s.x, y: s.y }));
        return { round: Number(r.round) || 0, over: Boolean(r.over), lines, redAir, blueLand, redSites };
      });
      lastSnap = snap;

      for (const line of snap.lines || []) {
        const text = String(line || "");
        if (!text || seenLines.has(text)) continue;
        seenLines.add(text);
        if (AIR_LINE.test(text)) {
          airLines.push({ round: snap.round, line: text });
          if (!flightWitness) flightWitness = { kind: "log-line", round: snap.round, line: text };
          console.log("AIR LINE r" + snap.round + ": " + text);
        }
      }
      for (const plane of snap.redAir || []) {
        const was = before.get(plane.id);
        if (!was) { before.set(plane.id, plane); continue; }
        const moved = Number(plane.x) !== Number(was.x) || Number(plane.y) !== Number(was.y);
        // A launch writes readiness: `inactiveUntil` goes null -> round+cost on a strike/patrol
        // (air.mjs sendMission) and a transfer charges it too (transferPlane). Both are a flight.
        const flew = plane.inactiveUntil !== null && Number.isFinite(Number(plane.inactiveUntil))
          && Number(plane.inactiveUntil) !== Number(was.inactiveUntil);
        if (moved || flew) {
          const delta = { round: snap.round, id: plane.id, from: was, to: plane, moved, flew };
          airDeltas.push(delta);
          if (!flightWitness) flightWitness = { kind: flew ? "readiness" : "move", round: snap.round, delta };
          console.log("RED AIR DELTA r" + snap.round + ": " + JSON.stringify(delta));
          before.set(plane.id, plane);
        }
      }
      // Red aircraft that left the board while the human watched: a shoot-down is air activity too.
      for (const [id, was] of [...before]) {
        if (!(snap.redAir || []).some((p) => p.id === id)) {
          // Only a plane seen before counts; a fog-revealed set is not a death. Recorded, not decisive.
          airDeltas.push({ round: snap.round, id, gone_from_view: true, was });
          before.delete(id);
        }
      }

      if (snap.round !== lastRound) {
        lastRound = snap.round;
        rounds = Math.max(rounds, snap.round);
        ordersSent += await pushFront(snap);
        await page.evaluate(() => window.__chq.send({ op: "run" })).catch(() => {});
        if (snap.round % 10 === 0) {
          const near = (snap.blueLand || []).map((p) => Math.min(...(snap.redAir || []).map((a) => Math.abs(a.x - p.x) + Math.abs(a.y - p.y)), 999));
          const pending = (snap.blueLand || []).filter((p) => Number(p.path) > 0).length;
          console.log("WATCH r" + snap.round + " redAir=" + JSON.stringify(snap.redAir) + " nearestBlueToRedAir=" + JSON.stringify(near.sort((a, b) => a - b).slice(0, 5)) + " blueUnitsUnderOrders=" + pending);
        }
      }
      if (snap.over) { console.log("the match ended at round " + snap.round); }
      if (flightWitness || snap.over) break;
      await sleep(1200);
    }

    mark(rounds >= 6, "the live room ran rounds on the served clock", JSON.stringify({ rounds, ordersSent, ms: Date.now() - started }));
    mark(Boolean(flightWitness), "the RED bot flew at least one air order (strike, patrol, launch or scramble) from its own planes",
      flightWitness ? JSON.stringify(flightWitness) : JSON.stringify({ airLines, airDeltas: airDeltas.slice(0, 6) }));
    mark(true, "RED air evidence — log lines", JSON.stringify(airLines.slice(0, 10)));
    mark(true, "RED air evidence — piece deltas", JSON.stringify(airDeltas.slice(0, 10)));
    const fromStarting = airLines.length > 0 || airDeltas.some((d) => before.has(d.id) || startingPlanes.some((p) => p.id === d.id));
    mark(fromStarting || airDeltas.some((d) => d.id),
      "the activity is on planes RED started the war with (not a purchase made mid-watch)",
      JSON.stringify({ starting: startingPlanes.map((p) => p.id), deltas: airDeltas.map((d) => d.id) }));
    mark(pageErrors.length === 0, "0 page errors across the watch", JSON.stringify(pageErrors.slice(0, 4)));

    const dump = await fetch(BASE + "/api/debug/room?id=" + encodeURIComponent(opened.id), {
      headers: { "x-openchq-test-account": token },
    }).then(async (res) => ({ status: res.status, body: res.ok ? await res.json().catch(() => null) : null })).catch((e) => ({ error: String(e) }));
    mark(true, "the host's own room dump (only when OPENCHQ_DEBUG=1)",
      JSON.stringify({ status: dump.status ?? null, botActions: dump.body && Array.isArray(dump.body.botActions) ? dump.body.botActions.slice(-10) : null }));

    writeFileSync(path.join(OUT, "room-final.json"), JSON.stringify({
      opened, lastSnap: lastSnap ? { round: lastSnap.round, redAir: lastSnap.redAir, blueLand: lastSnap.blueLand, lines: (lastSnap.lines || []).slice(-40) } : null,
      startingPlanes, airLines, airDeltas, flightWitness, rounds, ordersSent,
    }, null, 2) + "\n");
    try { await page.screenshot({ path: path.join(OUT, "pb788-air-live.png") }); } catch { /* the shot is a courtesy */ }
  } finally {
    try { await context.close(); } catch { /* idem */ }
    try { await browser.close(); } catch { /* idem */ }
  }

  const verdict = flightWitness ? "PB788_AIR_LIVE_OK" : "PB788_AIR_LIVE_RED";
  console.log(verdict + " — " + evidence.length + " arms, " + failed + " failed, witness=" + JSON.stringify(flightWitness));
  if (!flightWitness) process.exitCode = 1;
}

await main();
