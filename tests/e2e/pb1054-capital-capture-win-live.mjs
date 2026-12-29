// PB-1054 page leg: a served-path E2E that WINS BY CAPTURING THE CAPITALS - 1942, two human seats,
// graded on the real page at every arm. Tests-only: no served file is touched.
//
// Card (room #20199): Manual "capture all of the Capital Cities" (manual_pages l.114 / l.475).
//   (a) in 1942, blue takes the last red capital and the blue seat's end screen names blue the winner;
//   (b) the red seat sees the matching loss;
//   (c) the result survives a reload and the lobby or match history shows it finished;
//   (d) control: taking a non-capital city doesn't end the match.
//
// The win path under test (AC1 census): tick.mjs checkWin (:116) reads the era's capital set through
// capitals.mjs holderOf and returns the side holding EVERY capital; tick.mjs (:323) calls it only on
// a round that captured a capital, and on a winner writes match.winner / over / winReason so a reload
// and a reconnect read the same sentence. The end screen is sayResult (web/public/app.js): the seat's
// own end lines come from view.endLinesFor ("We triumphed over villainy!" / "Our noble quest was
// lost!"), over the server's one shared sentence (view.resultNote: "Blue wins: <capital> fell at
// round N, and blue holds every capital (6 of 6).").
//
// STAGING MECHANISM (pb275's door - an existing test door, no new product door):
//   1. a real 1942 TWO-HUMAN room is opened from the page (pb465's invite door: blue seats, invites
//      red, red accepts - both seats human, real board, real capitals, real tick);
//   2. CONTROL: the untouched opening is witnessed - 3 capitals each (London/Washington/Moscow blue,
//      Berlin/Paris/Tokyo red), no winner;
//   3. the clock is held, the server is stopped, and the room's own saved row is read from the data
//      directory's SQLite (openchq.sqlite, table rooms, column state). In that saved state:
//        - siteOwners moves Berlin(11) and Paris(17) from red to blue, so TOKYO(35) is the LAST red
//          capital - the one capture that can end the match;
//        - two blue ground pieces are placed one cell from their targets: one beside Tokyo, one beside
//          the first red non-capital city in site-id order that has a land neighbour and no defender
//          (Warsaw 12);
//        - every red piece within 6 cells of either target is moved to a far empty cell, so neither
//          march meets a defender or an interceptor - the control city falls and the capital falls
//          by MOVEMENT, through the real tick, not through combat luck;
//      match.alarm / match.cityAlarm are cleared (pb275's pattern);
//   4. the server is restarted on the same data directory and both pages reload and re-join their own
//      seat (loadRooms: a room always comes back paused). The marches, the capture and the win are
//      then all the real thing: orders through window.__chq.send (pb607's door - the same socket a
//      click uses), the clock through #clockBtn, the win through tick.mjs checkWin.
// Nothing is stubbed: no engine byte changes, no fake log frame, no selector short-circuit.
//
// The control arm (d) runs FIRST in the same room, so it is the stronger control the card asks for:
// blue already holds 5 of 6 capitals when the non-capital city falls, and the match must NOT end -
// only the last capital does. A checkWin-disabled mutant therefore turns (a)-(c) red and leaves (d)
// green by construction: the capture still happens (owner flips), but no winner is ever written.
//
//   node tests/e2e/pb1054-capital-capture-win-live.mjs                  # own server + data dir
//   node tests/e2e/pb1054-capital-capture-win-live.mjs --out=<dir>      # where shots and the JSON land
//
// This leg stages a saved room, so it starts and restarts its own server: it takes no --url.
// PB-1063 (PM #20351): the leg removes its own mkdtemp data dir in the finally, after the server
// close, on every path that reaches the finally (pass, fail exit, in-try throw, the arm wall-bound
// timeouts). The wrapper's 900 s SIGKILL backstop kills the whole process group and cannot run any
// finally - that path is recorded in the ship row, not papered over. Tests-only: no verdict line,
// no mark, no staged byte changes.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";
import { registerLegAccount } from "./testaccount.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const arg = (name) => (process.argv.find((v) => v.startsWith("--" + name + "=")) || "").slice(name.length + 3);
const GIVEN = (arg("url") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb1054-capital-capture-win-live", arg("out"));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === undefined ? "" : " — " + detail));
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

async function startServer(port, dataDir) {
  const child = spawn(process.execPath, ["web/server/main.mjs"], {
    cwd: root,
    env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write("[srv] " + d));
  child.stderr.on("data", (d) => process.stdout.write("[srv!] " + d));
  const BASE = "http://127.0.0.1:" + port;
  const started = Date.now();
  while (Date.now() - started < 30000) {
    try {
      const res = await fetch(BASE + "/api/version");
      if (res.ok) return { child, BASE };
    } catch { /* still booting */ }
    await sleep(150);
  }
  throw new Error("server did not answer /api/version in 30 s");
}

function stopServer(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill("SIGTERM");
    setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } }, 6000).unref();
  });
}

async function waitFor(fn, label, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await sleep(150);
  }
  console.log("TIMEOUT " + label);
  return false;
}

// tick.mjs's own distance: Chebyshev on the wrapped board.
const wrapX = (x, width) => ((Math.round(Number(x)) % width) + width) % width;
const distance = (ax, ay, bx, by, width) => {
  const dx = Math.abs(ax - bx);
  return Math.max(dx > width / 2 ? width - dx : dx, Math.abs(ay - by));
};

const textOf = (page, selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  return el ? String(el.textContent || "") : null;
}, selector);

const snapshot = (page) => page.evaluate(() => {
  const room = window.__chq.room ? window.__chq.room() : null;
  const el = document.getElementById("result");
  return {
    id: room ? room.id : null,
    era: room ? String(room.era || "") : "",
    round: room ? Number(room.round) || 0 : 0,
    clock: room ? room.clock : null,
    you: room ? room.you : null,
    over: room ? Boolean(room.over) : false,
    winner: room ? room.winner || null : null,
    speed: room ? Number(room.speed) || 0 : 0,
    resultLine: window.__chq.result ? String(window.__chq.result() || "") : "",
    resultText: el ? String(el.textContent || "") : null,
    capitalList: room && Array.isArray(room.capitalList)
      ? room.capitalList.map((c) => ({ siteId: Number(c.siteId), name: String(c.name || ""), owner: c.owner || null }))
      : [],
    siteOwners: room && Array.isArray(room.sites)
      ? Object.fromEntries(room.sites.map((s) => [Number(s.id), s.owner || null]))
      : {},
  };
});

const ownerCount = (capitalList) => {
  const out = { blue: 0, red: 0, other: 0 };
  for (const c of capitalList || []) out[c.owner === "blue" || c.owner === "red" ? c.owner : "other"] += 1;
  return out;
};

async function register(page, name) {
  await page.goto(BASE0 + "/");
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  await registerLegAccount(page, {
    username: name,
    password: "pb1054-Passw0rd-" + Math.floor(Math.random() * 1e6),
    base: BASE0,
  });
  await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
}

let BASE0 = "";

async function rejoin(page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__chq.room() && window.__chq.room().seat), null, { timeout: 30000, polling: 120 });
  await sleep(700);
}

async function ensureHeld(page) {
  const clock = await page.evaluate(() => (window.__chq.room() || {}).clock);
  if (clock === "running") {
    await page.click("#clockBtn");
    await page.waitForFunction(() => window.__chq.room().clock === "held", null, { timeout: 20000, polling: 100 });
  }
}

// The march bound: an adjacent cell is one round of movement, so 40 rounds is generous. Past the
// bound the leg prints the refusal with the rounds it observed and marks the arm - never a claim.
const ROUND_BOUND = 40;
const MARCH_WALL_MS = 180000;

async function waitForSiteOwner(page, siteId, wantOwner) {
  const t0 = Date.now();
  let rounds = 0;
  while (Date.now() - t0 < MARCH_WALL_MS) {
    const now = await snapshot(page);
    rounds = Math.max(rounds, now.round);
    if (now.siteOwners[Number(siteId)] === wantOwner) return { ok: true, rounds };
    if (rounds > ROUND_BOUND) return { ok: false, rounds, refusal: "round bound " + ROUND_BOUND + " reached" };
    await sleep(400);
  }
  return { ok: false, rounds, refusal: "wall bound " + MARCH_WALL_MS + " ms reached" };
}

async function waitForWin(page) {
  const t0 = Date.now();
  let rounds = 0;
  while (Date.now() - t0 < MARCH_WALL_MS) {
    const now = await snapshot(page);
    rounds = Math.max(rounds, now.round);
    if (now.over && now.winner) return { ok: true, rounds, winner: now.winner };
    if (rounds > ROUND_BOUND) return { ok: false, rounds, refusal: "round bound " + ROUND_BOUND + " reached" };
    await sleep(400);
  }
  return { ok: false, rounds, refusal: "wall bound " + MARCH_WALL_MS + " ms reached" };
}

async function main() {
  const { chromium } = await loadPlaywright();
  if (GIVEN) throw new Error("this leg stages a saved room, so it starts and restarts its own server: run it with no --url.");
  const port = await freePort();
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb1054-"));
  let { child, BASE } = await startServer(port, dataDir);
  BASE0 = BASE;

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const blueCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const redCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const blue = await blueCtx.newPage();
  const red = await redCtx.newPage();
  const errors = [];
  for (const page of [blue, red]) {
    page.on("pageerror", (err) => errors.push(String(err && err.message ? err.message : err)));
  }
  const stamp = Date.now().toString(36);
  const blueName = "pb1054b" + stamp;
  const redName = "pb1054r" + stamp;
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + ".png") });

  try {
    // ---- OPEN: a real 1942 two-human room (pb465's invite door) ---------------------------------
    await register(red, redName);
    await sleep(400);
    await register(blue, blueName);
    await sleep(1200);
    await blue.selectOption('#launch select[name="era"]', "1942");
    await blue.selectOption('#launch select[name="side"]', "blue");
    const invited = await waitFor(async () => blue.evaluate((who) => {
      const row = [...document.querySelectorAll("#people li.person")]
        .find((li) => (li.querySelector("span") || {}).textContent === who);
      const button = row && row.querySelector("button");
      if (!button) return false;
      button.click();
      return true;
    }, redName), "the Invite row for " + redName, 30000);
    mark("OPEN: blue found red and pressed Invite", invited, redName);
    if (!invited) throw new Error("no invite row for " + redName);
    await red.waitForSelector("#invites .invite button", { timeout: 20000 });
    await red.evaluate(() => {
      const button = [...document.querySelectorAll("#invites .invite button")].find((b) => /accept/i.test(b.textContent));
      (button || document.querySelector("#invites .invite button")).click();
    });
    const inRoom = (page, side) => waitFor(async () => {
      const state = await page.evaluate(() => Boolean(window.__chq.room() && window.__chq.room().seat));
      if (!state) return false;
      return page.evaluate((want) => Boolean(window.__chq.room() && window.__chq.room().you === want), side);
    }, "seat " + side, 25000);
    const seated = (await inRoom(blue, "blue")) && (await inRoom(red, "red"));
    mark("OPEN: both seats hold the 1942 match", seated, blueName + " (blue) v " + redName + " (red)");
    if (!seated) throw new Error("the two-human room never seated both sides");

    // ---- CONTROL: the untouched opening witnesses what staging must change -----------------------
    const open = await snapshot(blue);
    const openCounts = ownerCount(open.capitalList);
    mark("CONTROL: the untouched 1942 opening holds 3 capitals each and no winner",
      open.over === false && open.winner === null && openCounts.blue === 3 && openCounts.red === 3,
      "round " + open.round + ", owners " + JSON.stringify(openCounts) + ", " + JSON.stringify(open.capitalList.map((c) => c.name + " " + c.owner)));

    // ---- HOLD, then stop the server so the row is written with nothing in flight -----------------
    await ensureHeld(blue);
    await sleep(600);
    await stopServer(child);
    child = null;

    // ---- STAGE: the saved room's own row (pb275's door) -------------------------------------------
    const { DatabaseSync } = await import("node:sqlite");
    const dbPath = path.join(dataDir, "openchq.sqlite");
    const db = new DatabaseSync(dbPath);
    const row = db.prepare("SELECT id, era, clock, state FROM rooms ORDER BY saved_at DESC LIMIT 1").get();
    if (!row) throw new Error("no room row in " + dbPath);
    const state = JSON.parse(row.state);
    const match = state.match;
    if (!match || !Array.isArray(match.pieces)) throw new Error("the saved row carries no match");

    // Board facts from the worktree's OWN board code - test-side arithmetic, no product door.
    const { boardPayload, matchSites } = await import(path.join(root, "web", "server", "board.mjs"));
    const { capitalSet } = await import(path.join(root, "web", "server", "capitals.mjs"));
    const payload = boardPayload(process.env, "1942");
    const sites = matchSites("1942", payload);
    const caps = capitalSet("1942", sites, undefined);
    const W = Number(payload.width) || 320;
    const H = Number(payload.height) || 136;
    const terrainAt = (x, y) => Number(payload.cells[(((y % H) + H) % H) * W + (((x % W) + W) % W)]);
    const isWater = (code) => [0, 1, 2, 3].includes(code); // ocean, docks, shallows, lake
    const capIdSet = new Set(caps.list.map((c) => Number(c.siteId)));

    // Tokyo: the era's last red capital after the owner move below.
    const tokyoCap = caps.list.find((c) => /tokyo/i.test(String(c.name))) || caps.list.find((c) => Number(c.siteId) === 35);
    if (!tokyoCap) throw new Error("the 1942 capital set carries no Tokyo");
    const tokyo = sites.find((s) => Number(s.id) === Number(tokyoCap.siteId));
    if (!tokyo) throw new Error("no live site for Tokyo");

    // The control city: the first red non-capital CITY in site-id order with no red piece on its cell
    // and at least one non-water neighbour cell. (Measured: Warsaw 12 - all eight neighbours city
    // terrain, no defender.)
    const redCities = sites
      .filter((s) => s.owner === "red" && s.siteKind === "city" && !capIdSet.has(Number(s.id)))
      .sort((a, b) => Number(a.id) - Number(b.id));
    const NEIGHBOURS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
    const occupied = new Set(match.pieces.map((p) => Number(p.x) + "," + Number(p.y)));
    const freeNeighbour = (site) => {
      for (const [dx, dy] of NEIGHBOURS) {
        const nx = wrapX(Number(site.x) + dx, W);
        const ny = (((Number(site.y) + dy) % H) + H) % H;
        if (isWater(terrainAt(nx, ny))) continue;
        if (occupied.has(nx + "," + ny)) continue;
        return { x: nx, y: ny, terrain: terrainAt(nx, ny) };
      }
      return null;
    };
    let city = null;
    let cityCell = null;
    for (const candidate of redCities) {
      const defended = match.pieces.some((p) => Number(p.x) === Number(candidate.x) && Number(p.y) === Number(candidate.y));
      if (defended) continue;
      const n = freeNeighbour(candidate);
      if (n) { city = candidate; cityCell = n; break; }
    }
    if (!city) throw new Error("no red non-capital city with a free land neighbour");

    // The two attackers: the first two blue ground pieces in id order (infantry captures cities).
    const blueGround = match.pieces
      .filter((p) => p && p.side === "blue" && p.domain === "land" && p.kind !== "aircraft")
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (blueGround.length < 2) throw new Error("fewer than two blue ground pieces in the saved room");
    const attackerA = blueGround[0]; // Tokyo
    const attackerB = blueGround[1]; // the control city
    const tokyoCell = freeNeighbour(tokyo);
    if (!tokyoCell) throw new Error("Tokyo has no free land neighbour");

    const before = {
      attackerA: { id: attackerA.id, x: attackerA.x, y: attackerA.y },
      attackerB: { id: attackerB.id, x: attackerB.x, y: attackerB.y },
    };

    // 1. owners: every red capital EXCEPT Tokyo moves to blue - Tokyo becomes the last red capital.
    const owners = match.siteOwners;
    if (!owners || !Array.isArray(owners.blue) || !Array.isArray(owners.red)) throw new Error("the saved row carries no siteOwners");
    const movedOwners = [];
    for (const c of caps.list) {
      const id = Number(c.siteId);
      if (id === Number(tokyoCap.siteId)) continue;
      const at = owners.red.indexOf(id);
      if (at >= 0) {
        owners.red.splice(at, 1);
        owners.blue.push(id);
        movedOwners.push(c.name + "(" + id + ")");
      }
    }

    // 2. relocate every red piece within 6 cells of either target to a far empty cell (>=12 from
    //    both), so neither march meets a defender or an interceptor. Ground -> non-water, sea ->
    //    ocean/shallows, air -> anywhere. First free cell in scan order: deterministic.
    const targets = [{ x: Number(tokyo.x), y: Number(tokyo.y) }, { x: Number(city.x), y: Number(city.y) }];
    const farFrom = (x, y) => targets.every((t) => distance(x, y, t.x, t.y, W) >= 12);
    const relocated = [];
    const takeFree = (mode) => {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (!farFrom(x, y)) continue;
          if (occupied.has(x + "," + y)) continue;
          const code = terrainAt(x, y);
          const water = isWater(code);
          const ok = mode === "any" ? true : mode === "sea" ? [0, 2].includes(code) : !water;
          if (!ok) continue;
          occupied.add(x + "," + y);
          return { x, y, terrain: code };
        }
      }
      return null;
    };
    for (const p of match.pieces) {
      if (!p || p.side !== "red") continue;
      const near = targets.some((t) => distance(Number(p.x), Number(p.y), t.x, t.y, W) <= 6);
      if (!near) continue;
      occupied.delete(Number(p.x) + "," + Number(p.y));
      const mode = p.kind === "aircraft" ? "any" : (p.domain === "sea" ? "sea" : "land");
      const cell = takeFree(mode);
      if (!cell) throw new Error("no free cell to relocate " + p.id + " to");
      p.x = cell.x;
      p.y = cell.y;
      p.path = [];
      delete p.startingDestination;
      relocated.push({ id: p.id, kind: p.kind, to: cell.x + "," + cell.y });
    }

    // 2b. occupy() re-reads EVERY site's owner from piece placement on every round (economy.mjs:
    // the flip and its capture event are one path), so a wrong-side piece still standing on a
    // capital whose owner I just moved would flip it straight back before the win check reads it -
    // measured: Berlin/Paris reverted to red on the first tick and the Tokyo capture ended nothing.
    // Relocate every wrong-side piece standing on a staged capital's cell, same far-cell door.
    const stagedOwner = new Map();
    for (const id of owners.blue) stagedOwner.set(Number(id), "blue");
    for (const id of owners.red) stagedOwner.set(Number(id), "red");
    const cleared = [];
    for (const cap of caps.list) {
      const want = stagedOwner.get(Number(cap.siteId));
      if (!want) continue;
      const wrong = want === "blue" ? "red" : "blue";
      for (const p of match.pieces) {
        if (!p || p.side !== wrong) continue;
        if (Number(p.x) !== Number(cap.x) || Number(p.y) !== Number(cap.y)) continue;
        occupied.delete(Number(p.x) + "," + Number(p.y));
        const mode = p.kind === "aircraft" ? "any" : (p.domain === "sea" ? "sea" : "land");
        const cell = takeFree(mode);
        if (!cell) throw new Error("no free cell to relocate " + p.id + " off " + cap.name);
        p.x = cell.x;
        p.y = cell.y;
        p.path = [];
        delete p.startingDestination;
        occupied.add(cell.x + "," + cell.y);
        cleared.push({ id: p.id, off: cap.name, to: cell.x + "," + cell.y });
      }
    }

    // 3. teleport the attackers one cell from their targets (pb275's piece move).
    for (const [piece, cell] of [[attackerA, tokyoCell], [attackerB, cityCell]]) {
      occupied.delete(Number(piece.x) + "," + Number(piece.y));
      piece.x = cell.x;
      piece.y = cell.y;
      piece.path = [];
      delete piece.startingDestination;
      occupied.add(cell.x + "," + cell.y);
    }
    match.alarm = {};
    match.cityAlarm = {};

    db.prepare("UPDATE rooms SET state = ? WHERE id = ?").run(JSON.stringify(state), row.id);
    db.close();
    const staged = {
      roomId: row.id,
      ownersMovedToBlue: movedOwners,
      tokyo: { cell: { x: Number(tokyo.x), y: Number(tokyo.y) }, attacker: attackerA.id, from: { x: tokyoCell.x, y: tokyoCell.y } },
      city: { id: Number(city.id), name: city.name, cell: { x: Number(city.x), y: Number(city.y) }, attacker: attackerB.id, from: { x: cityCell.x, y: cityCell.y } },
      relocated,
      clearedOffCapitals: cleared,
      before,
    };
    mark("STAGING: the saved row carries blue holding every capital but Tokyo, two attackers one cell out, and no red piece near either target",
      movedOwners.length >= 1 && relocated.length >= 1,
      JSON.stringify(staged));

    // ---- RESTART on the same data directory: the room comes back held (loadRooms) ----------------
    ({ child, BASE } = await startServer(port, dataDir));
    BASE0 = BASE;
    await rejoin(blue);
    await rejoin(red);

    // Speed 6 so the two marches commit in seconds (pb205's door); informational, not an arm.
    for (let i = 0; i < 5; i += 1) await blue.click("#speedUp").catch(() => {});
    await sleep(400);

    // ---- STAGING WITNESS: the arm's own precondition, read off the page ---------------------------
    const witness = await snapshot(blue);
    const witnessCounts = ownerCount(witness.capitalList);
    const tokyoOwner = witness.siteOwners[Number(tokyoCap.siteId)];
    const cityOwner = witness.siteOwners[Number(city.id)];
    const nearTokyo = await blue.evaluate((cell) => {
      const room = window.__chq.room();
      return (room.pieces || []).filter((p) => {
        const dx = Math.abs(Number(p.x) - Number(cell.x));
        const dy = Math.abs(Number(p.y) - Number(cell.y));
        return p.side === "red" && Math.max(dx > 160 ? 320 - dx : dx, dy) <= 2;
      }).length;
    }, { x: Number(tokyo.x), y: Number(tokyo.y) });
    mark("STAGING WITNESS: blue holds 5 of 6 capitals, Tokyo is the last red capital, no red piece within 2 of it",
      witnessCounts.blue === 5 && witnessCounts.red === 1 && tokyoOwner === "red" && cityOwner === "red" && nearTokyo === 0,
      "owners " + JSON.stringify(witnessCounts) + ", Tokyo " + tokyoOwner + ", " + city.name + " " + cityOwner +
        ", red within 2 of Tokyo " + nearTokyo + ", speed " + witness.speed + ", round " + witness.round);

    // ---- (d) CONTROL FIRST: a non-capital city falls and the match does NOT end --------------------
    await blue.evaluate((order) => window.__chq.send(order), {
      op: "order", piece: String(attackerB.id), to: { x: Number(city.x), y: Number(city.y) },
    });
    await sleep(1200);
    const flashD = await textOf(blue, "#flash");
    await blue.click("#clockBtn");
    const flipD = await waitForSiteOwner(blue, city.id, "blue");
    await blue.click("#clockBtn").catch(() => {}); // hold: the capture has committed
    const afterD = await snapshot(blue);
    mark("(d) CONTROL: blue took the non-capital city " + city.name + " through the real tick and the match is still running",
      flipD.ok && afterD.over === false && afterD.winner === null && afterD.siteOwners[Number(city.id)] === "blue",
      flipD.ok
        ? "city " + city.name + "(" + city.id + ") fell at round " + afterD.round + ", over " + afterD.over +
          ", winner " + afterD.winner + ", ack " + JSON.stringify(flashD)
        : "REFUSAL: " + flipD.refusal + " at round " + flipD.rounds + ", ack " + JSON.stringify(flashD));
    await shot(blue, "d-control-not-over");

    // ---- (a) blue takes the LAST red capital: the win, and the blue seat's end screen --------------
    await blue.evaluate((order) => window.__chq.send(order), {
      op: "order", piece: String(attackerA.id), to: { x: Number(tokyo.x), y: Number(tokyo.y) },
    });
    await sleep(1200);
    const flashA = await textOf(blue, "#flash");
    await blue.click("#clockBtn");
    const win = await waitForWin(blue);
    const afterA = await snapshot(blue);
    const tokyoFell = afterA.siteOwners[Number(tokyoCap.siteId)] === "blue";
    const aCounts = ownerCount(afterA.capitalList);
    mark("(a) blue took the last red capital " + tokyoCap.name + " and the match ended with blue the winner",
      win.ok && win.winner === "blue" && afterA.over === true && tokyoFell,
      win.ok
        ? "Tokyo fell, winner " + afterA.winner + " at round " + afterA.round + ", ack " + JSON.stringify(flashA)
        : "REFUSAL: " + win.refusal + " at round " + win.rounds + ", Tokyo owner " + afterA.siteOwners[Number(tokyoCap.siteId)] +
          ", capitals " + JSON.stringify(aCounts) + ", over " + afterA.over + ", ack " + JSON.stringify(flashA));
    const aText = afterA.resultText || "";
    mark("(a) the blue seat's end screen names blue the winner",
      /We triumphed over villainy!/.test(aText) && /Blue wins: Tokyo fell at round/.test(aText) &&
        /holds every capital \(6 of 6\)/.test(aText),
      JSON.stringify(aText.slice(0, 300)));
    await shot(blue, "a-blue-end-screen");

    // ---- (b) the red seat sees the matching loss ---------------------------------------------------
    const redOver = await waitFor(async () => (await snapshot(red)).over, "the red seat to see the end", 25000);
    const afterB = await snapshot(red);
    const bText = afterB.resultText || "";
    mark("(b) the red seat sees the matching loss over the same shared sentence",
      redOver && afterB.over === true && afterB.winner === "blue" &&
        /Our noble quest was lost!/.test(bText) && /Blue wins: Tokyo fell at round/.test(bText),
      JSON.stringify(bText.slice(0, 300)));
    await shot(red, "b-red-end-screen");

    // ---- (c) the result survives a reload; the match history shows it finished ----------------------
    const beforeReload = afterA.resultText;
    await blue.reload({ waitUntil: "domcontentloaded" });
    await blue.waitForFunction(() => Boolean(window.__chq.room()), null, { timeout: 25000, polling: 120 });
    await sleep(900);
    const afterReload = await snapshot(blue);
    mark("(c) the result survives a reload, byte-identical",
      afterReload.over === true && afterReload.winner === "blue" && afterReload.resultText === beforeReload,
      JSON.stringify({ identical: afterReload.resultText === beforeReload, over: afterReload.over, winner: afterReload.winner }));
    await shot(blue, "c-reload-result");

    // Leave the finished match (pb199's door) -> the lobby -> War films (T-031's list).
    blue.once("dialog", (dialog) => dialog.accept());
    await blue.click('#nav .navbtn[data-dialog="war"]');
    await blue.waitForSelector("#dialogBody button", { timeout: 8000 });
    await blue.evaluate(() => {
      const button = [...document.querySelectorAll("#dialogBody button")].find((b) => /Leave the match/.test(b.textContent || ""));
      if (button) button.click();
    });
    const left = await waitFor(async () => {
      const room = await blue.evaluate(() => (window.__chq.room ? window.__chq.room() : null));
      return !room || !room.id;
    }, "the lobby to come back", 9000);
    mark("(c) leaving the finished match returns to the lobby", left, left ? "lobby" : "still in a room after 9 s");
    let filmRow = null;
    if (left) {
      await blue.waitForSelector("#filmsBtn", { timeout: 8000 }).catch(() => {});
      await blue.evaluate(() => {
        const button = document.getElementById("filmsBtn");
        if (button) button.click();
      });
      const gotRow = await waitFor(async () => {
        filmRow = await blue.evaluate(() => {
          const row = document.querySelector(".filmRow span");
          return row ? String(row.textContent || "") : null;
        });
        return Boolean(filmRow);
      }, "a film row", 15000);
      mark("(c) the match history shows the war finished, blue won",
        gotRow && /1942/.test(filmRow) && /blue won/.test(filmRow),
        JSON.stringify(filmRow));
    } else {
      mark("(c) the match history shows the war finished, blue won", false, "never reached the lobby");
    }
    await shot(blue, "c-films-row");

    mark("no page errors", errors.length === 0, JSON.stringify(errors.slice(0, 3)));
  } finally {
    writeFileSync(path.join(OUT, "pb1054-capital-capture-win-live.json"),
      JSON.stringify({ evidence, base: BASE0, out: OUT, accounts: { blue: blueName, red: redName } }, null, 2));
    for (const ctx of [blueCtx, redCtx]) await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    await stopServer(child);
    // PB-1063: the leg's own mkdtemp data dir is removed here, after the server has exited, on
    // every path that reaches the finally. stopServer resolves on the child's exit event, so no
    // handle is open in the dir at this point.
    rmSync(dataDir, { recursive: true, force: true });
  }
  console.log("PB1054 CAPITAL-WIN ARM " + (failed ? "FAILED " + failed : "PASSED"));
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("LEG ERROR " + (err && err.stack ? err.stack : err));
  process.exit(2);
});