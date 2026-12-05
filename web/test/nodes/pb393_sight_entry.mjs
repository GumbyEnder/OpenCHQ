// PB-393 - a spotted crisis is one line per enemy PIECE per ENTRY into sight.
//
// The manual's crisis list (L350-354) raises this one "whenever … you spot an enemy" - an entry,
// not a step. PB-196 had already stopped the per-round heartbeat for a piece that held still, but
// its memory was keyed by CELL, so every cell an enemy walked onto inside sight raised a fresh
// "spotted" line: a live 1942 seat read 101 of them in 20 rounds, about one per moving enemy per
// round. This pin grades the payload producer (server/log.mjs) and the page's buffer
// (public/logview.mjs) together, because the second entry only reaches the player if the page keeps
// the row - the key is what it dedupes on.
//
// Arms:
//   1. held in sight, rounds 1-5            -> ONE line, at r1
//   2. leaves at r6, comes back at r8       -> TWO lines, the second at r8
//   2b. the page paints both of them        -> appendLog adds 2 rows
//   3. walking inside sight, 1 cell/round   -> NO new line (the PB-393 defect)
//   4. two pieces entering one cell         -> ONE line that says 2 (PB-123 / T-021 AC8)
//   5. a rebuilt round                      -> NO second line (PB-346)
//   6. the text                             -> no piece id, no coordinate
import { warMatch } from "../wartime.mjs";
import { logLines } from "../../server/log.mjs";
import { boardPayload } from "../../server/board.mjs";
import { sightCells } from "../../server/rules.mjs";
import { appendLog, emptyLog } from "../../public/logview.mjs";

export const name = "pb393-sight-entry";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const spotted = (lines) => (lines || []).filter((line) => line.tag === "spotted");
const keys = (lines) => JSON.stringify(spotted(lines).map((line) => line.key));
const brief = (lines) => JSON.stringify((lines || []).map((line) => ({ key: line.key, tag: line.tag, text: line.text, x: line.x, y: line.y })));

// A war-time 1986 match with exactly one enemy piece where the case puts it: every other enemy is
// parked out of the seat's sight, and one own city gives the line a place to name.
function stage(sites) {
  const match = warMatch("1986", sites);
  const scout = match.pieces.find((piece) => piece.side === "blue" && piece.domain === "land");
  must(scout, "no blue land piece to scout with");
  const red = match.pieces.find((piece) => piece.side === "red" && piece.domain === "land");
  must(red, "no red land piece to spot with");
  const far = (scout.y > 100 ? 10 : 190);
  for (const piece of match.pieces) {
    if (piece === scout || piece === red || piece.side === "blue") continue;
    piece.x = (scout.x + 160) % 320;
    piece.y = far;
  }
  match.sites = [{ id: "home", name: "Port Alpha", kind: "city", x: scout.x, y: scout.y, owner: "blue" }];
  const radius = Number(sightCells());
  must(radius > 0, "sightCells is not positive");
  return { match, scout, red, radius, near: (scout.x + 3) % 320 };
}

export async function run() {
  const sites = boardPayload().sites || [];

  // ---- 1 + 2: held, then lost, then back on the same cell ------------------------------------
  const c = stage(sites);
  c.red.x = c.near;
  c.red.y = c.scout.y;
  let total = 0;
  let first = null;
  for (let round = 1; round <= 5; round += 1) {
    const lines = spotted(logLines(c.match, "blue", [], round));
    total += lines.length;
    if (round === 1) first = lines[0];
  }
  must(total === 1, "an enemy held in sight for rounds 1-5 must raise ONE spotted line, not " + total + " (AC b)");
  must(first && first.round === 1, "the one line must be raised on r1: " + brief([first]));
  must(first.key === "sight:" + c.red.id + ":1",
    "the line's key must name the PIECE and the round it entered: " + String(first.key));
  must(!/sight:\-?\d+,/.test(String(first.key)), "the key must not be the old cell key: " + String(first.key));
  must(Number.isFinite(Number(first.x)) && Number.isFinite(Number(first.y)),
    "a spotted line is a crisis class and must carry its cell (PB-378): " + brief([first]));

  // Out of sight at r6 and r7: no line, and the memory forgets the piece.
  c.red.x = (c.scout.x + c.radius * 4) % 320;
  // PB-601: a sighting decays over 7 passes (the exe's 0xc46), so r6 is still on the map in a real
  // match. This pin measures the ENTRY line a RETURN raises, so the tail is dropped here; the tail
  // is pb601_sight_memory arm (b)'s subject.
  delete c.match.spot;
  for (const round of [6, 7]) {
    const gone = spotted(logLines(c.match, "blue", [], round));
    must(gone.length === 0, "an enemy out of sight must raise nothing at r" + round + ": " + brief(gone));
  }
  // Back on the SAME cell at r8: a second entry, so a second line.
  c.red.x = c.near;
  const back = spotted(logLines(c.match, "blue", [], 8));
  must(back.length === 1, "the enemy's return at r8 must raise exactly one line: " + brief(back));
  must(back[0].round === 8, "the second line must be stamped r8: " + brief(back));
  must(back[0].key !== first.key,
    "the second entry must not reuse the first entry's key, or the page drops it: " + String(back[0].key) + " vs " + String(first.key));

  // ---- 2b: the page paints both entries ------------------------------------------------------
  const log = emptyLog();
  const added = appendLog(log, [first, back[0]]);
  must(added === 2, "the page must keep both entries (" + added + " of 2 painted) - a shared key would swallow the second");
  const paintedSpotted = log.lines.filter((line) => line.tag === "spotted");
  must(paintedSpotted.length === 2, "the buffer must hold two spotted rows: " + JSON.stringify(paintedSpotted));
  must(paintedSpotted[1].round === 8, "the painted second row must still be the r8 entry: " + JSON.stringify(paintedSpotted[1]));

  // ---- 3: walking inside sight is not a new sighting -----------------------------------------
  const w = stage(sites);
  let walked = 0;
  for (let step = 0; step < 5; step += 1) {
    w.red.x = (w.near + step) % 320;
    w.red.y = w.scout.y;
    walked += spotted(logLines(w.match, "blue", [], 20 + step)).length;
  }
  must(walked === 1,
    "five rounds of walking inside sight must be ONE sighting (the entry), not " + walked + " - this is the PB-393 defect");

  // ---- 4: two pieces entering one cell are one line that says how many ------------------------
  const p = stage(sites);
  const twin = { id: "red:twin", side: "red", domain: "land", kind: "infantry", x: p.near, y: p.scout.y,
    path: [], pace: 1, facing: null, fighting: null, strength: 100, maxStrength: 100 };
  p.match.pieces.push(twin);
  p.red.x = p.near;
  p.red.y = p.scout.y;
  const pair = spotted(logLines(p.match, "blue", [], 30));
  must(pair.length === 1, "two enemies entering one cell must be ONE spotted line: " + brief(pair));
  must(/\b2 enemy units\b/.test(pair[0].text), "the line must say how many entered: " + pair[0].text);
  must(String(pair[0].key).includes(String(p.red.id)) && String(pair[0].key).includes(String(twin.id)),
    "the key must name both pieces whose entry it reports: " + String(pair[0].key));
  const pairHeld = spotted(logLines(p.match, "blue", [], 31));
  must(pairHeld.length === 0, "the pair must not re-report while both stay put: " + brief(pairHeld));

  // ---- 5: a rebuilt round says nothing twice -------------------------------------------------
  const r = stage(sites);
  r.red.x = r.near;
  r.red.y = r.scout.y;
  const built = spotted(logLines(r.match, "blue", [], 40));
  must(built.length === 1, "the entry must be reported once on the first build of r40: " + brief(built));
  const rebuilt = spotted(logLines(r.match, "blue", [], 40));
  must(rebuilt.length === 0, "rebuilding r40 must not print the sighting again: " + brief(rebuilt));

  // ---- 6: the text never carries the identity the key does -----------------------------------
  const t = stage(sites);
  t.red.x = t.near;
  t.red.y = t.scout.y;
  const line = spotted(logLines(t.match, "blue", [], 50))[0];
  must(line, "the entry must produce a line");
  must(!String(line.text).includes(String(t.red.id)), "a piece id is a wire key and must not reach player text: " + line.text);
  must(!/\d+\s*,\s*\d+/.test(line.text), "player text must name a place, never a coordinate (PB-121): " + line.text);
  must(/in sight/.test(line.text), "the line must still say it is a sighting: " + line.text);

  // ---- 7: a re-entry on a DIFFERENT cell is still one line ------------------------------------
  const d = stage(sites);
  d.red.x = d.near;
  d.red.y = d.scout.y;
  must(spotted(logLines(d.match, "blue", [], 60)).length === 1, "the first entry must read at r60");
  d.red.x = (d.scout.x + d.radius * 4) % 320;
  // PB-601: the 7-pass tail is dropped so "leaving sight" is a real loss here; this arm measures the
  // ENTRY line a return raises, not the tail (pb601_sight_memory arm (b)).
  delete d.match.spot;
  must(spotted(logLines(d.match, "blue", [], 61)).length === 0, "leaving sight must be silent");
  d.red.x = (d.near + 2) % 320;
  d.red.y = d.scout.y;
  const elsewhere = spotted(logLines(d.match, "blue", [], 62));
  must(elsewhere.length === 1, "a return onto a different cell is still one entry: " + brief(elsewhere));
  must(elsewhere[0].key === "sight:" + d.red.id + ":62", "the returning line's key must name the piece and r62: " + keys(elsewhere));
}
