// PB-954 node leg: the carrier-based air-readiness BRIEFING gate — the server's answer the page
// renders, which the ORDER doors pin (pb296a arm (e) "carrier-no-loaded-transfer p.25", pb296b
// arm (f) "carrier-no-paradrop p.25") but the BRIEFING side never did. grep carrierBased
// web/test/ is empty at the cut.
//
// Manual printed p.25 (via pb296a / pb296b / pb876): a carrier-based plane "can do neither a
// loaded transfer nor a paradrop." The order doors enforce that (transferPlane refuses, paradrop
// refuses). This leg pins the side the PAGE reads before the click:
//   - airBriefing's `carrierBased` flag (web/server/air.mjs:306), which app.js:1602 reads to say
//     "A carrier-based aircraft cannot make a loaded transfer" instead of a bare refusal; and
//   - the paradrop mission's menu exclusion (air.mjs:323, `allowed: left === 0 &&
//     !basedOnCarrier(...)`), which is what keeps "drop" OUT of briefing.missions for a
//     carrier-based plane (absent, not greyed — the PB-293/PB-296b menu shape).
// The rule is Manual p.25; the BRIEFING presentation (a flag + a menu that drops Paradrop) is the
// port's way of pre-communicating that rule - the Manual states the rule, not the menu shape.
// PORT DECISION (standing, pin header): the carrierBased flag and the Paradrop menu exclusion are
// the port's own answer, pinned here and not claimed as recovered. Both doors behind it are pinned.
//
// Every arm names its letter in the fail line, so a mutant can say which rule it broke:
//   (a) a plane on a FRIENDLY carrier's cell is briefed carrierBased === true
//   (b) that plane's mission menu is ABSENT "drop" and KEEPS patrol/strike/bomb/transfer
//   (c) control: a plane with NO carrier is carrierBased === false and its menu HAS "drop"
//   (d) an ENEMY carrier on the same cell does not base you (side check): false + drop present
//   (e) a FRIENDLY carrier on a DIFFERENT cell does not base you (cell check): false + drop present
// (c) is the control that keeps (d)/(e) honest; (a)/(b)/(d)/(e) are each reddened by exactly one
// mutant in web/test/mutants/pb954_carrier_briefing_mutants.py. The matches are built in-process
// (air_missions.mjs / pb296a shape): no board, no HTTP, no disk-backed state.

import { airBriefing } from "../../server/air.mjs";

export const name = "pb954_carrier_briefing_guard";

const SITE = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };
function mk(pieces, extra = {}) {
  return { era: "1986", round: 1, pieces, sites: [SITE], capitals: {}, sides: {}, airRng: { state: 10359 }, ...extra };
}
function plane(id, side, x, y, extra = {}) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, ...extra };
}
function carrier(id, side, x, y) {
  return { id, side, domain: "sea", kind: "carrier", x, y, path: [], pace: 1, strength: 100 };
}
function modes(b) {
  return b.missions.map((m) => m.mode);
}

export async function run(ctx) {
  const { fail } = ctx;
  const brief = (pieces) => {
    const list = airBriefing(mk(pieces), "blue");
    if (list.length !== 1) {
      fail("pb954: (a) the briefing is not one entry per own aircraft: " + list.length);
    }
    return list[0];
  };

  // ---- (a) a plane on a friendly carrier's cell is carrier-based --------------------------------
  {
    const b = brief([plane("p1", "blue", 80, 44), carrier("c1", "blue", 80, 44)]);
    if (b.carrierBased !== true) {
      fail("pb954: (a) a plane standing on a friendly carrier's cell is not briefed carrierBased (Manual p.25: a carrier-based plane can do neither a loaded transfer nor a paradrop)");
    }
  }

  // ---- (b) that plane's menu is ABSENT "drop", and keeps the rest -------------------------------
  {
    const b = brief([plane("p1", "blue", 80, 44), carrier("c1", "blue", 80, 44)]);
    const m = modes(b);
    if (m.includes("drop")) {
      fail("pb954: (b) a carrier-based plane's mission menu offers Paradrop; the p.25 sentence bars it, and the menu must be absent, not greyed (PB-293/PB-296b shape)");
    }
    for (const want of ["patrol", "strike", "bomb", "transfer"]) {
      if (!m.includes(want)) {
        fail("pb954: (b) the carrier-based menu dropped " + want + " as well; only Paradrop is barred by the carrier clause");
      }
    }
  }

  // ---- (c) control: no carrier, so NOT carrier-based and Paradrop IS offered --------------------
  {
    const b = brief([plane("p1", "blue", 80, 44)]);
    if (b.carrierBased !== false) {
      fail("pb954: (c) control failed - a plane with no carrier on its cell is briefed carrierBased, so the carrier arms would pass by basing everything");
    }
    if (!modes(b).includes("drop")) {
      fail("pb954: (c) control failed - a ready land-based plane's menu has no Paradrop, so 'drop absent' would prove nothing");
    }
  }

  // ---- (d) an ENEMY carrier on the same cell does not base you (side check) ---------------------
  {
    const b = brief([plane("p1", "blue", 80, 44), carrier("c1", "red", 80, 44)]);
    if (b.carrierBased !== false) {
      fail("pb954: (d) a red carrier on the plane's cell bases the blue plane; the clause is a FRIENDLY carrier (Manual p.25)");
    }
    if (!modes(b).includes("drop")) {
      fail("pb954: (d) an enemy carrier on the cell barred the blue plane's Paradrop; only a friendly carrier does");
    }
  }

  // ---- (e) a friendly carrier on a DIFFERENT cell does not base you (cell check) ----------------
  {
    const b = brief([plane("p1", "blue", 80, 44), carrier("c1", "blue", 82, 46)]);
    if (b.carrierBased !== false) {
      fail("pb954: (e) a friendly carrier two cells away bases the plane; the clause is the carrier that HOLDS THE PLANE'S CELL");
    }
    if (!modes(b).includes("drop")) {
      fail("pb954: (e) an off-cell carrier barred the plane's Paradrop; the cell the plane stands on is what counts");
    }
  }
}