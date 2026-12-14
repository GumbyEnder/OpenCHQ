// PB-790 live perf probe. Measures the page a player actually gets, on the live URL, 1942 blue.
//
//   node tools/pb790-perf-probe.mjs --url=https://openchq-web-production.up.railway.app
//   node tools/pb790-perf-probe.mjs --url=... --seconds=30 --out=/tmp/pb790   (short smoke run)
//
// There are NO thresholds here and none should be added to this file: it fails only on a script
// error (a thrown exception, a page that never opens a match). A slow number is data, not a red.
//
// What it measures, AC by AC:
//   (a) rAF frame time p50/p95/max over a 120 s window at speed 4 and again at speed 6, plus the
//       count/total/max of long tasks (> 50 ms) the page reported through PerformanceObserver.
//   (b) 10 drag pans and 6 wheel zooms; frame p95 inside each gesture's own window.
//   (c) 10 samples of click-to-order latency (--order-samples=N for more; PB-800 asks 30):
//       pointerdown on the destination cell -> the frame after the client's wire log first carries
//       the server's `ordered` answer. That predicate is the E2E legs' own completion
//       (tests/e2e/run.mjs moveOrder, /^ordered/); the probe does not invent a second one. The extra
//       rAF hop is there because the AC says "route drawn": the ack arrives between frames, and the
//       frame after it is the first one that can carry the paint. Each sample also carries the
//       outbound send mark, so a slow one splits into page / server / paint instead of being called
//       latency whole.
//   (d) JSON keyed by build sha into the evidence dir, merged into tools/perf-baseline.json.
//   (e) the numbers are printed; the row that ships them is the report.
//
// Frame deltas come from a rAF loop installed in the page, so they are what the compositor handed
// the page, not a timer the probe owns. Long tasks are the browser's own `longtask` entries
// (threshold is built into the entry type: duration > 50 ms).
//
// Speeds are the room's own 0..6 scale, set through the header's + button (the same op a player
// sends) and read back from `room().speed` before a window opens. (a) runs at the two speeds the
// card names; (b) and (c) run at speed 1 so the board keeps a stable round through ten orders.
//
// A live run must go through tools/pin.mjs' sibling rule (PB-422): the account is registered with
// OPENCHQ_TEST_TOKEN, so it is marked is_test and cannot reach a ranked board. Run it through
// tests/e2e/live-with-token.sh, or export OPENCHQ_TEST_TOKEN from ~/.config/openchq/test-token.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "../tests/e2e/playwright.mjs";
import { registerLegAccount } from "../tests/e2e/testaccount.mjs";
import { evidenceDir } from "../tests/e2e/evidence.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};

const BASE = (arg("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tools/pb790-perf-probe.mjs --url=<live base url> [--seconds=120] [--out=<dir>] [--order-samples=30] [--max-boards=6]");
  process.exit(2);
}
const SECONDS = Math.max(5, Number(arg("seconds", "120")) || 120);
const ERA = arg("era", "1942");
const SIDE = arg("side", "blue");
// PB-790 (3/3): the default used to be /mnt/nas/host-ops/openchq/pb790/live — the same class
// PB-798 (2/2b) fixed in its own leg, and the suite's census reds on it by name
// (pb301_evidence_paths: "tools/pb790-perf-probe.mjs:56 absolute NAS path"). It now resolves
// through the shared resolver into the worktree, beside the leg's siblings, and the directory is
// gitignored like the rest of the per-run evidence. An explicit --out is still honoured verbatim.
const OUT_ROOT = evidenceDir("pb790-perf-probe-live", arg("out", ""));
// Which ACs this invocation measures. A probe that has to re-take one phase (an order phase on a
// board that has moved 270 rounds is not the board the AC describes) must be able to do it without
// pretending the other phases were measured again.
const PHASES = new Set(String(arg("phases", "a,b,c")).split(",").map((s) => s.trim()).filter(Boolean));
// PB-800: the order phase's sample count is an arm, not a literal. Ten is PB-790's number; PB-800's
// AC asks for at least 30 answered samples on the SAME predicate, and a run that has to carry 30
// must not reach for a second, looser completion to do it. Every extra sample still lands on the
// wire /^ordered/ test the E2E legs own.
const ORDER_SAMPLES = Math.max(1, Number(arg("order-samples", "10")) || 10);
// A 30-sample phase cannot come off one board: a 1942 seat has ~24 land pieces, and half of what is
// left is unselectable at the fit. So the phase opens a fresh match whenever the pool runs dry,
// which is also the board PB-790's AC describes (a player's first clicks, not a 270-round board).
// The cap is there so a live board that stops offering orders ends the phase with a count, not a hang.
const MAX_BOARDS = Math.max(1, Number(arg("max-boards", "6")) || 6);
const BASELINE_PATH = path.join(here, "perf-baseline.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stats(values) {
  const s = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const q = (f) => s[Math.min(s.length - 1, Math.max(0, Math.round(f * (s.length - 1))))];
  return { n: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), max: +Math.max(...s).toFixed(2) };
}

// ---- the page-side sampler -------------------------------------------------
// One rAF loop for the whole session: every frame pushes {t, d}. Windows are slices of that array,
// so a gesture can be cut out of the same timeline the 120 s window reads, with no second clock.
const INSTALL_SAMPLER = () => {
  const s = { frames: [], longTasks: [], on: true, last: performance.now(), longSupported: false, longError: null };
  window.__pb790s = s;
  const tick = (t) => {
    if (!s.on) return;
    const d = t - s.last;
    s.last = t;
    if (d >= 0) s.frames.push({ t: +t.toFixed(2), d: +d.toFixed(2) });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  try {
    s.obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) s.longTasks.push({ start: +e.startTime.toFixed(2), dur: +e.duration.toFixed(2) });
    });
    s.obs.observe({ entryTypes: ["longtask"] });
    s.longSupported = true;
  } catch (err) {
    s.longSupported = false;
    s.longError = String((err && err.message) || err);
  }
};

const frameIndex = (page) => page.evaluate(() => window.__pb790s.frames.length);

async function slice(page, from) {
  return page.evaluate((f) => ({
    frames: window.__pb790s.frames.slice(f),
    longTasks: window.__pb790s.longTasks.slice(f),
  }), from);
}

async function clickCell(page, cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (point.x < 0 || point.y < 0 || point.x > size.width || point.y > size.height) {
    await page.click("#camFit", { timeout: 5000 }).catch(() => {});
    await sleep(120);
    return clickCell(page, cell);
  }
  await page.mouse.click(point.x, point.y);
  return point;
}

async function hoverCell(page, cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  await page.mouse.move(point.x, point.y);
  await sleep(90);
  return point;
}

const boardNote = (page) => page.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || "");

// Speed is the room's 0..6 number. The header's buttons are the only path the page offers, and they
// can lag a room frame (PB-129's header/room disagreement), so this reads the room AND both buttons
// each pass, waits for the header to catch up rather than blocking 30 s on a disabled control, and
// drives the click in-page so the probe never hangs on actionability.
async function setSpeed(page, target) {
  for (let guard = 0; guard < 40; guard++) {
    const st = await page.evaluate(() => {
      const r = window.__chq.room();
      const up = document.getElementById("speedUp");
      const down = document.getElementById("speedDown");
      return { speed: r ? Number(r.speed) : null, up: up ? up.disabled : true, down: down ? down.disabled : true };
    });
    if (st.speed === null) return null;
    if (st.speed === target) return st.speed;
    const up = st.speed < target;
    if (up ? st.up : st.down) { await sleep(300); continue; }
    await page.evaluate((id) => document.getElementById(id).click(), up ? "speedUp" : "speedDown");
    await sleep(180);
  }
  return page.evaluate(() => {
    const r = window.__chq.room();
    return r ? Number(r.speed) : null;
  });
}

async function playBot(page) {
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', SIDE);
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(
    (wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted,
    ERA,
    { timeout: 30000, polling: 100 }
  );
  return page.evaluate(() => window.__chq.room());
}

const roomOf = (page) => page.evaluate(() => window.__chq.room());

async function ensureMatch(page) {
  const room = await roomOf(page);
  if (room) return room;
  return playBot(page);
}

// A fresh room opens HELD (room.clock === "held"): the board is drawn, the speed is set, and no
// round ever advances until the player presses Play. A 120 s window over a held board measures an
// idle page, so the clock is started through the header's own button and the probe refuses to open
// a window until the room says it is running.
async function startClock(page) {
  const held = await page.evaluate(() => {
    const r = window.__chq.room();
    return !r || !r.clock || r.clock === "held";
  });
  if (held) {
    await page.click("#clockBtn", { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => {
      const r = window.__chq.room();
      return Boolean(r && r.clock && r.clock !== "held");
    }, null, { timeout: 15000 }).catch(() => {});
  }
  return page.evaluate(() => {
    const r = window.__chq.room();
    return Boolean(r && r.clock && r.clock !== "held");
  });
}

// One drag pan: 10 moves of 12 px, alternating direction so the camera does not walk off the map.
async function dragPan(page, box, sign) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(cx + sign * 12 * k, cy + sign * 6 * k);
  await page.mouse.up();
}

// One wheel zoom: 3 notches inside the page's 250 ms wheel-gesture gap, so it is one gesture.
async function wheelZoom(page, box, sign) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  for (let k = 0; k < 3; k++) {
    await page.mouse.wheel(0, sign * -120);
    await sleep(60);
  }
}

// One click-to-order sample: pointerdown on the destination cell -> the frame after the client's
// wire log carries the server's `ordered` answer. Returns the latency, or {error, attempts}.
//
// A click on a cell is not always an order: the badge box around a neighbouring piece can swallow
// it and re-select instead, and a cell the server has already offered can still come back as a
// mission. So the destination is chosen from cells no piece stands on, the hover must carry the
// page's own "Route: ... Click to send the order." line, and the click must be answered with
// `ordered` before a sample counts. A miss costs a different cell, not the sample.
async function orderSample(page, piece) {
  const attempts = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForFunction(() => window.__chq.state().selected === null, null, { timeout: 3000 }).catch(() => {});
    // The piece may have walked since the caller read it: re-read its cell every attempt.
    const at = await page.evaluate((wanted) => {
      const r = window.__chq.room();
      const p = ((r && r.pieces) || []).find((row) => row.id === wanted);
      return p ? { x: p.x, y: p.y } : null;
    }, piece.id);
    if (!at) return { error: "the piece left the board", attempts };
    const occupied = new Set(await page.evaluate(() => {
      const r = window.__chq.room();
      return (((r && r.pieces) || []).map((p) => p.x + "," + p.y));
    }));
    await clickCell(page, at);
    const selected = await page
      .waitForFunction((wanted) => window.__chq.state().selected === wanted, piece.id, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (!selected) { attempts.push("the piece did not select"); continue; }

    const candidates = [];
    for (let radius = 2; radius <= 7; radius++) {
      for (const [dx, dy] of [[radius, 0], [0, radius], [-radius, 0], [0, -radius], [radius, radius], [-radius, -radius]]) {
        const cell = { x: (at.x + dx + 320) % 320, y: Math.max(0, Math.min(135, at.y + dy)) };
        if (!occupied.has(cell.x + "," + cell.y)) candidates.push(cell);
      }
    }

    for (const cell of candidates) {
      await hoverCell(page, cell);
      const note = await boardNote(page);
      if (!/^Route:/.test(note)) continue;
      // The wire ring is capped at 40 lines, so the mark is a COUNT of the E2E's own `ordered`
      // lines, plus an uncapped socket tap of the same frame. `via` says which saw it first.
      // PB-800 marks the other three surfaces too (sent frames, route ops, room log rows) so the
      // sample can say which path carried the answer instead of only that one did.
      const marks = await page.evaluate(() => ({
        ordered: window.__chq.wire().filter((line) => /^ordered/.test(line)).length,
        acks: window.__pb790acks.length,
        sent: window.__pb790sent.length,
        routes: window.__pb790routes.length,
        logs: window.__chq.log().length,
      }));
      await page.evaluate(() => {
        window.__pb790Click = null;
        document.getElementById("board").addEventListener(
          "pointerdown",
          () => { if (window.__pb790Click === null) window.__pb790Click = performance.now(); },
          { capture: true, once: true }
        );
      });
      await clickCell(page, cell);
      const lat = await page
        .evaluate((m) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("no ordered answer within 4 s")), 4000);
          const poll = () => {
            const orderedNow = window.__chq.wire().filter((line) => /^ordered/.test(line)).length;
            const acks = window.__pb790acks;
            const via = orderedNow > m.ordered ? "wire" : (acks.length > m.acks ? "socket" : null);
            if (via) {
              requestAnimationFrame(() => {
                clearTimeout(timer);
                const t0 = window.__pb790Click;
                if (t0 === null) { resolve({ error: "no pointerdown was seen" }); return; }
                const t1 = +performance.now().toFixed(2);
                const ack = acks.length > m.acks ? acks[acks.length - 1] : null;
                // The outbound frame this sample's order actually went out on. Matched by the
                // order's own id (sendOrder stamps one), falling back to the last order frame
                // after the pointerdown when the answer carried no id.
                const after = window.__pb790sent.filter((s) => s.op === "order" && s.t >= t0);
                const matched = ack && ack.id !== null ? after.filter((s) => s.id === ack.id) : [];
                const frame = (matched.length ? matched : after).slice(-1)[0] || null;
                const tAck = ack ? +ack.t.toFixed(2) : t1;
                const newLogs = window.__chq.log().slice(m.logs);
                const newRoutes = window.__pb790routes.slice(m.routes);
                resolve({
                  ms: +(t1 - t0).toFixed(2),
                  t0,
                  t1,
                  via,
                  ackId: ack ? ack.id : null,
                  tSend: frame ? +frame.t.toFixed(2) : null,
                  tAck,
                  // PB-800 AC 3: every sample carries the split, so the >500 ms rows and the rest
                  // are read off one arithmetic. Nulls (not zeros) when the send frame was missed:
                  // a missing mark must not read as a fast one.
                  split: frame ? {
                    inputMs: +(frame.t - t0).toFixed(2),
                    serverMs: +(tAck - frame.t).toFixed(2),
                    paintMs: +(t1 - tAck).toFixed(2),
                  } : null,
                  path: {
                    wire: orderedNow > m.ordered,
                    socket: Boolean(ack),
                    route: newRoutes.length ? { rounds: newRoutes[newRoutes.length - 1].rounds, error: newRoutes[newRoutes.length - 1].error } : null,
                    log: newLogs.length ? newLogs[newLogs.length - 1] : null,
                  },
                });
              });
              return;
            }
            requestAnimationFrame(poll);
          };
          requestAnimationFrame(poll);
        }), marks)
        .catch(async (err) => ({
          error: String((err && err.message) || err),
          diagnostics: await page.evaluate(() => ({
            wire: window.__chq.wire().slice(-6),
            toast: window.__chq.toast(),
            selected: window.__chq.state().selected,
          })),
        }));
      if (Number.isFinite(lat.ms)) return { ...lat, attempts, cell };
      attempts.push(lat.diagnostics ? (lat.diagnostics.wire.slice(-1)[0] || lat.error) : lat.error);
      // A refused/other-op click may have cleared the selection; go back and re-select.
      break;
    }
  }
  return { error: "no ordered answer in 4 attempts", attempts };
}

// ---- main ------------------------------------------------------------------
async function main() {
  const version = await fetch(BASE + "/api/version").then((r) => r.json());
  const sha = String(version.commit || version.short || "unknown");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join(OUT_ROOT, sha.slice(0, 7) + "-" + stamp);
  mkdirSync(outDir, { recursive: true });

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // The wire log is a 40-line ring, so an index into it is not a stable mark across a 10-sample
  // phase (a slice taken from 40 is empty). Two taps instead: a count of the E2E's own `ordered`
  // lines in the ring, and a socket-level timestamp of the same server frame, which has no cap.
  // They are the same event; the row reports which one resolved each sample.
  //
  // PB-800 adds the OTHER end of the same round trip: the client's own send() of the order frame.
  // Without it a 500 ms sample can only be called "slow" -- with it the sample splits into the page
  // (pointerdown -> frame on the wire), the server (frame out -> `ordered` in) and the paint (rAF).
  // The outbound tap is a timestamp, never a change: send() is still the page's own send().
  await context.addInitScript(() => {
    window.__pb790acks = [];
    window.__pb790sent = [];
    window.__pb790routes = [];
    const Native = window.WebSocket;
    class TappedSocket extends Native {
      send(data) {
        try {
          const m = JSON.parse(data);
          if (m && m.op) {
            window.__pb790sent.push({
              t: performance.now(),
              op: String(m.op),
              id: m.id === undefined ? null : m.id,
              piece: m.piece || null,
            });
          }
        } catch { /* not a JSON frame */ }
        return super.send(data);
      }
      constructor(...args) {
        super(...args);
        this.addEventListener("message", (ev) => {
          try {
            const m = JSON.parse(ev.data);
            if (m && m.op === "ordered") {
              window.__pb790acks.push({ t: performance.now(), id: m.id === undefined ? null : m.id, piece: m.piece || null });
            } else if (m && m.op === "route") {
              // The route op is the board's other spoken answer to a destination click. It is NOT
              // the completion (the AC's predicate is `ordered`), but a sample that saw only a route
              // is a different failure than one that saw nothing at all, and the row says which.
              window.__pb790routes.push({ t: performance.now(), rounds: m.rounds === undefined ? null : m.rounds, error: m.error || null });
            }
          } catch { /* not our frame */ }
        });
      }
    }
    window.WebSocket = TappedSocket;
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  // Quit and New ask once through the page's own confirm(). A dialog nobody answers blocks the
  // click and leaves the probe waiting on a lobby it already left.
  page.on("dialog", (dialog) => { dialog.accept().catch(() => {}); });

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "perf" + Date.now().toString(36).slice(-8);
    await registerLegAccount(page, { username: name, password: "pw-" + Math.random().toString(36).slice(2, 12), base: BASE });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  }

  const room0 = await playBot(page);
  const running = await startClock(page);
  await page.bringToFront();
  await page.evaluate(INSTALL_SAMPLER);
  await sleep(2000); // one second of settle before the first window opens

  const env = await page.evaluate(() => ({
    userAgent: navigator.userAgent,
    dpr: window.devicePixelRatio,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    canvas: (() => { const b = document.getElementById("board"); return { w: b.width, h: b.height }; })(),
  }));
  const host = (() => {
    const load = readFileSync("/proc/loadavg", "utf8").trim().split(" ");
    return { cpus: os.cpus().length, model: os.cpus()[0] && os.cpus()[0].model, load1: Number(load[0]) };
  })();

  const result = {
    key: sha,
    sha,
    short: String(version.short || sha.slice(0, 7)),
    source: String(version.source || ""),
    generatedAt: new Date().toISOString(),
    base: BASE,
    era: ERA,
    side: SIDE,
    room: String(room0 && room0.id),
    clock: running ? "running" : "held",
    env,
    host,
    windows: {},
    gestures: { pans: [], zooms: [] },
    order: null,
    notes: [],
  };

  // (a) 120 s at speeds 4 and 6.
  for (const speed of PHASES.has("a") ? [4, 6] : []) {
    await ensureMatch(page);
    const clockRunning = await startClock(page);
    if (!clockRunning) result.notes.push("the clock could not be started for the speed " + speed + " window");
    const applied = await setSpeed(page, speed);
    if (applied !== speed) {
      result.notes.push("speed " + speed + " could not be set (read back " + applied + ")");
    }
    const round0 = await page.evaluate(() => { const r = window.__chq.room(); return r ? Number(r.round) : null; });
    const fi = await frameIndex(page);
    const t0 = await page.evaluate(() => +performance.now().toFixed(2));
    await sleep(SECONDS * 1000);
    const sliceOut = await slice(page, fi);
    const t1 = await page.evaluate(() => +performance.now().toFixed(2));
    const longSlice = sliceOut.longTasks;
    const round1 = await page.evaluate(() => { const r = window.__chq.room(); return r ? Number(r.round) : null; });
    const durations = sliceOut.frames.map((f) => f.d);
    result.windows["speed" + speed] = {
      seconds: +((t1 - t0) / 1000).toFixed(2),
      speedApplied: applied,
      roundFrom: round0,
      roundTo: round1,
      frames: stats(durations),
      longTasks: {
        supported: await page.evaluate(() => window.__pb790s.longSupported),
        count: longSlice.length,
        totalMs: +longSlice.reduce((a, b) => a + b.dur, 0).toFixed(2),
        maxMs: longSlice.length ? +Math.max(...longSlice.map((l) => l.dur)).toFixed(2) : 0,
      },
    };
    if (round0 !== null && round1 !== null && round1 === round0) {
      result.notes.push("speed " + speed + ": no round advanced during the window (board may be frozen)");
    }
    console.log("speed " + speed + ": " + JSON.stringify(result.windows["speed" + speed]));
    await ensureMatch(page);
  }

  // (b) gestures at speed 1.
  const runGestures = PHASES.has("b");
  if (runGestures) await ensureMatch(page);
  await startClock(page);
  await setSpeed(page, 1);
  await page.click("#camFit", { timeout: 5000 }).catch(() => {});
  await sleep(300);
  let box = await page.locator("#board").boundingBox();
  for (let i = 0; i < (runGestures ? 10 : 0); i++) {
    const fi = await frameIndex(page);
    await dragPan(page, box, i % 2 === 0 ? 1 : -1);
    await sleep(140);
    const out = await slice(page, fi);
    result.gestures.pans.push({ i, frames: stats(out.frames.map((f) => f.d)) });
    if (i % 3 === 2) { await page.click("#camFit", { timeout: 5000 }).catch(() => {}); await sleep(200); }
    box = await page.locator("#board").boundingBox();
  }
  for (let i = 0; i < (runGestures ? 6 : 0); i++) {
    const fi = await frameIndex(page);
    await wheelZoom(page, box, i % 2 === 0 ? 1 : -1);
    await sleep(160);
    const out = await slice(page, fi);
    result.gestures.zooms.push({ i, frames: stats(out.frames.map((f) => f.d)) });
    if (i % 3 === 2) { await page.click("#camFit", { timeout: 5000 }).catch(() => {}); await sleep(200); }
    box = await page.locator("#board").boundingBox();
  }
  console.log("pans p95: " + JSON.stringify(result.gestures.pans.map((p) => p.frames && p.frames.p95)));
  console.log("zooms p95: " + JSON.stringify(result.gestures.zooms.map((z) => z.frames && z.frames.p95)));

  // (c) click-to-order, ORDER_SAMPLES (PB-790's 10, PB-800's 30+) answered samples, distinct own
  // land pieces where the seat has them.
  //
  // On a FRESH board: after the two 120 s windows the room has run ~270 rounds, every unit has a
  // path and half the seat is in flight, which is not the click a player makes. So the phase opens
  // its own 1942 match at speed 1 and measures that.
  const runOrders = PHASES.has("c");
  // A pool runs dry long before 30 answered samples: the seat has ~24 land pieces and the
  // unselectable ones are dropped, not retried for ever. So the phase opens another fresh match
  // rather than either reusing an already-ordered piece or ending short. `board` counts them.
  const freshBoard = async () => {
    const open = await roomOf(page);
    if (open) {
      await page.click("#quitBtn", { timeout: 5000 }).catch(() => {});
      await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
      await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 }).catch(() => {});
    }
    await playBot(page);
    await startClock(page);
    await setSpeed(page, 1);
    await page.click("#camFit", { timeout: 5000 }).catch(() => {});
    await sleep(250);
    const fresh = await roomOf(page);
    return ((fresh && fresh.pieces) || [])
      // `domain` defaults to "land" in the payload (layouts.mjs:79), so the id's own kind token is
      // what keeps aircraft and satellites out of a ground-order sample.
      .filter((p) => p.side === fresh.you && p.domain === "land" && !/:(aircraft|sat|carrier):/.test(p.id))
      .map((p) => p.id);
  };
  let pool = runOrders ? await freshBoard() : [];
  let board = 1;
  const samples = [];
  // The pool is a queue, not a rotation: a piece the page will not select (it can sit under a
  // neighbour's badge at the fit) is dropped for another, so the phase lands its answered samples
  // instead of spending four attempts on the same unclickable cell.
  while (
    runOrders &&
    samples.filter((s) => Number.isFinite(s.ms)).length < ORDER_SAMPLES &&
    board <= MAX_BOARDS &&
    samples.length < ORDER_SAMPLES * 3
  ) {
    if (!pool.length) {
      if (board >= MAX_BOARDS) break;
      pool = await freshBoard();
      board += 1;
    }
    const id = pool.shift();
    const i = samples.length;
    // The piece's cell is read fresh per sample: at speed 1 the previous order's walk has moved it,
    // and a stale cell would measure a click on the ocean.
    const live = await page.evaluate((wanted) => {
      const r = window.__chq.room();
      const p = ((r && r.pieces) || []).find((row) => row.id === wanted);
      return p ? { id: p.id, x: p.x, y: p.y, round: r && r.round } : null;
    }, id);
    if (!live) { samples.push({ i, board, piece: id, error: "the piece is gone" }); continue; }
    const lat = await orderSample(page, live);
    // PB-800 AC 2: a sample that never selected is a SELECTION failure, not latency. It is kept in
    // the table (so the count of them is visible) and excluded from every ms statistic below.
    const tries = Array.isArray(lat.attempts) ? lat.attempts : [];
    samples.push({
      i,
      board,
      round: live.round,
      piece: live.id,
      selectionRetries: tries.filter((a) => /did not select/.test(a)).length,
      ...lat,
    });
    await sleep(180);
  }
  const good = samples.filter((s) => Number.isFinite(s.ms)).map((s) => s.ms);
  const failures = samples.filter((s) => !Number.isFinite(s.ms));
  const outliers = samples.filter((s) => Number.isFinite(s.ms) && s.ms > 500);
  result.order = {
    target: ORDER_SAMPLES,
    boardsOpened: board,
    attempts: samples.length,
    answered: good.length,
    // The two failure kinds the AC separates: a click that never selected the piece, and a click
    // that selected but never drew an `ordered` answer.
    selectionFailures: failures.filter((s) => (s.selectionRetries || 0) > 0).length,
    unanswered: failures.length,
    medianMs: good.length ? stats(good).p50 : null,
    p95Ms: good.length ? stats(good).p95 : null,
    maxMs: good.length ? stats(good).max : null,
    over500: outliers.length,
    predicate: "pointerdown on the destination cell -> the rAF after the server's `ordered` answer; the page's own wire line /^ordered/ is the E2E legs' completion (tests/e2e/run.mjs moveOrder), and a socket-level tap of the same frame is the uncapped cross-check",
    samples,
  };
  console.log("order: " + JSON.stringify({ answered: result.order.answered, median: result.order.medianMs, p95: result.order.p95Ms, over500: result.order.over500, selectionFailures: result.order.selectionFailures }));
  for (const s of outliers) console.log("  outlier " + s.i + ": " + s.ms + " ms split " + JSON.stringify(s.split));

  result.pageErrors = pageErrors;
  result.finishedAt = new Date().toISOString();

  const file = path.join(outDir, "perf-" + sha.slice(0, 7) + "-" + stamp + ".json");
  writeFileSync(file, JSON.stringify(result, null, 2));

  // (d) the baseline file: one entry per build sha, never overwriting a different build's entry.
  let baseline = {};
  try { baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8")); } catch { baseline = {}; }
  // A --phases run merges into the same sha's entry: re-taking one phase must not erase the
  // numbers another invocation measured on the same build. So `phases` is the UNION over every
  // invocation that has measured this build, and `phaseAt` / `phaseEvidence` say WHEN and FROM WHICH
  // evidence file each phase's numbers came. Without them an entry stamped only with the last run's
  // clock reads as if that run produced the windows it merely carried forward.
  const prev = baseline[sha] || {};
  const phaseAt = { ...(prev.phaseAt || {}) };
  const phaseEvidence = { ...(prev.phaseEvidence || {}) };
  const phases = new Set(prev.phases || []);
  const entry = {
    short: result.short,
    source: result.source,
    measuredAt: result.generatedAt,
    era: result.era,
    side: result.side,
  };
  if (result.windows.speed4) {
    phases.add("a");
    phaseAt.a = result.generatedAt;
    phaseEvidence.a = path.basename(file);
  }
  if (result.gestures.pans.length) {
    phases.add("b");
    phaseAt.b = result.generatedAt;
    phaseEvidence.b = path.basename(file);
  }
  if (result.order.medianMs !== null) {
    phases.add("c");
    phaseAt.c = result.generatedAt;
    phaseEvidence.c = path.basename(file);
  }
  entry.phases = [...phases].sort();
  entry.phaseAt = phaseAt;
  entry.phaseEvidence = phaseEvidence;
  if (result.windows.speed4) entry.speed4 = result.windows.speed4;
  if (result.windows.speed6) entry.speed6 = result.windows.speed6;
  if (result.gestures.pans.length) entry.pansP95 = result.gestures.pans.map((p) => p.frames && p.frames.p95);
  if (result.gestures.zooms.length) entry.zoomsP95 = result.gestures.zooms.map((z) => z.frames && z.frames.p95);
  if (result.order.medianMs !== null) {
    entry.orderMedianMs = result.order.medianMs;
    entry.orderP95Ms = result.order.p95Ms;
    entry.orderAnswered = result.order.answered;
    entry.orderAttempts = result.order.attempts;
    // PB-800: the count the row was asked for, so a 10-sample carry-forward cannot read as a
    // 30-sample measurement of the same build.
    entry.orderTarget = result.order.target;
    entry.orderOver500 = result.order.over500;
  }
  baseline[sha] = { ...(baseline[sha] || {}), ...entry };
  writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + "\n");

  console.log("");
  console.log("PB-790 perf probe (" + BASE + ")");
  console.log("  build " + result.short + " source=" + result.source + " key=" + sha);
  for (const k of ["speed4", "speed6"]) {
    const w = result.windows[k];
    if (!w) continue;
    console.log("  " + k + ": frames " + JSON.stringify(w.frames) + " long " + w.longTasks.count +
      " (total " + w.longTasks.totalMs + " ms, max " + w.longTasks.maxMs + " ms, supported=" + w.longTasks.supported + ")" +
      " rounds " + w.roundFrom + "->" + w.roundTo);
  }
  console.log("  pans p95 " + JSON.stringify(result.gestures.pans.map((p) => p.frames && p.frames.p95)));
  console.log("  zooms p95 " + JSON.stringify(result.gestures.zooms.map((z) => z.frames && z.frames.p95)));
  if (result.order.medianMs !== null) {
    console.log("  order median " + result.order.medianMs + " ms / p95 " + result.order.p95Ms + " ms (" +
      result.order.answered + " answered of " + result.order.attempts + " attempts, target " +
      result.order.target + ", " + result.order.over500 + " over 500 ms, " +
      result.order.selectionFailures + " selection failures)");
  } else {
    console.log("  order phase not measured in this invocation");
  }
  console.log("  evidence " + file);
  console.log("  baseline " + BASELINE_PATH);
  for (const note of result.notes) console.log("  note: " + note);
  if (pageErrors.length) console.log("  page errors " + pageErrors.length + ": " + pageErrors.slice(0, 3).join(" | "));

  await browser.close();
  return 0;
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error("PB-790 probe failed: " + ((err && err.stack) || err));
  process.exit(1);
});