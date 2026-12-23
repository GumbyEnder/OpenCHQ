import {
  capitalMarkers, cellToPixel, centerOn, clampZoom, fitCamera, fitViewport, keepCamera, keepSpanCamera,
  legendEntries,
  MIN_ZOOM, paintMatch,
  panBy, pixelToCell, paintPlacement, rememberSeen, routePolyline, routeSpan, sightTable, statusLine,
  wrapX, zoomAt, zoomStepBy, badgeAt, renderBadgeSprite,
} from "./render.mjs";
import { BADGE_MIN_PX, badgeGroups, badgeHoverText, badgeLegendRows, badgeSvg } from "./badges.mjs";
import { THEMES, DEFAULT_THEME, isThemeId, nextThemeId, resolveTheme, themeById } from "./themes.mjs";
import { createFlashLine } from "./flash.mjs";
// PB-774: the round-end dispatch pick's marker gate (message level and the human's own side).
import { dispatchMarker } from "./dispatch.mjs";
import { toastSeat } from "./anchor.mjs";
import { MACRO_HELP, MACRO_PRESETS, createMacroBook, macroKeyAction } from "./macros.mjs";
import { unitLabel } from "./units.mjs";
// PB-443: the hovered unit's "Moving"/"Unit Path" words and blink phase (pure, so the leg pins them).
import { unitPathStatus } from "./unitpath.mjs";
// PB-326: the Save Game list doubles as the Overwrite picker (manual p.36 l.1143); the sentence and
// the picked name come from this module so the node test grades what the page paints.
import { saveRowPick } from "./saveslots.mjs";
import {
  PICK_HINT,
  ackText,
  airNote,
  alarmText,
  bombArmText,
  buyMessage,
  cargoNote,
  cellAtEvent,
  clickIntent,
  missionMessage,
  orderMessage,
  hoverOfferKey,
  hoverOffersOrder,
  hoverRoute,
  ownPieceAt,
  previewLine,
  oilWarning,
  purseHint,
  purseSummaryParts,
  purseText,
  refreshSelection,
  refusalGround,
  refusalLine,
  restrictedTargetRefusal,
  routeRequest,
  selectionNote,
  selectionToast,
  siteAtCell,
  siteHoverLine,
  siteInspectText,
  siteUnderPiece,
  snapPlacementCell,
  transferMessage,
  destinationMessage,
  destinationText,
  hoverDestination,
} from "./command.mjs";
// PB-330: the act key the server's delivered line carries, so the page's own echo and the
// server's copy of the same act are one row, not two.
import { actKey } from "./acts.mjs";
// PB-338: the one producer for a mission button's visible label, so the Air door and the Kit door
// print the same mission name and the same away-rounds figure.
import { missionButtonLabel } from "./airlabels.mjs";
import { chromeGeometry, roundFraction, timeLeftText } from "./chrome.mjs";
import { drawnEnemyIds, scanAddPieces, scanKeepsItself, scanRoundTrace, scanSpec, scanState } from "./scan.mjs";
import { fitScale, textBitmap, validateAtlas } from "./font.mjs";
// The shell: the strip a match collapses the navigation into, and the box the map may fill.
import { BOARD_H, BOARD_W, debugRows, fitCells, stripInfo, stripInfoParts, STRIP_TIER_MAX } from "./shell.mjs";
// The navigation itself, and the two dialogues this page was missing: buying and the economy.
import { NAV, buyRows, economyModel, foeIncomeValue, foeOilRow, heldRows, navFor, navHint, oilLine, paydayRows, reserveLine, untypedCount, warControls } from "./dialogs.mjs";
// T-031 step 3: the War Films replay. The pure view model lives in film.mjs so the node tests and the
// page toggle the same four shows (Show Red / Blue / Common / Both) with one implementation.
import {
  FILM_SHOWS,
  FILM_SPEED_LABELS,
  FILM_SHOW_LABELS,
  digestCheck,
  digestText,
  emptyFilm,
  filmEnvelope,
  filmEventRows,
  filmFileName,
  filmFromEnvelope,
  filmFrame,
  filmRoomAt,
  frameCount,
  frameDelayMs,
  nextSpeed,
  stepFilm,
  toggleShow,
} from "./film.mjs";
// The Log panel's buffer and scroll policy (PB-135): the panel paints every line the page retains
// and a mid-match resync merges instead of being dropped.
import {
  affordanceText,
  appendLog,
  emptyLog,
  isAtBottom,
  newestCrisis,
  paintedLines,
  pendingAfterPaint,
  scrollAfterPaint,
} from "./logview.mjs";
// PB-263: the message level (Manual p.32, p.19). The filter is one pure rule shared by this page
// and the node test; the tags arrive from the server with each line.
import {
  DEFAULT_MESSAGE_LEVEL,
  MESSAGE_LEVEL_MEANING,
  alarmVisibleAt,
  messageLevelReadout,
  messageLevelTitle,
  nextMessageLevel,
  normalizeMessageLevel,
  showsLineAt,
} from "./messagelevel.mjs";
// PB-458: Previous Message (Manual p.19 l.507). The bar's own 30-message ring is a pure module so the
// node leg can drive the pointer without a browser; the page only decides when a message is kept.
import {
  MESSAGE_BAR_KEEP,
  barCount,
  currentReview,
  emptyBar,
  isLive,
  clearBar,
  pushMessage,
  reviewPosition,
  stepBack,
  stepForward,
} from "./msgbar.mjs";
// The buy table's icon is the board's own badge, drawn by the same badgeSvg as the legend, so a
// player picks a unit by the shape they will see on the map. (T-014 gate, room 4035.)
import { dialogAfter, focusKeyOf, keepView } from "./dialogstate.mjs";
import { armPrompt, formatBillions, formatWholeBillions, nextDoorMode, purchaseText, toolUseText } from "./command.mjs";
import { createLateOrders, createOrderWatch, queuedText } from "./orderwatch.mjs";
// PB-339: the refused-credentials sentence has one producer, shared with the server, so the inline
// line under the password field and the answer body are the same words.
import { CREDENTIALS_REFUSED, CREDENTIALS_REFUSED_CODE } from "./signincopy.mjs";
// How long the page waits to reconnect, and how long one attempt may hang before it is a failure.
// Both numbers are bounded so a 10 s outage cannot cost a minute (PB-025).
import {
  CONNECT_TIMEOUT_MS,
  RECONNECT_TRIES,
  backoffMs,
} from "./reconnect.mjs";

const gate = document.querySelector("#gate");
const play = document.querySelector("#play");
const account = document.querySelector("#account");
// PB-314: the Change-password disclosure follows `me`, the same fact the account line branches on.
// It used to be hidden only by `body.in-match` (app.css), so the signed-out gate painted it.
const passwordBox = document.querySelector("#passwordBox");
const people = document.querySelector("#people");
const invites = document.querySelector("#invites");
const roomBox = document.querySelector("#room");
const flash = document.querySelector("#flash");
// PB-137: the match result has its own line. It is not a flash and never expires under the player,
// so `say()` writes only #flash and `sayResult()` writes only #result.
const resultLine = document.querySelector("#result");
const flashLine = createFlashLine({ element: flash, resultElement: resultLine });
const board = document.querySelector("#board");
const boardNote = document.querySelector("#boardNote");
// PB-378: the status-line half of a crisis message. The manual (L350-354) has the crisis appear at
// the bottom of the screen while Monitor Three shows the area; here the newest crisis keeps its own
// line under the board note, with the one control that looks at it, so a crisis is jumpable without
// opening the Log.
const crisisStrip = document.querySelector("#crisisLine");
const crisisStripText = document.querySelector("#crisisText");
const crisisStripJump = document.querySelector("#crisisJump");
// PB-378 PORT DECISION (the manual fixes neither): a jump CENTRES the board at the zoom the player
// already chose rather than zooming in like the original's Zoom key, and the ring it leaves on the
// cell lasts CRISIS_MARK_MS.
const CRISIS_MARK_MS = 2500;
let crisisMark = null;
let crisisTimer = 0;
// The last jump the player made, for the e2e leg: the cell asked for and the cell the camera landed
// on, from the same call that moved it.
let lastCrisisJump = null;
const alarmStrip = document.querySelector("#alarm");
const legendBox = document.querySelector("#legend");

let socket = null;
// A deploy closes the socket on purpose. The page reconnects on its own rather than leaving the
// player looking at "connection closed" and a paused match.
let reconnectTimer = null;
let reconnectTries = 0;
let wasReconnecting = false;
// The server said it is restarting (op "bye", sent by the drain on SIGTERM). The next close is
// expected and is retried immediately rather than treated as a dead network.
let serverRestarting = false;
// The server's "another tab took this session" close code. This page does not reconnect after
// it: two tabs trading one socket is a toast loop, not a connection.
const TAKEOVER_CODE = 4001;
let replaced = false;
function standDown(reason) {
  if (replaced) return;
  replaced = true;
  socketState = "replaced";
  renderDebug();
  // PB-466: a session notice belongs to the page, not to the war's message line.
  say(reason || "This session was opened in another tab. This tab is no longer connected.", { noRing: true });
}
// An order stays pending until the server answers it, and its id makes a resend safe: the server
// applies one id at most once and answers a second copy with an ack. Before this the page removed an
// order from the queue the moment it was written, so an order written into a socket that was already
// dying was never resent and its confirmation was never seen (PB-025's drop leg: the piece landed and
// the page still said nothing). Each entry remembers the room it belongs to, so a reconnect into a
// new match cannot replay a stale purchase.
let orderSeq = 0;
let orderQueue = [];
// An order that gets no ack is not "sent": after ~2 s the page says so. The order is still
// queued and resent, and the server applies one id at most once.
// PB-169: remember WHICH order went unanswered, so its answer can take the line back down. The
// sentence is a warning about one order; leaving it up after the answer arrives tells the player the
// opposite of what just happened.
const lateOrders = createLateOrders(queuedText);
const orderWatch = createOrderWatch({ onLate: (order) => say(lateOrders.note(order)) });
function sendOrder(payload) {
  const message = { ...payload, id: "o" + Date.now().toString(36) + "-" + (++orderSeq) };
  orderQueue.push({ roomId: room && room.id ? String(room.id) : "", message });
  // Long enough for a person's clicks, short enough that a stuck order cannot grow for ever.
  while (orderQueue.length > 40) orderQueue.shift();
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  } else {
    say("Connection is down. Your order is queued and will be sent when it returns.");
  }
  // Watch every order, connected or not: a socket can be open and still not deliver.
  orderWatch.watch(message);
  return message;
}
// PB-324: the ids of missions this seat's own `missioned` frame has already answered. A mission's
// `ack` carries the round's Log line as an event note ("Air strike."), and flashing it AFTER the
// missioned frame would replace "Selection cleared." on the hint under the map. The note still
// reaches the Log through PB-316's at-the-order delivery, so suppressing the flash loses no audit.
const missionSettled = new Set();
// PB-532: the suppression above is only safe for a note the seat can read somewhere else. This is
// the AUDITED list of mission-ack event types whose note is the ONLY carrier of its sentence - no
// Log line says it, so the bar must. Read it as data, not as a favour to one ticket; the node
// pb532_ack_survivors pins the list against a measured table and each entry has its own mutant.
//   transfer          PB-528. "Rebases to <berth>; unready N more rounds." The Log says only
//                     "a unit transferred"; the berth and the wait exist nowhere else.
//   paradrop          A drop writes NO Log line at all (logLines returns 0 rows for the event), so
//                     "the infantry pays its strength cost" is on the bar or nowhere.
//   cap_while_inactive  A CAP flown while away stacks its rounds. logLines has no case for the
//                     event; the seat reads "an aircraft scrambled", never the stacking.
// Deliberately NOT in the set, with the measured reason:
//   strike / strike_hit  the Log's "an aircraft flew a strike" carries the note's whole sentence;
//                        strike_hit repeats that same note and adds no fact of its own.
//   destroyed            the Log names the loss ("an enemy unit was destroyed ...").
//   bomb / bomb_hit      no note; the Log prints cash/oil and the unready rounds.
//   scramble             a fresh one's note is the standing reach rule (the Air door prints it);
//                        an inactive one's note is the SAME string as cap_while_inactive's in the
//                        same ack, so the sentence still reaches the bar through that row.
const ACK_NOTE_KEEPS = new Set(["transfer", "paradrop", "cap_while_inactive"]);
function settleOrder(id) {
  if (id === undefined || id === null) return;
  orderWatch.settle(id);
  const lateLine = lateOrders.settle(id);
  // Only the line THIS order wrote comes down: a newer, unrelated flash stays, and a line that has
  // already timed out clears nothing.
  if (lateLine && flashLine.text() === lateLine) flashLine.clear();
  orderQueue = orderQueue.filter((entry) => entry.message.id !== id);
}
function flushOrders() {
  if (!orderQueue.length || !socket || socket.readyState !== WebSocket.OPEN) return;
  const current = room && room.id ? String(room.id) : "";
  if (current) orderQueue = orderQueue.filter((entry) => !entry.roomId || entry.roomId === current);
  for (const entry of orderQueue) socket.send(JSON.stringify(entry.message));
}
let me = "";
let users = [];
let pending = [];
let room = null;
// Click-to-command: the selected own piece, and the server's plan for the cell the pointer
// is over. The page never invents a route; `preview` is the reply to `op: "route"`.
let selected = null;
// The selected mark breathes. A still frame always carries the ring (casing + accent), so the mark
// does not depend on where the pulse happens to be when a screenshot is taken (T-030 AC1).
let selectPulse = 0;
let selectPulseTimer = null;
function startSelectionPulse() {
  if (selectPulseTimer) return;
  selectPulseTimer = setInterval(() => {
    if (!selected) {
      clearInterval(selectPulseTimer);
      selectPulseTimer = null;
      selectPulse = 0;
      drawMatch();
      return;
    }
    selectPulse = (selectPulse + 0.16) % 1;
    drawMatch();
  }, 90);
}
let preview = null;
// PB-177: the destination the server (or the page's own circle test) has just refused. A reply that
// was already in flight for that cell, and a fresh hover of it, must not put "Click to send the
// order." back on the board note: a refused target offers no order. Cleared when another cell is
// hovered or the selection changes.
let refusedHover = "";

// PB-177: an answered order is a spent offer, so the note has to re-derive rather than keep reading
// the route that used to be under the pointer. Both the ack path and the two refusal paths call this;
// nothing here writes element text, so the result line (PB-137 AC4) stays out of its reach.
function dropHover() {
  preview = null;
  hoverKey = "";
  drawMatch();
}
// The intel scan's sweep (T-022, Q51). `intelIds` are the enemy pieces that are on the board only
// because the scan revealed them: those are bar-local, everything else is untouched. The pass runs
// once per use, at the original's measured speed, and the round's server-side reveal is hidden
// again once the bar has left the board -- the capture shows no persistence past the bar.
let scan = null;
let scanTimer = null;

function intelOnlyIds() {
  if (!room || !room.you || !Array.isArray(room.pieces)) return new Set();
  const width = Number(boardPayload.width) || BOARD_W;
  const sight = Number(boardPayload.sightCells || 8);
  const lit = sightTable(boardPayload, room.pieces.filter((piece) => piece.side === room.you), sight);
  const ids = new Set();
  for (const piece of room.pieces) {
    if (!piece || piece.side === room.you) continue;
    const cell = Math.trunc(Number(piece.y) || 0) * width + wrapX(piece.x, width);
    if (!lit[cell]) ids.add(piece.id);
  }
  return ids;
}

function stopIntelScan() {
  if (scanTimer) clearInterval(scanTimer);
  scanTimer = null;
}

function startIntelScan() {
  stopIntelScan();
  if (!room || !room.you) return;
  if (boardPayload && (boardPayload.source === "missing" || !Array.isArray(boardPayload.cells))) return;
  const boardW = Number(boardPayload.width) || BOARD_W;
  const intelIds = intelOnlyIds();
  scan = {
    startedAt: Date.now(),
    boardW,
    round: Number(room.round) || 0,
    // PB-394: the room's own round length, so the per-round trace can say where the bar is at each
    // round edge instead of the leg re-deriving it from a constant.
    roundSeconds: Number(room.roundSeconds) > 0 ? Number(room.roundSeconds) : 5,
    side: room.you,
    intelIds,
    // The server's intel reveal lasts one round, but the pass lasts 15.85 s and spans rounds.
    // Keep the enemy list the reveal puts on the board, so the bar still has units to draw after
    // the next round message drops them (T-022, room 7650). The ack usually arrives before the
    // room that carries the reveal, so this is re-merged on every room message below.
    intelPieces: [],
  };
  scanAddPieces(scan, room.pieces, room.you);
  // A pass with nothing to reveal still greys the map: the original charges for the scan and shows
  // the sweep whether or not a unit is under it, and the opponent is told either way.
  const spec = scanSpec(boardW);
  const durationMs = ((spec.boardW + spec.barCells) / spec.cellsPerSecond) * 1000;
  drawMatch();
  scanTimer = setInterval(() => {
    if (!scan) return stopIntelScan();
    const state = scanState(scan.startedAt, Date.now(), scan.boardW);
    drawMatch();
    if (state.done && Date.now() - scan.startedAt >= durationMs) {
      stopIntelScan();
      // PB-394: a finished pass stops being armed. It used to be left in `scan`, which kept
      // window.__chq.scan() reporting a live bar after the trailing edge had cleared and made every
      // room frame merge `intelOnlyIds()` into a pass that could no longer draw them.
      scan = null;
    }
  }, 50);
}
let hoverKey = "";
// PB-272: Show Paths is the manual's display command (p.32), a toggle rather than a mode, and it is
// off on first load — a port choice, said in the button's tooltip. `hoverPiece` is the unit under the
// pointer, whose route the painter draws on hover (own: full; enemy: the server's 3-step slice).
let showPaths = false;
// PB-846: Show Destinations (manual p.21) — the manual's other display command. Same contract as
// showPaths: a display toggle, off on first load (a port choice), the page's own state, no frame
// sent. The key is `v`; Ctrl+V stays the oil alternate (its branch returns first). Which key the
// original used is UNVERIFIED — `v` is this port's choice, DOSBox check owed.
let showDestinations = false;
let hoverPiece = null;
// PB-443 (PM 11721): the hovered unit's "Moving"/"Unit Path" phase. The page owns the clock; the
// words and the phase maths live in unitpath.mjs so the node leg can pin them. Reduced motion is a
// STEADY caption and route, with no timer at all - the deviation the card asks to be filed.
const REDUCED_MOTION = Boolean(typeof window !== "undefined" && window.matchMedia
  && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
let hoverBlinkTimer = 0;
function clearHoverBlink() {
  if (!hoverBlinkTimer) return;
  clearInterval(hoverBlinkTimer);
  hoverBlinkTimer = 0;
}
function armHoverBlink() {
  if (REDUCED_MOTION || hoverBlinkTimer) return;
  hoverBlinkTimer = setInterval(() => { if (hoverPiece) drawMatch(); }, 250);
}
// The cell under the pointer, in board coordinates, or null when the pointer is off the map. Only
// the debug window reads it (PB-130): a hand check needs to say "cell 118,64" rather than argue
// about which pixel a badge sat on.
let pointerCell = null;
// The last /api/board payload. A missing extract is a normal state here: the
// hosted build never has one, and the page draws the schematic instead.
let boardPayload = {
  source: "missing",
  cells: null,
  width: 320,
  height: 136,
  capitals: null,
  terrain: [],
};

// PB-458: the bar's own buffer, the one Previous Message steps through (Manual p.19 l.507). It holds
// what the LINE carried - the page's sentences and the warnings the server tags - and the message
// level decides which of them a step can reach. `msgBar.at === -1` is live.
const msgBar = emptyBar();

function barRoundNow() {
  return room && Number(room.round) ? Number(room.round) : 0;
}

// Keep one message and paint it when the current level shows it. The level gates ENTRY (PORT DECISION,
// room 11845): a warning the level silences is dropped here, never kept for a later level to surface.
function pushBar(entry) {
  // PB-466: an ack or a notice (msgbar.mjs ringWorthy / `noRing`) is still TOASTED here; it just
  // never becomes a message Previous Message can land on, and it cannot push a warning out of the 30.
  const kept = pushMessage(msgBar, entry, MESSAGE_BAR_KEEP, messageLevel);
  if (showsLineAt(messageLevel, entry.tag)) {
    flashLine.say(entry.text);
    // PB-329: a toast can land between two room frames (a refusal is the page's own sentence), so the
    // seat is re-measured the moment the box has text and a height - not only on the next paint.
    seatFootLines();
  }
  syncMsgBarButtons();
  return kept;
}

function say(text, options) {
  // PB-466: `noRing` marks the page's own ack - a level change or a presence/session notice. It
  // toasts; it does not become a message the bar's review can land on.
  pushBar({
    text: String(text || ""),
    round: barRoundNow(),
    noRing: Boolean(options && options.noRing),
  });
}

// PB-458: the manual's Previous Message. One step back, one step forward; past the newest the bar is
// live again and shows nothing until the next message, exactly as it would after a toast expires.
function stepMessageBar(delta) {
  const line = delta < 0 ? stepBack(msgBar, messageLevel) : stepForward(msgBar, messageLevel);
  if (isLive(msgBar)) flashLine.clear();
  else if (line) {
    flashLine.hold(line.text);
    seatFootLines();
  }
  syncMsgBarButtons();
}

// The two controls say what they will do, and where the review stands, without a second readout.
function syncMsgBarButtons() {
  const prev = document.getElementById("prevMsgBtn");
  const next = document.getElementById("nextMsgBtn");
  const pos = reviewPosition(msgBar, messageLevel);
  const total = barCount(msgBar, messageLevel);
  if (prev) {
    prev.disabled = total === 0;
    prev.dataset.at = pos ? String(pos.index) : "";
    prev.dataset.total = String(total);
    prev.title = pos
      ? "Previous message: " + pos.index + " of " + pos.total + " kept at message level " + messageLevel + "."
      : "Previous message: review the last " + MESSAGE_BAR_KEEP + " messages this level shows.";
  }
  if (next) {
    next.disabled = isLive(msgBar);
    next.title = isLive(msgBar)
      ? "Next message: already at the newest message."
      : "Next message: forward one; past the newest the bar goes live again.";
  }
}

// PB-167b: the toast had no idea where the status line was. `#flash` hung 10 px off the viewport
// floor, centred, with a 720 px cap, and the status line (`#boardNote`) is the last row of the map's
// footer - measured at 8a88611, the box covered 106x11 px of it at 1024x768 on a short toast and
// 194x16 px at 1280x800 on the loaded-transfer refusal. The line a player reads every round is not
// something a transient acknowledgement may sit on, so the toast is anchored to measured boxes:
// its bottom edge lands FOOT_GAP px above the footer row, and above the finished-match line when
// that line is up. Stacked one-liners, never overlapped, at any viewport and any text length.
const FOOT_GAP = 8;
// PB-329: the toast may not cover the map's footer row OR the legend above it. The seat is a
// function of both boxes (see anchor.mjs); the old rule measured the footer only, so at 1024x768
// the toast cleared the caption and sat 9.3 px into the legend - measured at 4088c33, at 1280 and
// 1440 as well. The two constants below are the stylesheet's own floor for each state, so a toast
// that already clears the band keeps the seat the CSS gave it and nothing moves.
const FLASH_FLOOR_LOBBY = 18;
const FLASH_FLOOR_MATCH = 10;
let footLift = "";

// The boxes a toast may not cover, as one band in viewport coordinates. `#legend` and the mapfoot
// row are laid out in normal flow, so this is stable: the fixed toasts never move them.
function toastBand(footer) {
  let band = null;
  const add = (el) => {
    if (!el) return;
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return;
    if (box.width <= 0 || box.height <= 0) return;
    band = band
      ? { top: Math.min(band.top, box.top), bottom: Math.max(band.bottom, box.bottom) }
      : { top: box.top, bottom: box.bottom };
  };
  add(document.getElementById("legend"));
  add(footer);
  return band;
}

function seatFootLines() {
  if (!flash || !boardNote) return;
  const inMatch = document.body.classList.contains("in-match");
  const footer = boardNote.closest(".mapfoot") || boardNote;
  const floor = inMatch ? FLASH_FLOOR_MATCH : FLASH_FLOOR_LOBBY;
  let band = toastBand(footer);
  // The finished-match line keeps its own row above the band, and the toast stacks above IT
  // rather than trading one cover for another.
  if (resultLine && String(resultLine.textContent || "").trim() && band) {
    resultLine.style.bottom = toastSeat({
      viewportHeight: innerHeight, band, gap: FOOT_GAP, floor, height: resultLine.offsetHeight,
    }) + "px";
    const resultTop = resultLine.getBoundingClientRect().top;
    band = { top: resultTop, bottom: band.bottom };
  } else if (resultLine) {
    resultLine.style.bottom = "";
  }
  const seat = toastSeat({
    viewportHeight: innerHeight, band, gap: FOOT_GAP, floor, height: flash.offsetHeight,
  });
  const key = inMatch + ":" + seat + ":" + flash.offsetHeight + ":" + (band ? Math.round(band.top) : "-");
  if (key === footLift) return;
  footLift = key;
  flash.style.bottom = seat === floor ? "" : seat + "px";
}

// PB-250/PB-251: the cease fire on the table is this seat's own fact (`room.seat.ceasefire`), so
// every frame carries the offer and every frame carries the ANSWER too. The proposal line
// ("until they do, the war continues") is true only while the offer is pending; once the opponent
// answers - the bot's seat included - the answer replaces it, or the proposer reads a sentence
// about a war that has already stopped. The wording is the server's own log sentence, one act
// described one way.
function sayTruceAnswer(before, after) {
  const was = before && before.seat ? before.seat.ceasefire : null;
  const now = after && after.seat ? after.seat.ceasefire : null;
  if (!was || was.status !== "pending" || !was.yours) return;
  if (!now) {
    // The offer left the table without a status of its own (a resume clears it): do not leave the
    // proposal sentence standing over a board that has moved on.
    say("the cease fire is off the table.");
    return;
  }
  if (now.status === "declined") say("your cease fire was declined; the war goes on");
  else if (now.status === "accepted") say("cease fire agreed; the war is at peace");
}

// The end of a match said once, in the player's own terms.
//
// The reason and the capital list come off the server's `result`, never off what this page can see:
// the page holds only the pieces in sight, so a list rebuilt here would be a second answer to "who
// holds Berlin" and could disagree with the board that ended the match. A resignation has no capital
// to name, and the server's own sentence is printed for it rather than a guessed cause.
function sayResult(room) {
  if (!room || !room.over) return;
  const mine = room.you || (room.seat && room.seat.side) || "";
  const result = room.result && typeof room.result === "object" ? room.result : null;
  const caps = result && Array.isArray(result.capitals) ? result.capitals : [];
  const list = caps.length
    ? " Capitals: " + caps.map((row) => row.name + " " + (row.owner || "neutral")).join(", ") + "."
    : "";
  // PB-465 (PM 11913): the seat's own end sentences - "We resigned" / "Opponent resigned" first, then
  // "We triumphed over villainy!" / "Our noble quest was lost!" - are the banner, and the shared fact
  // sentence (room.note) stays UNDERNEATH them. Both come from the server (view.endLinesFor ->
  // forSeat.end), so the banner, the Log row and a reload cannot disagree. '\n' is a real line break:
  // .result is painted with white-space: pre-line.
  const end = Array.isArray(room.end) ? room.end.filter((line) => typeof line === "string" && line) : [];
  if (end.length) {
    const shared = typeof room.note === "string" ? room.note.trim() : "";
    flashLine.result(end.join("\n") + (shared ? "\n" + shared : "") + list);
    return;
  }
  // PB-137 AC4: the result is written to its own line, not to the flash. It stays there until the
  // player leaves the match; a later `say()` cannot overwrite or clear it.
  // PB-200: a cease fire ends the match with no winner, and the server's own sentence for it is the
  // `room.note` below - resultNote(): "The war ended by cease fire at round N. Neither side won." The
  // page does not write a second version of that sentence.
  if (result && result.reason === "capitals" && result.lastCapital && result.lastCapital.name) {
    const who = result.winner === mine
      ? "You win"
      : result.winner === "blue" ? "Blue wins" : result.winner === "red" ? "Red wins" : "The match is over";
    flashLine.result(who + ": " + result.lastCapital.name + " fell at round " + result.lastCapital.round + "." + list);
    return;
  }
  // PB-199 (AC a): a resignation is named from `result.reason`/`result.by`, never from the note -
  // the note is a sentence on the room, and a reconnect used to rewrite it ("The clock is still
  // held.") over a finished war. The server writes who resigned onto the match, so this line and the
  // Log line are the same fact. A resignation names no capital, so no capital list is appended.
  if (result && result.reason === "resignation") {
    const loser = result.by === "blue" || result.by === "red"
      ? result.by
      : result.winner === "blue" ? "red" : result.winner === "red" ? "blue" : "";
    const lossWord = loser && loser === mine
      ? "You resigned"
      : loser === "blue" ? "Blue resigned" : loser === "red" ? "Red resigned" : "A side resigned";
    const winWord = result.winner === mine
      ? "You win"
      : result.winner === "blue" ? "Blue wins" : result.winner === "red" ? "Red wins" : "The match is over";
    flashLine.result(lossWord + ". " + winWord + ".");
    return;
  }
  const note = typeof room.note === "string" ? room.note.trim() : "";
  if (note) {
    flashLine.result(note + list);
    return;
  }
  flashLine.result(room.winner && mine ? (room.winner === mine ? "You have won." : "You lost.") : "The match is over.");
}

// T-034 step 3: the one predicate the page uses to tell a discard from a forfeit - a LIVE two-human
// war, which the server scores as an abandoned war (rated) when a seat leaves it. It mirrors
// forfeit.mjs's `liveWar` (a round thrown or a clock that was started); the server still decides, and
// a bot war, a layout, a setup and a guest seat are all still the old throw-away.
function forfeitLive(room) {
  return Boolean(
    room && !room.over && room.blue && room.red &&
    room.blue.kind === "human" && room.red.kind === "human" &&
    (Number(room.round) >= 1 || room.clock === "running")
  );
}

function eraName(era) {
  return String(era) === "9999" ? "Concealed" : String(era);
}

async function post(url, body) {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Request failed");
    // PB-339: the answer's identity travels with the error, so a caller can name the failure from
    // its own copy of the sentence instead of echoing the body it was handed.
    err.status = res.status;
    err.code = data.code || "";
    throw err;
  }
  return data;
}

// A request sent before the socket is up is kept, not refused. The page connects after /api/me
// answers, so a player who clicks "Play a bot" the instant the lobby paints used to get
// "The lobby is not connected" and had to click again (T-007 AC4). The queue is short on purpose:
// it holds what a person can press in the second before the socket opens, never a backlog.
let outbox = [];
function send(message) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
    return;
  }
  outbox.push(message);
  if (outbox.length > 20) outbox.shift();
  say("Connecting to the lobby - your request is queued and will be sent as soon as it answers.", { noRing: true });
}

// PB-273: chat is one field, Enter sends, and the sentence is the server's to carry. `room.chatOpen`
// is the server's answer to "is this a two-human room", so the bar is shown on a frame, never on a
// guess about the seat name.
const chatBar = document.getElementById("chatBar");
const chatInput = document.getElementById("chatInput");
function syncChatBar() {
  if (!chatBar) return;
  const open = Boolean(room && room.chatOpen);
  chatBar.classList.toggle("hidden", !open);
  if (chatInput) {
    chatInput.disabled = !open;
    if (open) chatInput.setAttribute("maxlength", "200");
  }
}
// One sentence, one surface for the live half: the flash line the manual calls the message bar. The
// durable half is the server's own log line, which arrives as an ordinary `log` frame.
function sayChat(entry) {
  if (!entry || !entry.text) return;
  const side = entry.side === "blue" ? "Blue" : entry.side === "red" ? "Red" : "Chat";
  say(side + ": " + entry.text);
}
if (chatBar && chatInput) {
  chatBar.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = chatInput.value || "";
    if (!text.trim()) return;
    send({ op: "chat", text });
    chatInput.value = "";
  });
}

function flushOutbox() {
  if (!outbox.length || !socket || socket.readyState !== WebSocket.OPEN) return;
  const queued = outbox;
  outbox = [];
  for (const message of queued) socket.send(JSON.stringify(message));
}

// Canvas is sized to whole cells: 320x136 at scale 2 is 640x272. The camera zooms and pans on
// top of that fit; it starts at the fit and follows the selected piece.
let camera = null;
// True once the player zooms or pans: from then on the camera is theirs. Until then every resize
// and every frame recomputes the whole-world fit, which is what the original put on the screen.
let userCamera = false;
let fogSeen = null;
let fogKey = "";

// The canvas is the original screen's map area and nothing else: 320 cells wide by 136 tall, at the
// largest whole number of device pixels that fits the width it has. It used to take the width and a
// fixed share of the window height instead, which is how the world ended up a small island of
// terrain in a field of black - the fit then had to drop to one pixel a cell to make 136 rows fit a
// 270 px box, and the map stopped looking like the original's at all.
function dpr() {
  return Math.min(2, Math.max(1, Number(window.devicePixelRatio) || 1));
}

const SCREEN_W = BOARD_W;
const SCREEN_H = BOARD_H;

// The box the map may occupy. In a match that is what is left of the window after the strip, the
// monitor band and its own borders; before a match it is the panel's width and a sane share of the
// height. Measured, not remembered: the match layout is a flex column, so the stage's own rect is
// the only honest answer to "how much room is there".
function mapBox() {
  const stage = document.getElementById("mapStage");
  const band = document.getElementById("chrome");
  // PB-136: in a match the band's box is reserved from the first frame of the match (visibility, not
  // display), so the measured height IS the reserved height and the band arriving is a paint, never a
  // layout change. Out of a match the band is display:none and measures 0.
  const bandH = band ? Math.round(band.getBoundingClientRect().height) : 0;
  if (document.body.classList.contains("in-match") && stage) {
    const rect = stage.getBoundingClientRect();
    return {
      availW: Math.max(SCREEN_W, Math.floor(rect.width - 8)),
      availH: Math.max(SCREEN_H, Math.floor(rect.height - bandH - 8)),
    };
  }
  const width = board.parentElement ? board.parentElement.clientWidth : 640;
  return {
    availW: Math.max(SCREEN_W, Math.floor(width - 8)),
    availH: Math.max(SCREEN_H, Math.floor(window.innerHeight - 300)),
  };
}

function sizeCanvas() {
  const box = mapBox();
  // The original's screen is 320x200 with the map in the top 136 rows; the rest of the screen is the
  // monitor band, which is DOM here. So the canvas is exactly the map, at a whole-pixel cell - and
  // at the largest whole-pixel cell that fits both the width and the height, so a match fills the
  // window instead of leaving the world as an island in a field of black.
  const cellsAcross = fitCells(box.availW, box.availH);
  const w = Math.round(SCREEN_W * cellsAcross * dpr());
  const h = Math.round(SCREEN_H * cellsAcross * dpr());
  if (board.width !== w || board.height !== h) {
    board.width = w;
    board.height = h;
    // A resize is a new viewport. An untouched camera refits to the whole world; a camera the
    // player has zoomed keeps its zoom and stays on the same cell.
    const old = camera;
    if (!userCamera || !old) {
      camera = null;
      viewForCanvas();
    } else {
      // PB-280/PB-289: the centre-cell inverse and the zoom cap live in render.mjs's keepCamera, so
      // the canvas-size path and every other viewport change keep a camera the same way.
      const fit = fitViewport(board.width, board.height, boardPayload.width || 320, boardPayload.height || 136, 64);
      camera = keepCamera(old, fit);
    }
  }
  // CSS size fills the box the shell gives it, at the board's aspect: the backing store stays a
  // whole number of device pixels per cell (crisp stems, deterministic camera) while the page shows
  // the map as large as the window allows. `image-rendering: pixelated` keeps the cells square.
  applyCanvasCss();
}

// The canvas's on-screen size on its own, because the monitor band appearing or going away changes
// the box the map may use and that happens after the paint, not before it.
function applyCanvasCss() {
  const box = mapBox();
  const fitW = Math.max(SCREEN_W, Math.min(box.availW, Math.round(box.availH * SCREEN_W / SCREEN_H)));
  board.style.width = Math.round(fitW) + "px";
  board.style.height = Math.round(fitW * SCREEN_H / SCREEN_W) + "px";
}

function viewForCanvas() {
  sizeCanvas();
  const canvas = board;
  const fit = fitViewport(canvas.width, canvas.height, boardPayload.width || 320, boardPayload.height || 136, 64);
  if (!userCamera || !camera) {
    // The default view is the whole world, as the original's was: the planet reads at a glance and
    // the zoom is for detail, not for finding the map.
    camera = { ...fit, scale: Math.max(MIN_ZOOM, fit.scale) };
  }
  // The whole-world fit is the camera's floor (PB-067): below it the board is a small island in the
  // margins and the seam copies of the route lines are drawn in the empty space beside it.
  camera.minScale = Math.max(MIN_ZOOM, fit.scale);
  return camera;
}

// Follow: the selected piece stays in the middle as the clock runs. It is OFF by default and only
// ever runs when the player armed it with the Follow button: a camera that moves because a unit was
// selected, or because a placement is pending, is the camera fighting the player (T-007 AC10).
let following = false;

// ---- map theme (T-019) ----------------------------------------------------------------------
// A per-player, client-side preference (D-022): cosmetic only, never match state, never sent to the
// server. A first load with nothing saved opens on the dark tactical theme; a saved id this build
// does not ship falls back to that default rather than to a blank board.
const THEME_KEY = "openchq.theme";
// D-022: an empty (or unreadable) localStorage opens on the dark tactical theme. `resolveTheme` is
// the same rule the node pin grades, so the page cannot drift from it.
let themeId = (() => {
  try {
    return resolveTheme(localStorage.getItem(THEME_KEY));
  } catch (err) {
    return resolveTheme(null);
  }
})();

function currentTheme() {
  return themeById(themeId);
}

function paintThemeControl() {
  const theme = currentTheme();
  const button = document.getElementById("themeToggle");
  if (button) {
    // The label names the theme that is ON, and the title names the one the click will switch to.
    // That is the opposite of the old ownership button, which named the view you would get while
    // the status line said something else (PB-063).
    button.textContent = "Map: " + theme.label;
    button.title = "Switch to " + themeById(nextThemeId(themeId)).label + " (T)";
  }
}

// One click, no reload, no gameplay change: the same room frame is repainted in the other theme.
function setTheme(next) {
  const id = String(next ?? "").toUpperCase();
  themeId = isThemeId(id) ? id : DEFAULT_THEME;
  try {
    localStorage.setItem(THEME_KEY, themeId);
  } catch (err) {
    // A private-mode page without storage still gets the switch; it just will not remember it.
  }
  paintThemeControl();
  drawMatch();
}

function cycleTheme() {
  setTheme(nextThemeId(themeId));
}

// Terrain is the original's map; ownership is the original's other view (manual printed p.32):
// countries filled in the owner's colour over the same grid, units still on top. The toggle only
// changes what is drawn under the units, never the camera or the board.
//
// PB-224 AC5 adds the original's third view (manual p.29 L924): "Show Satellites" draws the orbital
// picture - every satellite of BOTH sides with the circle it scans, and the insert box with its
// fuel. p.12 shows both satellites at once, so this view hides nothing the board did not already
// carry: the server ships both sides' satellites to both seats.
const VIEW_MODES = ["terrain", "political", "satellites"];
const VIEW_LABEL = { terrain: "Terrain", political: "Ownership", satellites: "Satellites" };
let viewMode = "terrain";

function setViewMode(next) {
  viewMode = VIEW_MODES.includes(next) ? next : "terrain";
  const button = document.getElementById("viewToggle");
  if (button) {
    button.classList.toggle("armed", viewMode !== "terrain");
    // PB-063: the label names the view that is ON, and the status line names the same thing.
    button.textContent = VIEW_LABEL[viewMode];
    button.setAttribute("aria-pressed", viewMode !== "terrain" ? "true" : "false");
    const order = VIEW_MODES[(VIEW_MODES.indexOf(viewMode) + 1) % VIEW_MODES.length];
    button.title = viewMode === "terrain" ? "Showing terrain; click for who holds what (P)"
      : viewMode === "political" ? "Showing who holds what; click for satellites (P)"
        : "Showing satellites of both sides; click for terrain (P)";
    button.setAttribute("data-next", order);
  }
  syncSatelliteMode();
  drawMatch();
}

function cycleViewMode() {
  setViewMode(VIEW_MODES[(VIEW_MODES.indexOf(viewMode) + 1) % VIEW_MODES.length]);
}

// PB-272: Show Paths is a display toggle (manual p.32). The state is the page's alone: nothing about
// an order changes, and no frame is sent — the painter just stops or starts drawing the lines the
// room already carries.
function toggleShowPaths() {
  showPaths = !showPaths;
  syncShowPaths();
  say(showPaths ? "Show Paths on: every own unit's ordered path is drawn." : "Show Paths off.");
  drawMatch();
}

function syncShowPaths() {
  const button = document.getElementById("showPathsBtn");
  if (!button) return;
  button.setAttribute("aria-pressed", showPaths ? "true" : "false");
  // The strip's own "this command is on" ink, the same class the satellite/theme buttons use, so the
  // toggle is visible on the page and not only in the DOM.
  button.classList.toggle("armed", showPaths);
}

// PB-846: Show Destinations, the manual's other display command (p.21: "press Show Destinations or
// hold the cursor over the unit in question"). Same display-only contract as Show Paths: the state
// is the page's alone, nothing about an order or a wire frame changes, and the row below gives a
// way in while a field has focus.
function toggleShowDestinations() {
  showDestinations = !showDestinations;
  syncShowDestinations();
  say(showDestinations
    ? "Show Destinations on: every own unit's destination is drawn — peacetime intents and wartime paths."
    : "Show Destinations off.");
  drawMatch();
}

function syncShowDestinations() {
  const button = document.getElementById("showDestinationsBtn");
  if (!button) return;
  button.setAttribute("aria-pressed", showDestinations ? "true" : "false");
  button.classList.toggle("armed", showDestinations);
}

// The row beside the Show Paths key, for Satellite Mode (manual p.32). It calls the same setViewMode
// the `s` key does — the view is already shipped, so the row adds a way in, not a rule.
function toggleSatelliteMode() {
  setViewMode(viewMode === "satellites" ? "terrain" : "satellites");
}

function syncSatelliteMode() {
  const button = document.getElementById("satelliteModeBtn");
  if (!button) return;
  button.setAttribute("aria-pressed", viewMode === "satellites" ? "true" : "false");
  button.classList.toggle("armed", viewMode === "satellites");
}

// ---- screen macros (PB-274) ---------------------------------------------------------------------
// Manual printed p.33: "in IBM systems you would press the ALT key plus a number to define the macro.
// From then on, pressing that number alone would send you to the pre-set window location and size."
// p.34: "The first four macro IDs are already programmed into the game, but can be overwritten ...
// They zoom to Europe, the Middle East, Japan, and North America" and "To alter the zoom area of a
// macro, simply re-define it."
//
// The book is the macros.mjs module: it owns the four numbers a macro keeps, the four start-up
// presets (bounding boxes over the served board's own site table) and Undo Macro's one remembered
// view. The page owns the keys and the repaint. One browser-wide localStorage key, the THEME_KEY
// shape: the manual keeps macros "throughout the game, and between games", so they are a client
// setting, not a seat field.
let macroBookCache = null;
let macroBookSites = null;
function macroBook() {
  const board = boardPayload && typeof boardPayload === "object" ? boardPayload : {};
  const sites = Array.isArray(board.sites) ? board.sites : [];
  // The book is built against the site list it derives the presets from, so the first frame after a
  // (re)connect — when /api/board has finally arrived — rebuilds it once. Stored slots survive that:
  // they live in localStorage, not in this object.
  if (macroBookCache && macroBookSites === sites) return macroBookCache;
  macroBookSites = sites;
  macroBookCache = createMacroBook(
    {
      get: (key) => localStorage.getItem(key),
      set: (key, value) => localStorage.setItem(key, value),
    },
    { sites, board, presets: MACRO_PRESETS },
  );
  return macroBookCache;
}

function macroName(got, id) {
  return got && got.source === "preset" ? "Preset " + id + " (" + got.label + ")" : "Macro " + id;
}

// Alt+N: the view you are on is what the macro keeps — centre, size and view mode.
function storeMacro(id) {
  const view = viewForCanvas();
  const saved = macroBook().store(id, view, viewMode);
  if (!saved) {
    say("Macro " + id + " was not stored.");
    return;
  }
  say("Macro " + id + " stored: " + Math.round(saved.w) + " by " + Math.round(saved.h) + " cells at zoom "
    + saved.scale + (saved.was === "preset" ? ", replacing the start-up preset." : "."));
}

// N alone: back to that box. The camera is nulled on a seat change (sizeCanvas), so this runs
// against the viewport the page has NOW and sets userCamera, which is what stops the next resize or
// seat frame from dropping the recalled view back to the whole-world fit.
function recallMacro(id) {
  const book = macroBook();
  const view = viewForCanvas();
  const got = book.recall(id, view, { camera, mode: viewMode });
  if (!got) {
    say("Macro " + id + " is empty: hold Alt+" + id + " to store the view you are on.");
    return;
  }
  camera = got.camera;
  userCamera = true;
  if (got.mode !== viewMode) setViewMode(got.mode);
  else drawMatch();
  say(macroName(got, id) + " recalled.");
}

// Undo Macro: the view held before the last recall — the camera and the view mode with it.
function undoMacro() {
  const back = macroBook().undo(viewForCanvas());
  if (!back) {
    say("Undo Macro: no macro has been recalled yet.");
    return;
  }
  camera = back.camera;
  userCamera = true;
  if (back.mode !== viewMode) setViewMode(back.mode);
  else drawMatch();
  say("Undo Macro: back to the view held before the recall.");
}

// PB-224: a satellite flies ABOVE the board, so the server keeps it in `room.satellites` and it
// never enters the ground piece list (it must not block a cell, capture a city or be shot at). The
// page paints and selects it like any other piece, so one merge feeds every reader.
function piecesOnScreen() {
  const ground = room && Array.isArray(room.pieces) ? room.pieces : [];
  const sats = room && Array.isArray(room.satellites) ? room.satellites : [];
  if (!sats.length) return ground;
  return ground.concat(sats.map((sat) => ({ ...sat, sat: true, strength: 1, maxStrength: 1 })));
}

let sawRoom = false;
// What the last frame actually painted (layers, fog rects, tally), for the E2E hook. The canvas is
// pixels; a shot script cannot read the fog count back out of them, so the painter's own return
// value rides here.
let lastPaint = null;

// Fit shows the whole world, which is what the original game put on the screen: one planet, all of
// it, with a click to zoom. It used to reset to the legible 8 px default, so "Fit" never fitted.
function refit() {
  userCamera = false;
  sizeCanvas();
  const fit = fitViewport(board.width, board.height, boardPayload.width || 320, boardPayload.height || 136, 64);
  camera = fitCamera(fit);
  drawMatch();
}

// One key press is one whole cell of zoom (PB-066 follow-up): the press is a direction, not a
// factor, so '+' off the fit and '-' back down each move exactly one step and hold at the ends.
function zoomStep(direction) {
  userCamera = true;
  const view = viewForCanvas();
  camera = zoomStepBy(view, direction, view.viewW / 2, view.viewH / 2);
  drawMatch();
}

function setFollow(on) {
  following = Boolean(on);
  const button = document.getElementById("camFollow");
  if (button) button.setAttribute("aria-pressed", following ? "true" : "false");
  if (button) button.classList.toggle("armed", following);
  drawMatch();
}

// The sight table is rebuilt when the round or the seat's own pieces change, and the memory of
// what has been seen accumulates across rounds.
// Fog is the concealed scenario's rule, not the game's default. The original showed the whole
// earth and hid only the enemy's pieces, which the server's view already does: the map is a map,
// the enemy is a secret. Only the 9999 "Concealed" era darkens the ground itself.
function concealedEra() {
  const era = String((room && room.era) || (boardPayload && boardPayload.era) || "");
  return era === "9999";
}

function fogFor(view) {
  if (!concealedEra()) return null;
  if (!room || !Array.isArray(room.pieces)) return null;
  const sight = Number(boardPayload.sightCells || 8);
  const key = String(room.round) + "|" + room.pieces.map((piece) => piece.id + piece.x + "," + piece.y).join(";");
  if (key !== fogKey) {
    fogKey = key;
    const lit = sightTable(boardPayload, room.pieces.filter((piece) => piece.side === room.you), sight);
    fogSeen = rememberSeen(fogSeen, lit);
    fogKey = key;
    fogFor.lit = lit;
  }
  return { lit: fogFor.lit, seen: fogSeen };
}

// The unit legend: one row per type, the badge the board actually draws, both sides. Built from
// the same badgeSvg the mockup sheet used, so the legend cannot drift from the map.
function unitLegend() {
  const wrap = document.createElement("div");
  wrap.className = "badgelegend";
  const head = document.createElement("p");
  head.className = "dialogfoot";
  head.textContent = "On the board: one silhouette per type. Blue is a square frame, red has cut " +
    "corners, so the two sides differ without colour. The bar under a badge is its strength; the " +
    "disc is how many friendly units share that footprint.";
  wrap.append(head);
  for (const row of badgeLegendRows()) {
    if (row.side !== "blue") continue;
    const line = document.createElement("div");
    line.className = "badgerow";
    const blue = document.createElement("span");
    blue.innerHTML = badgeSvg({ kind: row.kind, side: "blue", px: 18, transport: row.transport, title: row.label + " blue" });
    const red = document.createElement("span");
    red.innerHTML = badgeSvg({ kind: row.kind, side: "red", px: 18, transport: row.transport, title: row.label + " red" });
    const name = document.createElement("span");
    name.className = "badgename";
    name.textContent = row.label;
    line.append(blue, red, name);
    wrap.append(line);
  }
  return wrap;
}

// The static half of a badge is one drawing per (kind, side, pixel size), so it is painted once into
// an offscreen canvas and blitted after that. Without this the zoomed view pays for ~15 path fills a
// unit every frame and comes out slower than the 3x3 blocks it replaced (measured: 1.24-1.39x the
// baseline at scale 11). The cache is bounded: twelve kinds, two sides, and the handful of sizes a
// camera produces.
const badgeSprites = (() => {
  const cache = new Map();
  return {
    get(kind, side, size, transport) {
      const px = Math.max(1, Math.ceil(Number(size) || BADGE_MIN_PX));
      const key = kind + "|" + side + "|" + px + "|" + (transport ? "t" : "k");
      let sprite = cache.get(key);
      if (sprite) return sprite;
      if (cache.size > 120) cache.clear();
      sprite = document.createElement("canvas");
      sprite.width = px;
      sprite.height = px;
      renderBadgeSprite(sprite.getContext("2d"), { kind, side, size: px, transport });
      cache.set(key, sprite);
      return sprite;
    },
  };
})();

function renderLegend() {
  if (!legendBox) return;
  legendBox.textContent = "";
  for (const entry of legendEntries(currentTheme(), { viewMode })) {
    const item = document.createElement("span");
    item.className = "swatch";
    const chip = document.createElement("i");
    chip.style.background = entry.color;
    const label = document.createElement("span");
    label.textContent = entry.label;
    item.append(chip, label);
    legendBox.append(item);
  }
  const side = room && room.you ? room.you : "";
  if (side) {
    const item = document.createElement("span");
    item.className = "swatch you";
    item.textContent = "you are " + side;
    legendBox.append(item);
  }
}

// Redraws the board and every piece the room view carries. Enemy pieces are
// only ever the ones the server put in `room.pieces`; nothing is inferred.
// The bottom band is the original's, sized from the map: 87/320 of the map width wide, 50/320 tall.
// The bar runs down with the round the server reports, so the clock stops being dead time.
let roundStartedAt = Date.now();
let paintedRound = -1;

// The original's lettering arrives from /api/fonts, which answers source "missing" on a host
// without the extract. That is not an error: the label falls back to the system font it has always
// used, and the bar keeps working either way.
let fontAtlas = null;
let fontAsked = false;

async function loadFontAtlas() {
  if (fontAsked) return;
  fontAsked = true;
  try {
    const res = await fetch("/api/fonts", { credentials: "same-origin" });
    const payload = await res.json();
    fontAtlas = validateAtlas(payload).ok ? payload : null;
  } catch {
    fontAtlas = null;
  }
  paintChrome(camera);
}

function drawChromeLabel(text, boxWidth) {
  const span = document.getElementById("timeLabel");
  const canvas = document.getElementById("timeLabelArt");
  if (!span || !canvas) return;
  if (!fontAtlas) {
    span.classList.remove("hidden");
    canvas.classList.add("hidden");
    span.textContent = text;
    return;
  }
  // Whole-pixel sizes only: an integer cell scale keeps a one-pixel stem one pixel wide.
  const scale = fitScale(fontAtlas, text, Math.max(8, boxWidth - 12));
  const bitmap = textBitmap(fontAtlas, text, scale);
  if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
  }
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ffffff";
  for (let y = 0; y < bitmap.height; y++) {
    const row = bitmap.rows[y];
    for (let x = 0; x < bitmap.width; x++) {
      if (row[x] === "1") ctx.fillRect(x, y, 1, 1);
    }
  }
  canvas.classList.remove("hidden");
  span.classList.add("hidden");
}

function paintChrome(view) {
  const box = document.getElementById("timebox");
  const bar = document.getElementById("timeFill");
  const text = document.getElementById("timeText");
  const chrome = document.getElementById("chrome");
  if (!box || !bar || !text || !chrome) return;
  // PB-136: the band's 56 px are the stage's from the first frame of a match. Out of a match the band
  // is display:none; in a match it keeps its box and only its ink waits for the first round
  // (`.bandwait`), so the band arriving never resizes the stage or re-fits the camera under a pointer.
  const inMatch = document.body.classList.contains("in-match");
  const hasRound = Boolean(room && room.round);
  chrome.classList.toggle("hidden", !inMatch);
  chrome.classList.toggle("bandwait", inMatch && !hasRound);
  if (!hasRound) return;
  // The map's width on screen, not its width in the backing store: the canvas is a whole number of
  // device pixels per cell and the browser scales it to the container, so 320*scale would put the
  // band short of the map's right edge.
  const rect = board.getBoundingClientRect();
  const mapWidthPx = Math.round(rect.width || board.clientWidth || (Number(boardPayload.width) || 320) * (view ? view.scale : 1));
  const geometry = chromeGeometry(mapWidthPx);
  box.style.width = geometry.boxWidth + "px";
  box.style.height = geometry.boxHeight + "px";
  box.style.left = geometry.boxLeft + "px";
  drawChromeLabel(geometry.label, geometry.boxWidth);
  text.textContent = timeLeftText(room.seat, room.roundSeconds);
  const running = room.clock && room.clock !== "held";
  const fraction = running ? roundFraction(room.roundSeconds, Date.now() - roundStartedAt) : 1;
  bar.style.width = Math.round(fraction * 100) + "%";
  bar.style.background = fraction < 0.2 ? "#ff5555" : "#55ffff";
}

function tickChrome() {
  if (!room || !room.round) return;
  if (paintedRound !== room.round) {
    paintedRound = room.round;
    roundStartedAt = Date.now();
  }
  paintChrome(camera);
  // The debug window repaints whenever its rows would change; the camera is one of those rows, so
  // a zoom shows up in the panel the frame it lands rather than on a clock.
  if (debugOpen) renderDebug();
}

setInterval(tickChrome, 100);

// PB-394: the armed intel pass as one frame paints it. The painter reads this, and the E2E hook
// reads the same object, so a leg grades what the board actually drew rather than a re-derivation.
function scanOpts(now = Date.now()) {
  if (!scan) return null;
  const state = scanState(scan.startedAt, now, scan.boardW);
  return { state, active: !state.done, intelIds: scan.intelIds, pieces: scan.intelPieces };
}

function drawMatch() {
  // T-031 step 3: a film is painted instead of the room. The live room, the socket and the clock are
  // untouched while a film is open - the film's own frames are the whole truth on screen.
  if (film) {
    drawFilmFrame();
    return;
  }
  const ctx = board.getContext("2d");
  let view = viewForCanvas();
  // Follow the selected piece: a zoomed view that leaves the piece behind is a worse camera than
  // no zoom at all.
  // Never while a placement is pending: the cell the player is aiming at must not slide away.
  if (following && selected && !buying && !placement) {
    camera = centerOn(selected, view);
    view = camera;
  }
  // PB-224: the orbital list is merged in for painting and hit-testing only; `room.satellites`
  // stays the payload's own array so the Show Satellites box reads fuel and radius unmodified.
  const screenPieces = piecesOnScreen();
  const satellites = room && Array.isArray(room.satellites) ? room.satellites : [];
  const result = paintMatch(ctx, boardPayload, room ? { ...room, pieces: screenPieces } : room, {
    view,
    own: room && room.you,
    satellites,
    // The PM's floor is a screen size; the canvas draws in device pixels, so the floor is scaled by
    // the same ratio the cells are.
    badgeMinPx: BADGE_MIN_PX * dpr(),
    badgeSprites,
    selectedId: selected ? selected.id : null,
    selectedPulse: selectPulse,
    preview,
    // PB-272: the display toggle and the hovered unit's route. Both are the page's own view state;
    // `hoverPath` is built from `room.routes`, which already holds an enemy's server-side 3-step slice.
    showPaths,
    // PB-846: the second display toggle (manual p.21). Same opts bag, same producer.
    showDestinations,
    // PB-846: the hover line answers the war arm first — `room.routes` already holds the enemy's
    // server-side slice — then falls back to the owner-only peacetime `destination` (view.mjs:451),
    // the only thing a peace-time room carries. hoverDestination is null for a unit with neither,
    // so the painter draws what it is given and holds no cap of its own.
    hoverPath: room ? (hoverRoute(hoverPiece, room.routes) || hoverDestination(hoverPiece)) : null,
    // PB-443: the same hover, in words and in blink phase (null when the unit has no destination).
    hoverPathStatus: room ? unitPathStatus(hoverPiece, Date.now(), { reducedMotion: REDUCED_MOTION }) : null,
    fog: fogFor(view),
    sight: Number(boardPayload.sightCells || 8),
    // PB-762: the selected piece's own radius in dist2, so the ring shows the shape the rule uses.
    sightR2: selected && selected.sightR2 !== null && selected.sightR2 !== undefined
      ? Number(selected.sightR2)
      : null,
    sightAt: selected,
    viewMode,
    // PB-378: the ring a crisis jump leaves on the cell the message names, until its timer runs out.
    crisisAt: crisisMark && crisisMark.until > Date.now() ? { x: crisisMark.x, y: crisisMark.y } : null,
    // PB-774: the computer side's round-end dispatch pick, drawn only at message level 3 and never
    // for this page's own side. `dispatchMarker` is the one gate; the painter draws what it returns.
    dispatch: dispatchMarker(room && !film ? room : null, messageLevel),
    // PB-537 R2: the blast's one-frame flash. Page state only; nothing in `room` moves for it.
    blastFlash,
    // The map theme: a table of inks the painter reads (T-019). Cosmetic, per player, never sent to
    // the server and never part of a room frame.
    theme: currentTheme(),
    // The original's lettering for city names, once the camera is close enough to read them.
    atlas: fontAtlas,
    // The intel sweep (T-022): the bar and the shade live while the pass runs; the ids that the
    // scan put on the board stay gated by the bar for as long as this scan state is armed.
    // PB-394: one producer for the painter and the E2E hook (scanOpts).
    scan: scanOpts(),
  });
  lastPaint = {
    mode: result.mode,
    layers: result.layers ? result.layers.slice() : [],
    fogged: result.fogged || 0,
    political: result.political || 0,
    painted: result.painted || 0,
    tally: result.tally || null,
    // PB-224 AC5: what the Show Satellites layer actually drew (rings, and rows in the insert box).
    satelliteRings: result.satelliteRings || 0,
    satellites: result.satellites || 0,
    // PB-272: what the Show Paths gate and the hover route actually drew this frame (0 when off).
    pending: result.pending || 0,
    hoverPath: result.hoverPath || 0,
    // The badges drawn, so a leg can say "the units are still there" without reading pixels.
    pieces: result.pieces || 0,
    // PB-375: the owner bars the terrain view painted, so a leg reads the layer instead of a pixel.
    siteInk: result.siteInk || 0,
    // PB-378: the crisis ring the frame painted (0 or 1), so a leg can say the mark was drawn
    // rather than infer it from a screenshot.
    crisis: result.crisis || 0,
    // PB-774: the dispatch pick's marker this frame (0 or 1), so a leg reads the layer, not pixels.
    dispatch: result.dispatch || 0,
    // PB-537 R2: the cells the blast flash painted this frame (0 when no strike is showing).
    blastFlash: result.blastFlash || 0,
    // PB-641: the capital names the frame drew (the canvas cannot be read back, so the page reports
    // the set it painted).
    capitalNames: Array.isArray(result.capitalNames) ? result.capitalNames.slice() : [],
  };
  // While a unit is armed, the cells the server will accept are painted underneath everything else.
  if (placement) paintPlacement(ctx, placement, view);
  paintChrome(view);
  const camNote = document.getElementById("camNote");
  if (camNote) {
    camNote.textContent = "cell " + (view.scale / dpr()).toFixed(0) + " px · " +
      (following ? "following" : "free") + " · " + currentTheme().label;
  }
  // A zoom or a pan is a debug row changing with no message on the wire, so the panel is offered
  // the new camera here as well as on the tick.
  if (debugOpen) renderDebug();
  // A crossing nobody screens is said out loud, in the seat's own words, before the loss.
  const unscreened = Array.isArray(room && room.unscreened) ? room.unscreened : [];
  const escortNote = unscreened.length === 0 ? ""
    : unscreened.length === 1 ? "A transport is crossing unscreened."
    : unscreened.length + " transports are crossing unscreened.";
  // In Show Ownership the note says what the colours mean, counted from the same regions the map
  // filled: regions held, not cells painted, so a zoom cannot change the numbers.
  const politicalNote = result.tally
    ? "Ownership: blue holds " + result.tally.blue + ", red holds " + result.tally.red +
      ", neutral " + result.tally.neutral + "."
    : "";
  // PB-224 AC5: in Show Satellites the note counts the orbital picture, from the same list the box
  // and the rings read.
  const satelliteNote = viewMode === "satellites"
    ? "Satellites: blue " + satellites.filter((sat) => sat.side === "blue" && sat.orbit !== false).length +
      ", red " + satellites.filter((sat) => sat.side === "red" && sat.orbit !== false).length + "."
    : "";
  // While a piece is selected, the note keeps naming it (T-030 AC8 item 4). A route hover or a
  // refusal speaks first, because it is about the cell under the pointer; after that the selection
  // wins over the political tally, the crossing warning and the generic grid line, all of which used
  // to overwrite the selection while the ring was still on the board.
  const selectionLine = [selectionNote(selected), cargoNote(selected) || airNote(selected)].filter(Boolean).join(" ");
  boardNote.textContent = previewLine(preview) || selectionLine || satelliteNote || politicalNote || escortNote ||
    statusLine(boardPayload, room, result);
  // PB-378: the newest crisis keeps its own line under the note, with its Zoom control.
  paintCrisisStrip();
  // PB-167b: the note has just been re-measured, so the toast re-anchors above it.
  seatFootLines();
  // A capital under threat is the loudest thing on the page, and it stays up until the threat
  // passes: the last ten rounds of a match are not the time to be quiet. PB-451: "loud" is not
  // "exempt" - the banner obeys the seat's message level through paintAlarm.
  paintAlarm();
  renderLegend();
}

// Which unit the player has put on the build cursor, if any. The next click on a friendly city
// (or a dock, for a ship) buys it there; anything else cancels.
let buying = null;
// The cells the server says a purchase may stand on: {width, height, mask}. The page paints this and
// never works the rule out for itself.
let placement = null;
// Which air order the next map click sends for a selected aircraft: "strike" (the default, and
// what every pre-T-021 click meant) or "transfer", which rebases the plane on the cell clicked.
let pendingMission = "strike";
// PB-296a (manual printed p.25): the infantry a loaded transfer is carrying, picked by clicking it
// on the map before the destination cell. One slot, cleared by Escape, by any other door, and by the
// destination click that spends it - so a load can never ride a later, different order.
let pendingLoad = null;
// PB-226: the tool whose picker is armed, or null. Foreign aid names its city (Manual p.30), so
// its button arms this instead of spending blind; the next map click is the target and Escape
// disarms. One slot for every picker tool, so two doors cannot arm different modes at once.
let pendingTool = null;
// PB-245b: the piece whose SECOND select armed a starting destination (manual printed p.31: "select
// it twice, then select its destination"). The next click on a cell is the destination, not a walk.
let pendingDestination = null;

// The round log. A running clock is dead time unless it reports itself: every line here came
// from the server already filtered to what this seat could see. LOG_KEEP matches the room's own
// server-side cap (lobby.mjs trims the same figure); the panel is a scroll container over all of
// it, so the retained rounds are reachable and not just the newest six (PB-135).
let log = emptyLog();
// Where the reader is in the panel. Pinned means "at the bottom, follow new lines"; a reader who
// scrolled up keeps their place and gets a jump affordance instead (PB-135 AC2).
const logView = { pinned: true, scrollTop: 0, pending: 0 };

// PB-263: the message level (Manual p.32 "Message Level", p.19 "The Message Bar"). It is the SEAT's
// setting, not the room's: two players in one room can want different thresholds. It is kept in
// localStorage keyed by the side, so a reload comes back on the level the player left, and a browser
// that has held both seats keeps one setting per seat.
const MESSAGE_LEVEL_KEY = "openchq.messageLevel";
let messageLevel = DEFAULT_MESSAGE_LEVEL;
let messageLevelSeat = "";

function messageLevelSeatNow() {
  return String((room && (room.you || (room.seat && room.seat.side))) || "");
}

function messageLevelStorageKey(side) {
  return MESSAGE_LEVEL_KEY + (side ? "." + side : "");
}

function readMessageLevel(side) {
  try {
    return normalizeMessageLevel(localStorage.getItem(messageLevelStorageKey(side)));
  } catch {
    return DEFAULT_MESSAGE_LEVEL;
  }
}

// Painted wherever the strip redraws, so the readout follows a reload and a seat change. The seat is
// read from the room frame; before a match there is no seat and the stored default is shown.
function syncMessageLevel() {
  const side = messageLevelSeatNow();
  if (side !== messageLevelSeat) {
    messageLevelSeat = side;
    messageLevel = readMessageLevel(side);
  }
  const button = document.getElementById("msgLevelBtn");
  const readout = document.getElementById("msgLevelReadout");
  if (readout) readout.textContent = messageLevelReadout(messageLevel);
  if (button) {
    button.title = messageLevelTitle(messageLevel);
    button.setAttribute("aria-label", messageLevelTitle(messageLevel));
    button.disabled = !room;
    button.dataset.level = String(messageLevel);
  }
}

function cycleMessageLevel() {
  messageLevel = nextMessageLevel(messageLevel);
  try {
    localStorage.setItem(messageLevelStorageKey(messageLevelSeatNow()), String(messageLevel));
  } catch {
    // A private window with no storage still gets the control for this session.
  }
  syncMessageLevel();
  const list = document.getElementById("roundLog");
  if (list) paintLog(list);
  // PB-451: the Log is not the only surface that carries a warning. A level change repaints the
  // crisis strip and the capital banner in place - no reload, no waiting for the next frame - so the
  // page never contradicts the setting it just announced.
  paintCrisisStrip();
  paintAlarm();
  // PB-774: the dispatch pick's marker is a level-3 surface too. The board does not run a frame loop,
  // so the level change has to repaint it or the marker would wait for the next input.
  if (room) drawMatch();
  // PB-466: the ack toasts but never enters the ring - four clicks used to add four messages and
  // push real warnings out of the 30 (PM 11872).
  say("Message level " + messageLevel + ": " + MESSAGE_LEVEL_MEANING[messageLevel] + ".", { noRing: true });
}

function noteLog(lines) {
  // PB-263: the jump badge counts lines the CURRENT level shows, not warnings the player has
  // filtered out - a hidden sighting must not read as "1 new line".
  const before = paintedLines(log, messageLevel).length;
  const added = appendLog(log, lines);
  if (!added) return;
  const shown = Math.max(0, paintedLines(log, messageLevel).length - before);
  logView.pending = pendingAfterPaint(logView, shown);
  const list = document.getElementById("roundLog");
  if (list) paintLog(list);
}

function clearCommand() {
  selected = null;
  buying = null;
  placement = null;
  pendingDestination = null;
  preview = null;
  hoverKey = "";
  refusedHover = "";
  fogSeen = null;
  fogKey = "";
  // PB-193: Escape and every other clear also disarm the door, so a bomb kept armed through a
  // refusal cannot outlive the selection that armed it.
  pendingMission = nextDoorMode(pendingMission, "cleared");
  // PB-226: the tool picker answers to the same Escape, for the same reason.
  pendingTool = null;
  // PB-296a: a picked loader is part of the armed door, so it is disarmed with it.
  pendingLoad = null;
  drawMatch();
}

// PB-324: the sentence an accepted order appends when it consumed a selection, and the clearing
// itself. One producer, so a new ack type cannot print the words and forget the act — the mission
// ack had neither, and the aircraft stayed selected with the hint still asking for a destination.
function clearSelectionSuffix() {
  const hadSelection = Boolean(selected);
  clearCommand();
  return hadSelection ? " Selection cleared." : "";
}

// PB-245 AC5: the page's half of the peacetime transfer. The server's room frame carries the state
// (both seats read `peace`), and while it is active a destination click is a transfer, not a walk.
// A war that leaves the peace clears the flag on the same frame, so the click reverts by itself.
function atPeace() {
  return Boolean(room && room.peace && room.peace.active === true);
}

function notAir(piece) {
  return Boolean(piece) && piece.kind !== "aircraft" && piece.domain !== "air";
}

// PB-296a, manual printed p.25: while a Transfer is armed on a selected aircraft, a click on a
// friendly infantry is the LOADER, not a change of selection - "the infantry within 3 spaces of the
// plane's START and entrenched". Returns true when the click was spent here (picked, cleared, or
// refused with a sentence); false means the clicked piece is no candidate at all and the click is
// the destination.
function transferLoaderPick(piece) {
  if (!piece || piece.kind !== "infantry" || piece.domain === "sea" || piece.transport === true) return false;
  if (piece.side !== (room && room.you)) return false;
  if (String(pendingLoad) === String(piece.id)) {
    pendingLoad = null;
    say("Load cleared: the next click sends an empty transfer.");
    return true;
  }
  const briefing = ((room && room.seat && room.seat.air) || []).find((plane) => plane.id === selected.id);
  const width = viewForCanvas().boardW;
  // PB-540 commit 2: the loader pick is the exe's square metric (FUN_188b_0216), the same one the
  // drop picker uses - chebyshev here would let a diagonal loader the server refuses look legal.
  const span = Math.abs(wrapX(Number(selected.x), width) - wrapX(Number(piece.x), width));
  const dx = Math.min(span, width - span);
  const dy = Math.abs(Number(selected.y) - Number(piece.y));
  const square = dx * dx + dy * dy;
  const limit = briefing && Number.isFinite(Number(briefing.loadCells)) ? Number(briefing.loadCells) : 0;
  if (briefing && briefing.carrierBased === true) {
    say("A carrier-based aircraft cannot make a loaded transfer. Pick a friendly city, base or carrier cell to fly it empty.");
    return true;
  }
  if (limit > 0 && square >= limit * limit) {
    say("That infantry is " + Math.sqrt(square).toFixed(1) + " cells from the aircraft's start; a loader must be within " + limit + ".");
    return true;
  }
  if (piece.entrenched !== true) {
    say("That infantry is not entrenched. Dig it in first, then load it.");
    return true;
  }
  pendingLoad = String(piece.id);
  say("Loaded " + pieceLabel(piece.id) + ": now pick a friendly city or base inside the restricted radius ("
    + ((briefing && briefing.restrictedReach) || "?") + " cells).");
  return true;
}

// PB-296b: the same one-slot staged door for a PARADROP - "pick the infantry, then the destination"
// (PM 9855 §4). PB-540: the pick is NOT free any more. Manual p.25 puts the loader within three
// spaces of the air unit's start point and p.22 says the infantry must be non-moving, and the exe
// tests both on this click (`FUN_188b_0216(click, plane) < 9` and the type nibble settling to 1 -
// decompiled.c:9819-9840), so the page can only OFFER an infantry that passes them; an ineligible
// one is answered with the sentence instead of being armed. The server refuses both again on its
// own, so the rule is true for any client. The metric is the exe's: SQUARED Euclidean with x-wrap
// over the board width - the same metric the transfer picker now uses (PB-540 commit 2).
function dropLoaderPick(piece) {
  if (!piece || piece.kind !== "infantry" || piece.side !== (room && room.you)) return false;
  if (String(pendingLoad) === String(piece.id)) {
    pendingLoad = null;
    say("Drop cleared: the next click sends an empty paradrop.");
    return true;
  }
  if (Array.isArray(piece.path) && piece.path.length > 0) {
    say("That infantry is moving. A paradrop needs one that is standing still.");
    return true;
  }
  const briefing = ((room && room.seat && room.seat.air) || []).find((plane) => plane.id === selected.id);
  const limit = briefing && Number.isFinite(Number(briefing.dropCells)) ? Number(briefing.dropCells) : 0;
  if (limit > 0) {
    const width = viewForCanvas().boardW;
    const span = Math.abs(wrapX(Number(selected.x), width) - wrapX(Number(piece.x), width));
    const dx = Math.min(span, width - span);
    const dy = Math.abs(Number(selected.y) - Number(piece.y));
    if (dx * dx + dy * dy >= limit * limit) {
      say("That infantry is " + Math.sqrt(dx * dx + dy * dy).toFixed(1) + " spaces from the aircraft's"
        + " start; a drop needs one within " + limit + ".");
      return true;
    }
  }
  pendingLoad = String(piece.id);
  say("Dropping " + pieceLabel(piece.id) + ": now pick a land cell inside the restricted radius that"
    + " is not an enemy city or unit.");
  return true;
}

function askRoute(cell) {
  if (!selected || !cell) return;
  // A transfer has no rounds to quote, so the hover must not offer a walk's route while the peace
  // stands: "Route: 14 rounds. Click to send the order." would be the page arguing with p.31.
  const arming = pendingDestination && String(pendingDestination) === String(selected.id);
  if (atPeace() && notAir(selected) && !arming) return;
  const key = hoverOfferKey(selected.id, cell);
  if (key === hoverKey) return;
  // PB-177: a different cell is a new offer, so the refusal marker lapses; the refused cell itself
  // stays silent - it already has its answer and the click it invites would be refused again.
  if (refusedHover && key !== refusedHover) refusedHover = "";
  hoverKey = key;
  if (!hoverOffersOrder(key, refusedHover)) return;
  send(routeRequest(selected, cell));
}

// Click a piece: it is selected and the next click is a destination. Click a cell with a
// piece selected: the order goes to the server as {op:"order",piece,to:{x,y}}.
board.addEventListener("click", (event) => {
  // The click that ends a pan is not an order: the pointer travelled past PAN_SLOP, and the
  // camera moved under it. Swallow exactly that one click.
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  // PB-145: a finished match takes no orders. room.you survives the result, so the seat guard alone
  // left the order branch and the build cursor live after the end: each click put a frame on the wire
  // for the server to refuse. This is the same click path both arms share, so one guard closes both.
  if (!room || !room.you || room.over) return;
  let cell = cellAtEvent(event, board, viewForCanvas());
  if (!cell) return;

  // PB-226: an armed tool takes this click as its target and is spent either way - a refused
  // cell clears the mode too, so one intent is never two clicks. The server answers with the
  // sentence (the refusal or the aid's own line), and the page repeats it verbatim.
  if (pendingTool) {
    const tool = pendingTool;
    pendingTool = null;
    send({ op: "tool", tool, to: { x: cell.x, y: cell.y } });
    return;
  }

  // A unit on the build cursor claims the click: the cell has to be one of the seat's own
  // sites, and the server decides whether the purchase is legal.
  if (buying) {
    // The server owns the rule for where a purchase may stand; the page sends the cell the player
    // picked and repeats the refusal in the server's own words when it comes back.
    // The cursor stays armed until a purchase actually lands: a refused cell must not cost the
    // player their place-in-mode, and buying several units in a row is the normal case.
    //
    // The click target is forgiving by T-017: within the radius the server sent with the mask, the
    // nearest legal cell (ready or unready, this domain only) takes the click. Outside it the raw
    // cell goes to the server and is refused there, so a far click is still a refusal and not a
    // silent redirect.
    const snapped = snapPlacementCell(cell, placement, viewForCanvas());
    if (snapped) cell = { x: snapped.x, y: snapped.y };
    sendOrder(buyMessage(buying, cell));
    drawMatch();
    return;
  }

  // A click selects a piece by its ICON, not by the one cell under the pointer (T-028, PB-050):
  // the same badge box the hover uses, nearest icon centre wins, and a stack at one cell cycles.
  // The point is taken in device pixels, which is the frame the badge size is drawn in.
  //
  // clickIntent decides the precedence: a click that resolves to the ALREADY selected piece is not
  // a re-selection unless it lands on that piece's own cell - it is a destination for it. Without
  // that, the selected badge's box covers its neighbours and a selected unit has no one-cell move
  // anywhere (the regression T-028 shipped and the standing move-order leg caught).
  const point = screenPoint(event);
  const intent = clickIntent(piecesOnScreen(), viewForCanvas(), point.x, point.y, {
    side: room.you,
    selectedId: selected ? selected.id : null,
    badgeMinPx: BADGE_MIN_PX * dpr(),
    cell,
    // PB-191: one whole CSS pixel of pointer error, expressed in the canvas's own pixels. A mouse
    // event reports whole CSS pixels, so a click aimed at the selected piece's own cell edge can
    // arrive a pixel short of it; without this the click resolved to the neighbour and spent a
    // round marching the unit to the cell it already stood on.
    ownCellSlop: canvasScale(),
  });
  // PB-175: at the world fit a unit's badge is wider than its cell, so a city with a garrison could
  // never be inspected - every click on it resolved to the piece, and PB-163's site line only ran
  // when nothing was selected. The rule is a CYCLE, and it is chosen over "the city wins the first
  // click" because that would take the unit's own click away (PB-143):
  //   1st click on a friendly city cell: selects the unit exactly as before;
  //   2nd click on that same cell with that same unit still selected: says the city's own inspect
  //   line (Ready / "Unready - ready at round N") and keeps the unit selected.
  // The cell test is the piece's own cell, not the badge box, so a click on a neighbouring cell is
  // still a move order at every zoom (PB-146).
  if (intent && intent.kind === "piece") {
    // PB-296a / PB-296b: an armed transfer or drop owns this click - the loader first, then the
    // destination (p.25).
    if ((pendingMission === "transfer" || pendingMission === "drop") && selected && !notAir(selected) &&
      String(intent.piece.id) !== String(selected.id)) {
      const armed = pendingMission;
      const picked = armed === "transfer" ? transferLoaderPick(intent.piece) : dropLoaderPick(intent.piece);
      if (picked) return;
      const order = missionMessage(selected, armed, { x: intent.piece.x, y: intent.piece.y });
      if (order && pendingLoad) order.to.load = pendingLoad;
      pendingLoad = null;
      if (order) sendOrder(order);
      pendingMission = nextDoorMode(pendingMission, "sent");
      return;
    }
    // PB-191: the site is looked up on the PIECE's own cell, not on the floored cell the event
    // produced. Once clickIntent has said "this piece" the click is the piece's own cell by
    // definition (the own-cell rule is the only branch that returns the selected piece), and the
    // floored cell can be one cell over by the pointer's own pixel error - re-testing it here is
    // what made a corner click reselect instead of naming the city it stands on.
    // PB-245b (manual printed p.31): "To give a unit a destination, select it twice, then select
    // its destination." At peace the SECOND select of the same piece arms the destination, and it
    // takes precedence over the PB-175 city-inspect cycle: p.31 names this gesture for the cold war,
    // and a player who wants the city line can clear the selection (or click a city with nothing
    // selected) - the inspect path is a remake convenience, the destination is the manual's rule.
    // Aircraft are excluded on the page as well as on the server: "Air missions cannot be
    // predetermined."
    if (atPeace() && selected && notAir(intent.piece) && String(intent.piece.id) === String(selected.id)) {
      pendingDestination = String(selected.id);
      pendingMission = nextDoorMode(pendingMission, "cleared");
      preview = null;
      hoverKey = "";
      drawMatch();
      say("Destination mode: click the cell this unit should move to the moment war begins. It may be outside friendly territory. Escape cancels.");
      return;
    }
    // PB-843: an armed destination takes this click even when the pointer resolved to another
    // unit's badge. The manual's gesture is "select it twice, then select its destination"
    // (p.31) and the destination is the CELL under the pointer - "destinations do not have to be
    // within friendly territory", so a cell beside or under a neighbour is still the armed unit's
    // destination. At world fit a badge is wider than its cell, so a click two cells out landed
    // inside the neighbour's box and this branch re-selected the neighbour and cleared the arm
    // with nothing on the wire: the order died in silence, which is the card's defect. The armed
    // unit's own cell keeps the doors above and below it (PB-175 inspect, PB-191 re-select), so
    // nothing that already worked changes; Escape and any other door still clear the slot.
    if (pendingDestination && selected && String(pendingDestination) === String(selected.id)
      && atPeace() && notAir(selected)
      && !(wrapX(Number(selected.x), BOARD_W) === wrapX(Number(cell.x), BOARD_W)
        && Number(selected.y) === Number(cell.y))) {
      const dest = destinationMessage(selected, cell);
      pendingDestination = null;
      if (dest) sendOrder(dest);
      return;
    }
    // PB-844: at peace a selected ground unit's neighbour click is a transfer to the cell under the
    // pointer (manual p.31: "Simply select the unit once, then select its new location"), and at the
    // world fit a badge is wider than its cell (PB-175's own geometry), so a click on an EMPTY cell
    // beside the unit resolved to the neighbour's badge and re-selected it with nothing on the wire -
    // the same silence PB-843 removed for armed destinations. The pointer's own cell is the
    // destination: when it holds no piece, the click is a transfer to it. A cell that holds a piece
    // keeps the re-select below (T-030 AC2: clicking a friend selects that friend), the selected
    // unit's own cell keeps the doors above (PB-175 inspect, PB-191 re-select, PB-245b arming),
    // aircraft keep the mission branch, and the war keeps the walk. The server owns every refusal -
    // water, wasteland, neutral or enemy ground, an occupied cell.
    if (selected && atPeace() && notAir(selected)
      && String(intent.piece.id) !== String(selected.id)
      && !(wrapX(Number(selected.x), BOARD_W) === wrapX(Number(cell.x), BOARD_W)
        && Number(selected.y) === Number(cell.y))
      && !piecesOnScreen().some((piece) => wrapX(Number(piece.x), BOARD_W) === wrapX(Number(cell.x), BOARD_W)
        && Number(piece.y) === Number(cell.y))) {
      const transfer = transferMessage(selected, cell);
      if (transfer) sendOrder(transfer);
      return;
    }
    const reclickSite = selected && String(intent.piece.id) === String(selected.id)
      ? siteUnderPiece(room.sites, intent.piece,
        { x: Number(intent.piece.x), y: Number(intent.piece.y) }, viewForCanvas().boardW)
      : null;
    if (reclickSite) {
      say(siteInspectText(reclickSite, room.round));
      return;
    }
    selected = intent.piece;
    pendingDestination = null;
    preview = null;
    refusedHover = "";
    hoverKey = selected.id + ":" + selected.x + "," + selected.y;
    // Selecting a piece does not move the camera. It used to centre a zoomed view on the piece,
    // which read as the map jumping under the click that made the selection (T-007 AC10).
    //
    // The toast names the piece now: it used to say "Select one of your pieces" AFTER a selection,
    // while the board note named the selected route, and the two lines disagreed (PB-053, T-030).
    say(selectionToast(selected));
    startSelectionPulse();
    drawMatch();
    return;
  }
  if (!selected) {
    // PB-163: outside Buy mode a click on a city names it and its readiness, read from the site
    // record the server sent. Nothing is bought here: the buy arm above is the only path that
    // sends a buy, so an inspect click on a ready city costs no money.
    const site = siteAtCell(room.sites, cell);
    if (site) {
      say(siteInspectText(site, room.round));
      return;
    }
    say(PICK_HINT);
    return;
  }
  // An aircraft is flown, not walked: the cell the player clicks is the strike's target, and the
  // plane's own cell stays its base. Without this the only aim the page had was the plane's base
  // cell, where no enemy ever stands (T-003 hand check 4).
  if (selected.kind === "aircraft" || selected.domain === "air") {
    const mode = pendingMission === "transfer" || pendingMission === "bomb" || pendingMission === "drop"
      ? pendingMission
      : "strike";
    // PB-178 + PB-188: a mission's target must lie inside the restricted air radius (manual p.25),
    // and the circle belongs to the air layer, not to the Bomb button: a strike is a mission too.
    // Refused here, with the circle named, so the click never becomes an order at all - the
    // server would refuse it too, but a refusal the player can see before the wire is the point.
    if (mode === "bomb" || mode === "strike") {
      const briefing = ((room && room.seat && room.seat.air) || []).find((plane) => plane.id === selected.id);
      const refusal = briefing
        ? restrictedTargetRefusal(selected, cell, briefing.restrictedReach, briefing.reach, BOARD_W, mode)
        : null;
      if (refusal) {
        say(refusal);
        // PB-177 item 4: same re-derive as a refusal from the server - the refused cell offers no
        // order and no route on the board note, so the toast and the note cannot disagree about an
        // order that never went.
        refusedHover = hoverOfferKey(selected.id, cell);
        dropHover();
        // PB-193: a refusal keeps the door armed for the order it refused - a bombing run is not a
        // strike, and the player has not asked for one.
        pendingMission = nextDoorMode(pendingMission, "refused");
        return;
      }
    }
    // PB-296a: the loader was picked by its own click (transferLoaderPick); this click is the
    // destination, and it spends the load. A carrier-based plane's refusal comes from the server.
    const mission = missionMessage(selected, mode, cell);
    if (mission && pendingLoad && (mode === "transfer" || mode === "drop")) mission.to.load = pendingLoad;
    // The destination click spends the load, whatever the order turns out to be.
    pendingLoad = null;
    if (mission) sendOrder(mission);
    // Back to the everyday meaning of a click on an aircraft's map.
    pendingMission = nextDoorMode(pendingMission, "sent");
    return;
  }
  // PB-245 AC5: at peace this click is a transfer - instant, no round cost, nothing unready
  // (manual printed p.31). Its refusals come back as the server's own sentences.
  // PB-245b: an armed starting destination takes this click. It is not a transfer and not a walk:
  // the server stores the cell on the piece and nothing is queued until the war begins.
  const arming = pendingDestination && String(pendingDestination) === String(selected.id);
  const message = arming && atPeace() && notAir(selected)
    ? destinationMessage(selected, cell)
    : atPeace() && notAir(selected) ? transferMessage(selected, cell) : orderMessage(selected, cell);
  if (arming) pendingDestination = null;
  // PB-191: the page never sends a march to the cell the piece already stands on. The own-cell
  // rule in clickIntent decides the click, so this is the last guard on the wire: a resolved
  // destination equal to the piece's own cell is the cell's own inspect/re-select, and the server
  // refuses the order anyway ("That piece is already on that cell."). The wrap is the seam's.
  if (selected && message && wrapX(Number(selected.x), BOARD_W) === wrapX(Number(cell.x), BOARD_W)
    && Number(selected.y) === Number(cell.y)) {
    const site = siteUnderPiece(room.sites, selected, cell, BOARD_W);
    if (site) {
      say(siteInspectText(site, room.round));
      return;
    }
    say(selectionToast(selected));
    return;
  }
  if (message) sendOrder(message);
});

// Hover names the unit under the pointer: type and strength, or the whole stack when a footprint
// holds several (T-014 AC6). It is a DOM tip rather than a board note because the note is where a
// refusal and a route plan speak, and a hover must not overwrite either.
const badgeTip = document.getElementById("badgeTip");

function hideBadgeTip() {
  clearHoverBlink();
  if (hoverPiece) {
    hoverPiece = null;
    drawMatch();
  }
  if (!badgeTip) return;
  badgeTip.classList.add("hidden");
}

function hoverBadge(event) {
  if (!badgeTip) return false;
  // PB-224: a satellite is hoverable and selectable like any other badge.
  const pieces = piecesOnScreen();
  if (!pieces.length) { hideBadgeTip(); return false; }
  const view = viewForCanvas();
  const at = screenPoint(event);
  const group = badgeAt(pieces, view, at.x, at.y, { badgeMinPx: BADGE_MIN_PX * dpr() });
  if (!group) { hideBadgeTip(); return false; }
  // PB-272: the hovered unit's route follows the badge, and only a change of unit repaints the board.
  if ((group.top && group.top.id) !== (hoverPiece && hoverPiece.id)) {
    hoverPiece = group.top || null;
    drawMatch();
  }
  const text = badgeHoverText(group);
  if (!text) { hideBadgeTip(); return false; }
  // PB-443: a unit under orders gets the blinking "Unit Path" while the pointer stays on it.
  if (unitPathStatus(group.top, Date.now(), { reducedMotion: REDUCED_MOTION })) armHoverBlink();
  else clearHoverBlink();
  if (badgeTip.textContent !== text) badgeTip.textContent = text;
  badgeTip.classList.remove("hidden");
  const stage = document.getElementById("mapStage");
  const rect = stage ? stage.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  const width = badgeTip.offsetWidth || 160;
  const height = badgeTip.offsetHeight || 18;
  const left = Math.max(4, Math.min(rect.width - width - 6, event.clientX - rect.left + 12));
  const top = Math.max(4, event.clientY - rect.top - height - 10);
  badgeTip.style.left = Math.round(left) + "px";
  badgeTip.style.top = Math.round(top) + "px";
  return true;
}

// ---- PB-375: the held-pointer site line (manual L485) ---------------------------------------
// Holding the pointer over a city, base or oil field for about 300 ms shows ONE line: name, kind,
// nation and holder. A unit under the pointer keeps its own tip and shows nothing extra (the
// unit hover is unchanged); an empty cell shows nothing. The text is a pure function in
// command.mjs (siteHoverLine), so the suite pins the words without a DOM.
const SITE_TIP_DWELL = 300;
const siteTip = document.getElementById("siteTip");
let siteTipTimer = 0;
let siteTipKey = "";

function hideSiteTip() {
  if (siteTipTimer) { clearTimeout(siteTipTimer); siteTipTimer = 0; }
  siteTipKey = "";
  if (siteTip) siteTip.classList.add("hidden");
}

// Same box rule as the badge tip: it lives inside #mapStage and is clamped to it, so it can
// never sit over the header or the status line at any window size (PB-375 AC5).
function placeSiteTip(text, clientX, clientY) {
  if (!siteTip) return;
  if (siteTip.textContent !== text) siteTip.textContent = text;
  siteTip.classList.remove("hidden");
  const stage = document.getElementById("mapStage");
  const rect = stage ? stage.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  const width = siteTip.offsetWidth || 180;
  const height = siteTip.offsetHeight || 18;
  const left = Math.max(4, Math.min(Math.max(4, rect.width - width - 6), clientX - rect.left + 12));
  const top = Math.max(4, Math.min(Math.max(4, rect.height - height - 4), clientY - rect.top - height - 10));
  siteTip.style.left = Math.round(left) + "px";
  siteTip.style.top = Math.round(top) + "px";
}

function hoverSite(event, cell, overUnit) {
  const site = !overUnit && room && cell ? siteAtCell(room.sites, cell) : null;
  if (!site) { hideSiteTip(); return; }
  const key = String(site.id);
  // The same site under a moving pointer: the countdown or the standing line stays; only the
  // text is refreshed, so a capture that lands mid-hover is not repeated stale.
  if (siteTipKey === key) {
    if (siteTip && !siteTip.classList.contains("hidden")) {
      const text = siteHoverLine(site, room && room.you, room && room.countries);
      if (text && siteTip.textContent !== text) siteTip.textContent = text;
    }
    return;
  }
  hideSiteTip();
  siteTipKey = key;
  const atX = event.clientX;
  const atY = event.clientY;
  siteTipTimer = setTimeout(() => {
    siteTipTimer = 0;
    const again = room && siteAtCell(room.sites, cell);
    const text = again ? siteHoverLine(again, room && room.you, room && room.countries) : "";
    if (!text) { hideSiteTip(); return; }
    placeSiteTip(text, atX, atY);
  }, SITE_TIP_DWELL);
}

board.addEventListener("mousemove", (event) => {
  // A pan is not a hover: while the pointer is down the badge tip and the route preview stay put.
  if (panFrom) return;
  const overUnit = hoverBadge(event);
  const cell = room ? cellAtEvent(event, board, viewForCanvas()) : null;
  // PB-375: the site line follows the same pointer, behind its own dwell and never over a unit.
  hoverSite(event, cell, overUnit);
  const moved = cell
    ? !pointerCell || pointerCell.x !== cell.x || pointerCell.y !== cell.y
    : Boolean(pointerCell);
  if (moved) {
    pointerCell = cell ? { x: cell.x, y: cell.y } : null;
    renderDebug();
  }
  if (!room || !room.you || !selected || !cell) return;
  askRoute(cell);
});

board.addEventListener("mouseleave", () => {
  hideBadgeTip();
  hideSiteTip();
  if (pointerCell) {
    pointerCell = null;
    renderDebug();
  }
  if (!preview) return;
  preview = null;
  hoverKey = "";
  drawMatch();
});

// --- camera: wheel zooms about the cursor, right-drag pans, arrows nudge -------------------
// At 2x a piece is about four pixels, so the board is unreadable without this. Zoom is whole
// cells and the X pan may run past the edge: the painter tiles the board across the seam.
function screenPoint(event) {
  const rect = board.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (board.width / Math.max(1, rect.width)),
    y: (event.clientY - rect.top) * (board.height / Math.max(1, rect.height)),
  };
}

// PB-148: a wheel GESTURE belongs to the surface it began on. The browser hit-tests every notch
// separately, so a reader who scrolls the round-log list and lets the pointer drift a few pixels
// past the panel's border was scrolling the panel and zooming the camera in one continuous gesture
// (PB-135 AC6). Latch the surface at the first notch and hold it until the notches stop: a gesture
// that starts on a panel stays with that panel, a gesture that starts on the map keeps zooming, and
// neither one also drives the other when the pointer wanders across the border mid-gesture.
const WHEEL_GESTURE_GAP = 250; // ms without a notch that ends a gesture
let wheelGesture = { surface: "", at: -Infinity, scroller: null };

// The last notch, as this page saw it: which element it was hit-tested against, its client point,
// and the surface the gesture latched to. The debug window prints it (PB-148) so a hand check that
// sees the camera move can read whether the notch targeted the canvas or a panel.
let lastWheel = null;

function wheelTargetName(node) {
  if (!(node instanceof Element)) return "?";
  return node.id || node.tagName;
}

function wheelScroller(node) {
  let el = node instanceof Element ? node : null;
  while (el && el !== document.documentElement) {
    const overflowY = getComputedStyle(el).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight + 1) return el;
    el = el.parentElement;
  }
  return null;
}

// The panel keeps its own scroll when the pointer has drifted onto the map: the event no longer
// targets the panel, so the browser will not scroll it for us and the page must do it here.
function scrollLatchedPanel(event) {
  const scroller = wheelGesture.scroller;
  if (!scroller) return;
  const perUnit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1;
  scroller.scrollTop += event.deltaY * perUnit;
}

function zoomAtCursor(event) {
  const at = screenPoint(event);
  userCamera = true;
  camera = zoomAt(viewForCanvas(), event.deltaY < 0 ? 1.25 : 0.8, at.x, at.y);
  drawMatch();
}

window.addEventListener("wheel", (event) => {
  if (!room) return; // the lobby has no camera to zoom and no panel to latch
  const onBoard = event.target instanceof Element && Boolean(event.target.closest("#board"));
  const now = event.timeStamp;
  if (!(now - wheelGesture.at < WHEEL_GESTURE_GAP)) {
    wheelGesture = onBoard
      ? { surface: "board", at: now, scroller: null }
      : { surface: "panel", at: now, scroller: wheelScroller(event.target) };
  }
  wheelGesture.at = now;
  lastWheel = {
    target: wheelTargetName(event.target),
    x: event.clientX,
    y: event.clientY,
    surface: wheelGesture.surface,
  };
  renderDebug();
  if (wheelGesture.surface === "board") {
    event.preventDefault(); // a map gesture never scrolls a panel it drifts over
    zoomAtCursor(event);
    return;
  }
  if (onBoard) {
    // Latched to the panel. The notch is still the panel's scroll, not a zoom, even though the
    // pointer is over the canvas now.
    event.preventDefault();
    scrollLatchedPanel(event);
  }
}, { passive: false, capture: true });

// A drag pans: primary, middle or right button. The primary button is the only one a trackpad
// offers, which is why "right-drag" existed in code and no drag panned in a hand-check (PB-083).
// A click is still a click - the pan only starts once the pointer has travelled PAN_SLOP device
// pixels - and the click that follows a pan is swallowed, so aiming a unit is never also a pan.
const PAN_SLOP = 4;
let panFrom = null;
let panTravel = 0;
let panButton = -1;
let suppressClick = false;
// PB-145: the over frame clears the command state once, not on every frame the result re-renders.
let overCleared = false;

// CSS pixels to canvas (device) pixels. The camera is in device pixels, so a drag measured in
// client coordinates has to be scaled or the map lags the cursor by the device pixel ratio:
// at dpr 2 a 120 px drag moved the camera 120 device px, i.e. 60 CSS px on screen.
function canvasScale() {
  const rect = board.getBoundingClientRect();
  return board.width / Math.max(1, rect.width);
}

board.addEventListener("contextmenu", (event) => event.preventDefault());
board.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
  panFrom = { x: event.clientX, y: event.clientY };
  panTravel = 0;
  panButton = event.button;
  suppressClick = false;
  if (event.button !== 0) event.preventDefault();
  board.setPointerCapture?.(event.pointerId);
});
board.addEventListener("pointermove", (event) => {
  if (!panFrom) return;
  const dx = event.clientX - panFrom.x;
  const dy = event.clientY - panFrom.y;
  panTravel += Math.abs(dx) + Math.abs(dy);
  if (panTravel < PAN_SLOP) return;
  userCamera = true;
  const ratio = canvasScale();
  camera = panBy(viewForCanvas(), dx * ratio, dy * ratio);
  panFrom = { x: event.clientX, y: event.clientY };
  drawMatch();
});
board.addEventListener("pointerup", (event) => {
  const travelled = panTravel;
  const button = panButton;
  panFrom = null;
  panTravel = 0;
  panButton = -1;
  // One travel test for every button: past the slop it was a pan (swallow the click that
  // follows), under it, the primary button's click runs the normal select/order path and a
  // right-click that stayed put clears the selection (T-030 AC3).
  if (travelled >= PAN_SLOP) {
    suppressClick = true;
    return;
  }
  if (event && button === 2 && travelled < PAN_SLOP && selected) {
    clearCommand();
    say("Selection cleared.");
  }
});
window.addEventListener("keydown", (event) => {
  // Typing a name or a password is not a command: the shortcuts only apply away from the gate's
  // fields.
  const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : "";
  if (tag === "input" || tag === "select" || tag === "textarea") return;
  // Ctrl+V is the original's Alternate Function for the oil columns (Monitor Four, manual p.27):
  // it swaps the readout to the other side. Resist the browser's paste gesture here.
  if (event.ctrlKey && !event.altKey && !event.metaKey && (event.key === "v" || event.key === "V")) {
    event.preventDefault();
    toggleOilAlternate();
    return;
  }
  // PB-274: Alt+1..9 stores the view under that number, the number alone recalls it (manual p.33).
  // The classifier claims digits only, so `0` (Fit) and every letter below still fall through to
  // their own branches — this sits ahead of them because it is the only modifier gesture here.
  const macroKey = macroKeyAction(event);
  if (macroKey) {
    event.preventDefault();
    if (macroKey.type === "store") storeMacro(macroKey.id);
    else recallMacro(macroKey.id);
    return;
  }
  const view = viewForCanvas();
  const step = 8 * view.scale;
  const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
  // Escape is the way out of a dialogue, which is what the original's Buy Units menu did too.
  // PB-205: the Save and Resume panels are their own overlays, so they are asked first.
  if (event.key === "Escape") {
    if (savePanel && !savePanel.classList.contains("hidden")) {
      closeSavePanel();
      return;
    }
    if (slotsPanel && !slotsPanel.classList.contains("hidden")) {
      closeSlotsPanel();
      return;
    }
  }
  if (event.key === "Escape" && openDialogId) {
    closeDialog();
    return;
  }
  // PB-226: an armed tool picker is a mode, and Escape disarms it. It sits ahead of the build
  // cursor because arming a tool clears the cursor: the player's Escape is for the mode on screen.
  if (event.key === "Escape" && pendingTool) {
    const off = TOOL_PICK_OFF[pendingTool] || "Tool off.";
    clearCommand();
    say(off);
    return;
  }
  // PB-047: an armed purchase is a mode, and Escape gets out of it even with no dialogue open.
  // Before this, the only way off the build cursor was to open the Buy menu again and close it.
  if (event.key === "Escape" && buying) {
    clearCommand();
    say("Build cursor off.");
    return;
  }
  // T-030 AC3: Escape clears a selection, and clearing is not an order. It is the same handler
  // that closes a dialogue and drops the build cursor, so PB-047 and this close together.
  if (event.key === "Escape" && selected) {
    clearCommand();
    say("Selection cleared.");
    return;
  }
  if (event.key === "b" || event.key === "B") return openDialog("buy");
  if (event.key === "e" || event.key === "E") return openDialog("economy");
  if (event.key === "p" || event.key === "P") return cycleViewMode();
  // Manual p.12: "Press Satellite." One key, straight to the orbital view (PB-224 AC5).
  if (event.key === "s" || event.key === "S") {
    return setViewMode(viewMode === "satellites" ? "terrain" : "satellites");
  }
  if (event.key === "t" || event.key === "T") return cycleTheme();
  if (event.key === "+" || event.key === "=") return zoomStep(1);
  if (event.key === "-" || event.key === "_") return zoomStep(-1);
  if (event.key === "0") return refit();
  if (event.key === "f" || event.key === "F") return setFollow(!following);
  // Manual p.32, Menu Command Summary: "each unit's path is shown as a line on the screen (this works
  // in zoom as well)". `d` is free at this sha (PB-272; frodo 9653 §1 re-measured it).
  if (event.key === "d" || event.key === "D") return toggleShowPaths();
  // PB-846: the manual's other display command (p.21, "press Show Destinations or hold the cursor
  // over the unit in question"). `v` is free at this sha — the Ctrl+V oil alternate above returns
  // first, and the Destinations row reaches the same toggle while a field has focus. Which key the
  // original used is UNVERIFIED; `v` is this port's choice. DOSBox check owed.
  if (event.key === "v" || event.key === "V") return toggleShowDestinations();
  const move = moves[event.key];
  if (!move) return;
  event.preventDefault();
  camera = panBy(view, move[0], move[1]);
  drawMatch();
});

// The theme control is on screen before the first frame of a match: the saved preference (or the
// dark tactical default) has to be named in the button, not only applied to the canvas.
paintThemeControl();

// PB-289: a window resize is the SAME viewport change as a band row arriving or a panel taking
// height, so it goes through sizeCanvas - whose keeping branch is PB-280's centre-cell inverse -
// and repaints. refit() stays the Fit control (key 0, the Fit button): it is the only path that
// clears userCamera, so a resize can no longer discard a zoomed or recalled camera. A viewport the
// player never touched still lands on the whole-world fit, because sizeCanvas' !userCamera branch
// fits. What fails if this is reverted to refit-on-resize: a macro recalled at 1280x800 and then
// resized to 1024x768 drops from zoom 18 to the 2-3 px whole-world fit (PB-281's page leg stores
// and recalls at one viewport and never resizes, which is why it stayed green through the bug).
function resizeViewport() {
  if (!userCamera) return refit();
  // The span the player was looking at is read BEFORE the box is rebuilt: once sizeCanvas has run,
  // the camera's own viewW is the SMALLER canvas, and a cap against that would always pass.
  const was = camera;
  sizeCanvas();
  // A window that got smaller may no longer hold that span, so PB-281's rule caps the zoom here -
  // the resize keeps the view, not just the point. (sizeCanvas' own PB-280 branch has already kept
  // the camera for the stage-change path; this overwrites it with the span-preserving one.)
  const fit = fitViewport(board.width, board.height, boardPayload.width || 320, boardPayload.height || 136, 64);
  camera = keepSpanCamera(was, fit);
  drawMatch();
}

window.addEventListener("resize", () => {
  resizeViewport();
  seatFootLines();
  // PB-323b: the readout's tier is chosen against the row's own budget, so a window that narrows
  // below the painted line steps it down without waiting for the next room frame.
  if (room) paintStripInfo(room);
});

// PB-173: the strip's clock word goes in a slot of its own (see .stripinfo .phase in app.css), so
// the painter builds the line out of nodes instead of assigning one string. textContent throughout —
// these are room fields, and a name is not markup.
function paintStripPieces(info, pieces) {
  info.textContent = "";
  pieces.forEach((piece, i) => {
    if (i) info.appendChild(document.createTextNode(" \u00b7 "));
    if (piece.phase) {
      const slot = document.createElement("span");
      slot.className = "phase";
      slot.textContent = piece.text;
      info.appendChild(slot);
    } else {
      info.appendChild(document.createTextNode(piece.text));
    }
  });
}

// PB-323b: both fit arms in one place, because the integer one alone can pass a 1.2 px overflow
// (clientWidth rounds while the Range ceils — measured on the Concealed line at 1024).
function stripFits(info) {
  if (!info || info.scrollWidth > info.clientWidth + 1) return false;
  const range = document.createRange();
  range.selectNodeContents(info);
  const text = range.getBoundingClientRect();
  const box = info.getBoundingClientRect();
  const cs = getComputedStyle(info);
  const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  return text.right <= box.right + 0.5 && text.width <= box.width - pad + 0.5;
}

// PB-323b: the row's budget is smaller than the widest sentence the strip can print — the 1986
// cold-war line is 319 px of text in a 269 px box at 1024x768. So paint the ruled form, and while the
// box still clips (both arms), step down shell.mjs' suffix-only ladder. The round number, era, side
// and clock word are on every tier; what gives way is the peace copy or the winner's capital detail.
// The full sentence stays in the title so nothing is lost to the reader. One read per paint in the
// common case (no overflow).
function paintStripInfo(room) {
  const info = document.getElementById("stripInfo");
  if (!info) return;
  if (!room) {
    info.textContent = "";
    info.removeAttribute("title");
    return;
  }
  for (let tier = 0; tier <= STRIP_TIER_MAX; tier += 1) {
    paintStripPieces(info, stripInfoParts(room, { width: window.innerWidth, tier }));
    if (stripFits(info)) break;
  }
  info.title = stripInfo(room);
}

// PB-317 (manual p.35 l.1119-1120, l.1133-1135): Show Common is a view of the war that hides most of
// the enemy AND most of your own army, and its toggle lives inside the War dialogue. A player who
// closes that panel had nothing on screen saying why the map was thin. The mode gets a readout of
// its own in the footer's fixed slot: the word when the mode is on, nothing when it is off. The
// slot's box comes from the stylesheet, so this function only ever writes text - it cannot move it.
// The server is the authority (`room.showCommon.on`, absent in Normal); the page never infers it.
function paintModeFlag(room) {
  const slot = document.getElementById("modeFlag");
  if (!slot) return;
  const on = Boolean(room && room.showCommon && room.showCommon.on);
  slot.textContent = on ? "Show Common" : "";
}

document.getElementById("camIn")?.addEventListener("click", () => zoomStep(1));
document.getElementById("camOut")?.addEventListener("click", () => zoomStep(-1));
document.getElementById("camFit")?.addEventListener("click", () => refit());
document.getElementById("viewToggle")?.addEventListener("click", () => cycleViewMode());
document.getElementById("camFollow")?.addEventListener("click", () => setFollow(!following));
document.getElementById("themeToggle")?.addEventListener("click", () => cycleTheme());

async function loadBoard() {
  // A board fetch that loses a race with server startup used to leave the page on the schematic for
  // the rest of its life. Try twice before believing the extract is really absent.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("/api/board", { credentials: "same-origin" });
      const payload = await res.json();
      if (payload && typeof payload === "object") {
        boardPayload = payload;
        // PB-125: the pre-room frame draws the lobby's SELECTED era's capitals, so the payload
        // carries the year on show. render.mjs prefers room.era once a match exists.
        boardPayload.era = eraSelect ? String(eraSelect.value || "") : "";
        if (payload.source !== "missing") break;
      }
    } catch (err) {
      boardPayload = { ...boardPayload, source: "missing", cells: null };
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 800));
  }
  drawMatch();
}

// PB-427: the debug window is a support tool, not player furniture. It stays on the signed-out
// gate (PB-340 (c) pins that: a landing with no session still gets the wire) and it is removed the
// moment a session exists, unless the page was opened with ?debug=1 - the one door field support
// and the live leg use. The markup ships the toggle hidden, so a signed-in player's first paint
// has no debug control to flash and none to read; `me` is what decides, like the account line.
const DEBUG_ARMED = (() => {
  try {
    return new URLSearchParams(location.search).get("debug") === "1";
  } catch {
    return false;
  }
})();

function applyDebugControl() {
  // PB-449: the door is ?debug=1 and NOTHING else. PB-427 kept the control on the signed-out gate,
  // and that is the "Debug" button the PM saw on the public landing page; the panel is a support
  // tool, so a public visitor gets neither the control nor its word. The markup ships neither text
  // nor title - this function writes both when the door is open and clears them when it is not.
  const allowed = DEBUG_ARMED;
  const button = document.getElementById("debugToggle");
  const panel = document.getElementById("debugPanel");
  if (button) {
    if (allowed) {
      button.textContent = "Debug";
      button.setAttribute("title", "Open the debug window");
      button.setAttribute("aria-label", "Open the debug window");
    } else {
      button.textContent = "";
      button.removeAttribute("title");
      button.removeAttribute("aria-label");
    }
    button.classList.toggle("hidden", !allowed);
  }
  if (allowed) return;
  // Not allowed: close the panel WITHOUT writing storage, so a QA session's open preference is
  // still there for the armed page it belongs to.
  debugOpen = false;
  if (panel) panel.classList.add("hidden");
  if (button) button.setAttribute("aria-expanded", "false");
}

function renderAccount() {
  account.textContent = "";
  // PB-314: the disclosure is a session control, so it follows the same fact the account line does.
  // Static markup ships it hidden; this covers first paint after a session check, sign-in and
  // sign-out with no reload. Inside a match app.css:591 still hides it — unchanged.
  passwordBox.classList.toggle("hidden", !me);
  applyDebugControl();
  if (!me) return;
  // PB-187b: the handle lives in its own span so the ellipsis can only eat the name. While the
  // name and the Sign out button shared one clipping box, a long handle clipped the button itself.
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = me;
  account.append(who);
  const button = document.createElement("button");
  button.className = "ghost";
  button.type = "button";
  button.textContent = "Sign out";
  // PB-181b: at <=1100 px only the handle is hidden (web/public/app.css), so the name a player
  // would otherwise read in the strip is still one hover away instead of gone with the cluster.
  button.title = me + " — Sign out";
  button.addEventListener("click", signOut);
  account.append(button);
}

function renderPeople() {
  people.textContent = "";
  const launch = document.querySelector("#launch");
  for (const user of users) {
    if (user.username === me) continue;
    const row = document.createElement("li");
    row.className = "person";
    const name = document.createElement("span");
    name.textContent = user.username;
    if (user.busy) name.className = "busy";
    row.append(name);
    if (!user.busy && !room) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Invite";
      button.addEventListener("click", () => {
        const fields = new FormData(launch);
        send({ op: "invite", user: user.username, era: fields.get("era"), side: fields.get("side") });
      });
      row.append(button);
    }
    people.append(row);
  }
  if (!people.childElementCount) {
    const empty = document.createElement("li");
    empty.className = "fine";
    empty.textContent = "Nobody else is online.";
    people.append(empty);
  }
}

function renderInvites() {
  invites.textContent = "";
  for (const invite of pending) {
    if (invite.to !== me) continue;
    const row = document.createElement("div");
    row.className = "invite";
    const text = document.createElement("span");
    // PB-584: a handover offer is not a new-war invite. It names the war it would join by era and
    // the round it stands at, and it never carries a piece or a purse.
    text.textContent = invite.handover
      ? invite.from + " wants you to take the computer's side in the " + eraName(invite.era) +
        " war, round " + invite.handover.round + "."
      : invite.from + " invited you. " + eraName(invite.era) + ".";
    row.append(text);
    const yes = document.createElement("button");
    yes.type = "button";
    yes.textContent = "Accept";
    yes.addEventListener("click", () => send({ op: "answer", id: invite.id, accept: true }));
    const no = document.createElement("button");
    no.type = "button";
    no.className = "ghost";
    no.textContent = "Decline";
    no.addEventListener("click", () => {
      pending = pending.filter((item) => item.id !== invite.id);
      send({ op: "answer", id: invite.id, accept: false });
      renderInvites();
    });
    row.append(yes, no);
    invites.append(row);
  }
}

// The shell changes shape the moment there is a match: the masthead becomes one narrow strip and
// the map takes the window. The class on <body> is the whole switch; the stylesheet does the rest.
// A shell change moves the map's box, so the camera is refitted - but only on the transition, or
// every delta would throw away a camera the player set up.
// Play/Pause, Resign, New and Quit. The clock button mirrors the room's own state, so it cannot say
// "pause" while the server is running the clock. The three game commands are destructive, so each
// asks once before sending.
const clockBtn = document.getElementById("clockBtn");
const resignBtn = document.getElementById("resignBtn");
const newBtn = document.getElementById("newBtn");
const quitBtn = document.getElementById("quitBtn");
const speedDown = document.getElementById("speedDown");
const speedUp = document.getElementById("speedUp");
const speedReadout = document.getElementById("speedReadout");

// The speed the server says the room is at (manual p.34-35). The readout shows the room's number,
// never a local counter: the other seat can change it, and a control that disagrees with the clock
// is worse than no control.
function roomSpeed() {
  const value = Number(room && room.speed);
  return Number.isFinite(value) ? value : 1;
}

// PB-164: the speed pair and the hold button are two different things, and the header has to say
// so. A held clock is paused; speed 0 is a pause the number itself carries (Manual p.34-35). The
// defect the card names - "- does nothing while paused" - was read off a header that showed a bare
// "Speed 1" over a paused board, with both arrows live but no sentence saying a step still applies.
// So: the readout names the hold, the arrows keep working at a hold (the server applies the step
// and the clock stays held), and each arrow's title says what it will do and why it is disabled at
// an end of the range. The readout stays within the fixed slot's longest string ("Speed 0 ·
// paused"): "· held" is shorter, so the strip's geometry - measured by the e2e row leg - does not
// move.
function roomHeld() {
  return Boolean(room) && !room.over && String(room.clock || "running") !== "running";
}

function syncSpeed() {
  const speed = roomSpeed();
  // PB-304: a layout sandbox is not a held war, so the header must not read "· held" there
  // (frodo 10033, pm 10035). The suffix slot is unchanged in a match, which is what the
  // strip's fixed height depends on.
  const held = roomHeld() && !inLayout();
  if (speedReadout) {
    const suffix = speed === 0 ? " \u00b7 paused" : held ? " \u00b7 held" : "";
    speedReadout.textContent = "Speed " + speed + suffix;
  }
  if (speedDown) speedDown.disabled = !room || speed <= 0;
  if (speedUp) speedUp.disabled = !room || speed >= 6;
  if (speedDown) {
    speedDown.title = !room || speed <= 0
      ? "Slower (speed -): already at 0, the slowest. Press + to raise it."
      : held
        ? "Slower (speed -): applies now, and is the speed it runs at when you press Play"
        : "Slower (speed -)";
  }
  if (speedUp) {
    speedUp.title = !room || speed >= 6
      ? "Faster (speed +): already at 6, the fastest. Press - to lower it."
      : held
        ? "Faster (speed +): applies now, and is the speed it runs at when you press Play"
        : "Faster (speed +)";
  }
}

function syncGameButtons() {
  const running = Boolean(room && room.clock === "running");
  // PB-199 (AC c): a finished match has no clock to run and nothing left to resign. Both controls
  // read the room's own `over` byte, the same one the server refuses on, so a reload cannot light
  // them again and the page never offers an action the server will refuse.
  const over = Boolean(room && room.over);
  if (clockBtn) {
    clockBtn.textContent = running ? "\u275A\u275A" : "\u25B6";
    clockBtn.setAttribute("aria-pressed", running ? "true" : "false");
    clockBtn.disabled = !room || over;
    clockBtn.title = over ? "The match is over." : running ? "Pause the clock" : "Play the clock";
  }
  for (const button of [document.getElementById("saveBtn"), newBtn, quitBtn]) if (button) button.disabled = !room;
  if (resignBtn) {
    resignBtn.disabled = !room || over;
    resignBtn.title = over ? "The match is over." : "Resign this game. The other side wins.";
  }
  syncSpeed();
  syncMessageLevel();
}

// PB-147: the Buy control carries the match's own state. A finished match has nothing to sell, so the
// button is disabled on the over frame and enabled again by the next match; the click path, the panel
// row and this control all read the same room.over byte, so the control cannot offer what they refuse.
function syncBuyNav() {
  const button = document.querySelector('.navbtn[data-dialog="buy"]');
  if (button) button.disabled = Boolean(room && room.over);
}

clockBtn?.addEventListener("click", () => {
  // PB-199 (AC c): the finished frame's ▶ is dead - the server refuses the clock change, and the
  // page does not send it either.
  if (!room || room.over) return;
  send({ op: room.clock === "running" ? "hold" : "run" });
});
speedDown?.addEventListener("click", () => {
  if (!room) return;
  send({ op: "speed", delta: -1 });
});
speedUp?.addEventListener("click", () => {
  if (!room) return;
  send({ op: "speed", delta: 1 });
});
resignBtn?.addEventListener("click", () => {
  if (!room || room.over) return;
  if (!confirm("Resign this game? The other side wins.")) return;
  send({ op: "resign" });
});
newBtn?.addEventListener("click", () => {
  if (!room) return;
  // T-034 step 3: on a live two-human war this ends the war as an abandonment (a rated loss), so the
  // question says so - New is not a way around Leave.
  const question = forfeitLive(room)
    ? "Start a new game? This war counts as abandoned: your opponent wins it."
    : "Start a new game? This one is abandoned.";
  if (!confirm(question)) return;
  send({ op: "newgame" });
});
quitBtn?.addEventListener("click", () => {
  if (!room) return;
  // T-034 step 3: Quit is `leave` on the server, so on a live two-human war it is the same rated
  // abandonment, and it asks the same question the two Leave buttons ask.
  const question = forfeitLive(room)
    ? "Quit this war? It counts as abandoned: your opponent wins it."
    : "Quit this game and return to the lobby? It is not kept.";
  if (!confirm(question)) return;
  send({ op: "quit" });
});

function syncShell() {
  // Called on every room frame: the strip's purse moves when a purchase lands, and the refit inside
  // only runs on the in-match transition.
  const inMatch = Boolean(room);
  const changed = document.body.classList.contains("in-match") !== inMatch;
  if (changed) {
    document.body.classList.toggle("in-match", inMatch);
    refit();
    // PB-167b: entering or leaving a match changes the footer's row; clear or re-anchor the toast.
    seatFootLines();
  }
  // PB-323b: the purse is painted BEFORE the readout, because the purse is the row's other elastic
  // box: painting it afterwards can widen it by a digit and squeeze the readout the tier ladder just
  // measured as fitting. The readout's tier is only honest against the row it lands in.
  const purse = document.getElementById("purseChip");
  if (purse) paintPurse(purse, room && room.seat ? room.seat : null, "strip");
  paintStripInfo(room);
  paintModeFlag(room);
  syncGameButtons();
  renderDebug();
  paintDialog();
}

// T-033 / Manual p.27 Alternate Function: the original's oil monitor swaps sides on Ctrl+V
// (Monitor Four's alternate readout, DS:0xe184 = 5). One flag, drawn in the purse chip, so the
// opponent's In/Out/reserve is one key away and never silently replaces the player's own numbers.
let oilFoe = false;

// PB-180 (PM 8316 §1, option (a)): the strip draws a two-leg SUMMARY — the player's cash in whole
// billions, then income per round — because that is what the original's main display shows (p.27).
// The long economy string (oil in/out, reserves, the payday countdown) moves into the chip's TITLE,
// and the Economy dialogue keeps printing the same numbers. `mode` is "strip" for #purseChip and
// "full" for the room panel's paragraph, which has the height for the long line.
function paintPurse(el, seat, mode = "full") {
  if (!el) return;
  const full = seat ? purseText(seat, oilFoe) : "";
  const summary = seat
    ? purseSummaryParts(seat, oilFoe && room && room.opponent ? room.opponent.income : null)
    : null;
  const budget = seat ? (oilFoe ? seat.foeOil : seat.oil) : null;
  if (mode === "strip" && summary) {
    el.textContent = "";
    // PB-247: the chip names WHAT is short, not only that something is. The original's monitor
    // prints the word OIL with the warning (manual p.6 l.118: "In" is production, "Out" is
    // consumption, and the red warning means Out is above In; p.27 l.841 the same monitor). The
    // pulse draws the eye; the word carries the meaning for a player who cannot separate the two
    // reds, or who reads the strip at a glance. It is the FIRST leg so the chip's own ellipsis can
    // never be the thing that removes it, and it exists only while the server's flag is on.
    if (budget && budget.short === true) {
      const word = document.createElement("span");
      word.className = "oilword";
      word.textContent = "OIL";
      el.append(word);
    }
    if (summary.cash) {
      const cash = document.createElement("span");
      cash.className = "cash";
      cash.textContent = summary.cash;
      el.append(cash);
    }
    if (summary.income) {
      const inc = document.createElement("span");
      inc.className = "inc";
      inc.textContent = summary.income;
      el.append(inc);
    }
  } else {
    el.textContent = full;
  }
  el.classList.toggle("oilshort", Boolean(budget && budget.short === true));
  // PB-369: the hint names what the click ACTUALLY swaps in - the opponent's oil where the era
  // spends a reserve, the opponent's income where it rewrites it (Manual p.27). It follows the same
  // server flag as the figures above, so the promise and the readout can never disagree.
  const hint = purseHint(budget, oilFoe);
  // PB-180: the full economy string is one hover/long-press away, and the income leg is always in the
  // title even when the narrow strip drops it — so the summary is never the only place a number
  // lives. The opponent's cash is never in either string: `full` and `summary` are built from this
  // seat's own cash field.
  const titleParts = [];
  if (summary) titleParts.push((summary.cash + summary.income).trim());
  if (full) titleParts.push(full);
  titleParts.push(hint);
  el.title = titleParts.filter(Boolean).join(" · ");
  el.setAttribute("data-oil-side", oilFoe ? "foe" : "own");
  const warn = oilWarning(budget);
  if (warn) el.setAttribute("aria-label", el.textContent + " — " + warn);
  else el.removeAttribute("aria-label");
  el.onclick = () => toggleOilAlternate();
}

function toggleOilAlternate() {
  oilFoe = !oilFoe;
  const purse = document.getElementById("purseChip");
  if (purse) paintPurse(purse, room && room.seat ? room.seat : null, "strip");
}

function seatRow(label, seat, yours) {
  const row = document.createElement("div");
  row.className = "seat " + label.toLowerCase();
  const who = seat.kind === "bot" ? "Bot" : seat.username;
  row.textContent = label + " · " + who + (yours ? " · you" : "");
  return row;
}

// PB-312: the header names the kind of war. A game against "no opponent" is neither a bot match
// nor a two-human one: the machine holds no seat, and both seats belong to whoever is at this
// machine. Read from the seats the server sent, never guessed from the mode string.
function matchLabel(room) {
  if (!room) return "";
  if (room.mode === "layout") return "Layout";
  const seatList = [room.blue, room.red];
  if (seatList.some((seat) => seat && seat.kind === "bot")) return "Bot match";
  if (seatList.some((seat) => seat && seat.kind === "none")) return "No opponent";
  return room.mode === "human" ? "Human match" : "Bot match";
}

function renderRoom() {
  // The strip's numbers and the clock button follow every room frame, not only the frame that enters
  // or leaves a match: a purchase changes the purse, and a run/hold changes the button.
  syncShell();
  syncGameButtons();
  syncSlotPanels();
  syncBuyNav();
  if (document.body.classList.contains("in-match") !== Boolean(room)) syncShell();
  else {
    paintStripInfo(room);
    renderDebug();
  }
  if (room && room.over) {
    sayResult(room);
    // PB-145: a finished match has no order to give. The selection, the route preview and the build
    // cursor die on the frame the result lands, so the board stops offering "Click to send the
    // order". clearCommand() only nulls page-local command state and writes no element text, which is
    // what keeps #result (PB-137 AC4) out of this clear's reach.
    if (!overCleared) {
      overCleared = true;
      clearCommand();
      // PB-147: an open Buy panel closes with the result. Leaving it up would list units whose row
      // click arms a purchase the server refuses. closeDialog() only paints the panel; it writes no
      // result text, so #result (PB-137 AC4) stays untouched.
      if (openDialogId === "buy") closeDialog();
    }
  } else {
    overCleared = false;
  }
  syncPauseBanner(room);
  roomBox.className = room ? "" : "room-empty";
  roomBox.textContent = "";
  if (!room) {
    // PB-137 AC4: the result line lives as long as the match does. Leaving is what ends it.
    flashLine.clearResult();
    roomBox.textContent = "Start a bot match, or invite someone who is online.";
    return;
  }
  const seats = document.createElement("div");
  seats.className = "seats";
  seats.append(seatRow("Blue", room.blue, room.you === "blue"));
  seats.append(seatRow("Red", room.red, room.you === "red"));
  const meta = document.createElement("p");
  meta.textContent = eraName(room.era) + " · " + matchLabel(room) + " · clock " + room.clock;
  const note = document.createElement("p");
  note.className = "fine";
  note.textContent = room.note || "";
  const actions = document.createElement("div");
  actions.className = "actions";
  const run = document.createElement("button");
  run.type = "button";
  run.textContent = room.clock === "running" ? "Hold" : "Run";
  run.addEventListener("click", () => send({ op: room.clock === "running" ? "hold" : "run" }));
  const leave = document.createElement("button");
  leave.type = "button";
  leave.className = "ghost";
  leave.textContent = "Leave";
  // T-034 step 3: on a live two-human war this one click is a rated forfeit now, so it asks first -
  // the same question the War panel's "Leave the match" asks. A setup, a layout and a bot war are
  // still thrown away, and those keep the one-click discard.
  leave.addEventListener("click", () => {
    if (forfeitLive(room) && !confirm("Leave this war? It counts as abandoned: your opponent wins it.")) return;
    send({ op: "leave" });
  });
  actions.append(run, leave);

  // The wallet, in one line. Buying, the kit and the round log each have a dialogue of their own now,
  // so this box carries only what a player wants at a glance.
  roomBox.append(seats, meta, note, actions);
  if (room.seat) {
    const purse = document.createElement("p");
    purse.className = "purse";
    paintPurse(purse, room.seat);
    roomBox.append(purse);
  }
  if (!sawRoom && room) {
    // A match that opens below the fold is a match the player does not see open.
    sawRoom = true;
    setTimeout(() => document.getElementById("board")?.scrollIntoView({ block: "center" }), 60);
  }
  // Whatever dialogue is open follows the round: a price table that stops updating is a table the
  // player is reading instead of the game.
  paintDialog();
}

// The late kit is a set of decisions, and a decision with no button is not a decision. Each era
// says which tools it has; a nuke says why it is refused instead of hiding.
const TOOL_WORDS = {
  intel: "Intel",
  satellite: "Satellite",
  aid: "Foreign aid",
  ceasefire: "Cease-fire",
  nuke: "Nuke",
  oil: "Oil",
};

// PB-226: foreign aid names its city (Manual L382 + p.30), so its button arms a picker instead of
// spending blind. Both doors (the Kit row and the Buy table's tool row) go through this one
// function, so the sentence and the armed mode cannot drift apart.
const AID_PICK_HINT = "Foreign aid: pick the city you want to sway - an enemy's or a neutral one. It moves that city's nation one step, and a nation with more cities takes more gifts. Escape cancels.";

// PB-229: a nuke is aimed the same way - arm, then click the ground. It is ONE click, not a purchase
// then a spend: the 10b leaves the pool only when the launch is ACCEPTED, so an aim the player
// abandons with Escape never spends and needs no refund path. The three refusals (a capital's ABM
// shield, the firer's own home country, the three-launch lead) come back as the server's own sentences.
// PB-515: the ring is the retired model's word for it - the archive's refusal is 0xDC "Capital
// protected by abm system", so the player-visible hint names the shield, not the box.
const NUKE_PICK_HINT = "Nuke: pick the ground you want to hit. The price leaves your pool only when the launch is accepted; a capital's ABM shield, your own home country and the three-launch lead are refused. Escape cancels.";

const TOOL_PICK_HINT = { aid: AID_PICK_HINT, nuke: NUKE_PICK_HINT };
const TOOL_PICK_OFF = { aid: "Foreign aid off.", nuke: "Nuke off." };
// Which tools name a cell on the wire. Everything else is spent on the button itself.
const TOOL_PICKERS = new Set(["aid", "nuke"]);

function armTool(tool) {
  pendingTool = tool;
  selected = null;
  buying = null;
  placement = null;
  preview = null;
  hoverKey = "";
  say(TOOL_PICK_HINT[tool] || "Pick a cell.");
  closeDialog();
  drawMatch();
}

function toolRow(room) {
  const list = Array.isArray(room && room.tools) ? room.tools : [];
  const wanted = list.filter((tool) => TOOL_WORDS[tool.name]);
  // PB-652 (live 1942 leg, 2026-12-07): the Escort button lived BELOW this early return, so it
  // existed only in eras whose Kit row has a named tool. 1918/1942/1986 list only buy+entrench
  // (both handled by their own panels, neither in TOOL_WORDS), so `wanted` was empty and the
  // Escort control was unreachable in exactly the eras where a crossing is most exposed. The row
  // must exist whenever there is an escort to offer, even with no tool to print.
  const unscreenedHere = Array.isArray(room && room.unscreened) ? room.unscreened : [];
  const escortOnly = Boolean(selected && selected.side === (room && room.you)
    && selected.domain === "sea" && selected.transport !== true && unscreenedHere.length > 0);
  if (!wanted.length && !escortOnly) return null;
  const row = document.createElement("div");
  row.className = "shop tools";
  // The server's own words for each tool: what it does, what it costs a side, and every stand-in
  // named as one. The page never writes this text itself, so it cannot disagree with the rule.
  const kit = ((room && room.seat && room.seat.kit) || []);
  // PB-200: the cease fire on the table, as the server reads it for this seat. The offer is answered
  // by the other side, so the row says which half of the offer this seat holds instead of printing a
  // button that pretends the war already ended.
  const truce = (room && room.seat && room.seat.ceasefire) || null;
  for (const tool of wanted) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "buy";
    button.textContent = TOOL_WORDS[tool.name];
    const brief = kit.find((entry) => entry.name === tool.name);
    if (tool.allowed === false) {
      button.title = String(tool.reason || (brief && brief.reason) || "Refused in this match.");
      button.disabled = true;
    } else {
      // An aircraft on the ground is the other half of this row: a mission is a piece order.
      button.title = brief ? brief.text : "Send it now.";
    }
    if (tool.name === "ceasefire" && truce) {
      if (truce.canAnswer) {
        button.textContent = "Accept cease-fire";
        // frodo 9241 §2: this sentence is read at the instant the state changes, and accepting no
        // longer ends the war - it enters the peace both sides can leave again (p.31-32).
        button.title = "Both sides agree and the fighting stops: the war goes to a cease-fire peace, and either side can begin hostilities again from War Status. Declining leaves the board as it is.";
      } else if (truce.status === "pending") {
        button.textContent = "Cease-fire proposed";
        button.title = "Your opponent must agree. The war continues until they do.";
        button.disabled = true;
      } else if (truce.status === "declined") {
        button.title = "Your offer was declined, and the war goes on. You can offer again.";
      }
    }
    button.addEventListener("click", () => {
      // PB-200: an offer this seat may answer is answered, not re-proposed.
      if (tool.name === "ceasefire" && truce && truce.canAnswer) {
        send({ op: "ceasefire_answer", accept: true });
        return;
      }
      // PB-226: a tool that names a cell arms the picker; everything else is spent on the click.
      if (TOOL_PICKERS.has(tool.name)) return armTool(tool.name);
      send({ op: "tool", tool: tool.name });
    });
    row.append(button);
    if (tool.name === "ceasefire" && truce && truce.canAnswer) {
      const decline = document.createElement("button");
      decline.type = "button";
      decline.className = "buy";
      decline.textContent = "Decline cease-fire";
      decline.title = "Refuse the offer. The war goes on, and nothing on the board changes.";
      decline.addEventListener("click", () => send({ op: "ceasefire_answer", accept: false }));
      row.append(decline);
    }
  }
  // The consequences of the kit, in text rather than in a tooltip: a player should be able to read
  // the kill zone, the wasteland and the three refusals before they fire one (PB-230).
  const nuke = kit.find((entry) => entry.name === "nuke");
  if (nuke) {
    const note = document.createElement("p");
    note.className = "kitNote";
    note.textContent = nuke.text;
    row.append(note);
  }
  // A selected piece can dig in or repair: those are its own orders, not the era's tools.
  if (selected && selected.side === (room && room.you)) {
    for (const [kind, label] of [["entrench", "Dig in"], ["repair", "Repair"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "buy";
      button.textContent = label;
      button.title = kind === "entrench" ? "Infantry only, and it must be standing still."
        : "Repair needs a city and money.";
      button.addEventListener("click", () => send({ op: kind, piece: selected.id }));
      row.append(button);
    }
    // An aircraft's missions are choices with a price in rounds, and the price comes from the
    // server's briefing so the page cannot disagree with what a mission actually costs.
    const briefing = ((room && room.seat && room.seat.air) || []).find((plane) => plane.id === selected.id);
    if (briefing) {
      for (const mission of briefing.missions) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "buy";
        // PB-338: the label carries the away rounds in VISIBLE text ("Strike · 8"), from the
        // briefing's own missions[].rounds. The old shape printed "(8r)" here and nothing at all
        // on the Air door; one producer now feeds both doors (web/public/airlabels.mjs).
        const needsBase = mission.mode !== "transfer";
        button.textContent = missionButtonLabel(mission);
        // PB-293: `allowed` is the server's own answer, so the page enables exactly what the server
        // would accept - an inactive plane may still fly CAP - instead of blanket-disabling by ready.
        button.disabled = mission.allowed === false || (needsBase && !briefing.canFly);
        button.title = mission.allowed === false
          ? "This aircraft is away for " + briefing.roundsLeft + " more rounds."
          : needsBase && !briefing.canFly
            ? "No friendly city, dock or ship in reach."
            : mission.note
              ? mission.note
              : mission.mode === "strike"
              ? "Pick the target cell on the map inside the restricted air radius ("
                + (briefing.restrictedReach || "?") + " cells); the aircraft flies there for "
                + mission.rounds + " rounds."
              : mission.mode === "bomb"
                ? "Pick an empty enemy city, base, oil field or capital inside the restricted air radius (" + (briefing.restrictedReach || "?") + " cells); the owner loses 125 M and the site is unready 5 rounds (1000 oil for an oil field). The aircraft is away for " + mission.rounds + " rounds."
              : mission.mode === "transfer"
                ? "Click an entrenched infantry within 3 cells of the aircraft first to fly it loaded (destination inside the restricted radius), or pick a friendly city, base or carrier cell to fly it empty."
                : "Fly it now; the aircraft is gone for " + mission.rounds + " rounds.";
        button.addEventListener("click", () => {
          // A strike hits the cell the player names, not the base the plane sits on. A transfer
          // names the berth the plane moves to. A scramble is a patrol around that base, so its
          // own cell is the right target for it.
          if (mission.mode === "strike" || mission.mode === "transfer" || mission.mode === "bomb" || mission.mode === "drop") {
            pendingMission = mission.mode;
            pendingLoad = null;
            say(mission.mode === "transfer"
              ? "Transfer: pick an infantry to carry, then a friendly city or base; or click a friendly city, base or carrier cell to fly it empty."
              : mission.mode === "drop"
                ? "Paradrop: pick an infantry to drop, then a land cell that is not an enemy city or unit."
                : mission.mode === "bomb"
                ? bombArmText(briefing.restrictedReach)
                : "Strike: pick the target cell inside the restricted air radius ("
                  + (briefing.restrictedReach || "?") + " cells).");
            closeDialog();
            return;
          }
          // PB-172: a panel mission is an order too, so it takes an id and can be settled and deduped
          // exactly like a board-click mission.
          sendOrder({ op: "mission", kind: "mission", piece: selected.id, mode: mission.mode, to: { x: selected.x, y: selected.y } });
        });
        row.append(button);
      }
    }

    // A transport crossing with no warship able to see it is the sink rule waiting to happen. The
    // server says which transports are in that state; this puts the selected warship on one.
    const unscreened = Array.isArray(room.unscreened) ? room.unscreened : [];
    if (unscreened.length && selected.domain === "sea" && selected.transport !== true) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "buy";
      button.textContent = "Escort";
      button.title = unscreened.length === 1
        ? "Travel with your unscreened transport."
        : "Travel with your unscreened transports, nearest first.";
      button.addEventListener("click", () => send({ op: "escort", ship: selected.id, transport: unscreened[0] }));
      row.append(button);
    }
  }
  return row;
}

function syncLogJump(list) {
  const text = affordanceText(logView.pending);
  const parent = list && list.parentNode;
  if (!parent) return;
  let jump = document.getElementById("logJump");
  if (!text) {
    if (jump) jump.classList.add("hidden");
    return;
  }
  if (!jump) {
    jump = document.createElement("button");
    jump.type = "button";
    jump.id = "logJump";
    jump.className = "ghost logjump";
    jump.addEventListener("click", () => {
      logView.pinned = true;
      logView.pending = 0;
      const now = document.getElementById("roundLog");
      if (now) {
        now.scrollTop = now.scrollHeight;
        logView.scrollTop = now.scrollTop;
        syncLogJump(now);
      }
    });
    parent.insertBefore(jump, list.nextSibling);
  }
  jump.textContent = text;
  jump.classList.remove("hidden");
}

// Paint every line the page retains, oldest first, and keep the reader's place. A reader at the
// bottom follows the newest line; a reader scrolled up stays put and is told how many lines arrived
// under a visible jump control (PB-135 AC1, AC2).
function paintLog(list) {
  const lines = paintedLines(log, messageLevel);
  list.textContent = "";
  for (const line of lines) {
    const item = document.createElement("li");
    item.textContent = "round " + line.round + " \u2014 " + line.text;
    // PB-263: the warning tag is on the element, not inferred from the sentence, so a reader (and
    // the e2e leg) can tell a spotted line from a threat without parsing prose.
    if (line.tag) item.dataset.tag = line.tag;
    // PB-378: a crisis line carries its cell, so the row gets the one action that looks at it. The
    // button, not the whole row, is the target: a click on a row must never move the camera by
    // accident while the player is reading.
    if (Number.isFinite(Number(line.x)) && Number.isFinite(Number(line.y))) {
      item.classList.add("crisisLine");
      item.dataset.cell = Number(line.x) + "," + Number(line.y);
      const zoom = document.createElement("button");
      zoom.type = "button";
      zoom.className = "logzoom";
      zoom.textContent = "Zoom";
      zoom.title = "Centre the map on this cell";
      zoom.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        jumpToCrisis(line);
      });
      item.append(" ", zoom);
    }
    list.append(item);
  }
  list.scrollTop = scrollAfterPaint(logView, { clientHeight: list.clientHeight, scrollHeight: list.scrollHeight });
  logView.scrollTop = list.scrollTop;
  syncLogJump(list);
  paintCrisisStrip();
}

// The newest crisis the current message level admits. The picker lives in logview.mjs (PB-451) so
// the strip, the jump and the Log read one rule; this page only supplies the seat's level.
function currentCrisis() {
  return newestCrisis(log, messageLevel);
}

// PB-537 R2: the exe's cosmetic flash pass (nukes event `flash`). It is a DRAW, never a write: the
// list is the cells the server already measured, the burst sits on ground zero, and the page
// schedules exactly one clearing repaint - no animation loop, no state on the wire.
let blastFlash = null;
let blastFlashTimer = 0;
const BLAST_FLASH_MS = 140;

// The exe hands each unit inside the flash disc one animation frame; the page cannot paint "one
// frame" at 60 Hz and have a player see it, so it holds the same single frame for BLAST_FLASH_MS and
// then takes it away. Still one draw and one clear, not an animation.
function startBlastFlash(event) {
  const x = Number(event && event.x);
  const y = Number(event && event.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const cells = Array.isArray(event.flash)
    ? event.flash
      .map((row) => ({ x: Number(row && row.x), y: Number(row && row.y) }))
      .filter((row) => Number.isFinite(row.x) && Number.isFinite(row.y))
    : [];
  blastFlash = { x, y, cells };
  if (blastFlashTimer) clearTimeout(blastFlashTimer);
  blastFlashTimer = setTimeout(() => {
    blastFlash = null;
    blastFlashTimer = 0;
    drawMatch();
  }, BLAST_FLASH_MS);
  drawMatch();
}

// The manual's second half of a crisis message: put the cursor in Monitor Three and press Zoom, and
// it goes to that area. The cell is the one the seat's own log already reported, so the jump looks
// at news the seat has; it paints a ring on that cell for CRISIS_MARK_MS and nothing else - no fog
// is lifted and no unit is revealed past what the line already said (AC d).
function jumpToCrisis(line) {
  if (!line) return;
  const x = Number(line.x);
  const y = Number(line.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  camera = centerOn({ x, y }, viewForCanvas());
  // A camera the player asked for is theirs: the next resize keeps it rather than refitting.
  userCamera = true;
  crisisMark = { x, y, until: Date.now() + CRISIS_MARK_MS };
  lastCrisisJump = { x, y, round: Number(line.round) || 0, text: String(line.text) };
  if (crisisTimer) clearTimeout(crisisTimer);
  crisisTimer = setTimeout(() => {
    crisisMark = null;
    crisisTimer = 0;
    drawMatch();
  }, CRISIS_MARK_MS);
  drawMatch();
}

// The crisis strip under the board note. It names the newest crisis and offers the same one action
// the log row does, so the newest crisis is jumpable without opening the Log (AC b).
function paintCrisisStrip() {
  if (!crisisStrip) return;
  const line = currentCrisis();
  const text = line ? "Crisis \u2014 " + line.text : "";
  if (crisisStripText) crisisStripText.textContent = text;
  crisisStrip.classList.toggle("hidden", !text);
  if (crisisStripJump) crisisStripJump.classList.toggle("hidden", !line);
  crisisStrip.dataset.cell = line ? Number(line.x) + "," + Number(line.y) : "";
}

if (crisisStripJump) crisisStripJump.addEventListener("click", () => jumpToCrisis(currentCrisis()));

// PB-451 (PM 11745): the capital alarm is a warning, so it obeys the seat's message level like every
// other warning the Log carries. Level 0 silences it; 1-3 keep it, because a capital threat is
// tagged serious. One painter, called by the frame AND by a level change, so the strip and the
// banner cannot disagree about the level they were last painted at.
function paintAlarm() {
  if (!alarmStrip) return;
  const payload = boardPayload;
  // A finished match is not under threat; the result replaces the alarm rather than sitting under it.
  const finished = Boolean(payload && payload.over);
  const alarm = finished || !alarmVisibleAt(messageLevel) ? "" : alarmText(payload && payload.alarm);
  alarmStrip.textContent = alarm;
  alarmStrip.classList.toggle("hidden", !alarm);
}

// A delta is the difference since the frame this page already has. If the round does not follow
// on from the one on screen, the page has missed something and asks for the whole room rather
// than patching a guess.
function applyDelta(delta) {
  if (!room || !delta) return;
  const previous = room;
  const next = Number(delta.round) || 0;
  const here = Number(room.round) || 0;
  const advanced = next !== here;
  if (next !== here + 1 && next !== here) {
    send({ op: "sync" });
    return;
  }
  const byId = new Map((room.pieces || []).map((piece) => [piece.id, piece]));
  for (const piece of delta.pieces || []) byId.set(piece.id, piece);
  for (const id of delta.gone || []) byId.delete(id);
  const routes = { ...(room.routes || {}), ...(delta.routes || {}) };
  // PB-376: a levelled site leaves the board on a delta too, not only on a whole frame.
  const vanished = new Set((delta.sitesGone || []).map((id) => String(id)));
  const sites = (room.sites || []).filter((site) => !vanished.has(String(site.id))).map((site) => {
    const hit = (delta.sites || []).find((change) => change.id === site.id);
    return hit ? { ...site, owner: hit.owner } : site;
  });
  room = {
    ...room,
    round: next,
    clock: delta.clock,
    // PB-315: whose hold stands, per seat. Rides every delta, so the sentence changes on the press
    // that caused it instead of on the next whole frame.
    hold: delta.hold === undefined ? room.hold : delta.hold,
    note: delta.note,
    pieces: [...byId.values()],
    routes,
    sites,
    seat: delta.seatChanged ? delta.seat : room.seat,
    // The alarm is not a "changed" field: it rides every delta, because the sentence is only
    // useful in the round it becomes true.
    alarm: delta.alarm === undefined ? room.alarm : delta.alarm,
    roundSeconds: delta.roundSeconds === undefined ? room.roundSeconds : delta.roundSeconds,
    speed: delta.speed === undefined ? room.speed : delta.speed,
    // Which of this seat's transports are crossing naked rides every delta for the same reason the
    // alarm does: the warning is only worth anything in the round it is true.
    unscreened: Array.isArray(delta.unscreened) ? delta.unscreened : (room.unscreened || []),
    capitals: delta.capitalsChanged ? delta.capitals : room.capitals,
    capitalList: delta.capitalList === undefined ? room.capitalList : delta.capitalList,
    // Who holds each region rides whole when the site table moves, so a capture recolours the
    // ground on the same frame the city changes hands (T-018 AC4).
    ownership: delta.ownership === undefined ? room.ownership : delta.ownership,
    // PB-376: the burned ground arrives whole on the frame that reports a strike; a delta without it
    // keeps what this page already holds.
    wasteland: Array.isArray(delta.wasteland) ? delta.wasteland : (room.wasteland || []),
    // PB-224: the orbital list rides every delta whole. It is at most a few rows, and a satellite
    // that moved without its row would paint a ring in the wrong place for a whole frame window.
    satellites: Array.isArray(delta.satellites) ? delta.satellites : room.satellites,
    // The end of a match is a one-round fact, and the delta is the frame most seats see it in. The
    // page used to learn "over" only from a whole frame, so a seat on deltas kept playing past the
    // end - the harness watched one do it for ten minutes.
    over: delta.over === undefined ? room.over : Boolean(delta.over),
    winner: delta.winner === undefined ? room.winner : delta.winner,
    result: delta.result === undefined ? room.result : delta.result,
    // PB-250: the peace state rides every delta now, because a bot answers between rounds and the
    // seat's ceasefire flips on the same frame. Without this the strip and the War panel kept the
    // pre-answer peace (and the enemy kept drawing) until the next 20-round whole frame.
    peace: delta.peace === undefined ? room.peace : delta.peace,
  };
  // PB-170b: the same re-bind the whole-room branch does (PB-170), because this branch also
  // replaces the piece objects. Before this, an id that was still on the board kept the
  // click-time object, so its `inactive` count froze: the note read "Away ... 8 rounds" for every
  // delta-only round and only corrected itself when a full frame happened to land (the PM's live
  // read on 6d4ecd3, rounds 37-48). Re-point by id; a vanished id still clears the selection.
  selected = refreshSelection(piecesOnScreen(), selected);
  if (!selected) {
    preview = null;
    hoverKey = "";
  }
  // PB-182: `placement` is a SNAPSHOT taken once, when the row was armed. Its mask bytes carry the
  // readiness of that instant, so a unit kept armed across a round boundary painted its old boxes
  // (long -> soon -> ready all frozen) until the player disarmed and re-armed. The mask is only
  // re-requested by the arm click, so the round delta has to ask again: the server recomputes the
  // box per cell from the readiness timer and the next "placement" frame repaints it in place.
  if (advanced && placement && buying) send({ op: "placement", kind: buying });
  renderRoom();
  drawMatch();
  sayTruceAnswer(previous, room);
}

function showPlay(on) {
  gate.classList.toggle("hidden", on);
  play.classList.toggle("hidden", !on);
  renderAccount();
  syncShell();
}

// The page starts in a "checking your session" state instead of painting the sign-in form and
// swapping it out when /api/me answers (T-007 AC5): the flash of the gate read as being signed
// out mid-match. `body.booting` hides the gate, the lobby and the build stamp; the stylesheet
// draws the waiting line.
function bootDone() {
  document.body.classList.remove("booting");
}

// A match whose clock is not running is paused, and a reloaded page must say so rather than look
// frozen (T-007 AC11). The banner follows every room frame: Play hides it, Pause brings it back.
//
// PB-304: a layout room is a PREGAME SANDBOX, not a paused war - Play is not even on the strip, so
// "press Play to resume" is an instruction to a button that does not exist. The banner is gated on
// the mode as well as the clock (frodo 10033, pm 10035).
//
// PB-136: "hides it" is visibility in a match, not display. The banner is a flex item in .match, so
// taking its row out of the flow when the clock starts shrank the stage by its height and pulled the
// map up under a resting pointer. The sentence stays in the element (same font, same padding) and the
// stylesheet hides the ink, so the row's height is identical before and after Play.
function inLayout() {
  return Boolean(room) && String(room.mode || "") === "layout";
}

function syncPauseBanner(room) {
  const banner = document.getElementById("pauseBanner");
  if (!banner) return;
  const layoutMode = Boolean(room) && String(room.mode || "") === "layout";
  const paused = Boolean(room) && !room.over && !layoutMode && String(room.clock || "") !== "running";
  // PB-315 (manual p.34): "In a two-player game, only one player need press Pause ... Both players
  // must 'unpause' in order for the game to begin again." A held clock in a two-human war therefore
  // has a per-seat sentence, and the server sends the two hold facts (PB-134 holds the clock per
  // seat, so one seat's Play does not lift the other's Pause). "Opponent Waiting" is the opponent
  // ready and this seat not; "Waiting for Opponent" is this seat ready and the opponent not. Both
  // holds standing, or neither, is the plain paused sentence - nobody is waiting on anybody.
  //
  // PB-136 still governs the shape: a sentence is written unconditionally, and the two handshake
  // sentences override it. Nothing here ever leaves the element empty, so the row's box is the same
  // before and after Play (the stylesheet hides the ink, not the box).
  const twoHuman = Boolean(room) && room.blue && room.red
    && room.blue.kind === "human" && room.red.kind === "human";
  const hold = twoHuman && room && room.hold ? room.hold : null;
  banner.textContent = "Paused - press Play to resume";
  if (hold && hold.you === true && hold.other !== true) banner.textContent = "Opponent Waiting";
  else if (hold && hold.other === true && hold.you !== true) banner.textContent = "Waiting for Opponent";
  banner.classList.toggle("paused", paused);
  banner.classList.toggle("hidden", !room);
}

// ---- the debug window ----------------------------------------------------
// Top right, closed by default, and opened by a button that is always there. It reports what the
// page has actually been told - the socket's state, the board's provenance, the room's own fields -
// plus the last frames off the wire, because "the round is not moving" is a wire question first.
const WIRE_KEEP = 40;
const wireLog = [];
// The events the last acks carried, verbatim, for a live leg that has to grade a server-side event
// the page itself only shows as a sentence (PB-562: the nuke_attitude sweep's encode block, its
// bias and the before/after on every moved row). Same seam as stripPreview and repairTip: the leg
// reads what the page was actually handed, never a string the leg composed.
const ackEvents = [];
const ACK_KEEP = 40;
let socketState = "closed";
let debugOpen = false;
// The last painted rows, so a repaint that would change nothing is skipped.
let debugSignature = "";
try {
  debugOpen = localStorage.getItem("openchq.debug") === "1";
} catch {
  debugOpen = false;
}

function wireLabel(message) {
  if (!message || !message.op) return "?";
  if (message.op === "delta") return "delta · round " + (message.delta && message.delta.round);
  if (message.op === "room") return "room · round " + (message.room && message.room.round);
  if (message.op === "ack") return "ack · " + ((message.events && message.events.length) || 0) + " event(s)";
  if (message.op === "presence") return "presence · " + ((message.users || []).length) + " online";
  if (message.op === "route") return "route · " + (message.error ? message.error : (message.rounds + " rounds"));
  if (message.op === "error") return "error · " + (message.error || message.reason || "");
  return String(message.op);
}

function noteWire(text) {
  wireLog.push(String(text));
  while (wireLog.length > WIRE_KEEP) wireLog.shift();
  if (debugOpen) paintWire();
}

function paintWire() {
  const list = document.getElementById("debugWire");
  if (!list) return;
  list.textContent = "";
  for (const line of wireLog) {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  }
  list.scrollTop = list.scrollHeight;
}

function renderDebug() {
  const panel = document.getElementById("debugPanel");
  if (!panel || !debugOpen) return;
  const rows = debugRows({
    me,
    socket: socketState,
    board: {
      source: boardPayload.source,
      width: boardPayload.width,
      height: boardPayload.height,
      cells: Array.isArray(boardPayload.cells) ? boardPayload.cells.length : 0,
    },
    room,
    camera: camera ? { scale: Math.max(1, Math.round(camera.scale / dpr())), follow: following } : null,
    wheel: lastWheel,
    pointer: pointerCell,
    selected,
  });
  // The panel is repainted whenever its text would actually change, not on a 250 ms clock: the
  // pointer cell and the camera move between ticks, and a row that trails the map is the row a
  // hand check ends up quoting (PB-130).
  const signature = rows.map((row) => row[0] + "=" + row[1]).join("\u0001");
  if (signature === debugSignature) return;
  debugSignature = signature;
  const list = document.getElementById("debugRows");
  list.textContent = "";
  for (const [label, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    list.append(dt, dd);
  }
  // The pointer and the selection move under the clock-less parts of the page (a hover, a zoom),
  // so the panel is painted from the events that move them, not only from the clock's tick.
  paintWire();
}

function setDebug(on) {
  debugOpen = Boolean(on);
  const panel = document.getElementById("debugPanel");
  const button = document.getElementById("debugToggle");
  // PB-449: the panel's own heading is written here too, so the served HTML carries no "Debug" word.
  const title = document.getElementById("debugTitle");
  if (title) title.textContent = debugOpen ? "Debug" : "";
  if (panel) panel.classList.toggle("hidden", !debugOpen);
  if (button) button.setAttribute("aria-expanded", debugOpen ? "true" : "false");
  try {
    localStorage.setItem("openchq.debug", debugOpen ? "1" : "0");
  } catch {
    // A private window with no storage still gets a debug window.
  }
  renderDebug();
}

document.getElementById("debugToggle")?.addEventListener("click", () => setDebug(!debugOpen));
document.getElementById("debugClose")?.addEventListener("click", () => setDebug(false));
setDebug(debugOpen);

// ---- the navigation, and the dialogues it opens ---------------------------
// The original hid these commands behind a menu bar that appeared when the controller entered the
// strip at the top of the screen. A browser has buttons instead, and one dialogue over the map.
let openDialogId = null;
// PB-152: the economy dialogue's Alternate Function. "own" is this seat; "opponent" shows the
// other side's payday and their cash as ???. Reset whenever a new match opens, so a shared screen
// never starts on someone else's page.
let economyView = "own";

function note(text) {
  const p = document.createElement("p");
  p.className = "dialogfoot";
  p.textContent = text;
  return p;
}

// PB-299: a piece id is a wire key ("blue:aircraft:1"), not a name a player can read. Anything the
// player reads goes through this label; the id itself stays on the element's data-piece and title,
// so a page leg can still pin a row to the exact piece (PM 9891 §4).
const PIECE_NOUNS = {
  infantry: "Infantry",
  armor: "Armor",
  artillery: "Artillery",
  aircraft: "Aircraft",
  carrier: "Carrier",
  transport: "Transport",
  ship: "Ship",
  submarine: "Submarine",
  destroyer: "Destroyer",
  cruiser: "Cruiser",
  battleship: "Battleship",
};

function pieceLabel(id) {
  const raw = String(id === null || id === undefined ? "" : id);
  const parts = raw.split(":");
  const kind = parts[1] || "";
  const number = parts[2] || "";
  const noun = PIECE_NOUNS[kind] || (kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "");
  return noun && number ? noun + " " + number : raw;
}

function cell(text) {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

function definition(dl, label, value) {
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = value;
  dl.append(dt, dd);
}

function closeDialog() {
  if (openDialogId === null) return;
  openDialogId = dialogAfter(openDialogId, { type: "close" });
  paintDialog();
}

function openDialog(id) {
  // T-031: the film list is a LOBBY dialogue - it is where a player goes between wars, so it opens
  // without a room. Every other panel is a view of a live match and still refuses without one.
  // T-031 step 4: the leaderboard is the second lobby panel, for the same reason.
  if (!room && id !== "films" && id !== "leaderboard") {
    say("Start a match first.");
    return;
  }
  // PB-147: a finished match sells nothing. The click path already refuses the order, so an armed row
  // would offer a purchase that can never land. The refusal is a silent return: 7285 says the refusal
  // surface does not widen, and a disabled control is its own explanation.
  if (id === "buy" && room.over) return;
  openDialogId = dialogAfter(openDialogId, { type: "open", id });
  paintDialog();
}

// The two lobby panels are not in NAV (a live match's strip has no business offering them), so their
// title and hint live here beside the painters.
const LOBBY_PANELS = {
  films: { title: "War films", hint: "Watch a finished war, round by round." },
  leaderboard: { title: "Leaderboards", hint: "Wins, losses and resignations per player, in each war, overall, and split between wars against a human and wars against the computer." },
};

const DIALOG_PAINTERS = {
  // The purchase menu, with the original's own columns: what it is, how many you hold, how many you
  // have seen, what it costs. Arming a row and then clicking your city or dock is the whole order.
  buy(body) {
    const rows = buyRows(room);
    if (!rows.length) {
      body.append(note("This scenario sells nothing."));
      return;
    }
    const table = document.createElement("div");
    table.className = "buytable";
    const head = document.createElement("div");
    head.className = "buyrow head";
    // PB-370: the manual's own words for the two count columns (p.28): "the numbers of each unit
    // type which you possess (\"Count\"), and the number of enemy units that are visible
    // (\"Known\") ... includes only those units currently visible to you."
    head.append(cell("Unit"), cell("Count"), cell("Known"), cell("Cost"));
    table.append(head);
    for (const row of rows) {
      const line = document.createElement("button");
      line.type = "button";
      line.className = "buyrow" + (buying === row.kind ? " armed" : "");
      const name = cell("");
      // The board's own badge, in this player's colours: the Buy row and the piece you get on the
      // map are one drawing (T-014, DESIGN.md "the Buy table and the Kit legend use the same badge").
      const icon = document.createElement("span");
      icon.className = "buybadge";
      icon.innerHTML = badgeSvg({
        kind: row.kind, side: room.you === "red" ? "red" : "blue", px: 16,
        title: unitLabel(row.kind),
      });
      name.append(icon, document.createTextNode(unitLabel(row.kind)));
      line.dataset.kind = row.kind;
      line.append(name, cell(String(row.own)), cell(String(row.known)),
        cell(row.price === null ? "—" : formatBillions(row.price) + "b"));
      if (row.refused) {
        line.disabled = true;
        line.title = row.refused;
      } else if (!row.affordable) {
        line.disabled = true;
        line.title = "Not enough in the pool.";
      } else if (row.domain === "tool") {
        line.title = "Use this now: the price is charged from the pool.";
        line.addEventListener("click", () => {
          // PB-226: the same picker the Kit row arms, so the Buy table cannot spend aid blind.
          if (row.tool === "aid") return armTool("aid");
          send({ op: "tool", tool: row.tool });
          say(toolUseText(row.kind));
          closeDialog();
        });
      } else {
        // PB-046: a hull is not placed on docks alone - D-025 added coastal cities and bases - and a
        // land unit goes on a city or a base, so the prompt names the cells the mask actually paints.
        // PB-224: a satellite is aimed anywhere on the map, not at a friendly site. The mask the
        // server returns is the whole board, so the whole board is what the row promises.
        // PB-377: a killer is armed the same way and aimed at the same map, but the point it is
        // given is where it explodes - the row says so instead of promising an orbit.
        const satAim = row.kind === "killerSat";
        line.title = row.domain === "sat"
          ? (satAim
            ? "Arm this, then click the point in space where the killer should explode."
            : "Arm this, then click any point on the map to put the satellite over it.")
          : "Arm this, then click one of your " + (row.domain === "sea"
            ? "highlighted docks, or a coastal city or base"
            : "highlighted cities or bases") + ".";
        line.addEventListener("click", () => {
          // PB-147: the over frame can land between the panel's paint and this click. Arming here
          // would put a placement frame on the wire for a match that takes none, so the row reads the
          // same byte as the click path. Silent: no new refusal sentence (7285).
          if (room && room.over) return;
          buying = row.kind;
          selected = null;
          preview = null;
          placement = null;
          // Ask the server where this unit may stand, and paint its answer.
          send({ op: "placement", kind: row.kind });
          // The sentence names the rule the server just enforced: a site cell this side owns,
          // not a radius and not coastal water (D-019).
          // PB-046: the prompt says what is highlighted, not one outdated word for it.
          // PB-392: the sentence is command.mjs's, so the pb240 sweep can read it. It prints the
          // row's own label (unitLabel), never the wire id ("Buy killerSat" was the defect).
          say(armPrompt(row));
          closeDialog();
        });
      }
      table.append(line);
    }
    // A refused row is off *and* says why in the panel, not only in its tooltip: the manual's
    // sentence ("You hold no dock, so a hull cannot be bought.", p.27) is a rule the player has to
    // be able to read, and a hover title on a dimmed button is not readable on a touch screen or in
    // a screenshot. The sentences come from the server's shop rows, so the page cannot invent one.
    const refusedRows = rows.filter((row) => row.refused);
    if (refusedRows.length) {
      const why = document.createElement("ul");
      why.className = "buyrefusals";
      for (const row of refusedRows) {
        const item = document.createElement("li");
        item.textContent = unitLabel(row.kind) + ": " + row.refused;
        why.append(item);
      }
      body.append(table, why);
    } else {
      body.append(table);
    }
    // PB-370: the footnote in plain words instead of the manual's parenthesis. "Known" counts what
    // the fog shows this seat now, never what the enemy actually holds.
    body.append(note("Known counts only enemy units you can see now. Prices are the server's."));
    const untyped = untypedCount(room);
    if (untyped > 0) {
      body.append(note(untyped === 1
        ? "One of your units has no type recorded: it is part of the opening force."
        : untyped + " of your units have no type recorded: they are part of the opening force."));
    }
  },

  // The economy: the pool, when the next payday lands, what it is worth and what is burning. Every
  // figure here came off the seat the server sent.
  economy(body) {
    const model = economyModel(room);
    // PB-152: the manual's Alternate Function (p.27). A second view shows the other side's
    // payday; their balance is ??? because the original does not show it, and the payload does
    // not carry it either. The toggle only exists when the server sent an opponent block.
    if (model.opponent) {
      const bar = document.createElement("div");
      bar.className = "econview";
      for (const [id, label] of [["own", "Your economy"], ["opponent", "Opponent"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "navbtn" + (economyView === id ? " armed" : "");
        button.dataset.economyView = id;
        button.textContent = label;
        button.addEventListener("click", () => {
          economyView = id;
          paintDialog();
        });
        bar.append(button);
      }
      body.append(bar);
    }
    if (economyView === "opponent" && model.opponent) {
      const foe = document.createElement("dl");
      foe.className = "dlgrid";
      // PB-268: at peace this is the flat tick both seats are paid, not a war payday that no round
      // will ever deliver. The row's text is decided in dialogs.mjs so a node test pins both states.
      definition(foe, "Opponent income", foeIncomeValue(model));
      definition(foe, "Opponent cities paid", String(model.opponent.income.cities));
      // PB-850 (manual p.17 l.482 / p.27 l.844-845): the Alternate Function toggles between your
      // oil situation and the opponent's, so the comparison carries their budget in the SAME format
      // as the player's Stocks line (dialogs.mjs foeOilRow). In a free era's scenario the row is
      // absent entirely, agreeing with the purse chip that prints no oil words (PB-365/PB-812).
      const oilRow = foeOilRow(model);
      if (oilRow) definition(foe, oilRow.label, oilRow.value);
      // PB-372 (manual L282-283 / L487): the comparison names cities, oil fields and bases held on
      // both sides. These are the foe's own holdings off the public site table, counted by the same
      // subtype reader as the player's column; their units stay seen-only and their cash stays ???.
      // PB-372 rider: each held row prints BOTH numbers ("Cities held 16 (you 29)") - the manual's
      // comparison is one display, so a foe-only figure that reads as a total is the defect. The
      // strings come from heldRows in dialogs.mjs so a node test pins exactly what is painted here.
      for (const row of heldRows(model)) definition(foe, row.label, row.value);
      definition(foe, "Opponent units seen", String(model.units.known));
      definition(foe, "Opponent balance", "???");
      body.append(foe);
      body.append(note("The Alternate Function compares the two sides: their income and their oil, and the cities, bases and oil fields they hold. Their unit count is only what your fog has shown you, and their balance prints ??? - there and here."));
      return;
    }
    const dl = document.createElement("dl");
    dl.className = "dlgrid";
    definition(dl, "Pool", model.cash === null ? "unknown" : formatWholeBillions(model.cash) + "b");
    // PB-268: the payday group is ONE function with two shapes (dialogs.mjs paydayRows). At war it is
    // the countdown, the round length and what that payday is worth; at peace it is the flat tick and
    // no row claims a round. Moving it out of this DOM code is what lets a node test pin both.
    for (const row of paydayRows(model)) definition(dl, row.label, row.value);
    // PB-162: every count below is by the site SUBTYPE, not by the asset list's `kind`. 1986 Blue
    // holds 29 type-4 cities, 3 capitals (one with kind "capital", two drawn as "city"), 6 type-3
    // bases and 11 type-5 oil fields - so "37 cities" was counting bases and capitals as cities
    // while the payday pays 31, and "5 oilfields" was counting world.json sketch wells.
    definition(dl, "Paying cities", model.income ? String(model.income.cities) : "unknown");
    definition(dl, "Cities held", String(model.held.city));
    definition(dl, "Capitals held", String(model.held.capital));
    definition(dl, "Bases held", String(model.held.base));
    definition(dl, "Docks held", String(model.held.dock));
    definition(dl, "Oilfields held", String(model.held.oilfield));
    definition(dl, "Your units", String(model.units.own));
    definition(dl, "Enemy units seen", String(model.units.known));
    body.append(dl);
    // Stocks: the real oil budget on its own line, then every other resource kind. PB-162: the
    // generic "fuel" meter used to sit beside a reserve of 3000 saying "unknown held · rate
    // unknown", because its held value is a cache nothing primes and its rate was never recovered.
    const stocks = [];
    if (model.oil) stocks.push({ text: oilLine(model.oil), title: "T-033's oil budget: the reserve, and the next round's In and Out." });
    for (const meter of model.reserves) {
      stocks.push({ text: reserveLine(meter), title: "" });
    }
    if (stocks.length) {
      const label = document.createElement("p");
      label.className = "dialoglabels";
      label.textContent = "Stocks";
      const list = document.createElement("ul");
      list.className = "reserves";
      for (const stock of stocks) {
        const item = document.createElement("li");
        item.textContent = stock.text;
        if (stock.title) item.title = stock.title;
        list.append(item);
      }
      body.append(label, list);
    }
    // The rate is read off the state the server sent, never typed here (prices node, grep guard).
    // PB-233: the server sends the raw per-city rate, so the dialogue prints the rate rather than
    // deriving one from a figure some other effect may have moved.
    const rate = model.income && Number.isFinite(Number(model.income.perCity)) ? Number(model.income.perCity) : null;
    const perCity = rate !== null ? rate
      : (model.income && model.income.cities > 0 ? model.income.amount / model.income.cities : null);
    const every = model.payEvery === null || model.payEvery === undefined ? " every round" : (model.payEvery === 1 ? " every round" : " every " + model.payEvery + " rounds");
    body.append(note("Each city pays " + (perCity === null ? "its rate" : formatBillions(perCity) + " billion") + every +
      ". Your first capital is free, and each capital after the first pays like one city. Bases, docks and oil fields pay nothing."));
  },

  // The fleet. Every aircraft this seat owns, where it is based, how many rounds it is away, and a
  // button per mission the era allows. Without this an aircraft is only findable by clicking a marker
  // on a world map, which is exactly what the original's "Show Air Power" command existed to prevent.
  air(body) {
    const planes = room && room.seat && Array.isArray(room.seat.air) ? room.seat.air : [];
    if (!planes.length) {
      body.append(note("No aircraft. Buy one in Buy; it appears here once you hold it."));
      return;
    }
    const table = document.createElement("div");
    table.className = "buytable airtable";
    const head = document.createElement("div");
    head.className = "buyrow head";
    head.append(cell("Plane"), cell("Base"), cell("Away"), cell("Missions"));
    table.append(head);
    for (const plane of planes) {
      const line = document.createElement("div");
      line.className = "buyrow";
      const acts = cell("");
      acts.className = "airmissions";
      for (const mission of Array.isArray(plane.missions) ? plane.missions : []) {
        const button = document.createElement("button");
        button.type = "button";
        // PB-338: this door printed the mission's name and nothing else, so "the rounds shown" in
        // the dialog's own footer was shown nowhere except a hover title - and Paradrop's title is
        // the rule's sentence, not a figure. The visible label now carries missions[].rounds.
        button.textContent = missionButtonLabel(mission);
        // PB-178: the Bomb door names the restricted air radius before the player aims, because a
        // target outside that circle is refused - the player should learn the rule from the door,
        // not from a refusal after a wasted click. The number is the briefing's, so it is the same
        // circle the server charges.
        button.title = mission.allowed === false
          ? "Away for " + plane.roundsLeft + " more rounds."
          : mission.note
            ? mission.note
            : mission.mode === "drop"
            ? "Pick an infantry to drop, then a land cell that is not an enemy city or unit; the aircraft stays home and goes unready for " + mission.rounds + " rounds."
            : mission.mode === "bomb"
            ? "Pick an empty enemy city, base, oil field or capital inside the restricted air radius ("
              + (plane.restrictedReach || "?") + " cells); away for " + mission.rounds + " rounds."
            : mission.mode === "strike"
              ? "Pick the target cell inside the restricted air radius ("
                + (plane.restrictedReach || "?") + " cells); away for " + mission.rounds + " rounds."
              : mission.mode === "transfer"
              ? "Click an entrenched infantry within 3 cells of the aircraft first to fly it loaded (destination inside the restricted radius), or pick a friendly city, base or carrier cell to fly it empty; away for " + mission.rounds + " rounds."
              : "Away for " + mission.rounds + " rounds.";
        button.disabled = mission.allowed === false;
        button.addEventListener("click", () => {
          // A strike, a bombing run or a transfer is aimed: the air dialog names the plane and
          // hands the player the map, because the cell the plane sits on is its base, not the
          // cell meant (T-003). PB-157a: the panel used to omit "bomb", so Air > Bomb sent the
          // mission at the plane's own cell and the server refused every time ("That site is
          // yours." / "needs an enemy site"). The Kit panel's toolRow already armed it; this is
          // the same three arms, so the two doors give one result.
          if (mission.mode === "strike" || mission.mode === "transfer" || mission.mode === "bomb" || mission.mode === "drop") {
            const planePiece = (room.pieces || []).find((piece) => piece.id === plane.id);
            if (planePiece) {
              selected = planePiece;
              startSelectionPulse();
            }
            pendingMission = mission.mode;
            pendingLoad = null;
            say(mission.mode === "transfer"
              ? "Transfer: pick an infantry to carry, then a friendly city or base; or click a friendly city, base or carrier cell to fly it empty."
              : mission.mode === "drop"
                ? "Paradrop: pick an infantry to drop, then a land cell that is not an enemy city or unit."
                : mission.mode === "bomb"
                ? bombArmText(plane.restrictedReach)
                : "Strike: pick the target cell inside the restricted air radius ("
                  + (plane.restrictedReach || "?") + " cells).");
            closeDialog();
            drawMatch();
            return;
          }
          sendOrder({ op: "mission", kind: "mission", piece: plane.id, mode: mission.mode, to: { x: plane.x, y: plane.y } });
          say(pieceLabel(plane.id) + ": " + mission.label + " ordered.");
          closeDialog();
        });
        acts.append(button);
      }
      // PB-299: the PLANE cell reads "Aircraft 1", not "blue:aircraft:1". The wire id stays on the
      // element so a page leg still pins this row to this plane (data-piece), and the title keeps it
      // for a player who wants it.
      const planeName = cell(pieceLabel(plane.id));
      planeName.dataset.piece = String(plane.id);
      planeName.title = String(plane.id);
      line.append(planeName, cell(plane.base || "—"),
        cell(plane.ready ? "ready" : String(plane.roundsLeft) + " rounds"), acts);
      table.append(line);
    }
    // PB-333: this footer is player-facing. It used to explain where the number comes from; it now
    // says what the mission does to the aircraft. Copy only — the duration itself is unchanged and
    // the Away cell still prints it.
    body.append(table, note("A mission takes the aircraft out of action for the rounds shown."));
  },

  kit(body) {
    const tools = toolRow(room);
    body.append(tools || note("This scenario has no late-war tools."));
    // The unit legend (T-014 AC6). It lives here rather than under the map because the map's own
    // legend is terrain, and a player looking up "what is that shape" is already in a panel.
    body.append(unitLegend());
  },

  map(body) {
    const group = document.createElement("div");
    group.className = "dialogbuttons";
    const act = (label, title, run) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.title = title;
      button.addEventListener("click", () => {
        run();
        paintDialog();
      });
      return button;
    };
    group.append(
      act("Zoom in", "Bigger cells (+)", () => zoomStep(1)),
      act("Zoom out", "Smaller cells (-)", () => zoomStep(-1)),
      act("Whole world", "Fit the planet (0)", () => refit()),
      act(viewMode === "political" ? "Ownership: on" : "Ownership: off", "Who holds what (P)",
        () => setViewMode(viewMode === "political" ? "terrain" : "political")),
      act("Map: " + currentTheme().label, "Switch to " + themeById(nextThemeId(themeId)).label + " (T)",
        () => cycleTheme()),
      act(following ? "Stop following" : "Follow piece", "Keep the selected piece centred (F)",
        () => setFollow(!following)),
      // PB-274: the manual's Undo Macro (p.34). The recall keys have no row of their own — nine
      // buttons would crowd a strip the 1024 floor already caps — so the panel names the binding and
      // this row is the way back for a player who recalled onto a box they did not want.
      act("Undo macro", "Back to the view held before the last macro recall", () => undoMacro()),
    );
    const state = document.createElement("p");
    state.className = "dialogfoot";
    state.textContent = "cell " + Math.max(1, Math.round((camera ? camera.scale : 1) / dpr())) +
      " px · " + (following ? "following" : "free") + " · " + viewMode +
      " · theme " + currentTheme().label;
    const macros = document.createElement("p");
    macros.className = "dialogfoot";
    const stored = Object.keys(macroBook().entries()).length;
    macros.textContent = "Macros: " + MACRO_HELP + " " + stored + " of 9 stored.";
    body.append(group, state, macros);
  },

  war(body) {
    const dl = document.createElement("dl");
    dl.className = "dlgrid";
    // PB-245 (manual printed p.31): "A counter in Monitor One tells you how much time remains in
    // mandatory peace; after that, either player can start the war by pressing Begin Hostilities/
    // Cease Fire." p.32 War Status: "only after the mandatory time has elapsed." The counter is the
    // server's own `peace` object - the page never recomputes a deadline.
    const peace = room.peace;
    // PB-308: a layout sandbox has no war to run and no peace to leave. The wire refuses both, so
    // the panel does not paint them; only the readout and Leave remain.
    const controls = warControls(room, inLayout());
    definition(dl, "Blue", room.blue ? (room.blue.kind === "bot" ? "Bot" : room.blue.username) : "—");
    definition(dl, "Red", room.red ? (room.red.kind === "bot" ? "Bot" : room.red.username) : "—");
    definition(dl, "You", room.you || "—");
    definition(dl, "Era", eraName(room.era));
    definition(dl, "Clock", room.clock || "—");
    definition(dl, "Round", String(room.round));
    if (controls.peace) {
      // PB-507: the counter is the server's own M:SS.d label (units / 63.717), the exe's display
      // rate. The page never derives a deadline, and the window is no longer counted in rounds.
      const label = String(peace.label || "0:00.0");
      definition(dl, peace.coldWar ? "Cold war" : "Cease-fire",
        Number(peace.units) > 0 ? label + " of mandatory peace left"
          : "the mandatory peace has elapsed");
    }
    body.append(dl);
    if (controls.peace) {
      const peacetime = document.createElement("p");
      peacetime.className = "dialogfoot";
      peacetime.textContent = "Peacetime: units transfer instantly, oil is neither used nor generated, cities do not go unready, cash still accrues, production may stand on any friendly ground, starting destinations may be set, and the enemy is invisible except to an Intel Scan.";
      body.append(peacetime);
    }
    // The era's capitals, with the holder the server's site records carry, and - once the match is
    // over - which of them fell last. This is the same list the end screen reads, so a player can
    // check the sentence against the board without leaving the panel.
    const capitals = Array.isArray(room.capitalList) && room.capitalList.length
      ? room.capitalList
      : (room.result && Array.isArray(room.result.capitals) ? room.result.capitals : null);
    if (capitals && capitals.length) {
      const reason = room.result && room.result.lastCapital;
      const label = document.createElement("p");
      label.className = "dialoglabels";
      label.textContent = reason && reason.name
        ? "Capitals — " + reason.name + " fell last, round " + reason.round
        : "Capitals";
      const list = document.createElement("ul");
      list.className = "reserves";
      for (const capital of capitals) {
        const item = document.createElement("li");
        item.textContent = capital.name + " — " + (capital.owner || "neutral");
        list.append(item);
      }
      body.append(label, list);
    }
    const group = document.createElement("div");
    group.className = "dialogbuttons";
    // PB-245 (p.31-32): Begin Hostilities / Cease Fire, exactly as the manual's War Status names it.
    // The server owns the mandatory counter and the refusal; the button is only disabled while the
    // server says the counter is still running, so a click can never be the page's own guess about
    // the deadline. Without this control an accepted cease fire is a war the page cannot restart.
    if (controls.begin) {
      const begin = document.createElement("button");
      begin.type = "button";
      begin.textContent = "Begin Hostilities";
      begin.disabled = peace.canResume !== true;
      begin.title = peace.canResume
        ? "Start the war again. Both sides leave the peace, and starting destinations move."
        : "The mandatory peace has not elapsed yet.";
      begin.addEventListener("click", () => send({ op: "resume_war" }));
      group.append(begin);
    }
    // PB-308: the sandbox clock is held and the server refuses run/hold in a layout, so the page
    // does not offer a clock button that can only be refused there.
    if (controls.clock) {
      const run = document.createElement("button");
      run.type = "button";
      run.textContent = room.clock === "running" ? "Hold the clock" : "Run the clock";
      // PB-199 (AC c): the panel's clock control is the same op as the strip's ▶, so it reads the
      // same `over` byte and is dead on a finished war.
      run.disabled = Boolean(room.over);
      run.title = room.over ? "The match is over." : "";
      run.addEventListener("click", () => {
        if (room.over) return;
        send({ op: room.clock === "running" ? "hold" : "run" });
      });
      group.append(run);
    }
    const leave = document.createElement("button");
    leave.type = "button";
    leave.className = "ghost";
    leave.textContent = "Leave the match";
    // PB-199 (AC d): "Leave the match" throws the war away exactly like Quit, so it asks the same
    // way Quit, New and Resign do - one click must not end a match.
    leave.addEventListener("click", () => {
      // T-034 step 3: the question says what the click does. A live two-human war is scored as
      // abandoned (a rated loss for the leaver); everything else is still thrown away ("not kept").
      const question = forfeitLive(room)
        ? "Leave this match? The war counts as abandoned: your opponent wins it."
        : "Leave this match and return to the lobby? It is not kept.";
      if (!confirm(question)) return;
      send({ op: "leave" });
    });
    // PB-309 (manual p.35 l.1126-1127): "you can actually switch sides during a game. To do this,
    // press Switch Sides. This only works in a solo game or a game against 'no opponent.'" The door
    // is on the live war's own panel - a film's four views are not this control. It is offered in a
    // two-player war too and the SERVER answers with the manual's limit, because a disabled button
    // says nothing and a hidden one teaches a rule nobody reads.
    if (controls.sides) {
      const swap = document.createElement("button");
      swap.type = "button";
      swap.id = "switchSidesBtn";
      swap.className = "ghost";
      swap.textContent = "Switch Sides";
      swap.title = "Play the other side. The computer takes the side you leave.";
      swap.addEventListener("click", () => send({ op: "switch_sides" }));
      group.append(swap);
    }
    // PB-584 (manual p.38 l.1465-1469): "You can turn this solo game into a two-player game by
    // pressing Solo to Two-Player." The name prompt is the manual's transfer step, ported: the
    // war stays on this server and the named account takes the computer's side where it stands.
    // The server owns the seat table, so the button only asks who and then sends the op.
    if (controls.twoPlayer) {
      const solo = document.createElement("button");
      solo.type = "button";
      solo.id = "soloToTwoBtn";
      solo.className = "ghost";
      solo.textContent = "Solo to Two-Player";
      solo.title = "Hand the computer's side to another player at this round. The board does not move until they accept.";
      solo.addEventListener("click", () => {
        const who = (window.prompt("Who takes the computer's side? Type their display name.", "") || "").trim();
        if (!who) return;
        send({ op: "solo_to_two", user: who });
      });
      group.append(solo);
    }
    // PB-310 (manual p.35 l.1115-1120): "By pressing Toggle Show-Who, you can switch to 'Show Common'
    // mode, which displays only those enemy units in scanning range - and only those of your units
    // that are in the scanning range of an enemy!" The label carries the mode that is ON; the server
    // owns both the filtered set and the spotted ids, so this button sends an op and never filters.
    if (controls.showWho) {
      const on = Boolean(room.showCommon && room.showCommon.on);
      const who = document.createElement("button");
      who.type = "button";
      who.id = "showCommonBtn";
      who.className = "ghost";
      who.textContent = "Toggle Show-Who: " + (on ? "Common" : "Normal");
      who.title = on
        ? "Back to your own units and the enemy units you can see."
        : "Show only the units each side can see.";
      who.addEventListener("click", () => send({ op: "show_common" }));
      group.append(who);
    }
    group.append(leave);
    body.append(group);
    if (room.note) body.append(note(room.note));
  },

  log(body) {
    if (!log.lines.length) {
      body.append(note("Nothing has happened yet. The clock reports itself here once it runs."));
      return;
    }
    const list = document.createElement("ol");
    list.className = "roundLog";
    list.id = "roundLog";
    // The reader's own scrolling is the only thing that unpins the view: arriving state never does.
    list.addEventListener("scroll", () => {
      logView.scrollTop = list.scrollTop;
      logView.pinned = isAtBottom({ scrollTop: list.scrollTop, clientHeight: list.clientHeight, scrollHeight: list.scrollHeight });
      if (logView.pinned) logView.pending = 0;
      syncLogJump(list);
    });
    body.append(list);
    paintLog(list);
  },

  // T-031 step 3: the War Films list. A film opens only when a match is over, which is the server's
  // rule (room 7683 condition 1): the list it answers with contains finished wars only.
  films(body) {
    if (filmListError) body.append(note(filmListError));
    if (!filmList) {
      body.append(note("Reading your films…"));
      loadFilmList().then(() => {
        if (openDialogId === "films") paintDialog();
      });
      return;
    }
    if (!filmList.length) {
      body.append(note("No finished wars yet. A film opens when a match is over; a live match has none."));
      return;
    }
    const list = document.createElement("div");
    list.className = "filmList";
    for (const row of filmList) {
      const line = document.createElement("div");
      line.className = "filmRow";
      const when = String(row.ended_at || "").slice(0, 16).replace("T", " ");
      const who = [row.blue_user || "?", row.red_user || "?"].join(" v ");
      const text = document.createElement("span");
      text.textContent = (row.era || "?") + " · " + who + " · " + when +
        " · " + (Number(row.rounds) || 0) + " rounds · " + (row.winner ? row.winner + " won" : "no winner");
      const watch = document.createElement("button");
      watch.type = "button";
      watch.className = "buy";
      watch.textContent = "Watch";
      watch.dataset.film = String(row.id);
      watch.addEventListener("click", () => openFilmById(row.id));
      line.append(text, watch);
      list.append(line);
    }
    body.append(list, note("A film is the war as it was recorded: every round, both sides. Show Red / Show Blue / Show Common / Show Both are the original's own view toggles."));
  },

  // T-031 step 4 (PM 11373 §4c): the board. Top 20 plus your own row, per war and overall. The rows
  // are the server's aggregates verbatim - the page adds no counter of its own, so the view cannot
  // disagree with /api/leaderboard.
  leaderboard(body) {
    // A failed read is a stated failure with a retry, never a repaint loop that re-fetches on every
    // frame: the error is sticky until the player asks again.
    if (leaderboardError) {
      body.append(note(leaderboardError));
      const again = document.createElement("button");
      again.type = "button";
      again.textContent = "Try again";
      again.addEventListener("click", () => {
        leaderboardError = "";
        leaderboardData = null;
        paintDialog();
      });
      body.append(again);
      return;
    }
    if (!leaderboardData) {
      body.append(note("Reading the board…"));
      loadLeaderboard().then(() => {
        if (openDialogId === "leaderboard") paintDialog();
      });
      return;
    }
    const data = leaderboardData;
    const tabs = document.createElement("div");
    tabs.className = "lbtabs";
    const tab = (era, label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "lbtab" + (leaderboardEra === era ? " on" : "");
      button.textContent = label;
      button.dataset.era = era || "all";
      button.addEventListener("click", () => {
        leaderboardEra = era;
        paintDialog();
      });
      tabs.append(button);
    };
    tab("", "Overall");
    for (const era of data.eras || []) {
      tab(String(era), String(era) === "9999" ? "Concealed" : String(era));
    }
    body.append(tabs);
    // PB-421: the opponent split, the second tab row. Two sides - a war against a human and a war
    // against the computer - read from the stored opponent column by the server. A computer war keeps
    // the bot's level as its key; this view shows the whole computer side, and T-034 will select one
    // level with the same filter. The page never filters rows itself: changing a side re-reads.
    const versus = document.createElement("div");
    versus.className = "lbtabs lbvs";
    const side = (key, label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "lbtab" + (leaderboardOpponent === key ? " on" : "");
      button.textContent = label;
      button.dataset.opponent = key || "all";
      button.addEventListener("click", () => {
        if (leaderboardOpponent === key) return;
        leaderboardOpponent = key;
        leaderboardData = null;
        paintDialog();
      });
      versus.append(button);
    };
    side("", "All wars");
    side("human", "vs a human");
    side("computer", "vs the computer");
    body.append(versus);
    const splitLabel = leaderboardOpponent === "human" ? " against a human"
      : leaderboardOpponent === "computer" ? " against the computer" : "";
    const rows = leaderboardEra ? (data.byEra && data.byEra[leaderboardEra]) || [] : data.overall || [];
    // PB-422: the caller's own row comes from the server, not from the table it is looking at. A test
    // account is out of every table and out of the count, so a search of `rows` would lose it; `you`
    // (and `youByEra`, so a tab switch does not show the overall row under an era header) is resolved
    // from the caller's account before the ranking filter and says `rank: null` when it is unranked.
    const own = leaderboardEra
      ? (data.youByEra && data.youByEra[leaderboardEra]) || null
      : data.you || null;
    if (!rows.length && !own) {
      body.append(note("No ranked matches" + splitLabel + " yet. A war is counted when it ends; a live war is not."));
      return;
    }
    const table = document.createElement("div");
    table.className = "lbtable";
    const head = document.createElement("div");
    head.className = "lbrow head";
    head.append(cell("Rank"), cell("Player"), cell("W"), cell("L"), cell("Resigned"));
    table.append(head);
    const line = (row) => {
      const el = document.createElement("div");
      el.className = "lbrow" + (row.username === me ? " you" : "");
      el.dataset.player = row.username;
      // An unranked row has no position; a dash says so instead of inventing a rank.
      el.append(cell(row.rank === null || row.rank === undefined ? "—" : String(row.rank)),
        cell(row.username), cell(String(row.wins)), cell(String(row.losses)), cell(String(row.resigns)));
      return el;
    };
    const top = rows.slice(0, 20);
    for (const row of top) table.append(line(row));
    const listed = own ? rows.some((row) => row.username === own.username) : false;
    if (own && !listed) {
      if (rows.length) {
        const gap = document.createElement("div");
        gap.className = "lbgap";
        gap.textContent = "…";
        table.append(gap);
      }
      table.append(line(own));
    }
    body.append(table);
    const where = leaderboardEra ? (leaderboardEra === "9999" ? "the concealed war" : leaderboardEra) : "all wars";
    body.append(note("Ranked by wins, then fewer losses, then fewer resignations. A resignation is its own column, not a loss; guests and bot seats are not ranked. A war against a computer opponent counts under vs the computer. " +
      rows.length + " ranked account(s) in " + where + splitLabel + "." +
      (own && (own.rank === null || own.rank === undefined)
        ? (own.played > 0
            ? " Your account is a live test account, so it is shown here but not ranked."
            : " Your account has no finished war on this side yet, so it is shown at zero.")
        : "")));
  },
};

// ---- War Films: the replay state, the transport and the four toggles (T-031 step 3) ----------
// A film is a REPLAY. It does not touch the live room, the socket or the clock: `film` is non-null
// only while one is being watched, and drawMatch() paints the film instead of the room in that state.
// The view model (what a frame paints, what each Show means) lives in film.mjs, where the node tests
// drive the same functions - so the toggle cannot mean one thing on the page and another in a test.
let film = null;
let filmList = null;
let filmListError = "";
let filmTimer = null;
let filmBarEl = null;
let filmMoreFrames = 0;

async function loadFilmList(force = false) {
  if (filmList && !force) return filmList;
  filmListError = "";
  try {
    const response = await fetch("/api/matches?limit=50", { headers: { accept: "application/json" } });
    if (response.status === 401) {
      filmListError = "Sign in to see your films.";
      filmList = [];
      return filmList;
    }
    const body = await response.json();
    filmList = Array.isArray(body && body.matches) ? body.matches : [];
    return filmList;
  } catch (err) {
    filmListError = "Could not read your films: " + (err && err.message ? err.message : String(err));
    filmList = [];
    return filmList;
  }
}

function openFilms() {
  openDialogId = "films";
  paintDialog();
}

// T-031 step 4: the board's data, read once per open (a war that just ended must show up). The page
// never tallies anything itself: /api/leaderboard is the count, and the view prints it.
let leaderboardData = null;
let leaderboardError = "";
let leaderboardEra = "";
// PB-421: the opponent split the board is showing. "" is the whole board; "human" and "computer" are
// the two sides. The split is a SERVER filter (the stored opponent column), so changing it re-reads
// the board instead of filtering the rows the page already has.
let leaderboardOpponent = "";

async function loadLeaderboard(force = false, opponent = leaderboardOpponent) {
  if (leaderboardData && !force) return leaderboardData;
  leaderboardError = "";
  try {
    const query = opponent ? "?opponent=" + encodeURIComponent(opponent) : "";
    const response = await fetch("/api/leaderboard" + query, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("/api/leaderboard answered " + response.status);
    leaderboardData = await response.json();
    return leaderboardData;
  } catch (err) {
    leaderboardError = "Could not read the board: " + (err && err.message ? err.message : String(err));
    leaderboardData = null;
    return null;
  }
}

function openLeaderboard() {
  // Re-read on every open: the board is a count of finished wars, and the last war may have ended a
  // second before the click. PB-421: a fresh open starts on the whole board, not the last split.
  leaderboardData = null;
  leaderboardOpponent = "";
  leaderboardEra = "";
  openDialogId = "leaderboard";
  paintDialog();
}

async function openFilmById(id) {
  const name = String(id || "");
  if (!name) return;
  try {
    const metaResponse = await fetch("/api/matches/" + encodeURIComponent(name), { headers: { accept: "application/json" } });
    if (metaResponse.status !== 200) throw new Error("HTTP " + metaResponse.status);
    const meta = await metaResponse.json();
    const pageResponse = await fetch("/api/matches/" + encodeURIComponent(name) + "/rounds?from=0", { headers: { accept: "application/json" } });
    if (pageResponse.status !== 200) throw new Error("HTTP " + pageResponse.status);
    const page = await pageResponse.json();
    film = emptyFilm();
    film.meta = meta.film;
    film.start = meta.film && meta.film.start ? meta.film.start : {};
    film.frames = (Array.isArray(page && page.frames) ? page.frames : []).map((row) => row.frame);
    filmMoreFrames = Number(page && page.rounds) || film.frames.length;
    film.at = 0;
    closeDialog();
    buildFilmBar();
    syncFilmBar();
    drawMatch();
  } catch (err) {
    say("That film could not be opened: " + (err && err.message ? err.message : String(err)));
  }
}

// A 400-round war is three windows of 200 frames, and the reader must not have to know that. The
// next window is fetched when playback reaches the end of the one it holds.
async function loadMoreFrames() {
  if (!film || !film.meta) return false;
  if (frameCount(film) >= filmMoreFrames) return false;
  try {
    const response = await fetch("/api/matches/" + encodeURIComponent(film.meta.id) + "/rounds?from=" + frameCount(film),
      { headers: { accept: "application/json" } });
    if (response.status !== 200) return false;
    const page = await response.json();
    const more = (Array.isArray(page && page.frames) ? page.frames : []).map((row) => row.frame);
    if (!more.length) {
      filmMoreFrames = frameCount(film);
      return false;
    }
    film.frames.push(...more);
    return true;
  } catch {
    return false;
  }
}

function scheduleFilm() {
  clearTimeout(filmTimer);
  filmTimer = null;
  if (!film || !film.playing) return;
  filmTimer = setTimeout(async () => {
    if (!film || !film.playing) return;
    if (film.at + 1 < frameCount(film) || await loadMoreFrames()) {
      film.at += 1;
      drawMatch();
      syncFilmBar();
      scheduleFilm();
      return;
    }
    film.playing = false;
    syncFilmBar();
  }, frameDelayMs(film.speed));
}

function filmPlay() {
  if (!film) return;
  if (film.playing) {
    film.playing = false;
    clearTimeout(filmTimer);
    filmTimer = null;
  } else {
    if (film.at + 1 >= frameCount(film)) film.at = 0;
    film.playing = true;
    scheduleFilm();
  }
  syncFilmBar();
  drawMatch();
}

function filmStep(delta) {
  if (!film) return;
  stepFilm(film, delta);
  clearTimeout(filmTimer);
  filmTimer = null;
  syncFilmBar();
  drawMatch();
}

function filmSpeed() {
  if (!film) return;
  film.speed = nextSpeed(film.speed);
  syncFilmBar();
  if (film.playing) scheduleFilm();
}

function filmShow(show) {
  if (!film) return;
  toggleShow(film, show);
  syncFilmBar();
  drawMatch();
}

function exitFilm() {
  if (!film) return;
  film.playing = false;
  clearTimeout(filmTimer);
  filmTimer = null;
  film = null;
  if (filmBarEl) filmBarEl.classList.add("hidden");
  // The lobby owns the page again; the film borrowed the in-match layout to show the map.
  document.body.classList.remove("filming");
  if (!room) {
    document.body.classList.remove("in-match");
    const ctx = board.getContext("2d");
    paintMatch(ctx, boardPayload, null, {
      view: viewForCanvas(), satellites: [], theme: currentTheme(), atlas: fontAtlas,
      badgeMinPx: BADGE_MIN_PX * dpr(), badgeSprites,
    });
    return;
  }
  drawMatch();
}

// PB-305: Film to Game (manual p.38 l.1170). The round on screen is the setup the solo game starts
// from; the server reads the film from its own store, seats this account on the side it played, and
// hands the computer the other side. The page then asks for its own frame (`sync`) - the same path
// Resume Saved War takes, so a reconnect cannot lose the room.
async function filmToGame() {
  if (!film || !film.meta) return;
  const frame = filmFrame(film, film.at);
  if (!frame) { say("That film has no round to play."); return; }
  if (frame.state && frame.state.over) {
    say("That is the war's last round; there is nothing left to play.");
    return;
  }
  film.playing = false;
  clearTimeout(filmTimer);
  filmTimer = null;
  try {
    const response = await fetch("/api/matches/" + encodeURIComponent(film.meta.id) + "/to-game", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ round: frame.round }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) { say("Sign in to play a film."); return; }
    if (!response.ok || !body || !body.ok) {
      say((body && body.error) || "That round could not be played.");
      return;
    }
    exitFilm();
    send({ op: "sync" });
    say("Film to Game: " + String(body.era) + " from round " + String(body.round) +
      ". You play " + String(body.side) + ". The clock is held.");
  } catch (err) {
    say("That round could not be played: " + (err && err.message ? err.message : String(err)));
  }
}

function filmButton(label, title, run, id) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "navbtn";
  button.textContent = label;
  button.title = title;
  if (id) button.id = id;
  button.addEventListener("click", run);
  return button;
}

function buildFilmBar() {
  if (filmBarEl) {
    filmBarEl.classList.remove("hidden");
    document.body.classList.add("in-match", "filming");
    return;
  }
  const bar = document.createElement("div");
  bar.id = "filmbar";
  bar.className = "filmbar";
  const label = document.createElement("span");
  label.id = "filmLabel";
  label.className = "filmLabel";
  const log = document.createElement("ol");
  log.id = "filmLog";
  log.className = "filmLog";
  const row = document.createElement("div");
  row.className = "filmControls";
  row.append(
    filmButton("\u25C0", "Previous round", () => filmStep(-1), "filmPrev"),
    filmButton("Play", "Play or pause the film", filmPlay, "filmPlay"),
    filmButton("\u25B6", "Next round", () => filmStep(1), "filmNext"),
    filmButton("1x", "Playback speed", filmSpeed, "filmSpeed"),
  );
  for (const show of FILM_SHOWS) {
    const button = filmButton(FILM_SHOW_LABELS[show], "The original's film view toggles", () => filmShow(show),
      "filmShow" + show.charAt(0).toUpperCase() + show.slice(1));
    button.dataset.show = show;
    row.append(button);
  }
  row.append(filmButton("Close film", "Leave the film and go back to the lobby", exitFilm, "filmExit"));
  // PB-305: Film to Game (manual p.38 l.1170). The original offered it during the replay, at any
  // point; the round on screen is the setup the game starts from. Added before Save/Load so the
  // player's own copy of the film is not mistaken for the only thing the bar can do.
  row.append(filmButton("Film to Game", "Start a solo game from the round on screen", filmToGame, "filmToGame"));
  // §4 (ii): a film leaves the browser as a .film file and comes back through the file picker. Both
  // are the player's own act on a finished war; neither touches the live room.
  row.append(
    filmButton("Save film", "Download this film as a .film file", saveFilmFile, "filmSave"),
    filmButton("Load film", "Open a .film file from this machine", () => pickFilmFile(), "filmLoad"),
  );
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".film,application/json";
  picker.id = "filmFile";
  picker.className = "hidden";
  picker.addEventListener("change", () => loadFilmFile(picker));
  const digest = document.createElement("span");
  digest.id = "filmDigest";
  digest.className = "filmDigest";
  bar.append(label, digest, row, log, picker);
  document.body.append(bar);
  document.body.classList.add("in-match", "filming");
  filmBarEl = bar;
}

function syncFilmBar() {
  if (!filmBarEl || !film) return;
  const play = document.getElementById("filmPlay");
  if (play) play.textContent = film.playing ? "Pause" : "Play";
  const speed = document.getElementById("filmSpeed");
  if (speed) speed.textContent = FILM_SPEED_LABELS[film.speed] || String(film.speed) + "x";
  for (const show of FILM_SHOWS) {
    const button = document.getElementById("filmShow" + show.charAt(0).toUpperCase() + show.slice(1));
    if (button) {
      button.classList.toggle("armed", film.show === show);
      button.setAttribute("aria-pressed", film.show === show ? "true" : "false");
    }
  }
  syncFilmDigest();
  const label = document.getElementById("filmLabel");
  if (label) {
    const room0 = filmRoomAt(film, film.at);
    const end = room0.over ? " · the last round" : "";
    label.textContent = "Film · " + String(room0.era || "?") + " · round " + room0.round +
      " · frame " + (film.at + 1) + " of " + frameCount(film) + end;
  }
  // The film's log is the recorded events up to this frame, rendered as recorded - never re-derived.
  const log = document.getElementById("filmLog");
  if (log) {
    log.textContent = "";
    const rows = [];
    for (let i = 0; i <= film.at && i < frameCount(film); i += 1) rows.push(...filmEventRows(film.frames[i]));
    for (const row of rows.slice(-40)) {
      const line = document.createElement("li");
      line.textContent = "r" + row.round + " · " + row.text;
      log.append(line);
    }
  }
}

// §4 (i): the digest the player can read. The check is computed from the film's LAST frame, not from
// the round on screen, and it is recomputed when the film opens, when more frames arrive and when a
// file is loaded - never hard-coded to "verified". While it is being computed the line says so.
function syncFilmDigest() {
  const el = document.getElementById("filmDigest");
  if (!el || !film) return;
  if (film.digest && film.digestFor === frameCount(film)) {
    el.textContent = digestText(film.digest);
    el.title = film.digest.reason || "";
    el.classList.toggle("bad", Boolean(film.digest.expected && film.digest.actual && !film.digest.ok));
    return;
  }
  el.textContent = "digest …";
  el.title = "Recomputing the last frame's digest";
  el.classList.remove("bad");
  const mine = film;
  digestCheck(mine).then((result) => {
    if (film !== mine) return; // a different film opened while this digest was being computed
    mine.digest = result;
    mine.digestFor = frameCount(mine);
    const again = document.getElementById("filmDigest");
    if (!again) return;
    again.textContent = digestText(result);
    again.title = (result.reason || "") + (result.actual ? " · " + result.actual.slice(0, 16) + "…" : "");
    again.classList.toggle("bad", Boolean(result.expected && result.actual && !result.ok));
  }).catch((err) => {
    const again = document.getElementById("filmDigest");
    if (again) again.textContent = "digest unread (" + (err && err.message ? err.message : String(err)) + ")";
  });
}

// §4 (ii): Save. The download is the whole film as JSON; the name carries the era and the room id so
// two wars do not overwrite each other in a downloads folder.
function saveFilmFile() {
  if (!film) return;
  const envelope = filmEnvelope(film);
  if (!envelope) { say("There is no film to save."); return; }
  const blob = new Blob([JSON.stringify(envelope)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filmFileName(film);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  say("Saved " + filmFileName(film) + ".");
}

function pickFilmFile() {
  const picker = document.getElementById("filmFile");
  if (picker) picker.click();
}

async function loadFilmFile(picker) {
  const file = picker && picker.files && picker.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const read = filmFromEnvelope(text);
    if (read.error) { say(read.error); return; }
    film = read.film;
    filmMoreFrames = frameCount(film);
    film.playing = false;
    clearTimeout(filmTimer);
    filmTimer = null;
    syncFilmBar();
    drawMatch();
    say("Loaded " + file.name + " · " + frameCount(film) + " frames.");
  } catch (err) {
    say("That film could not be read: " + (err && err.message ? err.message : String(err)));
  } finally {
    if (picker) picker.value = "";
  }
}

function drawFilmFrame() {
  const ctx = board.getContext("2d");
  const view = viewForCanvas();
  const frameRoom = filmRoomAt(film, film.at);
  const result = paintMatch(ctx, boardPayload, frameRoom, {
    view,
    own: null,
    satellites: [],
    badgeMinPx: BADGE_MIN_PX * dpr(),
    badgeSprites,
    theme: currentTheme(),
    atlas: fontAtlas,
    viewMode: "terrain",
  });
  lastPaint = {
    mode: "film",
    layers: result.layers ? result.layers.slice() : [],
    painted: result.painted || 0,
    political: 0,
    fogged: 0,
  };
}

document.getElementById("filmsBtn")?.addEventListener("click", openFilms);
document.getElementById("leaderboardBtn")?.addEventListener("click", openLeaderboard);

function paintDialog() {
  const panel = document.getElementById("dialog");
  const body = document.getElementById("dialogBody");
  if (!panel || !body) return;
  for (const button of document.querySelectorAll(".navbtn")) {
    button.classList.toggle("armed", button.dataset.dialog === openDialogId);
    // PB-147: the Buy control is disabled while the match is over, and enabled again by the next
    // match. The panel repaint carries the same rule as renderRoom, so a close and a frame agree.
    if (button.dataset.dialog === "buy") button.disabled = Boolean(room && room.over);
  }
  // A state refresh closes a panel that is a view of a match the page no longer has. The film list is
  // a lobby panel, so it survives having no room (T-031); it is closed by the player, like every other
  // panel (dialogstate's own rule).
  if (!room && openDialogId !== "films" && openDialogId !== "leaderboard") openDialogId = dialogAfter(openDialogId, { type: "refresh", room: false });
  if (!openDialogId) {
    panel.classList.add("hidden");
    return;
  }
  const item = navFor(openDialogId);
  const painter = DIALOG_PAINTERS[openDialogId];
  // The two lobby panels are not in NAV (a match strip has no business offering them), so they carry
  // their own title and hint here.
  const lobbyPanel = LOBBY_PANELS[openDialogId] || null;
  document.getElementById("dialogTitle").textContent = item ? item.title : lobbyPanel ? lobbyPanel.title : openDialogId;
  // PB-308: the War hint must not promise "the clock, and the way out" inside a layout sandbox.
  document.getElementById("dialogHint").textContent = item ? navHint(item, inLayout()) : lobbyPanel ? lobbyPanel.hint : "";
  // A state refresh redraws the body, so put back what the player was looking at: the scroll
  // position and the focused control. Closing is the player's decision, not the clock's.
  const view = keepView(body.scrollTop, document.activeElement && body.contains(document.activeElement)
    ? focusKeyOf(document.activeElement)
    : "");
  body.textContent = "";
  panel.classList.remove("hidden");
  if (!painter) return;
  // A dialogue that throws used to leave an empty panel with no explanation. Draw the failure instead:
  // the player gets a sentence, and the console keeps the stack.
  try {
    painter(body);
  } catch (err) {
    body.textContent = "";
    body.append(note("This panel failed to draw: " + (err && err.message ? err.message : String(err))));
    throw err;
  }
  body.scrollTop = view.scrollTop;
  if (view.focusKey) {
    const again = [...body.querySelectorAll("*")].find((element) => focusKeyOf(element) === view.focusKey);
    if (again && typeof again.focus === "function") again.focus({ preventScroll: true });
  }
}

function buildNav() {
  const box = document.getElementById("nav");
  if (!box) return;
  for (const item of NAV) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "navbtn";
    button.dataset.dialog = item.id;
    button.textContent = item.label;
    button.title = item.hint;
    button.addEventListener("click", () => openDialog(item.id));
    box.append(button);
  }
  // PB-263: the message level is the one command in the manual's menu bar (p.32) that opens no
  // dialogue - it cycles a setting - so it is a direct control beside the commands, and its own
  // readout is the current level.
  const msg = document.createElement("button");
  msg.type = "button";
  msg.id = "msgLevelBtn";
  msg.className = "navbtn msgbtn";
  msg.dataset.level = String(messageLevel);
  const readout = document.createElement("span");
  readout.id = "msgLevelReadout";
  readout.setAttribute("aria-live", "polite");
  readout.textContent = messageLevelReadout(messageLevel);
  msg.append(readout);
  msg.addEventListener("click", cycleMessageLevel);
  box.append(msg);
  // PB-458: Previous Message (manual p.19 l.507). Same shape as the film bar's Previous/Next round
  // pair (PB-304): two buttons holding one delta each, and one sync function that repaints the state
  // both of them read. The bar itself stays a single line - review does not open a panel.
  const prevMsg = document.createElement("button");
  prevMsg.type = "button";
  prevMsg.id = "prevMsgBtn";
  prevMsg.className = "navbtn msgbarstep";
  prevMsg.textContent = "\u25C0";
  prevMsg.addEventListener("click", () => stepMessageBar(-1));
  box.append(prevMsg);
  const nextMsg = document.createElement("button");
  nextMsg.type = "button";
  nextMsg.id = "nextMsgBtn";
  nextMsg.className = "navbtn msgbarstep";
  nextMsg.textContent = "\u25B6";
  nextMsg.addEventListener("click", () => stepMessageBar(1));
  box.append(nextMsg);
  syncMsgBarButtons();
  syncMessageLevel();
  // PB-272: the two commands the manual's menu bar has and this strip did not — Show Paths and
  // Satellite Mode. Neither opens a dialogue, so both are direct controls beside the commands, same
  // shape as the message level. The rows exist because the keydown handler deliberately ignores keys
  // typed into a field: while the chat entry has focus `d` is text, and a row is the only way to
  // toggle without clicking out of it. There is no on-screen shortcut legend to update — this strip
  // is the discovery surface.
  const paths = document.createElement("button");
  paths.type = "button";
  paths.id = "showPathsBtn";
  paths.className = "navbtn pathbtn";
  paths.textContent = "Paths";
  // PB-456: no provenance in a player-facing title. The default-off choice is a port decision and
  // lives in render.mjs's comment beside the setting, where a maintainer looks for it.
  paths.title = "Show Paths (D): every own unit's ordered path as a line, in the whole-world view and "
    + "in zoom.";
  paths.addEventListener("click", toggleShowPaths);
  box.append(paths);
  syncShowPaths();
  // PB-846: the manual's Show Destinations (p.21) — the same direct-control shape as Show Paths
  // above, for the same reason: while a field has focus `v` is text, and the row is the way in.
  const dests = document.createElement("button");
  dests.type = "button";
  dests.id = "showDestinationsBtn";
  dests.className = "navbtn destbtn";
  dests.textContent = "Destinations";
  dests.title = "Show Destinations (V): every own unit's destination as a line — peacetime intents "
    + "and wartime paths — in the whole-world view and in zoom.";
  dests.addEventListener("click", toggleShowDestinations);
  box.append(dests);
  syncShowDestinations();
  const sats = document.createElement("button");
  sats.type = "button";
  sats.id = "satelliteModeBtn";
  sats.className = "navbtn satbtn";
  sats.textContent = "Satellites";
  sats.title = "Satellite Mode (S): both sides' satellites and the ground each one scans. The same view "
    + "the key reaches.";
  sats.addEventListener("click", toggleSatelliteMode);
  box.append(sats);
  syncSatelliteMode();
}

document.getElementById("dialogClose")?.addEventListener("click", closeDialog);
buildNav();

// ---- PB-205: Save Game and Resume Saved War ------------------------------------------------
//
// A named slot is the room store's own body under a name (server/slots.mjs); the page never packs a
// match. The two panels below are NOT part of the dialogue machinery on purpose: an open dialogue is
// repainted on every room frame, and a repaint would replace a half-typed war name. This form keeps
// its own input node; only the slot lists inside it are redrawn.
let saveSlots = [];
// The two-player resume this page staked and is waiting on: the room appears when the other seat
// selects the same war (manual p.37 l.1146-1150), and closing the panel abandons the claim.
let pendingResume = null;
// PB-584: the handover sentence is the manual's toast. One per room per page load, so a frame that
// repeats the note (every full frame carries it) does not re-toast, and a reload still shows it once.
const handoverToasted = new Set();
const savePanel = document.getElementById("savePanel");
const saveForm = document.getElementById("saveForm");
const saveName = document.getElementById("saveName");
const saveStatus = document.getElementById("saveStatus");
const saveConfirm = document.getElementById("saveConfirm");
const saveConfirmText = document.getElementById("saveConfirmText");
const saveExisting = document.getElementById("saveExisting");
const saveOverwrite = document.getElementById("saveOverwrite");
const saveBtn = document.getElementById("saveBtn");
const slotsPanel = document.getElementById("slotsPanel");
const slotsStatus = document.getElementById("slotsStatus");
const slotList = document.getElementById("slotList");
const resumeWarBtn = document.getElementById("resumeWarBtn");

// One POST that keeps the server's fields on a refusal. `post()` throws the message alone, and the
// save panel needs the `exists` flag to turn a refused duplicate into its own confirmation step.
async function slotPost(url, body) {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function readSlots() {
  const res = await fetch("/api/slots", { credentials: "same-origin", cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not read your saved wars.");
  return Array.isArray(data.slots) ? data.slots : [];
}

// How a slot reads to a player: a name, the year and round, who sat where, and the purse the
// viewer held. No piece ids, no side:kind keys (PB-300's rule, applied here from the start).
function slotMeta(slot) {
  const players = (slot.players || [])
    .map((seat) => (seat.kind === "bot" ? "Computer" : String(seat.name || "Player")))
    .join(" vs ");
  const cash = slot.cash === null || slot.cash === undefined ? "" : " \u00b7 " + formatBillions(slot.cash) + "b";
  return eraName(slot.era) + " \u00b7 round " + slot.round + (players ? " \u00b7 " + players : "") + cash;
}

// PB-326: picking a row is the overwrite path (manual p.36 l.1143), not a second dialog. Both this
// and the typed-duplicate branch of the submit handler call it, so the sentence and the confirm are
// one producer's (web/public/saveslots.mjs), and the name field carries the picked title.
function promptOverwrite(slot) {
  const pick = saveRowPick(slot, slotMeta(slot));
  saveName.value = pick.name;
  saveConfirmText.textContent = pick.sentence;
  saveConfirm.classList.remove("hidden");
  saveStatus.textContent = "";
  saveOverwrite?.focus();
}

function paintSaveExisting() {
  saveExisting.textContent = "";
  if (!saveSlots.length) {
    const none = document.createElement("li");
    none.className = "slotmeta";
    none.textContent = "No saved wars yet.";
    saveExisting.append(none);
    return;
  }
  for (const slot of saveSlots) {
    // A button, not a styled <li>: Enter and Space arrive as a click with no key handler of our own,
    // focus lands on the row, and `.slotrow` supplies the pointer cursor. No id is written to the
    // row or the confirm - the title and its summary line are the whole row.
    const item = document.createElement("li");
    const row = document.createElement("button");
    row.type = "button";
    row.className = "slotrow pick";
    row.dataset.name = slot.name;
    const title = document.createElement("span");
    title.className = "slottitle";
    title.textContent = slot.name;
    const meta = document.createElement("span");
    meta.className = "slotmeta";
    meta.textContent = slotMeta(slot);
    row.append(title, meta);
    row.addEventListener("click", () => promptOverwrite(slot));
    item.append(row);
    saveExisting.append(item);
  }
}

function paintSlotList(list) {
  slotList.textContent = "";
  if (!list.length) {
    slotsStatus.textContent = "No saved wars yet. Save one from a match with the Save button.";
    return;
  }
  slotsStatus.textContent = "";
  for (const slot of list) {
    const item = document.createElement("li");
    const row = document.createElement("button");
    row.type = "button";
    row.className = "slotrow";
    row.dataset.slot = slot.id;
    row.dataset.name = slot.name;
    const title = document.createElement("span");
    title.className = "slottitle";
    title.textContent = slot.name;
    const meta = document.createElement("span");
    meta.className = "slotmeta";
    meta.textContent = slotMeta(slot);
    row.append(title, meta);
    row.addEventListener("click", () => resumeSlot(slot));
    item.append(row);
    slotList.append(item);
  }
}

function closeSavePanel() {
  savePanel?.classList.add("hidden");
  saveConfirm?.classList.add("hidden");
  saveForm?.classList.remove("hidden");
}

function closeSlotsPanel() {
  if (pendingResume) {
    // Abandon the claim: a selection nobody completes must not pair a room later.
    pendingResume = null;
    fetch("/api/slots/pending", { method: "DELETE", credentials: "same-origin", cache: "no-store" }).catch(() => {});
  }
  slotsPanel?.classList.add("hidden");
}

function openSavePanel() {
  if (!room) {
    say("Start a match first.");
    return;
  }
  if (room.over) {
    say("That war is over. War Films keeps its record.");
    return;
  }
  closeSlotsPanel();
  saveStatus.textContent = "";
  saveConfirm.classList.add("hidden");
  saveForm.classList.remove("hidden");
  saveName.value = "";
  savePanel.classList.remove("hidden");
  saveName.focus();
  readSlots()
    .then((list) => {
      saveSlots = list;
      paintSaveExisting();
    })
    .catch((err) => {
      saveStatus.textContent = err.message;
    });
}

async function openSlotsPanel() {
  closeSavePanel();
  slotsStatus.textContent = "Reading your saved wars\u2026";
  slotList.textContent = "";
  slotsPanel.classList.remove("hidden");
  try {
    paintSlotList(await readSlots());
  } catch (err) {
    slotsStatus.textContent = err.message;
  }
}

async function saveNow(name, overwrite) {
  saveStatus.textContent = "Saving\u2026";
  const { ok, data } = await slotPost("/api/slots", { name, overwrite: Boolean(overwrite) });
  if (!ok) {
    if (data.exists) {
      // PB-336: the server's name rule folded the typed title into a slot the list did not match
      // (internal whitespace or a tab). Ask about the SLOT the server named, through the same
      // producer a row click uses - no second wording, and no echo of the raw typed spelling.
      const hit = saveSlots.find((slot) => String(slot.id) === String(data.id));
      if (hit) {
        promptOverwrite(hit);
        return;
      }
      // The list was painted before that slot existed (a save from another tab): re-read, then ask.
      try {
        saveSlots = await readSlots();
        paintSaveExisting();
        const fresh = saveSlots.find((slot) => String(slot.id) === String(data.id));
        if (fresh) {
          promptOverwrite(fresh);
          return;
        }
      } catch { /* the refusal below is still the honest answer */ }
      saveStatus.textContent = data.error || "The war was not saved.";
      return;
    }
    saveStatus.textContent = data.error || "The war was not saved.";
    return;
  }
  closeSavePanel();
  const note = data.note || "Saved war \"" + name + "\".";
  say(note);
  noteLog([{ round: room && room.round ? room.round : 0, text: note.replace(/\.$/, "") }]);
  readSlots()
    .then((list) => {
      saveSlots = list;
      paintSaveExisting();
    })
    .catch(() => {});
}

async function resumeSlot(slot) {
  slotsStatus.textContent = "Resuming \u2026";
  const { ok, data } = await slotPost("/api/slots/resume", { id: slot.id });
  if (!ok) {
    slotsStatus.textContent = data.error || "That war could not be resumed.";
    return;
  }
  if (data.waiting) {
    // Both seats must select the war before it restarts; this page's claim is staked and the room
    // arrives on the socket once the other player picks theirs.
    pendingResume = data.war || slot.id;
    slotsStatus.textContent = "Waiting for " + (data.waitingOn || []).join(" and ") +
      " to select the same war. The room opens when both players have chosen it.";
    return;
  }
  pendingResume = null;
  closeSlotsPanel();
  say("Saved war \"" + (data.name || slot.name) + "\" resumed at round " + data.round + ". The clock is held.");
}

saveBtn?.addEventListener("click", openSavePanel);
resumeWarBtn?.addEventListener("click", openSlotsPanel);
document.getElementById("saveClose")?.addEventListener("click", closeSavePanel);
document.getElementById("saveCancel")?.addEventListener("click", closeSavePanel);
document.getElementById("slotsClose")?.addEventListener("click", closeSlotsPanel);
document.getElementById("saveBack")?.addEventListener("click", () => {
  saveConfirm.classList.add("hidden");
  saveStatus.textContent = "The saved war was not changed.";
});
document.getElementById("saveOverwrite")?.addEventListener("click", () => {
  saveConfirm.classList.add("hidden");
  saveNow(saveName.value.trim(), true);
});
saveForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = saveName.value.trim();
  if (!name) {
    saveStatus.textContent = "A saved war needs a name.";
    return;
  }
  const hit = saveSlots.find((slot) => String(slot.name).toLowerCase() === name.toLowerCase());
  if (hit) {
    promptOverwrite(hit);
    return;
  }
  saveNow(name, false);
});

// ---- PB-304: Layout Armies and Saved Layouts ------------------------------------------------
// Manual p.16 l.417 and p.37 l.1151-1164. The page never packs a layout: the server stores the
// side's pieces and purse, and the panels below only read /api/layouts and send the ordinary ops
// (layout, transfer, destination, buy) into the sandbox room.
let savedLayouts = [];
let pendingLaunch = null;
const layoutBtn = document.getElementById("layoutBtn");
const layoutSaveBtn = document.getElementById("layoutSaveBtn");
const setupPanel = document.getElementById("setupPanel");
const setupList = document.getElementById("setupList");
const setupStatus = document.getElementById("setupStatus");
const layoutSavePanel = document.getElementById("layoutSavePanel");
const layoutSaveForm = document.getElementById("layoutSaveForm");
const layoutName = document.getElementById("layoutName");
const layoutStatus = document.getElementById("layoutStatus");
const layoutConfirm = document.getElementById("layoutConfirm");
const layoutConfirmText = document.getElementById("layoutConfirmText");
const layoutExisting = document.getElementById("layoutExisting");

async function readLayouts() {
  const res = await fetch("/api/layouts", { credentials: "same-origin", cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not read your saved layouts.");
  return Array.isArray(data.layouts) ? data.layouts : [];
}

// A layout reads as a name, the year and side, how many units and the funds left. Never a piece id
// (PB-205 AC6's bar, applied here).
function layoutMeta(layout) {
  const cash = layout.cash === null || layout.cash === undefined ? "" : " \u00b7 " + formatBillions(layout.cash) + "b left";
  const units = Number(layout.pieces) === 1 ? "1 unit" : Number(layout.pieces) + " units";
  return eraName(layout.era) + " \u00b7 " + String(layout.side || "") + " \u00b7 " + units + cash;
}

function paintSetupList(layouts) {
  setupList.textContent = "";
  if (!layouts.length) {
    const none = document.createElement("li");
    none.className = "slotmeta";
    none.textContent = "No saved layouts on this account.";
    setupList.append(none);
    return;
  }
  for (const layout of layouts) {
    const item = document.createElement("li");
    const row = document.createElement("button");
    row.type = "button";
    row.className = "slotrow";
    row.dataset.layout = layout.id;
    const title = document.createElement("span");
    title.className = "slottitle";
    title.textContent = layout.name;
    const meta = document.createElement("span");
    meta.className = "slotmeta";
    meta.textContent = layoutMeta(layout);
    row.append(title, meta);
    row.addEventListener("click", () => {
      if (!pendingLaunch) return;
      const message = { ...pendingLaunch, layout: layout.id };
      pendingLaunch = null;
      setupPanel.classList.add("hidden");
      send(message);
    });
    item.append(row);
    setupList.append(item);
  }
}

function openSetupPanel(layouts, message) {
  pendingLaunch = message;
  setupStatus.textContent = "";
  paintSetupList(layouts);
  setupPanel.classList.remove("hidden");
}

function closeSetupPanel() {
  pendingLaunch = null;
  setupPanel.classList.add("hidden");
}

function paintLayoutExisting() {
  layoutExisting.textContent = "";
  if (!savedLayouts.length) {
    const none = document.createElement("li");
    none.className = "slotmeta";
    none.textContent = "No saved layouts yet.";
    layoutExisting.append(none);
    return;
  }
  for (const layout of savedLayouts) {
    const item = document.createElement("li");
    const row = document.createElement("div");
    row.className = "slotrow static";
    const title = document.createElement("span");
    title.className = "slottitle";
    title.textContent = layout.name;
    const meta = document.createElement("span");
    meta.className = "slotmeta";
    meta.textContent = layoutMeta(layout);
    row.append(title, meta);
    item.append(row);
    layoutExisting.append(item);
  }
}

function closeLayoutSavePanel() {
  layoutSavePanel.classList.add("hidden");
  layoutConfirm.classList.add("hidden");
  layoutSaveForm.classList.remove("hidden");
}

function openLayoutSavePanel() {
  if (!room || room.mode !== "layout") {
    say("Lay out armies first.");
    return;
  }
  layoutStatus.textContent = "";
  layoutConfirm.classList.add("hidden");
  layoutSaveForm.classList.remove("hidden");
  layoutName.value = "";
  layoutSavePanel.classList.remove("hidden");
  layoutName.focus();
  readLayouts()
    .then((list) => {
      savedLayouts = list;
      paintLayoutExisting();
    })
    .catch((err) => {
      layoutStatus.textContent = err.message;
    });
}

async function saveSetupNow(name, overwrite) {
  layoutStatus.textContent = "Saving\u2026";
  const { ok, data } = await slotPost("/api/layouts", { name, overwrite: Boolean(overwrite) });
  if (!ok) {
    if (data.exists) {
      layoutConfirmText.textContent = "A saved layout named \"" + name + "\" already exists. Overwrite it with this setup?";
      layoutConfirm.classList.remove("hidden");
      layoutStatus.textContent = "";
      return;
    }
    layoutStatus.textContent = data.error || "The setup was not saved.";
    return;
  }
  closeLayoutSavePanel();
  const note = data.note || "Saved layout \"" + name + "\".";
  say(note);
  readLayouts()
    .then((list) => {
      savedLayouts = list;
      paintLayoutExisting();
    })
    .catch(() => {});
}

// The strip's war controls have nothing to do in a sandbox: no clock to run, no war to resign from,
// and Save Setup is the only save. Quit stays, because leaving discards an unsaved layout.
function syncLayoutUi() {
  const inLayout = Boolean(room && room.mode === "layout");
  document.body.classList.toggle("layout-mode", inLayout);
  if (layoutSaveBtn) layoutSaveBtn.classList.toggle("hidden", !inLayout);
  for (const button of [clockBtn, speedDown, speedUp, saveBtn, resignBtn, newBtn]) {
    if (button) button.classList.toggle("hidden", inLayout);
  }
}

layoutBtn?.addEventListener("click", () => {
  const era = eraSelect ? String(eraSelect.value || "") : "1986";
  const sideSelect = launchForm ? launchForm.querySelector('select[name="side"]') : null;
  const side = sideSelect ? String(sideSelect.value || "blue") : "blue";
  send({ op: "layout", era, side });
});
layoutSaveBtn?.addEventListener("click", openLayoutSavePanel);
document.getElementById("setupStandard")?.addEventListener("click", () => {
  if (!pendingLaunch) {
    closeSetupPanel();
    return;
  }
  const message = pendingLaunch;
  pendingLaunch = null;
  setupPanel.classList.add("hidden");
  send(message);
});
document.getElementById("setupClose")?.addEventListener("click", closeSetupPanel);
document.getElementById("layoutSaveClose")?.addEventListener("click", closeLayoutSavePanel);
document.getElementById("layoutCancel")?.addEventListener("click", closeLayoutSavePanel);
document.getElementById("layoutBack")?.addEventListener("click", () => {
  layoutConfirm.classList.add("hidden");
  layoutStatus.textContent = "The saved layout was not changed.";
});
document.getElementById("layoutOverwrite")?.addEventListener("click", () => {
  layoutConfirm.classList.add("hidden");
  saveSetupNow(layoutName.value.trim(), true);
});
layoutSaveForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = layoutName.value.trim();
  if (!name) {
    layoutStatus.textContent = "A saved layout needs a name.";
    return;
  }
  const hit = savedLayouts.find((layout) => String(layout.name).toLowerCase() === name.toLowerCase());
  if (hit) {
    layoutConfirmText.textContent = "A saved layout named \"" + hit.name + "\" already exists ("
      + layoutMeta(hit) + "). Overwrite it with this setup?";
    layoutConfirm.classList.remove("hidden");
    layoutStatus.textContent = "";
    return;
  }
  saveSetupNow(name, false);
});

// A panel that belongs to one room closes when the page enters or leaves a match - not on every
// round, which is why the comparison is on the room id and not on the frame.
let panelRoomId = "";
function syncSlotPanels() {
  const id = room && room.id ? String(room.id) : "";
  if (id === panelRoomId) {
    syncLayoutUi();
    return;
  }
  panelRoomId = id;
  closeSavePanel();
  closeSlotsPanel();
  closeLayoutSavePanel();
  syncLayoutUi();
}

// One reconnect policy for both ways a socket can fail: it closed, or it never opened. Kept in one
// function because the second way used to be invisible — see the connect watchdog in connect().
function scheduleReconnect() {
  if (!me || replaced) return;
  if (reconnectTimer) return;
  if (reconnectTries >= RECONNECT_TRIES) {
    say("Lobby connection closed. Reload the page to rejoin.");
    return;
  }
  reconnectTries += 1;
  wasReconnecting = true;
  // Backoff 0.5, 1, 2, then 4 s and no higher (reconnect.mjs). It used to climb to 15 s, which is
  // money a dropped wifi cannot spend: the player is watching a frozen board. One toast only: a
  // cycle of toasts is noise, and the board already says the connection is down by not moving.
  const wait = backoffMs(reconnectTries);
  if (reconnectTries === 1) say("Connection lost. Reconnecting\u2026");
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, wait);
}

function connect() {
  // Every reconnect is also an opportunity to be told what build is answering now: a deploy is
  // exactly a socket that closed and a welcome that came back from a new container (PB-118).
  loadVersion();
  // A deliberate connect (sign-in, or a reconnect this page decided on) clears the take-down
  // state: the only way back into a replaced tab is a reload or a new sign-in.
  replaced = false;
  // Drop the old socket without letting its close event schedule another reconnect: only the
  // socket that is still the current one gets to do that.
  const previous = socket;
  socket = null;
  if (previous) {
    try {
      previous.close();
    } catch {
      // Already closed.
    }
  }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(proto + "://" + location.host + "/ws");
  const selfSocket = socket;
  // A connect whose SYN goes into a black hole never settles. The page used to sit inside one such
  // attempt long after the network was back (PB-025: 63 s to recover from a 10 s drop), because a
  // socket that has not opened yet raises no event and the retry schedule never advanced. Cap the
  // attempt: not open after CONNECT_TIMEOUT_MS is a failed try, not a pending one.
  let connectTimer = setTimeout(() => {
    connectTimer = null;
    if (socket !== selfSocket) return;
    if (selfSocket.readyState === WebSocket.OPEN) return;
    socketState = "closed";
    renderDebug();
    try {
      selfSocket.close();
    } catch {
      // Already closed.
    }
    scheduleReconnect();
  }, CONNECT_TIMEOUT_MS);
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    noteWire(wireLabel(message));
    if (message.op === "welcome") {
      serverRestarting = false;
      // The session check is over: the lobby is behind us, so the "checking" state goes away.
      bootDone();
      if (wasReconnecting) {
        // Say it once, then let the board talk: nothing is worse than a stale "reconnecting".
        wasReconnecting = false;
        say("Reconnected. The match is where you left it.");
      }
      // PB-932: welcome is the reconnect's room delivery, and the room handler's transition
      // branch never sees this frame. A reconnect lands in the seat the lobby still names for
      // this account - and during an absence that seat can be re-seated by another endpoint of
      // the same account (join() hands the returning socket the room the seat names now), so
      // the welcome frame can carry a different match than the page holds, with no
      // `{op:"room", room:null}` answer in between: the room handler never ran, and its
      // transition branch - the one that takes the log ring and the bar (PB-466), the build
      // cursor (PB-919) and the three command doors (PB-923) - never fired. A transition ends
      // the match, so this one ends the old match's page state the same way: the log ring and
      // the bar die with the match, the economy view returns to the own page (PB-152), the
      // intel pass ends (PB-400: a pass lives in a room), and clearCommand - the one producer
      // Escape and an accepted order disarm through - takes the selection, the cursors and
      // all four doors. The piece ids are per-domain (`blue:infantry`), so a selection
      // inherited across the re-seat would re-point onto the new match's same-domain piece
      // instead of dying; the room-op path never lets it live that long because its room:null
      // answer runs the PB-170 refresh first, and this frame has no such answer.
      // The comparison is written message.room.id first on purpose: PB-466's page-wiring pin
      // grades the room handler's own transition by the proximity of `room.id !==
      // message.room.id` to its clearBar, and the two conditions staying textually distinct
      // keeps each card's source pin grading its own branch.
      if (message.room && room && message.room.id !== room.id) {
        log = emptyLog();
        clearBar(msgBar);
        // PB-466: the bar dies with the match, and the buttons follow the cleared bar.
        syncMsgBarButtons();
        logView.pinned = true;
        logView.pending = 0;
        economyView = "own";
        if (scan) {
          stopIntelScan();
          scan = null;
        }
        clearCommand();
      }
      // A returning seat gets its room in the welcome, and the room carries its own log. It MERGES
      // into what this page already holds: a reconnect must not drop rounds already on screen.
      if (message.room && Array.isArray(message.room.log)) noteLog(message.room.log);
      me = message.username;
      users = message.users || [];
      room = message.room;
      showPlay(true);
      renderPeople();
      renderRoom();
      drawMatch();
      flushOrders();
      flushOutbox();
    } else if (message.op === "replaced") {
      // The server handed this session's socket to another tab. Say it once and stand down:
      // reconnecting from here would take the socket back and start the ping-pong again.
      standDown(message.reason);
    } else if (message.op === "bye") {
      // The server is going away on purpose (a deploy drains its sockets). That is not a lost
      // connection, and it must not turn into one: the close that follows is expected, so it is
      // answered with an immediate reconnect instead of the backoff meant for a dead network.
      serverRestarting = true;
      say(message.reason || "The server is restarting. Your match is saved; this page reconnects by itself.", { noRing: true });
    } else if (message.op === "presence") {
      users = message.users || [];
      renderPeople();
    } else if (message.op === "invite") {
      pending = pending.filter((item) => item.id !== message.invite.id);
      pending.push(message.invite);
      renderInvites();
      say(message.invite.handover
        ? message.invite.from + " offers you the computer's side in the " + eraName(message.invite.era) +
          " war at round " + message.invite.handover.round + "."
        : message.invite.from + " invited you.");
    } else if (message.op === "invited") {
      say(message.invite.handover
        ? "Offer sent to " + message.invite.to + ". The computer keeps playing until they accept."
        : "Invite sent to " + message.invite.to + ".");
    } else if (message.op === "declined") {
      say(message.by + " declined.");
    } else if (message.op === "room") {
      const previousRoom = room;
      if (!room || !message.room || room.id !== message.room.id) {
        log = emptyLog();
        // PB-466: a new match opens with an EMPTY ring. The last war's end sentence and its newest
        // warning are not this game's messages, and a step must not land on either.
        clearBar(msgBar);
        syncMsgBarButtons();
        logView.pinned = true;
        logView.pending = 0;
        // PB-919: the build cursor is match-scoped command state, like the selection the PB-170
        // refresh below re-points by id and the scan the PB-400 block clears. A quit that lands
        // mid-arm (live 2026-12-22 23:35 ET: Buy cursor armed in 1942, Quit, new 1986 match) left
        // `buying`/`placement` armed, and the new match's first frame painted the OLD match's
        // legal-cell highlights before any unit was selected. The room:null answer takes the
        // cursor the way it takes the rest of the match's page state.
        buying = null;
        placement = null;
        // PB-923: the command doors are match-scoped command state the same way the cursor above
        // is (PB-919's third open disclosure named these three slots as the follow-up). pendingTool
        // (the aid/nuke picker), pendingMission (the strike/transfer/bomb/drop door) and pendingLoad
        // (the armed loader pick) otherwise ride a Quit or a room-switch into the next match, and
        // the new match's FIRST board click spends the old match's command: an armed tool takes the
        // click and is spent either way (PB-226, the click path above), and an armed mission door
        // owns the first air click the same way. clearCommand is the same disarm an Escape or an
        // accepted order performs in-match; a transition ends the match, so it performs it too.
        // pendingMission returns to its declared default through the door's own producer (PB-193).
        pendingTool = null;
        pendingLoad = null;
        pendingMission = nextDoorMode(pendingMission, "cleared");
        // PB-152: a different room starts the economy dialogue on your own page.
        economyView = "own";
      }
      room = message.room;
      // PB-584 (manual p.38): the accept writes the handover sentence onto the room. Paint it as
      // the toast the card asks for, once per room per page load, for BOTH seats - the originator
      // whose War panel may be closed and the second human who has just been seated.
      if (room && /^Solo to Two-Player:/.test(String(room.note || "")) && !handoverToasted.has(room.id)) {
        handoverToasted.add(room.id);
        say(room.note, { noRing: true });
      }
      if (pendingResume && room) {
        // The other seat selected the same war: the room is open and this page already sits in its
        // seat, so the waiting panel has nothing left to wait for.
        pendingResume = null;
        closeSlotsPanel();
        say("Both players chose the war. It resumed at round " + room.round + ". The clock is held.", { noRing: true });
      }
      syncChatBar();
      // A new round normally drops the previous scan -- the server's reveal is a per-round mark.
      // But the original is continuous real time: a pass that has STARTED must finish even if a
      // remake round ticks under it, so only a finished pass is cleared here (T-022, room 7630).
      // PB-400: a quit answers with `room: null` (lobby endRoom sends one), and a pass has no board
      // to finish on there. `scanKeepsItself` is the whole question -- it refuses to keep a pass
      // without a room, so this branch covers both the round compare below and the merge after it.
      // Patching the compare alone just moved the throw to `scanAddPieces(scan, room.pieces, ...)`,
      // and any throw here is inside applyMessage: the `say(message.reason)` below never ran, so the
      // quit that ended the match also swallowed the sentence that said so.
      if (!scanKeepsItself(scan, room, Date.now())) {
        if (scan) stopIntelScan();
        scan = null;
      }
      // The reveal usually lands in the room message AFTER the ack, so the pass learns its ids and
      // its unit snapshot here as well, and keeps both when a later round drops the reveal.
      if (scan) {
        for (const id of intelOnlyIds()) scan.intelIds.add(id);
        scanAddPieces(scan, room.pieces, room.you);
      }
      // PB-466: a room reason is a presence sentence ("<name> left the match."), not a message the
      // line carried; it reaches the end screen and the Log, and stays out of the ring.
      if (message.reason) say(message.reason, { noRing: true });
      // PB-170: re-point the selection at THIS frame's own piece object. `selected` is a snapshot
      // taken from the frame the click landed on, and a later frame replaces room.pieces, so the
      // old object kept the old `inactive` count and the board note went on saying "Away ... 8
      // rounds" after the aircraft was ready again. Find the piece by id; no piece under that id
      // means nothing is selected any more.
      if (selected) {
        selected = refreshSelection(room && piecesOnScreen(), selected);
        if (!selected) {
          preview = null;
          hoverKey = "";
        }
      }
      // A reload shows the match that has been happening: the room carries its own log. This is also
      // the `sync` frame (15 lines per side): it MERGES into the buffer, deduped, instead of replacing
      // it, so a mid-match resync never shrinks what the reader already has (PB-135 AC3).
      if (room && Array.isArray(room.log)) noteLog(room.log);
      pending = [];
      renderInvites();
      renderPeople();
      renderRoom();
      drawMatch();
      sayTruceAnswer(previousRoom, room);
    } else if (message.op === "ack") {
      settleOrder(message.id);
      // PB-324: a mission's own ack carries the round's Log line as an event note ("Air strike."),
      // and the seat has already been told what happened by its `missioned` frame. Flashing the note
      // here would overwrite that sentence - the hint under the map would read "Air strike." instead
      // of "Selection cleared.", which is the state the ticket is about, just in different words.
      // The event still lands in the Log through the noteLog call below (PB-316 delivers it at the
      // order), so nothing is lost: the acknowledgement names the selection, the Log keeps the audit.
      const ownMission = message.id !== undefined && message.id !== null &&
        missionSettled.has(String(message.id));
      // What a command actually did, in the server's own words.
      for (const event of message.events || []) {
        ackEvents.push(event);
        while (ackEvents.length > ACK_KEEP) ackEvents.shift();
        // PB-528 + PB-532: a note whose sentence the Log does NOT carry must reach the bar even
        // when this ack settles the seat's own mission; ACK_NOTE_KEEPS is the audited set (see its
        // declaration). Every other mission keeps PB-324's suppression, because the Log's own line
        // already says what its note said.
        const keepNote = ACK_NOTE_KEEPS.has(String(event.type));
        if (event.note && (!ownMission || keepNote)) say(String(event.note));
        // PB-537 R2: the nuke event carries the exe's cosmetic flash list. Painting it writes
        // nothing - `startBlastFlash` keeps the frame in page state and the next repaint drops it.
        if (event.type === "nuke" && Array.isArray(event.flash)) startBlastFlash(event);
        if (event.type && event.reveals !== undefined) noteLog([{ round: event.round, text: String(event.note || event.type) }]);
        // My own intel scan: run the measured sweep (Q51). The satellite pass keeps the quiet,
        // instant reveal it already had -- the original's satellite did not shade the map.
        if (event.type === "intel" && room && event.side === room.you) startIntelScan();
      }
      // PB-177 item 1: a mission answers {op:"ack"} rather than {op:"ordered"}, so without this the
      // board note kept offering "Route: N rounds. Click to send the order." over the cell whose
      // order had already gone, until the pointer happened to move. The order is spent: drop the
      // offer and let the note re-derive.
      if (preview) dropHover();
    } else if (message.op === "delta") {
      applyDelta(message.delta);
      if (message.delta && message.delta.chat) sayChat(message.delta.chat);
    } else if (message.op === "placement") {
      if (!buying || String(message.kind) !== String(buying)) return;
      if (message.error || !message.mask) {
        placement = null;
        say(message.error || "Nowhere to place that unit.");
        return;
      }
      const binary = atob(message.mask);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      placement = { width: message.width, height: message.height, mask: bytes, count: message.count, ready: message.ready, unready: message.unready, domain: message.domain, snap: message.snap || null, box: message.box || null };
      drawMatch();
    } else if (message.op === "route") {
      // Late replies for another piece are not this selection's route.
      if (!selected || message.piece !== selected.id) return;
      // PB-177: a reply that was already in flight when the cell was refused (or when the order went)
      // must not put that cell's offer back on the note. The page asked, the answer is stale.
      if (!hoverOffersOrder(hoverOfferKey(selected.id, message.to), refusedHover)) return;
      preview = {
        from: { x: selected.x, y: selected.y },
        to: message.to,
        path: Array.isArray(message.path) ? message.path : [],
        rounds: message.rounds,
        error: message.error || "",
      };
      drawMatch();
    } else if (message.op === "chat") {
      // The frame is the room's own state as well as the live line: a later sync or delta compares
      // against it, and the debug surface a hand-check reads should not say "no message" after one.
      if (room) room.chat = message.chat;
      sayChat(message.chat);
      syncChatBar();
    } else if (message.op === "log") {
      noteLog(message.lines);
      // PB-458: the bar carries the four kinds Manual p.19 l.502-504 puts on this line - a crisis
      // (the server's `tag`: spotted / engaged / threat / serious), a capture announcement and an
      // air-mission result (the server's `bar`), and the opponent's typed messages (the `chat` op
      // below, which arrives as its own frame). The message level gates ENTRY inside pushBar, so a
      // warning the level silences never enters the ring. ONLY the live frame feeds it: a room sync
      // replays the whole log and would flood the ring on every reload.
      for (const line of Array.isArray(message.lines) ? message.lines : []) {
        if (line && (line.tag || line.bar === true)) {
          pushBar({ text: line.text, tag: line.tag, key: line.key, round: line.round });
        }
      }
    } else if (message.op === "bought") {
      settleOrder(message.id);
      // PB-392 (d): the killer's ack also carries `to`, the point the player picked; without it the
      // line named the launch cell and threw the explosion point away.
      say(purchaseText(message.kind, message.site ? { site: message.site } : message.at, message.cash, message.to));
      // One purchase lands, the cursor goes: the next click is a map click again (PB-047). A buy
      // that is REFUSED keeps the cursor armed - a mis-click must not cost the mode - but a landed
      // purchase is the end of the arming, exactly like closing the menu.
      buying = null;
      placement = null;
      drawMatch();
      renderRoom();
    } else if (message.op === "missioned") {
      // PB-324: a mission is an order too. The aircraft is away and the player's next click is a map
      // click again, so the selection goes and the hint under the map stops asking for a destination
      // the mission already had. The round's own log line is the audit (PB-316 delivers it at the
      // order); this ack carries no second copy of it.
      settleOrder(message.id);
      // PB-324: record the mission BEFORE its own `ack` can flash the round's Log note over this
      // sentence (the wire sends `missioned`, then the op's `ack`). Bounded like the order queue.
      if (message.id !== undefined && message.id !== null) {
        missionSettled.add(String(message.id));
        while (missionSettled.size > 40) missionSettled.delete(missionSettled.values().next().value);
      }
      const cleared = clearSelectionSuffix();
      if (cleared.trim()) say(cleared.trim());
    } else if (message.op === "transferred") {
      // PB-245 AC5: a transfer lands in the same round, so there is no round sentence to print and
      // no path to keep drawn.
      // PB-848: one act shows one sentence, and the bar and the Log row read the SAME text. The
      // server's TRANSFER_NOTE (web/server/move.mjs) is the one producer - it rides the ack's
      // `note`, and both surfaces below read it off the wire instead of keeping their own copy of
      // the wording. The selection is still cleared (the unit moved), but the clearing adds no
      // second sentence: the old clearSelectionSuffix() appended " Selection cleared." to the bar.
      settleOrder(message.id);
      clearCommand();
      const transferSentence = String(message.note || "");
      say(transferSentence);
      // PB-330: this echo owns the row; the server's delivered "a unit transferred" carries the same
      // key and is dropped by noteLog. The echo is the one with the sentence, and the row must not
      // repeat itself.
      noteLog([{
        round: room && room.round ? room.round : 0,
        text: transferSentence.replace(/\.$/, ""),
        key: actKey("transfer", message.piece, message.to),
      }]);
    } else if (message.op === "destination") {
      // PB-245b: the destination is stored, not walked. The ack's `rounds` is the walk's preview,
      // which is what the player is promised; nothing has been spent and no path is drawn.
      settleOrder(message.id);
      say(destinationText(message.rounds));
      // PB-330: one row, and it is this one: the echo is the line that carries the walk's round
      // count. The server's "a destination is set..." arrives with the same key and is dropped.
      noteLog([{
        round: room && room.round ? room.round : 0,
        text: destinationText(message.rounds).replace(/\.$/, ""),
        key: actKey("destination", message.piece, message.to),
      }]);
      clearCommand();
    } else if (message.op === "ordered") {
      settleOrder(message.id);
      // An accepted order clears the selection (the PM's ruling, 2026-11-15) - and it says so, so a
      // player who thought they were selecting a piece is not left clicking at nothing with the
      // generic hint (T-030 AC8 items 2 and 5). The path that just went on the wire stays drawn.
      // PB-324: the sentence and the clearing come from one producer, shared with the mission and
      // transfer acks.
      say(ackText(message) + clearSelectionSuffix());
      // An order is the player's own act, so it belongs in the log beside what the round did.
      noteLog([{ round: room && room.round ? room.round : 0, text: ackText(message).replace(/\.$/, "") }]);
    } else if (message.op === "switched") {
      // PB-309: the flip is the server's. The page takes the sentence the server wrote and drops
      // anything that belonged to the side just left - a selection of a unit the player no longer
      // commands would arm an order the server has to refuse.
      clearCommand();
      say(message.text || ("You are now the " + message.side + " side."));
    } else if (message.op === "speed") {
      // The server's own speed frame is the authority for the readout and both guards. Before this
      // the header moved only because a room frame happened to follow, and a step the server treated
      // as a no-op (the top of the range) could leave the header and the room disagreeing about the
      // same number (PB-129).
      if (room) room.speed = Number(message.speed);
      syncSpeed();
    } else if (message.op === "error") {
      // The server's sentence is what the player reads. It is never swallowed, and a queued
      // order that was refused says which one.
      settleOrder(message.id);
      // PB-242 AC2: the sentence the server sent stays byte-identical and is what the player reads;
      // the ground the aim read is appended as its own clause on the SAME line, because a lake and
      // the open sea both refusing with one sentence is the defect this ticket is about. The field
      // arrived dead before the lobby copy-through: main.mjs forwarded reason/terrain as null and
      // this handler had nothing to print. Naming the ground inside the sentence itself is PB-240's.
      const refusal = refusalLine(message);
      // PB-044 (T-021 AC8): the player reads the sentence, never the internal order id. The id
      // stays in the console, where a developer can still trace a queued order.
      if (message.id) console.debug("[order " + message.id + "] " + refusal);
      say(refusal);
      // The Log panel keeps a line for the refusal too, so it survives the flash going away.
      const ground = refusalGround(message);
      if (ground) noteLog([{ round: room && room.round ? room.round : 0, text: ground }]);
      // PB-177 item 4: the refusal re-derives the note instead of leaving the previous offer up, and
      // the hovered cell is remembered by key so a route reply still in flight cannot restore it.
      refusedHover = hoverKey || (preview && preview.to
        ? hoverOfferKey(selected && selected.id, preview.to)
        : "");
      dropHover();
    }
  });
  socket.addEventListener("close", (event) => {
    if (socket !== selfSocket) return;
    clearTimeout(connectTimer);
    socketState = "closed";
    renderDebug();
    // A takeover is not a dropped connection: the other tab has the socket on purpose. Say
    // the one sentence and stay off. Before this, the older tab reconnected and the two tabs
    // took the socket back and forth every couple of seconds.
    if ((event && Number(event.code) === TAKEOVER_CODE) || replaced) {
      standDown();
      return;
    }
    // A deploy, a sleeping laptop or a dropped wifi all look the same from here. Reconnect by
    // itself, backing off, and let the welcome message restore the room and its log. The tries
    // cap, the in-flight guard and the "reload the page" sentence all live in scheduleReconnect.
    // A deploy told us it was leaving (op "bye"): retry at once, without the network backoff and
    // without the "Connection lost" sentence, because nothing was lost. Before this the drain's
    // own message was overwritten 400 ms later by "Connection lost. Reconnecting…" and the page
    // waited up to 15 s while the new container booted (T-007 AC3(a)).
    if (serverRestarting) {
      wasReconnecting = true;
      say("The server is restarting. Reconnecting…");
      if (!reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, 250);
      }
      return;
    }
    scheduleReconnect();
  });
  socket.addEventListener("open", () => {
    clearTimeout(connectTimer);
    reconnectTries = 0;
    socketState = "open";
    renderDebug();
    flushOutbox();
  });
}

async function signOut() {
  await post("/api/logout");
  if (socket) socket.close();
  me = "";
  room = null;
  users = [];
  pending = [];
  showPlay(false);
  drawMatch();
  say("");
  flashLine.clearResult();
}

// PB-339: a refused sign-in currently spoke only through the bottom toast. The player's eyes are on
// the form, so the same sentence now sits inside it, under the password field: shown on a refusal,
// cleared by the next submit or by editing either field, and cleared again by a successful sign-in.
// The line is the page's own copy of the sentence (public/signincopy.mjs) keyed on the answer's
// `code`, so a 429 or a transport failure keeps its own wording in the toast and no field id or raw
// server body is ever painted into the form.
const loginForm = document.querySelector("#login");
const loginProblem = document.getElementById("loginProblem");

function clearLoginProblem() {
  if (!loginProblem) return;
  loginProblem.textContent = "";
  loginProblem.hidden = true;
}

function showLoginProblem() {
  if (!loginProblem) return;
  loginProblem.textContent = CREDENTIALS_REFUSED;
  loginProblem.hidden = false;
}

if (loginForm) {
  for (const field of loginForm.querySelectorAll("input")) field.addEventListener("input", clearLoginProblem);
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = new FormData(event.target);
    clearLoginProblem();
    try {
      await post("/api/login", { username: fields.get("username"), password: fields.get("password") });
      clearLoginProblem();
      // A successful sign-in must not leave the refusal riding the six-second toast into the lobby.
      // Only that sentence is ours to wipe; anything else on the line is not this handler's to clear.
      if (flashLine.text() === CREDENTIALS_REFUSED) flashLine.clear();
      connect();
    } catch (err) {
      if (err.code === CREDENTIALS_REFUSED_CODE) showLoginProblem();
      say(err.message);
    }
  });
}

document.querySelector("#register").addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = new FormData(event.target);
  try {
    await post("/api/register", { username: fields.get("username"), password: fields.get("password") });
    connect();
  } catch (err) {
    say(err.message);
  }
});

// A password that cannot be changed is a password that cannot be un-leaked.
document.querySelector("#password").addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = new FormData(event.target);
  try {
    const result = await post("/api/password", {
      current: fields.get("current"),
      next: fields.get("next"),
    });
    event.target.reset();
    say("Password changed." + (result && result.ended ? " " + result.ended + " other session(s) ended." : ""));
  } catch (err) {
    say(err.message);
  }
});

// The opponent's starting-money spinner (Manual p.17). Its per-era default, range and step come
// from config/game.json through /api/setup; the page types none of them. Every era carries the
// spinner, 2023 included; the field is disabled only when config records no default for an era.
const launchForm = document.querySelector("#launch");
const eraSelect = launchForm ? launchForm.querySelector('select[name="era"]') : null;
const handicapInput = launchForm ? launchForm.querySelector('input[name="handicap"]') : null;
const levelSelect = launchForm ? launchForm.querySelector('select[name="level"]') : null;
const handicapNote = document.getElementById("handicapNote");
// PB-332: the behaviour note ("Marches; may repeat a destination") is one line UNDER the select,
// never inside it — the closed control shows the opponent's name and level only, so the widest of
// the original's names cannot be clipped at 1024/1280/1440. The same note is the select's title.
const opponentNote = document.getElementById("opponentNote");
let setupTable = null;

// T-032 B1: the five computer opponents come from /api/setup in DS:0x4fea order. The page types
// none of the names, so the lobby cannot offer an opponent the server would refuse.
function applyOpponents() {
  if (!levelSelect || !setupTable) return;
  const botTable = setupTable.bot || {};
  const rows = Array.isArray(botTable.opponents) ? botTable.opponents.filter((row) => Number(row.level) >= 1) : [];
  if (!rows.length) return;
  const chosen = levelSelect.value;
  levelSelect.replaceChildren();
  for (const row of rows) {
    const option = document.createElement("option");
    option.value = String(row.level);
    // PB-332: name and level only. The config's label is a behaviour note, and it lives in the
    // line under the select (and the select's title), not in the closed control's text.
    option.textContent = row.name + " (" + row.level + ")";
    levelSelect.appendChild(option);
  }
  // PB-312 (manual p.35 l.1126-1137): the manual's third setup choice, "no opponent". The word and
  // the sentinel both come from /api/setup (config/game.json), never from this file; with the
  // config's entry removed the lobby offers no such choice and the server refuses the sentinel.
  const none = botTable.none;
  if (none && none.value) {
    const option = document.createElement("option");
    option.value = String(none.value);
    option.textContent = String(none.name || "NO OPPONENT");
    levelSelect.appendChild(option);
  }
  const fallback = String(botTable.defaultLevel || 3);
  const keep = rows.some((row) => String(row.level) === chosen) || (none && String(none.value) === chosen);
  levelSelect.value = keep ? chosen : fallback;
  syncOpponentFields();
}

// PB-332: the note under the select is the chosen opponent's own row from /api/setup, so the page
// still types none of this copy. It changes with the selection, and the same sentence becomes the
// select's title (a hover explains the level without opening the list).
function opponentRowFor(value) {
  const botTable = (setupTable && setupTable.bot) || {};
  const none = botTable.none;
  if (none && none.value && String(none.value) === String(value)) return none;
  const rows = Array.isArray(botTable.opponents) ? botTable.opponents : [];
  return rows.find((row) => String(row.level) === String(value)) || null;
}

function syncOpponentNote() {
  if (!levelSelect) return;
  const row = opponentRowFor(levelSelect.value);
  const note = row && row.label ? String(row.label) : "";
  if (opponentNote) opponentNote.textContent = note;
  levelSelect.title = note;
}

// PB-312: the opponent's starting-money spinner is the OPPONENT'S money (manual p.17). With no
// opponent there is nobody to give it to, so the field is disabled rather than sent and refused.
function syncOpponentFields() {
  syncOpponentNote();
  if (!levelSelect || !handicapInput) return;
  const none = setupTable && setupTable.bot && setupTable.bot.none;
  const noOpponent = Boolean(none && none.value && String(levelSelect.value) === String(none.value));
  if (noOpponent) {
    handicapInput.disabled = true;
    handicapInput.value = "";
    if (handicapNote) handicapNote.textContent = "No opponent: the computer gives no orders on either side, so there is no starting money to set.";
    return;
  }
  applyHandicap();
}

function applyHandicap() {
  if (!setupTable || !eraSelect || !handicapInput) return;
  const spec = setupTable.handicap || {};
  const defaults = spec.defaults || {};
  const value = defaults[String(eraSelect.value)];
  handicapInput.min = String(Number.isFinite(Number(spec.min)) ? spec.min : 0);
  handicapInput.max = String(Number.isFinite(Number(spec.max)) ? spec.max : 999);
  handicapInput.step = String(Number.isFinite(Number(spec.step)) ? spec.step : 1);
  const hasSpinner = value !== null && value !== undefined && Number.isFinite(Number(value));
  handicapInput.disabled = !hasSpinner;
  handicapInput.value = hasSpinner ? String(value) : "";
  if (handicapNote) {
    handicapNote.textContent = hasSpinner
      ? "The original's spinner sets what your opponent starts with, in whole billions, as a handicap. Your own opening pool comes from the era."
      : "This era has no opponent spinner: both sides open on the same large pool.";
  }
}

if (eraSelect) eraSelect.addEventListener("change", syncOpponentFields);
// PB-312: choosing "no opponent" disables the opponent's starting-money spinner, and choosing a
// computer level puts it back on the era's own default.
if (levelSelect) levelSelect.addEventListener("change", syncOpponentFields);
// PB-125: the lobby preview is era-aware, so changing the era redraws the pre-room frame with that
// year's own capitals. Purely local: no room exists yet, and the payload already carries every
// file era's rows.
if (eraSelect) {
  eraSelect.addEventListener("change", () => {
    boardPayload.era = String(eraSelect.value || "");
    drawMatch();
  });
}
fetch("/api/setup")
  .then((res) => res.json())
  .then((data) => {
    setupTable = data;
    applyHandicap();
    applyOpponents();
  })
  .catch(() => {});

document.querySelector("#launch").addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(event.target);
  const message = { op: "bot", era: fields.get("era"), side: fields.get("side") };
  // The opponent level is its own control and independent of the starting-money spinner (T-032
  // B6): the same level with a different spinner is a different handicap, not a different AI.
  // PB-312: "no opponent" is a WORD, not a level, and the server validates it against the config's
  // own sentinel - so the page sends the sentinel as it stands and never coerces it to a number.
  const rawLevel = fields.get("level");
  const noneSpec = setupTable && setupTable.bot && setupTable.bot.none;
  if (noneSpec && noneSpec.value && String(rawLevel) === String(noneSpec.value)) {
    message.level = String(noneSpec.value);
  } else {
    const level = Number(rawLevel);
    if (Number.isInteger(level) && level >= 1) message.level = level;
  }
  // A disabled field sends nothing: the server then uses the era's default, which is the same
  // number the field would have carried.
  if (handicapInput && !handicapInput.disabled && String(handicapInput.value).trim() !== "") {
    message.handicap = Number(handicapInput.value);
  }
  // PB-304 (f): a 1986 war asks standard vs saved layout (manual p.37). With no saved layout the
  // standard opening opens as it always did, so a player who never drew one sees no question.
  if (String(message.era) === "1986") {
    readLayouts()
      .then((layouts) => {
        if (!layouts.length) {
          send(message);
          return;
        }
        openSetupPanel(layouts, message);
      })
      .catch(() => send(message));
    return;
  }
  send(message);
});

// Keep the capitals labelled even before a room exists.
renderLegend();

loadBoard();
loadFontAtlas();

// The footer names the build this page is talking to. It is a fetch, not a baked string, so a tab
// that outlives a deploy can be told what it is served now instead of naming the build it loaded
// (PB-118). One function, three call sites: startup, the top of connect() (the single funnel a
// first connect and every reconnect pass through — scheduleReconnect() only schedules a connect()),
// and a window focus, which is the cheapest way to notice a deploy on a tab that never dropped.
//
// The sequence number is not decoration: a focus during a slow reconnect puts two reads in flight,
// and without it the older answer could land last and put a dead build back in the footer.
let versionSeq = 0;
// PB-140: one warn per outage episode, not one per 250 ms reconnect retry (C1/C2 — module scope, so
// a retry does not re-initialise it; cleared only by a successful read, so a second outage warns).
let versionOutageWarned = false;
function loadVersion() {
  const seq = ++versionSeq;
  fetch("/api/version", { cache: "no-store" })
    .then((res) => {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then((data) => {
      if (seq !== versionSeq) return;
      // C3 (PM 7144 symmetric variant): clear immediately after the success guard, BEFORE the footer
      // lookup, so a page with no #buildCommit resets too — the SET/warn sits above that same lookup.
      versionOutageWarned = false;
      const line = document.getElementById("buildCommit");
      if (!line) return;
      // Hidden while booting and empty until the answer: "build unknown" on the way in was the
      // second half of the reload flash (T-007 AC5). A FAILED read is not that case — it is said
      // out loud below, and it never flashes because it replaces a footer that was already blank.
      line.textContent = data && data.short ? "build " + data.short : "";
      line.title = String((data && data.commit) || "");
      delete line.dataset.build;
    })
    .catch((err) => {
      // A footer that silently keeps naming a build the server no longer serves is exactly the
      // defect this exists to end, so a failed read says so where a player can see it. A tooltip
      // alone is not a signal (nobody hovers a footer), so the text changes too, and the console
      // keeps the reason for whoever is looking.
      if (seq !== versionSeq) return;
      // C1/AC3: the flag ALONE gates the warn — not coupled to `unknown`, or a tab holding a sha
      // would stay silent for the whole outage and m2 could not red.
      if (!versionOutageWarned) {
        versionOutageWarned = true;
        console.warn("PB-118: /api/version could not be read:", err && err.message ? err.message : err);
      }
      const line = document.getElementById("buildCommit");
      if (!line) return;
      const unknown = line.textContent === "" || line.dataset.build === "error";
      // C1: never overwrite a sha this page already has. A tab that outlives a deploy keeps naming
      // the build it is talking to; only a footer that knows nothing gets the failure text.
      if (unknown) {
        line.textContent = "build unknown";
        line.title = "Could not read /api/version: " + (err && err.message ? err.message : String(err));
        line.dataset.build = "error";
      }
    });
}

loadVersion();

// A deploy does not have to drop the socket to be noticed: coming back to a tab is the moment a
// player asks what they are looking at, so the stamp is re-read then too.
window.addEventListener("focus", () => loadVersion());

// The session check decides what the page is: a signed-in lobby or the sign-in form. Until it
// answers the page stays in its "checking" state, so neither flashes (T-007 AC5).
function startSession() {
  fetch("/api/me", { credentials: "same-origin", cache: "no-store" })
    .then((res) => res.json())
    .then((data) => {
      if (data && data.user) {
        connect();
        return;
      }
      showPlay(false);
      bootDone();
    })
    .catch(() => {
      // A server that cannot answer is not a signed-in session: show the form.
      showPlay(false);
      bootDone();
    });
}
startSession();

// ---- the E2E hook ---------------------------------------------------------
// The Playwright suite drives this page like a player: it clicks the lobby, the Buy rows and the
// canvas. Two things it cannot guess are where a cell is on screen and which cells the server has
// said a purchase may stand on, so the page answers those from its own camera and its own mask.
// Nothing here changes a rule or a state; every action still goes through the same send() path a
// click uses.
window.__chq = {
  me: () => me,
  users: () => users.slice(),
  room: () => room,
  // PB-584 (manual p.38): the same op the War panel's button sends, so a leg can drive the
  // handover by the server's own wire name instead of clicking through a name prompt.
  soloToTwo: (user) => send({ op: "solo_to_two", user: String(user ?? "") }),
  // PB-323: paint the strip's line for a room object the leg supplies, through the same producer the
  // frame uses (PB-323b: including the width rule and the fit ladder, so a leg grades what the page
  // would actually paint). A cease-fire needs a negotiated peace a gate run cannot reach; this is
  // how frodo's gate grades that producer state without composing the string in the leg.
  stripPreview: (preview) => paintStripInfo(preview),
  // PB-323b (PM 10348): the producer's own parts for a room, so a leg can grade a tier the page may
  // never need to paint (the floor's "won"/"lost") without composing the string in the leg.
  stripParts: (preview, opts) => stripInfoParts(preview, opts),
  // PB-305: the film the bar is showing (null when none), so a leg reads the round it stepped to
  // instead of parsing the label.
  film: () => film,
  socketState: () => socketState,
  toast: () => flash.textContent || "",
  // PB-458: the message bar's own ring and pointer, so a page leg grades the control by its state
  // rather than by parsing the sentence it happens to be showing. `at` is the ring index under
  // review (-1 = live), `lines` is the ring oldest-first, and `shown` is how many of them the current
  // message level admits.
  msgbar: () => ({
    at: msgBar.at,
    keep: MESSAGE_BAR_KEEP,
    level: messageLevel,
    count: msgBar.lines.length,
    shown: barCount(msgBar, messageLevel),
    lines: msgBar.lines.map((line) => ({ text: line.text, tag: line.tag || null })),
  }),
  // PB-394: the armed intel pass, with the bar's x at each round edge. `room()` carries no bar
  // field and gains none -- the geometry belongs to the pass the page is running, not to the room
  // the server sent. `rounds` is scanRoundTrace's rows (one per round the pass lives in, plus its
  // end instant), `sweep` is the same pass in rounds, and `drawn` is the enemy ids the painter is
  // putting on the board right now, read through the painter's own gate. PB-394 re-cut: the gate is
  // ONE producer in scan.mjs (drawnPieces) and `drawn` is its enemy projection (drawnEnemyIds), the
  // same functions render.mjs paints from - so the hook cannot report a different set than the
  // board, and `drawn` is a strict subset of the payload's enemies while a pass covers them. Null
  // when no pass is armed.
  scan: () => {
    if (!scan) return null;
    const now = Date.now();
    const opts = scanOpts(now);
    const trace = scanRoundTrace(scan.startedAt, scan.round, scan.roundSeconds, scan.boardW);
    const own = room && room.you;
    const ground = room && Array.isArray(room.pieces) ? room.pieces : [];
    return {
      side: scan.side,
      round: scan.round,
      roundNow: room ? Number(room.round) : null,
      roundSeconds: scan.roundSeconds,
      boardW: scan.boardW,
      barCells: trace.sweep.barCells,
      cellsPerSecond: trace.sweep.cellsPerSecond,
      startedAt: scan.startedAt,
      now,
      elapsed: opts.state.elapsed,
      lead: opts.state.lead,
      trail: opts.state.trail,
      done: opts.state.done,
      sweep: trace.sweep,
      rounds: trace.rows,
      intelIds: [...scan.intelIds],
      pieces: ground.filter((piece) => piece && piece.side !== own).map((piece) => ({ id: piece.id, x: piece.x })),
      drawn: drawnEnemyIds(ground, opts, own),
    };
  },
  // PB-137: the match-over line, which is not a flash and must outlive the flash timer.
  result: () => (resultLine && resultLine.textContent) || "",
  // The board's own one-liner. It sits under the canvas and used to disagree with the toast
  // (PB-053), so the e2e reads both (T-030 AC4).
  note: () => (boardNote && boardNote.textContent) || "",
  // PB-848: the Log buffer the panel paints from - one row per act, with its key. The panel's
  // #roundLog list only exists while the Log dialog is open, so a leg grading the dedupe and the
  // wording reads the buffer paintLog projects (untagged rows are always painted).
  logLines: () => log.lines.map((l) => ({ round: l.round, text: l.text, key: l.key || null, tag: l.tag || null })),
  // The drawn span of the hovered route, measured the way the painter draws it (T-030 AC5).
  previewSpan: () => {
    const span = routeSpan(preview, viewForCanvas());
    const points = routePolyline(preview, viewForCanvas());
    const boardW = Number(viewForCanvas().boardW) || 320;
    return {
      has: Boolean(preview),
      rounds: preview ? Number(preview.rounds) || 0 : 0,
      crossing: points.some((p) => p.x >= boardW || p.x < 0),
      ...span,
    };
  },
  selectPulse: () => selectPulse,
  outbox: () => outbox.length,
  wire: () => wireLog.slice(),
  // The events the last acks carried, verbatim (PB-562's live leg: the sweep's encode block, its
  // bias, and before/after on each moved row - none of which the room frame carries).
  events: () => ackEvents.slice(),
  board: () => boardPayload,
  // The last frame's own report: the layer order, how many fog rects were painted, the ownership
  // tally. T-019's shot leg asserts fog presence and the fill-under-fog order from this, not from
  // a screenshot.
  paintReport: () => lastPaint,
  // PB-373: paint the badge tooltip from the page's OWN producer for a piece the leg supplies. A
  // repairing unit is not reachable in a gate run (it needs a damaged piece standing on a friendly
  // site across a tick), so this is the same seam as stripPreview (PB-323): the leg grades the text
  // and the element the page would paint, never a string composed inside the leg. The tooltip is the
  // page's real #badgeTip, at the real role="status" node, positioned over the board.
  repairTip: (piece) => {
    if (!badgeTip) return "";
    const group = badgeGroups([piece], 4)[0];
    const text = group ? badgeHoverText(group) : "";
    badgeTip.textContent = text;
    badgeTip.classList.toggle("hidden", !text);
    badgeTip.style.left = "44%";
    badgeTip.style.top = "42%";
    return text;
  },
  // The names the painter puts beside capitals, from the room's own era rows (PB-022). The canvas is
  // pixels, so a screenshot cannot be read back: this is the same call the frame makes.
  capitalLabels: () => capitalMarkers(boardPayload, room).map((c) => ({ name: c.name, x: c.x, y: c.y, side: c.side, color: c.color })),
  log: () => log.lines.slice(),
  // PB-378: the crisis picture - the newest jumpable line, the strip the page paints for it, and the
  // ring the last frame drew - plus the camera's own centre cell. A leg grades the jump from these,
  // never from a pixel guess.
  crisis: () => {
    const line = currentCrisis();
    return {
      latest: line ? { round: line.round, text: line.text, x: line.x, y: line.y } : null,
      strip: (crisisStrip && crisisStrip.textContent) || "",
      stripCell: (crisisStrip && crisisStrip.dataset.cell) || "",
      jumpCells: log.lines.filter((l) => Number.isFinite(Number(l.x)) && Number.isFinite(Number(l.y))).length,
      mark: crisisMark && crisisMark.until > Date.now() ? { x: crisisMark.x, y: crisisMark.y } : null,
      jumped: lastCrisisJump,
      painted: lastPaint ? Number(lastPaint.crisis) || 0 : 0,
    };
  },
  cameraCell: () => {
    const view = viewForCanvas();
    const cell = pixelToCell(view.viewW / 2, view.viewH / 2, view);
    return { x: cell.x, y: cell.y, scale: view.scale };
  },
  // PB-274: the macro book's stored slots and whether Undo Macro has something to return to.
  macros: () => macroBook().entries(),
  macroHelp: () => MACRO_HELP,
  macroUndoable: () => macroBook().undoable(),
  state: () => ({
    buying,
    // PB-272: the Show Paths toggle, so a leg reads the page's state rather than a pixel.
    showPaths,
    // PB-846: the Show Destinations toggle, same reason.
    showDestinations,
    // PB-274: the view mode and the current macro state, read rather than inferred from a frame.
    viewMode,
    macroUndo: macroBook().undoable(),
    selected: selected ? selected.id : null,
    // PB-245b: the piece whose second select armed a starting destination, so a leg can see the
    // gesture's state instead of inferring it from a missing wire message.
    armedDestination: pendingDestination,
    // PB-296a: the infantry a loaded transfer is carrying, so a leg reads the pick instead of
    // racing a toast that a hover refusal can overwrite.
    armedLoad: pendingLoad,
    // PB-923: the two command doors the room transition must disarm (PB-919's third open
    // disclosure), read rather than inferred from a wire frame - the same reason PB-245b and
    // PB-296a read theirs. armedMission is the door's own mode and is never null: "strike" is
    // its declared default, the value nextDoorMode(..., "cleared") returns.
    armedTool: pendingTool,
    armedMission: pendingMission,
    placement: Boolean(placement),
    placementSnap: placement ? placement.snap : null,
    placementBox: placement ? placement.box : null,
    following,
    // PB-274: viewW/viewH ride along so a leg can turn a camera back into a cell centre without
    // guessing the canvas width.
    camera: camera ? { scale: camera.scale, left: camera.left, top: camera.top, viewW: camera.viewW, viewH: camera.viewH } : null,
  }),
  cellToScreen(x, y) {
    const view = viewForCanvas();
    const rect = board.getBoundingClientRect();
    const px = cellToPixel(wrapX(Number(x), view.boardW), Number(y), view);
    const ratio = board.width / Math.max(1, rect.width);
    return { x: rect.left + px.x / ratio, y: rect.top + px.y / ratio };
  },
  screenToCell(x, y) {
    const view = viewForCanvas();
    const rect = board.getBoundingClientRect();
    const ratio = board.width / Math.max(1, rect.width);
    return pixelToCell((Number(x) - rect.left) * ratio, (Number(y) - rect.top) * ratio, view);
  },
  // The cells the server's own placement mask allows, as a list. `placement.mask` is already a
  // Uint8Array here (the socket's base64 is decoded on arrival), so index it directly. `ready` is
  // the mask byte: 1 a ready city or base, 2 a friendly site that is ready soon, 3 one that is a
  // long way off (PB-165: the original's three readiness box colours, manual p.14).
  legalCells(limit = 200) {
    if (!placement || !placement.mask) return [];
    const mask = placement.mask;
    const width = Number(placement.width) || 320;
    const out = [];
    for (let i = 0; i < mask.length && out.length < limit; i++) {
      if (!mask[i]) continue;
      out.push({ x: i % width, y: Math.floor(i / width), ready: mask[i] === 1, unready: mask[i] > 1, box: mask[i] });
    }
    return out;
  },
  // Kill the lobby socket the way a dead network would, so the suite can prove a Play clicked while
  // it is down is queued. The page reconnects on its own, exactly as it does after a real drop.
  dropSocket() {
    if (socket) socket.close();
  },
  send: (message) => send(message),
  // Time one full paint of the frame that is on screen, in milliseconds (T-014 AC5). The canvas is
  // pixels: a screenshot cannot be read back, and timing a click would fold in the camera change.
  // The one-pixel readback is what makes the number include rasterisation rather than only the JS
  // that builds the frame.
  paint() {
    const ctx = board.getContext("2d");
    const t0 = performance.now();
    drawMatch();
    ctx.getImageData(0, 0, 1, 1);
    return performance.now() - t0;
  },
};
