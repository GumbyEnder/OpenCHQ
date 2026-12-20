// Node pin: PB-862 - the capture/militia/repair rows the verify-first survey left unguarded.
//
// Verified first (PM 17705): surveyed pb155_capture, pb290_capture, pb344_capture_vs_doc,
// pb216_militia, pb286_militia_defender, pb288_militia_reach, pb439_repairs, pb447_base_repair,
// pb677_repair_sites and pb852 (its tests/e2e leg grades the 1942 capture+militia LOG rows, not
// the rules), plus pb355_dock_owner, combat_vs_doc s5 (PB-349/PB-356/PB-357) and pb670_meter.
// What they already hold, and what this one adds:
//   * the capture FLIP on a city, base and oil field (pb344; pb290 arm (a) pins the oil-field
//     PERSISTENCE row only), the +2b reward and the 15-round unready (pb155, FUN_1c0d_02ce @
//     1c0d:02ce, decompiled.c 9169/9179-9182, DOSBox re3), the air-strip kill (pb290 arm (b)),
//     the capture wording (pb459). pb862 adds neither: the reward and the unready count are
//     pb155's, cited here and not re-pinned.
//   * militia: the producer/beat/reach shape (pb216, pb286, pb288), the 2-on-enemy / 20-on-unowned
//     pair with neither branch floored and the unowned 20 able to kill (combat_vs_doc s5,
//     PB-349 D11, PB-356), and the kind split - every kind pays the damage, only land kinds are
//     pinned (pb355_dock_owner, PB-355(b), Manual p.24). pb862 adds: the oil field's ABSENCE of
//     militia, which no node grades.
//   * repair: the site rows (own city/base/capital/oil field, ship-in-dock) and the moving,
//     enemy-site and full-strength gates (pb677), the cue and the dock/city-cell split (pb373),
//     the tickMatch wiring (pb439), the real-board base row (pb447), the dry gate (pb670).
//     pb862 adds the two gates no node asserts: the NEUTRAL site and the FIGHTING piece.
//
// Arms (the letter is the mutant battery's contract):
//   (a) capture persistence, city AND base: a land unit that reaches the center takes it, the
//       owner byte survives the capturing unit leaving through two empty rounds, a unit one cell
//       off changes nothing, and only an enemy unit occupying the center reverts it (Manual p.23;
//       the card's "without being destroyed" half is the tick ordering - resolve runs before
//       occupy - not re-graded here). [M-1 bites]
//   (b) an oil field has NO militia defense (Manual p.23, card AC1 "an oil field has no
//       defense"): a piece standing on an enemy-owned facility pays no militia beat and no damage,
//       while the same piece on an enemy city still pays the 2 - the split is by site kind, not
//       by a gate that fires everywhere. [M-2 bites]
//   (c) the repair gates: a NEUTRAL (unowned) site repairs nobody (Manual p.23 names the unit's
//       OWN sites only; the product's gate is site.owner === piece.side), and a unit that is
//       FIGHTING does not repair even on its own city (move.mjs repairStep; T-015 duel
//       measurement, local/t015/duel-original.txt). The own-site, not-fighting, not-moving control
//       keeps both arms honest. The per-round amount is the D-017 stand-in: the control pins the
//       DIRECTION (+rate read through combatRules(), never a literal); pb373/pb439 hold the cap.
//       [M-3, M-4 bite]
//
// Nothing in this module writes to the product: every arm reads what the server does today.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { occupy, seedOwners } from "../../server/economy.mjs";
import { repairStep } from "../../server/move.mjs";
import { resolve } from "../../server/combat.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb862_capture_militia_repair";

function unit(id, side, kind, x, y, extra = {}) {
  const max = combatRules().maxStrength;
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: max, maxStrength: max, meter: 80, ...extra,
  };
}

function opening(era = "1986") {
  const match = warMatch(era, matchSites(era));
  seedOwners(match);
  match.pieces = [];
  match.round = 10;
  return match;
}

const ownerOf = (match, id) => (match.sites.find((site) => site && site.id === id) || {}).owner;
const captures = (events) => (Array.isArray(events) ? events : []).filter((e) => e && e.type === "capture");

export async function run(ctx) {
  const { fail } = ctx;

  // ---- (a) Manual p.23: the capture STICKS - city and base -------------------------------
  {
    const match = opening();
    const city = match.sites.find((site) => site && siteTypeOf(site) === 4 && site.owner === "red");
    const base = match.sites.find((site) => site && siteTypeOf(site) === 3 && site.owner === "red");
    if (!city) fail("(a) the 1986 board must open with a red type-4 city");
    if (!base) fail("(a) the 1986 board must open with a red type-3 base (PB-447: 12 per side)");

    // One row per site class: take, leave, wait, neighbour, retake.
    const row = (site, label, round) => {
      // The occupier takes it.
      match.pieces = [unit("blue:inf:862", "blue", "infantry", site.x, site.y)];
      match.round = round;
      const took = captures(occupy(match)).find((e) => e.site === site.id);
      if (!took) fail("(a) a blue infantry ON the " + label + " " + site.id + " did not take it");
      if (took.side !== "blue" || took.from !== "red" || ownerOf(match, site.id) !== "blue") {
        fail("(a) the " + label + " went " + JSON.stringify({ side: took && took.side, from: took && took.from, owner: ownerOf(match, site.id) })
          + ", expected blue from red");
      }

      // It stays with that side after the unit leaves - two rounds of nobody on it.
      match.pieces = [];
      for (const idle of [round + 1, round + 2]) {
        match.round = idle;
        const events = occupy(match);
        if (ownerOf(match, site.id) !== "blue") {
          fail("(a) the " + label + " left blue on round " + idle + " with no unit on it (owner "
            + ownerOf(match, site.id) + ", events " + JSON.stringify(events.map((e) => e.type)) + ")");
        }
        if (captures(events).length !== 0) {
          fail("(a) an empty " + label + " fired a capture on round " + idle);
        }
      }

      // A unit on an ADJACENT cell still takes nothing: the rule names the unit that OCCUPIES it.
      match.pieces = [unit("red:beside:862", "red", "infantry", site.x + 1, site.y)];
      match.round = round + 3;
      const beside = occupy(match);
      if (ownerOf(match, site.id) !== "blue" || captures(beside).length !== 0) {
        fail("(a) a unit one cell off the " + label + " changed it (owner " + ownerOf(match, site.id)
          + ", events " + JSON.stringify(beside.map((e) => e.type)) + ") - the rule names the occupier");
      }

      // Until an ENEMY unit occupies the center.
      match.pieces = [unit("red:inf:862", "red", "infantry", site.x, site.y)];
      match.round = round + 4;
      const back = captures(occupy(match)).find((e) => e.site === site.id);
      if (!back || back.side !== "red" || back.from !== "blue" || ownerOf(match, site.id) !== "red") {
        fail("(a) a red infantry back on blue's " + label + " did not retake it (owner "
          + ownerOf(match, site.id) + ", event " + JSON.stringify(back || null) + ")");
      }
    };
    row(city, "city", 10);
    row(base, "base", 20);
    console.log("pb862 arm (a) ok at Manual p.23: city " + city.id + " and base " + base.id
      + " blue->red on occupation, blue through two empty rounds, red on retake - the owner byte persists");
  }

  // ---- (b) Manual p.23 / card AC1: an oil field has no militia defense ---------------------
  {
    // Same shape as combat_vs_doc s5's militia match (squat on the site cell, guard out of
    // range): a blue infantry on an enemy-owned oil field (kind facility, type 5).
    const squat = unit("blue:foot:862", "blue", "infantry", 10, 10, { strength: 100 });
    const guard = unit("red:tank:862", "red", "tank", 14, 10);
    const field = [{ id: 31, name: "Field", kind: "facility", owner: "red", x: 10, y: 10 }];
    const events = resolve({ round: 2, pieces: [squat, guard], sites: field });
    const beat = events.find((e) => e && e.militia === true && e.target === squat.id);
    if (beat) {
      fail("(b) an enemy-owned oil field charged the militia: amount " + beat.amount
        + " - the field has no defense (MILITIA_SITES carries city/base/dock/capital only)");
    }
    if (squat.strength !== 100) {
      fail("(b) the squat on the oil field lost strength to something that is not the militia: 100 -> " + squat.strength);
    }

    // The control: the SAME piece on an enemy city still pays the 2 (pb349's pair), so arm (b)
    // grades the site-kind split and not a militia gate that is off everywhere.
    const citySquat = unit("blue:foot:862c", "blue", "infantry", 10, 10, { strength: 100 });
    const cityGuard = unit("red:tank:862c", "red", "tank", 14, 10);
    const cityEvents = resolve({
      round: 2, pieces: [citySquat, cityGuard],
      sites: [{ id: 32, name: "City", kind: "city", owner: "red", x: 10, y: 10 }],
    });
    const cityBeat = cityEvents.find((e) => e && e.militia === true && e.target === citySquat.id);
    if (!cityBeat || cityBeat.amount !== 2) {
      fail("(b) control: the same piece on an enemy city must pay the 2 (9056-9077), got "
        + JSON.stringify(cityBeat ? { amount: cityBeat.amount } : null));
    }
    console.log("pb862 arm (b) ok at Manual p.23: the enemy oil field pays no militia and no damage, "
      + "the enemy city in the same fixture still pays the 2 - the split is the site kind");
  }

  // ---- (c) Manual p.23: the repair gates - neutral ground and a piece under fire ------------
  {
    const rate = combatRules().repairPerRound;
    if (!(rate > 0)) fail("(c) repairPerRound is " + rate + ", so every control row below would pass vacuously");

    // pb677's probe shape: one site, one piece, repairStep called directly.
    const probe = (owner, extra = {}) => {
      const match = {
        round: 3,
        sites: [{ id: 5, name: "Site", kind: "city", x: 10, y: 10, owner }],
        pieces: [{
          id: "blue:probe:862", side: "blue", domain: "land", kind: "infantry",
          x: 10, y: 10, strength: 50, maxStrength: 100, meter: 80,
          path: [], pace: 1, facing: null, fighting: null, ...extra,
        }],
      };
      const events = repairStep(match);
      return { piece: match.pieces[0], strength: match.pieces[0].strength, events };
    };

    // A NEUTRAL (unowned) site repairs nobody: the manual names the unit's OWN sites.
    const neutral = probe(null);
    if (neutral.events.length !== 0) {
      fail("(c) a NEUTRAL (unowned) site repaired the piece standing on it: "
        + neutral.events.length + " repair events, strength 50 -> " + neutral.strength);
    }
    if (neutral.strength !== 50) {
      fail("(c) a NEUTRAL site repaired 50 -> " + neutral.strength + ", expected no repair");
    }

    // A unit that is FIGHTING does not repair, even on its own city (T-015 duel measurement).
    const fighting = probe("blue", { fighting: { round: 2, with: "red:tank:1" } });
    if (fighting.events.length !== 0) {
      fail("(c) a FIGHTING unit on its own city repaired: "
        + fighting.events.length + " repair events, strength 50 -> " + fighting.strength);
    }
    if (fighting.strength !== 50) {
      fail("(c) a FIGHTING unit on its own city repaired 50 -> " + fighting.strength + ", expected no repair");
    }

    // Control: own site, not fighting, not moving - the direction the gates protect.
    const own = probe("blue");
    if (own.events.length !== 1 || own.strength !== 50 + rate || own.piece.repairing !== true) {
      fail("(c) control: resting on an own city must repair once (+rate) with the cue, got "
        + JSON.stringify({ events: own.events.length, strength: own.strength, repairing: own.piece.repairing }));
    }
    console.log("pb862 arm (c) ok at Manual p.23: a neutral site repairs nobody, a fighting unit on its own "
      + "city repairs nothing, the own-site control rises +" + rate + " - direction pinned, the amount is D-017");
  }
}
