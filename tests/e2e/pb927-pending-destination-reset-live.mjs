// PB-927 live leg: the peacetime destination door must not reach the wire across a match.
//
// PB-923's fourth disclosed slot, verified by this card - and the verdict is GUARD, not fix. The
// room handler's match-transition branch leaves `pendingDestination` armed (unlike its three PB-923
// siblings, which the new match's first click spends regardless of any selection), and that is
// safe: the destination door's only consumption path - the PB-843 branch - is gated on `selected`,
// and a transition nulls `selected` before the new match's first click. The server answers every
// quit / leave / new-game with `{op:"room", room:null}` on the same socket BEFORE the new room view
// (lobby.mjs endRoom / leave / newGameOp->endRoom->startBot), and that null frame runs the PB-170
// refresh - `selected = refreshSelection(room && piecesOnScreen(), selected)` - which finds no piece
// under a null room and returns null. A second layer backs it up: any piece-selection click clears
// the slot (`selected = intent.piece;` then `pendingDestination = null;`). This leg walks the
// Quit -> New path from the real UI and grades the invariant on the BASE build (the served build is
// safe; the card ships zero product bytes):
//
//   (a) a 1986 match arms the destination door from the real UI - the piece's own cell clicked
//       twice (the pb321 arming mechanics); the arm gate: a page that never armed proves nothing;
//   (b) the quit's own confirm is the page's quit sentence and the room:null answer takes the room;
//   (c) the new match's transition nulls the consumption gate: `selected` is null, so the PB-843
//       branch cannot open on the inherited door (the slot's own value is recorded as evidence -
//       stale on the base build, null once the branch takes it - and is NOT asserted, because the
//       gate being null is what makes either state inert);
//   (d) the new match's first board click - selecting the armed piece - clears the inherited slot
//       (the selection path's disarm), and the NEXT click, on another piece's badge, sends no
//       op:"destination": the inherited door never reaches the wire;
//   (e) the whole run threw nothing.
//
// The leg walks Quit -> New live. New, resign-then-new and a room-switch all ride the same
// transition + room:null-first path; the node pin
// (web/test/nodes/pb927_room_transition_pending_destination_reset.mjs) grades the two client-side
// layers at the source, and this leg grades the wire end to end.
//
//   node tests/e2e/pb927-pending-destination-reset-live.mjs                    # starts its own server
//   node tests/e2e/pb927-pending-destination-reset-live.mjs --url=<base>       # a running server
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

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb927-pending-destination-reset", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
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

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb927-"));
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
    mark("using the given host", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  // The page's own confirm() is part of the quit path; a real player accepts it.
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    dialog.accept().catch(() => {});
  });
  // The wire spy: every socket.send() the page makes, recorded on window (the pb923 leg's
  // instrument - Playwright's own websocket events miss this page's sends).
  await page.addInitScript(() => {
    const orig = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      (window.__sentSpy = window.__sentSpy || []).push(String(data));
      return orig.apply(this, arguments);
    };
  });
  const sentSends = () => page.evaluate(() => (window.__sentSpy || []).slice());

  // The PB-245b state export reads the fourth door; the read is evidence, the wire is the act grade.
  const state = () => page.evaluate(() => {
    const s = window.__chq.state();
    const read = (v) => (v === undefined ? "(not-exported)" : v);
    return { selected: read(s.selected), armedDestination: read(s.armedDestination) };
  });

  // A ground piece of the seat: the destination door is the manual's ground gesture (PB-245b -
  // "Air missions cannot be predetermined"), so the arm must be a notAir piece.
  const groundPiece = (side) => page.evaluate((want) => {
    const pieces = (window.__chq.room() || {}).pieces || [];
    const p = pieces.find((q) => String(q.side) === want && q.kind !== "aircraft" && q.domain !== "air");
    return p ? { id: p.id, x: Number(p.x), y: Number(p.y), kind: p.kind } : null;
  }, side);

  try {
    const name = "e2e-pb927-" + Date.now().toString(36).slice(-7);
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });

    // ---- the 1986 match: the destination door, armed from the real UI --------------------------
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => window.__chq && window.__chq.room() && window.__chq.room().round !== undefined,
      null, { timeout: 25000, polling: 100 });
    await sleep(400);
    const opened = await page.evaluate(() => {
      const room = window.__chq.room();
      return { era: room.era, you: room.you, round: room.round };
    });
    mark("the seat opens the 1986 match", opened.era === "1986" && opened.you === "blue",
      JSON.stringify(opened));

    const mover = await groundPiece("blue");
    if (!mover) throw new Error("no blue ground piece in the 1986 match - the arm gate cannot run");
    // (a1) the piece's own cell, clicked twice: the second select arms the destination (PB-245b,
    // the pb321 mechanics - the page says "Destination mode" and the state export reads the id).
    const own = await page.evaluate(([x, y]) => window.__chq.cellToScreen(x, y), [mover.x, mover.y]);
    await page.mouse.click(own.x, own.y);
    await sleep(250);
    await page.mouse.click(own.x, own.y);
    await sleep(250);
    const armed = await state();
    const hint = await page.evaluate(() => window.__chq.toast());
    mark("(a) the 1986 match arms the destination door from the real UI",
      String(armed.selected) === String(mover.id) && String(armed.armedDestination) === String(mover.id)
        && /destination mode/i.test(hint),
      JSON.stringify({ mover: mover.id, armed, hint: hint.slice(0, 90) }));
    if (String(armed.armedDestination) !== String(mover.id)) {
      throw new Error("the destination door did not arm in the 1986 match: " + JSON.stringify(armed));
    }
    // A second piece to spend the door on: the PB-843 branch takes a click that resolved to
    // ANOTHER unit's badge - the cell a stale door would fire on if the gate ever opened.
    const neighbour = await page.evaluate((notId) => {
      const pieces = (window.__chq.room() || {}).pieces || [];
      const p = pieces.find((q) => String(q.id) !== String(notId) && q.kind !== "aircraft" && q.domain !== "air");
      return p ? { id: p.id, x: Number(p.x), y: Number(p.y) } : null;
    }, mover.id);
    if (!neighbour) throw new Error("no second ground piece to spend the door on");
    await page.screenshot({ path: path.join(OUT, "pb927-1986-armed.png") }).catch(() => {});

    // ---- quit with the door armed ----------------------------------------------------------------
    await page.click("#quitBtn");
    const left = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        if (await page.evaluate(() => window.__chq.room() === null)) return true;
        await sleep(60);
      }
      return false;
    })();
    mark("(b) the quit's confirm was the page's quit sentence and the room is cleared",
      dialogs.some((m) => /quit this game/i.test(m)) && left === true,
      JSON.stringify({ dialogs, left }));
    await sleep(300);
    await page.screenshot({ path: path.join(OUT, "pb927-after-quit.png") }).catch(() => {});

    // ---- the new 1986 match: the consumption gate is nulled, the door stays inert -----------------
    await page.waitForSelector("#play:not(.hidden)", { timeout: 10000 });
    await page.selectOption('#launch select[name="era"]', "1986");
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click("#launch button[type=submit]");
    await page.waitForFunction(() => {
      const room = window.__chq.room();
      return Boolean(room && room.era === "1986" && room.round !== undefined);
    }, null, { timeout: 25000, polling: 100 });
    await sleep(400);
    const fresh = await state();

    // (c) the transition's guarantee: the room:null frame's PB-170 refresh nulled `selected`, so
    // the PB-843 gate cannot open on the inherited door. The slot's own value is evidence (stale on
    // the base build, null once the branch takes it); the gate being null is what matters.
    mark("(c) the new match nulls the consumption gate (selected is null)",
      fresh.selected === null,
      JSON.stringify({ era: "1986", mover: mover.id, selected: fresh.selected,
        armedDestinationEvidence: fresh.armedDestination }));
    if (fresh.selected !== null) {
      throw new Error("the consumption gate is not null in the new match (selected=" +
        JSON.stringify(fresh.selected) + ") - the room:null frame did not take the selection and the " +
        "inertness argument is broken: " + JSON.stringify(fresh));
    }

    // (d) the wire arm: the new match's first board click selects the armed piece (clearing the
    // inherited slot - the selection path's disarm), and the NEXT click, on another piece's badge,
    // sends no op:"destination". On the base build the inherited door is inert; it never fires.
    const freshMover = await groundPiece("blue");
    if (!freshMover || String(freshMover.id) !== String(mover.id)) {
      throw new Error("the armed piece is not in the new match at its systematic id: " +
        JSON.stringify({ want: mover.id, got: freshMover }));
    }
    const atMover = await page.evaluate(([x, y]) => window.__chq.cellToScreen(x, y), [freshMover.x, freshMover.y]);
    const beforeSelect = (await sentSends()).length;
    await page.mouse.click(atMover.x, atMover.y);
    await sleep(400);
    const afterSelect = await state();
    mark("(d1) selecting the piece in the new match clears the inherited door",
      String(afterSelect.selected) === String(mover.id) && afterSelect.armedDestination === null,
      JSON.stringify({ selected: afterSelect.selected, armedDestination: afterSelect.armedDestination }));

    const atNeighbour = await page.evaluate(([x, y]) => window.__chq.cellToScreen(x, y), [neighbour.x, neighbour.y]);
    const beforeClick = (await sentSends()).length;
    await page.mouse.click(atNeighbour.x, atNeighbour.y);
    await sleep(800);
    const diff = (await sentSends()).slice(beforeClick);
    const staleDest = diff.filter((d) => /"op"\s*:\s*"destination"/.test(d));
    mark("(d2) the new match's board clicks send no stale destination",
      staleDest.length === 0,
      JSON.stringify({ cell: { x: neighbour.x, y: neighbour.y }, framesAfterClick: diff.length,
        staleDestinationFrames: staleDest.slice(0, 2) }));
    await page.screenshot({ path: path.join(OUT, "pb927-1986-fresh.png") }).catch(() => {});

    // (e) the whole run threw nothing.
    mark("(e) the run threw no page error", pageErrors.length === 0,
      pageErrors.slice(0, 2).join(" | ") || "none");

    writeFileSync(path.join(OUT, "pb927.json"), JSON.stringify({
      base: BASE, name, opened, mover, neighbour, armed, hint, dialogs, left, fresh, afterSelect,
      framesAfterClick: diff.length, staleDestinationFrames: staleDest, pageErrors, checks: rows,
    }, null, 2) + "\n");
    console.log("\nPB927_E2E " + (failed ? "FAIL" : "OK") + " — " + (rows.length - failed) + "/" + rows.length +
      " checks, " + pageErrors.length + " page error(s)");
    console.log("  evidence " + OUT);
  } finally {
    await browser.close().catch(() => {});
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("PB927_E2E FAIL — " + String(err && err.stack || err));
  process.exit(1);
});