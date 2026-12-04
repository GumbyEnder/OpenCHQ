// PB-556 KILL-ZONE node: a nuclear strike kills the FIRING side's own units inside the disc, and the
// hit test is the disc metric alone - no side filter, no terrain clause. Tests-only card.
//
// WHY THIS NODE EXISTS (PM 12915/12927, from frodo 12857). PB-376's (a-blast) arm already pins "both
// sides' units inside the disc died" for a red and a blue tank. What it never pinned, and what the
// manual's sentence turns on ("A nuclear strike destroys all units ... within three spaces of ground
// zero", p.30 - no owner in the sentence), is the three shapes that are easiest to lose by accident:
//   (a) the FIRER's own tank, its own DUG infantry and its own submarine, all inside d^2 < 8, die in
//       the firer's own blast - through useTool, the shipped command, not the primitive;
//   (b) a unit outside the disc survives with its entrenchment and strength intact - a kill loop that
//       rewrites a survivor's status is a state bug the kill count would not show;
//   (c) the hit test takes ONLY the disc metric: the nuke's blastHits call passes shape + dist2 and
//       nothing else, and blastHits's body reads no terrain, no domain and no side of the shooter.
//
// RED-FIRST, HONESTLY NAMED: this behaviour was already correct at e2c8fd0 (measured 2026-12-04, room
// 12921) - blastHits defaults to both sides and takes no terrain argument at all. So the arms below
// are GREEN on the base tree BY DESIGN; the red comes from web/test/mutants/pb556_killzone_mutants.py,
// whose M-1 (a side filter on the nuke's call) and M-2 (a terrain/domain clause in blastHits) must
// each red this file. A pin-only card that cannot produce a red is not a pin.
//
// CAPITAL ARM: PB-556's acceptance also carries the AIM being refused at the launch gate when the
// target is a capital inside d^2 < 25 (nukeTarget -> CAPITAL_SHIELD_TEXT), with a d^2 = 25 aim not
// refused by the shield. pb514_missile_shield already owns that boundary in detail; the arm here is
// the one-sentence check that the refusal happens on the AIM, before any kill loop runs.
//
// What breaks if this node is removed: friendly fire silently disappears (a mutant can add a side
// filter and the suite stays green), a nuke stops killing the firer's submarines, a survivor loses its
// entrenchment, or a terrain clause creeps into the one hit test both the nuke and the satellite use.
//
// Mutants: web/test/mutants/pb556_killzone_mutants.py
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { resetRules, rules } from "../../server/rules.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { useTool } from "../../server/late.mjs";
import { blastDist2, CAPITAL_SHIELD_TEXT, nukeTarget } from "../../server/nukestrike.mjs";
import { blastHits, discSpan, inDisc } from "../../server/blast.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb556_killzone";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");

function fail(tag, message) {
  throw new Error("(" + tag + ") " + message);
}

function eq(tag, actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(tag, message + ": " + a + " !== " + b);
}

function must(tag, ok, message) {
  if (!ok) fail(tag, message);
}

function withNukes(on, patch = {}) {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: on };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete custom.nukes[key];
    else custom.nukes[key] = value;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "pb556-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(custom, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  return () => {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
    rmSync(dir, { recursive: true, force: true });
  };
}

// The real 1986 board at the bell, no pieces of its own: every unit below is placed by this node.
function fixture() {
  const match = openMatch("1986", matchSites("1986"), {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  seedOwners(match);
  return match;
}

function piece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, kind, x, y, path: [], pace: 1, strength: 100, fighting: null, shots: 0,
    domain: kind === "submarine" ? "sea" : "land", ...extra,
  };
}

// A legal aim that is not refused by home ground or a capital shield, with room for a 4-cell
// control to the east and two cells of disc to the west. Scanned, so a board change moves it.
function legalAim(match) {
  for (let y = 30; y <= 150; y += 2) {
    for (let x = 10; x <= 310; x += 2) {
      const aim = nukeTarget(match, "blue", { x, y });
      if (!aim.error) return aim.cell;
    }
  }
  return null;
}

export async function run(ctx) {
  assertShippedNukesArmed();
  must("disc", blastDist2() === 8, "config nukes.blastDist2 is not the decoded disc (d^2 < 8)");

  const restore = withNukes(true);
  try {
    // ---- (a) the firer's own units die in its own blast --------------------------------------
    {
      const match = fixture();
      const at = legalAim(match);
      must("a", Boolean(at), "no legal nuke aim was found on the 1986 board");
      // Pieces carry BOTH sides inside the disc and BOTH sides outside it on purpose: a fixture whose
      // only survivor is an enemy unit cannot see a `sides: [firer]` filter, because that filter
      // happens to produce the same survivor list. The two outside units are the tripwire.
      match.pieces = [
        piece("own-tank", "blue", "tank", at.x + 2, at.y),                // d^2 4
        piece("own-dug", "blue", "infantry", at.x + 1, at.y + 2, { entrenched: true }), // d^2 5
        piece("own-sub", "blue", "submarine", at.x - 1, at.y - 2),        // d^2 5
        piece("enemy-tank", "red", "tank", at.x, at.y + 2),               // d^2 4
        piece("control", "red", "infantry", at.x + 4, at.y, { entrenched: true }), // d^2 16
        piece("control-blue", "blue", "tank", at.x - 4, at.y),            // d^2 16
      ];
      const cashBefore = match.sides.blue.cash;
      const result = useTool(match, "blue", "nuke", at);
      must("a", !result.error, "the launch was refused: " + result.error);
      must("a", cashBefore > match.sides.blue.cash, "the launch was not charged");

      eq("a", match.pieces.map((unit) => unit.id).sort(), ["control", "control-blue"],
        "the firer's own units inside d^2 < 8 must die in its own blast (friendly fire is the rule)");
      const event = (result.events || []).find((entry) => entry.type === "nuke");
      must("a", Boolean(event), "the launch emitted no nuke event");
      eq("a", event.killed.map((unit) => unit.id).sort(),
        ["enemy-tank", "own-dug", "own-sub", "own-tank"],
        "the nuke event's killed list lost one of the firer's own units");
      const destroyed = (result.events || [])
        .filter((entry) => entry.type === "destroyed")
        .map((entry) => entry.pieceId).sort();
      eq("a", destroyed, ["enemy-tank", "own-dug", "own-sub", "own-tank"],
        "a destroyed event is missing for an own unit killed by the firer's nuke");
    }

    // ---- (b) a survivor keeps its status, and entrenchment does not survive the disc ----------
    {
      const match = fixture();
      const at = legalAim(match);
      must("b", Boolean(at), "no legal nuke aim was found on the 1986 board");
      match.pieces = [
        piece("dug-in", "blue", "infantry", at.x, at.y + 1, { entrenched: true }),   // d^2 1
        piece("dug-out", "red", "infantry", at.x + 4, at.y, { entrenched: true }),   // d^2 16
        piece("plain-out", "blue", "tank", at.x - 4, at.y, { strength: 60 }),        // d^2 16
      ];
      const result = useTool(match, "blue", "nuke", at);
      must("b", !result.error, "the launch was refused: " + result.error);
      const ids = match.pieces.map((unit) => unit.id).sort();
      eq("b", ids, ["dug-out", "plain-out"],
        "a dug-in unit inside the disc survived (digging is not cover) or a unit outside it died");
      const dug = match.pieces.find((unit) => unit.id === "dug-out");
      must("b", dug && dug.entrenched === true,
        "the surviving unit lost its entrenchment: " + JSON.stringify(dug && dug.entrenched));
      const plain = match.pieces.find((unit) => unit.id === "plain-out");
      must("b", plain && plain.strength === 60,
        "the surviving unit's strength moved: " + JSON.stringify(plain && plain.strength));
    }

    // ---- (c) the hit test takes the disc metric and nothing else ------------------------------
    {
      // Behaviour: keys that would encode a terrain clause are ignored. (`sides` is a REAL option of
      // the primitive - a killer satellite kills its own side too - so the nuke's no-side-filter
      // rule is graded structurally below, on the call site, not by feeding the option in here.)
      const at = { x: 100, y: 60 };
      const board = [
        piece("blue-land", "blue", "tank", at.x + 2, at.y),
        piece("blue-sea", "blue", "submarine", at.x + 1, at.y + 2),
        piece("red-sea", "red", "submarine", at.x - 1, at.y - 2),
        piece("far", "red", "tank", at.x + 4, at.y),
      ];
      const plain = blastHits(board, at, { shape: "disc", dist2: 8 });
      must("c", plain.ok, "the disc blast refused: " + plain.error);
      const noisy = blastHits(board, at, { shape: "disc", dist2: 8, terrain: "ocean", domain: "sea" });
      eq("c", noisy.killed.map((unit) => unit.id).sort(), plain.killed.map((unit) => unit.id).sort(),
        "extra options changed which units the disc caught (a terrain or domain clause exists)");
      eq("c", plain.killed.map((unit) => unit.id).sort(), ["blue-land", "blue-sea", "red-sea"],
        "the disc caught the wrong units across both sides and both domains");
      must("c", plain.survivors.some((unit) => unit.id === "far"),
        "a unit at d^2 16 was caught by the d^2 < 8 disc");

      // Structural: the nuke's call passes shape + dist2 and nothing else, and blastHits's body
      // reads no terrain and no domain - the shape a creep-in clause would have to take.
      const nukestrike = readFileSync(path.join(ROOT, "web", "server", "nukestrike.mjs"), "utf8");
      must("c", nukestrike.includes('blastHits(match.pieces, at, { shape: "disc", dist2 })'),
        "the nuke's blast call no longer passes exactly { shape: \"disc\", dist2 }");

      const blast = readFileSync(path.join(ROOT, "web", "server", "blast.mjs"), "utf8");
      const start = blast.indexOf("export function blastHits");
      const end = blast.indexOf("export function radiusKill");
      must("c", start > 0 && end > start, "blastHits is no longer a named function in blast.mjs");
      const body = blast.slice(start, end);
      must("c", /inDisc\(cell, piece, dist2\)/.test(body),
        "blastHits no longer measures the disc through inDisc");
      must("c", !/terrain|TERRAIN|domain|\.sea\b/.test(body),
        "blastHits reads a terrain or domain clause; the hit test is the disc metric alone");
    }

    // ---- (d) the capital refusal happens on the AIM, at d^2 < 25 -----------------------------
    {
      const match = fixture();
      const enemy = match.capitals.red;
      must("d", Boolean(enemy), "the 1986 board has no red capital");
      eq("d", nukeTarget(match, "blue", { x: enemy.x, y: enemy.y }).error, CAPITAL_SHIELD_TEXT,
        "an aim on an enemy capital was not refused by the shield");

      // d^2 = 25 is legal: the compare is strict, so the launch gate is a boundary, not a rule that
      // refuses every capital approach. Scanned because an edge cell can still be home ground.
      const lattice = [[5, 0], [-5, 0], [0, 5], [0, -5], [4, 3], [3, 4], [-4, -3], [-3, -4]];
      let legal = null;
      for (const [dx, dy] of lattice) {
        const aim = nukeTarget(match, "blue", { x: enemy.x + dx, y: enemy.y + dy });
        if (!aim.error) { legal = [dx, dy]; break; }
        must("d", aim.error !== CAPITAL_SHIELD_TEXT,
          "a d^2 = 25 aim was refused by the shield: " + dx + "," + dy);
      }
      must("d", Boolean(legal), "no d^2 = 25 aim was legal, so the shield boundary is not measurable");
    }
  } finally {
    restore();
  }
}
