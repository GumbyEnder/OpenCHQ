// PB-1056 page leg: the launch form's opponent-money spinner, served path (card arms (a), (b),
// (d1), (d2); frodo's #20230 rulings).
//
//   node tests/e2e/pb1056-launch-form-handicap-live.mjs                # starts its own server
//   node tests/e2e/pb1056-launch-form-handicap-live.mjs --url=<base>   # a running server
//   node tests/e2e/pb1056-launch-form-handicap-live.mjs --out=<dir>
//
// Manual p.17: the original's setup let you adjust the money your OPPONENT begins with. The port
// serves that question from config/game.json through /api/setup, the page renders it into
// #launch's handicap field, and the lobby's startBot door validates what comes back. This leg
// grades the page's side of that chain - the form's defaults, the applied spec attributes, and
// the two doors that refuse an out-of-range value - against the server the page is talking to.
//
// Arms (every mark labelled with its card arm; the battery reds exactly one per mutant):
//   (a)  the form's default for every served era equals /api/setup handicap.defaults. 1918/1942/
//        1986/2023 are graded; 9999 is taken for free - its 150 is the labelled stand-in, so the
//        arm asserts agreement, not correctness. The first paint opens on 1986 and reads 50.
//        The card's absent-value sub-arm ("or is absent where the API says null") has NO live
//        subject: no era has carried a null default since 952d3016 (frodo #20230's 2023 ruling),
//        and the only absent-value path left in the product is NO OPPONENT, which
//        tests/e2e/pb312-no-opponent.mjs:186-193 already pins (disabled === true) - satisfied-by,
//        cited not re-graded.
//        Label: "remake characterization; opponent money defaults not confirmed from the exe".
//   (b)  the APPLIED attributes - min/max/step as the control carries them after /api/setup has
//        been applied - are the served spec. pb894:262-269 reads the STATIC tag, which happens to
//        agree with the spec, so deleting the writer (app.js:5992-5994) leaves the old suite
//        green; the bite is the RE-APPLY: poison the attributes, run the page's own era-change
//        re-apply, and the served spec comes back. M-b reds this arm and leaves pb894 green -
//        the proof (b) is new coverage (frodo #20230).
//   (d1) the browser's own door: the served static tag carries the range, an out-of-range value
//        fails the field's own validation (checkValidity), and submitting it opens no room. The
//        request never leaves the page, so the lobby's own refusal is never reached.
//   (d2) the door's own sentence, reached by a CRAFTED socket send - window.__chq.send, the
//        page's own wire (app.js:6369) - carrying 1000: the request leaves the page, the lobby
//        refuses it with its own sentence (main.mjs wraps the refusal as {op:"error"} and the
//        page says it), and no room opens. The two doors are independent (frodo #20230): M-d1
//        (the tag's range off) reds (d1) and not (d2) - the writer re-applies the spec, so the
//        live page still blocks; M-d2 (the door's range clause off) reds (d2) and not (d1) -
//        (d1)'s submit never leaves the page for the door to accept.
//
// Nothing is stubbed: the leg runs the product's own server, the product's own page and the
// product's own wire. The only staging is the sign-in every leg does. The crafted send in (d2)
// is a request a page could send - it changes no byte of the product.
//
// Mutants that must red this leg: web/test/mutants/pb1056_opponent_spinner_deal_mutants.py
//   M-a app.js writes a literal instead of the era's served default -> (a) red.
//   M-b app.js:5992-5994 no-op -> (b) red (pb894 stays green - static tag untouched).
//   M-d1 index.html's tag loses min/max -> (d1) red via the served-tag mark (the live page is
//        re-applied from the spec, so the validation marks stay green - measured and flagged).
//   M-d2 lobby.mjs drops the range clause -> (d2) red.

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

const LABEL = "remake characterization; opponent money defaults not confirmed from the exe";

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb1056-launch-form-handicap", argOf("out"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      if (log.includes("OpenCHQ web shell")) { clearTimeout(timer); resolve(child); }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

const evidence = [];
let failed = 0;
function mark(arm, step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ arm, step, ok: Boolean(ok), detail: String(detail || "").slice(0, 900) });
  console.log((ok ? "PASS " : "FAIL ") + "(" + arm + ") " + step + (detail ? " — " + String(detail).slice(0, 300) : ""));
  return Boolean(ok);
}

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb1056-e2e-"));
let server = null;
let browser = null;
let BASE = GIVEN;

async function signIn(page, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
}

try {
  if (!BASE) {
    const port = await freePort();
    server = await startServer(port, dataDir);
    BASE = "http://127.0.0.1:" + port;
    mark("setup", "a local server answers", true, BASE);
  } else {
    mark("setup", "a given server answers", true, BASE);
  }

  const { chromium } = await loadPlaywright();
  browser = await chromium.launch({ headless: true });

  const run = Date.now().toString(36).slice(-6);
  const pageErrors = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("dialog", (dialog) => { dialog.accept().catch(() => {}); });

  const room = () => page.evaluate(() => window.__chq.room());
  const shot = (name) => page.screenshot({ path: path.join(OUT, name + "-" + run + ".png") }).catch(() => {});
  async function waitToast(pattern, deadline = 12000) {
    // The refusal is said through the page's own toast (say -> flashLine) and kept in the message
    // bar's ring; either surface carrying the sentence is the door's answer having landed.
    const start = Date.now();
    while (Date.now() - start < deadline) {
      const line = await page.evaluate(() => String(document.getElementById("flash")?.textContent || ""));
      if (pattern.test(String(line))) return String(line);
      const bar = await page.evaluate(() => (window.__chq.msgbar().lines || []).map((l) => l.text));
      const hit = bar.find((text) => pattern.test(String(text)));
      if (hit) return String(hit);
      await sleep(80);
    }
    return null;
  }

  await signIn(page, "pb1056_leg_" + run, "pb1056-leg-pass");

  // The served spec, read by the leg itself - independent of the page's own copy of it.
  const setup = await page.evaluate(() => fetch("/api/setup", { cache: "no-store" }).then((r) => r.json()));
  const spec = setup.handicap || {};
  const defaults = spec.defaults || {};
  const ERAS_GRADED = ["1918", "1942", "1986", "2023"];
  const ERA_FREE = "9999"; // the labelled stand-in: agreement only (frodo #20230).

  const readField = () => page.evaluate(() => {
    const input = document.querySelector('input[name="handicap"]');
    const era = document.querySelector('select[name="era"]');
    return {
      era: era ? era.value : null,
      value: input ? input.value : null,
      min: input ? input.min : null,
      max: input ? input.max : null,
      step: input ? input.step : null,
      disabled: input ? input.disabled : null,
    };
  });
  const selectEra = (era) => page.evaluate((value) => {
    const el = document.querySelector('select[name="era"]');
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, era);

  // ---- (a) the form's defaults are the served defaults -------------------------------------------
  {
    // The setup fetch may still be in flight when signIn resolves; wait for the page's own apply
    // to have filled the field before reading the first paint.
    await page.waitForFunction(() => {
      const input = document.querySelector('input[name="handicap"]');
      return input && input.value !== "";
    }, null, { timeout: 15000 }).catch(() => {});
    const first = await readField();
    mark("a", "the first paint opens on the default era with its spinner filled",
      first.era === "1986" && first.value === String(defaults["1986"]),
      JSON.stringify({ era: first.era, value: first.value, served: defaults["1986"] }) + " | " + LABEL);
    await shot("01-first-paint");

    for (const era of ERAS_GRADED) {
      await selectEra(era);
      await sleep(120);
      const field = await readField();
      mark("a", "the " + era + " form default is the served default",
        field.value === String(defaults[era]) && field.value !== "",
        JSON.stringify({ era: field.era, value: field.value, served: defaults[era] }));
    }
    // 9999 for free: the arm asserts agreement with the served table, not the value's provenance.
    await selectEra(ERA_FREE);
    await sleep(120);
    const free = await readField();
    mark("a", "the concealed era's form default is the served default (agreement only - the value is the labelled stand-in)",
      free.value === String(defaults[ERA_FREE]) && free.value !== "",
      JSON.stringify({ era: free.era, value: free.value, served: defaults[ERA_FREE] }));
    // The card's absent-value sub-arm: no served era carries a null default (frodo #20230), and
    // the no-opponent disable is pb312's. Recorded, not re-graded.
    mark("a", "no served era carries a null default (the absent-value sub-arm is satisfied-by pb312)",
      ERAS_GRADED.concat([ERA_FREE]).every((era) => defaults[era] !== null && defaults[era] !== undefined),
      JSON.stringify(defaults));
  }

  // ---- (b) the applied attributes are the served spec, and the served spec is what re-applies ----
  {
    await selectEra("1986");
    await sleep(120);
    const applied = await readField();
    mark("b", "the applied attributes are the served spec",
      applied.min === String(spec.min) && applied.max === String(spec.max) && applied.step === String(spec.step),
      JSON.stringify({ applied: [applied.min, applied.max, applied.step], served: [spec.min, spec.max, spec.step] }));

    // The bite (frodo #20230): the static tag happens to agree with the spec, so poison the
    // applied attributes and run the page's OWN re-apply (the era change) - the served spec must
    // come back. M-b (the writer no-oped) leaves the poison in place and reds this arm.
    await page.evaluate(() => {
      const input = document.querySelector('input[name="handicap"]');
      input.min = "5";
      input.max = "7";
      input.step = "3";
    });
    await selectEra("1918");
    await sleep(120);
    const reapplied = await readField();
    mark("b", "the control re-applies the served spec over a poisoned tag (the era change is the page's own re-apply)",
      reapplied.min === String(spec.min) && reapplied.max === String(spec.max) && reapplied.step === String(spec.step),
      JSON.stringify({ reapplied: [reapplied.min, reapplied.max, reapplied.step], served: [spec.min, spec.max, spec.step] }));
    await shot("02-after-reapply");
  }

  // ---- (d1) the browser's own door ----------------------------------------------------------------
  {
    // The served static tag: the browser's first door, before any JS applies.
    const html = await page.evaluate(() => fetch("/", { cache: "no-store" }).then((r) => r.text()));
    const at = html.indexOf('<input name="handicap"');
    const tag = at < 0 ? "" : html.slice(at, html.indexOf(">", at));
    mark("d1", "the served static tag carries the range",
      /min="0"/.test(tag) && /max="999"/.test(tag) && /step="1"/.test(tag),
      tag.slice(0, 200));

    const validity = await page.evaluate(() => {
      const input = document.querySelector('input[name="handicap"]');
      const out = {};
      for (const value of ["1000", "-1"]) {
        input.value = value;
        out[value] = input.checkValidity();
      }
      return out;
    });
    mark("d1", "an out-of-range value fails the field's own validation",
      validity["1000"] === false && validity["-1"] === false,
      JSON.stringify(validity));

    await page.evaluate(() => {
      const input = document.querySelector('input[name="handicap"]');
      input.value = "1000";
    });
    await page.click('#launch button[type="submit"]');
    await sleep(1500);
    const roomAfter = await room();
    mark("d1", "submitting an out-of-range spinner opens no room (the browser's door holds; the request never leaves)",
      roomAfter === null || roomAfter === undefined,
      roomAfter ? "a room opened" : "still in the lobby");
    await shot("03-d1-blocked");
  }

  // ---- (d2) the door's own sentence, reached by a crafted socket send ------------------------------
  {
    // PM ruling #20234: pin the refusal text for 1000 AND -1, and note that there is no clamp -
    // the door refuses, it never silently corrects (lobby.mjs:1325-1346; pb894:271-292 grades the
    // same sentence at the node level for max+1, -1 and 1.5).
    const refusal = new RegExp("whole number from " + spec.min + " to " + spec.max + " billion");
    await page.evaluate(() => window.__chq.send({ op: "bot", era: "1942", side: "blue", handicap: 1000 }));
    const line1000 = await waitToast(refusal);
    mark("d2", "a crafted send of 1000 is refused by the door's own sentence (refusal, never a clamp - lobby.mjs:1325-1346)",
      Boolean(line1000), line1000 ? String(line1000).slice(0, 200) : "no sentence landed");
    await page.evaluate(() => window.__chq.send({ op: "bot", era: "1942", side: "blue", handicap: -1 }));
    const lineNeg = await waitToast(refusal);
    mark("d2", "a crafted send of -1 is refused by the door's own sentence (refusal, never a clamp)",
      Boolean(lineNeg), lineNeg ? String(lineNeg).slice(0, 200) : "no sentence landed");
    const roomAfter = await room();
    mark("d2", "neither refused crafted send opened a room",
      roomAfter === null || roomAfter === undefined,
      roomAfter ? "a room opened" : "still in the lobby");
    await shot("04-d2-refused");
  }

  mark("setup", "no page error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
  await context.close();

  console.log("pb1056 page leg: " + evidence.filter((row) => row.ok).length + " passed / " + failed + " failed");
  const verdict = {
    name: "pb1056-launch-form-handicap", base: BASE, mode: GIVEN ? "url" : "self-hosted",
    label: LABEL, failed, checks: evidence,
  };
  const fs = await import("node:fs");
  fs.writeFileSync(path.join(OUT, "pb1056-verdict" + (GIVEN ? "-url" : "") + ".json"), JSON.stringify(verdict, null, 2));
  if (!failed) console.log("ONE_OK pb1056-launch-form-handicap-live.mjs");
} finally {
  if (browser) await browser.close();
  if (server) {
    server.kill("SIGTERM");
    await sleep(300);
    try { server.kill("SIGKILL"); } catch { /* gone */ }
  }
  process.exitCode = failed ? 1 : 0;
}