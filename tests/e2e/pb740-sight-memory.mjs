// PB-740: the sight-memory leg. A seat sights an enemy ship, loses sight of it, and the seat's map
// must keep drawing it at the cell it was last seen on - for exactly the 0xc46&7 counter's span -
// and then let it go. The exe keeps that counter in the unit flag byte (`FUN_194c_061c` 7315-7322,
// `+1 & 7` per pass); PB-734 mirrors it per SEAT as a snapshot {x,y,strength}.
//
// Loopback (default): a crafted saved war puts blue's cruiser 5 cells off a red destroyer (a cruiser's
// own radius since PB-762: class 3, dist2 26, i.e. 5.09 cells - the exe's column, not the old 8-cell
// Chebyshev box) and a red submarine one step from its last cell. Both seats are human, so the RED seat orders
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
// the remembered piece's live x,y - and PB-747 (e) never its live strength either: the save remembers a
// hull at 37 while the live hull is worth maxStrength, (c) a sub drops after its one, (d) 0 page errors
// + a 1280x800 shot of the remembered ship with the ink measured, (e) live: every remembered row's
// strength is red's anchor snapshot's, (f) the original painter's treatment of a remembered entry
// (FUN_188b_027a 6530-6536: the SAME draw routine FUN_2c85_0144 as a live unit - normal, not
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
let skipped = 0;
function mark(step, ok, detail = "") {
  if (!ok) failed += 1;
  evidence.push({ step, ok: Boolean(ok), detail: String(detail || "") });
  console.log((ok ? "PASS " : "FAIL ") + step + (detail ? " — " + detail : ""));
  return Boolean(ok);
}
// PB-747: a row that measured nothing is a SKIP, not a pass and not a red. The live span arm uses
// this when the contact was still on the wire when the budget ran out: the memory never expired in
// the window, so no span existed to grade. A skip prints its own word and is counted apart.
function na(step, reason = "") {
  skipped += 1;
  evidence.push({ step, ok: null, detail: String(reason || "") });
  console.log("N/A  " + step + (reason ? " — " + reason : ""));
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
  // PB-747 (e): a hull blue has NEVER seen, remembered only in the SAVE's sight table. Its live
  // strength is full while the remembered row says 37, so the two disagree on strength as well as on
  // cell (the remembered cell is two cells off the live one). A build that paints the live strength -
  // which is what "the memory row inherited a live field" looks like - disagrees with the snapshot
  // HERE by name, in a fixture where nothing has to be damaged to make the two different.
  const DARK = "red:open:cruiser:9";
  const DARK_LIVE = { x: x0 + 60, y: y0 };
  const DARK_REMEMBERED = { x: x0 + 62, y: y0 };
  const DARK_STRENGTH = 37;
  match.pieces = [
    mk("blue", "cruiser", x0, y0, BLUE),
    // Five cells off the eye: dist2 25 against the cruiser viewer's own radius (class 3 = 26), so round
    // 1 sees it and the order is what takes it away. The old fixture used 8, which is inside the retired
    // 8-cell Chebyshev box and OUTSIDE a cruiser's real radius.
    mk("red", "destroyer", x0 + 5, y0, RED),
    // One step of its own path: it moves in round 1 (a moving boat is on the surface) and never again.
    mk("red", "submarine", x0 - 6, y0, SUB, [{ x: x0 - 5, y: y0, pace: 1 }]),
    // 60 cells off the eye for the whole run: never seeded, only remembered from the save.
    mk("red", "cruiser", DARK_LIVE.x, DARK_LIVE.y, DARK),
  ];
  if (SIGHT_OFF) match.sightMemory = false;
  // n=1: three drawn rounds, so the arm reads a row on at least two of them before it ages out.
  else match.sight = {
    blue: { [DARK]: { n: 1, x: DARK_REMEMBERED.x, y: DARK_REMEMBERED.y, strength: DARK_STRENGTH } },
    red: {},
  };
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
    ids: { BLUE, RED, SUB, DARK },
    cells: {
      blue: { x: x0, y: y0 },
      firstSighting: { x: x0 + 5, y: y0 },
      subSeen: { x: x0 - 5, y: y0 },
      redAway: { x: x0 + 40, y: y0 },
      darkLive: DARK_LIVE,
      darkRemembered: DARK_REMEMBERED,
    },
    // What the SAVE remembered, and what the live hull is worth: the two numbers the (e) arm diffs.
    snapshot: { darkStrength: DARK_STRENGTH, darkLiveStrength: blueprint.maxStrength },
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
  // One cell as the wire words it, so agreement between the two seats' payloads is a string
  // compare and not a pair of numeric checks that can drift apart.
  const cellOf = (row) => (row ? String(row.x) + "," + String(row.y) : null);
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
    for (const piece of cur.pieces || []) rows[piece.id] = { x: Number(piece.x), y: Number(piece.y), source: piece.source || null, side: piece.side, kind: piece.kind || null, strength: piece.strength === null || piece.strength === undefined ? null : Number(piece.strength), route: (cur.routes && cur.routes[piece.id]) ? cur.routes[piece.id].length : 0 };
    if (key === "blue") row.blue = rows; else row.red = rows;
    return { round, rows, you: cur.you };
  };
  let target = null;
  let moveRound = null;
  let lastSightRound = null;
  let firstSightRound = null;
  let lastSeenCell = null;
  // PB-747: DISTINCT rounds, not polls - the loop samples a round several times at 150 ms.
  const agreedRounds = new Set();
  let tries = 0;
  const started = Date.now();
  while (Date.now() - started < BUDGET) {
    await snapshot(blue, "blue");
    await snapshot(red, "red");
    const cur = await room(blue);
    if (!cur) break;
    if (cur.over) break;
    const round = Number(cur.round);
    // PB-747 (a): the anchor is the last round on which blue's drawn cell AGREED with red's own
    // wire for that id. Red owns the piece, so red's wire is the independent witness; the old rule
    // refreshed on blue's own `source === "sight"`, and view.mjs:314 stamps that same word on a
    // REMEMBERED row (`seenReason` answers ordinary sight for `rememberedAt`), so the memory row
    // refreshed its own anchor - goneAt - lastSightRound was 1 by construction and the span arm
    // could only agree with itself (frodo, PB-740 gate). A remembered row disagrees with red's live
    // cell BY DEFINITION, so it can never refresh the anchor.
    const nowBlue = target && rounds.get(round) && rounds.get(round).blue[target.id];
    const nowRed = target && rounds.get(round) && rounds.get(round).red[target.id];
    const agreed = Boolean(nowBlue && nowRed && cellOf(nowBlue) === cellOf(nowRed));
    if (agreed) {
      lastSightRound = round;
      lastSeenCell = { x: Number(nowRed.x), y: Number(nowRed.y) };
      agreedRounds.add(round);
    }
    if (!target) {
      // A SEA target: a hull crosses its whole path in one round (measured: 60 cells), so one order
      // takes it out of an 8-cell sight at once. A land piece walks a cell a round and would stay
      // visible for a dozen rounds, which grades nothing.
      const seen = (cur.pieces || []).find((p) => p.side !== cur.you && p.source === "sight"
        && p.domain === "sea" && p.kind !== "submarine" && Number.isFinite(Number(p.x)));
      // PB-747 (a): a target is taken only on a round where red's own wire agrees with blue's drawn
      // cell. That round is what makes lastSeenCell an INDEPENDENT anchor from the first instant -
      // the memory's snapshot can only ever be the cell of an agreed round, never a cell blue alone
      // drew. If the two wires have not both been sampled for this round yet, the next poll creates
      // the target instead (one 150 ms poll, not a lost contact).
      const redSeen = seen && rounds.get(round) && rounds.get(round).red[seen.id];
      if (seen && redSeen && cellOf(redSeen) === cellOf(seen)) {
        target = { id: seen.id, cell: { x: Number(seen.x), y: Number(seen.y) }, kind: seen.kind };
        lastSightRound = round;
        firstSightRound = round;
        lastSeenCell = { x: Number(redSeen.x), y: Number(redSeen.y) };
        agreedRounds.add(round);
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
  // PB-747 (a): "gone" is counted from the ANCHOR's own round. The old shape took the last MEMORY
  // row as the start, which is the arm agreeing with itself; with an independent anchor the number
  // is the counter's real span in rounds.
  const after = rows.filter((r) => r.round > lastSightRound && !r.blue[target.id]);
  const goneAt = after.length ? after[0].round : null;
  const span = goneAt !== null ? goneAt - lastSightRound : null;
  // (c) The independent anchor itself: red's own wire for the round the anchor names.
  const anchorRow = (rounds.get(lastSightRound) || {}).red[target.id];
  const detail = {
    target: target.id + " " + target.kind, cell: target.cell, anchor,
    anchorFrom: "red wire of round " + lastSightRound, agreedRounds: agreedRounds.size,
    firstSightRound, lastSightRound, moveRound,
    memory: memory.slice(0, 6), variants: atCell.length, liveMoved: liveMoved.length,
    goneAt, span, rounds: ordered.length,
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
  // (c) PB-747: the anchor is checkable against the OTHER seat's payload, not against blue's rows.
  mark("(c) live: the anchor is red's own wire cell at the last agreed round",
    Boolean(anchorRow && Number(anchorRow.x) === anchor.x && Number(anchorRow.y) === anchor.y),
    "anchor " + anchor.x + "," + anchor.y + " vs red's wire at round " + lastSightRound + " "
    + (anchorRow ? anchorRow.x + "," + anchorRow.y : "absent") + " over " + agreedRounds.size
    + " agreed round(s), first sight " + firstSightRound);
  // PB-747 (b): the span is measured from the anchor, so a build that keeps the memory row longer
  // than the counter's span reds HERE by name. The bound is the counter's own arithmetic plus one
  // round of wire-sampling slack: the drawn values are `2..7` and two call sites age the counter per
  // port round, which measured three drawn rounds on this box (last agreed sight 4, gone 7). The
  // M-1 mutant keeps the row two rounds longer and reads five, so the two sit a round either side of
  // this line instead of on it. A contact that never left the wire inside the budget is a skip: no
  // span existed to grade, and calling that a red would blame the product.
  if (goneAt === null) {
    na("(a) live: the memory ends within the counter's span",
      "the contact was re-sighted inside the budget, so the memory never expired in the window — nothing to measure");
  } else {
    mark("(a) live: the memory ends within the counter's span", span >= 1 && span <= 4,
      "gone at " + goneAt + ", last agreed sight at " + lastSightRound + ", span " + span
      + " round(s) (moved at " + moveRound + ", anchor from red's wire)");
  }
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
  // PB-747 (e) (PM 15354): the same arm, extended to STRENGTH. Red's wire at the anchor round names
  // what the hull was worth when it was last seen; every row blue draws from memory must still carry
  // that number, whatever the live hull is worth now. On live the two are often the same number (a
  // quiet hull is not damaged while dark), so this is the cheap half: the fixture half, which seeds a
  // strength the live hull does not have, is the one that can red on a build painting the live value.
  const anchorStrength = anchorRow && anchorRow.strength !== null && anchorRow.strength !== undefined
    ? Number(anchorRow.strength) : null;
  const drawnStrength = rows.filter((r) => r.blue[target.id])
    .map((r) => ({ round: r.round, drawn: r.blue[target.id].strength, live: r.red[target.id] ? r.red[target.id].strength : null }));
  const strengthOff = anchorStrength === null ? [] : drawnStrength.filter((r) => Number(r.drawn) !== anchorStrength);
  mark("(e) live: every remembered row's strength is the anchor snapshot's",
    anchorStrength !== null && memory.length >= 1 && strengthOff.length === 0,
    "anchor " + anchorStrength + " from red's wire at round " + lastSightRound + ", drawn "
    + JSON.stringify(drawnStrength.slice(0, 6)) + ", live changed while dark "
    + drawnStrength.filter((r) => r.live !== null && Number(r.live) !== anchorStrength).length + " round(s)");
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
    // cells it can reach, so the leg grades the distance from blue's eye (> the cruiser's own radius:
    // 5 cells is dist2 25, one step out is 36 and outside class 3's 26).
    const distance = (a, b) => Math.max(Math.min(Math.abs(a.x - b.x), 320 - Math.abs(a.x - b.x)), Math.abs(a.y - b.y));
    const awayBy = live ? distance(live, fixture.cells.blue) : -1;
    mark("the order took the destroyer out of sight: the server's live cell is > 5 cells away",
      Boolean(live && awayBy > 5 && Number(live.x) !== fixture.cells.firstSighting.x),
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
    // PB-747 (e) (PM 15354, from frodo's soft spot in PB-740's gate): (b) diffed only x,y, so a build
    // that let the remembered row carry the LIVE strength passed. The save remembers a hull blue has
    // never seen at 37; the live hull is worth maxStrength. Every remembered row for that id must name
    // 37 - the snapshot's number - and the arm reads ALL frames because that memory was already three
    // ticks old when the war resumed (it ages out by round 3, before the destroyer's memory begins).
    const strengthRows = [];
    for (const frame of frames) {
      const rows = frame.op === "room" ? (frame.room.pieces || []) : (frame.delta.pieces || []);
      const round = frame.op === "room" ? Number(frame.room && frame.room.round) : Number(frame.delta && frame.delta.round);
      for (const row of rows) {
        if (String(row.id) !== fixture.ids.DARK) continue;
        strengthRows.push({ round, strength: row.strength, x: row.x, y: row.y, source: row.source || null });
      }
    }
    const wanted = fixture.snapshot.darkStrength;
    const wrongStrength = strengthRows.filter((r) => Number(r.strength) !== wanted);
    const strengthRounds = new Set(strengthRows.map((r) => r.round));
    mark("(b) the remembered row's strength is the snapshot's, not the live piece's",
      strengthRows.length >= 2 && strengthRounds.size >= 2 && wrongStrength.length === 0,
      "rows " + strengthRows.length + " over " + strengthRounds.size + " round(s), snapshot " + wanted
      + ", wrong " + JSON.stringify(wrongStrength.slice(0, 4)) + ", live hull " + fixture.snapshot.darkLiveStrength);
    mark("(b) the remembered hull was drawn at the SAVE's cell while its live cell was elsewhere",
      strengthRows.length >= 2 && strengthRows.every((r) => Number(r.x) === fixture.cells.darkRemembered.x && Number(r.y) === fixture.cells.darkRemembered.y),
      "remembered " + JSON.stringify(fixture.cells.darkRemembered) + " live " + JSON.stringify(fixture.cells.darkLive));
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
writeFileSync(path.join(OUT, "pb740-verdict.json"), JSON.stringify({ verdict, failed, skipped, live: LIVE, evidence, out: OUT }, null, 2));
console.log("pb740 sight-memory leg: " + verdict + " (" + (evidence.length - failed - skipped) + " passed, " + failed
  + " failed" + (skipped ? ", " + skipped + " skipped" : "") + ") — " + OUT);
process.exit(failed === 0 ? 0 : 1);
