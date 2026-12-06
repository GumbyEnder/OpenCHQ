// PB-490 (PM 12202 §5, ruled 12214 §3): a seat's payload never names or locates the ENEMY's capital
// until that seat has found it.
//
// THE FINDING. In all three live 9999 rooms Blue's round-0 room payload carried red's capital name in
// `capitalList` (Gorkiy, Novosibirsk, Smolensk), while red's capital is the thing the concealed era
// conceals. The list is the war's win condition (every active capital, with its holder), so naming
// red's entry before Blue has found it is a rule leak - and `capitals` (the two points the map draws)
// was gated by the same all-or-nothing flag the site table no longer uses (PB-484b).
//
// WHAT THE FIX IS. One fact answers "has this seat found the enemy capital" - `capitalVisible`, the
// remembered sighting PB-481's bot floor already reads - and every door that carries the list or the
// point now asks it: the seat frame, the delta built from that frame, the end result/`over`
// announcement, and the film read path. The seat's OWN capital is unchanged in every one of them.
//
// Arms:
//   (a) the raw server list (the debug dump's) does carry red's capital - so the entry the PM saw IS
//       red's concealed capital, not a misread;
//   (b) a concealed seat's frame names no enemy capital and carries no enemy point; after its own
//       sight finds the capital both appear, and they stay after the scout leaves;
//   (c) the other seat's frame is the mirror (each seat gates its own view), and neither seat's own
//       capital ever moves;
//   (d) the delta from a concealed frame carries the gated list, not the raw one;
//   (e) the seat's Log at round 0 names no capital;
//   (f) the end result and the film: a resignation with the capital unfound never names it, while the
//       digest a replay is verified against does not move;
//   (g) a 1986 seat still reads the whole list (no regression outside the concealed start).
import { DatabaseSync } from "node:sqlite";

import { openMatch } from "../../server/match.mjs";
import { capitalListOf, forSeat, resultOf } from "../../server/view.mjs";
import { deltaBetween } from "../../server/lobby.mjs";
import { logLines } from "../../server/log.mjs";
import { appendFrame, ensureHistorySchema, filmFor, finishFilm, framesFor, framesOf, startFilm } from "../../server/history.mjs";

export const name = "pb490_capital_conceal";

function fail(message) {
  throw new Error("pb490: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": expected " + b + ", got " + a);
}

function must(ok, message) {
  if (!ok) fail(message);
}

const SITES = [
  { id: 10, name: "Homeport", kind: "capital", owner: "blue", x: 79, y: 44 },
  { id: 11, name: "Blue City", kind: "city", owner: "blue", x: 80, y: 44 },
  { id: 20, name: "Gorkiy", kind: "capital", owner: "red", x: 260, y: 90 },
  { id: 21, name: "Sevastopol", kind: "city", owner: "red", x: 262, y: 92 },
];

// PB-646 (14084 a): openMatch joins the era's seat table (DS:0x1bbe) to the site list, so the OPEN
// is handed 1986's ids 62/63 on their real cells. The four fixture rows are restaged immediately
// below, so the per-seat sweep this pin grades is still exactly the four rows it always graded.
const SEAT_ROWS = {
  1986: [
    { id: 62, name: "Washington", kind: "capital", owner: "blue", x: 79, y: 44 },
    { id: 63, name: "Moscow", kind: "capital", owner: "red", x: 183, y: 25 },
  ],
};

function board(era = "9999", round = 0) {
  const match = openMatch(era, [...SITES, ...(SEAT_ROWS[era] || [])], { seed: 11 });
  // PB-502: a concealed match opens on its GENERATED board, so this pin stages its four rows after
  // the open. The capitals map and set below are the fixture's, exactly as before.
  match.sites = SITES.map((site) => ({ ...site }));
  match.clock = "running";
  match.round = round;
  match.seen = {};
  match.capitals = { blue: { x: 79, y: 44 }, red: { x: 260, y: 90 } };
  match.capitalSet = { list: [{ siteId: 10, name: "Homeport" }, { siteId: 20, name: "Gorkiy" }] };
  match.pieces = [piece("blue:scout", "blue", 79, 44), piece("red:garrison", "red", 260, 90)];
  for (const site of match.sites) site.known = 0;
  return match;
}

function piece(id, side, x, y) {
  return {
    id, side, domain: "land", kind: "infantry", x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, movedRound: -1, strength: 100,
  };
}

const names = (view) => (view.capitalList || []).map((entry) => entry.name);
// `resultOf` carries the same list under `capitals`.
const resultNames = (result) => (result.capitals || []).map((entry) => entry.name);
const owners = (view) => (view.capitalList || []).map((entry) => entry.owner);

export async function run() {
  // ---- (a) the entry the PM saw is red's concealed capital ------------------------------------
  const match = board();
  const raw = capitalListOf(match);
  eq("(a) the raw list carries red's capital", names({ capitalList: raw }), ["Homeport", "Gorkiy"]);
  eq("(a) and names red as its holder", raw.map((entry) => entry.owner), ["blue", "red"]);

  // ---- (e) the seat's round-0 Log names no capital --------------------------------------------
  const quiet = board();
  const lines = logLines(quiet, "blue", [], 0);
  must(!JSON.stringify(lines).includes("Gorkiy"), "(e) the round-0 Log names red's capital");

  // ---- (b) the concealed seat's frame ----------------------------------------------------------
  const before = forSeat(match, "blue");
  eq("(b) blue's frame lists its own capital only", names(before), ["Homeport"]);
  must(!names(before).includes("Gorkiy"), "(b) red's concealed capital is named to blue");
  must(!before.capitals.red, "(b) red's capital point reached blue");
  eq("(b) blue's own capital point is unchanged", before.capitals.blue, { x: 79, y: 44 });

  // Blue's own sight finds it: the scout stands on red's capital.
  match.pieces.push(piece("blue:found", "blue", 260, 90));
  const found = forSeat(match, "blue");
  eq("(b) once found, the list carries red's capital", names(found), ["Homeport", "Gorkiy"]);
  eq("(b) and the point", found.capitals.red, { x: 260, y: 90 });
  eq("(b) blue's own entry did not move", found.capitalList[0].name, "Homeport");

  // The sighting is remembered: pulling the scout off does not un-discover the capital.
  match.pieces = match.pieces.filter((unit) => unit.id !== "blue:found");
  eq("(b) the remembered sighting keeps the entry", names(forSeat(match, "blue")), ["Homeport", "Gorkiy"]);

  // ---- (c) the other seat's frame is the mirror ------------------------------------------------
  const mirror = board();
  eq("(c) red's frame lists red's capital only", names(forSeat(mirror, "red")), ["Gorkiy"]);
  must(!forSeat(mirror, "red").capitals.blue, "(c) blue's capital point reached red");
  // One seat's discovery does not publish the other's view.
  mirror.sites.find((site) => site.id === 20).known = 0x08;
  eq("(c) blue's bit on red's capital changes nothing for red", names(forSeat(mirror, "red")), ["Gorkiy"]);

  // ---- (d) the delta carries the gated list, not the raw one -----------------------------------
  const delta = deltaBetween(
    { round: 0, clock: "running", note: "", seat: "null", capitals: JSON.stringify({ blue: { x: 79, y: 44 } }),
      chat: "null", capitalList: "[]", ownership: "null", wasteland: "[]", pieces: {}, routes: {}, sites: {} },
    before,
  );
  eq("(d) the delta's capital list is the seat's", names({ capitalList: delta.capitalList }), ["Homeport"]);
  must(!JSON.stringify(delta.capitalList).includes("Gorkiy"), "(d) the delta names red's concealed capital");
  must(!delta.capitals || !delta.capitals.red, "(d) the delta carries red's capital point");

  // ---- (f) the end screen and the film ---------------------------------------------------------
  // A resignation ends the war with red's capital still unfound: the result this seat reads must not
  // name it, while the raw result (the server's own record) still does.
  const ended = board();
  ended.over = true;
  ended.winner = "red";
  ended.winReason = { kind: "resignation", side: "blue", round: 4 };
  eq("(f) the seat's end screen lists its own capital only", resultNames(resultOf(ended, "blue")), ["Homeport"]);
  eq("(f) the server's own result is unchanged", resultNames(resultOf(ended)), ["Homeport", "Gorkiy"]);

  // ---- (f, the film) A FINISHED FILM IS FOG-OFF (PM 12237 §2 / T-035) --------------------------
  // The end screen is a LIVE payload and is gated above. The film is not: it exists only after the
  // war (`filmFor` requires `ended_at IS NOT NULL`) and the film view paints every side's ground
  // with `you: null` (`film.mjs filmRoomAt`), so its start state keeps both capitals and its list
  // names red's. The digest a replay is verified against is the stored one, as always.
  const db = new DatabaseSync(":memory:");
  ensureHistorySchema(db);
  const filmed = board();
  // The lobby frame's list is what a film packs; with no side the reader is the server's own door and
  // gets both entries (PB-490's capitalListOf).
  filmed.capitalList = capitalListOf(filmed);
  const room = { id: "pb490-film", match: filmed, seats: { blue: { username: "bp" }, red: { username: "rp" } } };
  startFilm(room, db);
  filmed.over = true;
  filmed.winner = "red";
  appendFrame(room, [], db);
  finishFilm(room, db);
  const film = filmFor("bp", "pb490-film", db);
  eq("(f) the film's start state locates both capitals", Object.keys(film.start.capitals).sort(), ["blue", "red"]);
  eq("(f) the film's start state keeps red's capital", film.start.capitals.red, { x: 260, y: 90 });
  eq("(f) the film's start state keeps blue's capital", film.start.capitals.blue, { x: 79, y: 44 });
  must(JSON.stringify(film.start.capitalList).includes("Gorkiy"), "(f) the film's start list dropped red's capital");
  const rawFrames = framesOf("pb490-film", db);
  const readFrames = framesFor("bp", "pb490-film", db);
  must(rawFrames.length >= 1, "(f) the film has no frames");
  eq("(f) the closing frame is the stored bytes, not a projection",
    JSON.stringify(readFrames[readFrames.length - 1].frame.state),
    JSON.stringify(rawFrames[rawFrames.length - 1].frame.state));

  // ---- (g) no regression outside the concealed start -------------------------------------------
  const open = board("1986");
  eq("(g) a 1986 seat reads the whole list", names(forSeat(open, "blue")), ["Homeport", "Gorkiy"]);
  eq("(g) and both points", Object.keys(forSeat(open, "blue").capitals).sort(), ["blue", "red"]);
}
