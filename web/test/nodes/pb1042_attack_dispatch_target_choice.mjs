// PB-1042 node leg: arm (b) "which targets it picks first, as coded" - the NEAREST-FIRST facet.
// Owner: game.
//
// What the sea attack tail does, and what this leg grades:
//   ordersFor (bot.mjs) points every idle hull at an enemy ship through selectCombatTargets
//   (bot.mjs:439). That function collects the attacker's ALLOWED targets - a sea hull may only
//   strike enemy ships, an aircraft may strike ships AND air (T-032 B4 arm 2) - maps each to its
//   squared distance, SORTS ASCENDING on that distance (bot.mjs:450), and takes allowed[0]: the
//   NEAREST. The row it files carries that target and its distance (bot.mjs:449). This leg grades
//   the sort: with more than one enemy in the set the hull is pointed at the CLOSEST one, and the
//   distance on the order is that closest one's - not a farthest-first read, not "any".
//
// WHY THIS LEG EXISTS (the PB-1042 AC1 darkness probe, P-2 farthest-first):
//   At base 3368367 this facet was DARK. Reversing the sort to `b.distance - a.distance` and
//   running the four pins that exercise the door - t032_bot_combat, pb787_attack_tail,
//   pb242_sea_aim, pb806_tail_air - left ALL FOUR green
//   (/mnt/nas/host-ops/openchq/pb1042/darkness-probe.stdout). No in-tree pin put two enemies at
//   DIFFERENT distances in front of one attacker and asserted which one it took. t032 B4 arm 2
//   gives its ship attacker a single enemy ship, so its `shipRow.target.id === "red:ship"` cannot
//   speak to priority; its plane attacker does have two candidates, but the leg never reads which
//   one the plane chose. The ceiling (pb787), the refusal rule (pb787 a3) and the target SET
//   (t032) are all pinned elsewhere; the target PRIORITY was not.
//
//   The sibling facet of arm (b) - WHICH hulls the cap lets through, in slot order - is NOT dark
//   and is not re-pinned here: the AC1 probe P-1 (walk-reversed) reddened pb787 a3, because the
//   refused hull lands last under a reversed walk, the allowance exhausts, and its refusal note
//   vanishes. pb787 already guards that regression.
//
// LABEL (per the card): remake characterization; PB-636 open, not confirmed from the exe. The
//   original's select_combat_targets (FUN_107e_4c1c) target priority is not read here; this grades
//   the REMAKE's nearest-first sort as coded, and leaves the exe question open.
//
// Arms:
//   (b-nearest) one hull, three enemy ships at 8 / 20 / 40 cells: the order carries the 8-cell
//               ship and the distance field reads 8. A farthest-first sort reads 40 and reds here.

import { selectCombatTargets } from "../../server/bot.mjs";

export const name = "pb1042_attack_dispatch_target_choice";

const BOT = "blue";
const FOE = "red";

function ship(id, side, x, y) {
  return {
    id, side, domain: "sea", kind: "cruiser", x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100,
  };
}

export async function run(ctx) {
  const { fail } = ctx;
  const say = (what, actual) => fail(what + ": " + JSON.stringify(actual));

  // ---- (b-nearest): the hull is pointed at its CLOSEST enemy ship, and says that distance -------
  // remake characterization; PB-636 open, not confirmed from the exe.
  {
    // All four x are within CELL_W/2 (320/2 = 160) of each other, so squaredDistance's x-wrap
    // (bot.mjs:379-384) never fires and the distances are the plain cell gaps 8 / 20 / 40.
    const match = {
      pieces: [
        ship("blue:hull", BOT, 10, 40),
        ship("red:near", FOE, 18, 40),
        ship("red:mid", FOE, 30, 40),
        ship("red:far", FOE, 50, 40),
      ],
      sites: [], capitals: { blue: { x: 10, y: 40 }, red: { x: 50, y: 40 } },
      seats: { blue: { kind: "bot" }, red: { kind: "human" } },
      sides: { blue: { cash: 100000 }, red: { cash: 100000 } },
      opponentLevel: 5,
    };
    const rows = selectCombatTargets(match, BOT);
    if (rows.length !== 1) say("the one hull did not get exactly one target row", rows.map((r) => r.attacker.id));
    const row = rows.find((r) => r.attacker && r.attacker.id === "blue:hull");
    if (!row) say("the hull got no target row at all", rows);
    // The nearest-first claim, stated three ways so a farthest-first or any-first read cannot pass:
    // the target IS the 8-cell ship, the distance field IS 8, and the 40-cell ship is NOT it.
    if (row.target.id !== "red:near") {
      say("the hull was not pointed at its nearest enemy ship", { target: row.target.id, distance: row.distance });
    }
    if (row.distance !== 8) say("the target row's distance is not the nearest ship's 8 cells", row.distance);
    if (row.target.id === "red:far") say("the hull was pointed at the FARTHEST enemy ship", row.target.id);
  }
}