// PB-499: the exe's unit-table caps, counted over BOTH seats.
//
// The buy confirm FUN_2dfc_0a16 @ 2dfc:0a16 (decompiled.c 25069-25117) tests money first
// (:25079, catalogue 0x003 "Not enough money.") and then asks the free-slot finder
// FUN_1ac5_0008(type) for a record (:25084-25088). A full table returns 0xff and the confirm
// posts catalogue 0x005 "Too many units" (:25086; the string sits at DS:0x410C and carries no
// full stop). The finder (FUN_1ac5_0008 @ 1ac5:0008, :8105-8130) scans three fixed tables:
//
//   type < 5     100 records at 0x906   (land and sea: infantry, tank, cruiser, carrier, sub)
//   type == 5     30 records at 0x1364  (air: aircraft)
//   type 6 and 7  10 records at 0xf54   (the satellite records)
//
// A record's only side information is the owner bits inside its byte, so the scan counts both
// seats: the caps are shared, never per-seat. 1942 opens with 60 land+sea records on the board,
// so that table has 40 purchases left for BOTH sides - that share is the exe's, not a bug.
// The cap almost never binds in a human game; it is here for fidelity, not balance.
//
// Two record homes in this port read one cap: units live in `match.pieces`, satellites in
// `match.satellites` (satellite.mjs owns that list). Nothing in this module spends or mutates -
// the caller refuses above the charge, so a refusal charges nothing.
import { rules } from "./rules.mjs";

export const TOO_MANY_UNITS = "Too many units";

const LAND_SEA_KINDS = new Set(["infantry", "tank", "cruiser", "carrier", "submarine"]);
const AIR_KINDS = new Set(["aircraft"]);
const SPECIAL_KINDS = new Set(["reconSat", "killerSat"]);

// The fallbacks are the exe's literals, so a config that lost the block still refuses at the
// original's counts instead of uncapping the tables. A malformed value falls back the same way.
function capOf(block, key, fallback) {
  const value = block && Object.hasOwn(block, key) ? Number(block[key]) : NaN;
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

export function unitCaps() {
  const block = rules().unitCaps;
  return {
    landSea: capOf(block, "landSea", 100),
    air: capOf(block, "air", 30),
    special: capOf(block, "special", 10),
  };
}

export function capClassOf(kind) {
  const name = String(kind ?? "");
  if (LAND_SEA_KINDS.has(name)) return "landSea";
  if (AIR_KINDS.has(name)) return "air";
  if (SPECIAL_KINDS.has(name)) return "special";
  return null;
}

// A kind with no class (a nuke, a tool, an unknown name) is never capped: the exe's confirm only
// reaches the finder for type < 8, and those kinds are refused by their own rules above it.
export function unitsInClass(match, capClass) {
  if (!match) return 0;
  if (capClass === "special") {
    const sats = Array.isArray(match.satellites) ? match.satellites : [];
    return sats.filter((sat) => sat && SPECIAL_KINDS.has(String(sat.kind))).length;
  }
  const pieces = Array.isArray(match.pieces) ? match.pieces : [];
  return pieces.filter((piece) => piece && capClassOf(piece.kind) === capClass).length;
}

// The refusal sentence, or null when the table has room. Exported alone on purpose: the buy
// paths in economy.mjs and satellite.mjs must not carry two copies of the count.
export function unitCapRefusal(match, kind) {
  const capClass = capClassOf(kind);
  if (!capClass) return null;
  return unitsInClass(match, capClass) < unitCaps()[capClass] ? null : TOO_MANY_UNITS;
}
