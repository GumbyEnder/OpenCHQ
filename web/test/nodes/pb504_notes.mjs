// Node test: PB-504 - the four notes a reader needs before touching the concealed generator or the
// peace seed, pinned so a later edit cannot quietly delete them. Notes-only card: no behaviour moves
// here, so every arm is either arithmetic re-derived from the constants or a statement the source
// has to keep.
//
// Why this node exists: each of these claims cost a disassembly read to establish, and each one is
// the kind of comment that gets trimmed as "obvious" six months later.
//   (a) 0x5db is a SQUARED distance. 1499 is 38.7^2 tiles, not 1499 linear units. PB-511 moved the
//       capital rule onto that metric (distanceSquared); the centre rule keeps the linear 30-unit
//       spelling because sqrt(900) = 30 exactly. The note is what stops the next reader from
//       "confirming" a converted bound against the exe.
//   (b) two things the port deliberately does NOT copy: the <0x10 capital score check at
//       16913-16917, and the 0x15 map restart at 16930 (unreachable: the 0x40 draw bound always
//       falls through).
//   (c) the second peace seed path, 1eb5:03FB, hardcodes 0x1DDE with no era test, so a 2023
//       one-player start may hold 1986's seed. UNVERIFIED, PORT DECISION, written down in peace.mjs.
//   (d) opening_dispositions reports the seats the MATCH holds for a rolled or generated era; the
//       old line asked eraSeats() and printed the archive pair (Washington/Moscow) for 9999 while
//       the room opened at the generated capitals.
//
// What breaks if this node is removed: those four facts leave the tree, and the 9999 seat line can
// go back to naming capitals the match never dealt.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb504_notes";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

function must(ok, message) {
  if (!ok) throw new Error("node test pb504_notes: " + message);
}

export function run() {
  const worldgen = read(path.join("web", "server", "worldgen.mjs"));
  const peace = read(path.join("web", "server", "peace.mjs"));
  const opening = read(path.join("web", "test", "nodes", "opening_dispositions.mjs"));

  // (a) the arithmetic first: the note is only right if the numbers are.
  must(0x5db === 1499, "0x5db is not 1499");
  const tiles = Math.sqrt(0x5db);
  must(tiles > 38.7 && tiles < 38.8, "sqrt(0x5db) is " + tiles.toFixed(4) + ", not 38.7 tiles");
  must(Math.sqrt(900) === 30, "900 is not 30^2 tiles, so the squared reading of the header fails");
  must(/export const CAPITAL_MIN_DIST2 = 0x5db;/.test(worldgen),
    "worldgen's capital bound is no longer the exe's 0x5db (PB-511)");
  must(/0x5db = 1499 is a SQUARED distance, about 38\.7 tiles/.test(worldgen),
    "worldgen's header does not say 0x5db = 1499 is a squared distance of about 38.7 tiles");
  must(/both constants read as SQUARED distances/.test(worldgen),
    "worldgen's DISTANCE note does not call both exe constants squared distances");
  must(/sqrt\(1499\) = 38\.7 tiles/.test(worldgen),
    "worldgen's DISTANCE note does not derive 38.7 tiles from 1499");
  must(/the exe's own squared metric \(distanceSquared\)/.test(worldgen),
    "worldgen's DISTANCE note does not say the capital rule now uses the exe's own squared metric");
  // PB-511 moved the capital rule's spelling; the centre rule's linear one must not have moved
  must(/export const UNITS_PER_TILE = 30;/.test(worldgen), "UNITS_PER_TILE is no longer 30");
  must(/export const CENTRE_RADIUS_UNITS = 900;/.test(worldgen), "CENTRE_RADIUS_UNITS is no longer 900");

  // (b) what the port does not copy
  must(/SCORE CHECK \(<0x10, 16913-16917\)/.test(worldgen),
    "worldgen's header does not note the <0x10 capital score check at 16913-16917");
  must(/the check is simply not implemented/.test(worldgen),
    "worldgen does not say the port skips the capital score check");
  must(/restart at 16930 is UNREACHABLE/.test(worldgen),
    "worldgen does not say the 0x15 map restart at 16930 is unreachable");

  // (c) the 1eb5 second seed path
  must(/1eb5:03FB hardcodes 0x1DDE/.test(peace),
    "peace.mjs does not note that FUN_1eb5_039e @ 1eb5:03FB hardcodes 0x1DDE");
  must(/tests no era/.test(peace), "peace.mjs does not say the 1eb5 path tests no era");
  must(/UNVERIFIED/.test(peace) && /PORT DECISION/.test(peace),
    "the 1eb5 note is not labelled UNVERIFIED / PORT DECISION");
  must(/mandatoryUnitsForEra/.test(peace), "peace.mjs stopped seeding per era");

  // (d) the 9999 seat line reads the match, not the archive fallback
  must(/const seats = rows\.length \? eraSeats\(era, match\.sites\) : matchSeats\(match\);/.test(opening),
    "opening_dispositions does not take a rolled/generated era's seats from the match");
  must(!/const seats = eraSeats\(era, match\.sites\);/.test(opening),
    "opening_dispositions still asks eraSeats() for every era, which prints the archive pair for 9999");
  must(/the match holds no \$\{side\} seat/.test(opening),
    "opening_dispositions does not fail when a side has no seat on the match");

  console.log("    pb504 notes: 0x5db = 1499 = 38.7^2 tiles (capital rule now on distanceSquared, PB-511); score check <0x10 skipped; 0x15 restart unreachable; 1eb5:03FB 0x1DDE noted; 9999 seats read from match.capitalSet");
}
