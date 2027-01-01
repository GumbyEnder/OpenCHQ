// PB-1085 live leg: the 1986 oil readout on the served path, round by round, and the free-era
// absence set - one Playwright spec, three arms.
//
//   node tests/e2e/pb1085-oil-readout.mjs                 # starts its own server
//   node tests/e2e/pb1085-oil-readout.mjs --url=<base>    # use a running server
//   [--expect=<sha-prefix>] [--out=dir]
//
// Card of record: /mnt/nas/host-ops/openchq/pb1085/pb1085_card.md (#21052 + binding amendment
// #21077). Manual grounding: manual_pages.txt l.114, l.117-118 (Monitor's In/Out and the red
// warning), l.171 (the need bar above Out), l.280-281 (the Alternate Function), l.440.
//
// The 1986 arm (amendment item 3):
//   * the cold war is waited with peace-wait.mjs (waitForPeaceElapsed + ensurePeaceClock - the
//     real-time window, stall-restarted by state, never by a counter delta), Begin Hostilities is
//     pressed by the human seat (PB-521: the bot never presses it), and peace.active === false plus
//     a running clock are asserted BEFORE any sample is taken. pb850's 800 ms click is not copied:
//     it can leave the room frozen in peacetime.
//   * speed 6 (config speeds[6] = 0.6 s/round), no orders issued, no bombing. A 25 ms in-page
//     collector samples every distinct (round, oil) state; transitions are graded from round >= 1
//     (never from round 0: oilFlow's roundFrame = round > 0 changes the shape of Out between r0 and
//     r1), and the leg needs THREE CONSECUTIVE transitions where
//       held[r+1] - held[r] == in[r] - out[r]
//     with in and out read from the SAME frame as held[r] (the prev-frame pairing the amendment
//     names), in > 0 on both frames, unmet and short false on both frames, held clear of the floor
//     (40) and the cap (10000), and the flow itself stable between the two frames (a bot capture
//     mid-window contaminates the pairing; such a transition is graded and named, and the scan
//     carries on to the next window).
//   * the painted surfaces are read from the .title and the Economy Stocks row - never from
//     purseChip.textContent, which is the cash+income summary only (PB-180). The title and the
//     Stocks row are each cross-checked against the wire in ONE page task, the pb850 pattern.
//
// The 1942 arm (amendment item 2): the DOM shows no oil budget figures - none in the .pursechip
// title or text, none in the Stocks line, no "Opponent oil" row, no .oilword, no .oilshort - while
// the wire still carries seat.oil.uses === false and seat.foeOil.uses === false, and
// Object.hasOwn(seat, "oil") === true is recorded as a FACT, not a failure (PB-365/366: the panel
// omits, the wire informs). Two rounds are run at speed 6 so the absence is proved past the deal
// frame and the free-era pin (held = cap every round, settleOil) is recorded.
//
// The 1918 arm: the same reads, RECORDED. The card's UNVERIFIED note ("whether that era uses oil")
// is resolved from observed served behavior only: config resources.fuel.freeEras names 1918, and
// the leg records what the build actually does. Whether the ORIGINAL 1918 scenario used oil stays
// UNVERIFIED - this leg makes no claim about the exe.
//
// Exit 0 only when every mark passes; verdict.json carries the round-by-round table the ship
// report needs.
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
const FREE_ERA = "1942";
const RECORD_ERA = "1918";
const SPEED = 6;                 // config speeds[6] = 0.6 s/round
const FLOOR = 40;                // config resources.fuel.reserveFloor
const CAP = 10000;               // config resources.fuel.reserveCap
const SCAN_MAX_ROUND = 20;       // scan budget for a clean 3-transition window
const OUT = evidenceDir("pb1085-oil-readout", argOf("out"));
mkdirSync(OUT, { recursive: true });
const VIEWPORT = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

// One signed-in page at the leg viewport, an era opened, and the whole oil surface read in ONE
// page task: the wire row, the purse chip's title/text/classes, all from the same frame.
async function openEra(browser, base, era, tag) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(tag + ": " + String(e && e.message ? e.message : e)));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "pb1085" + era + Date.now().toString(36).slice(-6);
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
      hasOilKey: Object.prototype.hasOwnProperty.call(seat, "oil"),
      seatOil: oil ? {
        in: oil.in, out: oil.out, held: oil.held, demand: oil.demand, supplied: oil.supplied,
        cap: oil.cap, unmet: oil.unmet === true, short: oil.short === true, dry: oil.dry === true,
        uses: oil.uses !== false,
      } : null,
      foeOil: seat.foeOil ? { uses: seat.foeOil.uses !== false, held: seat.foeOil.held, in: seat.foeOil.in, out: seat.foeOil.out } : null,
      title: purse ? String(purse.title || "") : null,
      text: purse ? String(purse.textContent || "") : null,
      oilword: purse ? Boolean(purse.querySelector(".oilword")) : null,
      oilshortClass: purse ? purse.classList.contains("oilshort") : null,
      oilSide: purse ? purse.getAttribute("data-oil-side") : null,
      viewport: { w: window.innerWidth, h: window.innerHeight },
    };
  });
}

// ---------------- the 1986 arm ---------------------------------------------------------------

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

async function oilEraArm(browser, base, tag) {
  const { context, page } = await openEra(browser, base, OIL_ERA, tag);
  const verdict = { arm: OIL_ERA, tag };
  try {
    const opening = await readOilSurface(page);
    verdict.opening = opening;
    check(opening.viewport.w === VIEWPORT.width && opening.viewport.h === VIEWPORT.height,
      "1986-viewport", JSON.stringify(opening.viewport));
    check(Boolean(opening.peace && opening.peace.active === true && Number(opening.peace.units) > 0 && opening.peace.coldWar === true),
      "1986-PEACE-OPENS", JSON.stringify(opening.peace));
    check(Boolean(opening.seatOil) && /oil in /.test(opening.title || ""),
      "1986-PEACE-TITLE-CARRIES-READOUT", String(opening.title));

    const clock = await ensurePeaceClock(page);
    check(clock.running === true, "1986-CLOCK-RUNNING", JSON.stringify(clock));

    const waited = await waitForPeaceElapsed(page, { timeout: 300000, poll: 250, keepRunning: true });
    check(waited.elapsed === true, "1986-PEACE-ELAPSED", JSON.stringify(waited));
    if (waited.elapsed !== true) throw new Error("the mandatory peace never elapsed: " + JSON.stringify(waited));

    // Begin Hostilities: the human seat presses it (PB-521 - the bot never does), and only once
    // the counter has armed the press (canResume). The dialog is closed by state, never by a
    // swallowed click.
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

    // The collector: 25 ms in-page, one sample per distinct (round, oil) state, so no CDP
    // round-trip can slip between a round and its readout.
    await page.evaluate(() => {
      window.__pb1085 = { samples: [], started: Date.now(), stopped: false };
      window.__pb1085Timer = setInterval(() => {
        const store = window.__pb1085;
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
        if (store.samples.length > 800) { store.stopped = true; clearInterval(window.__pb1085Timer); }
      }, 25);
    });

    await page.evaluate((w) => window.__chq.send({ op: "speed", speed: w }), SPEED);

    // Collect until a 3-transition window grades clean, or the scan budget runs out. A stalled
    // clock is re-proved by state (the pb569 pattern), never assumed.
    const collectStarted = Date.now();
    let samples = [];
    let lastMax = -1;
    let lastBump = Date.now();
    let restarts = 0;
    let windowRows = null;
    while (Date.now() - collectStarted < 120000) {
      const state = await page.evaluate(() => {
        const store = window.__pb1085 || { samples: [], stopped: true };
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
        console.log("[pb1085] rounds stalled at " + maxRound + " - re-proved the clock (" + JSON.stringify(again) + "), restart " + restarts);
        lastBump = Date.now();
      }
      await sleep(700);
    }
    await page.evaluate(() => {
      if (window.__pb1085) window.__pb1085.stopped = true;
      if (window.__pb1085Timer) clearInterval(window.__pb1085Timer);
    });
    const finalState = await page.evaluate(() => (window.__pb1085 || { samples: [] }).samples);
    const perRound = new Map();
    for (const s of finalState) if (!perRound.has(s.round)) perRound.set(s.round, s);
    verdict.rounds = [...perRound.entries()].sort((a, b) => a[0] - b[0]).map(([round, s]) => ({
      round, speed: s.speed, clock: s.clock, titleHasOil: s.titleHasOil,
      in: s.oil ? s.oil.in : null, out: s.oil ? s.oil.out : null, held: s.oil ? s.oil.held : null,
      demand: s.oil ? s.oil.demand : null, supplied: s.oil ? s.oil.supplied : null,
      unmet: s.oil ? s.oil.unmet : null, short: s.oil ? s.oil.short : null, uses: s.oil ? s.oil.uses : null,
    }));
    verdict.collect = { restarts, waitedMs: Date.now() - collectStarted, sampleCount: finalState.length };
    console.log("[pb1085] 1986 round table (in / out / held):");
    for (const row of verdict.rounds) {
      console.log("  round " + row.round + ": in " + row.in + " / out " + row.out + " / held " + row.held
        + " (demand " + row.demand + ", supplied " + row.supplied + ", unmet " + row.unmet + ", short " + row.short + ")");
    }

    const rows = verdict.transitions || [];
    for (const row of rows) {
      check(row.pass, "1986-DELTA-R" + row.from,
        "held " + row.prev.held + " -> " + row.cur.held + " (delta " + row.delta + " vs in - out " + row.expected + ")"
        + (row.pass ? "" : " :: " + row.reasons.join("; ")));
    }
    check(Array.isArray(windowRows) && windowRows.length === 3, "1986-WINDOW",
      windowRows ? "three consecutive transitions R" + windowRows[0].from + "-R" + windowRows[2].to
        + " pass: " + windowRows.map((r) => "R" + r.from + " delta " + r.delta + " == " + r.expected).join(", ")
        : "no window of 3 consecutive passing transitions within round " + SCAN_MAX_ROUND);
    check(verdict.rounds.length > 0 && verdict.rounds.every((r) => r.titleHasOil !== false),
      "1986-TITLE-ALWAYS-CARRIES", verdict.rounds.length + " rounds sampled, every frame's chip title carries the oil string");

    // The painted surfaces, each cross-checked against the wire in ONE task (the pb850 pattern):
    // the chip TITLE and the Stocks row. Never purseChip.textContent - the summary is cash+income.
    const titleRead = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      const purse = document.getElementById("purseChip");
      return { round: Number(room.round), oil: (room.seat || {}).oil || null, title: purse ? String(purse.title || "") : "" };
    });
    const parsed = /oil in (\d+)( \/ need (\d+))? \/ out (\d+) \/ reserve (\d+)( of (\d+))?/.exec(titleRead.title || "");
    const wire = titleRead.oil;
    check(Boolean(parsed) && wire
      && Number(parsed[1]) === Number(wire.in) && Number(parsed[4]) === Number(wire.out)
      && Number(parsed[5]) === Number(wire.held)
      && (wire.cap === null || wire.cap === undefined || Number(parsed[7]) === Number(wire.cap)),
      "1986-DOM-TITLE", JSON.stringify({ round: titleRead.round, parsed: parsed ? parsed.slice(1) : null,
        wire: wire ? { in: wire.in, out: wire.out, held: wire.held, cap: wire.cap } : null }));

    await page.click('#nav button[data-dialog="economy"]');
    const stocks = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      const items = [...document.querySelectorAll("#dialogBody ul.reserves li")].map((li) => li.textContent);
      return { round: Number(room.round), oil: (room.seat || {}).oil || null, items };
    });
    await page.screenshot({ path: path.join(OUT, "pb1085-1986-economy.png") });
    await page.click("#dialogClose").catch(() => {});
    const oilRow = (stocks.items || []).find((t) => String(t).startsWith("oil:"));
    const swire = stocks.oil;
    check(typeof oilRow === "string"
      && /^oil: \d+( of \d+)? held · In \d+( \/ need \d+)? \/ Out \d+ a round( · short)?( · dry)?$/.test(oilRow)
      && swire && oilRow.includes("In " + swire.in) && oilRow.includes("/ Out " + swire.out)
      && oilRow.startsWith("oil: " + swire.held),
      "1986-DOM-STOCKS", JSON.stringify({ round: stocks.round, row: oilRow || null,
        wire: swire ? { in: swire.in, out: swire.out, held: swire.held } : null }));
    await page.screenshot({ path: path.join(OUT, "pb1085-1986-purse.png") });
    check(pageErrors.filter((e) => e.startsWith(tag)).length === 0, "1986-PAGE-ERRORS",
      pageErrors.filter((e) => e.startsWith(tag)).join(" | ") || "none");
  } finally {
    await context.close().catch(() => {});
  }
  return verdict;
}

// ---------------- the 1942 / 1918 arms ---------------------------------------------------------

async function freeEraArm(browser, base, era, tag) {
  const { context, page } = await openEra(browser, base, era, tag);
  const verdict = { arm: era, tag };
  try {
    const opening = await readOilSurface(page);
    verdict.opening = opening;
    check(opening.peace === null, era + "-OPENS-AT-WAR", "the peace block is " + JSON.stringify(opening.peace)
      + " (COLD_WAR_ERAS is 1986/2023 only)");
    const o = opening.seatOil || {};
    check(o.uses === false, era + "-WIRE-USES-FALSE", JSON.stringify(o));
    check(Boolean(opening.foeOil) && opening.foeOil.uses === false, era + "-WIRE-FOE-USES-FALSE", JSON.stringify(opening.foeOil));
    check(o.demand === null, era + "-WIRE-DEMAND-NULL", JSON.stringify({ demand: o.demand }));
    check(opening.hasOilKey === true, era + "-WIRE-KEY-RECORDED",
      "Object.hasOwn(seat, \"oil\") === true - RECORDED as a fact, not a failure (PB-365/366: the panel omits, the wire informs)");
    const noFigures = (surface) => Boolean(surface)
      && !/oil in \d/.test(surface.title || "") && !/reserve \d/.test(surface.title || "")
      && !/OIL SHORT/.test(surface.title || "") && !/oil in \d/.test(surface.text || "")
      && !/reserve \d/.test(surface.text || "") && surface.oilword === false && surface.oilshortClass === false;
    check(noFigures(opening), era + "-DOM-NO-FIGURES",
      JSON.stringify({ title: opening.title, text: opening.text, oilword: opening.oilword, oilshortClass: opening.oilshortClass }));

    await page.click('#nav button[data-dialog="economy"]');
    const economy = await page.evaluate(() => {
      const room = window.__chq.room() || {};
      const items = [...document.querySelectorAll("#dialogBody ul.reserves li")].map((li) => li.textContent);
      const toggle = document.querySelector('button[data-economy-view="opponent"]');
      if (toggle) toggle.click();
      const rows = {};
      for (const dt of document.querySelectorAll("#dialogBody dt")) {
        const dd = dt.nextElementSibling;
        rows[dt.textContent] = dd ? dd.textContent : "";
      }
      return { round: Number(room.round), items, togglePresent: Boolean(toggle), rows };
    });
    await page.screenshot({ path: path.join(OUT, "pb1085-" + era + "-economy.png") });
    await page.click("#dialogClose").catch(() => {});
    const oilRow = (economy.items || []).find((t) => String(t).startsWith("oil:"));
    check(oilRow === "oil: no oil use in this scenario", era + "-STOCKS-NO-USE", JSON.stringify({ row: oilRow || null, items: economy.items }));
    check(economy.togglePresent === true, era + "-OPPONENT-VIEW-OFFERED", "the Economy dialogue still offers the opponent view");
    check(!("Opponent oil" in economy.rows), era + "-FOE-NO-ROW", Object.keys(economy.rows).join(", "));
    check(economy.rows["Opponent balance"] === "???", era + "-FOE-BALANCE-???", String(economy.rows["Opponent balance"]));

    // Two rounds at speed 6: the absence must survive past the deal frame, and the free-era pin
    // (settleOil rewrites held to the cap every round) is recorded.
    const clock = await ensurePeaceClock(page);
    check(clock.running === true, era + "-CLOCK-RUNNING", JSON.stringify(clock));
    await page.evaluate((w) => window.__chq.send({ op: "speed", speed: w }), SPEED);
    const roundStarted = Date.now();
    let later = null;
    let lastRound = opening.round;
    let lastBump = Date.now();
    while (Date.now() - roundStarted < 45000) {
      later = await readOilSurface(page);
      if (later.round >= lastRound) { lastRound = later.round; lastBump = Date.now(); }
      if (later.round >= 2) break;
      if (Date.now() - lastBump > 6000) { await ensurePeaceClock(page); lastBump = Date.now(); }
      await sleep(400);
    }
    verdict.later = later;
    check(Boolean(later) && noFigures(later), era + "-PERSIST-NO-FIGURES",
      JSON.stringify({ round: later && later.round, title: later && later.title, oilword: later && later.oilword, oilshortClass: later && later.oilshortClass }));
    check(Boolean(later) && later.round >= 2 && later.seatOil && Number(later.seatOil.held) === CAP,
      era + "-HELD-PINS-CAP", JSON.stringify({ round: later && later.round, held: later && later.seatOil && later.seatOil.held,
        dealHeld: o.held, cap: CAP, wireIn: later && later.seatOil && later.seatOil.in, wireOut: later && later.seatOil && later.seatOil.out,
        demand: later && later.seatOil && later.seatOil.demand }));
    check(pageErrors.filter((e) => e.startsWith(tag)).length === 0, era + "-PAGE-ERRORS",
      pageErrors.filter((e) => e.startsWith(tag)).join(" | ") || "none");
    if (era === RECORD_ERA) {
      const consistent = results.filter((r) => r.label.startsWith(era + "-")).every((r) => r.ok);
      check(consistent, era + "-RECORDED",
        "served " + era + " behaves as a free era: uses === false on both seats, no oil figures in the "
        + "purse title/text or the Stocks line, no Opponent oil row, no .oilword/.oilshort, held pinned to the cap. "
        + "RECORDED from observed served behavior only; config resources.fuel.freeEras names " + era
        + "; whether the ORIGINAL " + era + " scenario used oil stays UNVERIFIED - this leg claims nothing about the exe.");
    }
  } finally {
    await context.close().catch(() => {});
  }
  return verdict;
}

// ---------------- main -------------------------------------------------------------------------

let server = null;
let BASE = GIVEN;

try {
  if (!BASE) {
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb1085-"));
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
  const arms = {};
  try {
    arms.oil = await oilEraArm(browser, BASE, "1986");
    arms.free = await freeEraArm(browser, BASE, FREE_ERA, "1942");
    arms.record = await freeEraArm(browser, BASE, RECORD_ERA, "1918");
  } finally {
    await browser.close().catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb1085-oil-readout", base: BASE, served, viewport: VIEWPORT, speed: SPEED,
    floor: FLOOR, cap: CAP, scanMaxRound: SCAN_MAX_ROUND,
    pairing: "held[r+1] - held[r] == in[r] - out[r], in/out from the same frame as held[r]; in > 0; unmet/short false; held clear of floor/cap",
    ordersIssued: 0, arms, pageErrors, checks: results,
    passed: results.length - failed.length, failed: failed.length,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB1085 summary (" + BASE + ")");
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  console.log(failed.length ? "PB1085_OIL_FAIL" : "PB1085_OIL_OK");
  if (server) server.kill("SIGKILL");
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb1085 leg threw: " + (err && err.stack ? err.stack : err));
  console.log("PB1085_OIL_FAIL");
  if (server) server.kill("SIGKILL");
  process.exit(1);
}