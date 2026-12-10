// OpenCHQ end-to-end suite. T-007 AC12/AC13, and the standing rule: every task ships with a run
// of this file against the live URL, and a failing run blocks acceptance.
//
//   node tests/e2e/run.mjs --url=http://127.0.0.1:8094
//   node tests/e2e/run.mjs --url=https://openchq-web-production.up.railway.app
//
// Options: --headed, --rounds=N (default 20), --era=1942 for the match that is played.
//
// Credentials never live in this file. A run either signs in with E2E_USER / E2E_PASS from the
// environment (so a reviewer can watch a real account) or registers a throwaway account named
// from E2E_PREFIX (default "e2e") and a random password.
//
// Playwright is resolved from, in order: PLAYWRIGHT_MODULE, ./node_modules, the parent
// node_modules, then the agent-relay installs on this machine (agent-relay-local first: it is the
// one that exists here, and a missing candidate is only a note in `tried`, not a failure).

import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { registerLegAccount } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return fallback;
}

const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/run.mjs --url=<local or live base url>");
  process.exit(2);
}
const HEADED = process.argv.includes("--headed");
const ROUNDS = Number(argOf("rounds", "20")) || 20;
const PLAY_ERA = String(argOf("era", "1942"));
// PB-485: the standing leg walks every era the server publishes, 9999 included. 9999 is the
// concealed start (fog of war); the server's own era order names it last (match.mjs ERAS) and
// /api/setup serves it, so a leg that stopped at 2023 left one shipped era uncovered.
const ERAS = ["1918", "1942", "1986", "2023", "9999"];

const EMAIL_SHAPE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const results = [];
let SERVED = null; // /api/version as read at run time: the tree the counts describe
let HARNESS_LINE = null; // the instrument's own identity, built once and ASSERTED before it is printed
function check(ok, label, detail = "") {
  results.push({ ok: Boolean(ok), label, detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + label + (ok || !detail ? "" : " :: " + detail));
  return Boolean(ok);
}
function summary() {
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log("");
  console.log("E2E summary (" + BASE + ")");
  console.log("  served " + (SERVED ? SERVED.short + " source=" + SERVED.source : "unreachable-or-unstamped"));
  console.log("  " + passed + " passed, " + failed + " failed, " + results.length + " checks");
  // The instrument's own identity, printed with its counts: `run.mjs` also exists in the shared
  // checkout on older branches, and a run driven from there reports legs this file no longer has
  // as red against a server that is green (T-027: 26/3/29 from the t004-movement copy at md5
  // 49bb6fb7, against 46/0/46 here). A count without the file's hash cannot be attributed.
  // The line is built and ASSERTED in main() (check "the summary can name the harness by bytes and
  // tree") and only stored here: printed-only identity is decorative, a blank or malformed
  // harnessIdentity() must turn the run red rather than ship a count nobody can attribute.
  console.log("  " + (HARNESS_LINE || "harness md5=UNRECORDED bytes=0 git=no-git"));
  for (const row of results.filter((r) => !r.ok)) console.log("  failed: " + row.label + " — " + row.detail);
  return failed;
}

function harnessLine() {
  const id = harnessIdentity();
  return "harness md5=" + id.md5 + " bytes=" + id.bytes + " git=" + id.git
    + (id.git === "no-git" ? "" : " (" + id.path + ")");
}

// Byte identity of the harness, and the tree it is standing in. Both are recorded rather than
// inferred: a copied script has no git, and a git answer names a checkout, not a commit of this file.
function harnessIdentity() {
  const file = fileURLToPath(import.meta.url);
  let bytes = 0;
  let md5 = "unreadable";
  try {
    const raw = readFileSync(file);
    bytes = raw.length;
    md5 = createHash("md5").update(raw).digest("hex");
  } catch {
    // leave the placeholders: a skipped read is visible in the summary
  }
  let git = "no-git";
  try {
    git = execFileSync("git", ["-C", here, "rev-parse", "--short", "HEAD"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    // a harness copied out of the repo: the bytes still identify it
  }
  return { md5, bytes, git, path: here };
}


// ---------------------------------------------------------------- page helpers

async function toast(page) {
  return page.evaluate(() => window.__chq.toast());
}

async function roomOf(page) {
  return page.evaluate(() => window.__chq.room());
}

async function waitRoom(page, predicate, label, timeout = 30000) {
  await page.waitForFunction(predicate, null, { timeout, polling: 100 }).catch(() => {});
  const room = await roomOf(page);
  return room;
}

async function assertNoEmail(page, where) {
  const text = await page.evaluate(() => document.body.innerText);
  check(!EMAIL_SHAPE.test(text), "no email is visible " + where, (text.match(EMAIL_SHAPE) || [""])[0]);
}

async function clickCell(page, cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const size = page.viewportSize();
  if (point.x < 0 || point.y < 0 || point.x > size.width || point.y > size.height) {
    // The cell is off the canvas: fit the camera and try again, which is what a player does.
    await page.click("#camFit");
    return clickCell(page, cell);
  }
  await page.mouse.click(point.x, point.y);
  return point;
}

async function hoverCell(page, cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  await page.mouse.move(point.x, point.y);
  await sleep(90);
}

async function boardNote(page) {
  return page.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || "");
}

// ---------------------------------------------------------------- the flows

async function signIn(page, context) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  // The page boots into its session check; the gate or the lobby follows.
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  const signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (signedIn) {
    check(true, "signed in with the session the browser already had");
    return;
  }
  const user = process.env.E2E_USER || "";
  const pass = process.env.E2E_PASS || "";
  if (user && pass) {
    await page.fill("#login input[name=username]", user);
    await page.fill("#login input[name=password]", pass);
    await page.click("#login button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
    check(true, "signed in as " + user);
    return;
  }
  const prefix = process.env.E2E_PREFIX || "e2e";
  const name = prefix + Date.now().toString(36).slice(-8);
  const password = process.env.E2E_PASSWORD || "pw-" + Math.random().toString(36).slice(2, 12);
  // PB-424: live runs register a server-marked TEST account (token); only a loopback run may use the
  // page form. A live run with no OPENCHQ_TEST_TOKEN throws here instead of minting a ranked account.
  const reg = await registerLegAccount(page, { username: name, password, base: BASE });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
  check(true, (reg.test ? "registered a live TEST account (" : "registered a throwaway user (") + name + ")");
  context.__e2eUser = name;
}

async function playBot(page, era) {
  await page.selectOption('#launch select[name="era"]', era);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  // The queue may still be holding the request: wait for the room, not for a toast.
  await page.waitForFunction(
    (wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted,
    era,
    { timeout: 20000, polling: 100 }
  );
  return roomOf(page);
}

async function quitMatch(page) {
  await page.click("#quitBtn");
  await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000, polling: 100 }).catch(() => {});
}

async function eachEra(page, setup) {
  for (const era of ERAS) {
    const room = await playBot(page, era);
    check(Boolean(room && room.seat), "Play a bot opens a " + era + " match");
    const pool = setup.startPool ? setup.startPool[era] : null;
    check(
      Number(room.seat.cash) === Number(pool),
      "the " + era + " starting pool is START_MONEY (" + pool + ")",
      "seat " + (room.seat && room.seat.cash)
    );
    await assertNoEmail(page, "in the " + era + " match");
    await quitMatch(page);
    const gone = await roomOf(page);
    check(!gone, "the " + era + " match quits back to the lobby");
  }
}

// AC4: a Play clicked while the socket is not open is queued, never refused.
async function offlinePlay(page, context) {
  await page.selectOption('#launch select[name="era"]', "2023");
  // Chromium keeps an established websocket when the context goes offline, so the socket is closed
  // explicitly and offline mode keeps it from coming back until the Play has been clicked.
  await context.setOffline(true);
  await page.evaluate(() => window.__chq.dropSocket());
  const down = await page.waitForFunction(() => window.__chq.socketState() !== "open", null, { timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  check(down, "the socket is down before the offline Play");
  await page.click('#launch button[type=submit]');
  const said = await toast(page);
  check(/queued/i.test(said), "a Play with no socket is queued, not refused", said);
  check(!/not connected/i.test(said), "no \"lobby is not connected\" sentence", said);
  await context.setOffline(false);
  const room = await waitRoom(page, () => window.__chq.room() && String(window.__chq.room().era) === "2023",
    "the offline Play opens a match", 45000);
  check(Boolean(room && String(room.era) === "2023"), "the queued Play opens a 2023 match when the socket returns");
  await quitMatch(page);
}

async function buyInfantry(page) {
  const before = await roomOf(page);
  await page.click('#nav button[data-dialog="buy"]');
  await page.click('button.buyrow[data-kind="infantry"]');
  // The mask arrives on its own socket message; wait for it instead of reading it immediately.
  await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 15000 }).catch(() => {});
  const cells = await page.evaluate(() => window.__chq.legalCells(400));
  check(cells.length > 0, "the server offers cells for an infantry placement", cells.length);
  if (!cells.length) return;
  // The cell nearest the player's capital: at the whole-world fit every cell is on screen.
  const capital = (before.capitals && before.capitals[before.you]) || { x: 0, y: 0 };
  const near = (cell) => Math.abs(cell.x - capital.x) + Math.abs(cell.y - capital.y);
  const target = [...cells].sort((a, b) => near(a) - near(b))[0];
  await clickCell(page, target);
  // T-013b: 1942 opens with the original's own infantry (`<side>:open:infantry:<n>`), so the piece
  // this buy added is the one in the purchase namespace (`<side>:infantry:<n>`), not "anything but
  // the old `:land` opening id" - against a 13-piece opening the old filter counted the army.
  // The predicate runs in the page, so it cannot close over a helper: ids are compared inline.
  const room = await waitRoom(page, () => {
    const r = window.__chq.room();
    return (r.pieces || []).some((piece) => piece.kind === "infantry" && piece.side === r.you &&
      String(piece.id).startsWith(r.you + ":infantry:"));
  }, "the bought infantry", 20000);
  const bought = room && (room.pieces || []).filter(
    (piece) => piece.kind === "infantry" && piece.side === room.you &&
      String(piece.id).startsWith(room.you + ":infantry:")
  );
  check(Boolean(bought && bought.length === 1), "buying an infantry places one infantry", JSON.stringify(bought || []));
  const said = await toast(page);
  check(/Bought an infantry/.test(said), "the purchase line reads grammatically", said);
}

async function economyDialog(page) {
  await page.click('#nav button[data-dialog="economy"]');
  await page.waitForSelector('#dialog:not(.hidden)', { timeout: 10000 });
  const bodyText = () => page.evaluate(() => document.getElementById("dialogBody").textContent || "");
  const own = await bodyText();
  check(/Payday worth/.test(own), "the economy dialog shows your own payday", own.slice(0, 140));
  check(/Paying cities/.test(own), "the economy dialog has the subtype counts (PB-162)", own.slice(0, 200));
  const toggle = await page.$('button[data-economy-view="opponent"]');
  check(Boolean(toggle), "the economy dialog offers the opponent view (PB-152)");
  if (toggle) {
    await toggle.click();
    const foe = await bodyText();
    check(/Opponent income/.test(foe) && /\?\?\?/.test(foe),
      "the opponent view shows their income and prints ??? for their balance", foe.slice(0, 180));
    check(!/Pool/.test(foe), "the opponent view does not print your pool", foe.slice(0, 120));
    await page.click('button[data-economy-view="own"]');
    const back = await bodyText();
    check(/Payday worth/.test(back), "the toggle returns to your own economy", back.slice(0, 100));
  }
  await page.click("#dialogClose");
}

// PB-245b (manual printed p.31): 1986 and 2023 OPEN in the cold war, so the order flow below is a
// wartime flow and the harness has to leave the peace first - the same Begin Hostilities a player
// presses (p.32 War Status). A 1918/1942 run has no peace and this is a no-op.
async function beginHostilities(page) {
  const peace = await page.evaluate(() => (window.__chq.room() || {}).peace || null);
  if (!peace || peace.active !== true) return;
  await page.click('.navbtn[data-dialog="war"]');
  await page.waitForFunction(() => {
    const btn = [...document.querySelectorAll("#dialogBody button")]
      .find((b) => /Begin Hostilities/i.test(b.textContent));
    return Boolean(btn) && btn.disabled === false;
  }, null, { timeout: 10000, polling: 100 }).catch(() => {});
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll("#dialogBody button")]
      .find((b) => /Begin Hostilities/i.test(b.textContent));
    if (btn) btn.click();
  });
  await page.waitForFunction(() => {
    const p = (window.__chq.room() || {}).peace;
    return !p || p.active !== true;
  }, null, { timeout: 10000, polling: 100 }).catch(() => {});
  await page.click("#dialogClose").catch(() => {});
  // A reload between "leave the peace" and the order flow: the page comes back on the same match
  // with no dialog, no armed mode and no stale selection, and the war the server now holds is the
  // war the page reads. (The peace itself survives a reload - the state is the match's.)
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__chq && window.__chq.room(), null, { timeout: 25000, polling: 100 }).catch(() => {});
  await page.waitForFunction(() => {
    const peace = (window.__chq.room() || {}).peace;
    return !peace || peace.active !== true;
  }, null, { timeout: 15000, polling: 100 }).catch(() => {});
}

async function moveOrder(page) {
  const room = await roomOf(page);
  const mine = (room.pieces || []).find((p) => p.side === room.you && p.domain === "land");
  check(Boolean(mine), "the seat has a land piece to order");
  if (!mine) return null;
  // PB-245b: at peace the SECOND select of a piece arms its starting destination (p.31), and the
  // purchase leaves the bought unit selected - so a "first" click on the piece would be the second
  // select. Escape clears the selection; this arm is about the first select and the walk it orders.
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForFunction(() => window.__chq.state().selected === null, null, { timeout: 5000 }).catch(() => {});
  await clickCell(page, { x: mine.x, y: mine.y });
  await page.waitForFunction(() => window.__chq.state().selected !== null, null, { timeout: 10000 });
  const selected = await page.evaluate(() => window.__chq.state().selected);
  check(Boolean(selected), "clicking an own piece selects it", String(selected));
  // Ask the server for a plan over the neighbours and take the first one it accepts. The page
  // previews on hover; a refused cell says so and is not clicked.
  let accepted = null;
  // PB-245b: radius 1 can be inside the selected unit's BADGE BOX at the world fit (T-028/PB-175:
  // a click picks a piece by its icon, not by one cell), so the "destination" click re-selected the
  // unit and sent nothing. Start at 2 cells, which is outside the badge at this viewport.
  for (let radius = 2; radius <= 7 && !accepted; radius++) {
    for (const [dx, dy] of [[radius, 0], [0, radius], [-radius, 0], [0, -radius], [radius, radius], [-radius, -radius]]) {
      const cell = { x: (mine.x + dx + 320) % 320, y: Math.max(0, Math.min(135, mine.y + dy)) };
      await hoverCell(page, cell);
      const note = await boardNote(page);
      if (/^Route:/.test(note)) {
        accepted = cell;
        break;
      }
    }
  }
  check(Boolean(accepted), "the server accepts a move preview from the selected piece");
  if (!accepted) return null;
  const before = await page.evaluate(() => window.__chq.wire().length);
  await clickCell(page, accepted);
  const ordered = await page.waitForFunction((from) => window.__chq.wire().slice(from).some((line) => /^ordered/.test(line)),
    before, { timeout: 15000 }).then(() => true).catch(() => false);
  const said = await toast(page);
  const diag = await page.evaluate((from) => ({
    wire: window.__chq.wire().slice(from).slice(-2),
    selected: window.__chq.state().selected,
    armed: window.__chq.state().armedDestination,
    toast: window.__chq.toast(),
    note: window.__chq.note(),
    peace: (window.__chq.room() || {}).peace && window.__chq.room().peace.active,
  }), before);
  check(ordered || /Order sent/.test(said), "the move order is accepted by the server",
    said + " :: " + JSON.stringify(diag));
  return accepted;
}

async function flashExpiry(page) {
  // PB-137 AC5, in a real page: the acknowledgement the move order just wrote clears on its own
  // timer with no input, and the match-over line is a separate element the flash cannot touch.
  await page.waitForFunction(() => window.__chq.toast() !== "", null, { timeout: 5000 }).catch(() => {});
  const said = await toast(page);
  check(said.length > 0, "an acknowledgement is on the flash after the order", said);
  const shape = await page.evaluate(() => {
    const flash = document.getElementById("flash");
    const result = document.getElementById("result");
    return {
      flash: Boolean(flash),
      result: Boolean(result),
      separate: Boolean(flash && result && flash !== result),
      resultText: result ? result.textContent : null,
    };
  });
  check(shape.flash && shape.result && shape.separate, "#result is its own element, not #flash", JSON.stringify(shape));
  check(shape.resultText === "", "the result line is empty during a live match", JSON.stringify(shape.resultText));
  // No clicks, no keys, no hovers: wait out the ceiling and demand an empty flash.
  const cleared = await page.waitForFunction(() => window.__chq.toast() === "", null, { timeout: 9000 })
    .then(() => true).catch(() => false);
  const after = await toast(page);
  check(cleared && after === "", "the flash clears on its own within the ceiling, with no input", JSON.stringify(after));
  const resultAfter = await page.evaluate(() => window.__chq.result());
  check(resultAfter === "", "an expiring flash leaves the result line alone", JSON.stringify(resultAfter));
}

async function shipOntoLand(page) {
  const room = await roomOf(page);
  const ship = (room.pieces || []).find((p) => p.side === room.you && (p.domain === "sea" || /:sea$/.test(p.id)));
  check(Boolean(ship), "the seat has a ship to order");
  if (!ship) return;
  await clickCell(page, { x: ship.x, y: ship.y });
  await page.waitForFunction(() => window.__chq.state().selected !== null, null, { timeout: 10000 }).catch(() => {});
  const land = (room.sites || []).find((site) => (site.kind === "capital" || site.kind === "city")
    && site.owner === room.you && Math.abs(site.y - ship.y) < 40) || (room.sites || [])[0];
  check(Boolean(land), "there is a land cell inland of the ship");
  if (!land) return;
  await hoverCell(page, { x: land.x, y: land.y });
  const note = await boardNote(page);
  check(!/^Route:/.test(note) && note.length > 0, "the plan for a ship onto land is refused", note);
  const before = await page.evaluate(() => window.__chq.wire().length);
  await clickCell(page, { x: land.x, y: land.y });
  await sleep(700);
  const said = await toast(page);
  const wire = await page.evaluate((from) => window.__chq.wire().slice(from), before);
  const applied = wire.some((line) => /^ordered/.test(line));
  check(!applied, "a ship order onto land is refused, not applied", said + " / " + wire.join(" | "));
  check(/sea|water|land|reach|route|refus|no /i.test(said + note), "the refusal says why", said);
}

async function runRounds(page, rounds) {
  await page.click("#clockBtn");
  const started = await roomOf(page);
  const from = Number(started.round) || 0;
  const reached = await page.waitForFunction((wanted) => window.__chq.room() && Number(window.__chq.room().round) >= wanted,
    from + rounds, { timeout: Math.max(120000, rounds * 9000), polling: 250 }).then(() => true).catch(() => false);
  const room = await roomOf(page);
  check(reached && Number(room.round) >= from + rounds, "the clock ran " + rounds + " rounds",
    "round " + room.round + " from " + from);
  const log = await page.evaluate(() => window.__chq.log());
  const paid = log.filter((line) => /paid [\d.]+b from \d+ cit/.test(String(line.text)));
  check(paid.length > 0, "income arrives, in billions with its source", JSON.stringify(log.slice(-4)));
  return room;
}

async function reloadAndResume(page, before) {
  const id = before.id;
  const round = Number(before.round) || 0;
  // PB-246: the arm is TIMED and it RE-ASKS ONCE. A single wait graded a timeout as "did not
  // rejoin"; now a missed rejoin gets one more reload+wait before it is called, and every ask
  // reports its own wall time and what the room itself said (`room.note`) — the page's reason, not
  // ours. Two asks, one row: the count does not move.
  const asks = [];
  let now = null;
  for (let attempt = 1; attempt <= 2 && !now; attempt += 1) {
    const started = Date.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    const flashed = await page.evaluate(() => document.body.classList.contains("booting"));
    const rejoined = await page.waitForFunction((wanted) => {
      const r = window.__chq && window.__chq.room();
      return r && r.id === wanted;
    }, id, { timeout: 30000, polling: 100 }).then(() => true).catch(() => false);
    const ms = Date.now() - started;
    const cur = await roomOf(page).catch(() => null);
    asks.push({
      attempt, ms, rejoin: rejoined, bootingFlash: flashed,
      round: cur ? Number(cur.round) : null, note: cur ? String(cur.note || "") : "(no room)",
    });
    if (rejoined) now = cur;
  }
  const wall = asks[asks.length - 1].ms;
  const totalMs = asks.reduce((sum, a) => sum + Number(a.ms || 0), 0);
  const perAsk = asks.map((a) => a.ms + "ms" + (a.rejoin ? "" : " (missed)")).join(", ");
  const said = asks.map((a) => a.note || "(room said nothing)").join(" | ");
  check(Boolean(now), "a reloaded page rejoins the same match",
    "id " + id + " after " + asks.length + " ask(s) [" + perAsk + "] " + JSON.stringify(asks));
  check(Boolean(now) && Number(now.round) >= round, "the match resumes at its round, not at zero",
    (now ? "round " + now.round + " from " + round : "no room") + ", wall " + totalMs + " ms over "
      + asks.length + " ask(s) [" + perAsk + "], room said " + JSON.stringify(said));
  const booting = await page.evaluate(() => document.body.classList.contains("booting"));
  check(!booting || asks.some((a) => a.bootingFlash === false), "the reload boots through the session check");
  const banner = await page.evaluate(() => {
    const el = document.querySelector("#pauseBanner");
    return el && !el.classList.contains("hidden") ? el.textContent : "";
  });
  check(/Paused - press Play to resume/.test(banner), "a reloaded match says it is paused", banner);
  // The row that used to be `Date.now() - started > 0` — true by construction. It now carries the
  // number it names: the TOTAL wall time across the asks (per ask in brackets, a miss marked), the
  // bound each ask's own wait allows, and the room's own words rather than the harness's.
  check(totalMs > 0 && totalMs < 30000 * asks.length + 5000, "reload took " + totalMs + " ms over "
    + asks.length + " ask(s) [" + perAsk + "], last rejoin in " + wall + " ms, room said " + JSON.stringify(said));
  await assertNoEmail(page, "after a reload");
}

// PB-118: the footer names the served build, and it names it on the same source `/api/version`
// does. This is resolution A's assertion kept beside contract B's client change: a page loaded
// after the deploy must read the live short sha and the full commit, not a string baked at build
// time. The stale-tab half (a deploy under an open tab, no reload) is not a thing this file can
// stage against live; it is measured on a server swap by the version-leg harness, and the node
// pin pb118_build_footer holds the three call sites that make it work.
async function assertBuildFooter(page, where) {
  const live = await fetch(BASE + "/api/version").then((res) => res.json()).catch(() => null);
  const shown = await page.evaluate(() => {
    const el = document.querySelector("#buildCommit");
    return el ? { text: el.textContent, title: el.title } : null;
  });
  check(Boolean(live && live.short) && Boolean(shown) && shown.text === "build " + live.short,
    "the footer names the live build " + where,
    "footer " + JSON.stringify(shown) + " vs live " + JSON.stringify(live));
  check(Boolean(live && live.commit) && Boolean(shown) && shown.title === live.commit,
    "the footer's title carries the full live commit " + where,
    "title " + JSON.stringify(shown && shown.title) + " vs live " + JSON.stringify(live && live.commit));
}

// ---------------------------------------------------------------- PB-713: the save/reload parity

// PB-713 (PM 15023): the PB-710 hand-check, made a standing leg. The payday is computed from the
// site table's own subtype byte, and a reload is the pack/unpack round trip in rooms.mjs. A load
// that drops the byte falls back to the site's kind (the PB-710 defect: a 2023 room paid by the era
// table's 3/4 instead of its drawn 1/2), so this leg grades two facts across one reload of one
// match:
//   * the census of every site the seat is sent - id, kind, subtype, owner - is identical on both
//     sides of the round trip (1942 and 2023, the drawn capitals included);
//   * the payday of rounds 1-8 equals the payday of rounds 9-16, round for round, across it.
// The round trip is the page's own doors: Save Game, a page reload, then Resume Saved War, which
// rebuilds the match through rooms.unpackMatch in a new room. A page reload alone never touches the
// in-memory match (measured with the mutant below), so a leg that only reloaded would be grading
// nothing on the save path the card names.
// The per-round figure comes from the seat's own round log (the `income` producer's line), not from
// a purse total: a capture reward moves the purse but not the payday, and the log line names the
// round it was written in and the number of cities that paid it.
const PAY_LINE = /^paid ([\d.]+b) from (\d+) cit(?:y|ies)$/;

function censusOf(room) {
  return ((room && Array.isArray(room.sites)) ? room.sites : []).filter(Boolean).map((site) => [
    String(site.id),
    String(site.kind === undefined ? "" : site.kind),
    String(site.siteKind === undefined ? "" : site.siteKind),
    String(site.type === undefined ? "?" : site.type),
    String(site.owner === undefined || site.owner === null ? "neutral" : site.owner),
  ].join(":")).sort();
}

function censusDiff(before, after) {
  const was = new Map(before.map((row) => [row.split(":")[0], row]));
  const now = new Map(after.map((row) => [row.split(":")[0], row]));
  const changed = [];
  for (const [id, row] of was) if (now.get(id) !== row) changed.push((now.get(id) || "gone") + " (was " + row + ")");
  for (const [id, row] of now) if (!was.has(id)) changed.push(row + " (new)");
  return changed;
}

// Read the seat's payday lines and key them by the round the server wrote them in. Called after
// every wait rather than once at the end: the page keeps 240 lines, so a long match would prune
// round 1 before round 16 was read.
async function collectPay(page, pay) {
  const lines = await page.evaluate(() => window.__chq.log());
  for (const line of Array.isArray(lines) ? lines : []) {
    const hit = PAY_LINE.exec(String(line.text));
    if (!hit) continue;
    const round = Number(line.round) || 0;
    if (round > 0 && !pay.has(round)) {
      pay.set(round, { line: String(line.text), amount: hit[1], cities: Number(hit[2]) });
    }
  }
  return pay;
}

async function runToRound(page, target, pay) {
  const reached = await page.waitForFunction(
    (wanted) => window.__chq.room() && Number(window.__chq.room().round) >= wanted,
    target, { timeout: Math.max(120000, target * 9000), polling: 200 }
  ).then(() => true).catch(() => false);
  await sleep(750);
  await collectPay(page, pay);
  return reached;
}

async function holdTheClock(page) {
  await page.click("#clockBtn");
  return page.waitForFunction(() => {
    const cur = window.__chq.room();
    return Boolean(cur) && String(cur.clock || "") !== "running";
  }, null, { timeout: 15000, polling: 100 }).then(() => true).catch(() => false);
}

// The save door the page actually has: Save Game files the war under a name, and Resume Saved War
// rebuilds it through rooms.unpackMatch in a NEW room. That round trip is where a dropped byte
// bites; a page reload on its own leaves the in-memory match untouched (measured: the mutant below
// stayed green on a plain reload), which is why the leg saves, reloads, and resumes.
async function saveNamedWar(page, label) {
  const slug = String(label).replace(/[^a-z0-9]+/gi, "").slice(0, 12) || "war";
  const name = "pb713 " + slug + " " + Date.now().toString(36).slice(-6);
  await page.click("#saveBtn");
  await page.waitForSelector("#saveForm:not(.hidden)", { timeout: 10000 });
  await page.fill("#saveName", name);
  await page.click("#saveGo");
  const saved = await page.waitForFunction(() => {
    const panel = document.getElementById("savePanel");
    const said = window.__chq.toast();
    return Boolean(panel && panel.classList.contains("hidden")) && /Saved war/.test(said);
  }, null, { timeout: 20000, polling: 100 }).then(() => true).catch(() => false);
  return { name, saved };
}

// A page reload first (the card's own sentence), then the resume from the account's slot list.
async function reloadThenResume(page, name) {
  await quitMatch(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 })
    .catch(() => {});
  await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 }).catch(() => {});
  await page.click("#resumeWarBtn");
  await page.waitForSelector("#slotsPanel:not(.hidden)", { timeout: 10000 });
  const listed = await page.waitForFunction((wanted) => [...document.querySelectorAll("#slotList button.slotrow")]
    .some((row) => row.dataset.name === wanted), name, { timeout: 20000, polling: 100 })
    .then(() => true).catch(() => false);
  if (!listed) return { listed: false, room: null };
  await page.evaluate((wanted) => {
    const row = [...document.querySelectorAll("#slotList button.slotrow")]
      .find((node) => node.dataset.name === wanted);
    if (row) row.click();
  }, name);
  const back = await page.waitForFunction(() => Boolean(window.__chq.room()), null, { timeout: 30000, polling: 100 })
    .then(() => true).catch(() => false);
  return { listed: true, room: back ? await roomOf(page).catch(() => null) : null };
}

// 1942 pays every round, so one match carries both facts: eight rounds of pay, a held clock, the
// save, a page reload and the resume, then eight more rounds whose figures are the first eight's.
async function reloadPayParity(page) {
  await page.selectOption('#launch select[name="era"]', "1942");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "1942",
    null, { timeout: 20000, polling: 100 });
  const opened = await roomOf(page);
  check(Boolean(opened && opened.seat), "the 1942 pay/reload match opens");

  const pay = new Map();
  await page.click("#clockBtn");
  await runToRound(page, 8, pay);
  const firstHalf = [...pay.entries()].filter(([round]) => round <= 8).sort((a, b) => a[0] - b[0]);
  check(firstHalf.length === 8, "the 1942 leg paid on all eight rounds before the save",
    firstHalf.map(([round, row]) => "r" + round + " " + row.line).join(", ") || "(no pay line)");

  // Held before the read: a running clock would let a round (and a bot move) land between the
  // census and the save, and the diff would grade that instead of the round trip.
  const held = await holdTheClock(page);
  const beforeRoom = await roomOf(page);
  const savedRound = Number(beforeRoom && beforeRoom.round) || 0;
  const censusBefore = censusOf(beforeRoom);
  const saved = held ? await saveNamedWar(page, "pay") : { name: "", saved: false };
  const back = saved.saved ? await reloadThenResume(page, saved.name) : { listed: false, room: null };
  const censusAfter = censusOf(back.room);
  const changed = censusDiff(censusBefore, censusAfter);

  check(Boolean(back.room) && Number(back.room.round) === savedRound && savedRound >= 8,
    "the saved war comes back at the round it was saved at, after a page reload",
    !saved.saved ? "the Save Game panel did not confirm"
      : !back.listed ? "the saved war is not in the account's slot list"
        : !back.room ? "the resume opened no room"
          : "resumed round " + back.room.round + " (saved at " + savedRound + "), name \"" + saved.name + "\"");

  check(Boolean(back.room) && held && censusAfter.length === censusBefore.length && changed.length === 0,
    "the 1942 site census is the same after the save and the reload",
    !back.room ? "the page did not rejoin the match"
      : !held ? "the clock did not hold before the save"
        : changed.length ? changed.slice(0, 4).join(" | ") + " (" + changed.length + " of " + censusBefore.length + " changed)"
          : censusAfter.length + "/" + censusBefore.length + " rows, type+kind+owner identical");

  await page.click("#clockBtn");
  await runToRound(page, 16, pay);
  await collectPay(page, pay);
  const pairs = [];
  const misses = [];
  for (let round = 1; round <= 8; round += 1) {
    const was = pay.get(round);
    const now = pay.get(round + 8);
    pairs.push("r" + round + "=" + (was ? was.amount + "/" + was.cities + "c" : "?")
      + " r" + (round + 8) + "=" + (now ? now.amount + "/" + now.cities + "c" : "?"));
    if (!was || !now || was.line !== now.line) misses.push("r" + round + " vs r" + (round + 8));
  }
  check(misses.length === 0, "each round pays what its counterpart paid before the reload",
    (misses.length ? "differs at " + misses.join(", ") + " :: " : "") + pairs.join(", "));
  // The figures themselves, on the record: a green row that does not say what it measured reads the
  // same as a row that measured nothing.
  console.log("PB713 pay 1942  " + pairs.join("  |  "));
  console.log("PB713 census 1942  " + censusAfter.length + " rows before, " + censusBefore.length
    + " after; typed " + censusBefore.filter((row) => !/:\?:/.test(row)).length + "/" + censusBefore.length
    + "; blue " + censusBefore.filter((row) => /:blue$/.test(row)).length
    + ", red " + censusBefore.filter((row) => /:red$/.test(row)).length
    + ", neutral " + censusBefore.filter((row) => /:neutral$/.test(row)).length);
  await quitMatch(page);
}

// 2023's capitals are DRAWN (subtype 1 blue / 2 red, capitals.applyCapitalSubtypes), which is the
// year PB-710 broke on reload: the row came back without the byte and the room paid by kind. So the
// census has to carry the drawn subtypes on both sides of the round trip, not merely match itself.
async function reloadCensus2023(page) {
  await page.selectOption('#launch select[name="era"]', "2023");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction(() => window.__chq.room() && String(window.__chq.room().era) === "2023",
    null, { timeout: 20000, polling: 100 });
  const opened = await roomOf(page);
  const censusBefore = censusOf(opened);
  const blue = censusBefore.filter((row) => /:1:blue$/.test(row));
  const red = censusBefore.filter((row) => /:2:red$/.test(row));
  check(blue.length >= 1 && red.length >= 1,
    "the 2023 census carries the drawn capitals (subtype 1 blue / 2 red) before the save",
    "blue " + JSON.stringify(blue) + " red " + JSON.stringify(red));

  const saved = await saveNamedWar(page, "census");
  const back = saved.saved ? await reloadThenResume(page, saved.name) : { listed: false, room: null };
  const censusAfter = censusOf(back.room);
  const changed = censusDiff(censusBefore, censusAfter);
  check(Boolean(back.room) && censusAfter.length === censusBefore.length && changed.length === 0,
    "the 2023 site census is the same after the save and the reload",
    !saved.saved ? "the Save Game panel did not confirm"
      : !back.room ? "the saved war did not resume"
        : changed.length ? changed.slice(0, 4).join(" | ") + " (" + changed.length + " of " + censusBefore.length + " changed)"
          : censusAfter.length + "/" + censusBefore.length + " rows, drawn capitals included");
  console.log("PB713 census 2023  " + censusAfter.length + " rows before, " + censusBefore.length
    + " after; drawn capitals blue " + JSON.stringify(blue) + " red " + JSON.stringify(red));
  await quitMatch(page);
}

// ---------------------------------------------------------------- main

const main = async () => {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: !HEADED });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on("dialog", (dialog) => dialog.accept().catch(() => {}));
  page.on("pageerror", (err) => check(false, "no page errors", String(err && err.message)));

  try {
    // The setup numbers the lobby itself reads: START_MONEY per era.
    const setup = await fetch(BASE + "/api/setup").then((res) => res.json());
    check(Boolean(setup && setup.startPool), "the server publishes its setup table");
    // PB-485: "setup lists it" is an assertion, not a side effect of the walk. Compared both ways,
    // because an era the server publishes and the leg never plays is the same gap as the reverse.
    const setupEras = Array.isArray(setup && setup.eras) ? setup.eras.map(String) : [];
    check(
      ERAS.every((era) => setupEras.includes(era)) && setupEras.every((era) => ERAS.includes(era)),
      "the setup list and the standing leg name the same eras",
      "setup [" + setupEras.join(",") + "] vs leg [" + ERAS.join(",") + "]"
    );
    // Which tree the counts are about, read from the server rather than assumed from the URL.
    SERVED = await fetch(BASE + "/api/version").then((res) => res.json()).catch(() => null);
    check(Boolean(SERVED && SERVED.short), "the server publishes its build identity",
      SERVED ? JSON.stringify(SERVED) : "no /api/version");
    // The instrument is gated like the server is: a count is attributable only if this file can
    // say which bytes produced it. Asserted, not printed — the identity line was decorative while
    // it was only a console.log argument (T-027 follow-up).
    HARNESS_LINE = harnessLine();
    check(/^harness md5=[0-9a-f]{32} bytes=[1-9][0-9]* git=\S+( \(.+\))?$/u.test(HARNESS_LINE),
      "the summary can name the harness by bytes and tree", HARNESS_LINE);

    await signIn(page, context);
    await assertNoEmail(page, "in the lobby");
    await assertBuildFooter(page, "on the lobby after the load");

    await eachEra(page, setup);
    await offlinePlay(page, context);

    // The acted-on match: one era, played.
    await page.selectOption('#launch select[name="era"]', PLAY_ERA);
    await page.click('#launch button[type=submit]');
    await page.waitForFunction((era) => window.__chq.room() && String(window.__chq.room().era) === era,
      PLAY_ERA, { timeout: 20000 });
    const opened = await roomOf(page);
    check(Boolean(opened), "the " + PLAY_ERA + " match to play is open");

    // PB-245b: leave the cold war before the wartime order flow (a no-op for 1918/1942).
    await beginHostilities(page);
    check(await page.evaluate(() => {
      const peace = (window.__chq.room() || {}).peace;
      return !peace || peace.active !== true;
    }), "the match is at war before the order flow", "era " + PLAY_ERA);

    await buyInfantry(page);
    await economyDialog(page);
    const target = await moveOrder(page);
    check(Boolean(target), "a destination was ordered");
    await flashExpiry(page);
    await shipOntoLand(page);
    const played = await runRounds(page, ROUNDS);
    await reloadAndResume(page, played);
    await assertBuildFooter(page, "after a reload into a live match");

    // The lobby list, after a reload, is names only.
    check(
      (await page.evaluate(() => window.__chq.users())).every((user) => !EMAIL_SHAPE.test(String(user.username))),
      "the lobby list carries no address"
    );

    await quitMatch(page);
    await assertBuildFooter(page, "back in the lobby after a match");

    // PB-713: the save/reload parity, on its own two matches (1942 for pay and census, 2023 for
    // the drawn capitals). Each opens and quits itself, so the lobby state above is not disturbed.
    await reloadPayParity(page);
    await reloadCensus2023(page);
    await assertBuildFooter(page, "after the PB-713 reload legs");

  } catch (err) {
    check(false, "the run finished", String((err && err.stack) || err).split("\n")[0]);
  } finally {
    const failed = summary();
    await browser.close();
    process.exitCode = failed ? 1 : 0;
  }
};

await main();
