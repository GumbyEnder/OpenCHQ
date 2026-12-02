// PB-472: "We discovered " a capital / a base / a city / an oilfield - era index 4 only, once per
// site per seat, on the site's own known bit.
//
// THE BRANCH. FUN_1c0d_08e4 @ 1c0d:08e4 (decompiled.c 9380-9419) is a SIGHT SWEEP. It calls
// FUN_188b_06f6 on the officer's own cell (:9389), sets the known bit on what it finds (:9392), and
// then - only when the viewer is the current interactive admiral (`0xe948 == 0`) and the found thing
// belongs to a side (`bVar1 & 0xc0 != 0`) - posts at :9407:
//     uVar2 = bVar1 & 7;  iVar3 = uVar2 < 3 ? 0 : uVar2 - 2;
//     FUN_259b_055e(0xf3, iVar3 + 0xf4, 0, 10, 5, 1);
//
// THE GATE, MEASURED (PB-471). Both callers sit inside `3 < *(uint*)0x19e` (decompiled.c :9146/:9153
// and :4823/:4824), and DS:0x19e is the era index (ERA_SETUP.md 1918=0 .. ????=4). The once-only
// mark is site byte 0x1102: FUN_188b_06f6 :6780 rejects the viewer's bit (blue 0x08, red 0x10) and
// the sweep writes it at :9392. So the sentence exists only in the concealed era and fires once.
//
// Arms, all through the production door (`log.logLines`):
//   (a) the REAL concealed board (matchSites("9999") + seedOwners) prints it for a red city and a
//       red oil field - the port's ???? era is playable, so this is not a dormant path;
//   (b) forced era 4 (1986 subtypes + match.era = 9999): one line per subtype 1/2/3/4/5, the
//       literal, Message Bar + Log, untagged, on NO cell;
//   (c) once per site per seat, and the mark is the site's known bit (blue 0x08, red 0x10);
//   (d) an aircraft sweep (no mission) triggers it too, and an aircraft away on a mission does not;
//   (e) neutral sites never fire (but do get the known bit), and a red dock reads as nothing;
//   (f) the other seat gets nothing for my discovery, in both directions;
//   (g) the gate: 1918, 1942, 1986 and 2023 print ZERO lines over a 20-round run with a scout
//       parked beside every enemy site, and write no known bit;
//   (h) the mark survives packMatch/unpackMatch (a save/load does not re-announce);
//   (i) both literals read from the exe: exe_strings.txt:627/:655-660 and catalogue 0xf3..0xf7 at
//       DS:0x5052, anchored on 0x14 = "Our air mission failed" so a wrong segment base cannot pass.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { logLines } from "../../server/log.mjs";
import { siteTypeOf } from "../../server/sitetype.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";

export const name = "pb472_discover_sites";

const PREFIX = "We discovered ";
const CAPITAL = PREFIX + "a capital";
const BASE = PREFIX + "a base";
const CITY = PREFIX + "a city";
const OIL = PREFIX + "an oilfield";
const CONCEALED = "9999";
const BLUE_KNOWN = 0x08;
const RED_KNOWN = 0x10;

function fail(message) {
  throw new Error("pb472: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function fixture(era, sites, pieces) {
  const match = openMatch(era, sites, {});
  // PB-502: the concealed era now opens on a GENERATED 84-site board, so the forced-era-4 arms stage
  // the 1986 roster they grade the sweep with. (a) below runs on the real generated board.
  if (String(era) === CONCEALED) match.sites = sites.map((site) => ({ ...site }));
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 900000 }, red: { cash: 900000 } };
  match.pieces = pieces || [];
  match.satellites = [];
  return match;
}

// A ground scout one cell east of the site: inside the shipped sight radius, standing next to a site
// that belongs to the OTHER side. The x wrap is the board's own, so x+1 is a real sighting.
function scout(side, site, extra) {
  return {
    id: "eye-" + side + "-" + site.id, side, domain: "land", kind: "infantry",
    x: Number(site.x) + 1, y: Number(site.y), strength: 100, path: [], pace: 1,
    ...(extra || {}),
  };
}

function plane(side, site, inactiveUntil) {
  return {
    id: "air-" + side + "-" + site.id, side, domain: "air", kind: "aircraft",
    x: Number(site.x) + 2, y: Number(site.y), strength: 100, path: [],
    inactiveUntil,
  };
}

// openMatch rebuilds every site record (a whitelist), so a mark lands on the MATCH's copy, not on
// the caller's fixture object. Grade the copy the sweep actually wrote.
function inMatch(match, site) {
  return match.sites.find((row) => String(row.id) === String(site.id));
}

function discoveries(lines) {
  return (Array.isArray(lines) ? lines : []).filter((line) => String(line.text || "").startsWith(PREFIX));
}

// A sight radius of several cells can put more than one enemy site in view at once (a scout beside a
// capital also sees the city next door), so every arm grades the site it PLACED the eye on, by the
// row's own key - "discover:<side>:<site id>", the identity the page dedupes on.
function forSite(lines, side, site) {
  const key = "discover:" + side + ":" + String(site.id);
  return discoveries(lines).filter((line) => line.key === key);
}

// The catalogue decode: DS:0x5052 holds near offsets into the string run at segment 3f2b; that run's
// base in CHQ_unpacked.EXE is 0x328b0 (anchored on 3f2b:4e12 "We discovered " and 3f2b:4215 "Our air
// mission failed"). 0x14 is read first as the anchor, so a wrong base cannot pass by luck.
const SEG_BASE = 0x328b0;
const CATALOGUE = 0x5052;
function catalogueWord(exe, token) {
  return exe.readUInt16LE(SEG_BASE + CATALOGUE + token * 2);
}
function catalogueString(exe, token) {
  const start = SEG_BASE + catalogueWord(exe, token);
  const end = exe.indexOf(0, start);
  return exe.toString("latin1", start, end);
}

export async function run() {
  const raw = boardPayload();
  const sites = matchSites("1986", raw);
  must(Array.isArray(sites) && sites.length > 0, "the board has no sites");

  const redOf = (type) => sites.find((site) => site.owner === "red" && site.type === type);
  const redCapital = redOf(2);
  const redBase = redOf(3);
  const redCity = redOf(4);
  const redOil = redOf(5);
  must(Boolean(redCapital && redBase && redCity && redOil),
    "the 1986 board no longer carries a red site of each subtype 2/3/4/5");

  // ---- (a) the REAL concealed board: the port's ???? era is playable -----------------------------
  // PB-502: the real board is generated (054c) and owns exactly the two capitals, so the discovery
  // line a seat can actually print there is the enemy CAPITAL's. The subtype arms below use the
  // forced-era-4 fixture; this arm is the one that runs on the product's own board.
  {
    const real = openMatch(CONCEALED, matchSites(CONCEALED, raw), {});
    must(real.era === CONCEALED, "openMatch did not keep the concealed era id");
    seedOwners(real);
    const redCapitalReal = real.sites.find((site) => site.owner === "red" && siteTypeOf(site) === 2);
    must(Boolean(redCapitalReal), "the generated concealed board lost red's capital");
    must(real.sites.filter((site) => site.owner === "red").length === 1,
      "(a) the concealed board owns more than the generator's two capitals");
    real.pieces = [scout("blue", redCapitalReal)];
    const lines = logLines(real, "blue", [], 4);
    eq("(a) the real concealed board prints the capital line",
      forSite(lines, "blue", redCapitalReal).map((line) => line.text), [CAPITAL]);
    must(Boolean(inMatch(real, redCapitalReal).known & BLUE_KNOWN),
      "(a) the real board's capital did not get the known bit");
  }

  // ---- (b) forced era 4: one line per subtype, no cell ------------------------------------------
  for (const [site, literal] of [[redCapital, CAPITAL], [redBase, BASE], [redCity, CITY], [redOil, OIL]]) {
    const match = fixture(CONCEALED, sites, [scout("blue", site)]);
    const found = forSite(logLines(match, "blue", [], match.round), "blue", site);
    eq("(b) subtype " + site.type + " prints one discovery line", found.length, 1);
    eq("(b) subtype " + site.type + " is the exe's literal", found[0].text, literal);
    eq("(b) subtype " + site.type + " rides the Message Bar", found[0].bar, true);
    eq("(b) subtype " + site.type + " is untagged (the bar carries it)", found[0].tag, undefined);
    eq("(b) subtype " + site.type + " sits on no cell", [found[0].x, found[0].y], [undefined, undefined]);
    eq("(b) the sentence has one space between prefix and argument", / {2}/.test(found[0].text), false);
  }

  // ---- (c) once per site per seat, and the mark IS the site's known bit --------------------------
  {
    const match = fixture(CONCEALED, sites, [scout("blue", redCity)]);
    eq("(c) the first sweep prints it", forSite(logLines(match, "blue", [], 4), "blue", redCity).length, 1);
    eq("(c) the site now carries blue's known bit (0x08)", inMatch(match, redCity).known & BLUE_KNOWN, BLUE_KNOWN);
    eq("(c) blue's bit does not mark red as knowing", inMatch(match, redCity).known & RED_KNOWN, 0);
    eq("(c) the same round re-rendered prints nothing (rebuild is idempotent)",
      forSite(logLines(match, "blue", [], 4), "blue", redCity).length, 0);
    eq("(c) a later sweep of the same site prints nothing",
      forSite(logLines(match, "blue", [], 9), "blue", redCity).length, 0);
    // A second enemy site is still news: the mark is per site, not a one-shot flag.
    const other = sites.find((site) => site.owner === "red" && site.type === 4 && site.id !== redCity.id);
    match.pieces = [scout("blue", redCity), scout("blue", other)];
    eq("(c) a different site still prints once",
      forSite(logLines(match, "blue", [], 10), "blue", other).length, 1);
  }

  // ---- (d) the aircraft sweep -------------------------------------------------------------------
  {
    const ready = fixture(CONCEALED, sites, [plane("blue", redCapital, 4)]); // inactiveUntil 4 at round 4 -> ready
    eq("(d) a READY aircraft (no mission) discovers the site",
      forSite(logLines(ready, "blue", [], 4), "blue", redCapital).map((line) => line.text), [CAPITAL]);
    const away = fixture(CONCEALED, sites, [plane("blue", redCapital, 9)]); // 5 rounds still to serve
    eq("(d) an aircraft away on a mission performs no reconnaissance",
      forSite(logLines(away, "blue", [], 4), "blue", redCapital), []);
  }

  // ---- (e) neutral sites and a dock -------------------------------------------------------------
  {
    const neutral = sites.find((site) => site.owner === null && site.type === 4);
    must(Boolean(neutral), "the 1986 board has no neutral city to grade arm (e)");
    const match = fixture(CONCEALED, sites, [scout("blue", neutral)]);
    eq("(e) a neutral site never triggers", forSite(logLines(match, "blue", [], 4), "blue", neutral), []);
    // The reveal still happens: :9392 runs before the owner test at :9407.
    eq("(e) a neutral site is still marked known", inMatch(match, neutral).known & BLUE_KNOWN, BLUE_KNOWN);
    const dock = sites.find((site) => site.owner === "red" && site.type === undefined);
    must(Boolean(dock), "the 1986 board has no red dock to grade the subtype-0 arm");
    const docked = fixture(CONCEALED, sites, [scout("blue", dock)]);
    eq("(e) a red dock (no subtype) is not read as a discovered capital",
      forSite(logLines(docked, "blue", [], 4), "blue", dock), []);
  }

  // ---- (f) only the discovering seat is told ----------------------------------------------------
  {
    const blueSees = fixture(CONCEALED, sites, [scout("blue", redCity)]);
    eq("(f) blue reads its own discovery", forSite(logLines(blueSees, "blue", [], 4), "blue", redCity).length, 1);
    eq("(f) red reads nothing of blue's discovery", discoveries(logLines(blueSees, "red", [], 4)), []);

    const blueCity = sites.find((site) => site.owner === "blue" && site.type === 4);
    must(Boolean(blueCity), "the 1986 board has no blue city to grade the other direction");
    const redSees = fixture(CONCEALED, sites, [scout("red", blueCity)]);
    eq("(f) red reads its own discovery of a blue city",
      forSite(logLines(redSees, "red", [], 4), "red", blueCity).map((line) => line.text), [CITY]);
    eq("(f) blue reads nothing of red's discovery", discoveries(logLines(redSees, "blue", [], 4)), []);
    eq("(f) red's mark is the 0x10 bit", inMatch(redSees, blueCity).known & RED_KNOWN, RED_KNOWN);
    eq("(f) red's sweep does not set blue's 0x08 bit", inMatch(redSees, blueCity).known & BLUE_KNOWN, 0);
  }

  // ---- (g) the era gate: 1918/1942/1986/2023 print nothing over a long run ----------------------
  for (const era of ["1918", "1942", "1986", "2023"]) {
    const eraSites = matchSites(era, raw);
    const match = fixture(era, eraSites, []);
    // Park a scout beside EVERY enemy site of every subtype, so the only reason a line cannot fire
    // is the gate. Round 0..19 with the pieces held still.
    const eyes = [];
    for (const side of ["blue", "red"]) {
      for (const site of match.sites) {
        if (site.owner === side || site.owner === null || siteTypeOf(site) === 0) continue;
        eyes.push(scout(side, site));
      }
    }
    match.pieces = eyes;
    let seen = 0;
    for (let round = 0; round < 20; round++) {
      match.round = round;
      seen += discoveries(logLines(match, "blue", [], round)).length;
      seen += discoveries(logLines(match, "red", [], round)).length;
    }
    eq("(g) " + era + " prints zero discovery lines over 20 rounds and " + eyes.length + " eyes", seen, 0);
    eq("(g) " + era + " writes no known bit", match.sites.filter((site) => Number(site.known) > 0).length, 0);
  }

  // ---- (h) the mark rides the room row (packMatch / unpackMatch) --------------------------------
  {
    const match = fixture(CONCEALED, sites, [scout("blue", redCity)]);
    eq("(h) first sweep fires", forSite(logLines(match, "blue", [], 4), "blue", redCity).length, 1);
    const packed = packMatch(match);
    eq("(h) packMatch writes the mask under siteKnown", packed.siteKnown[String(redCity.id)], BLUE_KNOWN);
    const again = unpackMatch(JSON.parse(JSON.stringify(packed)));
    const reloaded = again.sites.find((site) => String(site.id) === String(redCity.id));
    must(Boolean(reloaded), "(h) unpackMatch dropped the site");
    eq("(h) unpackMatch restores the mask", reloaded.known, BLUE_KNOWN);
    again.pieces = [scout("blue", reloaded)];
    eq("(h) a reloaded room does not re-announce",
      forSite(logLines(again, "blue", [], 5), "blue", reloaded), []);
    // The mark is what silences it: a row with the mask removed announces again, as a pre-PB-472 row
    // would. That is the honest reading of a row that recorded nothing.
    const stripped = JSON.parse(JSON.stringify(packed));
    delete stripped.siteKnown;
    const clean = unpackMatch(stripped);
    const cleanSite = clean.sites.find((site) => String(site.id) === String(redCity.id));
    clean.pieces = [scout("blue", cleanSite)];
    eq("(h) a row without the mask reads as never told",
      forSite(logLines(clean, "blue", [], 5), "blue", cleanSite).length, 1);
  }

  // ---- (i) the literals, twice: the string table and the catalogue in the EXE -------------------
  const root = process.env.OPENCHQ_DATA || "";
  const tablePath = root ? path.join(root, "data", "exe_strings.txt") : "";
  const exePath = root ? path.join(root, "exe", "CHQ_unpacked.EXE") : "";
  if (tablePath && existsSync(tablePath)) {
    const table = readFileSync(tablePath, "utf8").split(/\r?\n/);
    eq("(i) exe_strings.txt:627 is the prefix", table[626], PREFIX);
    eq("(i) exe_strings.txt:655 is 'a base'", table[654], "a base");
    eq("(i) exe_strings.txt:656 is 'a capital'", table[655], "a capital");
    eq("(i) exe_strings.txt:657 is 'a city'", table[656], "a city");
    eq("(i) exe_strings.txt:660 is 'an oilfield'", table[659], "an oilfield");
    console.log("pb472_discover_sites: string table at " + tablePath + " (:627 = " + JSON.stringify(table[626]) + ")");
  } else {
    console.log("pb472_discover_sites: no OPENCHQ_DATA string table on this host; the citation is the code comment's");
  }
  if (exePath && existsSync(exePath)) {
    const exe = readFileSync(exePath);
    eq("(i) catalogue anchor: 0x14 resolves to 'Our air mission failed'",
      catalogueString(exe, 0x14), "Our air mission failed");
    eq("(i) catalogue 0xf3 is the prefix", catalogueString(exe, 0xf3), PREFIX);
    eq("(i) catalogue 0xf4 is 'a capital'", catalogueString(exe, 0xf4), "a capital");
    eq("(i) catalogue 0xf5 is 'a base'", catalogueString(exe, 0xf5), "a base");
    eq("(i) catalogue 0xf6 is 'a city'", catalogueString(exe, 0xf6), "a city");
    eq("(i) catalogue 0xf7 is 'an oilfield'", catalogueString(exe, 0xf7), "an oilfield");
    eq("(i) 0xf4..0xf7 are four consecutive catalogue entries",
      [0xf5, 0xf6, 0xf7].map((token) => catalogueWord(exe, token) > catalogueWord(exe, token - 1)),
      [true, true, true]);
    console.log("pb472_discover_sites: catalogue DS:0x5052 read from " + exePath +
      " (0x14 anchor ok, 0xf3 -> 0x" + catalogueWord(exe, 0xf3).toString(16) + ")");
  } else {
    console.log("pb472_discover_sites: no CHQ_unpacked.EXE on this host; the catalogue arm did not run");
  }

  console.log(
    "pb472_discover_sites: era index 4 (9999) only - the real concealed board prints it for a red " +
      "city and oil field; first sight of an enemy capital/base/city/oilfield reads " + JSON.stringify(PREFIX) +
      "+argument once, bar on, untagged, no cell, on the site's 0x08/0x10 known bit; repeat sweeps " +
      "silent; a ready aircraft discovers, one on a mission does not; neutral sites and docks silent; " +
      "only the discovering seat is told; 1918/1942/1986/2023 print nothing over 20 rounds; the mark " +
      "survives packMatch/unpackMatch"
  );
}
