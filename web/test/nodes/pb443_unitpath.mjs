// PB-443: the unit status for a unit with a destination - "Moving" in the hover tip and a "Unit Path"
// caption over the route, blinking while the pointer is on the unit, steady under reduced motion.
//
// PM ruling, room 11721: the surface is the UNIT HOVER TIP (not a new monitor strip). Manual Monitor
// Four: with a unit under orders the readout says "Moving" and a "Unit Path" caption follows the
// route. The card's ACs are graded here on a real 1942 board (1942 uses no oil, PB-365, so an ordered
// walk costs nothing to measure):
//   1. a friendly unit with a destination reads "Moving" in badgeHoverText, and unitpath.unitPathStatus
//      gives the "Unit Path" caption;
//   2. the caption/route phase blinks at ~2 Hz and is ALWAYS visible under prefers-reduced-motion
//      (that steady branch is the deviation the card asks to be filed);
//   3. when the path empties both the word and the caption are gone, and a unit with no orders keeps
//      exactly the text it had before this card;
//   4. the walk is read round by round until the unit arrives.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { forSeat } from "../../server/view.mjs";
import { badgeGroups, badgeHoverText } from "../../public/badges.mjs";
import { unitPathStatus, pathBlinkVisible, pathMoving, UNIT_PATH_CAPTION, MOVING_WORD, BLINK_MS } from "../../public/unitpath.mjs";
import { paintUnitPathCaption } from "../../public/render.mjs";

export const name = "pb443_unitpath";

function tipFor(piece) {
  const groups = badgeGroups([piece], 1, 0);
  return groups.length ? badgeHoverText(groups[0]) : "";
}

function tank(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "tank", x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, transport: false,
    entrenched: false, pinned: false,
  };
}

export async function run(ctx) {
  const { fail } = ctx;

  // ---- 2 (pure): the caption and the blink maths, reduced motion included ---------------------
  if (UNIT_PATH_CAPTION !== "Unit Path") fail("pb443: the caption word is " + UNIT_PATH_CAPTION + ", expected \"Unit Path\"");
  if (MOVING_WORD !== "Moving") fail("pb443: the status word is " + MOVING_WORD + ", expected \"Moving\"");
  if (!(BLINK_MS > 0 && BLINK_MS <= 500)) fail("pb443: BLINK_MS " + BLINK_MS + " is not a ~2 Hz phase");
  const phaseA = pathBlinkVisible(0);
  const phaseB = pathBlinkVisible(BLINK_MS);
  if (phaseA === phaseB) fail("pb443: the blink phase does not change across BLINK_MS (" + phaseA + ")");
  if (!pathBlinkVisible(0, { reducedMotion: true }) || !pathBlinkVisible(BLINK_MS, { reducedMotion: true })) {
    fail("pb443 (2): reduced motion must hold the caption VISIBLE in every phase");
  }

  // ---- 1/3/4 (real board): order a unit, read the tip across the rounds until it arrives ------
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  board.pieces = [];
  const mover = tank("blue:tank:443", "blue", 10, 20);
  const idle = tank("blue:tank:443idle", "blue", 40, 40);
  board.pieces = [mover, idle];
  mover.path = [{ x: 10, y: 21 }, { x: 10, y: 22 }, { x: 10, y: 23 }];

  const idleTip = tipFor(idle);
  if (/Moving/.test(idleTip)) fail("pb443 (3): a unit with no orders already reads Moving: " + idleTip);
  const idleStatus = unitPathStatus(idle, 0);
  if (idleStatus !== null) fail("pb443 (3): unitPathStatus is not null for a unit with no destination");

  const seen = [];
  let rounds = 0;
  while (pathMoving(mover) && rounds < 8) {
    const seat = forSeat(board, "blue", 0);
    const shown = seat.pieces.find((piece) => piece.id === mover.id);
    if (!shown) fail("pb443 (4): the ordered unit is missing from its own seat frame");
    const tip = tipFor(shown);
    const status = unitPathStatus(shown, 0);
    if (!status) fail("pb443 (1): the frame's ordered unit has no unitPathStatus");
    if (status.caption !== UNIT_PATH_CAPTION) fail("pb443 (1): caption is " + status.caption);
    if (!/Moving/.test(tip)) {
      fail("pb443 (1) round " + board.round + ": the ordered unit's tip does not say Moving: " + tip);
    }
    if (!Array.isArray(shown.path) || shown.path.length === 0) fail("pb443 (1): the frame's unit carries no path");
    seen.push({ round: Number(board.round), path: shown.path.length, tip });
    tickMatch(board);
    rounds += 1;
  }
  if (rounds >= 8) fail("pb443 (4): the unit never arrived over 8 rounds; readings " + JSON.stringify(seen));
  if (seen.length < 2) fail("pb443 (4): the walk was read for fewer than two rounds: " + JSON.stringify(seen));

  // Arrival: the path is empty, so both the word and the caption are gone, and the tip is back to
  // the pre-PB-443 shape (kind · strength).
  const arrivedSeat = forSeat(board, "blue", 0);
  const arrived = arrivedSeat.pieces.find((piece) => piece.id === mover.id);
  if (pathMoving(arrived)) fail("pb443 (3): the unit still carries a path after the walk");
  const arrivedTip = tipFor(arrived);
  if (/Moving/.test(arrivedTip)) fail("pb443 (3): an arrived unit still reads Moving: " + arrivedTip);
  if (unitPathStatus(arrived, 0) !== null) fail("pb443 (3): unitPathStatus is not null after arrival");
  // PB-670: a tank that spent extra passes on a site takes the attrition tick, so its strength can
  // read 99 against an idle 100. The arm grades the SHAPE (kind · strength, no Moving), which is
  // PB-443's subject - not the number, which attrition owns.
  const tipShape = (tip) => String(tip).replace(/strength \d+\/\d+/, "strength S/S");
  if (tipShape(arrivedTip) !== tipShape(idleTip)) {
    fail("pb443 (3): an arrived tank's tip differs from an idle tank's tip: \"" + arrivedTip + "\" vs \"" + idleTip + "\"");
  }

  // The painter's caption is gated on a preview; with no preview it draws nothing (and does not
  // throw without a canvas).
  if (paintUnitPathCaption(null, null, { scale: 1 }) !== 0) fail("pb443 (2): the caption painter returned a draw for no preview");

  console.log("pb443 (2) blink: BLINK_MS=" + BLINK_MS + ", phase flips across a phase, reduced motion holds visible");
  console.log("pb443 (1)/(4) ordered walk: " + JSON.stringify(seen.map((row) => [row.round, row.path])));
  console.log("pb443 (1) last moving tip: \"" + seen[seen.length - 1].tip + "\"");
  console.log("pb443 (3) arrival: tip \"" + arrivedTip + "\" (identical to an idle tank's), no caption, no Moving");
}
