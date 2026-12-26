// PB-1002: the covered payday's rebaseline leg (economy.mjs pay()'s else branch, :947-950, against
// the fuelShortBar memory at :959-985) grades dark at base 25b6e1f9: the leg's return value is
// discarded, so a cleaner can read `fuelShortBar(match, side, 0);` as a no-op statement and delete
// it, and nothing at base reds. pb483's battery anchors the label line, the named-city line, the
// era gate, the announce condition and oilShortCities - measured: 0 anchors on the else leg. And
// pb483's own sequence STOPS at the covered payday (held 100000, "the memory drops to 0" is a
// comment, not an assertion): no node at base runs a payday AFTER a covered one, so the memory the
// covered payday leaves behind is read by nothing on any remote.
//
// THE RULE (the else branch's own comment): "Keep the memory current: a payday that strikes no city
// off is a count of 0, so the next shortage is measured against the last payday and not against a
// stale round." The exe's memory is 0x154a, the previously stored count (PB-483's decode of
// FUN_15f4_0664 4748-4758: `local_6 = |0x154a - local_14|; if (local_6 > 1 && (0x19e == 2 ||
// 0x19e == 3)) { 0x154a = local_14; FUN_259b_055e(...); }`), kept per match in a WeakMap that never
// touches the serialized row.
//
// Manual p.27 (70-page edition, verified against
// /mnt/nas/host-ops/openchq/manual/chq-manual-layout.txt, printed page = form-feed page, and
// Manual.pdf's 70-page page tree): "An oil shortage can cause your units to stop moving, your planes
// to be unable to fly, and your cities to stop producing income." The announced count IS that
// income stop made legible, so the count the next shortage measures against has to be the last
// payday's - a stale round would silence a real change or announce a phantom one. Manual p.31
// supplies the wartime frame the fixture uses (the room begins hostilities first, as pb483 does).
//
// Already pinned - cite, not re-pin:
//   pb483_lines (f) the shortage line's format and is/are pair, (g) 1942/9999 silence, (h) the
//     hysteresis rungs (same count silent, one-off silent, two-off announces) and the covered
//     payday's own silence - but (h) ends AT the covered payday; the rebaseline's CONSEQUENCE is
//     what this node grades, one rung further.
//   pb483_lines_mutants M-1..M-5 - measured: none anchors `fuelShortBar(match, side, 0);`.
//   pb933 (merged) the income reduction's redaction; pb899/t033 the settlement side of the shortage;
//   pb910 the settlement storing lastOut.
// Unmerged siblings (branch @ sha, present on both remotes unless noted; measured: `git diff
//   25b6e1f9..<sha>` returns 0 hits for fuelShortBar|oilShortBar|fuelShortAnnounced|rebaseline|
//   "short of fuel" on every one):
//   pb981-economy-income-oil-supply-buy-panel-production-guard @ e578d9ad5 (rationing ORDER),
//   pb992-scenario-setup-era-tech-gates-peacetime-diplomacy-foreign-aid-pacing-rules-guard @
//     15a6d9d91 (peace-window rewind),
//   pb993-economy-oil-supply-reserve-depletion-city-capture-bonus-buy-panel-production-rules-guard @
//     b79641ecf (the gate-skipped payday's NAMED list - payingCities formatting, a different
//     function in the same payday),
//   pb960-economy-buy-era-door @ 5804a9f08 (buy era roster),
//   pb965-oil-readout-bombed-guard @ 338c9439a (readout BOMBED leg),
//   pb956-peacetime-order-gates @ 344e984f6 (order doors),
//   pb952-diplomacy-peacetime-guard @ 14e9c28b8 (diverged; the peacetime diplomacy side).
//
// Fixture arithmetic (probe-measured at base on the pb483 fuelRoom shape: 13 blue cities, no wells,
// no pieces, at war): the bill is 850 (cityOut) against 200 of production (in), so the deficit is
// 650 - held and the cities struck off are floor((650 - held) x 13 / 850), era scale 1:
//   held 0 -> 9 off (the stale count), held 550 -> 1 off, held 500 -> 2 off, held 100000 -> covered.
// Each arm builds its OWN room - the memory is a per-match WeakMap, so arms cannot leak into each
// other - and runs the same three rungs: announce at 9, cover, then the arm's probe.
//
// Arms:
//   (pb1002-one-off-after-covered)
//       A. the one-off after a covered payday is SILENT: measured against the rebaselined 0 the
//          difference is one, so no bar and no line. Without the leg the stale 9 would announce it
//          (|1 - 9| = 8) - the phantom-announce regression.
//   (pb1002-two-off-after-covered)
//       B. the two-off after a covered payday ANNOUNCES with the count the rebaseline measured:
//          |2 - 0| = 2 > 1, the bar fires and the line carries 2. A memory rebaselined to 1 would
//          silence it (|2 - 1| = 1) - the wrong-count regression.
//   (pb1002-stale-count-not-carried)
//       C. the return to the original 9 after a covered payday ANNOUNCES again: measured against 0
//          the difference is 9. Without the leg the stale 9 would silence it (|9 - 9| = 0) - the
//          stale-round regression the else branch exists to prevent.
import { openMatch } from "../../server/match.mjs";
import { pay } from "../../server/economy.mjs";
import { meterOf } from "../../server/resources.mjs";
import { atWar } from "../wartime.mjs";
import { payEvery } from "../../server/rules.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb1002_shortage_rebaseline";

const FUEL = /^\d+ of our cities (is|are) short of fuel$/;

// The pb483 fuelRoom shape, replicated: exact counts and no pieces, so the pay count is the count
// this node handed it. Both copies of the reserve are written (the meter and the seat's own `fuel`
// field, which wins on read) exactly as pb483's setReserve does.
function fuelRoom(held) {
  const match = openMatch("1986", []);
  match.sites = [];
  match.pieces = [];
  match.round = Math.max(1, Number(payEvery()) || 1);
  match.clock = "running";
  match.over = false;
  // T-035/p.31: 1986 opens in the cold war, where pay() returns early. This node measures the
  // wartime payday, so the room begins hostilities first (pb483's frame, p.31).
  atWar(match);
  match.sides.blue.cash = 500000;
  match.sides.red.cash = 500000;
  let id = 7000;
  for (let i = 0; i < 13; i += 1) {
    match.sites.push({
      id: (id += 1), name: "city " + id, kind: "city", owner: "blue",
      x: 20 + (i % 20), y: 30 + Math.floor(i / 20),
    });
  }
  match.sides.blue.resources = { fuel: { held, dry: false } };
  match.sides.blue.fuel = held;
  match.sides.blue.dry = false;
  return match;
}

function payday(room, meter, held) {
  meter.held = held;
  meter.dry = false;
  room.sides.blue.fuel = held;
  room.sides.blue.dry = false;
  const events = pay(room) || [];
  const income = events.find((e) => e && e.type === "income" && e.side === "blue");
  return {
    income,
    lost: income && income.citiesBeforeOil !== undefined
      ? Number(income.citiesBeforeOil) - Number(income.cities)
      : null,
    bar: Boolean(income && income.oilShortBar),
    lines: logLines(room, "blue", events, room.round)
      .map((line) => String(line && line.text ? line.text : ""))
      .filter((text) => FUEL.test(text)),
  };
}

// The shared three-rung sequence on one fresh room: announce the stale count (held 0 -> 9 off),
// cover the side (held 100000 -> the else leg), then the arm's probe. The preconditions are
// asserted before the arm's own values, so a drifted fixture names the rung that broke.
function rungs(held) {
  const room = fuelRoom(0);
  const meter = meterOf(room, "blue", "fuel");
  const first = payday(room, meter, 0);
  const covered = payday(room, meter, 100000);
  const probe = payday(room, meter, held);
  return { first, covered, probe };
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. the one-off after a covered payday is silent -----------------------------------------
  {
    const arm = "pb1002-one-off-after-covered";
    const { first, covered, probe } = rungs(550);
    want(first.bar === true && first.lost === 9, arm,
      "the setup rung must announce the stale count 9 first, got bar=" + first.bar + " lost=" + first.lost);
    want(covered.lost === null && covered.lines.length === 0, arm,
      "the covered payday must carry no shortage count and print no line, got lost=" + covered.lost
      + " lines=" + JSON.stringify(covered.lines));
    want(probe.lost === 1, arm, "held 550 must strike 1 city off, got " + probe.lost);
    want(probe.bar === false, arm,
      "the one-off after a covered payday is measured against the rebaselined 0 (difference 1), so it must be silent, got bar=" + probe.bar);
    want(probe.lines.length === 0, arm,
      "a silent payday prints no shortage line, got " + JSON.stringify(probe.lines));
  }

  // ---- B. the two-off after a covered payday announces ------------------------------------------
  {
    const arm = "pb1002-two-off-after-covered";
    const { first, covered, probe } = rungs(500);
    want(first.bar === true && first.lost === 9, arm,
      "the setup rung must announce the stale count 9 first, got bar=" + first.bar + " lost=" + first.lost);
    want(covered.lost === null && covered.lines.length === 0, arm,
      "the covered payday must carry no shortage count and print no line, got lost=" + covered.lost
      + " lines=" + JSON.stringify(covered.lines));
    want(probe.lost === 2, arm, "held 500 must strike 2 cities off, got " + probe.lost);
    want(probe.bar === true, arm,
      "the two-off after a covered payday is measured against the rebaselined 0 (|2 - 0| = 2 > 1), so it must announce, got bar=" + probe.bar);
    want(probe.lines.length === 1 && probe.lines[0] === "2 of our cities are short of fuel", arm,
      "the announcement carries the rebaseline-measured count, got " + JSON.stringify(probe.lines));
  }

  // ---- C. the stale count is not carried across the covered payday ------------------------------
  {
    const arm = "pb1002-stale-count-not-carried";
    const { first, covered, probe } = rungs(0);
    want(first.bar === true && first.lost === 9, arm,
      "the setup rung must announce the stale count 9 first, got bar=" + first.bar + " lost=" + first.lost);
    want(covered.lost === null && covered.lines.length === 0, arm,
      "the covered payday must carry no shortage count and print no line, got lost=" + covered.lost
      + " lines=" + JSON.stringify(covered.lines));
    want(probe.lost === 9, arm, "held 0 must strike 9 cities off, got " + probe.lost);
    want(probe.bar === true, arm,
      "the return to the original count is measured against the rebaselined 0 (|9 - 0| = 9 > 1), so it must announce again; a stale 9 would silence it, got bar=" + probe.bar);
    want(probe.lines.length === 1 && probe.lines[0] === "9 of our cities are short of fuel", arm,
      "the announcement carries the count the rebaseline measured, got " + JSON.stringify(probe.lines));
  }

  if (fails.length) throw new Error("pb1002: " + fails.join(" | "));
  console.log("pb1002: a covered payday rebaselines the fuel-shortage memory to 0 (economy.mjs pay()'s else leg): "
    + "the one-off after it is silent, the two-off announces, and the return to the original stale count announces again "
    + "because the next shortage is measured against the last payday and not against a stale round (Manual p.27, 70-page edition)");
}