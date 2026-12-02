// PB-472: the sight sweep's own sentence - "We discovered " a capital, a base, a city, an oilfield.
// Owner: sight node.
//
// THE BRANCH. FUN_1c0d_08e4 @ 1c0d:08e4 (decompiled.c 9380-9419) is a SIGHT SWEEP, not a capture
// and not a purchase. It calls FUN_188b_06f6 on the officer's own cell (:9389), sets the known bit
// on whatever it finds (:9392), and then - only when the viewer is the current interactive admiral
// (`0xe948 == 0`, `param_5 == 0xc350`) and the found thing belongs to a side (`bVar1 & 0xc0 != 0`) -
// posts the sentence at :9407:
//
//     uVar2 = bVar1 & 7;  iVar3 = uVar2 < 3 ? 0 : uVar2 - 2;
//     FUN_259b_055e(0xf3, iVar3 + 0xf4, 0, 10, 5, 1);
//
// So token 0xf3 "We discovered " takes one argument token chosen by the site's low three bits:
// 0/1/2 -> 0xf4 "a capital", 3 -> 0xf5 "a base", 4 -> 0xf6 "a city", 5 -> 0xf7 "an oilfield"
// (the catalogue at DS:0x5052; data/exe_strings.txt:627 carries the prefix and :655-660 the four
// arguments). The port's site subtypes are the same numbering - sitetype.mjs: 1/2 capital, 3 base,
// 4 city, 5 oil field - so the argument is read off `siteTypeOf`, not off the asset list's `kind`
// (the two disagree on 14 of the 84 sites at 1986, era.mjs's header lists them: id 0 is kind "city"
// and subtype 3, a base).
//
// THE ERA GATE. MEASURED (PB-471, DOSBox 2026-12-02): both callers sit inside `if (3 < *(uint*)0x19e)`
// - decompiled.c:9146/:9153 in FUN_1c0d_02ce (the per-piece site handler) and decompiled.c:4823/:4824
// in the aircraft loop. DS:0x19e is the era index; ERA_SETUP.md measured 1918=0, 1942=1, 1986=2,
// 2023=3, ????=4, and the live 1986 watch read 0x19e = 2 with no line fired. So the sentence exists
// only in era index 4, the concealed start. This build's id for that era is "9999" (match.ERAS, the
// lobby's fifth option, pages.ERA_LABELS "Concealed (fog of war)"), so the gate is exactly that
// string: the other four years are silent because the original never reaches the call there.
//
// THE MARK IS THE SITE BYTE. MEASURED (PB-471): FUN_188b_06f6 (:6780) refuses a site that already
// carries the viewer's bit - `param_4 != 1 || (b & (param_5 * 8 + 8)) == 0` - so blue rejects 0x08
// and red rejects 0x10; the sweep then ORs exactly `0x40 >> 3` (blue) or `0x80 >> 3` (red) into the
// site's byte 0x1102 (:9392). That bit is "known to this seat", and it IS the once-only memory: a
// site is announced on the sweep that first sets it and silent afterwards. Ruling (b) of room 11967
// (a port decision) is replaced by 12013 on this measurement. The port stores the same two bits on
// the site record (`site.known`, 0x08 blue / 0x10 red) and keeps that record on the match; rooms.mjs
// writes the non-zero masks as `siteKnown`, so a save/load cannot re-announce (the PB-196 shape:
// room.match is replaced each tick, so a module-level Set would be wrong).
//
// THE ORIGINAL ALSO PRE-SETS 0x18. The era loader ORs 0x18 into every live site for eras < 3
// (20b1:0c13), a second reason 1918/1942/1986 are quiet. The port does not copy that write: the era
// gate already keeps those years silent and no port reader consumes the bit there, so it would be
// decoration. The one reader of `site.known` is this sweep.
//
// THE TWO CALLERS are both sight sweeps: :9153 inside the unit sweep (a submarine passes the
// shallower class check, `param_4 = (type == 7)`) and :4819-4826 inside the aircraft sweep, for each
// of the viewer's aircraft with NO mission set (`0x13a0 & 0xf == 0`, over all 30 slots). So an
// aircraft discovers a site only while it is ready to fly reconnaissance - the same rule view.mjs
// already applies to a piece (PB-295, manual p.24: "inactive aircraft do not perform reconnaissance
// flights").
//
// WHO IS TOLD. The discovering seat only: the interactive-admiral test is what "the seat whose log
// this is" means once the port renders a log per seat. A neutral site gets its known bit (the sweep
// found it) but never fires - the owner bits are what the announce tests at :9407 - and an enemy's
// site fires only in the log of the side that is not its owner.
//
// WHAT REMAINS A READING. In the original the sweep finds ONE nearest site per call; this port marks
// every site the seat has a piece within sight of, which is the shape 11967 accepted and 12013 keeps.
// And the concealed board's subtypes are the port's own: the baked era table has no ???? row
// (era.mjs), so siteTypeOf falls back to the asset list's kind there, the way every 9999 rule reads.
// PORT DECISION, UNVERIFIED (PM 12033): the exe's 84-row subtype table has no ???? row to copy from,
// so this mapping is a decision, not a measurement - the one label in this file that is not MEASURED.

import { CELL_W } from "./board.mjs";
import { sightCells } from "./rules.mjs";
import { isAircraft, inactiveRounds } from "./air.mjs";
import { siteTypeOf } from "./sitetype.mjs";

// DS:0x19e = 4. "9999" is this build's id for the concealed era.
export const CONCEALED_ERA = "9999";

// Site byte 0x1102, the two "known to this seat" bits: blue 0x08, red 0x10 (:6780 filters them,
// :9392 writes them).
const KNOWN_BIT = { blue: 0x08, red: 0x10 };

// The argument token by site subtype: 0xf3's five arguments in the catalogue's own order. Index 0
// (the exe's "absent" subtype) is null ON PURPOSE: the original's site table has 84 rows and every
// one carries a subtype 1..5, so its 0 branch is unreachable there - while the PORT does hand this
// walk records with no subtype at all (a dock, a well, both `siteTypeOf` 0). Mapping 0 to "a
// capital" the way the branch reads would make a red dock a discovered capital.
const ARGUMENT = [null, "a capital", "a capital", "a base", "a city", "an oilfield"];

export const DISCOVER_PREFIX = "We discovered ";

// Chebyshev distance with the board's X wrap, the sight rule view.mjs uses (Y does not wrap).
function withinSight(from, site) {
  const rawX = Math.abs(Number(from.x) - Number(site.x));
  const dx = Math.min(rawX, CELL_W - rawX);
  const dy = Math.abs(Number(from.y) - Number(site.y));
  return Math.max(dx, dy) <= sightCells();
}

function siteKey(site) {
  if (site.id !== undefined && site.id !== null && site.id !== "") return String(site.id);
  return "cell:" + Number(site.x) + "," + Number(site.y);
}

// The once-only mark the original keeps: a per-seat bit on the site record (0x1102 bits 0x08/0x10).
// rooms.packMatch serialises the non-zero mask as `siteKnown`, so the mark rides the match across a
// save/load.
function knownMask(site) {
  const mask = Number(site && site.known);
  return Number.isFinite(mask) && mask > 0 ? Math.floor(mask) : 0;
}

// PB-484b (PM 12214 §3): the per-seat READ of that mark. The exe has no second answer - every
// consumer of the site byte is `site[0x1102] & (0xdb02 * 8 + 8)`, at nine read sites
// (decompiled.c:8409, :13844, :14950, :14959, :15875, :15885, :16302, :16312, :31825) - so the
// view's map/site-list gate asks the same predicate the sweep writes with. One function, because a
// site the seat "knows" must not mean one thing to the log and another to the map.
export function siteKnownTo(site, side) {
  const bit = KNOWN_BIT[side];
  return Boolean(bit) && (knownMask(site) & bit) !== 0;
}

// The line for every enemy site this seat's own sweep has just looked at, once per site per seat.
// `push(text, tag, key, cell, bar)` is log.mjs's own writer, so the sentence keeps that row's shape:
// the literal, Message Bar + Log, untagged, and NO cell - the exe passes no place, only the subtype.
export function discoverSites(match, side, push) {
  if (!match || (side !== "blue" && side !== "red") || typeof push !== "function") return [];
  // The era gate: `3 < *(uint*)0x19e`, i.e. the concealed era only.
  if (String(match.era) !== CONCEALED_ERA) return [];
  const enemy = side === "blue" ? "red" : "blue";
  const sites = Array.isArray(match.sites) ? match.sites : [];
  if (sites.length === 0) return [];
  const bit = KNOWN_BIT[side];
  const own = (match.pieces || []).filter((piece) => piece && piece.side === side);
  const fired = [];
  for (const site of sites) {
    if (!site) continue;
    // Already known to this seat: FUN_188b_06f6 refuses the site, so no announce and no re-mark.
    const known = knownMask(site);
    if ((known & bit) !== 0) continue;
    const seen = own.some((piece) => {
      if (!withinSight(piece, site)) return false;
      // (c) an aircraft is a sweep only while it is ready: a plane away on a mission performs no
      // reconnaissance (manual p.24 / view.mjs PB-295).
      if (isAircraft(piece) && inactiveRounds(piece, match.round) > 0) return false;
      return true;
    });
    if (!seen) continue;
    // :9392 - the sweep found it, so this seat knows it. The bit is set whether or not the announce
    // branch runs; that is the original's order (reveal first, sentence second).
    site.known = known | bit;
    // The owner bits are what the announce tests: a neutral site is now known, but silent.
    if (site.owner !== enemy) continue;
    const argument = ARGUMENT[siteTypeOf(site)];
    if (!argument) continue;
    const key = siteKey(site);
    push(DISCOVER_PREFIX + argument, null, "discover:" + side + ":" + key, null, true);
    fired.push(key);
  }
  return fired;
}
