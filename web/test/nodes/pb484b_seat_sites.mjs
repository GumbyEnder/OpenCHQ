// PB-484b (PM 12214 §3, frodo 12212): the exe's site gate is PER SITE and PER SEAT.
//
// THE EXE. Every reader of the site byte is `site[0x1102] & (*(int *)0xdb02 * 8 + 8)` - the human's
// side index at DS:0xdb02, so blue 0x08 and red 0x10 - at nine read sites (decompiled.c:8409,
// :13844, :14950, :14959, :15875, :15885, :16302, :16312, :31825). The map painter FUN_3711_16a8
// (:31820-31828) tests the ONE site it is painting; the site-list consumer (:8409) tests owner bits
// plus this side's known bit before listing a row. Nothing in either is a set-wide gate, so a
// discovered enemy city is on the finder's map and in its site list from the round the sweep marks
// it, and "the enemy capital is unfound" is only WHY a row has no mark yet.
//
// WHAT FAILS IF THIS IS REMOVED. The port filtered `!(hidden && site.owner === enemySide)` - every
// enemy row dropped while the capital was unfound. A Blue scout that found a red city fired "We
// discovered a city" (PB-472) and the city never appeared; the log and the map disagreed.
//
// Arms:
//   (a) a discovered enemy site is on the finder's map from that round on, and stays;
//   (b) an undiscovered enemy row is absent from the frame (and from a delta derived from it), and
//       no row carries its own hidden/known mask on the wire;
//   (c) the other seat's list is unchanged by this seat's discovery - each seat gates on its OWN bit;
//   (d) outside the concealed start both bits are pre-set at load, so every row still ships;
//   (e) a FINISHED FILM IS FOG-OFF (PM 12237 §2, T-035): the per-seat gate stops at the LIVE map.
//       filmFor refuses a live match, and the film view paints every side's ground with `you: null`,
//       so neither the header's start state nor a frame's state may be projected for the reader.
//       The digest the replay is verified against never moves either way.
import { DatabaseSync } from "node:sqlite";

import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { deltaBetween } from "../../server/lobby.mjs";
import { ensureHistorySchema, filmFor, finishFilm, framesFor, framesOf, startFilm, appendFrame } from "../../server/history.mjs";

export const name = "pb484b_seat_sites";

const BLUE = 0x08;
const RED = 0x10;

function fail(message) {
  throw new Error("pb484b: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": expected " + b + ", got " + a);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// A fabricated board, so the pin does not depend on the extracted data root. The cells are far
// apart: (79,44) is blue's capital, (260,90) red's, and nothing is within sight of the other side.
const SITES = [
  { id: 10, name: "Homeport", kind: "capital", owner: "blue", x: 79, y: 44 },
  { id: 11, name: "Blue City", kind: "city", owner: "blue", x: 80, y: 44 },
  { id: 20, name: "Gorkiy", kind: "capital", owner: "red", x: 260, y: 90 },
  { id: 21, name: "Sevastopol", kind: "city", owner: "red", x: 262, y: 92 },
  { id: 22, name: "Red Base", kind: "base", owner: "red", x: 300, y: 100 },
];

// PB-646 (14084 a): openMatch joins the era's seat table (DS:0x1bbe) to the site list, so the OPEN
// is handed 1986's ids 62/63 on their real cells. The five fixture rows are restaged immediately
// below, so the per-seat sweep this pin grades is still exactly the five rows it always graded.
const SEAT_ROWS = {
  1986: [
    { id: 62, name: "Washington", kind: "capital", owner: "blue", x: 79, y: 44 },
    { id: 63, name: "Moscow", kind: "capital", owner: "red", x: 183, y: 25 },
  ],
};

function board(era = "9999", round = 3) {
  const match = openMatch(era, [...SITES, ...(SEAT_ROWS[era] || [])], { seed: 7 });
  // PB-502: a concealed match opens on its GENERATED board now, so this view pin stages its own five
  // rows after the open. The arms grade the per-seat gate, not the generator (pb502_worldgen does).
  match.sites = SITES.map((site) => ({ ...site }));
  match.clock = "running";
  match.round = round;
  match.seen = {};
  match.capitals = { blue: { x: 79, y: 44 }, red: { x: 260, y: 90 } };
  match.capitalSet = { list: [{ siteId: 10, name: "Homeport" }, { siteId: 20, name: "Gorkiy" }] };
  match.pieces = [
    piece("blue:scout", "blue", 79, 44),
    piece("red:garrison", "red", 260, 90),
  ];
  for (const site of match.sites) site.known = 0;
  return match;
}

function piece(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "infantry", x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, movedRound: -1, strength: 100,
  };
}

function siteIn(match, id) {
  const site = match.sites.find((row) => Number(row.id) === Number(id));
  if (!site) fail("the fixture lost site " + id);
  return site;
}

function ids(view) {
  return (view.sites || []).map((site) => Number(site.id));
}

export async function run() {
  // ---- (b) the round-0 concealed view: enemy rows are absent, own and neutral rows are not ------
  const match = board();
  const before = forSeat(match, "blue");
  eq("(b) blue's concealed frame carries its own rows only", ids(before), [10, 11]);
  must(!ids(before).includes(21), "(b) an undiscovered enemy city reached the seat");
  must(!(before.sites || []).some((site) => site.owner === "red"), "(b) an undiscovered enemy row is on the wire");

  // The mask itself never rides the wire: a row that carried `known` would tell the seat which rows
  // are being withheld, which is the shape of the leak rather than the fix.
  for (const site of before.sites) {
    eq("(b) a wire row carries no known mask", Object.prototype.hasOwnProperty.call(site, "known"), false);
  }

  // ---- (a) the sweep marks it, and from that round it is on the map ----------------------------
  siteIn(match, 21).known = BLUE;
  const after = forSeat(match, "blue");
  eq("(a) the discovered red city is on the finder's map", ids(after), [10, 11, 21]);
  eq("(a) and in the finder's site list with its own owner", after.sites.find((s) => s.id === 21).owner, "red");
  must(!ids(after).includes(22), "(a) a second undiscovered red row came with it");
  const again = forSeat(match, "blue");
  eq("(a) the row stays on every later read", ids(again), [10, 11, 21]);

  // The capital being unfound is not a gate any more: blue has not seen red's capital at (260,90)
  // in this fixture (no piece near it), and the discovered row still ships.
  must(!after.capitals.red, "(a) the fixture leaked red's capital point, so the arm proves nothing");

  // ---- (c) each seat gates on its OWN bit ------------------------------------------------------
  eq("(c) red's list is the mirror: red's own rows only", ids(forSeat(match, "red")), [20, 21, 22]);
  eq("(c) blue's discovery did not put a blue row on red's map", ids(forSeat(match, "red")), [20, 21, 22]);
  siteIn(match, 21).known = BLUE | RED;
  eq("(c) red's bit on the same row changes nothing for blue", ids(forSeat(match, "blue")), [10, 11, 21]);
  eq("(c) and red already had its own row", ids(forSeat(match, "red")), [20, 21, 22]);

  // ---- (b, deltas) a delta built from the seat view cannot carry an undiscovered row -----------
  const first = forSeat(match, "blue");
  const shadow = {
    round: first.round, clock: first.clock, note: first.note, seat: JSON.stringify(first.seat),
    capitals: JSON.stringify(first.capitals), chat: "null", capitalList: JSON.stringify(first.capitalList),
    ownership: JSON.stringify(first.ownership), wasteland: "[]", pieces: {}, routes: {},
    sites: Object.fromEntries((first.sites || []).map((site) => [site.id, site.owner ?? null])),
  };
  siteIn(match, 22).known = BLUE;
  const second = forSeat(match, "blue");
  const delta = deltaBetween(shadow, second);
  eq("(b) the delta reports the newly discovered row", (delta.sites || []).map((row) => row.id), [22]);
  must(!(delta.sitesGone || []).includes(22), "(b) an undiscovered row was reported as gone");

  // ---- (d) outside the concealed start the bits are pre-set, so nothing is gated --------------
  const open = board("1986");
  const openView = forSeat(open, "blue");
  eq("(d) a 1986 seat still reads every row", ids(openView), [10, 11, 20, 21, 22]);

  // ---- (e) A FINISHED FILM IS FOG-OFF (PM 12237 §2 / T-035) -----------------------------------
  // `filmFor` answers only a finished match (`ended_at IS NOT NULL`), so a film only exists after the
  // war: "gate the film while the match runs" has no instance to gate. The film view
  // (web/public/film.mjs `filmRoomAt`) paints every side's ground from `start.sites` and
  // `start.capitals` with `you: null`, so the painter's fog rule - which keys on a seat - never runs
  // (room 7683 condition 3). The concealed war's per-seat site and capital knowledge is a LIVE-map
  // rule (`view.mjs forSeat`); it must not reach either the header's start state or a frame's state.
  const db = new DatabaseSync(":memory:");
  ensureHistorySchema(db);
  const filmed = board();
  const room = { id: "pb484b-film", match: filmed, seats: { blue: { username: "bp" }, red: { username: "rp" } } };
  startFilm(room, db);
  filmed.round = 4;
  siteIn(filmed, 21).known = BLUE; // blue's sweep found Sevastopol; Red Base 22 stays unknown to blue
  appendFrame(room, [], db);
  filmed.over = true;
  filmed.winner = "blue";
  appendFrame(room, [], db); // the closing round carries the state the digest is taken over
  finishFilm(room, db);

  const raw = filmFor("bp", "pb484b-film", db);
  const blueFilm = filmFor("bp", "pb484b-film", db);
  eq("(e) blue's film start state is the stored one, every row",
    (blueFilm.start.sites || []).map((site) => Number(site.id)), [10, 11, 20, 21, 22]);
  must((blueFilm.start.sites || []).some((site) => Number(site.id) === 22),
    "(e) an undiscovered red row was dropped from blue's film");
  const blueFrames = framesFor("bp", "pb484b-film", db);
  const closingIds = (blueFrames[blueFrames.length - 1].frame.state.sites || []).map((site) => Number(site.id));
  eq("(e) blue's closing frame keeps every row", closingIds, [10, 11, 20, 21, 22]);
  must(closingIds.includes(22), "(e) an undiscovered red row was dropped from blue's closing frame");
  const storedFrames = framesOf("pb484b-film", db);
  must(JSON.stringify(blueFrames[blueFrames.length - 1].frame.state) ===
    JSON.stringify(storedFrames[storedFrames.length - 1].frame.state),
    "(e) the closing frame is not the stored bytes - the film was projected");

  // Both seats read the same fog-off record: the film is not projected per account.
  const redFilm = filmFor("rp", "pb484b-film", db);
  eq("(e) red's film start state is the same record",
    (redFilm.start.sites || []).map((site) => Number(site.id)), [10, 11, 20, 21, 22]);
  must(JSON.stringify(redFilm.start) === JSON.stringify(raw.start), "(e) red's start state differs from the stored one");

  // The stored blob and digest: unmoved, and the answer is idempotent.
  eq("(e) the digest a replay is verified against is the stored one", blueFilm.final_digest, raw.final_digest);
  const twice = filmFor("bp", "pb484b-film", db);
  eq("(e) the same read twice is the same answer", twice.start.sites.map((s) => Number(s.id)), [10, 11, 20, 21, 22]);

  // ---- (d, mutability) the gate is the bit, not a match-wide flag -----------------------------
  // Clearing blue's bit puts the row back off the map, which a set-wide `hidden` flag could not do
  // once the capital had been found.
  siteIn(match, 21).known = 0;
  siteIn(match, 22).known = 0;
  eq("(d) clearing the seat's bit removes the row again", ids(forSeat(match, "blue")), [10, 11]);
}
