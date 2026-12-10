// The nuke's AFTER-EFFECTS (PB-233): what a strike does after the ground stops burning.
// Owner: game, 2026-11-24.
//
// Manual p.30, quoted:
//   * "World opinion is heavily against the use of nuclear weapons. Therefore, whenever a nuke is
//     used, some number of cities in [the attacked country] switch to neutral if part of the
//     offending alliance, or shifting to the enemy if already neutral. The number of cities that
//     switch is partly random, and partly determined by civilian casualties (represented by
//     destruction of cities) and friendly casualties caused by the nuke. Also, the first side to
//     use nukes suffers an additional penalty in this regard."
//   * "After a certain number of nukes have been dropped, the overall deleterious effect on the
//     Earth's biosphere begins to be felt. All city production is reduced by 25 per cent or more
//     when this occurs."
//   * nuclear winter is PB-156's and is NOT rebuilt here (nukes.mjs + late.mjs).
//
// WHAT IS DECODED AND WHAT IS A STAND-IN
//   * The attitude arithmetic is FUN_1eb5_0eae, decompiled.c 12133-12166: a signed byte per nation
//     at 0x13e4 is moved by `(0x13be[nation] & 0xf) * sign`, halved when that magnitude is no bigger
//     than the referenced attitude, nudged by one when the halved value is 0 and the gate byte is
//     odd, then clamped to +-0x7f. That SHAPE is ported exactly.
//   * The magnitude's source is the per-nation nibble 0x13be[nation] & 0xf (1..15), MEASURED for
//     1986 (`nukes.attitudeWeightsByEra`, witness s2-2 round 0). A year with no measured row keeps
//     `nukes.attitudeShift`, the old STAND-IN, and is labelled so at the call site.
//   * 12135's reference (`local_8 & 0x3f`) IS resolved (PM 12927 §2): the index is the SITE SLOT
//     from the 5x5 lookup at 1eb5:0fd6, masked to six bits, and the magnitude is halved when the
//     WEIGHT is no bigger than |attitude[slot & 0x3f]| - not the country's own attitude (witness
//     item 5: a weight-2 country with its own attitude 2 and slot attitude 1 moved -2, not -1).
//   * Slots 38..63 fall past the 38-entry attitude table into the boom_x window at DS:0x140a
//     (0x1423 = 0x140a + 25), the packed cell words of the match's detonations, so those slots bias
//     the sweep with an explosion byte instead of a country (witness item 6: attitude[38] came back
//     as 0xaf, the low byte of the strike's own x). The port reads that variable; substituting 0
//     would encode a different rule.
//   * The sweep walks all 38 countries (1eb5:1269 `CMP [BP-0x14],0x26`) and skips the two
//     belligerents (1eb5:126f, i != [0x1472] and [0x1474]) - witnessed: countries 0 and 1 came back
//     byte-identical after a strike.
//   * The 5x5 walk keeps the LAST site whose cell is inside FUN_188b_0216(aim) < 8, a 21-CELL DISC
//     (the four (2,2) corners are d2 = 8 and are not visited), and the bias load sits INSIDE the
//     per-country loop, so a slot country that moved earlier in the pass biases every later country
//     with its new byte. Both are ported (PB-555 s2b riders 1 and 2).
//   * WORLD OPINION OPENS SEEDED (PB-562): the loader zeroes 0x13e4 and then adds each site record's
//     contribution (low nibble 4, 0x40 the sign, 0x30 the magnitude with 0 -> 1, decompiled.c
//     13706-13723), so `attitudeOf` before the first strike is not 0. pb233's "no country has an
//     opinion before any strike" is retired.
//   * STILL UNVERIFIED: the gate `d7e[i] < local_a` (a draw off the 100-byte walk-order permutation)
//     and the ladder local_a = 20 x popcount(local_1c), whose bits are unread. With no draw every
//     weight-bearing non-belligerent ENTERS the pass (21 of 36 for 1986: 23 non-zero weights of 38,
//     both belligerents among the 23); how many MOVE depends on the slot attitude, because a
//     weight-1 country halves to nothing against |bias| >= 1. The nudge gate is `d7e[i] & 1`, never
//     attitude parity: the witness moved weight-0 countries 15/23/32 by -1 on odd d7e while their
//     own attitudes were 0. A caller can supply `nukes.draw = {perm, ladder}` to replay the archive
//     exactly; the report labels that "supplied" instead of "unencoded".
//   * The report carries this on `encode` (draw/ladder, verified false, fixedMoved of eligible, the
//     nudge gate) and the event carries it too, so the count is never read as the archive's own.
//   * The city count is the manual's sentence and nothing else: the archive's owner flip at
//     12167-12185 walks 100 PIECE slots, not cities, so no count there maps onto "some number of
//     cities". `switchChance`, `switchPerCity`, `switchPerLoss` and `firstStrikePenalty` are
//     STAND-INS with the manual's sentence quoted in config.
//   * The production cut is NOT arithmetic in this build. There is no `*0.75` anywhere in
//     FUN_1eb5_0eae, and its only income arithmetic is the 5n payday gate (decompiled.c 4772,
//     DECODED, already shipped) - so the 5n gate IS the manual's "25 per cent or more" and the
//     manual's growth past it. Frodo's ruling of 2026-11-24 (room 8983 §4) strikes the flat cut
//     and its `productionCutPercent` / `productionCutFrom` keys rather than deferring them. What
//     AC (b) ships is LEGIBILITY: the gate's skip is logged with the cities whose payday it took,
//     in economy.mjs, with no new multiply anywhere.

import { rules } from "./rules.mjs";
import { CELL_W } from "./board.mjs";
import { draw, matchSeedOf, seedOf } from "./rng.mjs";
import { recordSiteProvenance, SITE_TAKEN_BY_FORCE } from "./provenance.mjs";
import { setOwner } from "./owners.mjs";
import { siteAtCell } from "./siteindex.mjs";
import { homeCountriesOf } from "./nukestrike.mjs";

// Fallbacks for a config that predates this block. They are the same values config/game.json
// publishes, and every one is a COUNT or a PER CENT, never currency.
const FALLBACK = Object.freeze({
  attitudeShift: 4,
  switchChance: 50,
  switchPerCity: 1,
  switchPerLoss: 1,
  firstStrikePenalty: 2,
});

function tunable(name, fallback, { min = 0 } = {}) {
  const cfg = rules().nukes || {};
  const value = Number(cfg[name]);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

// The per-strike magnitude the archive reads from a per-nation nibble (`0x13be[nation] & 0xf`,
// 1..15). This build has no such table, so config carries the number and marks it STAND-IN.
export function attitudeShift() {
  return Math.floor(tunable("attitudeShift", FALLBACK.attitudeShift, { min: 1 }));
}

// The manual's "partly random": one rnd(100) against this per cent. STAND-IN.
export function switchChance() {
  const value = tunable("switchChance", FALLBACK.switchChance);
  return value > 100 ? 100 : value;
}

// Cities that switch per civilian casualty (a city the strike levelled) and per friendly unit the
// firer lost. STAND-IN; the manual names both terms and neither a rate.
export function switchPerCity() {
  return Math.floor(tunable("switchPerCity", FALLBACK.switchPerCity));
}

export function switchPerLoss() {
  return Math.floor(tunable("switchPerLoss", FALLBACK.switchPerLoss));
}

// "the first side to use nukes suffers an additional penalty" - cities, on top of the count above.
export function firstStrikePenalty() {
  return Math.floor(tunable("firstStrikePenalty", FALLBACK.firstStrikePenalty));
}

// --- the attitude ledger -------------------------------------------------------------------

// One signed byte per country, on the match, so a reload keeps world opinion. Created lazily: a
// country no strike has touched has no entry at all, which is what makes "the country outside the
// effect is byte-identical" measurable rather than asserted.
export function attitudeLedger(match) {
  if (!match) return {};
  if (!match.attitude || typeof match.attitude !== "object" || Array.isArray(match.attitude)) {
    match.attitude = {};
  }
  return match.attitude;
}

// A read. Never creates an entry: the seat frame and the arms both read this.
export function attitudeOf(match, country) {
  if (!match || country === null || country === undefined) return 0;
  const ledger = match.attitude;
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) return 0;
  const value = Number(ledger[String(country)]);
  return Number.isFinite(value) ? value : 0;
}

const ATTITUDE_LIMIT = 0x7f;

// The archive's country pass is 38 long: 1eb5:1269 `CMP [BP-0x14],0x26`. The roster size is a
// property of the game data (countries.json carries 38), not of a match.
export const SWEEP_ROSTER = 38;
const SWEEP_MASK = 0x3f;      // 1eb5:11d2 `AND BX,0x3f`
const BOOM_WORDS = 0x14;      // 1eb5:14b8 `MOV CX,0x14` - 20 cell words at DS:0x140a

// The per-country nibble 0x13be[i] & 0xf for a year, as MEASURED. Null when the year has no row:
// the caller then falls back to `nukes.attitudeShift`, the old stand-in, and says so.
export function attitudeWeights(era) {
  const cfg = rules().nukes || {};
  const byEra = cfg.attitudeWeightsByEra;
  if (!byEra || typeof byEra !== "object" || Array.isArray(byEra)) return null;
  const row = byEra[String(era ?? "")];
  if (!Array.isArray(row) || row.length < SWEEP_ROSTER) return null;
  return row.slice(0, SWEEP_ROSTER).map((value) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(15, Math.floor(n))) : 0;
  });
}

// The strike recorder, 1eb5:0ee9-0efd: `[SI+0x140a] = CONCAT11(arg[1], arg[2])` with SI = boom_n,
// then `INC [0x148c]`. No pre-store bound exists (candidate original bug 3), so the list is
// append-only and a 21st detonation lands in the next array in the original. The port keeps the
// same append and the same silence: the overrun is a register entry, not a fix.
export function recordBoom(match, cell) {
  if (!match) return null;
  if (!match.nukes || typeof match.nukes !== "object") match.nukes = {};
  const state = match.nukes;
  if (!Array.isArray(state.boomX)) state.boomX = [];
  const x = Math.trunc(Number(cell && cell.x));
  const y = Math.trunc(Number(cell && cell.y));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  // CONCAT11(high, low) puts x in the LOW byte: the witness read 0x140a = 175, the aim's x.
  state.boomX.push(((y & 0xff) << 8) | (x & 0xff));
  return state.boomX.length - 1;
}

export function boomWords(match) {
  const state = match && match.nukes;
  return state && Array.isArray(state.boomX) ? state.boomX : [];
}

// The byte at DS:0x140a + offset, signed, for the alias read. `unverified` is set when the window
// reaches past what this match's recorder wrote: the original would read whatever memory is there,
// and the port does not invent a value (PM 12927 §2: log, never silently zero).
export function boomByte(match, offset) {
  const words = boomWords(match);
  const word = Math.floor(offset / 2);
  if (!Number.isInteger(offset) || offset < 0) return { value: null, word, gap: "boom-offset" };
  if (word >= BOOM_WORDS) return { value: null, word, gap: "boom-outside-window" };
  if (word >= words.length) return { value: null, word, gap: "boom-unwritten" };
  const packed = Number(words[word]) >>> 0;
  const raw = offset % 2 === 0 ? packed & 0xff : (packed >> 8) & 0xff;
  return { value: raw > 0x7f ? raw - 0x100 : raw, word, gap: null };
}

// The site slot the site walk leaves in [BP-0x6]: FUN_2724_00e3 is called per cell of the 5x5
// window (decompiled.c 12040-12075) and the LAST hit is still there when the loyalty pass reads it
// at 1eb5:11cf. Row-major, y outer, x inner, wrapped at the seam. Returns an index into
// `match.sites` (the port's site table, the analogue of the archive's 0x54 records).
export function sweepSlot(match, cell) {
  const sites = match && Array.isArray(match.sites) ? match.sites : [];
  if (!sites.length || !cell) return null;
  const x0 = Number(cell.x);
  const y0 = Number(cell.y);
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
  let slot = null;
  for (let dy = -2; dy <= 2; dy += 1) {
    const y = y0 + dy;
    if (y < 0 || y > 135) continue;
    for (let dx = -2; dx <= 2; dx += 1) {
      // PB-555 s2b rider 2: the window is a 21-CELL DISC, not the 5x5 square. The walk at
      // decompiled.c 12047-12053 gates each cell on FUN_188b_0216(aim) < 8, and that function
      // (6489-6519) is squared Euclidean with an X-wrap at 0xa0 (half the 320-wide row): the four
      // (2,2) corners are d2 = 8 and are NOT visited. Last-hit-wins made a corner site the cell a
      // square scan picks and the archive never sees, so the bias came from the wrong record.
      if (dx * dx + dy * dy >= 8) continue;
      const x = ((x0 + dx) % CELL_W + CELL_W) % CELL_W;
      const site = siteAtCell(sites, x, y);
      if (!site) continue;
      const index = sites.indexOf(site);
      if (index >= 0) slot = index;
    }
  }
  return slot;
}

// The bias the sweep reads at 1eb5:11cf-11d5: `attitude[[BP-0x6] & 0x3f]`. Country-sized indices
// (0..37) read the ledger; 38..63 fall through into the boom_x byte window; 64..83 fold back onto
// countries 0..19. When the 5x5 window held no site the original reads a leftover stack word, so
// the port reuses the last slot this match looked up and marks the read UNVERIFIED.
export function sweepBias(match, slot = null) {
  const state = match && match.nukes && typeof match.nukes === "object" ? match.nukes : null;
  let used = slot;
  let gap = null;
  if (used === null || used === undefined || !Number.isInteger(Number(used))) {
    used = state && Number.isInteger(state.sweepSlot) ? state.sweepSlot : 0;
    gap = "no-site-in-window";
  } else {
    used = Number(used);
    if (state) state.sweepSlot = used;
  }
  const index = used & SWEEP_MASK;
  if (index < SWEEP_ROSTER) {
    return { slot: used, index, source: "attitude", value: attitudeOf(match, index), gap };
  }
  const byte = boomByte(match, index - SWEEP_ROSTER);
  return {
    slot: used,
    index,
    source: "boom_x",
    value: byte.value,
    word: byte.word,
    gap: gap || byte.gap,
  };
}

// The two belligerents the loop skips: 1eb5:126f `local_16 != [0x1472] && local_16 != [0x1474]`.
// Those words hold the TWO players' countries, so the port reads each seat's own capital cell (not
// the whole allied capital set - 1986 fields London and Tokyo under Blue, and the archive skips one
// country per side). A seat whose cell names no country falls back to a home set of exactly one;
// anything else is UNVERIFIED and logged rather than swept around.
export function belligerentCountries(match) {
  const out = new Set();
  let unresolved = false;
  const sites = match && Array.isArray(match.sites) ? match.sites : [];
  for (const side of ["blue", "red"]) {
    const at = match && match.capitals && match.capitals[side];
    const site = at ? siteAtCell(sites, Number(at.x), Number(at.y)) : null;
    const raw = site && site.country_id !== undefined && site.country_id !== null
      ? Number(site.country_id)
      : null;
    if (raw !== null && Number.isFinite(raw)) { out.add(raw); continue; }
    const home = homeCountriesOf(match, side);
    const list = home ? [...home].map(Number).filter(Number.isFinite) : [];
    if (list.length === 1) out.add(list[0]);
    else unresolved = true;
  }
  return { countries: out, unresolved: unresolved || out.size < 2 };
}

// The archive's move, one country at a time (1eb5:12125-12164):
//   gate = `d7e[i] < local_a` (1eb5:1218-1246) - a draw off the 100-byte walk-order permutation
//          and a ladder of 0x14 per set bit of local_1c. Neither is ported; when the match carries
//          a `nukes.draw` ({perm, ladder}) the gate and the nudge below ARE the archive's, which is
//          how a witness replay is pinned. With no draw, every country entering the pass moves.
//   magnitude = weight; HALVED when weight <= |bias| (the SLOT's attitude, not this country's);
//   a halved-to-zero hit still moves by 1 when `d7e[i] & 1` (1eb5:1224), the draw's parity - NOT
//   the country's own attitude parity, which froze weight-0 countries the witness moved;
//   the result is clamped to +-0x7f.
// The sign is uniform - 12137 reads ONE global (`*0xe978`) - and it points AGAINST the firer.
export function shiftAttitude(match, countries, { base = attitudeShift(), bias = 0, draw = null } = {}) {
  const ledger = attitudeLedger(match);
  const moved = [];
  const limit = Math.abs(Number(bias) || 0);
  const unique = [...new Set((Array.isArray(countries) ? countries : [])
    .filter((country) => country !== null && country !== undefined))]
    .map(Number)
    .sort((a, b) => a - b);
  for (const country of unique) {
    const gate = draw ? Number(draw.perm && draw.perm[country]) : null;
    if (draw && !(Number.isFinite(gate) && gate < draw.ladder)) continue;
    const before = attitudeOf(match, country);
    let magnitude = base;
    if (base <= limit) {
      magnitude = Math.trunc(base / 2);
      if (magnitude === 0 && draw && (gate & 1) === 1) magnitude = 1;
    }
    if (magnitude === 0) continue;
    let after = before - magnitude;
    if (after > ATTITUDE_LIMIT) after = ATTITUDE_LIMIT;
    if (after < -ATTITUDE_LIMIT) after = -ATTITUDE_LIMIT;
    ledger[String(country)] = after;
    moved.push({ country, before, after, shift: after - before, weight: base });
  }
  return moved;
}

// The codec statement lives in CONFIG, not in a literal here: PB-244 forbids a maintainer tag
// (UNVERIFIED) in a string the server can hand a player, and this one rides the nuke_attitude
// event. The tags stay in `nukes.sweepCodec`, where the next person reading the tunable finds them
// (PM 9063 §2); the two counts are substituted at the call site (PM 13054).
function codecStatement(weights, fixedMoved, eligible) {
  const block = (rules().nukes || {}).sweepCodec || {};
  const template = String((weights ? block.statement : block.fallbackStatement) || "");
  return template
    .replace(/\{fixedMoved\}/g, String(fixedMoved))
    .replace(/\{eligible\}/g, String(eligible));
}

// The statement when a witness replay SUPPLIED the draw: the count is that gate's, not the fixed
// entering set, and the only thing still unverified is the ladder's provenance (the caller's).
function drawStatement(fixedMoved, eligible, ladder) {
  const block = (rules().nukes || {}).sweepCodec || {};
  const template = String(block.drawStatement || "");
  return template
    .replace(/\{fixedMoved\}/g, String(fixedMoved))
    .replace(/\{eligible\}/g, String(eligible))
    .replace(/\{ladder\}/g, String(ladder));
}

// The draw the archive's gate reads, when the CALLER supplied one. `nukes.draw = {perm, ladder}` is
// a witness replay input, not a production one: the 100-byte permutation is reshuffled during play,
// so the port cannot reconstruct the one a strike used (PB-555 s1). Shape-checked; an array short
// of 38 entries or a non-numeric ladder is no draw at all rather than a half gate.
export function sweepDraw(match) {
  const state = match && match.nukes;
  const draw = state && state.draw;
  if (!draw || !Array.isArray(draw.perm) || draw.perm.length < SWEEP_ROSTER) return null;
  const ladder = Number(draw.ladder);
  if (!Number.isFinite(ladder)) return null;
  return { perm: draw.perm, ladder: Math.trunc(ladder) };
}

// The whole pass, 1eb5:12167-1268 + the recorder it reads: walk all 38 countries, skip the two
// belligerents, and move each one by its measured nibble against the slot bias. The bias is read
// INSIDE the loop (rider 1): 12127 sits in the per-country body, so when the slot is a country
// that has already moved this pass, every later country compares against the NEW byte. With no
// draw every weight-bearing country enters; a weight can still halve to nothing against a seeded
// slot attitude, so the count that enters is not the count that moves.
export function sweepLoyalty(match, { slot = null } = {}) {
  const weights = attitudeWeights(match && match.era);
  const skip = belligerentCountries(match);
  const draw = sweepDraw(match);
  const moved = [];
  const skipped = [];
  let firstBias = null;
  let lastBias = null;
  for (let country = 0; country < SWEEP_ROSTER; country += 1) {
    if (skip.countries.has(country)) { skipped.push(country); continue; }
    // rider 1: 12127 is inside this loop, not before it.
    const read = sweepBias(match, slot);
    if (firstBias === null) firstBias = read;
    lastBias = read;
    const base = weights ? weights[country] : attitudeShift();
    const rows = shiftAttitude(match, [country], {
      base,
      bias: read.value === null ? 0 : read.value,
      draw,
    });
    if (rows.length) moved.push(rows[0]);
  }
  const bias = firstBias || sweepBias(match, slot);
  // PM 13054: the report states what is NOT encoded, in the payload rather than in a comment. The
  // exe's count per strike is a DRAW - `d7e[i] < local_a` at 1eb5:1218-1246, where d7e is the
  // 100-byte walk-order permutation drawn once at setup - and a LADDER, local_a = 0x14 per set bit
  // of local_1c (bits 0/2/3/4 only). Neither is ported, so with no draw every weight-bearing
  // non-belligerent ENTERS the pass: 21 of 36 for 1986 (23 non-zero weights of 38, both
  // belligerents among the 23). How many MOVE depends on the slot attitude, seeded at match start
  // since PB-562, because a weight-1 country halves to 0 against any |bias| >= 1.
  const eligible = SWEEP_ROSTER - skip.countries.size;
  const fixedMoved = weights
    ? weights.reduce((count, weight, country) => (
      weight > 0 && !skip.countries.has(country) ? count + 1 : count), 0)
    : eligible;
  const encode = {
    draw: draw ? "supplied" : "unencoded",
    ladder: draw ? "supplied" : "unencoded",
    verified: false,
    fixedMoved,
    eligible,
    nudge: draw ? "d7e-parity" : "unencoded",
    ...(draw ? { drawMoved: moved.length, ladderValue: draw.ladder } : {}),
    statement: draw
      ? drawStatement(fixedMoved, eligible, draw.ladder)
      : codecStatement(weights, fixedMoved, eligible),
  };
  return {
    moved,
    skipped,
    bias,
    ...(lastBias && lastBias.value !== bias.value ? { biasAfter: lastBias } : {}),
    weights: weights ? "measured" : "fallback",
    era: match ? match.era ?? null : null,
    encode,
    gap: bias.gap || (skip.unresolved ? "belligerent-unresolved" : null),
  };
}


// --- the city switch -----------------------------------------------------------------------

// Its OWN stream, deliberately. PB-156 pinned the match's draw order (a launch takes the winter
// draw first, then the paydays take the next two), and that order is a decode this ticket must not
// move. The switch is "partly random" per the manual, so it needs a roll - it gets one off a second
// state seeded from the same match seed, and the income/winter stream is untouched.
function switchState(match) {
  if (!match.nukes || typeof match.nukes !== "object") match.nukes = {};
  const state = match.nukes;
  if (!Number.isInteger(state.aftermathState)) {
    const seed = matchSeedOf(match);
    // Domain-prefixed like the air stream: seeded raw, this state and the nuke stream's opened on
    // the identical number and drew identical rolls, so the "partly random" switch was a copy of
    // the nuke sequence instead of its own stream (PB-486 audit).
    state.aftermathState = seedOf("aftermath:" + String(seed ?? "")) >>> 0;
  }
  return state;
}

export function switchRoll(match) {
  const state = switchState(match);
  const step = draw(state.aftermathState);
  state.aftermathState = step.state;
  return Math.floor(step.value * 100);
}

// The first side to fire: it has fired once and the other side has not fired at all. Read from the
// same counters the lead rule uses, so "first" cannot mean two different things in one match.
function isFirstFirer(match, firer) {
  const launched = (match && match.late && match.late.launched) || {};
  const mine = Number((launched[firer] || {}).fired) || 0;
  const theirs = Number((launched[firer === "blue" ? "red" : "blue"] || {}).fired) || 0;
  return mine === 1 && theirs === 0;
}

// Cities that a strike can move (PB-384): the manual's sentence is about the WORLD - "some number
// of cities in the world will shift their alliance" (p.30, L1216-1223) - so the eligible set is
// every city a side could sway, not only the cities standing in a country the blast touched. The
// old `touched.has(country_id)` filter was an editorial substitution, and it left a strike aimed at
// water or at a country with no surviving city moving nobody at all.
// A city the firer holds goes NEUTRAL; a neutral one goes to the ENEMY; a city the enemy already
// holds is not a switch and is skipped.
// The picks are rotated by the roll instead of always taking the lowest ids (PB-226's lesson: the
// lowest-id stand-in turned a city nobody chose). `countries` is kept in the signature and returned
// for the record - the per-country attitude move is shiftAttitude's job, and no caller should have
// to change shape for this ticket.
export function switchCities(match, firer, countries, { struckCities = [], friendlyLosses = 0 } = {}) {
  const enemy = firer === "blue" ? "red" : "blue";
  // A null country is NOT country 0: `Number(null)` is 0, which would make the first real nation on
  // the board the blast's target every time a cell had no nation. Filtered before the map, and a
  // non-finite id is dropped for the same reason (the a2(vi) arm pins this).
  const touched = new Set((Array.isArray(countries) ? countries : [])
    .filter((country) => country !== null && country !== undefined && Number.isFinite(Number(country)))
    .map(Number));
  const blastCountries = [...touched].sort((a, b) => a - b);
  const roll = switchRoll(match);
  const chance = switchChance();
  const first = isFirstFirer(match, firer);
  const random = roll < chance ? 1 : 0;
  const wanted = random
    + switchPerCity() * Math.max(0, Number(struckCities) || 0)
    + switchPerLoss() * Math.max(0, Number(friendlyLosses) || 0)
    + (first ? firstStrikePenalty() : 0);
  if (wanted <= 0) return { roll, chance, first, wanted: 0, switched: [], blastCountries };

  const sites = Array.isArray(match.sites) ? match.sites : [];
  const eligible = sites
    // PB-546: a levelled site keeps its row and its asset-list kind, so the pool excludes the
    // cleared type explicitly. It does NOT switch the pool to `siteTypeOf === 4`: this list keyed
    // on `kind` before the card, and re-reading all 84 sites through the subtype would reclassify
    // the 14 kind/type mismatches (pb263's Archangel among them) - a gameplay move PB-546 did not
    // measure. The card's claim is only that a ruin leaves the pool.
    .filter((site) => site && site.kind === "city" && site.type !== 0)
    .filter((site) => site.country_id !== undefined && site.country_id !== null)
    .filter((site) => site.owner === firer || site.owner === null || site.owner === undefined)
    .sort((a, b) => Number(a.id) - Number(b.id));
  if (!eligible.length) return { roll, chance, first, wanted, switched: [], blastCountries };

  const start = roll % eligible.length;
  const switched = [];
  for (let i = 0; i < eligible.length && switched.length < wanted; i += 1) {
    const site = eligible[(start + i) % eligible.length];
    const from = site.owner === firer ? firer : null;
    const to = from === firer ? null : enemy;
    // PB-374 R1 (frodo 10886 §1, PORT DECISION owned by PM 10887): a change of hands in play is not
    // aid-acquired, so a city the switch gives the enemy is class 3 and aid cannot buy it back
    // (UNVERIFIED). A city the switch pushes to nobody is unowned, not enemy-held: it keeps class 1
    // and stays reachable by aid's own neutral step.
    if (to === enemy) recordSiteProvenance(match, site, SITE_TAKEN_BY_FORCE);
    setOwner(match, site, to);
    switched.push({
      id: site.id, name: site.name || null, x: site.x, y: site.y,
      country: Number(site.country_id), from, to,
    });
  }
  // PB-384: `blastCountries` comes back on EVERY path, including the one that moves a city. The
  // record is the only way a caller can tell what ground the strike was read for once `countries`
  // is no longer the eligible set, and an absent key on the success path is exactly the shape drift
  // the a2(i) arm pins.
  return { roll, chance, first, wanted, switched, blastCountries };
}

// --- provenance ----------------------------------------------------------------------------

// Every key this ticket added, each of which must carry its OWN source string. The block-level
// `nukes.source` cannot stand in for these: it predates them and names PB-156's decode, so a new
// number hidden behind it would read as decoded.
export const OWN_SOURCE_KEYS = Object.freeze([
  "attitudeShift",
  "switchChance",
  "switchPerCity",
  "switchPerLoss",
  "firstStrikePenalty",
]);

// A key's provenance: its own `...Source`, else the block's `source`. Null when neither exists.
export function sourceFor(key) {
  const cfg = rules().nukes || {};
  const own = cfg[key + "Source"];
  if (typeof own === "string" && own.trim()) return own;
  const block = cfg.source;
  return typeof block === "string" && block.trim() ? block : null;
}

// Every NUMERIC nukes key has to resolve to a sentence, or the config is publishing a number with
// no provenance. This is the guard PB-230's `killRadiusSource` check was a one-key version of.
export function missingSources() {
  const cfg = rules().nukes || {};
  return Object.keys(cfg).filter((key) => typeof cfg[key] === "number" && !sourceFor(key));
}

// The keys this ticket added that do not carry their own sentence.
export function ownSourceMissing() {
  const cfg = rules().nukes || {};
  return OWN_SOURCE_KEYS.filter((key) => {
    const own = cfg[key + "Source"];
    return !(typeof own === "string" && own.trim());
  });
}

// A source sentence has to name where the number came from: a Ghidra anchor, a manual page, or the
// word STAND-IN. A sentence that says nothing is worse than a missing key, because it looks sourced.
export function unlabelledSources() {
  const out = [];
  for (const key of Object.keys(rules().nukes || {})) {
    if (!String(key).endsWith("Source")) continue;
    const text = String((rules().nukes || {})[key] || "");
    if (!/Ghidra|decompiled\.c|FUN_[0-9a-f]+|STAND-IN|Manual p\.\d+/.test(text)) out.push(key);
  }
  return out;
}