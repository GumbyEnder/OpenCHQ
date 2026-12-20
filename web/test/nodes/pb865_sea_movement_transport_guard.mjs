// PB-865 — sea movement: the transport lifecycle's disembark half, the carrier pace row, and the
// sea no-pin status word. Owner: game.
//
// What breaks if this is removed: three facts of Manual p.21-24 sit in nodes that never grade
// them. (1) transports.mjs proves a land piece BOARDS at the water's edge (transport=true, the
// embarked event) and never re-announces while it stays at sea, but nothing walks the piece back
// ashore: the disembark leg - the flag clearing, the `landed` event, and the re-boarding that
// follows a second crossing - is the half of syncTransport's lifecycle no node drives. (2)
// speeds.mjs (T-004) orders the pace rows infantry < transport < warship with submarine ===
// warship, but the CARRIER is absent from it: the carrier has no row of its own in
// config.move.cellsPerRound and takes the warship rate through rules.cellsPerRound's sea-domain
// branch - Manual p.21's "all sea units (except transports) move at the same rate" rests on that
// branch alone, and nothing reddens when it stops carrying the carrier. (3) combat_rules.mjs AC6
// proves the ship's pinned FLAG never sets in a long fight while a land piece's does, and
// pb355_dock_owner (c)/D12 proves the same split on the militia beat - but the player-visible
// consequence, pieceState() reading "pinned" for the land unit and never for the sea unit, is
// graded on the land side only (pb355 (b2)/(i)). This node arms the three gaps.
//
// Already pinned, cited not re-armed (verify-first, PB-865):
//   - boarding flag + embarked event + no re-announce at sea: transports.mjs arms 1-2.
//   - cargo combat row, hull-never-cargo on a served piece: transports.mjs arms 3 and AC5.
//   - crossing shape (land leg / water-only sea leg / lane waypoints / no jumps / refusals):
//     transports.mjs AC4 + the whole-table sweeps; sea-side path purity additionally in
//     ship_routes.mjs, pb117_sea_hop.mjs and pb133_span_bound.mjs.
//   - crossing ETA arithmetic (land 1, cargo 2, no single divisor): move_eta.mjs crossing leg.
//   - pace ordering infantry < transport < warship, submarine === warship, STAND-IN label:
//     speeds.mjs T-004.
//   - the pin SPLIT itself (sea kinds never pinned, land pinned on the beat): combat_rules.mjs
//     AC6 and pb355_dock_owner.mjs (c)/(b2).
//   - kind map (transport cargo kinds 5/6, carrier kind 9): pb609_kind_map.mjs, pb617_kind6_label.mjs.
//
// UNVERIFIED: the absolute pace numbers. config.move.cellsPerRound is labelled STAND-IN, UNMEASURED
// (orderings only; PB-610's exe arithmetic beside it makes a loaded transport exactly as fast as a
// foot unit and a warship twice that - a product-vs-manual difference the stand-in row keeps for
// browser pacing, D-017). This node grades the ORDERINGS and the carrier's row membership, never
// an absolute rate. Manual p.24's "sea units are never pinned" is measured (PB-072/PB-355); the
// contact pinRounds duration is STAND-IN with no original counterpart (config combat.pinRounds).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardPayload, CELL_W } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { issueOrder, advance, pieceState } from "../../server/move.mjs";
import { upkeepResources } from "../../server/resources.mjs";
import { cellsPerRound, combatRules } from "../../server/rules.mjs";
import { resolve } from "../../server/combat.mjs";

export const name = "pb865_sea_movement_transport_guard";

const here = path.dirname(fileURLToPath(import.meta.url));
const configFile = path.join(here, "..", "..", "..", "config", "game.json");

// The tags a mutant battery matches on: the failure sentence must START with one of these, so a
// mutant is "red as required" only when the pin reds BY NAME.
const TAG_LIFECYCLE = "PB865-lifecycle";
const TAG_PACE = "PB865-pace-rows";
const TAG_PIN = "PB865-sea-pin";
let TAG = TAG_LIFECYCLE;

function fail(message) {
  throw new Error(TAG + ": " + message);
}
function must(ok, message) {
  if (!ok) fail(message);
}

// A land piece at sea is a transport: the synthetic shape transports.mjs drives (kind null, the
// engine reads the flag, not the kind).
function walkerAt(x, y) {
  return {
    id: "blue:w", side: "blue", domain: "land", kind: null, x, y,
    path: [], pace: 1, credit: 0, strength: 100, maxStrength: 100,
    transport: false, pinned: false, fighting: null, shots: 0,
  };
}

// Land, then two water cells beside it - the board read, not a remembered coordinate.
function coastPair(cells) {
  for (let y = 0; y < 136; y++) {
    for (let x = 0; x < CELL_W - 1; x++) {
      const here = cells[y * CELL_W + x];
      const next = cells[y * CELL_W + x + 1];
      const after = cells[y * CELL_W + x + 2];
      if (here !== undefined && here >= 4 && next !== undefined && next <= 2 && after !== undefined && after <= 2) {
        return { land: { x, y }, water: { x: x + 1, y } };
      }
    }
  }
  return null;
}

export async function run(ctx) {
  const board = boardPayload();
  if (!Array.isArray(board.cells)) fail("the map extract is missing, so the coast cannot be read");
  const pair = coastPair(board.cells);
  must(pair, "no coast with water beside land was found on this board");

  // ---- AC1: board -> sail -> DISEMBARK -> re-board, the lifecycle's missing half ------------
  // The pass order is the round's: advance(), then the bill/fill frame (upkeepResources), exactly
  // as move_eta's measureArrival drives it. The cargo fill (kindAllowance(5) = 36) is what pays
  // the step back ashore; without the fill frame the walker keeps the meter it boarded with and
  // the leg below would hang on a 20-point water step it cannot cover.
  TAG = TAG_LIFECYCLE;
  {
    const match = openMatch("1986", []);
    match.clock = "running";
    const walker = walkerAt(pair.land.x, pair.land.y);
    match.pieces = [walker];
    const events = [];
    const passes = (limit) => {
      for (let i = 0; i < limit && walker.path.length > 0; i++) {
        events.push(...advance(match));
        upkeepResources(match);
        match.round = Number(match.round || 0) + 1;
      }
    };

    // Board: the order into water walks the piece aboard.
    const board1 = issueOrder(match, "blue", "blue:w", pair.water.x, pair.water.y);
    must(!board1 || !board1.error, "a land piece was refused the water: " + JSON.stringify(board1));
    passes(8);
    must(walker.x === pair.water.x && walker.y === pair.water.y,
      "the walker never reached the water: " + JSON.stringify({ x: walker.x, y: walker.y }));
    must(walker.transport === true, "a land piece in the ocean is not a transport: " + JSON.stringify(walker));
    const boarded = events.filter((event) => event.type === "embarked" && event.pieceId === "blue:w");
    must(boarded.length === 1, "boarding produced " + boarded.length + " embarked events, not one: " + JSON.stringify(events));

    // Disembark: the order back to the shore clears the flag and says so. transports.mjs stops
    // at the water's edge; this leg is the one no node drives.
    events.length = 0;
    const back = issueOrder(match, "blue", "blue:w", pair.land.x, pair.land.y);
    must(!back || !back.error, "the transport was refused the shore: " + JSON.stringify(back));
    passes(16);
    must(walker.x === pair.land.x && walker.y === pair.land.y,
      "the transport never made shore: " + JSON.stringify({ x: walker.x, y: walker.y, transport: walker.transport }));
    must(walker.transport === false, "a piece standing on land is still flagged transport: " + JSON.stringify(walker));
    const landed = events.filter((event) => event.type === "landed" && event.pieceId === "blue:w");
    must(landed.length === 1, "disembarking produced " + landed.length + " landed events, not one: " + JSON.stringify(events));
    must(!events.some((event) => event.type === "embarked" && event.pieceId === "blue:w"),
      "the shore leg announced a boarding: " + JSON.stringify(events));

    // Re-board: the flag goes both ways, and a second crossing announces itself again.
    events.length = 0;
    const again = issueOrder(match, "blue", "blue:w", pair.water.x, pair.water.y);
    must(!again || !again.error, "the piece on foot was refused the water a second time: " + JSON.stringify(again));
    passes(8);
    must(walker.transport === true, "re-entering the water did not re-board the piece: " + JSON.stringify(walker));
    const reBoarded = events.filter((event) => event.type === "embarked" && event.pieceId === "blue:w");
    must(reBoarded.length === 1, "re-boarding produced " + reBoarded.length + " embarked events, not one: " + JSON.stringify(events));
  }

  // ---- AC2: the carrier rides the warship row; the orderings come from the config table -------
  // speeds.mjs T-004 owns infantry < transport < warship and submarine === warship. The carrier
  // is the sea unit it never named: kind 9 (pb609), no row of its own in the table, and the
  // sea-domain branch of rules.cellsPerRound is the only thing making it "the same rate" as the
  // rest. Manual p.21: "All sea units (except transports, which are slightly slower) move at the
  // same rate of speed."
  TAG = TAG_PACE;
  {
    const config = JSON.parse(readFileSync(configFile, "utf8"));
    const block = config.move && config.move.cellsPerRound;
    must(block && block.value && typeof block.value === "object", "config.move.cellsPerRound carries no value object");
    const rate = block.value;
    const warship = Number(rate.warship);
    const transportRow = Number(rate.transport);
    must(Number.isFinite(warship) && warship > 0, "the warship row is not a positive number: " + rate.warship);
    must(Number.isFinite(transportRow) && transportRow > 0, "the transport row is not a positive number: " + rate.transport);

    const carrier = cellsPerRound({ kind: "carrier", domain: "sea" });
    const cruiser = cellsPerRound({ kind: "cruiser", domain: "sea" });
    const submarine = cellsPerRound({ kind: "submarine", domain: "sea" });
    must(carrier === warship,
      "a carrier moves at " + carrier + " and the warship row says " + warship + "; p.21 makes all sea units alike except transports");
    must(cruiser === warship, "a cruiser moved off the warship row: " + cruiser + " vs " + warship);
    must(submarine === warship, "a submarine moved off the warship row: " + submarine + " vs " + warship);
    // The transport row is the land unit at sea's own row, and it is the slower of the pair.
    const cargo = cellsPerRound({ kind: "infantry", domain: "land", transport: true });
    must(cargo === transportRow, "a boarded land unit moved off the transport row: " + cargo + " vs " + transportRow);
    must(transportRow < warship,
      "a transport is not slower than a warship: " + transportRow + " vs " + warship + " (p.21: transports slightly slower)");
    // A hull is never cargo: the flag reads the transport row only for a land piece at sea.
    const hullFlagged = cellsPerRound({ kind: "cruiser", domain: "sea", transport: true });
    must(hullFlagged === transportRow,
      "the accessor stopped reading transport before domain - a stamped hull would sail at " + hullFlagged);
    // The absolute numbers are STAND-IN (the block's own source says UNMEASURED); this arm grades
    // membership and order, never the rate. speeds.mjs owns the label assertion.
  }

  // ---- AC3: the sea unit that fights keeps its movement; the land unit does not ---------------
  // combat_rules.mjs AC6 owns the FLAG split and pb355 (b2)/(i) the land side of pieceState.
  // The player-visible contrast - the status word the unit list prints - is armed here on the
  // sea side: after the contact pin's own duration, the hull reads anything but "pinned" and the
  // foot unit reads "pinned".
  TAG = TAG_PIN;
  {
    const cfg = combatRules();
    const pinRounds = Number(cfg.pinRounds);
    must(Number.isFinite(pinRounds) && pinRounds > 0, "combat.pinRounds is not a positive number: " + cfg.pinRounds);

    const mk = (id, side, kind, domain, x, y) => ({
      id, side, kind, domain, x, y, path: [], pace: 1, credit: 0,
      strength: 100, maxStrength: 100, transport: false, pinned: false,
      fighting: null, fightRounds: 0, shots: 0,
    });

    const seaMatch = openMatch("1986", []);
    seaMatch.clock = "running";
    seaMatch.pieces = [mk("red:s1", "red", "cruiser", "sea", 10, 10), mk("blue:s1", "blue", "cruiser", "sea", 10, 11)];
    for (let round = 1; round <= pinRounds + 2; round++) {
      seaMatch.round = round;
      resolve(seaMatch);
    }
    for (const hull of seaMatch.pieces) {
      must(hull.pinned !== true, "a sea unit was pinned after " + (pinRounds + 2) + " rounds of contact (p.24): " + JSON.stringify(hull));
      must(pieceState(hull, seaMatch) !== "pinned",
        "a sea unit reads PINNED after a fight it survived: " + pieceState(hull, seaMatch));
    }

    const landMatch = openMatch("1986", []);
    landMatch.clock = "running";
    landMatch.pieces = [mk("red:f", "red", "infantry", "land", 30, 30), mk("blue:f", "blue", "infantry", "land", 31, 30)];
    for (let round = 1; round <= pinRounds; round++) {
      landMatch.round = round;
      resolve(landMatch);
    }
    for (const foot of landMatch.pieces) {
      must(foot.pinned === true, "a land unit in a " + pinRounds + "-round fight was never pinned: " + JSON.stringify(foot));
      must(pieceState(foot, landMatch) === "pinned",
        "a pinned land unit does not read PINNED in the unit list: " + pieceState(foot, landMatch));
    }
  }
}