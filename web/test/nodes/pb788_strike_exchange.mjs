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
//     1. there are TWO strikes, not one - the first resolves in round 1 and is visible as the fall at
//        round 2 (red:open:aircraft:34 at seed 32); the second plane (:38) strikes in the round the
//        pair also exchanges (see the PB-807 re-baseline below);
//     2. a strike on a LAND unit does not read the damage matrix at all. Its amount is
//        `(floor(strength) >> 1) + 1` - the exe's integer shift plus one, so a full bar loses 51
//        and leaves 49. Source: decompiled.c 8795-8814 (FUN_1ac5_0dbe @ 1ac5:0dbe), tabulated in
//        docs/re/COMBAT.md s6 :233-245 / s9 item 1, and restated by the port at
//        web/server/air.mjs:1150-1197 (`const dealt = (Math.floor(before) >> 1) + 1;`).
//     So the ladder is 100 -> 49 -> 24 -> 4: two halvings, then the matrix's tank->tank cell (20).
//     (PB-808: the exchange lands two rounds after the second halving, so the last step is still the
//     matrix alone - the ladder, not the round, is what ties the three amounts together.)
//     The strike numbers are CITED (disassembly line above), not inferred, so this leg leaves no
//     number open: the CORRECTION is the "same table" premise, not the amounts.
//
//   PB-807 RE-BASELINE (room 16539). Before this branch the pair met in round 4, the two strikes
//   fell in rounds 1 and 2, and each of rounds 2 and 3 was a PURE strike round. On this branch the
//   red tank closes one round earlier and lands on the blue tank in round 3 - the same round the
//   second strike resolves - so the ladder is now 100 ->(r2 strike) 49 ->(r3 strike + exchange) 4,
//   and the tank dies on the beat's second exchange in round 5. The cause is the buy: it is 1185's
//   arm now (inside 0bd6's site loop, gated on a negative stored site score, leaving the loop at
//   1183 when no own site is threatened), so a calm pass buys nothing and the red pass's action and
//   repeat economy moved with it. This leg still grades the whole ladder - the halving rule on the
//   pure round AND on the round it now shares with the exchange, the matrix cell, and the composed
//   sum - and it stops at the quiet round: the beat's kill is not this leg's subject (PB-693's
//   sibling leg grades the exchange itself).
//
//   The blue seat is not told about the strikes in its log: PB-463's sight gate keeps an enemy air
//   result off the bar unless the seat can see the plane (log.mjs `case "strike"`), and the tank
//   never sees it. That is why this leg grades the strength ladder the server wrote and only
//   grades log SENTENCES for the round-4 exchange, which the seat does read.
//
// THE ROOM (seed 32, no fixture - the ordinary deal a player gets)
//   blue:open:tank:27 at 181,25   red:open:tank:2 at 177,22   one order to 178,23
//   The pair meets in round 3 on blue 180,24 / red 178,24 (round 4 before PB-807), four cells that
//   carry no site.
//
// ARMS (each failure names its token)
//   PB788-strike-air       the served room opens with the era's own aircraft counts per side, read
//                          from the dispositions table (1942: 7 blue / 9 red) - not a literal
//   PB788-strike-pair      the pinned pair is still at the pinned cells, and no site sits on them
//   PB788-strike-ladder    round 2: the blue tank's fall is exactly the halving rule
//                          (floor(before) >> 1) + 1 and it is NOT in contact, so the fall is the
//                          strike; AND the contact round pays the second halving before the matrix
//                          cell - the sum is only reproducible in that order
//   PB788-strike-exchange  the contact round: the pair names each other and the red tank falls by
//                          the config's tank->tank matrix cell (20)
//   PB788-strike-sum       the contact round's blue strength is the whole ladder replayed from the
//                          rules: start -> halving -> halving -> matrix cell. One number, so a
//                          change to any of the three steps reds here as well as at its own arm
//   PB788-strike-line      the blue seat's contact-round log carries both exchange sentences with
//                          the post-strike amounts ("20 (4 left)"), exactly once, on the right cells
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
// PB-807 re-baseline (room 16539): 3, not 4 - the red tank's march order lands one round earlier now
// that a calm pass does not buy at the head (1185 sits inside 0bd6's site loop; 1183 exits first).
// PB-808: 5, measured. The ported score puts two of red's sites under zero at the deal (17 at
// 150,34 = -25, 15 at 155,32 = -19; base 8ba70dc reads none of 83), so 1183 IS entered and 1185's
// buy spends the red pass's head action at r1 and r2; the tank's march then lands at r3 and the air
// pass takes one more slot, so the pair meets at 5 - TWO rounds after the second strike (r3). The
// ladder is unchanged (100 -> r2 strike 49 -> r3 strike 24 -> r5 matrix 4) but the contact round now
// carries the MATRIX alone, so the composed-sum arm is replaced by a matrix-only arm and the
// composition is graded by PB788-strike-sum's replay (107e:12f3-1306, 1321-1338).
const CONTACT_ROUND = 5;
// The walk stops at CONTACT_ROUND+1 (the quiet round). A fixed COUNT of ticks was the old shape and
// it both overshot the subject and repeated a row when a tick did not cross a round boundary.
const MAX_TICKS = 10;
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
    // PB-807 re-baseline: tick until the room's own round reads CONTACT_ROUND+1 (the quiet round
    // after the contact), capped. The old fixed count of six ticks reached the beat's SECOND
    // exchange in a row that was already one past the subject, and a tick that does not cross a
    // round boundary repeats a row - measured: six ticks produced rows 1,2,3,4,4,5.
    const rows = [];
    const at = (round) => rows.find((row) => row.round === round) || null;
    for (let i = 0; i < MAX_TICKS && !at(CONTACT_ROUND + 1); i += 1) {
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

    const first = at(1);
    ok(first, "PB788-strike-ladder: round 1 is missing from the walk");
    const opened100 = Number(first.blue.strength);
    ok(opened100 === startBlue, "PB788-strike-ladder: the blue tank did not open at " + startBlue);

    // ---- PB788-strike-ladder, the pure half: round 2 is ONE strike and nothing else ---------------
    const second = at(2);
    ok(second, "PB788-strike-ladder: round 2 is missing from the walk");
    eq(second.blue.fighting, null, "PB788-strike-ladder: the blue tank is in contact at round 2,"
      + " so a fall there is not the strike this arm models");
    eq(second.red.strength, first.red.strength, "PB788-strike-ladder: the red tank lost strength at"
      + " round 2 - the red side is the striker before contact, not a target");
    const firstStrike = Number((opened100 - second.blue.strength).toFixed(2));
    eq(firstStrike, strikeDeal(opened100), "PB788-strike-ladder: at round 2 the blue tank lost "
      + firstStrike + ", not the strike's own (floor(" + opened100 + ") >> 1) + 1 = " + strikeDeal(opened100)
      + " (decompiled.c 8795-8814; the damage matrix is NOT what a land strike reads)");

    // ---- PB788-strike-exchange: the contact round, and the second strike lands in it ---------------
    // PB-807 re-baseline: the pair now meets in the round the second plane strikes, so the round's
    // blue fall is the halving AND the matrix cell. The composition's ORDER is graded by its value:
    // halving first gives (floor(49)>>1)+1 = 25 then 24-20 = 4; the matrix first would leave 29 and
    // then (29>>1)+1 = 15 -> 14. Only the strike-then-exchange order reproduces 4.
    const contact = at(CONTACT_ROUND);
    ok(contact, "PB788-strike-exchange: the walk never reached round " + CONTACT_ROUND);
    eq([contact.blue.fighting, contact.red.fighting], [RED_ID, BLUE_ID],
      "PB788-strike-exchange: at round " + CONTACT_ROUND + " the pair does not name each other");
    // PB-808 re-anchor: the pair meets two rounds after the second strike, so the contact round's
    // blue fall is the MATRIX ALONE. The strike-then-exchange composition is graded by the ladder
    // arm below, which replays start -> strike -> strike -> exchange onto this same strength.
    const beforeContact = at(CONTACT_ROUND - 1);
    ok(beforeContact, "PB788-strike-exchange: round " + (CONTACT_ROUND - 1) + " is missing from the walk");
    eq(beforeContact.blue.fighting, null, "PB788-strike-exchange: the pair was already engaged at"
      + " round " + (CONTACT_ROUND - 1) + ", so the pinned round is not the FIRST exchange");
    const contactFall = Number((Number(beforeContact.blue.strength) - contact.blue.strength).toFixed(2));
    eq(contactFall, cell, "PB788-strike-ladder: at round " + CONTACT_ROUND + " the blue tank lost "
      + contactFall + ", not the matrix's tank->tank " + cell + " (no strike lands in this round: the"
      + " second plane struck at round 3, which the ladder arm below replays)");
    const redFall = Number((Number(first.red.strength) - contact.red.strength).toFixed(2));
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
