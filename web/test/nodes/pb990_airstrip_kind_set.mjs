// PB-990: the airstrip KIND SET and what its two "oil field" shapes decide. AIRSTRIP_KINDS
// (air.mjs:104) = {city, capital, base, facility}; isAirStrip (:106-107) is the one predicate the
// three basing readers share: baseFor's strip filter (:242, briefing base/canFly AND sendMission's
// no-base door :909) and transferPlane's siteOk (:458, the berth acceptance/refusal).
//
// WHAT IS ALREADY PINNED (cite, not re-pin): the city kind (t021/pb290/pb402 capture-side air loss),
// the capital kind (pb911, whose M-1 drops "capital" and asserts the membership), baseFor's SEARCH
// RULE on base-kind fixtures (pb325 arms a-f - own cell, nearest, x-wrap, tie, enemy-never,
// carrier-last, none-in-reach; no battery), the berth DOORS (pb975_air_berth_doors, unmerged nas
// sibling: water/enemy refusal, carrier berth + carrier-as-base acceptance, no-base refusal), the
// transfer NOTE (pb244), the transfer charge (pb526), the site-berth naming (pb528), the
// loaded-transfer + carrier-based refusals (pb296a/pb296b/pb540/pb542/pb554/pb876), the carrierBased
// briefing flag (pb954), costs/inactive/CAP-add (pb293 + air_missions), the war gate (pb491),
// peacetime transfer (pb245), garrison (pb687), transfer state clear (pb971), the bombing family
// (pb157/pb178/pb478/pb951) and the interception family (pb468/pb576/pb598/pb474). pb975's census
// recorded the base+facility entries as "measured census ground for a future card, not graded on
// this one" - THIS is that card, and the membership of those two entries is dark on both remotes.
//
// THE TWO OIL-FIELD SHAPES the set decides (world.json, measured at cut time):
//   - sites ids 64-83, kind "facility", era-table type 5: PB-153 - these ARE the original's oil
//     fields (sitetype.mjs:16, isOilField = siteTypeOf === 5). isAirStrip("facility") = TRUE.
//   - the wells sketch rows (Permian Basin, Baku, ...), kind "oilfield", NO type: sitetype.mjs's
//     header - "world.json's oilfield/well rows are a hand-placed sketch and are NOT oil fields
//     under this rule; they carry no subtype" (type 0). isAirStrip("oilfield") = FALSE.
// The port therefore bases, berths and launches from the original's oil field and refuses the
// sketch well - a player-facing distinction nothing under web/test pins at base.
//
// MANUAL (verified against the 70-page edition; 71-page pdftotext extract, page = form-feed split):
//   p.22 Moving Air Power: "Air units may only be transferred to cities, bases, and aircraft
//        carriers." - oil fields are NOT in the transfer list.
//   p.23 Strength/Repair: "A unit can recover strength by remaining in a friendly city, base, or
//        oil field." - the manual names oil fields as a REPAIR class, distinct from cities/bases;
//        it never names them as air berths.
//   p.25: strike targets include "enemy city, base, or oil field space"; the "restricted air
//        radius"; a unit "remains at its original base" (pb325's basis).
// TENSION, stated on this pin's face (PB-536/pb988-arm-D lineage): the shipped code treats the
// type-5 facility as an airstrip at all three readers; the printed p.22/p.25 berth wording does not
// name oil fields. NO ledger mark is raised: the tension is documented by pb975's census note,
// pb325's port-decision header (its open-question citation is an EXISTING ledger hit - the same
// fact, not a new claim) and this census; a mark would mint a ledger row for a fact already
// stated, and this guard deliberately keeps the scanned tokens out of its text so the ledger stays
// at its base counts (the pb989 shape). ARCHIVE NOTE: PB-526's own measurement (config
// air.transferRoundsSource) describes the exe's transfer FUN_1ac5_09c4 as validating owner and
// own-side site (FUN_1ac5_0968(10,0,3)) and names NO kind test; the kind set is the port-side
// reading of the printed sentence, and whether the original's site resolution accepted a type-5
// field cell is NOT verified against the archive (pb325's header carries the same open question;
// its ledger citation is the existing hit). This pin freezes the PORT's measured behavior so a
// later RE pass changes it deliberately, not silently.
//
// Arms (each failure names its arm):
//   pb990-facility-cell-is-the-base      a plane standing on a friendly facility cell (type 5),
//                                        no other strip in reach, is briefed from that cell.
//   pb990-facility-cell-is-a-berth       an unloaded transfer onto the friendly facility cell is
//                                        accepted, lands on it, and the event names the field.
//   pb990-mission-launches-from-facility a CAP (patrol - no rolls, deterministic) from a
//                                        facility-only base is not refused at the no-base door.
//   pb990-sketch-well-is-no-berth        a transfer onto a friendly type-0 "oilfield" sketch row
//                                        is refused with the exact generic berth sentence.
//   pb990-sketch-well-is-no-base         a plane on a sketch-well cell with a real strip in reach
//                                        is briefed from the strip, never the well cell.
import { airBriefing, sendMission, transferPlane } from "../../server/air.mjs";
import { rules } from "../../server/rules.mjs";

export const name = "pb990_airstrip_kind_set";

const CELL_W = 320;

function plane(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "aircraft", x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0,
  };
}
// The era table writes `type`; PB-153's fields are type 5. The sketch well rows carry no type at
// all (sitetype.mjs header), which is exactly the shape arm (d)/(e) need.
function site(id, name, kind, owner, x, y, type) {
  return type === undefined ? { id, name, kind, owner, x, y } : { id, name, kind, owner, x, y, type };
}
function matchWith(sites, pieces) {
  return { sites, pieces, era: "1986", round: 0, clock: "running" };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const air = rules().air || {};
  const reach = Number((air.reach || {})["1986"]);
  if (!(reach > 0)) {
    throw new Error("(pb990-fixture) no aircraft reach is configured, so no base can be resolved");
  }
  if (reach < 10) {
    throw new Error("(pb990-fixture) this pin needs a reach of at least 10 to place its cells: " + reach);
  }
  const patrol = Number(air.patrolRounds);
  if (!(patrol > 0)) {
    throw new Error("(pb990-fixture) config carries no patrol cost, so the CAP arm cannot fly");
  }

  // ---- (a) the facility cell IS a base: positional basing on the original's oil field -----------
  {
    const field = site(64, "Baku Field", "facility", "blue", 50, 50, 5); // PB-153: id 64, type 5
    const m = matchWith([field], [plane("p1", "blue", 50, 50)]);
    const brief = airBriefing(m, "blue")[0] || {};
    want(brief.base === "Baku Field", "pb990-facility-cell-is-the-base",
      "a plane standing on its own friendly facility cell (type 5) was briefed from " +
      JSON.stringify(brief.base) + " - the kind set must carry \"facility\"");
    want(brief.canFly === true, "pb990-facility-cell-is-the-base",
      "canFly must be true on a facility cell that is a base; it was " + JSON.stringify(brief.canFly));
  }

  // ---- (b) the facility cell IS a berth: the transfer accepts it and names it -------------------
  {
    const field = site(64, "Baku Field", "facility", "blue", 53, 50, 5);
    const m = matchWith([field], [plane("p2", "blue", 50, 50)]);
    const res = transferPlane(m, "blue", "p2", { x: 53, y: 50 });
    want(Boolean(res && res.ok), "pb990-facility-cell-is-a-berth",
      "an unloaded transfer onto a friendly facility cell was refused: " +
      JSON.stringify(res && res.error));
    want(Boolean(res && res.piece && Number(res.piece.x) === 53 && Number(res.piece.y) === 50),
      "pb990-facility-cell-is-a-berth", "the plane must land on the facility cell");
    const ev = res && Array.isArray(res.events) ? res.events.find((e) => e && e.type === "transfer") : null;
    want(Boolean(ev && ev.to === "Baku Field"), "pb990-facility-cell-is-a-berth",
      "the transfer event must name the facility berth; it was " + JSON.stringify(ev && ev.to));
  }

  // ---- (c) a mission LAUNCHES from a facility-only base: the no-base door reads the same set ----
  {
    const field = site(64, "Baku Field", "facility", "blue", 50, 50, 5);
    const m = matchWith([field], [plane("p3", "blue", 50, 50)]);
    // patrol (CAP): modeFor prices it, the base door reads baseFor, and NO resolver rolls are drawn
    // (resolveAirMission runs for strike/bomb only) - the arm is deterministic.
    const res = sendMission(m, "blue", "p3", "patrol", null);
    want(Boolean(res && res.ok), "pb990-mission-launches-from-facility",
      "a CAP from a facility-only base was refused: " + JSON.stringify(res && res.error) +
      " - the no-base door must read the same kind set");
    const launch = res && Array.isArray(res.events)
      ? res.events.find((e) => e && e.type === "scramble") : null;
    want(Boolean(launch), "pb990-mission-launches-from-facility",
      "the accepted CAP must carry its launch event");
  }

  // ---- (d) the sketch well is NOT a berth: the same door, the same sentence, a different cell ---
  {
    // world.json's wells: kind "oilfield", no type (sitetype.mjs: type 0, "never an oil field").
    const well = { id: 90, name: "Permian Basin", kind: "oilfield", owner: "blue", x: 53, y: 50 };
    const m = matchWith([well], [plane("p4", "blue", 50, 50)]);
    const res = transferPlane(m, "blue", "p4", { x: 53, y: 50 });
    want(Boolean(res && res.error ===
      "Can't transfer there: air units go only to a friendly city, base or carrier."),
      "pb990-sketch-well-is-no-berth",
      "a friendly type-0 oilfield sketch row must be refused with the generic berth sentence; " +
      "the door returned " + JSON.stringify(res && (res.ok ? "accepted" : res.error)));
  }

  // ---- (e) the sketch well is NOT a base: the briefed base is the real strip in reach -----------
  {
    const well = { id: 90, name: "Permian Basin", kind: "oilfield", owner: "blue", x: 50, y: 50 };
    const city = site(10, "London", "city", "blue", 54, 50); // d = 4, inside reach
    const m = matchWith([well, city], [plane("p5", "blue", 50, 50)]);
    const brief = airBriefing(m, "blue")[0] || {};
    want(brief.base === "London", "pb990-sketch-well-is-no-base",
      "a plane standing on a sketch-well cell must be briefed from the nearest real strip " +
      "(London, d=4); the briefed base was " + JSON.stringify(brief.base));
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb990 ok: a plane standing on a friendly type-5 facility cell (PB-153's oil field) " +
    "is briefed from it, a transfer berths there and names it, a CAP launches from the " +
    "facility-only base, and the type-0 \"oilfield\" sketch row is refused as a berth and never " +
    "briefed as a base - the kind set decides all three readers");
}