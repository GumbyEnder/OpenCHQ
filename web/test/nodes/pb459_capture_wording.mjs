// PB-459: the capture announcement is the ORIGINAL's sentence.
//
// The manual's own example of what the Message Bar carries is p.19 l.505: "We liberated an oil field
// in Oman", and the unpacked exe's string table carries that sentence as one composable entry:
//   data/exe_strings.txt:629  "We liberated "   (trailing space; the place is appended)
// The table has NO second verb for a capture - `grep -i captur` over the whole file is 0 hits - so
// the card's "liberated (taking back our own) vs captured" split does not exist in the original. This
// port therefore reads "We liberated" for every take, including a site taken back, and the siteless
// sentences (the loser's "X was lost", the observer's "X changed hands") stay the port's own because
// no recovered string exists for either.
//
// What this leg pins. ARM (a) runs the real producer end to end (economy.occupy emits the capture,
// log.mjs renders it for both seats). ARMS (b), (c) and the siteless sentences below HAND-BUILD the
// capture event in the shape economy.occupy emits - a change in what occupy emits is caught by arm (a)
// only, and this header said "through the real producer" for all of them until PM 11881 corrected it:
//   (a) a CITY: the capturer reads "We liberated <name>", the loser reads "<name> was lost";
//   (b) an OIL FIELD: the unnamed type-5 site reads "We liberated the oil field <place>" and, on a
//       board with no landmark, "We liberated an oil field" - never the extract's row id;
//   (c) an OBSERVER's line is unchanged: "<name> changed hands";
//   (d) the announcement still travels as a Message Bar row (PB-458's `bar` marker), so the wording
//       change cannot quietly drop the line off the bar;
//   (e) the string table itself, when OPENCHQ_DATA is present: entry 629 is "We liberated " and the
//       file carries no "captur" row at all.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { logLines } from "../../server/log.mjs";
import { occupy } from "../../server/economy.mjs";

export const name = "pb459_capture_wording";

function piece(side, kind, x, y) {
  return {
    id: side + ":" + kind + ":1", side, domain: "land", kind, x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100, pinned: false,
  };
}

function board(sites, pieces) {
  return {
    era: "1986",
    round: 3,
    sites,
    pieces,
    seats: { blue: { cash: 0 }, red: { cash: 0 } },
  };
}

function rows(match, side, events) {
  return logLines(match, side, events, match.round);
}

function textOf(line) {
  return line && line.text ? String(line.text) : "";
}

export async function run(ctx) {
  const { fail } = ctx;
  let arm = "a";
  const expect = (condition, message) => {
    if (!condition) fail("pb459: (" + arm + ") " + message);
  };

  // ---- (a) a city: the capturer reads the original's sentence --------------------------------
  const city = { id: "tobruk", name: "Tobruk", x: 100, y: 60, kind: "city", owner: "red" };
  const cityMatch = board([city], [piece("blue", "infantry", 100, 60)]);
  const cityEvents = occupy(cityMatch);
  const capture = (cityEvents || []).find((event) => event && event.type === "capture");
  expect(capture, "occupy() must emit the capture: " + JSON.stringify(cityEvents));

  const mine = rows(cityMatch, "blue", cityEvents);
  const took = mine.find((line) => /liberated/i.test(textOf(line)));
  expect(took, "the capturer must read a 'We liberated' line: " + JSON.stringify(mine.map(textOf)));
  expect(textOf(took) === "We liberated Tobruk", "a named city must read 'We liberated Tobruk': " + textOf(took));
  expect(took.bar === true, "the announcement must still ride the Message Bar (PB-458 bar marker)");
  expect(!/took /i.test(textOf(took)), "the old 'took ' wording must be gone: " + textOf(took));

  const theirs = rows(cityMatch, "red", cityEvents);
  expect(theirs.some((line) => textOf(line) === "Tobruk was lost"),
    "the loser must read 'Tobruk was lost': " + JSON.stringify(theirs.map(textOf)));

  // ---- (b) an oil field: the field is named as a field, with the nearest city -----------------
  arm = "b";
  // The same fixture PB-186 established: the extract's row 72 is a type-5 facility with no name of
  // its own, and Baku (192,52) is the nearest usable landmark, 4 cells north-west.
  const field = { id: 72, name: "site_72", x: 189, y: 48, kind: "facility", type: 5, owner: "red" };
  const baku = { id: "russia_baku", name: "Baku", x: 192, y: 52, kind: "oilfield" };
  const fieldMatch = board([field, baku], []);
  const fieldLine = rows(fieldMatch, "blue", [
    { type: "capture", site: 72, name: "site_72", kind: "facility", side: "blue", from: "red" },
  ]).find((line) => /liberated/i.test(textOf(line)));
  expect(textOf(fieldLine) === "We liberated the oil field 4 cells north-west of Baku",
    "the field must read 'We liberated the oil field 4 cells north-west of Baku': " + textOf(fieldLine));
  expect(!/site_|facility/i.test(textOf(fieldLine)), "the row id must not reach the player: " + textOf(fieldLine));

  const bareMatch = board([{ ...field }], []);
  const bareLine = rows(bareMatch, "blue", [
    { type: "capture", site: 72, name: "site_72", kind: "facility", side: "blue", from: "red" },
  ]).find((line) => /liberated/i.test(textOf(line)));
  expect(textOf(bareLine) === "We liberated an oil field",
    "with no landmark the field must read 'We liberated an oil field': " + textOf(bareLine));

  // ---- (c) an observer's line is unchanged ---------------------------------------------------
  // "Changed hands" is the line a seat reads about a capture it is neither party to: a NEUTRAL site
  // taken by the other side, seen on the map. (`from` is the previous owner, so a capture the seat
  // itself used to hold reads as its own loss — the arm above.)
  arm = "c";
  const seenCity = { id: "tobruk", name: "Tobruk", x: 100, y: 60, kind: "city", owner: null };
  const watching = board([seenCity], [piece("blue", "infantry", 100, 60)]);
  const watched = rows(watching, "blue", [
    { type: "capture", site: "tobruk", name: "Tobruk", kind: "city", side: "red", from: null },
  ]);
  expect(watched.some((line) => textOf(line) === "Tobruk changed hands"),
    "an observed neutral capture must still read 'Tobruk changed hands': " + JSON.stringify(watched.map(textOf)));

  // ---- (d) NO line in this port says "captured" --------------------------------------------
  arm = "d";
  expect(!mine.some((line) => /captur/i.test(textOf(line))), "no capturer line may say 'captured'");
  expect(!theirs.some((line) => /captur/i.test(textOf(line))), "no loser line may say 'captured'");

  // ---- (e) the string table, when the reference tree is mounted ------------------------------
  arm = "e";
  const root = process.env.OPENCHQ_DATA || "";
  const tablePath = root ? path.join(root, "data", "exe_strings.txt") : "";
  if (tablePath && existsSync(tablePath)) {
    const table = readFileSync(tablePath, "utf8").split(/\r?\n/);
    expect(table[628] === "We liberated ", "exe_strings.txt:629 must be 'We liberated ', got " + JSON.stringify(table[628]));
    expect(!table.some((row) => /captur/i.test(row)), "exe_strings.txt must carry no 'captur' row");
    console.log("pb459_capture_wording: string table read at " + tablePath + " (line 629 = 'We liberated ')");
  } else {
    console.log("pb459_capture_wording: no OPENCHQ_DATA string table on this host; the citation is the code comment's");
  }

  console.log(
    "pb459_capture_wording: city 'We liberated Tobruk' / loser 'Tobruk was lost'; oil field " +
      "'We liberated the oil field 4 cells north-west of Baku' and bare 'We liberated an oil field'; " +
      "observer 'Tobruk changed hands'; the row still carries the bar marker"
  );
}
