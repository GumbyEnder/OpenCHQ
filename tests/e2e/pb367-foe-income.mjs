// PB-367 page leg: the purse's Alternate Function (manual p.27) shows the OPPONENT's income, never
// their cash, at 1280x800.
//
//   node tests/e2e/pb367-foe-income.mjs                 # starts its own server from this tree
//   node tests/e2e/pb367-foe-income.mjs --url=<base>    # a running server
//   node tests/e2e/pb367-foe-income.mjs --out=<dir>
//
// The AC pairs two gestures: "click the purse or press Ctrl+V and it shows the foe's income, then
// click again to get your own back". So each era runs the pair BOTH ways round - key to foe then
// click back to own, click to foe then key back to own - and grades the chip after every step:
//
//   (a) own state: `data-oil-side="own"`, the inc leg carries no "+foe", and it prints the player's
//       own income - the war payday in 1942, the flat tick while 1986's cold war is on;
//   (b) foe state: `data-oil-side="foe"`, the inc leg carries "+foe", and the figure is the
//       opponent's income for the state on screen: the server's `room.opponent.income.amount` in
//       billions per round at war, the peace tick's rate while the cold war runs;
//   (c) the CASH leg is the player's own balance in every state and never changes with the toggle -
//       the one number the original keeps secret (manual p.27) is the opponent's purse, and the page
//       has nothing to print it from;
//   (d) the opponent block on the wire is exactly { income: { cities, amount } } - no cash, pool,
//       reserve or renamed purse field - read from the room the page itself holds;
//   (e) at 1280x800 the chip does not clip its own legs in either state.
//
// (f) THE CASH LEG IS PROVEN YOURS, NOT THE FOE'S (PM 10799, frodo 10801). With both pools at 50b
// a chip that painted the foe's purse would print the same "50b" as one that painted yours, so the
// leg is only evidence once the two numbers differ. Before the toggle pair each era BUYS a unit
// through the page's own Buy panel (#nav -> button.buyrow[data-kind=...] -> a legal cell), which is
// a real debit on the buyer's seat and cannot touch the opponent's. The pool arms then require:
//   - the debit landed: post < pre, price == pre - post, and the round did not move;
//   - if post == pre the leg REDS with "arm vacuous: the fixture never made the pools differ" -
//     a pass on two equal pools is the exact defect this arm removes;
//   - in BOTH states the cash leg reads the post-spend literal, never the pre-spend one, and the
//     same characters either side of the toggle. A chip reading the foe's purse would still print
//     the pre-spend figure after your debit.
// The clock is held through the page's own control first, so no payday can move the balance
// between the spend and the read; "within one round" is then a measured equality, not a hope.
//
// 1986 opens at peace (PB-245b), so the era runs a peace arm and then presses Begin Hostilities in
// the War panel and re-runs the pair against the war payday. 1942 opens at war and runs the pair
// once. The AC3 per-era figure equality is pinned independently in web/test/nodes/pb367_foe_income.mjs;
// this leg proves the chip paints the payload the server sent.
//
// What breaks if this is removed: the Alternate Function's promise is only a tooltip. A page that
// swapped the balance, printed the foe's pool, or went one-way on the click would still pass every
// node pin, because those pins never launch a page.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { formatBillions, formatRate, formatWholeBillions } from "../../web/public/command.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

// The server's version precedence reads a committed web/data/build.json before `git rev-parse HEAD`,
// and that stamp describes the last deploy, not this tree. OPENCHQ_COMMIT is the documented override
// for a hand-built bundle, so the evidence names the commit that was actually served - a leg that
// reported the previous ship's short SHA would make its own record wrong.
const TREE_COMMIT = spawnSync("git", ["rev-parse", "HEAD"], {
  cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."),
  encoding: "utf8",
}).stdout.trim();

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb367-foe-income", argOf("out"));
const VIEWPORT = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evidence = [];
let failed = 0;

function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail: detail === undefined ? "" : String(detail).slice(0, 1600) });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + (detail === undefined ? "" : String(detail).slice(0, 400)));
  writeFileSync(path.join(OUT, "pb367-foe-income.json"), JSON.stringify({ evidence }, null, 2));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => { const port = probe.address().port; probe.close(() => resolve(port)); });
  });
}

// One read of the chip and the room it was painted from, so every arm describes one frame.
const readChip = (page) => page.evaluate(() => {
  const room = window.__chq.room();
  const chip = document.getElementById("purseChip");
  if (!chip) return null;
  const legs = {};
  for (const name of ["cash", "inc", "oilword"]) {
    const el = chip.querySelector("." + name);
    if (!el) { legs[name] = null; continue; }
    const style = getComputedStyle(el);
    legs[name] = {
      text: el.textContent,
      display: style.display,
      visibility: style.visibility,
      w: Math.round(el.getBoundingClientRect().width * 100) / 100,
      clip: el.scrollWidth > el.clientWidth + 1,
    };
  }
  return {
    text: (chip.textContent || "").trim(),
    title: chip.getAttribute("title") || "",
    side: chip.getAttribute("data-oil-side"),
    scrollWidth: chip.scrollWidth,
    clientWidth: chip.clientWidth,
    legs,
    round: room ? room.round : null,
    era: room ? String(room.era) : null,
    peaceActive: Boolean(room && room.peace && room.peace.active),
    seat: room && room.seat ? { cash: room.seat.cash, income: room.seat.income, peaceIncome: room.seat.peaceIncome } : null,
    opponent: room ? room.opponent : null,
    opponentKeys: room && room.opponent ? Object.keys(room.opponent).sort() : null,
    opponentIncomeKeys: room && room.opponent && room.opponent.income ? Object.keys(room.opponent.income).sort() : null,
    opponentRaw: room ? JSON.stringify(room.opponent) : "null",
  };
});

// The figure the opponent's income leg must carry in the state this frame is in.
function expectedFoeIncome(snap) {
  if (snap.peaceActive) {
    const peace = snap.seat && snap.seat.peaceIncome;
    if (!peace || !Number.isFinite(Number(peace.perSecond))) return null;
    return " +foe " + formatRate(Number(peace.perSecond)) + "/s";
  }
  const amount = snap.opponent && snap.opponent.income ? Number(snap.opponent.income.amount) : NaN;
  return Number.isFinite(amount) ? " +foe " + formatBillions(amount) + "b/rd" : null;
}

function expectedOwnIncome(snap) {
  if (snap.peaceActive) {
    const peace = snap.seat && snap.seat.peaceIncome;
    if (!peace || !Number.isFinite(Number(peace.perSecond))) return null;
    return " +" + formatRate(Number(peace.perSecond)) + "/s";
  }
  const amount = snap.seat && snap.seat.income ? Number(snap.seat.income.amount) : NaN;
  return Number.isFinite(amount) ? " +" + formatBillions(amount) + "b/rd" : null;
}

function expectedCash(snap) {
  const cash = snap.seat ? Number(snap.seat.cash) : NaN;
  return Number.isFinite(cash) ? formatWholeBillions(cash) + "b" : null;
}

// Grade one state of the chip. `want` is "own" or "foe"; `pool` is the debit spendOnce made, when
// there is one - then the cash leg must be the POST-spend literal, which the opponent's purse (never
// debited) cannot be.
function verdict(tag, snap, want, pool = null) {
  const legs = (snap && snap.legs) || {};
  const cash = legs.cash || null;
  const inc = legs.inc || null;
  const painted = Boolean(inc) && inc.display !== "none" && inc.visibility !== "hidden" && inc.w > 0;
  const cashWant = expectedCash(snap || {});
  const incWant = want === "foe" ? expectedFoeIncome(snap || {}) : expectedOwnIncome(snap || {});
  const foeMarked = Boolean(inc) && /\+\s*foe/i.test(inc.text);

  mark("(a) " + tag + ": the chip says which side it is on", Boolean(snap) && snap.side === want,
    JSON.stringify({ side: snap && snap.side, want }));
  mark("(b) " + tag + ": the income leg is painted and is the " + want + " figure",
    painted && Boolean(incWant) && inc.text.replace(/\s+/g, " ") === incWant.replace(/\s+/g, " ") &&
      (want === "foe" ? foeMarked : !foeMarked),
    JSON.stringify({ painted: inc && inc.text, want: incWant, marked: foeMarked }));
  mark("(c) " + tag + ": the cash leg is the player's own balance",
    Boolean(cash) && Boolean(cashWant) && cash.text === cashWant &&
      snap.opponentRaw.indexOf(cashWant) < 0,
    JSON.stringify({ cash: cash && cash.text, want: cashWant }));
  mark("(d) " + tag + ": the opponent block is income only",
    Boolean(snap) && JSON.stringify(snap.opponentKeys) === JSON.stringify(["income"]) &&
      JSON.stringify(snap.opponentIncomeKeys) === JSON.stringify(["amount", "cities"]) &&
      !/"(cash|pool|reserve|funds|balance|purse)"\s*:/.test(snap.opponentRaw),
    JSON.stringify({ keys: snap && snap.opponentKeys, income: snap && snap.opponentIncomeKeys, raw: snap && snap.opponentRaw }));
  mark("(e) " + tag + ": the chip does not clip at 1280x800",
    Boolean(snap) && snap.scrollWidth <= snap.clientWidth + 1 && Boolean(inc) && !inc.clip,
    JSON.stringify({ sw: snap && snap.scrollWidth, cw: snap && snap.clientWidth, inc: inc && inc.text }));
  if (pool) {
    mark("(f) " + tag + ": the cash leg is the post-spend literal, never the pre-spend one",
      Boolean(cash) && cash.text === fmtCash(pool.post) && cash.text !== fmtCash(pool.pre),
      JSON.stringify({ cash: cash && cash.text, pre: fmtCash(pool.pre), post: fmtCash(pool.post),
        round: snap && snap.round }));
  }
}

async function launch(page, era, tag) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.fill("#register input[name=username]", tag);
  await page.fill("#register input[name=password]", "pw-" + tag);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click("#launch button[type=submit]");
  await page.waitForFunction(() => window.__chq.room() && window.__chq.room().mode === "bot", null, { timeout: 30000, polling: 100 });
  await sleep(450);
}

async function shot(page, name, clip) {
  await page.screenshot({ path: path.join(OUT, name + ".png"), ...(clip ? { clip } : {}) });
}

// Hold the clock through the page's own ▶/⏸ control, so no payday can move the balance between the
// debit and the read. Returns the clock state it settled on.
async function holdClock(page) {
  const clock = await page.evaluate(() => { const r = window.__chq.room(); return r ? r.clock : null; });
  if (clock === "running") {
    await page.click("#clockBtn");
    await page.waitForFunction(() => {
      const r = window.__chq.room();
      return r && r.clock !== "running";
    }, null, { timeout: 10000, polling: 100 });
    await sleep(150);
  }
  return page.evaluate(() => { const r = window.__chq.room(); return r ? r.clock : null; });
}

const fmtCash = (v) => formatWholeBillions(v) + "b";

// A REAL debit through the page's own Buy panel: nav -> an armed row -> a legal cell. economy.buy
// charges the buyer's seat only, so the opponent's pool cannot move and the two numbers differ.
async function spendOnce(page, era) {
  const before = await page.evaluate(() => {
    const r = window.__chq.room();
    return { cash: Number(r.seat.cash), round: r.round, pieces: (r.pieces || []).length };
  });
  let after = null;
  let kind = null;
  try {
    await page.click('#nav button[data-dialog="buy"]');
    await page.waitForSelector("#dialog:not(.hidden) button.buyrow[data-kind]", { timeout: 10000 });
    kind = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#dialog button.buyrow[data-kind]")].filter((b) => !b.disabled);
      const pick = rows.find((b) => b.dataset.kind === "cruiser") || rows.find((b) => b.dataset.kind === "infantry") || rows[0];
      return pick ? pick.dataset.kind : null;
    });
    if (!kind) throw new Error("the Buy table offers no affordable row");
    await page.click('#dialog button.buyrow[data-kind="' + kind + '"]');
    await page.waitForFunction(() => window.__chq.legalCells(1).length > 0, null, { timeout: 15000, polling: 100 });
    const cell = await page.evaluate(() => {
      const cells = window.__chq.legalCells(800);
      const pick = cells.find((c) => c.ready) || cells[0] || null;
      return pick ? { x: pick.x, y: pick.y } : null;
    });
    if (!cell) throw new Error("the placement mask painted no legal cell");
    const pt = await page.evaluate((c) => window.__chq.cellToScreen(c.x, c.y), cell);
    await page.mouse.click(pt.x, pt.y);
    // Wait for the ORDER to land, not for the debit: a buy that places the piece but never charges
    // must reach the vacuity arm below and RED with its own sentence, not die in a timeout.
    await page.waitForFunction((start) => {
      const r = window.__chq.room();
      return r && (Number(r.seat.cash) < start.cash || (r.pieces || []).length > start.pieces);
    }, { cash: before.cash, pieces: before.pieces }, { timeout: 15000, polling: 100 });
    await page.keyboard.press("Escape");
    await sleep(250);
    after = await page.evaluate(() => {
      const r = window.__chq.room();
      return { cash: Number(r.seat.cash), round: r.round };
    });
  } catch (err) {
    mark("(P) " + era + ": the fixture debits the pool before the toggle", false,
      "arm unproven: " + (err && err.message ? err.message : String(err)));
    await page.keyboard.press("Escape").catch(() => {});
    return null;
  }
  const post = after.cash;
  const price = before.cash - post;
  const detail = JSON.stringify({ kind, pre: before.cash, post, price, round: [before.round, after.round] });
  mark("(P) " + era + ": the fixture debits " + fmtCash(price) + " before the toggle (kind=" + kind + ")",
    post < before.cash, detail);
  if (!(post < before.cash)) {
    mark("(P) " + era + ": arm vacuous: the fixture never made the pools differ", false, detail);
    return null;
  }
  mark("(P) " + era + ": the debit stayed inside one round", before.round === after.round, detail);
  return { pre: before.cash, post, price, kind, round: after.round };
}

// Both gestures, both ways round, with a read after every step. `pool` is the debit spendOnce made;
// with it, every state must print the POST-spend literal and the same characters either side of the
// toggle, so a chip painting the foe's purse (which never moved) cannot pass.
async function pairArms(page, tag, pool = null) {
  const states = [];
  const read = async (label, want) => {
    const snap = await readChip(page);
    states.push(snap);
    verdict(label, snap, want, pool);
    return snap;
  };

  let snap = await read(tag + " own (start)", "own");
  await shot(page, "pb367-" + tag.replace(/[^a-z0-9]+/gi, "-") + "-own", null);
  console.log("FRAME " + JSON.stringify({ era: snap && snap.era, gesture: "start", round: snap && snap.round,
    cash_leg: snap && snap.legs && snap.legs.cash && snap.legs.cash.text,
    seat_cash: snap && snap.seat && snap.seat.cash, pre: pool && pool.pre, post: pool && pool.post }));

  await page.keyboard.press("Control+v");
  await sleep(180);
  snap = await read(tag + " foe (Ctrl+V)", "foe");
  await shot(page, "pb367-" + tag.replace(/[^a-z0-9]+/gi, "-") + "-foe", null);
  console.log("FRAME " + JSON.stringify({ era: snap && snap.era, gesture: "Ctrl+V", round: snap && snap.round,
    cash_leg: snap && snap.legs && snap.legs.cash && snap.legs.cash.text,
    seat_cash: snap && snap.seat && snap.seat.cash, pre: pool && pool.pre, post: pool && pool.post }));

  await page.click("#purseChip");
  await sleep(180);
  await read(tag + " own (click back)", "own");

  await page.click("#purseChip");
  await sleep(180);
  snap = await read(tag + " foe (click)", "foe");
  console.log("FRAME " + JSON.stringify({ era: snap && snap.era, gesture: "click", round: snap && snap.round,
    cash_leg: snap && snap.legs && snap.legs.cash && snap.legs.cash.text,
    seat_cash: snap && snap.seat && snap.seat.cash, pre: pool && pool.pre, post: pool && pool.post }));

  await page.keyboard.press("Control+v");
  await sleep(180);
  await read(tag + " own (Ctrl+V back)", "own");

  if (pool) {
    const seen = states.map((s) => (s && s.legs && s.legs.cash ? s.legs.cash.text : null));
    mark("(g) " + tag + ": the cash leg is byte-identical across the toggle and is the post-spend literal",
      new Set(seen).size === 1 && seen[0] === fmtCash(pool.post) && seen[0] !== fmtCash(pool.pre),
      JSON.stringify({ seen, pre: fmtCash(pool.pre), post: fmtCash(pool.post) }));
  }
}

let BASE = GIVEN;
let child = null;

async function main() {
  const { chromium } = await loadPlaywright();
  if (!BASE) {
    const port = await freePort();
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port),
        ...(process.env.OPENCHQ_DATA ? { OPENCHQ_DATA: process.env.OPENCHQ_DATA } : {}),
        ...(TREE_COMMIT ? { OPENCHQ_COMMIT: TREE_COMMIT } : {}),
        OPENCHQ_WEB_DATA: mkdtempSync(path.join(tmpdir(), "pb367-")) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    while (Date.now() - started < 25000) {
      try { const res = await fetch(BASE + "/api/version"); if (res.ok) break; } catch { /* booting */ }
      await sleep(120);
    }
    mark("a server answers", true, BASE);
  }
  const version = await (await fetch(BASE + "/api/version")).text();
  console.log("served", version.trim());
  const browser = await chromium.launch({ args: ["--no-sandbox"] });

  for (const era of ["1942", "1986"]) {
    const tag = "G" + Date.now().toString(36).slice(-5) + era;
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    await launch(page, era, tag);
    mark(era + " launched at 1280x800 with no page error", errors.length === 0, JSON.stringify({ errors }));

    // The pool arm runs on the war state of each era: 1942 opens at war, 1986 after Begin
    // Hostilities. The clock is held first so no payday can move the balance mid-arm.
    await holdClock(page);
    if (era === "1942") {
      const pool = await spendOnce(page, era);
      await pairArms(page, era, pool);
    } else {
      await pairArms(page, era);
    }

    if (era === "1986") {
      // 1986 opens at peace; the AC's "per-round income" needs the war. Leave it through the page's
      // own War panel (Begin Hostilities is the manual's control), never by poking the socket.
      let snap = await readChip(page);
      mark("1986 starts in the cold war, so the peace arm is graded before the war arm",
        snap && snap.peaceActive === true, JSON.stringify({ peace: snap && snap.peaceActive }));
      await page.click('#nav button[data-dialog="war"]');
      await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
      const begin = page.locator('#dialogBody button', { hasText: "Begin Hostilities" });
      await begin.waitFor({ state: "visible", timeout: 10000 });
      await begin.click();
      await page.waitForFunction(() => window.__chq.room() && (!window.__chq.room().peace || window.__chq.room().peace.active === false),
        null, { timeout: 30000, polling: 100 });
      await page.keyboard.press("Escape");
      await sleep(300);
      snap = await readChip(page);
      mark("1986 leaves the cold war through Begin Hostilities", snap && snap.peaceActive === false,
        JSON.stringify({ peace: snap && snap.peaceActive, round: snap && snap.round }));
      await holdClock(page);
      const warPool = await spendOnce(page, "1986 war");
      await pairArms(page, "1986 war", warPool);
    }

    await context.close();
  }

  await browser.close();
  if (child) child.kill("SIGTERM");
  const total = evidence.length;
  console.log((failed === 0 ? "PB367_POOL_OK " : "PB367_POOL_RED ") + (total - failed) + " passed / " + failed +
    " failed of " + total + " — served " + version.trim().slice(0, 80) + " — OUT " + OUT);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("PB367_PAGE_RED " + (err && err.stack ? err.stack : err));
  if (child) child.kill("SIGTERM");
  process.exit(1);
});
