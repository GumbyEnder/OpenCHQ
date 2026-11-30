// PB-404: why an enemy piece is on the wire, not only that it is.
//
// Before this card the seat payload said a piece was visible and nothing about how it got there, so
// a unit an intel pass had just revealed was indistinguishable from one standing inside a tank's
// sight radius - and the hover line said the same thing for both. The card's subject is the
// ATTRIBUTION: `source: "sight" | "intel" | "satellite"` on the enemy pieces `forSeat` sends, the
// producer stamp (`revealedBy`) that lets the view tell the two reveal doors apart, and the hover
// word the page prints from it.
//
// The arms are the two paths the card names, plus the satellite door and the own-piece control:
//
//   (a) SIGHT      a red piece inside a blue piece's sight, no tool bought       -> source "sight",
//                  and the hover line carries NO reveal word (the control that keeps the word from
//                  being decoration on every enemy piece)
//   (b) INTEL      era 9999, red capital unseen, red piece far outside sight, an intel pass bought:
//                  the piece is ABSENT at the bar's start, PRESENT with source "intel" while the bar's
//                  column covers it, and ABSENT again once the pass is done (no lingering, Q51)
//   (c) SATELLITE  era 1986, a recon satellite bought over a red piece that no blue piece can see:
//                  absent before the tick, present with source "satellite" after it - so the stamp the
//                  producer writes is what the view attributes, not the intel default
//   (d) CONTROL    a seat's own pieces carry no `source` key; a spectator gets no attribution
//                  either
//   (e) VOCAB      the sight pin's four forbidden visibility keys stay absent; `source` is present
//
// Every reading is taken through `forSeat`, the door the wire actually uses, and the hover string is
// read from `badgeHoverText` with the shipped piece object - not a hand-built stand-in.

import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";
import { useTool } from "../../server/late.mjs";
import { scanSpec } from "../../public/scan.mjs";
import { buySatellite, tickSatellites } from "../../server/satellite.mjs";
import { badgeHoverText } from "../../public/badges.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb404_reveal_attribution";

function fail(message) {
  throw new Error("node test pb404_reveal_attribution: " + message);
}

function piece(id, side, kind, x, y, extra = {}) {
  return {
    id, side, domain: "land", kind, x, y,
    path: [], pace: 1, facing: null, fighting: null, shots: 0, movedRound: -1,
    strength: 100, maxStrength: 100,
    ...extra,
  };
}

function board(era, round = 4) {
  const match = openMatch(era, []);
  match.clock = "running";
  match.round = round;
  match.sides.blue.cash = 50000;
  match.sides.red.cash = 50000;
  match.seen = {};
  return match;
}

// The concealed board: blue at 79,44 cannot see red's capital at 260,90, so `capitalVisible` is
// false and ordinary sight is withheld. The red piece sits far from every blue piece, which is what
// makes its absence at the bar's start a reading rather than an accident of the fixture.
function concealedBoard() {
  const match = board("9999");
  match.capitals = { blue: { x: 79, y: 44 }, red: { x: 260, y: 90 } };
  match.sites = [{ id: 10, name: "Home", kind: "city", owner: "blue", x: 79, y: 44 }];
  match.pieces = [
    piece("blue:home", "blue", "tank", 79, 44),
    piece("red:far", "red", "tank", 255, 44),
  ];
  return match;
}

function atLead(match, lead) {
  const spec = scanSpec(320);
  return Number(match.scan.startedAt) + Math.round((lead / spec.cellsPerSecond) * 1000);
}

function findRef(view, id) {
  return view.pieces.find((entry) => entry.id === id) || null;
}

function hoverFor(shipped) {
  return badgeHoverText({ top: shipped, count: 1, pieces: [shipped] });
}

export async function run(ctx = {}) {
  const failHard = typeof ctx.fail === "function" ? ctx.fail : fail;

  // (a) SIGHT — the plain door, and the hover control that stops "seen by ..." from being printed
  // on every enemy piece the seat can see.
  {
    const match = board("1986");
    match.peace = null; // the fixture leaves the cold war, as a seat does with War > Begin Hostilities
    match.pieces = [
      piece("blue:near", "blue", "tank", 155, 32),
      piece("red:seen", "red", "tank", 158, 33),
    ];
    const view = forSeat(match, "blue", Date.now());
    const enemy = findRef(view, "red:seen");
    if (!enemy) failHard("(a) a red piece inside a blue tank's sight was absent from the seat payload");
    if (enemy.source !== "sight") failHard("(a) a sighted red piece read source=" + JSON.stringify(enemy.source) + ", not \"sight\"");
    const hover = hoverFor(enemy);
    if (/seen by (intel scan|satellite)/.test(hover)) failHard("(a) the hover line on a SIGHTED piece claims a paid reveal: " + hover);
    const own = findRef(view, "blue:near");
    if (!own) failHard("(a) the seat lost its own piece from the payload");
    if (own.source !== undefined) failHard("(a) an own piece shipped source=" + JSON.stringify(own.source) + ", wanted no key at all");
  }

  // (b) INTEL — concealed board, capital unseen, piece far outside sight. The bar's own clock
  // decides present/absent; only the covered instant may send the piece.
  {
    const match = concealedBoard();
    const bought = useTool(match, "blue", "intel");
    if (!bought || bought.ok !== true) failHard("(b) the intel purchase was refused: " + JSON.stringify(bought));
    if (!match.scan) failHard("(b) the intel pass armed no scan, so there is no bar to attribute");
    const before = findRef(forSeat(match, "blue", Number(match.scan.startedAt)), "red:far");
    if (before) failHard("(b) the red piece was on the wire before the bar reached its column");
    const covered = findRef(forSeat(match, "blue", atLead(match, 260)), "red:far");
    if (!covered) failHard("(b) the bar's column covered the red piece and the seat payload still withheld it");
    if (covered.source !== "intel") failHard("(b) an intel-revealed piece read source=" + JSON.stringify(covered.source) + ", not \"intel\"");
    const hover = hoverFor(covered);
    if (!hover.includes("seen by intel scan")) failHard("(b) the hover line does not name the intel reveal: " + hover);
    const after = findRef(forSeat(match, "blue", atLead(match, 340)), "red:far");
    if (after) failHard("(b) the red piece lingered after the pass was done (Q51: no lingering)");
  }

  // (c) SATELLITE — a pass over a piece no blue unit can see. The view attributes the PRODUCER's
  // stamp: without `revealedBy` the view would read this stamp as intel.
  {
    const match = board("1986");
    match.peace = null; // war: the piece's only reason to be on the wire is the pass
    match.pieces = [
      piece("blue:home", "blue", "tank", 40, 44),
      piece("red:orbit", "red", "tank", 200, 100),
    ];
    const before = findRef(forSeat(match, "blue", Date.now()), "red:orbit");
    if (before) failHard("(c) the red piece was on the wire before any pass flew over it");
    const bought = buySatellite(match, "blue", 200, 100);
    if (!bought || bought.ok !== true) failHard("(c) the satellite purchase was refused: " + JSON.stringify(bought));
    tickSatellites(match);
    const view = forSeat(match, "blue", Date.now());
    const satellite = findRef(view, "red:orbit");
    if (!satellite) failHard("(c) the pass flew over the red piece and the seat payload still withheld it");
    if (satellite.source !== "satellite") failHard("(c) a satellite-revealed piece read source=" + JSON.stringify(satellite.source) + ", not \"satellite\"");
    const hover = hoverFor(satellite);
    if (!hover.includes("seen by satellite")) failHard("(c) the hover line does not name the satellite reveal: " + hover);
  }

  // (f) INTEL-ONLY CRISIS LINE — PB-404b: the sighting line (and the crisis strip built from it)
  // must name the door. Live 1986 r30 raised "an enemy is in sight 10 cells east of Reykjavik" for
  // a piece 66 cells from any blue unit, because the producer ignored the reason the wire carried.
  {
    const match = concealedBoard();
    const bought = useTool(match, "blue", "intel");
    if (!bought || bought.ok !== true) failHard("(f) the intel purchase was refused: " + JSON.stringify(bought));
    // logLines asks forSeat with Date.now(); put the bar's column over x=260 now instead of
    // sleeping five seconds inside a pin.
    const spec = scanSpec(320);
    match.scan.startedAt = Date.now() - Math.round((260 / spec.cellsPerSecond) * 1000);
    const spotted = logLines(match, "blue", [], match.round).filter((line) => line.tag === "spotted");
    const line = spotted.find((entry) => /revealed by Intel/.test(entry.text)) || spotted[0] || null;
    if (!line) failHard("(f) no spotted line was raised for the intel-only piece");
    if (!/revealed by Intel/.test(line.text)) {
      failHard("(f) the crisis line for an intel-only reveal said " + JSON.stringify(line.text) + ", not \"revealed by Intel\"");
    }
    if (/\bin sight\b/.test(line.text)) {
      failHard("(f) the crisis line still says \"in sight\" for an intel-only reveal: " + line.text);
    }
  }

  // (g) SATELLITE-ONLY CRISIS LINE — the other paid door says "satellite", not Intel and not sight.
  {
    const match = board("1986");
    match.peace = null;
    match.pieces = [
      piece("blue:home", "blue", "tank", 40, 44),
      piece("red:orbit", "red", "tank", 200, 100),
    ];
    const bought = buySatellite(match, "blue", 200, 100);
    if (!bought || bought.ok !== true) failHard("(g) the satellite purchase was refused: " + JSON.stringify(bought));
    tickSatellites(match);
    const spotted = logLines(match, "blue", [], match.round).filter((line) => line.tag === "spotted");
    const line = spotted.find((entry) => /revealed by satellite/.test(entry.text)) || spotted[0] || null;
    if (!line) failHard("(g) no spotted line was raised for the satellite-only piece");
    if (!/revealed by satellite/.test(line.text)) {
      failHard("(g) the crisis line for a satellite reveal said " + JSON.stringify(line.text) + ", not \"revealed by satellite\"");
    }
    if (/\bin sight\b/.test(line.text)) {
      failHard("(g) the crisis line still says \"in sight\" for a satellite reveal: " + line.text);
    }
  }

  // (h) PRECEDENCE — sight > intel > satellite. A red piece one cell from a blue unit, with the
  // intel bar's column crossing it, is a PLAIN SIGHTING; a paid reveal may add a piece to the wire
  // but may never relabel one the seat can already see (live 1986 r24 read source=intel).
  {
    const match = board("1986");
    match.peace = null;
    match.pieces = [
      piece("blue:near", "blue", "tank", 155, 32),
      piece("red:seen", "red", "tank", 158, 33),
    ];
    const bought = useTool(match, "blue", "intel");
    if (!bought || bought.ok !== true) failHard("(h) the intel purchase was refused: " + JSON.stringify(bought));
    const spec = scanSpec(320);
    match.scan.startedAt = Date.now() - Math.round((158 / spec.cellsPerSecond) * 1000);
    const view = forSeat(match, "blue", Date.now());
    const enemy = findRef(view, "red:seen");
    if (!enemy) failHard("(h) the sighted-and-covered red piece was absent from the seat payload");
    if (enemy.source !== "sight") {
      failHard("(h) a red piece one cell from a blue unit read source=" + JSON.stringify(enemy.source) + " under the bar, not \"sight\"");
    }
    const spotted = logLines(match, "blue", [], match.round).filter((line) => line.tag === "spotted");
    const line = spotted.find((entry) => /\bin sight\b/.test(entry.text)) || null;
    if (!line) failHard("(h) the crisis line for a sighted-and-covered piece did not say \"in sight\": " + JSON.stringify(spotted.map((entry) => entry.text)));
  }

  // (d) SPECTATOR — no seat, so no attribution to make.
  {
    const match = board("1986");
    match.pieces = [piece("blue:near", "blue", "tank", 155, 32), piece("red:seen", "red", "tank", 158, 33)];
    const view = forSeat(match, null, Date.now());
    for (const entry of view.pieces) {
      if ("source" in entry) failHard("(d) a spectator payload attributed " + entry.id + " as " + JSON.stringify(entry.source));
    }
  }

  // (e) VOCABULARY — the sight pin forbids the words `hidden`/`visible`/`concealed`/`seen` on a
  // piece, because a piece is present or absent and a visibility flag is how a hidden one starts
  // riding along. This card's attribution must not reintroduce that shape under a new name, so the
  // arm reads the same four keys on every piece this payload ships.
  {
    const match = concealedBoard();
    useTool(match, "blue", "intel");
    const view = forSeat(match, "blue", atLead(match, 260));
    for (const entry of view.pieces) {
      for (const key of ["hidden", "visible", "concealed", "seen"]) {
        if (key in entry) failHard("(e) a piece carries a '" + key + "' flag: " + JSON.stringify(entry));
      }
    }
    const revealed = findRef(view, "red:far");
    if (!revealed) failHard("(e) the fixture stopped producing a reveal, so the vocabulary arm measured nothing");
    if (!("source" in revealed)) failHard("(e) the revealed piece carries no source, so the vocabulary arm is not reading the new key");
  }

  if (typeof ctx.mark === "function") ctx.mark("pb404_reveal_attribution");
  return "ok";
}
