// pb788_strike_exchange — PB-788: the SAME served exchange, graded WITH the red air strike in it.
//
// WHY THIS LEG EXISTS (PM 16069 item 2)
//   pb693_combat_leg grades a clean ground exchange by asking the door for the test-only no-air
//   deal. That is the right place to isolate the matrix cell, but it leaves PB-788's own arm
//   ungraded on a served room: the bot's air dispatch puts a strike into the very tank, and no leg
//   said so. This leg opens the ORDINARY 1942 deal at the same seed (no fixture), orders the same
//   blue tank, and grades the whole ladder the blue tank actually walks: two strikes, then the
//   tank->tank exchange.
//
// WHAT THE ARITHMETIC IS (this is where the card's first model was wrong)
//   The ruling described the round-4 loss as "the matrix's tank->tank 20 plus the strike's damage
//   from the same table 788 uses". Measured on the served room, that is two errors:
//     1. there are TWO strikes, not one - they resolve in rounds 1 and 2 and are visible as falls
//        at rounds 2 and 3 (two different planes: red:open:aircraft:34 and :38 at seed 32);
//     2. a strike on a LAND unit does not read the damage matrix at all. Its amount is
//        `(floor(strength) >> 1) + 1` - the exe's integer shift plus one, so a full bar loses 51
//        and leaves 49. Source: decompiled.c 8795-8814 (FUN_1ac5_0dbe @ 1ac5:0dbe), tabulated in
//        docs/re/COMBAT.md s6 :233-245 / s9 item 1, and restated by the port at
//        web/server/air.mjs:1150-1197 (`const dealt = (Math.floor(before) >> 1) + 1;`).
//     So the ladder is 100 -> 49 -> 24 by the halving rule, then 24 -> 4 by the matrix's
//     tank->tank cell (20). The strike numbers are CITED (disassembly line above), not inferred, so
//     this leg leaves no number open: the CORRECTION is the "same table" premise, not the amounts.
//
//   The blue seat is not told about the strikes in its log: PB-463's sight gate keeps an enemy air
//   result off the bar unless the seat can see the plane (log.mjs `case "strike"`), and the tank
//   never sees it. That is why this leg grades the strength ladder the server wrote and only
//   grades log SENTENCES for the round-4 exchange, which the seat does read.
//
// THE ROOM (seed 32, no fixture - the ordinary deal a player gets)
//   blue:open:tank:27 at 181,25   red:open:tank:2 at 177,22   one order to 178,23
//   The pair meets in round 4 on blue 179,24 / red 178,24, four cells that carry no site.
//
// ARMS (each failure names its token)
//   PB788-strike-air       the served room opens with the era's own aircraft counts per side, read
//                          from the dispositions table (1942: 7 blue / 9 red) - not a literal
//   PB788-strike-pair      the pinned pair is still at the pinned cells, and no site sits on them
//   PB788-strike-ladder    rounds 2 and 3: the blue tank's fall is exactly the halving rule
//                          (floor(before) >> 1) + 1 each time, and it is NOT in contact on either
//                          round - so the fall is the strike and not the exchange; the red tank does
//                          not move before contact
//   PB788-strike-exchange  round 4: the pair names each other and each falls by the config's
//                          tank->tank matrix cell (20), applied to the strength the strikes left
//   PB788-strike-sum       the round-4 blue strength is the whole ladder replayed from the rules:
//                          start -> halving -> halving -> matrix cell. One number, so a change to
//                          any of the three steps reds here as well as at its own arm
//   PB788-strike-line      the blue seat's round-4 log carries both exchange sentences with the
//                          post-strike amounts ("20 (4 left)"), exactly once, on the right cells
//
// Mutants that must red this file: web/test/mutants/pb788_strike_exchange_mutants.py
//   M-1-halving-off      the strike deals nothing            -> PB788-strike-ladder
//   M-2-halving-round-up the strike rounds UP a half instead  -> PB788-strike-ladder
//   M-3-strike-from-matrix the strike bills the tank->tank matrix cell instead of halving
//                                                             -> PB788-strike-ladder
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb788_strike_exchange";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const ERA = "1942";
const SEED = 32; // the ordinary door seed; NO noAir fixture here - the real deal is the subject
const BLUE_ID = "blue:open:tank:27";
const BLUE_CELL = { x: 181, y: 25 };
const RED_ID = "red:open:tank:2";
const RED_CELL = { x: 177, y: 22 };
const ORDER = { x: 178, y: 23 };
const CONTACT_ROUND = 4;
const MAX_ROUNDS = 6;
const TANK = 2;

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

function ok(value, label) {
  if (!value) fail(label);
}

const pieceOf = (dbg, id) => (Array.isArray(dbg && dbg.pieces) ? dbg.pieces : [])
  .find((piece) => piece && String(piece.id) === String(id)) || null;

const hitsAt = (lines, x, y) => (Array.isArray(lines) ? lines : []).filter((line) => line
  && Number(line.x) === Number(x) && Number(line.y) === Number(y)
  && / (landed a hit on|was hit by) /.test(String(line.text || "")));

// The strike's own rule, kept in ONE place in this file: the exe's integer shift plus one
// (decompiled.c 8795-8814; web/server/air.mjs:1195). If the port ever changes it, the leg and the
// mutation that models it both have to be re-read, which is the point.
const strikeDeal = (before) => (Math.floor(Number(before)) >> 1) + 1;

async function drive(inspect) {
  const cfgDir = mkdtempSync(path.join(tmpdir(), "openchq-pb788-strike-cfg-"));
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb788-strike-data-"));
  const cfg = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  cfg.peace = { ...(cfg.peace || {}), mandatoryUnits: {} };
  const cfgFile = path.join(cfgDir, "game.json");
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));

  const saved = {
    config: process.env.OPENCHQ_CONFIG,
    data: process.env.OPENCHQ_WEB_DATA,
    debug: process.env.OPENCHQ_DEBUG,
  };
  process.env.OPENCHQ_CONFIG = cfgFile;
  process.env.OPENCHQ_WEB_DATA = dataDir;
  process.env.OPENCHQ_DEBUG = "1";

  // PB-486's air pin is a SUITE fixture: run.mjs sets OPENCHQ_AIR_SEED (plus the loopback host and
  // the fixture token that gate it) so every node's rooms draw one fixed roll. This leg grades the
  // room's OWN stream, so the pin is cleared for the run and restored whatever happens - left in
  // place, the second strike was repelled in the suite while passing standalone (measured: same
  // tree, green 3/3 alone, red at PB788-strike-ladder inside run.mjs).
  const pinned = {
    seed: process.env.OPENCHQ_AIR_SEED,
    token: process.env.OPENCHQ_TEST_TOKEN,
    host: process.env.OPENCHQ_WEB_HOST,
  };
  const restorePin = (key, value) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  delete process.env.OPENCHQ_AIR_SEED;
  delete process.env.OPENCHQ_TEST_TOKEN;
  delete process.env.OPENCHQ_WEB_HOST;

  const { resetRules } = await import("../../server/rules.mjs");
  resetRules();
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();
    const user = "pb788_strike_blue";
    const frameBox = [];
    const peer = { send(message) { frameBox.push(message); }, close() {}, onclose: null };
    gate.join(user, peer, { test: true });
    // NO `noAir`: this leg grades the ordinary room, aircraft included.
    const opened = gate.handle(user, { op: "bot", era: ERA, side: "blue", seed: SEED });
    ok(opened && !opened.error, "PB788-strike-air: could not open the " + ERA + " room: " + JSON.stringify(opened));
    gate.handle(user, { op: "fullframes", on: true });
    const rooms = frameBox.filter((message) => message && message.op === "room" && message.room);
    ok(rooms.length, "PB788-strike-air: the seat received no room frame");
    const roomId = rooms[rooms.length - 1].room.id;
    ok(roomId, "PB788-strike-air: the room has no id");
    const pressed = gate.handle(user, { op: "resume_war" });
    ok(pressed && (!pressed.error || /not at peace/i.test(String(pressed.error))),
      "PB788-strike-pair: could not begin hostilities: " + JSON.stringify(pressed));
    const speed = gate.handle(user, { op: "speed", speed: 6 });
    ok(speed && !speed.error, "PB788-strike-pair: could not set the speed: " + JSON.stringify(speed));
    gate.handle(user, { op: "run" });
    const roundMs = Math.max(140, Math.round(Number(speed.roundSeconds || 0.5) * 1000));
    let stamp = Date.now() + 1000;
    const tick = () => { stamp += roundMs; gate.tickRooms(stamp); };
    return await inspect({ gate, roomId, tick, user });
  } finally {
    if (saved.config === undefined) delete process.env.OPENCHQ_CONFIG; else process.env.OPENCHQ_CONFIG = saved.config;
    if (saved.data === undefined) delete process.env.OPENCHQ_WEB_DATA; else process.env.OPENCHQ_WEB_DATA = saved.data;
    if (saved.debug === undefined) delete process.env.OPENCHQ_DEBUG; else process.env.OPENCHQ_DEBUG = saved.debug;
    resetRules();
    restorePin("OPENCHQ_AIR_SEED", pinned.seed);
    restorePin("OPENCHQ_TEST_TOKEN", pinned.token);
    restorePin("OPENCHQ_WEB_HOST", pinned.host);
    try { rmSync(cfgDir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* idem */ }
  }
}

export async function run() {
  const { matchSites } = await import("../../server/board.mjs");
  const { combatRules } = await import("../../server/rules.mjs");
  const { openingForce } = await import("../../server/dispositions.mjs");

  const rules = combatRules();
  const cell = Number(rules.damageMatrix && rules.damageMatrix[TANK] ? rules.damageMatrix[TANK][TANK] : 0);
  ok(cell > 0, "PB788-strike-exchange: the config's tank->tank matrix cell is " + cell);
  ok(cell !== strikeDeal(100), "PB788-strike-ladder: the tank->tank cell and the strike's full-bar deal are the"
    + " same number (" + cell + "), so this leg could not tell the two rules apart");

  // The era's own air rows: the expectation the served room is graded against.
  const force = openingForce(ERA);
  ok(force, "PB788-strike-air: the committed dispositions table has no " + ERA + " opening");
  const airRows = (side) => force.sides[side].filter((row) => String(row.kind) === "aircraft").length;
  ok(airRows("red") > 0, "PB788-strike-air: the " + ERA + " red opening carries no aircraft in the table,"
    + " so there is no strike for this leg to grade");
  ok(airRows("blue") > 0, "PB788-strike-air: the " + ERA + " blue opening carries no aircraft in the table");

  const sites = new Set(matchSites(ERA).map((site) => Number(site.x) + "," + Number(site.y)));
  for (const at of [BLUE_CELL, RED_CELL, ORDER]) {
    ok(!sites.has(at.x + "," + at.y), "PB788-strike-pair: " + at.x + "," + at.y
      + " now carries a site, so a militia would join the exchange this leg does not model");
  }

  await drive(async ({ gate, roomId, tick, user }) => {
    // ---- PB788-strike-air: the ordinary room carries the era's aircraft, per side -----------------
    let dbg = gate.debugRoom(roomId);
    ok(dbg, "PB788-strike-air: the room vanished from the lobby");
    const dealt = Array.isArray(dbg.pieces) ? dbg.pieces : [];
    const planes = (side) => dealt.filter((piece) => piece && piece.side === side
      && String(piece.kind) === "aircraft").length;
    eq([planes("blue"), planes("red")], [airRows("blue"), airRows("red")],
      "PB788-strike-air: the served " + ERA + " room does not deal the era's aircraft counts");

    // ---- PB788-strike-pair: the pinned pair, on cells no site owns --------------------------------
    const blue = pieceOf(dbg, BLUE_ID);
    const red = pieceOf(dbg, RED_ID);
    ok(blue, "PB788-strike-pair: the served room carries no " + BLUE_ID);
    ok(red, "PB788-strike-pair: the served room carries no " + RED_ID);
    eq([blue.x, blue.y, red.x, red.y], [BLUE_CELL.x, BLUE_CELL.y, RED_CELL.x, RED_CELL.y],
      "PB788-strike-pair: the pair is no longer at the pinned cells");
    const startBlue = Number(blue.strength);

    const ordered = gate.handle(user, { op: "order", piece: BLUE_ID, x: ORDER.x, y: ORDER.y });
    ok(ordered && !ordered.error, "PB788-strike-pair: the order to " + ORDER.x + "," + ORDER.y
      + " was refused: " + JSON.stringify(ordered));

    // ---- The walk ---------------------------------------------------------------------------------
    const rows = [];
    for (let i = 0; i < MAX_ROUNDS; i += 1) {
      tick();
      const now = gate.debugRoom(roomId);
      if (!now) fail("PB788-strike-ladder: the room vanished mid-march");
      const b = pieceOf(now, BLUE_ID);
      const r = pieceOf(now, RED_ID);
      if (!b) fail("PB788-strike-ladder: the blue tank left the board at round " + now.round);
      if (!r) fail("PB788-strike-ladder: the red tank left the board at round " + now.round);
      rows.push({
        round: Number(now.round),
        blue: { x: Number(b.x), y: Number(b.y), strength: Number(b.strength), fighting: b.fighting || null },
        red: { x: Number(r.x), y: Number(r.y), strength: Number(r.strength), fighting: r.fighting || null },
        log: Array.isArray(now.log && now.log.blue) ? now.log.blue : [],
      });
    }

    const at = (round) => rows.find((row) => row.round === round) || null;
    const first = at(1);
    ok(first, "PB788-strike-ladder: round 1 is missing from the walk");
    const opened100 = Number(first.blue.strength);
    ok(opened100 === startBlue, "PB788-strike-ladder: the blue tank did not open at " + startBlue);

    // ---- PB788-strike-ladder: two strike rounds, each the halving rule, before any contact --------
    let expected = opened100;
    let strikeRounds = 0;
    for (const round of [2, 3]) {
      const row = at(round);
      ok(row, "PB788-strike-ladder: round " + round + " is missing from the walk");
      eq(row.blue.fighting, null, "PB788-strike-ladder: the blue tank is in contact at round " + round
        + ", so a fall there is not the strike this arm models");
      eq(row.red.strength, first.red.strength, "PB788-strike-ladder: the red tank lost strength at round "
        + round + " - the red side is the striker before contact, not a target");
      const before = expected;
      const dealt = strikeDeal(before);
      const fall = Number((Number(rows.find((r) => r.round === round - 1).blue.strength) - row.blue.strength).toFixed(2));
      if (fall > 0) strikeRounds += 1;
      eq(fall, dealt, "PB788-strike-ladder: at round " + round + " the blue tank lost " + fall
        + ", not the strike's own (floor(" + before + ") >> 1) + 1 = " + dealt
        + " (decompiled.c 8795-8814; the damage matrix is NOT what a land strike reads)");
      expected = row.blue.strength;
    }
    ok(strikeRounds === 2, "PB788-strike-ladder: the walk holds " + strikeRounds + " strike round(s), not 2 -"
      + " the red air arm did not reach the tank twice, so this leg is not grading the ladder it claims");

    // ---- PB788-strike-exchange: round 4, the matrix cell on the strength the strikes left ---------
    const contact = at(CONTACT_ROUND);
    ok(contact, "PB788-strike-exchange: the walk never reached round " + CONTACT_ROUND);
    eq([contact.blue.fighting, contact.red.fighting], [RED_ID, BLUE_ID],
      "PB788-strike-exchange: at round " + CONTACT_ROUND + " the pair does not name each other");
    const blueFall = Number((expected - contact.blue.strength).toFixed(2));
    const redFall = Number((first.red.strength - contact.red.strength).toFixed(2));
    eq(blueFall, cell, "PB788-strike-exchange: the blue tank lost " + blueFall + " in the exchange, not the"
      + " matrix's tank->tank " + cell);
    eq(redFall, cell, "PB788-strike-exchange: the red tank lost " + redFall + " in the exchange, not the"
      + " matrix's tank->tank " + cell);

    // ---- PB788-strike-sum: the whole ladder replayed from the rules -------------------------------
    let ladder = startBlue;
    ladder -= strikeDeal(ladder);
    ladder -= strikeDeal(ladder);
    ladder -= cell;
    eq(contact.blue.strength, ladder, "PB788-strike-sum: the blue tank holds " + contact.blue.strength
      + " at round " + CONTACT_ROUND + ", not the " + ladder + " the rules give for"
      + " start -> strike -> strike -> exchange");

    // ---- PB788-strike-line: the exchange sentences the seat does read -----------------------------
    const redCellHits = hitsAt(contact.log, contact.red.x, contact.red.y);
    const blueCellHits = hitsAt(contact.log, contact.blue.x, contact.blue.y);
    eq(redCellHits.length, 1, "PB788-strike-line: the blue seat's log holds " + redCellHits.length
      + " hit line(s) on the red tank's cell");
    eq(blueCellHits.length, 1, "PB788-strike-line: the blue seat's log holds " + blueCellHits.length
      + " hit line(s) on the blue tank's cell");
    eq(redCellHits[0].text, "your tank landed a hit on an enemy tank for " + cell
      + " (" + contact.red.strength + " left)",
      "PB788-strike-line: the attacking sentence is not the one the exchange wrote");
    eq(blueCellHits[0].text, "an enemy tank landed a hit on your tank for " + cell
      + " (" + contact.blue.strength + " left)",
      "PB788-strike-line: the defending sentence is not the one the exchange wrote");
  });
}
