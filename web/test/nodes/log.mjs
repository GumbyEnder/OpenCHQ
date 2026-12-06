// The round log: what a seat is told each round, and what it must never be told.
// Owner: feedback node.

import { warMatch } from "../wartime.mjs";
import { logLines } from "../../server/log.mjs";
import { boardPayload } from "../../server/board.mjs";
import { sightCells } from "../../server/rules.mjs";

export const name = "log";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

// PB-633: 1986 opens on the original's 66-piece army, so every frame carries the "enemy in sight"
// lines that the two-piece opening never produced. A leg that grades one line reads it out of the
// frame by its own content instead of assuming the frame holds nothing else.
function only(lines, re) {
  return lines.filter((line) => re.test(String(line && line.text)));
}

export async function run() {
  const sites = boardPayload().sites || [];
  const match = warMatch("1986", sites);
  const radius = sightCells();

  // Give blue a scout so there is a lit part of the map, and put a red city far from it.
  const blue = match.pieces.find((piece) => piece.side === "blue" && piece.domain === "land");
  must(blue, "no blue land piece to scout with");
  // PB-633: keep only the scout. The measured 1986 opening puts 65 more pieces on the board, and
  // their contact lines would fill every frame this node reads for one line.
  match.pieces = [blue];
  const citySite = sites.find((site) => site.kind === "city");
  must(citySite, "the board has no city");

  // ---- your own payday is yours to read, the enemy's is not -------------------------------
  const mine = logLines(match, "blue", [{ type: "income", side: "blue", amount: 4, cities: 6 }], 25);
  must(only(mine, /paid 0\.004b/).length === 1 && only(mine, /paid 0\.004b/)[0].round === 25,
    "an income event must produce one line at its round");
  must(/paid 0\.004b/.test(mine[0].text), "the amount must be the one the economy paid, in billions: " + mine[0].text);
  // The pool's own display is billions (Manual p.27), so the log's money is billions too: 650
  // million millions read as 0.65b, not as a bare 650 (T-007 AC8).
  const payday = logLines(match, "blue", [{ type: "income", side: "blue", amount: 650, cities: 13 }], 26);
  must(/paid 0\.65b from 13 cities/.test(payday[0].text), "a payday must read in billions with its unit: " + payday[0].text);
  must(/6 cities/.test(only(mine, /paid 0\.004b/)[0].text), "the city count must be the one the economy counted: " + only(mine, /paid 0\.004b/)[0].text);

  const theirs = logLines(match, "blue", [{ type: "income", side: "red", amount: 9, cities: 9 }], 25);
  must(only(theirs, /paid /).length === 0, "the enemy's payday must not reach this seat: " + JSON.stringify(theirs));

  // ---- a capture at a lit cell is legible; one in the dark is not --------------------------
  const nearSite = { id: "near", name: "Nearville", kind: "city", x: blue.x, y: blue.y };
  match.sites.push(nearSite);
  const lit = logLines(match, "blue", [{ type: "capture", site: "near", name: "Nearville", side: "red", from: "blue" }], 30);
  must(only(lit, /lost/).length === 1, "a city lost inside sight must be reported: " + JSON.stringify(lit.map((l) => l.text)));
  must(/lost/.test(only(lit, /lost/)[0].text), "a lost city must say so: " + only(lit, /lost/)[0].text);

  const darkSite = { id: "dark", name: "Darkhollow", kind: "city", x: (blue.x + radius * 4) % 320, y: blue.y };
  match.sites.push(darkSite);
  const dark = logLines(match, "blue", [{ type: "capture", site: "dark", name: "Darkhollow", side: "red", from: null }], 31);
  must(only(dark, /lost/).length === 0, "a city changing hands out of sight must stay unknown: " + JSON.stringify(dark));

  // ---- a killed enemy unit is reported only where it can be seen ---------------------------
  const seenKill = logLines(match, "blue", [{ type: "destroyed", side: "red", x: blue.x + 1, y: blue.y }], 32);
  must(only(seenKill, /enemy/).length === 1, "an enemy loss inside sight must be reported: " + JSON.stringify(seenKill.map((l) => l.text)));
  const unseenKill = logLines(match, "blue", [{ type: "destroyed", side: "red", x: (blue.x + radius * 5) % 320, y: blue.y }], 32);
  must(unseenKill.length === 0, "an enemy loss out of sight must stay unknown");

  // ---- your own loss is always yours, wherever it happened ---------------------------------
  const ownLoss = logLines(match, "blue", [{ type: "destroyed", side: "blue", x: 200, y: 120 }], 33);
  must(only(ownLoss, /^lost /).length === 1, "your own loss must always be reported: " + JSON.stringify(ownLoss.map((l) => l.text)));

  // ---- a fight line names both sides; one pair is one line ---------------------------------
  // PB-202 AC3: a shot used to be dropped entirely, so a fight read as silence. The line names
  // both sides, and a round's exchange between the same pair is one line, not one per shot.
  const pairShot = (x, y) => ({ type: "shot", side: "red", pieceId: "red:1", target: "blue:1", attackerKind: "submarine", targetKind: "cruiser", amount: 25, strength: 75, round: 34, at: { x, y } });
  const shots = logLines(match, "blue", [pairShot(blue.x, blue.y), pairShot(blue.x, blue.y)], 34);
  must(only(shots, /submarine/).length === 1, "two shots from one pair in one round must be one line: " + JSON.stringify(shots.map((l) => l.text)));
  const shotLine = only(shots, /submarine/)[0];
  must(/submarine/.test(shotLine.text) && /cruiser/.test(shotLine.text),
    "the fight line must name both sides: " + shotLine.text);
  const unseenFight = logLines(match, "blue", [pairShot((blue.x + radius * 5) % 320, blue.y)], 35);
  must(unseenFight.length === 0, "a fight out of sight must stay unknown");

  // The win line reports the era's whole set, not two seats: 1986 has four capitals and 1918 has
  // three, so a fixed "both capitals" would be false for every era this port plays.
  // T-013b: an era that opens with the original's army also opens with enemies inside sight, so
  // the frame carries contact lines beside the win line. The win line is the one that mentions
  // capitals; count that, not the whole frame.
  const capitalLines = (lines) => lines.filter((line) => /capital/.test(line.text));
  const win = capitalLines(logLines(match, "blue", [{ type: "win", side: "blue" }], 400));
  must(win.length === 1 && /you hold every capital \(4 of 4\)/.test(win[0].text),
    "a win must be reported in words, with the size of the set that decided it: " + JSON.stringify(win.map((line) => line.text)));
  must(!/both capitals/.test(win[0].text), "the win line must not say two seats: " + win[0].text);
  const loss = capitalLines(logLines(match, "blue", [{ type: "win", side: "red" }], 401));
  must(loss.length === 1 && /the enemy holds every capital \(4 of 4\)/.test(loss[0].text),
    "a loss must report the same set size: " + JSON.stringify(loss.map((line) => line.text)));

  const early = warMatch("1918", sites);
  const earlyWin = capitalLines(logLines(early, "blue", [{ type: "win", side: "blue" }], 402));
  must(earlyWin.length === 1 && /every capital \(3 of 3\)/.test(earlyWin[0].text),
    "the win line must read 1918's three capitals, not a fixed pair: " + JSON.stringify(earlyWin.map((line) => line.text)));

  // The size is read off the set, so it must move with the era: 1942 carries six and a rolled
  // era carries the two seats. Pin both, or a hard-coded "every capital (4 of 4)" passes here.
  const six = warMatch("1942", sites);
  const sixWin = capitalLines(logLines(six, "blue", [{ type: "win", side: "blue" }], 403));
  must(sixWin.length === 1 && /every capital \(6 of 6\)/.test(sixWin[0].text),
    "the win line must read 1942's six capitals: " + JSON.stringify(sixWin.map((line) => line.text)));
  const rolled = warMatch("2023", sites);
  const rolledLoss = capitalLines(logLines(rolled, "blue", [{ type: "win", side: "red" }], 404));
  must(rolledLoss.length === 1 && /the enemy holds every capital \(2 of 2\)/.test(rolledLoss[0].text),
    "a rolled era's win line must read its two seats: " + JSON.stringify(rolledLoss.map((line) => line.text)));

  // ---- the seam: sight wraps in X, so a fight across the wrap is visible -------------------
  const edge = match.pieces.find((piece) => piece.side === "blue" && piece.domain === "land");
  edge.x = 1;
  edge.y = 60;
  const wrapped = logLines(match, "blue", [{ type: "destroyed", side: "red", x: 319, y: 60 }], 35);
  must(wrapped.length === 1, "sight must wrap across the seam in the log too");

  // ---- contact: the sight rule made legible, and never a leak -------------------------------
  // The opening armies are on opposite sides of the map, so put a red piece next to blue's
  // scout before asking whether contact is reported.
  const blueScout = match.pieces.find((piece) => piece.side === "blue" && piece.domain === "land");
  must(blueScout, "the fixture must have a blue land piece to scout with");
  // The enemy is planted for this arm: the roster is reduced to the scout above.
  const redPiece = { id: "red:scout", side: "red", domain: "land", kind: "infantry",
    x: (blueScout.x + 1) % 320, y: blueScout.y, path: [], pace: 1,
    facing: null, fighting: null, strength: 100, maxStrength: 100 };
  match.pieces.push(redPiece);
  const contact = logLines(match, "blue", [], 36).filter((line) => /in sight/.test(line.text));
  must(contact.length >= 1, "an enemy inside sight must be reported as contact");
  must(contact.every((line) => line.key), "a contact line must carry a key so the page says it once");

  // PB-121: the contact line names the place. A map coordinate is not player text (PB-044 /
  // T-021 AC8), and two enemies on one cell are ONE sighting, not two identical lines.
  const homeCity = { id: "home", name: "Port Alpha", kind: "city", x: blueScout.x, y: blueScout.y, owner: "blue" };
  // One controlled landmark, so the assertion names the rule and not the board's site table.
  match.sites = [homeCity];
  redPiece.x = (blueScout.x + 3) % 320;
  redPiece.y = blueScout.y;
  const pair = { id: "red:pair", side: "red", domain: "land", kind: "infantry", x: redPiece.x, y: redPiece.y,
    path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100 };
  match.pieces.push(pair);
  // A dock's baked name is its own cell ("Dock 172,53"): a landmark must never be that, or the
  // "no coordinates" rule leaks back in through a place name (PB-121).
  match.sites.push({ id: "dock", name: "Dock " + redPiece.x + "," + redPiece.y, kind: "dock",
    x: redPiece.x, y: redPiece.y, owner: "red" });
  const sighted = logLines(match, "blue", [], 37).filter((line) => /in sight/.test(line.text));
  const onPair = sighted.filter((line) => String(line.key || "").includes(String(pair.id)));
  must(onPair.length === 1, "two enemies on one cell must be one sighting line: " + JSON.stringify(sighted.map((line) => line.text)));
  must(/\b2 enemy units\b/.test(onPair[0].text), "the sighting on a shared cell must say how many stand there: " + onPair[0].text);
  // PB-393: the key names the PIECES whose entry raised the line and the round it was raised in,
  // never the cell it happened on - a cell key is swallowed by the page's key dedupe on the next
  // entry onto that cell.
  must(String(onPair[0].key).startsWith("sight:red:pair") && String(onPair[0].key).endsWith(":37"),
    "a sighting's key must name the piece and its round: " + String(onPair[0].key));
  must(!/^sight:-?\d+,/.test(String(onPair[0].key)), "a sighting's key must not be a cell: " + String(onPair[0].key));
  must(onPair[0].text.includes("Port Alpha"), "a sighting must name the nearest own city: " + onPair[0].text);
  must(/\beast\b/.test(onPair[0].text), "a sighting east of the city must say east: " + onPair[0].text);
  must(!/\d+\s*,\s*\d+/.test(onPair[0].text), "a sighting line must carry no map coordinates: " + onPair[0].text);
  // PB-196: a sighting is NEWS, not a heartbeat. The same two units on the same cell, next round,
  // must be silent - that repeat is what buried every other line.
  const again = logLines(match, "blue", [], 38).filter((line) => /in sight/.test(line.text));
  must(again.length === 0,
    "a stationary enemy must not re-report the same sighting every round: " + JSON.stringify(again.map((line) => line.text)));
  // PB-393 (supersedes PB-196's move arm): it MOVES one cell inside sight. An enemy the seat can
  // still see has not been spotted again, so a step is silent - the cell keyed memory re-reported
  // it every round, which is the 101-lines-in-20-rounds defect.
  const movedTo = (Number(redPiece.x) + 1) % 320;
  redPiece.x = movedTo;
  pair.x = movedTo;
  const moved = logLines(match, "blue", [], 39).filter((line) => /in sight/.test(line.text));
  must(moved.length === 0,
    "a move inside sight must not re-report the sighting: " + JSON.stringify(moved.map((line) => line.text)));
  // Held again: silent again.
  const held = logLines(match, "blue", [], 40).filter((line) => /in sight/.test(line.text));
  must(held.length === 0, "a held cell stays quiet after the move line: " + JSON.stringify(held.map((line) => line.text)));
  // LOST from sight: no line, and the memory is cleared.
  const hidAt = (blueScout.x + radius * 5) % 320;
  redPiece.x = hidAt;
  pair.x = hidAt;
  const lost = logLines(match, "blue", [], 41).filter((line) => /in sight/.test(line.text));
  must(lost.length === 0, "an enemy out of sight must not be reported: " + JSON.stringify(lost.map((line) => line.text)));
  // Seen again on the cell it was lost on: reported again - "lost from sight" is a new sighting.
  redPiece.x = movedTo;
  pair.x = movedTo;
  const redetected = logLines(match, "blue", [], 42).filter((line) => /in sight/.test(line.text));
  must(redetected.length === 1 && String(redetected[0].key).endsWith(":42") && String(redetected[0].key).includes(String(redPiece.id)),
    "a sighting that was lost must be reported again when it returns: " + JSON.stringify(redetected.map((line) => line.text)));

  // The concealed era withholds the enemy until its capital is seen: contact must not leak it.
  const concealed = warMatch("9999", boardPayload().sites || []);
  const leaked = logLines(concealed, "blue", [], 1).filter((line) => /in sight/.test(line.text));
  must(leaked.length === 0, "the concealed era must not name an enemy the seat cannot see");
}
