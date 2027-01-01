// PB-1089 live leg: the round-0 oil readout vs the first settlement, on the served path.
// 1986, peace-wait, no orders, speed 6 - ONE arm, characterization only.
//
//   node tests/e2e/pb1089-r0-oil-gap.mjs                 # starts its own server
//   node tests/e2e/pb1089-r0-oil-gap.mjs --url=<base>    # use a running server
//   [--expect=<sha-prefix>] [--out=dir]
//
// Card of record: /mnt/nas/host-ops/openchq/pb1089/pb1089_card.md (PM #21161 item 3).
// Manual grounding: l.117-118 - Monitor One's In/Out readout is meant to PREDICT the reserve
// change. The card's open question (which side disagrees with the original) is left open here:
// this leg records numbers, it rules on nothing.
//
// What the leg pins (measured at base c0a0cdf - ac1-census.md, ac2-base/verdict.json):
//   * the r0 readout: in 2200 / out 1870 / held 3000, drawn in the OPENING frame
//     (resources.mjs roundFrame gate false at round 0: own-flag term 120, no piece term),
//   * the r0 -> r1 held delta: 3000 -> 3388 (+388), settled in the ROUND frame after the
//     tick advanced the round (out 1812: piece term 62, no blue flag term),
//   * the gap as a NUMBER: predicted +330 vs settled +388 -> 58. Recorded, not judged.
//   * the r1+ pairing: three consecutive transitions where
//       held[r+1] - held[r] == in[r] - out[r]
//     with in/out from the SAME frame as held[r], in > 0, unmet/short false, held clear of
//     the floor (40) and the cap (10000), and the flow stable between the two frames -
//     the pairing the readout DOES keep from r1 onward.
//
// The pins are characterization: if the served build drifts, the marks red with the actual
// figures in the detail - that is the pin working, not a correctness verdict. The peace-wait,
// the Begin Hostilities press and the collector follow the PB-1085 leg (peace-wait.mjs is the
// PB-569 4/4 helper: the clock is proved by state, the press by the human seat, PB-521).
// The collector is installed BEFORE the press so the round-0 frame is sampled during the cold
// war itself, not raced against the first tick.
//
// Exit 0 only when every mark passes; verdict.json carries the gap object and the round table.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";
import { peaceState, ensurePeaceClock, waitForPeaceElapsed } from "./peace-wait.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OIL_ERA = "1986";
const SPEED = 6;                 // config speeds[6] = 0.6 s/round
const FLOOR = 40;                // config resources.fuel.reserveFloor
const CAP = 10000;               // config resources.fuel.reserveCap
const SCAN_MAX_ROUND = 20;       // scan budget for a clean 3-transition window
const OUT = evidenceDir("pb1089-r0-oil-gap", argOf("out"));
mkdirSync(OUT, { recursive: true });
const VIEWPORT = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The characterization pins - measured on the served 1986 deal at base c0a0cdf.
const PIN = {
  r0In: 2200, r0Out: 1870, r0Held: 3000,     // the r0 readout (opening frame)
  r1Held: 3388, r1Out: 1812,                 // the first settled frame (round frame)
  delta: 388,                                 // held[r1] - held[r0]
  predicted: 330,                             // in - out at r0 (what the readout promises)
  gap: 58,                                    // settled delta - predicted, as a number
};

const results = [];
const pageErrors = [];
const check = (ok, label, detail = "") => {
  results.push({ ok: Boolean(ok), label, detail: String(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + detail : ""));
  return Boolean(ok);
};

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
    const env = { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 15000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

async function serveVersion(base) {
  return fetch(base + "/api/version", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
}

// One signed-in page at the leg viewport, the era opened, and the whole oil surface read in ONE
// page task: the wire row and the purse chip's title from the same frame (the pb850 pattern).
async function openEra(browser, base, era, tag) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(tag + ": " + String(e && e.message ? e.message : e)));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "pb1089" + era + Date.now().toString(36).slice(-6);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 10));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  }
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((w) => window.__chq.room() && String(window.__chq.room().era) === w, era, { timeout: 25000, polling: 100 });
  return { context, page };
}

function readOilSurface(page) {
  return page.evaluate(() => {
    const room = window.__chq.room() || {};
    const seat = room.seat || {};
    const oil = seat.oil || null;
    const purse = document.getElementById("purseChip");
    return {
      round: Number(room.round),
      clock: room.clock || null,
      speed: room.speed === undefined ? null : Number(room.speed),
      peace: room.peace ? { active: room.peace.active === true, units: room.peace.units, coldWar: room.peace.coldWar === true, canResume: room.peace.canResume === true } : null,
      seatOil: oil ? {
        in: oil.in, out: oil.out, held: oil.held, demand: oil.demand, supplied: oil.supplied,
        cap: oil.cap, unmet: oil.unmet === true, short: oil.short === true, dry: oil.dry === true,
        uses: oil.uses !== false,
      } : null,
      title: purse ? String(purse.title || "") : null,
    };
  });
}

// ---------------- the single 1986 arm -----------------------------------------------------------------

function gradeTransition(prev, cur) {
  const p = prev.oil;
  const c = cur.oil;
  const numeric = Boolean(p && c)
    && [p.in, p.out, p.held, c.in, c.out, c.held].every((v) => Number.isFinite(Number(v)));
  const inpos = numeric && Number(p.in) > 0 && Number(c.in) > 0;
  const guards = numeric
    && p.unmet === false && c.unmet === false
    && p.short === false && c.short === false
    && p.uses === true && c.uses === true
    && Number(p.held) > FLOOR && Number(p.held) < CAP
    && Number(c.held) > FLOOR && Number(c.held) < CAP
    && Number(p.in) === Number(c.in) && Number(p.out) === Number(c.out); // stable flow: no capture mid-window
  const delta = numeric ? Number(c.held) - Number(p.held) : null;
  const expected = numeric ? Number(p.in) - Number(p.out) : null;
  const deltaOk = numeric && Math.abs(delta - expected) <= 1e-6;
  const reasons = [];
  if (!numeric) reasons.push("non-numeric figure");
  if (!inpos) reasons.push("in not > 0");
  if (!guards) reasons.push("guard (unmet/short/uses/held-range/flow-stability)");
  if (!deltaOk) reasons.push("delta " + delta + " != in - out (" + expected + ")");
  return { from: prev.round, to: cur.round, numeric, inpos, guards, deltaOk, delta, expected,
    prev: { in: p && p.in, out: p && p.out, held: p && p.held, unmet: p && p.unmet, short: p && p.short },
    cur: { in: c && c.in, out: c && c.out, held: c && c.held, unmet: c && c.unmet, short: c && c.short },
    pass: numeric && inpos && guards && deltaOk, reasons };
}

async function oilGapArm(browser, base, tag) {
  const { context, page } = await openEra(browser, base, OIL_ERA, tag);
  const verdict = { arm: OIL_ERA, tag };
  try {
    // The opening surface: round 0 during the cold war. This is the r0 readout frame - the
    // page draws it before any tick, and the peace skips the fuel ledger (PB-245), so held
    // sits at the deal's 3000 for the whole peace.
    const opening = await readOilSurface(page);
    verdict.opening = opening;
    check(Boolean(opening.peace && opening.peace.active === true && Number(opening.peace.units) > 0 && opening.peace.coldWar === true),
      "1986-PEACE-OPENS", JSON.stringify(opening.peace));
    check(Boolean(opening.seatOil) && /oil in /.test(opening.title || ""),
      "1986-PEACE-TITLE-CARRIES-READOUT", String(opening.title));

    // The collector goes in BEFORE the press: the round-0 frame is sampled during the cold war
    // itself, so the r0 -> r1 delta never races the first tick. 25 ms in-page, one sample per
    // distinct (round, oil) state (the PB-1085 collector, unchanged).
    await page.evaluate(() => {
      window.__pb1089 = { samples: [], started: Date.now(), stopped: false };
      window.__pb1089Timer = setInterval(() => {
        const store = window.__pb1089;
        if (store.stopped) return;
        const room = window.__chq.room();
        if (!room || !room.seat) return;
        const oil = room.seat.oil || null;
        const purse = document.getElementById("purseChip");
        const s = {
          t: Date.now() - store.started,
          round: Number(room.round),
          speed: room.speed === undefined ? null : Number(room.speed),
          clock: room.clock || null,
          oil: oil ? {
            in: oil.in, out: oil.out, held: oil.held, demand: oil.demand, supplied: oil.supplied,
            cap: oil.cap, unmet: oil.unmet === true, short: oil.short === true, dry: oil.dry === true,
            uses: oil.uses !== false,
          } : null,
          titleHasOil: purse ? /oil in /.test(String(purse.title || "")) : null,
        };
        const key = s.round + "|" + JSON.stringify(s.oil);
        const last = store.samples[store.samples.length - 1];
        if (!last || last.key !== key) { s.key = key; store.samples.push(s); }
        if (store.samples.length > 800) { store.stopped = true; clearInterval(window.__pb1089Timer); }
      }, 25);
    });

    const clock = await ensurePeaceClock(page);
    check(clock.running === true, "1986-CLOCK-RUNNING", JSON.stringify(clock));

    const waited = await waitForPeaceElapsed(page, { timeout: 300000, poll: 250, keepRunning: true });
    check(waited.elapsed === true, "1986-PEACE-ELAPSED", JSON.stringify(waited));
    if (waited.elapsed !== true) throw new Error("the mandatory peace never elapsed: " + JSON.stringify(waited));

    // Begin Hostilities: the human seat presses it (PB-521 - the bot never does), and only once
    // the counter has armed the press. The dialog is closed by state, never by a swallowed click.
    await page.click('.navbtn[data-dialog="war"]');
    const pressed = await page.waitForFunction(() => {
      const btn = [...document.querySelectorAll("#dialogBody button")].find((b) => /hostilit/i.test(b.textContent || ""));
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    }, null, { timeout: 20000 }).then(() => true).catch(() => false);
    await page.click("#dialogClose").catch(() => {});
    await page.waitForFunction(() => {
      const el = document.querySelector("#dialog");
      return !el || el.classList.contains("hidden") || el.getAttribute("aria-hidden") === "true";
    }, null, { timeout: 5000 }).catch(() => {});
    await sleep(500);
    const afterPeace = await peaceState(page);
    const afterWar = await readOilSurface(page);
    check(pressed === true && Boolean(afterPeace) && afterPeace.active === false,
      "1986-WAR-STARTED", JSON.stringify({ pressed, afterPeace, round: afterWar.round }));
    check(afterWar.clock === "running", "1986-CLOCK-RUNNING-AFTER-WAR", JSON.stringify({ clock: afterWar.clock }));
    if (afterWar.clock !== "running") {
      const again = await ensurePeaceClock(page);
      check(again.running === true, "1986-CLOCK-RUNNING-AFTER-WAR-REPROVED", JSON.stringify(again));
    }
    if (!(afterPeace && afterPeace.active === false)) throw new Error("the war did not start: " + JSON.stringify(afterPeace));

    await page.evaluate((w) => window.__chq.send({ op: "speed", speed: w }), SPEED);

    // Collect until a 3-transition window at r >= 1 grades clean, or the scan budget runs out.
    // A stalled clock is re-proved by state (the pb569 pattern), never assumed.
    const collectStarted = Date.now();
    let samples = [];
    let lastMax = -1;
    let lastBump = Date.now();
    let restarts = 0;
    let windowRows = null;
    while (Date.now() - collectStarted < 120000) {
      const state = await page.evaluate(() => {
        const store = window.__pb1089 || { samples: [], stopped: true };
        const max = store.samples.reduce((m, s) => Math.max(m, s.round), 0);
        return { samples: store.samples, max, stopped: store.stopped };
      });
      samples = state.samples;
      const perRound = new Map();
      for (const s of samples) if (!perRound.has(s.round)) perRound.set(s.round, s);
      const maxRound = state.max;
      const rows = [];
      for (let r = 1; r + 1 <= maxRound; r += 1) {
        const prev = perRound.get(r);
        const cur = perRound.get(r + 1);
        if (prev && cur) rows.push(gradeTransition(prev, cur));
      }
      for (let i = 0; i + 2 < rows.length; i += 1) {
        if (rows[i].pass && rows[i + 1].pass && rows[i + 2].pass) { windowRows = rows.slice(i, i + 3); break; }
      }
      verdict.transitions = rows;
      if (windowRows) break;
      if (maxRound >= SCAN_MAX_ROUND) break;
      if (maxRound > lastMax) { lastMax = maxRound; lastBump = Date.now(); }
      else if (Date.now() - lastBump > 6000) {
        const again = await ensurePeaceClock(page);
        restarts += 1;
        console.log("[pb1089] rounds stalled at " + maxRound + " - re-proved the clock (" + JSON.stringify(again) + "), restart " + restarts);
        lastBump = Date.now();
      }
      await sleep(700);
    }
    await page.evaluate(() => {
      if (window.__pb1089) window.__pb1089.stopped = true;
      if (window.__pb1089Timer) clearInterval(window.__pb1089Timer);
    });
    const finalState = await page.evaluate(() => (window.__pb1089 || { samples: [] }).samples);
    const perRound = new Map();
    for (const s of finalState) if (!perRound.has(s.round)) perRound.set(s.round, s);
    verdict.rounds = [...perRound.entries()].sort((a, b) => a[0] - b[0]).map(([round, s]) => ({
      round, speed: s.speed, clock: s.clock, titleHasOil: s.titleHasOil,
      in: s.oil ? s.oil.in : null, out: s.oil ? s.oil.out : null, held: s.oil ? s.oil.held : null,
      demand: s.oil ? s.oil.demand : null, supplied: s.oil ? s.oil.supplied : null,
      unmet: s.oil ? s.oil.unmet : null, short: s.oil ? s.oil.short : null, uses: s.oil ? s.oil.uses : null,
    }));
    verdict.collect = { restarts, waitedMs: Date.now() - collectStarted, sampleCount: finalState.length };
    console.log("[pb1089] round table (in / out / held):");
    for (const row of verdict.rounds) {
      console.log("  round " + row.round + ": in " + row.in + " / out " + row.out + " / held " + row.held
        + " (demand " + row.demand + ", supplied " + row.supplied + ", unmet " + row.unmet + ", short " + row.short + ")");
    }

    // ---- the r0 readout pin --------------------------------------------------------------------------------
    const r0 = perRound.get(0);
    const r0o = r0 && r0.oil;
    const openingWire = opening.seatOil;
    const titleAgrees = Boolean(opening && openingWire)
      && (() => {
        const parsed = /oil in (\d+)( \/ need (\d+))? \/ out (\d+) \/ reserve (\d+)( of (\d+))?/.exec(opening.title || "");
        return Boolean(parsed)
          && Number(parsed[1]) === Number(openingWire.in)
          && Number(parsed[4]) === Number(openingWire.out)
          && Number(parsed[5]) === Number(openingWire.held);
      })();
    check(Boolean(r0o) && r0.round === 0
      && Number(r0o.in) === PIN.r0In && Number(r0o.out) === PIN.r0Out && Number(r0o.held) === PIN.r0Held
      && r0o.uses === true && r0o.unmet === false && r0o.short === false,
      "1986-R0-READOUT",
      JSON.stringify({ pinned: PIN, sampled: r0o ? { round: r0.round, in: r0o.in, out: r0o.out, held: r0o.held, uses: r0o.uses, unmet: r0o.unmet, short: r0o.short } : null,
        openingWire: openingWire ? { in: openingWire.in, out: openingWire.out, held: openingWire.held } : null, titleAgrees }));
    check(titleAgrees, "1986-R0-TITLE-AGREES",
      "the r0 purse title parses and agrees with the r0 wire in the SAME frame: " + String(opening && opening.title));

    // ---- the r0 -> r1 delta and the gap, as numbers ----------------------------------------------------------
    const r1 = perRound.get(1);
    const r1o = r1 && r1.oil;
    const delta = r0o && r1o ? Number(r1o.held) - Number(r0o.held) : null;
    const predicted = r0o ? Number(r0o.in) - Number(r0o.out) : null;
    const settleOut = r0o && Number.isFinite(delta) ? Number(r0o.in) - delta : null;
    const gap = Number.isFinite(predicted) && Number.isFinite(delta) ? delta - predicted : null;
    verdict.gap = {
      readoutIn: r0o ? Number(r0o.in) : null, readoutOut: r0o ? Number(r0o.out) : null,
      predicted, heldR0: r0o ? Number(r0o.held) : null,
      heldR1: r1o ? Number(r1o.held) : null, settleDelta: delta, settleOut,
      r1ReadoutOut: r1o ? Number(r1o.out) : null, gap,
      note: "recorded as numbers at the served base; which side matches the original is left open by the card - no correctness claim",
    };
    check(Boolean(r1o) && r1.round === 1 && delta === PIN.delta
      && Number(r1o.held) === PIN.r1Held && Number(r1o.out) === PIN.r1Out,
      "1986-R0R1-DELTA",
      JSON.stringify({ pinned: { delta: PIN.delta, r1Held: PIN.r1Held, r1Out: PIN.r1Out },
        sampled: r1o ? { round: r1.round, held: r1o.held, out: r1o.out, delta } : "no round-1 sample" }));
    check(gap === PIN.gap && predicted === PIN.predicted && settleOut === PIN.r1Out,
      "1986-GAP",
      "gap recorded as a number: readout(r0) predicts +" + predicted + " (in " + (r0o && r0o.in) + " - out " + (r0o && r0o.out)
      + "), held moved +" + delta + " (" + (r0o && r0o.held) + " -> " + (r1o && r1o.held) + "), settled-frame out "
      + settleOut + " -> gap " + gap + ". Measured; the card leaves which side disagrees with the original open.");

    // ---- the r1+ pairing window ---------------------------------------------------------------------------
    const rows = verdict.transitions || [];
    for (const row of rows) {
      check(row.pass, "1986-DELTA-R" + row.from,
        "held " + row.prev.held + " -> " + row.cur.held + " (delta " + row.delta + " vs in - out " + row.expected + ")"
        + (row.pass ? "" : " :: " + row.reasons.join("; ")));
    }
    check(Array.isArray(windowRows) && windowRows.length === 3, "1986-R1PLUS-WINDOW",
      windowRows ? "three consecutive transitions R" + windowRows[0].from + "-R" + windowRows[2].to
        + " pass: " + windowRows.map((r) => "R" + r.from + " delta " + r.delta + " == " + r.expected).join(", ")
        : "no window of 3 consecutive passing transitions within round " + SCAN_MAX_ROUND);

    // ---- the final frame's painted surface, cross-checked against the wire in ONE task ----------------------
    const titleRead = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      const purse = document.getElementById("purseChip");
      return { round: Number(room.round), oil: (room.seat || {}).oil || null, title: purse ? String(purse.title || "") : "" };
    });
    const parsedFinal = /oil in (\d+)( \/ need (\d+))? \/ out (\d+) \/ reserve (\d+)( of (\d+))?/.exec(titleRead.title || "");
    const wireFinal = titleRead.oil;
    check(Boolean(parsedFinal) && wireFinal
      && Number(parsedFinal[1]) === Number(wireFinal.in) && Number(parsedFinal[4]) === Number(wireFinal.out)
      && Number(parsedFinal[5]) === Number(wireFinal.held)
      && (wireFinal.cap === null || wireFinal.cap === undefined || Number(parsedFinal[7]) === Number(wireFinal.cap)),
      "1986-DOM-TITLE", JSON.stringify({ round: titleRead.round, parsed: parsedFinal ? parsedFinal.slice(1) : null,
        wire: wireFinal ? { in: wireFinal.in, out: wireFinal.out, held: wireFinal.held, cap: wireFinal.cap } : null }));

    check(pageErrors.filter((e) => e.startsWith(tag)).length === 0, "1986-PAGE-ERRORS",
      pageErrors.filter((e) => e.startsWith(tag)).join(" | ") || "none");
  } finally {
    await context.close().catch(() => {});
  }
  return verdict;
}

// ---------------- main -------------------------------------------------------------------------------------

let server = null;
let BASE = GIVEN;

try {
  if (!BASE) {
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb1089-"));
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    check(true, "a local server answers", BASE);
  } else {
    const v = await serveVersion(BASE);
    check(Boolean(v), "the given host answers /api/version", JSON.stringify(v));
  }
  const served = await serveVersion(BASE);
  check(Boolean(served && served.commit), "the served build names its commit", JSON.stringify(served));

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  let arms = null;
  try {
    arms = await oilGapArm(browser, BASE, "1986");
  } finally {
    await browser.close().catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb1089-r0-oil-gap", base: BASE, served, viewport: VIEWPORT, speed: SPEED,
    floor: FLOOR, cap: CAP, scanMaxRound: SCAN_MAX_ROUND, pins: PIN,
    pairing: "held[r+1] - held[r] == in[r] - out[r], in/out from the same frame as held[r]; in > 0; unmet/short false; held clear of floor/cap",
    gap: arms.gap, rounds: arms.rounds, transitions: arms.transitions, ordersIssued: 0,
    checks: results, passed: results.length - failed.length, failed: failed.length,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB1089 summary (" + BASE + ")");
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  gap recorded: " + JSON.stringify(arms.gap));
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  console.log(failed.length ? "PB1089_OIL_GAP_FAIL" : "PB1089_OIL_GAP_OK");
  if (server) server.kill("SIGKILL");
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb1089 leg threw: " + (err && err.stack ? err.stack : err));
  console.log("PB1089_OIL_GAP_FAIL");
  if (server) server.kill("SIGKILL");
  process.exit(1);
}
