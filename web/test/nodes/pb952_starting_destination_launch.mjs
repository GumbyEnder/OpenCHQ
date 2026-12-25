// Node test for PB-952: the LAUNCH side of the peacetime starting-destination order - the
// consumption write, the drop path, the aircraft clear and the set-time plan check in
// launchStartingDestinations / setStartingDestination (web/server/move.mjs:776-846).
//
// What breaks if this node is removed: a destination that cannot launch at the war press is
// kept and re-issued on the next press (the unit tries again forever instead of once), a
// refused launch tells the player nothing (no drop line, no reason), an aircraft that somehow
// carries a destination gets walked onto the ground map at the press, or a set writes a
// destination the planner already refused.
//
// Rule, decoded (web/server/move.mjs):
//   MANUAL p.31 "Starting Destinations" (manual-p31-p32.txt:30-35, the paragraph pb245b quotes):
//   "A unit can be given a destination to which it will start to move the moment war begins.
//   To give a unit a destination, select it twice, then select its destination. Destinations do
//   not have to be within friendly territory. Air missions cannot be predetermined."
//   The order and its two set-side rules are the manual's own. The launch mechanics are the
//   port's: launchStartingDestinations (:817) clears the stored destination BEFORE issuing the
//   order, so a dropped destination is never retried; a refused launch emits destination_dropped
//   with issueOrder's own refusal as its reason; an aircraft carrying a destination is cleared
//   and skipped (the set door refuses aircraft at :792, so the clear is the loaded-slot
//   defence); and setStartingDestination consults planOrder before writing (:803-805).
//   The launch rides the war press: lobby.mjs:2213 runs it inside the resumeWar door, for both
//   seats, on the same event queue as the broken-peace line (PB-245b, frodo 9236 s5).
//
// PORT DECISION (standing, pin header - no product mark; split carried as one R-53 LABEL line):
// the manual's Starting Destinations paragraph gives the order, the friendly-territory rule and
// the air rule, and is silent on what happens when the war begins and the move cannot start, on
// whether a stored destination is consumed once or retried, and on whether the set gesture
// validates the plan. This port's reading - clear-before-issue, a drop line carrying the
// refusal as its reason, no retry, the plan consulted at set - is pinned here until a DOSBox
// run reads the original's destination field. The set-side happy path, the out-of-friendly
// acceptance, the air refusal at set, the both-seat launch and the first-round walk are
// pb245b's AC4 arms, cited not re-pinned.
//
// Verify-first census at f4269a4: pb245b_coldwar is the only node guard citing the destination
// order (its AC4 block grades the set side and the happy launch); pb526_air_transfer mutates
// the air readiness charge in air.mjs and pb528_transfer_confirm mutates the page's confirm
// line - neither mutates move.mjs's destination order or its launch path, and no battery in
// the tree grades the drop line, the consumption write or the aircraft clear. The seam is
// open on the launch side.
//
// Arms (each failure names its own tag):
//   (a) pb952-launches          - a valid peacetime destination launches on the war press:
//                                 destination_launched with the p.31 note, a path left, the
//                                 stored destination consumed. (Contrast: the drop arm's
//                                 refusal is graded against a launch that works.)
//   (b) pb952-drop-event        - a friendly piece transfers onto the destination cell during
//                                 the peace (transfer is itself a peacetime order, p.31), so
//                                 the war press's issueOrder is refused: the launch emits
//                                 destination_dropped with the holder refusal as its reason,
//                                 launched stays 0, the stored destination is cleared (no
//                                 retry) and the soldier never paths.
//   (c) pb952-consumed-once     - a second launch press after the successful one is a no-op:
//                                 launched 0, no events (the destination was consumed, not
//                                 kept for re-issue).
//   (d) pb952-aircraft-cleared  - an aircraft carrying a stored destination (injected: the set
//                                 door refuses aircraft, so this is the loaded-slot shape) is
//                                 cleared at the launch and skipped: no path, no event of its
//                                 own, not counted.
//   (e) pb952-plan-refusal-set  - a set whose planOrder is refused (destination held by a
//                                 friendly piece) returns the planner's own sentence and
//                                 writes nothing: the piece carries no stored destination.

import { openMatch } from "../../server/match.mjs";
import { matchSites, boardPayload } from "../../server/board.mjs";
import { cellsHeldBy } from "../../server/territory.mjs";
import { buy } from "../../server/economy.mjs";
import { resumeWar } from "../../server/peace.mjs";
import {
  launchStartingDestinations,
  planOrder,
  setStartingDestination,
  transferPiece,
} from "../../server/move.mjs";

export const name = "pb952_starting_destination_launch";

export async function run() {
  // Arms collect instead of throwing on the first miss: the mutant battery grades the EXACT
  // set of red arms, so every arm must name itself in one pass.
  const reds = [];
  const eq = (tag, message, actual, expected) => {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) reds.push("(" + tag + ") " + message + ": " + a + " !== " + b);
  };
  const need = (tag, message, condition) => {
    if (!condition) reds.push("(" + tag + ") " + message);
  };

  // The 1986 board opens in the cold war (p.31): peace active, the window seeded. The launch
  // arms press the war door the way the lobby does - units zeroed, resumeWar, then the launch
  // rides the same press (lobby.mjs:2213).
  function fixture() {
    const board = boardPayload();
    const match = openMatch("1986", matchSites("1986"));
    match.clock = "running";
    match.sides.blue.cash = 50000;
    const soldier = (match.pieces || []).find((piece) => piece && piece.side === "blue"
      && piece.kind !== "aircraft" && piece.domain !== "air");
    return { board, match, soldier };
  }

  const isLand = (board, x, y) => Number(board.cells[y * board.width + x]) > 2;

  // A friendly-held, unoccupied, non-site land cell the soldier can actually plan to - the
  // transfer arm needs the friendly rule to hold at launch time, and the planner itself is
  // the oracle so the fixture never aims at a cell the walker would refuse.
  function destinationCell(match, board, soldier) {
    const sites = new Set((match.sites || []).map((site) => Number(site.x) + "," + Number(site.y)));
    for (const [x, y] of cellsHeldBy(match, "blue")) {
      if (!isLand(board, x, y)) continue;
      if (sites.has(x + "," + y)) continue;
      if (x === soldier.x && y === soldier.y) continue;
      if ((match.pieces || []).some((p) => p && Number(p.x) === x && Number(p.y) === y)) continue;
      const plan = planOrder(match, "blue", soldier.id, x, y);
      if (plan && plan.ok && Array.isArray(plan.path) && plan.path.length > 0 && plan.path.length <= 10) {
        return { x, y };
      }
    }
    return null;
  }

  // Friendly ground off a city for the bought blocker, avoiding the listed cells and anything
  // already occupied.
  function heldGroundCell(match, board, avoid) {
    const sites = new Set((match.sites || []).map((site) => Number(site.x) + "," + Number(site.y)));
    for (const [x, y] of cellsHeldBy(match, "blue")) {
      if (!isLand(board, x, y)) continue;
      if (sites.has(x + "," + y)) continue;
      if ((avoid || []).some((cell) => cell && cell.x === x && cell.y === y)) continue;
      if ((match.pieces || []).some((p) => p && Number(p.x) === x && Number(p.y) === y)) continue;
      return { x, y };
    }
    return null;
  }

  function pressWar(match) {
    match.peace.units = 0;
    return resumeWar(match, "blue", match.round);
  }

  // --- (a) a valid destination launches on the war press ----------------------------------
  const a = fixture();
  const cellA = destinationCell(a.match, a.board, a.soldier);
  need("pb952-launches", "the fixture finds a reachable friendly destination", Boolean(cellA));
  if (cellA) {
    const setA = setStartingDestination(a.match, "blue", a.soldier.id, cellA.x, cellA.y);
    need("pb952-launches", "the peacetime set was refused: " + (setA.error || ""), !setA.error);
    const pressA = pressWar(a.match);
    need("pb952-launches", "the war press was refused: " + (pressA.error || ""), Boolean(pressA && pressA.ok));
    const launchA = launchStartingDestinations(a.match);
    eq("pb952-launches", "the stored destination launches on the war press", launchA.launched, 1);
    const evtA = (launchA.events || []).find((event) => event.type === "destination_launched");
    need("pb952-launches", "the launch carries its own line", Boolean(evtA));
    need("pb952-launches", "the launch line names the soldier", Boolean(evtA) && evtA.pieceId === a.soldier.id);
    need("pb952-launches", "the launch line is the p.31 sentence",
      Boolean(evtA) && /peacetime destination/i.test(evtA.note || ""));
    need("pb952-launches", "the soldier walks: the press left a path", a.soldier.path.length > 0);
    eq("pb952-launches", "the stored destination is consumed", a.soldier.startingDestination, null);
  }

  // --- (b) a destination blocked at the press drops with the planner's refusal -------------
  const b = fixture();
  const cellB = destinationCell(b.match, b.board, b.soldier);
  need("pb952-drop-event", "the fixture finds a reachable friendly destination", Boolean(cellB));
  if (cellB) {
    const setB = setStartingDestination(b.match, "blue", b.soldier.id, cellB.x, cellB.y);
    need("pb952-drop-event", "the peacetime set was refused: " + (setB.error || ""), !setB.error);
    // The blocker: a second blue infantry bought on friendly ground, then TRANSFERRED onto the
    // destination cell during the peace - transfer is itself a peacetime order (p.31), so the
    // board that meets the war press is a board the peace itself produced.
    const offB = heldGroundCell(b.match, b.board, [cellB, { x: b.soldier.x, y: b.soldier.y }]);
    need("pb952-drop-event", "the fixture finds ground for the blocker", Boolean(offB));
    if (offB) {
      const bought = buy(b.match, "blue", "infantry", offB.x, offB.y, b.board);
      need("pb952-drop-event", "the blocker purchase failed: " + (bought.error || ""), Boolean(bought.piece));
      const moved = transferPiece(b.match, "blue", bought.piece.id, cellB.x, cellB.y);
      need("pb952-drop-event", "the peacetime transfer onto the destination was refused: " + (moved.error || ""), !moved.error);
      const pressB = pressWar(b.match);
      need("pb952-drop-event", "the war press was refused: " + (pressB.error || ""), Boolean(pressB && pressB.ok));
      const launchB = launchStartingDestinations(b.match);
      eq("pb952-drop-event", "a refused launch counts nothing", launchB.launched, 0);
      const drop = (launchB.events || []).find((event) => event.type === "destination_dropped");
      need("pb952-drop-event", "the refused launch emits its drop line", Boolean(drop));
      need("pb952-drop-event", "the drop line names the soldier", Boolean(drop) && drop.pieceId === b.soldier.id);
      need("pb952-drop-event", "the drop line carries the planner's own refusal as its reason",
        Boolean(drop) && /^Another piece holds that cell/.test(drop.reason || ""));
      eq("pb952-drop-event", "the refused destination is cleared - no retry on the next press",
        b.soldier.startingDestination, null);
      eq("pb952-drop-event", "the soldier never paths toward a refused launch", b.soldier.path.length, 0);
    }
  }

  // --- (c) a second press after the launch is a no-op --------------------------------------
  const c = fixture();
  const cellC = destinationCell(c.match, c.board, c.soldier);
  need("pb952-consumed-once", "the fixture finds a reachable friendly destination", Boolean(cellC));
  if (cellC) {
    const setC = setStartingDestination(c.match, "blue", c.soldier.id, cellC.x, cellC.y);
    need("pb952-consumed-once", "the peacetime set was refused: " + (setC.error || ""), !setC.error);
    const pressC = pressWar(c.match);
    need("pb952-consumed-once", "the war press was refused: " + (pressC.error || ""), Boolean(pressC && pressC.ok));
    const firstC = launchStartingDestinations(c.match);
    eq("pb952-consumed-once", "the first press launches the destination", firstC.launched, 1);
    const secondC = launchStartingDestinations(c.match);
    eq("pb952-consumed-once", "a second press after the launch is a no-op", secondC.launched, 0);
    eq("pb952-consumed-once", "the second press emits nothing", secondC.events.length, 0);
  }

  // --- (d) an aircraft carrying a destination is cleared and skipped ------------------------
  const d = fixture();
  const cellD = destinationCell(d.match, d.board, d.soldier);
  const city = (d.match.sites || []).find((site) => site && site.owner === "blue" && site.kind === "city");
  need("pb952-aircraft-cleared", "the fixture finds a reachable destination and a blue city",
    Boolean(cellD) && Boolean(city));
  if (cellD && city) {
    // Injected, not set: the set door refuses aircraft (p.31 "Air missions cannot be
    // predetermined"), so this is the loaded-slot shape - a destination the press must clear
    // and skip rather than walk onto the ground map.
    const plane = {
      id: "blue:plane:pb952", side: "blue", kind: "aircraft", domain: "air",
      x: Number(city.x), y: Number(city.y), path: [], pace: 1,
      facing: null, fighting: null, shots: 0, inactiveUntil: 0,
      startingDestination: { x: cellD.x, y: cellD.y },
    };
    d.match.pieces.push(plane);
    const pressD = pressWar(d.match);
    need("pb952-aircraft-cleared", "the war press was refused: " + (pressD.error || ""), Boolean(pressD && pressD.ok));
    const launchD = launchStartingDestinations(d.match);
    eq("pb952-aircraft-cleared", "the carried destination is cleared", plane.startingDestination, null);
    need("pb952-aircraft-cleared", "no line of its own rides the press",
      !(launchD.events || []).some((event) => event.pieceId === plane.id));
    eq("pb952-aircraft-cleared", "the aircraft never paths", plane.path.length, 0);
    eq("pb952-aircraft-cleared", "the aircraft is not counted", launchD.launched, 0);
  }

  // --- (e) a set the planner refuses writes nothing -----------------------------------------
  const e = fixture();
  const offE = heldGroundCell(e.match, e.board, [{ x: e.soldier.x, y: e.soldier.y }]);
  need("pb952-plan-refusal-set", "the fixture finds ground for the blocker", Boolean(offE));
  if (offE) {
    const boughtE = buy(e.match, "blue", "infantry", offE.x, offE.y, e.board);
    need("pb952-plan-refusal-set", "the blocker purchase failed: " + (boughtE.error || ""), Boolean(boughtE.piece));
    const setE = setStartingDestination(e.match, "blue", e.soldier.id, offE.x, offE.y);
    need("pb952-plan-refusal-set", "the refused set returns the planner's own sentence: " + (setE.error || ""),
      Boolean(setE.error) && /^Another piece holds that cell/.test(setE.error));
    eq("pb952-plan-refusal-set", "the refused set writes nothing",
      Boolean(e.soldier.startingDestination), false);
  }

  if (reds.length) throw new Error("PB-952 pin reds:\n" + reds.join("\n"));
}