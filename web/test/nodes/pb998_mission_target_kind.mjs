// PB-998: the air-mission TARGET-NIBBLE resolver, missionTargetKind (web/server/air.mjs), is the
// seam. A strike or a bombing run reads the kind of whatever sits on the clicked cell - the enemy
// piece for a strike, the site for a bomb - and hands it to the resolver, which turns that kind into
// the 0x906 type nibble that tilts the mission's odds. Manual printed p.25: an air strike targets
// "an enemy unit (land or air)"; a bombing run targets "an unoccupied enemy city, base, or oil
// field"; and the chance of failure "is increased when attacking enemy cruisers or carriers" - the
// +10 that nibble 8 (cruiser) and 9 (carrier) carry over the 7 a submarine takes.
//
// Why this seam and not the odds: pb468_air_fail grades the resolver's arithmetic (local_a, the
// dogfight bands, the strict compare) by calling resolveAirMission with the kind handed in, and
// pb157_bomb grades what a bombing run costs the defender; neither drives sendMission's own click,
// so neither reads the kind missionTargetKind pulls off the cell. The sortie's oil bill
// (fuel.airMission = 20) is pinned by t033_oil and pb178_bomb_radius, and the airstrip berth set by
// pb990_airstrip_kind_set. What is left dark is the selection itself: which object's kind the click
// resolves to, and which object wins when two sit on the cell.
//
// Measured darkness (this card's probe, log
// /mnt/nas/host-ops/openchq/pb998/corroboration.txt): five selection mutants run against the 37 air
// pins that import air.mjs and are runnable under _only.mjs produced ZERO new reactions, so no
// existing arm reads this selection. Five further pins are red at baseline for ctx / OPENCHQ_DATA
// reasons unrelated to the seam (paradrop and layers pins that never call missionTargetKind) and
// are excluded from the reaction count; air.mjs md5 85631b35d15abcb63d741dd8a7dab5e7 pre==restored.
//
// Eight arms. Each drives the real sendMission and reads the LAUNCH event's own nibble and local_a,
// so the graded value is the one the client payload carries, not a resolver argument:
//   (pb998-cruiser-nibble-eight)   a strike on a cruiser reads nibble 8, local_a 20 (the +10)
//   (pb998-carrier-nibble-nine)    a strike on a carrier reads nibble 9, local_a 20 (the +10)
//   (pb998-submarine-nibble-seven) a submarine reads nibble 7 and takes no bonus (the 7/8 edge)
//   (pb998-infantry-nibble-one)    an infantry reads nibble 1, local_a 10
//   (pb998-tank-nibble-two)        a tank reads nibble 2, local_a 10
//   (pb998-x-wrap-target)          a target one cell past the map's x seam still finds its piece
//   (pb998-enemy-only-filter)      a friendly aircraft stacked on the cell is not the target
//   (pb998-piece-beats-site)       a unit standing on an enemy city is targeted, not the city
//
// The fixtures deal real matches through the production sendMission; the oil door is sidestepped by
// the 1942 era (a free era, so no reserve bill) and every target sits inside the restricted radius.
import { sendMission } from "../../server/air.mjs";

export const name = "pb998_mission_target_kind";

const SITE = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };
const WEST = { id: "west", name: "West", kind: "city", owner: "blue", x: 2, y: 44 };
const AT = { x: 82, y: 46 };

function plane(id, side, x, y) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, strength: 100 };
}
function hull(id, side, kind, x, y) {
  const sea = kind === "submarine" || kind === "cruiser" || kind === "carrier" || kind === "destroyer";
  return { id, side, kind, x, y, domain: sea ? "sea" : "ground", strength: 100, path: [], pace: 1 };
}
function match(pieces, sites) {
  return { round: 1, pieces, sites: sites || [SITE], capitals: {}, sides: {}, era: "1942" };
}

// Drive one strike and return the launch event's [nibble, local_a] - the pair the client reads.
function strikeOdds(m, target) {
  const res = sendMission(m, "blue", "p1", "strike", target);
  if (!res || !res.ok) throw new Error("the strike was refused: " + (res && res.error));
  const launch = (res.events || []).find((event) => event && event.type === "strike");
  if (!launch) throw new Error("the strike pushed no launch event");
  return [launch.nibble, launch.localA];
}

export async function run() {
  const failures = [];
  function arm(id, fn) {
    try {
      fn();
    } catch (err) {
      failures.push("(" + id + ") " + (err && err.message ? err.message : String(err)));
    }
  }
  function eq(what, actual, expected) {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) throw new Error(what + ": " + a + " !== " + b);
  }

  // (a)+(b) the manual's cruisers-and-carriers edge: the two kinds that take the +10.
  arm("pb998-cruiser-nibble-eight", () => {
    const m = match([plane("p1", "blue", 80, 44), hull("t1", "red", "cruiser", AT.x, AT.y)]);
    eq("a strike on a cruiser", strikeOdds(m, AT), [8, 20]);
  });
  arm("pb998-carrier-nibble-nine", () => {
    const m = match([plane("p1", "blue", 80, 44), hull("t1", "red", "carrier", AT.x, AT.y)]);
    eq("a strike on a carrier", strikeOdds(m, AT), [9, 20]);
  });

  // (c) the 7/8 edge: a submarine is a sea target that takes NOTHING, the boundary the +10 sits on.
  arm("pb998-submarine-nibble-seven", () => {
    const m = match([plane("p1", "blue", 80, 44), hull("t1", "red", "submarine", AT.x, AT.y)]);
    eq("a strike on a submarine", strikeOdds(m, AT), [7, 10]);
  });

  // (d)+(e) the land kinds below the edge.
  arm("pb998-infantry-nibble-one", () => {
    const m = match([plane("p1", "blue", 80, 44), hull("t1", "red", "infantry", AT.x, AT.y)]);
    eq("a strike on an infantry", strikeOdds(m, AT), [1, 10]);
  });
  arm("pb998-tank-nibble-two", () => {
    const m = match([plane("p1", "blue", 80, 44), hull("t1", "red", "tank", AT.x, AT.y)]);
    eq("a strike on a tank", strikeOdds(m, AT), [2, 10]);
  });

  // (f) the map's x seam: a target one cell past the east edge (322 == 2) still finds its piece.
  arm("pb998-x-wrap-target", () => {
    const m = match([plane("p1", "blue", 318, 44), hull("t1", "red", "cruiser", 2, 46)], [WEST]);
    eq("a strike across the x seam", strikeOdds(m, { x: 322, y: 46 }), [8, 20]);
  });

  // (g) the enemy-only filter: a friendly aircraft stacked on the cell (air layer, first in the
  // list) must not become the target - the enemy tank under it does.
  arm("pb998-enemy-only-filter", () => {
    const m = match([plane("p1", "blue", 80, 44), plane("fa1", "blue", AT.x, AT.y),
      hull("t1", "red", "tank", AT.x, AT.y)]);
    eq("a strike on a cell a friendly aircraft sits on", strikeOdds(m, AT), [2, 10]);
  });

  // (h) piece over site: a unit standing on an enemy city is the strike's target, not the city.
  arm("pb998-piece-beats-site", () => {
    const redCity = { id: "rc", name: "Red City", kind: "city", owner: "red", x: AT.x, y: AT.y };
    const m = match([plane("p1", "blue", 80, 44), hull("t1", "red", "infantry", AT.x, AT.y)],
      [SITE, redCity]);
    eq("a strike on a unit standing on an enemy city", strikeOdds(m, AT), [1, 10]);
  });

  if (failures.length) {
    throw new Error("pb998 red arms: " + failures.join(" | "));
  }
}
