// PB-693 leg: the SERVED build fights ONE exchange, by play, in a room a player opens.
//
//   node tests/e2e/pb693-combat-live.mjs                      # starts its own server from this tree
//   bash tests/e2e/live-with-token.sh --url=<base> --expect=<sha> -- node tests/e2e/pb693-combat-live.mjs
//
// Protocol level on purpose: every frame below is one the page sends (register, bot, order, speed,
// run), and every grade reads the server's own room frames and seat-log frames. No product module
// is imported: a live leg exists to prove the RUNNING build behaves, not that the modules agree
// with themselves. The node pb693_combat_leg pins the same exchange through PB-650's door; this leg
// is the served half, and it can only use ops an ordinary player can use.
//
// Graded, at 1942's own opening cells (constants of the era, asserted from the served payload):
//   1. the room the server deals carries blue:open:tank:27 at 181,25 and red:open:tank:2 at 177,22;
//   2. an order at 178,23 is accepted and the blue tank walks into contact in round 4;
//   3. round 4 is ONE exchange: blue 100 -> 80 and red 100 -> 80, the config's tank->tank cell;
//   4. the seat's own log frames carry both sentences with the amount, the remaining strength and
//      the cell that was hit;
//   5. round 5 is quiet and round 6 exchanges again (the configured every-other-round beat);
//   6. no page/server error while the war runs.
//
// The door is measured, not assumed: on a non-loopback host GET /api/debug/room must answer 404
// ("debug is off"), which is what makes PB-650's seed door inert for ordinary accounts. A loopback
// server that this leg spawns itself runs WITH the flag so the node's door path stays reachable;
// the arm reports which mode it measured instead of pretending the live host has a debug dump.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evidenceDir } from "./evidence.mjs";
import WebSocket from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function argOf(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const OUT = evidenceDir("pb693", argOf("out"));
mkdirSync(OUT, { recursive: true });

const ERA = "1942";
const SEED = 32;
const BLUE_ID = "blue:open:tank:27";
const BLUE_CELL = { x: 181, y: 25 };
const RED_ID = "red:open:tank:2";
const RED_CELL = { x: 177, y: 22 };
const ORDER = { x: 178, y: 23 };
// PB-833: the exchange round is no longer a constant. It is detected from the served payload (both
// tanks losing CELL in one round); see the observation loop. The 2026-12-16 live reading put the
// first exchange at round 3, not the 4 a local server's pacing suggested - the beat and the damage
// are the era's constants, the absolute round is the host's pacing.
const CELL = 20; // config measured.combat.damageMatrix rows[2][2], asserted at the end from the log
const DEADLINE_MS = Number(process.env.OPENCHQ_PB693_DEADLINE_MS || 120000);
const DEBUG = String(process.env.OPENCHQ_PB693_DEBUG || "") === "1";

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function waitHttp(base, deadlineMs) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(base + "/api/board");
      if (res.status === 200) return true;
    } catch { /* not up yet */ }
    await sleep(150);
  }
  return false;
}

const isLoopback = (base) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(String(base || ""));

async function main() {
  let child = null;
  let base = (argOf("url") || "").replace(/\/+$/, "");
  const problems = [];
  const evidence = { base: "", mode: "", pieces: null, rounds: [], door: null, logLines: [] };
  try {
    if (!base) {
      const port = await freePort();
      base = "http://127.0.0.1:" + port;
      const data = mkdtempSync(path.join(tmpdir(), "pb693-live-"));
      child = spawn(process.execPath, ["web/server/main.mjs"], {
        cwd: root,
        env: {
          ...process.env,
          OPENCHQ_WEB_HOST: "127.0.0.1",
          OPENCHQ_WEB_PORT: String(port),
          OPENCHQ_WEB_DATA: data,
          OPENCHQ_DEBUG: "1", // the door path this leg's node grades; reported, not assumed
          OPENCHQ_TEST_TOKEN: process.env.OPENCHQ_TEST_TOKEN || "openchq-local-leg-token-1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.on("data", () => {});
      child.stderr.on("data", (b) => process.stderr.write(b));
    }
    evidence.base = base;
    evidence.mode = isLoopback(base) ? "local" : "live";
    if (!(await waitHttp(base, 30000))) throw new Error("server did not come up at " + base);

    // ---- 6 (control): the door is a DEBUG-gated door, measured on whatever base this is ---------
    const token = String(process.env.OPENCHQ_TEST_TOKEN
      || (evidence.mode === "local" ? "openchq-local-leg-token-1" : ""));
    const doorHeaders = {};
    if (token) doorHeaders["x-openchq-test-account"] = token;
    const doorRes = await fetch(base + "/api/debug/room?id=none", { headers: doorHeaders });
    const doorBody = await doorRes.json().catch(() => ({}));
    evidence.door = { status: doorRes.status, error: String(doorBody && doorBody.error || "") };
    // Closed = the flag is off, and that sentence is the only proof of it. A 404 "no such room"
    // means the door answered and the id was bogus - the door is OPEN there.
    const doorClosed = doorRes.status === 404 && /debug is off/i.test(evidence.door.error);
    const doorOpen = !doorClosed && (doorRes.status === 404 || doorRes.status === 200);
    evidence.door.closed = doorClosed;
    if (evidence.mode === "live" && !doorClosed) {
      problems.push("the live host answered /api/debug/room with " + doorRes.status
        + " " + JSON.stringify(evidence.door.error) + " - the debug door is not provably closed");
    }
    if (evidence.mode === "local" && !doorOpen) {
      problems.push("the leg's own server did not answer the debug door although it was started"
        + " with OPENCHQ_DEBUG=1: " + JSON.stringify(evidence.door));
    }

    const user = "PB693Live" + Date.now().toString().slice(-6);
    const headers = { "content-type": "application/json" };
    if (token) headers["x-openchq-test-account"] = token;
    const reg = await fetch(base + "/api/register", {
      method: "POST", headers, body: JSON.stringify({ username: user, password: "pb693-live-pass" }),
    });
    const regBody = await reg.json();
    if (reg.status !== 200) throw new Error("register " + reg.status + ": " + JSON.stringify(regBody));
    const cookieHeader = reg.headers.get("set-cookie") || "";
    const session = (cookieHeader.match(/openchq_session=([^;]+)/) || [])[1];
    if (!session) throw new Error("no session cookie on register: " + cookieHeader);

    const ws = new WebSocket(base.replace("http", "ws") + "/ws", { headers: { cookie: "openchq_session=" + session } });
    const box = [];
    ws.on("message", (data) => {
      try { box.push(JSON.parse(String(data))); } catch { /* ignore */ }
    });
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    const send = (v) => ws.send(JSON.stringify(v));
    const roomOf = () => {
      for (let i = box.length - 1; i >= 0; i -= 1) if (box[i].op === "room" && box[i].room) return box[i].room;
      return null;
    };
    const waitRoom = async (pred, label, ms = 20000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        const room = roomOf();
        if (room && (!pred || pred(room))) return room;
        await sleep(50);
      }
      throw new Error(label + " missing: " + JSON.stringify(box.slice(-4)).slice(0, 800));
    };
    const logRows = (round) => box
      .filter((frame) => frame.op === "log" && Number(frame.round) === Number(round))
      .flatMap((frame) => (Array.isArray(frame.lines) ? frame.lines : []))
      .map((line) => (line && typeof line === "object" ? line : { text: String(line) }));

    // ---- 1: the served deal carries the era's pair ----------------------------------------------
    send({ op: "bot", era: ERA, side: "blue", seed: SEED });
    let room = await waitRoom(null, "the " + ERA + " room");
    send({ op: "fullframes", on: true });
    let released = false;
    send({ op: "speed", speed: 6 });
    send({ op: "run" });
    released = true;
    room = await waitRoom((r) => Array.isArray(r.pieces) && r.pieces.length > 0, "the opened board");
    const pieceOf = (r, id) => (r && Array.isArray(r.pieces) ? r.pieces : []).find((p) => String(p.id) === String(id)) || null;
    const blue0 = pieceOf(room, BLUE_ID);
    const red0 = pieceOf(room, RED_ID);
    evidence.pieces = { blue: blue0, red: red0, count: (room.pieces || []).length };
    if (!blue0) problems.push("the served room carries no " + BLUE_ID);
    if (!red0) problems.push("the served room carries no " + RED_ID);
    if (blue0 && (Number(blue0.x) !== BLUE_CELL.x || Number(blue0.y) !== BLUE_CELL.y)) {
      problems.push(BLUE_ID + " is at " + blue0.x + "," + blue0.y + ", not the era's " + BLUE_CELL.x + "," + BLUE_CELL.y);
    }
    if (red0 && (Number(red0.x) !== RED_CELL.x || Number(red0.y) !== RED_CELL.y)) {
      problems.push(RED_ID + " is at " + red0.x + "," + red0.y + ", not the era's " + RED_CELL.x + "," + RED_CELL.y);
    }

    // ---- 2: one order, then the served clock ----------------------------------------------------
    if (blue0) send({ op: "order", id: "pb693-order", pieceId: BLUE_ID, x: ORDER.x, y: ORDER.y });
    const startBlue = blue0 ? Number(blue0.strength) : null;
    const startRed = red0 ? Number(red0.strength) : null;

    const started = Date.now();
    let contactRound = null; // PB-833: the first tank-vs-tank exchange round, detected from the payload
    let lastRound = -1;
    while (Date.now() - started < DEADLINE_MS) {
      room = roomOf() || room;
      const round = Number(room && room.round);
      if (DEBUG) console.log("dbg", "frames=" + box.length, "round=" + round, "clock=" + (room && room.clock), "ops=" + box.map((f) => f.op).slice(-3).join(","));
      if (Number.isFinite(round) && round !== lastRound) {
        lastRound = round;
        const b = pieceOf(room, BLUE_ID);
        const r = pieceOf(room, RED_ID);
        const row = {
          round,
          blue: b ? { x: Number(b.x), y: Number(b.y), strength: Number(b.strength), fighting: b.fighting || null } : null,
          red: r ? { x: Number(r.x), y: Number(r.y), strength: Number(r.strength), fighting: r.fighting || null } : null,
          log: logRows(round),
        };
        evidence.rounds.push(row);
        // PB-833: the exchange round is detected, not assumed. The walk reaches contact when BOTH
        // tanks each drop exactly CELL from their opening strength in the same round - the tank-vs-
        // tank beat, read from the served payload. The live host measured the first exchange at
        // round 3 (100->80 both, the hit lines on the contact cell); the old hard-coded
        // CONTACT_ROUND=4 then graded a round that had already passed, reading 0 hit lines and a
        // moved strength that were the leg looking at the wrong round, not a broken build. A local
        // server's pacing and the live host's need not agree on the absolute round; the beat
        // (exchange, quiet, exchange) and the damage are the era's constants, the round is not.
        if (contactRound === null && row.blue && row.red
            && startBlue !== null && startRed !== null
            && Number((startBlue - row.blue.strength).toFixed(2)) === CELL
            && Number((startRed - row.red.strength).toFixed(2)) === CELL) {
          contactRound = round;
        }
        // Observe one round past the second exchange (contact + 2) so the quiet round and the
        // second exchange are both in evidence before grading.
        if (contactRound !== null && round >= contactRound + 3) break;
      }
      // The clock is released ONCE. `run` re-stamps the room's round start, so a loop that kept
      // sending it would hold the room at round 0 forever (measured: 120 s of one `run` every
      // 250 ms produced exactly one round). Re-send only if the payload says the clock is held.
      if (room && String(room.clock) === "held" && !released) { send({ op: "run" }); released = true; }
      await sleep(250);
    }
    const rowAt = (n) => evidence.rounds.find((row) => row.round === n) || null;
    const atContact = contactRound === null ? null : rowAt(contactRound);
    const quiet = contactRound === null ? null : rowAt(contactRound + 1);
    const second = contactRound === null ? null : rowAt(contactRound + 2);
    evidence.logLines = evidence.rounds.flatMap((row) => row.log.map((line) => ({ round: row.round, text: line.text, x: line.x, y: line.y })));

    // ---- 3/4/5: the exchange, its narration, and the beat ---------------------------------------
    if (!atContact) throw new Error("the served walk never reached a tank-vs-tank exchange within the deadline"
      + " (both tanks losing " + CELL + " in one round): rounds observed " + JSON.stringify(evidence.rounds.map((row) => row.round)));
    const blueFall = Number((startBlue - atContact.blue.strength).toFixed(2));
    const redFall = Number((startRed - atContact.red.strength).toFixed(2));
    if (blueFall !== CELL) problems.push("round " + contactRound + ": the blue tank lost " + blueFall + ", not " + CELL);
    if (redFall !== CELL) problems.push("round " + contactRound + ": the red tank lost " + redFall + ", not " + CELL);
    const hitsAt = (lines, x, y) => (lines || []).filter((line) => Number(line.x) === Number(x) && Number(line.y) === Number(y)
      && / landed a hit on /.test(String(line.text || "")));
    const redHits = hitsAt(atContact.log, atContact.red.x, atContact.red.y);
    const blueHits = hitsAt(atContact.log, atContact.blue.x, atContact.blue.y);
    if (redHits.length !== 1) problems.push("the seat log holds " + redHits.length + " hit line(s) on the red tank's cell at round " + contactRound);
    if (blueHits.length !== 1) problems.push("the seat log holds " + blueHits.length + " hit line(s) on the blue tank's cell at round " + contactRound);
    const wantAttack = "your tank landed a hit on an enemy tank for " + CELL + " (" + atContact.red.strength + " left)";
    const wantDefend = "an enemy tank landed a hit on your tank for " + CELL + " (" + atContact.blue.strength + " left)";
    if (redHits.length === 1 && String(redHits[0].text) !== wantAttack) {
      problems.push("the attacking sentence reads " + JSON.stringify(redHits[0].text) + ", not " + JSON.stringify(wantAttack));
    }
    if (blueHits.length === 1 && String(blueHits[0].text) !== wantDefend) {
      problems.push("the defending sentence reads " + JSON.stringify(blueHits[0].text) + ", not " + JSON.stringify(wantDefend));
    }
    if (quiet) {
      const quietHits = hitsAt(quiet.log, quiet.red.x, quiet.red.y);
      if (quietHits.length) problems.push("round " + quiet.round + " carries a hit line, so the pair fired out of its beat");
      if (quiet.blue.strength !== atContact.blue.strength || quiet.red.strength !== atContact.red.strength) {
        problems.push("a strength moved on the quiet round " + quiet.round);
      }
    } else {
      problems.push("round " + (contactRound + 1) + " never arrived");
    }
    if (second) {
      const again = Number((atContact.blue.strength - second.blue.strength).toFixed(2));
      if (again !== CELL) problems.push("the second exchange (round " + second.round + ") dealt " + again + ", not " + CELL);
    } else {
      problems.push("round " + (contactRound + 2) + " never arrived");
    }

    try { ws.close(); } catch { /* the socket closing is not a failure */ }
  } catch (err) {
    problems.push(String(err && err.message ? err.message : err));
  } finally {
    if (child) {
      // The server drains on SIGTERM instead of exiting at once, so a bare kill leaves the process
      // (and its port) behind on the host for the next leg to measure against. Wait for the exit,
      // then kill it hard. Measured: four orphan main.mjs processes from earlier runs were still
      // holding CPU while a suite sample was taken.
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
      const gone = await Promise.race([
        new Promise((resolve) => child.once("exit", () => resolve(true))),
        sleep(5000).then(() => false),
      ]);
      if (!gone) { try { child.kill("SIGKILL"); } catch { /* idem */ } }
    }
  }

  writeFileSync(path.join(OUT, "pb693-combat-live.json"), JSON.stringify({ ...evidence, problems }, null, 2));
  for (const problem of problems) console.log("FAIL " + problem);
  const verdict = problems.length ? "PB693_LIVE_FAIL" : "PB693_LIVE_OK";
  console.log(verdict + " base=" + evidence.base + " mode=" + evidence.mode + " door=" + JSON.stringify(evidence.door)
    + " rounds=" + evidence.rounds.map((row) => row.round).join(",")
    + "\nevidence: " + path.join(OUT, "pb693-combat-live.json"));
  process.exit(problems.length ? 1 : 0);
}

main().catch((err) => {
  console.log("PB693_LIVE_FAIL " + String(err && err.stack ? err.stack : err).slice(0, 1200));
  process.exit(1);
});
