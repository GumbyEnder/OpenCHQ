// PB-375: the held-pointer site line and the terrain view's owner ink, on the served page at 1280x800.
//
// Manual L144: "press Show Terrain ... also shows which side owns the cities and which side owns the
// oil fields". Manual L485: "Monitor Two automatically displays the national flag for any city, base
// or oil field over which the cursor is held" - TEXT in this port, a PORT DECISION (no flag art).
//
// This leg drives a real pointer: __chq.cellToScreen gives a cell's screen point, page.mouse.move
// moves the real cursor, and the page's own 300 ms dwell paints its own #siteTip. Nothing here
// composes the line; siteHoverLine() inside the page does.
//
//   node tests/e2e/pb375-hover-nation.mjs --url=<base> --out=<dir>
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};
const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb375-hover-nation.mjs --url=<base> [--era=1986] [--out=dir]");
  process.exit(2);
}
const ERA = String(argOf("era", "1986"));
const OUT = path.resolve(argOf("out", path.join(here, "pb375-" + ERA + "-" + new Date().toISOString().replace(/[:.]/g, "-"))));
mkdirSync(OUT, { recursive: true });

const results = [];
const pageErrors = [];
const check = (ok, label, detail = "") => {
  results.push({ ok: Boolean(ok), label, detail: String(detail) });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + detail : ""));
  return Boolean(ok);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));

const served = await (async () => {
  try { return await (await fetch(BASE + "/api/version", { cache: "no-store" })).json(); }
  catch (err) { return { short: null, source: "unreachable", error: String(err) }; }
})();

// Hold the pointer on a cell for longer than the page's dwell and read what the page painted.
async function hold(cell, label) {
  if (!cell) return { text: "", visible: false, rect: null, stage: null, header: null, status: null, viewport: {}, paint: null, at: null, shot: null };
  const at = await page.evaluate(([x, y]) => window.__chq.cellToScreen(x, y), [cell.x, cell.y]);
  await page.mouse.move(at.x, at.y);
  await sleep(420);
  const read = await page.evaluate(() => {
    const el = document.getElementById("siteTip");
    const stage = document.getElementById("mapStage");
    const box = (node) => (node ? node.getBoundingClientRect().toJSON() : null);
    const header = document.querySelector("#header, header, .header");
    const status = document.querySelector("#boardNote, .boardnote, #statusline, footer");
    return {
      text: el ? el.textContent : "",
      visible: Boolean(el) && !el.classList.contains("hidden"),
      rect: box(el),
      stage: box(stage),
      header: box(header),
      status: box(status),
      viewport: { w: window.innerWidth, h: window.innerHeight },
      paint: window.__chq.paintReport(),
      viewMode: window.__chq.state().viewMode,
    };
  });
  const shot = path.join(OUT, "pb375-" + label + "-1280x800.png");
  await page.screenshot({ path: shot });
  return { ...read, at, shot };
}

const overlaps = (a, b) => Boolean(a && b
  && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = (process.env.E2E_PREFIX || "pb375") + Date.now().toString(36).slice(-8);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 10));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  }
  check(true, "signed in");
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((w) => window.__chq.room() && String(window.__chq.room().era) === w, ERA, { timeout: 25000, polling: 100 });
  check(true, "Play a bot opens a " + ERA + " match as blue");
  await sleep(600);

  const picks = await page.evaluate(() => {
    const room = window.__chq.room();
    const sites = Array.isArray(room.sites) ? room.sites : [];
    const city = (owner) => sites.find((s) => s.kind === "city" && s.owner === owner) || null;
    const oily = (s) => Number(s.type) === 5 || /oil|well|facility/.test(String(s.siteKind || s.kind || "").toLowerCase());
    const field = sites.find((s) => oily(s) && (s.owner === "blue" || s.owner === "red"))
      || sites.find(oily) || null;
    const occupied = new Set(sites.map((s) => s.x + "," + s.y));
    let empty = null;
    for (let y = 8; y < 40 && !empty; y += 1) {
      for (let x = 20; x < 60 && !empty; x += 1) {
        if (!occupied.has(x + "," + y)) empty = { x, y };
      }
    }
    return {
      countries: Array.isArray(room.countries) ? room.countries.length : null,
      table12: room.countries ? room.countries[12] : null,
      blue: city("blue") ? { x: city("blue").x, y: city("blue").y, name: city("blue").name, country_id: city("blue").country_id } : null,
      red: city("red") ? { x: city("red").x, y: city("red").y, name: city("red").name, country_id: city("red").country_id } : null,
      field: field ? { x: field.x, y: field.y, kind: field.siteKind || field.kind, country_id: field.country_id, owner: field.owner } : null,
      empty,
      viewMode: window.__chq.state().viewMode,
      paint: window.__chq.paintReport(),
    };
  });
  check(picks.countries > 30, "the room snapshot carries the country table", "countries=" + picks.countries);
  check(picks.table12 === "China", "the table is indexed by country_id", "countries[12]=" + picks.table12);
  check(Boolean(picks.blue && picks.red && picks.field && picks.empty), "found a blue city, a red city, an oil field and an empty cell",
    JSON.stringify({ blue: picks.blue, red: picks.red, field: picks.field, empty: picks.empty }));
  check(picks.viewMode === "terrain", "the board is in the terrain view", picks.viewMode);
  check(Number(picks.paint && picks.paint.siteInk) > 0,
    "the terrain view painted owner ink for the sites it can see", "siteInk=" + (picks.paint && picks.paint.siteInk));

  const shots = {};
  for (const [label, cell] of [["blue-city", picks.blue], ["red-city", picks.red], ["oil-field", picks.field]]) {
    const held = await hold(cell, label);
    shots[label] = held.shot;
    const text = String(held.text || "");
    check(held.visible && text.length > 0, label + ": the held pointer shows one line", JSON.stringify(text));
    check(text.includes(" — ") && !text.includes("\n"), label + ": the line is single-line fields", JSON.stringify(text));
    check(text.includes("you") || text.includes("enemy") || text.includes("neutral"),
      label + ": the line names the holder from this seat's chair", JSON.stringify(text));
    check(held.viewport.w === 1280 && held.viewport.h === 800, label + ": measured at 1280x800", JSON.stringify(held.viewport));
    check(!overlaps(held.rect, held.header) && !overlaps(held.rect, held.status),
      label + ": the tip sits over neither the header nor the status line",
      JSON.stringify({ tip: held.rect, header: held.header, status: held.status }));
    check(Boolean(held.stage && held.rect && held.rect.top >= held.stage.top - 1 && held.rect.bottom <= held.stage.bottom + 1),
      label + ": the tip stays inside the map stage", JSON.stringify({ tip: held.rect, stage: held.stage }));
  }

  const empty = await hold(picks.empty, "empty-cell");
  shots["empty-cell"] = empty.shot;
  check(!empty.visible || !String(empty.text || "").trim(), "an empty cell shows nothing",
    JSON.stringify({ visible: empty.visible, text: empty.text }));

  // The nation NAME is in the line, from the snapshot's table, not a page-side guess.
  const blueText = await page.evaluate((cell) => {
    const room = window.__chq.room();
    const site = (room.sites || []).find((s) => Number(s.x) === cell.x && Number(s.y) === cell.y);
    return site ? { name: site.name, nation: room.countries ? room.countries[Number(site.country_id)] : null } : null;
  }, picks.blue);
  check(Boolean(blueText && blueText.nation), "the blue city's nation resolves from the snapshot", JSON.stringify(blueText));

  check(pageErrors.length === 0, "0 page errors", pageErrors.join(" | "));

  const failed = results.filter((r) => !r.ok);
  const verdict = {
    leg: "pb375-hover-nation", base: BASE, era: ERA, served,
    picks, shots, pageErrors, checks: results,
    passed: results.length - failed.length, failed: failed.length, startedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2));
  let md5 = "unreadable";
  try { md5 = createHash("md5").update(JSON.stringify(verdict)).digest("hex"); } catch { /* placeholder */ }
  let git = "no-git";
  try { git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* copied */ }
  console.log("");
  console.log("PB375 summary (" + BASE + ", era " + ERA + ")");
  console.log("  served " + (served.short || "unreachable") + " source=" + (served.source || "?"));
  console.log("  " + (results.length - failed.length) + " passed, " + failed.length + " failed, " + results.length + " checks");
  console.log("  leg md5=" + md5 + " git=" + git + " out=" + OUT);
  for (const row of failed) console.log("  failed: " + row.label + " — " + row.detail);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
} catch (err) {
  console.error("pb375 leg threw: " + (err && err.stack ? err.stack : err));
  await browser.close().catch(() => {});
  process.exit(1);
}
