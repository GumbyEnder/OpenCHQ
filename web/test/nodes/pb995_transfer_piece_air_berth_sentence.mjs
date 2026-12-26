// PB-995: the peacetime order-transfer door names all three of the manual's berths when it
// refuses an aircraft. transferPiece (move.mjs:663) is the live implementation of a transfer
// order (lobby.mjs:2544: "move.transferPiece is the only implementation"). Its air branch
// (:683-695) settles an aircraft's destination by its berth: a friendly strip or a friendly
// carrier on the destination cell is accepted; an enemy/neutral site gets TRANSFER_NEUTRAL (the
// p.31 rule); ANY other friendly-or-open cell gets the sentence this pin grades:
//
//     "Air units transfer only to a friendly city, base or carrier."          (move.mjs:694)
//
// Manual p.22 (70-page edition, verified with pdftotext; page = form-feed split, 21 feeds before
// the line): "Air units may only be transferred to cities, bases, and aircraft carriers." The
// sentence names exactly that triple. It is the only place a player at the ORDER-transfer door
// learns that a CARRIER is a legal berth - the mission door's twin sentence ("No friendly city,
// base or carrier within reach.", air.mjs:910) is pb975-air-berth-doors @ 879c226f's, and the
// mission-transfer door's ("Can't transfer there: air units go only to a friendly city, base or
// carrier.", air.mjs:466) is pb296a's and pb990(d)'s. This door's sentence is pinned by nothing.
//
// Verify-first census (this card, house rule #19219 item 3; full notes in
// /mnt/nas/host-ops/openchq/pb995/census-notes.md): the naval + carrier-air domain is saturated
// at base and across ten unmerged siblings. What is already pinned at THIS door (cite, not
// re-pin): pb245_peace.mjs:364 - an aircraft transfers ONTO a friendly strip (done.ok, the plane
// is based on the strip, inactiveRounds === 0, ready === true); pb245:382-384 - an aircraft onto
// open friendly ground is refused, but ONLY `ok(refused.error)` (truthiness) + "the refused air
// transfer moved nothing" - pb245's own comment (:371) says "p.22 still holds at peace" yet it
// never reads the sentence; pb245:313/323 - TRANSFER_NEUTRAL for LAND pieces. The sentence
// CONTENT is dark on both remotes: a census over web/test at base 25b6e1f9 returns 0 hits for
// "No friendly city", "friendly city, base or carrier", "base or carrier", "No friendly",
// "Air units transfer only" and "transfer only to a friendly". The two "within reach" hits
// (air.mjs:91, t021:310) are substring checks on the sendMission door pb975bd now pins in full.
// A sentence that said "No." would pass pb245:382. The sibling pb975-air-berth-doors runs its
// transfer arms through transferPlane (air.mjs:466), NOT transferPiece (move.mjs:694), so it does
// not touch this sentence either. MEASURED (corroboration probe): the three base pins that call
// transferPiece - pb245_peace, pb941_postgame_order_refusal, pb300_refusal_labels - are green on
// the clean tree and stay GREEN under all five battery mutants, so neither the sentence nor the
// carrier berth is graded anywhere else; the darkness is measured, not assumed.
//
// Why the sentence is a rule and not trivia: drop "or carrier" and the player is told two of the
// three legal berths; change "carrier" to "ship" and the door teaches a rule it does not run (a
// cruiser is a ship but is NOT a berth - t021:315 refuses a mission from a cruiser). The door is
// live (lobby.mjs:2544) and reachable (pb245:382 drives it). The header carries no ledger mark:
// the sentence is port copy grounded in the manual's p.22 list, which the door's code follows.
//
// Arms (the pb245 fixture - a 1986 board, round 3, a ceasefire dealt so peaceActive holds, and a
// blue aircraft pushed onto the pieces; each arm builds its own match so the doors are independent):
//   (pb995-air-transfer-open-ground-sentence)
//       A. an aircraft onto open ground (no site, no carrier) is refused with the EXACT p.22
//          three-berth sentence, and the refused transfer moves nothing
//   (pb995-air-transfer-dock-sentence)
//       B. an aircraft onto a friendly DOCK cell (a non-strip kind) is refused with the same
//          sentence - the door does not special-case the site kind
//   (pb995-air-transfer-oilfield-sentence)
//       C. an aircraft onto a friendly oil-field SKETCH cell (kind "oilfield", not in
//          AIRSTRIP_KINDS per pb990) is refused with the same sentence
//   (pb995-air-transfer-carrier-berth)
//       D. contrast: an aircraft onto a friendly CARRIER's cell (on water) is ACCEPTED - the
//          sentence's "or carrier" is true; a carrier is a berth at this door (pb245 grades the
//          strip positive, pb975bd grades the carrier positive at transferPlane; this grades the
//          carrier positive at transferPiece, which nothing else does)
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { useTool, answerCeasefire } from "../../server/late.mjs";
import { atWar } from "../wartime.mjs";
import { transferPiece, wrapX } from "../../server/move.mjs";
import { ownersFor, regionLabel } from "../../server/territory.mjs";

export const name = "pb995_transfer_piece_air_berth_sentence";

const SENTENCE = "Air units transfer only to a friendly city, base or carrier.";

// The pb245 peacetime fixture, replicated: a 1986 board at round 3 in the war state, then a
// ceasefire dealt and accepted so peaceActive(match) holds and transferPiece's war gate passes.
function fresh(era = "1986", round = 3) {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  match.round = round;
  return atWar(match);
}

function truceAccepted(match, fails) {
  const offer = useTool(match, "blue", "ceasefire");
  if (offer.error) fails.push("the ceasefire proposal was refused: " + offer.error);
  const answer = answerCeasefire(match, "red", true);
  if (answer.error) fails.push("the ceasefire acceptance was refused: " + answer.error);
  return answer;
}

// A blue aircraft on a friendly city cell (a site cell, so the open-cell searches below never
// hand back the plane's own cell and the "already on that cell" gate stays out of the arms).
function addPlane(match) {
  const home = (match.sites || []).find((site) => site && site.owner === "blue"
    && ["city", "capital", "base"].includes(String(site.kind)));
  const plane = {
    id: "blue:air:995", side: "blue", kind: "aircraft", domain: "air",
    x: Number(home.x), y: Number(home.y), path: [], pace: 1,
    strength: 100, maxStrength: 100,
  };
  match.pieces.push(plane);
  return { plane, home };
}

// A cell of a BLUE region that carries no site - open friendly ground. The same scan pb245:373-381
// uses; the air branch does not require the cell to be friendly (a site-less cell falls through to
// the sentence), but a friendly one keeps the arm honest about what p.22 refuses.
function openFriendlyCell(match) {
  const owners = ownersFor(match);
  for (let rid = 0; rid < (owners ? owners.length : 0); rid += 1) {
    if (owners[rid] !== "blue") continue;
    const label = regionLabel(rid);
    if (!label) continue;
    const site = (match.sites || []).find((entry) => entry
      && Number(entry.x) === Number(label.x) && Number(entry.y) === Number(label.y));
    if (!site) return label;
  }
  return null;
}

export async function run() {
  const fails = [];
  const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };

  // ---- A. open friendly ground -> the exact three-berth sentence --------------------------------
  {
    const arm = "pb995-air-transfer-open-ground-sentence";
    const match = fresh("1986", 3);
    truceAccepted(match, fails);
    const { plane, home } = addPlane(match);
    const open = openFriendlyCell(match);
    want(Boolean(open), arm, "the fixture has open friendly ground with no air strip on it");
    if (open) {
      const res = transferPiece(match, "blue", plane.id, open.x, open.y);
      want(res && res.error === SENTENCE, arm,
        "open friendly ground must be refused with the p.22 three-berth sentence, got: "
        + JSON.stringify(res && res.error));
      want(Number(plane.x) === Number(home.x) && Number(plane.y) === Number(home.y), arm,
        "the refused air transfer moved the plane off its cell");
    }
  }

  // ---- B. a friendly DOCK cell -> the same sentence (the door does not special-case the kind) ----
  {
    const arm = "pb995-air-transfer-dock-sentence";
    const match = fresh("1986", 3);
    truceAccepted(match, fails);
    const { plane, home } = addPlane(match);
    const open = openFriendlyCell(match);
    want(Boolean(open), arm, "the fixture has open friendly ground for the dock");
    if (open) {
      match.sites.push({ id: 9901, name: "PB995 Test Dock", kind: "dock", owner: "blue",
        x: Number(open.x), y: Number(open.y) });
      const res = transferPiece(match, "blue", plane.id, open.x, open.y);
      want(res && res.error === SENTENCE, arm,
        "a friendly dock is not an air strip, so the door must name the three berths, got: "
        + JSON.stringify(res && res.error));
      want(Number(plane.x) === Number(home.x) && Number(plane.y) === Number(home.y), arm,
        "the refused dock transfer moved the plane off its cell");
    }
  }

  // ---- C. a friendly oil-field SKETCH cell -> the same sentence (pb990: kind not in the set) -----
  {
    const arm = "pb995-air-transfer-oilfield-sentence";
    const match = fresh("1986", 3);
    truceAccepted(match, fails);
    const { plane, home } = addPlane(match);
    const open = openFriendlyCell(match);
    want(Boolean(open), arm, "the fixture has open friendly ground for the oil-field sketch");
    if (open) {
      match.sites.push({ id: 9902, name: "PB995 Test Well", kind: "oilfield", owner: "blue",
        x: Number(open.x), y: Number(open.y) });
      const res = transferPiece(match, "blue", plane.id, open.x, open.y);
      want(res && res.error === SENTENCE, arm,
        "a type-0 oil-field sketch row is not an air strip, so the door must name the three "
        + "berths, got: " + JSON.stringify(res && res.error));
      want(Number(plane.x) === Number(home.x) && Number(plane.y) === Number(home.y), arm,
        "the refused oil-field transfer moved the plane off its cell");
    }
  }

  // ---- D. contrast: a friendly CARRIER's cell (on water) is ACCEPTED -----------------------------
  {
    const arm = "pb995-air-transfer-carrier-berth";
    const match = fresh("1986", 3);
    truceAccepted(match, fails);
    const { plane, home } = addPlane(match);
    const hull = (match.pieces || []).find((piece) => piece && piece.side === "blue"
      && piece.domain === "sea");
    want(Boolean(hull), arm, "the fixture has a blue hull to float the carrier beside");
    if (hull) {
      const cx = Number(hull.x) + 2;
      const cy = Number(hull.y);
      match.pieces.push({ id: "blue:carrier:995", side: "blue", kind: "carrier",
        x: cx, y: cy, strength: 60, maxStrength: 60 });
      const res = transferPiece(match, "blue", plane.id, cx, cy);
      want(res && res.ok === true && !res.error, arm,
        "a friendly carrier is the manual's third berth, so the transfer must be accepted, got: "
        + JSON.stringify(res && res.error));
      want(res && res.ready === true, arm,
        "p.31: a transfer does not leave the aircraft unready, got ready=" + JSON.stringify(res && res.ready));
      want(Number(plane.x) === wrapX(cx) && Number(plane.y) === cy, arm,
        "the accepted transfer must base the plane on the carrier cell, got ["
        + plane.x + "," + plane.y + "]");
    }
  }

  if (fails.length) throw new Error(fails.join("\n"));
  console.log("pb995 ok: the peacetime order-transfer door refuses an aircraft onto any friendly "
    + "non-berth cell - open ground, a dock, an oil-field sketch - with the exact p.22 sentence "
    + "naming all three legal berths (city, base or carrier), and accepts a friendly carrier's "
    + "cell, so the sentence's third berth is true at the live door");
}