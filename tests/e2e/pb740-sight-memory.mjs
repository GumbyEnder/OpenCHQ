// PB-740: the sight-memory leg. A seat sights an enemy ship, loses sight of it, and the seat's map
// must keep drawing it at the cell it was last seen on - for exactly the 0xc46&7 counter's span -
// and then let it go. The exe keeps that counter in the unit flag byte (`FUN_194c_061c` 7315-7322,
// `+1 & 7` per pass); PB-734 mirrors it per SEAT as a snapshot {x,y,strength}.
//
// Loopback (default): a crafted saved war puts blue's cruiser 8 cells off a red destroyer (sightCells
// is 8) and a red submarine one step from its last cell. Both seats are human, so the RED seat orders
// its destroyer away between rounds 2 and 3 - the exact order its page would send - and blue watches
// a contact it can no longer see. The live coordinates are read back from the server's own debug room,
// so "drawn at the last-seen cell, not the live cell" is measured against the live cell, never assumed.
//
// Live (--url=<live base> --live): a real bot match, watched round by round on the seat's own wire.
// The memory shows up as a piece that lingers at one cell for a bounded number of rounds after its
// last live round, then goes - and if it is re-sighted somewhere else, the coordinate it moved to was
// never on the wire while it was dark.
//
//   node tests/e2e/pb740-sight-memory.mjs                     # loopback fixture (starts its own server)
//   node tests/e2e/pb740-sight-memory.mjs --url=<live base> --live --budget=240000
//
// Report: AC (a) last-seen cell for the counter's span then hidden, (b) the seed's wire never carries
// the remembered piece's live x,y, (c) a sub drops after its one, (d) 0 page errors + a 1280x800 shot
// of the remembered ship with the ink measured, (e) the original painter's treatment of a remembered
// entry (FUN_188b_027a 6530-6536: the SAME draw routine FUN_2c85_0144 as a live unit - normal, not
// dimmed; state 0 goes to FUN_2c85_0798 -> FUN_2c85_0652, which repaints the ground under it).
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { registerLegAccount, LOCAL_TEST_TOKEN } from "./testaccount.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const BASE_GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const LIVE = process.argv.includes("--live") || Boolean(BASE_GIVEN);
const OUT = evidenceDir("pb740-sight-memory", argOf("out"));
const ERA = argOf("era", "1942");
const BUDGET = Number(argOf("budget", LIVE ? "240000" : "90000")) || 90000;
const SPEED = Number(argOf("speed", LIVE ? "3" : "1")) || 1;
// present (default): the build carries PB-734's memory and the leg grades it. absent: the pre-ship
// control - the same run at a build WITHOUT the memory must find no lingering contact at all.
const EXPECT = argOf("expect", "present");
// --sight=off runs the SAME loopback fixture with the memory switched off (match.sightMemory =
// false is the product's own 0x1478 branch), so the leg's (a) arms have a red control on the
// instrument that produced their green: a leg nobody has turned red is a comment.
const SIGHT_OFF = argOf("sight", "on") === "off";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const evidence = [];
let failed = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}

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

function startServer(port, dataDir, commit) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
      OPENCHQ_DEBUG: "1",
      OPENCHQ_TEST_TOKEN: LOCAL_TEST_TOKEN,
      ...(commit ? { OPENCHQ_COMMIT: commit } : {}),
    };
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("server did not start: " + log)); }, 15000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) { clearTimeout(timer); resolve(child); }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error("server exited " + code + ": " + log)); });
  });
}

// The page's wire, as the server framed it: full room frames and deltas both land here.
const WIRE_SPY = `
  window.__wire = [];
  (() => {
    const Base = window.WebSocket;
    if (!Base) return;
    class Spied extends Base {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (!msg) return;
            if (msg.op === "invite" && msg.invite) {
              window.__invites = window.__invites || [];
              window.__invites.push(msg.invite);
              return;
            }
            if (msg.op !== "room" && msg.op !== "delta") return;
            window.__wire.push(msg);
            if (window.__wire.length > 400) window.__wire.shift();
          } catch {}
        });
      }
    }
    window.WebSocket = Spied;
  })();
`;

const wireRows = (frames, pieceId, fromRound = -Infinity, toRound = Infinity) => {
  const rows = [];
  for (const frame of frames) {
    if (frame.op === "room") {
      const room = frame.room || {};
      if (Number(room.round) < fromRound || Number(room.round) > toRound) continue;
      const hit = (room.pieces || []).find((p) => String(p.id) === String(pieceId));
      if (hit) rows.push({ round: Number(room.round), x: Number(hit.x), y: Number(hit.y), source: hit.source || null, route: (room.routes && room.routes[pieceId]) ? room.routes[pieceId].length : 0, frame: "room" });
    } else if (frame.op === "delta") {
      const delta = frame.delta || {};
      const round = Number(delta.round);
      if (round < fromRound || round > toRound) continue;
      const hit = (delta.pieces || []).find((p) => String(p.id) === String(pieceId));
      if (hit) rows.push({ round, x: Number(hit.x), y: Number(hit.y), source: hit.source || null, route: (delta.routes && delta.routes[pieceId]) ? delta.routes[pieceId].length : 0, frame: "delta" });
    }
  }
  return rows;
};

// ---- the crafted war -------------------------------------------------------------------------
// A water run long enough for a destroyer's order to stay at sea: 84 open cells with three rows of
// water above and below, found by scanning the board, never hardcoded.
async function buildFixture(dataDir, blueUser, redUser) {
  process.env.OPENCHQ_WEB_DATA = dataDir;
  const url = (rel) => pathToFileURL(path.join(root, "web/server", rel)).href;
  const { boardPayload, matchSites } = await import(url("board.mjs"));
  const { openMatch } = await import(url("match.mjs"));
  const { saveSlot } = await import(url("slots.mjs"));
  const payload = boardPayload();
  const cells = payload.cells;
  const W = payload.width;
  const at = (x, y) => cells[y * W + x];
  let run = null;
  for (let y = 6; y < payload.height - 6 && !run; y++) {
    let len = 0;
    for (let x = 0; x < W; x++) {
      const open = at(x, y) === 0 && at(x, y - 3) === 0 && at(x, y + 3) === 0
        && at(x, y - 5) === 0 && at(x, y + 5) === 0;
      len = open ? len + 1 : 0;
      if (len >= 84) { run = { x: x - 80, y }; break; }
    }
  }
  if (!run) throw new Error("no water run of 84 open cells on this board");
  const match = openMatch(ERA, matchSites(ERA, payload), { seed: 740740 });
  match.clock = "held";
  const x0 = run.x + 20;
  const y0 = run.y;
  const blueprint = match.pieces[0];
  const mk = (side, kind, x, y, id, piecePath) => ({
    ...JSON.parse(JSON.stringify(blueprint)),
    id, side, domain: "sea", kind, x, y,
    path: piecePath || [], pace: 1, facing: null, fighting: null, shots: 0,
    strength: blueprint.maxStrength, maxStrength: blueprint.maxStrength, pinned: false,
  });
  const BLUE = "blue:open:cruiser:0";
  const RED = "red:open:destroyer:0";
  const SUB = "red:open:submarine:0";
  match.pieces = [
    mk("blue", "cruiser", x0, y0, BLUE),
    // Eight cells off the eye: exactly sightCells, so round 1 sees it and the order is what takes it away.
    mk("red", "destroyer", x0 + 8, y0, RED),
    // One step of its own path: it moves in round 1 (a moving boat is on the surface) and never again.
    mk("red", "submarine", x0 - 6, y0, SUB, [{ x: x0 - 5, y: y0, pace: 1 }]),
  ];
  if (SIGHT_OFF) match.sightMemory = false;
  const room = {
    id: "pb740fixture",
    mode: "human",
    era: ERA,
    clock: "held",
    holds: { blue: false, red: false },
    holdRoom: false,
    speed: SPEED,
    note: "PB-740 sight-memory fixture.",
    seats: {
      blue: { username: blueUser, kind: "human" },
      red: { username: redUser, kind: "human" },
    },
    match,
  };
  const a = saveSlot({ username: blueUser, name: "Sight Memory", room, side: "blue", overwrite: true });
  const b = saveSlot({ username: redUser, name: "Sight Memory", room, side: "red", overwrite: true });
  if (a.error || b.error) throw new Error("fixture save failed: " + JSON.stringify({ a, b }));
  return {
    ids: { BLUE, RED, SUB },
    cells: {
      blue: { x: x0, y: y0 },
      firstSighting: { x: x0 + 8, y: y0 },
      subSeen: { x: x0 - 5, y: y0 },
      redAway: { x: x0 + 40, y: y0 },
    },
  };
}

// ---- camera + ink -----------------------------------------------------------------------------
async function centreOn(page, cell) {
  for (let i = 0; i < 6; i++) {
    const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
    const vp = page.viewportSize();
    const dx = point.x - vp.width / 2;
    const dy = point.y - vp.height / 2;
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return true;
    // right-drag pans the camera by the pointer's own delta, so drag towards the centre.
    await page.mouse.move(vp.width / 2, vp.height / 2);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(vp.width / 2 - dx, vp.height / 2 - dy, { steps: 6 });
    await page.mouse.up({ button: "right" });
    await sleep(180);
  }
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const vp = page.viewportSize();
  return Math.abs(point.x - vp.width / 2) < 24 && Math.abs(point.y - vp.height / 2) < 24;
}

async function inkAt(page, cell) {
  return page.evaluate(({ x, y }) => {
    const point = window.__chq.cellToScreen(x, y);
    const board = document.getElementById("board");
    const rect = board.getBoundingClientRect();
    const ratio = board.width / Math.max(1, rect.width);
    const ctx = board.getContext("2d");
    const px = Math.round((point.x - rect.left) * ratio);
    const py = Math.round((point.y - rect.top) * ratio);
    const span = Math.round(14 * ratio / 2);
    const data = ctx.getImageData(Math.max(0, px - span), Math.max(0, py - span), span * 2, span * 2).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] * 3 + data[i + 1] * 5 + data[i + 2] * 2;
    return { px, py, sum, w: span * 2 };
  }, cell);
}

// ---- live: TWO seats on the deployed build, so the witness for the live cell is the owner's wire --
// One seat's wire cannot tell a remembered contact from a parked live one: both are "a row that
// stops changing". The owner's own wire can: red ALWAYS sees its own pieces at their live cells, and
// blue's filter is the one that hides them. So on live the leg hands the computer's side to a second
// leg account (Solo to Two-Player), marches blue's fleet at red's capital until a red piece is in
// sight, then has RED order that piece away. From the next round on, red's wire names the live cell
// and blue's wire must still name the cell it was last seen on - then let go.
async function liveLeg(browser, base) {
  const stamp = Date.now().toString(36).slice(-6);
  const password = "pw-" + Math.random().toString(36).slice(2, 12);
  const blueName = "pb740-b-" + stamp;
  const redName = "pb740-r-" + stamp;
  const pageErrors = [];
  const open = async (label) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(WIRE_SPY);
    const page = await ctx.newPage();
    page.on("pageerror", (err) => pageErrors.push(label + ": " + String(err)));
    return page;
  };
  const blue = await open("blue");
  const red = await open("red");
  const room = (page) => page.evaluate(() => window.__chq.room());
  const signIn = async (page, name) => {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    await registerLegAccount(page, { username: name, password, base });
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
  };
  await signIn(blue, blueName);
  await signIn(red, redName);

  // 1. blue opens a solo war, and the computer's side is handed to the second leg account.
  await blue.selectOption('#launch select[name="era"]', ERA);
  await blue.selectOption('#launch select[name="side"]', "blue");
  await blue.click('#launch button[type=submit]');
  await blue.waitForFunction((era) => window.__chq.room() && String(window.__chq.room().era) === era, ERA, { timeout: 30000, polling: 100 });
  const version = await blue.evaluate(async () => (await fetch("/api/version")).json());
  mark("live: the page is served by the build under test", Boolean(version && version.commit), JSON.stringify(version));
  await blue.waitForFunction((name) => (window.__chq.users() || []).some((u) => u.username === name), redName, { timeout: 20000, polling: 200 })
    .catch(() => {});
  await blue.evaluate((name) => window.__chq.send({ op: "solo_to_two", user: name }), redName);
  const invite = await red.waitForFunction(() => (window.__invites || []).length > 0, null, { timeout: 20000, polling: 100 })
    .then(() => red.evaluate(() => window.__invites[window.__invites.length - 1])).catch(() => null);
  mark("live: the second seat is offered the computer's side", Boolean(invite && invite.id), JSON.stringify(invite && { id: invite.id, side: invite.side }));
  if (invite && invite.id) await red.evaluate((id) => window.__chq.send({ op: "answer", id, accept: true }), invite.id);
  const twoSeat = await blue.waitForFunction(() => {
    const r = window.__chq.room();
    return r && r.red && r.red.kind === "human";
  }, null, { timeout: 20000, polling: 100 }).then(() => true).catch(() => false);
  mark("live: the war comes back as two human seats", twoSeat);
  await red.waitForFunction(() => window.__chq.room() !== null, null, { timeout: 20000 });

  // 2. run it at speed 3 and march blue's fleet at red's capital so contact happens in a bounded
  //    time. The orders are the page's own op; a refusal is skipped, never retried forever.
  await blue.evaluate(() => window.__chq.send({ op: "speed", speed: 3 }));
  const march = async () => {
    const cur = await room(blue);
    if (!cur) return 0;
    const target = cur.capitals && cur.capitals.red;
    if (!target) return 0;
    let sent = 0;
    const own = (cur.pieces || []).filter((p) => p.side === cur.you).slice(0, 10);
    for (const piece of own) {
      await blue.evaluate(({ piece, to }) => window.__chq.send({ op: "order", piece, to }), {
        piece: piece.id, to: { x: Number(target.x), y: Number(target.y) },
      });
      sent += 1;
    }
    return sent;
  };
  const first = await room(blue);
  if (first && first.clock !== "running") await blue.click("#clockBtn").catch(() => {});
  const marched = await march();
  mark("live: blue's fleet is ordered at red's capital to force contact", marched > 0, marched + " orders");

  // 3. sample both seats round by round until a red contact is sighted, ordered away, and the
  //    memory has been watched to its end (or the budget runs out).
  const rounds = new Map();
  const snapshot = async (page, key) => {
    const cur = await room(page);
    if (!cur) return null;
    const round = Number(cur.round);
    let row = rounds.get(round);
    if (!row) { row = { round, blue: {}, red: {} }; rounds.set(round, row); }
    const rows = {};
    for (const piece of cur.pieces || []) rows[piece.id] = { x: Number(piece.x), y: Number(piece.y), source: piece.source || null, side: piece.side, kind: piece.kind || null, route: (cur.routes && cur.routes[piece.id]) ? cur.routes[piece.id].length : 0 };
    if (key === "blue") row.blue = rows; else row.red = rows;
    return { round, rows, you: cur.you };
  };
  let target = null;
  let moveRound = null;
  let lastSightRound = null;
  let firstSightRound = null;
  let lastSeenCell = null;
  let tries = 0;
  const started = Date.now();
  while (Date.now() - started < BUDGET) {
    await snapshot(blue, "blue");
    await snapshot(red, "red");
    const cur = await room(blue);
    if (!cur) break;
    if (cur.over) break;
    const round = Number(cur.round);
    // The last cell this seat actually SAW the piece on. In a bot match the contact is re-sighted
    // while it closes, so the snapshot refreshes to the newest sighting cell; anchoring the arm on
    // the FIRST sighting grades the approach, not the memory (measured live at dfa5e35: first sight
    // 267,45, last sight 275,39, and the memory held 275,39 for two rounds and was gone by 7).
    const nowBlue = target && rounds.get(round) && rounds.get(round).blue[target.id];
    if (nowBlue && nowBlue.source === "sight") {
      lastSightRound = round;
      lastSeenCell = { x: nowBlue.x, y: nowBlue.y };
    }
    if (!target) {
      // A SEA target: a hull crosses its whole path in one round (measured: 60 cells), so one order
      // takes it out of an 8-cell sight at once. A land piece walks a cell a round and would stay
      // visible for a dozen rounds, which grades nothing.
      const seen = (cur.pieces || []).find((p) => p.side !== cur.you && p.source === "sight"
        && p.domain === "sea" && p.kind !== "submarine" && Number.isFinite(Number(p.x)));
      if (seen) {
        target = { id: seen.id, cell: { x: Number(seen.x), y: Number(seen.y) }, kind: seen.kind };
        lastSightRound = round;
        firstSightRound = round;
        lastSeenCell = { x: target.cell.x, y: target.cell.y };
        // red orders its own piece away; four offsets are tried until one is accepted.
        const offsets = [[16, 0], [-16, 0], [0, 14], [0, -14], [16, 14]];
        for (const [dx, dy] of offsets) {
          await red.evaluate(({ piece, to }) => window.__chq.send({ op: "order", piece, to }), {
            piece: target.id,
            to: { x: (target.cell.x + dx + 320) % 320, y: Math.max(0, Math.min(135, target.cell.y + dy)) },
          });
          await sleep(400);
          const mineNow = (await room(red)) || {};
          const own = (mineNow.pieces || []).find((p) => p.id === target.id);
          const moved = own && (Number(own.x) !== target.cell.x || Number(own.y) !== target.cell.y);
          if (moved || (mineNow.routes && mineNow.routes[target.id] && mineNow.routes[target.id].length)) break;
          tries += 1;
        }
        mark("live: red's own piece was put under orders", tries < offsets.length,
          target.id + " from " + target.cell.x + "," + target.cell.y + " (" + tries + " refused offsets)");
      }
    } else {
      const own = (await room(red) || {});
      const row = (own.pieces || []).find((p) => p.id === target.id);
      if (moveRound === null && row && (Number(row.x) !== target.cell.x || Number(row.y) !== target.cell.y)) moveRound = round;
      // The counter's whole life is six tick steps - three rounds - so seven rounds after the last
      // live sighting is more than the memory can possibly hold.
      if (round > lastSightRound + 6) break;
    }
    if (round > 0 && round % 12 === 0) await march();
    await sleep(150);
  }

  const ordered = [...rounds.values()].sort((a, b) => a.round - b.round);
  const frames = await blue.evaluate(() => window.__wire || []);
  mark("live: both seats' wires were sampled round by round", ordered.length >= 5, ordered.length + " rounds, "
    + frames.length + " blue frames");
  if (!target) {
    mark("live: a red contact was sighted on blue's wire", false, "no enemy piece with source=sight in " + ordered.length + " rounds — UNGRADED");
    return { version, rounds: ordered.length, target: null };
  }
  const rows = ordered.filter((r) => r.round >= lastSightRound);
  // The memory's own signature: blue still draws the piece while RED's wire, for the same round,
  // names a different cell. A row where the two agree is an ordinary live sighting and proves nothing.
  const memory = rows.filter((r) => r.blue[target.id] && r.red[target.id]
      && (r.blue[target.id].x + "," + r.blue[target.id].y) !== (r.red[target.id].x + "," + r.red[target.id].y))
    .map((r) => ({ round: r.round, drawn: r.blue[target.id].x + "," + r.blue[target.id].y, live: r.red[target.id].x + "," + r.red[target.id].y, route: r.blue[target.id].route }));
  const anchor = lastSeenCell || target.cell;
  const atCell = memory.filter((row) => row.drawn === anchor.x + "," + anchor.y);
  const liveMoved = memory.filter((row) => row.live !== null && row.live !== row.drawn);
  const after = rows.filter((r) => r.round > (memory.length ? memory[memory.length - 1].round : lastSightRound + 1) && !r.blue[target.id]);
  const detail = {
    target: target.id + " " + target.kind, cell: target.cell, anchor, firstSightRound, lastSightRound, moveRound,
    memory: memory.slice(0, 6), variants: atCell.length, liveMoved: liveMoved.length,
    goneAt: after.length ? after[0].round : null, rounds: ordered.length,
  };
  if (EXPECT === "absent") {
    // The pre-ship control: without the memory, blue's row for that piece must vanish on the very
    // round red's wire moves it. Any row that outlived the move by a round is a red control.
    mark("live control: with no sighting memory the contact leaves blue's wire at the move round",
      memory.length === 0, JSON.stringify(detail));
    return { version, ...detail, mode: "absent" };
  }
  mark("(a) live: the lost contact is drawn at its last-seen cell while red's own wire shows it elsewhere",
    memory.length >= 1 && atCell.length === memory.length && liveMoved.length >= 1, JSON.stringify(detail));
  mark("(a) live: the memory ends within the counter's span", Boolean(detail.goneAt && detail.goneAt - lastSightRound <= 4),
    "gone at " + detail.goneAt + ", last sight at " + lastSightRound + " (moved at " + moveRound + ")");
  const leaks = [];
  for (const frame of frames) {
    const round = frame.op === "room" ? Number(frame.room && frame.room.round) : Number(frame.delta && frame.delta.round);
    if (!(round >= moveRound)) continue;
    const list = frame.op === "room" ? (frame.room.pieces || []) : (frame.delta.pieces || []);
    for (const row of list) {
      if (String(row.id) !== String(target.id)) continue;
      const liveRow = (memory.find((m) => m.round === round) || {}).live;
      if (liveRow && String(row.x) + "," + String(row.y) === liveRow) leaks.push({ round, x: row.x, y: row.y, frame: frame.op });
    }
  }
  mark("(b) live: no frame for that seat carried the remembered piece's live x,y", leaks.length === 0, JSON.stringify(leaks));
  mark("live: no page error", pageErrors.length === 0, pageErrors.join(" | "));
  return { version, ...detail, leaks: leaks.length, pageErrors };
}

// ---- main ------------------------------------------------------------------------------------
let server = null;
let browser = null;
let BASE = BASE_GIVEN;
try {
  if (!LIVE) {
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb740-e2e-"));
    const stamp = Date.now().toString(36).slice(-6);
    const blueUser = "pb740-blue-" + stamp;
    const redUser = "pb740-red-" + stamp;
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    const fixture = await buildFixture(dataDir, blueUser, redUser);
    const port = await freePort();
    // The tree's own head, so /api/version names the build this leg grades.
    const { execFileSync } = await import("node:child_process");
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root }).toString().trim();
    server = await startServer(port, dataDir, head);
    BASE = "http://127.0.0.1:" + port;
    mark("loopback: a pinned server answers", true, BASE + " tree " + head.slice(0, 7));
    const version = await (await fetch(BASE + "/api/version")).json();
    mark("loopback: /api/version names the tree under test", String(version.commit || "").slice(0, 7) === head.slice(0, 7),
      JSON.stringify(version));

    const { chromium } = await loadPlaywright();
    browser = await chromium.launch({ headless: true });
    const blueCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const redCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blueCtx.addInitScript(WIRE_SPY);
    await redCtx.addInitScript(WIRE_SPY);
    const blue = await blueCtx.newPage();
    const red = await redCtx.newPage();
    const pageErrors = [];
    blue.on("pageerror", (e) => pageErrors.push(String(e)));
    red.on("pageerror", (e) => pageErrors.push("red: " + String(e)));

    // 1. both seats sign in, then resume the same saved war: the manual's two-seat claim.
    for (const [page, name] of [[blue, blueUser], [red, redUser]]) {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
      await page.fill("#register input[name=username]", name);
      await page.fill("#register input[name=password]", password);
      await page.click("#register button[type=submit]");
      await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    }
    const resume = async (page) => {
      await page.click("#resumeWarBtn");
      await page.waitForSelector("#slotsPanel:not(.hidden)", { timeout: 10000 });
      await page.waitForFunction(() => document.querySelectorAll("#slotList .slotrow").length >= 1, null, { timeout: 10000 });
      await page.click("#slotList .slotrow");
      await sleep(600);
    };
    await resume(blue);
    await resume(red);
    await blue.waitForFunction(() => window.__chq.room() !== null, null, { timeout: 20000 });
    await red.waitForFunction(() => window.__chq.room() !== null, null, { timeout: 20000 });
    const resumed = await blue.evaluate(() => window.__chq.room());
    mark("loopback: both seats hold the resumed war", Boolean(resumed && resumed.you === "blue" && resumed.round === 0),
      "round " + (resumed && resumed.round) + " clock " + (resumed && resumed.clock));
    const roomId = resumed.id;
    mark("loopback: the resumed room comes back held", resumed.clock !== "running", String(resumed.clock));

    // 2. full frames for the blue seat: every round's frame then carries every drawn row, so the
    //    per-round diff is over whole payloads instead of a delta the page merged.
    await blue.evaluate(() => window.__chq.send({ op: "fullframes", on: true }));
    await blue.evaluate(() => { window.__wire.length = 0; });

    // 3. play. Round 1 sees the destroyer live and the sub on the surface.
    await blue.click("#clockBtn");
    const waitRound = async (want, deadline = 45000) => {
      const start = Date.now();
      while (Date.now() - start < deadline) {
        const cur = await blue.evaluate(() => window.__chq.room());
        if (cur && Number(cur.round) >= want) return cur;
        await sleep(100);
      }
      return null;
    };
    const r1 = await waitRound(1);
    const sub = r1 && (r1.pieces || []).find((p) => p.id === fixture.ids.SUB);
    const destroyer1 = r1 && (r1.pieces || []).find((p) => p.id === fixture.ids.RED);
    mark("(c) round 1: the moving submarine is on the seat's map", Boolean(sub && Number(sub.x) === fixture.cells.subSeen.x),
      sub ? JSON.stringify({ x: sub.x, y: sub.y }) : "absent");
    mark("(a) round 1: the destroyer is live-sighted at its own cell",
      Boolean(destroyer1 && Number(destroyer1.x) === fixture.cells.firstSighting.x),
      destroyer1 ? JSON.stringify({ x: destroyer1.x, y: destroyer1.y, source: destroyer1.source }) : "absent");

    const r2 = await waitRound(2);
    const sub2 = r2 && (r2.pieces || []).find((p) => p.id === fixture.ids.SUB);
    mark("(c) round 2: the submarine is gone after its one", !sub2, sub2 ? JSON.stringify(sub2) : "absent");

    // 4. the red seat orders its destroyer away - the same op its page sends.
    await red.evaluate(({ piece, to }) => window.__chq.send({ op: "order", piece, to }), { piece: fixture.ids.RED, to: fixture.cells.redAway });
    const r3 = await waitRound(3);
    const debugRoom = await (await fetch(BASE + "/api/debug/room?id=" + encodeURIComponent(roomId), {
      headers: { "x-openchq-test-account": LOCAL_TEST_TOKEN },
    })).json();
    const live = (Array.isArray(debugRoom.pieces) ? debugRoom.pieces : []).find((p) => p.id === fixture.ids.RED);
    // Out of sight is the distance rule, not the destination the order named: the router picks the
    // cells it can reach, so the leg grades the distance from blue's eye (> sightCells = 8).
    const distance = (a, b) => Math.max(Math.min(Math.abs(a.x - b.x), 320 - Math.abs(a.x - b.x)), Math.abs(a.y - b.y));
    const awayBy = live ? distance(live, fixture.cells.blue) : -1;
    mark("the order took the destroyer out of sight: the server's live cell is > 8 cells away",
      Boolean(live && awayBy > 8 && Number(live.x) !== fixture.cells.firstSighting.x),
      live ? live.x + "," + live.y + " -> " + awayBy + " cells from blue at " + fixture.cells.blue.x + "," + fixture.cells.blue.y : "missing");
    if (!live) throw new Error("the debug room did not list the destroyer; nothing to compare against");
    const drawn3 = r3 && (r3.pieces || []).find((p) => p.id === fixture.ids.RED);
    mark("(a) round 3: the lost contact is drawn at its LAST-SEEN cell, not its live cell",
      Boolean(drawn3 && Number(drawn3.x) === fixture.cells.firstSighting.x && Number(live.x) !== Number(drawn3.x)),
      drawn3 ? "drawn " + drawn3.x + "," + drawn3.y + " live " + live.x + "," + live.y : "absent");
    mark("(b) the remembered row carries no route", Boolean(drawn3 && !(r3.routes && r3.routes[fixture.ids.RED] && r3.routes[fixture.ids.RED].length)),
      JSON.stringify(r3 && r3.routes && r3.routes[fixture.ids.RED] || null));

    // 5. the shot: hold the clock on the remembered cell and measure the ink there.
    await blue.click("#clockBtn");
    await sleep(400);
    const framed = await centreOn(blue, fixture.cells.firstSighting);
    await blue.click("#camIn");
    await sleep(250);
    await blue.click("#camIn");
    await sleep(400);
    const shotRemembered = path.join(OUT, "pb740-remembered-1280x800.png");
    await blue.screenshot({ path: shotRemembered });
    const inkDrawn = await inkAt(blue, fixture.cells.firstSighting);
    const atLive = await inkAt(blue, fixture.cells.redAway);
    mark("(d) the remembered cell is on screen for the shot", framed, JSON.stringify(framed));
    mark("(d) the shot is 1280x800", (await blue.evaluate(() => [window.innerWidth, window.innerHeight])).join("x") === "1280x800",
      shotRemembered);
    mark("(a) the remembered cell carries ink", inkDrawn.sum > 0, JSON.stringify({ drawn: inkDrawn.sum, liveCell: atLive.sum }));

    await blue.click("#clockBtn"); // play again: round 4 still remembers, round 5 lets go
    const r4 = await waitRound(4);
    const drawn4 = r4 && (r4.pieces || []).find((p) => p.id === fixture.ids.RED);
    mark("(a) round 4: still drawn at the last-seen cell (counter 6)",
      Boolean(drawn4 && Number(drawn4.x) === fixture.cells.firstSighting.x), drawn4 ? drawn4.x + "," + drawn4.y : "absent");
    const r5 = await waitRound(5);
    const drawn5 = r5 && (r5.pieces || []).find((p) => p.id === fixture.ids.RED);
    mark("(a) round 5: hidden after the counter's span", !drawn5, drawn5 ? JSON.stringify(drawn5) : "absent");
    await blue.click("#clockBtn");
    await sleep(500);
    const inkGone = await inkAt(blue, fixture.cells.firstSighting);
    mark("(a) the ink at the last-seen cell changed when the memory expired (drawn " + inkDrawn.sum
      + " -> gone " + inkGone.sum + ")", inkGone.sum !== inkDrawn.sum, JSON.stringify({ drawn: inkDrawn.sum, gone: inkGone.sum }));

    // 6. (b) every frame the seat received while the piece was remembered, diffed per round.
    const frames = await blue.evaluate(() => window.__wire || []);
    const rememberedFrames = frames.filter((f) => f.op === "room" && Number(f.room && f.room.round) >= 3)
      .concat(frames.filter((f) => f.op === "delta" && Number(f.delta && f.delta.round) >= 3));
    const leaks = [];
    let sawRow = 0;
    for (const frame of rememberedFrames) {
      const rows = frame.op === "room" ? (frame.room.pieces || []) : (frame.delta.pieces || []);
      const round = frame.op === "room" ? frame.room.round : frame.delta.round;
      for (const row of rows) {
        if (String(row.id) !== fixture.ids.RED) continue;
        sawRow += 1;
        if (Number(row.x) === fixture.cells.redAway.x) leaks.push({ round, x: row.x, y: row.y, frame: frame.op });
      }
    }
    mark("(b) no frame carried the remembered piece's live x,y", leaks.length === 0,
      "rows seen " + sawRow + ", leaks " + JSON.stringify(leaks) + ", frames read " + rememberedFrames.length);
    mark("(b) the frames really carried the remembered row (the diff is not empty)",
      sawRow >= 2 && rememberedFrames.length >= 2, sawRow + " rows over " + rememberedFrames.length + " frames");
    mark("(d) no page error", pageErrors.length === 0, pageErrors.join(" | "));
    writeFileSync(path.join(OUT, "pb740-fixture.json"), JSON.stringify({
      roomId, fixture, rounds: { r1: r1 && r1.round, r2: r2 && r2.round, r3: r3 && r3.round, r4: r4 && r4.round, r5: r5 && r5.round },
      live: live ? { x: live.x, y: live.y } : null,
      drawn: { r1: destroyer1 && { x: destroyer1.x, y: destroyer1.y }, r3: drawn3 && { x: drawn3.x, y: drawn3.y }, r4: drawn4 && { x: drawn4.x, y: drawn4.y } },
      ink: { drawn: inkDrawn, gone: inkGone },
      wireFrames: frames.length, rememberedFrames: rememberedFrames.length, leaks,
      shot: shotRemembered,
    }, null, 2));
  } else {
    const { chromium } = await loadPlaywright();
    browser = await chromium.launch({ headless: true });
    const result = await liveLeg(browser, BASE);
    writeFileSync(path.join(OUT, "pb740-live.json"), JSON.stringify({ base: BASE, expect: EXPECT, result }, null, 2));
  }
} catch (err) {
  mark("leg threw", false, err && err.stack ? err.stack : String(err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) { server.kill("SIGTERM"); await sleep(600); }
}

const verdict = failed === 0 ? "PASS" : "FAIL";
writeFileSync(path.join(OUT, "pb740-verdict.json"), JSON.stringify({ verdict, failed, live: LIVE, evidence, out: OUT }, null, 2));
console.log("pb740 sight-memory leg: " + verdict + " (" + (evidence.length - failed) + " passed, " + failed + " failed) — " + OUT);
process.exit(failed === 0 ? 0 : 1);
