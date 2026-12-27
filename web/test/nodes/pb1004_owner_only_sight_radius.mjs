// PB-1004: the owner-only wire gate on the sight-radius field (view.mjs:460-463) grades dark at
// base 25b6e1f9. The rung:
//
//   // The page draws fog and the sight ring from this, so the client cannot apply a different
//   // radius than the server did. Null for an aircraft (the table has no air lane) and for every
//   // enemy piece.
//   sightR2: unit.side === side ? sightRadius2(unit) : null,
//
// The wire field carries the VIEWER'S OWN per-class radius (the exe's DS:0x195b column, PB-762's
// literals 26/10/17/26/37/20) and null for everything else: every enemy piece (the owner gate)
// and every aircraft (the table has no air lane; rules.mjs sightRadius2 returns null, which is
// also what makes insideSight fall back to the sightCells box - rules.mjs:608-611). The client
// reads the field at render.mjs:289 - null/undefined keeps the box, a NUMBER is a real radius
// (0 included: a degenerate disc, not the fallback) - so the gate's nulls and the rung's null are
// load-bearing on both ends of the wire.
//
// Census (AC1, verify-first - measured, not assumed):
//   - Merged pins CITED, not re-cut: pb762_perclass_sight owns the radius VALUES (arm 4: the
//     no-lane rung at rules level, sightRadius2({kind:"aircraft"}) === null; arm 5: OWN carrier
//     37 / OWN infantry 26 wire reads; arm 7: sightR2 not persisted + the reloaded frame DERIVES
//     THE SAME radii - stability, not the gate's facts). pb310_show_common + pb413_sub_doors
//     grade aircraft spotting THROUGH insideSight (they react to the rung, not the wire field).
//     pb593_sub_visibility / pb283_sub_hide / pb875_sub_visibility_guard own the sub rule;
//     pb223 owns the peace gate; pb652/pb666/pb668 own the escort wire fields (a different
//     owner-gated rung, exercised, NOT this card's); pb245b_coldwar AC4 owns the destination
//     owner-read. None of them reads an ENEMY piece's sightR2, an aircraft's WIRE sightR2, or
//     the gate's owner/enemy distinction as a pair.
//   - Unmerged domain siblings, measured `git diff 25b6e1f9..<sha> -- web/test/ web/server/` and
//     counted for the seam token `sightR2` (branch @ sha, both remotes):
//       pb900-fog-of-war-recon-guard                       @ ab419e79  - 0 hits (82 files)
//       pb924-fog-intel-holdgate-era-reconcealment-guard   @ 44e6f5c0  - 0 hits (36 files)
//       pb938-fog-sighted-enemy-stealth-recon-guard        @ 4587b691  - 0 hits (12 files)
//       pb962-sight-source                                 @ 901da876  - 0 hits (1 file)
//       pb961-seat-payload-leak-matrix                     @ 0e401d53  - 0 hits (2 files; its
//            EXPECTED table is a PRESENCE matrix {"e0:in": true, ...} - it grades whether a
//            piece rides the wire per seat, never the sightR2 FIELD on the pieces that do)
//       pb968-nuclear-satellite-warfare-guard              @ b1d45aeb  - 0 hits (2 files)
//       pb979-fog-of-war-intel-recon-visibility-guard      @ 48f23d2f  - 0 hits (2 files)
//       pb982-nuclear-weapons-killer-satellites            @ 5b2bbd47  - 0 hits (2 files)
//       pb989-fog-of-war-recon-intel-scan-...-discovery    @ cab509ef  - 0 hits (2 files)
//       pb995-naval-operations                             @ 686297b3  - 0 hits (2 files)
//       pb996-intelligence-fog-of-war-...-radar-detection  @ 1150ef81  - 0 hits (2 files)
//       pb855_save_resume_parity                           @ 4a06d37e  - 0 hits (143 files;
//            its 24 domain hits are the save-payload map path, PB-1003's nearest sibling)
//     ZERO of the 12 unmerged siblings touches the sightR2 wire field. The nearest merged reader
//     (pb762) reads only OWN pieces' values and the rung in isolation; the owner/enemy/aircraft
//     DISTINCTIONS on the wire are read by nothing on any remote.
//   - Corroboration probe (measured, not predicted): eleven pins that import sightRadius2 or read
//     the seat wire - pb762_perclass_sight, pb152_opponent_view, pb310_show_common,
//     pb666_fog_pair, pb446_fog, pb593_sub_visibility, pb452a_carrier, sight, pb413_sub_doors,
//     pb283_sub_hide, pb875_sub_visibility_guard - under each of the battery's four mutants
//     (pb152/pb593/pb452a/sight EXCLUDED: they need ctx.base or a store this _only.mjs run does
//     not provide and are suite-only pins - an exclusion is named, never counted as a reaction);
//     log /mnt/nas/host-ops/openchq/pb1004/corroboration.txt. MEASURED reactions: M-1 (the owner
//     gate gone - every wire piece carries its radius) 0/7 - the seam is dark on its own fact;
//     nothing at base corroborates the enemy-null wire cell. M-2 (the gate inverted) 1/7 - pb762,
//     whose arm 5 reads the OWN carrier's 37: CORROBORATION of the owner fact from the own side.
//     M-3 (the radius never ships) 1/7 - pb762, same arm. M-4 (the no-lane case reports 0
//     instead of null) 3/7 - pb762 (arm 4, the rung in isolation), pb310 + pb413 (aircraft
//     spotting through insideSight: r2 0 is not null, so the box fallback never fires):
//     CORROBORATION of the rung at the PREDICATE level; the WIRE-level consequence (the client's
//     render.mjs:289 fallback) is read by no existing pin, which is what arm B pins.
//
// THE RULE (the rung's own comment, against the Manual): the page draws fog and the sight ring
// from the field the server ships, so the client cannot apply a different radius than the server
// did - and the server ships the VIEWER'S OWN radius, null for every enemy piece and for every
// aircraft. The Manual makes the radius the viewer's and the enemy hidden until scanned:
//   - Manual p.20 (70-page edition, verified verbatim against
//     /mnt/nas/Projects/Command HQ/Manual.pdf via pdftotext; printed page = PDF page - p.20
//     carries its printed number at the page foot): "Enemy units are hidden from sight until they
//     enter the scanning radius of one of your units. Scanning radius ranges from very large (for
//     active air units) to very small (moving submarines). An enemy unit remains hidden (does not
//     appear on the screen) until it is scanned." - the scanning radius is YOURS (per unit class),
//     and an enemy's radius is not information the viewer holds: a wire cell that carried the
//     enemy's radius would hand the client exactly what p.20 keeps hidden.
//   - Manual p.24: "All active air units automatically carry out reconnaissance flights over the
//     surrounding area, exposing all enemy units (except submarines) to view. Inactive aircraft do
//     not perform reconnaissance flights..." - the aircraft's view is a RECON FLIGHT (the box
//     stand-in), not a table radius; the wire's aircraft cell stays null. (The port's air-radius
//     deviation is PB-752's and documented at view.mjs:79: "the plane array never reaches that
//     table".)
//
// Ground (the port's own documented contracts):
//   - view.mjs:460-463 (the rung itself, quoted above) and the frame's own-piece path;
//   - rules.mjs:580-586 sightRadius2 (the no-lane null) + rules.mjs:608-611 insideSight (the null
//     IS the box-fallback trigger - the rung is load-bearing twice over);
//   - render.mjs:276-289 (the client's reader: null/undefined -> NaN -> the box; a number, 0
//     included, is a real disc) and app.js:1336-1337 (the same null/undefined fence);
//   - docs/re/COMBAT.md:252 + docs/re/SUB_VISIBILITY.md:49 (the radius column is the exe's
//     DS:0x195b per-kind table - the ground pb762 measured the literals against).
//
// Fixture arithmetic (deterministic, pb762's shape): warMatch("1942", matchSites("1942")),
// seedOwners, clock "running"; own infantry at (100,60) is the spotter, own carrier (101,60) and
// own aircraft (102,60) ride the frame as own pieces; enemy tank (105,60) dist2 25, enemy infantry
// (104,61) dist2 17, enemy carrier (103,62) dist2 13 - all inside the spotter's 26, so all three
// are SPOTTED and ride the frame with their owner-gated null. Expected values: enemy null x3,
// own aircraft null, own carrier 37, own infantry 26 (pb762's literals), and the same facts again
// after the pack/unpack door (the gate reads match state - sides persist - not transient state).
//
// Arms:
//   (pb1004-enemy-wire-pieces-carry-no-radius)
//       A. every SPOTTED enemy piece in the frame carries sightR2 === null - the owner gate. The
//          enemy's radius is not the viewer's information (Manual p.20); a wire cell that carried
//          it would render the enemy's sight ring for the viewer.
//   (pb1004-own-aircraft-wire-piece-carries-no-radius)
//       B. the OWN aircraft's wire piece carries sightR2 === null - the no-lane rung's WIRE-level
//          consequence: the client keeps the box (render.mjs:289), it does not draw a radius the
//          table never had. A 0 there is a degenerate disc, not the fallback.
//   (pb1004-own-ground-sea-pieces-carry-their-class-radius)
//       C. the control: own carrier carries 37, own infantry 26 (pb762's literals) - the gate
//          ships the viewer's own radius; a constant-null "fix" reds here.
//   (pb1004-the-owner-gate-survives-the-load-door)
//       D. the gate's facts survive the FULL load door - packMatch/unpackMatch rebuild, then the
//          reloaded frame still carries enemy null + own 37/26: the gate reads match state (sides
//          persist through the door), not transient state. pb762 arm 7 grades the reloaded frame's
//          STABILITY; this arm grades the FACTS across the door, which stability alone cannot see
//          (a consistently-wrong radius is stable).
//
// What fails if this node is removed:
//   - the owner gate is deleted       -> every enemy wire piece carries its radius: the client
//     draws the ENEMY's sight ring for the viewer (A/D red; M-1, dark at base)
//   - the gate is inverted            -> own pieces lose their radius, enemies gain one: the page
//     cannot draw the viewer's fog and leaks the enemy's (A/C/D red; M-2)
//   - the radius never ships          -> every own piece loses its ring: the page falls back to
//     the box for everyone (C/D red; M-3)
//   - the no-lane case reports 0      -> the aircraft's wire cell is a degenerate disc, not the
//     box fallback (B red; M-4, corroborated at the predicate level by pb310/pb413)
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";

export const name = "pb1004_owner_only_sight_radius";

// pb762's piece shape verbatim - the fixture plants pieces the same way the pin it corroborates does.
const unit = (id, side, kind, domain, x, y, extra = {}) => ({
  id, side, domain, kind, x, y, path: [], credit: 0, pace: 1, facing: null,
  fighting: null, shots: 0, strength: 100, maxStrength: 100, transport: false,
  entrenched: false, pinned: false, ...extra,
});

const idsIn = (view) => view.pieces.map((piece) => piece.id);
const pieceIn = (view, id) => view.pieces.find((piece) => piece.id === id) || null;

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";

  const ownFoot = unit("blue:inf:pb1004", "blue", "infantry", "land", 100, 60);
  const ownCarrier = unit("blue:car:pb1004", "blue", "carrier", "sea", 101, 60);
  const ownPlane = unit("blue:air:pb1004", "blue", "aircraft", "air", 102, 60, { inactiveUntil: 0 });
  const eTank = unit("red:tank:pb1004", "red", "tank", "land", 105, 60);
  const eFoot = unit("red:inf:pb1004", "red", "infantry", "land", 104, 61);
  const eCarrier = unit("red:car:pb1004", "red", "carrier", "sea", 103, 62);
  const ePlane = unit("red:air:pb1004", "red", "aircraft", "air", 104, 60, { inactiveUntil: 0 });

  // ---- A: the owner gate - every spotted enemy piece carries null -----------------------------
  const A = "pb1004-enemy-wire-pieces-carry-no-radius";
  board.pieces = [ownFoot, ownCarrier, ownPlane, eTank, eFoot, eCarrier, ePlane];
  const frame = forSeat(board, "blue", 0);
  for (const enemy of [eTank, eFoot, eCarrier]) {
    want(idsIn(frame).includes(enemy.id), A,
      "the fixture is dead: an enemy piece inside the spotter's radius does not ride the frame");
    const cell = pieceIn(frame, enemy.id);
    want(cell && cell.sightR2 === null, A,
      "an enemy wire piece carries sightR2 " + (cell ? JSON.stringify(cell.sightR2) : "(absent)")
      + " - the viewer is handed the enemy's scanning radius (Manual p.20 keeps it hidden)");
  }
  // The enemy aircraft is a double-gated member: null via the owner gate AND via the no-lane rung.
  // It rides the frame only if the spotter's box sees it; when it does, its cell must also be null.
  const airRides = idsIn(frame).includes(ePlane.id);
  if (airRides) {
    want(pieceIn(frame, ePlane.id).sightR2 === null, A,
      "the enemy aircraft's wire cell carries a radius - the double gate leaked on the enemy side");
  }

  // ---- B: the no-lane rung's wire consequence - the own aircraft carries null ------------------
  const B = "pb1004-own-aircraft-wire-piece-carries-no-radius";
  want(idsIn(frame).includes(ownPlane.id), B, "the own aircraft does not ride the frame");
  const airCell = pieceIn(frame, ownPlane.id);
  want(airCell && airCell.sightR2 === null, B,
    "the own aircraft's wire cell carries sightR2 " + (airCell ? JSON.stringify(airCell.sightR2) : "(absent)")
    + " - the client draws a disc (0 included) instead of keeping the box (render.mjs:289)");

  // ---- C: the control - own pieces carry their class radius -----------------------------------
  const C = "pb1004-own-ground-sea-pieces-carry-their-class-radius";
  const carrierCell = pieceIn(frame, ownCarrier.id);
  const footCell = pieceIn(frame, ownFoot.id);
  want(carrierCell && carrierCell.sightR2 === 37, C,
    "the own carrier's wire cell carries sightR2 " + (carrierCell ? JSON.stringify(carrierCell.sightR2) : "(absent)")
    + ", expected 37 (pb762's literal for class 4)");
  want(footCell && footCell.sightR2 === 26, C,
    "the own infantry's wire cell carries sightR2 " + (footCell ? JSON.stringify(footCell.sightR2) : "(absent)")
    + ", expected 26 (pb762's literal for class 0)");

  // ---- D: the gate survives the full load door -------------------------------------------------
  const D = "pb1004-the-owner-gate-survives-the-load-door";
  board.pieces = [ownFoot, ownCarrier, eTank, eFoot, eCarrier];
  const saved = packMatch(board);
  want(saved && typeof saved === "object", D, "packMatch returned nothing");
  const reloaded = unpackMatch(saved);
  want(reloaded && Array.isArray(reloaded.pieces), D, "unpackMatch did not rebuild the row");
  const frame2 = forSeat(reloaded, "blue", 0);
  for (const enemy of [eTank, eFoot, eCarrier]) {
    const cell = pieceIn(frame2, enemy.id);
    want(cell && cell.sightR2 === null, D,
      "after the load door an enemy wire piece carries sightR2 "
      + (cell ? JSON.stringify(cell.sightR2) : "(absent)") + " - the gate reads state the door dropped");
  }
  const carrier2 = pieceIn(frame2, ownCarrier.id);
  const foot2 = pieceIn(frame2, ownFoot.id);
  want(carrier2 && carrier2.sightR2 === 37, D,
    "after the load door the own carrier's wire cell carries sightR2 "
    + (carrier2 ? JSON.stringify(carrier2.sightR2) : "(absent)") + ", expected 37");
  want(foot2 && foot2.sightR2 === 26, D,
    "after the load door the own infantry's wire cell carries sightR2 "
    + (foot2 ? JSON.stringify(foot2.sightR2) : "(absent)") + ", expected 26");

  if (fails.length) throw new Error(fails.join("\n"));

  console.log("pb1004 (A): every spotted enemy wire piece carries sightR2 null"
    + (airRides ? " (the enemy aircraft included - double-gated)" : " (the enemy aircraft did not ride the frame)"));
  console.log("pb1004 (B): the own aircraft's wire cell carries sightR2 null - the box stands in");
  console.log("pb1004 (C): own carrier 37, own infantry 26 - the gate ships the viewer's own radius");
  console.log("pb1004 (D): the same facts ride back through packMatch/unpackMatch");
}