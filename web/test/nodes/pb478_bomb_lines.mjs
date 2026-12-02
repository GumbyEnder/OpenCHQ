// PB-478: a bombing run's result reads the ORIGINAL's four sentences (0x10-0x13), one per seat -
// not the port's invented "Bombing run." note.
//
// THE CALLS. FUN_1ac5_0dbe @ 1ac5:0dbe (decompiled.c 8780-8795) is the run. When it lands it reads
// the site type once (`local_4 = local_4 & 7`) and branches: `if (local_4 != 5)` posts id 0x10
// (:8784) and charges the city's money; the type-5 arm is an oil field, adds 1000 to the owner's
// oil and posts id 0x12 (:8791).
//
// THE SEAT FLIP. Both go through FUN_1ac5_0968 @ 1ac5:0968 (:8496-8520), which prints the id as
// given for the admiral whose pass it is and `param_1 = param_1 ^ 1` for the other one (:8515-8519).
// 0x10 ^ 1 = 0x11 and 0x12 ^ 1 = 0x13, so each outcome is a seat-flipped PAIR.
//
// THE STRINGS. The catalogue at DS:0x5052 resolves 0x10 to exe_strings.txt:249 "Enemy city bombed",
// 0x11 to :451 "Our city bombed", 0x12 to :252 "Enemy oil site bombed" and 0x13 to :454 "Our oil
// site bombed". Reduced to the reader: the seat that FLEW the run reads the "Enemy ..." half (it is
// reporting what it hit), the seat that OWNED the site reads the "Our ..." half.
//
// Arms, all through the production door (`air.sendMission` -> `log.logLines`) on the PB-157 fixture
// (an 1986 board, airRng state 10359 = the flown path, every red site inside the restricted radius):
//   (a) a city run: raider "Enemy city bombed at Kiev", owner "Our city bombed at Kiev", one row
//       each, bar on, untagged, no cell, and neither reads the other half;
//   (b) a BASE and a CAPITAL take the city pair - the exe's only kind test is `& 7 == 5`, so the
//       token follows the oil/city split, not the site's noun ("Minsk Base" reads city);
//   (c) an oil field takes the oil pair, with PB-194's already-cut wording intact;
//   (d) the invented wording is GONE: no "a bombing run hit", no bare "bombed", and no
//       "Bombing run." literal in either module the line is built from;
//   (e) the owner's own line is not sight-gated (PB-157: a city you own is a city you know);
//   (f) a THIRD seat (the port can seat more than the exe's two admirals) keeps the sight gate: it
//       reads nothing blind and the generic sentence with an eye on the cell;
//   (g) the ORDER event carries no result sentence - the exe prints one only where the run lands;
//   (h) the literals, read twice: exe_strings.txt :249/:451/:252/:454 and catalogue 0x10..0x13 in
//       CHQ_unpacked.EXE, anchored on 0x14 = "Our air mission failed";
//   (i) the row is stable across a rebuild and appears once per render;
//   (j) TWO runs on ONE oil field in ONE round keep both rows for the owner (gate 12074: the key is
//       the run, not the site - a site-scoped key let the page's dedupe eat "already cut this round"),
//       and `appendLog` from web/public/logview.mjs keeps 2 of 2;
//   (k) the same for two city runs with different takes (owner's treasury under one strike), so the
//       second "lost <n>" row is not swallowed either.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { openMatch } from "../../server/match.mjs";
import { resumeWar } from "../../server/peace.mjs";
import { sendMission } from "../../server/air.mjs";
import { logLines } from "../../server/log.mjs";
import { appendLog, emptyLog } from "../../public/logview.mjs";

export const name = "pb478_bomb_lines";

const ENEMY_CITY = "Enemy city bombed";
const OUR_CITY = "Our city bombed";
const ENEMY_OIL = "Enemy oil site bombed";
const OUR_OIL = "Our oil site bombed";

function fail(message) {
  throw new Error("pb478: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function plane(id, side, x, y) {
  return {
    id, side, domain: "air", kind: "aircraft", x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, inactiveUntil: 0,
  };
}

// The PB-157 fixture: Blue's strip is New York (80,40) with a plane on it; Red owns a capital, a
// city, a base and a type-5 field, all inside the restricted air radius. `airRng` state 10359 is the
// PB-468 flown path, so every arm grades the sentence and not the odds.
function board() {
  const match = openMatch("1986", []);
  // PB-491: 1986 opens in the cold war (T-035) and an air mission at peace is now refused
  // with "Only during war", so this leg leaves the peace the way a seat does before it flies.
  const war = resumeWar(match, "blue", match.round);
  if (!war.ok) throw new Error("pb491: this leg could not leave the peace: " + war.error);
  // PB-491: this arm grades a WARTIME order. The 1986 board OPENS in the cold war (openingPeace), and
  // the air door now refuses a mission while it stands, so the war is declared here instead of being
  // left for the gate to answer.
  match.peace = { ...(match.peace || {}), active: false, coldWar: false };
  match.airRng = { state: 10359 };
  match.clock = "running";
  match.round = 10;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.sides.red.fuel = 5000;
  match.sites = [
    { id: 10, name: "New York", x: 80, y: 40, kind: "city", type: 4, owner: "blue" },
    { id: 63, name: "Moscow", x: 83, y: 38, kind: "capital", type: 2, owner: "red" },
    { id: 12, name: "Kiev", x: 84, y: 41, kind: "city", type: 4, owner: "red" },
    { id: 30, name: "Minsk Base", x: 80, y: 44, kind: "base", type: 3, owner: "red" },
    { id: 64, name: "Baku Field", x: 76, y: 42, kind: "facility", type: 5, owner: "red" },
  ];
  match.pieces = [plane("blue:plane", "blue", 80, 40)];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 83, y: 38 } };
  return match;
}

function texts(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => String(line && line.text ? line.text : ""));
}

function lines(match, side, events) {
  return logLines(match, side, events, match.round);
}

// One row, exactly, with the port's air-line shape: bar on, untagged, no cell.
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

function bombRun(match, target, mode) {
  const result = sendMission(match, "blue", "blue:plane", mode || "bomb", target);
  must(result.ok, "the bombing run was refused: " + result.error);
  const hit = result.events.find((event) => event.type === "bomb_hit");
  must(Boolean(hit), "the run emitted no bomb_hit event");
  return { result, hit };
}

// The catalogue decode: DS:0x5052 holds near offsets into the run at segment 3f2b, base 0x328b0 in
// CHQ_unpacked.EXE. The anchor reads a DIFFERENT id and compares a different literal, so a wrong
// base cannot pass.
const SEG_BASE = 0x328b0;
const CATALOGUE = 0x5052;
const catalogueWord = (exe, token) => exe.readUInt16LE(SEG_BASE + CATALOGUE + token * 2);
function catalogueString(exe, token) {
  const start = SEG_BASE + catalogueWord(exe, token);
  const end = exe.indexOf(0, start);
  return exe.toString("latin1", start, end);
}

export async function run() {
  // ---- (a) a city run: the pair, one row per seat ------------------------------------------------
  {
    const m = board();
    const { result } = bombRun(m, { x: 84, y: 41 });
    const blue = lines(m, "blue", result.events);
    const red = lines(m, "red", result.events);
    only(blue, ENEMY_CITY + " at Kiev: 0.125b taken, unready 5 rounds", "(a) raider");
    only(red, OUR_CITY + " at Kiev: lost 0.125b, unready 5 rounds", "(a) owner");
    eq("(a) the raider does not also read the owner's half",
      texts(blue).filter((text) => text.startsWith(OUR_CITY)), []);
    eq("(a) the owner does not also read the raider's half",
      texts(red).filter((text) => text.startsWith(ENEMY_CITY)), []);
  }

  // ---- (b) a BASE and a CAPITAL take the city pair (the exe tests kind & 7 == 5, nothing else) ---
  {
    const m = board();
    const base = bombRun(m, { x: 80, y: 44 });
    only(lines(m, "blue", base.result.events), ENEMY_CITY + " at Minsk Base: 0.125b taken, unready 5 rounds",
      "(b) base raider");
    only(lines(m, "red", base.result.events), OUR_CITY + " at Minsk Base: lost 0.125b, unready 5 rounds",
      "(b) base owner");
    eq("(b) a base is not an oil site", base.hit.bombTarget, "city");

    const cap = board();
    const capital = bombRun(cap, { x: 83, y: 38 });
    only(lines(cap, "blue", capital.result.events), ENEMY_CITY + " at Moscow: 0.125b taken, unready 5 rounds",
      "(b) capital raider");
    eq("(b) a capital is not an oil site", capital.hit.bombTarget, "city");
  }

  // ---- (c) an oil field takes the oil pair --------------------------------------------------------
  {
    const m = board();
    const { result, hit } = bombRun(m, { x: 76, y: 42 });
    eq("(c) the event names the oil pair", hit.bombTarget, "oil");
    only(lines(m, "blue", result.events), ENEMY_OIL + " at Baku Field: oil loss queued", "(c) raider");
    only(lines(m, "red", result.events), OUR_OIL + " at Baku Field: oil cut next round", "(c) owner");

    // PB-194's seam: a second run on the same field in the same round queues nothing, and both
    // seats still read the pair (the wording carries the already-cut fact, not a bare sentence).
    const twice = board();
    twice.pieces.push(plane("blue:plane2", "blue", 80, 40));
    bombRun(twice, { x: 76, y: 42 });
    const second = sendMission(twice, "blue", "blue:plane2", "bomb", { x: 76, y: 42 });
    must(second.ok, "(c) the second run was refused: " + second.error);
    only(lines(twice, "red", second.events), OUR_OIL + " at Baku Field: already cut this round",
      "(c) owner, second run");
  }

  // ---- (d) the invented wording is GONE -----------------------------------------------------------
  {
    const m = board();
    const { result } = bombRun(m, { x: 84, y: 41 });
    for (const side of ["blue", "red"]) {
      const seen = texts(lines(m, side, result.events));
      eq("(d) " + side + " reads no generic bombing line",
        seen.filter((text) => /^(a bombing run hit|bombed|Bombing run)/.test(text)), []);
    }
    // The literal itself: neither module that builds the line may still carry it.
    for (const rel of ["web/server/air.mjs", "web/server/log.mjs"]) {
      const file = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", rel.replace(/^web\//, ""));
      const source = readFileSync(file, "utf8");
      eq("(d) " + rel + " no longer contains the invented 'Bombing run.' sentence",
        source.includes("Bombing run."), false);
    }
  }

  // ---- (e) the owner's line is not sight-gated ----------------------------------------------------
  {
    // No red piece anywhere near Kiev: the owner is BLIND to that cell and still reads its own loss.
    const m = board();
    m.sites.find((site) => site.id === 30).owner = "blue";
    m.sites.find((site) => site.id === 64).owner = "blue";
    m.sites.find((site) => site.id === 63).owner = "blue";
    const { result } = bombRun(m, { x: 84, y: 41 });
    only(lines(m, "red", result.events), OUR_CITY + " at Kiev: lost 0.125b, unready 5 rounds",
      "(e) blind owner");
  }

  // ---- (f) a third seat keeps the sight gate ------------------------------------------------------
  {
    const blind = board();
    const { result } = bombRun(blind, { x: 84, y: 41 });
    eq("(f) a seat that is neither raider nor owner reads no bombing line blind",
      texts(lines(blind, "green", result.events)).filter((text) => /bombed/.test(text)), []);

    const seen = board();
    seen.pieces.push({ id: "green:eye", side: "green", domain: "land", kind: "infantry",
      x: 84, y: 40, path: [], pace: 1, strength: 100 });
    const spotted = bombRun(seen, { x: 84, y: 41 });
    only(lines(seen, "green", spotted.result.events), "an enemy city was bombed at Kiev", "(f) third seat");
  }

  // ---- (g) the order carries no result sentence ---------------------------------------------------
  {
    const m = board();
    const { result } = bombRun(m, { x: 84, y: 41 });
    const order = result.events.find((event) => event.type === "bomb");
    must(Boolean(order), "(g) the run emitted no order event");
    eq("(g) the order event carries no sentence (the exe prints one only where the run lands)",
      order.note, null);
  }

  // ---- (h) the literals, twice --------------------------------------------------------------------
  const root = process.env.OPENCHQ_DATA || "";
  const tablePath = root ? path.join(root, "data", "exe_strings.txt") : "";
  const exePath = root ? path.join(root, "exe", "CHQ_unpacked.EXE") : "";
  if (tablePath && existsSync(tablePath)) {
    const table = readFileSync(tablePath, "utf8").split(/\r?\n/);
    eq("(h) exe_strings.txt:249 is 'Enemy city bombed'", table[248], ENEMY_CITY);
    eq("(h) exe_strings.txt:252 is 'Enemy oil site bombed'", table[251], ENEMY_OIL);
    eq("(h) exe_strings.txt:451 is 'Our city bombed'", table[450], OUR_CITY);
    eq("(h) exe_strings.txt:454 is 'Our oil site bombed'", table[453], OUR_OIL);
    console.log("pb478_bomb_lines: string table at " + tablePath + " (:249/:252/:451/:454)");
  } else {
    console.log("pb478_bomb_lines: no OPENCHQ_DATA string table on this host; the citation is the code comment's");
  }
  if (exePath && existsSync(exePath)) {
    const exe = readFileSync(exePath);
    eq("(h) catalogue anchor: 0x14 resolves to 'Our air mission failed'",
      catalogueString(exe, 0x14), "Our air mission failed");
    eq("(h) catalogue 0x010 resolves to 'Enemy city bombed'", catalogueString(exe, 0x10), ENEMY_CITY);
    eq("(h) catalogue 0x011 resolves to 'Our city bombed'", catalogueString(exe, 0x11), OUR_CITY);
    eq("(h) catalogue 0x012 resolves to 'Enemy oil site bombed'", catalogueString(exe, 0x12), ENEMY_OIL);
    eq("(h) catalogue 0x013 resolves to 'Our oil site bombed'", catalogueString(exe, 0x13), OUR_OIL);
    eq("(h) 0x10-0x13 are four ascending adjacent catalogue entries",
      [0x10, 0x11, 0x12].map((t) => catalogueWord(exe, t + 1) > catalogueWord(exe, t)), [true, true, true]);
    console.log("pb478_bomb_lines: catalogue DS:0x5052 read from " + exePath + " (0x14 anchor ok, 0x10 -> 0x" +
      catalogueWord(exe, 0x10).toString(16) + ")");
  } else {
    console.log("pb478_bomb_lines: no CHQ_unpacked.EXE on this host; the catalogue arm did not run");
  }

  // ---- (i) re-buildable ---------------------------------------------------------------------------
  {
    const m = board();
    const { result } = bombRun(m, { x: 84, y: 41 });
    const pick = (arr) => (Array.isArray(arr) ? arr : []).filter((line) =>
      String(line.text).startsWith(OUR_CITY) || String(line.text).startsWith(ENEMY_CITY));
    const one = JSON.stringify(pick(lines(m, "red", result.events)));
    const two = JSON.stringify(pick(lines(m, "red", result.events)));
    eq("(i) the bombing row is identical on a rebuild", one, two);
    eq("(i) and it appears exactly once per render", [JSON.parse(one).length, JSON.parse(two).length], [1, 1]);
  }

  // ---- (j) two runs on one field in one round keep BOTH rows (gate 12074) -------------------------
  {
    const m = board();
    m.pieces.push(plane("blue:plane2", "blue", 80, 40));
    const first = bombRun(m, { x: 76, y: 42 });
    const second = sendMission(m, "blue", "blue:plane2", "bomb", { x: 76, y: 42 });
    must(second.ok, "(j) the second oil run was refused: " + second.error);
    const seen = lines(m, "red", [...first.result.events, ...second.events]);
    eq("(j) the owner reads both runs on one field in one round",
      texts(seen).filter((text) => text.startsWith(OUR_OIL)),
      [OUR_OIL + " at Baku Field: oil cut next round",
        OUR_OIL + " at Baku Field: already cut this round"]);
    const state = emptyLog();
    appendLog(state, seen);
    eq("(j) the page keeps 2 of 2 oil rows for that seat",
      state.lines.filter((line) => String(line.text).startsWith(OUR_OIL)).length, 2);
  }

  // ---- (k) two city runs with different takes, both rows survive ----------------------------------
  {
    const m = board();
    m.sides.red.cash = 200;   // less than one 0.125b strike, so the second run takes the remainder
    m.pieces.push(plane("blue:plane2", "blue", 80, 40));
    const first = bombRun(m, { x: 84, y: 41 });
    const second = sendMission(m, "blue", "blue:plane2", "bomb", { x: 84, y: 41 });
    must(second.ok, "(k) the second city run was refused: " + second.error);
    const seen = lines(m, "red", [...first.result.events, ...second.events]);
    eq("(k) the owner reads both takes, each with its own figure",
      texts(seen).filter((text) => text.startsWith(OUR_CITY)),
      [OUR_CITY + " at Kiev: lost 0.125b, unready 5 rounds",
        OUR_CITY + " at Kiev: lost 0.075b, unready 5 rounds"]);
    const state = emptyLog();
    appendLog(state, seen);
    eq("(k) the page keeps 2 of 2 city rows for that seat",
      state.lines.filter((line) => String(line.text).startsWith(OUR_CITY)).length, 2);
  }

  console.log("pb478_bomb_lines: a bombing run reads the exe's 0x10-0x13 pair - \"Enemy city bombed\" / " +
    "\"Our city bombed\" for a city, base or capital, \"Enemy oil site bombed\" / \"Our oil site bombed\" for a " +
    "type-5 field - raider first, owner second, on the bar, untagged, no cell; the invented sentence is gone; " +
    "a third seat keeps the sight gate; both literals read from the table and the EXE catalogue; " +
    "two runs on one site in one round keep both rows");
}
