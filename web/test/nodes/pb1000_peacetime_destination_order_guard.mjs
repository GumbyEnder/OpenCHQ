// PB-1000: the peacetime STARTING-DESTINATION order door (move.mjs setStartingDestination,
// :780-812; lobby.mjs:2588 is the single call site) answers a player at five rungs that nothing
// at base 25b6e1f9 grades: the walk's own refusals reaching the door verbatim, ownership answered
// before kind, the note the page quotes, the event the door emits, and the rounds the walk quotes.
//
// Manual p.31 (70-page edition, verified against /mnt/nas/host-ops/openchq/manual/chq-manual-layout.txt,
// printed page = form-feed page):
//   "Starting Destinations: A unit can be given a destination to which it will start to move the
//    moment war begins. To give a unit a destination, select it twice, then select its destination.
//    Destinations do not have to be within friendly territory. Air missions cannot be predetermined."
//
// Verify-first census (this card, house rule #19219 item 3). What is ALREADY pinned at or around
// this door - cite, not re-pin:
//   pb245b_coldwar AC4 (:295-344) - the door stores the destination, queues nothing, spends no
//     round, accepts a cell outside friendly territory (:298 grades the STORED value), refuses an
//     aircraft (:311), launches for BOTH seats, consumes to null (:333), refuses at war (:344).
//   pb300_refusal_labels - the "No such piece" echo ladder at the destination door.
//   pb920_move_refusal - planOrder/issueOrder's war-time refusals (the walk's own answers).
//   order_wire:227 - a friend-held cell is refused AT PLAN TIME (PM 6416, planOrder's own gate).
//   pb941_postgame_order_refusal - the door's over-gate (move.mjs:782).
//   pb245_peace:307 - a TRANSFER quotes no rounds (transferPiece, a different door).
// Unmerged siblings (branch @ sha, present on both remotes unless noted):
//   pb956-peacetime-order-gates @ 344e984f6 - the war/transfer GATE ordering; its arms (a)-(e)
//     never read the note, the event shape, the rounds preview, or the preview delegation.
//   pb995-naval-operations-fleet-movement-amphibious-transports-submarine-stealth-and-carrier-
//     air-ops-rules-guard @ 686297b - transferPiece's air-branch sentence; a different door.
//   pb971-transfer-state-clear @ b3a33d9 - transfer state clearing; a different door.
// MEASURED darkness (census over web/test at base 25b6e1f9): "Destination set" -> 0 hits; the
//   destination_set PRODUCER shape -> 0 hits (pb321_delivery:168 / pb321_log_scope:219 hand-build
//   the event as a fixture for the seat-SCOPE rule and never grade the producer); the door's
//   done.rounds -> 0 hits; the door->planOrder delegation -> 0 hits (planOrder itself is pinned by
//   move_eta:57 / order_wire / pb920, but never THROUGH this door); this door's ownership refusal
//   -> 0 hits (late_ops:106 grades entrench's "belongs to", not the destination door).
//
// The header carries no ledger mark: every rung below is port copy grounded in the manual's p.31
// sentence or in the door's own wire contract, and the door's code follows them.
//
// PB-1006 hardening (frodo's nits a/b on the PB-1000 re-gate #19693; card PB-1006, cut on this
// card's base 81a0e775 because the guard is edited in place): arm A keeps the delegation equality
// (M-1's seam) AND adds the door's own refusal wording as frozen literals - the equality moves with
// the product, the literals are the independent oracle; arm B's foreign aircraft is READ OFF THE
// SEEDED BOARD (a real red piece the era deals), never a hand-built fixture, and the board read is
// printed. Battery adds M-6-wording-changed -> {A}; M-5-side-gate-gone -> {B} re-runs against the
// board-derived arm.
//
// Arms:
//   (pb1000-preview-refusal)
//       A. the walk's own refusals reach the door verbatim - an own cell, an off-map cell and an
//          over-march cell are each refused with planOrder's own answer, and nothing is stored.
//          PB-1006: each refusal is additionally graded against the product's exact sentence,
//          frozen verbatim (the equality alone grades the seam, not the wording).
//          p.31's "Destinations do not have to be within friendly territory" is a boundary, not an
//          "any cell": pb245b grades the hostile-acceptance half, this grades the rest.
//   (pb1000-foreign-piece-first)
//       B. ownership is answered before kind - a FOREIGN AIRCRAFT gets "That piece belongs to
//          red.", not "Air missions cannot be predetermined." (the more informative refusal wins).
//          PB-1006: the aircraft is the first red one the seeded 1986 board deals (board read
//          printed), not a fixture piece pushed onto match.pieces.
//   (pb1000-note)
//       C. the accepted order carries the page's sentence: "Destination set. The unit starts to
//          move the moment war begins." (p.31: "will start to move the moment war begins").
//   (pb1000-event)
//       D. the door emits ONE destination_set event naming side, pieceId, kind, the stored cell
//          and the round - the producer shape pb321's scope fixtures hand-build but never grade.
//   (pb1000-rounds)
//       E. the accepted order quotes the walk's OWN rounds (a number > 0), not a second rule
//          (pb245_peace:307 grades the transfer door's zero; this grades this door's quote).
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { peaceActive } from "../../server/peace.mjs";
import { setStartingDestination, planOrder, wrapX } from "../../server/move.mjs";

export const name = "pb1000_peacetime_destination_order_guard";

// Hardcoded on purpose: a pin that reads the constant the code reads stays green with the branch
// deleted (t016's lesson). The literal is the manual's p.31 sentence as the port renders it.
const NOTE = "Destination set. The unit starts to move the moment war begins.";
const BELONGS_TO_RED = "That piece belongs to red.";

// PB-1006 (nit b): the door's own refusal wording for arm A's three candidates, frozen verbatim
// from the product at cut time (same t016 house shape as NOTE: a pin that reads the code's own
// strings stays green when the wording changes; these are the literals the product prints).
// Line cites at base 81a0e775 (move.mjs is untouched by either PB-1000 or PB-1006):
//   own cell   move.mjs:477 - planOrder's PB-191 rung
//   off map    move.mjs:467 - planOrder's map bounds
//   over march move.mjs:297 - planLandPath's path-cost rung. The cost sentence is the UNIQUE
//   occurrence in move.mjs (the own-cell and off-map sentences each occur twice, :477/:677 and
//   :467/:674), which is why battery M-6 anchors on it.
const OWN_CELL_WORDING = "That piece is already on that cell.";
const OFF_MAP_WORDING = "The destination is off the map.";
const OVER_MARCH_WORDING = "No route: the ground on that line costs more than a march (Manual p.21, path cost 100).";

// The pb245b peacetime fixture, replicated: the 1986 board DEALS at peace (p.31: "At the start of
// the 1986 and 2023 scenarios ... peacetime conditions prevail"), so openMatch needs no truce.
function fresh(era = "1986", round = 3) {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  match.round = round;
  return match;
}

function soldierOf(match) {
  return (match.pieces || []).find((p) => p && p.side === "blue" && p.kind !== "aircraft"
    && (p.domain || "") !== "sea" && (p.domain || "") !== "air");
}

// The red city-ish site whose walk quotes the MOST rounds (deterministic search off the shipped
// board, never a frozen coordinate - pb993's runtime-search shape).
function bestReachableRedCity(match, soldier) {
  let best = null;
  for (const site of match.sites || []) {
    if (!site || site.owner !== "red") continue;
    if (!["city", "capital", "base"].includes(String(site.kind))) continue;
    const plan = planOrder(match, "blue", soldier.id, Number(site.x), Number(site.y));
    if (plan && !plan.error && Number(plan.rounds) > 0
        && (!best || plan.rounds > best.rounds)) {
      best = { site, plan, rounds: plan.rounds };
    }
  }
  return best;
}

// The first red city-ish site the walk refuses as over-march (p.21's path-cost ceiling).
function overMarchRedCity(match, soldier) {
  for (const site of match.sites || []) {
    if (!site || site.owner !== "red") continue;
    if (!["city", "capital", "base"].includes(String(site.kind))) continue;
    const plan = planOrder(match, "blue", soldier.id, Number(site.x), Number(site.y));
    if (plan && plan.error && /No route/.test(String(plan.error))) return { site, plan };
  }
  return null;
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. the walk's own refusals reach the door verbatim, and a refusal stores nothing --------
  {
    const arm = "pb1000-preview-refusal";
    const match = fresh();
    want(peaceActive(match), arm,
      "the 1986 board must open at peace for a starting destination to be a peacetime order");
    const soldier = soldierOf(match);
    want(Boolean(soldier), arm, "the fixture has a blue ground piece to order");
    if (soldier) {
      const over = overMarchRedCity(match, soldier);
      want(Boolean(over), arm,
        "the fixture has an over-march red city (the walk's path-cost ceiling)");
      const candidates = [
        ["own cell", Number(soldier.x), Number(soldier.y), OWN_CELL_WORDING],
        ["off map", Number(soldier.x), 200, OFF_MAP_WORDING],
      ];
      if (over) candidates.push(["over march", Number(over.site.x), Number(over.site.y), OVER_MARCH_WORDING]);
      for (const [label, cx, cy, wording] of candidates) {
        const plan = planOrder(match, "blue", soldier.id, cx, cy);
        want(Boolean(plan && plan.error), arm,
          label + ": the walk itself must refuse this cell, got: "
          + JSON.stringify(plan && plan.error));
        const done = setStartingDestination(match, "blue", soldier.id, cx, cy);
        want(Boolean(done && done.error === (plan && plan.error)), arm,
          label + ": the door must return the walk's own refusal verbatim, got: "
          + JSON.stringify(done && done.error));
        // PB-1006 nit b: the equality above grades the SEAM and moves with the product - a wording
        // change on both sides at once leaves it green. The frozen literal is the independent
        // oracle: the door's own refusal wording, exact match (M-6 reds exactly this).
        want(Boolean(done && done.error === wording), arm,
          label + ": the door's own refusal wording must be the product's exact sentence, got: "
          + JSON.stringify(done && done.error));
        want(!soldier.startingDestination, arm,
          label + ": a refused destination must store nothing, got: "
          + JSON.stringify(soldier.startingDestination));
      }
    }
  }

  // ---- B. ownership before kind: a foreign aircraft is answered "belongs to", not "air missions" --
  {
    const arm = "pb1000-foreign-piece-first";
    const match = fresh();
    want(peaceActive(match), arm, "the 1986 board must open at peace");
    // PB-1006 nit a: the foreign aircraft is READ OFF THE SEEDED BOARD - the first red aircraft the
    // era deals, deterministic in match.pieces order - never a hand-built fixture pushed onto
    // match.pieces. The board read is printed so the gate log shows which real piece graded the
    // rung. Measured at cut time: the seeded 1986 board deals 6 red aircraft, the first being
    // red:open:aircraft:35 @ (76,60); the comment records the measurement, the arm reads the board.
    // layerOf (placement.mjs) answers "air" on kind === "aircraft" ALONE, so these dealt
    // domain-land airframes still reach the door's air gate under M-5.
    const plane = (match.pieces || []).find((p) => p && p.side === "red" && p.kind === "aircraft");
    want(Boolean(plane), arm, "the seeded 1986 board must deal a red aircraft to order");
    if (plane) {
      console.log("pb1000 arm B board read: " + JSON.stringify({
        id: plane.id, side: plane.side, kind: plane.kind, domain: plane.domain,
        x: plane.x, y: plane.y,
      }));
      const done = setStartingDestination(match, "blue", plane.id, 268, 30);
      want(Boolean(done && done.error === BELONGS_TO_RED), arm,
        "the door must answer ownership before kind - a board-dealt foreign aircraft gets the "
        + "belongs-to line, not the air-missions line, got: " + JSON.stringify(done && done.error));
      want(!plane.startingDestination, arm,
        "a refused order must store nothing, got: " + JSON.stringify(plane.startingDestination));
    }
  }

  // ---- C/D/E. one accepted order, three facts about its answer ----------------------------------
  // The fixture is deterministic off the shipped board and no mutant below touches planOrder or
  // the board, so `best` is stable across the battery; a missing fixture reds the clean tree and
  // the battery's clean-first check refuses to grade mutants against it.
  {
    const match = fresh();
    const soldier = soldierOf(match);
    const best = soldier ? bestReachableRedCity(match, soldier) : null;
    want(Boolean(soldier), "pb1000-note", "the fixture has a blue ground piece to order");
    want(Boolean(best), "pb1000-note", "the fixture has a red city the walk can reach");
    if (soldier && best) {
      const done = setStartingDestination(match, "blue", soldier.id,
        Number(best.site.x), Number(best.site.y));
      want(Boolean(done && done.ok === true && !done.error), "pb1000-note",
        "the order must be accepted, got: " + JSON.stringify(done && done.error));

      // C. the note the page quotes
      const ev = done && Array.isArray(done.events) ? done.events[0] : null;
      want(Boolean(ev && ev.note === NOTE), "pb1000-note",
        "the accepted order must carry p.31's sentence verbatim, got: "
        + JSON.stringify(ev && ev.note));

      // D. the event's producer shape (NOT the note - M-2 edits the note, this arm must stay green)
      want(Boolean(ev), "pb1000-event", "the door must emit one event");
      if (ev) {
        want(ev.type === "destination_set", "pb1000-event",
          "the event must be a destination_set, got: " + JSON.stringify(ev.type));
        want(ev.side === "blue", "pb1000-event", "the event must name the ordering seat");
        want(ev.pieceId === soldier.id, "pb1000-event", "the event must name the ordered piece");
        want(ev.kind === soldier.kind, "pb1000-event",
          "the event must name the piece's kind, got: " + JSON.stringify(ev.kind));
        want(ev.x === wrapX(Number(best.site.x)) && ev.y === Number(best.site.y), "pb1000-event",
          "the event must name the stored cell, got: [" + ev.x + "," + ev.y + "]");
        want(ev.round === match.round, "pb1000-event",
          "the event must name the round, got: " + JSON.stringify(ev.round));
      }

      // E. the rounds the walk quotes (NOT the event - M-3 edits the event, this arm must stay green)
      want(Boolean(done && done.rounds === best.rounds && best.rounds > 0), "pb1000-rounds",
        "the accepted order must quote the walk's own rounds (> 0), got: "
        + JSON.stringify(done && done.rounds) + " (the walk quotes " + best.rounds + ")");
    }
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb1000 ok: the peacetime starting-destination door (manual p.31) refuses an own-cell, "
    + "off-map and over-march cell with the walk's own answers AND the product's exact sentences "
    + "(PB-1006), stores nothing, answers ownership before kind for a red aircraft read off the "
    + "seeded board (PB-1006), and on acceptance carries p.31's sentence, emits one "
    + "destination_set event naming side/piece/kind/cell/round, and quotes the walk's own rounds");
}