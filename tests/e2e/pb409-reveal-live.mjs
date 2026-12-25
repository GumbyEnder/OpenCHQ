// PB-409 live leg: what a real 1986 Blue seat READS when the intel bar reveals an enemy.
//
//   node tests/e2e/pb409-reveal-live.mjs                  # starts its own server from this tree
//   node tests/e2e/pb409-reveal-live.mjs --url=<base>     # a running server (live gate)
//
// PB-404b (and PB-408 for a stack) are pinned in the node suite, but a node pin reads the sentence a
// hand-built board produces. This leg reads the panel and the strip the player actually sees, on a
// served build, through the real page:
//
//   1. 1986 Blue vs the bot, the cold war ended, the clock at speed 6 so rounds and the bot move;
//   2. Blue buys the Intel scan from the Kit; the charge is read off the seat's purse;
//   3. for the bar's whole sweep, every "spotted" line is read from `window.__chq.log()` (the seat
//      buffer; PB-566: never room().log, which is only the last full frame), the
//      strip's exact text from `#crisisText`, and every enemy piece's `source` from the seat payload
//      in the SAME page task;
//   4. a paid-only reveal is an enemy piece at a cell more than 13 cells from every blue unit. Its
//      line must say "revealed by Intel" and must never say "in sight"; at least one such line must
//      be visible in the Log (`#roundLog li`) and at least one must have been carried by the Crisis
//      strip while it was the newest crisis;
//   5. the precedence arm: an enemy within 1 cell of a blue unit is in plain sight, so while the
//      bar's column covers it its payload `source` must be "sight", never "intel" (PB-404b's live
//      regression: a covered piece read intel). If the live board never puts one within 1 cell in
//      the sampled window, the row is UNPROBED with the measured nearest distance - it is never
//      turned green by staging a board the product does not serve;
//   6. PB-408's stack: two or more paid reds far under the bar are ONE line, "N enemy units are
//      revealed by Intel" (or "... are revealed (N by Intel, M by satellite)"). If the live board
//      never puts a 2+ stack more than 13 cells out, the row is UNPROBED with the largest stack seen.
//
// The far row is measured against each sample's own unit positions, wrap included, so "far" is the
// board's distance, not the line's landmark.
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
import { ensurePeaceClock, waitForPeaceElapsed } from "./peace-wait.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb409-reveal", argOf("out"));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const rows = [];
let failed = 0;
let unprobed = 0;
let START_BUILD = null;
function save() {
  writeFileSync(path.join(OUT, "pb409-reveal.json"), JSON.stringify({ base: BASE, checks: rows }, null, 2));
}
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log((ok ? "PASS " : "FAIL ") + label + tail);
  save();
  return Boolean(ok);
}
function uncovered(label, detail = "") {
  unprobed += 1;
  rows.push({ ok: null, label, detail });
  const tail = detail === "" ? "" : " :: " + (typeof detail === "string" ? detail : JSON.stringify(detail));
  console.log("UNPROBED " + label + tail);
  save();
}

const wrap = (dx, width) => {
  const d = Math.abs(dx) % width;
  return Math.min(d, width - d);
};
const cheb = (a, b, width) => Math.max(wrap(Number(a.x) - Number(b.x), width), Math.abs(Number(a.y) - Number(b.y)));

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

let BASE = GIVEN;

// One page task: the bar, the payload, the log and the strip are read at one instant, so a line is
// graded against the board that was on screen when the page painted it.
const SAMPLE = (page) => page.evaluate(() => {
  const room = window.__chq.room() || {};
  const scan = window.__chq.scan();
  const strip = document.querySelector("#crisisText");
  return {
    t: Date.now(),
    round: room.round,
    clock: room.clock,
    scan: scan ? { lead: scan.lead, trail: scan.trail, done: scan.done } : null,
    // PB-962: `sightR2` is the server's own per-piece sight radius in squared cells, shipped on the
    // owner's wire (view.mjs:463, PB-762) - the plain-sight gate below reads it instead of assuming
    // one Chebyshev reach for every viewer. `kind` on enemies feeds the submarine exclusion.
    own: (room.pieces || []).filter((p) => p.side === room.you)
      .map((p) => ({ id: p.id, x: p.x, y: p.y, sightR2: p.sightR2 === undefined ? null : p.sightR2 })),
    enemies: (room.pieces || []).filter((p) => p.side !== room.you)
      .map((p) => ({ id: p.id, x: p.x, y: p.y, kind: p.kind ?? null, source: p.source || null })),
    // PB-566: spotted rows come from the seat's own buffer; room().log is the last full frame only
    // and delta rounds carry no log array, so it cannot feed a multi-round sweep.
    spotted: (window.__chq.log() || []).filter((e) => e.tag === "spotted")
      .map((e) => ({ round: e.round, text: e.text, x: e.x, y: e.y })),
    crisisText: strip ? String(strip.textContent || "") : "",
    crisisHidden: document.querySelector("#crisisLine")
      ? document.querySelector("#crisisLine").classList.contains("hidden") : true,
    crisisCell: document.querySelector("#crisisLine")
      ? String(document.querySelector("#crisisLine").dataset.cell || "") : "",
  };
});

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb409-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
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
    mark(up, "a local server answers on its own port", BASE);
  } else {
    mark(true, "using the given host", BASE);
  }

  START_BUILD = await echoStart("PB409_E2E", BASE);
  let sameBuild = false;
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  try {
    const name = "e2e-pb409-" + Date.now().toString(36).slice(-7);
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
    const boardW = await page.evaluate(() => Number(window.__chq.board().width) || 320);
    const sight = await page.evaluate(() => Number(window.__chq.board().sightCells) || 8);
    mark(true, "a 1986 blue seat is open", JSON.stringify({ name, boardW, sight }));

    // ---- the cold war ends, the clock runs, speed 6 ----------------------------------------
    // PB-569: 1986 opens inside a REAL-TIME window (peace.mandatoryUnits 7646 at 59.17 u/s), and
    // stepPeace only counts while the room clock runs. The old leg pressed Begin Hostilities on the
    // first frame of a held room and then waited 15 s for a 130 s counter: the product's own refusal
    // read back as "the war is on :: true". Prove the clock, wait the window out, THEN press.
    const coldClock = await ensurePeaceClock(page);
    const coldPeace = await waitForPeaceElapsed(page);
    console.log("[peace] clock " + JSON.stringify(coldClock) + " window " + JSON.stringify(coldPeace));
    mark(coldPeace.elapsed, "the mandatory peace elapses before the war is declared",
      JSON.stringify({ waitedMs: coldPeace.waited, units: coldPeace.units }));
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "war");
      if (nav) nav.click();
    });
    await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
    const began = await page.evaluate(() => {
      const button = [...document.querySelectorAll("#dialog button")].find((b) => /begin hostilities/i.test(b.textContent || ""));
      if (!button) return false;
      button.click();
      return true;
    });
    await page.keyboard.press("Escape").catch(() => {});
    mark(began, "War Status offers Begin Hostilities and the seat presses it");
    await page.waitForFunction(() => {
      const peace = (window.__chq.room() || {}).peace;
      return Boolean(peace && peace.active === false);
    }, null, { timeout: 20000, polling: 100 }).catch(() => {});
    const atWar = await page.evaluate(() => (window.__chq.room() || {}).peace && window.__chq.room().peace.active);
    mark(atWar === false, "the war is on", String(atWar));
    if (await page.evaluate(() => (window.__chq.room() || {}).clock) !== "running") {
      await page.click("#clockBtn").catch(() => {});
    }
    for (let i = 0; i < 100; i += 1) {
      const clock = await page.evaluate(() => (window.__chq.room() || {}).clock);
      if (clock === "running") break;
      await sleep(150);
    }
    mark(await page.evaluate(() => (window.__chq.room() || {}).clock) === "running", "the round clock is running");

    let speed = 0;
    for (let i = 0; i < 30; i += 1) {
      speed = await page.evaluate(() => Number((window.__chq.room() || {}).speed) || 0);
      if (speed >= 6) break;
      await page.click("#speedUp").catch(() => {});
      await sleep(120);
    }
    mark(speed >= 6, "the clock runs at speed 6 (the bot and the rounds move fast enough to meet)", "speed " + speed);

    // ---- buy the pass; two passes if the first gives the live board no pinned sighting ------
    const samples = [];
    let buy = null;
    let shot = "";
    async function buyPass(tag) {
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
      await page.keyboard.press("Escape").catch(() => {});
      if (!used.ok) throw new Error("the Intel scan row was not taken (" + tag + "): " + JSON.stringify(used));
      await sleep(350);
      const cashAfter = await page.evaluate(() => (window.__chq.room() || {}).seat.cash);
      // Exact -10000 is only readable while no round settles between the read and the charge; at
      // speed 6 a settlement can land in that gap, so the arm is "the charge was taken and the
      // purse fell", with the observed delta quoted. The roster price is pinned in the node suite.
      mark(Number(cashAfter) < Number(used.cashBefore),
        "pass " + tag + ": the scan was taken and the purse fell", used.cashBefore + " -> " + cashAfter);
      return used;
    }

    async function samplePass(tag) {
      const tEnd = Date.now() + 18500;
      while (Date.now() < tEnd) {
        const sample = await SAMPLE(page);
        sample.pass = tag;
        samples.push(sample);
        if (!shot) {
          const stripSeen = /revealed by Intel/.test(sample.crisisText);
          if (stripSeen) {
            shot = path.join(OUT, "pb409-strip-" + Date.now() + ".png");
            await page.screenshot({ path: shot }).catch(() => { shot = ""; });
          }
        }
        await sleep(35);
      }
    }

    buy = await buyPass("1");
    await samplePass(1);
    // The pass sweeps every column, so if the board put a red within 1 cell of a blue unit at ANY
    // instant of pass 1, the bar covered it. If it did not, one more pass is bought rather than
    // turning the precedence row green on a fixture the product does not serve.
    const coveredSeen = samples.some((sample) => {
      if (!sample.scan || !sample.own.length) return false;
      return sample.enemies.some((enemy) => {
        if (Math.min(...sample.own.map((own) => cheb(own, enemy, boardW))) > 1) return false;
        return enemy.x >= sample.scan.trail - 1 && enemy.x <= sample.scan.lead + 1;
      });
    });
    if (!coveredSeen) {
      buy = await buyPass("2");
      await samplePass(2);
    }
    mark(true, "passes sampled: " + [...new Set(samples.map((sample) => sample.pass))].join(", "), samples.length + " samples");

    // Grading helpers over every sample collected so far.
    const farLines = new Map();
    const farLineSamples = new Map();
    for (const sample of samples) {
      if (!sample.scan) continue;
      for (const line of sample.spotted) {
        const key = line.round + "|" + line.text;
        const nearest = sample.own.length
          ? Math.min(...sample.own.map((own) => cheb(own, line, boardW)))
          : Infinity;
        if (!farLines.has(key)) farLines.set(key, { line, nearest, pass: sample.pass });
        if (nearest > 13) {
          const prev = farLineSamples.get(key) || { line, nearest };
          farLineSamples.set(key, { line, nearest: Math.min(prev.nearest, nearest) });
        }
      }
    }
    const farPaid = [...farLineSamples.values()].filter((hit) => /revealed by Intel/.test(hit.line.text));
    const farWrong = farPaid.filter((hit) => /\bin sight\b/.test(hit.line.text));
    mark(farPaid.length >= 1,
      "the bar revealed a paid-only enemy more than 13 cells from every blue unit",
      farPaid.length + " far paid line(s); nearest " +
      (farPaid.length ? Math.min(...farPaid.map((hit) => hit.nearest)) : "n/a"));
    mark(farWrong.length === 0,
      "every far paid sighting says \"revealed by Intel\", never \"in sight\"",
      farWrong.length ? JSON.stringify(farWrong.slice(0, 3)) : farPaid.slice(0, 3).map((hit) => hit.line.text).join(" | "));

    // PB-408's stacked sentence, read live: two or more paid reds under the bar are ONE line that
    // names the count and the door ("N enemy units are revealed by Intel"). One piece is graded
    // above; this arm is the count. If the shipped board never puts a 2+ stack far under the bar,
    // the row is UNPROBED — it is not turned green on a fixture the product does not serve.
    const stackSeen = [];
    for (const sample of samples) {
      if (!sample.scan) continue;
      for (const line of sample.spotted) {
        const match = /^(\d+) enemy units?\b/.exec(line.text);
        if (!match) continue;
        const nearest = sample.own.length
          ? Math.min(...sample.own.map((own) => cheb(own, line, boardW)))
          : Infinity;
        stackSeen.push({ n: Number(match[1]), nearest, text: line.text, round: line.round, pass: sample.pass });
      }
    }
    const farStacks = stackSeen.filter((hit) => hit.n >= 2 && hit.nearest > 13);
    const paidStacks = farStacks.filter((hit) => /\brevealed\b/.test(hit.text) && !/\bin sight\b/.test(hit.text));
    if (farStacks.length === 0) {
      uncovered("a stack of 2 or more reds under the bar reads \"N enemy units are revealed\"",
        "the live board raised no 2+ stack more than 13 cells from every blue unit in " + samples.length +
        " samples; largest stack seen " + (stackSeen.length ? Math.max(...stackSeen.map((hit) => hit.n)) : 0) + " unit(s)");
    } else {
      mark(paidStacks.length >= 1,
        "a stack of 2 or more reds under the bar reads \"N enemy units are revealed\"",
        paidStacks.length + " paid stack line(s) of " + farStacks.length + " far stack(s); " +
        JSON.stringify(paidStacks.slice(0, 2).map((hit) => ({ n: hit.n, text: hit.text, nearest: hit.nearest }))) +
        (paidStacks.length ? "" : " :: " + JSON.stringify(farStacks.slice(0, 2).map((hit) => hit.text))));
    }

    const stripHits = samples.filter((sample) => /revealed by Intel/.test(sample.crisisText) && !/\bin sight\b/.test(sample.crisisText));
    mark(stripHits.length >= 1,
      "the Crisis strip carried the paid sentence while the bar was revealing",
      stripHits.length ? JSON.stringify({ text: stripHits[0].crisisText, cell: stripHits[0].crisisCell }) : "never observed");

    // The Log the player reads: the same buffer painted into #roundLog rows.
    await page.evaluate(() => {
      const nav = [...document.querySelectorAll("#nav button")].find((b) => b.getAttribute("data-dialog") === "log");
      if (nav) nav.click();
    });
    await page.waitForSelector("#roundLog", { timeout: 10000 }).catch(() => {});
    const logRows = await page.evaluate(() =>
      [...document.querySelectorAll("#roundLog li")].map((li) => ({ text: String(li.textContent || ""), cell: li.dataset.cell || "", tag: li.dataset.tag || "" }))
    ).catch(() => []);
    const logPaid = logRows.filter((row) => /revealed by Intel/.test(row.text));
    const logWrong = logPaid.filter((row) => /\bin sight\b/.test(row.text));
    mark(logPaid.length >= 1 && logWrong.length === 0,
      "the Log row reads \"revealed by Intel\" and not \"in sight\"",
      logPaid.length + " row(s); " + (logPaid[0] ? JSON.stringify(logPaid[0].text) : "none"));
    if (!shot) {
      shot = path.join(OUT, "pb409-log-" + Date.now() + ".png");
      await page.screenshot({ path: shot }).catch(() => { shot = ""; });
    }
    await page.keyboard.press("Escape").catch(() => {});

    // ---- precedence: a piece in plain sight under the bar must read source=sight ------------
    // PB-962: "plain sight" is the product's per-viewer rule, not one Chebyshev box. Since PB-762
    // the radius is the viewer's own class measured in SQUARED distance (rules.mjs insideSight:
    // distance2 <= sightRadius2(viewer); config rangeMatrix column 5 = [26,10,17,26,37,20], so a
    // ground viewer reaches ~Chebyshev 5, not 8), and the server ships every own piece its own
    // radius on the owner's wire as `sightR2` (view.mjs:463). The gate reads the server's own
    // number per viewer instead of re-deriving the table or assuming one reach for everyone.
    // An enemy counts as plain sight only when a ground viewer's wire radius covers it
    // (sightR2 !== null and distance2 <= sightR2) and the enemy is not a submarine: a still
    // submarine sits under the surface door (PB-593, view.mjs:296) and reads intel even inside
    // the radius, and an aircraft viewer carries the active / never-a-submarine doors (PB-295,
    // view.mjs:306) this gate deliberately does not mirror - excluding a viewer can only lose a
    // hit, never mint a false one. Zero hits is UNPROBED, never green.
    const coveredSight = [];
    const coveredOne = [];
    const nearestSeen = [];
    for (const sample of samples) {
      if (!sample.scan) continue;
      const low = sample.scan.trail;
      const high = sample.scan.lead;
      for (const enemy of sample.enemies) {
        if (!sample.own.length) continue;
        const nearest = Math.min(...sample.own.map((own) => cheb(own, enemy, boardW)));
        nearestSeen.push(nearest);
        const under = enemy.x >= low - 1 && enemy.x <= high + 1;
        if (!under) continue;
        const hit = { id: enemy.id, x: enemy.x, kind: enemy.kind, source: enemy.source, nearest, lead: low, high, round: sample.round, pass: sample.pass };
        const plain = enemy.kind !== "submarine" && sample.own.some((own) => {
          if (own.sightR2 === null || own.sightR2 === undefined) return false;
          const rx = Math.abs(Number(own.x) - Number(enemy.x));
          const dx = Math.min(rx, boardW - rx);
          const dy = Math.abs(Number(own.y) - Number(enemy.y));
          return dx * dx + dy * dy <= Number(own.sightR2);
        });
        if (plain) coveredSight.push(hit);
        if (nearest <= 1) coveredOne.push(hit);
      }
    }
    const wrongSight = coveredSight.filter((hit) => hit.source !== "sight");
    const wrongOne = coveredOne.filter((hit) => hit.source !== "sight");
    if (coveredSight.length === 0) {
      uncovered("a red in plain sight under the bar reads source=sight",
        "no non-submarine enemy inside a blue ground viewer's wire sight radius (sightR2) was under the bar in " + samples.length + " samples");
    } else {
      mark(wrongSight.length === 0,
        "a red in plain sight under the bar reads source=sight",
        coveredSight.length + " covered sighting(s); " + (wrongSight.length ? JSON.stringify(wrongSight.slice(0, 3)) : "all sight"));
    }
    if (coveredOne.length === 0) {
      uncovered("a red within 1 cell under the bar reads source=sight",
        "the live 1986 board put no red within 1 cell under the bar in " + samples.length +
        " samples; nearest distance seen " + JSON.stringify(nearestSeen.sort((a, b) => a - b).slice(0, 3)));
    } else {
      mark(wrongOne.length === 0,
        "a red within 1 cell under the bar reads source=sight",
        coveredOne.length + " covered 1-cell sighting(s); " + (wrongOne.length ? JSON.stringify(wrongOne.slice(0, 3)) : "all sight"));
    }

    mark(pageErrors.length === 0, "zero page errors", pageErrors.slice(0, 2).join(" | ") || "none");
    writeFileSync(path.join(OUT, "pb409-samples.json"), JSON.stringify({
      base: BASE, name, sight, boardW,
      farPaid: farPaid.slice(0, 10), strip: stripHits.slice(0, 3),
      coveredSight: coveredSight.slice(0, 10), coveredOne: coveredOne.slice(0, 10),
      passes: samples.filter((s, i) => i === 0 || samples[i - 1].pass !== s.pass).map((s) => s.pass),
      checks: rows,
    }, null, 2));
    console.log("PB409_E2E CHECKS " + (rows.length - failed - unprobed) + " pass / " + failed + " fail / " + unprobed + " unprobed");
    console.log("  evidence " + OUT);
    // PB-958: echoEnd must read the build while the own-server child is still alive. This leg
    // carried the old shape PB-918 fixed in pb412 and PB-953 fixed in pb414: the child was killed
    // in the finally below, the end echo then fetched /api/version from a dead port, and every
    // own-server run - which is what the mutant battery runs - ended E_BUILD_UNREADABLE and the
    // marker went RED even when every row passed. The read now happens inside the try; the
    // finally keeps the kill, so a throwing run still does not orphan the server.
    sameBuild = await echoEnd("PB409_E2E", BASE, START_BUILD);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(legMarker("PB409_E2E", rows, sameBuild));
}

main().catch((err) => {
  console.error("PB409_E2E FAIL — " + String(err && err.stack || err));
  process.exit(1);
});
