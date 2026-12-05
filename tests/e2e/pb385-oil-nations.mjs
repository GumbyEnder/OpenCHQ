// PB-385: every oil field names its nation, on the served page at 1280x800.
//
// Manual L485: "Monitor Two automatically displays the national flag for any city, base or oil
// field over which the cursor is held" (TEXT in this port, PORT DECISION - no flag art). L179's
// tutorial names the Iranian flag over the Iranian fields. Before PB-385 the 35 wells drawn from
// world.json carried only `region`, so the line read "Permian Basin - oil field - you".
//
// This leg drives a real pointer: __chq.cellToScreen gives a cell's screen point, page.mouse.move
// moves the real cursor, and the page's own 300 ms dwell paints its own #siteTip. Nothing here
// composes the line; siteHoverLine() inside the page does.
//
//   node tests/e2e/pb385-oil-nations.mjs --url=<base> --out=<dir>
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { legVerdict, reportLegVerdict } from "./legverdict.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

// PB-388: the leg's own check count, as a constant. This leg is 26 checks against a served board
// (26/26 at 89afa82 and again at 64121f0); a run that grades fewer than 26 is a red, not a pass.
const EXPECTED = 26;

const here = path.dirname(fileURLToPath(import.meta.url));
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};
const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/pb385-oil-nations.mjs --url=<base> [--era=1986] [--out=dir]");
  process.exit(2);
}
const ERA = String(argOf("era", "1986"));
const OUT = path.resolve(argOf("out", path.join(here, "pb385-" + ERA + "-" + new Date().toISOString().replace(/[:.]/g, "-"))));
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
  const at = await page.evaluate(([x, y]) => window.__chq.cellToScreen(x, y), [cell.x, cell.y]);
  await page.mouse.move(at.x, at.y);
  await sleep(420);
  const read = await page.evaluate(() => {
    const el = document.getElementById("siteTip");
    return { text: el ? el.textContent : "", visible: Boolean(el) && !el.classList.contains("hidden") };
  });
  const shot = path.join(OUT, "pb385-" + label + "-1280x800.png");
  await page.screenshot({ path: shot });
  return { ...read, at, shot };
}

let picks = null;
let thrown = null;
let perms = null;
let kirkuk = null;
let ahvaz = null;
let type5 = null;
try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = (process.env.E2E_PREFIX || "pb385") + Date.now().toString(36).slice(-8);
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

  picks = await page.evaluate(() => {
    const room = window.__chq.room();
    const sites = Array.isArray(room.sites) ? room.sites : [];
    const countries = Array.isArray(room.countries) ? room.countries : [];
    const wells = sites.filter((s) => s.kind === "oilfield" || s.kind === "well");
    const named = wells.filter((s) => Number.isInteger(s.country_id) && typeof countries[s.country_id] === "string");
    return {
      wells: wells.length,
      named: named.length,
      perms: sites.find((s) => s.id === "texas_permian") || null,
      kirkuk: sites.find((s) => s.id === "iraq_kirkuk") || null,
      ahvaz: sites.find((s) => s.id === "iran_ahvaz") || null,
      type5: sites.find((s) => Number(s.id) === 64) || sites.find((s) => s.siteKind === "oil") || null,
      permsNation: countries[(sites.find((s) => s.id === "texas_permian") || {}).country_id] || null,
      kirkukNation: countries[(sites.find((s) => s.id === "iraq_kirkuk") || {}).country_id] || null,
      ahvazNation: countries[(sites.find((s) => s.id === "iran_ahvaz") || {}).country_id] || null,
    };
  });
  check(picks.wells >= 35, "the 1986 room carries the drawn wells", "wells=" + picks.wells);
  check(picks.named === picks.wells, "every drawn well names a nation on the wire",
    picks.named + "/" + picks.wells);
  check(picks.permsNation === "USA" && picks.kirkukNation === "Iraq" && picks.ahvazNation === "Iran",
    "the three hover targets name three different nations",
    picks.permsNation + " / " + picks.kirkukNation + " / " + picks.ahvazNation);

  perms = await hold(picks.perms, "permian-basin");
  check(perms.visible, "the tip is visible over Permian Basin");
  check(/Permian Basin/.test(perms.text), "the tip names the field", perms.text);
  check(/oil field/.test(perms.text), "the tip calls it an oil field", perms.text);
  check(/USA/.test(perms.text), "the tip names its nation (USA)", perms.text);
  check(/\byou\b/.test(perms.text), "the tip says the blue seat holds it", perms.text);

  kirkuk = await hold(picks.kirkuk, "kirkuk");
  check(kirkuk.visible, "the tip is visible over Kirkuk");
  check(/Kirkuk/.test(kirkuk.text), "the tip names the field", kirkuk.text);
  check(/oil field/.test(kirkuk.text), "the tip calls it an oil field", kirkuk.text);
  check(/Iraq/.test(kirkuk.text), "the tip names its nation (Iraq)", kirkuk.text);
  check(/neutral/.test(kirkuk.text), "the tip says nobody holds it", kirkuk.text);

  ahvaz = await hold(picks.ahvaz, "ahvaz");
  check(ahvaz.visible, "the tip is visible over Ahvaz");
  check(/Ahvaz/.test(ahvaz.text), "the tip names the field", ahvaz.text);
  check(/oil field/.test(ahvaz.text), "the tip calls it an oil field", ahvaz.text);
  check(/Iran/.test(ahvaz.text), "the tip names its nation (Iran)", ahvaz.text);
  check(/neutral/.test(ahvaz.text), "the tip says nobody holds it", ahvaz.text);

  check(Boolean(picks.type5) && picks.type5.x === 18 && picks.type5.y === 18,
    "the type-5 row is site 64 at 18,18", picks.type5 ? picks.type5.id + "@" + picks.type5.x + "," + picks.type5.y : "missing");
  type5 = await hold(picks.type5, "type5-site64");
  check(type5.visible, "the tip is visible over the type-5 oil field");
  check(/Oil field/.test(type5.text), "the tip calls it an oil field", type5.text);
  check(/USA/.test(type5.text), "the tip names its nation (USA)", type5.text);
  check(/\byou\b/.test(type5.text), "the tip says the blue seat holds it", type5.text);

  check(pageErrors.length === 0, "no page errors", pageErrors.join(" | "));
} catch (err) {
  // PB-388: record the throw instead of letting it fall into `finally` with an empty results
  // array, which used to print "0 passed / 0 failed" and exit 0.
  thrown = err;
  console.log("FAIL the leg threw: " + (err && err.stack ? err.stack : err));
} finally {
  const passed = results.filter((r) => r.ok).length;
  const verdict = {
    ticket: "PB-385",
    era: ERA,
    base: BASE,
    served,
    wells: picks ? { drawn: picks.wells, named: picks.named, permian: picks.permsNation, kirkuk: picks.kirkukNation, ahvaz: picks.ahvazNation, type5: picks.type5 ? picks.type5.id : null } : null,
    checks: results.length,
    expected: EXPECTED,
    passed,
    failed: results.length - passed,
    thrown: thrown ? String(thrown && thrown.message ? thrown.message : thrown) : null,
    pageErrors,
    tipLines: results.filter((r) => /tip/.test(r.label)).map((r) => r.detail),
    shots: [perms && perms.shot, kirkuk && kirkuk.shot, ahvaz && ahvaz.shot, type5 && type5.shot].filter(Boolean),
  };
  writeFileSync(path.join(OUT, "verdict.json"), JSON.stringify(verdict, null, 2) + "\n");
  const digest = createHash("md5").update(JSON.stringify(verdict)).digest("hex");
  console.log("\n" + passed + " passed / " + (results.length - passed) + " failed, verdict md5 " + digest);
  console.log("arm base=" + BASE + " checks=" + results.length + "/" + EXPECTED
    + " rcClass=" + (verdict.thrown ? "threw" : (results.length - passed ? "red" : "clean")));
  await browser.close();
  process.exit(reportLegVerdict("pb385-oil-nations", legVerdict({ results, pageErrors, thrown, expected: EXPECTED })));
}

