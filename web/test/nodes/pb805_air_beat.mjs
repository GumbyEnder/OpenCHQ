// pb805_air_beat — 0bd6's SITE LOOP is the pass's shape, and the air gate is inside it.
//
// THE LITERAL (decompiled.c md5 547f99f9, 1173-1204; PM 16282 ruling)
//
//   do {                                                       // 1173
//     pick the LOWEST-scoring own site not yet marked            // 1176-1182
//     if none -> the tail                                      // 1183
//     mark it visited (`0xeb78 |= 1`)                          // 1184
//     buy a defender AT it, once per pass (local_a)             // 1185-1189  -> local_c++
//     send an existing land unit TO it (FUN_107e_1750)          // 1190-1193  -> local_c++
//     garrison hold (FUN_107e_1ace), while local_c < 3          // 1194-1196  -> local_c++
//     air dispatch (FUN_107e_1bec), while local_c < 3 && !bVar2 // 1197-1201  -> local_c++, bVar2
//     if (2 < local_c || 9 < local_8) -> the tail               // 1202
//   } while (1);
//
// What that shape decides, and what this node grades (each arm names its own token):
//   PB805-visit-mark      a site is visited once per pass, so one pass answers it at most once, and
//                         the pass stops at `2 < local_c`.
//   PB805-visit-order     inside ONE visit the order is defence, then garrison, then the air gate.
//   PB805-tail-after-air  the dry tail (1256-1265) is AFTER the loop, so its row follows the air row
//                         on a pass where both fire.
//   PB805-tail-absent     local_c 3 (1202's action limb): `1 < 4 - local_c` is false, no facility row.
//   PB805-tail-present    local_c 1 (1183, no unvisited site left): one facility row, after the unit
//                         rows. The pair is the exe's rule stated both ways.
//   PB805-visit-cap       1202's SECOND limb: eleven own sites score negative and no visit can act, so
//                         the loop leaves on `9 < local_8` with local_c 0 - and that grinding dry
//                         round is exactly the one whose tail CAN fire.
//
// 1183 is the only entrance to the tail: a pass where no own site scores negative leaves the loop
// before 1185 and before 1197, so the exe's buy and 1bec are never reached. The port carried one
// off-loop air ask (PB-805-a) and it is retired - an air action outside the loop is the same class of
// change as a march action outside the army pass, and the PB-801 table reads it as a port-only round.
//
// Mutants that must red this file: web/test/mutants/pb805_air_beat_mutants.py
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { ordersFor } from "../../server/bot.mjs";

export const name = "pb805_air_beat";

const BOT = "red";
const FOE = "blue";

function piece(id, side, kind, x, y, extra = {}) {
  return { id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, ...extra };
}
function plane(id, x, y) {
  // String ids, like every other piece: transferPlane matches `piece.id === String(pieceId)`, so a
  // numeric id here would make the launch arm refuse with "No such aircraft" and the fixture would
  // grade its own id type instead of 1197.
  return { id: BOT + ":plane:" + id, side: BOT, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, inactiveUntil: 0 };
}
function siteRow(id, x, y, owner, kind = "city") {
  return { id, name: "S" + id, x, y, owner, kind, type: 3 };
}
const rows = (events, type) => (events || []).filter((event) => event && event.type === type);
const types = (events) => (events || []).map((event) => event.type);

// A 1942 match at war whose site table and pieces are the fixture's (the air score row walks
// `match.sites`, so the fixture has to BE the whole table).
function board(sites, pieces, cash = 0) {
  const match = warMatch("1942", matchSites("1942"), { seed: 32 });
  seedOwners(match);
  match.sites = sites;
  match.pieces = pieces;
  match.round = 5;
  match.sides[BOT].level = 3;
  match.sides[BOT].cash = cash;
  return match;
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // ---- PB805-visit-mark -----------------------------------------------------------------------
  // Three own cities, each with a hostile pair on it and eight idle defenders 25 cells south: the
  // most-threatened-first order is s1, s2, s3. A funded seat buys once at the first visited site
  // (1185), then each visit answers its OWN site (1190) - so the pass is buy + two defences at two
  // different sites, and the counter is at 3 when the loop leaves (1202).
  {
    const sites = [1, 2, 3].map((n) => siteRow("s" + n, 20 + n * 20, 40, BOT));
    const pieces = [];
    for (const site of sites) {
      pieces.push(piece("foe" + site.id + "a", FOE, "infantry", site.x + 1, site.y));
      pieces.push(piece("foe" + site.id + "b", FOE, "infantry", site.x, site.y + 1));
      for (let k = 0; k < 8; k += 1) pieces.push(piece("home" + site.id + ":" + k, BOT, "infantry", site.x - 4 + k, site.y + 25));
    }
    const match = board(sites, pieces, 1e9);
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const defends = rows(events, "bot_defend").map((event) => String(event.site));
    must(defends.length === 2, "PB805-visit-mark: the funded pass filed " + defends.length
      + " defences, not the two the buy left: " + JSON.stringify(types(events)));
    must(new Set(defends).size === defends.length, "PB805-visit-mark: one site was answered twice in"
      + " one pass (" + JSON.stringify(defends) + "); 1184 marks it visited and the loop never clears it");
    must(Number(trace.visits) === 2, "PB805-visit-mark: the pass visited " + trace.visits
      + " site(s), not the two its actions bought");
    must(Number(trace.loopExit && trace.loopExit.localC) === 3, "PB805-visit-mark: the loop left at "
      + JSON.stringify(trace.loopExit) + ", not the cap of 3 (1202)");
    // The gate's own test is `local_c < 3`: asked here at 2 (after the buy and the first defence),
    // and never on a visit whose counter is already at 3. This room has no plane, so the ask refuses
    // and files no row - the ask itself is what the counter is graded on.
    must(Number(trace.airAsked) >= 1 && Number(trace.airSpend) <= 2,
      "PB805-visit-mark: the gate was asked " + trace.airAsked + " time(s) at local_c "
      + trace.airSpend + "; 1197 tests `local_c < 3` and the first ask lands after the buy and one"
      + " defence (spend 2)");
    must(!rows(events, "bot_air").length, "PB805-visit-mark: a room with no aircraft filed an air row");
  }

  // ---- PB805-visit-order ----------------------------------------------------------------------
  // One visit that spends all three actions itself, so every row of the visit is in the stream:
  // an unfunded seat (no 1185 buy), a threatened city with one idle defender in 1750's range (1190),
  // a pinnable holder parked out of that range (1194), and a plane that has somewhere to fly (1197).
  {
    const contested = siteRow(300, 60, 60, BOT);
    const park = siteRow(2, 5, 5, BOT);
    const home = siteRow(0, 100, 100, BOT);
    const best = siteRow(1, 150, 100, BOT);
    const pieces = [plane(0, home.x, home.y),
      piece("hold", BOT, "infantry", park.x, park.y, { orderCell: { x: park.x, y: park.y } }),
      piece("guard", BOT, "infantry", contested.x, contested.y + 6)];
    // TEN enemies = -40 of threat against best's -32: 1176-1182 picks the LOWEST score first, so the
    // contested site is the pass's first visit even though best is the one the plane launches at.
    // PB-808: five enemies against three, not ten against eight. The ported score weights a piece by
    // its approach and clamps the site at +-0x7f (1449-1457), so ten adjacent infantry saturate the
    // byte and BOTH sites read -127, which is a tie the pick loop cannot rank. Five against three
    // keeps the contested site strictly the lowest while staying under the clamp.
    for (let i = 0; i < 5; i += 1) pieces.push(piece("ce" + i, FOE, "infantry", contested.x + 1 + i, contested.y));
    for (let i = 0; i < 3; i += 1) pieces.push(piece("be" + i, FOE, "infantry", best.x + 1 + i, best.y));
    const match = board([home, best, park, contested], pieces, 0);
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const order = types(events).filter((type) => type === "bot_defend" || type === "bot_garrison" || type === "bot_air");
    must(JSON.stringify(order) === JSON.stringify(["bot_defend", "bot_garrison", "bot_air"]),
      "PB805-visit-order: the visit's rows are " + JSON.stringify(order) + ", not defence -> garrison"
      + " -> air (1190, 1194, 1197)");
    must(Number(trace.visits) === 1, "PB805-visit-order: the pass visited " + trace.visits + " sites, not 1");
    must(Number(trace.airSpend) === 2, "PB805-visit-order: the air gate was asked with local_c at "
      + trace.airSpend + ", not the 2 the defence and the garrison hold left");
    must(Number(trace.airAsked) === 1, "PB805-visit-order: the gate was asked " + trace.airAsked
      + " times; bVar2 latches on the first accepted order");
  }

  // ---- PB805-tail-after-air -------------------------------------------------------------------
  // 1256-1265 is AFTER the do-loop (1173-1204), so on a dry pass the facility row is the pass's LAST
  // row and cannot precede the air row it is gated behind. Graded on a board where BOTH fire in one
  // pass: one contested site with an idle defender (1190), a ready plane with a launch target (1197),
  // and a dry seat with In < Out and a neutral facility (1256). The loop leaves at local_c 2, so
  // `local_e = 4 - 2` = 2 and 1258's `1 < local_e` holds.
  {
    const dryRow = (id, name, x, y, kind, owner) => ({ id, name, x, y, kind, owner });
    const sites = [
      dryRow(70, "NEUTRAL FIELD", 30, 30, "facility", null),
      dryRow(50, "NEUTRAL TOWN", 28, 30, "city", null),
      dryRow(72, "OWN FIELD", 22, 30, "facility", BOT),
      dryRow(10, "HOME", 20, 30, "city", BOT),
      dryRow(40, "FOE CITY", 60, 30, "city", FOE),
      dryRow(300, "CONTESTED", 40, 70, "city", BOT),
    ];
    const pieces = [
      plane(0, 20, 30),
      piece("spare:a", BOT, "infantry", 26, 30),
      piece("guard", BOT, "infantry", 40, 76),
    ];
    for (let k = 0; k < 9; k += 1) pieces.push(piece("ce" + k, FOE, "infantry", 41 + k, 70));
    const match = {
      era: "1986", sites, pieces,
      capitals: { [BOT]: { x: 20, y: 30 }, [FOE]: { x: 60, y: 30 } },
      seats: { [BOT]: { kind: "bot" }, [FOE]: { kind: "human" } },
      sides: { [BOT]: { cash: 0, bought: 0 }, [FOE]: { cash: 100000, bought: 0 } },
      opponentLevel: 5, round: 3,
    };
    match.sides[BOT].resources = { fuel: { held: 0, dry: true } };
    match.sides[FOE].resources = { fuel: { held: 3000, dry: false } };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const airAt = types(events).indexOf("bot_air");
    const facilityAt = types(events).indexOf("bot_facility");
    must(airAt >= 0, "PB805-tail-after-air: the air gate filed no row on a board built to launch"
      + " (" + JSON.stringify(types(events)) + "); the arm needs both beats in one pass");
    must(facilityAt >= 0, "PB805-tail-after-air: the dry tail filed no row with local_c "
      + JSON.stringify(trace.loopExit && trace.loopExit.localC) + ": " + JSON.stringify(types(events)));
    must(facilityAt > airAt, "PB805-tail-after-air: the facility row is not after the air row ("
      + JSON.stringify(types(events)) + "); 1256-1265 sits after the do-loop at 1173-1204, so the tail"
      + " can never precede air");
  }

  // ---- PB805-tail-absent / PB805-tail-present -------------------------------------------------
  // 1256-1258: the dry tail reads the SAME counter the loop left - `local_e = 4 - local_c`, then
  // `1 < local_e` - so it needs two slots of headroom and cannot run at local_c 3. The gate grades it
  // stated BOTH ways, which is the only way an absence and a presence are both the exe's rule:
  //   absent  - three contests, one dispatch each: the loop leaves at local_c 3 on 1202's action
  //             limb, and NO bot_facility row appears.
  //   present - one contest: the loop leaves at local_c 1 on 1183 (no unvisited site left), and one
  //             bot_facility row appears, after the pass's unit rows.
  //
  // The board is a plain match, not a dealt room: `aiEconomyWords` reads oilFlow off the dealt
  // tables and answers In == Out there, so a warMatch fixture can never be dry-and-In<Out. Sites
  // carry no `type` byte - a non-zero type reads as a city to siteTypeOf and moves Out.
  {
    const dryRow = (id, name, x, y, kind, owner) => ({ id, name, x, y, kind, owner });
    const dryBoard = (contests) => {
      const sites = [
        dryRow(70, "NEUTRAL FIELD", 30, 30, "facility", null),
        dryRow(50, "NEUTRAL TOWN", 28, 30, "city", null),
        dryRow(72, "OWN FIELD", 22, 30, "facility", BOT),
        dryRow(10, "HOME", 20, 30, "city", BOT),
        dryRow(40, "FOE CITY", 60, 30, "city", FOE),
      ];
      const pieces = [piece("spare:a", BOT, "infantry", 26, 30), piece("spare:b", BOT, "infantry", 25, 31)];
      for (let i = 0; i < contests; i += 1) {
        const at = { x: 40 + i * 10, y: 70 };
        sites.push(dryRow(400 + i, "C" + i, at.x, at.y, "city", BOT));
        for (let k = 0; k < 9; k += 1) pieces.push(piece("e" + i + "_" + k, FOE, "infantry", at.x + 1 + k, at.y));
        pieces.push(piece("d" + i, BOT, "infantry", at.x, at.y + 6));
      }
      const match = {
        era: "1986", sites, pieces,
        capitals: { [BOT]: { x: 20, y: 30 }, [FOE]: { x: 60, y: 30 } },
        seats: { [BOT]: { kind: "bot" }, [FOE]: { kind: "human" } },
        sides: { [BOT]: { cash: 0, bought: 0 }, [FOE]: { cash: 100000, bought: 0 } },
        opponentLevel: 5, round: 3,
      };
      match.sides[BOT].resources = { fuel: { held: 0, dry: true } };
      match.sides[FOE].resources = { fuel: { held: 3000, dry: false } };
      return match;
    };

    const full = dryBoard(3);
    const fullTrace = {};
    const fullEvents = ordersFor(full, BOT, { trace: fullTrace });
    must(Number(rows(fullEvents, "bot_defend").length) === 3,
      "PB805-tail-absent: the three-contest board filed " + rows(fullEvents, "bot_defend").length
      + " defences, so the counter did not reach 3: " + JSON.stringify(types(fullEvents)));
    must(fullTrace.loopExit && fullTrace.loopExit.kind === "action" && Number(fullTrace.loopExit.localC) === 3,
      "PB805-tail-absent: the loop left as " + JSON.stringify(fullTrace.loopExit)
      + ", not on 1202's action limb at local_c 3");
    must(!rows(fullEvents, "bot_facility").length,
      "PB805-tail-absent: the dry tail filed a facility row with the loop's counter already at "
      + JSON.stringify(fullTrace.loopExit) + " (1258 needs `1 < 4 - local_c`): "
      + JSON.stringify(types(fullEvents)));

    const lean = dryBoard(1);
    const leanTrace = {};
    const leanEvents = ordersFor(lean, BOT, { trace: leanTrace });
    const facility = rows(leanEvents, "bot_facility");
    must(leanTrace.loopExit && leanTrace.loopExit.kind === "no-site" && Number(leanTrace.loopExit.localC) <= 2,
      "PB805-tail-present: the control loop left as " + JSON.stringify(leanTrace.loopExit)
      + ", not on 1183 at local_c <= 2");
    must(facility.length === 1, "PB805-tail-present: the control board - one contest, counter at "
      + (leanTrace.loopExit && leanTrace.loopExit.localC) + " - filed " + facility.length
      + " facility rows, so the gate is not reading the counter at all: " + JSON.stringify(types(leanEvents)));
    const firstUnit = types(leanEvents).findIndex((type) => type === "bot_defend" || type === "bot_air");
    const at = types(leanEvents).indexOf("bot_facility");
    must(firstUnit >= 0 && at > firstUnit, "PB805-tail-present: the facility row is not after the"
      + " pass's unit rows: " + JSON.stringify(types(leanEvents)));
  }

  // ---- PB805-visit-cap ------------------------------------------------------------------------
  // 1202's SECOND limb, and 1203's increment: `local_8` is 0 at 1144, the exit test reads it BEFORE
  // the increment, so the do-while answers one more site than it counts - eleven answered sites for
  // ten increments. That is the exe's own off-by-one and it is stated here rather than smoothed:
  //   * eleven own cities each score negative (an enemy stack on each), so 1183 never runs out;
  //   * no visit can ACT - no land unit in 1750's reach of any of them, no piece 1ace would pin, no
  //     aircraft, cash 0 - so local_c stays 0 and the action limb can never fire;
  //   * therefore the loop grinds the whole visit budget and leaves on `9 < local_8`.
  // This is also the case the ruling names for the tail: a dry round that grinds visits with nought
  // to do leaves local_c at 0, so `local_e = 4 - local_c` = 4 and 1258's `1 < local_e` PASSES. The
  // tail fires on exactly that round.
  {
    const dryRow = (id, name, x, y, kind, owner) => ({ id, name, x, y, kind, owner });
    const sites = [
      dryRow(70, "NEUTRAL FIELD", 30, 30, "facility", null),
      dryRow(50, "NEUTRAL TOWN", 28, 30, "city", null),
      dryRow(72, "OWN FIELD", 22, 30, "facility", BOT),
      dryRow(10, "HOME", 20, 30, "city", BOT),
      dryRow(40, "FOE CITY", 60, 30, "city", FOE),
    ];
    const pieces = [];
    // Eleven contested cities, far south: 1750's reach is 2500 of squared distance (50 cells), so a
    // unit parked on the facility board cannot be taken by any of them.
    for (let i = 0; i < 11; i += 1) {
      const at = { x: 10 + i * 12, y: 110 };
      sites.push(dryRow(500 + i, "C" + i, at.x, at.y, "city", BOT));
      for (let k = 0; k < 9; k += 1) pieces.push(piece("cap" + i + "_" + k, FOE, "infantry", at.x + 1 + k, at.y));
    }
    // The one land unit the dry tail can send: 80 cells from every contest.
    pieces.push(piece("spare:a", BOT, "infantry", 26, 30));
    pieces.push(piece("spare:b", BOT, "infantry", 25, 31));
    const match = {
      era: "1986", sites, pieces,
      capitals: { [BOT]: { x: 20, y: 30 }, [FOE]: { x: 60, y: 30 } },
      seats: { [BOT]: { kind: "bot" }, [FOE]: { kind: "human" } },
      sides: { [BOT]: { cash: 0, bought: 0 }, [FOE]: { cash: 100000, bought: 0 } },
      opponentLevel: 5, round: 3,
    };
    match.sides[BOT].resources = { fuel: { held: 0, dry: true } };
    match.sides[FOE].resources = { fuel: { held: 3000, dry: false } };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    must(!rows(events, "bot_defend").length, "PB805-visit-cap: the cap board dispatched a defender"
      + " (" + JSON.stringify(rows(events, "bot_defend").map((e) => e.site)) + "), so the loop did not"
      + " grind; the arm needs a visit that cannot act");
    must(Number(trace.loopExit && trace.loopExit.kind) === "visit" || trace.loopExit.kind === "visit",
      "PB805-visit-cap: the loop left as " + JSON.stringify(trace.loopExit)
      + ", not on 1202's second limb `9 < local_8`");
    must(Number(trace.loopExit.visitCounter) === 10,
      "PB805-visit-cap: local_8 reached " + trace.loopExit.visitCounter + " at the test, not 10");
    must(Number(trace.visits) === 11,
      "PB805-visit-cap: the pass answered " + trace.visits + " sites; 1202 reads local_8 BEFORE 1203's"
      + " increment, so eleven bodies run for ten increments");
    must(Number(trace.loopExit.localC) === 0,
      "PB805-visit-cap: the grinding loop spent " + trace.loopExit.localC + " actions");
    must(rows(events, "bot_facility").length === 1,
      "PB805-visit-cap: the dry round that ground the visit budget left local_c 0, so 1258's"
      + " `1 < 4 - local_c` holds and the tail must fire; it filed "
      + rows(events, "bot_facility").length + " rows: " + JSON.stringify(types(events)));
  }
}
