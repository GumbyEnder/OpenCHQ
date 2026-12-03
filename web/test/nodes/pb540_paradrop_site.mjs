// PB-540 (PM 12720): a paradrop's infantry and destination are not free choices. Manual p.25 puts
// the infantry "within three spaces of the air unit's start point" and the destination inside "the
// restricted air radius"; p.22 says the infantry must be non-moving. The live deviation was measured
// at Archangel (182,13) -> (266,39): 84 cells, accepted.
//
// MEASURED IN THE EXE (this is the "confirm before coding" the card asked for):
//  * METRIC. calculate_distance @ 107e:0044 (decompiled.c:472-488) and its twin FUN_188b_0216 @
//    188b:0216 (:6499-6515) both un-wrap |dx| > 0xa0 by adding 0x140 (320 = CELL_W) and return
//    dx*dx + dy*dy. So "three spaces" is SQUARED EUCLIDEAN with x-wrap - not Chebyshev, not
//    Manhattan. Arm (b) is the pair that proves it: (82,42) is 8 and rides, (83,41) is 10 and is
//    refused even though its chebyshev distance is the same 3.
//  * THE THREE. The aircraft pick path (:9819-9840) is shared by the loaded transfer and the drop:
//    a click on your own unit attaches it (0xc812) only when FUN_188b_0216(click, plane) < 9, a
//    STRICT compare, so 8 rides and 9 does not.
//  * THE RADIUS. FUN_1ac5_0390 @ 1ac5:0390 (:8296-8345) posts the drop order only when
//    FUN_188b_0216(plane station, cell) <= 0xc704, and 0xc704 holds 0xe3e4^2, with 0xe3e4 = 15 in
//    eras 2 and 3 (1942, 1986) and 10 elsewhere (FUN_20b1_16c8 @ 20b1:16c8, :13806-13813). Where an
//    infantry is attached that function narrows the circle from the maximum 0xe2a8^2 (100^2 / 70^2)
//    to 0xc704 (:8278). The port models the small circle as air.restrictedReach, so THIS card gates
//    the drop with that same lever and leaves the measured 15/10 as a separate correction (it would
//    move every strike and bomb too).
//  * NON-MOVING. The same pick forces the unit's type nibble to 2 when it carries a destination
//    (0x426 != 0x1b6) or has 0xcae bit 4, and 2 fails the `== 1` gate with catalogue[0xd3] "Can't
//    air transport".
//  * ENTRENCHED. No entrenchment bit is read on the pick path, so a drop does NOT require entrenched;
//    that clause belongs to the loaded transfer's own printed sentence (PB-296a) and stays there.
//  * THE TUTORIAL. p.10 drops onto an enemy unit; :8345 refuses a cell that holds any unit, enemy or
//    not (local_12 = lookup_terrain_type(cell) != 0xff). p.25 wins, as the card ruled.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { warMatch } from "../wartime.mjs";
import { airBriefing, paradrop } from "../../server/air.mjs";
import { terrainNameAt } from "../../server/move.mjs";

export const name = "pb540_paradrop_site";

const ROUND = 10;
const PLANE = "blue:air:540";

function board() {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "Kiev", x: 84, y: 42, kind: "city", type: 4, owner: "red" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 84, y: 42 } };
  match.pieces = [{
    id: PLANE, side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    inactiveUntil: 0,
  }];
  return match;
}

function infantry(id, x, y, extra = {}) {
  return {
    id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, entrenched: true, ...extra,
  };
}

const planeOf = (match) => match.pieces.find((piece) => piece.id === PLANE);

// A legal-looking drop cell: land, no site, nothing standing on it, not the rider's own cell.
function landCell(match, rider) {
  const plane = planeOf(match);
  for (let y = 34; y < 48; y += 1) {
    for (let x = 74; x < 90; x += 1) {
      if (terrainNameAt(x, y) === "ocean") continue;
      if ((match.sites || []).some((site) => Number(site.x) === x && Number(site.y) === y)) continue;
      if ((match.pieces || []).some((unit) => Number(unit.x) === x && Number(unit.y) === y)) continue;
      if (x === Number(rider.x) && y === Number(rider.y)) continue;
      const dx = x - Number(plane.x);
      const dy = y - Number(plane.y);
      if (dx * dx + dy * dy > 25) continue;
      return { x, y };
    }
  }
  return null;
}

export async function run(ctx) {
  const { fail, config } = ctx;
  const reds = [];
  const arm = (label, body) => {
    try {
      body();
      console.log("pb540 arm " + label + " ok");
    } catch (err) {
      reds.push("arm " + label + ": " + (err && err.message ? err.message : String(err)));
    }
  };
  const circle = Math.floor(Number(config && config.air && config.air.restrictedReach)) || 0;

  // ---- (a) an infantry more than three spaces from the plane is refused -------------------------
  arm("(a) loader-within-three p.25", () => {
    const match = board();
    const rider = infantry("blue:inf:a", 84, 40); // 4 cells east of the plane: dist^2 = 16
    match.pieces.push(rider);
    const cell = landCell(match, rider);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (!order.error) {
      fail("an infantry 4 cells from the aircraft was ACCEPTED for a drop; p.25 puts the loader"
        + " within three spaces of the air unit's start point");
    } else if (!/within 3 spaces|three spaces/i.test(order.error)) {
      fail("the refusal for a far loader does not name the three spaces: " + order.error);
    }
    if (rider.x !== 84 || rider.y !== 40) fail("the refused drop moved the far infantry");
  });

  // ---- (b) the metric is the exe's squared euclidean, and the compare is STRICT -----------------
  arm("(b) metric-euclidean-strict-pick", () => {
    const near = board();
    const riderA = infantry("blue:inf:b1", 82, 42); // dist^2 = 4 + 4 = 8 -> rides
    near.pieces.push(riderA);
    const cellA = landCell(near, riderA);
    if (!cellA) fail("pb540 (b): no legal drop cell near the plane on this board (set OPENCHQ_DATA)");
    const pickA = paradrop(near, "blue", riderA.id, cellA, PLANE);
    if (pickA.error) fail("an infantry at dist^2 = 8 (chebyshev 2) was refused: " + pickA.error);

    const edge = board();
    const riderB = infantry("blue:inf:b2", 83, 41); // dist^2 = 9 + 1 = 10, chebyshev 3 -> refused
    edge.pieces.push(riderB);
    const cellB = landCell(edge, riderB);
    const pickB = paradrop(edge, "blue", riderB.id, cellB, PLANE);
    if (!pickB.error) {
      fail("an infantry at dist^2 = 10 was ACCEPTED: a chebyshev test would ride and the exe's"
        + " squared-euclidean < 9 test does not");
    } else if (/restricted/i.test(pickB.error)) {
      fail("the dist^2 = 10 infantry was refused by the DESTINATION gate, not the loader gate: " + pickB.error);
    }

    const exact = board();
    const riderC = infantry("blue:inf:b3", 83, 40); // dist^2 = 9 exactly -> refused (strict <9)
    exact.pieces.push(riderC);
    const cellC = landCell(exact, riderC);
    const pickC = paradrop(exact, "blue", riderC.id, cellC, PLANE);
    if (!pickC.error) fail("an infantry at exactly dist^2 = 9 was ACCEPTED; the exe's compare is strict < 9");
  });

  // ---- (c) a MOVING infantry is refused ---------------------------------------------------------
  arm("(c) loader-non-moving p.22", () => {
    const match = board();
    const rider = infantry("blue:inf:c", 80, 41, { path: [{ x: 80, y: 40 }] });
    match.pieces.push(rider);
    const cell = landCell(match, rider);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (!order.error) {
      fail("a MOVING infantry was accepted for a drop; p.22 says the infantry must be non-moving"
        + " and the exe forces the type nibble to 2 when the unit carries a destination");
    } else if (!/standing still|moving/i.test(order.error)) {
      fail("the refusal for a moving infantry does not say it is moving: " + order.error);
    }
    if (rider.x !== 80 || rider.y !== 41) fail("the refused drop moved the moving infantry");
  });

  // ---- (d) a destination outside the restricted radius is refused -------------------------------
  arm("(d) destination-inside-restricted-radius p.25", () => {
    if (!(circle > 0)) fail("pb540 (d): config air.restrictedReach is " + JSON.stringify(config && config.air && config.air.restrictedReach));
    const match = board();
    const rider = infantry("blue:inf:d", 80, 40);
    match.pieces.push(rider);
    // Walk out to the first LAND cell past the circle; if the board has none, fall back to the
    // first cell past the circle and assert the radius refusal precedes the water one by choosing
    // the water arm separately. The refusal must name the radius either way.
    let far = null;
    for (let y = 30; y < 50 && !far; y += 1) {
      for (let x = 70; x < 95; x += 1) {
        const dx = x - 80;
        const dy = y - 40;
        if (dx * dx + dy * dy <= circle * circle) continue;
        if (terrainNameAt(x, y) === "ocean") continue;
        if ((match.sites || []).some((site) => Number(site.x) === x && Number(site.y) === y)) continue;
        far = { x, y };
        break;
      }
    }
    if (!far) fail("pb540 (d): no land cell outside the " + circle + "-cell circle within reach of this board");
    const order = paradrop(match, "blue", rider.id, far, PLANE);
    if (!order.error) {
      fail("a drop at " + far.x + "," + far.y + ", outside the " + circle + "-cell restricted radius, was ACCEPTED");
    } else if (!/restricted air radius/i.test(order.error)) {
      fail("the refusal for a far destination does not name the restricted air radius: " + order.error);
    }
    if (rider.x !== 80 || rider.y !== 40) fail("the refused far drop moved the infantry");
  });

  // ---- (e) the five refusals that were already there stay ---------------------------------------
  arm("(e1) water stays", () => {
    const match = board();
    const rider = infantry("blue:inf:e1", 80, 40);
    match.pieces.push(rider);
    let water = null;
    for (let y = 36; y < 45 && !water; y += 1) {
      for (let x = 76; x < 86; x += 1) {
        const dx = x - 80;
        const dy = y - 40;
        if (dx * dx + dy * dy > circle * circle) continue;
        if (terrainNameAt(x, y) !== "ocean") continue;
        water = { x, y };
        break;
      }
    }
    if (!water) return; // no water inside the circle on this board; the ocean arm in pb296b owns it
    const order = paradrop(match, "blue", rider.id, water, PLANE);
    if (!order.error || !/water|land/i.test(order.error)) {
      fail("a drop on ocean inside the circle no longer says it must be land: " + (order.error || "ACCEPTED"));
    }
  });
  arm("(e2) enemy city stays", () => {
    const match = board();
    const rider = infantry("blue:inf:e2", 80, 40);
    match.pieces.push(rider);
    const city = (match.sites || []).find((site) => site.owner === "red");
    const order = paradrop(match, "blue", rider.id, { x: city.x, y: city.y }, PLANE);
    if (!order.error || !/enemy city/i.test(order.error)) {
      fail("a drop on the empty enemy city " + city.name + " no longer says enemy city: " + (order.error || "ACCEPTED"));
    }
  });
  arm("(e3) enemy unit stays", () => {
    const match = board();
    const rider = infantry("blue:inf:e3", 80, 40);
    match.pieces.push(rider);
    const cell = landCell(match, rider);
    const defender = {
      id: "red:inf:e3", side: "red", domain: "land", kind: "infantry", x: cell.x, y: cell.y,
      path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 60,
    };
    match.pieces.push(defender);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (!order.error) fail("a drop onto an enemy unit at " + cell.x + "," + cell.y + " was ACCEPTED");
    if (Number(defender.strength) !== 60) fail("the refused drop changed the defender's strength");
  });
  arm("(e4) carrier stays", () => {
    const match = board();
    match.pieces = [
      { id: "blue:carrier:540", side: "blue", domain: "sea", kind: "carrier", x: 80, y: 40, path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100 },
      { id: PLANE, side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40, path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, inactiveUntil: 0 },
    ];
    const rider = infantry("blue:inf:e4", 80, 40);
    match.pieces.push(rider);
    const cell = landCell(match, rider);
    const order = paradrop(match, "blue", rider.id, cell, PLANE);
    if (!order.error || !/carrier/i.test(order.error)) {
      fail("a carrier-based aircraft still flies a drop: " + (order.error || "ACCEPTED"));
    }
  });

  // ---- (f) the page's pick can only offer an eligible infantry ---------------------------------
  arm("(f) page-loader-pick-ships-the-rule", () => {
    const line = airBriefing(board(), "blue").find((entry) => entry.id === PLANE);
    if (!line) fail("the aircraft is missing from the seat briefing");
    else if (Number(line.dropCells) !== 3) {
      fail("the briefing does not ship dropCells = 3 (it ships " + JSON.stringify(line.dropCells) + ")");
    }
    const src = readFileSync(fileURLToPath(new URL("../../public/app.js", import.meta.url)), "utf8");
    const picker = src.slice(src.indexOf("function dropLoaderPick("), src.indexOf("function askRoute("));
    if (!/briefing\.dropCells/.test(picker)) {
      fail("the page's drop picker does not read the briefing's dropCells, so it can only guess the rule");
    }
    if (!/dx \* dx \+ dy \* dy/.test(picker)) {
      fail("the page's drop picker does not use the exe's squared-euclidean metric");
    }
    if (!/standing still/.test(picker)) {
      fail("the page's drop picker does not refuse a moving infantry");
    }
  });

  if (reds.length) {
    throw new Error(reds.length + " arm(s) red: " + reds.join(" | "));
  }
}
