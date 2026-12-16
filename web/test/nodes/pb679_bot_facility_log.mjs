// pb679_bot_facility_log — PB-679: the dry side's facility pass (PB-671) is OBSERVABLE.
//
// THE GAP THIS GRADES
//   PB-671 shipped the rule (decompiled.c 1256-1265): a side whose own reserve is 0 and whose own
//   In < Out spends one slot of its pass on a NEUTRAL subtype-5 site before the normal pass. The
//   pass then issued an order that NOTHING on the operator's side could see: lobby.mjs filed only
//   `bot_buy` and `bot_order` into room.botActions and printed only those two to the server console,
//   so a room whose bot was dry read exactly like a room whose bot was idle - the one state a
//   playtest can never tell apart from a bug.
//
// THE OBSERVABLE (PM 14659, this card's scope)
//   ONE console line and ONE botActions row of type `bot_facility` carrying the SIDE, the SITE ID,
//   the site's own CELL and the ROUND. No change to selection. The order's PATH is in neither: the
//   row is what crosses to the owner's frame, and the route a bot takes is not something the other
//   seat is owed.
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB679-refused  a live 1986 room, computer seat dry with In < Out, files NO facility row in 400
//                  rounds - because the site loop spends all three of the pass's slots (1202) and
//                  1257's `1 < local_e` therefore refuses the tail. PB-808 measured this arm's
//                  replacement: see the note at its fixture below.
//   PB679-entry    a live 2023 room, same dry+deficit seat, files a bot_facility row at the pinned
//                  round 1, and no round files two of them
//   PB679-fields   the row is exactly {round, type, side, siteId, cell}; the cell is the site's own
//                  cell; there is no path, no piece id and no `to` on it
//   PB679-console  the server console got `bot <room> r<N> facility <side> site <id> at <x>,<y>`
//   PB679-fog      the seat's own log carries no facility sentence and no cell the row names: the
//                  entry did not become a shared line, and its route is nowhere in it
//   PB679-before   in a round that also marches, the facility row comes BEFORE the first order row
//   PB679-closed   on the SHIPPED In scale the same 1986 room files no bot_facility row in 120
//                  rounds - the entry only exists when the rule actually fired
//
// FIXTURES, AND WHY THEY ARE FIXTURES
//   The gate needs a side that is BOTH dry and in deficit (In < Out). On the shipped 1986 numbers
//   every side opens in surplus - resources.fuel.inPerWell 200 against 8-11 owned fields is In
//   1600-2200 over Out ~1000-2050 - so a live 1986 room only reaches that state after a side loses
//   fields, which is a war, not a test. These rooms scale In (fuel.inPerWell) so a side stands in
//   deficit and its reserve drains out. The gate itself is PB-671's proven rule
//   (web/test/nodes/pb671_facility_pass.mjs); this card is only its observable. The peace window is
//   cleared the same way the suite's own config clears it (PB-507).
//   PB679-before runs at 2023 because a 1986 land march is rare behind the oceans: the 1986 room's
//   own window after the entry carries no order row at all, so the two-row order cannot be graded
//   there. 2023 is the rule's other era (PB-671's comment: the pass exists only at 1986 and 2023)
//   and its bot marches every round.
//
// Mutants that must red this file: web/test/mutants/pb679_bot_facility_mutants.py
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb679_bot_facility_log";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const FIRE_ROUNDS = 400; // the 1986 gate opens when the computer's reserve has drained (~r90-r220)
const CONTROL_ROUNDS = 120; // the shipped-scale control: no row, and no time for one to appear
const PIN = 403252527; // PB-650's seed door: the deal PB-679's arms are constant on (PM 14693)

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

// One room, driven through the real lobby ticks.
//   era/side      what the page would launch; `side` is what the HUMAN takes
//   inScale       fixture In per field (null = the shipped value)
//   zeroReserve   fixture: the era's opening reserve is 0, so the side is dry on round 1
//   seed          PIN through PB-650's test door (marked account + OPENCHQ_DEBUG=1), so the deal and
//                 the bot's own draws are the same every run. PB-679 flake ruling (PM 14693, shape 2):
//                 the room is a constant, not a draw.
async function drive(options, tag, inspect) {
  const cfgDir = mkdtempSync(path.join(tmpdir(), "openchq-pb679-cfg-" + tag + "-"));
  const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb679-data-" + tag + "-"));
  const cfg = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
  cfg.peace = { ...(cfg.peace || {}), mandatoryUnits: {} };
  if (options.inScale !== null) cfg.resources.fuel.inPerWell = options.inScale;
  if (options.zeroReserve === true) {
    cfg.resources.fuel.reserve = 0;
    cfg.resources.fuel.reserveByEra = { ...(cfg.resources.fuel.reserveByEra || {}), [options.era]: 0 };
  }
  const cfgFile = path.join(cfgDir, "game.json");
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));

  const savedConfig = process.env.OPENCHQ_CONFIG;
  const savedData = process.env.OPENCHQ_WEB_DATA;
  const savedDebug = process.env.OPENCHQ_DEBUG;
  process.env.OPENCHQ_CONFIG = cfgFile;
  process.env.OPENCHQ_WEB_DATA = dataDir;
  // PB-650's door needs BOTH facts: the host flag and a marked test account.
  if (options.seed !== undefined) process.env.OPENCHQ_DEBUG = "1";

  const printed = [];
  const native = console.log;
  console.log = (...args) => {
    printed.push(args.map((value) => String(value)).join(" "));
    native.apply(console, args);
  };
  const { resetRules } = await import("../../server/rules.mjs");
  resetRules();
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const gate = createLobby();
    const user = "pb679_" + tag;
    const frameBox = [];
    const peer = { send(message) { frameBox.push(message); }, close() {}, onclose: null };
    gate.join(user, peer, options.seed === undefined ? {} : { test: true });
    const opened = gate.handle(user, { op: "bot", era: options.era, side: options.side, seed: options.seed });
    if (!opened || opened.error) fail(tag + ": could not open a " + options.era + " bot room: " + JSON.stringify(opened));
    gate.handle(user, { op: "fullframes", on: true });
    const roomFrame = () => {
      const frames = frameBox.filter((message) => message && message.op === "room" && message.room);
      if (!frames.length) fail(tag + ": the seat received no room frame at all");
      return frames[frames.length - 1].room;
    };
    const roomId = roomFrame().id;
    const pressed = gate.handle(user, { op: "resume_war" });
    if (!pressed || pressed.error) fail(tag + ": could not begin hostilities: " + JSON.stringify(pressed));
    const speed = gate.handle(user, { op: "speed", speed: 6 });
    if (!speed || speed.error) fail(tag + ": could not set the speed: " + JSON.stringify(speed));
    gate.handle(user, { op: "run" });
    const roundMs = Math.max(140, Math.round(Number(speed.roundSeconds || 0.5) * 1000));
    let stamp = Date.now() + 1000;
    const tick = () => { stamp += roundMs; gate.tickRooms(stamp); };
    return await inspect({ gate, roomId, roomFrame, printed, tick });
  } finally {
    console.log = native;
    if (savedConfig === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = savedConfig;
    if (savedData === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = savedData;
    if (savedDebug === undefined) delete process.env.OPENCHQ_DEBUG;
    else process.env.OPENCHQ_DEBUG = savedDebug;
    resetRules();
    try { rmSync(cfgDir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* idem */ }
  }
}

const rowsOf = (actions) => (Array.isArray(actions) ? actions.filter((row) => row && row.type === "bot_facility") : []);

export async function run() {
  // ---- PB679-refused: the 1986 dry room, and why its tail does not run ---------------------------
  // PB-808 re-anchor (was PB679-entry). The rule this arm graded is unchanged: a side whose own
  // reserve is 0 and whose own In < Out spends one slot of its pass on a NEUTRAL facility site
  // (1256-1265, resolve_combat(1,5)). What changed is that the ported score keeps the pass's three
  // slots SPENT, so the tail's own precondition never holds. Measured on this room at the PP-808
  // tip: blue reads 17-21 negative-scoring own sites at every round from r0 to r262 (the retired
  // strength/25 sum read 12-13 and decayed to 1 by r263), the site loop therefore dispatches three
  // defenders per pass and exits on 1202's action limb with local_c = 3, and 1257's `1 < local_e`
  // - local_e = 4 - local_c - is false in 334 of 334 graded rounds. On the base 8ba70dc the same
  // room reaches a pass with local_c = 1 at r263 (kind "no-site") and files the row at r264.
  // So the arm inverts rather than weakens: it grades that the tail is REFUSED while the defence
  // holds the slots, and the row itself is graded by the 2023 arms below, which do reach it.
  await drive({ era: "1986", side: "red", inScale: 130, zeroReserve: false, seed: PIN }, "fire",
    async ({ gate, roomId, tick }) => {
      let seen = null;
      let reached = 0;
      for (let round = 0; round < FIRE_ROUNDS && !seen; round += 1) {
        tick();
        const dbg = gate.debugRoom(roomId);
        if (!dbg) fail("PB679-refused: the room vanished from the lobby");
        if (dbg.over) break;
        reached = Number(dbg.round);
        const rows = rowsOf(dbg.botActions);
        if (rows.length) seen = { round: Number(dbg.round), rows, row: rows[rows.length - 1] };
      }
      ok(reached >= 300, "PB679-refused: the room only reached round " + reached
        + " of the " + FIRE_ROUNDS + " this arm grades - a short room proves nothing about the gate");
      ok(!seen, "PB679-refused: the 1986 dry room filed a bot_facility row at round "
        + (seen && seen.round) + " (" + JSON.stringify(seen && seen.row) + "). If the tail now runs,"
        + " this arm's inversion is stale and the row arms below are the wrong ones");
    });

  // ---- PB679-entry / fields / console / fog: the 2023 room -----------------------------------
  // The same dry+deficit seat, at the era whose board leaves the loop at 1183 (no own site scores
  // negative on the 2023 deal), so 1202 never spends a slot and 1257's gate holds at round 1.
  await drive({ era: "2023", side: "blue", inScale: 10, zeroReserve: true, seed: PIN }, "entry",
    async ({ gate, roomId, roomFrame, printed, tick }) => {
      tick();
      const dbg = gate.debugRoom(roomId);
      if (!dbg) fail("PB679-entry: the room vanished from the lobby");
      const round = Number(dbg.round);
      const rows = rowsOf(dbg.botActions).filter((row) => Number(row.round) === round);
      ok(rows.length > 0, "PB679-entry: the pinned 2023 round " + round + " filed no bot_facility row: "
        + JSON.stringify((dbg.botActions || []).map((row) => [row.round, row.type])));
      const seen = { round, rows, row: rows[rows.length - 1] };
      eq(seen.rows.length, 1, "PB679-entry: the round filed " + seen.rows.length + " bot_facility rows");
      eq(seen.row.side, "red", "PB679-entry: the row names side " + JSON.stringify(seen.row.side)
        + "; the human holds blue and the computer holds red");
      eq(Number(seen.row.round), seen.round, "PB679-entry: the row's round does not match the room's: row "
        + seen.row.round + " vs room " + seen.round);

      // ---- PB679-fields
      eq(Object.keys(seen.row).sort(), ["cell", "round", "side", "siteId", "type"],
        "PB679-fields: the row is not exactly {round, type, side, siteId, cell}: " + JSON.stringify(seen.row));
      ok(Number.isInteger(Number(seen.row.siteId)),
        "PB679-fields: the row carries no site id: " + JSON.stringify(seen.row));
      ok(seen.row.cell && Number.isInteger(Number(seen.row.cell.x)) && Number.isInteger(Number(seen.row.cell.y)),
        "PB679-fields: the row carries no cell: " + JSON.stringify(seen.row));
      ok(!/"(path|to|pieceId|piece)"/.test(JSON.stringify(seen.row)),
        "PB679-fields: the row carries the order's route or its piece: " + JSON.stringify(seen.row));
      const frame = roomFrame();
      const site = (frame.sites || []).find((row) => row && Number(row.id) === Number(seen.row.siteId));
      ok(site, "PB679-fields: site " + seen.row.siteId + " is not on the seat's board");
      eq([Number(seen.row.cell.x), Number(seen.row.cell.y)], [Number(site.x), Number(site.y)],
        "PB679-fields: the row's cell is not the site's own cell");
      ok(Number(seen.row.siteId) >= 0x40, "PB679-fields: site " + seen.row.siteId
        + " is not a facility row (ids 64..83)");

      // ---- PB679-console
      const wanted = "bot " + roomId + " r" + Number(seen.row.round) + " facility " + seen.row.side
        + " site " + Number(seen.row.siteId) + " at " + Number(seen.row.cell.x) + "," + Number(seen.row.cell.y);
      const lines = printed.filter((line) => /^\s*bot /.test(line) && / facility /.test(line));
      ok(lines.includes(wanted), "PB679-console: the console never printed " + JSON.stringify(wanted)
        + "; facility lines seen: " + JSON.stringify(lines.slice(-4)));

      // ---- PB679-fog: the human's own log must not carry the entry
      const seatLog = (dbg.log && Array.isArray(dbg.log.blue)) ? dbg.log.blue : [];
      const text = seatLog.map((line) => String(line && line.text ? line.text : line)).join("\n");
      ok(!/facility/i.test(text), "PB679-fog: the seat log carries a facility sentence: " + text.slice(0, 300));
      const cellText = Number(seen.row.cell.x) + "," + Number(seen.row.cell.y);
      ok(!text.includes(cellText), "PB679-fog: the seat log names the entry's cell " + cellText);
      ok(!text.includes(String(site.name || "\u0000")), "PB679-fog: the seat log names site " + site.name);
    });

  // ---- PB679-before: the entry is filed at the head of the pass, before the march ---------------
  // 2023, computer holds RED, the human blue, reserve 0, In 10 per field: SIX fields = 60, and each
  // claimed facility row adds 200 (3b5e 3212-3221), so against Out 450 the gate stays open past the
  // first claim. PB-679 flake ruling (PM 14693, shape 2): the deal is PINNED through PB-650's test
  // door, so the round is a constant instead of a draw. Measured at seed 403252527: round 1 carries
  // buy, bot_facility, order - so ONE tick grades both rows and their order, and the arm asserts the
  // round is 1. (At In 50 the first claim closes the gate on its own and the co-occurrence never
  // happens; the door reaches the shape, so the shape-1 retry is not used.)
  // PB-807 re-anchor, and what this arm can still grade. It used to grade ROUND 1 because round 1
  // always carried a march: the HOISTED buy put a second red piece on the board at the deal, and that
  // piece marched. The exe's buy is at 1185, inside 0bd6's site loop; on a 2023 board no own site
  // scores negative, so the loop leaves at 1183, nothing is bought, and the seat's only land piece is
  // the capital garrison, which holds its cell - 1216-1218 dispatches nothing for it. Measured at the
  // tip: the 2023 room files [buy, bot_facility] at round 1 and no march at all for 60 ticks, and the
  // 1986 rooms never file both rows in one round either (the facility gate opens around r264, by
  // which time the computer's land is on paths).
  // The rule the card names is still the byte's order - 1256's facility tail runs after the site loop
  // and BEFORE the army pass at 1216-1218 - so what survives as gradeable is the NEGATIVE: no round
  // may file the facility entry after a march, and it records the measured shape (round 1 is the only
  // round this seat acts in). The POSITIVE co-occurrence is graded on a board where both rows land in
  // one pass by pb671_facility_pass (PB671-order); its return here needs 0fa4's 1385-1395 arm
  // (PB-815), which is what opens the loop on a calm board.
  await drive({ era: "2023", side: "blue", inScale: 10, zeroReserve: true, seed: PIN }, "order",
    async ({ gate, roomId, tick }) => {
      tick();
      let dbg = gate.debugRoom(roomId);
      if (!dbg) fail("PB679-before: the room vanished from the lobby");
      if (dbg.over) fail("PB679-before: the pinned room ended at round " + dbg.round + " before the pass could be read");
      eq(Number(dbg.round), 1, "PB679-before: the pinned room is not at round 1 after one tick");
      const round1 = (dbg.botActions || []).filter((row) => row && Number(row.round) === 1);
      ok(round1.some((row) => row.type === "bot_facility"),
        "PB679-before: the pinned round 1 filed no bot_facility entry: " + JSON.stringify(round1));
      ok(!round1.some((row) => row.type === "order"),
        "PB679-before: round 1 filed a march; on a board the site loop never opens on there is nothing for the army pass to dispatch: "
          + JSON.stringify(round1));
      // botActions keeps only the last ten rows, so the walk ACCUMULATES per round.
      const byRound = new Map();
      const absorb = (room) => {
        for (const row of (room && room.botActions) || []) {
          if (!row) continue;
          if (!byRound.has(row.round)) byRound.set(row.round, []);
          const list = byRound.get(row.round);
          const key = (r) => [r.type, r.piece, r.siteId, JSON.stringify(r.to || r.at || r.cell || null)].join("|");
          if (!list.some((seen) => key(seen) === key(row))) list.push(row);
        }
      };
      absorb(dbg);
      for (let round = 0; round < 60; round += 1) {
        tick();
        dbg = gate.debugRoom(roomId);
        if (!dbg) fail("PB679-before: the room vanished from the lobby");
        if (dbg.over) break;
        absorb(dbg);
      }
      const offenders = [...byRound].filter(([, list]) => {
        const f = list.findIndex((row) => row.type === "bot_facility");
        const o = list.findIndex((row) => row.type === "order" || row.type === "bot_order");
        return f >= 0 && o >= 0 && f > o;
      });
      ok(offenders.length === 0, "PB679-before: the facility entry is filed after a march: "
        + JSON.stringify(offenders.map(([n, list]) => [n, list.map((row) => row.type)])));
      // The ORDER limb (entry before the round's first march) belongs to pb671_facility_pass's
      // PB671-order, whose fixture puts both rows in one pass. This arm keeps the negative here as a
      // guard and records the measured shape: the 2023 seat acts in round 1 only.
    });

  // ---- PB679-closed: on the SHIPPED In scale nothing fires, so nothing is filed -----------------
  await drive({ era: "1986", side: "red", inScale: null, zeroReserve: false, seed: PIN }, "cold",
    async ({ gate, roomId, tick }) => {
      let rows = [];
      for (let round = 0; round < CONTROL_ROUNDS && !rows.length; round += 1) {
        tick();
        const dbg = gate.debugRoom(roomId);
        if (dbg.over) break;
        rows = rowsOf(dbg.botActions);
      }
      eq(rows, [], "PB679-closed: the shipped In scale filed a bot_facility row - the control room is "
        + "in surplus, so the rule never fires and the entry must not exist: " + JSON.stringify(rows));
    });
}
