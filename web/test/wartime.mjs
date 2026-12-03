// PB-245b: 1986 and 2023 open in the COLD WAR (manual printed p.31), so a node fixture that asserts
// a WARTIME rule has to leave the peace first - exactly what a player does by pressing Begin
// Hostilities. One helper, so the decision is visible in each file instead of a copied incantation.
//
// PB-507: the window is a REAL-TIME count (DS:0x157E units at 59.17/s), so a fixture can no longer
// 'reach' its end by advancing rounds. A wartime fixture is not a peace fixture: this one declares
// the window already spent, in the same spirit as the old helper jumping to the config's last
// mandatory round. A test that grades the window itself does not call this.
import { openMatch } from "../server/match.mjs";
import { peaceActive, resumeWar } from "../server/peace.mjs";

export function atWar(match) {
  if (!match || !peaceActive(match)) return match;
  match.peace.units = 0;
  match.peace.tickedAt = 0;
  const round = Math.max(Number(match.round) || 0, 0);
  const out = resumeWar(match, "blue", round);
  if (!out || out.error) throw new Error("could not leave the cold war: " + (out && out.error));
  match.round = round;
  return match;
}

// A fixture's match, already at war. Same arguments as openMatch.
export function warMatch(era, sites, options) {
  const match = atWar(openMatch(era, sites, options));
  // PB-468 step 2: a fixture that grades what an air mission DOES fixes the air stream to two zero
  // rolls - a mission can now fail, and these pins grade the damage, not the odds.
  match.airRng = { state: 10359 };
  return match;
}
