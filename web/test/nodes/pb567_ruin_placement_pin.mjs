// Node pin: PB-567 — what the PORT does when a city is a ruin (type 0 after PB-546).
//
// RE question (PM 13126): does a nuked ruin cell block buy-drop or placement in the ORIGINAL? The
// answer is still open; this file changes NO behaviour. It pins what the port does today so the PM
// can rule against a measurement instead of a description.
//
// PB-546's shape: the nuke keeps the site row and its kind, keeps owner/country_id, and writes
// `type: 0` (the subtype byte). PB-568 (PM 13148) then shipped the other half of the same byte: the
// strike zeroes the OWNER too (bits 7:6, decompiled.c 2693), so a struck city that nobody has
// re-taken is an unowned ruin. placement.mjs keys the mask on owner + kind and never reads `type`,
// so the port's rule is the ownership gate, not the subtype: an OWNED type-0 city stays a legal site
// (that is the ruin a ground unit has re-taken, PB-568 AC3), and an unowned one is not offered.
//
// The pin is deliberately paired: a type-0 OWNED city is legal (current behaviour), and a type-0
// city with no owner is not offered (the ownership gate, which is the likely original mechanism).
import { canPlace, placementMask } from "../../server/placement.mjs";
import { warMatch } from "../wartime.mjs";

export const name = "pb567_ruin_placement_pin";

function fail(message) {
  throw new Error(message);
}

const W = 320;
const H = 136;

function board() {
  const terrain = ["ocean", "docks", "shallows", "lake", "capital", "base", "city", "oilfield",
    "plain", "forest", "mountain", "desert", "jungle", "polar", "wasteland", "facility"];
  const cells = new Array(W * H).fill(0);
  for (let y = 40; y <= 60; y += 1) {
    for (let x = 60; x <= 100; x += 1) cells[y * W + x] = 8;
  }
  return { width: W, height: H, cells, terrain };
}

function matchWith(sites) {
  const match = warMatch("1986", []);
  match.sites = sites.map((site) => ({ ...site }));
  // PB-633: the measured 1986 roster is cleared here - this pin grades the mask, and an opening
  // piece standing on a site cell would make the mask read 0 for a reason the card never claimed.
  match.pieces = [];
  return match;
}

export async function run() {
  const grid = board();

  // PB-546's record: the row survives, owner and kind survive, the subtype is 0.
  const ruinOwned = { id: 1, name: "Ruin", x: 80, y: 50, kind: "city", owner: "blue", type: 0 };
  const cityLive = { id: 2, name: "Home", x: 82, y: 50, kind: "city", owner: "blue", type: 4 };

  {
    const match = matchWith([ruinOwned, cityLive]);
    const mask = placementMask(match, "blue", "infantry", grid);
    const at = (x, y) => mask.mask[y * W + x];
    if (at(80, 50) !== 1) fail("PIN: an OWNED type-0 city is not offered to a land buy: mask=" + at(80, 50));
    if (at(82, 50) !== 1) fail("PIN: a live type-4 city is not offered: mask=" + at(82, 50));
    const placed = canPlace(match, "blue", "infantry", 80, 50, grid);
    if (placed.error) fail("PIN: canPlace refused the owned ruin: " + placed.error);
    if (!placed.site || placed.site.id !== 1) fail("PIN: canPlace resolved the wrong site: " + JSON.stringify(placed.site));
    if (!placed.place || placed.place.x !== 80 || placed.place.y !== 50) {
      fail("PIN: canPlace placed the unit off the ruin cell: " + JSON.stringify(placed.place));
    }
    console.log("pb567_ruin_placement_pin: owned type-0 city is legal (mask 1, canPlace site 1 at 80,50)");
  }

  // Contrast: the ownership gate. If the original zeroes 0x1102, the ruin becomes this record.
  {
    const unowned = { ...ruinOwned, owner: null };
    const match = matchWith([unowned]);
    const mask = placementMask(match, "blue", "infantry", grid);
    // With no friendly site at all the mask builder may refuse outright; both shapes mean the
    // unowned ruin is not offered, which is the point of the contrast.
    if (!mask.error && mask.mask[50 * W + 80] !== 0) {
      fail("PIN: an unowned type-0 city is offered to a land buy (mask=" + mask.mask[50 * W + 80] + ")");
    }
    const placed = canPlace(match, "blue", "infantry", 80, 50, grid);
    if (!placed.error) fail("PIN: canPlace accepted an unowned ruin: " + JSON.stringify(placed));
    console.log("pb567_ruin_placement_pin: unowned type-0 city is refused ("
      + String(placed.error).slice(0, 80) + ")");
  }

  // The gate is kind, not subtype: a type-0 oil field is not a placement site either way.
  {
    const well = { id: 3, name: "Well", x: 84, y: 50, kind: "oilfield", owner: "blue", type: 0 };
    const match = matchWith([well]);
    const mask = placementMask(match, "blue", "infantry", grid);
    if (!mask.error && mask.mask[50 * W + 84] !== 0) fail("PIN: a type-0 oil field was offered to a land buy");
    console.log("pb567_ruin_placement_pin: type-0 non-city is refused by kind");
  }

  console.log("PB567_RUIN_PLACEMENT_PIN OK");
}
