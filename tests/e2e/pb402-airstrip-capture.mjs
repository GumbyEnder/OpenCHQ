// PB-402 live leg: a captured air strip destroys the aircraft based on it, from a player's seat.
//
// The node pin (web/test/nodes/t021_layers.mjs, arm A) proves the rule on a hand-built board and
// the mutant battery (web/test/mutants/pb402_airstrip_capture_mutants.py) proves the pin has teeth.
// Only a real match can prove the rule reaches the wire, the log line and the seat that lost the
// plane, so this leg plays it:
//
//   1. two throwaway accounts open a HUMAN 1942 match, blue and red each holding a seat;
//   2. red buys TWO aircraft on the centre cell of two of its own ready cities - Bonn (the strip
//      blue is about to take) and Tokyo (the control: a red plane that must survive);
//   3. blue orders the infantry nearest Bonn onto Bonn and runs the round clock until the capture
//      lands (1942 opens at war, so no Begin Hostilities step);
//   4. red's own room must then report: the Bonn plane gone, the Tokyo plane still on the board,
//      Bonn held by blue, and red's own round log reading "lost an aircraft at Bonn; the air strip
//      was captured";
//   5. the page must throw nothing while that happens.
//
// A leg that took a city with no plane on it would prove nothing, so arm 2 asserts the plane is
// standing on Bonn's own cell before blue moves, and the run is failed if it is not.
//
//   node tests/e2e/pb402-airstrip-capture.mjs                 # starts its own server from this tree
//   node tests/e2e/pb402-airstrip-capture.mjs --url=<base>    # a running server (the live host)
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
let BASE = "";
const OUT = evidenceDir("pb402-capture", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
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

const roomOf = (page) => page.evaluate(() => window.__chq.room());
const toast = (page) => page.evaluate(() => window.__chq.toast());

// PB-402 (PM 11227): grade what a seat's PLAYER received, not what the server holds. This tap
// wraps the page's own WebSocket before the app boots and records every JSON frame that socket
// delivers; the Log panel read below is the same evidence as pixels. `room().log` is the server's
// seat snapshot and is deliberately NOT used for the delivery arms.
const tapFrames = () => {
  window.__frames = [];
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        const frame = { t: Date.now(), op: message && message.op };
        if (message && message.round !== undefined) frame.round = message.round;
        if (message && Array.isArray(message.lines)) {
          frame.lines = message.lines.map((line) => ({
            round: line && line.round,
            key: line && line.key,
            text: String((line && line.text) || ""),
          }));
        }
        window.__frames.push(frame);
        if (window.__frames.length > 5000) window.__frames.splice(0, 1000);
      });
    }
  };
  window.WebSocket.CONNECTING = Native.CONNECTING;
  window.WebSocket.OPEN = Native.OPEN;
  window.WebSocket.CLOSING = Native.CLOSING;
  window.WebSocket.CLOSED = Native.CLOSED;
};

const logFrames = (page) => page.evaluate(() => (window.__frames || []).filter((frame) => frame.op === "log"));
const receivedLines = async (page) => (await logFrames(page))
  .flatMap((frame) => (frame.lines || []).map((line) => ({ ...line, frameRound: frame.round })));

async function panelText(page) {
  await openDialog(page, "log");
  const text = await page.evaluate(() => {
    const list = document.getElementById("roundLog");
    return list ? list.innerText : "";
  });
  await closeDialog(page);
  return text;
}

async function clickCell(page, cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (!point || point.x < 0 || point.y < 0 || point.x > size.width || point.y > size.height) {
    await page.click("#camFit").catch(() => {});
    await sleep(200);
    return clickCell(page, cell);
  }
  await page.mouse.click(point.x, point.y);
  await sleep(150);
  return point;
}

async function waitFor(fn, label, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await sleep(120);
  }
  console.log("TIMEOUT " + label);
  return false;
}

async function openDialog(page, id) {
  const open = await page.evaluate(() => !document.querySelector("#dialog").classList.contains("hidden"));
  if (open) {
    await page.keyboard.press("Escape").catch(() => {});
    await page.evaluate(() => {
      const close = document.querySelector("#dialog .close, #dialogClose, #dialog button.ghost");
      if (close) close.click();
    });
    await sleep(200);
  }
  await page.click('#nav button[data-dialog="' + id + '"]');
  await page.waitForSelector("#dialog:not(.hidden)", { timeout: 10000 });
}

async function closeDialog(page) {
  await page.evaluate(() => {
    const close = document.querySelector("#dialog .close, #dialogClose");
    if (close) close.click();
  });
  await page.keyboard.press("Escape").catch(() => {});
  await sleep(150);
}

async function register(page, name) {
  await page.goto(BASE + "/");
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  // PB-425: the one registration path (PB-424). On a loopback base this is the page's own form; on a
  // live base it presents OPENCHQ_TEST_TOKEN or throws before the page is touched, so this leg can
  // never put a ranked account on a real board.
  await registerLegAccount(page, {
    username: name,
    password: "pb402-Passw0rd-" + Math.floor(Math.random() * 1e6),
    base: BASE,
  });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
}

// Buy one aircraft on a named site's OWN cell (the strip), the way a player does: Buy, the aircraft
// row, then the cell the city paints. The centre cell is in the mask, and a plane standing on the
// strip's own cell is "based on it" for capture and transfer alike.
async function buyPlaneOn(page, site, label) {
  const before = await roomOf(page);
  await openDialog(page, "buy");
  await page.click('button.buyrow[data-kind="aircraft"]');
  const armed = await waitFor(async () => (await page.evaluate(() => window.__chq.state())).placement === true,
    label + ": the aircraft placement mask", 10000);
  if (!armed) {
    await closeDialog(page);
    throw new Error(label + ": the aircraft placement mask never armed");
  }
  const cells = await page.evaluate(() => window.__chq.legalCells(4000));
  const legal = cells.some((cell) => Number(cell.x) === Number(site.x) && Number(cell.y) === Number(site.y));
  mark(label + ": the strip's own cell is a legal berth on the mask", legal,
    JSON.stringify({ site: site.name, x: site.x, y: site.y, cells: cells.length }));
  if (!legal) {
    await closeDialog(page);
    throw new Error(label + ": " + site.name + "'s own cell was not on the mask");
  }
  await clickCell(page, { x: site.x, y: site.y });
  const got = await waitFor(async () => {
    const room = await roomOf(page);
    return (room.pieces || []).some((p) => p.side === "red" && p.kind === "aircraft" &&
      Number(p.x) === Number(site.x) && Number(p.y) === Number(site.y));
  }, label + ": the aircraft on the strip", 20000);
  const room = await roomOf(page);
  const plane = (room.pieces || []).find((p) => p.side === "red" && p.kind === "aircraft" &&
    Number(p.x) === Number(site.x) && Number(p.y) === Number(site.y));
  mark(label + ": the aircraft stands on " + site.name + "'s own cell", Boolean(got && plane),
    JSON.stringify({ plane: plane && plane.id, cell: plane && [plane.x, plane.y], site: [site.x, site.y] }));
  mark(label + ": the aircraft was charged at the roster price (20b)",
    Number(before.seat.cash) - Number(room.seat.cash) === 20000,
    before.seat.cash + " -> " + room.seat.cash);
  await closeDialog(page);
  return plane || null;
}

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  if (!GIVEN) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb402-"));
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
        const res = await fetch(BASE + "/");
        if (res.ok) { up = true; break; }
      } catch {}
      await sleep(100);
    }
    mark("a local server answers on its own port", up, BASE);
  } else {
    BASE = GIVEN;
    mark("using the given host", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const blueCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const redCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  // The tap must exist before the app's first socket, so it is installed on the context.
  await blueCtx.addInitScript(tapFrames);
  await redCtx.addInitScript(tapFrames);
  const blue = await blueCtx.newPage();
  const red = await redCtx.newPage();
  const pageErrors = [];
  for (const page of [blue, red]) {
    page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  }
  const stamp = Date.now().toString(36);
  const blueName = "pb402b" + stamp;
  const redName = "pb402r" + stamp;
  const evidence = { base: BASE, blue: blueName, red: redName };

  try {
    // ---- two seats in one human match ----------------------------------------------------
    await register(red, redName);
    await sleep(500);
    await register(blue, blueName);
    await sleep(1200);
    await blue.selectOption('#launch select[name="era"]', "1942");
    await blue.selectOption('#launch select[name="side"]', "blue");
    // PB-467: the people list is a PRESENCE snapshot, not a synchronous fact. It arrives on the
    // socket's `welcome` (or a later `presence`), so a one-shot read of #people right after the
    // reload is a race that lost 3/3 against live 6afab35 (2026-12-01, all three runs red with
    // "no invite button for <red>"). Poll the row instead of assuming it, and print what the list
    // actually held when it never appears — a red that names the DOM beats a red that names the leg.
    const invited = await waitFor(async () => blue.evaluate((who) => {
      const rowsList = [...document.querySelectorAll("#people li.person")];
      const row = rowsList.find((li) => (li.querySelector("span") || {}).textContent === who);
      const button = row && row.querySelector("button");
      if (!button) return false;
      button.click();
      return true;
    }, redName), "the Invite row for " + redName, 30000);
    if (!invited) {
      const seen = await blue.evaluate(() => ({
        html: document.querySelector("#people") ? document.querySelector("#people").innerHTML : "(no #people)",
        me: (window.__chq && window.__chq.state) ? "state()" : "no __chq",
      }));
      console.log("PEOPLE " + JSON.stringify(seen));
    }
    mark("blue found red in the people list and pressed Invite", invited, redName);
    if (!invited) throw new Error("no invite button for " + redName);
    await red.waitForSelector("#invites .invite button", { timeout: 20000 });
    await red.evaluate(() => {
      const button = [...document.querySelectorAll("#invites .invite button")].find((b) => /accept/i.test(b.textContent));
      (button || document.querySelector("#invites .invite button")).click();
    });
    const inRoom = async (page, side) => {
      await page.waitForFunction(() => Boolean(window.__chq.room() && window.__chq.room().seat), null,
        { timeout: 25000, polling: 100 });
      const room = await roomOf(page);
      return Boolean(room && room.you === side);
    };
    const blueIn = await inRoom(blue, "blue");
    const redIn = await inRoom(red, "red");
    mark("the invited match opened with blue and red each holding a seat", blueIn && redIn,
      JSON.stringify({ blue: blueIn, red: redIn }));
    if (!blueIn || !redIn) throw new Error("the human match did not open");
    const room0 = await roomOf(blue);
    mark("the match is 1942 and at war from the first round",
      room0.era === "1942" && !(room0.peace && room0.peace.active),
      JSON.stringify({ era: room0.era, peace: room0.peace || null, round: room0.round }));
    if (room0.clock === "running") { await blue.click("#clockBtn").catch(() => {}); await sleep(400); }

    // ---- the two strips ----------------------------------------------------------------
    const sites = room0.sites || [];
    const bonn = sites.find((s) => s.name === "Bonn");
    const tokyo = sites.find((s) => s.name === "Tokyo");
    mark("red holds Bonn and Tokyo at the opening", Boolean(bonn && tokyo) &&
      bonn.owner === "red" && tokyo.owner === "red",
      JSON.stringify({ bonn: bonn && { x: bonn.x, y: bonn.y, owner: bonn.owner, kind: bonn.kind },
        tokyo: tokyo && { x: tokyo.x, y: tokyo.y, owner: tokyo.owner, kind: tokyo.kind } }));
    if (!bonn || !tokyo) throw new Error("Bonn/Tokyo were not on the board");

    const redSeesBonn = (await roomOf(red)).sites.find((s) => s.id === bonn.id);
    mark("red's own room agrees Bonn is a red city", Boolean(redSeesBonn) && redSeesBonn.owner === "red",
      JSON.stringify(redSeesBonn && { owner: redSeesBonn.owner, kind: redSeesBonn.kind }));

    const victim = await buyPlaneOn(red, bonn, "the doomed plane on Bonn");
    const control = await buyPlaneOn(red, tokyo, "the control plane on Tokyo");
    if (!victim) throw new Error("no aircraft stood on Bonn; the capture below would prove nothing");
    evidence.victim = victim;
    evidence.control = control;

    // ---- blue marches an infantry onto Bonn -------------------------------------------
    const blueRoom = await roomOf(blue);
    const infantry = (blueRoom.pieces || [])
      .filter((p) => p.side === "blue" && ["infantry", "tank"].includes(p.kind))
      .map((p) => ({ p, gap: Math.max(Math.abs(Number(p.x) - Number(bonn.x)), Math.abs(Number(p.y) - Number(bonn.y))) }))
      .sort((a, b) => a.gap - b.gap)[0];
    mark("blue has a land unit to march at Bonn", Boolean(infantry), JSON.stringify(infantry && {
      id: infantry.p.id, x: infantry.p.x, y: infantry.p.y, gap: infantry.gap }));
    if (!infantry) throw new Error("blue had no land unit");
    const marcher = infantry.p;

    await clickCell(blue, { x: Number(marcher.x), y: Number(marcher.y) });
    const selected = await blue.evaluate(() => window.__chq.state());
    mark("clicking the unit selects it", selected.selected === marcher.id, String(selected.selected));
    await clickCell(blue, { x: bonn.x, y: bonn.y });
    const ordered = await waitFor(async () => {
      const room = await roomOf(blue);
      const piece = (room.pieces || []).find((p) => p.id === marcher.id);
      return Boolean(piece && Array.isArray(piece.path) && piece.path.length > 0);
    }, "the order onto Bonn", 12000);
    const orderedPiece = (await roomOf(blue)).pieces.find((p) => p.id === marcher.id);
    mark("the server accepted the order onto Bonn's own cell", ordered,
      JSON.stringify({ path: orderedPiece && orderedPiece.path && orderedPiece.path.length,
        toast: await toast(blue) }));
    evidence.order = { id: marcher.id, from: [marcher.x, marcher.y], to: [bonn.x, bonn.y],
      steps: orderedPiece && orderedPiece.path && orderedPiece.path.length };

    // ---- run the clock until the capture lands ----------------------------------------
    if ((await roomOf(blue)).clock !== "running") await blue.click("#clockBtn").catch(() => {});
    let captureRound = null;
    const captured = await waitFor(async () => {
      const room = await roomOf(blue);
      const site = (room.sites || []).find((s) => s.id === bonn.id);
      if (site && site.owner === "blue") { captureRound = Number(room.round); return true; }
      return false;
    }, "blue's capture of Bonn", 120000);
    await sleep(900);
    const blueEnd = await roomOf(blue);
    const redEnd = await roomOf(red);
    if (blueEnd.clock === "running") await blue.click("#clockBtn").catch(() => {});
    const bonnBlue = (blueEnd.sites || []).find((s) => s.id === bonn.id);
    const bonnRed = (redEnd.sites || []).find((s) => s.id === bonn.id);
    mark("Bonn fell to blue, in both seats' own rooms", Boolean(captured) &&
      bonnBlue && bonnBlue.owner === "blue" && bonnRed && bonnRed.owner === "blue",
      JSON.stringify({ blueSees: bonnBlue && bonnBlue.owner, redSees: bonnRed && bonnRed.owner,
        round: blueEnd.round }));
    evidence.round = blueEnd.round;

    const redPlanes = (redEnd.pieces || []).filter((p) => p.side === "red" && p.kind === "aircraft");
    const stillThere = redPlanes.some((p) => p.id === victim.id);
    const controlThere = control ? redPlanes.some((p) => p.id === control.id &&
      Number(p.x) === Number(tokyo.x) && Number(p.y) === Number(tokyo.y)) : false;
    mark("red's own room no longer carries the aircraft based on Bonn", !stillThere,
      JSON.stringify({ victim: victim.id, redPlanes: redPlanes.map((p) => p.id + "@" + p.x + "," + p.y) }));
    mark("the control aircraft on Tokyo is still on the board", controlThere,
      JSON.stringify({ control: control && control.id, redPlanes: redPlanes.map((p) => p.id + "@" + p.x + "," + p.y) }));

    // ---- what each seat's PLAYER received (PB-402, PM 11227) ---------------------------
    // The wire tap on the page's own socket and the rendered Log panel, never `room().log`
    // (the server's per-seat snapshot). If the line is not here, it never reached the player.
    await sleep(800);
    const redWire = await receivedLines(red);
    const lost = redWire.filter((line) => /lost an aircraft at Bonn/i.test(line.text));
    const loss = lost[lost.length - 1] || null;
    const redPanel = await panelText(red);
    const redPanelHasLoss = /lost an aircraft at Bonn; the air strip was captured/i.test(redPanel);
    mark("red's page received the loss at the capture round and paints it in the Log panel",
      Boolean(loss) && /air strip was captured/i.test(loss.text) && redPanelHasLoss &&
        Number(loss.frameRound) === Number(captureRound),
      JSON.stringify({ captureRound, frameRound: loss && loss.frameRound, line: loss && loss.text,
        panel: redPanelHasLoss }));
    const blueWire = await receivedLines(blue);
    const bluePanel = await panelText(blue);
    // PB-459: the capturer's sentence is the original's "We liberated " (exe_strings.txt:629), so the
    // capture row is any line naming Bonn with a capture verb in it - the two port sentences and the
    // recovered one. PB-412's own assertion (below) is the strict one.
    const blueCapture = blueWire.filter((line) => /Bonn/i.test(line.text) && /(We liberated|took|captur)/i.test(line.text));
    mark("blue's page received the capture of Bonn and paints it in the Log panel",
      blueCapture.length > 0 && /Bonn/i.test(bluePanel) && /(We liberated|took|captur)/i.test(bluePanel),
      JSON.stringify(blueCapture.slice(-2).map((line) => line.text)));

    mark("neither page threw while the capture landed", pageErrors.length === 0,
      pageErrors.slice(0, 3).join(" | ") || "none");
    evidence.lost = lost.slice(-3);
    evidence.captureRound = captureRound;
    evidence.redLogFrames = (await logFrames(red)).map((frame) => ({
      round: frame.round,
      lines: (frame.lines || []).map((line) => line.text),
    }));
    evidence.blueLogFrames = (await logFrames(blue)).map((frame) => ({
      round: frame.round,
      lines: (frame.lines || []).map((line) => line.text),
    }));
    evidence.redPlanes = redPlanes.map((p) => ({ id: p.id, x: p.x, y: p.y }));
    evidence.pageErrors = pageErrors;
    evidence.checks = rows;

    await blue.screenshot({ path: path.join(OUT, "pb402-blue-after-capture.png") }).catch(() => {});
    await red.screenshot({ path: path.join(OUT, "pb402-red-after-capture.png") }).catch(() => {});
    writeFileSync(path.join(OUT, "pb402.json"), JSON.stringify(evidence, null, 2) + "\n");
    console.log("\nPB402_E2E " + (failed ? "FAIL" : "OK") + " — " + (rows.length - failed) + "/" + rows.length +
      " checks, " + pageErrors.length + " page error(s)");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("PB402_E2E FAIL — " + String(err && err.stack || err));
  process.exit(1);
});
