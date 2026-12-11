// PB-741 node leg: the film row's whitelist, graded field by field.
//
// What breaks if this node is removed: `history.packMatch` is a WHITELIST, so a field a live match
// object grows is dropped in silence - no red, no log line, and the next card that adds state to the
// match object has no way to know it did not travel. The 734 bounce found one such drop (the seat's
// sighting memory) by accident. This node is the standing arm: it round-trips a mid-war 1942 and a
// mid-war 1986 match through the film packer AND the loader, and fails naming the field.
//
// The rulings and their evidence are in docs/re/PACKMATCH_AUDIT.md. This file is the executable half:
//   (a) 1942: the row carries every field the audit ruled CARRIED, and every one of them reads back
//       the same value after the round trip - the comparison is the whole non-derived set, not a
//       sample, so it fails with the field's own name;
//   (b) 1986: the same over a war that has a live peace object, satellites in orbit, an air stream,
//       a launch ledger and the late-war sway ledger;
//   (c) the FORK door (history.forkPackedMatch -> rooms.unpackMatch), which is the film row's only
//       real consumer: it renames the row's `seed` back to `capitalSeed`, keeps the win condition,
//       keeps both purses in the unit the row declares, and does not reset the purchase serial
//       (`sides.*.bought`) the economy mints piece ids from;
//   (d) the packer's own slot list: a field the audit rules CARRIED and the row does not carry is a
//       red that names it, in both eras.
//
// What this node deliberately does NOT re-assert: the sight-memory arms (a)-(h) of
// pb734_sight_memory.mjs. The 734 file keeps its sight-specific asserts; this one owns the
// "every non-derived field" comparison the card asked for, so the two do not stand up two arm sets
// over the same fact.
//
// Honest limits, printed as one line per era so a later reader can tell "carried and equal" from
// "carried, both null": the war this arm plays produces sight, a capital set, opinion, a strike
// ledger, wasteland, a launch ledger, a sway record and the air stream. It does not reach a foreign
// AID gift or a declined truce, so `aid` and `ceasefire` are slot-graded here and their value arm is
// the mutant's (which drops a POPULATED slot, capitalSet - a mutant that dropped a null one would
// prove nothing).

import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { issueOrder } from "../../server/move.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { forkPackedMatch, packMatch as filmPack } from "../../server/history.mjs";
import { unpackMatch } from "../../server/rooms.mjs";
import { nukeStrike } from "../../server/nukestrike.mjs";
import { recordBoom } from "../../server/aftermath.mjs";
import { airRoll } from "../../server/air.mjs";
import { recordNationSway, useTool } from "../../server/late.mjs";
import { recordSiteProvenance, SITE_TAKEN_BY_FORCE } from "../../server/provenance.mjs";

export const name = "pb741_packmatch_roundtrip";

// Every top-level field the audit rules CARRIED. A field missing from this list is a field the audit
// says the row does not need; the table says why, and the mutant battery grades the other direction.
const CARRIED = [
  "era",
  "sites",
  "pieces",
  "capitals",
  "capitalList",
  "satellites",
  "sides",
  "round",
  "clock",
  "seed",
  "over",
  "winner",
  "winReason",
  "peace",
  "sight",
  "capitalSet",
  "attitude",
  "seen",
  "nukes",
  "airRng",
  "wasteland",
  "late",
  "nationSway",
  "aid",
  "ceasefire",
  "siteProvenance",
  "moneyUnit",
];

// The live field a row slot is a view of, where the names differ. `seed` IS `capitalSeed` under the
// PB-486 name; `moneyUnit` is a constant the row declares (migrate.mjs:14-27), not a match field.
const ROW_TO_MATCH = { seed: "capitalSeed" };

// Slots each era's sample is expected to POPULATE. A null among these is a red: a slot graded against
// null and null proves nothing, and the sample is supposed to reach it.
const EXPECTED = {
  "1942": ["sight", "capitalSet", "attitude", "nukes", "wasteland", "siteProvenance"],
  "1986": ["sight", "capitalSet", "attitude", "nukes", "wasteland", "siteProvenance", "peace", "late", "nationSway", "airRng"],
};

// The comparison's own canon. `undefined` and `null` are the SAME reading everywhere in this
// codebase ("a row with no `sight` reads as nothing remembered", rooms.mjs:214) and JSON cannot carry
// an undefined key at all - a satellite row carries `movedRound: undefined` as its own key and the
// store drops it. So both sides are reduced to material content first (null/undefined entries
// removed, keys sorted) and a REAL loss still shows: a value on one side and null on the other
// leaves the key on one side only.
function material(value) {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map(material);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value)) {
      const inner = material(value[key]);
      if (inner === null) continue;
      out[key] = inner;
    }
    return out;
  }
  return value;
}

function canon(value) {
  const reduced = material(value);
  const walk = (item) => {
    if (Array.isArray(item)) return "[" + item.map(walk).join(",") + "]";
    if (item && typeof item === "object") {
      return "{" + Object.keys(item).sort().map((key) => JSON.stringify(key) + ":" + walk(item[key])).join(",") + "}";
    }
    return JSON.stringify(item === undefined ? null : item);
  };
  return walk(reduced);
}

// One war, played for real: orders every round, then a strike and the late-war ledgers so the row is
// not graded against a match that never grew the state it is supposed to carry.
function war(era, rounds) {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  // 1986 opens in the cold war (p.31) and no round runs until hostilities are declared - the same
  // declaration air.mjs's own node makes.
  if (match.peace && match.peace.active === true) match.peace = { ...match.peace, active: false, coldWar: false };
  for (let i = 0; i < rounds; i += 1) {
    for (const side of ["blue", "red"]) {
      const foe = side === "blue" ? (match.capitals.red || {}) : (match.capitals.blue || {});
      for (const piece of match.pieces || []) {
        if (piece.side !== side) continue;
        if (Array.isArray(piece.path) && piece.path.length) continue;
        issueOrder(match, side, piece.id, Number(foe.x) || 0, Number(foe.y) || 0);
      }
    }
    tickMatch(match);
  }
  return match;
}

// The late-war state, through its own doors only. Returns a list of what the sample reached, so the
// log says which slots are graded by value and which by slot alone.
function seedLateState(match) {
  const reached = [];
  const target = (match.sites || []).find((site) => site && site.owner === "red" && Number.isFinite(Number(site.x)));
  if (target) {
    // A LAUNCH through the tool door (late.mjs:645), which is the one caller that writes the launch
    // ledger, the counter and the wasteland together. A year whose bar has no nuke refuses it, and
    // then the strike's own writer is used so the wasteland slot is still exercised.
    const at = { x: Number(target.x), y: Number(target.y) };
    const launch = useTool(match, "blue", "nuke", at);
    if (launch && launch.ok) {
      reached.push("late");
    } else {
      nukeStrike(match, "blue", at);
      recordBoom(match, at);
    }
    recordSiteProvenance(match, target, SITE_TAKEN_BY_FORCE);
    reached.push("siteProvenance");
  }
  // The sway ledger's own writer (late.mjs:435), on a real city, and a truce proposal on the table
  // (late.mjs:786) - neither needs an opponent to be a match field.
  const city = (match.sites || []).find((site) => site && site.kind === "city");
  if (city) {
    recordNationSway(match, city, "blue", Number(match.round) || 0);
    reached.push("nationSway");
  }
  if (useTool(match, "blue", "ceasefire", null) && match.ceasefire) reached.push("ceasefire");
  // The air stream's own entry point: 1942/1986 openings carry no aircraft, and the slot only needs
  // the stream to have drawn once - which is exactly what a mission would do to it.
  airRoll(match);
  if (match.airRng) reached.push("airRng");
  // One more round so the new state is aged the way the tick ages it, not pasted on afterwards.
  tickMatch(match);
  return reached;
}

// The store's own JSON: a row is text in SQLite, so anything that cannot survive JSON.stringify is a
// field the row never really carried.
function storeRoundTrip(value) {
  return JSON.parse(JSON.stringify(value));
}

export async function run(ctx = {}) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };
  const failures = [];
  const note = (message) => failures.push(message);

  for (const era of ["1942", "1986"]) {
    const match = war(era, 24);
    const reached = seedLateState(match);
    const before = match.round;
    const row = filmPack(match);
    if (!row) { note("pb741: (" + era + ") the packer returned nothing for a live match"); continue; }

    // ---- (d) the row carries every field the audit ruled CARRIED, or it names the one it does not --
    for (const field of CARRIED) {
      if (!Object.prototype.hasOwnProperty.call(row, field)) {
        note("pb741: (" + era + ") the film row does not carry `" + field + "` - the packer is a whitelist and this field has no slot");
      }
    }

    // ---- (a)/(b) every CARRIED field reads back the same value after the round trip --------------
    // `unpackMatch` is the loader both persisted shapes come back through (rooms.mjs:212), so a field
    // the packer carries but the loader cannot rebuild is caught here rather than on a live board.
    const back = unpackMatch(storeRoundTrip(row));
    if (!back) { note("pb741: (" + era + ") the row did not load back into a match"); continue; }
    for (const field of CARRIED) {
      if (field === "capitalList") {
        // Never a live field: it is the view's projection of the set (view.mjs:746), so this arm
        // grades the projection against the row's OWN capital set and the live owners, not against an
        // equality with `match` - there is no match.capitalList to be equal to.
        const sites = new Map((match.sites || []).map((site) => [String(site.id), site]));
        const expect = (match.capitalSet && match.capitalSet.list || []).map((capital) => ({
          siteId: Number(capital.siteId),
          name: String(capital.name || ""),
          owner: (sites.get(String(capital.siteId)) || {}).owner ?? null,
        }));
        if (canon(row.capitalList) !== canon(expect)) {
          note("pb741: (" + era + ") capitalList is not the projection of the row's own capital set: " + canon(row.capitalList));
        }
        continue;
      }
      if (field === "moneyUnit") {
        // A constant the row declares, never a field the match carries: the loader reads it to decide
        // whether a purse is in millions or in the pre-T-001 billions (migrate.mjs:14-27).
        if (row.moneyUnit !== "millions") {
          note("pb741: (" + era + ") the row declares moneyUnit " + canon(row.moneyUnit) + " - a row without the marker is read as whole billions and every purse is scaled x1000 on load");
        }
        continue;
      }
      const live = ROW_TO_MATCH[field] ? match[ROW_TO_MATCH[field]] : match[field];
      if (canon(row[field]) !== canon(live)) {
        note("pb741: (" + era + ") the row changed `" + field + "` while packing: " + canon(row[field]) + ", live " + canon(live));
        continue;
      }
      // `seed` is the one slot whose loader is the FORK (arm c): the plain loader keeps the row's own
      // key, and renaming it back is the fork door's job. It is graded there, against the same object.
      if (field === "seed") continue;
      const loaded = ROW_TO_MATCH[field] ? back[ROW_TO_MATCH[field]] : back[field];
      if (canon(loaded) !== canon(live)) {
        note("pb741: (" + era + ") `" + field + "` did not come back through the loader: " + canon(loaded) + ", was " + canon(live));
      }
    }

    // -- the sample's own honesty: a null among the slots this era should reach is a red -----------
    for (const field of EXPECTED[era]) {
      if (row[field] === null || row[field] === undefined) {
        note("pb741: (" + era + ") `" + field + "` was null in this sample - the war did not produce it, so its slot is ungraded");
      }
    }
    if (era === "1986" && (row.satellites || []).length === 0) {
      note("pb741: (1986) satellites was empty - the opening pair did not survive to the row");
    }
    console.log("pb741: " + era + " doors fired: " + reached.sort().join(", ")
      + " | still null in the row: " + CARRIED.filter((field) => row[field] === null || row[field] === undefined).join(", "));

    // ---- (c) the FORK door: the film row's only real consumer -----------------------------------
    const frame = { round: before, strengths: {}, owners: [] };
    const forked = forkPackedMatch(row, frame);
    if (!forked) { note("pb741: (" + era + ") the fork returned nothing"); continue; }
    if (forked.seed !== row.seed) note("pb741: (" + era + ") the fork dropped the row's seed");
    if (!Number.isInteger(forked.capitalSeed)) {
      note("pb741: (" + era + ") the fork did not rename the row's seed back to capitalSeed - every fork would mint a fresh one in rooms.withCapitalSet");
    } else if (forked.capitalSeed !== match.capitalSeed) {
      note("pb741: (" + era + ") the forked capitalSeed is " + forked.capitalSeed + ", the film's own is " + match.capitalSeed);
    }
    const forkedMatch = unpackMatch(storeRoundTrip(forked));
    if (!forkedMatch) { note("pb741: (" + era + ") the forked row did not load"); continue; }
    if (forkedMatch.capitalSeed !== match.capitalSeed) {
      note("pb741: (" + era + ") the loaded fork streams on seed " + forkedMatch.capitalSeed + ", the film's own is " + match.capitalSeed);
    }
    if (canon(forkedMatch.capitalSet) !== canon(match.capitalSet)) {
      note("pb741: (" + era + ") the fork's win condition is not the film's: " + canon(forkedMatch.capitalSet));
    }
    for (const side of ["blue", "red"]) {
      const live = (match.sides && match.sides[side]) || {};
      const kept = (forkedMatch.sides && forkedMatch.sides[side]) || {};
      if (canon(kept.cash) !== canon(live.cash)) {
        note("pb741: (" + era + ") the fork's " + side + " purse is " + canon(kept.cash) + ", the film says " + canon(live.cash));
      }
      if (canon(kept.bought) !== canon(live.bought)) {
        note("pb741: (" + era + ") the fork reset " + side + ".bought to " + canon(kept.bought) + ", the film says " + canon(live.bought) + " - a purchase id is minted from it");
      }
      if (canon(kept.fuel) !== canon(live.fuel) || canon(kept.dry) !== canon(live.dry)) {
        note("pb741: (" + era + ") the fork flattened " + side + "'s resource stock: " + canon(kept.fuel) + "/" + canon(kept.dry));
      }
    }
    // A fork past round 0 is proof the peace was already over (PB-305) - the one field the fork is
    // allowed to CLEAR, and only in that direction.
    if (before > 0 && forkedMatch.peace && forkedMatch.peace.active === true) {
      note("pb741: (" + era + ") the fork kept a live peace past round 0");
    }
  }

  if (failures.length) fail(failures.join("\n"));
}
