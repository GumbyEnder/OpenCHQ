// PB-911 AC2: the two capture contracts around the air-strip loss that nothing else grades.
//
// Verify-first (the card's rule). What is ALREADY pinned, cited instead of re-graded:
//   - +$2B capture bonus, the 15-round unready countdown, once-per-change-of-hands, the capital
//     and oil field paying nothing, the round+15 readiness boundary and its refusal wording:
//     pb155_capture, pb344_capture_vs_doc, pb360_capture_income_board;
//   - city capture destroying the enemy air unit based on it, the destroy event's cause and the
//     log line: pb290_capture arm (b), t021_layers arm A (which also pins that a based plane does
//     not veto the capture of its own city);
//   - a lone plane capturing nothing, and a dock never being captured with a plane on it surviving:
//     t021_layers arms B and D;
//   - a contested capital changing hands and ending the war: pb303_endgame;
//   - the missioned-plane exemption, both arms (flag shipped false; a missioned plane still counts
//     as inactive): t021_layers Q50(a);
//   - nation sway and the taken-by-force provenance re-mark: pb374_aid_rules;
//   - the capital-capture victory/loss trigger: capital.mjs, capital_win.mjs, pb403, pb406.
// What this node grades, and nothing else - the two pieces of the same p.10 removal loop that no
// existing arm reaches:
//   (p911-capital-airloss)   capturing a capital KIND site destroys the enemy air unit based on
//                            it. AIRSTRIP_KINDS names capital (air.mjs) and every existing air-loss
//                            arm captures a CITY or proves a dock is not an air strip; the capital
//                            entry of the set was unguarded ground.
//   (p911-captor-air-safe)   the CAPTURER's own aircraft standing on the captured cell survives.
//                            pb290's friendly plane is based at ANOTHER city and t021-A places no
//                            friendly plane on the captured cell, so the side-skip in the removal
//                            loop was unguarded ground.
// Mutants (pb911_capital_capture_airstrip_guard_mutants.py):
//   M-1 drops "capital" from AIRSTRIP_KINDS          -> (p911-capital-airloss) red
//   M-2 replaces the side-skip's side with "none"    -> (p911-captor-air-safe) red
//   M-3 gates the removal loop with kind !== capital -> (p911-capital-airloss) red
//
// Open-value note, carried forward and not minted here: air.missionedSurvivesBaseCapture stays at
// its shipped false default (PM ruling rooms 5031/5045) and its exemption branch is graded by
// t021 Q50(a), so this guard mints no new open-value marks and the pb743 split is not owed.
import { warMatch } from "../wartime.mjs";
import { matchSites } from "../../server/board.mjs";
import { occupy, seedOwners } from "../../server/economy.mjs";
import { AIRSTRIP_KINDS } from "../../server/air.mjs";
import { combatRules } from "../../server/rules.mjs";

export const name = "pb911_capital_capture_airstrip_guard";

function fail(message) {
  throw new Error(message);
}

function ok(value, label) {
  if (!value) fail(label);
}

function unit(id, side, kind, x, y, extra = {}) {
  const max = combatRules().maxStrength;
  return {
    id, side, domain: "land", kind, x, y, path: [], pace: 1, facing: null,
    fighting: null, shots: 0, strength: max, maxStrength: max, ...extra,
  };
}

function opening(era = "1986") {
  const match = warMatch(era, matchSites(era));
  seedOwners(match);
  match.pieces = [];
  match.round = 10;
  return match;
}

function redCapital(match) {
  const cap = match.sites.find((site) => site && site.kind === "capital" && site.owner === "red");
  if (!cap) fail("(p911-capital-airloss) the 1986 board must open with a red capital of kind capital");
  return cap;
}

export async function run() {
  // Precondition: the graded kind is in the set the removal loop reads. Without it arm (a) is
  // vacuous - a capital outside AIRSTRIP_KINDS cannot red M-1.
  ok(AIRSTRIP_KINDS.has("capital"),
    "(p911-capital-airloss) precondition: capital is one of the air strip kinds");

  // ---- (a) Manual p.10 via AIRSTRIP_KINDS: a capital's captured air strip kills its garrison air ----
  {
    const match = opening();
    const cap = redCapital(match);
    match.pieces = [
      unit("blue:inf:911", "blue", "infantry", cap.x, cap.y),
      unit("red:plane:911", "red", "aircraft", cap.x, cap.y, { domain: "air" }),
    ];
    const events = occupy(match);
    const took = events.find((e) => e.type === "capture" && e.site === cap.id);
    if (!took) {
      fail("(p911-capital-airloss) a blue infantry ON red capital " + cap.id + " did not take it (events "
        + JSON.stringify(events.map((e) => e.type + ":" + (e.pieceId || e.site))) + ")");
    }
    if (took.side !== "blue" || took.from !== "red" || took.kind !== "capital") {
      fail("(p911-capital-airloss) the capital's capture event reads "
        + JSON.stringify({ side: took.side, from: took.from, kind: took.kind })
        + ", expected blue from red, kind capital");
    }
    if (cap.owner !== "blue") {
      fail("(p911-capital-airloss) capital " + cap.id + " is still " + cap.owner + " after the capture");
    }
    const dead = events.filter((e) => e.type === "destroyed" && e.pieceId === "red:plane:911");
    if (dead.length !== 1) {
      fail("(p911-capital-airloss) capturing capital " + cap.id
        + " did not destroy the red aircraft based on it (events "
        + JSON.stringify(events.map((e) => e.type + ":" + (e.pieceId || e.site))) + ")");
    }
    if (dead[0].cause !== "capture") {
      fail("(p911-capital-airloss) the destroy event's cause is " + dead[0].cause + ", not capture");
    }
    if (match.pieces.some((piece) => piece.id === "red:plane:911")) {
      fail("(p911-capital-airloss) the destroyed aircraft is still in match.pieces");
    }
    console.log("pb911 arm (a) ok: capturing capital " + cap.id + " destroyed red:plane:911 (Manual p.10 via AIRSTRIP_KINDS)");
  }

  // ---- (b) the side-skip: the capturer's own plane on the captured cell is not the enemy's ----
  {
    const match = opening();
    const cap = redCapital(match);
    match.pieces = [
      unit("blue:inf:911", "blue", "infantry", cap.x, cap.y),
      unit("blue:plane:911", "blue", "aircraft", cap.x, cap.y, { domain: "air" }),
    ];
    const events = occupy(match);
    const took = events.find((e) => e.type === "capture" && e.site === cap.id);
    if (!took) {
      fail("(p911-captor-air-safe) precondition: the capture of capital " + cap.id
        + " must fire for the safety arm to grade (events "
        + JSON.stringify(events.map((e) => e.type + ":" + (e.pieceId || e.site))) + ")");
    }
    const dead = events.filter((e) => e.type === "destroyed");
    if (dead.length !== 0) {
      fail("(p911-captor-air-safe) the capture of capital " + cap.id
        + " destroyed a piece - only the ENEMY's based aircraft dies, the capturer's own survives (destroyed: "
        + JSON.stringify(dead.map((e) => e.pieceId)) + ")");
    }
    if (!match.pieces.some((piece) => piece.id === "blue:plane:911")) {
      fail("(p911-captor-air-safe) the capturer's own aircraft on captured capital " + cap.id
        + " was destroyed - only the enemy's dies");
    }
    console.log("pb911 arm (b) ok: the capturer's own aircraft on captured capital " + cap.id + " survives");
  }
}