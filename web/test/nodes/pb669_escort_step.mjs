// pb669_escort_step — the step row grades afloat rounds only, and a landed cargo releases its escort
// exactly once (PB-669, PM 14405 §2; frodo 14388 for the rule).
//
// What fails if this is removed:
//   - the 14388 hole comes back: a hull standing still with the gap at 7 and no escort_hold row is
//     graded PASS because "gap <= gapBefore" is the only condition. Arm b reds on that shape; the
//     mutant M-1 (tests/e2e mutant battery) puts it back and this node goes red;
//   - a round whose cargo has LANDED is graded as a step round again, so frodo's r8-r11 window (his
//     leg aad0290e: r8 afloat false, r9-r11 step 0) reads as a parked escort instead of "ashore".
//     Arms d/e red that, and arm f is the non-vacuity twin: the same numbers with afloat forced true
//     must FAIL, so the demotion is what makes the real window pass and not a hole in the rule;
//   - the landed release stops being owner-only or stops clearing both halves. Arm g grades the row
//     count and both halves; arm h drives log.mjs itself (the product check) - the owner reads one
//     "it landed" line, the enemy's seat reads none.
//
// Product bytes: none written here. The kernel is tests/e2e/lib/escort-order.mjs, the same file the
// live leg in tests/e2e/full-match.mjs grades with, so a red here is a red on the live row too.
import { logLines } from "../../server/log.mjs";
import {
  stepRowVerdict,
  stepRowVerdicts,
  releaseVerdict,
  LANDED_RELEASE,
} from "../../../tests/e2e/lib/escort-order.mjs";

export const name = "pb669_escort_step";

function fail(message) {
  throw new Error(message);
}

function eq(label, got, want) {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) fail(label + ": got " + a + ", want " + b);
}

function ok(value, label) {
  if (!value) fail(label);
}

// A round the escort does its job: one step, inside the budget, the gap closing.
const moving = { round: 32, afloat: true, gap: 7, gapBefore: 8, escortStep: 3, budget: 3, holdLogged: false, ringFree: 8 };
// The 14388 shape: gap 7, the hull did not move, and no escort_hold row explains it.
const parked = { round: 9, afloat: true, gap: 7, gapBefore: 7, escortStep: 0, budget: 3, holdLogged: false, ringFree: 2 };
// Frodo's own window (leg aad0290e, frodo 14397 §1): the cargo landed in r8 and walked ashore r9-r11.
const frodoWindow = [
  { round: 8, afloat: false, gap: 7, gapBefore: 10, escortStep: 3, budget: 3, holdLogged: false, ringFree: 1 },
  { round: 9, afloat: false, gap: 7, gapBefore: 7, escortStep: 0, budget: 3, holdLogged: false, ringFree: 0 },
  { round: 10, afloat: false, gap: 7, gapBefore: 7, escortStep: 0, budget: 3, holdLogged: false, ringFree: 0 },
  { round: 11, afloat: false, gap: 7, gapBefore: 7, escortStep: 0, budget: 3, holdLogged: false, ringFree: 0 },
];

export async function run() {
  // ---- arm a: an afloat round that moves passes and says what it did --------------------------
  {
    const v = stepRowVerdict(moving);
    eq("arm a: a moving afloat round is graded", v.graded, true);
    eq("arm a: a moving afloat round passes", v.status, "PASS");
    ok(/step 3\/3/.test(v.reason) && /gap 8 -> 7/.test(v.reason), "arm a: the row does not print the step and the gap: " + v.reason);
  }

  // ---- arm b: frodo 14388 - gap > 1, no escort_hold, step 0 => FAIL ---------------------------
  {
    const v = stepRowVerdict(parked);
    eq("arm b: a parked afloat round is graded", v.graded, true);
    eq("arm b: a hull that stands still with gap 7 and no hold fails", v.status, "FAIL");
    ok(/stepped 0/.test(v.reason) && /gap 7/.test(v.reason), "arm b: the reason does not name the parked round: " + v.reason);
  }

  // ---- arm c: the same round passes when the planner refused and said why ---------------------
  {
    const v = stepRowVerdict({ ...parked, refusal: "No route: the ground on that line costs more than a march (Manual p.21, path cost 100)." });
    eq("arm c: a planner refusal is a reason to stand still", v.status, "PASS");
    ok(/planner refused: No route/.test(v.reason), "arm c: the reason does not carry the refusal: " + v.reason);
  }

  // ---- arm d: a logged hold with an empty ring passes; a hold with free water does not --------
  {
    const held = stepRowVerdict({ ...parked, holdLogged: true, ringFree: 0 });
    eq("arm d: a logged hold with no free water in the ring passes", held.status, "PASS");
    ok(/held: gap 7/.test(held.reason), "arm d: the hold reason is missing: " + held.reason);
    const wet = stepRowVerdict({ ...moving, gap: 9, gapBefore: 8, holdLogged: true, ringFree: 3 });
    eq("arm d: a hold with free water beside the landing cell cannot excuse an opening gap", wet.status, "FAIL");
  }

  // ---- arm e: the budget and the gap are still graded ----------------------------------------
  {
    eq("arm e: a step over the budget fails", stepRowVerdict({ ...moving, escortStep: 4 }).status, "FAIL");
    eq("arm e: a gap that opens with no hold fails", stepRowVerdict({ ...moving, gap: 9, gapBefore: 8 }).status, "FAIL");
    eq("arm e: the same gap opening passes on a logged hold", stepRowVerdict({ ...moving, gap: 9, gapBefore: 8, holdLogged: true, ringFree: 0 }).status, "PASS");
  }

  // ---- arm f: frodo's r8-r11 window is ALL ashore, and the row is green ----------------------
  {
    const v = stepRowVerdicts(frodoWindow);
    eq("arm f: every landed round prints ashore", v.rows.map((r) => r.status), ["ashore", "ashore", "ashore", "ashore"]);
    ok(v.rows.every((r) => r.graded === false), "arm f: an ashore round was graded");
    eq("arm f: the window is green", v.ok, true);
    // Non-vacuity: the same numbers afloat are a fail, so "ashore" is load-bearing.
    const afloatTwin = stepRowVerdicts(frodoWindow.map((x) => ({ ...x, afloat: true })));
    eq("arm f: the same window afloat is red (the demotion is load-bearing)", afloatTwin.ok, false);
    eq("arm f: the afloat twin reds on r9", afloatTwin.rows[1].status, "FAIL");
  }

  // ---- arm g: the landed release, one row, both halves null ----------------------------------
  {
    const good = releaseVerdict({ round: 10, rows: 1, shipEscorting: null, cargoEscortedBy: null });
    eq("arm g: one landed row with both halves null passes", good.ok, true);
    const none = releaseVerdict({ round: 10, rows: 0, shipEscorting: null, cargoEscortedBy: null });
    eq("arm g: no landed row fails", none.ok, false);
    ok(/no escort_released/.test(none.reason), "arm g: the missing row is not named: " + none.reason);
    const twice = releaseVerdict({ round: 10, rows: 2, shipEscorting: null, cargoEscortedBy: null });
    eq("arm g: two landed rows fail", twice.ok, false);
    const shipHalf = releaseVerdict({ round: 10, rows: 1, shipEscorting: "blue:open:infantry:21", cargoEscortedBy: null });
    eq("arm g: a ship half still set fails", shipHalf.ok, false);
    const cargoHalf = releaseVerdict({ round: 10, rows: 1, shipEscorting: null, cargoEscortedBy: "blue:open:cruiser:15" });
    eq("arm g: a cargo half still set fails", cargoHalf.ok, false);
  }

  // ---- arm h: the product check - log.mjs prints the landed line to the OWNER only -----------
  // The release event escort.mjs emits has no round field, so the frame's round stamps the line.
  {
    const match = { round: 10, pieces: [], sites: [], era: "1942" };
    const event = { type: "escort_released", side: "blue", shipId: "blue:open:cruiser:15", pieceId: "blue:open:cruiser:15", transportId: "blue:open:infantry:21", why: "landed", at: { x: 276, y: 95 } };
    const owner = logLines(match, "blue", [event], 10);
    const enemy = logLines(match, "red", [event], 10);
    const landedOwner = owner.filter((line) => LANDED_RELEASE.test(String(line.text || "")));
    const landedEnemy = enemy.filter((line) => LANDED_RELEASE.test(String(line.text || "")));
    eq("arm h: the owner reads exactly one landed release line", landedOwner.length, 1);
    eq("arm h: the enemy's seat reads none", landedEnemy.length, 0);
    eq("arm h: the line is stamped with the frame's round", landedOwner[0].round, 10);
  }

  // ---- arm i: a sunk cargo is NOT a landed one (the sentence carries the reason) -------------
  {
    const match = { round: 10, pieces: [], sites: [], era: "1942" };
    const sunk = { type: "escort_released", side: "blue", shipId: "blue:open:cruiser:15", pieceId: "blue:open:cruiser:15", transportId: "blue:open:infantry:21", why: "sunk", at: { x: 276, y: 95 } };
    const lines = logLines(match, "blue", [sunk], 10);
    ok(lines.some((line) => /stopped escorting a transport - it was sunk/.test(String(line.text || ""))), "arm i: the sunk sentence is missing");
    eq("arm i: a sunk release does not read as a landing", lines.filter((line) => LANDED_RELEASE.test(String(line.text || ""))).length, 0);
  }

  console.log("pb669_escort_step ok: afloat-only step row with the 14388 rule, ashore rounds not graded, one owner-only landed release row with both halves null");
}
