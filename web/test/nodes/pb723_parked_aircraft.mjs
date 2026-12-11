// Node pb723_parked_aircraft — PB-727 (PM 15187 REFILL): the parked-aircraft exemption, graded on
// its own, so `pb676_attrition` can stop printing it as an open question.
//
// The rule (room 15185, PB-723): the original never drains a plane parked on desert, jungle or
// polar, and it does not do so with a kind test. Two readings:
//
//   FUN_1c0d_00b4 @ 1c0d:00b4 (the per-pass terrain/site handler, decompiled.c 9030-9110) reads the
//   kind nibble `0x906 & 0xf` once at :9054 and uses it only in three `bVar1 < 7` gates (:9061,
//   :9073, :9074). There is no `== 9` arm anywhere in the routine - the aircraft branch the manual's
//   "all units" (p.21) would need simply is not there.
//
//   FUN_1ac5_0008 @ 1ac5:0008 (the allocator) keeps THREE pools: kinds <5 live in the 100 unit slots
//   whose kind byte is 0x906+slot, kind 5 (the plane) in the 30 air slots (status 0x1364+slot, berth
//   0x1382+slot, position 0x130a+slot), kinds >5 in the 10 nuke slots at 0xf54. The pass loop at
//   :4507 iterates the 0x906 unit array only, and FUN_1c0d_00b4 reads a piece's position from
//   0x1b6/0x286 - never the air fields.
//
// So the exemption is a RECORD SPLIT: a plane is not in the array the pass walks, and that is why
// the terrain table never reaches it. The port models the split as `layerOf(piece) === "air"`
// (placement.mjs:117: kind "aircraft" OR domain "air"), and `attritionStep` skips that layer.
// This node grades exactly that: the terrain rows that DO drain a ground unit, applied to the air
// layer, emit nothing and move no strength - on all three terrains the DOSBox card named - and the
// land arm of the same terrain still drains and still floors at 20. A kind-based exemption would
// pass the first half and red the layer arms; a domain-only reading reds the kind arm.
//
// What reds here: dropping the `isAircraft` skip (every plane drains), replacing the layer test
// with a kind test only (a plane whose kind is "fighter" would drain), and a floor regression on
// the land arm.

import { attritionStep } from "../../server/move.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb723_parked_aircraft";

const TERRAINS = ["desert", "jungle", "polar"]; // the three the DOSBox card named
const PASSES = 80;

function must(ok, message) {
  if (!ok) throw new Error("node test pb723_parked_aircraft: " + message);
}

function eq(got, want, message) {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error("node test pb723_parked_aircraft: " + message + ": " + a + " !== " + b);
}

// One piece alone on `terrain`, run for `passes` attrition steps. `sites` is empty unless the probe
// asks for a site row; the plane arms ask for an ENEMY city to make the strongest case (the site
// branch is the one that charges the most).
function park(terrain, { side = "red", piece = {}, passes = PASSES, site = null } = {}) {
  const match = {
    round: 1,
    sites: site ? [{ id: 62, name: "Probe", x: 10, y: 10, kind: site.kind || terrain, owner: site.owner }] : [],
    pieces: [{ id: "probe:1", side, x: 10, y: 10, strength: 100, ...piece }],
  };
  let events = 0;
  let firstEvent = null;
  for (let pass = 0; pass < passes; pass += 1) {
    for (const event of attritionStep(match, () => terrain)) {
      events += 1;
      if (!firstEvent) firstEvent = event;
    }
  }
  const left = match.pieces[0] || null;
  return { events, firstEvent, strength: left ? left.strength : 0, alive: Boolean(left) };
}

export async function run() {
  const rules = combatRules();
  const rates = rules.attritionPerRound || {};
  const floor = Number(rules.attritionFloor) * Number(rules.maxStrength);

  // ---- 0. the land arm this node measures against -------------------------------------------
  // If the terrain does not drain a ground unit at all, the plane arms prove nothing: demand the
  // control first, on every terrain the card names.
  for (const terrain of TERRAINS) {
    must(Number(rates[terrain]) > 0, terrain + " carries no per-round rate, so the plane arm would be vacuous");
    const foot = park(terrain, { piece: { domain: "land", kind: "infantry" }, passes: 2 });
    eq(foot.events, 2, terrain + " must emit one attrition event per pass for a ground unit");
    eq(foot.strength, 100 - 2 * Number(rates[terrain]), terrain + " must drain the ground unit by the configured rate");
  }

  // ---- 1. a plane parked on each terrain: nothing, for 80 passes -----------------------------
  // Two kinds of plane are graded - the canonical kind "aircraft" and a "fighter" (a real air kind
  // whose layer comes from the domain). A kind-only skip would let the fighter drain.
  for (const terrain of TERRAINS) {
    for (const plane of [{ kind: "aircraft", domain: "air" }, { kind: "fighter", domain: "air" }]) {
      const row = park(terrain, { piece: plane });
      eq(row.events, 0, "a " + plane.kind + " parked on " + terrain + " must emit no attrition event over " + PASSES + " passes");
      eq(row.strength, 100, "a " + plane.kind + " parked on " + terrain + " must keep its 100 strength");
      must(row.alive, "the plane must still be on the board (nothing destroys it)");
    }
  }

  // ---- 2. the site branch does not reach a plane either --------------------------------------
  // The strongest drain in the table is an enemy/ownerless site row (0xF4). A plane sits in the air
  // pool, not on the ground of the city it is based in, so the pass never sees it.
  for (const terrain of TERRAINS) {
    const row = park(terrain, { piece: { kind: "aircraft", domain: "air" }, site: { kind: "city", owner: "blue" } });
    eq(row.events, 0, "a plane over an enemy city on " + terrain + " must not be charged by the site branch");
    eq(row.strength, 100, "the site branch must leave the plane at 100");
  }

  // ---- 3. the split is the LAYER, and it is not an aircraft-kind test -------------------------
  // The port's test is layerOf(piece) === "air" (kind "aircraft" OR domain "air"). Grade both arms
  // of that OR so a later "just check kind === aircraft" rewrite reds here:
  //   (a) an air-domain piece whose kind is a ground kind is still air -> exempt;
  //   (b) a land-domain piece whose kind is "aircraft" is air by the kind arm -> also exempt.
  const byKind = park("desert", { piece: { kind: "aircraft", domain: "land" } });
  eq(byKind.events, 0, "kind 'aircraft' is air by layerOf, so it must be exempt even with domain land");
  eq(byKind.strength, 100, "the kind arm must leave the piece at 100");
  const byDomain = park("desert", { piece: { kind: "infantry", domain: "air" } });
  eq(byDomain.events, 0, "domain 'air' is air by layerOf, so it must be exempt even with a ground kind");
  eq(byDomain.strength, 100, "the domain arm must leave the piece at 100");

  // ---- 4. the land arm still floors at 20 (the exemption is not a floor change) --------------
  for (const terrain of TERRAINS) {
    const foot = park(terrain, { piece: { domain: "land", kind: "infantry" }, passes: 400 });
    eq(foot.strength, floor, terrain + " must floor a ground unit at the 20-point term, not drain it to 0");
    must(foot.alive, terrain + " must leave the floored unit alive");
  }

  console.log("pb723_parked_aircraft ok: aircraft exempt on " + TERRAINS.join("/")
    + " over " + PASSES + " passes (0 events, strength 100), including over an enemy city; the split is"
    + " layerOf() === air (kind 'aircraft' OR domain 'air'), not a kind-only test; the land arm on the"
    + " same terrains still drains at " + TERRAINS.map((t) => rates[t]).join("/") + " and floors at "
    + floor + ". Citations: FUN_1c0d_00b4 @ 1c0d:00b4 (kind read :9054, only bVar1<7 gates :9061/:9073/:9074,"
    + " no aircraft arm) and FUN_1ac5_0008 @ 1ac5:0008 (three pools: kinds<5 in 0x906 unit slots, kind 5 in"
    + " the 30 air slots, >5 in the nuke slots; the pass loop at :4507 walks 0x906 only).");
}
