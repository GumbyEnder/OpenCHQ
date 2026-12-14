// pb806_tail_air — 0bd6's TAIL air order (FUN_107e_1ede), the beat between the loop and 1253.
//
// THE LITERAL (decompiled.c md5 547f99f9)
//
//   1241-1245  if ((film_mode == 0 && local_c < 3) &&
//                 ((!bVar2 && (iVar4 = FUN_107e_1ede(), iVar4 != 0)))) {
//                *(int *)0x3e87 += (uint)*(byte *)0xf0ca * 0x3c;   /* PB-806: not ported */
//                local_c = local_c + 1;
//              }
//   1954-1971  FUN_107e_1ede (the scan is 1961-1970):
//                local_6 = 0;
//                while (true) {
//                  if (0x1d < local_6) return 0;                       /* 30 slots            */
//                  if (((byte[0x1364 + local_6] & 200) == (0xe942 | 8))
//                      && (iVar1 = FUN_107e_22ee(local_6, 2), iVar1 == 0xff)) break;
//                  local_6 = local_6 + 1;
//                }
//                return 1;
//
// What that decides, and the token each arm grades:
//   PB806-constants        the scan's own numbers: 30 slots, mode 2.
//   PB806-tail-strike      a pass with nothing to defend (1183 exit, local_c 0, !bVar2) files exactly
//                          ONE strike from the tail, and the mode is 2 - the admission state is picked
//                          so the second draw reads 1, which mode 1 cannot admit and mode 2 must.
//   PB806-tail-decline     the same board with the prey outside 22ee's gates: 1ede returns 0, files
//                          NOTHING, and spends no action. A decline is silent, not a zero row.
//   PB806-tail-skip-flown  bVar2 set by the LOOP's own gate: the tail is never even asked, and the
//                          pass keeps the loop's single air row.
//   PB806-tail-skip-spent  HAND-BUILT, the byte's FIRST REFUSED count: the counter at 3 with the gate
//                          never asked, so the tail files nothing while airTailDispatch alone on the
//                          same board strikes - the arm reads the budget gate, not an idle fixture.
//                          No seed is used because 1241-1242's `local_c < 3` is a boundary, and the
//                          PB-801 table only reaches it on passes the fixture cannot pin to one action.
//   PB806-tail-boundary-flies  HAND-BUILT, the byte's LAST count that flies: the SAME board with the
//                          pass-head buy refused (cash 0), so the loop leaves at local_c 2 on 1183
//                          after a 1197 ask that DECLINED. bVar2 is assigned inside the success arm
//                          (1197-1201), so a declined loop ask does not latch the tail: 1241 asks and
//                          1ede strikes, and 1244 closes the pass at 3. This is the other side of
//                          skip-spent: `local_c < 3` flies at 2 and refuses at 3.
//   PB806-tail-files-one   the 0xff contract on a 1986 dry board where 1256's facility tail is OPEN:
//                          the strike is the pass's air row, it carries arm "tail", it is ONE row, and
//                          the facility row follows it - an accepted 1ede "files nothing" beyond the
//                          order it queued.
//   PB806-scan-continues   1966-1970: a slot that declines does not end the scan; the SECOND ready
//                          plane flies.
//   PB806-ready-gate       `0x1364 & 0xc8` needs bit 3: an own plane still charging is not scanned.
//
// Mutants that must red this file: web/test/mutants/pb806_tail_air_mutants.py
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { draw } from "../../server/rng.mjs";
import { AIR_TABLE_SLOTS, AIR_TAIL_MODE, airDispatch, airTailDispatch, ordersFor } from "../../server/bot.mjs";

export const name = "pb806_tail_air";

const BOT = "red";
const FOE = "blue";

function piece(id, side, kind, x, y, extra = {}) {
  return { id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null, fighting: null,
    shots: 0, strength: 100, maxStrength: 100, ...extra };
}
function plane(id, x, y, extra = {}) {
  // String ids: transferPlane/sendMission match `piece.id === String(pieceId)`.
  return { id: BOT + ":plane:" + id, side: BOT, domain: "air", kind: "aircraft", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100, inactiveUntil: 0, ...extra };
}
function siteRow(id, x, y, owner, kind = "city") {
  // `type` 3: a non-zero type reads as a city to siteTypeOf, and type 0 would take the ruin radius.
  return { id, name: "S" + id, x, y, owner, kind, type: 3 };
}
// A prey 22ee can admit: an enemy LAND unit carrying a pending order, inside the era's restricted
// circle (1942 = 10 cells, 1986 = 15). Strength 240 puts the target score over 255, so the FIRST
// admission draw always passes and the arm's state grades the SECOND draw - the one 1ede's mode
// argument decides.
function prey(id, x, y, extra = {}) {
  return piece(id, FOE, "infantry", x, y, { strength: 240, maxStrength: 240,
    path: [{ x, y: y - 1 }], ...extra });
}

const rows = (events, type) => (events || []).filter((event) => event && event.type === type);
const types = (events) => (events || []).map((event) => event.type);

// A 1942 match at war whose site table and pieces are the fixture's: the air score row walks
// `match.sites`, so the fixture has to BE the whole table.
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

// The two admission draws are FUN_2724_006f x2: r1 (0..255) against the target score, r2 (0..7)
// against the limb. A fixture cannot pick a coin toss, so the arm SEARCHES the per-match stream for a
// state whose SECOND draw reads `second` and pins it: mode 2 is `(bVar5 & 7) < 2`, so second = 1
// admits at 2 and is refused at 1. That is the mode wire.
function stateForSecondDraw(second) {
  for (let state = 1; state < 65536; state += 1) {
    const first = draw(state >>> 0);
    const next = draw(first.state);
    if (Math.floor(next.value * 8) === second) return state >>> 0;
  }
  return null;
}

// The boundary arm needs ONE stream state that carries both answers a single pass can give: the loop's
// 1197 ask refused at mode 1 (which admits a 0 roll only) and then the tail's 1241 ask admitted at
// mode 2 (which admits 0 or 1). That is a scan of the match's own stream, not a hand-picked number, so
// the fixture cannot drift if the admission order changes.
function stateForLoopRefusalThenTailStrike(makeProbe) {
  for (let state = 1; state < 65536; state += 1) {
    const probe = makeProbe();
    probe.botAirRng = { state: state >>> 0 };
    if (airDispatch(probe, BOT, []) !== 0) continue;      // 1197: mode 1 refused this draw
    if (airTailDispatch(probe, BOT, []) !== 1) continue;  // 1241: mode 2 admitted the next one
    return state >>> 0;
  }
  return null;
}

export async function run(ctx) {
  const { fail } = ctx;
  const must = (cond, label) => { if (!cond) fail(label); };

  // ---- PB806-constants ------------------------------------------------------------------------
  must(AIR_TABLE_SLOTS === 0x1e, "PB806-constants: the scan bound is " + AIR_TABLE_SLOTS
    + ", not the exe's 0x1e (1963, `0x1d < local_6`)");
  must(AIR_TAIL_MODE === 2, "PB806-constants: 1ede's mode is " + AIR_TAIL_MODE
    + ", not the exe's 2 (1967, `FUN_107e_22ee(local_6, 2)`)");

  const limbOne = stateForSecondDraw(1);
  must(limbOne !== null, "PB806-constants: the fixture found no stream state whose second draw reads 1");

  // ---- PB806-tail-strike ----------------------------------------------------------------------
  // Nothing to defend: the one own city has no enemy within its threat radius, so 1176-1182 picks no
  // site and 1183 leaves BEFORE 1197 - the loop's air gate is never asked, bVar2 stays clear, and
  // only 1241 can fly. cash 0 also drops the pass-head buy, so local_c is 0 at the tail.
  const quietBoard = () => [
    siteRow(0, 100, 100, BOT),
    plane(0, 150, 100),
    prey("prey", 155, 100),
  ];
  {
    const match = board([siteRow(0, 100, 100, BOT)], quietBoard().slice(1));
    match.botAirRng = { state: limbOne };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const airs = rows(events, "bot_air");
    must(trace.loopExit && trace.loopExit.kind === "no-site" && Number(trace.loopExit.localC) === 0,
      "PB806-tail-strike: the loop left as " + JSON.stringify(trace.loopExit)
      + ", not on 1183 at local_c 0 - the arm needs the gate never asked");
    must(Number(trace.airAsked) === 0, "PB806-tail-strike: the LOOP's gate was asked " + trace.airAsked
      + " time(s); 1183 leaves before 1197 and this arm grades the tail");
    must(Number(trace.tailAirAsked) === 1, "PB806-tail-strike: 1241 never asked 1ede (tailAirAsked "
      + trace.tailAirAsked + ")");
    must(Number(trace.tailAirFired) === 1, "PB806-tail-strike: the tail asked and filed nothing on a"
      + " board built to strike: " + JSON.stringify(types(events)));
    must(airs.length === 1, "PB806-tail-strike: the pass filed " + airs.length + " air rows, not the"
      + " one 1954-1971 can queue: " + JSON.stringify(types(events)));
    const row = airs[0] || {};
    must(row.arm === "tail", "PB806-tail-strike: the air row carries arm " + JSON.stringify(row.arm)
      + ", not \"tail\" - the pass must attribute it to 1241, not to the loop's 1197");
    must(row.verb === "strike", "PB806-tail-strike: the tail queued verb " + JSON.stringify(row.verb)
      + ", not the strike (verb 7) - mode 2 is 22ee's strike limb");
    must(row.pieceId === BOT + ":plane:0", "PB806-tail-strike: the strike names " + row.pieceId
      + ", not the ready plane");
    must(Number(row.to && row.to.x) === 155 && Number(row.to && row.to.y) === 100,
      "PB806-tail-strike: verb 7 went to " + JSON.stringify(row.to)
      + ", not the prey's cell 155,100");
    must(Number(trace.localC) === 1, "PB806-tail-strike: the pass's counter closed at " + trace.localC
      + ", not 1 - 1244 spends exactly one slot on the accepted order");
    must(!rows(events, "bot_defend").length, "PB806-tail-strike: a pass with nothing to defend filed"
      + " a defence row: " + JSON.stringify(types(events)));
  }

  // ---- PB806-tail-decline ---------------------------------------------------------------------
  // The same board with the prey carrying no pending order: 22ee's admission set is empty, 1ede keeps
  // scanning to 1963 and returns 0. Nothing is filed and no slot is spent - the decline is silent.
  {
    const pieces = quietBoard().slice(1);
    pieces[1] = prey("prey", 155, 100, { path: [] }); // no path, no order word
    const match = board([siteRow(0, 100, 100, BOT)], pieces);
    match.botAirRng = { state: limbOne };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    must(!rows(events, "bot_air").length, "PB806-tail-decline: a declined tail filed "
      + rows(events, "bot_air").length + " air row(s): " + JSON.stringify(types(events)));
    must(Number(trace.tailAirAsked) === 1 && Number(trace.tailAirFired) === 0,
      "PB806-tail-decline: the tail asked " + trace.tailAirAsked + " and fired " + trace.tailAirFired
      + "; a decline is 1ede returning 0, not an unanswered ask");
    must(Number(trace.localC) === 0, "PB806-tail-decline: the counter moved to " + trace.localC
      + " on a tail that queued nothing (1244 is inside the accept arm)");
  }

  // ---- PB806-tail-skip-flown ------------------------------------------------------------------
  // bVar2 set by the LOOP: one contested city with ten enemy companies (threat -40 picks it first),
  // nothing in 1750's reach of it and no pinnable holder, so the visit spends nothing and 1197's gate
  // is asked at local_c 0. It strikes, bVar2 latches, and the tail must not be asked again even though
  // the counter is at 1 and the pass still has room.
  {
    const contested = siteRow(300, 60, 60, BOT);
    const pieces = [plane(0, 150, 100), prey("prey", 155, 100)];
    for (let i = 0; i < 10; i += 1) pieces.push(piece("ce" + i, FOE, "infantry", contested.x + 1 + i, contested.y));
    const match = board([siteRow(0, 100, 100, BOT), contested], pieces);
    match.botAirRng = { state: limbOne };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const airs = rows(events, "bot_air");
    must(Number(trace.airFired) === 1, "PB806-tail-skip-flown: the loop's own gate did not fire"
      + " (airFired " + trace.airFired + "): " + JSON.stringify(types(events)));
    must(Number(trace.tailAirAsked) === 0, "PB806-tail-skip-flown: the tail was asked " + trace.tailAirAsked
      + " time(s) with bVar2 already set; 1241 tests `!bVar2` before it calls 1ede");
    must(airs.length === 1, "PB806-tail-skip-flown: the pass filed " + airs.length + " air rows, not the"
      + " loop's one: " + JSON.stringify(types(events)));
    must(!airs.some((row) => row.arm === "tail"), "PB806-tail-skip-flown: an air row carries arm"
      + " \"tail\" on a pass whose loop already flew");
    must(Number(trace.localC) < 3, "PB806-tail-skip-flown: the loop left at local_c " + trace.localC
      + ", so the budget gate - not `!bVar2` - is what this arm would be reading");
  }

  // ---- PB806-tail-skip-spent ------------------------------------------------------------------
  // The counter reaches 3 inside ONE visit - a funded buy (1185, hoisted to the pass head) then a
  // defence (1190) and a garrison pin (1194) - so 1197 is never reached (it tests `local_c < 3`) and
  // 1241's gate is closed by the counter, not by bVar2. The plane and its prey are on the board the
  // whole time: airTailDispatch alone on the pre-pass clone strikes, the pass files nothing.
  {
    const contested = siteRow(300, 60, 60, BOT);
    const park = siteRow(2, 5, 5, BOT);
    const pieces = [plane(0, 150, 100), prey("prey", 155, 100),
      piece("hold", BOT, "infantry", park.x, park.y, { orderCell: { x: park.x, y: park.y } }),
      piece("guard", BOT, "infantry", contested.x, contested.y + 6)];
    for (let i = 0; i < 10; i += 1) pieces.push(piece("ce" + i, FOE, "infantry", contested.x + 1 + i, contested.y));
    const sites = [siteRow(0, 100, 100, BOT), contested, park];
    const match = board(sites, pieces, 1e9);
    match.botAirRng = { state: limbOne };
    const control = board(sites, pieces.map((row) => ({ ...row, path: [...(row.path || [])] })), 1e9);
    control.botAirRng = { state: limbOne };
    const controlEvents = [];
    const controlActions = airTailDispatch(control, BOT, controlEvents);
    must(controlActions === 1 && rows(controlEvents, "bot_air").length === 1,
      "PB806-tail-skip-spent control: airTailDispatch alone filed " + rows(controlEvents, "bot_air").length
      + " air row(s) with " + controlActions + " action(s) on this board - the fixture is idle, so the"
      + " arm below would grade nothing: " + JSON.stringify(types(controlEvents)));
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    must(trace.loopExit && trace.loopExit.kind === "action" && Number(trace.loopExit.localC) === 3,
      "PB806-tail-skip-spent: the loop left as " + JSON.stringify(trace.loopExit)
      + ", not on 1202's action limb at local_c 3");
    must(Number(trace.airAsked) === 0, "PB806-tail-skip-spent: the loop's gate was asked " + trace.airAsked
      + " time(s) - the fixture was built to reach 3 inside one visit, before 1197");
    must(Number(trace.tailAirAsked) === 0, "PB806-tail-skip-spent: the tail was asked " + trace.tailAirAsked
      + " time(s) at local_c 3; 1241 tests `local_c < 3`");
    must(!rows(events, "bot_air").length, "PB806-tail-skip-spent: a pass at local_c 3 filed "
      + rows(events, "bot_air").length + " air row(s): " + JSON.stringify(types(events)));
  }

  // ---- PB806-tail-boundary-flies --------------------------------------------------------------
  // THE OTHER SIDE OF 1241's TEST, on the SAME board: only the pass-head buy differs. 1241-1242 reads
  // `local_c < 3` and 1244's increment sits INSIDE the accept arm, so the last count that flies is 2
  // and the first that does not is 3 - the byte says 3 skips (PM 16328 item 2: this settles the (a)/(b)
  // wording, and the byte wins). With cash 0 the buy is refused, the one visit spends a defence and a
  // garrison pin, the 1197 ask at local_c 2 DECLINES (mode 1 admits a 0 roll only) and 1183 leaves at
  // 2 with the latch still clear - bVar2 is assigned at 1200, inside the SUCCESS arm - so 1241 asks
  // and 1ede's mode-2 strike is admitted. Hand-built: the PB-801 table's own rows at local_c 2 (70 in
  // 1942, 123 in 1986) all carry a declined loop ask, so no seed pins "2 with the gate never asked".
  {
    const makeBoundary = (cash) => {
      const contested = siteRow(300, 60, 60, BOT);
      const park = siteRow(2, 5, 5, BOT);
      const pieces = [plane(0, 150, 100), prey("prey", 155, 100),
        piece("hold", BOT, "infantry", park.x, park.y, { orderCell: { x: park.x, y: park.y } }),
        piece("guard", BOT, "infantry", contested.x, contested.y + 6)];
      for (let i = 0; i < 10; i += 1) pieces.push(piece("ce" + i, FOE, "infantry", contested.x + 1 + i, contested.y));
      return board([siteRow(0, 100, 100, BOT), contested, park], pieces, cash);
    };
    const boundaryState = stateForLoopRefusalThenTailStrike(() => makeBoundary(0));
    must(boundaryState !== null, "PB806-tail-boundary-flies: no stream state in 65536 leaves the loop's"
      + " mode-1 ask refused AND the tail's mode-2 ask admitted");

    const match = makeBoundary(0);
    match.botAirRng = { state: boundaryState };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const airs = rows(events, "bot_air");
    must(trace.loopExit && trace.loopExit.kind === "no-site" && Number(trace.loopExit.localC) === 2,
      "PB806-tail-boundary-flies: the loop left as " + JSON.stringify(trace.loopExit)
      + ", not on 1183 at local_c 2 - the last count 1241-1242 admits");
    must(Number(trace.airAsked) >= 1 && Number(trace.airFired) === 0,
      "PB806-tail-boundary-flies: loop airAsked " + trace.airAsked + ", airFired " + trace.airFired
      + "; this arm needs the 1197 ask to DECLINE so the latch is proved cold at the boundary");
    must(Number(trace.tailAirAsked) === 1 && Number(trace.tailAirFired) === 1,
      "PB806-tail-boundary-flies: at local_c 2 the tail asked " + trace.tailAirAsked + " and fired "
      + trace.tailAirFired + " - `local_c < 3` admits 2: " + JSON.stringify(types(events)));
    must(airs.length === 1 && airs[0].arm === "tail" && airs[0].verb === "strike",
      "PB806-tail-boundary-flies: the boundary pass filed " + JSON.stringify(airs.map((row) => row.arm + "/" + row.verb))
      + ", not one tail strike");
    must(Number(trace.localC) === 3, "PB806-tail-boundary-flies: the pass closed at local_c " + trace.localC
      + ", not 3 - 1244 spends one slot on the accepted order and 1253 then has no room");

    // The first refused count on the identical board: the funded buy takes the third action, so the
    // loop exits on 1202's action limb at 3 and 1241 is never reached. Same pieces, same stream.
    const spentMatch = makeBoundary(1e9);
    spentMatch.botAirRng = { state: boundaryState };
    const spentTrace = {};
    const spentEvents = ordersFor(spentMatch, BOT, { trace: spentTrace });
    must(Number(spentTrace.loopExit && spentTrace.loopExit.localC) === 3
      && Number(spentTrace.airAsked) === 0,
      "PB806-tail-boundary-flies control: the funded board left as " + JSON.stringify(spentTrace.loopExit)
      + " with airAsked " + spentTrace.airAsked + ", not at 3 with the gate never asked");
    must(Number(spentTrace.tailAirAsked) === 0 && !rows(spentEvents, "bot_air").length,
      "PB806-tail-boundary-flies control: the tail was asked " + spentTrace.tailAirAsked
      + " at local_c 3 and filed " + rows(spentEvents, "bot_air").length + " air row(s); 1241-1242 is"
      + " `< 3`, so 3 is the first count that does not fly");
  }

  // ---- PB806-tail-files-one -------------------------------------------------------------------
  // The 0xff contract: an accepted tail is exactly ONE air row, it carries arm "tail", and it adds
  // nothing else to the stream. The board is the 1986 dry-tail fixture's own shape with the fuel meter
  // filled: a 1986 seat with oil can fly a strike, and with oil the economy is no longer dry, so 1259
  // closes the facility tail and the pass's rows are the air row and the march that follows it. The
  // `files nothing else` claim is graded as an exact row count and an exact verb.
  {
    const dryRow = (id, name, x, y, kind, owner) => ({ id, name, x, y, kind, owner });
    const sites = [
      dryRow(70, "NEUTRAL FIELD", 30, 30, "facility", null),
      dryRow(50, "NEUTRAL TOWN", 28, 30, "city", null),
      dryRow(72, "OWN FIELD", 22, 30, "facility", BOT),
      dryRow(10, "HOME", 20, 30, "city", BOT),
      dryRow(40, "FOE CITY", 60, 30, "city", FOE),
    ];
    const pieces = [
      piece("spare:a", BOT, "infantry", 26, 30),
      piece("spare:b", BOT, "infantry", 25, 31),
      plane(0, 40, 60),
      prey("prey", 45, 60),
    ];
    const build = (fuel) => {
      const match = {
        era: "1986", sites, pieces: pieces.map((row) => ({ ...row, path: [...(row.path || [])] })),
        capitals: { [BOT]: { x: 20, y: 30 }, [FOE]: { x: 60, y: 30 } },
        seats: { [BOT]: { kind: "bot" }, [FOE]: { kind: "human" } },
        sides: { [BOT]: { cash: 0, bought: 0 }, [FOE]: { cash: 100000, bought: 0 } },
        opponentLevel: 5, round: 3,
      };
      match.sides[BOT].resources = { fuel: { held: fuel, dry: fuel <= 0 } };
      match.sides[FOE].resources = { fuel: { held: 3000, dry: false } };
      match.botAirRng = { state: limbOne };
      return match;
    };
    const match = build(3000);
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const airs = rows(events, "bot_air");
    must(trace.loopExit && trace.loopExit.kind === "no-site" && Number(trace.loopExit.localC) === 0,
      "PB806-tail-files-one: the loop left as " + JSON.stringify(trace.loopExit)
      + ", not on 1183 at local_c 0");
    must(airs.length === 1, "PB806-tail-files-one: the pass filed " + airs.length + " air rows, not one: "
      + JSON.stringify(types(events)));
    must(airs[0] && airs[0].arm === "tail" && airs[0].verb === "strike",
      "PB806-tail-files-one: the air row is " + JSON.stringify(airs[0] && { arm: airs[0].arm, verb: airs[0].verb })
      + ", not the tail's strike");
    must(!rows(events, "bot_facility").length, "PB806-tail-files-one: a funded seat filed a facility"
      + " row; 1259 needs a dry reserve and this board has 3000: " + JSON.stringify(types(events)));
    const airRows = types(events).filter((type) => type === "bot_air").length;
    must(airRows === 1, "PB806-tail-files-one: " + airRows + " air rows on an accepted tail");
  }

  // ---- PB806-tail-oil-refused -----------------------------------------------------------------
  // The same board with the reserve at 0: the dry tail (1256, In < Out, reserve 0) is OPEN, and the
  // strike is refused by the PORT's mission cost ("Not enough oil to fly a mission: 20 needed, 0 in
  // reserve") - a port gate the exe does not have, said here rather than smoothed. What that proves
  // is the decline contract: 1ede keeps scanning, returns 0, files no air row, and the pass goes on to
  // the facility row it would have filed anyway.
  {
    const dryRow = (id, name, x, y, kind, owner) => ({ id, name, x, y, kind, owner });
    const sites = [
      dryRow(70, "NEUTRAL FIELD", 30, 30, "facility", null),
      dryRow(50, "NEUTRAL TOWN", 28, 30, "city", null),
      dryRow(72, "OWN FIELD", 22, 30, "facility", BOT),
      dryRow(10, "HOME", 20, 30, "city", BOT),
      dryRow(40, "FOE CITY", 60, 30, "city", FOE),
    ];
    const pieces = [
      piece("spare:a", BOT, "infantry", 26, 30),
      piece("spare:b", BOT, "infantry", 25, 31),
      plane(0, 40, 60),
      prey("prey", 45, 60),
    ];
    const match = {
      era: "1986", sites, pieces,
      capitals: { [BOT]: { x: 20, y: 30 }, [FOE]: { x: 60, y: 30 } },
      seats: { [BOT]: { kind: "bot" }, [FOE]: { kind: "human" } },
      sides: { [BOT]: { cash: 0, bought: 0 }, [FOE]: { cash: 100000, bought: 0 } },
      opponentLevel: 5, round: 3,
    };
    match.sides[BOT].resources = { fuel: { held: 0, dry: true } };
    match.sides[FOE].resources = { fuel: { held: 3000, dry: false } };
    match.botAirRng = { state: limbOne };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    must(Number(trace.tailAirAsked) === 1 && Number(trace.tailAirFired) === 0,
      "PB806-tail-oil-refused: the tail asked " + trace.tailAirAsked + " and fired " + trace.tailAirFired
      + " on a reserve of 0");
    must(!rows(events, "bot_air").length, "PB806-tail-oil-refused: a strike the mission cost refused"
      + " still filed an air row: " + JSON.stringify(types(events)));
    must(rows(events, "bot_facility").length === 1, "PB806-tail-oil-refused: the dry facility tail filed "
      + rows(events, "bot_facility").length + " rows after the air decline; a silent decline must not"
      + " move the pass's other beat: " + JSON.stringify(types(events)));
  }

  // ---- PB806-scan-continues -------------------------------------------------------------------
  // 1966-1970: the scan advances past a slot that declined. Plane 0 sits 40 cells from the only prey
  // (outside 1942's 10-cell restricted circle), plane 1 sits 5 cells from it. A scan that stops at the
  // first slot files nothing; the exe's `local_6 = local_6 + 1` reaches plane 1.
  {
    const pieces = [plane(0, 100, 20), plane(1, 150, 120), prey("prey", 155, 120)];
    const match = board([siteRow(0, 100, 100, BOT)], pieces);
    match.botAirRng = { state: limbOne };
    const trace = {};
    const events = ordersFor(match, BOT, { trace });
    const airs = rows(events, "bot_air");
    must(airs.length === 1, "PB806-scan-continues: the pass filed " + airs.length + " air rows, not one: "
      + JSON.stringify(types(events)));
    must(airs[0] && airs[0].pieceId === BOT + ":plane:1",
      "PB806-scan-continues: the strike names " + (airs[0] && airs[0].pieceId) + ", not the second"
      + " ready slot - the scan stopped at the slot 22ee declined (1966-1970)");
    must(Number(trace.tailAirFired) === 1, "PB806-scan-continues: the tail recorded " + trace.tailAirFired
      + " fired");
  }

  // ---- PB806-ready-gate -----------------------------------------------------------------------
  // `0x1364 & 0xc8` needs bit 3 (ready): a charging slot is not in the scan at all, so 1ede never
  // calls 22ee for it and nothing is attempted - no order AND no refusal. The same board with the
  // charge cleared strikes. This is the only observable difference: the port's mission call refuses an
  // inactive plane too, so an arm that only counted rows would let a scan that REACHES the slot pass.
  {
    const build = (inactive) => {
      const match = board([siteRow(0, 100, 100, BOT)], [plane(0, 150, 100, { inactiveUntil: inactive }),
        prey("prey", 155, 100)]);
      match.botAirRng = { state: limbOne };
      return match;
    };
    const charging = build(5 + 4); // round is 5, so four rounds left
    const chargesEvents = [];
    const charges = airTailDispatch(charging, BOT, chargesEvents);
    must(charges === 0 && !rows(chargesEvents, "bot_air").length,
      "PB806-ready-gate: an aircraft with four rounds left was scanned and flew (" + charges + " action(s))");
    must(!rows(chargesEvents, "bot_skip").length, "PB806-ready-gate: a charging slot was HANDED to 22ee"
      + " and refused (" + JSON.stringify(rows(chargesEvents, "bot_skip").map((row) => row.reason))
      + "); 1966's `& 0xc8` keeps the slot out of the scan entirely");
    const ready = build(0);
    const readyEvents = [];
    const flew = airTailDispatch(ready, BOT, readyEvents);
    must(flew === 1 && rows(readyEvents, "bot_air").length === 1,
      "PB806-ready-gate control: the same board with the charge cleared filed "
      + rows(readyEvents, "bot_air").length + " air row(s), so the arm above grades the ready bit");
  }
}
