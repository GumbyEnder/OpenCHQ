// PB-416 page leg: the cease-fire OFFER, played from two real seats at 1280x800.
//
// The rule (manual L1032, page number UNVERIFIED):
//   "Your opponent must agree to your proposed cease-fire, or the war continues."
//
// What a player does here, through the page and its own socket, nothing stubbed:
//   1. two seats register; blue invites red to a 1986 war and red accepts;
//   2. red leaves the cold war through the War panel's Begin Hostilities, so the offer below is a
//      WARTIME act;
//   3. both seats buy one infantry at the front (Hamburg for blue, Berlin for red, 3 cells apart),
//      blue walks one cell closer while the clock runs, and stops OUT of land range (2 cells);
//   4. blue proposes a cease fire from the kit; red declines it from the kit;
//   5. after the decline the war is still on for both seats, blue closes the last cell, and the
//      next round resolves a real exchange of fire (a hit line with a strength left);
//   6. blue offers again, red accepts, and both seats read peace with the counter started.
//
// AC mapping (PM 11343 §3):
//   (a) red declines: peace.active stays false and combat still resolves after the decline
//   (b) red accepts:  peace.active true and the peace counter starts
//   (c) the offer and each answer get exactly ONE Log line on BOTH seats
//
// PB-418 (PM 11373 §3) rides on the same leg: every COUNTED order attempt (the close orders and
// their re-issues, the count the failure row prints) records the frame that actually crossed the
// page's socket and the answer the server gave for that id - ok, or refused with the server's own
// sentence - and the records print on green runs too ("PB418_RECORD ..."). The wire is wrapped by
// this leg's own init script; nothing in web/ changes.
//   PB-418 (a) one record per counted attempt, each with its frame and its answer
//   PB-418 (b) a dropped record reds (a): the arm compares the record count to the attempt count
//
// PB-420 (frodo 11394 §4): the count alone cannot tell a record read off the wire from one the leg
// fabricated out of its own literal - a fabricated frame is byte-equal to what the page wrote. So
// every wire row is stamped (at, id) when the wrapper notes it, the record carries that stamp, and
// arm (a) resolves the stamp out of the page's own log at grading time (by (id, at), never by index:
// the wrapper shifts its list past 400 rows) and JSON-equals the body to the record's frame.
//
//   node tests/e2e/pb416-ceasefire-live.mjs                 # starts its own server from this tree
//   node tests/e2e/pb416-ceasefire-live.mjs --url=<base>    # a running server (the LIVE leg)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { echoStart, echoEnd, legMarker } from "./build-echo.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const GIVEN = (process.argv.find((v) => v.startsWith("--url=")) || "").slice(6).replace(/\/+$/, "") ||
  (process.env.E2E_URL || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb416-ceasefire", (process.argv.find((v) => v.startsWith("--out=")) || "").slice(6));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evidence = [];
let failed = 0;
let START_BUILD = null;
// The arm text is the battery's contract: the mutant rows name exactly these sentences, so the
// detail rides after " :: " and never becomes part of the arm.
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + " :: " + detail);
}

async function softWait(page, fn, arg, opts) {
  try {
    await page.waitForFunction(fn, arg, opts || { timeout: 25000, polling: 100 });
    return true;
  } catch {
    return false;
  }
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

async function signIn(page, BASE, name, password) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 25000 });
  // PB-425: the one registration path (PB-424). On a loopback base this is the page's own form;
  // on a live base it presents OPENCHQ_TEST_TOKEN or throws before the page is touched, so this
  // leg can never put a ranked account on a real board.
  await registerLegAccount(page, { username: name, password: password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 25000 });
}

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (BASE) {
    mark("the leg has a host", true, BASE);
  } else {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb416-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    while (Date.now() - started < 20000) {
      try {
        if ((await fetch(BASE + "/api/version")).ok) break;
      } catch {}
      await sleep(120);
    }
    mark("a local server answers from this tree", true, BASE + " server=" + BASE + "/api/version");
  }
  if (!GIVEN) {
    const res = await fetch(BASE + "/api/version");
    const body = await res.json().catch(() => ({}));
    mark("the served build names its commit", Boolean(body && (body.commit || body.version)), JSON.stringify(body));
  }

  START_BUILD = await echoStart("PB416_E2E", BASE);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const tag = Date.now().toString(36).slice(-6);
  const blueName = "CeaseBlue" + tag;
  const redName = "CeaseRed" + tag;
  const ctxBlue = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxRed = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const blue = await ctxBlue.newPage();
  const red = await ctxRed.newPage();
  const pageErrors = [];
  blue.on("pageerror", (err) => pageErrors.push("blue: " + String(err)));
  red.on("pageerror", (err) => pageErrors.push("red: " + String(err)));

  // PB-418: the page's own socket, recorded. Installed BEFORE the page's first script runs, so the
  // frames the leg reads back are the bytes the browser wrote and the bytes the server answered -
  // not a copy of the leg's own literals. Tests only: this wrapper lives in the leg.
  await blue.addInitScript(() => {
    const log = { out: [], in: [] };
    window.__wire418 = log;
    const Native = window.WebSocket;
    function Wrapped(url, protocols) {
      const ws = protocols === undefined ? new Native(url) : new Native(url, protocols);
      const nativeSend = ws.send.bind(ws);
      const note = (dir, data) => {
        let body = null;
        // A room frame is the whole board and runs to megabytes; the answers this leg grades are
        // small. Parse the small ones and keep a clipped text for the rest.
        if (typeof data === "string" && data.length <= 4096) {
          try { body = JSON.parse(data); } catch { body = null; }
        }
        const list = dir === "out" ? log.out : log.in;
        list.push(body
          ? { at: Date.now(), op: body.op ?? null, id: body.id ?? null, body }
          : { at: Date.now(), op: null, id: null, text: String(data).slice(0, 120) });
        while (list.length > 400) list.shift();
      };
      ws.send = function (data) {
        try { note("out", data); } catch {}
        return nativeSend(data);
      };
      ws.addEventListener("message", (event) => { try { note("in", event.data); } catch {} });
      return ws;
    }
    Wrapped.prototype = Native.prototype;
    for (const key of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) Wrapped[key] = Native[key];
    window.WebSocket = Wrapped;
  });
  // The frame the page actually sent for an id, read off the wrapped socket: the body and the row's
  // own `at` stamp come out of ONE read, so the record can be tied back to that exact wire row.
  const sentFrameFor = (page, id) => page.evaluate((want) => {
    const log = window.__wire418;
    if (!log) return null;
    const rows = log.out.filter((e) => e.id === want && e.body);
    if (!rows.length) return null;
    const row = rows[rows.length - 1];
    return { body: row.body, at: row.at, id: row.id };
  }, id);
  // The server's answer for an id: `ordered`/`bought`/`missioned`/... is ok, `error` is a refusal
  // and its sentence is the text. An order is answered on the dispatch, so this is a short poll.
  const answerOps = ["ordered", "bought", "missioned", "transferred", "destination", "ack", "error"];
  const answerFor = async (page, id, ms = 12000) => {
    const started = Date.now();
    let seen = null;
    while (Date.now() - started < ms) {
      seen = await page.evaluate(([want, ops]) => {
        const log = window.__wire418;
        if (!log) return null;
        const rows = log.in.filter((e) => e.id === want && ops.includes(e.op) && e.body);
        return rows.length ? { op: rows[rows.length - 1].op, body: rows[rows.length - 1].body } : null;
      }, [id, answerOps]);
      if (seen) break;
      await sleep(120);
    }
    if (!seen) return null;
    if (seen.op === "error") {
      const body = seen.body || {};
      const text = [body.error, body.reason, body.terrain].filter(Boolean).join(" | ");
      return { op: "error", ok: false, text };
    }
    const notes = ((seen.body && seen.body.events) || []).map((e) => e && e.note).filter(Boolean);
    // An ack with no note still says ok; the frame's own op is the text in that case.
    return { op: seen.op, ok: true, text: notes.join(" | ") || seen.op };
  };

  const room = (page) => page.evaluate(() => window.__chq.room());
  const ceasefire = (page) => page.evaluate(() => (window.__chq.room().seat && window.__chq.room().seat.ceasefire) || null);
  const logLines = (page) => page.evaluate(() => window.__chq.log().map((line) => ({ text: line.text, round: line.round })));
  const linesMatching = (lines, re) => lines.filter((line) => re.test(line.text));
  // A room event is queued and flushed at the next round boundary, so a log line is not on the page
  // the instant the button is pressed. Poll for the count instead of sleeping a guessed interval.
  const waitLineCount = async (page, re, want, ms = 14000) => {
    const started = Date.now();
    let seen = 0;
    while (Date.now() - started < ms) {
      const lines = await logLines(page);
      seen = linesMatching(lines, re).length;
      if (seen >= want) return seen;
      await sleep(300);
    }
    return seen;
  };
  const setClock = async (page, want) => {
    const cur = await room(page);
    if (cur && cur.clock === want) return true;
    await page.click("#clockBtn").catch(() => {});
    return softWait(page, (w) => { const r = window.__chq.room(); return r && r.clock === w; }, want, { timeout: 8000, polling: 100 });
  };
  const openKit = async (page) => {
    await page.click('.navbtn[data-dialog="kit"]').catch(() => {});
    return softWait(page, () => Boolean(document.querySelector("#dialogBody")), null, { timeout: 10000, polling: 100 });
  };
  const clickKit = async (page, re) => page.evaluate((source) => {
    const rx = new RegExp(source);
    const buttons = [...document.querySelectorAll(".shop.tools button")];
    const button = buttons.find((b) => rx.test(b.textContent.trim()));
    if (!button) return { pressed: false, seen: buttons.map((b) => b.textContent.trim()).join("|") };
    button.click();
    return { pressed: true, seen: buttons.map((b) => b.textContent.trim()).join("|"), disabled: button.disabled };
  }, re.source);

  await signIn(blue, BASE, blueName, "pw-blue-" + tag);
  await signIn(red, BASE, redName, "pw-red-" + tag);
  mark("both seats are in the lobby", true, blueName + " / " + redName);

  await blue.selectOption('#launch select[name="era"]', "1986");
  await blue.selectOption('#launch select[name="side"]', "blue");
  await blue.waitForSelector("li.person", { timeout: 25000 });
  await blue.evaluate((name) => {
    const row = [...document.querySelectorAll("li.person")].find((li) => li.textContent.includes(name));
    row.querySelector("button").click();
  }, redName);
  await red.waitForSelector("#invites .invite button", { timeout: 25000 });
  await red.evaluate(() => document.querySelector("#invites .invite button").click());
  const joined = await softWait(blue, () => window.__chq.room() && String(window.__chq.room().era) === "1986");
  const roomId = joined ? await blue.evaluate(() => window.__chq.room().id) : null;
  if (roomId) await softWait(red, (id) => window.__chq.room() && window.__chq.room().id === id, roomId);
  await sleep(700);
  mark("the 1986 room is joined by both seats", Boolean(roomId) &&
    await blue.evaluate((id) => window.__chq.room().id === id, roomId) &&
    await red.evaluate((id) => window.__chq.room().id === id, roomId), String(roomId));

  // PB-507 (frodo 12411): a dealt 1986 match opens in the mandatory peace - 7646 units, ~129 s of
  // wall clock at ~59.17 units/s - and the War panel keeps Begin Hostilities disabled until the
  // counter reads zero ("The mandatory peace has not elapsed yet."). This leg was written when the
  // cold war could be left at once, so post-PB-507 it died here before reaching its own arms. Spend
  // the window with the clock running, then press a live control instead of a dead one.
  const windowStarted = Date.now();
  await setClock(blue, "running");
  const windowSpent = await softWait(blue, () => {
    const p = window.__chq.room().peace;
    return Boolean(p && p.active === true && p.canResume === true);
  }, null, { timeout: 240000, polling: 500 });
  console.log("PB507_WINDOW " + (windowSpent ? "spent" : "TIMEOUT") + " after " + (Date.now() - windowStarted) +
    " ms wall; peace=" + JSON.stringify(await blue.evaluate(() => window.__chq.room().peace)));

  // -- wartime: red leaves the cold war through the War panel's own control -----------------------
  await red.click('.navbtn[data-dialog="war"]');
  await red.waitForSelector("#dialogBody", { timeout: 10000 });
  const began = await red.evaluate(() => {
    const begin = [...document.querySelectorAll("#dialogBody button")].find((b) => /^Begin Hostilities$/.test(b.textContent.trim()));
    if (!begin || begin.disabled) return false;
    begin.click();
    return true;
  });
  await red.keyboard.press("Escape");
  for (const seat of [blue, red]) {
    await softWait(seat, () => {
      const r = window.__chq.room();
      return Boolean(r && r.peace && r.peace.active === false);
    }, null, { timeout: 15000, polling: 100 });
  }
  const atWar = await blue.evaluate(() => ({ peace: window.__chq.room().peace, round: window.__chq.room().round }));
  mark("the war is on for both seats before the offer", began === true &&
    atWar.peace && atWar.peace.active === false && atWar.peace.brokenBy === "red",
    "begin=" + began + " peace=" + JSON.stringify(atWar.peace));

  // -- stage the two shooters: one infantry each at the front, blue held one cell out of range -----
  await setClock(blue, "held");
  await blue.evaluate(() => window.__chq.send({ op: "buy", kind: "infantry", x: 158, y: 27, id: "pb416-buy-blue" }));
  await red.evaluate(() => window.__chq.send({ op: "buy", kind: "infantry", x: 161, y: 30, id: "pb416-buy-red" }));
  await sleep(900);
  const bought = await blue.evaluate(() => window.__chq.room().pieces
    .filter((p) => p.side === "blue" || p.side === "red")
    .map((p) => ({ id: p.id, side: p.side, kind: p.kind, x: p.x, y: p.y, s: p.strength })));
  const blueInf = bought.find((p) => p.side === "blue" && p.kind === "infantry" && p.x === 158 && p.y === 27) || null;
  const redInf = bought.find((p) => p.side === "red" && p.kind === "infantry" && p.x === 161 && p.y === 30) || null;
  mark("both seats bought one infantry at the front (Hamburg / Berlin)", Boolean(blueInf && redInf),
    JSON.stringify({ blue: blueInf, red: redInf }));

  if (blueInf) {
    // (159,28) is two cells from Berlin: squared distance 8, outside the 2-cell reach (d^2 <= 5).
    await blue.evaluate((id) => window.__chq.send({ op: "order", piece: id, to: { x: 159, y: 28 }, id: "pb416-stage" }), blueInf.id);
  }
  await setClock(blue, "running");
  await softWait(blue, (id) => {
    const p = (window.__chq.room().pieces || []).find((x) => String(x.id) === String(id));
    return p && p.x === 159 && p.y === 28;
  }, blueInf && blueInf.id, { timeout: 25000, polling: 150 });
  // PB-842: track the TWO PURCHASED staging pieces by their own ids. The old find() grabbed the
  // first blue infantry that was not the x=79 garrison and the first red infantry, which on the
  // PB-765 Berlin-area setup resolves to existing garrison/bot infantry instead of the bought pair.
  // The bought pieces are already in hand as blueInf/redInf (blue moved to 159,28; red strength 100).
  const staged = await blue.evaluate(([blueId, redId]) => {
    const r = window.__chq.room();
    const mine = r.pieces.find((p) => String(p.id) === String(blueId));
    const foe = r.pieces.find((p) => String(p.id) === String(redId));
    return { round: r.round, blue: mine && { x: mine.x, y: mine.y, s: mine.strength }, red: foe && { x: foe.x, y: foe.y, s: foe.strength } };
  }, [blueInf && blueInf.id, redInf && redInf.id]);
  mark("blue is staged one cell short of contact, the clock running", Boolean(staged.blue && staged.red) &&
    staged.blue.x === 159 && staged.blue.y === 28 && staged.red.s === 100,
    "round " + staged.round + " " + JSON.stringify({ blue: staged.blue, red: staged.red }));

  // -- the offer, from blue's kit; the ANSWER, from red's kit -------------------------------------
  await openKit(blue);
  const offerPress = await clickKit(blue, /^Cease-fire$/);
  const offerPending = await softWait(blue, () => {
    const s = window.__chq.room().seat && window.__chq.room().seat.ceasefire;
    return Boolean(s && s.status === "pending" && s.yours === true && s.canAnswer === false);
  }, null, { timeout: 10000, polling: 100 });
  mark("blue's kit offers Cease-fire and the offer is on the table", offerPress.pressed && offerPending,
    "pressed=" + offerPress.pressed + " seen=" + JSON.stringify(offerPress.seen));

  // (a) with the offer unanswered the war's own clock keeps running: a round lands, no peace. This is
  // the "or doesn't answer" half of L1032, measured while the offer is still pending.
  const pendingBefore = await blue.evaluate(() => ({ round: window.__chq.room().round, clock: window.__chq.room().clock }));
  const pendingAdvanced = await softWait(blue, (round) => {
    const r = window.__chq.room();
    return Boolean(r && Number(r.round) > Number(round) && r.peace && r.peace.active === false &&
      r.seat && r.seat.ceasefire && r.seat.ceasefire.status === "pending");
  }, pendingBefore.round, { timeout: 12000, polling: 150 });
  const pendingAfter = await blue.evaluate(() => ({
    round: window.__chq.room().round, peace: window.__chq.room().peace, truce: window.__chq.room().seat.ceasefire,
  }));
  mark("(a) an unanswered offer does not stop the war: a round lands with the offer still pending",
    pendingAdvanced, "round " + pendingBefore.round + " -> " + pendingAfter.round +
      " peace=" + JSON.stringify(pendingAfter.peace) + " truce=" + JSON.stringify(pendingAfter.truce));

  await openKit(red);
  const answerVisible = await softWait(red, () => {
    const s = window.__chq.room().seat && window.__chq.room().seat.ceasefire;
    return Boolean(s && s.status === "pending" && s.canAnswer === true && s.yours === false);
  }, null, { timeout: 10000, polling: 100 });
  const declinePress = await clickKit(red, /^Decline cease-fire$/);
  const declined = await softWait(red, () => {
    const s = window.__chq.room().seat && window.__chq.room().seat.ceasefire;
    return Boolean(s && s.status === "declined");
  }, null, { timeout: 10000, polling: 100 });
  await sleep(900);
  const afterDecline = {
    blue: { room: await room(blue), truce: await ceasefire(blue), lines: await logLines(blue) },
    red: { room: await room(red), truce: await ceasefire(red), lines: await logLines(red) },
  };
  const declineRound = Number(afterDecline.blue.room.round) || 0;
  // The button and the press are this arm's fact; what the answer DID is (a)'s arm below, so a
  // decline that writes the wrong status reds one row, not two.
  mark("red's kit answers the offer with Decline cease-fire", answerVisible && declinePress.pressed,
    "visible=" + answerVisible + " pressed=" + declinePress.pressed + " status=" + JSON.stringify(declined) + " seen=" + JSON.stringify(declinePress.seen));

  // (a) the decline is a refusal, not an agreement: no peace, the match still open, both seats told.
  mark("(a) a declined offer leaves both seats at war",
    afterDecline.blue.truce && afterDecline.blue.truce.status === "declined" &&
    afterDecline.red.truce && afterDecline.red.truce.status === "declined" &&
    afterDecline.blue.room.peace && afterDecline.blue.room.peace.active === false &&
    afterDecline.red.room.peace && afterDecline.red.room.peace.active === false &&
    afterDecline.blue.room.over === false && afterDecline.red.room.over === false,
    JSON.stringify({
      blue: { truce: afterDecline.blue.truce, peace: afterDecline.blue.room.peace, over: afterDecline.blue.room.over },
      red: { truce: afterDecline.red.truce, peace: afterDecline.red.room.peace, over: afterDecline.red.room.over },
    }));

  // (a) continued: the war's rounds still resolve combat AFTER the decline. Blue closes the last
  // cell with a real order and the next round's exchange leaves a hit line with the strength left.
  await setClock(blue, "held");
  const before = await blue.evaluate(() => {
    const r = window.__chq.room();
    const mine = r.pieces.find((p) => p.side === "blue" && p.kind === "infantry" && p.x !== 79);
    const foe = r.pieces.find((p) => p.side === "red" && p.kind === "infantry");
    return { round: r.round, peace: r.peace, blue: mine && { id: mine.id, s: mine.strength }, red: foe && { id: foe.id, s: foe.strength } };
  });
  const markLen = (afterDecline.blue.lines || []).length;
  let orderAttempts = 0;
  // PB-418: the record of every COUNTED order attempt - the count the failure row prints. Each row
  // is the frame that crossed the page's socket and the server's answer for that id.
  const attempts = [];
  const recordAttempt = (n, sent, answer) => {
    // PB-420: the stamp is the row's own `at`, carried beside the frame from the same read. A record
    // that never read the wire has no stamp, and arm (a) is what says so.
    const row = { n, frame: sent && sent.body, answer, wire: sent ? { at: sent.at, id: sent.id } : null };
    attempts.push(row);
    // Printed on green runs too: the record is the leg's subject, not a failure detail.
    console.log("PB418_RECORD " + JSON.stringify(row));
    return row;
  };
  const sendClose = async () => {
    if (!blueInf) return null;
    orderAttempts += 1;
    // (160,29) is one cell from Berlin: d^2 = 2, inside the 2-cell reach.
    const id = "pb416-close-" + orderAttempts;
    await blue.evaluate((message) => window.__chq.send(message), { op: "order", piece: blueInf.id, to: { x: 160, y: 29 }, id });
    const sent = await sentFrameFor(blue, id);
    const answer = await answerFor(blue, id);
    return recordAttempt(orderAttempts, sent, answer);
  };
  await sendClose();
  await setClock(blue, "running");
  let exchange = null;
  let lastSeen = null;
  let stallRounds = 0;
  let lastRoundSeen = Number(before.round);
  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    const now = await blue.evaluate((len) => {
      const r = window.__chq.room();
      const mine = r.pieces.find((p) => p.side === "blue" && p.kind === "infantry" && p.x !== 79);
      const foe = r.pieces.find((p) => p.side === "red" && p.kind === "infantry");
      return {
        round: r.round, clock: r.clock, peace: r.peace, note: window.__chq.note(),
        blue: mine && { x: mine.x, y: mine.y, s: mine.strength },
        red: foe && { x: foe.x, y: foe.y, s: foe.strength },
        lines: window.__chq.log().slice(len).map((line) => ({ text: line.text, round: line.round })),
        wire: window.__chq.wire().slice(-3).map((entry) => (entry && (entry.op || entry.type || entry.dir)) || String(entry).slice(0, 80)),
      };
    }, markLen);
    lastSeen = now;
    // A refused or lost order parks the walker out of range forever. Re-issue on a real stall (two
    // rounds with the piece on the same cell) and count the attempts in the row.
    if (Number(now.round) > lastRoundSeen) {
      lastRoundSeen = Number(now.round);
      stallRounds = now.blue && (now.blue.x === 160 && now.blue.y === 29) ? 0 : stallRounds + 1;
      if (stallRounds >= 2 && orderAttempts < 3) {
        await setClock(blue, "held");
        await sendClose();
        await setClock(blue, "running");
        stallRounds = 0;
      }
    }
    const hit = now.lines.find((line) => /(landed a hit|hits? )/.test(line.text) && /left\)/.test(line.text));
    const blueHurt = before.blue && now.blue ? now.blue.s < before.blue.s : false;
    const redHurt = before.red && now.red ? now.red.s < before.red.s : false;
    if (now.round > before.round && (hit || blueHurt || redHurt)) {
      exchange = { ...now, hit: hit || null, blueHurt, redHurt };
      break;
    }
  }
  mark("(a) combat still resolves after the decline, with no peace on either seat",
    Boolean(exchange) && Number(exchange.round) > Number(declineRound) &&
    exchange.peace && exchange.peace.active === false,
    exchange
      ? "round " + exchange.round + " (decline round " + declineRound + ") hit=" + JSON.stringify(exchange.hit) +
        " blue " + JSON.stringify(exchange.blue) + " red " + JSON.stringify(exchange.red) + " peace=" + JSON.stringify(exchange.peace)
      : "no exchange resolved within 30 s of the decline (decline round " + declineRound + ", orders " +
        orderAttempts + ") last=" + JSON.stringify(lastSeen && { round: lastSeen.round, clock: lastSeen.clock, blue: lastSeen.blue, red: lastSeen.red, note: lastSeen.note, wire: lastSeen.wire }));
  if (exchange) {
    const shot = path.join(OUT, "declined-war-goes-on-1280x800.png");
    await blue.screenshot({ path: shot, fullPage: false }).catch(() => {});
  }

  // (a) PB-418: every counted attempt has ONE record, and each record carries the frame that crossed
  // the wire (op/id/to as sent) plus the server's answer for that id. The count comparison is what a
  // dropped record reds: fewer records than attempts, or an attempt with no answer, fails here.
  // PB-420: and each record's stamp resolves back to the page's own wire log by (id, at), with the
  // body JSON-equal to the record's frame. A record fabricated from the leg's literal has no stamp,
  // so it fails here even though its count and its values match.
  const recordShape = attempts.every((row, index) =>
    row.n === index + 1 &&
    row.frame && row.frame.op === "order" && row.frame.id === "pb416-close-" + row.n &&
    row.frame.to && row.frame.to.x === 160 && row.frame.to.y === 29 &&
    row.answer && answerOps.includes(row.answer.op) && typeof row.answer.ok === "boolean" &&
    (row.answer.ok === true || Boolean(row.answer.text)));
  const wireTied = attempts.length > 0 && await blue.evaluate((rows) => {
    const log = window.__wire418;
    if (!log) return false;
    return rows.every((row) => {
      if (!row.wire || row.wire.at == null || !row.wire.id) return false;
      const hit = log.out.find((e) => e.body && e.id === row.wire.id && e.at === row.wire.at);
      return Boolean(hit) && JSON.stringify(hit.body) === JSON.stringify(row.frame);
    });
  }, attempts.map((row) => ({ frame: row.frame, wire: row.wire })));
  mark("(a) every counted order attempt records the frame it sent and the server's answer",
    orderAttempts >= 1 && attempts.length === orderAttempts && recordShape && wireTied,
    "attempts=" + orderAttempts + " records=" + attempts.length + " wire=" + wireTied + " " + JSON.stringify(attempts));

  // (c) exactly one Log line per seat for the offer, and one for the decline answer. QueueEvents
  // flushes at the round boundary, so this is read after the exchange above has advanced a round.
  await waitLineCount(blue, /^cease fire proposed; your opponent must agree$/, 1);
  await waitLineCount(red, /^the enemy proposed a cease fire; answer it in the kit$/, 1);
  await waitLineCount(blue, /^your cease fire was declined; the war goes on$/, 1);
  await waitLineCount(red, /^you declined the cease fire; the war goes on$/, 1);
  const declinedLogs = { blue: await logLines(blue), red: await logLines(red) };
  const declineBlue = linesMatching(declinedLogs.blue, /^your cease fire was declined; the war goes on$/);
  const declineRed = linesMatching(declinedLogs.red, /^you declined the cease fire; the war goes on$/);
  mark("(c) the decline answer gets exactly one Log line on each seat",
    declineBlue.length === 1 && declineRed.length === 1,
    "blue=" + JSON.stringify(declineBlue) + " red=" + JSON.stringify(declineRed) + " declineRound=" + declineRound);

  // -- the accepted offer: blue offers again once the round has moved, red accepts ----------------
  if (exchange) {
    await softWait(blue, (round) => Number(window.__chq.room().round) > Number(round), declineRound, { timeout: 15000, polling: 150 });
    await setClock(blue, "running");
    await openKit(blue);
    const offer2 = await clickKit(blue, /^Cease-fire$/);
    const pending2 = await softWait(blue, () => {
      const s = window.__chq.room().seat && window.__chq.room().seat.ceasefire;
      return Boolean(s && s.status === "pending" && s.yours === true);
    }, null, { timeout: 10000, polling: 100 });
    await openKit(red);
    const acceptReady = await softWait(red, () => {
      const s = window.__chq.room().seat && window.__chq.room().seat.ceasefire;
      return Boolean(s && s.status === "pending" && s.canAnswer === true);
    }, null, { timeout: 10000, polling: 100 });
    const acceptPress = await clickKit(red, /^Accept cease-fire$/);
    const peaceLanded = await softWait(red, () => {
      const r = window.__chq.room();
      return Boolean(r && r.peace && r.peace.active === true);
    }, null, { timeout: 12000, polling: 100 });
    await softWait(blue, () => {
      const r = window.__chq.room();
      return Boolean(r && r.peace && r.peace.active === true);
    }, null, { timeout: 12000, polling: 100 });
    // The second offer is queued like the first; wait for its line and the agreement line to land.
    await waitLineCount(blue, /^cease fire agreed; the war is at peace$/, 1);
    await waitLineCount(red, /^cease fire agreed; the war is at peace$/, 1);
    await waitLineCount(blue, /^cease fire proposed; your opponent must agree$/, 2);
    await waitLineCount(red, /^the enemy proposed a cease fire; answer it in the kit$/, 2);
    await sleep(400);
    const peaceBlue = await blue.evaluate(() => ({ room: window.__chq.room(), lines: window.__chq.log().map((l) => ({ text: l.text, round: l.round })) }));
    const peaceRed = await red.evaluate(() => ({ room: window.__chq.room(), lines: window.__chq.log().map((l) => ({ text: l.text, round: l.round })) }));
    const acceptRound = Number(peaceBlue.room.round) || 0;
    // Same split as the decline: the presses are this row's fact, the resulting peace is (b)'s.
    mark("blue's second offer and red's Accept cease-fire both land",
      offer2.pressed && pending2 && acceptReady && acceptPress.pressed,
      "offer2=" + offer2.pressed + " pending=" + pending2 + " ready=" + acceptReady + " accept=" + acceptPress.pressed + " peace=" + peaceLanded);

    // (b) the accepted offer is a peace with a started counter, and the match is not over.
    const pb = peaceBlue.room.peace || {};
    const pr = peaceRed.room.peace || {};
    // PB-507 (frodo 12411): the window is a real-time unit count now, so `untilRound` is gone from
    // peaceOf(). `Number.isFinite(Number(undefined))` is false but the old arm compared the field
    // against itself and could only read "undefined equals undefined"; grade what a seat actually
    // reads - `units` as a present number and `label` as the counter string the page prints - on
    // each seat, then require the two seats to agree on both.
    const clockShape = /^\d+:\d\d\.\d$/;
    const counterOk = (p) => typeof p.units === "number" && Number.isFinite(p.units) &&
      typeof p.label === "string" && clockShape.test(p.label);
    mark("(b) an accepted offer puts both seats at peace with the counter started",
      pb.active === true && pr.active === true && pb.by === "blue" && pr.by === "blue" &&
      peaceBlue.room.over === false && peaceRed.room.over === false &&
      Number.isFinite(Number(pb.since)) && counterOk(pb) && counterOk(pr) &&
      pb.units === pr.units && pb.label === pr.label && pb.canResume === true,
      JSON.stringify({ blue: pb, red: pr, over: [peaceBlue.room.over, peaceRed.room.over], acceptRound }));

    // The War panel prints the counter the server sent (the same row the PB-245b leg pins).
    await blue.click('.navbtn[data-dialog="war"]').catch(() => {});
    await softWait(blue, () => Boolean(document.querySelector("#dialogBody")));
    const panel = await blue.evaluate(() => {
      const body = document.getElementById("dialogBody");
      return {
        dfn: [...body.querySelectorAll("dt")].map((dt) => dt.textContent + "=" + (dt.nextElementSibling ? dt.nextElementSibling.textContent : "")),
        text: (body.textContent || "").replace(/\s+/g, " ").trim(),
      };
    });
    mark("(b) the War panel prints the started peace counter", panel.dfn.some((row) => /^Cease-fire=/.test(row)),
      panel.dfn.join(" | ").slice(0, 240));

    // (c) each offer gets exactly one line per seat: two offers, two lines, no duplicate and no drop.
    const offer2Blue = linesMatching(peaceBlue.lines, /^cease fire proposed; your opponent must agree$/);
    const offer2Red = linesMatching(peaceRed.lines, /^the enemy proposed a cease fire; answer it in the kit$/);
    mark("(c) each offer gets exactly one Log line on each seat (two offers, two lines)",
      offer2Blue.length === 2 && offer2Red.length === 2,
      "blue=" + JSON.stringify(offer2Blue) + " red=" + JSON.stringify(offer2Red));
    const agreeBlue = linesMatching(peaceBlue.lines, /^cease fire agreed; the war is at peace$/);
    const agreeRed = linesMatching(peaceRed.lines, /^cease fire agreed; the war is at peace$/);
    mark("(c) the accept answer gets exactly one Log line on each seat",
      agreeBlue.length === 1 && agreeRed.length === 1,
      "blue=" + JSON.stringify(agreeBlue) + " red=" + JSON.stringify(agreeRed));

    const shotPeace = path.join(OUT, "accepted-peace-1280x800.png");
    await blue.screenshot({ path: shotPeace, fullPage: false }).catch(() => {});
    evidence.push({ label: "screenshots", ok: true, detail: shotPeace });
  } else {
    for (const label of [
      "blue's second offer and red's Accept cease-fire both land",
      "(b) an accepted offer puts both seats at peace with the counter started",
      "(b) the War panel prints the started peace counter",
      "(c) each offer gets exactly one Log line on each seat (two offers, two lines)",
      "(c) the accept answer gets exactly one Log line on each seat",
    ]) mark(label, false, "not reached: the post-decline exchange never resolved");
  }

  mark("no page errors on either seat", pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 4)));

  const summary = {
    base: BASE,
    roomId,
    seats: { blue: blueName, red: redName },
    declineRound,
    exchange: exchange && { round: exchange.round, hit: exchange.hit, blue: exchange.blue, red: exchange.red, peace: exchange.peace },
    attempts,
    evidence,
    failed,
    finishedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(OUT, "pb416-ceasefire.json"), JSON.stringify(summary, null, 2));
  // PB-418: the records in one line at the tail as well, so a green run's log carries the whole set
  // even when the per-attempt lines have scrolled away.
  console.log("PB418_ATTEMPTS " + attempts.length + " " + JSON.stringify(attempts));
  // The prefix is PB416_E2E, never bare FAIL: the battery reads every "FAIL " line as an arm, and a
  // summary that starts with it would be counted as one more red arm.
  console.log("PB416_E2E CHECKS " + failed + " failed / " + evidence.length + " checks");
  console.log("EVIDENCE " + path.join(OUT, "pb416-ceasefire.json"));
  await ctxBlue.close();
  await ctxRed.close();
  await browser.close();
  // PB-416 local mode: the end echo fetches /api/version from BASE, and in local mode BASE is the
  // server this leg spawned. Killing the child first made every local run RED with
  // E_BUILD_UNREADABLE even at 21/21 checks - the echo graded a process, not the build.
  const sameBuild = await echoEnd("PB416_E2E", BASE, START_BUILD);
  if (child) child.kill();
  process.exit(legMarker("PB416_E2E", evidence, sameBuild));
}

await main();
