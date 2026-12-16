// Node test: PB-808 — the site score is FUN_107e_0fa4's SHORTLIST and its PAIRING PASS, not the
// signed strength/25 sum the file carried while the score was read at the sign.
//
// The card: "port the FUN_107e_0fa4 site score in place of the 0xea6e enemy-proximity sign, then
// re-measure PB-801 air rows on seeds 8100". Each arm below is one property the bytes give the
// score, and each expectation is DERIVED HERE from the map and the cited formula, never read back
// out of the function under test: the approach sweep is re-walked with the walker's own bresenham
// and terrain ids, the weight is recomputed, and the arm asserts the SCORE the pairing must leave.
//
//   calm-own-capital   nothing near it -> 0 (no shortlist, no sum: 107e:13f1-13fe).
//   enemy-beside       one hostile tank, 100 strength, 3 cells from our capital -> -(weight):
//                      weight = (radius - route) * (strength - penalty) / 100 (107e:1321-1338), the
//                      home capital's radius is 25 (107e:1025), and the hostile ladder charges 2
//                      (107e:12c4-12d1). Not strength/25.
//   route-floor        a hostile 2 cells out has a route under 3 and is charged 0 (107e:1316-131c),
//                      so its weight is the full radius' worth - one weight above the 3-cell one.
//   paired             a garrison on the capital cancels the tank: the pairing pass takes the most
//                      negative entry and the largest entry above it and zeroes BOTH
//                      (107e:143f-1456), so the score is 0, not the difference of weights.
//   interception       a weaker friendly tank that can reach the hostile inside one and a half times
//                      the hostile's own route cancels it too (107e:1462-14e3).
//   floor-drop         a friendly entry SMALLER than the largest unanswered threat is discarded
//                      (107e:153e-1555): the score is the threat alone, not threat + friend.
//   far-entry          the weight shrinks toward the radius edge: a hostile 24 cells out scores its
//                      own weight, not strength/25.
//   beyond-radius      a hostile at 26 cells is not a candidate at all (107e:11bb-11c1): 0.
//   friend-threshold   a friendly unit under the 20-value collection threshold is not collected
//                      (107e:12f3-1306).
//   exe-sign           siteScoreExe is the exe's own return value, own-site flip included
//                      (107e:156b-157d): negated against siteThreat's orientation.
//
// The board sits on row 30, x 154.., which the shipped grid paints as open land (ids 8/6/9, walker
// cost 0), so the route of a line is its cell count and the arms are about the WEIGHT and the
// PAIRING rather than about which terrain the map happens to have there.
import { siteScoreExe, siteShortlist, siteThreat, threatenedSites } from "../../server/bot.mjs";
import { bresenham, terrainIdAt } from "../../server/move.mjs";
import { pathCostFor } from "../../server/rules.mjs";

export const name = "pb808_site_score";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const CAPITAL = { id: 17, x: 154, y: 30, kind: "capital", type: 1, owner: "blue" };
const CAPITAL_RADIUS = 25;   // 107e:1025, the home capital's local_28
const HOSTILE_LADDER = 2;    // 107e:1049-1060, local_16 while the site's kind nibble is under 5

function board(pieces) {
  return {
    era: "1942",
    round: 5,
    pieces,
    sites: [{ ...CAPITAL }],
    capitals: { blue: { x: CAPITAL.x, y: CAPITAL.y }, red: { x: 20, y: 20 } },
  };
}

function piece(id, side, kind, x, y, strength = 100) {
  return { id, side, kind, domain: "land", x, y, strength, maxStrength: 100, path: [], pace: 1, facing: null };
}

// The approach sweep, re-derived: FUN_16ee_0728 mode 5 counts the cells of the piece-to-site line
// (start counted, destination not: 16ee:5474 counts the start, 5484 runs n-1 times) into cheap
// (class <= 2) and rough (class > 2), and sums the walker's DS:0x011C byte capped at 100.
function sweep(from, to) {
  const cells = bresenham(from, to);
  let cheap = 0;
  let rough = 0;
  let cost = 0;
  for (let i = 0; i < cells.length - 1; i += 1) {
    const raw = terrainIdAt(cells[i].x, cells[i].y);
    const terrain = raw === null || raw === undefined ? 8 : Number(raw);
    if (terrain <= 2) cheap += 1;
    else rough += 1;
    cost += pathCostFor(terrain);
    if (cost >= 100) cost = 100;
  }
  return { cheap, rough, cost, route: (cheap >> 1) + rough };
}

// The shortlist weight, 107e:12a2-1342, for one piece against a site. `hostilesBefore` is how
// many hostile entries the scan collected earlier, which is how far the local_16 ladder has halved.
// `opts` carries the site (default: the home capital), the acting seat, and the site's own local_28
// for the weight's radius: 25 for the flagged home capital, 20 for any other city-like kind
// (1352-1356), which is what a NEUTRAL capital reads.
function weightOf(sidePiece, hostilesBefore = 0, opts = {}) {
  const site = opts.site || CAPITAL;
  const acting = opts.acting || "blue";
  const radius = opts.radius || CAPITAL_RADIUS;
  const line = sweep(sidePiece, site);
  const infantry = String(sidePiece.kind) === "infantry";
  // The site's band: its owner, else the acting seat (107e:1030 ORs the seat's band into a neutral
  // byte). A piece whose side is not that band is the hostile the sign follows.
  const hostile = sidePiece.side !== (site.owner || acting);
  const penalty = (infantry ? Math.min(200, line.cost * 2) : line.cost)
    + (hostile ? HOSTILE_LADDER >> hostilesBefore : 0);
  const route = infantry ? line.route + line.rough : line.route;
  const charged = route < 3 ? 0 : route;                       // 107e:1316-131c
  const value = Math.max(10, Number(sidePiece.strength) - penalty);
  return { weight: Math.max(1, Math.trunc(((radius - charged) * value) / 100)), route, charged };
}

export async function run() {
  const HOME = { x: CAPITAL.x, y: CAPITAL.y };

  // ---- calm-own-capital -------------------------------------------------------------------------
  const calm = board([]);
  const calmScore = siteThreat(calm, calm.sites[0], "blue");
  must(calmScore === 0,
    "PB808-calm-capital: an own capital with nothing near it scored " + calmScore + ", not 0");
  must(siteShortlist(calm, calm.sites[0], "blue").length === 0,
    "PB808-calm-capital: the shortlist is not empty on an empty board");
  must(threatenedSites(calm, "blue").length === 0,
    "PB808-calm-capital: threatenedSites lists a site on a board with no hostile piece");

  // ---- enemy-beside -----------------------------------------------------------------------------
  const tank = piece("red:tank", "red", "tank", HOME.x + 3, HOME.y);
  const tankW = weightOf(tank);
  const retired = Math.floor(Number(tank.strength) / 25);
  must(tankW.weight !== retired,
    "PB808-enemy-beside: the derived weight " + tankW.weight + " equals the retired strength/25 ("
      + retired + "), so this arm cannot tell the two forms apart on this map");
  const withTank = board([tank]);
  const tanked = siteThreat(withTank, withTank.sites[0], "blue");
  must(tanked === -tankW.weight,
    "PB808-enemy-beside: one hostile tank at 100 strength 3 cells from our capital should score "
      + (-tankW.weight) + " ((radius 25 - route) * value / 100, 107e:1321-1338; sweep "
      + JSON.stringify(sweep(tank, CAPITAL)) + "), scored " + tanked
      + ". A score of -" + retired + " here is the retired strength/25 form");
  const listed = threatenedSites(withTank, "blue");
  must(listed.length === 1 && listed[0].site.id === CAPITAL.id,
    "PB808-enemy-beside: the threatened list should hold exactly the capital, holds " + listed.length);

  // ---- route-floor ------------------------------------------------------------------------------
  const near = piece("red:near", "red", "tank", HOME.x + 2, HOME.y);
  const nearW = weightOf(near);
  must(nearW.route < 3 && nearW.charged === 0,
    "PB808-route-floor: the fixture's 2-cell line gave route " + nearW.route
      + ", which is not under the 3-cell floor (107e:1316-131c) - the arm is not testing the floor");
  const nearBoard = board([near]);
  const nearScore = siteThreat(nearBoard, nearBoard.sites[0], "blue");
  must(nearScore === -nearW.weight,
    "PB808-route-floor: a route under 3 cells is charged 0, so a hostile 2 cells out scores by the "
      + "full radius and reads " + (-nearW.weight) + "; scored " + nearScore);
  must(nearScore < tanked,
    "PB808-route-floor: the 2-cell hostile (" + nearScore + ") must read MORE threat than the "
      + "3-cell one (" + tanked + "), because neither pays for its approach");

  // ---- paired -----------------------------------------------------------------------------------
  const guard = piece("blue:inf", "blue", "infantry", HOME.x, HOME.y);
  const guardW = weightOf(guard);
  must(guardW.weight > tankW.weight,
    "PB808-paired: the garrison's derived weight " + guardW.weight + " must exceed the tank's "
      + tankW.weight + " for the pairing to have a taker at all");
  const held = board([tank, guard]);
  const heldScore = siteThreat(held, held.sites[0], "blue");
  must(heldScore === 0,
    "PB808-paired: a friendly infantry standing on the capital with one hostile tank beside it "
      + "cancels to 0 through the pairing pass (107e:143f-1456 zeroes both); scored " + heldScore
      + ", and " + (guardW.weight - tankW.weight) + " is the plain sum this arm exists to exclude");

  // ---- interception -----------------------------------------------------------------------------
  const far = piece("red:far", "red", "tank", HOME.x + 10, HOME.y);
  const farW = weightOf(far);
  const screen = piece("blue:screen", "blue", "tank", HOME.x + 7, HOME.y, 40);
  const screenW = weightOf(screen);
  const screenReach = screenW.charged + Math.floor(Math.hypot(3, 0));
  must(screenW.weight < farW.weight,
    "PB808-interception: the screen's derived weight " + screenW.weight + " must sit UNDER the "
      + "threat " + farW.weight + ", or the taker arm cancels the pair and this arm never reads");
  must(screenReach <= farW.charged + Math.trunc(farW.charged / 2),
    "PB808-interception: the screen's reach " + screenReach + " must fit inside 3/2 of the hostile's "
      + "route " + farW.charged + " on this map, or the arm is not an interception");
  const screened = board([far, screen]);
  const screenScore = siteThreat(screened, screened.sites[0], "blue");
  must(screenScore === 0,
    "PB808-interception: a friendly unit that can reach the hostile inside 3/2 of the hostile's "
      + "route (107e:1462-14e3) cancels the pair, so the score is 0; scored " + screenScore
      + ", and " + (screenW.weight - farW.weight) + " is the sum without the arm");

  // ---- floor-drop -------------------------------------------------------------------------------
  const weak = piece("blue:weak", "blue", "tank", HOME.x, HOME.y + 15, 40);
  const weakW = weightOf(weak);
  const weakReach = weakW.charged + Math.floor(Math.hypot(10, 15));
  must(weakW.weight < farW.weight,
    "PB808-floor-drop: the distant friend's derived weight " + weakW.weight + " must sit under the "
      + "threat " + farW.weight + " for the floor to have anything to drop");
  must(weakReach > farW.charged + Math.trunc(farW.charged / 2),
    "PB808-floor-drop: the distant friend's reach " + weakReach + " must sit outside 3/2 of the "
      + "hostile's route, or the interception arm takes the pair instead");
  const floored = board([far, weak]);
  const floorScore = siteThreat(floored, floored.sites[0], "blue");
  must(floorScore === -farW.weight,
    "PB808-floor-drop: a friendly entry smaller than the largest unanswered threat is dropped "
      + "(107e:153e-1555), so the score is the threat " + (-farW.weight) + " alone; scored "
      + floorScore + ", and " + (weakW.weight - farW.weight) + " is the sum that kept it");

  // ---- far-entry --------------------------------------------------------------------------------
  const distant = piece("red:distant", "red", "tank", HOME.x + 24, HOME.y);
  const distantW = weightOf(distant);
  must(distantW.weight < tankW.weight,
    "PB808-far-entry: a 24-cell hostile's weight " + distantW.weight + " must sit under the 3-cell "
      + "one's " + tankW.weight + ", or the arm is not testing the radius scaling at all");
  const distantBoard = board([distant]);
  const distantScore = siteThreat(distantBoard, distantBoard.sites[0], "blue");
  must(distantScore === -distantW.weight,
    "PB808-far-entry: a hostile 24 cells out is inside the 25-cell radius and scores its own weight "
      + (-distantW.weight) + "; scored " + distantScore);

  // ---- beyond-radius ----------------------------------------------------------------------------
  const outside = piece("red:outside", "red", "tank", HOME.x + 26, HOME.y);
  const outsideBoard = board([outside]);
  const outsideScore = siteThreat(outsideBoard, outsideBoard.sites[0], "blue");
  must(outsideScore === 0,
    "PB808-beyond-radius: a hostile at 26 cells is outside the capital's 25-cell radius "
      + "(107e:1036-103c, 11bb-11c1) and is not a candidate, scored " + outsideScore);

  // ---- friend-threshold -------------------------------------------------------------------------
  const thin = piece("blue:thin", "blue", "infantry", HOME.x, HOME.y, 18);
  const threshold = board([tank, thin]);
  const thresholdRows = siteShortlist(threshold, threshold.sites[0], "blue");
  must(thresholdRows.length === 1,
    "PB808-friend-threshold: an 18-strength friendly infantry is under the 20-value collection "
      + "threshold (107e:12f3-1306) and must not be collected; the shortlist holds "
      + thresholdRows.length + " row(s)");
  const thresholdScore = siteThreat(threshold, threshold.sites[0], "blue");
  must(thresholdScore === -tankW.weight,
    "PB808-friend-threshold: the tank's " + (-tankW.weight) + " must stand with the thin garrison "
      + "present, scored " + thresholdScore);

  // ---- neutral-band ----------------------------------------------------------------------------
  // A NEUTRAL site carries no owner, and 107e:1030 ORs the ACTING seat's band into the site byte
  // before any reader sees it (0xc350 = 0xe942 ^ 0xc0 is that same band word, 1361-1363). So on a
  // neutral site the acting seat's own units are FRIENDS. The retired line compared
  // `piece.side === site.owner`; with no owner that comparison is false for every piece, so the
  // acting seat's own defender was collected as a threat and its own site read negative - which is
  // exactly the bug this arm exists to keep buried.
  const NEUTRAL = { id: 61, x: 154, y: 30, kind: "capital", type: 1 }; // the loader's neutral row: no owner
  const NEUTRAL_RADIUS = 20;                                          // 1352-1353, kind < 3 and not 0xe47e
  const neutralBoard = (pieces) => ({ era: "1942", round: 5, pieces, sites: [{ ...NEUTRAL }],
    capitals: { blue: { x: 20, y: 20 }, red: { x: 30, y: 30 } } });
  const ownOn = piece("blue:own", "blue", "infantry", NEUTRAL.x, NEUTRAL.y);
  const foeOn = piece("red:foe", "red", "infantry", NEUTRAL.x, NEUTRAL.y);
  const ownW = weightOf(ownOn, 0, { site: NEUTRAL, radius: NEUTRAL_RADIUS });
  const foeW = weightOf(foeOn, 0, { site: NEUTRAL, radius: NEUTRAL_RADIUS });
  const ownNeutral = neutralBoard([ownOn]);
  const ownNeutralScore = siteThreat(ownNeutral, ownNeutral.sites[0], "blue");
  must(ownNeutralScore === ownW.weight,
    "PB808-neutral-band: our own infantry standing on a NEUTRAL site is a FRIEND there - 107e:1030 "
      + "ORs the acting seat's band into a neutral byte - so it scores +" + ownW.weight + " and the "
      + "site is not threatened; scored " + ownNeutralScore + " (-" + ownW.weight
      + " is the retired `piece.side === site.owner` reading, where a neutral site's owner is nothing)");
  const foeNeutral = neutralBoard([foeOn]);
  const foeNeutralScore = siteThreat(foeNeutral, foeNeutral.sites[0], "blue");
  must(foeNeutralScore === -foeW.weight,
    "PB808-neutral-band: an ENEMY infantry on the same neutral site is the hostile and scores -"
      + foeW.weight + "; scored " + foeNeutralScore);
  // The two bands are the same rule, so the same board read by the other seat swaps them.
  const ownSeenByRed = siteThreat(ownNeutral, ownNeutral.sites[0], "red");
  must(ownSeenByRed === -foeW.weight,
    "PB808-neutral-band: the neutral site's band follows the ACTING seat - blue's own infantry is "
      + "the hostile to red on the same cell, so red must read -" + foeW.weight + " (the hostile "
      + "ladder's 2 is charged, which is why it is not -" + ownW.weight + "); scored " + ownSeenByRed);

  // ---- exe-sign ---------------------------------------------------------------------------------
  const exeScore = siteScoreExe(withTank, withTank.sites[0], "blue");
  must(exeScore === tankW.weight,
    "PB808-exe-sign: the exe's own return value negates an own-band site's shortlist sum "
      + "(107e:156b-157d), so the board that reads " + (-tankW.weight) + " in the port's orientation "
      + "reads +" + tankW.weight + " here, scored " + exeScore);
}
