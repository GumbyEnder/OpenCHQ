// Node test: PB-966 — the oil field's upkeep well-take must move the cached income tally and both
// seats' well lists in the SAME call, so the payday a few steps later reads post-capture counts.
//
// Manual p.10 (capture flips the site to the taker) and p.27 (income follows the map — pb937's
// cite: "you must conquer cities to gain an economic edge"); T-003's order (tick.mjs:178, Manual
// p.20-25): combat, entrench, repair, capture, air, upkeep, pay — occupy()'s walk runs BEFORE
// upkeep()'s well-take, and pay() runs AFTER it. resources.mjs:325 states the contract the take
// serves: "the order is advance, ..., occupy, air, upkeep, pay, so the counts are post-capture for
// both the settlement and the payday". capture() is economy.mjs:442-462, reached only from
// upkeep()'s well-take (economy.mjs:1049): a field that changed hands OUTSIDE occupy's walk this
// round — a ground piece the air phase (which T-003 places between occupy and upkeep) landed on it,
// or an owner write from any other module — is taken for the side standing on it.
//
// The bookkeeping the take owes (economy.mjs:450-460, the take's own comment: "patch that summary
// instead of forcing a rescan"): the cached occupy tally's well counts move with the flip
// (loser -1 behind a `wells > 0` guard, winner +1), and syncWellLists (:433-440) pushes the field
// id onto the taker's seat `wells` list and drops it from the loser's. The tally is the port's
// cache-consistency device, not a decoded exe write — pay() consumes it without a re-walk
// (economy.mjs:869-871) and reports it as the income event's `wells` figure (:937).
//
// Verify-first census (PB-966 AC1, at base 25b6e1f9): the flip itself is pinned (pb155 arm 4 —
// an oil field taken through occupy()'s walk changes hands, pays nothing, takes no timer; pb925
// arms 3/4 — capture()'s setOwner runs before the event and the event carries the OLD owner as
// `from`); the class-3 provenance mark at :452 rides with pb374 R1's ledger; the payday's
// consumes-the-tally shape is pb937 arm 3; the occupy index gate is pb707. But NO node reads
// incomeSummary or the seat wells lists on the OIL path — the census measured the seam dark: a
// take that flipped the field and left the cached counts stale would hand pay() a pre-capture
// tally (the loser still counted for a well it no longer holds, the winner for one it does) and
// the suite stayed green. This pin closes that seam; the battery beside it proves each rung is
// load-bearing. Zero PORT DECISION / UNVERIFIED literals — the guard mints no new marks.
//
// Arms (all through the production writers — occupy, upkeep, pay — on a fixture room, no tick,
// no board extract, no server):
//   (pb966-tally-follows-the-take)       A. occupy() leaves red holding the only well; a blue
//                              infantry lands on it (the air-phase shape); upkeep()'s take flips
//                              the field, emits one capture event carrying from:"red", and the
//                              cached tally moves in the same call (blue wells 0->1, red 1->0)
//   (pb966-well-lists-follow)            B. two takes in sequence (red takes the blue field, blue
//                              takes it back): the seat wells lists end with the field on the
//                              taker's side and off the loser's — pushOnce AND dropValue both
//                              bite on reachable state, no artificial seeding
//   (pb966-payday-reads-the-moved-count) C. the same take, then pay(): the income events carry
//                              the MOVED counts (blue wells 1, red wells 0) — the payday reads
//                              the patched tally, not the pre-capture one
//   (pb966-take-is-once)                 D. the take fires exactly once per change of hands: the
//                              first upkeep emits one capture event and moves the counts, the
//                              second upkeep — same piece, still standing — emits nothing, and a
//                              direct capture() re-call on the owned field returns [] (capture()'s
//                              own-side gate, :447 — the upkeep call site filters too, so the gate
//                              is the second lock and only a direct caller can exercise it)

//
// What fails if this node is removed:
//   - the tally patch (economy.mjs:456-460) is dropped or one-sided and the same round's payday
//     pays out the pre-capture counts: the loser keeps a well's income figure for a field it no
//     longer holds, the winner loses one's (the stale-tally divergence the patch exists to
//     prevent, one count over);
//   - syncWellLists (:453) stops being called and the seat wells lists freeze at their opening
//     state — the taker's list never grows, the loser's never shrinks;
//   - upkeep()'s well-take call (:1049) stops firing and a field that changed hands outside
//     occupy's walk is never taken at all;
//   - capture()'s own-side gate (:447) is dropped and every upkeep round re-emits a capture event
//     and re-syncs for a field the side already owns.

import { openMatch } from "../../server/match.mjs";
import { atWar } from "../wartime.mjs";
import { capture, occupy, pay, upkeep } from "../../server/economy.mjs";

export const name = "pb966_oilfield_tally_follows";

const FIELD = 64;

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // A synthetic room: one type-5 field at (50,50), one city per side, at war (the 1986 cold war
  // would suppress the payday — pb937's fixture shape) on round 1 so pay() runs. The meters are
  // pb965's: held high enough that the fuel settlement never shorts a side, so no arm's reading
  // depends on the oil ledger.
  function room(fieldOwner) {
    const match = atWar(openMatch("1986", []));
    match.sites = [
      { id: FIELD, name: "field " + FIELD, kind: "facility", type: 5, owner: fieldOwner, x: 50, y: 50 },
      { id: 65, name: "city 65", kind: "city", type: 4, owner: "blue", x: 10, y: 10 },
      { id: 66, name: "city 66", kind: "city", type: 4, owner: "red", x: 20, y: 20 },
    ];
    match.pieces = [];
    match.round = 1;
    match.over = false;
    match.sides.blue.cash = 0;
    match.sides.red.cash = 0;
    match.sides.blue.resources = { fuel: { held: 5000, dry: false } };
    match.sides.red.resources = { fuel: { held: 5000, dry: false } };
    return match;
  }

  function inf(side) {
    return {
      id: side + ":infantry:1", side, domain: "land", kind: "infantry",
      x: 50, y: 50, path: [], pace: 1, strength: 100, maxStrength: 100,
    };
  }

  const field = (match) => match.sites.find((site) => site.id === FIELD);
  const takes = (events) => events.filter((event) => event && event.type === "capture");
  const wellsOf = (match, side) => (match.sides[side].wells || []).slice();

  // ---- A. the take moves the cached tally in the same call ----------------------------------
  {
    const arm = "pb966-tally-follows-the-take";
    const match = room("red");
    // occupy()'s walk runs first (T-003 order): no piece on the field yet, so the tally is built
    // with red holding the only well.
    occupy(match);
    const tally = match.incomeSummary;
    want(tally && tally.red.wells === 1 && tally.blue.wells === 0, arm,
      "the fixture's tally must have red holding the only well, got " + JSON.stringify(tally));
    // The air phase lands the infantry after the walk (T-003 puts air between occupy and upkeep),
    // then upkeep's well-take runs.
    match.pieces = [inf("blue")];
    const events = upkeep(match);
    const taken = takes(events);
    want(field(match).owner === "blue", arm,
      "the field must change hands to the side standing on it, got " + field(match).owner);
    want(taken.length === 1 && taken[0].side === "blue" && taken[0].from === "red" &&
      taken[0].site === FIELD && taken[0].name === "field " + FIELD, arm,
      "exactly one capture event carrying from:\"red\", got " + JSON.stringify(taken));
    want(match.incomeSummary.blue.wells === 1 && match.incomeSummary.red.wells === 0, arm,
      "the cached tally must move with the flip (blue 0->1, red 1->0), got " +
        JSON.stringify(match.incomeSummary));
  }

  // ---- B. the seat well lists follow: pushOnce on the taker, dropValue on the loser ----------
  {
    const arm = "pb966-well-lists-follow";
    const match = room("blue");
    occupy(match);
    // Take 1: red infantry takes the blue field.
    match.pieces = [inf("red")];
    const first = takes(upkeep(match));
    want(first.length === 1 && first[0].from === "blue", arm,
      "the first upkeep must emit exactly one capture from \"blue\", got " + JSON.stringify(first));
    // Take 2: the piece is swapped and blue takes the field back — the loser's list now carries
    // the field id, so dropValue has real state to bite.
    match.pieces = [inf("blue")];
    const second = takes(upkeep(match));
    want(second.length === 1 && second[0].from === "red", arm,
      "the second upkeep must emit exactly one capture from \"red\", got " + JSON.stringify(second));
    want(wellsOf(match, "blue").join() === String(FIELD), arm,
      "the taker's wells list must carry the field, got " + JSON.stringify(wellsOf(match, "blue")));
    want(wellsOf(match, "red").length === 0, arm,
      "the loser's wells list must not carry the field, got " + JSON.stringify(wellsOf(match, "red")));
  }

  // ---- C. the same round's payday reads the moved counts -------------------------------------
  {
    const arm = "pb966-payday-reads-the-moved-count";
    const match = room("red");
    occupy(match);
    match.pieces = [inf("blue")];
    upkeep(match);
    const events = pay(match);
    const income = events.filter((event) => event && event.type === "income");
    const blue = income.find((event) => event.side === "blue");
    const red = income.find((event) => event.side === "red");
    want(Boolean(blue) && Boolean(red), arm,
      "both sides must have an income event on the fixture's payday, got " + JSON.stringify(income));
    want(blue && blue.wells === 1, arm,
      "the payday must report the winner's moved count (wells 1), got " + JSON.stringify(blue && blue.wells));
    want(red && red.wells === 0, arm,
      "the payday must not report the loser a well it no longer holds (wells 0), got " +
        JSON.stringify(red && red.wells));
  }

  // ---- D. the take fires exactly once per change of hands ------------------------------------
  {
    const arm = "pb966-take-is-once";
    const match = room("red");
    occupy(match);
    match.pieces = [inf("blue")];
    const first = takes(upkeep(match));
    want(first.length === 1, arm,
      "the first upkeep must emit exactly one capture, got " + JSON.stringify(first));
    const tallyBefore = JSON.stringify(match.incomeSummary);
    const listsBefore = JSON.stringify([wellsOf(match, "blue"), wellsOf(match, "red")]);
    const second = takes(upkeep(match));
    want(second.length === 0, arm,
      "the second upkeep — same piece, field already owned — must emit nothing, got " +
        JSON.stringify(second));
    want(JSON.stringify(match.incomeSummary) === tallyBefore, arm,
      "the second upkeep must not move the tally again, got " +
        JSON.stringify(match.incomeSummary) + " vs " + tallyBefore);
    want(JSON.stringify([wellsOf(match, "blue"), wellsOf(match, "red")]) === listsBefore, arm,
      "the second upkeep must not re-sync the well lists, got " +
        JSON.stringify([wellsOf(match, "blue"), wellsOf(match, "red")]) + " vs " + listsBefore);
    // The second lock: a direct capture() re-call on the owned field returns [] (the upkeep call
    // site's own filter hides this gate from upkeep-driven arms, so the gate is exercised here).
    const retook = capture(match, "blue", 50, 50);
    want(retook.length === 0, arm,
      "a direct re-call on the side's own field must return no event, got " + JSON.stringify(retook));
    want(JSON.stringify(match.incomeSummary) === tallyBefore, arm,
      "the direct re-call must not move the tally, got " +
        JSON.stringify(match.incomeSummary) + " vs " + tallyBefore);
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb966 ok: the upkeep well-take flips the field and moves the cached tally in the " +
    "same call (blue 0->1, red 1->0), the seat wells lists follow across two takes (pushOnce + " +
    "dropValue on reachable state), the same round's payday reads the moved counts (wells 1/0), " +
    "and the take fires exactly once per change of hands");
}
