// Node transport_escort: the decision around the sink rule.
//
// combat.mjs already decides the outcome — under the T-003 strength model a ship loses strength per
// shot and a transport is cargo, so the first hit ends it — and the player had no way to act on it.
// This node adds the hedge: a warship told to travel with a transport, and the seat told which
// transports are crossing with nobody watching. Screening reuses the sight radius the game already
// uses; nothing here invents a number. The fixtures carry a strength bar, because that is what the
// model fights over now; the last block resolves a caught transport and shows the escort lets go.
import { orderEscort, followEscorts, unscreenedTransports, isWarship, isTransport } from "../../server/escort.mjs";
import { resolve } from "../../server/combat.mjs";
import { logLines } from "../../server/log.mjs";
import { combatRules } from "../../server/rules.mjs";
import { forSeat } from "../../server/view.mjs";
import { openMatch } from "../../server/match.mjs";
import { advance, issueOrder } from "../../server/move.mjs";

function fail(message) {
  throw new Error(message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function ship(id, side, x, y, extra = {}) {
  // A sea piece carries the strength bar the model fights over (T-003); nothing counts hits.
  const max = combatRules().maxStrength;
  return { id, side, domain: "sea", kind: "carrier", x, y, path: [], pace: 1, transport: false, strength: max, maxStrength: max, ...extra };
}

function land(id, side, x, y, extra = {}) {
  const max = combatRules().maxStrength;
  return { id, side, domain: "land", kind: "infantry", x, y, path: [], pace: 1, strength: max, maxStrength: max, ...extra };
}

function match(pieces) {
  return { era: "1986", round: 1, foughtRound: -1, pieces, capitals: {}, sites: [], sides: {} };
}

// A cruiser whose transport flag was written by move.mjs, not by this file's fixture factory.
// ship() hard-codes transport:false, so a check on a ship() object can only prove the literal it
// was handed - frodo's re-gate on 30b821d named exactly that, and this is the fix: the flag has to
// come out of the served path or the assertion cannot fail when the AC5 guard is reverted.
function servedCruiser(id = "blue:served") {
  const m = openMatch("1986", []);
  m.clock = "running";
  const hull = {
    id, side: "blue", domain: "sea", kind: "cruiser",
    x: 8, y: 0, path: [], pace: 1, facing: null, fighting: null, shots: 0,
  };
  m.pieces = [hull];
  const order = issueOrder(m, "blue", hull.id, 38, 0);
  if (order.error) fail("a cruiser order along open water was refused: " + order.error);
  advance(m);
  return hull;
}

export const name = "transport_escort";

export async function run() {
  // --- what counts as what ----------------------------------------------------------------
  if (!isWarship(ship("s1", "blue", 10, 10))) fail("a sea piece is a warship");
  if (isWarship(ship("s1", "blue", 10, 10, { transport: true }))) fail("a transport is not a warship");
  if (isWarship(land("l1", "blue", 10, 10))) fail("a land piece is not a warship");
  if (!isTransport(land("l1", "blue", 10, 10, { transport: true }))) fail("cargo at sea is a transport");
  if (isTransport(land("l1", "blue", 10, 10))) fail("infantry ashore is not a transport");
  // T-004 AC5: a hull is on water by definition, so the old `transport = inWater` flag made every
  // cruiser cargo here too. The piece below moved through move.mjs, so this is a statement about
  // the escorts' view of a served cruiser, not about a literal in this file.
  const served = servedCruiser();
  if (isTransport(served)) fail("escort reads a cruiser that moved on water as cargo (transport=" + served.transport + ")");
  if (!isWarship(served)) fail("a cruiser that moved on water is not read as a warship");

  // --- the order forms, and a second warship replaces the first -----------------------------
  {
    const m = match([ship("a", "blue", 10, 10), land("t", "blue", 30, 30, { transport: true })]);
    const result = orderEscort(m, "blue", "a", "t");
    if (result.error) fail("the escort was refused: " + result.error);
    eq("the ship knows the transport", m.pieces[0].escorting, "t");
    eq("the transport knows the ship", m.pieces[1].escortedBy, "a");
    eq("the order posted a line for the next round", m.pendingEvents.length, 1);
    eq("the line names an escort", m.pendingEvents[0].type, "escort");
    eq("the line is the seat's own", m.pendingEvents[0].side, "blue");

    m.pieces.push(ship("b", "blue", 11, 10));
    const second = orderEscort(m, "blue", "b", "t");
    if (second.error) fail("the second escort was refused: " + second.error);
    eq("the transport names the newest escort", m.pieces[1].escortedBy, "b");
    eq("the first ship lost the duty", m.pieces[0].escorting, undefined);
  }

  // --- refusals: a non-warship, a non-transport, another side, nobody ------------------------
  {
    const m = match([
      ship("a", "blue", 10, 10),
      ship("enemy", "red", 12, 10),
      land("t", "blue", 30, 30, { transport: true }),
      land("foot", "blue", 40, 40),
      land("enemyT", "red", 50, 50, { transport: true }),
    ]);
    const notShip = orderEscort(m, "blue", "t", "t");
    if (!notShip.error) fail("a transport was allowed to escort");
    const notTransport = orderEscort(m, "blue", "a", "foot");
    if (!notTransport.error) fail("a land piece ashore was allowed to be escorted");
    // A same-side hull handed in as the cargo must be refused by the transport rule itself. Using
    // an enemy hull here passes on the side check alone, which is what frodo caught on 30b821d.
    m.pieces.push(served);
    const hullAsCargo = orderEscort(m, "blue", "a", served.id);
    if (!hullAsCargo.error) fail("a same-side warship was accepted as cargo for an escort");
    if (!/not a transport/i.test(hullAsCargo.error)) {
      fail("a same-side warship was refused for the wrong reason: " + hullAsCargo.error);
    }
    const notMine = orderEscort(m, "blue", "enemy", "t");
    if (!notMine.error) fail("an enemy ship was allowed to escort");
    const notMyCargo = orderEscort(m, "blue", "a", "enemyT");
    if (!notMyCargo.error) fail("an enemy transport was accepted");
    const nobody = orderEscort(m, "blue", "a", "missing");
    if (!nobody.error) fail("a missing transport was accepted");
    const self = orderEscort(m, "blue", "a", "a");
    if (!self.error) fail("a ship was allowed to escort itself");
    eq("a refused order changes nothing", m.pieces[0].escorting, undefined);
  }

  // --- release ---------------------------------------------------------------------------
  {
    const m = match([ship("a", "blue", 10, 10), land("t", "blue", 12, 10, { transport: true })]);
    orderEscort(m, "blue", "a", "t");
    const released = orderEscort(m, "blue", "a", null);
    if (released.error) fail("the release was refused: " + released.error);
    eq("the ship is free again", m.pieces[0].escorting, undefined);
    eq("the transport is alone again", m.pieces[1].escortedBy, undefined);
  }

  // --- unscreened: the seat is told ---------------------------------------------------------
  {
    // Far apart, nothing watching: the transport is crossing naked.
    const m = match([ship("a", "blue", 5, 5), land("t", "blue", 200, 100, { transport: true })]);
    eq("an unwatched transport is unscreened", unscreenedTransports(m, "blue"), ["t"]);

    // A warship within the sight radius screens it.
    m.pieces[0].x = 195;
    m.pieces[0].y = 100;
    eq("a warship that can see it screens it", unscreenedTransports(m, "blue"), []);

    // Out of sight again, but escorted: screened anyway.
    m.pieces[0].x = 5;
    m.pieces[0].y = 5;
    eq("out of sight it is unscreened again", unscreenedTransports(m, "blue"), ["t"]);
    orderEscort(m, "blue", "a", "t");
    eq("an escorted transport is not unscreened", unscreenedTransports(m, "blue"), []);

    // X wraps: 2 cells from the seam is two cells, not 318.
    const seam = match([ship("a", "blue", 319, 50), land("t", "blue", 1, 50, { transport: true })]);
    eq("sight wraps across the seam", unscreenedTransports(seam, "blue"), []);

    // The enemy is not your problem to report.
    const both = match([
      ship("a", "blue", 5, 5),
      land("t", "blue", 200, 100, { transport: true }),
      land("et", "red", 100, 100, { transport: true }),
    ]);
    eq("only your own transports are reported", unscreenedTransports(both, "blue"), ["t"]);
    eq("the enemy's transport is his own worry", unscreenedTransports(both, "red"), ["et"]);
  }

  // --- the seat's view carries it -----------------------------------------------------------
  {
    const m = match([ship("a", "blue", 5, 5), land("t", "blue", 200, 100, { transport: true })]);
    const view = forSeat(m, "blue");
    eq("the seat view says which transport is naked", view.unscreened, ["t"]);
    orderEscort(m, "blue", "a", "t");
    eq("the view clears once escorted", forSeat(m, "blue").unscreened, []);
  }

  // --- the round log names the escort -------------------------------------------------------
  {
    const m = match([ship("a", "blue", 10, 10), land("t", "blue", 12, 10, { transport: true })]);
    orderEscort(m, "blue", "a", "t");
    const event = m.pendingEvents[0];
    const mine = logLines(m, "blue", [event], 1);
    if (!mine.length) fail("the escort produced no log line");
    if (!/escort/i.test(mine[0].text)) fail("the log line does not name the escort: " + mine[0].text);
    eq("the round is the round it happened in", mine[0].round, 1);
    const theirs = logLines(m, "red", [event], 1);
    eq("the enemy is not told about your escort", theirs.length, 0);
  }

  // --- the follower keeps station beside where the cargo is going ---------------------------
  // PB-663: "one cell" is only one cell when the step cell is ADJACENT to the ship. The old fixture
  // put the ship ten cells away and expected the step cell as its path - which is exactly what let
  // one advance() teleport a hull 54 cells.
  // PB-664 (moving half): the station is a free cell BESIDE the cell the cargo lands on this round,
  // never that cell: the cell the transport is LEAVING is a round behind it (a transport walks two
  // cells in the shipped table), and aiming at the cell it steps into is the chase the 1942 leg read
  // as "alongside: no step".
  {
    const transport = land("t", "blue", 30, 30, { transport: true, path: [{ x: 31, y: 30, pace: 1 }] });
    const escort = ship("a", "blue", 32, 30);
    const m = match([escort, transport]);
    orderEscort(m, "blue", "a", "t");
    const landing = { x: 31, y: 30 };
    followEscorts(m);
    const station = Array.isArray(escort.path) && escort.path.length ? escort.path[escort.path.length - 1] : null;
    if (!station) fail("the escort was given no station beside a moving transport");
    if (Number(station.x) === 31 && Number(station.y) === 30) {
      fail("the escort was handed the transport's LANDING cell as its station: " + JSON.stringify(escort.path));
    }
    const seat = { x: Number(station.x), y: Number(station.y) };
    const beside = Math.max(Math.abs(seat.x - 31), Math.abs(seat.y - 30));
    if (beside !== 1) fail("the escort's station " + JSON.stringify(seat) + " is not a cell BESIDE the landing cell");
    if (escort.path.length === 1) {
      const only = escort.path[0];
      const d = Math.max(Math.abs(Number(only.x) - 32), Math.abs(Number(only.y) - 30));
      if (d > 1) fail("an adjacent escort was handed a one-point path " + JSON.stringify(only) + ": that is the jump");
    }

    // Far: a walk, contiguous cell by cell, ending on a cell beside the landing cell.
    escort.x = 20;
    escort.y = 30;
    escort.path = [];
    followEscorts(m);
    const walk = escort.path || [];
    if (walk.length === 1) {
      const only = walk[0];
      const d = Math.max(Math.abs(Number(only.x) - 20), Math.abs(Number(only.y) - 30));
      if (d > 1) fail("a distant escort was handed a one-point path " + JSON.stringify(only) + " from 20,30: that is the jump");
    }
    for (let i = 1; i < walk.length; i += 1) {
      const dx = Math.abs(Number(walk[i].x) - Number(walk[i - 1].x));
      const dy = Math.abs(Number(walk[i].y) - Number(walk[i - 1].y));
      if (Math.max(dx, dy) !== 1) fail("the escort's walk is not contiguous at " + i + ": " + JSON.stringify(walk.slice(i - 1, i + 1)));
    }
    if (walk.length) {
      const last = walk[walk.length - 1];
      const far = Math.max(Math.abs(Number(last.x) - landing.x), Math.abs(Number(last.y) - landing.y));
      eq("a distant escort walks to a cell beside the landing cell", far, 1);
    }

    // Alongside a MOVING transport: one step onto a cell beside the landing cell (PB-664), never the
    // landing cell itself and never a non-adjacent one-point path.
    escort.x = 30;
    escort.y = 31;
    escort.path = [];
    followEscorts(m);
    if (escort.path.length !== 1) {
      fail("an escort alongside a moving transport was given " + escort.path.length + " cells, not one step");
    }
    const step = escort.path[0];
    if (Number(step.x) === landing.x && Number(step.y) === landing.y) {
      fail("an escort alongside a moving transport was aimed at the landing cell");
    }
    eq("an escort alongside a moving transport steps beside the landing cell",
      Math.max(Math.abs(Number(step.x) - landing.x), Math.abs(Number(step.y) - landing.y)), 1);

    // Alongside a STOPPED transport: nothing to chase, it holds station.
    transport.path = [];
    escort.path = [];
    followEscorts(m);
    eq("an escort alongside a stopped transport holds station", escort.path, []);

    // A transport that landed releases its escort.
    transport.transport = false;
    followEscorts(m);
    eq("a landed transport releases the escort", escort.escorting, undefined);
  }

  // --- a round with no escorts is untouched ------------------------------------------------
  {
    const m = match([ship("a", "blue", 10, 10)]);
    eq("nothing to follow", followEscorts(m), []);
    eq("the ship has no path", m.pieces[0].path, []);
  }

  // --- under the strength model a caught transport is cargo, and the escort lets go --------
  // The archive's six-shot rule is gone: a warship's shot is a strength hit, and cargo takes the
  // whole bar on the first one. The escort must survive that round and then release a transport
  // that is no longer there, rather than trailing a dead id.
  {
    const m = match([
      ship("escort", "blue", 10, 10, { escorting: "t" }),
      land("t", "blue", 11, 10, { transport: true, escortedBy: "escort" }),
      ship("wolf", "red", 12, 10),
    ]);
    const max = combatRules().maxStrength;
    m.round = 1;
    m.foughtRound = -1;
    resolve(m);
    const ids = m.pieces.map((piece) => piece.id);
    if (ids.includes("t")) fail("a caught transport survived the strength model's first hit");
    if (!ids.includes("escort")) fail("the escorting warship was removed by cargo it was screening");
    if (!ids.includes("wolf")) fail("a full-strength warship was removed on its first exchange");
    const wolf = m.pieces.find((piece) => piece.id === "wolf");
    if (Number(wolf.strength) >= max) fail("the enemy warship took no strength damage");
    if (Number(wolf.strength) <= 0) fail("the enemy warship lost its whole bar in one shot");
    followEscorts(m);
    const escort = m.pieces.find((piece) => piece.id === "escort");
    eq("the escort releases a transport that is gone", escort.escorting, undefined);
  }
}
