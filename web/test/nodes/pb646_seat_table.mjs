// Node test: pb646_seat_table. PB-646 - the 1918/1942/1986 seats are the original's compiled-in
// 6-byte table at DS:0x1bbe, not a rule derived from the era file's capital rows.
//
// What this grades:
//   (table)   the constant: the six bytes, the era-number indexing (blue 0-2, red 3-5), and the
//             citation (DS:0x1bbe, file 0x3446e, CHQ_unpacked.EXE sha256). With OPENCHQ_DATA set
//             the node reads the pinned image and fails loudly if its hash or those six bytes
//             differ - a reader pointed at another image must not silently re-index the table.
//   (seats)   1918 blue = 17 Paris, 1918 red = 11 Berlin; 1942 and 1986 byte-identical to the
//             7b6f151 baseline (Washington 62 / Berlin 11, Washington 62 / Moscow 63), and 1918's
//             capitalSet membership unchanged (10 London stays a blue capital).
//   (moves)   every surface the seat change reaches: the seat cell the page labels (view capitals),
//             the capital label at that cell, the capital alarm's name, the killer launch cell, and
//             the PB-645 0x19 scorer.
//   (rolled)  2023 and the concealed era keep the archive pair; the table refuses era number 3.
//
// Cells are the measured pair from 14024/14036 (Paris 150,34 - Berlin 161,30) and the exe table.

export const name = "pb646_seat_table";

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { SEATS, matchSites } from "../../server/board.mjs";
import {
  SEAT_ERA_NUMBER,
  SEAT_TABLE_BYTES,
  SEAT_TABLE_IMAGE,
  SEAT_TABLE_PAIRS,
  eraSeats,
  openMatch,
  seatSiteId,
} from "../../server/match.mjs";
import { siteThreat } from "../../server/bot.mjs";
import { killerLaunchCell } from "../../server/satellite.mjs";
import { tickMatch } from "../../server/tick.mjs";
import { forSeat } from "../../server/view.mjs";
import { capitalMarkers } from "../../public/render.mjs";

const TABLE_BYTES = [0x11, 0x3e, 0x3e, 0x0b, 0x0b, 0x3f];
const BASELINE = {
  // era: [blueSiteId, blueX, blueY, redSiteId, redX, redY]
  1918: [17, 150, 34, 11, 161, 30],
  1942: [62, 79, 44, 11, 161, 30],
  1986: [62, 79, 44, 63, 183, 25],
};
const CAPITAL_IDS = {
  1918: [10, 11, 17],
  1942: [10, 11, 17, 35, 62, 63],
  1986: [10, 35, 62, 63],
};

function fail(message) {
  throw new Error(message);
}

function eq(what, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(what + ": " + JSON.stringify(actual) + " !== " + JSON.stringify(expected));
  }
}

function must(ok, message) {
  if (!ok) fail(message);
}

function refuses(what, fn) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  must(threw, what);
}

function siteOf(sites, id) {
  return (sites || []).find((site) => site && Number(site.id) === Number(id)) || null;
}

function seatCell(seat) {
  return { x: Number(seat.x), y: Number(seat.y) };
}

export async function run() {
  // ---- (table) the constant and its citation ------------------------------------------------
  eq("the seat table bytes are the six the exe carries", [...SEAT_TABLE_BYTES], TABLE_BYTES);
  eq("blue bytes 0-2 / red bytes 3-5, indexed by era number", {
    blue: [...SEAT_TABLE_PAIRS.blue],
    red: [...SEAT_TABLE_PAIRS.red],
  }, { blue: [17, 62, 62], red: [11, 11, 63] });
  eq("era numbers 0-2 are 1918/1942/1986", SEAT_ERA_NUMBER, { "1918": 0, "1942": 1, "1986": 2 });
  eq("the constant cites DS:0x1bbe and file 0x3446e", {
    dsAddress: SEAT_TABLE_IMAGE.dsAddress,
    fileOffset: SEAT_TABLE_IMAGE.fileOffset,
    name: SEAT_TABLE_IMAGE.name,
  }, { dsAddress: 0x1bbe, fileOffset: 0x3446e, name: "CHQ_unpacked.EXE" });
  must(/^[0-9a-f]{64}$/.test(SEAT_TABLE_IMAGE.sha256),
    "the constant does not carry a sha256 image citation: " + JSON.stringify(SEAT_TABLE_IMAGE.sha256));

  // A reader pointed at an image must check the hash BEFORE it trusts the offset. When the suite
  // has the extract mounted, this node is that reader and a different image fails the pin. A host
  // that mounts data/ without the exe skips the read (the citation in code is still the contract).
  const dataDir = process.env.OPENCHQ_DATA;
  if (dataDir) {
    const image = path.join(dataDir, "exe", SEAT_TABLE_IMAGE.name);
    if (!existsSync(image)) {
      console.log("pb646_seat_table: OPENCHQ_DATA has no " + SEAT_TABLE_IMAGE.name + ", image read SKIPPED; " +
        "the code citation is the contract");
    } else {
      const bytes = readFileSync(image);
      eq("the image the table cites is the pinned one", createHash("sha256").update(bytes).digest("hex"),
        SEAT_TABLE_IMAGE.sha256);
      eq("the six bytes at DS:0x1bbe the constant cites",
        [...bytes.subarray(SEAT_TABLE_IMAGE.fileOffset, SEAT_TABLE_IMAGE.fileOffset + TABLE_BYTES.length)],
        TABLE_BYTES);
    }
  }

  // 2023 is the overlay that DOES call 0e1c/0b46. The table must refuse its era number rather than
  // answer a file-era seat.
  refuses("the seat table answered for era number 3 (2023)", () => seatSiteId("blue", 3));
  refuses("the seat table answered a side it does not carry", () => seatSiteId("green", 0));

  // ---- (seats) each file era, joined to its own board ---------------------------------------
  for (const era of ["1918", "1942", "1986"]) {
    const sites = matchSites(era);
    must(sites.length > 0, era + " has no board sites - the table cannot be joined");
    const match = openMatch(era, sites, { seed: 646 });
    const seats = eraSeats(era, sites);
    const [blueId, blueX, blueY, redId, redX, redY] = BASELINE[era];
    eq(era + " blue's seat is the table's own site",
      [Number(seats.blue.siteId), seats.blue.x, seats.blue.y], [blueId, blueX, blueY]);
    eq(era + " red's seat is the table's own site",
      [Number(seats.red.siteId), seats.red.x, seats.red.y], [redId, redX, redY]);
    eq(era + " match.capitals carries both seats",
      { blue: seatCell(match.capitals.blue), red: seatCell(match.capitals.red) },
      { blue: { x: blueX, y: blueY }, red: { x: redX, y: redY } });
    const blueSite = siteOf(sites, blueId);
    const redSite = siteOf(sites, redId);
    must(blueSite && blueSite.owner === "blue", era + " blue's table seat is not a blue site: " + JSON.stringify(blueSite));
    must(redSite && redSite.owner === "red", era + " red's table seat is not a red site: " + JSON.stringify(redSite));
    eq(era + " capitalSet membership did not move",
      (match.capitalSet.list || []).map((row) => Number(row.siteId)).sort((a, b) => a - b), CAPITAL_IDS[era]);
  }

  // A board with a site list that lacks the table's id is partial and is refused loudly - never a
  // silent London (the lowest owned row) and never a re-index. 14084 ruled (a): fixtures pass the
  // era's ids, so this fires only on a board genuinely missing its own seat.
  const thin = matchSites("1918").filter((site) => Number(site.id) !== 17);
  refuses("a partial board without Paris silently re-pointed the 1918 blue seat", () => eraSeats("1918", thin));

  // ---- (moves) every surface the 1918 blue seat change reaches -------------------------------
  const sites1918 = matchSites("1918");
  const match = openMatch("1918", sites1918, { seed: 646 });
  const paris = siteOf(sites1918, 17);
  const berlin = siteOf(sites1918, 11);
  must(paris && paris.name === "Paris", "the 1918 board has no Paris site");
  must(berlin && berlin.name === "Berlin", "the 1918 board has no Berlin site");
  match.clock = "running";

  // seat cell + label: the seat marker sits on Paris, and the label drawn at that cell is Paris.
  const view = forSeat(match, "blue");
  eq("the seat cell the page labels is Paris", seatCell(view.capitals.blue), { x: 150, y: 34 });
  const markers = capitalMarkers(null, { era: "1918", sites: view.sites, capitals: view.capitals }, "1918");
  const atSeat = markers.find((marker) => Number(marker.x) === 150 && Number(marker.y) === 34) || null;
  must(atSeat && atSeat.name === "Paris", "the capital label at the 1918 blue seat is not Paris: " + JSON.stringify(atSeat));

  // killer launch cell: blue's killer begins over its home seat, which is Paris now.
  const blueLaunch = killerLaunchCell(match, "blue");
  const redLaunch = killerLaunchCell(match, "red");
  eq("blue's killer launch cell is Paris 17",
    { siteId: blueLaunch && blueLaunch.siteId, name: blueLaunch && blueLaunch.name, x: blueLaunch && blueLaunch.x, y: blueLaunch && blueLaunch.y },
    { siteId: 17, name: "Paris", x: 150, y: 34 });
  eq("red's killer launch cell is Berlin 11",
    { siteId: redLaunch && redLaunch.siteId, name: redLaunch && redLaunch.name },
    { siteId: 11, name: "Berlin" });

  // capital alarm: a red piece two cells from Paris says "Paris" in blue's log. Placed on a bare
  // piece list so the measured opening army cannot trip the alarm first.
  const alarm = openMatch("1918", sites1918, { seed: 646 });
  alarm.clock = "running";
  alarm.pieces = [{
    id: "red:probe:1", side: "red", domain: "land", kind: "infantry",
    x: Number(paris.x) + 2, y: Number(paris.y), strength: 100, path: [],
  }];
  const tick = tickMatch(alarm);
  const threat = (tick.events || []).find((event) => event && event.type === "threat" && event.side === "blue") || null;
  must(threat, "1918 placed no blue threat event for a red piece two cells from Paris");
  eq("the 1918 blue alarm names the seat Paris", threat.name, "Paris");

  // PB-645 scorer: the 0x19 radius is the acting seat's home, and that home is now Paris. A hostile
  // 24 cells out is inside 25 and outside 20, so a NEGATIVE score is the home radius collecting it
  // and 0 is "no seat". PB-808: the magnitude is the shortlist weight ((radius - route) * value /
  // 100, 107e:1321-1338), which lands on its 1 floor at 24 cells; the arm grades collection.
  const probe = openMatch("1918", sites1918, { seed: 646 });
  probe.pieces = [{
    id: "red:probe:2", side: "red", domain: "land", kind: "infantry",
    x: Number(paris.x) + 24, y: Number(paris.y), strength: 100,
  }];
  {
    const home = siteThreat(probe, paris, "blue");
    must(Number(home) < 0,
      "blue's pass at its moved seat did not collect a hostile 24 cells out inside the 25-cell home "
        + "radius: scored " + home);
  }
  eq("red's pass at blue's moved seat takes no 25", siteThreat(probe, paris, "red"), 0);

  // ---- (rolled) 2023 and the concealed era never index the table ------------------------------
  eq("2023 keeps the archive pair", eraSeats("2023", matchSites("2023")), SEATS);
  eq("the concealed era keeps the archive pair", eraSeats("9999", []), SEATS);
  eq("a site-less fixture still gets the archive pair", eraSeats("1918"), SEATS);
}
