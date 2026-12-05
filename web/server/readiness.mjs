// Readiness: production pools the timers of the build site and the friendly sites around it.
//
// DECODED from FUN_2dfc_1874 @ 2dfc:1874 (PB-154, re-read line by line for PB-589). The manual's
// description (p.27/p.28) is the shape; the archive is the arithmetic:
//   caps  = 1 + the side's owned capitals (subtype 1/2) anywhere among records 0-63
//   list  = the build site + every site of the side among records 0-63 with d^2 < 401
//           (Euclidean, X wrapped at 320). The build site is listed twice, as in the code.
//   total = sum of the listed sites' current remaining timers + floor(floor(price_b * 80 / 3) / caps)
//   each listed site's new remaining timer = floor(total / count),
//           +1 when total % count > count / 2
// Timers drop by 1 per round, so a site is ready when its readyRound reaches the round.
//
// PB-589 deviations found against the exe (decompiled.c 25941-25988):
//   1. the SUM walks the scan's records only (25969), so the build site's own remaining timer is
//      added ONCE even though its id is pre-seeded into the list and counts twice in the divisor.
//      Summing `listed` (the old code) added it twice.
//   2. the concealed era writes 0 to a capital's timer (25985), it does not leave the old timer.
// The 8-bit store at 25987 truncates a pooled timer above 255; see notes/pb589-readiness.md.
//
// The old per-billion / city-weight stand-ins and their exported helper are gone: the numbers
// they invented are replaced by the decoded constants in config/game.json `readiness`, each
// tagged DECODED with the address.
//
// State is per site: `site.readyRound` is the first round the site may produce again. A site
// with no readyRound, or one whose round has passed, is ready. The boolean `unready` from the
// pre-T-011 build is migrated on load (rooms.unpackMatch), never written by this module.

import { millionsPerBillion, priceOf, readinessRules } from "./rules.mjs";
import { peaceActive } from "./peace.mjs";

// PB-153: a type-5 `facility` is an oil field, so it is not a producer and is never listed as a
// readiness neighbour. Cities, capitals and bases produce.
const PRODUCE_KINDS = new Set(["city", "capital", "base"]);
// The 64 city-kind records of the era file. Records 64-83 are the type-5 oil fields (PB-153) and
// carry no timer in the original, so the list stops at record 63. Docks and the world.json wells
// have synthetic ids and are excluded by the same test, not by a second kind check.
const RECORD_LIMIT = 64;
const CAPITAL_TYPES = new Set([1, 2]);
// The concealed era, whose per-side build counter exempts capitals for the first five builds.
const CONCEALED_ERAS = new Set(["9999", "????"]);

const BOARD_W = 320;

function roundOf(match) {
  const round = Number(match && match.round);
  return Number.isFinite(round) && round > 0 ? Math.floor(round) : 0;
}

// What a site's own field says. `readyRound` is the first round the site may produce again;
// 0 (or a missing/NaN field) means ready.
export function readyRoundOf(site) {
  if (!site) return 0;
  const round = Number(site.readyRound);
  if (Number.isFinite(round) && round > 0) return Math.floor(round);
  return 0;
}

export function isSiteReady(site, round) {
  const at = readyRoundOf(site);
  return !(at > 0 && at > roundOf({ round }));
}

// PB-155: how many rounds a site is unready after it changes hands. The original writes
// 0x10ae[site] = 15 in the capture handler (FUN_1c0d_02ce @ 1c0d:02ce, decompiled.c 9169) -
// a flat timer, not the pooled production formula - so it lives beside the readiness constants
// and is read the same way.
export function captureUnreadyRounds() {
  return readinessRules().captureRounds;
}

// A record site: one of the era file's 0-63 producing rows (city, capital, base). The kind test
// keeps a sketched well or a dock that happens to carry a small numeric id out of the list;
// `Number.isInteger` excludes the synthetic `dock:<x>:<y>` ids.
function isRecordSite(site) {
  const id = Number(site && site.id);
  return Number.isInteger(id) && id >= 0 && id < RECORD_LIMIT && PRODUCE_KINDS.has(String(site.kind));
}

function distanceSq(a, b) {
  const dx = Math.abs(Number(a.x) - Number(b.x));
  const wrap = Math.min(dx, BOARD_W - dx);
  const dy = Math.abs(Number(a.y) - Number(b.y));
  return wrap * wrap + dy * dy;
}

function seatOf(match, side) {
  const seat = match && match.sides ? match.sides[side] : null;
  return seat && typeof seat === "object" ? seat : null;
}

// caps = 1 + the side's owned capitals (type 1/2) among records 0-63. The +1 is the original's
// divisor base, so a side with no capital still divides by one.
//
// THE MANUAL IS CONTRADICTED HERE, and the binary wins (the same precedence ECONOMY_RE.md 1.3 set
// for p.27's ships): p.27 says the unready time grows with the number of friendly cities,
// "especially capitals". The archive puts each owned capital in the DIVISOR of the price term, so an
// extra capital makes the pot SMALLER. Measured on 1986 blue city 1 with one infantry: 22 rounds
// alone, 16 with one more ready city, 13 with one more capital (frodo 9833, PM 9835 §2).
export function capitalDivisor(match, side) {
  const { capitalBase } = readinessRules();
  let capitals = 0;
  for (const site of Array.isArray(match && match.sites) ? match.sites : []) {
    if (!site || site.owner !== side || !isRecordSite(site)) continue;
    if (!CAPITAL_TYPES.has(Number(site.type))) continue;
    capitals += 1;
  }
  return Math.max(1, capitalBase + capitals);
}

// The unique sites a production pools: the build site plus every site of the side among records
// 0-63 inside d^2 < radiusSq. The build site appears once here; poolReadiness appends it a second
// time because the original pre-seeds it into the list and then appends it again in the scan, so
// it counts twice in the divisor (25962/25976) - but its timer is summed only by the scan.
export function readinessNeighbours(match, side, site) {
  const { radiusSq } = readinessRules();
  const out = [];
  for (const other of Array.isArray(match && match.sites) ? match.sites : []) {
    if (!other || other.owner !== side) continue;
    if (!isRecordSite(other)) continue;
    if (other !== site && distanceSq(other, site) >= radiusSq) continue;
    out.push(other);
  }
  if (site && site.owner === side && !out.includes(site)) out.push(site);
  return out;
}

// The concealed era's first five builds write 0 to a capital's timer (25983-25985), so the
// original does not merely spare the capital: it CLEARS whatever timer it carried. PB-589 fixed
// the old skip-the-write reading. The original's counter 0x1580 increments before the test, so
// `bought < 5` here matches `counter < 6` there.
function capitalsExempt(match, side) {
  if (!CONCEALED_ERAS.has(String(match && match.era))) return false;
  const seat = seatOf(match, side);
  return seat !== null && Number(seat.bought || 0) < 5;
}

// Mark the producing site and its neighbours unready from the decoded formula. Returns the round
// they come back on, the pooled timer and the ids that were written, so the caller can report
// exactly what a purchase did. A hull is built at a dock; the site that produces it is the nearest
// friendly city, base or capital, so the dock itself is never the site that goes unready.
// One pot, divided by the number of listed sites: that is FUN_2dfc_1874, and it is why a READY
// neighbour DILUTES the time (p.27's third clause says the opposite - the archive wins, see
// capitalDivisor's note and docs/re/PLACEMENT.md "Readiness").
export function poolReadiness(match, side, site, kind) {
  const round = roundOf(match);
  // PB-245, manual printed p.31: "Producing units does not cause cities to become unready during
  // peacetime." The skip sits on the WRITE, above the pooled formula: nothing is written, so no
  // site's timer moves and the purchase reports rounds: 0.
  if (peaceActive(match)) return { round, rounds: 0, sites: [], peace: true };
  const home = PRODUCE_KINDS.has(String(site && site.kind)) ? site : nearestProducer(match, side, site);
  if (!home) return { round: 0, rounds: 0, sites: [] };

  const { priceScaleNumerator, priceScaleDenominator } = readinessRules();
  const caps = capitalDivisor(match, side);
  const unique = readinessNeighbours(match, side, home);
  // The build site is counted twice: append it once more. `count` is the list length, so the
  // divisor and the modulo both see the duplicate, exactly as the original's loop does.
  const listed = unique.includes(home) ? unique.concat([home]) : [home].concat(unique);

  const price = priceOf(kind);
  const perBillion = Number(millionsPerBillion());
  const billions = Number.isFinite(price) && perBillion > 0 ? price / perBillion : 0;
  const scaled = Math.floor((billions * priceScaleNumerator) / priceScaleDenominator);
  const base = Math.floor(scaled / caps);

  let total = base;
  // The original's sum (25969) walks the records the scan appended, so the build site's timer is
  // added once even though the pre-seeded id makes it count twice in the divisor. Summing the
  // duplicated list here added the build site's remaining timer twice (PB-589).
  for (const entry of unique) total += Math.max(0, readyRoundOf(entry) - round);

  const count = listed.length;
  let timer = Math.floor(total / count);
  if (total % count > count / 2) timer += 1;

  const readyAt = round + timer;
  const exempt = capitalsExempt(match, side);
  const written = [];
  for (const entry of new Set(listed)) {
    // The original writes 0 for a capital in the concealed era's first five builds (25985), so a
    // capital that already carried a timer is cleared to ready, not left running.
    entry.readyRound = exempt && CAPITAL_TYPES.has(Number(entry.type)) ? 0 : readyAt;
    written.push(entry);
  }
  return { round: readyAt, rounds: timer, sites: written.map((other) => other.id) };
}

function nearestProducer(match, side, site) {
  if (!site) return null;
  const dxOf = (other) => {
    const dx = Math.abs(Number(other.x) - Number(site.x));
    return Math.min(dx, BOARD_W - dx);
  };
  let best = null;
  let bestGap = Infinity;
  for (const other of Array.isArray(match && match.sites) ? match.sites : []) {
    if (!other || other.owner !== side) continue;
    if (!PRODUCE_KINDS.has(String(other.kind))) continue;
    const gap = Math.max(dxOf(other), Math.abs(Number(other.y) - Number(site.y)));
    if (gap < bestGap) {
      bestGap = gap;
      best = other;
    }
  }
  return best;
}

// PB-165: the box the original draws around a friendly city while you are placing a purchase is
// chosen from that site's own readiness timer (0x10ae) with THREE branches, not two:
//   FUN_2c85_1022 @ 2c85:1022 (decompiled.c:24259-24267) and the second painter
//   FUN_2c85_1254 @ 2c85:1254 (decompiled.c:24359-24367) both read:
//     timer == 0        -> colour 10  (#55ff55, green)  - available now
//     timer <  0x15 (21)-> colour 14  (#ffff55, yellow) - available soon
//     timer >= 0x15     -> colour 12  (#ff5555, red)    - not for a long time
// The palette is the default VGA 16, which is what the running game draws with (measured on the
// 1942 war room: every ink is a default-VGA triple, e.g. ocean #55ffff, plains #00aa00).
// 0x10ae decays by one per round, so its value at any moment is readyRound - round here.
export const READY_SOON_LIMIT = 0x15;

// 1 = ready (green), 2 = soon (yellow), 3 = not for a long time (red). These are the placement
// mask's own byte values, so the page paints exactly what the server decided.
export function placementBoxState(site, round) {
  const timer = Math.max(0, readyRoundOf(site) - roundOf({ round }));
  if (timer === 0) return 1;
  return timer < READY_SOON_LIMIT ? 2 : 3;
}

// The sentence a refusal carries. AC4 asks for "ready at round N" verbatim; PB-044 (T-021 AC8)
// asks for the site's name in front of it, so "Kharkov isn't ready: it will be ready at round 18"
// rather than a guess about which city the player clicked.
export function unreadyRefusal(site, label = "") {
  const readyAt = readyRoundOf(site);
  const name = String(label || (site && site.name) || "").trim();
  const who = name ? name + " isn't ready" : "That city isn't ready";
  return who + ": it will be ready at round " + readyAt + ".";
}
