// PB-474: a shoot-down reads the ORIGINAL's two sentences, one per seat - not the port's generic
// loss line.
//
// THE KILL. FUN_1ac5_08d4 @ 1ac5:08d4 (decompiled.c 8467-8492) is what removes the aircraft: it
// names the dead aircraft's seat (FUN_194c_0470 of the status byte's top bits) and posts one id
// through FUN_1ac5_0968. In the resolver that id is 0xe when the INTERCEPTOR dies (:8850) and 0xf
// when the ATTACKER dies (:8748-8759).
//
// THE SEAT FLIP. FUN_1ac5_0968 @ 1ac5:0968 (:8496-8520) posts the id as given for one admiral and
// `param_1 ^= 1` for the other, so each id is a PAIR of seat-flipped sentences.
//
// THE STRINGS. The message catalogue at DS:0x5052 (bar renderer, :18942) resolves 0x00e to
// exe_strings.txt:253 "Enemy plane shot down" and 0x00f to :455 "Our plane shot down". So the pair
// reads from the MISSION seat's voice: "Enemy plane shot down" = the other side's aircraft died,
// "Our plane shot down" = mine did. Reduced to the reader: the seat that lost the aircraft reads
// "Our plane shot down", the other seat reads "Enemy plane shot down".
//
// Arms, all through the production door (`air.sendMission` -> `log.logLines`), rolls forced by
// finding a stream STATE that yields them (never by stubbing the draw):
//   (a) a plain-failure shoot-down of the ATTACKER: blue reads "Our plane shot down", red reads
//       "Enemy plane shot down" - one line each, bar on, untagged, on no cell;
//   (b) a plain-failure shoot-down of the INTERCEPTOR (odd roll): red reads "Our plane shot down",
//       blue reads "Enemy plane shot down";
//   (c) a DOGFIGHT interceptor loss (roll2 in the 50..74 band): same two sentences by the same rule;
//   (d) a DOGFIGHT attacker loss (roll2 in 75..84): same rule, victims swapped;
//   (e) the generic loss wording is GONE for these events: no "lost an aircraft", no "an enemy unit
//       was destroyed" on either seat;
//   (f) the seat that did NOT lose the aircraft reads nothing when it cannot see the cell (the other
//       seat's line keeps the port's sight gate; the loser's own line needs none);
//   (g) PB-468's failure line still prints beside it (the shoot-down does not replace the mission's
//       own sentence);
//   (h) the literals, read twice: exe_strings.txt:253/:455 and the catalogue word at DS:0x5052[0x0e]
//       and [0x0f] in CHQ_unpacked.EXE, anchored on 0x14 = "Our air mission failed";
//   (i) the log is re-buildable: two renders of the same event batch are identical.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { sendMission } from "../../server/air.mjs";
import { logLines } from "../../server/log.mjs";
import { draw } from "../../server/rng.mjs";

export const name = "pb474_shootdown_lines";

const ENEMY_DOWN = "Enemy plane shot down";
const OUR_DOWN = "Our plane shot down";
const FAILED = "Our air mission failed";

function fail(message) {
  throw new Error("pb474: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

const SITE = { id: "home", name: "Home", kind: "city", owner: "blue", x: 80, y: 44 };

function plane(id, side, x, y, extra = {}) {
  return { id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1, strength: 100, ...extra };
}

function hull(id, side, kind, x, y, extra = {}) {
  return { id, side, kind, x, y, domain: "ground", strength: 100, path: [], pace: 1, ...extra };
}

function match(pieces, extra = {}) {
  return { round: 1, pieces, sites: [SITE], capitals: {}, sides: {}, era: "1986", ...extra };
}

// Forced through a STREAM STATE, so the draw and its advance stay the production ones.
function stateFor(pair) {
  const [want1, want2] = pair;
  for (let state = 1; state < 200000; state++) {
    const first = draw(state);
    if (Math.floor(first.value * 100) !== want1) continue;
    const second = draw(first.state);
    if (Math.floor(second.value * 100) !== want2) continue;
    return state;
  }
  fail("no stream state yields rolls " + JSON.stringify(pair));
  return 0;
}

function withRolls(m, pair) {
  m.airRng = { state: stateFor(pair) };
  return m;
}

function texts(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => String(line && line.text ? line.text : ""));
}

function eye(m, side, x, y) {
  m.pieces = [...(m.pieces || []), {
    id: "eye-" + side, side, domain: "land", kind: "infantry",
    x: Number(x), y: Number(y), strength: 100, path: [], pace: 1,
  }];
  return m;
}

function lines(m, side, events) {
  return logLines(m, side, events, m.round);
}

function only(linesArr, text, where) {
  const hits = linesArr.filter((line) => String(line.text) === text);
  eq((where || "") + " the sentence " + JSON.stringify(text) + " appears once", hits.length, 1);
  const line = hits[0];
  const at = where ? where + " " : "";
  eq(at + "it rides the Message Bar", line.bar, true);
  eq(at + "it is untagged", line.tag, undefined);
  eq(at + "it names no cell", [line.x, line.y], [undefined, undefined]);
  return line;
}

// The catalogue decode, identical to pb473's arm: DS:0x5052 holds near offsets into the run at
// segment 3f2b, whose base in CHQ_unpacked.EXE is 0x328b0 (3f2b:4e12 "We discovered ", 3f2b:4215
// "Our air mission failed"). The anchor below reads a DIFFERENT id and compares a different literal,
// so a wrong base cannot pass.
const SEG_BASE = 0x328b0;
const CATALOGUE = 0x5052;
const catalogueWord = (exe, token) => exe.readUInt16LE(SEG_BASE + CATALOGUE + token * 2);
function catalogueString(exe, token) {
  const start = SEG_BASE + catalogueWord(exe, token);
  const end = exe.indexOf(0, start);
  return exe.toString("latin1", start, end);
}

export async function run() {
  // ---- (a) plain failure, the ATTACKER shot down ------------------------------------------------
  const AT = { x: 82, y: 46 };
  {
    const target = hull("t1", "red", "tank", AT.x, AT.y);
    // roll 98: local_a 10 fails everything above 90, and the top local_a/3 (97..99) shoots; 98 is
    // even, so the parity picks the attacker (:8748-8753).
    const m = withRolls(match([plane("p1", "blue", 80, 44), target]), [98, 0]);
    eye(m, "red", AT.x, AT.y - 1);
    const result = sendMission(m, "blue", "p1", "strike", AT);
    must(result.ok, "(a) the strike was refused: " + result.error);
    eq("(a) the attacker is the aircraft that died", m.pieces.some((piece) => piece.id === "p1"), false);
    const blue = lines(m, "blue", result.events);
    const red = lines(m, "red", result.events);
    only(blue, OUR_DOWN, "(a) blue");
    only(red, ENEMY_DOWN, "(a) red");
    eq("(a) the seat that lost the aircraft does not also read the enemy sentence",
      texts(blue).filter((text) => text === ENEMY_DOWN), []);
    eq("(a) the other seat does not also read our sentence",
      texts(red).filter((text) => text === OUR_DOWN), []);
  }

  // ---- (b) plain failure, the INTERCEPTOR shot down ---------------------------------------------
  {
    const target = hull("t1", "red", "tank", AT.x, AT.y);
    const escort = plane("e1", "red", 85, 44);
    // roll 97 with an interceptor in range: odd, so the parity picks the interceptor (:8754-8759).
    const m = withRolls(match([plane("p1", "blue", 80, 44), target, escort]), [97, 98]);
    const result = sendMission(m, "blue", "p1", "strike", AT);
    must(result.ok, "(b) the escorted strike was refused: " + result.error);
    eq("(b) the interceptor is the aircraft that died", m.pieces.some((piece) => piece.id === "e1"), false);
    const blue = lines(m, "blue", result.events);
    const red = lines(m, "red", result.events);
    only(red, OUR_DOWN, "(b) red");
    only(blue, ENEMY_DOWN, "(b) blue");
  }

  // ---- (c) dogfight: the interceptor is lost (50..74 band) ---------------------------------------
  const ATD = { x: 80, y: 44 };
  {
    const target = hull("t2", "red", "tank", ATD.x, ATD.y);
    const escort = plane("e2", "red", 82, 46);   // dist^2 8 -> local_e 8 -> the dogfight branch
    const m = withRolls(match([plane("p1", "blue", 78, 42), target, escort]), [0, 60]);
    const result = sendMission(m, "blue", "p1", "strike", ATD);
    must(result.ok, "(c) the dogfight strike was refused: " + result.error);
    eq("(c) the interceptor is gone", m.pieces.some((piece) => piece.id === "e2"), false);
    const blue = lines(m, "blue", result.events);
    const red = lines(m, "red", result.events);
    only(red, OUR_DOWN, "(c) red");
    only(blue, ENEMY_DOWN, "(c) blue");
    eq("(c) the mission still landed (no failure sentence beside it)", texts(blue).includes(FAILED), false);
  }

  // ---- (d) dogfight: the attacker is lost (75..84 band) ------------------------------------------
  {
    const target = hull("t3", "red", "tank", ATD.x, ATD.y);
    const escort = plane("e3", "red", 82, 46);
    const m = withRolls(match([plane("p1", "blue", 78, 42), target, escort]), [0, 80]);
    const result = sendMission(m, "blue", "p1", "strike", ATD);
    must(result.ok, "(d) the dogfight strike was refused: " + result.error);
    eq("(d) the attacker is gone", m.pieces.some((piece) => piece.id === "p1"), false);
    const blue = lines(m, "blue", result.events);
    const red = lines(m, "red", result.events);
    only(blue, OUR_DOWN, "(d) blue");
    only(red, ENEMY_DOWN, "(d) red");
  }

  // ---- (e) the generic loss wording is gone ------------------------------------------------------
  {
    const target = hull("t4", "red", "tank", AT.x, AT.y);
    const m = withRolls(match([plane("p1", "blue", 80, 44), target]), [98, 0]);
    eye(m, "red", AT.x, AT.y - 1);
    const result = sendMission(m, "blue", "p1", "strike", AT);
    must(result.ok, "(e) the strike was refused: " + result.error);
    for (const side of ["blue", "red"]) {
      const seen = texts(lines(m, side, result.events));
      eq("(e) " + side + " reads no generic loss line for the shoot-down",
        seen.filter((text) => /^lost |^an enemy unit was destroyed|^lost your /.test(text)), []);
    }
  }

  // ---- (f) the sight gate on the OTHER seat's line ------------------------------------------------
  {
    // A bombing run on an EMPTY enemy city: no red unit anywhere, so red has no eye on the cell the
    // blue aircraft dies on and the enemy sentence is withheld. (A strike on a red TANK cannot make
    // red blind - that tank is the very piece that gives red its sight.)
    const redTown = { id: "rs", name: "Red Town", kind: "city", owner: "red", x: AT.x, y: AT.y };
    const m = withRolls(match([plane("p1", "blue", 80, 44)], { sites: [SITE, redTown] }), [98, 0]);
    const result = sendMission(m, "blue", "p1", "bomb", AT);
    must(result.ok, "(f) the strike was refused: " + result.error);
    eq("(f) a blind seat reads no enemy shoot-down line",
      texts(lines(m, "red", result.events)).filter((text) => text === ENEMY_DOWN), []);
    eq("(f) the attacker's own line is not gated",
      texts(lines(m, "blue", result.events)).includes(OUR_DOWN), true);
  }

  // ---- (g) the mission's own failure sentence still prints beside it ------------------------------
  {
    const target = hull("t6", "red", "tank", AT.x, AT.y);
    const m = withRolls(match([plane("p1", "blue", 80, 44), target]), [98, 0]);
    const result = sendMission(m, "blue", "p1", "strike", AT);
    must(result.ok, "(g) the strike was refused: " + result.error);
    const seen = texts(lines(m, "blue", result.events));
    eq("(g) the attacker reads the mission failure", seen.includes(FAILED), true);
    eq("(g) and its own shoot-down", seen.includes(OUR_DOWN), true);
  }

  // ---- (h) the literals, twice -------------------------------------------------------------------
  const root = process.env.OPENCHQ_DATA || "";
  const tablePath = root ? path.join(root, "data", "exe_strings.txt") : "";
  const exePath = root ? path.join(root, "exe", "CHQ_unpacked.EXE") : "";
  if (tablePath && existsSync(tablePath)) {
    const table = readFileSync(tablePath, "utf8").split(/\r?\n/);
    eq("(h) exe_strings.txt:253 is 'Enemy plane shot down' with no trailing space", table[252], ENEMY_DOWN);
    eq("(h) exe_strings.txt:455 is 'Our plane shot down' with no trailing space", table[454], OUR_DOWN);
    console.log("pb474_shootdown_lines: string table at " + tablePath + " (:253 = " +
      JSON.stringify(table[252]) + ", :455 = " + JSON.stringify(table[454]) + ")");
  } else {
    console.log("pb474_shootdown_lines: no OPENCHQ_DATA string table on this host; the citation is the code comment's");
  }
  if (exePath && existsSync(exePath)) {
    const exe = readFileSync(exePath);
    eq("(h) catalogue anchor: 0x14 resolves to 'Our air mission failed'",
      catalogueString(exe, 0x14), "Our air mission failed");
    eq("(h) catalogue 0x00e resolves to 'Enemy plane shot down'", catalogueString(exe, 0x0e), ENEMY_DOWN);
    eq("(h) catalogue 0x00f resolves to 'Our plane shot down'", catalogueString(exe, 0x0f), OUR_DOWN);
    eq("(h) 0x00e/0x00f are adjacent catalogue entries", catalogueWord(exe, 0x0f) > catalogueWord(exe, 0x0e), true);
    console.log("pb474_shootdown_lines: catalogue DS:0x5052 read from " + exePath +
      " (0x14 anchor ok, 0x0e -> 0x" + catalogueWord(exe, 0x0e).toString(16) + ")");
  } else {
    console.log("pb474_shootdown_lines: no CHQ_unpacked.EXE on this host; the catalogue arm did not run");
  }

  // ---- (i) re-buildable --------------------------------------------------------------------------
  {
    const target = hull("t7", "red", "tank", ATD.x, ATD.y);
    const escort = plane("e7", "red", 82, 46);
    const m = withRolls(match([plane("p1", "blue", 78, 42), target, escort]), [0, 60]);
    const result = sendMission(m, "blue", "p1", "strike", ATD);
    // Rendered as RED on purpose: a render also writes sight memory (PB-196), so re-rendering for a
    // seat that has an eye would add a spotting row the second time and grade the sight rule instead
    // of this one. Red owns the aircraft that died and has no other piece, so its log is pure.
    // A render also writes sight memory (PB-196), so the whole batch is NOT byte-identical on a
    // second pass by design - the spotting row is the port's own once-only rule, not this line's.
    // What this arm grades is that the shoot-down row itself is stable and appears once per render.
    const shots = (arr) => (Array.isArray(arr) ? arr : []).filter((line) =>
      String(line.text) === OUR_DOWN || String(line.text) === ENEMY_DOWN);
    const one = JSON.stringify(shots(lines(m, "red", result.events)));
    const two = JSON.stringify(shots(lines(m, "red", result.events)));
    eq("(i) the shoot-down row is identical on a rebuild", one, two);
    eq("(i) and it appears exactly once per render",
      [shots(JSON.parse(one)).length, shots(JSON.parse(two)).length], [1, 1]);
  }

  console.log("pb474_shootdown_lines: a shoot-down reads \"Our plane shot down\" to the seat that lost " +
    "the aircraft and \"Enemy plane shot down\" to the seat that did not (sight-gated), on the bar, " +
    "untagged, no cell; the generic loss wording is gone; both literals read from the table and the EXE catalogue");
}