// PB-370: the Buy panel's two count columns are the manual's own words, and "Known" is a count of
// what the fog shows this seat - never of what the enemy actually holds.
//
// Manual p.28 (manual_pages.txt L850): "the numbers of each unit type which you possess
// (\"Count\"), and the number of enemy units that are visible (\"Known\") ... includes only those
// units currently visible to you." Tutorial L287: KNOWN = units you have seen on your opponent's
// side.
//
// What this pins, in order:
//   1. the panel's head cells read Unit / Count / Known / Cost, and the old words are gone;
//   2. the footnote says "Known counts only enemy units you can see now.";
//   3. per type, row.known == the per-type count of enemy pieces in the seat's FOGGED room view,
//      on a board where the fog genuinely hides some enemies (hidden > 0, or the arm is vacuous);
//   4. a Known taken from the TRUE enemy count differs on this board (so a mutant that drops the
//      fog filter has something to red on);
//   5. no seat payload carries a hidden enemy piece's id, and the only enemy piece records in the
//      payload are the visible ones;
//   6. the same holds for the other seat on the same board (the filter is the seat's, not blue's).
//
// Pure: a match built by openMatch with hand-placed pieces, viewed through view.forSeat - the same
// function the lobby sends - and fed to the page's own buyRows.

import { readFileSync } from "node:fs";
import { openMatch } from "../../server/match.mjs";
import { distance, forSeat } from "../../server/view.mjs";
import { shopFor } from "../../server/shop.mjs";
import { buyRows } from "../../public/dialogs.mjs";

export const name = "pb370_buy_known";

const SRC = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");

function unit(id, side, x, y, extra = {}) {
  return {
    id,
    side,
    domain: extra.domain || "land",
    kind: extra.kind || "infantry",
    x,
    y,
    path: [],
    pace: 1,
    facing: null,
    fighting: null,
    shots: 0,
  };
}

function walk(value, visit, path = "") {
  visit(value, path);
  if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, visit, path + "[" + i + "]"));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) walk(inner, visit, path + "." + key);
  }
}

// The room frame the lobby sends: the seat's own fogged view plus the era's shop and its orbit.
function seatRoom(view, era) {
  return {
    era,
    you: "blue",
    pieces: view.pieces,
    sites: view.sites,
    seat: view.seat,
    shop: shopFor(String(era)),
    satellites: Array.isArray(view.satellites) ? view.satellites : [],
  };
}

// The seat's own census of the enemy, per shop row, from the payload and nowhere else. A satellite
// row counts orbit (PB-240(b)); every other row counts pieces. This is the page's rule read back
// from the wire, which is what makes it an independent count of the same thing.
function visibleCensus(view, kind, domain) {
  if (domain === "sat") {
    return (Array.isArray(view.satellites) ? view.satellites : [])
      .filter((sat) => sat && sat.side === "red" && sat.kind === kind && sat.orbit !== false).length;
  }
  return (Array.isArray(view.pieces) ? view.pieces : [])
    .filter((piece) => piece && piece.side === "red" && piece.kind === kind).length;
}

function countByKind(pieces, side) {
  const out = {};
  for (const piece of pieces) {
    if (!piece || piece.side !== side) continue;
    out[piece.kind] = (out[piece.kind] || 0) + 1;
  }
  return out;
}

export async function run(ctx) {
  const { fail, config } = ctx;
  const radius = Number(config.sightCells);
  if (!Number.isInteger(radius) || radius <= 0) fail("pb370: config.sightCells is not a positive integer");

  // ---- 1/2. the words the panel prints ------------------------------------
  const head = 'head.append(cell("Unit"), cell("Count"), cell("Known"), cell("Cost"));';
  if (!SRC.includes(head)) fail("pb370: the buy panel head does not read Unit / Count / Known / Cost");
  if (SRC.includes('cell("Yours")')) fail("pb370: the buy panel still prints the old word \"Yours\"");
  if (SRC.includes('cell("Seen")')) fail("pb370: the buy panel still prints the old word \"Seen\"");
  const foot = "Known counts only enemy units you can see now.";
  if (!SRC.includes(foot)) fail("pb370: the buy panel footnote does not say: " + foot);
  if (SRC.includes("Seen counts only enemy units this seat can see")) {
    fail("pb370: the old footnote (\"Seen counts only ...\") is still in app.js");
  }

  // ---- 3/4. Known is the fogged census, per type --------------------------
  const match = openMatch("1986");
  match.round = 5;
  // 1986 opens in the cold war, and PB-245's peacetime rule hides every enemy piece whatever the
  // sight radius (manual p.31). This arm is about the sight fog inside a WAR, so the fixture ends
  // the peace; the peace path has its own arms (pb245*).
  match.peace = { ...(match.peace || {}), active: false };
  // Two blue pieces at the north-west corner, within sight of each other. Two red pieces inside
  // that sight, three red pieces far away where nothing blue can see them.
  match.pieces = [
    unit("blue:home", "blue", 10, 60),
    unit("blue:second", "blue", 140, 90),
    // PB-762: inside the blue infantry's own class radius (0, dist2 26), which is five cells and not
    // the retired 8-cell box.
    unit("red:nearInf", "red", 10 + 5, 60),
    unit("red:nearTank", "red", 10, 60 + 5, { kind: "tank" }),
    unit("red:farInf", "red", 120, 20),
    unit("red:farTank", "red", 121, 20, { kind: "tank" }),
    unit("red:farCruiser", "red", 122, 20, { kind: "cruiser", domain: "sea" }),
    unit("red:farCarrier", "red", 123, 20, { kind: "carrier", domain: "sea" }),
  ];

  // The pieces the fixture puts out of every blue piece's sight. The list is declared here, not
  // derived from the view: derived from the view, a payload that leaked the whole enemy roster would
  // report "nothing is hidden" and red as a broken fixture instead of as the leak it is.
  const HIDDEN = ["red:farInf", "red:farTank", "red:farCruiser", "red:farCarrier"];
  const blueOwn = match.pieces.filter((piece) => piece.side === "blue");
  for (const id of HIDDEN) {
    const piece = match.pieces.find((candidate) => candidate.id === id);
    if (!piece) fail("pb370: the fixture is missing the hidden piece " + id);
    const nearest = Math.min(...blueOwn.map((own) => distance(own, piece)));
    if (nearest <= radius) {
      fail("pb370: arm vacuous - " + id + " is " + nearest + " cells from a blue piece, inside the " +
        radius + "-cell sight, so this fixture hides nothing");
    }
  }

  const view = forSeat(match, "blue");
  const visibleIds = new Set(view.pieces.filter((piece) => piece.side === "red").map((piece) => piece.id));
  for (const id of HIDDEN) {
    if (visibleIds.has(id)) {
      fail("pb370: " + id + " is out of every blue piece's sight but the seat's payload carries it " +
        "- that is Known from the true enemy count");
    }
  }

  const room = seatRoom(view, "1986");
  const rows = buyRows(room);
  const knownInView = countByKind(view.pieces, "red");
  const trueCount = countByKind(match.pieces, "red");
  const rowsByKind = Object.fromEntries(rows.map((row) => [row.kind, row]));

  if (!rowsByKind.infantry || !rowsByKind.tank) fail("pb370: the 1986 shop lost its infantry or tank row");
  for (const row of rows) {
    const wanted = visibleCensus(view, row.kind, row.domain);
    if (row.known !== wanted) {
      fail("pb370: row " + row.kind + " says Known " + row.known + " but the seat's fogged payload holds " + wanted);
    }
  }

  // The discriminating half: the true census is bigger than the visible one for two kinds, so a
  // Known built from the true enemy count cannot pass the loop above.
  const differs = Object.keys(trueCount).filter((kind) => (trueCount[kind] || 0) !== (knownInView[kind] || 0));
  if (!differs.includes("tank")) {
    fail("pb370: arm vacuous - the true and visible tank counts are equal (" + (trueCount.tank || 0) +
      " vs " + (knownInView.tank || 0) + "), so an unfogged Known would pass");
  }
  if (rowsByKind.tank.known !== 1) fail("pb370: the tank row must read Known 1 (one visible), not " + rowsByKind.tank.known);
  if (rowsByKind.tank.own !== 0) fail("pb370: the tank row's Count must be 0 for this seat, not " + rowsByKind.tank.own);
  if (rowsByKind.infantry.known !== 1) fail("pb370: the infantry row must read Known 1, not " + rowsByKind.infantry.known);
  if (rowsByKind.cruiser.known !== 0) fail("pb370: the cruiser row must read Known 0, not " + rowsByKind.cruiser.known);
  if (rowsByKind.carrier.known !== 0) fail("pb370: the carrier row must read Known 0, not " + rowsByKind.carrier.known);

  // ---- 5. the payload carries no hidden enemy count and no hidden id ------
  const payload = JSON.stringify(view);
  for (const id of HIDDEN) {
    if (payload.includes(id)) fail("pb370: the seat payload carries the hidden enemy id " + id);
  }
  const enemyRecords = new Set();
  walk(view, (value, at) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    if (value.side !== "red" || value.id === undefined) return;
    if (/^(hidden|hiddenCount|enemyCount|foeCount|trueCount|realCount)$/.test(String(at.split(".").pop()))) {
      fail("pb370: the seat payload carries a " + at.split(".").pop() + " field at " + at);
    }
    enemyRecords.add(String(value.id));
  });
  // A satellite is the one enemy object the payload carries on purpose (view.mjs: both sides' orbit
  // rides every seat's frame, PB-224), so it is expected here and is not a hidden PIECE.
  const expected = [...new Set([...visibleIds, ...(view.satellites || [])
    .filter((sat) => sat && sat.side === "red")
    .map((sat) => String(sat.id))])].sort().join(",");
  const actual = [...enemyRecords].sort().join(",");
  if (actual !== expected) {
    fail("pb370: the seat payload's enemy piece records are [" + actual + "], the fogged view holds [" + expected + "]");
  }
  walk(view, (value, at) => {
    const key = String(at.split(".").pop() || "");
    if (/^(hidden|hiddenCount|enemyCount|foeCount|trueCount|realCount)$/.test(key)) {
      fail("pb370: the seat payload carries a " + key + " field at " + at);
    }
  });

  // ---- 6. the other seat sees its own fog, not this one's -----------------
  // Red stands beside blue:home, so it sees exactly one blue piece and not blue:second; the two
  // seats therefore read different Known columns off ONE board.
  const redView = forSeat(match, "red");
  const redRoom = { ...seatRoom(redView, "1986"), you: "red" };
  const redRows = Object.fromEntries(buyRows(redRoom).map((row) => [row.kind, row]));
  const blueSeenByRed = redView.pieces.filter((piece) => piece.side === "blue").map((piece) => piece.id).sort();
  if (blueSeenByRed.join(",") !== "blue:home") {
    fail("pb370: red must see exactly blue:home, got [" + blueSeenByRed.join(",") + "]");
  }
  if (redRows.infantry.known !== 1) fail("pb370: red's infantry Known must read 1 (blue:home), got " + redRows.infantry.known);
  if (redRows.tank.known !== 0) fail("pb370: red's tank Known must read 0, got " + redRows.tank.known);
  if (redRows.tank.own !== 2) fail("pb370: red must count its own tanks in Count, got " + redRows.tank.own);
  if (JSON.stringify(redView).includes("blue:second")) {
    fail("pb370: red's payload carries blue:second, which no red piece can see");
  }
}
