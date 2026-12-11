// T-010 AC1: play a LIVE 1942 bot match to the end, driven with orders, and time it.
//
//   node tests/e2e/full-match.mjs --url=https://openchq-web-production.up.railway.app \
//        --speed=1 --gate=contact
//
// What it does, as a player would:
//   1. signs in (or registers a throwaway), opens Play a bot / 1942 / blue;
//   2. with the clock HELD, sends the opening land piece nearest the intercept at the enemy
//      column's line of march (by side + domain + a target the server accepts), and buys one tank
//      beside each enemy-held capital (never ON a capital - see --gate=none below);
//   2b. in an era that opens at PEACE (1986: 2:00, 2023: 5:00) the same cell is set as a STARTING
//      DESTINATION by the manual's own gesture (select twice, then the destination - PB-245b), the
//      counter is read, resume_war is sent when it reads zero, and only then does the stall clock run.
//   3. presses Play and waits for first contact (a piece of ours carrying a `fighting` link);
//   4. pauses, orders every land piece at the red-held capitals in distance order, taking the
//      first capital the server ROUTES (its own order preview), and keeps a tank bought beside
//      any capital no land route reaches; plays again;
//   5. screenshots the first "took <name>" line and the end screen, and stops at room().over.
//
// Every action goes through the page: the Buy rows, canvas clicks, #clockBtn and #speedUp. Nothing
// is stubbed. The rounds of first contact / first capture / end and the wall time of each leg are
// written to summary.json beside the screenshots.
//
// --gate=none  buys only, no phase gate (kept for the control leg: the same policy without the
//              pause-before-attack step).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount, LOCAL_TEST_TOKEN } from "./testaccount.mjs";
import { orderFirstRouted as chooseRoutedCapital, ROUTE_REFUSAL } from "./lib/route-order.mjs";
import { creditBuy, canAffordBuy } from "./lib/buy-credit.mjs";
import { escortChoices, gap as boardGap, stepClause, ROUTE_REFUSAL as ESCORT_REFUSAL,
  stepRowVerdicts, releaseVerdict, LANDED_RELEASE } from "./lib/escort-order.mjs";

// PB-726: the tier decision is a pure function so the suite node can grade the rule, and the leg
// feeds it the server's own lastShotRound read instead of the cumulative `shots` counter.
import { auditGuessRows, decideTier } from "./lib/tier-from-shots.mjs";
import { pinAtStartup } from "./pin.mjs";
import { cellsPerRound } from "../../web/server/rules.mjs";
import { peaceDeadlineMs, peaceDisplayMs, peaceRate } from "./peace-deadline.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const BASE = (arg("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
// PB-726: /api/debug/room is the only door that projects lastShotRound, and it is DEBUG + a
// test-marked account (lobby.mjs debugRoom). Same header the PB-717 capital-seed read-back uses.
const DEBUG_HEADERS = { "x-openchq-test-account": process.env.OPENCHQ_TEST_TOKEN || LOCAL_TEST_TOKEN };
if (!BASE) { console.error("usage: node full-match.mjs --url=<live base>"); process.exit(2); }
const ERA = arg("era", "1942");
const WANT_SPEED = Number(arg("speed", "1")) || 1;
const GATE = arg("gate", "contact");
// --no-orders: the pure control leg. Buys happen, the opening infantry is sent at the midpoint,
// and nothing is ever ordered at a capital - no phase-2 attack, no phase-3 re-order.
const NO_ORDERS = process.argv.includes("--no-orders");
// PB-652: --escort=on runs the escort arm (the page's Escort button on a real unscreened
// transport, then the rounds). Off by default so every existing leg keeps its row set.
const ESCORT_ARM = arg("escort", "off") === "on";
// PB-717 OM 15137 §3: --waves plays the 1986 leg the way pb717-waves-probe.mjs plays it - no
// separate contact phase and no opening intercept order, so blue's buys and staging start at the
// deal in the probe's own cadence. Without it the leg waits for first contact and buys every fourth
// round, which is a different blue and cannot agree with the probe round for round.
const WAVES = process.argv.includes("--waves");
const MAX_MS = Number(arg("budget", "900000")) || 900000;
// --cap=<round>: stop the leg at this round even if nobody has won. T-015 AC4 compares two legs
// over the same round cap, so "none by cap" is a data point, not a failure; the leg only fails if
// the server stops advancing rounds while the clock says running (a stall), which is dumped.
const CAP = Number(arg("cap", "0")) || 0;
// PB-717 (OM 15137 §2): --capital-seed pins the DEAL through the test door PB-650 built. The leg
// registers with OPENCHQ_TEST_TOKEN so the account carries users.is_test, rides `seed` on the same
// {op:"bot"} the launch form sends, and reads the room's own capitalSeed back from /api/debug/room.
// A host without OPENCHQ_DEBUG=1 or an unmarked account IGNORES the field, so the read-back below
// refuses the leg rather than grading two different deals that happen to look alike.
const CAPITAL_SEED = Number(arg("capital-seed", "0")) || null;
// A round at speed 6 is ~0.6 s; a minute without the round counter moving is not slow play.
const STALL_MS = Number(arg("stall-ms", "45000")) || 45000;
// PB-633 follow-up (PB-630's lesson carried to the LIVE leg): 1986 opens at 2:00.0 of mandatory
// peace and 2023 at 5:00.0, and no round runs until the counter reads zero AND a seat sends
// resume_war. A leg that watches only the round counter calls that window a stall - it redded
// pb633-live-1986 for 45 s of a 118 s cold war. The arm below reads the counter the room publishes,
// sends the resume the page offers, and only then lets the stall clock run.
const PEACE_GRACE_MS = Number(arg("peace-grace-ms", "45000")) || 45000;
// PB-642: the wait is the COUNTER's, sized in wall time (units / unitsPerSecond), not the display's
// value plus a margin. The two clocks differ (59.17 vs 63.717 units/s), so `--peace-rate` exists
// only to drive the arithmetic in a test; the default is the shipped config's own number.
const PEACE_CFG = (() => {
  try {
    return JSON.parse(readFileSync(path.join(here, "..", "..", "config", "game.json"), "utf8")).peace || {};
  } catch {
    return {};
  }
})();
const PEACE_RATE = Number(arg("peace-rate", "")) > 0 ? Number(arg("peace-rate", "")) : peaceRate(PEACE_CFG);
const OUT = path.join(here, "t010-full-match-" + ERA + "-s" + WANT_SPEED + "-" + new Date().toISOString().replace(/[:.]/g, "-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
const summary = { base: BASE, era: ERA, speed: WANT_SPEED, gate: GATE, startedAt: new Date().toISOString() };
function mark(ok, label, detail = "") {
  rows.push({ ok: Boolean(ok), label, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail ? " — " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
}

// PB-650/651 live row (PM 14211 §1(b)): an arm that CANNOT apply to this leg's era/gate is reported
// N/A with its reason, not as a FAIL. A FAIL is a measured defect; N/A is an arm the leg does not run.
// `summary.failed` and the exit code count only real rows, and skipped count is printed beside them.
function na(label, reason) {
  rows.push({ ok: true, na: true, label, detail: reason });
  console.log("N/A " + label + " — " + reason);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

// PB-717 OM 15151 §3: NAME THE REFUSAL. The seat's buy answer is a socket frame - `{op:"bought"}`
// when the piece lands, `{error:"<the server's sentence>"}` when it does not - and a leg that only
// reads the room afterwards cannot tell a refusal from a lost click. Every frame that could be a
// buy answer is kept verbatim with its arrival time, and an attempt reads the first one after its
// own click. Tests-only: nothing here sends, clicks or changes a rule.
const wireReplies = [];
page.on("websocket", (ws) => {
  ws.on("framereceived", (ev) => {
    const text = typeof ev.payload === "string"
      ? ev.payload
      : Buffer.from(ev.payload || "").toString("utf8");
    if (!/"error"\s*:/.test(text) && !/"op"\s*:\s*"(bought|ack)"/.test(text)) return;
    let json = null;
    try { json = JSON.parse(text); } catch { return; }
    wireReplies.push({ t: Date.now(), json });
    if (wireReplies.length > 600) wireReplies.shift();
  });
});
function replySince(t, windowMs = 3000) {
  for (const f of wireReplies) {
    if (f.t < t || f.t > t + windowMs) continue;
    const j = f.json || {};
    if (typeof j.error === "string" && j.error.trim()) return { verdict: "refused", text: j.error.trim(), op: j.op ?? null };
    if (j.op === "bought") {
      return {
        verdict: "applied",
        text: "bought " + (j.piece || "?") + (j.site ? " at " + j.site : "")
          + (j.at ? " (" + j.at.x + "," + j.at.y + ")" : "")
          + (Number.isFinite(Number(j.cash)) ? " cash " + j.cash : ""),
        op: "bought",
      };
    }
  }
  return null;
}

const room = () => page.evaluate(() => window.__chq.room());
const dist = (a, b) => {
  const raw = Math.abs(Number(a.x) - Number(b.x));
  const dx = Math.min(raw, 320 - raw);
  return Math.max(dx, Math.abs(Number(a.y) - Number(b.y)));
};
async function shot(name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file });
  console.log("shot " + file);
  return file;
}
async function clickCell(cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const vp = page.viewportSize();
  if (!point || point.x < 2 || point.y < 2 || point.x > vp.width - 2 || point.y > vp.height - 2) {
    await page.click("#camFit").catch(() => {});
    await sleep(250);
    const again = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    if (!again || again.x < 2 || again.y < 2 || again.x > vp.width - 2 || again.y > vp.height - 2) return false;
    await page.mouse.click(again.x, again.y);
    await sleep(160);
    return true;
  }
  await page.mouse.click(point.x, point.y);
  await sleep(160);
  return true;
}
async function clockIs(want) {
  const cur = await room();
  if (cur && cur.clock === want) return true;
  await page.click("#clockBtn").catch(() => {});
  await page.waitForFunction((w) => { const r = window.__chq.room(); return r && r.clock === w; }, want, { timeout: 8000, polling: 100 }).catch(() => {});
  const after = await room();
  return Boolean(after && after.clock === want);
}
async function setSpeed(want) {
  for (let i = 0; i < 10; i++) {
    if (Number((await room()).speed) === want) break;
    await page.click(Number((await room()).speed) < want ? "#speedUp" : "#speedDown").catch(() => {});
    await sleep(200);
  }
  const read = await page.evaluate(() => (document.querySelector("#speedReadout") || {}).textContent || "");
  return { shown: read.trim(), speed: Number((await room()).speed) };
}
// PB-633 follow-up: at peace the manual's own gesture is a STARTING DESTINATION (PB-245b, printed
// p.31: "To give a unit a destination, select it twice, then select its destination"). A walk order
// is refused there by the page itself - askRoute returns early while atPeace() - so a leg that only
// clicks once gets no path and reads as a failure of the product. The stored cell is the piece's
// own `destination` on the seat view, which is what this asserts against.
async function armDestination(pieceId, cell) {
  const cur = await room();
  const me = (cur.pieces || []).find((p) => p.id === pieceId);
  if (!me) return { ok: false, why: "piece not in the view" };
  await clickCell({ x: me.x, y: me.y });
  await page.waitForFunction((id) => String(window.__chq.state().selected) === String(id), pieceId, { timeout: 6000 }).catch(() => {});
  // The second select of the same piece is the manual's arming click.
  await clickCell({ x: me.x, y: me.y });
  const armed = await page.evaluate(() => window.__chq.state().armedDestination ?? null);
  if (String(armed) !== String(pieceId)) {
    return { ok: false, why: "the second select did not arm a destination", armed };
  }
  await clickCell(cell);
  await page
    .waitForFunction(
      (id) => {
        const r = window.__chq.room();
        const p = (r.pieces || []).find((x) => x.id === id);
        return Boolean(p && p.destination && Number.isFinite(Number(p.destination.x)));
      },
      pieceId,
      { timeout: 6000, polling: 100 }
    )
    .catch(() => {});
  const after = await room();
  const piece = (after.pieces || []).find((p) => p.id === pieceId);
  const dest = piece && piece.destination ? piece.destination : null;
  const ok = Boolean(dest) && Number(dest.x) === Number(cell.x) && Number(dest.y) === Number(cell.y);
  return { ok, dest, armed: true, why: ok ? "" : "the server did not store the destination" };
}
// PB-640: what the server says when it will not plan a march. The order preview is the server's
// own answer (op:"route"), read BEFORE the click, so a refusal is a routing fact and not a stall.
// The sentence set lives with the kernel (lib/route-order.mjs) so the node fixture grades the same
// one this leg reads.

async function orderTo(pieceId, cell) {
  let cur = await room();
  let me = (cur.pieces || []).find((p) => p.id === pieceId);
  if (!me) return { ok: false, why: "piece not in the view" };
  // PB-640: the re-task clock runs while these orders are placed, so a piece can step off the cell
  // read a moment earlier. Re-read the room and click again rather than calling a moving piece
  // "not selected" - that is the harness's race, not the server's refusal.
  let selected = null;
  for (let attempt = 0; attempt < 3 && String(selected) !== String(pieceId); attempt += 1) {
    if (attempt) {
      await sleep(150);
      cur = await room();
      me = (cur.pieces || []).find((p) => p.id === pieceId);
      if (!me) return { ok: false, why: "piece not in the view" };
    }
    await clickCell({ x: me.x, y: me.y });
    await page.waitForFunction(() => window.__chq.state().selected !== null, null, { timeout: 6000 }).catch(() => {});
    selected = await page.evaluate(() => window.__chq.state().selected);
  }
  if (String(selected) !== String(pieceId)) return { ok: false, why: "not selected" };
  const pt = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  await page.mouse.move(pt.x, pt.y);
  await sleep(250);
  // The note area is shared: an alarm ("A transport is crossing unscreened.") can hold it instead of
  // the route preview, so the order is verified by the server's own path, not by the preview text.
  const note = await page.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || "");
  // PB-717 (OM 15122 §2): the preview is the server's own answer, read BEFORE the click. When it
  // already says the march is refused, clicking buys nothing but the ack wait - the first cut paid
  // ~8 s of wall clock per refused order that way. Short-circuit on the sentence and say so.
  if (ROUTE_REFUSAL.test(note)) {
    await page.keyboard.press("Escape").catch(() => {});
    const said = String(note).trim();
    return { ok: false, note: note.slice(0, 120), said: said.slice(0, 240), refused: true,
      why: said.slice(0, 240), path: 0, preview: true };
  }
  await clickCell(cell);
  await page
    .waitForFunction(
      (id) => {
        const r = window.__chq.room();
        const p = (r.pieces || []).find((x) => x.id === id);
        return p && Array.isArray(p.path) && p.path.length > 0;
      },
      pieceId,
      { timeout: 2500, polling: 100 }
    )
    .catch(() => {});
  const after = await room();
  const piece = (after.pieces || []).find((p) => p.id === pieceId);
  const moved = Boolean(piece && Array.isArray(piece.path) && piece.path.length > 0);
  // A refusal can be spoken before the click (the preview) or after it (the ack's own line). Read
  // both, and carry the sentence the server actually gave rather than a made-up reason.
  const afterNote = String(await page.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || "")).trim();
  const said = [String(note || "").trim(), afterNote].find((s) => ROUTE_REFUSAL.test(s)) || (afterNote || String(note || "").trim());
  return {
    ok: moved,
    note: note.slice(0, 120),
    said: said.slice(0, 240),
    refused: !moved && ROUTE_REFUSAL.test(said),
    why: moved ? "" : (said || "the server stored no path"),
    path: piece ? piece.path.length : 0,
  };
}

// PB-717 AC (a), OM 15137 §3: the WAVE leg's order path. `--waves` runs at --speed=1 (5 s a round)
// so the page's click-per-order gesture cannot place fourteen pieces inside one round: measured, the
// deal-time stage took ~34 rounds and the leg was never in step with the probe. This sends the SAME
// two wire ops the page's command layer sends (`{op:"order",piece,to}` on a click; `{op:"route"}`
// for the preview) through the page's own socket, and reads the result off the seat frame - no stub,
// no in-process engine, one round trip instead of a select/preview/click round of wall clock.
async function fastOrderTo(pieceId, cell) {
  const cur = await room();
  const me = (cur.pieces || []).find((p) => p.id === pieceId);
  if (!me) return { ok: false, why: "piece not in the view" };
  await page.evaluate(({ id, to }) => window.__chq.send({ op: "order", piece: id, to }),
    { id: pieceId, to: { x: Number(cell.x), y: Number(cell.y) } });
  for (let i = 0; i < 12; i += 1) {
    await sleep(40);
    const now = await room();
    const p = (now.pieces || []).find((x) => x.id === pieceId);
    if (p && Array.isArray(p.path) && p.path.length) {
      return { ok: true, path: p.path.length, to: p.path[p.path.length - 1] || null, wire: true };
    }
  }
  return { ok: false, why: "the server stored no path", refused: true, wire: true };
}

// PB-640: the re-task block used to point every idle piece at the NEAREST red capital whether or
// not the server would plan the march. Once Berlin and Paris had fallen, every European piece was
// ordered at Tokyo, the preview refused the line (p.21 path cost 100), and the piece stood idle
// again next round - the 638 leg's 981-round stall. Here the red capitals are tried in distance
// order and the first one the server ROUTES is the order; every refusal it gives is kept as a
// routing fact for the summary. The walk itself is lib/route-order.mjs, so web/test/nodes/
// pb640_route.mjs grades this same kernel against the server's planner with no browser.
async function orderFirstRouted(pieceId, caps) {
  const cur = await room();
  const me = (cur.pieces || []).find((p) => p.id === pieceId);
  if (!me) return { ok: false, why: "piece not in the view", tried: [] };
  return chooseRoutedCapital(caps, {
    from: me,
    ask: (cap) => orderTo(pieceId, { x: cap.x, y: cap.y }),
    log: (cap, res) => console.log("route " + pieceId + " -> " + cap.name + ": " + (res.ok ? "ok path " + res.path : res.why)),
  });
}
// PB-652 (tests only): the escort arm.
//
// PB-640's (ii) clause is op:"escort" travelling with the cargo. The live half is the PAGE's
// gesture: select a warship, press the Escort button the seat is offered, and read what the server
// stores. The arm orders nothing through the wire: the button, the selection and the board clicks
// are the page's own. The node fixture (web/test/nodes/pb652_escort_arm.mjs) grades the same
// clauses with no browser, so a red here is a fact about the page or the server, not about a click.
async function escortArm() {
  const facts = { tries: [], screen: [], samples: [], clause: null, refusal: null, diag: [] };
  let view = await room();
  // ---- PM 14353 diagnostic (one run, once) ------------------------------------------------
  // Is the linked cargo still a PIECE? Per observation: the ship's `escorting` value, whether the
  // seat's payload carries a piece with that id, the cargo's last known cell and its terrain, and
  // the log rows that could be its death or landing. `/api/debug/room` (OPENCHQ_DEBUG=1 only)
  // answers whether the RAW match still holds the id and what domain it has now - the difference
  // between "sunk" (deleted) and "landed" (still there, domain land). Read-only.
  const DIAG_DEATH = /\blost\b|\bdestroyed\b|\bsunk\b|\bwent down\b|\bdies\b/i;
  // "landed a hit" is combat; only a cargo's own landing counts.
  const DIAG_LAND = /\blanded\b(?! a hit)|\bashore\b/i;
  const TERRAIN_NAME = ["ocean", "docks", "shallows", "lake", "capital", "base", "city", "oilfield",
    "plain", "forest", "mountain", "desert", "jungle", "polar", "wasteland", "facility"];
  const boardCells = await page.evaluate(async () => {
    try {
      const res = await fetch("/api/board");
      if (!res.ok) return null;
      const body = await res.json();
      return Array.isArray(body.cells) ? body.cells : null;
    } catch {
      return null;
    }
  }).catch(() => null);
  const terrainAt = (cell) => {
    if (!boardCells || !cell || !Number.isFinite(Number(cell.x)) || !Number.isFinite(Number(cell.y))) return null;
    const id = boardCells[Number(cell.y) * 320 + Number(cell.x)];
    if (id === undefined || id === null) return null;
    return { id, name: TERRAIN_NAME[Number(id)] || String(id), water: Number(id) <= 2 };
  };
  const rawPieceIn = (roomId, id) => page.evaluate(async ({ rid, pid }) => {
    try {
      const res = await fetch("/api/debug/room?id=" + encodeURIComponent(String(rid || "")));
      if (!res.ok) return { status: res.status };
      const body = await res.json();
      const row = (body.pieces || []).find((p) => String(p.id) === String(pid));
      return row
        ? { present: true, side: row.side, domain: row.domain, kind: row.kind, x: row.x, y: row.y, steps: row.steps }
        : { present: false };
    } catch (err) {
      return { error: String(err && err.message ? err.message : err) };
    }
  }, { rid: roomId, pid: id }).catch((err) => ({ error: String(err && err.message ? err.message : err) }));
  let lastCargoCell = null;
  const escortDiag = async (snap, tag, shipId) => {
    const pieces = Array.isArray(snap.pieces) ? snap.pieces : [];
    const ship = pieces.find((p) => String(p.id) === String(shipId)) || {};
    const id = String(ship.escorting || "");
    const cargo = id ? pieces.find((p) => String(p.id) === id) : null;
    if (cargo) lastCargoCell = { x: cargo.x, y: cargo.y };
    const cell = cargo || lastCargoCell;
    const log = Array.isArray(snap.log) ? snap.log : [];
    const spoken = log.slice(-60).filter((line) => {
      const text = String((line && line.text) || line || "");
      return DIAG_DEATH.test(text) || DIAG_LAND.test(text);
    }).map((line) => (line && line.text ? "r" + line.round + " " + line.text : String(line)));
    const row = {
      tag,
      round: snap.round,
      ship: String(shipId),
      shipPresent: Boolean(ship.id),
      escorting: id || null,
      cargoPresent: Boolean(cargo),
      cargo: cargo
        ? { id: cargo.id, x: cargo.x, y: cargo.y, domain: cargo.domain, kind: cargo.kind, transport: cargo.transport === true }
        : null,
      lastKnown: cell,
      terrain: terrainAt(cell),
      raw: id ? await rawPieceIn(snap.id, id) : null,
      logDeathLand: spoken.slice(-6),
    };
    facts.diag.push(row);
    console.log("escort-diag " + JSON.stringify(row));
    return row;
  };
  // The seat side is the room's own answer (`you` in main() is a local; this arm runs as a call).
  const seat = view && view.you ? view.you : "blue";
  let choices = escortChoices(view, seat);

  // A transport is only offered the button while it is UNSCREENED (a friendly warship within the
  // sight radius screens it - escort.mjs). At open, 1942's own transport has three hulls inside
  // that radius, so the seat's first job is to clear them: sail each screening warship away and
  // let the rounds run. Every route the server refuses on the way is kept, with its sentence.
  for (let attempt = 0; attempt < 3 && choices.canOrder === false; attempt += 1) {
    const transports = choices.transports;
    if (!transports.length) break;
    const screens = [];
    for (const t of transports) {
      for (const ship of choices.ships) {
        if (boardGap(ship, t) > 8) continue;
        if (!screens.some((s) => s.id === ship.id)) screens.push(ship);
      }
    }
    if (!screens.length) break;
    for (const ship of screens) {
      let moved = false;
      for (let r = 12; r <= 20 && !moved; r += 4) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const cell = { x: (Number(ship.x) + dx * r + 320) % 320, y: Number(ship.y) + dy * r };
          if (cell.y < 0 || cell.y > 199) continue;
          const res = await orderTo(ship.id, cell);
          facts.screen.push({ ship: ship.id, cell, ok: res.ok, said: res.ok ? "" : (res.said || res.why || "") });
          if (res.ok) { moved = true; break; }
        }
      }
    }
    const fromRound = Number(view.round) || 0;
    await page
      .waitForFunction((r) => window.__chq.room().round >= r, fromRound + 2, { timeout: 90000, polling: 250 })
      .catch(() => {});
    view = await room();
    choices = escortChoices(view, seat);
  }

  if (!choices.canOrder) {
    na("escort: the page offers the Escort button", "no unscreened transport on this board while the arm ran: transports " + choices.transports.map((t) => t.id).join(",") + " screens " + facts.screen.length);
    summary.escort = facts;
    return;
  }

  // The button's payload is `transport: unscreened[0]` (app.js), so the arm reads the same one.
  const transportId = String(choices.unscreened[0]);
  const transport = choices.transports.find((t) => String(t.id) === transportId) || { id: transportId, x: null, y: null };
  const ship = [...choices.ships].sort((a, b) => boardGap(a, transport) - boardGap(b, transport))[0];
  // PB-668: the arm is a GESTURE, not a race. At speed 6 the board runs two rounds a second and the
  // 1942 crossing is under enemy guns, so a ship or its cargo can die between the read and the press
  // (measured: the link row read shipPresent:false at round 55 in a run where the arm began at r32).
  // Hold the clock for the selection, the button and the order; the samples below run the clock.
  const held = await clockIs("held");
  facts.held = held;
  const selected = await clickCell({ x: ship.x, y: ship.y });
  await page.waitForFunction(() => window.__chq.state().selected !== null, null, { timeout: 6000 }).catch(() => {});
  const selectedId = await page.evaluate(() => window.__chq.state().selected);
  // PB-652 live run 1 (2026-12-07 07:01Z): the Escort button was NOT in the DOM after a bare board
  // click. It is built by toolRow(), which only paints inside the Kit panel (app.js:2839-2991,
  // 3794) - a player opens Kit from the nav. Pressing it from a board-only state proved nothing
  // about the button, so the arm now opens the same panel the player does, then presses it.
  await page.evaluate(() => {
    const nav = [...document.querySelectorAll(".navbtn")].find((el) => el.dataset.dialog === "kit");
    if (nav) nav.click();
  });
  await page.waitForFunction(() => {
    const panel = document.getElementById("dialog");
    return Boolean(panel) && !panel.classList.contains("hidden");
  }, null, { timeout: 6000 }).catch(() => {});
  const pressed = await page.evaluate(() => {
    const button = [...document.querySelectorAll("button.buy")].find((el) => el.textContent.trim() === "Escort");
    if (!button) return { found: false, pressed: false };
    button.click();
    return { found: true, pressed: true };
  });
  await page
    .waitForFunction(
      (id) => {
        const r = window.__chq.room();
        const s = (r.pieces || []).find((p) => p.id === id);
        return Boolean(s && s.escorting);
      },
      ship.id,
      { timeout: 8000, polling: 100 }
    )
    .catch(() => {});
  const afterOrder = await room();
  const shipNow = (afterOrder.pieces || []).find((p) => p.id === ship.id) || {};
  // PB-652 live run 4 (2026-12-07 07:16Z): the button was found and pressed, but the arm graded the
  // link against the transport id IT had chosen from a stale view. The page sends `unscreened[0]`
  // from its own current room and the screening rounds change that list, so the linked transport
  // can legitimately be a different one. Grade the server's stored PAIR: the ship names a
  // transport, and that transport names the ship back.
  const linkedId = String(shipNow.escorting || "");
  const transportNow = linkedId
    ? (afterOrder.pieces || []).find((p) => String(p.id) === linkedId) || {}
    : {};
  const linked = Boolean(linkedId) && String(transportNow.escortedBy || "") === String(ship.id);
  const escortTarget = linked ? linkedId : transportId;
  facts.order = {
    ship: ship.id, transportId, selected: selectedId, buttonFound: pressed.found, clicked: pressed.pressed,
    linked, escorting: shipNow.escorting || null, escortedBy: transportNow.escortedBy || null,
  };
  mark(Boolean(selected && pressed.found && pressed.pressed), "escort: the page shows the Escort button and it is the order sent", { ship: ship.id, transport: transportId });
  mark(linked, "escort: the server links the ship to the transport in the seat's view", { escorting: shipNow.escorting || null, escortedBy: transportNow.escortedBy || null });
  // PM 14353: the link observation, taken from the FIRST room after the button pressed.
  if (transportNow && Number.isFinite(Number(transportNow.x)) && Number.isFinite(Number(transportNow.y))) {
    lastCargoCell = { x: transportNow.x, y: transportNow.y };
  }
  await escortDiag(afterOrder, "link", ship.id);
  // The panel must not swallow the board clicks the travel (and refusal) legs make: they are board
  // orders, and a click that lands on the Kit dialog leaves the previous piece selected - the
  // "not selected" refusal this arm read 32 times in one run. Close the same door the player would,
  // BEFORE ordering anything else.
  await page.evaluate(() => {
    const nav = [...document.querySelectorAll(".navbtn")].find((el) => el.dataset.dialog === "kit");
    if (nav && nav.classList.contains("armed")) nav.click();
  });
  await sleep(200);

  // Travel FIRST (PM 14352 §3, measured by the 14353 diagnostic): the button links the board's own
  // transport, and the 1942 scenario walks that transport at the enemy column. By the time an
  // eight-target refusal leg has spent its rounds the id is gone from the seat's payload - the
  // cargo was sunk - and every sail order is refused for a reason that has nothing to do with the
  // escort. So the linked cargo is ordered IMMEDIATELY, to water the enemy is furthest from, and the
  // rounds are sampled while it is certainly afloat. The refusal leg follows it, on a cargo that is
  // still alive (or N/A if the board has none).
  let sailed = null;
  if (linked) {
    const before = await room();
    const cargo = (before.pieces || []).find((p) => String(p.id) === escortTarget);
    const reds = (before.pieces || []).filter((p) => p.side !== seat);
    const reach = (cell) => reds.reduce((worst, p) => Math.min(worst, Math.max(
      Math.min(Math.abs(Number(p.x) - cell.x), 320 - Math.abs(Number(p.x) - cell.x)),
      Math.abs(Number(p.y) - cell.y))), 999);
    if (cargo) {
      let blocked = false;
      // PM 14369 §2 grades the MOVING half, so the order is aimed as far as the board allows
      // (12 cells first, then shorter): a three-cell order stops in two rounds and leaves the rest of
      // the samples parked beside a stationary cargo, which grades the letter and not the chase. The
      // cells are still sorted furthest-from-the-nearest-enemy first, so the longer leg is the safer
      // water, and a refused leg simply falls through to the next length.
      for (const r of [12, 9, 6, 3]) {
        if (sailed || blocked) break;
        const cells = [];
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const cell = { x: (Number(cargo.x) + dx * r + 320) % 320, y: Number(cargo.y) + dy * r };
          if (cell.y < 0 || cell.y > 199) continue;
          cells.push(cell);
        }
        // Furthest from the nearest enemy first: the 1942 crossing is lethal within a few cells, and
        // a cell behind the column is the only water this cargo survives long enough to be sampled.
        cells.sort((a, b) => reach(b) - reach(a));
        for (const cell of cells) {
          const res = await orderTo(escortTarget, cell);
          facts.tries.push({ cell, ok: res.ok, path: res.path, said: res.ok ? "" : (res.said || res.why || "") });
          if (res.ok) { sailed = cell; break; }
          // "not selected" is the PAGE's state (a dialog still swallowing the click), not the
          // board's answer: retrying 31 more cells buys nothing and spends the clock.
          if (/not selected/i.test(String(res.said || res.why || ""))) { blocked = true; break; }
        }
      }
    }
    facts.sailed = sailed;
    await escortDiag(await room(), "before-sail", ship.id);
  }
  // Run the board again: the sampled rounds (and the rest of the leg) need a walking clock.
  await clockIs("running");

  // Travel already happened (see the block right after the link): the samples below are those rounds.
  // PM 14369 §2: a held round is EVIDENCE now, not inference. It counts only when the seat's own log
  // carries the escort_hold row for it AND the cargo's landing cell has no free water in its ring.
  // The row lands one tick after the hold is decided (tick.mjs drains pendingEvents before it calls
  // followEscorts), so the loop reads one round past the last sample to see the row that describes
  // the hold in force during that sample.
  if (sailed) {
    const HOLD_LINE = /an escort has no free cell beside its transport/i;
    // Free water in the eight cells around the landing cell, on the cylinder. "Free" is the server's
    // own occupancy rule: the hull and the transport are left out (the transport is landing there,
    // the hull is the one looking), every other piece on the board is in.
    const ringFreeWater = (landing, snap, shipId, cargoId) => {
      if (!landing || !boardCells) return null;
      const taken = new Set(((snap && snap.pieces) || [])
        .filter((p) => p && String(p.id) !== String(shipId) && String(p.id) !== String(cargoId))
        .map((p) => Number(p.x) + "," + Number(p.y)));
      let free = 0;
      for (const [dx, dy] of [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]) {
        const x = (Number(landing.x) + dx + 320) % 320;
        const y = Number(landing.y) + dy;
        if (y < 0 || y > 199) continue;
        const ground = terrainAt({ x, y });
        if (!ground || !ground.water) continue;
        if (taken.has(x + "," + y)) continue;
        free += 1;
      }
      return free;
    };
    const snaps = [await room()];
    // PB-669 (b): the window follows the cargo until it lands, plus the round that settles the
    // release (its escort_released {landed} row is built in that round's tick), so the landing is
    // inside the samples rather than always after them.
    const advanceSnaps = async (limit, ashoreStop) => {
      let ashore = 0;
      while (snaps.length < limit) {
        const from = Number(snaps[snaps.length - 1].round) || 0;
        await page.waitForFunction((r) => window.__chq.room().round > r, from, { timeout: 90000, polling: 250 }).catch(() => {});
        const next = await room();
        if (!next || Number(next.round) === from) break;
        snaps.push(next);
        if (next.over) break;
        const justNow = (next.pieces || []).find((p) => String(p.id) === escortTarget);
        if (justNow && justNow.transport !== true) ashore += 1;
        if (ashore >= ashoreStop) break; // the landing round and the round that settles its release
      }
    };
    await advanceSnaps(14, 2);
    // The travel order is aimed at water, so the cargo can still be afloat when the six-round window
    // closes (frodo's aad0290e leg caught the landing only by luck). One landing pass: order the
    // cargo onto the nearest beach the page accepts and keep sampling until the release has settled.
    // A board with no reachable beach leaves the row N/A, never a pass.
    {
      const last = (snaps[snaps.length - 1].pieces || []).find((p) => String(p.id) === escortTarget);
      if (last && last.transport === true) {
        const beach = [];
        for (let r = 1; r <= 8; r += 1) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
            const cell = { x: (Number(last.x) + dx * r + 320) % 320, y: Number(last.y) + dy * r };
            if (cell.y < 0 || cell.y > 199) continue;
            const ground = terrainAt(cell);
            if (!ground || ground.water) continue;
            beach.push({ ...cell, r });
          }
        }
        beach.sort((a, b) => a.r - b.r);
        for (const cell of beach.slice(0, 24)) {
          const res = await orderTo(escortTarget, cell);
          facts.landingTry = { cell: { x: cell.x, y: cell.y }, ok: Boolean(res.ok), said: res.ok ? "" : String(res.said || res.why || "") };
          if (res.ok) break;
        }
        if (facts.landingTry && facts.landingTry.ok) await advanceSnaps(snaps.length + 9, 2);
      }
    }
    // PB-566: a delta frame carries no `log`, so a multi-round leg reads the seat BUFFER
    // (window.__chq.log()), never room().log. One read after the window is collected, then every
    // row is filtered by its round.
    const seatLines = await page.evaluate(() => {
      try {
        const api = window.__chq;
        const lines = api && typeof api.log === "function" ? api.log() : null;
        return Array.isArray(lines) ? lines.map((line) => ({ round: line && line.round, text: line && line.text })) : [];
      } catch (err) {
        return [];
      }
    });
    const linesAt = (round) => seatLines.filter((line) => Number(line && line.round) === Number(round));
    for (let i = 1; i < Math.min(snaps.length, 25); i += 1) {
      const before = snaps[i - 1];
      const after = snaps[i];
      const t = (after.pieces || []).find((p) => String(p.id) === escortTarget);
      const s = (after.pieces || []).find((p) => p.id === ship.id);
      if (!t || !s) break;
      const tb = (before.pieces || []).find((p) => String(p.id) === escortTarget);
      const sb = (before.pieces || []).find((p) => p.id === ship.id);
      const walk = tb && Array.isArray(tb.path) && tb.path.length
        ? tb.path.slice(0, cellsPerRound({ kind: tb.kind, domain: tb.domain, transport: tb.transport }))
        : [];
      const landing = walk.length ? walk[walk.length - 1] : { x: Number(t.x), y: Number(t.y) };
      // The escort_hold row for the hold in force during `after.round` is collected on the next tick
      // (pendingEvents are drained at the top of the following tick), so it carries round + 1.
      const holdLogged = linesAt(Number(after.round) + 1)
        .some((line) => HOLD_LINE.test(String((line && line.text) || "")));
      facts.samples.push({
        round: after.round,
        gap: boardGap(s, t),
        gapBefore: tb && sb ? boardGap(sb, tb) : null,
        escortStep: sb ? boardGap(s, sb) : null,
        budget: cellsPerRound({ kind: s.kind, domain: s.domain, transport: s.transport }),
        step: stepClause(s, t),
        escorting: s.escorting || null,
        transportPath: Array.isArray(t.path) ? t.path.length : 0,
        // PB-664 (PM 14333 §3 asks for the per-round trace): the station the hull was given at the
        // START of the round, and the cell the cargo ends the round on - the two facts a reader needs
        // to tell "the plan is opening the gap" from "the station was the wrong cell".
        station: sb && Array.isArray(sb.path) && sb.path.length ? sb.path[sb.path.length - 1] : null,
        cargoWalk: landing,
        // PM 14369 §2: the two facts the clause is graded on. `holdLogged` is the round's own
        // escort_hold row in the seat log (log.mjs prints "an escort has no free cell beside its
        // transport and holds station"); `ringFree` is how many of the eight cells around the landing
        // cell are free water. A hold is legitimate only when the ring is empty of free water.
        holdLogged,
        ringFree: ringFreeWater(landing, before, ship.id, escortTarget),
        // Two holds in a row only fail while the cargo is still cargo; a landed piece is ashore by
        // design and its escort's hold is the board, not the plan.
        afloat: Boolean(t && t.transport === true),
        // PB-669 (a): the per-round planner-refusal reason, read from the seat's own log for the
        // round. The 14388 rule lets a hull stand still if the planner refused and said why.
        refusal: (linesAt(after.round)
          .map((line) => String((line && line.text) || ""))
          .find((text) => ESCORT_REFUSAL.test(text)) || ""),
        // PB-669 (b): the landed release, as the seat reads it. `log.mjs` only builds this sentence
        // for the owner (`if (!mine) break`), so a row here is owner-only by construction.
        releaseRows: linesAt(after.round)
          .filter((line) => LANDED_RELEASE.test(String((line && line.text) || ""))).length,
        shipEscorting: s.escorting || null,
        cargoEscortedBy: t.escortedBy || null,
      });
      // PM 14353: every sampled round, same four facts.
      await escortDiag(after, "sample-" + i, ship.id);
      if (after.over) break;
    }
  }

  // The refused-route clause, graded on the sentence the server prints (PB-640's refusal set) and
  // never on a literal: the transport is aimed at a red capital it cannot march at, and the arm
  // keeps whatever the page's own note carries.
  const redCaps = ((await room()).sites || []).filter((s) => (Number(s.type) === 1 || Number(s.type) === 2) && s.owner !== seat);
  if (!redCaps.length) {
    // The samples from the travel block still belong to this run, so this arm does not return here.
    na("escort: a refused transport route is graded on the server's own sentence", "no red capital in the seat's site list");
  }
  // The panel must not swallow the board clicks the rest of the arm makes (the refusal and travel
  // legs are board orders). Close the same door the player would, BEFORE ordering anything else.
  await page.evaluate(() => {
    const nav = [...document.querySelectorAll(".navbtn")].find((el) => el.dataset.dialog === "kit");
    if (nav && nav.classList.contains("armed")) nav.click();
  });
  // A transport is not refused at every capital - the first one tried was ROUTABLE, so that row was
  // vacuous (orderTo answered ok and the note held the unscreened alarm instead). Walk the red
  // capitals, then a few far inland cells, and keep the first refusal the server gives; the sentence
  // is read off the wire reply first and the note second, never the note alone.
  //
  // WIRE ATTRIBUTION (PB-652 re-run, PM 14289 §2 / my 14284 (ii); hand-resolved from lane B's
  // 3a0dd2a/a0be8f4 onto this arm, PM 14305 §1(a)): `__chq.wire()` is a ring shared by every frame
  // the page has been handed, so the newest `route` line can belong to an EARLIER order (a hover
  // preview, the previous capital). The arm therefore takes a high-water mark before it clicks and
  // grades only the lines that arrived after it. The ring keeps labels, not JSON
  // ("route · <server sentence>" / "route · N rounds"), so a refusal is a route label whose payload
  // is not the routed-rounds form.
  const wireMark = async () => page.evaluate(() => ((window.__chq.wire && window.__chq.wire()) || []).length).catch(() => 0);
  const readWireSaid = async (from) => page.evaluate((f) => {
    const lines = (window.__chq.wire && window.__chq.wire()) || [];
    const mark0 = Math.max(0, Number(f) || 0);
    // A ring that shifted past the mark (40 labels between click and read) leaves nothing to slice;
    // say so with the marker row rather than grading an older order's sentence.
    if (lines.length < mark0) return { said: "", shifted: true };
    for (let i = lines.length - 1; i >= mark0; i -= 1) {
      // A refused order reaches the page as `error · <sentence>` (a routed one as `route · N
      // rounds`); the wire reader takes the last payload of either kind and the arm tests it with
      // the shared refusal set, so no sentence is composed here.
      const m = /^(route|error)\s*·\s*(.*)$/.exec(String(lines[i]));
      if (!m) continue;
      const payload = String(m[2] || "").trim();
      if (!payload || /^\d+\s+rounds?$/.test(payload)) continue;
      return { said: payload, kind: m[1], shifted: false };
    }
    return { said: "", shifted: false };
  }, from).catch(() => ({ said: "", shifted: false }));
  const targets = redCaps.map((c) => ({ name: c.name, x: c.x, y: c.y }));
  // The refusal leg gets its own cargo: the linked one is being sampled, and a transport ordered at
  // a red capital is not a transport anyone wants to keep. Any live cargo of the seat's will do.
  const liveCargo = (await room()).pieces.filter((p) => p.side === seat && p.transport === true);
  const refusalCargo = liveCargo.find((p) => String(p.id) !== escortTarget) || liveCargo[0] || null;
  const here = refusalCargo;
  if (here) {
    for (const far of [40, 60, 80]) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        targets.push({ name: "d" + far + "/" + dx + "," + dy, x: (Number(here.x) + dx * far + 320) % 320, y: Number(here.y) + dy * far });
      }
    }
  }
  facts.refusalTries = [];
  let refusal = null;
  if (!refusalCargo) {
    na("escort: a refused transport route is graded on the server's own sentence", "the seat holds no live cargo for the refusal leg");
  }
  for (const target of refusalCargo ? targets : []) {
    if (target.y < 0 || target.y > 199) continue;
    const mark = await wireMark();
    const tried = await orderTo(String(refusalCargo.id), { x: target.x, y: target.y });
    const wire = await readWireSaid(mark);
    const said = String(wire.said || (ESCORT_REFUSAL.test(String(tried.said || "")) ? tried.said : "") || "");
    facts.refusalTries.push({ target: target.name, ok: tried.ok, said: said.slice(0, 120), shifted: Boolean(wire.shifted) });
    // Two carriers, one sentence. A refused click can be answered on the WIRE (`error · <sentence>`
    // / `route · <sentence>`) or refused by the page's own preview before anything is sent - the
    // note then holds the planner's text. `orderTo`'s own `ok` is not the verdict either: it calls
    // an order routed when the piece still carries the PREVIOUS order's path, so a refused re-task
    // reads ok:true on every target. The arm therefore grades the sentence and says which carrier it
    // read it from (measured at 3a0dd2a: target d60/0,-1, carrier note, the Tokyo path-cost line).
    const carrier = wire.said && ESCORT_REFUSAL.test(String(wire.said)) ? "wire"
      : (ESCORT_REFUSAL.test(String(tried.said || "")) ? "note" : null);
    if (carrier) { refusal = { target: target.name, said: String(wire.said || tried.said), carrier }; break; }
  }
  facts.refusal = refusal
    ? { target: refusal.target, said: refusal.said, carrier: refusal.carrier }
    : { target: null, said: String((facts.refusalTries.map((t) => t.said).filter(Boolean).slice(-1)[0]) || "") };
  if (redCaps.length) {
    mark(Boolean(refusal), "escort: a refused transport route is graded on the server's own sentence", { target: facts.refusal.target, carrier: facts.refusal.carrier, said: facts.refusal.said.slice(0, 160) });
  }
  // PB-664 (moving half, PM 14305 §2) as widened by PM 14369 §2: a round passes only when the hull
  // stepped inside its own budget AND either the gap to the cargo never opened, or the round is a
  // LOGGED hold (the seat's own escort_hold row) whose landing-cell ring has no free water. The old
  // `held` flag guessed at the hold from a missing path; that guess let a hull stand still with free
  // water beside the cargo pass as "the ground did it". Two logged holds in a row while the cargo is
  // still afloat are a FAIL outright - that is the hull parked, not the board refusing it.
  //
  // PB-669 (a), PM 14405 §2 and frodo 14388: the row grades AFLOAT rounds only, and adds the 14388
  // condition to them - in a round with gap > 1 and no escort_hold row, the hull must have stepped, or
  // the planner must have refused with a sentence the seat can read. A round whose cargo has landed
  // prints "ashore" and is neither PASS nor FAIL (it is released then, PB-668). The arithmetic is the
  // kernel in tests/e2e/lib/escort-order.mjs, so the node fixture grades the same rule.
  const verdicts = stepRowVerdicts(facts.samples);
  const clauseOk = facts.samples.length > 0 && verdicts.ok;
  const holdRun = facts.samples.some((x, i) => i > 0
    && x.holdLogged && x.afloat && facts.samples[i - 1].holdLogged && facts.samples[i - 1].afloat);
  facts.clause = facts.samples.map((x, i) => ({
    round: x.round, gap: x.gap, gapBefore: x.gapBefore, step: x.escortStep, budget: x.budget,
    station: x.station ? (x.station.x + "," + x.station.y) : "none",
    cargoWalk: x.cargoWalk ? (x.cargoWalk.x + "," + x.cargoWalk.y) : "none",
    holdLogged: Boolean(x.holdLogged),
    ringFree: x.ringFree,
    afloat: Boolean(x.afloat),
    status: verdicts.rows[i] ? verdicts.rows[i].status : null,
    reason: verdicts.rows[i] ? verdicts.rows[i].reason : null,
  }));
  facts.samples.forEach((x) => { x.holdLogged = Boolean(x.holdLogged); });
  facts.holdRun = holdRun;
  if (facts.samples.length) {
    mark(clauseOk && !holdRun, "escort: every round the escort keeps station with the cargo and never jumps its budget",
      { clauseOk, holdRun, rows: verdicts.rows, samples: facts.clause });
  } else {
    na("escort: every round the escort keeps station with the cargo and never jumps its budget", sailed ? "no round was sampled inside the budget" : "the server routed the transport nowhere the arm could aim it");
  }
  // PB-669 (b), PM 14405 §2: when the cargo lands, the owner's log carries exactly ONE landed
  // release row for that round and both halves of the link are null in the view that round settled.
  // A run whose sampled window never contains the landing is N/A with the reason, never a silent pass.
  {
    const ashoreAt = facts.samples.map((x, i) => (x.afloat === false ? i : -1)).filter((i) => i >= 0);
    // frodo 14592: grade the settle round after the FIRST landing, not the last ashore sample.
    // A cargo that stays ashore to the window edge pushed lastAshore to the edge and the settle
    // round out of range, so the release row graded N/A on every leg.
    const landedAt = ashoreAt.length ? ashoreAt[0] : -1;
    // PM 14579: grade the SETTLE round (the one after the landing), not the first sampled round
    // that happens to carry a landed row. One landing per leg made those the same round; a leg
    // that re-escorts and lands twice would otherwise grade the first landing.
    const settleIndex = landedAt >= 0 ? landedAt + 1 : -1;
    const settleRoundSample = settleIndex >= 0 && settleIndex < facts.samples.length
      ? facts.samples[settleIndex]
      : null;
    const releaseSample = settleRoundSample && Number(settleRoundSample.releaseRows) > 0
      ? settleRoundSample
      : null;
    // The release is decided in the round AFTER the landing, so a window that ends on the landing
    // sample itself cannot have seen the row: N/A, not a fail.
    const settleSampled = landedAt >= 0 && landedAt < facts.samples.length - 1;
    if (releaseSample) {
      const verdict = releaseVerdict({
        round: releaseSample.round,
        rows: releaseSample.releaseRows,
        shipEscorting: releaseSample.shipEscorting,
        cargoEscortedBy: releaseSample.cargoEscortedBy,
      });
      facts.release = verdict;
      mark(verdict.ok, "escort: a landed cargo releases the escort once, in the owner's log, with both halves null", verdict);
    } else if (settleSampled) {
      facts.release = { round: facts.samples[landedAt + 1].round, ok: false, rows: 0, reason: "the cargo landed at r" + facts.samples[landedAt].round + " and the settle round carried no landed release row" };
      mark(false, "escort: a landed cargo releases the escort once, in the owner's log, with both halves null", facts.release);
    } else {
      facts.release = { round: null, ok: null, reason: landedAt >= 0 ? "the cargo landed on the last sampled round; the settle round is outside the window" : "no landing inside the sampled window" };
      na("escort: a landed cargo releases the escort once, in the owner's log, with both halves null", facts.release.reason);
    }
  }
  await shot("07-escort.png");
  summary.escort = facts;
}

// PB-717 OM 15151 §3: one row per buy attempt, so the refusal has a name. The row carries the
// round, the unit, the purse the seat held against the shop's own price, the cell the page's mask
// offered (with the mask's own byte: 1 ready, >1 unready) and the server's answer verbatim.
const buyAttempts = [];
async function buyNear(kind, target, standoff = 4) {
  const before = await room();
  const gate = canAffordBuy(before && before.shop, before && before.seat, kind);
  const attempt = {
    round: before ? (before.round ?? null) : null,
    kind,
    purse: Number.isFinite(gate.price) && Number.isFinite(gate.cash) ? gate.cash : null,
    price: Number.isFinite(gate.price) ? gate.price : null,
    cell: null, box: null, d: null, nearestAny: null, nearestReady: null,
    outcome: "no-send", reply: null,
  };
  const note = (outcome, reply) => {
    attempt.outcome = outcome;
    attempt.reply = reply ?? null;
    buyAttempts.push(attempt);
    console.log("pb717 buy-attempt " + JSON.stringify(attempt));
    return null;
  };
  await page.click('#nav button[data-dialog="buy"]').catch(() => {});
  await sleep(200);
  const price = await page.evaluate((k) => {
    const row = document.querySelector('button.buyrow[data-kind="' + k + '"]');
    if (!row) return null;
    return { disabled: Boolean(row.disabled), text: row.textContent.trim().slice(0, 60) };
  }, kind);
  if (!price) {
    // The row greys out when the pool cannot cover it: not an error, just a "not yet".
    await page.keyboard.press("Escape").catch(() => {});
    return note("no-row", "the Buy panel lists no row for " + kind);
  }
  if (price.disabled) {
    await page.keyboard.press("Escape").catch(() => {});
    return note("row-disabled", price.text);
  }
  const clickAt = Date.now();
  await page.click('button.buyrow[data-kind="' + kind + '"]').catch(() => {});
  const armed = await page
    .waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 4000, polling: 100 })
    .then(() => true)
    .catch(() => false);
  if (!armed) {
    await page.keyboard.press("Escape").catch(() => {});
    return note("not-armed", "the row click did not arm placement");
  }
  const cur = await room();
  const cells = await page.evaluate(() => window.__chq.legalCells(6000));
  const taken = new Set((cur.pieces || []).map((p) => p.x + "," + p.y));
  const enemySite = new Set((cur.sites || []).filter((s) => s.owner && s.owner !== cur.you).map((s) => s.x + "," + s.y));
  const had = new Set((cur.pieces || []).map((p) => p.id));
  const eligible = cells
    .filter((c) => !taken.has(c.x + "," + c.y) && !enemySite.has(c.x + "," + c.y) && dist(c, target) >= standoff);
  // OM 15151 §3(a): the refusal the log named was readiness - "Smolensk isn't ready: it will be
  // ready at round 36." - and it is legal: canPlace refuses any mask byte but 1 (PB-165: 1 ready,
  // 2 soon, 3 a long wait, the page's own green/yellow/red box). This leg sorted the mask without
  // reading the byte, so from r2 on it clicked the nearest UNREADY footprint (box=2, 4 cells from
  // Moscow) while the nearest READY cell stood 24 out, and the server refused every one of them.
  // The page's own rule for a buy that will be accepted is the green box: byte 1. The arm now
  // buys at the nearest ready cell, which is what a player reading the boxes would click.
  const readyPick = eligible.filter((c) => c.ready).sort((a, b) => dist(a, target) - dist(b, target))[0];
  const anyPick = eligible.slice().sort((a, b) => dist(a, target) - dist(b, target))[0];
  const pick = readyPick || null;
  attempt.nearestAny = anyPick ? anyPick.x + "," + anyPick.y + " box=" + anyPick.box + " d=" + dist(anyPick, target) : null;
  attempt.nearestReady = readyPick ? readyPick.x + "," + readyPick.y + " d=" + dist(readyPick, target) : null;
  if (!pick) {
    await page.keyboard.press("Escape").catch(() => {});
    return note("no-ready-cell", "no READY (mask 1) cell >= " + standoff + " from the capital");
  }
  attempt.cell = pick.x + "," + pick.y;
  attempt.box = pick.box;
  attempt.d = dist(pick, target);
  const placed = await clickCell(pick);
  if (!placed) {
    await page.keyboard.press("Escape").catch(() => {});
    return note("click-failed", "the cell was outside the viewport even after a camera fit");
  }
  // PB-720: the credit is the SEAT's own new piece. The wait and the return used to take the first
  // id the fogged view did not carry before, so a red buy in the same window (1986: nine buys in
  // the opening pass) came back as ours.
  await page
    .waitForFunction(({ n, side }) => window.__chq.room().pieces.some((p) => !n.includes(p.id) && p.side === side),
      { n: [...had], side: cur.you }, { timeout: 1500, polling: 100 })
    .catch(() => {});
  const after = await room();
  const credited = creditBuy([...had], after.pieces, cur.you, kind);
  const answer = replySince(clickAt);
  if (process.env.CHQ_BUY_TRACE === "1") {
    const freshIds = (after.pieces || []).filter((p) => !had.has(p.id)).map((p) => p.id + ":" + p.side + "@" + p.x + "," + p.y);
    console.log("buyNear trace kind=" + kind + " had=" + had.size + " after=" + (after.pieces || []).length
      + " room=" + (cur.id || "") + " round=" + (cur.round ?? "?")
      + " fresh=[" + freshIds.join(" ") + "] credited=" + (credited ? credited.id : "null"));
  }
  if (credited) {
    note("applied", answer ? answer.text : "bought " + credited.id + " (no frame matched; the room carries it)");
    return credited;
  }
  return note(answer ? "refused" : "no-reply",
    answer ? answer.text : "no error frame within 3 s and no new piece on the seat view");
}

const t0 = Date.now();
const timeline = { firstContact: null, firstCapture: null, end: null };
// --trace: every site-owner change the seat is shown, with the round and the pieces standing on
// that cell when it was first seen. This is what a capture looks like from outside: the room view
// carries owners, not events, so the poll interval is the resolution of the "how".
const TRACE = process.argv.includes("--trace");
// Cadence, measured, not assumed: (round, clock) at each poll, so the leg can say what the server
// actually ran at (rounds per running wall second) instead of what config/game.json would imply.
const cadence = [];
function cadenceStep(now) {
  if (!now) return;
  const last = cadence[cadence.length - 1];
  if (last && last.round === now.round && last.clock === now.clock) return;
  cadence.push({ t: Date.now(), round: Number(now.round), clock: now.clock });
}
function cadenceRate() {
  let rounds = 0, ms = 0;
  for (let i = 1; i < cadence.length; i++) {
    const a = cadence[i - 1], b = cadence[i];
    if (a.clock !== "running" || b.clock !== "running") continue;
    const dr = b.round - a.round;
    if (dr <= 0) continue;
    rounds += dr; ms += b.t - a.t;
  }
  return ms > 0 ? { rounds, ms, roundsPerSecond: Number((rounds / (ms / 1000)).toFixed(3)), secondsPerRound: Number((ms / 1000 / rounds).toFixed(3)) } : null;
}
const ownerTrace = new Map();
const traceLog = [];
function traceStep(now) {
  if (!now || !Array.isArray(now.sites)) return;
  for (const site of now.sites) {
    const key = site.id === null || site.id === undefined ? `s:${site.name}:${site.x},${site.y}` : String(site.id);
    const before = ownerTrace.has(key) ? ownerTrace.get(key) : undefined;
    ownerTrace.set(key, site.owner ?? null);
    if (before === undefined || before === (site.owner ?? null)) continue;
    const here = (now.pieces || []).filter((p) => p.x === site.x && p.y === site.y)
      .map((p) => `${p.side}:${p.domain}:${p.kind}`);
    const entry = {
      round: now.round,
      id: key,
      name: site.name,
      kind: site.kind,
      type: site.type,
      from: before ?? null,
      to: site.owner ?? null,
      by: here,
    };
    traceLog.push(entry);
    if (TRACE) console.log("TRACE " + JSON.stringify(entry));
  }
}
let endShot = null, captureShot = null;

// ---- the stall guard -------------------------------------------------------
// Two different things look the same from outside: a match nobody can win (rounds keep coming,
// no capital changes hands) and a server that has stopped running rounds (the counter freezes
// while the clock still says running). Only the second is a defect. The guard separates them by
// watching the round counter, and on a freeze it dumps what the server itself holds - not only
// what the seat is allowed to see - so the cause can be read after the fact.
let capped = false;
let stall = null;
let watchRound = null;
let watchAt = Date.now();
// PB-633 follow-up: the cold-war window. The counter is the server's, the resume is the page's own
// button op, and the two reds this arm carries are the two ways the window can go wrong: a counter
// that never reaches zero, and a resume that never starts the war.
let peaceSeenAt = null;
let peaceSecondsAtOpen = null;
let peaceResumeSentAt = null;
let peaceClosedAt = null;
let peaceRed = null;
async function peaceStep(now, phase) {
  const p = now && now.peace;
  if (!p || p.active !== true) {
    if (peaceSeenAt !== null && peaceClosedAt === null) {
      peaceClosedAt = Date.now();
      if (summary.peace) {
        summary.peace.closedAfterMs = peaceClosedAt - peaceSeenAt;
        summary.peace.stillActiveAtPhase = phase;
      }
      console.log("peace closed at r" + now.round + " after " + Math.round((peaceClosedAt - peaceSeenAt) / 1000) + " s");
    }
    return false;
  }
  const secs = Number(p.seconds);
  if (peaceSeenAt === null) {
    peaceSeenAt = Date.now();
    peaceSecondsAtOpen = Number.isFinite(secs) ? secs : null;
    summary.peace = {
      phase,
      coldWar: p.coldWar === true,
      secondsAtOpen: peaceSecondsAtOpen,
      unitsAtOpen: Number.isFinite(Number(p.units)) ? Number(p.units) : null,
      labelAtOpen: p.label ?? null,
      // PB-642: both clocks, so a red can be read without arithmetic in a log.
      ratePerSecond: PEACE_RATE,
      displayMsAtOpen: peaceDisplayMs(Number(p.units)),
      deadlineMsAtOpen: peaceDeadlineMs(Number(p.units), PEACE_RATE),
      resumeSentAtRound: null,
      resumeSentAt: null,
    };
    console.log("peace at r" + now.round + ": " + (p.label || secs) + " remaining" + (p.coldWar ? " (cold war)" : ""));
  }
  const peaceBudgetMs = summary.peace ? summary.peace.deadlineMsAtOpen : null;
  if (peaceBudgetMs !== null && secs > 0 && Date.now() - peaceSeenAt > peaceBudgetMs + PEACE_GRACE_MS) {
    peaceRed = "the mandatory peace counter did not reach zero in " + Math.round((Date.now() - peaceSeenAt) / 1000) +
      " s of wall time, budget " + Math.round(peaceBudgetMs / 1000) + " s (" + summary.peace.unitsAtOpen +
      " units at " + PEACE_RATE + "/s; the display said " + Math.round((summary.peace.displayMsAtOpen || 0) / 1000) +
      " s) + " + Math.round(PEACE_GRACE_MS / 1000) + " s margin";
    mark(false, "the mandatory peace counter reached zero", peaceRed);
    return true;
  }
  if (p.canResume === true && peaceResumeSentAt === null) {
    await page.evaluate(() => window.__chq.send({ op: "resume_war" })).catch(() => {});
    peaceResumeSentAt = Date.now();
    summary.peace.resumeSentAtRound = now.round;
    summary.peace.resumeSentAt = new Date().toISOString();
    console.log("peace counter reads zero at r" + now.round + "; sent resume_war");
  } else if (peaceResumeSentAt !== null && Date.now() - peaceResumeSentAt > PEACE_GRACE_MS) {
    peaceRed = "resume_war did not begin the war within " + Math.round(PEACE_GRACE_MS / 1000) + " s of the counter reading zero";
    mark(false, "resume_war begins the war", peaceRed);
    return true;
  }
  return true;
}
function guard(now) {
  if (!now) return null;
  if (CAP && Number(now.round) >= CAP) return "cap";
  if (now.over) return null;
  // A cold war is not a stall: no round runs until the counter reads zero and a seat resumes.
  if (now.peace && now.peace.active === true) {
    watchRound = Number(now.round);
    watchAt = Date.now();
    return null;
  }
  const round = Number(now.round);
  if (round !== watchRound) {
    watchRound = round;
    watchAt = Date.now();
    return null;
  }
  // A held clock is not a stall: the player paused it.
  if (now.clock !== "running") {
    watchAt = Date.now();
    return null;
  }
  return Date.now() - watchAt >= STALL_MS ? "stall" : null;
}
function serverState(now) {
  return {
    round: now ? now.round : null,
    clock: now ? now.clock : null,
    over: now ? now.over : null,
    pieces: (now && now.pieces || []).map((p) => ({
      id: p.id, side: p.side, domain: p.domain, kind: p.kind, x: p.x, y: p.y,
      path: Array.isArray(p.path) ? p.path.length : 0,
      fighting: p.fighting ?? null, shots: p.shots ?? 0,
      strength: p.strength, entrenched: Boolean(p.entrenched), pinned: Boolean(p.pinned),
    })),
    capitals: now ? now.capitalList : null,
  };
}
async function dumpStall(now, phase) {
  const id = summary.room;
  const raw = id
    ? await page.evaluate((rid) => fetch("/api/debug/room?id=" + encodeURIComponent(rid))
        .then((r) => (r.ok ? r.json() : { status: r.status, note: "no debug endpoint on this host" }))
        .catch((e) => ({ error: String(e) })), id).catch(() => null)
    : null;
  let shotPath = null;
  try { shotPath = await shot("06-stall-" + phase + "-r" + (now && now.round) + ".png"); } catch { /* the dump matters more */ }
  const payload = {
    at: new Date().toISOString(),
    phase,
    wallMs: Date.now() - timeline.playAt,
    stallMs: STALL_MS,
    client: serverState(now),
    server: raw,
    screenshot: shotPath,
  };
  writeFileSync(path.join(OUT, "stall-" + phase + ".json"), JSON.stringify(payload, null, 2));
  summary.stall = payload;
  console.log("STALL " + JSON.stringify({ phase, round: payload.client.round, clock: payload.client.clock, pieces: payload.client.pieces.length }));
  return payload;
}


try {
  mkdirSync(OUT, { recursive: true });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()));
  summary.version = version;
  mark(Boolean(version && version.short), "live build", version);

  if (!(await page.evaluate(() => Boolean(window.__chq && window.__chq.me())))) {
    const name = "fm" + Date.now().toString(36).slice(-8);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    // PB-424: a live leg registers through the token (server marks is_test); a loopback leg may use
    // the form. No token on a live base throws - it never mints a ranked account.
    const reg = await registerLegAccount(page, { username: name, password, base: BASE, test: Boolean(CAPITAL_SEED) });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    summary.user = name;
    summary.userTest = Boolean(reg.test);
    mark(true, (reg.test ? "registered a live TEST account " : "registered a throwaway user ") + name);
  } else {
    mark(true, "signed in with the browser's session");
  }

  if (await room()) {
    await page.click("#quitBtn");
    await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
  }
  if (CAPITAL_SEED) {
    // The pin rides the SAME wire op the launch form sends; the form carries no seed field because a
    // seed is not player furniture, and the server honours the field only behind the test door.
    await page.evaluate(({ era, seed }) => window.__chq.send({ op: "bot", era, side: "blue", seed }),
      { era: ERA, seed: CAPITAL_SEED });
    await page.waitForFunction((e) => window.__chq.room() && String(window.__chq.room().era) === e, ERA, { timeout: 30000, polling: 100 });
    const seedBack = await page.evaluate(async () => {
      const cur = window.__chq.room();
      if (!cur || !cur.id) return { error: "no room id" };
      const res = await fetch("/api/debug/room?id=" + encodeURIComponent(String(cur.id)));
      if (!res.ok) return { status: res.status, note: "no debug door on this host" };
      const body = await res.json().catch(() => null);
      return { capitalSeed: body && body.capitalSeed !== undefined ? body.capitalSeed : null };
    }).catch((e) => ({ error: String(e) }));
    summary.capitalSeed = seedBack && seedBack.capitalSeed !== undefined ? seedBack.capitalSeed : null;
    mark(Number(summary.capitalSeed) === CAPITAL_SEED,
      "the deal is pinned to the requested seed",
      { requested: CAPITAL_SEED, roomSaid: summary.capitalSeed, read: seedBack });
    console.log("pb717 seed pin r0: requested=" + CAPITAL_SEED + " room=" + summary.capitalSeed);
  } else {
    await page.selectOption('#launch select[name="era"]', ERA);
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click('#launch button[type=submit]');
    await page.waitForFunction((e) => window.__chq.room() && String(window.__chq.room().era) === e, ERA, { timeout: 30000, polling: 100 });
  }
  await page.click("#camFit").catch(() => {});
  let r = await room();
  const you = r.you;
  summary.seat = you;
  summary.room = r.id;
  // PB-717 AC (a), OM 15137 §3: sample the blue land count once per ROUND, r1..r40, in the room's
  // own numbering. The leg's own action loop is wall-clock bound at slow speeds, so the sample cannot
  // ride it (that is how the first cut observed only r2/r3/r11 inside r40). A separate poller reads
  // the same seat frame every 150 ms and records the first reading of each new round; the count only
  // changes at a tick, so a poll anywhere inside the round reads that round's value.
  const landLog = [];
  let landLogRound = -1;
  // PB-721 (PM 15170): PER-DEATH LOG. The arm is an INSTRUMENT: it measures the march, it does not
  // play it better. No escort, no convoy, no wait-to-mass change. The sampler already reads one seat
  // frame per round, so it also keeps the previous round's whole piece map; when a blue piece is
  // missing from the new round, the previous frame supplies a candidate attacker. Every death gets
  // exactly one of THREE tiers, and the tier is printed on the row:
  //   link         - an enemy whose `fighting` field, read the round BEFORE the death, was the
  //                  victim's id (view.mjs:240; set at combat.mjs:677 and cleared at :933 when the
  //                  target dies). This is the only tier that names a shooter as a fact.
  //   guess        - a candidate that is not proven: an adjacent enemy that fired this round, or
  //                  the nearest enemy land piece inside a tank's step budget (6). A tank that
  //                  OVERRUNS has already lost its link by the sampled frame, so its kill lands
  //                  here - as a guess, never as a link.
  //   unattributed - no candidate at all (an air strike is the only attacker that reaches without
  //                  adjacency). The row says so instead of inventing a shooter.
  // Nothing is added to the product: the seat frame already carries every field.
  const pb721 = { round: {}, deaths: [], lostAt: {}, tiers: { link: 0, guess: 0, unattributed: 0 } };
  summary.pb721Deaths = pb721.deaths;
  // PB-726: the shot evidence, sampled from the server's own dump beside the seat (the PB-717
  // contact-poll pattern). `lastShotRound` is projected only by lobby.mjs debugRoom, so the door is
  // OPENCHQ_DEBUG=1 + a test-marked account; when it answers nothing, decideTier claims no guess.
  const shotRounds = new Map();
  const shotDoor = { reads: 0, misses: 0 };
  let prevAll = null;
  const recordDeaths = (now, rn) => {
    const pieces = now.pieces || [];
    if (prevAll) {
      const nowIds = new Set(pieces.map((p) => p.id));
      const before = [...prevAll.values()];
      for (const [id, was] of prevAll) {
        if (was.side !== you || nowIds.has(id)) continue;
        const verdict = decideTier({
          victim: was, before, round: rn, you,
          lastShot: (pid) => (shotRounds.has(pid) ? shotRounds.get(pid) : null),
        });
        const killer = verdict.killer;
        const tier = verdict.tier;
        const after = killer ? pieces.find((p) => p.id === killer.id) : null;
        const row = {
          round: rn, id, kind: was.kind, domain: was.domain, x: was.x, y: was.y,
          strengthBefore: was.strength, strengthAfter: 0,
          by: killer ? killer.id : null, byKind: killer ? killer.kind : null,
          byDomain: killer ? killer.domain : null, byX: killer ? killer.x : null, byY: killer ? killer.y : null,
          byStrengthBefore: killer ? killer.strength : null,
          byStrengthAfter: after ? after.strength : null,
          tier, byLink: tier === "link",
          basis: verdict.basis, byLastShotRound: verdict.byLastShotRound, shotAge: verdict.shotAge,
        };
        pb721.deaths.push(row);
        pb721.tiers[tier] += 1;
        console.log("pb721 death r" + rn + ": " + id + " " + was.kind + " at " + was.x + "," + was.y
          + " str " + row.strengthBefore + " -> " + row.strengthAfter
          + "; by " + (row.by || "(unattributed)") + (row.byKind ? " " + row.byKind : "")
          + (row.by ? " at " + row.byX + "," + row.byY + " str " + row.byStrengthBefore + " -> "
              + (after ? row.byStrengthAfter : "(gone)") : "")
          + " [" + tier + (row.basis ? " " + row.basis : "") + "]"
          + " shot=" + (row.byLastShotRound === null ? "?" : "r" + row.byLastShotRound));
      }
    }
    for (const p of pieces) {
      if (p.side === you && p.domain === "land" && !(p.id in pb721.lostAt)) pb721.lostAt[p.id] = rn;
    }
    pb721.round[rn] = pieces.filter((p) => p.side === you && p.domain === "land").length;
    prevAll = new Map(pieces.map((p) => [p.id, p]));
  };
  const recordLand = (now) => {
    const rn = Number(now && now.round);
    if (!(rn >= 1)) return;
    if (rn <= landLogRound) return; // a stale frame never overwrites a newer round
    landLogRound = rn;
    const mineLand = (now.pieces || []).filter((p) => p.side === you && p.domain === "land").length;
    if (rn <= 40) {
      landLog.push({ round: rn, land: mineLand });
      console.log("pb717 live r" + rn + ": land=" + mineLand);
    }
    recordDeaths(now, rn);
    summary.pb721Land = pb721.round;
    if (rn % 10 === 0 || rn === 2 || rn === 3) console.log("pb721 land r" + rn + ": " + mineLand);
  };
  let samplerStop = false;
  const sampler = (async () => {
    while (!samplerStop) {
      try { const now = await room(); if (now) recordLand(now); } catch { /* a frame mid-reload */ }
      await sleep(150);
    }
  })();
  // PB-726: the shot-round poller, the PB-717 contact-poll shape - a second loop beside the leg,
  // reading the ROOM's own dump (not the seat's filtered frame). A piece's lastShotRound only ever
  // increases, so the map carries the latest value per id and decideTier asks whether it is at or
  // after the round before the death. When the door is shut this loop counts misses and no guess
  // is claimed, which is the honest outcome, not a silent fallback to the cumulative counter.
  const shotPoller = (async () => {
    while (!samplerStop) {
      try {
        if (summary.room) {
          const res = await fetch(BASE + "/api/debug/room?id=" + encodeURIComponent(summary.room), { headers: DEBUG_HEADERS });
          if (res.ok) {
            shotDoor.reads += 1;
            const dump = await res.json();
            for (const piece of dump.pieces || []) {
              const shot = Number(piece.lastShotRound);
              if (!Number.isFinite(shot)) continue;
              const was = shotRounds.get(piece.id);
              if (was === undefined || shot > was) shotRounds.set(piece.id, shot);
            }
          } else {
            shotDoor.misses += 1;
          }
        }
      } catch {
        shotDoor.misses += 1;
      }
      await sleep(250);
    }
  })();
  const capitals = (r.sites || []).filter((s) => Number(s.type) === 1 || Number(s.type) === 2);
  const foeCaps = capitals.filter((c) => c.owner && c.owner !== you);
  summary.capitalSet = capitals.map((c) => ({ name: c.name, x: c.x, y: c.y, owner: c.owner }));
  // Baseline for --trace: the owners at round 0, before the clock runs.
  traceStep(r);
  mark(capitals.length > 0 && foeCaps.length > 0, "the room names the era's capitals and which are enemy-held", { size: capitals.length, enemy: foeCaps.map((c) => c.name) });
  if (!foeCaps.length) throw new Error("no enemy-held capital in the room view");

  // T-012 AC7: the round-0 capital list, as the page draws it. The War panel prints the server's
  // `capitalList` - name and holder per capital - so this screenshot is the page's answer, not the
  // harness restating what it read from the socket.
  await page.click('#nav button[data-dialog="war"]').catch(() => {});
  await sleep(350);
  const roundZeroText = await page.evaluate(() => ((document.querySelector("#dialogBody") || {}).textContent || "").replace(/\s+/g, " ").trim());
  summary.roundZeroPanel = roundZeroText;
  await shot("00-capitals-round0.png");
  const panelNames = capitals.map((c) => c.name);
  mark(panelNames.every((n) => roundZeroText.includes(n + " — " + (capitals.find((c) => c.name === n).owner || "neutral"))),
    "the War panel lists every round-0 capital with the server's holder", roundZeroText);
  await page.keyboard.press("Escape").catch(() => {});
  await sleep(150);

  const speedRead = await setSpeed(WANT_SPEED);
  mark(Number(speedRead.speed) === WANT_SPEED, "speed set", speedRead);

  await clockIs("held");
  // The enemy column marches at our seat capital; the intercept is the midpoint of the two seat
  // capitals, on the line of march and open ground. Which piece goes is the roster's answer, not
  // "the first land piece": PB-638 AC (b) makes the choice side + domain + a target the server
  // ACCEPTS for that piece, nearest first, so an era whose roster opens with a tank or a distant
  // garrison still sends a unit that can actually be given that destination.
  const coldWar = Boolean(r.peace && r.peace.active === true);
  const foeSeat = r.capitals[you === "blue" ? "red" : "blue"];
  const ownSeat = r.capitals[you];
  const wrapX = (x) => ((x % 320) + 320) % 320;
  const land = (r.pieces || []).filter((p) => p.side === you && p.domain === "land");
  let intercept = foeSeat && ownSeat
    ? { x: wrapX(Math.round((ownSeat.x + foeSeat.x) / 2)), y: Math.round((ownSeat.y + foeSeat.y) / 2) }
    : land.length ? { x: wrapX(land[0].x + 30), y: land[0].y } : null;
  let opening = null;
  let ordered = { ok: false, why: "no land piece in the seat view" };
  const tried = [];
  const byReach = land.map((p) => ({ p, d: dist(p, intercept) })).sort((a, b) => a.d - b.d);
  for (const cand of (WAVES ? [] : byReach.slice(0, 6))) {
    opening = cand.p;
    // A cold war changes the GESTURE, not the goal: at peace the same cell is a starting
    // destination (PB-245b), stored now and marched when the war begins.
    const sendOpening = (cell) => (coldWar ? armDestination(opening.id, cell) : orderTo(opening.id, cell));
    ordered = await sendOpening(intercept);
    tried.push({ piece: opening.id, d: cand.d, ok: ordered.ok, why: ordered.ok ? "" : ordered.why || "" });
    if (ordered.ok) break;
    if (ownSeat) {
      // fall back to a cell 6 east of the seat, still short of the enemy column, for THIS piece
      const near = { x: wrapX(ownSeat.x + 6), y: ownSeat.y };
      ordered = await sendOpening(near);
      tried[tried.length - 1].fallback = ordered.ok;
      if (ordered.ok) { intercept = near; break; }
    }
  }
  if (!opening && land.length) opening = land[0];
  const openLabel = coldWar
    ? "the opening piece was given a starting destination in the cold war"
    : "opening infantry ordered onto the enemy column's line of march";
  if (WAVES) {
    na(openLabel, "--waves sends no opening piece: the wave arm stages from the deal, as the probe does");
  } else if (!opening && coldWar) {
    // 2023 opens with no blue land piece at round 0 (PB-633), so there is no piece this arm can
    // order; the era's opening is measured by the seat figures, not by a starting destination.
    na(openLabel, "no land piece in the seat view: era " + ERA + " fields none at round 0 (PB-633)");
  } else {
    mark(ordered.ok, openLabel,
      { piece: opening && opening.id, to: intercept, coldWar, tried, note: ordered.note || ordered.why, destination: ordered.dest || null });
  }

  // One tank beside each enemy-held capital, bought now or as income allows later.
  const tanks = {};
  // OM 15151 §3(a): the wave-buy's round, held here so phase 2 can take the first body at r0 (below)
  // and the poll loop cannot buy a second time in the same round.
  let lastWaveBuyRound = null;
  for (const cap of foeCaps) {
    const unit = await buyNear("tank", cap, 4);
    if (unit) tanks[cap.name] = unit.id;
    console.log("buy near " + cap.name + ": " + (unit ? unit.id + "@" + unit.x + "," + unit.y + " (d=" + dist(unit, cap) + (unit.transport ? ", cargo" : "") + ")" : "none yet"));
  }
  mark(Object.keys(tanks).length > 0, "a tank bought beside an enemy capital", tanks);
  await clockIs("held");
  await shot("01-match-open.png");
  mark(await clockIs("running"), "clock running");
  timeline.playAt = Date.now();

  // ---- phase 1: contact ----------------------------------------------------
  const deadline = Date.now() + MAX_MS;
  let contact = false;
  let lastBuyTry = 0;
  let lastBuyRound = null;
  while (!WAVES && Date.now() < deadline && !contact) {
    const now = await room();
    if (!now) break;
    if (now.over) break;
    if (await peaceStep(now, "contact")) { cadenceStep(now); await sleep(400); continue; }
    const g = guard(now);
    if (g === "cap") { capped = true; break; }
    if (g === "stall") { stall = await dumpStall(now, "contact"); break; }
    cadenceStep(now);
    traceStep(now);
    // --trace also names where the seat's own pieces stand each poll: a capture is attributed to
    // the pieces the poll finds on the cell, and at speed 6 the poll can be a round late, so the
    // positions are what tell a walk from a jump.
    if (TRACE) console.log("PIECES " + JSON.stringify((now.pieces || []).filter((p) => p.side === you).map((p) => [p.id, p.x, p.y, p.kind])));
    contact = (now.pieces || []).some((p) => p.side === you && p.fighting);
    if (!contact) {
      // keep one attacker per capital available while we wait - at most once every 4 ROUNDS (a
      // wall-clock retry fired ~7x more often per round at speed 1 than at speed 6), and only
      // for a capital that has no attacker yet
      if (lastBuyRound === null || Number(now.round) - lastBuyRound >= 4) {
        lastBuyRound = Number(now.round);
        for (const cap of foeCaps) {
          if (tanks[cap.name]) continue;
          const unit = await buyNear("tank", cap, 4);
          if (unit) tanks[cap.name] = unit.id;
        }
      }
    }
    await sleep(400);
  }
  timeline.firstContact = (await room()).round;
  timeline.contactWallMs = Date.now() - timeline.playAt;
  if (GATE === "none") {
    // --gate none is the buys-only control leg: nothing is ordered into contact, so the contact arm
    // is not run (PM 14211 §1(b)).
    na("first contact, driven by an order", "--gate none runs no contact phase");
  } else if (WAVES) {
    na("first contact, driven by an order", "--waves runs no contact phase (stages at the deal)");
  } else {
    mark(contact, "first contact, driven by an order", { round: timeline.firstContact, wallMs: timeline.contactWallMs });
  }
  await shot("02-first-contact.png");

  // ---- PB-652: the escort arm, on the running clock before the attack phase ---------------
  if (ESCORT_ARM && !capped && !stall && !NO_ORDERS && !(await room()).over) {
    await escortArm();
  }

  // ---- phase 2: take the capitals -----------------------------------------
  // Every red capital a piece cannot be ROUTED to is kept here with the server's own sentence.
  // That map is what spends the pool on a buyNear tank beside it and what the summary line says.
  const unrouted = new Map();
  const routeFacts = [];
  // PB-717 (OM 15089 §2): the re-aim's staging target is a PLACE, not one cell. Every idle piece
  // goes to the nearest FREE cell on the ring three out from the capital, nearest its own position
  // first. Ordering the whole column at one cell (180,25) is what left nineteen of twenty pieces
  // pointed at a cell a column-mate already held - the engine's own refusal is "Another piece holds
  // that cell (Tank 1)" - so the gate never counted four pieces inside seven and no commit fired in
  // 258 rounds on either live leg.
  const RING = 3;
  // PB-717 (OM 15122 §2): a refused rally cell is REMEMBERED. The retask re-aims every idle piece
  // every three rounds; before this the same refused cell was asked again and again (select, preview,
  // click). Keyed piece@cell, so a cell the engine accepted for one piece is still tried for another,
  // and a fresh ring cell is still tried after a refusal.
  const refusedRally = new Map(); // piece id -> Set("x,y")
  const refusedAt = (id, cell) => (refusedRally.get(id) || new Set()).has(cell.x + "," + cell.y);
  const rememberRefusal = (id, cell) => {
    if (!refusedRally.has(id)) refusedRally.set(id, new Set());
    refusedRally.get(id).add(cell.x + "," + cell.y);
  };
  const ringCells = (cap, from) => {
    const out = [];
    for (let dy = -RING; dy <= RING; dy++) {
      for (let dx = -RING; dx <= RING; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== RING) continue;
        const x = ((Number(cap.x) + dx) % 320 + 320) % 320;
        const y = Number(cap.y) + dy;
        if (y < 0 || y > 135) continue;
        out.push({ x, y, d: Math.max(Math.abs(Number(from.x) - x), Math.abs(Number(from.y) - y)) });
      }
    }
    return out.sort((a, b) => a.d - b.d);
  };
  const takenBy = (now, except) => new Set((now.pieces || [])
    .filter((p) => p.domain === "land" && p.id !== except)
    .map((p) => Number(p.x) + "," + Number(p.y)));
  const stageWave = async (now, cap, pieces) => {
    const sent = [];
    for (const piece of pieces) {
      if (Math.max(Math.abs(Number(piece.x) - Number(cap.x)), Math.abs(Number(piece.y) - Number(cap.y))) <= 7) continue;
      const taken = takenBy(now, piece.id);
      for (const cell of ringCells(cap, piece)) {
        if (taken.has(Number(cell.x) + "," + Number(cell.y))) continue;
        if (refusedAt(piece.id, cell)) continue;
        const r = WAVES ? await fastOrderTo(piece.id, cell) : await orderTo(piece.id, { x: cell.x, y: cell.y });
        if (r && r.ok) { sent.push({ piece: piece.id, to: cell.x + "," + cell.y }); break; }
        if (r && r.refused) rememberRefusal(piece.id, cell);
      }
    }
    return sent;
  };
  // The purse is spent every retask while a red capital stands: a tank whenever it covers one, else
  // infantry, at the nearest legal cell (buyNear's own standoff >= 4 sort, which for an enemy capital
  // is 15-16 out because the ground within 4 is the enemy's - Manual p.31, and not a relocation bug).
  const waveBuys = [];
  const pb717Commits = [];
  const waveBuy = async (now, cap) => {
    const inField = (now.pieces || []).filter((p) => p.side === you && p.domain === "land").length;
    if (inField >= 20) return null;
    for (const kind of ["tank", "infantry"]) {
      // PB-717 (OM 15122 §2): the buy is gated on the seat's own purse against the shop's own price
      // - the two numbers the page's Buy table greys the row out on. A click the server will refuse
      // costs the ack wait and buys nothing (the PB-717 first cut measured 15 s a pass).
      const gate = canAffordBuy(now.shop, now.seat, kind);
      if (!gate.ok) {
        // OM 15137 §3 diagnostic: say WHY the wave did not buy, so a reader can tell a purse
        // refusal from a shop row the page greys out.
        console.log("pb717 wave-gate r" + now.round + ": " + kind + " " + gate.why
          + " price=" + gate.price + " cash=" + gate.cash);
        continue;
      }
      const unit = await buyNear(kind, cap, 4);
      if (!unit) { console.log("pb717 wave-gate r" + now.round + ": " + kind + " purse ok, buyNear null"); continue; }
      // PB-720: buyNear answers with OUR new piece by owner now, so there is no second read of the
      // room to correct it. `buyNearSaid` is kept in the row for the record: it must equal `id`, and
      // the 1986 leg's first cut logged `bought red:open:tank:4@177,30` when it did not.
      const rec = { round: now.round, kind, id: unit.id, at: unit.x + "," + unit.y,
        d: dist(unit, cap), inField, buyNearSaid: unit.id };
      waveBuys.push(rec);
      console.log("pb717 wave-buy r" + now.round + ": " + rec.id + "@" + rec.at
        + " (d=" + rec.d + ", " + inField + " land in the field)");
      return rec;
    }
    return null;
  };
  if (GATE === "contact" && !NO_ORDERS && !capped && !stall) {
    if (WAVES) {
      // The probe resumes the war BEFORE it stages (dealt() -> resumeWar -> stage). A walk order is
      // refused by the page while the peace stands (askRoute returns early atPeace, PB-245b), so a
      // live wave leg that stages during the cold war pays the ack wait on every ring cell for
      // nothing: measured at seed 57, speed 1 - fifteen pieces, six minutes, no orders.
      let peacePolls = 0;
      for (let i = 0; i < 900; i += 1) {
        const nowp = await room();
        if (!nowp) break;
        if (!(await peaceStep(nowp, "attack"))) break;
        peacePolls += 1;
        await sleep(400);
      }
      console.log("pb717 waves: cold war closed before staging (" + peacePolls + " peace polls)");
    }
    await clockIs("held");
    for (const cap of foeCaps) {
      if (!tanks[cap.name]) {
        const unit = await buyNear("tank", cap, 4);
        if (unit) tanks[cap.name] = unit.id;
      }
    }
    const mine = (await room()).pieces.filter((p) => p.side === you && p.domain === "land");
    const STAGED = coldWar && ERA === "1986" && foeCaps.length === 1;
    if (STAGED) {
      const cap = foeCaps[0];
      const staged = await stageWave(await room(), cap, mine);
      routeFacts.push(...staged.map((s) => ({ piece: s.piece, staged: s.to, ok: true })));
      console.log("pb717 staging: " + mine.length + " land pieces, " + staged.length
        + " sent into the 3-ring around " + cap.name);
      // OM 15151 §3(a): the probe's arm buys its first body at round 0, before any round runs. The
      // leg's wave-buy used to race the resume - it fired at r0 or r1 depending on whether the poll
      // loop reached the round before the clock advanced - and the same literal produced two tables
      // (7 of 40 over 1 with the buy at r0, 13 of 40 with it at r1). The first body is bought here,
      // with the clock still held, so both arms open on the same round with the same body count.
      const nowW = await room();
      const firstWave = await waveBuy(nowW, cap);
      if (firstWave) lastWaveBuyRound = Number(nowW.round ?? 0);
      console.log("pb717 first wave-buy r" + (nowW.round ?? "?") + ": "
        + (firstWave ? firstWave.id + "@" + firstWave.at : "none (purse or readiness)"));
    } else {
      for (const piece of mine) {
        const r = await orderFirstRouted(piece.id, foeCaps);
        routeFacts.push({ piece: piece.id, ...r });
        if (!r.ok) for (const t of r.tried) if (t.refused) unrouted.set(t.capital, t.why);
      }
    }
    // A capital nobody has a land route to still gets a unit standing beside it: the march cannot
    // reach it, so the answer is a fresh buyNear tank at the nearest cell the mask allows.
    for (const cap of foeCaps) {
      if (!unrouted.has(cap.name) || tanks[cap.name]) continue;
      const unit = await buyNear("tank", cap, 4);
      if (unit) tanks[cap.name] = unit.id;
    }
    mark(await clockIs("running"), "clock running for the attack");
  }

  // ---- phase 3: capture and end -------------------------------------------
  // The first capture can land during phase 2 (the tanks are already ordered at the capitals), so
  // the trace - polled from round 0 - is the authority on when and where. The poll loop below only
  // sees what changes after it starts; reading the trace keeps a cap that fell at r21 from being
  // reported as "none".
  if (!timeline.firstCapture) {
    const capIds = new Set(capitals.map((c) => Number(c.id)));
    const hit = traceLog.find((e) => capIds.has(Number(e.id)) && e.to === you);
    if (hit) {
      timeline.firstCapture = hit.round;
      timeline.captureSite = hit.name;
      timeline.captureFromTrace = true;
    }
  }
  // The capture is read off the room's own site owners, not off a log line: the capital rows are in
  // the seat view, so a capital that flips to us is the fact the win check just read.
  const owners = new Map((await room()).sites.filter((s) => Number(s.type) === 1 || Number(s.type) === 2).map((s) => [s.name, s.owner]));
  // The re-task cadence is the ROUND, not the poll. The poll interval is wall clock, so a
  // tick-based cadence re-tasked roughly eight times more often per round at speed 1 than at
  // speed 6: the two speeds were playing different matches instead of one match at two paces,
  // and the s1 leg could stall the march by re-pointing every piece before it had walked.
  let lastRetaskRound = null;
  // `lastWaveBuyRound` is declared in phase 2 (the wave arm takes its first body at r0, below).
  // PB-717 AC (a): the LIVE blue land count per round is the sampler's series (r1..r40), printed as
  // `pb717 live r<n>: land=<count>` in the room's own numbering.
  // PB-717 / OM 15130 §2: the room's own deal seed (PB-650 capitalSeed), printed once so a probe
  // run can pin PROBE_SEED to the board this leg actually played. Without it the comparison is
  // two deals that happen to agree, which is not the ruling's comparison.
  let seedPrinted = false;
  while (!capped && !stall && Date.now() < deadline) {
    const now = await room();
    if (!now) break;
    if (coldWar && ERA === "1986" && !seedPrinted) {
      seedPrinted = true;
      if (CAPITAL_SEED) {
        console.log("pb717 seed pinned r0: requested=" + CAPITAL_SEED + " room=" + summary.capitalSeed);
      } else {
        // Measured: the seat frame does not project the deal seed (PB-650 keeps capitalSeed on the
        // debug door, and /api/matches lists only finished films), so an UNPINNED live leg cannot
        // read back the board it played. The pin is the TEST DOOR below; say so rather than print
        // nothing, so a reader can see the deal was not pinned.
        console.log("pb717 seed unavailable: the seat frame carries no capitalSeed "
          + "(debug door only); pin the deal with OPENCHQ_TEST_TOKEN + a marked account + seed on the bot op");
      }
    }
    if (await peaceStep(now, "attack")) { cadenceStep(now); await sleep(400); continue; }
    const g = guard(now);
    if (g === "cap") { capped = true; break; }
    if (g === "stall") { stall = await dumpStall(now, "attack"); break; }
    cadenceStep(now);
    traceStep(now);
    if (TRACE) console.log("PIECES " + now.round + " " + JSON.stringify((now.pieces || []).filter((p) => p.side === you).map((p) => [p.id, p.x, p.y, p.kind])));
    for (const site of now.sites || []) {
      if (!(Number(site.type) === 1 || Number(site.type) === 2)) continue;
      const was = owners.get(site.name);
      if (was !== site.owner) {
        owners.set(site.name, site.owner);
        if (site.owner === you && !timeline.firstCapture) {
          timeline.firstCapture = now.round;
          timeline.captureWallMs = Date.now() - timeline.playAt;
          timeline.captureSite = site.name;
          captureShot = await shot("03-first-capture.png");
        }
      }
    }
    if (now.over) {
      timeline.end = now.round;
      timeline.endWallMs = Date.now() - timeline.playAt;
      summary.winner = now.winner;
      // T-012: the end screen's own reason and capital list, off the live server.
      summary.result = now.result || null;
      summary.endNote = now.note || "";
      endShot = await shot("04-end-screen.png");
      await page.click('#nav button[data-dialog="war"]').catch(() => {});
      await sleep(350);
      summary.endPanel = await page.evaluate(() => ((document.querySelector("#dialogBody") || {}).textContent || "").replace(/\s+/g, " ").trim());
      await shot("05-end-capitals.png");
      await page.keyboard.press("Escape").catch(() => {});
      break;
    }
    // PB-717 §2: "every round the purse allows" - the buy is per ROUND, not per retask. On the
    // 3-round retask cadence the seat replaced its losses one for one and never gathered a second
    // body inside seven (the first live leg: 3-4 blue land from r30 to r57, one buy per retask).
    if (!NO_ORDERS && coldWar && ERA === "1986" && lastWaveBuyRound !== Number(now.round)) {
      const oneRed = (now.sites || []).filter((s) => (Number(s.type) === 1 || Number(s.type) === 2) && s.owner !== you);
      if (oneRed.length === 1) {
        lastWaveBuyRound = Number(now.round);
        await waveBuy(now, oneRed[0]);
      }
    }
    // retry buys while income arrives, and re-order an idle piece whose capital is still red
    if (!NO_ORDERS && (lastRetaskRound === null || Number(now.round) - lastRetaskRound >= 3)) {
      lastRetaskRound = Number(now.round);
      const reds = (now.sites || []).filter((s) => (Number(s.type) === 1 || Number(s.type) === 2) && s.owner !== you);
      if (reds.length) {
        const idle = (now.pieces || []).filter((p) => p.side === you && p.domain === "land" && !(p.path || []).length && !p.fighting);
        const WAVES = coldWar && ERA === "1986" && reds.length === 1;
        if (WAVES) {
          // PB-717 §2: waves, not a one-shot r0 buy. Stage into the 3-ring, and the unchanged
          // near7 >= 4 gate opens the commit: every idle piece ordered at the capital in ONE pass.
          const cap = reds[0];
          const near = (now.pieces || []).filter((p) => p.side === you && p.domain === "land"
            && Math.max(Math.abs(Number(p.x) - Number(cap.x)), Math.abs(Number(p.y) - Number(cap.y))) <= 7);
          if (near.length >= 4) {
            let ordered = 0;
            for (const piece of idle) {
              const r = WAVES ? await fastOrderTo(piece.id, reds[0]) : await orderFirstRouted(piece.id, reds);
              routeFacts.push({ piece: piece.id, round: now.round, ...r });
              if (r.ok) ordered += 1;
              else for (const t of (r.tried || [])) if (t.refused) unrouted.set(t.capital, t.why);
            }
            if (ordered > 0) {
              pb717Commits.push({ round: now.round, near: near.length, ordered, land: (now.pieces || []).filter((p) => p.side === you && p.domain === "land").length });
              console.log("pb717 commit at r" + now.round + ": " + near.length + " pieces within 7 of " + cap.name
                + ", " + ordered + " of " + idle.length + " idle ordered in one pass");
            }
          } else {
            const staged = await stageWave(now, cap, idle);
            console.log("pb717 stage r" + now.round + ": " + near.length + " within 7 of " + cap.name
              + ", " + idle.length + " idle, " + staged.length + " sent into the 3-ring");
          }
        } else {
          for (const piece of idle.slice(0, 2)) {
            const r = await orderFirstRouted(piece.id, reds);
            routeFacts.push({ piece: piece.id, round: now.round, ...r });
            if (!r.ok) for (const t of r.tried) if (t.refused) unrouted.set(t.capital, t.why);
            else unrouted.delete(r.capital);
          }
          for (const cap of reds) {
            if (!unrouted.has(cap.name) && tanks[cap.name]) continue;
            const unit = await buyNear("tank", cap, 4);
            if (unit) tanks[cap.name] = unit.id;
          }
        }
      }
    }
    await sleep(150);
  }
  samplerStop = true;
  await sampler.catch(() => {});
  await shotPoller.catch(() => {});
  const final = await room();
  if (final) recordLand(final); // the cap break happens before the sampler sees the last round
  // PB-721 (PM 15170): THE DEATH TABLE. One block, printed after the match - count, tier split
  // (a guess is counted as a guess, never folded into the links), and the top kill cells by blue
  // deaths. Written to summary as well, so the census is machine-readable and not only printed.
  {
    const cells = new Map();
    const killers = new Map();
    for (const d of pb721.deaths) {
      const cell = d.x + "," + d.y;
      cells.set(cell, (cells.get(cell) || 0) + 1);
      if (d.by) {
        const who = d.by + " " + (d.byKind || "") + " at " + d.byX + "," + d.byY;
        killers.set(who, (killers.get(who) || 0) + 1);
      }
    }
    const top = [...cells.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
    const topKillers = [...killers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    summary.pb721DeathTable = {
      count: pb721.deaths.length,
      tiers: { ...pb721.tiers },
      topKillCells: top.map(([cell, n]) => ({ cell, n })),
      topKillers: topKillers.map(([who, n]) => ({ who: who.trim(), n })),
      firstRound: pb721.deaths.length ? pb721.deaths[0].round : null,
      lastRound: pb721.deaths.length ? pb721.deaths[pb721.deaths.length - 1].round : null,
    };
    console.log("pb721 death-table count=" + pb721.deaths.length
      + " link=" + pb721.tiers.link + " guess=" + pb721.tiers.guess
      + " unattributed=" + pb721.tiers.unattributed);
    console.log("pb721 death-table top-kill-cells "
      + (top.length ? top.map(([cell, n]) => cell + " x" + n).join(", ") : "none"));
    console.log("pb721 death-table top-killers "
      + (topKillers.length ? topKillers.map(([who, n]) => who.trim() + " x" + n).join(", ") : "none"));
  }
  // PB-726 (PM 15187 REFILL): the AC as a row, over the finished table. Every guess must name a
  // shot at or after the round before the death, and no tier is promoted - the audit re-derives
  // both from the rows the leg printed, so a rule that drifts reds the leg instead of the reader.
  {
    const violations = auditGuessRows(pb721.deaths);
    const guesses = pb721.deaths.filter((d) => d.tier === "guess");
    const ages = guesses.map((d) => Number(d.shotAge)).filter((n) => Number.isFinite(n));
    const maxAge = ages.length ? Math.max(...ages) : null;
    summary.pb726 = {
      tiers: { ...pb721.tiers }, violations, maxShotAge: maxAge,
      debugShotReads: shotDoor.reads, debugShotMisses: shotDoor.misses,
    };
    console.log("pb726 tier-audit link=" + pb721.tiers.link + " guess=" + pb721.tiers.guess
      + " unattributed=" + pb721.tiers.unattributed + " violations=" + violations.length
      + " maxShotAge=" + (maxAge === null ? "n/a" : maxAge)
      + " shotDoor reads=" + shotDoor.reads + " misses=" + shotDoor.misses);
    for (const v of violations) console.log("pb726 VIOLATION " + v);
    mark(violations.length === 0, "pb726 every guess fired on the round before the death or later",
      { guess: pb721.tiers.guess, link: pb721.tiers.link, maxShotAge: maxAge, violations });
    if (!shotDoor.reads && guesses.length === 0) {
      na("pb726 shot evidence", "the debug shot door answered 0 times, so the leg claimed no guess");
    }
  }
  summary.timeline = timeline;
  summary.captures = final ? (final.sites || []).filter((s) => Number(s.type) === 1 || Number(s.type) === 2).map((s) => `${s.name}:${s.owner}`) : [];
  summary.over = Boolean(final && final.over);
  summary.winner = final && final.winner;
  summary.trace = traceLog;
  summary.wallMs = Date.now() - t0;
  summary.cap = CAP || null;
  summary.capped = capped;
  summary.stall = stall || null;
  summary.endRound = final ? final.round : null;
  summary.cadence = cadenceRate();
  summary.cadenceSamples = cadence.length;
  // AC (b)/(d): the commit lines and the wave buys, in the summary a reader can parse.
  summary.pb717Commits = pb717Commits;
  summary.pb717FirstCommitRound = pb717Commits.length ? pb717Commits[0].round : null;
  summary.waveBuys = waveBuys;
  // PB-717 OM 15151 §3: the per-attempt buy log, and the census the ruling asks for - applied and
  // refused COUNTS BY REASON (the server's own sentence, not a bucket this leg invented).
  summary.buyAttempts = buyAttempts;
  const buyCensus = { applied: 0, refused: 0, byReason: {}, unsent: {} };
  for (const a of buyAttempts) {
    if (a.outcome === "applied") { buyCensus.applied += 1; continue; }
    if (a.outcome === "refused") {
      buyCensus.refused += 1;
      const why = a.reply || "(no sentence)";
      buyCensus.byReason[why] = (buyCensus.byReason[why] || 0) + 1;
      continue;
    }
    buyCensus.unsent[a.outcome] = (buyCensus.unsent[a.outcome] || 0) + 1;
  }
  summary.buyCensus = buyCensus;
  console.log("pb717 buy-census " + JSON.stringify(buyCensus));
  // PB-717 AC (a): the live series the probe is compared against, round for round.
  summary.blueLandPerRound = landLog;

  // --- the before/after comparison, in the shape AC4 asks for -----------------
  // First contact round, every capital that changed hands and when, and the holder of each
  // capital after each change: the same three readings taken on both legs.
  const isCapital = (e) => Number(e.type) === 1 || Number(e.type) === 2;
  summary.capitalTimeline = traceLog.filter(isCapital)
    .map((e) => ({ round: e.round, name: e.name, from: e.from, to: e.to, by: e.by }));
  summary.captureRounds = summary.capitalTimeline.filter((e) => e.to === you);
  const start = (summary.capitalSet || []).map((c) => ({ name: c.name, owner: c.owner }));
  const ownersAt = new Map(start.map((c) => [c.name, c.owner]));
  const series = [];
  const countOwners = (round) => {
    const tally = { blue: 0, red: 0, null: 0 };
    for (const c of start) tally[ownersAt.get(c.name) ?? "null"] = (tally[ownersAt.get(c.name) ?? "null"] || 0) + 1;
    series.push({ round, ...tally, holders: start.map((c) => `${c.name}:${ownersAt.get(c.name) ?? "none"}`) });
  };
  countOwners(0);
  for (const e of summary.capitalTimeline) {
    if (!ownersAt.has(e.name)) continue;
    ownersAt.set(e.name, e.to);
    countOwners(e.round);
  }
  // PB-640 D re-cut (PM 14214): every row above is a CHANGE, so without a closing row the last row
  // is the last change, not the end - a reader took r104 as the end of a leg that ended at r624 and
  // dated the holders wrong. Close the series with the end round, re-counted from the same owner
  // map, so the last row IS the end.
  if (summary.endRound !== null && summary.endRound !== undefined &&
      (!series.length || Number(series[series.length - 1].round) !== Number(summary.endRound))) {
    countOwners(summary.endRound);
  }
  summary.capitalHoldSeries = series;
  summary.holderAtEnd = series.length ? series[series.length - 1] : null;
  summary.firstContactRound = timeline.firstContact;
  summary.capturesByRound = summary.captureRounds.map((e) => `${e.name}@r${e.round}`);

  // PB-640 (PM 13893 + frodo's pb640-requirement.md): ONE sentence that names the end, EVERY
  // red-held capital by name, and the p.21 refusal for the capital the arm could not route a land
  // piece to - with the path cost the server itself quotes. A red capital then cannot be read as
  // a win or as a blue capture, and a refusal is a recorded reason rather than a stall.
  const heldBy = (who) => summary.captures.filter((c) => String(c).endsWith(":" + who)).map((c) => String(c).split(":")[0]);
  const redHeld = summary.captures.filter((c) => !String(c).endsWith(":" + you)).map((c) => String(c).split(":")[0]);
  const endWord = summary.over
    ? (final && final.winner === you ? "capital win" : "loss to " + ((final && final.winner) || "?"))
    : (capped ? "cap" : "no end");
  const refusals = [...unrouted.entries()]
    .filter(([name]) => redHeld.includes(name))
    .map(([name, why]) => name + ":red, " + why);
  summary.unrouted = Object.fromEntries(unrouted);
  summary.routeFacts = routeFacts;
  summary.summaryLine =
    ERA + ": " + endWord + " at r" + summary.endRound +
    ", capitals held {" + heldBy(you).join(", ") + "}" +
    (refusals.length
      ? ", " + refusals.join("; ") + " - taken by transport / bought beside it through buyNear"
      : ", no red capitals");
  console.log("SUMMARY " + summary.summaryLine);

  if (stall) {
    mark(false, "rounds kept advancing (no stall)", {
      round: stall.client.round, clock: stall.client.clock, dump: path.join(OUT, "stall-" + stall.phase + ".json"),
    });
  } else {
    mark(true, "rounds kept advancing (no stall)", { round: summary.endRound, capped, cap: CAP || null });
  }
  if (peaceRed) {
    mark(false, "the cold war was read, not called a stall", peaceRed);
  } else if (coldWar && !summary.peace) {
    // The room said it opened at peace and this leg never read the counter: the arm is missing, not
    // the peace. This is the row a mutant that removes the peace step has to red.
    mark(false, "the cold war was read, not called a stall",
      "the room opened at " + ((r.peace && r.peace.label) || "mandatory peace") + " and the leg never read the counter");
  } else {
    mark(true, "the cold war was read, not called a stall",
      summary.peace
        ? { secondsAtOpen: summary.peace.secondsAtOpen, coldWar: summary.peace.coldWar, closedAfterMs: summary.peace.closedAfterMs ?? null }
        : "no mandatory peace at this era's open");
  }
  if (capped) {
    // A cap is a data point: the same cap on both legs is the comparison. "none by cap" is a
    // reading, not a failure, and the leg is only red if the clock froze (the stall row above).
    mark(true, "the leg ran to the round cap",
      { cap: CAP, round: summary.endRound, winner: summary.winner || "none by cap", captures: summary.capturesByRound });
  } else {
    // PB-715: these two rows asked a 1986 leg for something its own arm cannot deliver, and the
    // record is that they red on the PARENT of the change that surfaced them (52f27bf: no end at
    // r152; the same two rows) as well as at speed 6 (no end at r1265) - so this is not a round cap
    // and not a regression, and the rows are NOT loosened here. What they grade is a CAPITAL
    // ("a city capture" means type 1/2; the 1986 leg does take cities - Beijing r9, Berlin r60 on
    // 52f27bf). A capital is a different fight: an era that opens in the cold war (1986: 2:00) has
    // its opponent buy during that window, and the served room's own log shows the buy that lands
    // ON the enemy capital (`bot <room> r1 buy infantry at 183,25`, Moscow's cell). A held capital
    // does not fall to one arriving piece - web/test/nodes/t015_capital.mjs arm 1 (a lone tank vs a
    // dug-in 100-strength garrison: the tank dies and the capital stays red) beside arm 2 (an
    // undefended capital still falls on arrival), and docs/re/AI.md 8 for the garrison staying put
    // (measured, `duel-original.txt`). The leg's arm buys exactly one tank and marches the opening
    // pieces one at a time, so red's column - not the clock - is what ends it: the speed-6 trace
    // shows 15 blue land pieces at r2, 12 at r8, 7 at r14, 3 at r20, 1 at r82 and 0 from r132. tests/e2e/pb715-garrison-probe.mjs
    // reproduces it with no browser: the same arm wins at r44 with an empty deal and never wins in
    // 400 rounds once the bot's deal-time buys run. A 1986 end row therefore needs a re-aim (blue
    // spending the cold war and massing at the capital), not a longer cap.
    mark(Boolean(timeline.firstCapture), "a city capture happened", { round: timeline.firstCapture, site: timeline.captureSite, capitalRow: true, coldWar: Boolean(summary.peace && summary.peace.coldWar) });
    mark(Boolean(final && final.over), "the match reached a game end", { round: final && final.round, winner: final && final.winner, capitalOwners: summary.captures, capitalRow: true, coldWar: Boolean(summary.peace && summary.peace.coldWar) });
  }
  mark(errors.length === 0, "no page error during the match", errors.slice(0, 3));
  // T-012: when the match ended by capitals, the live page must name the capital that fell last,
  // and that name must be the last capital transition the trace recorded.
  if (summary.over) {
    const result = summary.result || null;
    const lastTrace = [...traceLog].reverse().find((e) =>
      (Number(e.type) === 1 || Number(e.type) === 2) && e.to === summary.winner);
    const named = Boolean(result && result.reason === "capitals" && result.lastCapital && result.lastCapital.name);
    mark(named, "the end screen names the capital that decided the match", result && result.lastCapital);
    if (named && lastTrace) {
      mark(result.lastCapital.name === lastTrace.name,
        "the named capital is the last one the trace saw change hands",
        { named: result.lastCapital.name, traced: lastTrace.name, round: lastTrace.round });
    }
    const listed = Boolean(result && Array.isArray(result.capitals) && result.capitals.length === capitals.length);
    mark(listed, "the result lists the era's whole capital set", result && result.capitals);
    // The reason sentence is the server's; which ELEMENT carries it is the page's business. On a
    // capital win the board note can still hold the last control line while the War panel and the
    // result line carry the sentence, so the witness is whichever of the two holds it.
    const reasonNote = /fell last|fell at round/.test(summary.endNote || "") ? summary.endNote : (summary.endPanel || "");
    mark(/fell last|fell at round/.test(reasonNote),
      "the server's end note carries the reason", String(reasonNote).slice(0, 240));
  }
} catch (err) {
  mark(false, "run threw", String(err && err.message ? err.message : err));
  summary.error = String(err && err.stack ? err.stack : err);
} finally {
  summary.rows = rows;
  summary.failed = rows.filter((x) => !x.ok && !x.na).length;
  summary.skipped = rows.filter((x) => x.na).length;
  summary.endedAt = new Date().toISOString();
  writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  console.log("summary " + path.join(OUT, "summary.json"));
  console.log((summary.failed === 0 ? "FULL_MATCH_OK" : "FULL_MATCH_FAILED rows=" + summary.failed) +
    (summary.skipped ? " skipped=" + summary.skipped : ""));
  await browser.close();
  process.exit(summary.failed === 0 ? 0 : 1);
}
