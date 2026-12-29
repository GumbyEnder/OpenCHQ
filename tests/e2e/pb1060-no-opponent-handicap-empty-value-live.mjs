// PB-1060 page leg: the NO OPPONENT empty-value pin on the launch form's opponent-money spinner,
// served path (card arms (a), (b), (c)).
//
//   node tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs                # own server
//   node tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs --url=<base>   # a running server
//   node tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs --out=<dir>
//
// PB-312 (manual p.35 l.1126-1137) added the manual's third setup choice, NO OPPONENT. The
// opponent's starting-money spinner is the OPPONENT'S money (manual p.17); with no opponent there
// is nobody to give it to, so the page disables the field and empties it rather than sending a
// number the lobby would refuse (app.js syncOpponentFields :5973-5985). PB-1060 pins the two page
// facts PB-312's leg captured but did not grade - the control's EMPTY VALUE, and the switch-back
// re-apply - plus the launch the page actually sends under NO OPPONENT.
//
// Arms (every mark labelled with its card arm; the battery reds exactly one per mutant):
//   (a)  choosing NO OPPONENT leaves the opponent's starting money control EMPTY (value === "")
//        and DISABLED. tests/e2e/pb312-no-opponent.mjs:186-193 already pins disabled === true and
//        captures the value into the mark's detail, but grades only the disable; the empty value is
//        this card's new pin (the M-a lever: app.js:5980 writes "" and nothing else clears it).
//        Label: "remake characterization; opponent money defaults not confirmed from the exe".
//   (b)  switching BACK from NO OPPONENT to a computer level re-applies the era's served default
//        from /api/setup - 1942 reads 30 (handicap.defaults). This is the page's own re-apply
//        (levelSelect change -> syncOpponentFields -> applyHandicap :5984/:5987-6003); no earlier
//        leg drives the NO-OPPONENT -> level transition. Label as above (the default is a remake
//        value; manual p.17 gives no default).
//   (c)  the NO OPPONENT launch sends whatever the code sends, as coded - the config's own sentinel
//        as the level and NO handicap (app.js:6045-6047 sends nothing from a disabled empty field)
//        - and the server accepts it: a room opens whose far seat is the empty seat. The wire
//        capture is the page's own socket (WebSocket.prototype.send), so the message graded is the
//        one the page put on the wire, not a reconstruction. The server-acceptance frame is graded
//        hermetically in web/test/nodes/pb1060_no_opponent_handicap.mjs and at the wire level by
//        pb312_no_opponent.mjs:151-161; this arm grades the page's side of the same launch.
//        Label: "remake characterization; opponent money defaults not confirmed from the exe".
//
// PB-1064 era rows (same leg, same file): the switch-back re-apply above is graded for 1942 only
// (arm (b)). The lobby serves five eras - index.html:211-217 and main.mjs:375 both list
// 1918/1942/1986/2023/9999 - and applyHandicap reads the served default per era (app.js:5991).
// One row per served era other than 1942 (1918/1986/2023/9999), arm token "e<era>": NO OPPONENT
// leaves the field EMPTY and DISABLED, switching back RE-ENABLES it at that era's served default
// (10/30/50/600/150), and the launch carries the same number. The 9999 row grades the engine's
// current served value for the Concealed era and claims nothing about the original: the config's
// sources row for 9999 labels its default a stand-in read off the setup dialog, never reached the
// war room. Mutants that red these rows: web/test/mutants/pb1064_switchback_era_defaults_mutants.py
// (M-1 an early return in applyHandicap, M-2 the per-era lookup forced to 1942's value, M-3 the
// switch-back call removed; M-4..M-7 the same lookup gated to ONE era each - 1918/1986/2023/9999
// - reding exactly that era's row: the card's 1:1 per-arm doors per PM #20351). The e<era> tokens
// are disjoint from the a/b/c tokens above, so the
// pb1060 battery's declared sets are unchanged; pb1060's M-b door (app.js:5984) also reds the era
// rows - shared door, measured and flagged per #20081, not re-graded here.
//
// Nothing is stubbed: the leg runs the product's own server, the product's own page and the
// product's own wire. The only staging is the sign-in every leg does. The WebSocket capture wraps
// the page's own send and changes no byte of the product.
//
// Mutants that must red this leg: web/test/mutants/pb1060_no_opponent_handicap_mutants.py
//   M-a app.js:5980 writes a value instead of "" under NO OPPONENT -> (a) red; (b)/(c) green (the
//        field stays disabled, so the launch still sends nothing and the re-apply is untouched).
//   M-b app.js:5984 applyHandicap() call removed -> (b) red (the switch-back no longer re-applies);
//        (a)/(c) green (the NO OPPONENT branch and the launch are untouched).
//   M-c rules.mjs isNoOpponent -> false (SERVER side; reds the node leg's C too) -> (c) red (the
//        sentinel is read as a level, refused, no room); (a)/(b) green (page control state).
//
// Opponent money is a remake characterization: manual p.17 says the opponent's money can be
// adjusted and gives no default, so the per-era defaults this leg reads are remake values.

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
const OUT = evidenceDir("pb1060-no-opponent-handicap-empty-value", argOf("out"));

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

const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb1060-e2e-"));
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

  // One fresh context per arm: arm (c) opens a room and leaves the lobby, so the arms do not share
  // a page. Each arm signs in on its own account and reads /api/setup for itself.
  for (const arm of ["a", "b", "c"]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("dialog", (dialog) => { dialog.accept().catch(() => {}); });

    const room = () => page.evaluate(() => window.__chq.room());
    const readSpinner = () => page.evaluate(() => {
      const input = document.querySelector('#launch input[name="handicap"]');
      return { disabled: Boolean(input && input.disabled), value: input ? input.value : null };
    });
    const shot = (name) => page.screenshot({ path: path.join(OUT, name + "-" + arm + "-" + run + ".png") }).catch(() => {});
    async function waitRoom(pred, deadline = 20000) {
      const start = Date.now();
      while (Date.now() - start < deadline) {
        const cur = await room();
        if (cur && pred(cur)) return cur;
        await sleep(100);
      }
      return null;
    }

    await signIn(page, "pb1060_leg_" + arm + "_" + run, "pw-" + run + "-" + arm);

    // The served spec, read by the leg itself - independent of the page's own copy of it.
    const setup = await page.evaluate(() => fetch("/api/setup", { cache: "no-store" }).then((r) => r.json()));
    const defaults = (setup.handicap || {}).defaults || {};

    // The NO OPPONENT option, by the page's own list (the word and the sentinel both come from the
    // config, never typed here).
    const options = await page.evaluate(() => [...document.querySelectorAll('#launch select[name="level"] option')]
      .map((option) => ({ value: option.value, text: String(option.textContent || "").trim() })));
    const noneOption = options.find((option) => /no opponent/i.test(option.text));
    mark("setup", arm + ": the Opponent select offers NO OPPONENT", Boolean(noneOption),
      options.map((option) => option.value + ":" + option.text).join(" | "));
    if (!noneOption) {
      mark("setup", arm + ": no page error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
      await context.close();
      continue;
    }
    const noneValue = String(noneOption.value);
    // A computer level to switch back to (the re-apply is era-driven, so any level will do).
    const levelOption = options.find((option) => option.value !== noneValue && option.value !== "");

    // ---- (a) NO OPPONENT leaves the control EMPTY and DISABLED --------------------------------
    if (arm === "a") {
      await page.selectOption('#launch select[name="level"]', noneValue);
      await sleep(200);
      const spinner = await readSpinner();
      mark("a", "NO OPPONENT leaves the opponent's starting money EMPTY (value === \"\")",
        spinner.value === "", JSON.stringify(spinner) + " | " + LABEL);
      mark("a", "NO OPPONENT DISABLES the opponent's starting money",
        spinner.disabled === true, JSON.stringify(spinner) + " | " + LABEL);
      await shot("01-a-empty");
    }

    // ---- (b) switching back to a level re-applies the era's served default --------------------
    if (arm === "b") {
      const era = "1942";
      const expected = String(defaults[era]);
      await page.selectOption('#launch select[name="era"]', era);
      await sleep(150);
      await page.selectOption('#launch select[name="level"]', noneValue);
      await sleep(150);
      const emptyFirst = await readSpinner();
      await page.selectOption('#launch select[name="level"]', levelOption.value);
      await sleep(200);
      const spinner = await readSpinner();
      mark("b", "switching back from NO OPPONENT to a level re-applies the era default from /api/setup (1942 -> " + expected + ")",
        spinner.value === expected,
        JSON.stringify({ value: spinner.value, expected, servedDefault: defaults[era], emptyFirst }) + " | " + LABEL);
      mark("b", "switching back to a level RE-ENABLES the opponent's starting money",
        spinner.disabled === false, JSON.stringify(spinner) + " | " + LABEL);
      await shot("02-b-reapplied");
    }

    // ---- (c) the launch sends whatever the code sends, as coded, and the server accepts --------
    if (arm === "c") {
      await page.selectOption('#launch select[name="era"]', "1942");
      await page.selectOption('#launch select[name="side"]', "blue");
      await page.selectOption('#launch select[name="level"]', noneValue);
      await sleep(200);
      // Wrap the page's OWN socket send so the message graded is the one the page put on the wire.
      await page.evaluate(() => {
        window.__pb1060Captured = [];
        const orig = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
          try { window.__pb1060Captured.push(JSON.parse(data)); } catch (e) { /* not JSON */ }
          return orig.apply(this, arguments);
        };
      });
      await page.click('#launch button[type=submit]');
      const opened = await waitRoom((r) => Boolean(r && r.id));
      const captured = await page.evaluate(() => window.__pb1060Captured || []);
      const botMsg = captured.find((m) => m && m.op === "bot");
      mark("c", "the NO OPPONENT launch sends NO handicap (whatever the code sends, as coded)",
        Boolean(botMsg) && !("handicap" in botMsg),
        JSON.stringify(botMsg || null) + " | " + LABEL);
      mark("c", "the server ACCEPTS the NO OPPONENT launch (a room opens)",
        Boolean(opened), opened ? "room " + String(opened.id).slice(0, 8) : "no room opened");
      if (opened) {
        mark("c", "the opened game is the no-opponent game (the far seat is the empty seat)",
          opened.red && opened.red.kind === "none", JSON.stringify(opened.red || null) + " | " + LABEL);
      }
      await shot("03-c-launched");
    }

    mark("setup", arm + ": no page error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
    await context.close();
  }

  // ---- PB-1064 era rows: the switch-back re-apply, graded per served era -----------------------
  // One fresh context per era (the rows submit and leave the lobby, so they never share a page).
  // Arm tokens "e<era>" are disjoint from the a/b/c tokens the pb1060 battery grades.
  for (const era of ["1918", "1986", "2023", "9999"]) {
    const arm = "e" + era;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("dialog", (dialog) => { dialog.accept().catch(() => {}); });

    const room = () => page.evaluate(() => window.__chq.room());
    const readSpinner = () => page.evaluate(() => {
      const input = document.querySelector('#launch input[name="handicap"]');
      return { disabled: Boolean(input && input.disabled), value: input ? input.value : null };
    });
    const shot = (name) => page.screenshot({ path: path.join(OUT, name + "-" + arm + "-" + run + ".png") }).catch(() => {});
    async function waitRoom(pred, deadline = 20000) {
      const start = Date.now();
      while (Date.now() - start < deadline) {
        const cur = await room();
        if (cur && pred(cur)) return cur;
        await sleep(100);
      }
      return null;
    }

    await signIn(page, "pb1060_leg_" + arm + "_" + run, "pw-" + run + "-" + arm);

    // The served spec, read by the leg itself - independent of the page's own copy of it.
    const setup = await page.evaluate(() => fetch("/api/setup", { cache: "no-store" }).then((r) => r.json()));
    const defaults = (setup.handicap || {}).defaults || {};
    const expected = String(defaults[era]);
    mark("setup", arm + ": the served default for era " + era + " is a number",
      defaults[era] !== undefined && defaults[era] !== null && Number.isFinite(Number(defaults[era])),
      "served " + JSON.stringify(defaults[era]) + " | " + LABEL);

    const options = await page.evaluate(() => [...document.querySelectorAll('#launch select[name="level"] option')]
      .map((option) => ({ value: option.value, text: String(option.textContent || "").trim() })));
    const noneOption = options.find((option) => /no opponent/i.test(option.text));
    mark("setup", arm + ": the Opponent select offers NO OPPONENT", Boolean(noneOption),
      options.map((option) => option.value + ":" + option.text).join(" | "));
    if (!noneOption) {
      mark("setup", arm + ": no page error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
      await context.close();
      continue;
    }
    const noneValue = String(noneOption.value);
    // A computer level to switch back to (the re-apply is era-driven, so any level will do).
    const levelOption = options.find((option) => option.value !== noneValue && option.value !== "");
    if (!levelOption) {
      mark("setup", arm + ": the Opponent select offers a computer level", false, "none found");
      mark("setup", arm + ": no page error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
      await context.close();
      continue;
    }

    // (i) the row's era first, then NO OPPONENT: the field goes EMPTY and DISABLED.
    await page.selectOption('#launch select[name="era"]', era);
    await sleep(150);
    await page.selectOption('#launch select[name="level"]', noneValue);
    await sleep(200);
    const emptyFirst = await readSpinner();
    mark(arm, "era " + era + ": NO OPPONENT leaves the opponent's starting money EMPTY and DISABLED",
      emptyFirst.value === "" && emptyFirst.disabled === true,
      JSON.stringify(emptyFirst) + " | " + LABEL);
    await shot("04-" + arm + "-empty");

    // (ii) switch back to a level: the field is RE-ENABLED and shows THIS era's served default.
    await page.selectOption('#launch select[name="level"]', levelOption.value);
    await sleep(200);
    const spinner = await readSpinner();
    mark(arm, "era " + era + ": switching back from NO OPPONENT RE-ENABLES the opponent's starting money",
      spinner.disabled === false, JSON.stringify(spinner) + " | " + LABEL);
    const clause = spinner.value === ""
      ? "the field is EMPTY after switch-back (the empty-field clause)"
      : "the field shows " + JSON.stringify(spinner.value) + ", expected " + JSON.stringify(expected);
    mark(arm, "era " + era + ": switching back shows the era's served default (" + era + " -> " + expected + ")",
      spinner.value === expected,
      clause + " | emptyFirst=" + JSON.stringify(emptyFirst) + " | " + LABEL);
    await shot("05-" + arm + "-reapplied");

    // (iii) the launch carries the same number the field shows.
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.evaluate(() => {
      window.__pb1064Captured = [];
      const orig = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        try { window.__pb1064Captured.push(JSON.parse(data)); } catch (e) { /* not JSON */ }
        return orig.apply(this, arguments);
      };
    });
    await page.click('#launch button[type=submit]');
    const opened = await waitRoom((r) => Boolean(r && r.id));
    const captured = await page.evaluate(() => window.__pb1064Captured || []);
    const botMsg = captured.find((m) => m && m.op === "bot");
    mark(arm, "era " + era + ": the launch carries the field's number as its handicap",
      Boolean(botMsg) && botMsg.handicap === Number(expected),
      JSON.stringify({ botMsg: botMsg || null, expected: Number(expected),
        room: opened ? String(opened.id).slice(0, 8) : null }) + " | " + LABEL);
    await shot("06-" + arm + "-launched");

    mark("setup", arm + ": no page error", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
    await context.close();
  }

  await browser.close();
  browser = null;

  console.log("pb1060 page leg: " + evidence.filter((row) => row.ok).length + " passed / " + failed + " failed");
  const verdict = {
    name: "pb1060-no-opponent-handicap-empty-value", base: BASE, mode: GIVEN ? "url" : "self-hosted",
    label: LABEL, failed, checks: evidence,
  };
  const fs = await import("node:fs");
  fs.writeFileSync(path.join(OUT, "pb1060-verdict" + (GIVEN ? "-url" : "") + ".json"), JSON.stringify(verdict, null, 2));
  if (!failed) console.log("ONE_OK pb1060-no-opponent-handicap-empty-value-live.mjs");
} finally {
  if (browser) await browser.close();
  if (server) {
    server.kill("SIGTERM");
    await sleep(300);
    try { server.kill("SIGKILL"); } catch { /* gone */ }
  }
  process.exitCode = failed ? 1 : 0;
}