// PB-245: peacetime is a STATE the war can leave again, not the end of the match.
//
// Manual printed p.31: "At the start of the 1986 and 2023 scenarios, and at any time during those
// scenarios that both players agree, peacetime conditions prevail. At the start of the game, this
// is called the cold war. During a war, it is called a cease-fire." One condition, two entry
// points - which is exactly the original's `DS:0xc34e` = 1 (peacetime) / 2 (wartime), a
// two-valued flag (docs/re/START_MONEY.md, FUN_2bad_034e @ 2bad:034e). So peace is modelled as
// one boolean on the match, never as an outcome: `over` and `winner` do not move when a cease fire
// is accepted.
//
// p.31 Duration: "Peace lasts for a pre-set amount of time, depending upon the scenario. A counter
// in Monitor One tells you how much time remains in mandatory peace; after that, either player can
// start the war by pressing Begin Hostilities/Cease Fire." p.32 War Status repeats the gate:
// "allows you to begin hostilities, but only after the mandatory time has elapsed."
//
// PB-507 REPLACES THE ROUND-COUNT WINDOW WITH THE MEASURED REAL-TIME ONE. The original does not
// count rounds of peace; it counts DS:0x157E, a wall clock (PB-495 report, room 12346): seeded
// 0x1DDE (7646 units) in 1986 and 0x4AAB (19115) in 2023, 0xFFFF (no window) in 1942, decrementing
// at 59.17 units/s of wall time at EVERY speed including speed 0, stopping at 0. The display runs
// at 0.926x wall time, which is one division: the printed readout is units / 63.717, so 1986 opens
// at exactly 2:00.0 and 2023 at 5:00.0 (19115 / 63.717 = 300.0). Those numbers live in config
// `peace.mandatoryUnits` / `unitsPerSecond` / `displayUnitsPerSecond`; no 47.x-per-second figure
// survives in this module (PB-507 AC, PM 12352/12360).
//
// PB-504 NOTE, UNVERIFIED, and deliberately not copied: the exe has a SECOND seed path beside the
// era-branching one. FUN_1eb5_039e @ 1eb5:03FB hardcodes 0x1DDE (decompiled.c:11320) in the
// one-player start and tests no era, so a 2023 one-player game may leave that path holding 1986's
// 7646 instead of 0x4AAB. The port seeds from the scenario on every path (mandatoryUnitsForEra),
// which is a PORT DECISION; it stays UNVERIFIED until a 2023 DOSBox run reads DS:0x157E on the
// one-player start (PB-495 report, room 12346).
//
// p.31 also sets what peace does to the rest of the round, and each of those hooks asks this
// module first: production does not make a city unready, a side neither uses nor generates oil,
// cash keeps accruing, enemy troops are invisible except to an Intel Scan, and transfers are
// instant.

import { eraOf } from "./match.mjs";
import { peaceRules } from "./rules.mjs";

export const PEACE_ACCEPTED_NOTE = "Cease fire accepted. The war is at peace.";
export const NOT_AT_PEACE = "The war is not at peace.";
export const PEACE_NOT_ELAPSED = "The mandatory peace has not elapsed";

// PB-245b: the scenarios that OPEN in the cold war. Manual printed p.31 names exactly two - "At the
// start of the 1986 and 2023 scenarios ... peacetime conditions prevail. At the start of the game,
// this is called the cold war" - so 1918 and 1942 are not in this list and still open at war. The
// list is a rule, not a tunable: a page that printed no other year cannot be widened by editing a
// number, and AC5 is exactly the absence of the two older years from it.
export const COLD_WAR_ERAS = Object.freeze(["1986", "2023"]);

export function opensAtPeace(year) {
  return COLD_WAR_ERAS.includes(String(year ?? ""));
}

// The sentence the other seat reads when the peace is broken. The original's own wording is
// archived as "Our warmonger enemy has broken the peace!" (exe_strings.txt:458); this build puts
// the acting seat's name where the original put "our warmonger enemy".
export function peaceBrokenNote(side) {
  const who = side === "blue" ? "Blue" : side === "red" ? "Red" : "The other side";
  return who + " has broken the peace: the war is on again.";
}

const SIDES = Object.freeze(["blue", "red"]);

// The longest gap between two beats that still counts as elapsed play. A room is stamped every
// 50 ms; anything past this is a reload, a slot resume or a stalled process, and its gap is not
// peace time anybody watched pass.
export const PEACE_BEAT_MAX_MS = 2000;

function roundOf(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// A finite, non-negative count of clock units. Anything else reads as an elapsed window, never as a
// negative one: a match that has been through a save or an older slot cannot owe peace time.
function unitsOf(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// How much mandatory peace THIS scenario opens with, in DS:0x157E units. Keyed by scenario because
// the exe's seed is per scenario; a scenario with no key (1942) opens at war and has no window at
// all, which is the exe's 0xFFFF.
export function mandatoryUnitsForEra(year) {
  const { mandatoryUnits } = peaceRules();
  const scenario = String(eraOf(year));
  if (Object.hasOwn(mandatoryUnits, scenario)) return mandatoryUnits[scenario];
  if (Object.hasOwn(mandatoryUnits, "default")) return mandatoryUnits["default"];
  return 0;
}

export function mandatoryUnitsFor(match) {
  return mandatoryUnitsForEra(match && match.era);
}

// The printed counter, in the exe's own unit of display: M:SS.d. The tenths are ROUNDED, not
// truncated, because 63.717 is itself a rounded divisor: 7646 / 63.717 = 119.9994, and the original
// prints exactly 2:00.0 for 0x1DDE - a truncating label would open every 1986 game at 1:59.9 and
// argue with the measurement it is built on. 19115 / 63.717 = 299.998 -> 5:00.0, the same way.
export function peaceLabel(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const tenths = Math.round(total * 10);
  const whole = Math.floor(tenths / 10);
  const minutes = Math.floor(whole / 60);
  const secs = whole % 60;
  return minutes + ":" + String(secs).padStart(2, "0") + "." + (tenths % 10);
}

// PB-245b: the state a scenario OPENS with (p.31 "At the start of the game, this is called the cold
// war"). Same shape as an accepted cease fire, with no seat named: nobody broke anything, and `by`
// stays null so the page cannot print "proposed by" for a peace the scenario itself started. The
// window is the config's per-scenario seed; `since` is round 0 because that is where the clock is
// when the match is dealt, and `tickedAt` is 0 until the server's first beat stamps it - a room
// created and then paused has not spent any of the window.
export function openingPeace(year) {
  if (!opensAtPeace(year)) return null;
  return {
    active: true,
    since: 0,
    units: mandatoryUnitsForEra(year),
    tickedAt: 0,
    by: null,
    brokenBy: null,
    coldWar: true,
  };
}

export function peaceActive(match) {
  return Boolean(match && match.peace && match.peace.active === true);
}

// One beat of the window. `running` is the room's clock (a held room's peace clock is paused with
// it); `nowMs` is the caller's stamp. Pure arithmetic on the match: units spent = elapsed seconds x
// unitsPerSecond, clamped at zero, and once zero it never rises again for this match - the window
// is armed once, at the deal, and a later cease fire does not re-arm it.
//
// This is what makes speed 0 honest: the caller runs this beat for a speed-0 room too, because
// PB-495 measured the exe's clock decrementing at 59.17 units/s with the game paused (room 12346
// section 3, the "speed-0 leak"). Returns the units spent this beat.
export function stepPeace(match, nowMs, running) {
  const peace = match && match.peace;
  if (!peace || peace.active !== true) return 0;
  const now = Number(nowMs);
  if (!Number.isFinite(now) || now <= 0) return 0;
  const units = unitsOf(peace.units);
  if (units <= 0) {
    peace.units = 0;
    peace.tickedAt = now;
    return 0;
  }
  const last = Number(peace.tickedAt);
  // First beat after the deal, a reload or a resume: stamp the clock, spend nothing. A window must
  // not lose time to the process that loaded it.
  if (!Number.isFinite(last) || last <= 0 || now < last) {
    peace.tickedAt = now;
    return 0;
  }
  if (running !== true) {
    // Held clock: the window is paused, and the pause must not be spent on the resume.
    peace.tickedAt = now;
    return 0;
  }
  // No backlog, the same rule the round clock follows: a gap larger than a beat is a reload, a
  // resume from a slot or a stalled process, not elapsed play. Stamp and spend nothing.
  if (now - last > PEACE_BEAT_MAX_MS) {
    peace.tickedAt = now;
    return 0;
  }
  const rate = peaceRules().unitsPerSecond;
  const next = Math.max(0, units - ((now - last) / 1000) * rate);
  peace.tickedAt = now;
  peace.units = next;
  return units - next;
}

// The state as one seat reads it. `canResume` is the counter's own answer, not the page's guess:
// begin hostilities is legal only once the window has reached zero (p.31 Duration, p.32 War Status).
// `seconds` and `label` use the DISPLAY rate the exe prints, so the page never divides by a number
// it does not have.
export function peaceOf(match) {
  if (!match || !match.peace || typeof match.peace !== "object") return null;
  const since = roundOf(match.peace.since);
  const units = unitsOf(match.peace.units);
  const rate = peaceRules().displayUnitsPerSecond;
  const seconds = rate > 0 ? units / rate : 0;
  return {
    active: match.peace.active === true,
    since,
    units,
    seconds,
    label: peaceLabel(seconds),
    canResume: match.peace.active === true && units <= 0,
    // The label Monitor One's counter prints. An agreed cease fire is a cease fire; a scenario that
    // OPENS at peace (PB-245b, p.31 "At the start of the game, this is called the cold war") sets
    // its own flag, and until then this reads false and the counter says "cease-fire".
    coldWar: match.peace.coldWar === true,
    by: SIDES.includes(match.peace.by) ? match.peace.by : null,
    brokenBy: SIDES.includes(match.peace.brokenBy) ? match.peace.brokenBy : null,
  };
}

// An accepted cease fire, or a scenario that opens in the cold war (PB-245b), lands here. The match
// clock keeps running: nothing in this module touches `clock`, `over` or `winner`.
//
// PB-507: a cease fire agreed DURING a war gets no mandatory window. p.31 puts the pre-set length on
// the cold war ("at the start of the game") and the exe arms its seed once, when the scenario is
// dealt; `units: 0` is that reading, and "never re-arm" is the card's own rule (PB-507 AC c).
export function enterPeace(match, by, round) {
  const at = roundOf(round);
  match.peace = {
    active: true,
    since: at,
    units: 0,
    tickedAt: 0,
    by: SIDES.includes(by) ? by : null,
    brokenBy: null,
  };
  return match.peace;
}

// Begin hostilities again. Refused while the window still holds units, and refused with the
// counter's own sentence: a player told "not yet" without the number cannot tell a bug from a wait.
export function resumeWar(match, side, round) {
  if (!match) return { error: "There is no match." };
  if (!SIDES.includes(side)) return { error: "Unknown side: " + side + "." };
  if (match.over) return { error: "The match is over." };
  if (!peaceActive(match)) return { error: NOT_AT_PEACE };
  const at = roundOf(round);
  const left = unitsOf(match.peace.units);
  if (left > 0) {
    const rate = peaceRules().displayUnitsPerSecond;
    const label = peaceLabel(rate > 0 ? left / rate : 0);
    return {
      error: PEACE_NOT_ELAPSED + ": " + label + " left.",
      remainingUnits: left,
      remaining: label,
    };
  }
  match.peace.active = false;
  match.peace.brokenBy = side;
  match.peace.brokenRound = at;
  return {
    ok: true,
    peace: peaceOf(match),
    events: [{ type: "peace_broken", side, round: at, note: peaceBrokenNote(side) }],
  };
}
