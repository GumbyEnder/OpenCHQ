// PB-373: the repair cue (manual L700-703: "Each round the unit is in such a space, it recovers some
// of its lost strength... and the message 'Repairs' appears above the unit"; sea units repair only in
// a city's dock spaces; never beyond starting max).
//
// Verified first: the rules half already existed (move.mjs repairStep gains combat.repairPerRound on
// a friendly city/base/oil field, ships on docks only, capped by Math.min(max, ...)), and the state
// word was "repairing" - but the only player-facing cue was that lowercase word inside the badge
// tooltip, and nothing in web/public ever printed the manual's "Repairs".
//
// This arm holds the cue and the two rules the card names:
//   - a damaged piece on a friendly city, base or OIL FIELD gains exactly the config rate;
//   - a SEA unit on a friendly city cell that is not a dock gains nothing (and does not say Repairs);
//   - the bar stops AT the starting maximum, not above it, and a full piece drops the cue;
//   - badgeHoverText carries the manual's word "Repairs" while the bar is rising.
import { openMatch } from "../../server/match.mjs";
import { repair, repairStep, pieceState } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";
import { badgeGroups, badgeHoverText } from "../../public/badges.mjs";

export const name = "pb373_repair_cue";

function unit(id, side, kind, x, y, extra = {}) {
  const domain = extra.domain || (["cruiser", "carrier", "submarine"].includes(kind) ? "sea" : "land");
  return { id, side, domain, kind, x, y, path: [], pace: 1, facing: null, fighting: null, shots: 0, ...extra };
}

function fresh() {
  const match = openMatch("1986", []);
  match.clock = "running";
  match.round = 3;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", owner: "blue" },
    { id: 11, name: "Blue Base", x: 90, y: 40, kind: "base", owner: "blue" },
    // The original's oil field is subtype 5 (sitetype.mjs:39); a synthetic board names its kind and
    // the fallback maps `facility` to 5. Both fields are set so no reader has to guess.
    { id: 14, name: "Blue Field", x: 100, y: 40, kind: "facility", type: 5, owner: "blue" },
    { id: 12, name: "Kiev", x: 180, y: 22, kind: "city", owner: "red" },
    { id: 13, name: "Port", x: 5, y: 5, kind: "docks", owner: "blue" },
  ];
  return match;
}

function hover(piece) {
  return badgeHoverText(badgeGroups([piece], 4)[0]);
}

export async function run(ctx) {
  const { fail } = ctx;
  const cfg = combatRules();
  const max = cfg.maxStrength;
  const rate = cfg.repairPerRound;
  if (!(rate > 0)) fail("pb373: combat.repairPerRound is not positive, so nothing can rise: " + rate);

  const match = fresh();
  const city = unit("blue:infantry:1", "blue", "infantry", 80, 40, { strength: max - 20 });
  const base = unit("blue:tank:1", "blue", "tank", 90, 40, { strength: max - 20 });
  const field = unit("blue:infantry:2", "blue", "infantry", 100, 40, { strength: max - 20 });
  const enemy = unit("blue:infantry:3", "blue", "infantry", 180, 22, { strength: max - 20 });
  const docked = unit("blue:cruiser:1", "blue", "cruiser", 5, 5, { strength: max - 20 });
  // A hull on a friendly CITY cell: legal ground for a port city, but it is not a dock, and manual
  // p.23 hands sea repair to dock spaces only.
  const ashore = unit("blue:cruiser:2", "blue", "cruiser", 80, 40, { strength: max - 20 });
  const whole = unit("blue:infantry:4", "blue", "infantry", 80, 40, { strength: max });
  match.pieces = [city, base, field, enemy, docked, ashore, whole];

  const events = repairStep(match);
  const gained = (piece, want) => {
    if (Math.abs(Number(piece.strength) - want) > 1e-9) {
      fail("pb373: " + piece.id + " reads " + piece.strength + ", expected " + want);
    }
  };

  // --- a friendly city, base and oil field each gain the config rate --------------------
  gained(city, max - 20 + rate);
  if (city.repairing !== true) fail("pb373: a city piece that gained does not carry the repairing state");
  if (!events.some((event) => event.type === "repair_tick" && event.pieceId === city.id && event.amount === rate)) {
    fail("pb373: the city piece gained " + rate + " but emitted no repair_tick carrying that amount");
  }
  gained(base, max - 20 + rate);
  gained(field, max - 20 + rate);
  if (field.repairing !== true) fail("pb373: a type-5 oil field did not repair the piece standing on it");

  // --- the rules that must NOT move: enemy ground, and a hull off a dock ----------------
  gained(enemy, max - 20);
  if (enemy.repairing === true) fail("pb373: a piece repaired while standing on the enemy's city");
  gained(ashore, max - 20);
  if (ashore.repairing === true) fail("pb373: a sea unit on a city cell (not a dock) says repairing");
  if (hover(ashore).includes("Repairs")) fail("pb373: an off-dock hull shows the Repair cue: " + hover(ashore));
  // The order path refuses the same hull, so the cue cannot appear through a click either.
  const refused = repair(match, "blue", ashore.id);
  if (!refused.error) fail("pb373: repair() accepted a hull on a city cell instead of a dock");

  // --- the dock does repair a hull ------------------------------------------------------
  gained(docked, max - 20 + rate);
  if (docked.repairing !== true) fail("pb373: a hull in a friendly dock did not repair");

  // --- the bar stops AT the maximum, and the cue goes when it does ----------------------
  const nearly = unit("blue:infantry:5", "blue", "infantry", 90, 40, { strength: max - 2 });
  const capMatch = fresh();
  capMatch.pieces = [nearly];
  repairStep(capMatch);
  if (Number(nearly.strength) !== max) fail("pb373: a piece at max-2 repaired to " + nearly.strength + ", not " + max);
  if (nearly.repairing === true) fail("pb373: a full-strength piece still carries the repairing state");
  if (hover(nearly).includes("Repairs")) fail("pb373: a full-strength piece still shows the Repair cue: " + hover(nearly));
  for (let i = 0; i < 10; i += 1) repairStep(capMatch);
  if (Number(nearly.strength) > max) fail("pb373: repeated rounds pushed the bar past the maximum: " + nearly.strength);

  // --- the cue itself: the manual's word, on the badge, while the bar is rising ---------
  if (pieceState(city, match) !== "repairing") fail("pb373: the state word is not repairing: " + pieceState(city, match));
  const text = hover(city);
  if (!text.includes("Repairs")) fail("pb373: the badge tooltip does not carry the manual's word: " + JSON.stringify(text));
  if (text.includes("repairing")) fail("pb373: the badge still prints the developer word instead of the manual's: " + JSON.stringify(text));
  // And a healthy piece's tooltip does not carry it.
  if (hover(whole).includes("Repairs")) fail("pb373: an undamaged piece shows the Repair cue: " + JSON.stringify(hover(whole)));
}
