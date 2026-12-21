// Node pb882_show_air_power_view: the Show Air Power view guard (PB-882).
//
// The manual, printed p.24: "Show Air Power: Displays all active and inactive aircraft on a world
// map. ... color coded for active or inactive, as well as your own aircraft and enemy aircraft."
// The original's command was a MAP BACKGROUND (manual p.33, quoted by the PM at 17993 and pinned
// by PB-881's A2: "set up the background the way you wish (such as Show Air Units or Show
// Ownership)"). The port has no air background: VIEW_MODES is the terrain/political/satellites
// triad (app.js:881) and the macros carry that mode, never an air one. The product's own comment
// on the Air painter records the reconstruction (app.js:3800-3802): "Without this an aircraft is
// only findable by clicking a marker on a world map, which is exactly what the original's 'Show
// Air Power' command existed to prevent." The panel IS the port's Show Air Power.
//
// GROUND THIS NODE GRADES - the view/panel layer only. Everything below is already pinned and is
// cited, not re-pinned:
//   * pb293_air_inactivity - the readiness RULES: a mission leaves the plane inactive for its cost
//     (config's 8/4), an inactive plane may fly CAP and the transfer only, and the briefing offers
//     exactly what the server accepts (arm (e)).
//   * pb295_air_recon - the fog REVEAL: an active plane reveals enemies within config's
//     sightCells, an inactive one reveals nothing, submarines are never revealed, and a piece the
//     seat may not see is ABSENT from the payload (view.mjs's subtractive filter).
//   * pb325_air_base - the base is a rule: the airstrip on the plane's own cell, else the nearest
//     friendly strip by Chebyshev distance with x-wrap, ties to the lower site id.
//   * pb338_mission_rounds_label - the mission button's visible label carries missions[].rounds.
//   * pb723_parked_aircraft - the parked-aircraft attrition exemption (record split).
//   * pb792_starting_air - each era opens with the original's own starting aircraft (counts, shape,
//     spawn); 1986 opens 6/6.
//   * pb866_air_missions_guard - the transfer's carrier berth and side rules, the bomb's
//     stack-and-field timer split. Missions are cited, never re-pinned here.
//   * air.mjs (order 275) and air_missions.mjs - the mission costs and the briefing's priced
//     choices, including roundsLeft/ready after a scramble and the base clauses.
//   * dialog_persistence - the dialog lifecycle in general: a refresh may redraw the panel but
//     only the player's own actions close it, and the redraw keeps scroll and focus.
//   * render.mjs node - the selection line's airNote ("Away on a mission: N rounds until it can
//     fly again" / "Ready to fly") and the ring/square shapes.
//   * PB-734 (view.mjs:664-675, the product's own comment) - a REMEMBERED enemy piece is painted
//     from its snapshot with every live field dropped, "aircraft cooldown" named explicitly.
//
// What is new here - the view layer between the panel and the wire, which no leg pins:
//   A1 p882-air-door          the Air door is registered (dialogs.mjs) and titled "Air power":
//                             the port's Show Air Power is a door on the nav, not a map mode.
//   A2 p882-panel-rows        the panel's rows read the briefing: the base cell, the Away cell
//                             (ready as a word, away as the briefing's number - never an
//                             unexplained absence, view.mjs:439-441), the PB-299 plane cell, the
//                             PB-338 mission labels, the empty state and the footer; and the seat
//                             payload's air field IS airBriefing (view.mjs:551), so the panel
//                             cannot print a readiness the server did not send.
//   A3 p882-triangle-side     the map draws an aircraft a triangle in its SIDE's colour, and the
//                             colour does not depend on readiness. The divergence record: the
//                             manual's "color coded for active or inactive" (p.24) is carried by
//                             the panel's Away column and the selection line's airNote, not by the
//                             map's palette - the map distinguishes shape and side only.
//   A4 p882-enemy-plane-fog   an enemy aircraft the seat may see is present in the payload and
//                             carries its readiness on the wire (state "inactive" + the rounds
//                             left); one it may not see is absent (pb295's rule, cited). The
//                             faithfulness of sending an enemy's readiness is UNVERIFIED: the
//                             original's display of ENEMY readiness was never recovered, and the
//                             manual's p.24 colour sentence describes Show Air Power's own view.
//   A5 p882-air-dialog-close  the Air panel's lifecycle on its own id: a refresh keeps it open,
//                             the panel's own key and Escape close it, a different door replaces
//                             it, and the redraw keeps the player's place. The port-decision
//                             record: there is no view stack to return through - dialogstate.mjs
//                             replaces rather than stacks, and the map and the selection are
//                             always underneath the overlay, so "leave the air view" is the map
//                             that was never left.
//
// The structural page pins read the files the server serves from (web/public/*.js on disk), in
// the in_match_controls convention PB-881 established; the behavioural arms import the product
// modules. The browser leg (a real click on the Air door) is out of scope for this card, as in
// PB-881.
import { readFileSync } from "node:fs";
import { warMatch } from "../wartime.mjs";
import { forSeat } from "../../server/view.mjs";
import { airBriefing, inactiveRounds } from "../../server/air.mjs";
import { pieceShape, pieceColor } from "../../public/render.mjs";
import { dialogAfter, keepView } from "../../public/dialogstate.mjs";

function fail(message) {
  throw new Error(message);
}

export const name = "pb882_show_air_power_view";

const APP = new URL("../../public/app.js", import.meta.url);
const DIALOGS = new URL("../../public/dialogs.mjs", import.meta.url);

// A board with ONE active blue aircraft at New York and whatever the arm puts in front of it -
// the pb295 board shape, so the sight witness is the plane itself.
const ROUND = 10;
function board() {
  const match = warMatch("1986", []);
  match.round = ROUND;
  match.clock = "running";
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 12, name: "Kiev", x: 40, y: 120, kind: "city", type: 4, owner: "red" },
  ];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 40, y: 120 } };
  match.pieces = [{
    id: "blue:air:882", side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
  }];
  return match;
}

function plane(id, side, x, y, extra = {}) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100,
    ...extra,
  };
}

export async function run(ctx) {
  const app = readFileSync(APP, "utf8");
  const dialogs = readFileSync(DIALOGS, "utf8");

  // ---- A1 - the door ---------------------------------------------------------------
  if (!dialogs.includes('{ id: "air", label: "Air", title: "Air power", hint: "Your aircraft, where each one is based, and how many rounds it is away." },')) {
    fail("(p882-air-door) the Air door is registered in the nav with the title \"Air power\" - the port's Show Air Power is a door, not a map mode");
  }

  // ---- A2 - the panel's rows read the briefing --------------------------------------
  const ROW_STRINGS = [
    'head.append(cell("Plane"), cell("Base"), cell("Away"), cell("Missions"));',
    'const planeName = cell(pieceLabel(plane.id));',
    "planeName.dataset.piece = String(plane.id);",
    'cell(plane.base || "\u2014")',
    'cell(plane.ready ? "ready" : String(plane.roundsLeft) + " rounds")',
    "button.textContent = missionButtonLabel(mission);",
    'body.append(note("No aircraft. Buy one in Buy; it appears here once you hold it."));',
    'body.append(table, note("A mission takes the aircraft out of action for the rounds shown."));',
  ];
  for (const needle of ROW_STRINGS) {
    if (!app.includes(needle)) {
      fail("(p882-panel-rows) the Air door prints each plane's base and its rounds - ready as a word, away as the briefing's number, never an unexplained absence; missing: " + needle);
    }
  }
  // The wiring: the seat's air field IS the briefing, so the panel cannot print a readiness the
  // server did not send (view.mjs:549-551's own claim; the field rides under seat, like cash and
  // the kit).
  const wired = board();
  wired.pieces.push(plane("blue:air:882b", "blue", 80, 44, { inactiveUntil: ROUND + 5 }));
  const payload = forSeat(wired, "blue", Date.now());
  const briefing = airBriefing(wired, "blue");
  if (!payload || !payload.seat || !Array.isArray(payload.seat.air) || payload.seat.air.length < 1) {
    fail("(p882-panel-rows) the seat payload carries no air briefing at all: the panel would have nothing to print");
  }
  if (JSON.stringify(payload.seat.air) !== JSON.stringify(briefing)) {
    fail("(p882-panel-rows) the seat's air field is the briefing itself, so the panel cannot print a readiness the server did not send");
  }
  const away = payload.seat.air.find((row) => row.roundsLeft > 0);
  if (!away || away.ready !== false || away.roundsLeft !== 5) {
    fail("(p882-panel-rows) the briefing's away row carries ready=false and the rounds left - the number the Away cell prints");
  }
  if (inactiveRounds({ inactiveUntil: ROUND + 5 }, ROUND) !== 5) {
    fail("(p882-panel-rows) the rounds left are the briefing's own arithmetic, not a second copy");
  }

  // ---- A3 - the map's shape and side colour, and the divergence record ---------------
  const active = { side: "blue", kind: "aircraft", domain: "air" };
  const awayPiece = { side: "blue", kind: "aircraft", domain: "air", inactiveUntil: ROUND + 5 };
  if (pieceShape(active) !== "triangle" || pieceShape(awayPiece) !== "triangle") {
    fail("(p882-triangle-side) the map draws an aircraft a triangle - shape says aircraft, and readiness changes no shape");
  }
  if (pieceColor(active) !== pieceColor(awayPiece)) {
    fail("(p882-triangle-side) the map colours an aircraft by its side only: the divergence record - the manual's \"color coded for active or inactive\" (p.24) is carried by the panel's Away column and the selection line's airNote, not by the map's palette");
  }
  if (pieceColor(active) === pieceColor({ side: "red", kind: "aircraft", domain: "air" })) {
    fail("(p882-triangle-side) the two sides draw in different colours - the map's only aircraft distinction besides shape");
  }

  // ---- A4 - enemy aircraft under fog -------------------------------------------------
  // Present-and-carrying-readiness: a red plane the blue aircraft can see, away on a mission.
  const fog = board();
  fog.pieces.push(plane("red:air:seen", "red", 85, 40, { inactiveUntil: ROUND + 5 }));
  const seenPayload = forSeat(fog, "blue", Date.now());
  const seenRow = (seenPayload.pieces || []).find((unit) => unit.id === "red:air:seen");
  if (!seenRow) {
    fail("(p882-enemy-plane-fog) an enemy aircraft within the blue plane's sight is absent from the payload - pb295's reveal rule has stopped reaching aircraft targets");
  }
  if (seenRow.state !== "inactive" || seenRow.inactive !== 5) {
    fail("(p882-enemy-plane-fog) a visible enemy aircraft carries its readiness on the wire: state \"inactive\" and the rounds left (5), marked UNVERIFIED against the original - the port's own behaviour, view.mjs viewPiece state+inactive for every piece that crosses");
  }
  // A ready enemy plane crosses without a cooldown claim.
  fog.pieces.push(plane("red:air:ready", "red", 75, 45));
  const readyPayload = forSeat(fog, "blue", Date.now());
  const readyRow = (readyPayload.pieces || []).find((unit) => unit.id === "red:air:ready");
  if (!readyRow) {
    fail("(p882-enemy-plane-fog) a ready enemy aircraft within sight is absent from the payload");
  }
  if (readyRow.state === "inactive" || readyRow.inactive !== 0) {
    fail("(p882-enemy-plane-fog) a ready enemy aircraft crosses with no cooldown: state is not \"inactive\" and the rounds left are 0");
  }
  // Absent: a red plane no blue witness can see.
  fog.pieces.push(plane("red:air:far", "red", 100, 40));
  const farPayload = forSeat(fog, "blue", Date.now());
  if ((farPayload.pieces || []).some((unit) => unit.id === "red:air:far")) {
    fail("(p882-enemy-plane-fog) an enemy aircraft 20 cells from the only blue witness is on the wire - the subtractive filter (pb295, cited) has stopped holding for aircraft");
  }

  // ---- A5 - the panel's lifecycle on its own id --------------------------------------
  let open = dialogAfter(null, { type: "open", id: "air" });
  if (open !== "air") fail("(p882-air-dialog-close) the Air door does not open its panel");
  for (let i = 0; i < 30; i++) {
    open = dialogAfter(open, { type: "refresh", room: true });
    if (open !== "air") fail("(p882-air-dialog-close) a state refresh closed the Air panel at update " + (i + 1));
  }
  if (dialogAfter("air", { type: "open", id: "air" }) !== null) {
    fail("(p882-air-dialog-close) the Air door's own toggle did not close the panel");
  }
  if (dialogAfter("air", { type: "open", id: "buy" }) !== "buy") {
    fail("(p882-air-dialog-close) a different door did not replace the Air panel - the port has no view stack to return through, the replacement IS the record");
  }
  for (const type of ["close", "escape"]) {
    if (dialogAfter("air", { type }) !== null) fail("(p882-air-dialog-close) " + type + " did not close the Air panel back to the map");
  }
  const view = keepView(137, "button:air-strike");
  if (view.scrollTop !== 137 || view.focusKey !== "button:air-strike") {
    fail("(p882-air-dialog-close) the redraw keeps the player's place: scroll and focus survive the reopen");
  }
  if (!app.includes('  if (event.key === "Escape" && openDialogId) {\n    closeDialog();\n    return;\n  }')) {
    fail("(p882-air-dialog-close) the page's Escape closes whatever panel is open - the Air panel included - and writes no state on the way out");
  }

  console.log("pb882 show-air-power view: the door, the rows read the briefing, triangle+side colour, enemy readiness under fog, the close lifecycle");
}