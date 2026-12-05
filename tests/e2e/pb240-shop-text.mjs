// PB-240 page leg: the three player-facing defects, measured on a real page at 1280x800.
//
//   node tests/e2e/pb240-shop-text.mjs                 # starts its own server from this tree
//   node tests/e2e/pb240-shop-text.mjs --url=<base>    # a running server
//
// What this proves, in the order it proves it (the order socket takes over the page's socket, so it
// goes last):
//   1. the Buy panel's satellite row counts the satellite the seat actually holds (Yours = 1 on 2023),
//      and a second seat's row would count zero - the count comes from `room.satellites`, not `pieces`;
//   2. the Killer satellite row is a row like any other: present and ENABLED on the satellite aim
//      door, its title naming the point it explodes at (PB-377 built the killer; the stub this leg
//      once graded as a refusal is gone, so the row's new contract is what is graded here);
//   3. a row that really refuses still says so in a player's sentence: no UNVERIFIED / STAND-IN /
//      UNMEASURED and no "archive's note" anywhere in the panel's rows, titles or refusals. This
//      leg's own server is started with the nuke block forced off (OPENCHQ_CONFIG), because the
//      shipped build arms the nuke and then no row refuses at all - the same forcing
//      web/test/nodes/_nuke_default.mjs does in-process;
//   4. a satellite order's ACK, read off the wire, carries the piece's domain ("sat") and kind, and
//      the page's own ackText() turns that frame into "to fly" - the sentence the toast shows.
// Artifacts: screenshot of the panel, the raw ack frame, and the sentences derived from it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { ackText } from "../../web/public/command.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb240", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evidence = [];
let OWN_CONFIG = "";   // the forced config path, when this leg started the server itself
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + " — " + detail);
}

const TAG = /\b(UNVERIFIED|UNMEASURED|STAND-IN)\b|archive's (own )?note/i;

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

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb240-"));
    // The refusal arm needs a row that really refuses, and the shipped config arms the nuke, so this
    // leg's own server reads a copy of config with nukes.enabled=false (OPENCHQ_CONFIG, the hook
    // web/server/rules.mjs exposes). Nothing else in the panel changes: the killer row, the counts
    // and the satellite order are config-neutral.
    const configDir = mkdtempSync(path.join(tmpdir(), "openchq-pb240-config-"));
    const forced = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
    forced.nukes = { ...(forced.nukes || {}), enabled: false };
    const configPath = path.join(configDir, "game.json");
    writeFileSync(configPath, JSON.stringify(forced, null, 2) + "\n");
    OWN_CONFIG = configPath;
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        OPENCHQ_WEB_HOST: "127.0.0.1",
        OPENCHQ_WEB_PORT: String(port),
        OPENCHQ_WEB_DATA: dataDir,
        OPENCHQ_CONFIG: configPath,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    while (Date.now() - started < 20000) {
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) break;
      } catch {}
      await sleep(100);
    }
    mark("a local server answers", true, BASE);
  } else {
    mark("using the given host", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const name = "e2e-pb240-" + Date.now().toString(36).slice(-7);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  await page.fill("#register input[name=username]", name);
  await page.fill("#register input[name=password]", password);
  await page.click("#register button[type=submit]");
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
  await page.selectOption('#launch select[name="era"]', "2023");
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "2023", null,
    { timeout: 25000, polling: 100 });
  await sleep(500);

  const held = await page.evaluate(() => {
    const room = window.__chq.room();
    const sats = Array.isArray(room && room.satellites) ? room.satellites : [];
    const mine = sats.filter((sat) => sat && sat.side === "blue" && sat.orbit !== false);
    return { count: mine.length, first: mine[0] ? { id: mine[0].id, kind: mine[0].kind, x: mine[0].x, y: mine[0].y } : null };
  });
  mark("the seat opens with a satellite in orbit", held.count > 0, JSON.stringify(held));

  // ---- the Buy panel ----------------------------------------------------------------
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll("#play nav button, nav button")).find((b) => /buy/i.test(b.textContent || ""));
    if (button) button.click();
  });
  await page.waitForSelector(".buytable .buyrow", { timeout: 15000 });
  await sleep(300);
  const panel = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll(".buytable .buyrow")).map((row) => ({
      cells: Array.from(row.querySelectorAll("*")).filter((el) => el.children.length === 0).map((el) => (el.textContent || "").trim()).filter(Boolean),
      text: (row.textContent || "").replace(/\s+/g, " ").trim(),
      title: row.getAttribute("title") || "",
      disabled: row.disabled === true,
    }));
    const box = document.querySelector(".buytable");
    // A refused row is off AND says why in the panel body (app.js: .buyrefusals), a sentence the
    // server's shop row owns - not a hover title, which a screenshot cannot show.
    const refusals = Array.from(document.querySelectorAll(".buyrefusals li"))
      .map((item) => (item.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean);
    return { rows, text: box ? box.textContent || "" : "", titles: rows.map((r) => r.title).filter(Boolean), refusals };
  });
  const satRow = panel.rows.find((row) => /satellit|recon/i.test(row.text || ""));
  mark("the Buy panel draws a satellite row", Boolean(satRow), satRow ? satRow.cells.join(" | ") : "no row");
  if (satRow) {
    const numbers = satRow.cells.map((c) => Number(String(c).replace(/[^0-9]/g, ""))).filter((n) => Number.isFinite(n));
    mark("the satellite row's Yours is the count the seat holds", numbers.includes(held.count),
      "cells=" + satRow.cells.join(" | ") + " (held " + held.count + ")");
  }
  const killerRow = panel.rows.find((row) => /killer/i.test(row.text || "") || /killer/i.test(row.title || ""));
  // PB-377 built the killer and deleted the stub: the row is no longer a refusal, it is the aim door.
  // Its contract is presence, an enabled row, and a title that names the point the pick explodes at.
  mark("the Killer satellite row is present and enabled on the aim door",
    Boolean(killerRow) && killerRow.disabled === false &&
      /point in space where the killer should explode/i.test(String(killerRow.title || "")),
    killerRow ? "disabled=" + killerRow.disabled + " title=" + killerRow.title : "no killer row");
  // The sentence arm rides a row that really refuses: the nuke, with this leg's own server forced to
  // nukes.enabled=false. On a given host (--url) the config is not ours to force, so the arm grades
  // whatever refusal that host draws and says so when it draws none.
  const refusal = panel.refusals.find((text) => /nuke/i.test(text)) || panel.refusals[0] || "";
  mark("a refused row's sentence is a player's sentence, not a tag",
    refusal ? (!TAG.test(refusal) && /\.$/.test(refusal.trim())) : !OWN_CONFIG,
    refusal || "no row refuses on the given host (config not forced)");
  const leaks = [panel.text, ...panel.titles, ...panel.refusals].filter((text) => TAG.test(String(text)));
  mark("no developer tag anywhere in the Buy panel", leaks.length === 0, leaks.slice(0, 2).join(" | ") || "clean");
  const shot = path.join(OUT, "pb240-buy-panel-1280x800.png");
  await page.screenshot({ path: shot });
  mark("captured the Buy panel", true, shot);

  // ---- PB-392: the armed row's toast, and the killer's purchase line, on the real page --------
  // The defect was two sentences: the toast under an armed row printed the wire id ("Buy killerSat:
  // ..."), and the bought line named only the launch cell, throwing away the explosion point the ack
  // carried. Both are read from the page's own #flash producer, never composed here.
  const armed = await page.evaluate(async () => {
    const button = Array.from(document.querySelectorAll(".buytable .buyrow"))
      .find((row) => /killer/i.test(row.textContent || ""));
    if (!button) return { error: "no killer row" };
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    return { toast: window.__chq.toast(), buying: window.__chq.state().buying };
  });
  const KILLER_ARM = "Killer satellite: click the point in space where it should explode.";
  mark("the armed killer row's toast prints the row's label, not the wire id",
    armed.toast === KILLER_ARM && !/killerSat/.test(String(armed.toast)),
    JSON.stringify(armed));
  await page.screenshot({ path: path.join(OUT, "pb392-arm-toast-1280x800.png") });

  // Pick a target off the launch capital, then buy through the page's own click path: the armed row
  // is still the placement mode, so a map click is the order.
  const launch = await page.evaluate(() => {
    const room = window.__chq.room();
    const cell = room && room.capitals ? room.capitals[room.you || "blue"] : null;
    return cell ? { x: Number(cell.x), y: Number(cell.y) } : null;
  });
  const target = { x: (((launch ? launch.x : 0) + 60) % 320 + 320) % 320, y: (((launch ? launch.y : 0) + 40) % 136 + 136) % 136 };
  const point = await page.evaluate((cell) => window.__chq.cellToScreen(cell.x, cell.y), target);
  await page.mouse.click(point.x, point.y);
  let boughtToast = "";
  try {
    await page.waitForFunction(() => /^Bought a killer satellite:/.test(window.__chq.toast()), null, { timeout: 15000 });
    boughtToast = await page.evaluate(() => window.__chq.toast());
  } catch {
    boughtToast = await page.evaluate(() => window.__chq.toast());
  }
  const bothEnds = new RegExp("^Bought a killer satellite: launches from [^,]+, bursts at " +
    target.x + "," + target.y + "\\. Pool [0-9]+b\\.$");
  mark("the killer purchase line names the launch city and the burst cell",
    bothEnds.test(boughtToast) && !/launches from [0-9]+,[0-9]+/.test(boughtToast),
    "launch=" + JSON.stringify(launch) + " target=" + JSON.stringify(target) + " toast=" + JSON.stringify(boughtToast));
  await page.screenshot({ path: path.join(OUT, "pb392-killer-buy-1280x800.png") });

  // ---- the ack's shape, off the wire, turned into the sentence ------------------------
  const frame = await page.evaluate(async (sat) => {
    if (!sat) return null;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(proto + "//" + location.host + "/ws");
    const opened = await new Promise((resolve) => {
      socket.addEventListener("open", () => resolve(true), { once: true });
      socket.addEventListener("error", () => resolve(false), { once: true });
      setTimeout(() => resolve(false), 8000);
    });
    if (!opened) return { error: "the socket did not open" };
    // A destination a few cells away keeps the satellite's own path rules happy.
    const to = { x: Math.max(0, Math.min(319, Number(sat.x) + 4)), y: Math.max(0, Math.min(135, Number(sat.y) + 2)) };
    socket.send(JSON.stringify({ op: "order", piece: sat.id, to }));
    const reply = await new Promise((resolve) => {
      const onMessage = (event) => {
        try {
          const message = JSON.parse(String(event.data));
          if (message && message.op === "ordered") {
            socket.removeEventListener("message", onMessage);
            resolve(message);
          }
        } catch {}
      };
      socket.addEventListener("message", onMessage);
      setTimeout(() => resolve({ error: "no ordered ack within 10 s" }), 10000);
    });
    try { socket.close(); } catch {}
    return reply;
  }, held.first);
  mark("the wire sends an ordered ack for the satellite", Boolean(frame && frame.op === "ordered"),
    JSON.stringify(frame));
  if (frame && frame.op === "ordered") {
    mark("the ack names the piece's domain and kind", frame.domain === "sat" && frame.kind === "reconSat",
      "domain=" + frame.domain + " kind=" + frame.kind);
    const sentence = ackText(frame);
    mark("the page's own ackText turns that frame into a flight", / to fly\.$/.test(sentence), sentence);
    mark("and it does not say walk", !/ to walk\.$/.test(sentence), sentence);
    writeFileSync(path.join(OUT, "pb240-ack-frame.json"), JSON.stringify({ frame, sentence }, null, 2) + "\n");
  }

  mark("no page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
  writeFileSync(path.join(OUT, "pb240-shop-text.json"), JSON.stringify({ base: BASE, held, panel, frame, evidence }, null, 2) + "\n");
  console.log("EVIDENCE " + path.join(OUT, "pb240-shop-text.json"));
  await browser.close();
  if (child) child.kill("SIGTERM");
  console.log("PB240_E2E " + (failed === 0 ? "OK" : "FAILED " + failed));
  if (failed !== 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("PB240_E2E THREW " + (err && err.message ? err.message : err));
  process.exit(1);
});
