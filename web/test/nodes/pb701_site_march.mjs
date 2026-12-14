// pb701_site_march — the army march dispatches a SITE, and 1474 + 1701 admit movers to defend
// (PM 14800 §3, card as amended by 14805; frodo 14881/14882 order).
//
// THE RULE (decompiled.c 7f4a… md5 547f99f909c3e6dc737f71219cefc207)
//   2514  the army dispatch's order word is `param_2 | 0x200` — site | 0x200, not a bare cell.
//   1474  `(order & 0x200) == 0 || current_site == target`: a unit with no march order may be given
//         one; a unit already marching at a SITE may be re-tasked only to that same site.
//   1701  `0x400 == 0 || 0x31 < strength`: once a unit is moving it is re-taskable only above 49.
//   PB-695 ported 1701 at `dispatchGates` but left the defence candidate set idle-only, because
//   the port's march aimed at cells and carried no site word for 1474 to read (14803, 14800 §2).
//   PB-701 closes that: the march stamps its site, and defendSites admits movers through the pair.
//
// PORT DECISION, disclosed: the march still ORDERS a cell (the walker needs one); the site word is
// read back off the cell it ordered and the cell it aims at (`marchSiteFor`). The exe's destination
// *is* a site id; the port's grid needs the cell, so both travel.
//
// WHAT THIS NODE GRADES (each failure names its token)
//   PB701-march-site  on the real 1986 board every land dispatch leaves a legible site word:
//                     (mode & 0x200) set, an integer site that exists, and aiCommandProcess reading
//                     it as the marched arm on the next pass (2514 + 3765-3778)
//   PB701-admit50     a strength-50 mover ALREADY ordered onto the threatened site is re-tasked and
//                     files bot_defend (1474 satisfied, 1701 passes: `0x31 < 50`)
//   PB701-admit49     the same mover at strength 49 is NOT dispatched, and the refusal is 1701's
//   PB701-admit1474   a strength-90 mover ordered onto a DIFFERENT site is not diverted; the reason
//                     is 1474's, not the strength cap — 1701 alone would have admitted it
//   PB701-idle        an idle strength-12 unit is still admitted with no strength test (PB-695's
//                     set preserved exactly)
//   PB701-verbs       the pass stays inside the three-action cap on the real board, and the
//                     facility tail still runs (PB-679's starvation was the reason for the old cut)
//
// Mutants that must red this file: web/test/mutants/pb701_site_march_mutants.py
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import {
  aiCommandProcess,
  defendAdmission,
  defendSites,
  marchSiteFor,
  orderOf,
  ordersFor,
} from "../../server/bot.mjs";

export const name = "pb701_site_march";

function piece(id, x, y, extra = {}) {
  return { id, side: "blue", domain: "land", kind: "infantry", x, y, path: [], pace: 1,
    strength: 100, maxStrength: 100, ...extra };
}

const rows = (events, type) => events.filter((event) => event && event.type === type);
const verbs = (events) => rows(events, "bot_buy").length + rows(events, "bot_garrison").length +
  rows(events, "bot_facility").length + rows(events, "bot_defend").length +
  rows(events, "bot_order").length;

// NEAR (11) is the blue site under threat: the red piece at (47,44) sits inside its radius and
// outweighs its friends. TOWN (50) is a neutral site the 1474 arm orders a mover at instead.
function fixture(options = {}) {
  const sites = [
    { id: 10, name: "HOME", x: 20, y: 30, kind: "city", type: 4, owner: "blue" },
    { id: 11, name: "NEAR", x: 46, y: 44, kind: "city", type: 4, owner: "blue" },
    { id: 50, name: "TOWN", x: 40, y: 30, kind: "city", type: 4, owner: null },
    { id: 40, name: "FOE", x: 60, y: 30, kind: "capital", type: 1, owner: "red" },
  ];
  const match = {
    era: "1986",
    sites,
    pieces: options.pieces(),
    capitals: { blue: { x: 20, y: 30 }, red: { x: 60, y: 30 } },
    seats: { blue: { kind: "bot" }, red: { kind: "human" } },
    sides: { blue: { cash: 100000, bought: 0 }, red: { cash: 100000, bought: 0 } },
    opponentLevel: 5,
    round: 3,
  };
  match.sides.blue.resources = { fuel: { held: 3000, dry: false } };
  match.sides.red.resources = { fuel: { held: 3000, dry: false } };
  return match;
}

function site(match, id) {
  return match.sites.find((row) => row && Number(row.id) === Number(id));
}

function real() {
  const match = openMatch("1986", matchSites("1986"), { seed: 7 });
  match.seats = { blue: { username: "Bot", kind: "bot" }, red: { username: "Ada", kind: "human" } };
  return match;
}

// A calm 1986 board: no site of ours is threatened, so the buy cannot eat the army's budget and
// the march actually dispatches. The 1986 opening (real()) spends buy + 2 defences = 3 verbs, so
// the army pass gets nothing there - measured, and why this arm is a fixture rather than real().
function calm() {
  const match = fixture({ pieces: () => [
    piece("blue:a", 30, 35),
    piece("blue:b", 32, 35),
    { id: "red:1", side: "red", domain: "land", kind: "infantry", x: 60, y: 30, path: [],
      pace: 1, strength: 100, maxStrength: 100 },
  ] });
  match.sites = [
    { id: 10, name: "HOME", x: 20, y: 30, kind: "capital", type: 1, owner: "blue" },
    { id: 25, name: "MID", x: 25, y: 30, kind: "city", type: 4, owner: "blue" },
    { id: 40, name: "FOE", x: 60, y: 30, kind: "capital", type: 1, owner: "red" },
    { id: 50, name: "TOWN", x: 40, y: 30, kind: "city", type: 4, owner: null },
  ];
  return match;
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // ---- PB701-march-site: every land dispatch carries a site word ----------------------------
  {
    const match = calm();
    const events = ordersFor(match, "blue");
    const orders = rows(events, "bot_order");
    must(orders.length > 0, "PB701-march-site: the calm 1986 board dispatched nothing to grade");
    const ids = new Set((match.sites || []).map((row) => Number(row.id)));
    for (const row of orders) {
      const unit = match.pieces.find((row2) => row2.id === row.pieceId);
      const order = orderOf(unit);
      must(order && (order.mode & 0x200) === 0x200,
        "PB701-march-site: " + row.pieceId + " was dispatched with no march word (2514): " +
        JSON.stringify(order));
      must(ids.has(Number(order.site)),
        "PB701-march-site: " + row.pieceId + " carries site " + order.site +
        ", which is not a site id on this board");
      must(Number(order.site) === 40,
        "PB701-march-site: the march aimed at FOE (site 40) but the word carries " + order.site);
      // 3765-3778: the executor reads a 0x200 word as the marched arm on the next pass.
      const arm = aiCommandProcess(match, "blue", unit, []);
      must(arm && (arm.arm === "marched" || arm.arm === "moving" || arm.arm === "moving-arrived"),
        "PB701-march-site: the stamped word was not legible to aiCommandProcess: " +
        JSON.stringify(arm));
    }
  }

  // ---- PB701-admit50 / PB701-admit49: 1474 satisfied, 1701 decides -------------------------
  {
    const defend = (strength, orderSite) => {
      const match = fixture({ pieces: () => [
        piece("blue:mover", 51, 44, { strength,
          path: [{ x: 52, y: 44, pace: 1 }],
          order: { mode: 0x600, site: orderSite }, orderCell: { x: 60, y: 30 } }),
        { id: "red:1", side: "red", domain: "land", kind: "infantry", x: 47, y: 44, path: [],
          pace: 1, strength: 100, maxStrength: 100 },
      ] });
      const events = [];
      const result = defendSites(match, "blue", events);
      return { match, events, result, unit: match.pieces[0], site: site(match, 11) };
    };

    const at50 = defend(50, 40);
    const fifty = rows(at50.events, "bot_defend");
    must(fifty.length === 1 && fifty[0].pieceId === "blue:mover",
      "PB701-admit50: a strength-50 mover ordered onto the threatened site was not re-tasked " +
      "(1474 satisfied, 1701 reads `0x31 < strength`): " + JSON.stringify(at50.events));
    must(at50.result.actions === 1, "PB701-admit50: the dispatch did not cost one pass action");

    const at49 = defend(49, 40);
    must(rows(at49.events, "bot_defend").length === 0,
      "PB701-admit49: a strength-49 mover was re-tasked; 1701 needs 0x31 < strength: " +
      JSON.stringify(rows(at49.events, "bot_defend")));
    const refusal = defendAdmission(at49.match, at49.unit, at49.site);
    must(!refusal.ok && /divert/.test(String(refusal.reason)),
      "PB701-admit49: the 49-strength refusal is not 1701's: " + JSON.stringify(refusal));
    must(at49.result.actions === 0, "PB701-admit49: a refused mover still spent a pass action");
  }

  // ---- PB701-admit1474: a mover bound for another site is not diverted ----------------------
  {
    const match = fixture({ pieces: () => [
      piece("blue:mover", 41, 31, { strength: 90,
        path: [{ x: 41, y: 32, pace: 1 }],
        order: { mode: 0x600, site: 40 }, orderCell: { x: 60, y: 30 } }),
      { id: "red:1", side: "red", domain: "land", kind: "infantry", x: 47, y: 44, path: [],
        pace: 1, strength: 100, maxStrength: 100 },
    ] });
    const events = [];
    defendSites(match, "blue", events);
    must(rows(events, "bot_defend").length === 0,
      "PB701-admit1474: a strength-90 mover ordered onto TOWN was diverted to NEAR; 1474 reads " +
      "`current_site == target` and 90 passes 1701, so only 1474 can refuse it: " +
      JSON.stringify(events));
    const refusal = defendAdmission(match, match.pieces[0], site(match, 11));
    must(!refusal.ok && /admit1474/.test(String(refusal.reason)),
      "PB701-admit1474: the refusal is not 1474's: " + JSON.stringify(refusal));
  }

  // ---- PB701-idle: the old set is unchanged -------------------------------------------------
  {
    const match = fixture({ pieces: () => [
      piece("blue:idle", 56, 44, { strength: 12 }),
      { id: "red:1", side: "red", domain: "land", kind: "infantry", x: 47, y: 44, path: [],
        pace: 1, strength: 100, maxStrength: 100 },
    ] });
    const events = [];
    const before = defendAdmission(match, match.pieces[0], site(match, 11));
    defendSites(match, "blue", events);
    const sent = rows(events, "bot_defend");
    must(sent.length === 1 && sent[0].pieceId === "blue:idle",
      "PB701-idle: an idle strength-12 unit was not dispatched; 1701 has no test for an idle " +
      "unit and PB-695 admitted this piece: " + JSON.stringify(events));
    // Read before the dispatch: the dispatch itself stamps a moving word, so the same piece is a
    // mover afterwards and 1701 would judge it then.
    must(before.ok, "PB701-idle: defendAdmission refused an idle unit: " + JSON.stringify(before));
  }

  // ---- PB701-visit: the pass is 0bd6's site loop, and it stays inside the three-action cap -----
  // PB-805 re-cut (PM 16282 item 4). The arm this replaces counted "two defences plus a buy" as
  // PB-679's tail; that was the port's BATCHED shape, where both site passes were handed the whole
  // allowance so one pass could answer two sites and then buy. The exe's loop (1173-1204) gives each
  // VISIT one defence (1190), one garrison hold (1194) and one air ask (1197), marks the site
  // visited (1184), and leaves the loop at `2 < local_c` (1202). What this arm now asserts, on the
  // real 1986 board:
  //   1. no pass spends more than three verbs before the combat tail, and never more than four
  //      including it (unchanged: 1216-1218, 1220-1228);
  //   2. every bot_defend row in a pass names a DIFFERENT site - 1184's mark, so no site takes a
  //      second defence in one pass (the shape bug PB-805 reds);
  //   3. the pass's own trace agrees with the rows: one defence per visit, and the loop's exit
  //      counter is at most 3;
  //   4. the tail is alive on the shipped board: rounds file buy + defence + air, so the arm is not
  //      grading a pass that spends its slots on nothing.
  {
    const match = real();
    // PB-787: 0bd6's combat tail reads the SAME counter one step above this cap (`local_c < 4` at
    // 1220/1224/1228), so a sea dispatch is the fourth action and not a violation of the three. The
    // arm keeps grading the pass's first half at three and adds the tail's ceiling of four beside it.
    const seaIds = new Set((match.pieces || []).filter((piece) => piece && piece.domain === "sea")
      .map((piece) => String(piece.id)));
    const isTail = (row) => row.type === "bot_order" && seaIds.has(String(row.pieceId));
    const tailVerbs = (events) => rows(events, "bot_order").filter(isTail).length;
    let worst = 0;
    let airTails = 0;
    for (let round = 1; round <= 12; round += 1) {
      match.round = round;
      const trace = {};
      const events = ordersFor(match, "blue", { trace });
      const defends = rows(events, "bot_defend");
      const buys = rows(events, "bot_buy").length + rows(events, "bot_facility").length;
      const sites = defends.map((row) => String(row.site));
      must(new Set(sites).size === sites.length,
        "PB701-visit: round " + round + " filed two bot_defend rows at one site (" + JSON.stringify(sites)
        + "); 1184 marks a site visited, so one pass visits it once");
      must(defends.length <= Number(trace.visits || 0),
        "PB701-visit: round " + round + " filed " + defends.length + " defences over " + trace.visits
        + " site visits; 1190 is one dispatch per visit");
      must(Number(trace.loopExit && trace.loopExit.localC) <= 3,
        "PB701-visit: round " + round + " left the site loop at local_c " + JSON.stringify(trace.loopExit)
        + "; 1202 exits at 2 < local_c and 1194/1197 are the only two beats that test it");
      if (buys === 1 && defends.length >= 1 && rows(events, "bot_air").length >= 1) airTails += 1;
      const passive = verbs(events) - tailVerbs(events);
      worst = Math.max(worst, passive);
      must(passive <= 3,
        "PB701-verbs: round " + round + " spent " + passive + " verbs before the combat tail, cap 3: " +
        JSON.stringify(events.map((row) => row.type + ":" + (row.pieceId || ""))));
      must(verbs(events) <= 4,
        "PB701-verbs: round " + round + " spent " + verbs(events) + " verbs, and 0bd6's tail ceiling is 4 " +
        "(1220/1224/1228): " + JSON.stringify(events.map((row) => row.type + ":" + (row.pieceId || ""))));
    }
    must(worst === 3, "PB701-verbs: twelve passes never reached the cap, so it was not exercised: " +
      "worst " + worst);
    // Frodo 14896 §6(b) kept, re-based: the arm must still see the pass that PB-679's tail lives in,
    // which is now the exe's own - the buy, then the first visit's defence, then the air ask fired
    // at 1197 (measured r1-r3 on this board: buy + defence + air, 3 verbs).
    must(airTails > 0, "PB701-visit: no pass filed buy + a site defence + an air order, so the beat " +
      "PB-679 and PB-788 both read was never exercised (rounds with that shape: " + airTails + ")");
  }

  // ---- PB701-tail-absent / PB701-tail-present: 1256-1258 reads the LOOP's counter, both ways ----
  // Frodo 16287 item 3. The arm this replaces ("the facility tail still runs") was written against
  // the batched port, where both site passes were handed the whole allowance and the tail could only
  // appear on a pass that spent nothing. The exe's tail is `local_e = 4 - local_c`, then `1 < local_e`
  // (1256-1258), and the loop is what sets local_c - so the rule is graded as a PAIR, because an
  // absence is only the exe's rule if a presence on the other limb is too:
  //   absent  - three contests, one dispatch per visit: local_c 3 on 1202's action limb,
  //             `1 < 4 - 3` false, NO bot_facility row.
  //   present - one contest: the loop runs out of sites at 1183 with local_c 1, `1 < 4 - 1` true,
  //             one bot_facility row, and it comes after the pass's unit rows.
  // Plain match, not a dealt room: aiEconomyWords reads oilFlow off the dealt tables and answers
  // In == Out, so only a hand-built dry board can be dry AND In < Out. Rows carry no `type` byte -
  // a non-zero type reads as a city to siteTypeOf and moves Out.
  {
    const dryRow = (id, name, x, y, kind, owner) => ({ id, name, x, y, kind, owner });
    const dryBoard = (contests) => {
      const sites = [
        dryRow(70, "NEUTRAL FIELD", 30, 30, "facility", null),
        dryRow(50, "NEUTRAL TOWN", 28, 30, "city", null),
        dryRow(72, "OWN FIELD", 22, 30, "facility", "blue"),
        dryRow(10, "HOME", 20, 30, "city", "blue"),
        dryRow(40, "FOE CITY", 60, 30, "city", "red"),
      ];
      const pieces = [piece("spare:a", 26, 30), piece("spare:b", 25, 31)];
      for (let i = 0; i < contests; i += 1) {
        const at = { x: 40 + i * 10, y: 70 };
        sites.push(dryRow(400 + i, "C" + i, at.x, at.y, "city", "blue"));
        for (let k = 0; k < 9; k += 1) {
          pieces.push({ id: "e" + i + "_" + k, side: "red", domain: "land", kind: "infantry",
            x: at.x + 1 + k, y: at.y, path: [], pace: 1, strength: 100, maxStrength: 100 });
        }
        pieces.push(piece("d" + i, at.x, at.y + 6));
      }
      const match = {
        era: "1986", sites, pieces,
        capitals: { blue: { x: 20, y: 30 }, red: { x: 60, y: 30 } },
        seats: { blue: { kind: "bot" }, red: { kind: "human" } },
        sides: { blue: { cash: 0, bought: 0 }, red: { cash: 100000, bought: 0 } },
        opponentLevel: 5, round: 3,
      };
      match.sides.blue.resources = { fuel: { held: 0, dry: true } };
      match.sides.red.resources = { fuel: { held: 3000, dry: false } };
      return match;
    };

    const full = dryBoard(3);
    const fullTrace = {};
    const fullEvents = ordersFor(full, "blue", { trace: fullTrace });
    must(rows(fullEvents, "bot_defend").length === 3, "PB701-tail-absent: the three-contest board"
      + " filed " + rows(fullEvents, "bot_defend").length + " defences, so the loop never reached the"
      + " cap: " + JSON.stringify(fullEvents.map((row) => row.type)));
    must(fullTrace.loopExit && fullTrace.loopExit.kind === "action",
      "PB701-tail-absent: the loop left on " + JSON.stringify(fullTrace.loopExit)
      + ", not on 1202's action limb");
    must(!rows(fullEvents, "bot_facility").length, "PB701-tail-absent: local_c was "
      + JSON.stringify(fullTrace.loopExit) + " and the dry tail still filed a facility row;"
      + " 1258 needs `1 < 4 - local_c`");

    const lean = dryBoard(1);
    const leanTrace = {};
    const leanEvents = ordersFor(lean, "blue", { trace: leanTrace });
    const facility = rows(leanEvents, "bot_facility");
    must(leanTrace.loopExit && leanTrace.loopExit.kind === "no-site",
      "PB701-tail-present: the one-contest loop left on " + JSON.stringify(leanTrace.loopExit)
      + ", not at 1183 with no unvisited site left");
    must(facility.length === 1, "PB701-tail-present: local_c was "
      + JSON.stringify(leanTrace.loopExit && leanTrace.loopExit.localC) + ", so `1 < 4 - local_c` holds"
      + " and the dry tail must file one row; it filed " + facility.length + ": "
      + JSON.stringify(leanEvents.map((row) => row.type)));
    const unitAt = leanEvents.findIndex((row) => row.type === "bot_defend" || row.type === "bot_air");
    const facilityAt = leanEvents.findIndex((row) => row.type === "bot_facility");
    must(unitAt >= 0 && facilityAt > unitAt, "PB701-tail-present: the facility row is not after the"
      + " pass's unit rows: " + JSON.stringify(leanEvents.map((row) => row.type)));
  }

  // ---- marchSiteFor: the site is read off the cells, not invented ---------------------------
  {
    const match = fixture({ pieces: () => [] });
    must(Number(marchSiteFor(match, { x: 60, y: 30 }, { x: 59, y: 30 }).id) === 40,
      "PB701-march-site: marchSiteFor did not read FOE's site off the focus cell");
    must(Number(marchSiteFor(match, { x: 46, y: 44 }, { x: 45, y: 44 }).id) === 11,
      "PB701-march-site: marchSiteFor did not read NEAR's site off the focus cell");
  }
}
