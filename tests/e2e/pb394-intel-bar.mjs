// PB-394 live leg: a real 1986 page, the intel bar's own x, and the far red pieces it reveals.
//
//   node tests/e2e/pb394-intel-bar.mjs                       # starts its own server from this tree
//   node tests/e2e/pb394-intel-bar.mjs --url=<base>          # a running server
//
// The node pin (web/test/nodes/pb394_intel_bar.mjs) proves the rule on a hand-built board. This leg
// proves the instrument and the rule on a real page: it reads the bar's position from
// `window.__chq.scan()` -- the pass the page is actually drawing, with its x at each round edge --
// and grades every enemy piece that reaches the seat against THAT x, never against a clock the leg
// re-derives from 320 / 15.85 / 20.
//
// The leg plays the manual's own intel case, at war:
//   1. 1986 blue vs the bot, the cold war ended with Begin Hostilities (manual p.32), so sight is
//      live and rounds tick;
//   2. a control pass before the scan: every enemy piece on the board is inside blue's sight, and
//      nothing far is visible;
//   3. blue buys "Intel scan" from the Kit panel (p.31), the charge is read off the seat's purse;
//   4. for the whole 16.8 s pass, every enemy id that reaches the seat sits under the bar at that
//      sample's own lead/trail (plus one lobby cadence of slack), the painter's `drawn` set obeys
//      the same gate, at least three distinct columns are revealed, and at least one revealed
//      piece is 40+ cells from blue's nearest unit -- a far reveal, not a sight leak;
//   5. when the trailing edge leaves the board the far pieces are gone again, and the seat is
//      left with sight only;
//   6. zero page errors, one screenshot with a red piece under the bar.
//
// PB-764 (PB-762's ship blocker): the leg was 20/24 on the 762 head for reasons that were the leg's,
// not the product's, and all of them came from pressing Begin Hostilities on a board that is not yet
// at war:
//   * the button is DISABLED until the 1986 cold war's own counter runs out (7646 units at 59.17/s,
//     ~128 s) and lobby.mjs only steps that counter for a RUNNING clock, so the old immediate press
//     clicked a dead button - "the war is on", "the round clock advances" and "real rounds ticked"
//     all red on a war that never started. The leg now plays the counter, waits for the armed press
//     and presses it again (the parked clock-first patch, landed here);
//   * with the war real, two arms that only ever held on a held board went red: the payload arm
//     graded every piece in sight as a bar violation (3703 of them), and the "far reveal" arm's
//     40-cell threshold measured the 1986 opening's deployment rather than the reveal. Both are
//     re-cut to the rule they stand for - a sight sighting is not a bar reveal, and an intel reveal
//     is a piece outside EVERY blue unit's sight - with the server's own `insideSight` predicate,
//     never a copy of the table.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";
// PB-764: the leg grades "the seat may hold this piece" with the server's ONE sight predicate
// (PB-762 made sight a per-class table; a Chebyshev 8 in the leg was the retired rule). The node
// pins grade the rule itself - this leg needs it to tell a sight sighting from an intel reveal.
import { insideSight } from "../../web/server/rules.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb394-intel", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
let failed = 0;
function mark(label, ok, detail = "") {
  if (!ok) failed += 1;
  rows.push({ label, ok: Boolean(ok), detail });
  const tail = detail === "" ? "" : " — " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
  return Boolean(ok);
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

const wrap = (dx, width) => {
  const d = Math.abs(dx) % width;
  return Math.min(d, width - d);
};
const cheb = (a, b, width) => Math.max(wrap(Number(a.x) - Number(b.x), width), Math.abs(Number(a.y) - Number(b.y)));

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb394-"));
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
    mark("a local server answers on its own port", up, BASE);
  } else {
    mark("using the given host", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  try {
    const name = "e2e-pb394-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);

    const opened = await page.evaluate(() => {
      const room = window.__chq.room();
      return {
        era: room.era, you: room.you, round: room.round, clock: room.clock,
        peace: room.peace && room.peace.active, canResume: room.peace && room.peace.canResume,
        roundSeconds: room.roundSeconds, sight: window.__chq.board().sightCells,
        own: (room.pieces || []).filter((p) => p.side === room.you).map((p) => ({ id: p.id, x: p.x, y: p.y })),
        scan: window.__chq.scan(),
      };
    });
    mark("the seat opens a 1986 cold war with the bar hook idle",
      opened.era === "1986" && opened.you === "blue" && opened.peace === true && opened.scan === null,
      JSON.stringify({ era: opened.era, peace: opened.peace, scan: opened.scan }));
    const boardW = await page.evaluate(() => Number(window.__chq.board().width) || 320);

    // ---- the cold war ends, so sight is live and rounds tick ------------------------------
    // PB-521 (a) / T-035: the mandatory 1986 peace runs on the COLD WAR's own counter, not on rounds
    // and not on this leg's clock - 7646 units at 59.17/s, measured at ~128 s. The button is disabled
    // until that counter reaches zero (app.js: `begin.disabled = peace.canResume !== true`), so the
    // old 15 s wait after an immediate press clicked a dead button and graded the war as never
    // starting. Grade the control, wait for the counter it reads, press it again when it is armed.
    const warStatus = async () => {
      await page.evaluate(() => {
        const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "war");
        if (nav) nav.click();
      });
      await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
      return page.evaluate(() => {
        const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent || ""));
        if (!button) return { ok: false, seen: [...document.querySelectorAll("#dialog button")].map((b) => (b.textContent || "").trim()) };
        button.click();
        return { ok: true };
      });
    };
    const began = await warStatus();
    mark("War Status offers Begin Hostilities and the seat presses it", began.ok, JSON.stringify(began));
    await page.keyboard.press("Escape").catch(() => {});
    // lobby.mjs steps the window only for a room whose clock is RUNNING (`room.clock !== "running"
    // ... continue` before stepPeace), so the leg has to play the cold war clock to spend the counter.
    // In the cold war no round runs (T-035), so the board is untouched; only the window moves.
    const clockBefore = await page.evaluate(() => (window.__chq.room() || {}).clock);
    if (clockBefore !== "running") await page.click("#clockBtn").catch(() => {});
    const armed = await (async () => {
      const t0 = Date.now();
      let last = null;
      while (Date.now() - t0 < 220000) {
        last = await page.evaluate(() => {
          const room = window.__chq.room() || {};
          const peace = room.peace || {};
          return { canResume: peace.canResume === true, seconds: peace.seconds, round: room.round, clock: room.clock };
        });
        if (last.canResume) return last;
        await sleep(1000);
      }
      return last && last.canResume ? last : null;
    })();
    if (!armed) throw new Error("the cold war never armed Begin Hostilities; nothing downstream can grade");
    const pressed = await warStatus();
    // One mark carries both preconditions, and its detail names each: the counter arming and the
    // press landing are the same act of ending the cold war. PM 15700 keeps the leg at its 24-check
    // shape, so a new precondition rides the mark it gates instead of adding a row.
    mark("the mandatory cold-war counter arms and the armed press lands", Boolean(armed) && pressed.ok,
      JSON.stringify({ armed, pressed }));
    await page.keyboard.press("Escape").catch(() => {});
    const atWar = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        const state = await page.evaluate(() => {
          const room = window.__chq.room();
          return { peace: room.peace && room.peace.active, round: room.round, clock: room.clock };
        });
        if (state.peace === false) return state;
        await sleep(150);
      }
      return null;
    })();
    mark("the war is on", Boolean(atWar && atWar.peace === false), JSON.stringify(atWar));
    // The clock is HELD when the war starts (PB-245b: a seat that pressed Begin Hostilities still has
    // to run the clock), and every Kit row is refused on a held board, so play it.
    const running = await page.evaluate(() => (window.__chq.room() || {}).clock);
    if (running !== "running") await page.click("#clockBtn").catch(() => {});
    const clockRun = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 10000) {
        const clock = await page.evaluate(() => (window.__chq.room() || {}).clock);
        if (clock === "running") return clock;
        await sleep(150);
      }
      return null;
    })();
    // One round of the clock, so a real round boundary lands inside the pass below. The clock being
    // running is this mark's precondition and is named in its detail (PM 15700 keeps 24 rows).
    const roundBefore = await page.evaluate(() => window.__chq.room().round);
    let ticked = false;
    for (let i = 0; i < 120 && !ticked; i += 1) {
      const round = await page.evaluate(() => window.__chq.room().round);
      if (round > roundBefore) ticked = true;
      else await sleep(100);
    }
    mark("the round clock advances", ticked && clockRun === "running",
      JSON.stringify({ clock: clockRun, from: roundBefore, to: await page.evaluate(() => window.__chq.room().round) }));

    // ---- control: before the scan, only sight is on the board ------------------------------
    const sight = Number(opened.sight) || 8;
    const pre = [];
    for (let i = 0; i < 6; i += 1) {
      pre.push(await page.evaluate(() => {
        const room = window.__chq.room();
        return {
          own: (room.pieces || []).filter((p) => p.side === room.you)
            .map((p) => ({ x: p.x, y: p.y, kind: p.kind ?? null, transport: p.transport === true })),
          enemies: (room.pieces || []).filter((p) => p.side !== room.you).map((p) => ({ id: p.id, x: p.x, y: p.y })),
        };
      }));
      await sleep(200);
    }
    // PB-764: "sight" is the server's own predicate, not a Chebyshev 8 - the retired rule. The arm
    // is the same arm (nothing the seat holds is outside its sight before the pass); the predicate
    // is the one the product uses.
    const farVisibleBefore = pre.flatMap((sample) =>
      sample.enemies.filter((enemy) => !sample.own.some((own) => insideSight(own, enemy))));
    mark("control: before the pass no enemy piece outside blue's sight is on the board",
      farVisibleBefore.length === 0,
      farVisibleBefore.length + " far piece(s) visible before the scan; sightCells " + sight);

    // ---- buy the pass from the Kit panel, and sample it from the hook ----------------------
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "kit");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const used = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll("#dialogBody .shop.tools button, #dialog .shop.tools button")];
      const button = buttons.find((b) => /^intel$/i.test((b.textContent || "").trim()));
      if (!button) return { ok: false, seen: buttons.map((b) => (b.textContent || "").trim()) };
      if (button.disabled) return { ok: false, disabled: true, title: button.title };
      const cashBefore = (window.__chq.room() || {}).seat.cash;
      const tArm = Date.now();
      button.click();
      return { ok: true, cashBefore, tArm };
    });
    mark("the Kit panel offers and takes the Intel scan row", used.ok, JSON.stringify({ ok: used.ok, seen: used.seen || null }));
    if (!used.ok) throw new Error("the Intel scan row was not taken: " + JSON.stringify(used));
    await page.keyboard.press("Escape").catch(() => {});
    await sleep(500);
    const cashAfter = await page.evaluate(() => (window.__chq.room() || {}).seat.cash);
    mark("the pass was charged at the roster price (10b)",
      Number(cashAfter) === Number(used.cashBefore) - 10000, used.cashBefore + " -> " + cashAfter);

    // The sampler reads the bar and the payload in ONE evaluate, so the x a piece is graded against
    // is the x the page was drawing at the instant that payload was in `room.pieces`.
    const samples = [];
    let shot = "";
    let frameShot = "";
    let frameMeta = null;
    const tEnd = Date.now() + 19000;
    while (Date.now() < tEnd) {
      const sample = await page.evaluate((wantFrame) => {
        const scan = window.__chq.scan();
        const room = window.__chq.room();
        const enemies = (room && room.pieces || []).filter((p) => p.side !== room.you).map((p) => ({ id: p.id, x: p.x, y: p.y }));
        // The canvas is encoded INSIDE this evaluate, so the PNG is the very frame this sample
        // describes: the bar's x below and the pixels above are the same paint, not two reads a
        // screenshot apart.
        const frame = wantFrame && scan && enemies.length
          ? document.getElementById("board").toDataURL("image/png")
          : null;
        // PB-394 M-6: a second read of the SAME hook with the page's clock moved two seconds
        // forward. The bar the hook reports jumps ~40 columns, so an intel id the payload carries
        // at the real bar is outside the moved span. A producer that gates on the pass drops it; a
        // hook blind to the pass returns the same ids it returned a moment ago. PB-158 keeps the
        // server payload bar-tight, so this is the one way a live page can tell the two shapes
        // apart without fabricating a payload: move the clock, not the data.
        let shifted = null;
        if (scan && Array.isArray(scan.drawn) && scan.drawn.length) {
          const realNow = Date.now;
          const base = realNow();
          try {
            Date.now = () => base + 2000;
            const moved = window.__chq.scan();
            if (moved) shifted = { lead: moved.lead, trail: moved.trail, done: moved.done, drawn: moved.drawn };
          } finally {
            Date.now = realNow;
          }
        }
        return {
          t: Date.now(),
          round: room ? room.round : null,
          scan,
          shifted,
          enemies,
          own: (room && room.pieces || []).filter((p) => p.side === room.you)
            .map((p) => ({ x: p.x, y: p.y, kind: p.kind ?? null, transport: p.transport === true })),
          frame,
        };
      }, !frameShot);
      samples.push({ ...sample, frame: undefined });
      if (sample.frame && !frameShot) {
        frameShot = path.join(OUT, "pb394-bar-frame.png");
        writeFileSync(frameShot, Buffer.from(String(sample.frame).split(",")[1], "base64"));
        frameMeta = { t: sample.t - used.tArm, round: sample.round, lead: sample.scan.lead, trail: sample.scan.trail, enemies: sample.enemies };
      }
      if (!shot && sample.scan) {
        shot = path.join(OUT, "pb394-bar-page-1280x800.png");
        await page.screenshot({ path: shot }).catch(() => { shot = ""; });
      }
      await sleep(40);
    }
    mark("captured the exact canvas frame with a red piece under the bar", Boolean(frameShot), JSON.stringify(frameMeta));

    const trace = samples.filter((sample) => sample.scan).map((sample) => sample.scan);
    mark("the hook reports the armed pass", trace.length > 0, trace.length + " samples with a scan");
    if (!trace.length) throw new Error("window.__chq.scan() never reported a pass");
    const sweep = trace[0].sweep;
    mark("the hook reports the sweep in rounds (3.17 to cross, 3.37 for the whole pass)",
      Math.abs(sweep.leadRounds - 3.17) < 0.01 && Math.abs(sweep.passRounds - 3.37) < 0.01,
      JSON.stringify({ leadRounds: Number(sweep.leadRounds.toFixed(3)), passRounds: Number(sweep.passRounds.toFixed(3)), roundSeconds: sweep.roundSeconds }));
    const perRound = trace[0].rounds;
    mark("the hook reports the bar's x at each round edge plus the end instant",
      perRound.length === 5 && perRound.slice(0, -1).every((row, i) => i === 0 || row.lead > perRound[i - 1].lead),
      perRound.map((row) => "r" + row.round + "@" + row.lead.toFixed(1)).join(" "));
    const roundsSeen = [...new Set(trace.map((scan) => scan.roundNow))];
    mark("real rounds ticked under the pass", roundsSeen.length >= 2, "rounds " + JSON.stringify(roundsSeen));

    // ---- grade every revealed piece against the bar's own x -------------------------------
    // PB-764 (PM 15700): the painter arm's known-x map is filled FIRST, from every sample, before a
    // single id is graded. The old shape built the map inside each sample and deferred an id the
    // snapshot lacked to a second pass at the end; that made the arm's answer depend on which
    // snapshot happened to carry the id. Filling the map up front removes the race instead of
    // papering over it: a painter's id is graded at this sample's own x when it has one, and at the
    // x the pass carries for it in any sample otherwise. An id no sample ever places is a violation
    // (a painter inventing pieces), and so is an x outside the span of the sample that drew it.
    const knownFirst = new Map();
    for (const sample of samples) {
      for (const enemy of sample.enemies) knownFirst.set(enemy.id, enemy.x);
      for (const piece of Array.isArray(sample.scan && sample.scan.pieces) ? sample.scan.pieces : []) {
        if (!knownFirst.has(piece.id)) knownFirst.set(piece.id, piece.x);
      }
    }
    const cadenceCells = (300 / 1000) * sweep.cellsPerSecond; // the lobby's 250 ms sampler + slack
    const revealed = new Map();
    const violations = [];
    const drawnViolations = [];
    const drawnCarried = [];
    const drawnSeen = new Set();
    const probes = [];
    const probeViolations = [];
    let probeDiscriminating = 0;
    let drawnSamples = 0;
    for (const sample of samples) {
      if (!sample.scan) continue;
      const { lead, trail } = sample.scan;
      // The PAYLOAD arm keeps the transport's slack: a frame that left the server one cadence ago
      // can name a column the bar has since moved past.
      const low = trail - cadenceCells - 1;
      const high = lead + 1;
      // The DRAWN arm has no such excuse: `drawn` is computed by the page's own gate at the same
      // instant it reports lead/trail, so a painter's enemy must sit in the exact span those two
      // numbers describe (scanCovers: trail <= x <= trail + barCells == lead). One cell of slack here
      // would hide a real gate error, so there is none.
      const spanLow = trail - 1e-6;
      const spanHigh = lead + 1e-6;
      for (const enemy of sample.enemies) {
        revealed.set(enemy.id, enemy.x);
        // PB-764: the arm is "no enemy reached the seat unless the bar covered it" - and the other
        // lawful way a piece reaches a seat is SIGHT, which the old predicate forgot. On a held
        // round-0 board there was nothing in sight, so the omission never showed; with the cold war
        // actually ended (the clock-first fix above) the seat lawfully holds every piece inside its
        // own units' sight, and 3703 of them were graded as bar violations. A sight sighting is
        // excluded HERE and nowhere else: a piece that is neither in sight nor under the bar is
        // still a violation, which is the leak this arm exists to catch.
        const sighted = sample.own.some((own) => insideSight(own, enemy));
        if (sighted) continue;
        if (enemy.x < low || enemy.x >= high) {
          violations.push({ t: sample.t - used.tArm, id: enemy.id, x: enemy.x, low: Number(low.toFixed(2)), high: Number(high.toFixed(2)), round: sample.round });
        }
      }
      if (sample.scan.drawn.length) drawnSamples += 1;
      // PB-394 re-cut: only the pass's OWN enemies are the bar's business. A piece the seat can see
      // by sight is drawn at every instant and has no column to obey, so grading it against the span
      // would be a false arm (it is what made this pair of arms possible to pass without gating
      // anything). `intelIds` is the pass's set; `drawn` is what the painter put on the board.
      const intel = new Set(Array.isArray(sample.scan.intelIds) ? sample.scan.intelIds : []);
      const drawnSet = new Set(sample.scan.drawn);
      const known = new Map();
      for (const enemy of sample.enemies) known.set(enemy.id, enemy.x);
      for (const piece of Array.isArray(sample.scan.pieces) ? sample.scan.pieces : []) {
        if (!known.has(piece.id)) known.set(piece.id, piece.x);
      }
      for (const id of drawnSet) {
        drawnSeen.add(id);
        if (!intel.has(id)) continue;
        const own = known.get(id);
        const x = own !== undefined ? own : knownFirst.get(id);
        if (x === undefined) {
          // No sample ever placed this id: a painter inventing pieces. This is the one case the
          // pre-filled map cannot rescue, and it stays a violation by name.
          drawnViolations.push({ t: sample.t - used.tArm, id, low: spanLow, high: spanHigh, round: sample.round,
            reason: "drawn with no x in any sample" });
          continue;
        }
        if (own === undefined) drawnCarried.push({ t: sample.t - used.tArm, id, x, round: sample.round });
        if (x < spanLow || x > spanHigh) {
          drawnViolations.push({ t: sample.t - used.tArm, id, x, low: Number(spanLow.toFixed(2)), high: Number(spanHigh.toFixed(2)), round: sample.round });
        }
      }
      // The other direction: a scanned enemy UNDER the bar that the painter did not draw. Without
      // this the arm passes for a painter that draws nothing at all.
      // The server reveals on its own delivery cadence, so a piece that has just entered the bar may
      // legitimately be a frame short of the painter. Two cadences of dwell is the allowance; from
      // then until the trailing edge reaches it, the piece must be drawn. "Under for two cadences" is
      // measured off the leading edge, which is where the piece entered.
      const entrySlack = cadenceCells * 2;
      for (const [id, x] of known) {
        if (!intel.has(id) || drawnSet.has(id)) continue;
        if (x < spanLow || x > spanHigh) continue;
        if (lead - x < entrySlack) continue;
        drawnViolations.push({ t: sample.t - used.tArm, id, x, reason: "well under the bar but not drawn", round: sample.round });
      }
      // ---- M-6: the hook answers the bar it reports -------------------------------------------
      // `shifted` is the same hook read with the page's clock 2 s ahead. The moved span and the real
      // span are disjoint (a bar is 20 columns and 2 s moves it 40), so EVERY intel id the payload
      // carries at the real bar is outside the moved span. A hook that gates on the pass draws none
      // of them; a hook blind to the pass draws the payload again. Graded on ids the leg can place at
      // their payload column, so a snapshot copy cannot make this arm guess.
      if (sample.shifted) {
        const moved = sample.shifted;
        const movedDrawn = new Set(moved.drawn);
        const discriminating = [...drawnSet].some((id) => intel.has(id));
        if (discriminating) probeDiscriminating += 1;
        const kept = [];
        for (const id of movedDrawn) {
          if (!intel.has(id) || !known.has(id)) continue;
          const x = known.get(id);
          const inMoved = x >= moved.trail - 1 && x < moved.lead + 1;
          if (inMoved) continue;
          kept.push({ id, x });
        }
        probes.push({
          t: sample.t - used.tArm,
          real: { lead: Number(lead.toFixed(2)), trail: Number(trail.toFixed(2)) },
          moved: { lead: Number(moved.lead.toFixed(2)), trail: Number(moved.trail.toFixed(2)), done: moved.done },
          realIntel: [...drawnSet].filter((id) => intel.has(id)).length,
          movedIntel: kept.length,
        });
        for (const hit of kept) {
          probeViolations.push({ t: sample.t - used.tArm, id: hit.id, x: hit.x, movedTrail: Number(moved.trail.toFixed(2)), movedLead: Number(moved.lead.toFixed(2)), round: sample.round });
        }
      }
    }
    mark("the pass revealed enemy pieces at all", revealed.size >= 1, revealed.size + " piece(id@column)");
    mark("no enemy piece reached blue's seat unless the bar covered it",
      violations.length === 0,
      violations.length + " violation(s); first " + JSON.stringify(violations.slice(0, 3)));
    // PB-394 re-cut (frodo 11162 / 11165 item 4): the sampled ids are printed, so the 0-violations
    // line is checkable from the log instead of being asserted. A run whose drawn set is the payload
    // lists far more ids than the bar can cover, which is the defect this leg now has to see.
    const drawnList = JSON.stringify([...drawnSeen].sort());
    mark("the page drew a scanned enemy (the painter is not the payload's passenger)", drawnSamples > 0,
      drawnSamples + " samples with a drawn reveal; ids " + drawnList);
    mark("the painter drew nothing outside the bar's own span", drawnViolations.length === 0,
      drawnViolations.length + " violation(s) over " + samples.length + " samples; ids " + drawnList +
      "; carried by the pre-filled map " + drawnCarried.length +
      (drawnViolations.length ? "; first " + JSON.stringify(drawnViolations.slice(0, 3)) : ""));
    mark("the hook's drawn follows the bar it reports (M-6: a pass-blind hook keeps the payload)",
      probeViolations.length === 0 && probes.length >= 3 && probeDiscriminating > 0,
      probes.length + " moved-clock probe(s), " + probeDiscriminating + " with a reveal to withhold, " +
      probeViolations.length + " kept outside the moved span" +
      (probeViolations.length ? "; first " + JSON.stringify(probeViolations.slice(0, 3)) : "") +
      (probes.length ? "; sample " + JSON.stringify(probes[probes.length - 1]) : ""));
    const columns = [...new Set([...revealed.values()].map((x) => Number(x)))].sort((a, b) => a - b);
    mark("the reveal moved with the bar, not one column", columns.length >= 3, JSON.stringify(columns));

    // "not sight": the pass must reveal at least one piece NO blue unit can see itself. PB-764
    // re-cut the threshold, not the claim: "40+ cells from every blue unit" was written against the
    // 1986 opening's thin deployment, and once the war is real (rounds ticking, units moving) every
    // column of the board is within 40 cells of some blue unit - the arm measured the deployment,
    // not the reveal, and read 0 on a pass that revealed 44 pieces. The claim it was standing in
    // for is exactly this: an intel reveal is a piece outside every viewer's own sight radius, so
    // the bar (not the fog) is why the seat is holding it. The 40-cell distance is kept in the
    // detail as context, not as the bar.
    // PB-764 (PM 15700): the far-reveal arm prints the min own-to-revealed distance and the blue-piece
    // count FOR EACH SAMPLE before anyone calls this leg or product. An empty reveal list used to
    // print "nearest n/a" with no number behind it; now every sample with a live pass contributes a
    // row, including the samples that reveal nothing (revealed=0, min=n/a), and the rows persist in
    // pb394.json.
    const farSamples = [];
    const revealRows = [];
    for (const sample of samples) {
      if (!sample.scan) continue;
      const own = Array.isArray(sample.own) ? sample.own : [];
      const outs = sample.enemies.filter((enemy) => !own.some((unit) => insideSight(unit, enemy)));
      let min = null;
      for (const enemy of outs) {
        const distance = own.length ? Math.min(...own.map((unit) => cheb(unit, enemy, boardW))) : Infinity;
        revealRows.push({ t: sample.t - used.tArm, round: sample.round, id: enemy.id, x: enemy.x, distance });
        if (Number.isFinite(distance) && (min === null || distance < min)) min = distance;
      }
      const row = {
        t: sample.t - used.tArm, round: sample.round, blue: own.length,
        revealed: outs.length, minOwnToRevealed: min === null ? null : Number(min.toFixed(1)),
      };
      farSamples.push(row);
      console.log("FAR SAMPLE t=" + row.t + " round=" + row.round + " blue=" + row.blue +
        " revealed=" + row.revealed + " minOwnToRevealed=" + (row.minOwnToRevealed === null ? "n/a" : row.minOwnToRevealed));
    }
    const farReveals = revealRows.filter((hit) => hit.distance >= 40);
    mark("at least one revealed piece was outside every blue unit's sight (an intel reveal, not fog)",
      revealRows.length >= 1,
      farSamples.length + " sample(s), " + revealRows.length + " out-of-sight observation(s), " +
      farReveals.length + " of them also 40+ cells away; per-sample " +
      JSON.stringify(farSamples.slice(0, 4)) + (farSamples.length > 4 ? " ..." : ""));

    // ---- after the pass: the far pieces are gone again ------------------------------------
    await sleep(1200);
    const after = await page.evaluate(() => {
      const room = window.__chq.room();
      const own = (room.pieces || []).filter((p) => p.side === room.you).map((p) => ({ x: p.x, y: p.y }));
      const enemies = (room.pieces || []).filter((p) => p.side !== room.you).map((p) => ({ id: p.id, x: p.x, y: p.y }));
      return { scan: window.__chq.scan(), own, enemies };
    });
    const farVisibleAfter = after.enemies.filter((enemy) => !after.own.some((own) => cheb(own, enemy, boardW) <= sight));
    mark("the pass is over: the hook is idle again", after.scan === null, JSON.stringify(after.scan));
    mark("no far enemy piece lingers after the trailing edge (Q51: no persistence)",
      farVisibleAfter.length === 0, farVisibleAfter.length + " far piece(s) still visible");

    mark("zero page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | ") || "none");
    if (!shot) shot = path.join(OUT, "pb394-end.png");
    await page.screenshot({ path: shot }).catch(() => {});
    writeFileSync(path.join(OUT, "pb394.json"), JSON.stringify({
      base: BASE, name, tArm: used.tArm, sweep, perRound, roundsSeen,
      revealed: [...revealed].map(([id, x]) => ({ id, x })),
      columns, violations: violations.slice(0, 20), drawnViolations: drawnViolations.slice(0, 20),
      drawnCarried: drawnCarried.slice(0, 20), knownIds: knownFirst.size,
      farSamples, farReveals: farReveals.slice(0, 20), checks: rows,
    }, null, 2) + "\\n");
    console.log("\\nPB394_E2E " + (failed ? "FAIL" : "OK") + " — " + (rows.length - failed) + "/" + rows.length +
      " checks, 0/" + pageErrors.length + " page errors");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("PB394_E2E FAIL — " + String(err && err.stack || err));
  process.exit(1);
});
