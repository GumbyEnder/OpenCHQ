// pb688_discovery_leg — PB-688: a DETERMINISTIC served leg for PB-472's concealed-era discovery
// line, seeded through PB-650's test door.
//
// THE GAP THIS GRADES (PM 14698)
//   PB-472's "We discovered " sentence is the concealed era's only intel announcement, and the PM's
//   live watch of a real 9999 room (12-02) ran 72 rounds without one. Nothing in the served path
//   proved the line can fire in a DELIVERED room by play, so PB-472's accept stayed open on a
//   hand-check that never reached the state.
//
// THE DEAL, AND WHY IT IS PINNED (PB-650)
//   A 9999 room owns exactly two sites: the two capitals its deal draws. The offline draw is a
//   free pick (economy.seedOwners), so an unpinned room cannot carry a constant fixture - PB-679's
//   flake ruling (PM 14693, shape 2) is why the leg opens the room THROUGH the door instead:
//   `op:"bot"` with a seed, the host flag OPENCHQ_DEBUG=1 and a marked test account (lobby.mjs
//   pinnedSeed). Seed 32 draws blue Toronto (44,51) and red Tokyo (81,89); the concealed era opens
//   with no units, so the leg buys one blue submarine at Toronto and marches it to (79,89) - four
//   cells from Tokyo, inside a submarine's own class-2 radius (dist2 17) since PB-762 - which it reaches
//   inside the leg's round budget. The seed, both
//   capitals, the ring cell and the ROUND are pinned constants here: a board, config or clock
//   change reds this leg instead of quietly changing what it served.
//
// THE PREMISE THE CARD NAMES IS MEASURED FALSE, AND THAT IS AN ARM
//   14698 asks for "a blue unit comes into view of a red CITY". On the product's concealed board
//   there is no red city to see: the generator owns only the two capitals and every other site is
//   neutral (PB688-owned counts that, 84 sites: 1 blue capital, 1 red capital, 82 neutral, 0 red
//   cities). The sentence a real 9999 room can print is therefore the ENEMY CAPITAL's -
//   "We discovered a capital" - which is the same branch (site subtype 2 -> 0xf4, discoveries.mjs
//   ARGUMENT). The "a city" argument (subtype 4) is already graded on a forced-era-4 fixture by
//   web/test/nodes/pb472_discover_sites.mjs arm (b); this leg grades the served path, and it does
//   not fake a red city to do it.
//
// ARMS (each failure names its token)
//   PB688-door    the room opened through PB-650's door reports the pinned seed, and its capitals
//                 are seed 32's deal (blue Toronto, red Tokyo) - the door took, not a fresh draw
//   PB688-owned   the real board owns the two capitals and nothing else; no red city exists to see
//   PB688-buy     blue buys one submarine at Toronto through the production buy op
//   PB688-order   the march to (79,89) is accepted and costs rounds
//   PB688-line    the blue seat's log carries exactly one "We discovered a capital", keyed
//                 discover:blue:<red capital id>, on the Message Bar, on no cell
//   PB688-once    ten further rounds print no second announcement (the site's known bit is the memory)
//   PB688-seat    the red seat's log carries no discovery line at all
//   PB688-map     blue's own board gains the red capital's row: the map and the log agree (PB-484b)
//
// Mutant that must red this file: web/test/mutants/pb688_discovery_mutants.py (the sweep off).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb688_discovery_leg";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const ERA = "9999";
const SEED = 32;
const MAX_ROUNDS = 120;
const HOLD_ROUNDS = 10;
const PREFIX = "We discovered ";
const BUY_KIND = "submarine";
const BUY_DOMAIN = "sea";
// Seed 32's deal, read off the board (PB688-door/PB688-owned assert it, they do not trust it).
const BLUE_CAPITAL = { name: "Toronto", x: 44, y: 51 };
const RED_CAPITAL = { name: "Tokyo", x: 81, y: 89 };
// Four cells from Tokyo: inside the VIEWER's own radius since PB-762 (a submarine is class 2, dist2
// 17, so 2,0 is 4 and this cell is 4), reachable from Toronto by sea. It used to be eight cells - the
// retired sightCells box - at (73,81), which no submarine can see from any more.
const RING = { x: 79, y: 89 };
// The round the march first stands inside sight of Tokyo, measured on this deal. Pinned the same
// way the seed is: a pacing, path or sight change has to red this leg, not silently move the round.
// PB-762: the ring cell moved from (73,81) to (79,89), three cells nearer Tokyo, and the march is
// three rounds longer: the discovery line now first fires on round 19 (measured, not guessed).
const DISCOVERY_ROUND = 19;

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

const announcements = (lines) => (Array.isArray(lines) ? lines : [])
  .filter((line) => String(line && line.text ? line.text : line).startsWith(PREFIX));

async function drive(inspect) {
  const cfgDir = mkdtempSync(path.join(tmpdir(), "openchq-pb688-cfg-"));
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb688-data-"));
  const cfg = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  // The peace window is cleared the way the suite's own config clears it (PB-507), so a held slot
  // cannot make round 1 refuse an order.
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
  // PB-650's door needs BOTH facts: the host flag and a marked test account.
  process.env.OPENCHQ_DEBUG = "1";

  const { resetRules } = await import("../../server/rules.mjs");
  resetRules();
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();
    const user = "pb688_blue";
    const frameBox = [];
    const peer = { send(message) { frameBox.push(message); }, close() {}, onclose: null };
    gate.join(user, peer, { test: true });
    const opened = gate.handle(user, { op: "bot", era: ERA, side: "blue", seed: SEED });
    ok(opened && !opened.error, "PB688-door: could not open the " + ERA + " room: " + JSON.stringify(opened));
    gate.handle(user, { op: "fullframes", on: true });
    const roomFrame = () => {
      const frames = frameBox.filter((message) => message && message.op === "room" && message.room);
      if (!frames.length) fail("PB688-door: the seat received no room frame at all");
      return frames[frames.length - 1].room;
    };
    const roomId = roomFrame().id;
    // The concealed era opens AT WAR (no peace window to dismiss), so resume_war's "not at peace"
    // answer is the expected one there; any other refusal is still a failure.
    const pressed = gate.handle(user, { op: "resume_war" });
    ok(pressed && (!pressed.error || /not at peace/i.test(String(pressed.error))),
      "PB688-order: could not begin hostilities: " + JSON.stringify(pressed));
    const speed = gate.handle(user, { op: "speed", speed: 6 });
    ok(speed && !speed.error, "PB688-order: could not set the speed: " + JSON.stringify(speed));
    gate.handle(user, { op: "run" });
    // Same clock the PB-679 leg drives: one gate tick per round at speed 6.
    const roundMs = Math.max(140, Math.round(Number(speed.roundSeconds || 0.5) * 1000));
    let stamp = Date.now() + 1000;
    const tick = () => { stamp += roundMs; gate.tickRooms(stamp); };
    return await inspect({ gate, roomId, roomFrame, tick, user });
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
  const { openMatch } = await import("../../server/match.mjs");
  const { seedOwners } = await import("../../server/economy.mjs");
  const { siteTypeOf } = await import("../../server/sitetype.mjs");

  // ---- PB688-owned: what the product's concealed board actually owns -----------------------------
  // Read offline from the same inputs the lobby uses (matchSites + openMatch + seedOwners): the
  // generator owns the two capitals and nothing else, so a red CITY does not exist on this board.
  const real = openMatch(ERA, matchSites(ERA), { seed: SEED });
  seedOwners(real);
  const owned = real.sites.filter((site) => site.owner === "blue" || site.owner === "red");
  eq(owned.length, 2, "PB688-owned: the concealed board owns " + owned.length
    + " sites, not the generator's two capitals: " + JSON.stringify(owned.map((s) => [s.name, s.owner])));
  const offBlue = owned.find((site) => site.owner === "blue");
  const offRed = owned.find((site) => site.owner === "red");
  // The ids come off the board, not the header: a re-baked table may renumber, and the arm below
  // says which id it graded.
  if (offBlue) BLUE_CAPITAL.id = Number(offBlue.id);
  if (offRed) RED_CAPITAL.id = Number(offRed.id);
  eq([offBlue.name, offBlue.x, offBlue.y, siteTypeOf(offBlue)], [BLUE_CAPITAL.name, BLUE_CAPITAL.x, BLUE_CAPITAL.y, 1],
    "PB688-owned: seed " + SEED + " no longer deals blue Toronto as its subtype-1 capital");
  eq([offRed.name, offRed.x, offRed.y, siteTypeOf(offRed)], [RED_CAPITAL.name, RED_CAPITAL.x, RED_CAPITAL.y, 2],
    "PB688-owned: seed " + SEED + " no longer deals red Tokyo as its subtype-2 capital");
  const redCities = real.sites.filter((site) => site.owner === "red" && siteTypeOf(site) === 4);
  eq(redCities.length, 0, "PB688-owned: the concealed board now carries a red CITY, so the card's"
    + " original premise would be gradeable: " + JSON.stringify(redCities.map((s) => s.name)));
  eq(real.sites.length, 84, "PB688-owned: the concealed board is no longer the 84-site generator");

  await drive(async ({ gate, roomId, roomFrame, tick, user }) => {
    // ---- PB688-door: the seed took, and it is seed 32's deal -------------------------------------
    let dbg = gate.debugRoom(roomId);
    ok(dbg, "PB688-door: the room vanished from the lobby");
    eq(Number(dbg.capitalSeed), SEED, "PB688-door: the room's capitalSeed is " + dbg.capitalSeed
      + ", so the deal was a fresh draw and not the pinned one");
    const capitals = Array.isArray(dbg.capitals) ? dbg.capitals : [];
    const blueSeat = capitals.find((row) => row && row.owner === "blue");
    const redSeat = capitals.find((row) => row && row.owner === "red");
    ok(blueSeat && redSeat, "PB688-door: the room reports no two-sided capital list: " + JSON.stringify(capitals));
    eq(blueSeat.name, BLUE_CAPITAL.name, "PB688-door: the room's blue capital is not Toronto");
    eq(redSeat.name, RED_CAPITAL.name, "PB688-door: the room's red capital is not Tokyo");

    // ---- PB688-buy: one submarine, berth at the capital, through the production buy op -----------
    const before = Number(dbg.pieceCount);
    eq(before, 0, "PB688-buy: the concealed room did not open empty: " + dbg.pieceCount + " piece(s)");
    const bought = gate.handle(user, { op: "buy", kind: BUY_KIND, x: BLUE_CAPITAL.x, y: BLUE_CAPITAL.y });
    ok(bought && !bought.error, "PB688-buy: the buy was refused: " + JSON.stringify(bought));
    dbg = gate.debugRoom(roomId);
    eq(Number(dbg.pieceCount), 1, "PB688-buy: the room holds " + dbg.pieceCount + " pieces after one buy");
    const army = (dbg.pieces || []).find((piece) => piece && piece.side === "blue" && piece.domain === BUY_DOMAIN);
    ok(army, "PB688-buy: no blue " + BUY_DOMAIN + " piece is on the room's board: " + JSON.stringify(dbg.pieces));
    // A sea piece cannot stand on the city's own cell: the buy berths it on the water cell beside the
    // port, so the arm grades "one cell from the capital", not "on it" (the land arm of pb472 placed
    // its scout on land and could grade the cell exactly).
    const berth = Math.max(Math.abs(Number(army.x) - BLUE_CAPITAL.x), Math.abs(Number(army.y) - BLUE_CAPITAL.y));
    ok(berth > 0 && berth <= 1, "PB688-buy: the new " + BUY_KIND + " is not berthed at "
      + BLUE_CAPITAL.name + ": it stands at " + army.x + "," + army.y);

    // ---- PB688-order: the march into sight of Tokyo ---------------------------------------------
    const ordered = gate.handle(user, { op: "order", piece: army.id, x: RING.x, y: RING.y });
    ok(ordered && !ordered.error, "PB688-order: the order to " + RING.x + "," + RING.y
      + " was refused: " + JSON.stringify(ordered));
    const acked = gate.debugRoom(roomId);
    const moving = (acked.pieces || []).find((piece) => String(piece.id) === String(army.id));
    ok(moving && Number(moving.steps) > 0, "PB688-order: the piece carries no path after the order: "
      + JSON.stringify(moving || null));

    // ---- PB688-line / PB688-once: the line, once, in the round it is news -----------------------
    let firstRound = null;
    let firstLine = null;
    const seenKeys = new Set();
    let secondInSameRound = 0;
    for (let round = 0; round < MAX_ROUNDS && firstRound === null; round += 1) {
      tick();
      const now = gate.debugRoom(roomId);
      if (!now) fail("PB688-line: the room vanished mid-march");
      if (now.over) fail("PB688-line: the pinned room ended at round " + now.round + " before the march reached sight");
      const lines = announcements(now.log && now.log.blue);
      const hits = lines.filter((line) => line.key === "discover:blue:" + String(RED_CAPITAL.id));
      if (!hits.length) continue;
      firstRound = Number(now.round);
      firstLine = hits[0];
      for (const line of hits) {
        if (seenKeys.has(line.key)) secondInSameRound += 1;
        seenKeys.add(line.key);
      }
    }
    ok(firstRound !== null, "PB688-line: " + MAX_ROUNDS + " rounds of a pinned 9999 march reached no"
      + " discovery line in blue's log; the piece stood at " + JSON.stringify(gate.debugRoom(roomId).pieces));
    eq(firstRound, DISCOVERY_ROUND, "PB688-line: the line first fired at round " + firstRound
      + ", not the pinned round " + DISCOVERY_ROUND + " - the deal, the path or sight changed");
    eq(secondInSameRound, 0, "PB688-line: the round printed the capital's announcement twice");
    eq(firstLine.text, PREFIX + "a capital", "PB688-line: the argument is not the subtype-2 literal: "
      + JSON.stringify(firstLine.text));
    eq(firstLine.bar, true, "PB688-line: the sentence does not ride the Message Bar");
    eq(firstLine.tag, undefined, "PB688-line: the sentence is tagged, and the exe passes no tag");
    eq([firstLine.x, firstLine.y], [undefined, undefined], "PB688-line: the sentence names a cell: "
      + JSON.stringify([firstLine.x, firstLine.y]));

    // PB688-once: the mark is the site's 0x08 known bit, so no SECOND round announces it. The seat's
    // log is a rolling window (debugRoom hands back its last 15 rows) and one announcement STAYS in
    // that window for several rounds, so the count of rows is not the count of announcements: the
    // arm reads the window each round and requires it never to hold two announcements at once. A
    // sweep that re-fired every round would put one per round in the window (measured: 10 in 10
    // rounds before this arm was written this way), and each round files ~3 rows of its own.
    let worstWindow = 0;
    for (let round = 0; round < HOLD_ROUNDS; round += 1) {
      tick();
      const now = gate.debugRoom(roomId);
      const hits = announcements(now.log && now.log.blue)
        .filter((line) => line.key === "discover:blue:" + String(RED_CAPITAL.id));
      if (hits.length > worstWindow) worstWindow = hits.length;
    }
    ok(worstWindow <= 1, "PB688-once: the seat's last " + 15 + " rows held " + worstWindow
      + " announcements of the same site in one window, so it was announced more than once");

    // ---- PB688-seat: only the discovering seat is told ------------------------------------------
    const after = gate.debugRoom(roomId);
    const redLines = announcements(after.log && after.log.red);
    eq(redLines.length, 0, "PB688-seat: the red seat's log carries blue's discovery: "
      + JSON.stringify(redLines.map((line) => line.text)));

    // ---- PB688-map: the board shows what the log announced (PB-484b) ---------------------------
    // The view gate asks the same per-seat known bit the sweep writes, so a discovered site has to
    // appear in the seat's own frame; before the march it could not (the room opened knowing only
    // its own capital).
    const frame = roomFrame();
    const shown = (frame.sites || []).find((row) => Number(row.id) === Number(RED_CAPITAL.id));
    ok(shown, "PB688-map: the announced capital is not on blue's own board after the discovery: "
      + JSON.stringify((frame.sites || []).map((row) => row.name)));
    eq(shown.owner, "red", "PB688-map: the discovered site is not shown as red's: " + JSON.stringify(shown.owner));
    const ownShown = (frame.sites || []).some((row) => Number(row.id) === Number(BLUE_CAPITAL.id));
    ok(ownShown, "PB688-map: blue's own capital is missing from its frame");
  });
}