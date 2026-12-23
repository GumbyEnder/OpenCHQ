// PB-934: an occupied friendly city refuses the purchase, and the refusal costs nothing.
//
// Source: PB-934 card (openchq-pm-bot #18595) + the 2026-12-23 12:07 ET live Buy panel playtest
// on 91b5a64 (1986 Blue r0: Infantry 8->9 at Reykjavik, cash 50b->40b, occupied-city refusal
// verified) + Manual p.28 (purchase prices, city readiness/production cooldown, one unit per
// city tile).
//
// Verify-first survey on base 2f4e5676 - what already pins the buy/placement seams:
//   web/test/nodes/economy.mjs      the shared-cell refusal TEXT at buy() (L137-141), the
//                                   unready refusal "ready at round 66" (L132-135), the nuke
//                                   refusal with no charge (L143-148), the setup charge.
//   web/test/nodes/pb371_buy_flow   one call = charge + piece together; a REFUSED buy charges
//                                   nothing - but its refusal is the enemy-capital (no-territory)
//                                   kind, not the occupied-city kind.
//   web/test/nodes/t021_layers      the stack refusal TEXT at canPlace (site + "already holds")
//                                   and the cross-layer success (a plane into a tank's city);
//                                   neither arm asserts money or serials.
//   web/test/nodes/placement.mjs    canPlace refusal sentences and the readyRound byte.
//   web/test/mutants/pb902_*        mutates the lobby buy door, the unit table and the nuke gate.
//   web/test/mutants/pb499_*        mutates the unit-cap ordering.
//   readiness batteries (pb154/pb292/pb163/pb589) pin the cooldown refusal itself.
// The GAP this card takes: the occupied-refusal ECONOMIC contract - that the refusal of an
// occupied friendly cell spends no cash, adds no piece and eats no serial - the ordering
// contract (the stack rule answers before the production cooldown, the shape the live playtest
// saw at Reykjavik), the exact price of the cross-layer escape, and the mask bytes that keep the
// page from offering the held cell. No mutant battery touches the occupied branch of
// placement.mjs or buy()'s refusal ordering (grep: zero hits for "already holds"/occupiedSet
// across web/test/mutants/).
//
// Arms (each a fresh throwaway fixture; OPENCHQ_WEB_DATA is the battery driver's scratch dir):
//   a  the refusal contract: a second ground unit at a held friendly city cell is refused with
//      the PB-044 stack sentence naming the site, and the refusal moves no cash and no pieces.
//   b  the ordering: after a real purchase tires the city, the refusal at the SAME cell is still
//      the stack sentence - "already holds", never "ready at round" (Manual p.28 cooldown is the
//      city's cost; the stack rule is the cell's, and the cell answers first).
//   c  the layer escape: a plane bases where a ground unit stands (T-021's two layers) and is
//      charged the row's own price exactly once - the escape is per layer, not free.
//   d  serial integrity: the refusal consumes no `bought` serial (a port decision with a
//      measured source - the original's confirm posts 0x003 only after the slot finder returns,
//      PB-499 :25079->:25086; a refusal that ate a serial would leave a hole in every piece id
//      minted after it), and the next legal purchase mints the very next id.
//   e  the page half: the ground mask does not offer the held cell (byte 0) while the air mask
//      offers it (byte 1) - the click that would stack is never painted.
//
// Every behaviour below carries a measured source, so none needs an unverified mark:
// charge-after-placement ordering (pb371, the manual's "instantly subtracted" sentence read
// through the port's arm-then-click flow); refusal-before-charge and serial minting (PB-499,
// measured on the exe); two-layer occupancy (T-021, the original's separate ground/air arrays).
// The mutation instrument is web/test/mutants/pb934_buy_occupied_refusal_mutants.py.
import { warMatch } from "../wartime.mjs";
import { buy } from "../../server/economy.mjs";
import { placementMask } from "../../server/placement.mjs";
import { priceOf } from "../../server/rules.mjs";

export const name = "pb934_buy_occupied_refusal";

// The economy fixture's two blue cities, owned up front (seedOwners never re-owns a blue/red
// site, economy.mjs:196) so no upkeep leg stands between this pin and the buy door.
const SITES = [
  { id: 10, name: "New York", x: 80, y: 40, kind: "city", country_id: 0, owner: "blue" },
  { id: 11, name: "Chicago", x: 75, y: 42, kind: "city", country_id: 0, owner: "blue" },
];

// Ocean everywhere, plain ground around the blue cities (the economy node's board, so the
// footprint cells the mask offers are the same ones every buy pin here already trusts).
function boardFixture() {
  const width = 320;
  const height = 136;
  const terrain = ["ocean", "docks", "shallows", "lake", "capital", "base", "city", "oilfield",
    "plain", "forest", "mountain", "desert", "jungle", "polar", "wasteland", "facility"];
  const cells = new Array(width * height).fill(0); // ocean
  for (let y = 32; y <= 52; y++) {
    for (let x = 58; x <= 92; x++) cells[y * width + x] = 8; // plain around the blue cities
  }
  return { width, height, cells, terrain };
}

function piece(side, kind, x, y) {
  return {
    id: side + ":" + kind + ":1", side, domain: "land", kind, x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100, pinned: false,
  };
}

function fixture() {
  const match = warMatch("1986", []);
  match.sites = SITES.map((site) => ({ ...site }));
  // The 1986 start pool is the 9b stand-in while a recovered infantry costs 10 (T-001 leaves
  // startPool alone) - fund the fixture rather than pretend the stand-in is the price source,
  // exactly as the economy node does.
  match.sides.blue.cash = 100000;
  return { match, board: boardFixture() };
}

export async function run(ctx) {
  const { fail } = ctx;
  let arm = "a";
  const expect = (condition, message) => {
    if (!condition) fail("pb934 arm " + arm + ": " + message);
  };

  // ---- arm a: the refusal contract --------------------------------------------------------
  arm = "a";
  {
    const { match, board } = fixture();
    match.pieces.push(piece("blue", "tank", 80, 40));
    const cashBefore = Number(match.sides.blue.cash);
    const piecesBefore = match.pieces.length;
    const refusal = buy(match, "blue", "infantry", 80, 40, board);
    expect(refusal && refusal.error, "a second ground unit was allowed to share the city cell");
    if (refusal && refusal.error) {
      expect(/already holds a unit\./.test(refusal.error),
        "the refusal must be the stack rule: " + JSON.stringify(refusal.error));
      expect(/New York/.test(refusal.error),
        "PB-044: the refusal must name the site: " + JSON.stringify(refusal.error));
    }
    expect(Number(match.sides.blue.cash) === cashBefore,
      "a refused purchase must not spend: " + (cashBefore - Number(match.sides.blue.cash)));
    expect(match.pieces.length === piecesBefore,
      "a refused purchase must not add a piece: " + (match.pieces.length - piecesBefore));
  }

  // ---- arm b: the stack rule answers before the cooldown ----------------------------------
  arm = "b";
  {
    const { match, board } = fixture();
    const tank = buy(match, "blue", "tank", 80, 40, board);
    expect(tank && !tank.error, "the fixture's first purchase must succeed: " + JSON.stringify(tank && tank.error));
    const home = match.sites.find((site) => site.id === 10);
    expect(Number(home && home.readyRound) > 0, "a purchase must tire its city");
    const piecesBefore = match.pieces.length;
    const refusal = buy(match, "blue", "infantry", 80, 40, board);
    expect(refusal && refusal.error, "the tired occupied city accepted a second ground unit");
    if (refusal && refusal.error) {
      expect(/already holds a unit\./.test(refusal.error),
        "the cell's stack rule must answer, not the city's cooldown: " + JSON.stringify(refusal.error));
      expect(!/ready at round/.test(refusal.error),
        "the refusal must not read as the production cooldown: " + JSON.stringify(refusal.error));
    }
    expect(match.pieces.length === piecesBefore,
      "the refused stacking purchase must not add a piece");
  }

  // ---- arm c: the layer escape is per layer and costs the row's price ----------------------
  arm = "c";
  {
    const { match, board } = fixture();
    match.pieces.push(piece("blue", "tank", 80, 40));
    const price = priceOf("aircraft");
    expect(Number.isFinite(price), "config has no aircraft price");
    const cashBefore = Number(match.sides.blue.cash);
    const piecesBefore = match.pieces.length;
    const plane = buy(match, "blue", "aircraft", 80, 40, board);
    expect(plane && !plane.error, "a plane may base where a ground unit stands: " + JSON.stringify(plane && plane.error));
    if (plane && plane.ok) {
      expect(Number(match.sides.blue.cash) === cashBefore - price,
        "the layer escape must charge the row's own price exactly once: charged "
        + (cashBefore - Number(match.sides.blue.cash)) + ", price " + price);
      expect(match.pieces.length === piecesBefore + 1,
        "the escape added " + (match.pieces.length - piecesBefore) + " pieces, expected 1");
      const onCell = match.pieces.filter((p) => p.x === 80 && p.y === 40).map((p) => p.kind).sort().join(",");
      expect(onCell === "aircraft,tank",
        "the cell must carry one piece per layer: " + JSON.stringify(onCell));
    }
  }

  // ---- arm d: a refused purchase eats no serial --------------------------------------------
  arm = "d";
  {
    const { match, board } = fixture();
    match.pieces.push(piece("blue", "tank", 80, 40));
    const bought0 = Number(match.sides.blue.bought || 0);
    const refusal = buy(match, "blue", "infantry", 80, 40, board);
    expect(refusal && refusal.error, "the occupied cell must refuse before the serial is consulted");
    expect(Number(match.sides.blue.bought || 0) === bought0,
      "a refused purchase must not eat a serial: bought " + bought0 + " -> " + match.sides.blue.bought);
    const next = buy(match, "blue", "infantry", 75, 42, board);
    expect(next && next.ok, "the next legal purchase must succeed: " + JSON.stringify(next && next.error));
    if (next && next.ok) {
      expect(next.piece.id === "blue:infantry:" + (bought0 + 1),
        "the refusal left a hole in the serial: " + JSON.stringify(next.piece.id)
        + ", expected blue:infantry:" + (bought0 + 1));
      expect(Number(match.sides.blue.bought) === bought0 + 1,
        "the counter must step by one past the refusal");
    }
  }

  // ---- arm e: the page is never offered the held cell ---------------------------------------
  arm = "e";
  {
    const { match, board } = fixture();
    match.pieces.push(piece("blue", "tank", 80, 40));
    const idx = 40 * 320 + 80;
    const groundMask = placementMask(match, "blue", "infantry", board);
    const airMask = placementMask(match, "blue", "aircraft", board);
    expect(groundMask && !groundMask.error, "the ground mask must exist: " + JSON.stringify(groundMask && groundMask.error));
    expect(airMask && !airMask.error, "the air mask must exist: " + JSON.stringify(airMask && airMask.error));
    if (groundMask && groundMask.mask) {
      expect(groundMask.mask[idx] === 0,
        "the page must not offer the held cell to a ground unit: byte " + groundMask.mask[idx]);
    }
    if (airMask && airMask.mask) {
      expect(airMask.mask[idx] === 1,
        "the page must offer the held cell to a plane - a different layer: byte " + airMask.mask[idx]);
    }
  }

  console.log(
    "pb934_buy_occupied_refusal: the occupied friendly city refuses the purchase with the PB-044 " +
      "stack sentence before the cooldown speaks, the refusal spends no cash, adds no piece and " +
      "eats no serial, the cross-layer escape charges its price once, and the mask never offers " +
      "the held cell to the same layer"
  );
}