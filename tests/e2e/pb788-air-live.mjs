// PB-788 live leg, PB-798 recut: the RED bot flies, read from the server's OWN log line.
//
//   node tools/pinned-leg.mjs --port auto --data <scratch dir> --server-log <path> \
//        -- node tests/e2e/pb788-air-live.mjs [--deadline=SECONDS] [--rounds=N]
//
// WHAT COUNTS AS A FLIGHT (PB-798, PM room 16178 item 3 / 16185):
//   exactly one surface — the service log line the bot's air arm prints when it ACCEPTS an order:
//
//     bot <room> rN air <strike|transfer> <planeId> from x,y to x,y      (airLine, bot.mjs)
//
//   printed by the lobby's one bot log loop, and NOT gated by fog (log.mjs's sight gate is on the
//   message bar, which this leg no longer grades). A line counts only when its <room> is THIS leg's
//   own room id, so the line itself is the correlation proof.
//
// WHAT DOES NOT COUNT, and why this leg was rewritten:
//   * the message bar / room log sentences. The catalogue only prints the enemy's air activity when
//     the event is legible to the reader (log.mjs: `if (!mine && !legible(...)) break;`), so the bar
//     is blind on any strike whose target this seat cannot see. It read 0 lines for 144 rounds on a
//     room where nothing was wrong. It is sampled below as CONTEXT and can never move the verdict.
//   * deltas on a red aircraft the seat can see. The red-air list is fog-filtered, so a plane that
//     flies out of view produces a `gone_from_view` row, not a flight (measured: 0 readiness, 0
//     moves, all `gone_from_view`). Context only.
//   * the owner frame. `botActions` ships to OPENCHQ_OWNER only and carries buy/bot_facility/order
//     rows — there is no air row, by PB-796's own design. This leg is never the owner; no owner-frame
//     arm exists here on purpose (game 16126 item 4, reaffirmed PM 16185 item 2).
//
// THE BEAT THE LEG AIMS AT (bot.mjs ordersFor): the air dispatch is a spender on a three-action pass
// — buy, defendSites, facilityPass, garrisonPin, then `if (spent < budget) airDispatch(...)`.
// A pass that spends all three before the air call emits no bot_air and no line, which is a
// STARVATION, not a broken witness. So the leg (a) threatens ONE red site with ONE unit instead of
// eight so the defence pass costs at most one slot, and (b) counts the room's own per-round ACTIONS
// (PB-802): one accepted order is ONE pass action (bot.mjs increments `spent` beside every accept
// site), so the counts come from the records the server's lines carry, never from the number of
// lines. A line count is wrong in both directions: the combat tail is budgeted separately
// (ATTACK_TAIL_CAP, `4 - local_c`), so a three-action pass can print four order lines, and the site
// defence (bot_defend) and the garrison hold (bot_garrison) print nothing at all. When three
// straight rounds reach the shared cap with no air line the leg HOLDS the human army (no new orders,
// so no site stays threatened) and keeps watching for the pass where red has budget left. On a
// window that closes without a line the counts are printed verbatim and the leg says which story
// the console can and cannot separate — cap starvation vs airDispatch reached and returning 0.
//
// The human seat plays the war honestly: it marches a couple of land units at red-held sites, which
// is what makes a red site threatened (siteThreat) and puts a blue unit with a pending order inside
// the restricted air circle — the two preconditions airStrike shares with the original
// (FUN_107e_1bec 1851-1869, FUN_107e_22ee's candidate scan). Nothing here reopens airDispatch.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
// PB-802: the budget A5 compares against is the SHIPPED one, read from the code that spends it, so
// the leg cannot drift from the product. `spareActionPassCap()` is the shared three-action counter
// (rules.mjs; 0bd6 reads ONE counter against 3 at nine places); ATTACK_TAIL_CAP is the separate
// combat tail (`4 - local_c`, bot.mjs), which is why a 3-action pass can print 4 order lines.
import { spareActionPassCap } from "../../web/server/rules.mjs";
import { ATTACK_TAIL_CAP } from "../../web/server/bot.mjs";
import { evidenceDir } from "./evidence.mjs";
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
const BASE = (argOf("url", process.env.BASE || process.env.CHQ_BASE || process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) { console.error("usage: node pb788-air-live.mjs --url=<base> [--server-log=<path>]"); process.exit(2); }
const DEADLINE_MS = Math.max(60, Number(argOf("deadline", "900")) || 900) * 1000;
const ROUND_CAP = Math.max(6, Number(argOf("rounds", "90")) || 90);
// PB-798: the server's own stdout, teed by `tools/pinned-leg.mjs --server-log`. Without it there is
// no witness to grade and the leg says SKIPPED rather than guessing.
const SERVER_LOG = argOf("server-log", process.env.OPENCHQ_SERVER_LOG || "");
// Evidence goes INSIDE the worktree by default (PB-301): an absolute NAS default throws on a host
// with no NAS and lets two lanes overwrite each other's rows. `--out=<dir>` still takes a path.
const OUT = evidenceDir("pb798-air", argOf("out", ""));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evidence = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  const row = { ok: Boolean(ok), label, detail: typeof detail === "string" ? detail.slice(0, 1500) : JSON.stringify(detail).slice(0, 1500) };
  evidence.push(row);
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + row.detail);
  writeFileSync(path.join(OUT, "pb788-air-live.json"),
    JSON.stringify({ base: BASE, server_log: SERVER_LOG || null, deadline_s: DEADLINE_MS / 1000, round_cap: ROUND_CAP, evidence }, null, 2));
}

// The service-log grammar (bot.mjs airLine). Anchored: a line is a witness only in full.
const AIR_LINE = /^bot (\S+) r(\d+) air (strike|transfer) (\S+) from (-?\d+),(-?\d+) to (-?\d+),(-?\d+)$/;
// THE ACTION GRAMMAR (PB-802). lobby.mjs prints ONE line per accepted event, and bot.mjs increments
// `spent` beside every accept site, so one action is one record — but the record identity, not the
// line count, is what A5 grades:
//   bot <room> rN buy <kind> at x,y                  (bot_buy, one per purchase = one action)
//   bot <room> rN facility <side> site <id> at x,y   (bot_facility, one per facility action)
//   bot <room> rN order <pieceId> -> x,y             (bot_order; the march AND the sea tail)
//   bot <room> rN air <verb> <planeId> from ... to ...  (bot_air, the witness above)
// NOT printed at all: bot_defend (the site-defence dispatch) and bot_garrison (the hold) — both
// spend the same shared counter — so any count from this log is a share of the spend, named as such.
const BOT_LINE = /^bot (\S+) r(\d+) (buy|facility|order|air)\b(.*)$/;
// placement.mjs SEA_KINDS: an `order` line on a hull is the 1224/1228 combat tail, not the march.
const SEA_KINDS = new Set(["cruiser", "carrier", "submarine", "destroyer", "battleship"]);
const pieceKind = (pieceId) => {
  const m = /^[a-z]+:(?:open:)?([a-z]+):\d+$/.exec(String(pieceId || ""));
  return m ? m[1] : "";
};
// A plane RED started the war with, from the setup loop's own namespace (match.mjs openingPieces).
// A mid-watch purchase is `<side>:<kind>:<n>` out of seat.bought and can never be this.
const STARTING_PLANE = /^red:open:aircraft:\d+$/;

// Tail the teed server log. Complete lines only: an unterminated tail is carried to the next read.
let logOffset = 0;
let logCarry = "";
const serverLines = [];
function drainServerLog() {
  if (!SERVER_LOG) return [];
  let buf;
  try { buf = readFileSync(SERVER_LOG); } catch { return []; }
  if (buf.length <= logOffset) return [];
  const chunk = buf.subarray(logOffset).toString("utf8");
  logOffset = buf.length;
  const text = logCarry + chunk;
  const parts = text.split("\n");
  logCarry = parts.pop();
  const fresh = parts.map((line) => line.replace(/\r$/, "")).filter((line) => line.length > 0);
  for (const line of fresh) serverLines.push(line);
  return fresh;
}

async function main() {
  const token = liveTestToken();
  if (!token) { mark(false, "the host's test token is present", "no OPENCHQ_TEST_TOKEN (run through live-with-token.sh, or pinned-leg's own default)"); return; }
  const version = await fetch(BASE + "/api/version").then((r) => r.json()).catch(() => null);
  mark(true, "served build read", JSON.stringify(version));

  if (!SERVER_LOG) {
    // A4: a URL run cannot read the server's stdout, so it cannot grade this witness at all.
    console.log("PASS the air witness is readable — SKIPPED (no server stdout: --url alone cannot see the server's own log; run node tools/pinned-leg.mjs --server-log <path> -- node tests/e2e/pb788-air-live.mjs)");
    evidence.push({ ok: true, skipped: true, label: "the air witness is readable — SKIPPED (no server stdout)", detail: "no OPENCHQ_SERVER_LOG" });
  }

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));

  // AIR LINES: the witness. Everything below the line is context and cannot move the verdict.
  const airLines = [];
  const foreignLines = [];             // grammar matches for some OTHER room — proves the filter bites
  const seenAir = new Set();
  const barLines = [];                 // message-bar sentences, context only
  const seenBar = new Set();
  const airDeltas = [];                // fog-visible piece deltas, context only
  // PB-802: round -> { records: Map(recordKey -> pass), lines }. `records` is the ACTION count
  // (deduped on the identity the line carries, so the same record printed twice is one action);
  // `lines` is kept beside it as the raw line count, labelled, and is never the graded number.
  const roundActions = new Map();
  let startingPlanes = [];
  let rounds = 0;
  let witness = null;
  let holdArmy = false;
  let starvationRounds = 0;

  const tally = (round, verb, rest) => {
    const key = Number(round) || 0;
    const row = roundActions.get(key) || { records: new Map(), lines: 0 };
    row.lines += 1;
    const ident = key + "|" + verb + "|" + String(rest || "").trim();
    if (!row.records.has(ident)) {
      let pass = verb;
      if (verb === "order") {
        const piece = /^(\S+)\s+->/.exec(String(rest || "").trim());
        pass = SEA_KINDS.has(pieceKind(piece ? piece[1] : "")) ? "sea" : "march";
      }
      row.records.set(ident, pass);
    }
    roundActions.set(key, row);
  };

  // The per-pass action counts of one round. The shared three-action counter is spent by buy,
  // defend, facility, garrison, air and the march; the hull dispatch is the separate combat tail.
  const byPassOf = (row) => {
    const byPass = { buy: 0, facility: 0, march: 0, air: 0, sea: 0 };
    if (!row) return byPass;
    for (const pass of row.records.values()) byPass[pass] += 1;
    return byPass;
  };
  // What the console can SHOW of the shared counter before the air call: buy and facility are
  // above the air gate, the march and the hull tail are below it, and the defence and garrison
  // are invisible. So `shared` (buy + facility + march) is a lower bound on the spend, never a
  // ceiling, and the leg says so wherever it prints the number.
  const sharedOf = (row) => {
    const byPass = byPassOf(row);
    return byPass.buy + byPass.facility + byPass.march;
  };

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
    // round 0 (view.mjs fog). The A2 test is the ID NAMESPACE (below), not this fogged capture —
    // the capture is printed so a reader can see how much of red's air was even visible.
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

    // Stand TWO of the human's land units four cells off the one RED SITE nearest a red aircraft:
    // four cells is inside the restricted air circle and far enough that the units do not overrun
    // the aircraft on the ground. One site, not eight — every threatened site costs red a pass action
    // on the defence pass, and the air tail needs one left (bot.mjs ordersFor).
    const pushFront = async (snap, limit = 2) => {
      if (holdArmy || !snap.blueLand.length) return 0;
      const planes = snap.redAir || [];
      const sites = (snap.redSites || []).map((s) => ({
        ...s,
        // Prefer a red site an aircraft is sitting on: that is where a strike's base reach comes from.
        airDist: Math.min(...planes.map((a) => Math.abs(a.x - s.x) + Math.abs(a.y - s.y)), 999),
      }));
      if (!sites.length) return 0;
      sites.sort((a, b) => a.airDist - b.airDist);
      const target = sites[0];   // ONE site: the cheapest way to keep a strike candidate alive
      const ranked = snap.blueLand
        .filter((p) => p.path === 0)
        .map((p) => ({ p, d: Math.abs(target.x - p.x) + Math.abs(target.y - p.y) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, Math.max(1, limit));
      let sent = 0;
      for (const { p } of ranked) {
        const around = [
          { x: Math.max(0, target.x - 4), y: target.y },
          { x: target.x + 4, y: target.y },
          { x: target.x, y: Math.max(0, target.y - 4) },
          { x: target.x, y: target.y + 4 },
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

    const readLine = (line) => {
      const act = BOT_LINE.exec(line);
      if (act && act[1] === opened.id) tally(act[2], act[3], act[4]);
      const air = AIR_LINE.exec(line);
      if (air) {
        const [, roomId, round, verb, planeId, fx, fy, tx, ty] = air;
        if (roomId !== opened.id) {
          foreignLines.push({ room: roomId, line });
          return;
        }
        if (seenAir.has(line)) return;
        seenAir.add(line);
        const row = { round: Number(round), verb, planeId, from: { x: Number(fx), y: Number(fy) }, to: { x: Number(tx), y: Number(ty) }, line };
        airLines.push(row);
        if (!witness) witness = row;
        console.log("AIR LINE r" + row.round + ": " + line);
      }
    };

    while (Date.now() - started < DEADLINE_MS) {
      for (const line of drainServerLog()) readLine(line);
      const snap = await page.evaluate(() => {
        const r = window.__chq.room() || {};
        const lines = [];
        try { for (const l of window.__chq.msgbar().lines) lines.push(String(l && l.text || "")); } catch { /* context only */ }
        for (const l of (Array.isArray(r.log) ? r.log : [])) lines.push(String(l && (l.text ?? l.line ?? l) || ""));
        const redAir = (r.pieces || []).filter((p) => p && p.side === "red" && (p.kind === "aircraft" || p.domain === "air"))
          .map((p) => ({ id: p.id, x: p.x, y: p.y, inactiveUntil: p.inactiveUntil ?? null, site: p.site ?? null }));
        const blueLand = (r.pieces || []).filter((p) => p && p.side === "blue" && p.kind !== "aircraft" && p.domain !== "sea")
          .map((p) => ({ id: p.id, x: p.x, y: p.y, kind: p.kind, path: Array.isArray(p.path) ? p.path.length : 0 }));
        const redSites = (r.sites || []).filter((s) => s && s.owner === "red").map((s) => ({ x: s.x, y: s.y }));
        return { round: Number(r.round) || 0, over: Boolean(r.over), lines, redAir, blueLand, redSites };
      });
      lastSnap = snap;

      // CONTEXT ONLY: the bar and the fog-visible deltas. Recorded so a reader can see they are
      // blind, never consulted for the verdict.
      for (const line of snap.lines || []) {
        const text = String(line || "");
        if (!text || seenBar.has(text)) continue;
        seenBar.add(text);
        barLines.push({ round: snap.round, line: text });
      }
      for (const plane of snap.redAir || []) {
        const was = before.get(plane.id);
        if (!was) { before.set(plane.id, plane); continue; }
        const moved = Number(plane.x) !== Number(was.x) || Number(plane.y) !== Number(was.y);
        const flew = plane.inactiveUntil !== null && Number.isFinite(Number(plane.inactiveUntil))
          && Number(plane.inactiveUntil) !== Number(was.inactiveUntil);
        if (moved || flew) {
          airDeltas.push({ round: snap.round, id: plane.id, from: was, to: plane, moved, flew });
          before.set(plane.id, plane);
        }
      }
      for (const [id, was] of [...before]) {
        if (!(snap.redAir || []).some((p) => p.id === id)) {
          airDeltas.push({ round: snap.round, id, gone_from_view: true, was });
          before.delete(id);
        }
      }

      if (snap.round !== lastRound) {
        lastRound = snap.round;
        rounds = Math.max(rounds, snap.round);
        ordersSent += await pushFront(snap);
        await page.evaluate(() => window.__chq.send({ op: "run" })).catch(() => {});

        // A5 (PB-802): aim at the beat. Three straight rounds at the shared cap with no air record
        // is the air call being starved or refused; holding the human army removes the
        // threatened-site spend and lets the pass reach airDispatch with budget left.
        const recent = [];
        for (let r = Math.max(1, snap.round - 2); r <= snap.round; r += 1) recent.push(roundActions.get(r) || null);
        const BUDGET_SHARED = spareActionPassCap();
        const full = recent.length === 3 && recent.every((row) => row
          && byPassOf(row).air === 0 && sharedOf(row) >= BUDGET_SHARED);
        starvationRounds = full ? starvationRounds + 1 : 0;
        if (full && !holdArmy && !witness) {
          holdArmy = true;
          console.log("HOLD the human army from r" + snap.round +
            ": red reached the shared cap of " + BUDGET_SHARED +
            " actions three rounds running with no air record — holding so no site stays threatened (bot.mjs ordersFor)");
        }
        if (snap.round % 10 === 0) {
          const near = (snap.blueLand || []).map((p) => Math.min(...(snap.redAir || []).map((a) => Math.abs(a.x - p.x) + Math.abs(a.y - p.y)), 999));
          const pending = (snap.blueLand || []).filter((p) => Number(p.path) > 0).length;
          console.log("WATCH r" + snap.round + " redAir=" + JSON.stringify(snap.redAir) + " nearestBlueToRedAir=" + JSON.stringify(near.sort((a, b) => a - b).slice(0, 5)) + " blueUnitsUnderOrders=" + pending + (holdArmy ? " HOLDING" : ""));
        }
      }
      if (snap.over) { console.log("the match ended at round " + snap.round); }
      if (witness || snap.over || snap.round >= ROUND_CAP) break;
      await sleep(1200);
    }
    for (const line of drainServerLog()) readLine(line);

    mark(rounds >= 1, "the live room ran at least one round on the served clock", JSON.stringify({ rounds, ordersSent, ms: Date.now() - started }));

    // ---- A1: the verdict is the line ------------------------------------------------------------
    const witnessArm = "the RED bot flew — an airLine in the server's own log for this room";
    mark(Boolean(witness), witnessArm,
      witness ? witness.line : JSON.stringify({ airLines: 0, foreignRoomLines: foreignLines.length, barLines: barLines.length, airDeltas: airDeltas.length }));

    // ---- A2: it was red's own starting plane ----------------------------------------------------
    if (witness) {
      const owned = STARTING_PLANE.test(String(witness.planeId));
      mark(owned, "the flight is on a plane RED started the war with (red:open:aircraft:N, not a mid-watch purchase)",
        JSON.stringify({ planeId: witness.planeId, startingNamespace: STARTING_PLANE.source, seenAtOpen: startingPlanes.map((p) => p.id).slice(0, 8) }));
    } else {
      mark(true, "the flight is on a plane RED started the war with — NOT REACHED (no line to attribute)",
        JSON.stringify({ startingNamespace: STARTING_PLANE.source }));
    }

    // ---- A3: context rows, printed, never decisive ----------------------------------------------
    mark(true, "context only — message-bar / room-log sentences (cannot move the verdict)",
      JSON.stringify({ count: barLines.length, sample: barLines.slice(0, 4) }));
    mark(true, "context only — fog-visible red-air deltas (cannot move the verdict)",
      JSON.stringify({ count: airDeltas.length, sample: airDeltas.slice(0, 4) }));
    mark(true, "context — grammar matches for some OTHER room (the room-id filter is the correlation proof)",
      JSON.stringify({ count: foreignLines.length, sample: foreignLines.slice(0, 3) }));

    // ---- A5: the pass's action spend, counted by ACTION (PB-802) --------------------------------
    // The field is `actions`: distinct accepted order records, one per pass action. `lines` is kept
    // beside it as the raw console-line count and is never the graded number. The budget it is
    // compared with is the shipped one: the shared three-action counter (spareActionPassCap) plus
    // the separate combat tail (ATTACK_TAIL_CAP, `4 - local_c`) that runs after it.
    const BUDGET_SHARED = spareActionPassCap();
    const BUDGET_TAIL = ATTACK_TAIL_CAP;
    mark(true, "the pass budget A5 compares against (shared counter / combat tail), read from the product",
      JSON.stringify({ shared: BUDGET_SHARED, tail: BUDGET_TAIL,
        source: "web/server/rules.mjs spareActionPassCap(); web/server/bot.mjs ATTACK_TAIL_CAP" }));
    const perRound = [...roundActions.entries()].sort((a, b) => a[0] - b[0]).map(([round, row]) => {
      const byPass = byPassOf(row);
      return {
        r: round,
        byPass,
        actions: row.records.size,
        shared: byPass.buy + byPass.facility + byPass.march,
        tail: byPass.sea,
        lines: row.lines,
      };
    });
    const withAir = perRound.filter((row) => row.byPass.air > 0).length;
    const atCap = perRound.filter((row) => row.shared >= BUDGET_SHARED).length;
    const underCap = perRound.filter((row) => row.shared < BUDGET_SHARED).length;
    console.log("RED ACTION COUNTS (actions = distinct accepted order records, one per pass action;"
      + " shared cap " + BUDGET_SHARED + ", combat tail " + BUDGET_TAIL
      + "; bot_defend/bot_garrison print nothing, so `shared` is the visible share of the counter,"
      + " and `lines` is the raw line count kept for comparison): "
      + JSON.stringify(perRound.slice(-14)));
    if (!witness) {
      const story = atCap > 0 && underCap === 0
        ? "the visible shared spend reached the cap of " + BUDGET_SHARED + " in every counted round and no"
          + " air record was filed; the march prints AFTER the air call (bot.mjs ordersFor), so this is"
          + " either airDispatch reached with budget left and returning 0, or a defence/garrison action"
          + " (both print nothing) took the last slot — the console cannot separate the two"
        : underCap > 0
          ? "the visible shared spend stayed under the cap in " + underCap + " round(s) and still filed no"
            + " air record — airDispatch was reached with budget left and returned 0 (no ready plane / no"
            + " candidate site / no strike target), or a garrison hold (which prints nothing) took the"
            + " last slot"
          : "no action records were matched for this room at all — the console tee or the bot log loop is"
            + " not reaching this leg";
      mark(true, "the window's story when it closes without a line",
        JSON.stringify({ story, rounds: perRound.length, atCap, underCap, withAir, budget: { shared: BUDGET_SHARED, tail: BUDGET_TAIL } }));
    } else {
      mark(true, "the window's story",
        JSON.stringify({ rounds: perRound.length, atCap, underCap, withAir, holdArmy, budget: { shared: BUDGET_SHARED, tail: BUDGET_TAIL } }));
    }

    mark(pageErrors.length === 0, "0 page errors across the watch", JSON.stringify(pageErrors.slice(0, 4)));

    writeFileSync(path.join(OUT, "room-final.json"), JSON.stringify({
      opened, round: lastRound,
      lastSnap: lastSnap ? { round: lastSnap.round, redAir: lastSnap.redAir, blueLand: lastSnap.blueLand, lines: (lastSnap.lines || []).slice(-40) } : null,
      startingPlanes, airLines, foreignLines, barLines, airDeltas, roundActions: perRound, witness, rounds, ordersSent, holdArmy,
    }, null, 2) + "\n");
    writeFileSync(path.join(OUT, "air-lines.txt"), airLines.map((row) => row.line).join("\n") + (airLines.length ? "\n" : ""));
    writeFileSync(path.join(OUT, "server-log.txt"), serverLines.join("\n") + (serverLines.length ? "\n" : ""));
    try { await page.screenshot({ path: path.join(OUT, "pb788-air-live.png") }); } catch { /* the shot is a courtesy */ }
  } finally {
    try { await context.close(); } catch { /* idem */ }
    try { await browser.close(); } catch { /* idem */ }
  }

  let verdict = "PB788_AIR_LIVE_RED";
  if (!SERVER_LOG) verdict = "PB788_AIR_LIVE_SKIP";
  else if (witness) verdict = "PB788_AIR_LIVE_OK";
  console.log(verdict + " — " + evidence.length + " arms, " + failed + " failed, witness="
    + (witness ? JSON.stringify(witness.line) : "null") + (SERVER_LOG ? "" : " (no server stdout: SKIPPED, not graded)"));
  if (verdict === "PB788_AIR_LIVE_RED") process.exitCode = 1;
  else if (verdict === "PB788_AIR_LIVE_SKIP") process.exitCode = 3;
}

await main();
