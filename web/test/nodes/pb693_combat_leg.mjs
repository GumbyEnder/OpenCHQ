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
// THE PAIR (seed 35 through the door - 32 drew an air strike after PB-788; cells read off the served board)
//   blue:open:tank:27 at 181,25   red:open:tank:2 at 177,22   (Chebyshev 4 at the opening)
//   One order to 178,23: the red tank closes, contact lands in round 4 on cells
//   blue 179,24 / red 178,24 - four cells that carry NO site, so no militia can join the exchange
//   and the fall is the raw matrix cell, not a defended one.
//
// WHAT THE EXCHANGE IS (docs/re/COMBAT.md Q4, p.22)
//   tank -> tank on plain ground = 20 in the measured matrix; the pair fires on its own beat
//   (combat.shotEveryRounds = 2), so round 4 and round 6 exchange and round 5 does not.
//
// ARMS (each failure names its token)
//   PB693-pair      the served room holds the pinned pair at the pinned cells, and none of the four
//                   cells carries a site (no militia can enter the arithmetic)
//   PB693-order     the order to 178,23 is accepted and the piece carries a path
//   PB693-contact   at round 4 each piece names the other in `fighting`; at round 3 neither did
//   PB693-exchange  round 4: blue 100 -> 80 and red 100 -> 80, each fall equal to the matrix cell
//                   combatRules().damageMatrix[tank][tank] (=20), read from the config not a literal
//   PB693-line      the blue seat's log for round 4 carries "your tank landed a hit on an enemy tank
//                   for 20 (80 left)" at the red piece's cell AND "an enemy tank landed a hit on your
//                   tank for 20 (80 left)" at the blue piece's cell, each exactly once
//   PB693-beat      round 5 carries no hit line on either cell and neither strength moves; round 6
//                   exchanges again - the configured every-other-round cadence, measured
//
// Mutant that must red this file: web/test/mutants/pb693_combat_mutants.py (the hit application off).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb693_combat_leg";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const ERA = "1942";
// PB-788 (rebased onto c95c2e3) moved this from 32 to 35, and the reason is the arm on the other
// side of the door: PB-792 put aircraft in the baked 1942 roster, and PB-788's air dispatch then
// has something to strike with. At seed 32 the bot's two admission draws accept a strike that lands
// on the blue tank in round 4, so its fall is 71 (the 20 matrix cell plus the air hit) instead of
// the 20 this leg grades; seeds 37 and 38 do the same. 35 is a door seed whose bot declines the air
// order, which is what this leg's premise ("one exchange, nothing else in those cells") needs.
// Re-run seed 32 to see the arm working: the red is PB-788's evidence, not a flake.
const SEED = 35; // the door's seed: it pins the bot, not the baked 1942 roster
const BLUE_ID = "blue:open:tank:27";
const BLUE_CELL = { x: 181, y: 25 };
const RED_ID = "red:open:tank:2";
const RED_CELL = { x: 177, y: 22 };
const ORDER = { x: 178, y: 23 };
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

async function drive(inspect) {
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
    const user = "pb693_blue";
    const frameBox = [];
    const peer = { send(message) { frameBox.push(message); }, close() {}, onclose: null };
    gate.join(user, peer, { test: true });
    const opened = gate.handle(user, { op: "bot", era: ERA, side: "blue", seed: SEED });
    ok(opened && !opened.error, "PB693-pair: could not open the " + ERA + " room: " + JSON.stringify(opened));
    gate.handle(user, { op: "fullframes", on: true });
    const rooms = frameBox.filter((message) => message && message.op === "room" && message.room);
    ok(rooms.length, "PB693-pair: the seat received no room frame");
    const roomId = rooms[rooms.length - 1].room.id;
    ok(roomId, "PB693-pair: the room has no id");
    // The concealed-era legs call resume_war because they open at peace; 1942 opens AT WAR, so
    // "not at peace" is the expected answer here and any other refusal is still a failure.
    const pressed = gate.handle(user, { op: "resume_war" });
    ok(pressed && (!pressed.error || /not at peace/i.test(String(pressed.error))),
      "PB693-order: could not begin hostilities: " + JSON.stringify(pressed));
    const speed = gate.handle(user, { op: "speed", speed: 6 });
    ok(speed && !speed.error, "PB693-order: could not set the speed: " + JSON.stringify(speed));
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
    try { rmSync(cfgDir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* idem */ }
  }
}

export async function run() {
  const { matchSites } = await import("../../server/board.mjs");
  const { combatRules } = await import("../../server/rules.mjs");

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

  await drive(async ({ gate, roomId, tick, user }) => {
    // ---- PB693-pair: the served room deals the pair this leg pinned ------------------------------
    let dbg = gate.debugRoom(roomId);
    ok(dbg, "PB693-pair: the room vanished from the lobby");
    const blue = pieceOf(dbg, BLUE_ID);
    const red = pieceOf(dbg, RED_ID);
    ok(blue, "PB693-pair: the served " + ERA + " room carries no " + BLUE_ID + ": "
      + JSON.stringify((dbg.pieces || []).map((piece) => piece.id).slice(0, 40)));
    ok(red, "PB693-pair: the served " + ERA + " room carries no " + RED_ID);
    eq([blue.side, blue.kind, blue.x, blue.y], ["blue", "tank", BLUE_CELL.x, BLUE_CELL.y],
      "PB693-pair: " + BLUE_ID + " is no longer the blue tank at " + BLUE_CELL.x + "," + BLUE_CELL.y);
    eq([red.side, red.kind, red.x, red.y], ["red", "tank", RED_CELL.x, RED_CELL.y],
      "PB693-pair: " + RED_ID + " is no longer the red tank at " + RED_CELL.x + "," + RED_CELL.y);
    const startBlue = Number(blue.strength);
    const startRed = Number(red.strength);

    // ---- PB693-order: one order, accepted, and the piece carries a path --------------------------
    const ordered = gate.handle(user, { op: "order", piece: BLUE_ID, x: ORDER.x, y: ORDER.y });
    ok(ordered && !ordered.error, "PB693-order: the order to " + ORDER.x + "," + ORDER.y
      + " was refused: " + JSON.stringify(ordered));
    const moving = pieceOf(gate.debugRoom(roomId), BLUE_ID);
    ok(moving && Number(moving.steps) > 0, "PB693-order: the piece carries no path after the order: "
      + JSON.stringify(moving || null));

    // ---- The walk: one row per round, so the exchange round is measured, not assumed --------------
    const rows = [];
    for (let i = 0; i < MAX_ROUNDS; i += 1) {
      tick();
      const now = gate.debugRoom(roomId);
      if (!now) fail("PB693-exchange: the room vanished mid-march");
      if (now.over) fail("PB693-exchange: the room ended at round " + now.round + " before the exchange");
      const b = pieceOf(now, BLUE_ID);
      const r = pieceOf(now, RED_ID);
      if (!b || !r) fail("PB693-exchange: a member of the pair left the board at round " + now.round);
      rows.push({
        round: Number(now.round),
        blue: { x: Number(b.x), y: Number(b.y), strength: Number(b.strength), fighting: b.fighting || null },
        red: { x: Number(r.x), y: Number(r.y), strength: Number(r.strength), fighting: r.fighting || null },
        log: Array.isArray(now.log && now.log.blue) ? now.log.blue : [],
      });
    }

    const atContact = rows.find((row) => row.round === CONTACT_ROUND);
    ok(atContact, "PB693-contact: the walk never reached round " + CONTACT_ROUND
      + ": " + JSON.stringify(rows.map((row) => row.round)));
    const before = rows.find((row) => row.round === CONTACT_ROUND - 1);
    ok(before, "PB693-contact: round " + (CONTACT_ROUND - 1) + " is missing from the walk");
    eq([atContact.blue.fighting, atContact.red.fighting], [RED_ID, BLUE_ID],
      "PB693-contact: at round " + CONTACT_ROUND + " the pair does not name each other: "
      + JSON.stringify([atContact.blue.fighting, atContact.red.fighting]));
    eq([before.blue.fighting, before.red.fighting], [null, null],
      "PB693-contact: the pair was already engaged at round " + (CONTACT_ROUND - 1)
      + ", so the round pinned for the FIRST exchange is wrong");

    // ---- PB693-exchange: both fall by exactly the matrix cell -------------------------------------
    const blueFall = Number((startBlue - atContact.blue.strength).toFixed(2));
    const redFall = Number((startRed - atContact.red.strength).toFixed(2));
    eq(blueFall, cell, "PB693-exchange: the blue tank lost " + blueFall + " at round " + CONTACT_ROUND
      + ", not the matrix's tank->tank " + cell);
    eq(redFall, cell, "PB693-exchange: the red tank lost " + redFall + " at round " + CONTACT_ROUND
      + ", not the matrix's tank->tank " + cell);

    // ---- PB693-line: the seat's own log narrates that exchange, with amount, left and cell ---------
    const redCellHits = hitsAt(atContact.log, atContact.red.x, atContact.red.y);
    const blueCellHits = hitsAt(atContact.log, atContact.blue.x, atContact.blue.y);
    eq(redCellHits.length, 1, "PB693-line: the blue seat's log holds " + redCellHits.length
      + " hit line(s) on the red tank's cell " + atContact.red.x + "," + atContact.red.y);
    eq(blueCellHits.length, 1, "PB693-line: the blue seat's log holds " + blueCellHits.length
      + " hit line(s) on the blue tank's cell " + atContact.blue.x + "," + atContact.blue.y);
    eq(redCellHits[0].text, "your tank landed a hit on an enemy tank for " + cell
      + " (" + atContact.red.strength + " left)",
      "PB693-line: the attacking sentence is not the one the exchange wrote");
    eq(blueCellHits[0].text, "an enemy tank landed a hit on your tank for " + cell
      + " (" + atContact.blue.strength + " left)",
      "PB693-line: the defending sentence is not the one the exchange wrote");
    eq([redCellHits[0].round, Number(redCellHits[0].x), Number(redCellHits[0].y)], [CONTACT_ROUND, atContact.red.x, atContact.red.y],
      "PB693-line: the attacking sentence is filed on the wrong round or cell");

    // ---- PB693-beat: no exchange on the round between, another on the one after -------------------
    const quiet = rows.find((row) => row.round === CONTACT_ROUND + 1);
    ok(quiet, "PB693-beat: round " + (CONTACT_ROUND + 1) + " is missing from the walk");
    eq(hitsAt(quiet.log, quiet.red.x, quiet.red.y), [], "PB693-beat: round " + quiet.round
      + " carries a hit line on the red tank's cell, so the pair fired out of its beat");
    eq(quiet.blue.strength, atContact.blue.strength, "PB693-beat: the blue tank moved on the quiet round");
    eq(quiet.red.strength, atContact.red.strength, "PB693-beat: the red tank moved on the quiet round");
    const second = rows.find((row) => row.round === SECOND_ROUND);
    ok(second, "PB693-beat: round " + SECOND_ROUND + " is missing from the walk");
    eq(Number((atContact.blue.strength - second.blue.strength).toFixed(2)), cell,
      "PB693-beat: the second exchange (round " + SECOND_ROUND + ") is not the matrix cell again");
  });
}
