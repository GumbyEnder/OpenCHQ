// pb693_combat_leg — PB-693: a SERVED combat exchange, reached by play through PB-650's door.
//
// THE GAP THIS GRADES (PM 14716)
//   The port has combat legs, but every one of them builds a match offline and calls tickMatch on
//   it (pb441, pb608, combat_vs_doc). Nothing proved that a room a player OPENS can be driven into
//   contact and that the exchange the log narrates is the exchange the server wrote. This leg opens
//   a 1942 room through PB-650's seed door (host flag + marked test account), orders one blue tank
//   at a red tank, ticks the room's own clock, and grades ONE exchange: both strengths fall, each
//   fall is the matrix cell COMBAT.md documents, and the seat's log carries both sentences with
//   the right amount, the remaining strength and the cell that took the hit.
//
// WHY 1942, AND WHY THE DEAL IS NOT SEEDED
//   1942 openings are BAKED: the roster and the cells are constants of the era, so the door's seed
//   pins the BOT's draws here, not the formation. The pair is therefore asserted against the served
//   room's own dump (PB693-pair) instead of trusted from this header - a re-baked table reds the leg.
//
// WHAT THE FIXTURE DOES TO THE ROOM (PB-788, PM 16069 item 1; PM 16081 items A-C)
//   PB-792 gave 1942 its own starting aircraft and PB-788 gave the bot an air dispatch, so the bot
//   can put a strike into the very tank this leg grades - and the strike's halving rule is NOT this
//   exchange (see pb788_strike_exchange.mjs, which grades it). Moving the door's seed off 32 only
//   hid that. The leg therefore asks the door for the test-only no-air ROOM (lobby's fixtureNoAir),
//   and the fixture is two-sided: match.openingPieces drops the era's aircraft rows, and PB-791's
//   army-pass buy is refused in the same room (bot.seatAirBuyGate -> isNoAirMatch), because a
//   purchase is the second way a plane enters it. It is refused unless the host debug flag AND a
//   marked test account are present, and the mark rides a WeakSet rather than a match field so it
//   can never reach a saved row. PB693-noair grades the room, not the deal: zero aircraft in the
//   served room at r0 AND at every graded round to r4. The seed stays 32; 35/37/38 are the ruling's.
//
// THE PAIR (any seed through the door; the cells are the era's, read off the served board)
//   blue:open:tank:27 at 181,25   red:open:tank:2 at 177,22   (Chebyshev 4 at the opening)
//   One order to 178,23: the red tank closes, contact lands in round 3 on cells
//   blue 180,24 / red 178,24 - four cells that carry NO site, so no militia can join the exchange
//   and the fall is the raw matrix cell, not a defended one.
//
//   PB-807 RE-BASELINE (room 16539): the contact round was 4 with the exchanges at 4 and 6, and 3/5
//   on this branch. The buy is 1185's arm now - inside 0bd6's site loop, gated on a negative stored
//   site score, leaving the loop at 1183 when none scores - so a pass in which no own site is
//   threatened buys nothing, and the red pass's action/repeat economy moved with it. The red tank's
//   march order therefore lands one round earlier and the pair meets at 3 (measured: both 100 -> 80
//   at r3, quiet at r4, 80 -> 60 at r5). The leg grades the FIRST exchange, wherever the two sides
//   actually meet; the pinned rounds are the measurement below, not a claim about the buy.
//
//   PB-808 RE-BASELINE (this card): the score is 0fa4's shortlist now, and the red pass MEETS 1185
//   on this deal where the retired strength/25 sum did not. Measured on the shipped board at the
//   deal (r0): the tip reads 2 of red's 84 own rows negative - site 17 at 150,34 (-25) and site 15
//   at 155,32 (-19) - while the base 8ba70dc reads NONE of them negative, so 1183's loop is only
//   entered on the tip. The loop's buy at 1185 then spends the red pass's head action at r1 ("buy
//   infantry at 149,33") and r2 ("buy infantry at 156,16"), and the tank's march is deferred from
//   r1 to r3 (order red:open:tank:2 -> 179,30), so the pair meets at 4 instead of 3: both 100 -> 80
//   at r4, quiet at r5, 80 -> 60 at r6. The 107e limbs that put those two sites under zero are
//   12f3-1306 (an entry enters above `sign*10+10` on `strength - 0xe2ae`, not on strength alone)
//   and 1321-1338 (the weight is `(radius - route) * value / 100`, so the approach is priced in),
//   with 150d-1518 leaving an un-intercepted threat standing. The cells and the amount are NOT
//   re-anchored: r4 falls by the matrix's 20 on the same four site-free cells, which is what this
//   leg is for.
//
//   SEEDS is the answer to "green at seed 32 and at 35/37/38": with the aircraft gone the deal is
//   the era's constant and the four seeds grade the same exchange. A seed that the bot's draws
//   could still move (a ground order into the pair's cells) reds the run instead of being papered
//   over by picking a friendlier seed.
//
// WHAT THE EXCHANGE IS (docs/re/COMBAT.md Q4, p.22)
//   tank -> tank on plain ground = 20 in the measured matrix; the pair fires on its own beat
//   (combat.shotEveryRounds = 2), so round 4 and round 6 exchange and round 5 does not.
//
// ARMS (each failure names its token, and names the seed it was grading)
//   PB693-noair     the served room carries NO aircraft on either side, and its piece count is the
//                   era's ARMY rows - the fixture removed the planes and nothing else
//   PB693-pair      the served room holds the pinned pair at the pinned cells, and none of the four
//                   cells carries a site (no militia can enter the arithmetic)
//   PB693-order     the order to 178,23 is accepted and the piece carries a path
//   PB693-contact   at the contact round each piece names the other in `fighting`; one round earlier
//                   neither did
//   PB693-exchange  the contact round: blue 100 -> 80 and red 100 -> 80, each fall equal to the
//                   matrix cell combatRules().damageMatrix[tank][tank] (=20), read from the config not
//                   a literal
//   PB693-line      the blue seat's log for the contact round carries "your tank landed a hit on an
//                   enemy tank for 20 (80 left)" at the red piece's cell AND "an enemy tank landed a
//                   hit on your tank for 20 (80 left)" at the blue piece's cell, each exactly once
//   PB693-beat      the round between carries no hit line on either cell and neither strength moves;
//                   the next due round exchanges again - the configured every-other-round cadence,
//                   measured
//
// Mutants that must red this file: web/test/mutants/pb693_combat_mutants.py (the hit application
// off, the beat off - the pair fires every round, which reds the quiet-round arm, not the death
// row; the event's amount lost; and the fixture's two sides broken one at a time: M-4-noair-off
// removes the deal-side skip, which puts PB-788's red strike back into the graded round and reds
// PB693-noair on the deal; M-5-buyside-off leaves the deal stripped and removes only the buy gate,
// so PB-791's army-pass plane appears at r1 and reds the ROOM half of PB693-noair - "carries 1
// aircraft at round 1").
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb693_combat_leg";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const ERA = "1942";
// PB-788: 32 is back, and it is no longer load-bearing - the fixture, not the seed, is what keeps
// the bot's air arm out of the graded round. 35/37/38 are here because the ruling named them.
const SEEDS = [32, 35, 37, 38];
const BLUE_ID = "blue:open:tank:27";
const BLUE_CELL = { x: 181, y: 25 };
const RED_ID = "red:open:tank:2";
const RED_CELL = { x: 177, y: 22 };
const ORDER = { x: 178, y: 23 };
// PB-807 re-baseline (room 16539): 3 and 5, measured on this branch at all four seeds. The pair
// met at 4/6 while the red pass spent its head action on PB-671's hoisted buy; the buy is 1185's
// arm now and a calm pass never reaches it (1183), so the red tank's order lands one round earlier.
// PB-808: 4 and 6 - two red sites score negative at the deal, so 1185 DOES fire (r1 and r2 buys)
// and the tank's march goes back to r3. Measured at seed 32; the loop below re-measures the round.
const CONTACT_ROUND = 4;
const SECOND_ROUND = 6;
const MAX_ROUNDS = 8;
const TANK = 2; // kind code: the matrix is indexed attacker*10 + target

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

async function drive(seed, inspect) {
  const cfgDir = mkdtempSync(path.join(tmpdir(), "openchq-pb693-cfg-"));
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb693-data-"));
  const cfg = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  // The suite's own config clears the peace window (PB-507); 1942 opens at war anyway, but a held
  // slot must never be the reason an order is refused.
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
  process.env.OPENCHQ_DEBUG = "1"; // PB-650's door needs the host flag AND a marked test account

  const { resetRules } = await import("../../server/rules.mjs");
  resetRules();
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();
    // One seat per seed: the lobby keeps its seat map across createLobby() calls in one process,
    // so a second open on the same account answers "Leave the current match first".
    const user = "pb693_blue_" + seed;
    const frameBox = [];
    const peer = { send(message) { frameBox.push(message); }, close() {}, onclose: null };
    gate.join(user, peer, { test: true });
    // PB-788: `noAir` is the test-only fixture (lobby.fixtureNoAir); the seed is still sent so the
    // leg keeps grading a room opened the way a pinned door opens one.
    const opened = gate.handle(user, { op: "bot", era: ERA, side: "blue", seed, noAir: true });
    ok(opened && !opened.error, "PB693-noair (seed " + seed + "): could not open the " + ERA
      + " room: " + JSON.stringify(opened));
    gate.handle(user, { op: "fullframes", on: true });
    const rooms = frameBox.filter((message) => message && message.op === "room" && message.room);
    ok(rooms.length, "PB693-pair (seed " + seed + "): the seat received no room frame");
    const roomId = rooms[rooms.length - 1].room.id;
    ok(roomId, "PB693-pair (seed " + seed + "): the room has no id");
    // The concealed-era legs call resume_war because they open at peace; 1942 opens AT WAR, so
    // "not at peace" is the expected answer here and any other refusal is still a failure.
    const pressed = gate.handle(user, { op: "resume_war" });
    ok(pressed && (!pressed.error || /not at peace/i.test(String(pressed.error))),
      "PB693-order (seed " + seed + "): could not begin hostilities: " + JSON.stringify(pressed));
    const speed = gate.handle(user, { op: "speed", speed: 6 });
    ok(speed && !speed.error, "PB693-order (seed " + seed + "): could not set the speed: " + JSON.stringify(speed));
    gate.handle(user, { op: "run" });
    const roundMs = Math.max(140, Math.round(Number(speed.roundSeconds || 0.5) * 1000));
    let stamp = Date.now() + 1000;
    // PB-788 re-cut (live a65c16d): the walk is one ORDERED round per call, so the call must be
    // measured against the room's own beat, not against a guessed interval. `speed` carries no
    // roundSeconds, so roundMs is 500 ms while speed 6's beat is 600 ms; the leftover residue then
    // decides which tick is short, and PB-791's air buy in the bot's first turn moved that residue
    // far enough to skip a round at tick 5 - the pair met at round 5 and this leg graded round 4.
    // The fix is the leg's own premise, enforced: a tick that does not advance the round is not a
    // row. No engine change.
    const roundOf = () => Number((gate.debugRoom(roomId) || {}).round || 0);
    const tick = () => {
      const was = roundOf();
      for (let k = 0; k < 8; k += 1) {
        stamp += roundMs;
        gate.tickRooms(stamp);
        if (roundOf() > was) return;
      }
    };
    return await inspect({ gate, roomId, tick, user, seed });
  } finally {
    if (saved.config === undefined) delete process.env.OPENCHQ_CONFIG; else process.env.OPENCHQ_CONFIG = saved.config;
    if (saved.data === undefined) delete process.env.OPENCHQ_WEB_DATA; else process.env.OPENCHQ_WEB_DATA = saved.data;
    if (saved.debug === undefined) delete process.env.OPENCHQ_DEBUG; else process.env.OPENCHQ_DEBUG = saved.debug;
    resetRules();
    try { rmSync(cfgDir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* idem */ }
  }
}

export async function run() {
  const { matchSites } = await import("../../server/board.mjs");
  const { combatRules } = await import("../../server/rules.mjs");
  const { openingForce } = await import("../../server/dispositions.mjs");

  // ---- The exchange this leg grades, read from the config the room will use ---------------------
  const rules = combatRules();
  const cell = Number(rules.damageMatrix && rules.damageMatrix[TANK] ? rules.damageMatrix[TANK][TANK] : 0);
  ok(cell > 0, "PB693-exchange: the config's tank->tank matrix cell is " + cell + ", so no exchange can be graded");
  const beat = Number(rules.shotEveryRounds);
  ok(beat >= 1, "PB693-beat: combat.shotEveryRounds is not positive: " + beat);

  // ---- The four cells must stay plain of sites, or a militia joins the arithmetic -----------------
  const sites = new Set(matchSites(ERA).map((site) => Number(site.x) + "," + Number(site.y)));
  for (const at of [BLUE_CELL, RED_CELL, ORDER]) {
    ok(!sites.has(at.x + "," + at.y), "PB693-pair: " + at.x + "," + at.y
      + " now carries a site, so the exchange would include a defender this leg does not model");
  }

  // ---- The fixture's own arithmetic: what the era deals without aircraft --------------------------
  const force = openingForce(ERA);
  ok(force, "PB693-noair: the committed dispositions table has no " + ERA + " opening at all");
  const armyRows = ["blue", "red"].reduce((sum, side) => sum + force.sides[side]
    .filter((row) => String(row.kind) !== "aircraft").length, 0);
  const airRows = ["blue", "red"].reduce((sum, side) => sum + force.sides[side]
    .filter((row) => String(row.kind) === "aircraft").length, 0);
  ok(airRows > 0, "PB693-noair: the " + ERA + " opening carries no aircraft in the table, so the"
    + " fixture has nothing to remove and this leg would grade nothing new");
  ok(armyRows > 4, "PB693-noair: the " + ERA + " army is " + armyRows + " rows, which is not a dealt army");

  for (const seed of SEEDS) {
    await drive(seed, async ({ gate, roomId, tick, user, seed: which }) => {
      const tag = " (seed " + which + ")";
      // ---- PB693-noair: the fixture removed the planes and nothing else --------------------------
      let dbg = gate.debugRoom(roomId);
      ok(dbg, "PB693-noair" + tag + ": the room vanished from the lobby");
      const dealt = Array.isArray(dbg.pieces) ? dbg.pieces : [];
      eq(dealt.filter((piece) => String(piece.kind) === "aircraft").length, 0,
        "PB693-noair" + tag + ": the served room carries aircraft, so the no-air fixture was not honoured"
        + " (a red here without the fixture is PB-788's strike walking into this leg's exchange)");
      eq(dealt.length, armyRows, "PB693-noair" + tag + ": the room deals " + dealt.length
        + " pieces, not the era's " + armyRows + " army rows - the fixture moved more than the aircraft");

      // ---- PB693-pair: the served room deals the pair this leg pinned ------------------------------
      const blue = pieceOf(dbg, BLUE_ID);
      const red = pieceOf(dbg, RED_ID);
      ok(blue, "PB693-pair" + tag + ": the served " + ERA + " room carries no " + BLUE_ID + ": "
        + JSON.stringify(dealt.map((piece) => piece.id).slice(0, 40)));
      ok(red, "PB693-pair" + tag + ": the served " + ERA + " room carries no " + RED_ID);
      eq([blue.side, blue.kind, blue.x, blue.y], ["blue", "tank", BLUE_CELL.x, BLUE_CELL.y],
        "PB693-pair" + tag + ": " + BLUE_ID + " is no longer the blue tank at " + BLUE_CELL.x + "," + BLUE_CELL.y);
      eq([red.side, red.kind, red.x, red.y], ["red", "tank", RED_CELL.x, RED_CELL.y],
        "PB693-pair" + tag + ": " + RED_ID + " is no longer the red tank at " + RED_CELL.x + "," + RED_CELL.y);
      const startBlue = Number(blue.strength);
      const startRed = Number(red.strength);

      // ---- PB693-order: one order, accepted, and the piece carries a path --------------------------
      const ordered = gate.handle(user, { op: "order", piece: BLUE_ID, x: ORDER.x, y: ORDER.y });
      ok(ordered && !ordered.error, "PB693-order" + tag + ": the order to " + ORDER.x + "," + ORDER.y
        + " was refused: " + JSON.stringify(ordered));
      const moving = pieceOf(gate.debugRoom(roomId), BLUE_ID);
      ok(moving && Number(moving.steps) > 0, "PB693-order" + tag + ": the piece carries no path after the order: "
        + JSON.stringify(moving || null));

      // ---- The walk: one row per round, so the exchange round is measured, not assumed --------------
      // PM 16098 (frodo's first option): a death is a ROW, not an abort. The walk keeps collecting
      // past CONTACT_ROUND+1 so the beat arm can speak on the quiet round and the second exchange;
      // the death itself is graded after that arm, by the exchange token. Failing here instead made
      // the every-round-fire mutant red at PB693-exchange - a red by the wrong name.
      const rows = [];
      for (let i = 0; i < MAX_ROUNDS; i += 1) {
        tick();
        const now = gate.debugRoom(roomId);
        if (!now) fail("PB693-exchange" + tag + ": the room vanished mid-march");
        if (now.over && Number(now.round) < CONTACT_ROUND) {
          fail("PB693-exchange" + tag + ": the room ended at round " + now.round + " before the exchange");
        }
        const b = pieceOf(now, BLUE_ID);
        const r = pieceOf(now, RED_ID);
        rows.push({
          round: Number(now.round),
          blue: b ? { x: Number(b.x), y: Number(b.y), strength: Number(b.strength), fighting: b.fighting || null } : null,
          red: r ? { x: Number(r.x), y: Number(r.y), strength: Number(r.strength), fighting: r.fighting || null } : null,
          // PM 16081 item B: the fixture is graded as a ROOM property at every round, so each row
          // carries the whole room's aircraft census - the deal at r0 is only the first of them.
          aircraft: (Array.isArray(now.pieces) ? now.pieces : [])
            .filter((piece) => piece && String(piece.kind) === "aircraft").length,
          log: Array.isArray(now.log && now.log.blue) ? now.log.blue : [],
        });
        if (now.over) break;
      }

      // ---- PB693-noair (room half): zero aircraft at EVERY graded round, not only in the deal ----
      // PB-791's army-pass buy is the second way a plane enters a room: with only the deal stripped,
      // the red bot buys one at r1 and the arm below reds even though the fixture "worked".
      for (const row of rows.filter((walked) => walked.round <= CONTACT_ROUND)) {
        eq(row.aircraft, 0, "PB693-noair" + tag + ": the served room carries " + row.aircraft
          + " aircraft at round " + row.round + ", so the room gained a plane after the deal"
          + " (the buy side of the fixture is not holding)");
      }

      const atContact = rows.find((row) => row.round === CONTACT_ROUND && row.blue && row.red);
      ok(atContact, "PB693-contact" + tag + ": the pair is not on the board together at round " + CONTACT_ROUND
        + ": " + JSON.stringify(rows.map((row) => [row.round, Boolean(row.blue && row.red)])));
      const before = rows.find((row) => row.round === CONTACT_ROUND - 1 && row.blue && row.red);
      ok(before, "PB693-contact" + tag + ": round " + (CONTACT_ROUND - 1) + " is missing from the walk");
      eq([atContact.blue.fighting, atContact.red.fighting], [RED_ID, BLUE_ID],
        "PB693-contact" + tag + ": at round " + CONTACT_ROUND + " the pair does not name each other: "
        + JSON.stringify([atContact.blue.fighting, atContact.red.fighting]));
      eq([before.blue.fighting, before.red.fighting], [null, null],
        "PB693-contact" + tag + ": the pair was already engaged at round " + (CONTACT_ROUND - 1)
        + ", so the round pinned for the FIRST exchange is wrong");

      // ---- PB693-exchange: both fall by exactly the matrix cell -------------------------------------
      const blueFall = Number((startBlue - atContact.blue.strength).toFixed(2));
      const redFall = Number((startRed - atContact.red.strength).toFixed(2));
      eq(blueFall, cell, "PB693-exchange" + tag + ": the blue tank lost " + blueFall + " at round " + CONTACT_ROUND
        + ", not the matrix's tank->tank " + cell);
      eq(redFall, cell, "PB693-exchange" + tag + ": the red tank lost " + redFall + " at round " + CONTACT_ROUND
        + ", not the matrix's tank->tank " + cell);

      // ---- PB693-line: the seat's own log narrates that exchange, with amount, left and cell ---------
      const redCellHits = hitsAt(atContact.log, atContact.red.x, atContact.red.y);
      const blueCellHits = hitsAt(atContact.log, atContact.blue.x, atContact.blue.y);
      eq(redCellHits.length, 1, "PB693-line" + tag + ": the blue seat's log holds " + redCellHits.length
        + " hit line(s) on the red tank's cell " + atContact.red.x + "," + atContact.red.y);
      eq(blueCellHits.length, 1, "PB693-line" + tag + ": the blue seat's log holds " + blueCellHits.length
        + " hit line(s) on the blue tank's cell " + atContact.blue.x + "," + atContact.blue.y);
      eq(redCellHits[0].text, "your tank landed a hit on an enemy tank for " + cell
        + " (" + atContact.red.strength + " left)",
        "PB693-line" + tag + ": the attacking sentence is not the one the exchange wrote");
      eq(blueCellHits[0].text, "an enemy tank landed a hit on your tank for " + cell
        + " (" + atContact.blue.strength + " left)",
        "PB693-line" + tag + ": the defending sentence is not the one the exchange wrote");
      eq([redCellHits[0].round, Number(redCellHits[0].x), Number(redCellHits[0].y)], [CONTACT_ROUND, atContact.red.x, atContact.red.y],
        "PB693-line" + tag + ": the attacking sentence is filed on the wrong round or cell");

      // ---- PB693-beat: no exchange on the round between, another on the one after -------------------
      const quiet = rows.find((row) => row.round === CONTACT_ROUND + 1);
      ok(quiet && quiet.blue && quiet.red, "PB693-beat" + tag + ": round " + (CONTACT_ROUND + 1)
        + " is missing the pair from the walk");
      eq(hitsAt(quiet.log, quiet.red.x, quiet.red.y), [], "PB693-beat" + tag + ": round " + quiet.round
        + " carries a hit line on the red tank's cell, so the pair fired out of its beat");
      eq(quiet.blue.strength, atContact.blue.strength, "PB693-beat" + tag + ": the blue tank moved on the quiet round");
      eq(quiet.red.strength, atContact.red.strength, "PB693-beat" + tag + ": the red tank moved on the quiet round");
      const second = rows.find((row) => row.round === SECOND_ROUND);
      ok(second, "PB693-beat" + tag + ": round " + SECOND_ROUND + " is missing from the walk");
      eq(Number((atContact.blue.strength - second.blue.strength).toFixed(2)), cell,
        "PB693-beat" + tag + ": the second exchange (round " + SECOND_ROUND + ") is not the matrix cell again");

      // ---- PB693-exchange, the death case: graded here, by this token, AFTER the beat arm ----------
      // PM 16098: the pair survived the first exchange but a member left the board before the beat's
      // second exchange. That is an exchange failure, so it wears the exchange name - and it is
      // checked after PB693-beat so a cadence break is never reported as a death, or the reverse.
      const left = rows.find((row) => row.round > CONTACT_ROUND && (!row.blue || !row.red));
      ok(!left, "PB693-exchange" + tag + ": a member of the pair left the board at round "
        + (left && left.round) + ", so the beat's second exchange could not be graded");
    });
  }
}
