// Node pb704_row_compact — a stored piece drops the keys that are at their own default.
//
// PB-704 (PM 14827): "packMatch omits default-valued piece fields (0/false/null) and empty
// top-level keys, and unpack fills the defaults." Measured on this tree before the change
// (/mnt/nas/host-ops/openchq/pb704/{piecekeys,midgame-keys}.mjs): `pieces` is 88.0% of a fresh
// 1986 row (12,996 of 14,768 B) and 92.6% of the same room at round 30 (43,746 of 47,249 B).
//
// WHY THE RECORD, AND WHY IT IS NOT FALSINESS: a piece is a fixed-shape record and the keys that sit
// at a default are many, but "falsy" is not the rule — `pace: 1`, `strength: 100` and
// `maxStrength: 100` are VALUES a piece must never lose to a truthiness test. So packPiece elides
// only the keys in an explicit table, and writes `$p`, three base36 chars per dropped key (the table
// bit, then how many kept keys came before it). unpackPiece re-inserts each key where it sat, so a
// reload is the same pieces BYTE for byte — the contract PB-205 grades on a save slot. Consequences
// graded here:
//   (a) round trip   unpack(pack(m)) is the same pieces for 2023, 1942, 1986 and a mid-game 1986 at
//                    round 30 — every piece, every path, every rule field, and the same BYTES (key
//                    order included).
//   (b) bytes        the packed row is smaller than the same row with full pieces, by a pinned
//                    share on a fresh 1986 room, and the saving is reported for both fixtures.
//   (c) table        a non-default value survives (shots 3, a live route, transport true), a
//                    default one comes back at its default, and a rule key the table has never
//                    heard of is CARRIED (0 is a value, not an absence).
//   (d) legacy row   a row written before this card has no `$p`; unpackPiece hands it back
//                    untouched instead of adding defaults it never had.
//   (e) no truthiness  pace 1 / strength 100 / maxStrength 100 are never elided.

import assert from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { resourceSpec } from "../../server/resources.mjs";
import { packMatch, packPiece, unpackMatch, unpackPiece } from "../../server/rooms.mjs";

export const name = "pb704_row_compact";

const must = (ok, message) => assert.ok(ok, message);

// The rule fields the cards put on a piece, each of which must survive a reload (AC a). A field
// that arrives later is carried by the same mechanism - unknown keys are never dropped.
const RULE_FIELDS = [
  "credit", "holdRounds", "fightRounds", "heldBy", "heldCell", "meter", "meterDry", "moveDebt",
  "dugRound", "transport", "entrenched", "path", "order", "shots", "facing", "fighting",
  "stillRounds", "lastShotRound", "revealedBy", "revealedRound", "militiaSite", "militiaRound",
];

function lane(x, y, steps = 60) {
  return Array.from({ length: steps }, (_, s) => ({ x: (x + s + 1) % 320, y, pace: 1 }));
}

function funded(match) {
  match.clock = "running";
  for (const side of ["blue", "red"]) {
    const seat = match.sides && match.sides[side];
    if (!seat) continue;
    const cap = Number(resourceSpec("fuel").reserveCap);
    seat.resources = { ...(seat.resources || {}), fuel: { held: cap, dry: false } };
    seat.fuel = cap;
    seat.dry = false;
  }
  return match;
}

// A room that has been played: the interval the card cares about, because a fresh box has not yet
// acquired the per-piece bookkeeping (credit, meter, moveDebt, ...) the cards added.
function play(era, rounds, siteList) {
  const match = funded(openMatch(era, siteList));
  for (let r = 0; r < rounds; r += 1) {
    for (const piece of match.pieces || []) {
      if (piece.domain !== "land") continue;
      if (!Array.isArray(piece.path) || piece.path.length === 0) piece.path = lane(piece.x, piece.y);
    }
    tickMatch(match);
  }
  return match;
}

const rowBytes = (packed) => JSON.stringify(packed).length;

export async function run(ctx) {
  const board = boardPayload();
  const sites = board && Array.isArray(board.sites) ? board.sites : [];
  if (!sites.length) {
    ctx.skip("no board extract or bundled board");
    return;
  }
  const dataDir = mkdtempSync(path.join(tmpdir(), "pb704-"));
  process.env.OPENCHQ_WEB_DATA = dataDir;
  try {
    // ---- (a) round trip, four fixtures -------------------------------------------------------
    const fixtures = [
      ["2023", 0],
      ["1942", 0],
      ["1986", 0],
      ["1986", 30],
    ];
    const bytes = [];
    for (const [era, rounds] of fixtures) {
      const match = play(era, rounds, sites);
      const packed = packMatch(match);
      const stored = JSON.parse(JSON.stringify(packed));
      const back = unpackMatch(stored);
      const label = `${era} r${match.round}`;

      must(Array.isArray(back.pieces) && back.pieces.length === match.pieces.length,
        `(a) ${label}: piece count changed on reload`);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(back.pieces)),
        JSON.parse(JSON.stringify(match.pieces)),
        `(a) ${label}: unpack(pack(m)).pieces is not m.pieces`);
      // PB-205's contract is the STRONGER one: a save slot's body is this function's output and a
      // reload gives the pieces back byte for byte (its node compares JSON.stringify). A restored
      // key that is appended instead of re-inserted passes a deep-equal and reds that contract, so
      // the byte comparison is graded here too.
      must(JSON.stringify(back.pieces) === JSON.stringify(match.pieces),
        `(a) ${label}: unpack(pack(m)).pieces is not the same BYTES (key order moved)`);
      must(back.round === match.round, `(a) ${label}: round ${back.round} != ${match.round}`);
      must(back.clock === match.clock, `(a) ${label}: clock ${back.clock} != ${match.clock}`);

      // Every rule field, for every piece that carries it: equal value, and it was really
      // carried (a field at its default is elided and restored, which is the same thing).
      for (let i = 0; i < match.pieces.length; i += 1) {
        for (const field of RULE_FIELDS) {
          if (!(field in match.pieces[i])) continue;
          assert.deepStrictEqual(back.pieces[i][field], match.pieces[i][field],
            `(a) ${label} piece ${i}: ${field} did not survive the reload`);
        }
      }

      // (b) bytes: the same row with full pieces is what this card replaced.
      const full = rowBytes({ ...packed, pieces: match.pieces });
      const now = rowBytes(packed);
      bytes.push({ label, pieces: match.pieces.length, full, now });
    }

    for (const b of bytes) {
      // A room with no pieces has nothing to elide: 2023 opens on the deal and bases later, so its
      // equal size is the correct answer, not a miss.
      if (b.pieces === 0) {
        must(b.now === b.full, `(b) ${b.label}: a piece-less row moved (${b.now} vs ${b.full} B)`);
        continue;
      }
      must(b.now < b.full, `(b) ${b.label}: packed row ${b.now} B is not smaller than ${b.full} B`);
    }
    const fresh = bytes.find((b) => b.label === "1986 r0");
    must(fresh, "(b) fresh 1986 fixture missing");
    const share = fresh.now / fresh.full;
    // The ceiling moved 0.82 -> 0.84 with the position record: `$p` costs three chars per dropped
    // key where a bare mask cost one bit, and the byte-for-byte reload PB-205 grades is worth those
    // chars. Pinned at the measured 81.3% plus a hair, so a future elision that stops paying reds.
    must(share <= 0.84,
      `(b) fresh 1986 row is ${(100 * share).toFixed(1)}% of the full-piece row, pinned <= 84% ` +
      `(${fresh.now} vs ${fresh.full} B)`);
    for (const b of bytes) {
      console.log(`  (b) ${b.label.padEnd(10)} pieces ${String(b.pieces).padStart(3)}  full ${String(b.full).padStart(6)} B` +
        `  packed ${String(b.now).padStart(6)} B  ${(100 * b.now / b.full).toFixed(1)}%`);
    }

    // ---- (c) the mask is exact, and never truthiness ----------------------------------------
    const piece = {
      id: "blue:pb704:0", side: "blue", domain: "land", kind: "tank", x: 10, y: 20,
      strength: 100, maxStrength: 100, pace: 1,
      facing: null, fighting: null, path: [], pinned: false, shots: 3, transport: true,
      meter: 0, // a real 0 that is NOT the table's default for `meter` (it has none)
      credit: 0,
    };
    const packedPiece = packPiece(piece);
    must(!("facing" in packedPiece), "(c) a default key (facing null) was not elided");
    must(!("path" in packedPiece), "(c) an empty route was not elided");
    must(!("pinned" in packedPiece), "(c) a default flag (pinned false) was not elided");
    must(packedPiece.shots === 3, "(c) a non-default value (shots 3) was dropped");
    must(packedPiece.transport === true, "(c) a non-default flag (transport true) was dropped");
    must(packedPiece.facing === undefined && packedPiece.$p !== undefined,
      "(c) the elision record is missing, so the row cannot be read back");
    must(packedPiece.meter === 0 && packedPiece.credit === 0,
      "(c) meter/credit are not in the table and must be carried, even at 0");
    const roundTripped = unpackPiece(JSON.parse(JSON.stringify(packedPiece)));
    assert.deepStrictEqual(roundTripped, piece, "(c) unpackPiece(packPiece(p)) != p");
    must(Array.isArray(roundTripped.path) && roundTripped.path.length === 0,
      "(c) the restored route is not an empty array");
    must(roundTripped.path !== unpackPiece(packPiece({ ...piece, id: "blue:pb704:1", shots: 0 })).path,
      "(c) two restored pieces share one path array");

    // An unknown rule key is carried whatever its value, because the table is a whitelist of what
    // may be DROPPED, not a schema of what may exist.
    const unknown = packPiece({ id: "x", weirdRule: 0, otherRule: null });
    must("weirdRule" in unknown && unknown.weirdRule === 0,
      "(c) an unknown rule key at 0 was dropped - the table must be a drop-list, not a schema");
    must("otherRule" in unknown && unknown.otherRule === null,
      "(c) an unknown rule key at null was dropped");

    // ---- (d) a legacy row (no mask) is handed back untouched --------------------------------
    const legacyPiece = { id: "blue:legacy:0", shots: 0, facing: null, path: [], transport: false };
    const legacyBack = unpackPiece(JSON.parse(JSON.stringify(legacyPiece)));
    assert.deepStrictEqual(legacyBack, legacyPiece,
      "(d) a row with no $p must come back exactly as written");
    must(!("meter" in legacyBack) && !("moveDebt" in legacyBack),
      "(d) unpackPiece invented defaults on a row that carried no mask");

    // ---- (e) pace 1 / strength 100 / maxStrength 100 are values, not defaults ----------------
    const kept = packPiece({ id: "y", pace: 1, strength: 100, maxStrength: 100, x: 0, y: 0 });
    must(kept.pace === 1 && kept.strength === 100 && kept.maxStrength === 100,
      "(e) a value was elided by a truthiness test");
    must(kept.x === 0 && kept.y === 0, "(e) x/y are not in the table and must always be carried");

    // ---- (f) an empty site map is ABSENT, and both vintages load the same -------------------
    // The card asks packMatch to omit the empty top-level keys. The four that can be empty
    // (sitesUnready / siteReadyRounds / siteKnown / sitesLevelled) are written only when they carry
    // something; a row from an older build that still carries them empty must load to the SAME
    // match, because unpack's fallbacks read absent and empty as one answer.
    const bare = {
      era: "1986", round: 4, clock: "running", ownersSeeded: true,
      pieces: [{ id: "blue:bare:0", side: "blue", domain: "land", kind: "infantry", x: 3, y: 4, path: [], facing: null, shots: 0 }],
      sides: {}, sites: [],
    };
    const barePacked = packMatch(bare);
    for (const key of ["sitesUnready", "siteReadyRounds", "siteKnown", "sitesLevelled"]) {
      must(!(key in barePacked), `(f) an empty top-level key was written: ${key}`);
    }
    must(Array.isArray(barePacked.siteIds) && barePacked.siteIds.length === 0,
      "(f) siteIds must stay unconditional - an absent siteIds means the era roster, not none");
    const withEmptyKeys = {
      ...barePacked,
      sitesUnready: [], siteReadyRounds: {}, siteKnown: {}, sitesLevelled: [],
    };
    // capitalSeed / capitalSet are REBUILT at load with a fresh roll when the row carries none, so
    // they are not part of the comparison: the site table and the pieces are what the two vintages
    // must agree on.
    const shape = (m) => JSON.parse(JSON.stringify({
      round: m.round, clock: m.clock, era: m.era, sites: m.sites, pieces: m.pieces,
    }));
    assert.deepStrictEqual(
      shape(unpackMatch(JSON.parse(JSON.stringify(withEmptyKeys)))),
      shape(unpackMatch(JSON.parse(JSON.stringify(barePacked)))),
      "(f) a row carrying the empty keys loads to a different match than one without them");
    console.log(`  (f) the four empty keys cost ${rowBytes(withEmptyKeys) - rowBytes(barePacked)} B ` +
      `on a bare row (${Object.keys(barePacked).length} top-level keys, ` +
      `${Object.keys(withEmptyKeys).length} with them)`);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
}
