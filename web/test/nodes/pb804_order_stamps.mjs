// PB-804 — the order op's three server stamps, and the no-op that has to hold with the flag off.
//
// PB-800 measured click-to-order live: the one sample over 500 ms spent 695.3 ms of its 712.4 in
// "server" (the socket round trip between the order frame and the `ordered` answer) with the page
// idle. That number cannot say whether the wait was inside this process or on the leg to it. The
// card's answer is three separately named server-side stamps — (i) frame arrival, (ii) after
// tellRoom, (iii) after the ordered send — each carrying the room-frame bytes that seat's socket was
// given and the bot tick's duration at that instant.
//
// Two halves, and the first one is the gate's own bar:
//   1. DEFAULT OFF. With OPENCHQ_ORDER_STAMPS unset the route 404s like an unknown path, the ordered
//      reply's key set is exactly the shipped one, and no stamp rides the wire. A byte moved here
//      would be a product change under a measurement card.
//   2. FLAG ON. A server started with OPENCHQ_ORDER_STAMPS=1 answers /api/order-stamps for a real
//      answered order, the row names its room and round, the three stamps are monotonic, and each
//      carries room-frame bytes and a tick duration. The ordered reply is still stamp-free: the
//      measurement stays off the product's wire.
//
// What fails if this is removed: a stamp could be dropped, renamed into one blob, or taken on the
// wrong side of tellRoom and every sample would still read as an answer.
export const name = "pb804_order_stamps";

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardPayload, CELL_W, CELL_H } from "../../server/board.mjs";
import { landPace } from "../../server/rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// The shipped `ordered` reply, key for key. A stamp that leaked into the frame would show up here
// first, which is why the default-off half compares the whole set rather than looking for a name.
const ORDERED_KEYS = ["op", "id", "piece", "to", "rounds", "kind", "domain", "seaSteps", "crossing", "discarded"];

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

function startServer(port, dataDir, extraEnv) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      OPENCHQ_WEB_HOST: "127.0.0.1",
      OPENCHQ_WEB_PORT: String(port),
      OPENCHQ_WEB_DATA: dataDir,
      ...extraEnv,
    };
    // The pin's own subject: the flag is what this node turns on for the second half.
    if (!extraEnv.OPENCHQ_ORDER_STAMPS) delete env.OPENCHQ_ORDER_STAMPS;
    const child = spawn(process.execPath, ["web/server/main.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("server did not start: " + log));
    }, 8000);
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
      if (log.includes("OpenCHQ web shell")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => { log += chunk.toString(); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + ": " + log));
    });
  });
}

async function post(base, pathName, body) {
  const res = await fetch(base + pathName, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const cookie = String(res.headers.get("set-cookie") || "");
  const token = /openchq_session=([^;]+)/.exec(cookie);
  return { status: res.status, data, token: token ? token[1] : "" };
}

function connect(base, token) {
  const ws = new WebSocket(base.replace("http", "ws") + "/ws", { headers: { cookie: "openchq_session=" + token } });
  const box = [];
  ws.addEventListener("message", (event) => box.push(JSON.parse(event.data)));
  return { ws, box };
}

async function waitFor(box, pred, label, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const hit = box.find(pred);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

// PB-633's shape: a land piece with one open adjacent step, read from the extract the harness is
// already grading. Nothing is guessed about the board, so a refused order here is a real refusal.
function pickOrder(pieces, side, cells) {
  const occupied = new Set((pieces || []).map((unit) => unit.x + "," + unit.y));
  for (const unit of pieces || []) {
    if (unit.side !== side || unit.domain !== "land") continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const x = ((Number(unit.x) + dx) % CELL_W + CELL_W) % CELL_W;
      const y = Number(unit.y) + dy;
      if (y < 0 || y >= CELL_H) continue;
      if (occupied.has(x + "," + y)) continue;
      if (landPace(cells[y * CELL_W + x]) !== 1) continue;
      return { piece: String(unit.id), to: { x, y } };
    }
  }
  return null;
}

// One answered order on a fresh 1942 solo room, over the wire, the way the page sends it. Returns the
// room id, the ordered reply's key set and the order's own id.
async function answeredOrder(base, cells, tag) {
  const user = await post(base, "/api/register", { username: "PB804" + tag + Math.floor(Math.random() * 10000), password: "node-test-pass" });
  if (user.status !== 200 || !user.token) throw new Error("register " + user.status + ": " + JSON.stringify(user.data));
  const { ws, box } = connect(base, user.token);
  try {
    if (!(await waitFor(box, (m) => m.op === "welcome", "welcome"))) throw new Error("no welcome");
    ws.send(JSON.stringify({ op: "bot", era: "1942", side: "blue" }));
    const opening = await waitFor(box, (m) => m.op === "room" && m.room && m.room.mode === "bot", "bot room");
    if (!opening) throw new Error("no bot room");
    const room = opening.room;
    // An order needs a piece this seat owns and a step the rule allows; the frame is the server's own
    // view of both, so the pick below cannot disagree with the board the process is holding.
    const pick = pickOrder(room.pieces, "blue", cells);
    if (!pick) throw new Error("no orderable piece on the opening board");
    const id = "pb804-" + tag + "-1";
    ws.send(JSON.stringify({ op: "order", id, piece: pick.piece, to: pick.to }));
    const answer = await waitFor(box, (m) => (m.op === "ordered" && m.id === id) || (m.op === "error" && m.id === id), "ordered");
    if (!answer) throw new Error("order went unanswered: " + JSON.stringify(box.map((m) => m.op)));
    if (answer.op !== "ordered") throw new Error("order refused: " + JSON.stringify(answer));
    return { roomId: room.id, id, keys: Object.keys(answer).sort() };
  } finally {
    try { ws.close(); } catch { /* already gone */ }
  }
}

export async function run(ctx) {
  const { base, fail, skip } = ctx;

  if (String(process.env.OPENCHQ_ORDER_STAMPS || "") === "1") {
    fail("the suite is running with OPENCHQ_ORDER_STAMPS=1; the default-off leg cannot be measured");
  }
  const board = boardPayload();
  if (!board || board.source !== "extract") skip("no board extract; the order pick needs the terrain table");
  const cells = board.cells;

  // ---- 1. the default: nothing exists ------------------------------------------------------------
  const off = await fetch(base + "/api/order-stamps");
  const offBody = await off.json().catch(() => ({}));
  if (off.status !== 404) fail("order stamps answered " + off.status + " with the flag absent");
  if (!/order stamps are off/.test(String(offBody.error || ""))) {
    fail("the default 404 does not say the stamps are off: " + JSON.stringify(offBody));
  }
  const plain = await answeredOrder(base, cells, "off");
  const extra = plain.keys.filter((key) => !ORDERED_KEYS.includes(key));
  const missing = ORDERED_KEYS.filter((key) => !plain.keys.includes(key));
  if (extra.length) fail("the default ordered reply grew keys: " + JSON.stringify(extra));
  if (missing.length) fail("the default ordered reply lost keys: " + JSON.stringify(missing));

  // ---- 2. the flag: three stamps, separately named, on a served sha ------------------------------
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb804-"));
  let child = null;
  try {
    const port = await freePort();
    child = await startServer(port, dataDir, { OPENCHQ_ORDER_STAMPS: "1" });
    const onBase = "http://127.0.0.1:" + port;
    const version = await (await fetch(onBase + "/api/version")).json();
    const stamped = await answeredOrder(onBase, cells, "on");

    if (stamped.keys.some((key) => key === "stamps" || key === "stamp")) {
      fail("the flag put a stamp on the product's wire: " + JSON.stringify(stamped.keys));
    }

    const read = await fetch(onBase + "/api/order-stamps");
    const payload = await read.json().catch(() => ({}));
    if (read.status !== 200) fail("order stamps answered " + read.status + " with the flag on: " + JSON.stringify(payload));
    if (payload.on !== true) fail("the reader does not say the flag is on: " + JSON.stringify(payload));
    if (String(payload.commit || "") !== String(version.commit || "")) {
      fail("the stamps are not named by the served sha: " + JSON.stringify(payload.commit) + " vs " + JSON.stringify(version.commit));
    }
    const row = (payload.rows || []).find((entry) => entry.id === stamped.id);
    if (!row) fail("no stamp row for the answered order: " + JSON.stringify((payload.rows || []).slice(-3)));
    if (row.room !== stamped.roomId) fail("the row names room " + JSON.stringify(row.room) + ", not " + stamped.roomId);
    if (!Number.isInteger(row.round)) fail("the row carries no round: " + JSON.stringify(row.round));

    // The three are separate stamps, not one blob with three names.
    for (const key of ["arrival", "afterTellRoom", "afterSend"]) {
      if (!row[key] || typeof row[key] !== "object") fail("the row has no " + key + " stamp: " + JSON.stringify(row));
      if (!Number.isFinite(row[key].at)) fail(key + " carries no clock: " + JSON.stringify(row[key]));
      if (!Number.isFinite(row[key].roomBytes)) fail(key + " carries no room-frame bytes: " + JSON.stringify(row[key]));
      if (!Number.isFinite(row[key].tickMs)) fail(key + " carries no bot-tick duration: " + JSON.stringify(row[key]));
    }
    // (i) is the frame's arrival and it saw bytes: the opening room frame was already on that socket.
    if (!(row.arrival.roomBytes > 0)) fail("arrival saw no room-frame bytes: " + JSON.stringify(row.arrival));
    // (ii) is taken after tellRoom wrote this seat's frame, so the frame it names is the answer's own.
    if (!(row.afterTellRoom.roomBytes > 0)) fail("afterTellRoom saw no room-frame bytes: " + JSON.stringify(row.afterTellRoom));
    if (!(row.afterSend.at >= row.afterTellRoom.at)) {
      fail("the ordered send is not stamped after tellRoom: " + JSON.stringify([row.afterTellRoom.at, row.afterSend.at]));
    }
    if (!(row.afterTellRoom.at >= row.arrival.at)) {
      fail("tellRoom is not stamped after arrival: " + JSON.stringify([row.arrival.at, row.afterTellRoom.at]));
    }
  } finally {
    if (child) child.kill("SIGTERM");
    rmSync(dataDir, { recursive: true, force: true });
  }
}

// PB-1025: wire-class node (census #19953, re-measured at base 3368367). First wire reach
// pb804_order_stamps.mjs:156 (base); standalone under _only.mjs at base: TypeError: skip is not a function. Class: server-wire.
// Declared at END-OF-FILE on purpose: a line inserted above any checked-in ledger anchor in
// this file would shift the anchor and stale the ledger (the PB-1020 EOF rule). The export is
// inert in-suite - runNodeTests never reads it - so in-suite counts cannot move; standalone,
// _only.mjs routes the pin through run.mjs's runWireNodeStandalone (the PB-1007 seam) instead
// of the raw wire error.
export const requiresWire = true;
