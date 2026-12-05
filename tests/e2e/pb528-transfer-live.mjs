// PB-528 live leg: an ACCEPTED air transfer tells the player where the plane went and how long it is
// unready, in one line in the message bar; a REFUSED transfer still shows only its refusal.
//
//   tests/e2e/live-with-token.sh --url=<base> --expect=<sha> \
//        -- node tests/e2e/pb528-transfer-live.mjs --url=<base> --expect=<sha>
//
// A 1986 Blue bot room opens in the cold war and has no aircraft, so the leg does what a player does:
// Buy > Aircraft at a friendly city, then Air > Transfer, then click a friendly city inside the
// transfer's reach. The bar must then read the composed line (the berth's own name and "unready 8
// more rounds"), and it must be the line the bar ADDS - not the buy line still sitting there, which is
// exactly the defect the card is about. Then Transfer again onto a cell far outside the reach: the bar
// must show the server's range refusal, and no confirmation may appear.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}
const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const EXPECT = String(argOf("expect", "")).trim().toLowerCase();
if (!BASE) { console.error("usage: node pb528-transfer-live.mjs --url=<base> --expect=<sha>"); process.exit(2); }
if (!EXPECT) { console.error("BAD_BUILD: --expect=<sha> is required; this leg runs one build."); process.exit(2); }
const OUT = path.resolve(argOf("out", path.join(here, "pb528-live-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
let failed = 0;
function mark(ok, label, detail = "") {
  if (!ok) failed += 1;
  rows.push({ ok: Boolean(ok), label, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label
    + (detail ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
}

const version = await fetch(BASE + "/api/version", { cache: "no-store" }).then((r) => r.json()).catch((e) => ({ error: String(e) }));
const served = String(version.commit || "").toLowerCase();
mark(served.startsWith(EXPECT), "the served build is the one this leg expects",
  served ? served.slice(0, 12) + " vs expect " + EXPECT : JSON.stringify(version));
if (!served.startsWith(EXPECT)) {
  console.log("BAD_BUILD: /api/version is " + (served || "unreadable") + ", expected " + EXPECT + "; no order was sent.");
  writeFileSync(path.join(OUT, "pb528-live.json"), JSON.stringify({ base: BASE, expect: EXPECT, version, rows }, null, 2) + "\n");
  process.exit(2);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));

const roomOf = () => page.evaluate(() => window.__chq.room());
const surface = () => page.evaluate(() => ({
  toast: window.__chq.toast(),
  bar: window.__chq.msgbar().lines.map((l) => l.text).slice(-6),
  note: (document.getElementById("boardNote") || {}).textContent || "",
}));

async function clickCell(cell) {
  const p = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (p.x < 0 || p.y < 0 || p.x > size.width || p.y > size.height) {
    await page.click("#camFit");
    await sleep(250);
    return clickCell(cell);
  }
  await page.mouse.click(p.x, p.y);
  return p;
}

async function buyAircraft() {
  await page.click('#nav .navbtn[data-dialog="buy"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 15000 });
  const row = await page.evaluate(() => {
    const shop = (window.__chq.room() || {}).shop || [];
    const entry = shop.find((e) => String(e.kind) === "aircraft");
    return entry ? { kind: entry.kind, price: entry.price } : null;
  });
  mark(Boolean(row), "the 1986 shop sells an Aircraft", row ? JSON.stringify(row) : "no aircraft row");
  if (!row) return null;
  await page.click('button.buyrow[data-kind="aircraft"]');
  await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 20000 }).catch(() => {});
  const cells = await page.evaluate(() => window.__chq.legalCells(800));
  mark(cells.length > 0, "the server offers cells to place the aircraft", cells.length + " cell(s)");
  if (!cells.length) return null;
  const home = await page.evaluate(() => {
    const r = window.__chq.room() || {};
    const cap = r.capitals && r.capitals[r.you];
    return cap ? { x: cap.x, y: cap.y } : null;
  });
  const near = (c) => Math.abs(c.x - (home ? home.x : 0)) + Math.abs(c.y - (home ? home.y : 0));
  await clickCell([...cells].sort((a, b) => near(a) - near(b))[0]);
  await page.waitForFunction(() => {
    const r = window.__chq.room() || {};
    return (r.pieces || []).some((p) => String(p.kind) === "aircraft");
  }, null, { timeout: 25000, polling: 100 }).catch(() => {});
  const after = await roomOf();
  const plane = (after.pieces || []).find((p) => String(p.kind) === "aircraft");
  mark(Boolean(plane), "the aircraft is on the board", plane ? plane.id + "@" + plane.x + "," + plane.y : "none");
  return plane || null;
}

async function armTransfer(plane) {
  await page.click('#nav .navbtn[data-dialog="air"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 15000 });
  const hit = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("#dialogBody button")];
    const b = buttons.find((x) => /^Transfer\b/i.test(String(x.textContent || "").trim()));
    if (!b) return { ok: false, labels: buttons.map((x) => x.textContent.trim()).slice(0, 20) };
    if (b.disabled) return { ok: false, disabled: true, labels: buttons.map((x) => x.textContent.trim()).slice(0, 20) };
    b.click();
    return { ok: true, label: b.textContent.trim() };
  });
  mark(hit.ok, "the Air door offers Transfer for the aircraft", hit.ok ? hit.label : JSON.stringify(hit));
  if (!hit.ok) return false;
  await sleep(300);
  const sel = await page.evaluate(() => window.__chq.state().selected);
  mark(String(sel) === String(plane.id), "the Air door selected that aircraft", String(sel) + " vs " + plane.id);
  return String(sel) === String(plane.id);
}

// A friendly, NAMED site inside the transfer's measured reach, read from the room rather than guessed.
// The berth must be a DIFFERENT cell from the plane's own: clicking the cell the plane already sits on
// is the carry-infantry path (the bar answers "pick an infantry to carry"), not a rebase, so a leg that
// picked its own capital would grade the wrong order - and could even pass a no-op move as a transfer.
// Among the cells inside the reach it prefers one with no friendly infantry on it, so the click cannot
// be read as a load; the line under test is the plain rebase.
async function berthFor(plane) {
  return page.evaluate((id) => {
    const r = window.__chq.room() || {};
    const air = ((r.seat || {}).air || []).find((p) => String(p.id) === String(id));
    const reach = Number(air && air.reach) || 0;
    const wrap = (x) => ((x % 320) + 320) % 320;
    // PB-540 commit 2: the server's circle is squared Euclidean (FUN_188b_0216), so the berth pick
    // must use Euclidean distance too - a chebyshev-picked diagonal berth would be refused.
    const dist = (a, b) => Math.hypot(wrap(a.x) - wrap(b.x), wrap(a.y) - wrap(b.y));
    const at = { x: air ? air.x : 0, y: air ? air.y : 0 };
    const mine = (r.sites || []).filter((s) => s && s.owner === r.you && s.name
      && /city|base|capital/i.test(String(s.kind)));
    const occupied = (s) => (r.pieces || []).some((q) => q.owner === s.owner && q.x === s.x && q.y === s.y
      && String(q.kind) === "infantry");
    const inReach = mine.filter((s) => dist(s, at) > 0 && dist(s, at) <= reach);
    const clear = inReach.filter((s) => !occupied(s));
    const inside = (clear.length ? clear : inReach)
      .sort((a, b) => dist(a, at) - dist(b, at));
    // Outside the reach: the same list's farthest member if any, else a bare cell far east.
    const outside = mine.filter((s) => dist(s, at) > reach + 2)
      .sort((a, b) => dist(b, at) - dist(a, at));
    return {
      reach, planeAt: air ? { x: air.x, y: air.y } : null,
      in: inside[0] ? { x: inside[0].x, y: inside[0].y, name: inside[0].name, d: dist(inside[0], at) } : null,
      out: outside[0] ? { x: outside[0].x, y: outside[0].y, name: outside[0].name, d: dist(outside[0], at) }
        : { x: ((air ? air.x : 0) + Math.max(12, reach + 6)) % 320, y: Math.min(130, (air ? air.y : 0) + 1), d: reach + 6 },
    };
  }, plane.id);
}

async function main() {
  const user = "e2e-pb528-" + Date.now().toString(36).slice(-6);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.fill("#register input[name=username]", user);
  await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  await page.selectOption('#launch select[name="era"]', "1986");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1986", null, { timeout: 30000, polling: 100 });
  await sleep(800);

  const plane = await buyAircraft();
  if (!plane) { await finish(); return; }

  // ---- (a) ACCEPTED: the bar gains the transfer's own line ------------------------------------
  const spots = await berthFor(plane);
  mark(Boolean(spots.in), "a friendly named site inside the transfer's reach, not the plane's own cell",
    JSON.stringify({ reach: spots.reach, in: spots.in, at: spots.planeAt }));
  if (!spots.in) { await finish(); return; }
  const armed = await armTransfer(plane);
  if (!armed) { await finish(); return; }
  const barBefore = (await surface()).bar;
  await clickCell(spots.in);
  const want = "Rebases to " + spots.in.name;
  await page.waitForFunction((text) => {
    const bar = window.__chq.msgbar().lines.map((l) => l.text);
    return bar.some((line) => String(line).includes(text));
  }, want, { timeout: 20000, polling: 50 }).catch(() => {});
  const accepted = await surface();
  // The sentence must be one this ORDER added, not a stale line from the buy or the previous refusal.
  const added = accepted.bar.slice(barBefore.length);
  mark(added.some((t) => String(t).includes(want)),
    "the bar names the destination the transfer used", JSON.stringify(added));
  mark(added.some((t) => /unready \d+ more rounds?\./.test(String(t))),
    "the same line states the unready rounds it caused", JSON.stringify(added));
  mark(added.filter((t) => /Rebases to/i.test(String(t))).length === 1,
    "the confirmation is shown once, not twice", JSON.stringify(added));
  const moved = await page.evaluate((id) => {
    const r = window.__chq.room() || {};
    const p = (r.pieces || []).find((q) => String(q.id) === String(id));
    return p ? { x: p.x, y: p.y } : null;
  }, plane.id);
  mark(Boolean(moved) && Number(moved.x) === Number(spots.in.x) && Number(moved.y) === Number(spots.in.y)
    && (Number(moved.x) !== Number(plane.x) || Number(moved.y) !== Number(plane.y)),
    "the plane moved to the berth the line names", JSON.stringify({ from: { x: plane.x, y: plane.y }, to: moved }));
  // The number in the sentence is the wait the order produced, not its 8-round cost.
  const airNow = await page.evaluate((id) => {
    const r = window.__chq.room() || {};
    const a = ((r.seat || {}).air || []).find((q) => String(q.id) === String(id));
    return a ? { roundsLeft: Number(a.roundsLeft), base: a.base } : null;
  }, plane.id);
  const said = (added.find((t) => /unready \d+ more rounds?\./.test(String(t))) || "").match(/unready (\d+) more rounds?\./);
  mark(Boolean(airNow) && Boolean(said) && Number(said[1]) === airNow.roundsLeft,
    "the rounds in the line are the plane's own wait after the charge",
    JSON.stringify({ said: said ? Number(said[1]) : null, roundsLeft: airNow && airNow.roundsLeft, base: airNow && airNow.base }));
  // One line per order: the accepted call adds exactly one bar line, not a second copy.
  mark(accepted.bar.length >= barBefore.length, "the bar did not lose history",
    barBefore.length + " -> " + accepted.bar.length);

  // ---- (b) REFUSED: the bar shows the refusal, and no confirmation ----------------------------
  await sleep(400);
  const again = await armTransfer(await page.evaluate((id) => {
    const r = window.__chq.room() || {};
    return (r.pieces || []).find((q) => String(q.id) === String(id)) || null;
  }, plane.id));
  if (!again) { await finish(); return; }
  // Re-read the reach from where the plane now is: the first transfer moved it, and an "out of range"
  // cell computed from the old cell would not be out of range for this order.
  const afterMove = await page.evaluate((id) => {
    const r = window.__chq.room() || {};
    return (r.pieces || []).find((q) => String(q.id) === String(id)) || null;
  }, plane.id);
  const spots2 = await berthFor(afterMove || plane);
  mark(Boolean(spots2.out) && Number(spots2.out.d) > spots2.reach,
    "a friendly named site lies outside the transfer's reach", JSON.stringify({ reach: spots2.reach, out: spots2.out }));
  const beforeRefusal = (await surface()).bar;
  await clickCell(spots2.out);
  await page.waitForFunction(() => /transfer range|Can't transfer there|not yours/i.test(window.__chq.toast() || ""),
    null, { timeout: 20000, polling: 50 }).catch(() => {});
  const refused = await surface();
  mark(/out of the aircraft's transfer range/i.test(String(refused.toast || "")),
    "a refused transfer still shows its own refusal", refused.toast || "(empty)");
  mark(!refused.bar.slice(beforeRefusal.length).some((t) => /Rebases to/i.test(String(t))),
    "a refusal adds no transfer confirmation", JSON.stringify(refused.bar.slice(-3)));
  mark(!String(refused.toast || "").includes("Rebases to"),
    "a refusal's own sentence is not the confirmation", String(refused.toast || "(empty)"));
  const still = await page.evaluate((id) => {
    const r = window.__chq.room() || {};
    const p = (r.pieces || []).find((q) => String(q.id) === String(id));
    return p ? { x: p.x, y: p.y } : null;
  }, plane.id);
  mark(Boolean(still) && Number(still.x) === Number(spots2.planeAt.x) && Number(still.y) === Number(spots2.planeAt.y),
    "the refused transfer left the plane where it was", JSON.stringify({ at: still, expected: spots2.planeAt }));

  await finish();
}

async function finish() {
  await page.screenshot({ path: path.join(OUT, "final.png") }).catch(() => {});
  mark(pageErrors.length === 0, "no page errors", JSON.stringify(pageErrors.slice(0, 3)));
  writeFileSync(path.join(OUT, "pb528-live.json"),
    JSON.stringify({ base: BASE, expect: EXPECT, served, rows, pageErrors }, null, 2) + "\n");
  await browser.close();
  const total = rows.length;
  console.log("\nPB528_LIVE " + (failed === 0 ? "OK" : "FAIL") + " — " + (total - failed) + " passed, "
    + failed + " failed, " + total + " checks");
  console.log("evidence: " + OUT);
  process.exit(failed === 0 ? 0 : 1);
}

await main();
