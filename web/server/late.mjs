// The 1986 kit. Owner: integrator (node `late_kit`, order 280).
//
// The tools are era-gated exactly as the archive gated them (docs/POLISH_LOOP.md): 1918 and
// 1942 hide nuke, satellites, foreign aid, intel and cease-fire; 1986 and 2023 have them; the
// concealed start has oil and the tools it already refuses. Where the original printed no
// number - a radius, a cost, a damage figure - nothing is invented here: a nuke is refused by
// default, and when enabled its kill zone is nukes.killRadius, flagged STAND-IN (PB-230). The nuke
// and foreign aid are the tools that change the board; the archive's own note says aid flips a
// city's owner.

import { millionsPerBillion, priceOf, rules } from "./rules.mjs";
import { PEACE_ACCEPTED_NOTE, enterPeace } from "./peace.mjs";
// PB-374 R1: the swayability class lives in its own module because aftermath.mjs writes an owner
// too and importing it from here would make a cycle.
import { SITE_TAKEN_BY_AID, SITE_TAKEN_BY_FORCE, recordSiteProvenance, siteProvenance, siteSwayable } from "./provenance.mjs";
export { SITE_TAKEN_BY_AID, SITE_TAKEN_BY_FORCE, recordSiteProvenance, siteProvenance, siteSwayable };
import { countryName } from "./countries.mjs";
import { beginScan } from "./scan.mjs";
import { siteAtCell } from "./siteindex.mjs";
// PB-156: the launch gate is the DIFFERENCE of two counters, and one global detonation count drives
// the income roll and the winter check. Both live in nukes.mjs so economy.incomeGate reads the same
// numbers this module writes.
import { launchLead, warnFrom, winterFrom, nukeState, nukeRoll, winterChancePercent } from "./nukes.mjs";
// PB-230: the damage arm. Geometry and removal are blast.mjs's (PB-231); the aim checks, the
// wasteland paint and the note live here beside the counters that describe a launch.
import { blastDist2, blastCountries, killRadius, nukeNote, nukeStrike, nukeTarget, CAPITAL_SHIELD_DIST2 } from "./nukestrike.mjs";
import { discCells } from "./blast.mjs";
// PB-707: a change of hands goes through the one writer (owners.mjs), so occupy's index is dropped.
import { setOwner } from "./owners.mjs";
// PB-233: what a strike does after the ground stops burning (manual p.30): world opinion and the
// city switch. The manual's "production reduced by 25 per cent or more" is the 5n gate itself
// (frodo 8983 §4) and is made legible in economy.pay, not multiplied here.
import {
  recordBoom, sweepLoyalty, sweepSlot, switchCities,
} from "./aftermath.mjs";

const LATE_ERAS = new Set(["1986", "2023", "9999"]);

// Manual p.30: at most three more nukes than the opponent has fired. The old booklet paraphrase
// ("three fired or three absorbed without reply") counted one side's total and an intercept count;
// PB-156 replaces it with the difference. The number is config's `nukes.launchLead` (DECODED).

// PB-160: the banner is the transcript line the ack's note becomes (app.js `say(event.note)`).
// It says what the scan actually does - the bar reveals units as it passes, bar-local (Q51, T-022) -
// and carries the price the event charged, so the copy cannot drift from `prices.intelScan`.
export const INTEL_NOTE = "Intel: the scan bar reveals enemy units as it passes; the other side is told.";
export function intelNote(cost) {
  const per = Number(millionsPerBillion()) || 1000;
  const value = Number(cost);
  const billions = Number.isFinite(value)
    ? (value / per).toFixed(3).replace(/\.?0+$/, "")
    : "";
  return INTEL_NOTE + " " + (billions === "" || billions === "-0" ? "0" : billions) + "b";
}
export const SATELLITE_NOTE = "Satellite overhead. Its pass is quiet.";
// PB-228: the aid line names the CITY, the NATION and the STEP it moved the nation to, or the
// progress it banked. The manual's unit is the nation (L382 + p.30: "hostile ones become neutral,
// or neutral ones become allied"), so a gift that has not yet turned the nation says so instead of
// claiming a flip. PM 8866 §2a named the shape; PB-383 (PM 11057) fixed its reading: the words
// "1 of 3 gifts from turning" sound like ONE GIFT LEFT when one has been BANKED, so the banked
// branch states both numbers - what is banked and how many more the step needs.
export function nationName(nation) {
  const named = nation ? countryName(nation.country) : null;
  return named || "that nation";
}
export function aidNote(name, nation, turned, gifts, needed, cancelled, sway = false, payerHeld = 0, moved = 0) {
  const label = nationName(nation);
  const size = nation && Array.isArray(nation.cities) ? nation.cities.length : 0;
  // PB-228 §3: a gift that cancelled one the other side had banked says so, because the player's
  // own count is not the whole story that round.
  const tail = cancelled ? " Your gift cancels one the other side had banked." : "";
  // PB-374 (f): a gift into a nation whose neutrality the other side broke costs little, and the
  // sentence says why the count is small - otherwise "1 of 1 gifts" reads like a one-city nation.
  const broke = sway ? ` ${label}'s neutrality was broken, so little aid is needed.` : "";
  // PM 10873 §6: the payer may hold a city in the nation (PB-374's (f) shape), so the neutral
  // sentence must not claim the whole nation went neutral when only the remainder moved. PB-374 R1
  // adds the other way a step can be partial: a city the enemy holds by force is out of aid's reach
  // at every step, so the hostile step can leave it red while the rest go neutral. The sentence
  // follows the cities that moved in both shapes.
  if (turned === "neutral") {
    const partial = Number(moved) > 0 && Number(moved) < size;
    const what = Number(payerHeld) > 0 || partial ? `${label}'s remaining cities are neutral now` : `${label} has gone neutral`;
    return `Foreign aid to ${name}: ${what}.${tail}${broke}`;
  }
  if (turned === "allied") {
    // PM 10873 §5/§6: the allied step moves "the remainder of that nation" (p.31), so when the enemy
    // still holds the city it captured - or the payer already held part of the nation - the sentence
    // names the remainder, not the whole nation. `cities` beside it is the moved count, and the two
    // must agree with the owners the board now shows.
    const what = Number(moved) < size
      ? `${label}'s remaining cities have come over to your side`
      : `${label} has come over to your side`;
    return `Foreign aid to ${name}: ${what}.${tail}${broke}`;
  }
  // PB-383 AC 1: both numbers, in one line - "China: 1 of 3 gifts banked; 2 more to turn". The
  // count itself is unchanged (AC 4): `gifts` is what the ledger holds, `needed` the threshold the
  // step has to reach, so the remainder is arithmetic on the same two numbers, never a new tally.
  const left = Math.max(0, Number(needed) - Number(gifts));
  return `Foreign aid to ${name}: ${label} has ${gifts} of ${needed} gifts banked; ${left} more to turn.${tail}${broke}`;
}
// PB-226: aid names its city, and every refusal has to be a sentence the player can act on.
export const AID_NEEDS_CITY = "Aid needs a city: pick the one you want to sway.";
export const AID_OFF_MAP = "The target is off the map.";
export const AID_NO_CITY = "That cell holds no city.";
export const AID_OWN_CITY = "That city is already yours.";
// PB-374 H2/PM 10873 §5: standing is read over the cities the enemy does not hold, so a nation can
// read allied while an enemy foothold still stands in it. Aid has nothing left to sway there - the
// foothold is retaken by force - so the gift is refused instead of charging for a no-op.
export const AID_ALREADY_ALLIED = "That nation is already allied; foreign aid has nothing left to sway there.";
// PB-374 R1 (PM 10881 §b): a city the enemy took by force is never swayable at any step, so a hostile
// step can reach a nation and move nothing. The refusal sits above charge(): a paid step that turns no
// city, with a sentence saying the nation went neutral, is an unbounded spend and a lie.
export const AID_FORCE_HELD = "Those cities are held by force; foreign aid cannot sway them.";
// The same zero-move guard when nothing is force-held - an empty reachable set, or a step with no
// city left to move. Kept a separate sentence so the player is never told "held by force" about a
// nation with no foothold in it.
export const AID_NOTHING_TO_SWAY = "There is no city left in that nation for foreign aid to turn.";
// PB-227 (manual p.30, L988): "Cities within an opponent's home country can never be the target of
// foreign aid." The refusal is about the country the city stands in, not who holds it.
export const AID_HOME_COUNTRY = "That city is inside the opponent's home country; foreign aid cannot reach it.";
// PB-228 (PM 8872 §2b, from frodo 8871 §7b): FAIL CLOSED on a partial capital set. `homeCountries`
// joins the capital set to live sites and never reads `capitalSet.missing`, so a set that did not
// fully resolve silently SHRINKS the home countries and lets aid into a country it could not
// identify. Paying for a guess about which ground is home ground is worse than a refusal the
// player can read, so an incomplete set refuses the tool outright, costs 0 and banks nothing.
export const AID_HOME_UNKNOWN = "This match's capitals did not all resolve, so foreign aid cannot tell home ground from a target.";
export function homeSetComplete(match) {
  const set = match && match.capitalSet;
  return !(set && Array.isArray(set.missing) && set.missing.length > 0);
}
// PB-226b: there is deliberately no neutral refusal. The manual (L986-987) says aid makes "hostile
// ones become neutral, or neutral ones become allied", so a neutral pick is the second half of the
// tool's job, not a mistake. The refusal that lived here until PM 8843 §2 was a stand-in that read
// the one-sided half of the sentence.
// PB-245: an accepted cease fire no longer ends the match; it puts the war at peace (p.31).
export const CEASEFIRE_NOTE = PEACE_ACCEPTED_NOTE;
// PB-200 (manual p.32, L1032): "ask for a cease-fire... Your opponent must agree to your proposed
// cease-fire, or the war continues." The tool was an instant "accepted" with no opponent in it, and
// its log line arrived a round after the event that caused it. Both facts are these two strings.
export const CEASEFIRE_PROPOSED_NOTE = "Cease fire proposed. Your opponent must agree; until they do, the war continues.";
export const CEASEFIRE_DECLINED_NOTE = "Cease fire declined. The war continues.";
export const NUKE_NOTE = "A nuke is refused.";

// PB-224 (PM 8905 §2): "satellite" is NOT a tool any more. A recon satellite is an owned unit with
// a position, a radius and fuel (satellite.mjs), so the buy is the piece and the reveal is the
// piece's, each round. The old door is gone rather than left as a second, worldwide answer.
export const TOOLS = Object.freeze(["buy", "entrench", "intel", "aid", "ceasefire", "nuke", "oil"]);

// PB-235 (manual p.14: foreign aid is "used mostly in the pre-game and cease-fire portions"): the
// lobby's hold gate refuses every tool while the clock is not running, because spending into a pause
// is how a pause becomes a free turn. That guard is right for a pause, but the PRE-GAME is not a
// pause: it is round 0 with the clock not yet started, and aid is the one tool the manual places
// there. A hold after the first round has run is still a pause and still refuses. A room whose round
// is missing fails closed.
export function toolOpensWhileHeld(match, tool) {
  if (tool !== "aid") return false;
  // Fail closed: `Number(null)` is 0 and `Number(undefined)` is NaN, so a room that lost its match
  // or its round must read as "not the pre-game" rather than as round 0.
  if (!match || match.round === null || match.round === undefined || match.round === "") return false;
  return Number(match.round) === 0;
}

// PB-235 AC4: the refusal a mid-war hold gives aid. "Start the clock first." is the right sentence
// for the other tools and the wrong one here: the player has a clock, it is held, and the manual
// (p.14) is why aid is the tool they are reaching for before it starts. The sentence names the state
// the tool needs (the pre-game) and the state the room is in (a mid-war hold). It deliberately does
// NOT offer a cease-fire: PB-200 makes a cease fire a PROPOSAL the opponent answers, not a state a
// held room can enter, so naming one would promise a door this sentence cannot open. AC2 is the
// PM's ruling, not this string.
export const AID_HELD_MID_WAR = "Foreign aid is used in the pre-game; the clock is held mid-war.";

// Deduct a priced tool's cost from the seat's pool, in integer millions. Validation of whether a
// tool would do anything happens before this call, so a refused no-op never spends.
function charge(match, side, tool) {
  const kind = PRICE_KIND[tool];
  if (!kind) return { ok: true, price: 0 };
  const price = priceOf(kind);
  if (!Number.isFinite(price)) return { ok: true, price: 0 };
  const seat = match.sides && match.sides[side];
  if (!seat) return { error: `Unknown side: ${side}.` };
  if (!Number.isFinite(seat.cash) || seat.cash < price) {
    const factor = millionsPerBillion();
    const billions = Number.isFinite(factor) && factor > 0 ? price / factor : price;
    return { error: `Not enough in ${side}'s pool for ${tool} (${billions} billion).` };
  }
  seat.cash -= price;
  return { ok: true, price };
}

// Oil is its own case: 1918 and 1942 hide it, 1986 and 2023 show it, and the concealed start
// (9999) shows the 1986 set too, labelled UNVERIFIED in config.
const OIL_ERAS = new Set(["1986", "2023", "9999"]);

// What a tool costs, as a priced kind in config/game.json's table (Manual p.28 + DS:0x2E16).
// A tool with no price entry costs nothing; a tool with a price is charged from the seat's pool.
const PRICE_KIND = Object.freeze({
  intel: "intelScan",
  aid: "foreignAid",
  nuke: "nuke",
  ceasefire: null,
});

function eraHas(era, tool) {
  if (tool === "buy" || tool === "entrench") return true;
  if (tool === "oil") return OIL_ERAS.has(String(era));
  return LATE_ERAS.has(String(era));
}

// The tools an era's command bar shows.
export function toolsForEra(era) {
  return TOOLS.filter((tool) => eraHas(era, tool));
}

function counters(match) {
  if (!match.late || typeof match.late !== "object") match.late = {};
  if (!match.late[String()]) match.late.launched = match.late.launched || {};
  return match.late;
}

function launchedBy(match, side) {
  const late = counters(match);
  late.launched = late.launched || {};
  late.launched[side] = late.launched[side] || { fired: 0, absorbed: 0 };
  return late.launched[side];
}

function otherSide(side) {
  return side === "blue" ? "red" : "blue";
}

// How many launches this side leads by: fired(mine) - fired(theirs). Negative when the other side
// is ahead, which is why a side that has already fired three may fire again once its opponent does.
export function launchEdge(match, side) {
  const mine = launchedBy(match, side);
  const theirs = launchedBy(match, otherSide(side));
  return Number(mine.fired || 0) - Number(theirs.fired || 0);
}

// Whether this side may still launch. Exported so the rule can be read without launching.
export function nukeStatus(match, side) {
  const cfg = (rules().nukes || {});
  if (cfg.enabled !== true) return { allowed: false, reason: NUKE_NOTE };
  const lead = launchLead();
  const edge = launchEdge(match, side);
  if (edge >= lead) {
    return {
      allowed: false,
      reason: `${lead} more launches than the other side are already away. No further launches until they fire one.`,
    };
  }
  return { allowed: true };
}

// What the kit does, said out loud, with every unascertained number labelled.
//
// The tools existed and the buttons existed; the consequences were only in this file. A player could
// fire a nuke without being told what its blast does, or wonder why a launch was refused. This
// briefing is the text: a label, a sentence, whether the tool is available right now, and for a
// nuke the radius the config guards and how many launches are left.
//
// PB-244: the sentences are written for a player. What the archive never printed is recorded in
// config (the `note`/`source` fields on nukes, blast and satellite, and the `...Source` keys under
// `air`), not printed as a tag - a maintainer reads the tunable, a player reads the rule.

export function kitBriefing(match, side) {
  const cfg = (rules().nukes || {});
  const status = nukeStatus(match, side);
  const lead = launchLead();
  const edge = match ? launchEdge(match, side) : 0;
  const left = Math.max(0, lead - edge);
  const kit = [];

  const add = (name, label, text, allowed, reason) => {
    kit.push({ name, label, text, allowed: Boolean(allowed), reason: reason || null });
  };

  const foes = (match && Array.isArray(match.pieces) ? match.pieces : [])
    .filter((piece) => piece && piece.side !== side).length;
  // PB-226b: a neutral city (owner null) is a legal target too, so the gate is "not mine", not
  // "held by the other side" - counting only hostile cities disabled the row on a board of neutrals.
  // PB-227: a city inside the opponent's home country is refused by aidTarget, so it must not keep
  // the row enabled either - a row that opens onto nothing but refusals is a lie.
  const home = homeCountries(match, side === "blue" ? "red" : "blue");
  // PB-228 (PM 8872 §2b): a partial capital set means every click is refused, so the row must not be
  // offered either - the same lie the home-country filter above exists to prevent.
  const homeKnown = homeSetComplete(match);
  const turnable = homeKnown ? (match && Array.isArray(match.sites) ? match.sites : [])
    // PB-546: a ruin keeps its row and kind; the cleared type takes it out of the sway list.
    .filter((site) => site && site.kind === "city" && site.type !== 0 && site.owner !== side
      // PB-374 R1: a city the enemy took by force is never swayable, so it must not keep the row
      // enabled either - the same "a row that opens onto nothing but refusals is a lie" rule.
      && siteSwayable(match, site)
      && !(home && site.country_id !== undefined && site.country_id !== null && home.has(Number(site.country_id))))
    .length : 0;

  add("intel", "Intel scan", "Every enemy unit is revealed for one round, and the other side is told it was read.",
    foes > 0, foes > 0 ? null : "There is nothing to reveal.");
  add("aid", "Foreign aid", "Turns the nation of the city you pick - an enemy's or a neutral one - into one that fights for you. The manual says the player selects the city, that a city inside the opponent's home country can never be a target (p.30), and that a nation moves one step at a time, hostile to neutral and neutral to allied, with more gifts needed the more cities it has. It also says the other side can give aid to the same nation, negating your efforts: a gift from the other side to the same nation cancels one gift you had banked there. And if the other side takes a city in a neutral country, the rest of that nation comes over on very little aid (p.31). A city the enemy took by force cannot be swayed by aid at all: it has to be retaken.",
    turnable > 0, turnable > 0 ? null : (homeKnown ? "There is no city to turn." : AID_HOME_UNKNOWN));
  add("ceasefire", "Cease fire", "A proposal: your opponent must agree to it, or the war continues. Until they answer, nothing changes.", true);

  if (eraHas(match && match.era, "nuke")) {
    // PB-514: the shield is the exe's own decoded constant, so the sentence derives from it instead
    // of reading a config stand-in. sqrt(25) is exactly 5, and the compare is strict, so the rule is
    // "strictly closer than five tiles".
    const tiles = Math.floor(Math.sqrt(CAPITAL_SHIELD_DIST2));
    const radiusText = `No target can be hit within ${tiles} tiles of a capital: every capital keeps an ABM shield.`;
    const limitText = `Launches stop once this side has ${lead} more fired than the other side (Manual p.30). ` +
      `This side may fire ${left} more before the other side answers.`;
    // PB-230: the launch has consequences now, so the briefing describes them. A briefing that still
    // said "deals no damage" would be the one place in the build where the player is told the old
    // stand-in was the rule.
    const zone = killRadius();
    const shape = blastDist2();
    const zoneText = zone === null || shape === null
      ? "This build's nuke has no kill zone configured, so a launch is refused."
      : `The blast levels everything inside the exe's disc (distance squared < ${shape}, ${discCells(shape)} cells) — both sides' units, cities, bases and oil fields — and leaves wasteland, where attrition can kill. The manual says "within three spaces"; the disc is that count read as a Euclidean radius (${zone} spaces), so the four diagonal corners are no longer inside.`;
    const homeText = "Your own home country cannot be targeted, even where it has been invaded.";
    // PB-156: the global count is not decoration. Every launch feeds it, and it is what turns the
    // sky on both sides: income can be skipped from the first detonation, the warning comes at 5,
    // and winter can end the war from 10.
    const parked = match ? nukeState(match) : null;
    const detonated = parked ? Number(parked.detonated) || 0 : 0;
    const countText = `Detonations so far: ${detonated}. From ${warnFrom()} the sky is warned; from ${winterFrom()} each launch can end the war for both sides.`;
    add("nuke", "Nuke", [radiusText, homeText, zoneText, limitText, countText].join(" "), status.allowed, status.reason);
  }

  return kit;
}

// PB-227: the countries the opponent's own capitals stand in. The 1986 file gives a side more than
// one capital row - Washington (country 0), London (3) and Tokyo (14) for blue, Moscow (1) for red -
// so "home country" is read as the SET of countries the opponent's capitals sit in; a year with
// one capital per side reduces to the manual's single sentence. A capital held by nobody (the
// original's neutral capital) contributes nothing, because it is nobody's home.
//
// PB-374 H1: the holder is the capitalSet row's OWNER - the declaration the set was built with at
// launch (matchSites hands openMatch the era table's opening owners) - never the live site's
// `owner`. Reading the board would erase the enemy's home ground the moment a player captured its
// capital, and the manual's "can never be the target" (p.30) would evaporate with it. The country
// is geography and still comes from the site record.
function homeCountries(match, side) {
  const set = match && match.capitalSet;
  const sites = (match && Array.isArray(match.sites)) ? match.sites : [];
  if (!set || !Array.isArray(set.list) || !sites.length) return null;
  const out = new Set();
  for (const row of set.list) {
    if (!row) continue;
    const declared = row.owner === "blue" || row.owner === "red" ? row.owner : null;
    if (declared !== side) continue;
    const site = sites.find((place) => place && Number(place.id) === Number(row.siteId));
    if (!site) continue;
    const country = site.country_id;
    if (country === undefined || country === null) continue;
    out.add(Number(country));
  }
  return out.size ? out : null;
}

// PB-228: staged loyalty per nation (Manual L382 + p.30). The unit that changes is the NATION, the
// steps are hostile -> neutral -> allied, and a nation with more cities takes more gifts. The
// number of gifts per city is UNVERIFIED (Open RE Q52), so it is config (`loyalty.giftsPerCity`)
// rather than a constant here, and the player-facing copy says the arithmetic is a stand-in.
export function giftsPerCity() {
  const cfg = rules().loyalty || {};
  const value = Number(cfg.giftsPerCity);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
}

// PB-228 §3 (manual p.30: "Your opponent can give foreign aid to the same targets you do, thus
// negating your efforts"). The manual says a rival's gift NEGATES the payer's, but it never says
// how much it cancels, so this build cancels ONE banked gift for one (config `loyalty.counterAid`,
// shipped true) and labels that one-for-one as a STAND-IN. Turning the key off is the arms-race
// reading where each side's campaign runs independently.
export function counterAid() {
  const cfg = rules().loyalty || {};
  return cfg.counterAid !== false;
}

// The nation a city belongs to. A site with no country has no nation to sway, so it is its own
// one-city nation: the smallest nation the rule allows, never a silent no-op.
export function nationOf(match, city) {
  const sites = match && Array.isArray(match.sites) ? match.sites : [];
  const country = city && city.country_id !== undefined && city.country_id !== null
    ? Number(city.country_id)
    : null;
  if (country === null) return { key: "site:" + city.id, country: null, cities: [city] };
  const cities = sites.filter((site) => site && site.kind === "city" && site.type !== 0 && Number(site.country_id) === country);
  return { key: String(country), country, cities: cities.length ? cities : [city] };
}

// PB-374 H1/H3: the cities of a nation a payer can actually sway. ONE list, THREE consumers -
// giftsNeeded, nationStanding and stepNation all read this and nothing else - so the count that
// prices a campaign, the standing that decides its step and the cities the step moves can never
// disagree. The exclusion is the OPPONENT's declared home ground (capitalSet rows, PB-374 H1), not
// the board's current owners, and it is per country: a nation is either reachable in all its cities
// or in none of them.
export function targetableCities(match, nation, side) {
  if (!nation || !Array.isArray(nation.cities)) return [];
  const rival = side === "blue" ? "red" : "blue";
  const home = homeCountries(match, rival);
  if (!home) return nation.cities.slice();
  return nation.cities.filter((site) => {
    const country = site && site.country_id;
    if (country === undefined || country === null) return true;
    return !home.has(Number(country));
  });
}

export function giftsNeeded(match, nation, side) {
  const list = targetableCities(match, nation, side);
  // PB-374 H3: the count scales on the TARGETABLE list, not the raw nation - a city in the
  // opponent's declared home country can never be swayed, so it never prices the step. Counting
  // cities the payer already holds is part of the (a) stand-in and stays UNVERIFIED (Q52,
  // PM 10873 §4); the count never falls to zero, and a nation with nothing but home ground is
  // refused as a target anyway (p.30's "can never be the target").
  return Math.max(1, list.length) * giftsPerCity();
}

// PB-374 (f), Manual p.31 (chq-manual-layout.txt L1227-1230, "Violating Neutrality"): "If the
// enemy captures a city within a neutral country, the remainder of that nation can be swayed to
// your side with only minimal foreign aid efforts." The manual gives no count for "minimal" and
// there is no RE or Ghidra citation for one, so the per-step price of a broken nation is config
// (`loyalty.swayGifts`, shipped 1) and is labelled UNVERIFIED - it is a stand-in, not a decoded
// value. One gift per step is the smallest reading of "minimal": the two-step ladder
// (hostile -> neutral -> allied) still costs two gifts, but the nation's size stops pricing it.
export function swayGifts() {
  const cfg = rules().loyalty || {};
  const value = Number(cfg.swayGifts);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
}

// The per-nation ledger a broken neutrality writes: one record per country, naming the side that
// took the first foothold. It lives on the match so a reload keeps the state the board shows.
export function recordNationSway(match, site, by, round) {
  const country = site && site.country_id !== undefined && site.country_id !== null
    ? Number(site.country_id)
    : null;
  if (country === null) return null;
  if (!match || typeof match !== "object") return null;
  if (!match.nationSway || typeof match.nationSway !== "object") match.nationSway = {};
  const record = {
    by: by === "blue" || by === "red" ? by : null,
    round: Number(round) || 0,
    site: site.id ?? null,
    name: site.name ?? null,
  };
  match.nationSway[String(country)] = record;
  return record;
}

// The record, or null when this payer does not get the discount. Only the side the capture was
// made AGAINST (the enemy of `by`) may sway the remainder on minimal effort; the capturer pays the
// ordinary price for its own foothold.
export function nationSway(match, nation, side) {
  if (!nation || nation.country === null || nation.country === undefined) return null;
  const book = match && match.nationSway;
  const record = book && typeof book === "object" ? book[String(nation.country)] : null;
  if (!record || typeof record !== "object") return null;
  if (record.by !== "blue" && record.by !== "red") return null;
  return record.by === side ? null : record;
}

// One place the aid tool asks for its threshold. The discount is not a second price list: it is
// the same `giftsNeeded` with the nation's size taken out of it, so a pin can read both numbers.
export function aidGiftsNeeded(match, nation, side) {
  return nationSway(match, nation, side) ? swayGifts() : giftsNeeded(match, nation, side);
}

// The record outlives the foothold until the nation has come over: once anybody's allied step
// lands, the nation is no longer a broken neutral and the discount must not linger.
export function clearNationSway(match, nation) {
  if (!match || !match.nationSway || typeof match.nationSway !== "object") return false;
  if (!nation || nation.country === null || nation.country === undefined) return false;
  const key = String(nation.country);
  if (!Object.prototype.hasOwnProperty.call(match.nationSway, key)) return false;
  delete match.nationSway[key];
  return true;
}

// A nation's standing as the payer sees it, read on the SAME targetable list the price and the step
// use, and computed over "the remainder of that nation" (manual p.31 L1228): the reachable cities
// that are NOT held by the opponent. PM 10873 §3: that is what makes (f) reachable at all - the
// city the enemy took to break the neutrality is not part of the remainder, so it can no longer
// freeze the nation at hostile (the old "every city unheld" test did exactly that, forever).
// PB-374 (i): an empty targetable set - or a targetable set the enemy holds entirely - is not
// allied by vacuity; it reads hostile, and aidTarget refuses every city in the opponent's home
// ground anyway (p.30's "can never be the target").
export function nationStanding(match, nation, side) {
  const list = targetableCities(match, nation, side);
  const rival = side === "blue" ? "red" : "blue";
  const remainder = list.filter((site) => site.owner !== rival);
  if (remainder.length === 0) return "hostile";
  const mine = remainder.filter((site) => site.owner === side).length;
  if (mine === remainder.length) return "allied";
  return "neutral";
}

// The cities a step WOULD move, and how many it cannot because they were taken by force. ONE list,
// read by the step itself and by the zero-move refusal in useTool, so "would it move anything" is
// answered by the same walk that does the moving (PM 10881 §b, frodo 10886 §4).
export function aidStepTargets(match, nation, side, standing) {
  const list = targetableCities(match, nation, side);
  const rival = side === "blue" ? "red" : "blue";
  const moves = [];
  let held = 0;
  for (const site of list) {
    if (!site) continue;
    if (standing === "hostile") {
      // A hostile step unseats the enemy. Nothing else is in reach: the neutral cities are what the
      // NEXT step takes, and unseating a nation nobody holds is not a step.
      if (site.owner !== rival) continue;
    } else if (site.owner === rival || site.owner === side) {
      // The remainder is the cities the opponent does not hold (p.31 L1228); the payer's own are
      // already theirs.
      continue;
    }
    if (!siteSwayable(match, site)) {
      held += 1;
      continue;
    }
    moves.push(site);
  }
  return { moves, held };
}

// The gift ledger: one count per (side, nation). It lives on the match so a reload keeps the
// campaign a player has already paid for, and it is per side so counter-aid is its own campaign.
function aidLedger(match, side) {
  if (!match.aid || typeof match.aid !== "object") match.aid = {};
  if (!match.aid[side] || typeof match.aid[side] !== "object") match.aid[side] = {};
  return match.aid[side];
}

// The step itself, on the SAME targetable list giftsNeeded prices and nationStanding reads.
// A hostile step unseats the opponent from every reachable city IT SWAYED IN - a city the enemy took
// by force is out of aid's reach at every step (PB-374 R1, PM 10881 class 3). A neutral -> allied step
// moves "the remainder of that nation" (manual p.31 L1228) and nothing else: the reachable cities the
// opponent does NOT hold. In the broken-neutral case that leaves the city the enemy captured in the
// enemy's hands (PORT DECISION, PM 10873 §5) - the remainder comes over, the foothold has to be
// retaken by force. Every city the step moves is marked aid-acquired, so a later sway-back is priced
// and allowed on the ordinary rule and a later force capture re-marks it. Returns how many cities
// actually changed hands, so the event can report the movement instead of the nation's size (PM 10873
// §6, and the zero-move refusal in useTool is the same walk).
// PB-483: `movedOut` is an optional out-parameter, not a change of return shape - stepNation still
// returns the count every caller and pin already reads. The aid event needs the cities that actually
// moved (id + name) so the log can announce the alignment flip by name; the count alone cannot name
// one, and re-walking the nation in log.mjs would be a second copy of the same walk.
export function stepNation(match, nation, side, standing, movedOut = null) {
  const { moves } = aidStepTargets(match, nation, side, standing);
  const allied = standing !== "hostile";
  for (const site of moves) {
    setOwner(match, site, allied ? side : null);
    recordSiteProvenance(match, site, SITE_TAKEN_BY_AID);
    if (Array.isArray(movedOut)) movedOut.push({ id: site.id ?? null, name: site.name ?? null });
  }
  return moves.length;
}

// PB-226: which city an aid is aimed at, or the sentence that says why it was refused.
// `target` is the cell the page sent (`{op:"tool", tool:"aid", to:{x,y}}`), and the wire has
// carried it all along - only this tool ignored it. A target-less call is refused rather than
// falling back to a hidden policy: the manual's rule is that the player selects the city.
// Nothing here refuses a neutral city: manual L986-987 makes one a legal target (PB-226b).
function aidTarget(match, side, target) {
  if (!target || target.x === undefined || target.y === undefined) return { error: AID_NEEDS_CITY };
  const x = Number(target.x);
  const y = Number(target.y);
  // The board wraps in x and is fixed in y (the same bound the nuke uses), so a cell that is not
  // on the map is refused here instead of being searched for and reported as an empty cell.
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || y > 135) {
    return { error: AID_OFF_MAP };
  }
  const site = siteAtCell(match.sites, x, y);
  // PB-546: a levelled city keeps its row, so "is it still a city" needs the cleared-type test.
  if (!site || site.kind !== "city" || site.type === 0) return { error: AID_NO_CITY };
  if (site.owner === side) return { error: AID_OWN_CITY };
  // PB-228 (PM 8872 §2b): an incomplete capital set cannot say what home ground is, so the tool
  // refuses rather than guess. Above charge(), like every other refusal here.
  if (!homeSetComplete(match)) return { error: AID_HOME_UNKNOWN };
  // PB-227: the opponent's home country is closed to aid whatever the city's owner is, so this sits
  // before the turn and above charge() - a refused aid costs 0.
  const home = homeCountries(match, side === "blue" ? "red" : "blue");
  const country = site.country_id;
  if (home && country !== undefined && country !== null && home.has(Number(country))) {
    return { error: AID_HOME_COUNTRY };
  }
  // PB-228: the pick names the CITY and the gift accrues to its NATION; which step that gift buys
  // (hostile -> neutral, neutral -> allied) is decided in useTool, against the ledger, so a refused
  // pick here costs nothing and banks nothing.
  return { site };
}

// PB-200: the cease fire on the table, as one seat reads it. Null when nobody has offered one.
// `yours` and `canAnswer` are the seat's own two facts: an offer is answered by the OTHER side, and
// a seat that offered it waits. The page draws its buttons from this, never from its own copy.
export function ceasefireOf(match, side) {
  const truce = match && match.ceasefire && typeof match.ceasefire === "object" ? match.ceasefire : null;
  if (!truce || typeof truce.status !== "string") return null;
  const by = truce.by === "blue" || truce.by === "red" ? truce.by : null;
  return {
    status: truce.status,
    by,
    round: Number.isInteger(truce.round) ? truce.round : null,
    answeredRound: Number.isInteger(truce.answeredRound) ? truce.answeredRound : null,
    yours: by !== null && by === side,
    canAnswer: truce.status === "pending" && by !== null && by !== side,
  };
}

// PB-200 AC1-AC3: the opponent's answer. Only the side that did NOT offer can answer, and only
// while the offer is pending. An accept is NOT an end - the manual (p.31) makes a cease fire a
// condition the war can leave again ("either player can start the war"); a decline runs the war on.
// The caller owns the clock, the note and the sockets - this function only writes the match.
export function answerCeasefire(match, side, accept) {
  if (!match) return { error: "There is no match." };
  if (!["blue", "red"].includes(side)) return { error: "Unknown side: " + side + "." };
  if (match.over) return { error: "The match is over." };
  const read = ceasefireOf(match, side);
  if (!read || read.status !== "pending") return { error: "There is no cease fire on the table." };
  if (read.yours) return { error: "You proposed it; your opponent answers it." };
  const round = Number(match.round) || 0;
  match.ceasefire.status = accept ? "accepted" : "declined";
  match.ceasefire.answeredRound = round;
  if (!accept) {
    return { ok: true, accepted: false, events: [{ type: "ceasefire_declined", side, by: read.by, round, note: CEASEFIRE_DECLINED_NOTE }] };
  }
  // PB-245: the war does not end here. p.31 makes an accepted cease fire a CONDITION the war can
  // leave again ("either player can start the war"), and the original's two-valued flag
  // (DS:0xc34e) is why `over` and `winner` stay exactly as they were. The film seam keys on a
  // transition to `over`, so it correctly stays shut for this event.
  const peace = enterPeace(match, read.by, round);
  return {
    ok: true,
    accepted: true,
    // PB-507: the window is a real-time count. A cease fire agreed during a war carries no
    // mandatory units (the seed is armed once, when the scenario is dealt), so this pair reads
    // zero and war may resume at once - which is the card's "never re-arm".
    peace: { active: peace.active, since: peace.since, units: peace.units },
    events: [{ type: "ceasefire_accepted", side, by: read.by, round, note: CEASEFIRE_NOTE }],
  };
}

// One tool use. Returns { ok, events } or { error }.
export function useTool(match, side, tool, target) {
  if (!match) return { error: "There is no match." };
  if (match.over) return { error: "The match is over." };
  const name = String(tool || "");
  if (!TOOLS.includes(name)) return { error: "No such tool: " + (name || "(none)") + "." };
  if (!["blue", "red"].includes(side)) return { error: "Unknown side: " + side + "." };
  if (!eraHas(match.era, name)) {
    // PB-523: a hand-made POST can name a tool the era's bar never shows, and this is the gate that
    // stops it - above every aim test in this function and above charge(), so nothing is spent on
    // any path below. For the nuke the refusal is the archive's own sentence rather than a port
    // line about the menu: a player who sends tool=nuke into 1942 reads what a refused launch
    // reads anywhere else ("A nuke is refused."), which is also what nukeStatus says when the
    // config has the nuke off. The other late tools keep the era sentence, unchanged.
    if (name === "nuke") return { error: NUKE_NOTE };
    return { error: `${name} is not in this era.` };
  }

  const round = Number(match.round) || 0;
  const events = [];

  // PB-224: the intel scan stays a tool; the satellite's reveal is the PIECE's now (satellite.mjs)
  // and is not reachable through this door. A call that still names "satellite" is refused by the
  // TOOLS membership check above, so there is no second, worldwide reveal left in the kit.
  if (name === "intel") {
    const shown = (match.pieces || []).filter((piece) => piece && piece.side !== side);
    if (shown.length === 0) return { error: "There is nothing to reveal." };
    const paid = charge(match, side, name);
    if (paid.error) return paid;
    for (const piece of shown) {
      piece.revealedRound = round;
      // PB-404: the door this stamp came through. view.mjs cannot tell an intel stamp from a
      // satellite one by the round alone (both write `revealedRound`), so the producer says so.
      piece.revealedBy = "intel";
    }
    // PB-158: the reveal is the bar's, so the pass is armed on the server at the same instant.
    // `view.forSeat` then sends only the pieces whose column the bar covers, and stops sending
    // them once the trailing edge has passed (no lingering: Q51).
    beginScan(match, side, Date.now(), round);
    events.push({
      type: "intel",
      side,
      round,
      reveals: shown.length,
      cost: paid.price,
      note: intelNote(paid.price),
    });
    // Intel tells the opponent it was read.
    events.push({ type: "intel_seen", side: side === "blue" ? "red" : "blue", by: side, round });
    return { ok: true, events };
  }

  if (name === "aid") {
    // PB-226: the player names the city (Manual L382 + p.30, "select a city within the nation you
    // wish to sway"). The archive's stand-in picked the lowest-id enemy city, which ignored the
    // target the wire already carried (`lobby.mjs` passes `message.to`) and turned a city nobody
    // chose. Every refusal sits above `charge()`, so a refused aid costs 0.
    const picked = aidTarget(match, side, target);
    if (picked.error) return picked;
    const city = picked.site;
    // PB-374 H2/PM 10873 §5: with standing read over the targetable cities the enemy does NOT hold,
    // a nation whose every reachable city is already the payer's reads allied - and the only pick
    // left there is the enemy's foothold, which aid cannot take (p.31's "remainder"; retake it by
    // force). A gift in that state would charge and move nothing, so it is refused above the charge.
    const nation = nationOf(match, city);
    const standing = nationStanding(match, nation, side);
    if (standing === "allied") return { error: AID_ALREADY_ALLIED };
    // PB-374 R1 (PM 10881 §b): the zero-move refusal, above charge(). A step that would unseat no
    // city - every reachable enemy city was taken by force - is refused here: it costs 0, banks
    // nothing and announces nothing. Without this the gift charged, said the nation "has gone
    // neutral", left the board untouched and could be repeated forever (frodo's probe on 16f03f1).
    const step = aidStepTargets(match, nation, side, standing);
    if (step.moves.length === 0) {
      return { error: step.held > 0 ? AID_FORCE_HELD : AID_NOTHING_TO_SWAY };
    }
    const paid = charge(match, side, name);
    if (paid.error) return paid;
    const from = city.owner;
    // PB-228: the gift buys a step for the nation the picked city stands in, not a flip of that one
    // city. `giftsNeeded` scales with the nation's city count, so a nation with more cities takes
    // more gifts; one gift buys one step, and a step moves the nation's REMAINDER - the cities
    // still within aid's reach - never the opponent's home ground (PB-374 H1) and, in the broken-
    // neutral case, never the city the enemy took (p.31's "remainder", PM 10873 §5).
    // PB-374 (f): a nation whose neutrality the OTHER side broke (manual p.31) is priced off
    // `loyalty.swayGifts` instead of its reachable city count; the capturer pays the ordinary price.
    // PB-374 H1/H3: the ordinary price counts targetableCities - the nation minus the opponent's
    // declared home ground - never the raw city list.
    const sway = nationSway(match, nation, side);
    const needed = sway ? swayGifts() : giftsNeeded(match, nation, side);
    const ledger = aidLedger(match, side);
    // PB-228 §3: a gift from the other side to the same nation cancels ONE of the payer's banked
    // gifts BEFORE this gift builds its own. The manual states the negation (p.30) and never says
    // how it works, so one-for-one is a STAND-IN (`counterAid`, config `loyalty.counterAid`).
    const rival = side === "blue" ? "red" : "blue";
    const rivalLedger = aidLedger(match, rival);
    const rivalBanked = Number(rivalLedger[nation.key]) || 0;
    const cancelled = counterAid() && rivalBanked > 0 ? 1 : 0;
    if (cancelled) rivalLedger[nation.key] = rivalBanked - cancelled;
    const spent = (Number(ledger[nation.key]) || 0) + 1;
    let turned = null;
    let movedCities = 0;
    const moved = [];
    if (spent >= needed) {
      turned = standing === "hostile" ? "neutral" : "allied";
      movedCities = stepNation(match, nation, side, standing, moved);
      ledger[nation.key] = 0;
      // PB-374 (f): an allied step ends the broken-neutral window whoever took it - the nation is
      // no longer a neutral country with a foothold in it, so the discount must not linger.
      if (turned === "allied") clearNationSway(match, nation);
    } else {
      ledger[nation.key] = spent;
    }
    // PM 10873 §6: the payer holds a city in this nation (the (f) shape's other half), so the
    // sentence must not claim the whole nation "has gone neutral" when only the remainder moved.
    const payerHeld = nation.cities.filter((site) => site.owner === side).length;
    events.push({
      type: "aid", side, site: city.id, name: city.name, x: city.x, y: city.y, from, round,
      cost: paid.price, country: nation.country, stance: standing, turned,
      gifts: Number(ledger[nation.key]) || 0, spent, needed,
      // `cities` is what actually MOVED in this gift (PM 10873 §6); `nationCities` is the nation's
      // size, which is what the announce cut reads (PB-236), so the two questions stay separate.
      cities: movedCities, nationCities: nation.cities.length,
      // PB-483: the names of the cities that moved, in the walk's row order. The log picks the picked
      // city out of this list when it moved, so a seat that reads one line reads the city it chose.
      moved,
      cancelled, cancelledSide: cancelled ? rival : null, rivalBanked,
      // PB-374 (f): the event carries whether this gift was priced by a broken neutrality and who
      // broke it, so the log and a leg can read the rule instead of inferring it from `needed`.
      sway: Boolean(sway), swayBy: sway ? sway.by : null,
      note: aidNote(city.name, nation, turned, spent, needed, cancelled, Boolean(sway), payerHeld, movedCities),
    });
    return { ok: true, events };
  }

  if (name === "ceasefire") {
    // PB-200: a PROPOSAL, not an ending. The opponent answers it (answerCeasefire), and the war
    // runs on until they do. One offer at a time: a second click while one is pending is refused
    // rather than queued, so there is never a stack of offers to answer.
    const open = ceasefireOf(match, side);
    if (open && open.status === "pending") {
      return { error: open.yours ? "Your cease fire is already with your opponent." : "A cease fire is already on the table; answer it." };
    }
    match.ceasefire = { by: side, round, status: "pending", answeredRound: null };
    events.push({ type: "ceasefire_proposed", side, round, note: CEASEFIRE_PROPOSED_NOTE });
    return { ok: true, events };
  }

  if (name === "nuke") {
    // PB-516: the exe's refusal order is home country (0xDB) -> capital shield (0xDC) -> lead count
    // (0x146e): FUN_2dfc_0d6e, decompiled.c 25330-25346. Both aim refusals come out of nukeTarget, so
    // the lead check sits BELOW it - with a full lead, a shield and home ground all true the seat
    // reads the home sentence, and with a full lead and a shield it reads the shield. Nothing is
    // charged on any path: charge() is still below both.
    // PB-230: the refusals, all above the charge and each with its own sentence - the capital shield
    // (ABM, DECODED in PB-514: squared tile distance < 0x19 from any capital, either side's), the
    // firer's OWN home country ("even if it's been invaded"), and the two above. A refused aim
    // costs 0 and banks nothing.
    const aim = nukeTarget(match, side, target);
    // PB-242: a refusal carries WHY it refused (no region / no site row / no country byte) and, for a
    // cell the territory map leaves unassigned, whether the ground was water or land. The sentence
    // alone says "did not resolve"; a player aiming at a lake and a player aiming at land both need
    // to be told which one they hit, so the fields ride with the error.
    if (aim.error) {
      return { error: aim.error, country: aim.country, name: aim.name, reason: aim.reason ?? null, terrain: aim.terrain ?? null };
    }
    const status = nukeStatus(match, side);
    if (!status.allowed) return { error: status.reason };
    const at = aim.cell;
    const paid = charge(match, side, name);
    if (paid.error) return paid;
    const strike = nukeStrike(match, side, at);
    // The aim already proved the cell and the radius, so this is a guard, not a path: a charge that
    // bought no strike is refunded rather than kept.
    if (strike.error) {
      const seat = match.sides && match.sides[side];
      if (seat && Number.isFinite(seat.cash)) seat.cash += paid.price;
      return { error: strike.error };
    }
    const mine = launchedBy(match, side);
    mine.fired = Number(mine.fired || 0) + 1;
    // FUN_1eb5_0eae: one global count, incremented by the detonation itself, whatever the side.
    const state = nukeState(match);
    state.detonated = Number(state.detonated || 0) + 1;
    const detonated = state.detonated;
    // PB-230: the board changes now. Both sides' units inside the square are gone, the cities,
    // bases and oil fields in it are levelled, and every land cell it covered reads wasteland from
    // this round on. Satellites are not in `pieces`, so they are untouched by construction.
    for (const lost of strike.pieces) {
      events.push({
        type: "destroyed", side: lost.side, pieceId: lost.id, kind: lost.kind, by: "nuke",
        x: lost.x, y: lost.y, strength: 0, round, note: "Nuke.",
      });
    }
    events.push({
      type: "nuke", side, x: at.x, y: at.y, round, launched: mine.fired, detonated, cost: paid.price,
      radius: strike.radius, blastDist2: strike.dist2, killed: strike.pieces, sites: strike.sites.map((site) => ({
        id: site.id, kind: site.kind, name: site.name || null, x: site.x, y: site.y, owner: site.owner || null,
      })),
      wasteland: strike.wasteland,
      // PB-537 R2: the exe's cosmetic flash pass, on the event so the page can paint it for one frame
      // without asking the server for anything. Cells and kinds only; nothing here is state.
      flash: strike.flash,
      note: nukeNote(strike),
    });
    // PB-233: the manual's p.30 after-effects. shiftAttitude reads the ground the blast actually
    // covered (`blastCountries`), not the aim cell, because the manual's subject THERE is "the
    // attacked country". The city switch does not: PB-384 made it worldwide, so `countries` is only
    // the record of what the blast touched and never narrows the eligible set.
    // The attitude move is FUN_1eb5_0eae 12133-12166; the city switch is the manual's sentence with
    // STAND-IN counts. The manual's third sentence (production down 25 per cent or more) is the
    // decoded 5n gate, logged in economy.pay with the cities it skipped - no cut is applied here.
    const countries = blastCountries(match, at, strike.dist2, strike.sites);
    // PB-555 s2: the recorder writes the packed cell word first (1eb5:0ee9-0efd), the site walk
    // leaves the slot the bias reads (1eb5:0fd6), and the country pass walks all 38 countries and
    // skips the two belligerents (1eb5:1269/126f). `countries` above is the blast record only - the
    // archive's attitude pass is world-wide, and the city switch below keeps reading it.
    recordBoom(match, at);
    const loyalty = sweepLoyalty(match, { slot: sweepSlot(match, at) });
    const moved = loyalty.moved;
    if (moved.length) {
      const names = moved.map((row) => countryName(row.country) || ("country " + row.country));
      events.push({
        type: "nuke_attitude", side, round, detonated, moved,
        skipped: loyalty.skipped, bias: loyalty.bias, scope: "roster", weights: loyalty.weights,
        // PM 13054: carry the codec statement on the event. `encode.draw`/`encode.ladder` are
        // "unencoded" and `verified` is false because the exe's `d7e[i] < local_a` draw and the
        // 20 x popcount ladder are UNVERIFIED (aftermath.mjs header); `fixedMoved` of `eligible`
        // is therefore a deterministic count, not a reproduction of the archive's own spread.
        encode: loyalty.encode,
        ...(loyalty.gap ? { gap: loyalty.gap } : {}),
        note: `World opinion turned against the launch: ${names.join(", ")}.`,
      });
    }
    const cities = strike.sites.filter((site) => String(site.kind) === "city").length;
    const losses = strike.pieces.filter((piece) => piece && piece.side === side).length;
    const switched = switchCities(match, side, countries, { struckCities: cities, friendlyLosses: losses });
    if (switched.wanted > 0) {
      const names = switched.switched.map((row) => row.name || (row.x + "," + row.y));
      events.push({
        type: "nuke_switch", side, round, detonated,
        roll: switched.roll, chance: switched.chance, first: switched.first,
        wanted: switched.wanted, switched: switched.switched,
        note: names.length
          ? `${names.length} ${names.length === 1 ? "city" : "cities"} switched after the strike: ${names.join(", ")}.`
          // PB-384: with the blast-country filter gone this branch fires when wanted>0 and NO city
          // in the world can be swayed. There are exactly two world reasons for that: every city
          // is already enemy-held, or the city carries no country_id (the switch needs a nation to
          // hand a city to). The sentence names both; "the nations it hit" was the old restriction
          // talking and is false for every input that can still reach here. a2(vii) pins the text
          // and one arm per reason.
          : "The strike turned no city: every city in the world is already held by the enemy or has no nation to turn.",
      });
    }
    // The manual's "25 per cent or more" is the 5n gate itself (frodo 8983 §4): the gate's skip is
    // logged in economy.pay with the cities it took. There is no second, multiplying effect here.
    // From 5, a warning. Both seats read it: the count is global, not the launcher's business.
    if (detonated >= warnFrom()) {
      events.push({
        type: "nuke_warning", side: null, round, detonated,
        note: `${detonated} detonations. Nuclear winter can end the war from ${winterFrom()}.`,
      });
    }
    // From 10, winter if rnd(100) < 100 / (20 - n). The game ends as a loss for BOTH sides: no
    // winner is recorded, because neither side survives the sky.
    if (detonated >= winterFrom()) {
      const roll = nukeRoll(match);
      const chance = winterChancePercent(detonated);
      if (roll < chance) {
        match.over = true;
        match.clock = "held";
        match.winner = null;
        match.winReason = { kind: "nuclear_winter", side: null, detonated, round, chance, roll };
        events.push({
          type: "nuclear_winter", side: null, round, detonated, roll, chance,
          note: "Nuclear winter. Neither side goes on.",
        });
      }
    }
    return { ok: true, events };
  }

  return { error: `${name} is not a tool this module runs.` };
}