// PB-464: the aid step that turns a nation ALLIED reads the ORIGINAL's own sentence.
//
// Manual p.25-31 put foreign aid on the player's side of the table; the unpacked exe's string table
// carries the sentence the player reads when the step lands:
//   data/exe_strings.txt:628  "We gained an ally"   (no trailing space - the exe composes no place,
//                                                    so the line takes no argument), sitting between
//   :627 "We discovered " and :629 "We liberated ".
// The port had its own parenthetical tail on "aid reached" for that step; it is replaced here. Nothing else about aid moves: a gift that only banks a step, and the hostile ->
// neutral step, keep "aid reached <city>", because no recovered string exists for either.
//
// Arms, all through the production door (`late.useTool` -> `log.logLines`) except where labelled:
//   (a) an aid step that turns a nation allied prints exactly ONE line, literally "We gained an ally",
//       on that city's cell, carrying the Message Bar marker (PB-458's `bar`), and NOT "aid reached";
//   (b) a gift that flips nothing, and the hostile -> neutral step, print no ally line at all and keep
//       today's "aid reached <city>"/"(its nation went neutral)" wording;
//   (c) the old parenthetical tail this build invented is gone from every file under web/;
//   (d) only the receiving seat sees the ally line; the other seat reads ITS OWN sentence instead -
//       "The enemy got a crony" (PB-473, which amends the silence this arm first carried);
//   (e) the log is re-buildable: two renders of the same event batch are identical (no state written);
//   (f) the string table itself, when OPENCHQ_DATA is mounted: entry 628 is "We gained an ally" with no
//       trailing space.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb464_ally_line";

const ALLY = "We gained an ally";
// Assembled from parts so this pin does not trip its own arm-(c) scan.
const OLD = "(" + "its nation came over" + ")";

function fail(message) {
  throw new Error("pb464: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function must(ok, message) {
  if (!ok) fail(message);
}

function fixture(payload) {
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 900000 }, red: { cash: 900000 } };
  match.pieces = [];
  match.satellites = [];
  return match;
}

function texts(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => String(line && line.text ? line.text : ""));
}

// Walk the board and return the first gift whose REAL event lands on the requested step. The engine
// owns which cities are aidable (home country, force-held, ownership), so the arm asks it instead of
// hard-coding a cell that could drift with the board.
function probe(payload, want) {
  for (const site of (payload.sites || []).filter((s) => s && s.kind === "city")) {
    const match = fixture(payload);
    const gift = useTool(match, "blue", "aid", { x: site.x, y: site.y });
    if (!gift || !gift.ok) continue;
    const event = (gift.events || []).find((e) => e && e.type === "aid");
    if (!event) continue;
    const turned = event.turned === undefined ? null : event.turned;
    if (turned === want) return { site, match, event, events: gift.events };
  }
  return null;
}

// The 1986 board this tree ships opens with every city unowned, so the hostile -> neutral step needs a
// holder: one candidate city is given to red (the rival of the blue payer) and the engine is asked
// again. A city inside red's own home country is refused by aidTarget, so the walk simply skips it.
function probeNeutral(payload) {
  const cities = (payload.sites || []).filter((s) => s && s.kind === "city");
  for (const candidate of cities) {
    const sites = payload.sites.map((s) => (s && s.id === candidate.id ? { ...s, owner: "red" } : s));
    const match = fixture({ ...payload, sites });
    const held = (match.sites || []).find((s) => s && s.id === candidate.id);
    if (!held || held.owner !== "red") continue;
    const gift = useTool(match, "blue", "aid", { x: held.x, y: held.y });
    if (!gift || !gift.ok) continue;
    const event = (gift.events || []).find((e) => e && e.type === "aid");
    if (!event || event.turned !== "neutral") continue;
    return { site: held, match, event, events: gift.events };
  }
  return null;
}

// Every text file under web/, so arm (c) is a scan rather than a claim about one file.
function webFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "evidence") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      webFiles(full, out);
    } else if (/\.(mjs|js|json|html|css|md|txt)$/.test(entry.name) && statSync(full).isFile()) {
      out.push(full);
    }
  }
  return out;
}

export async function run() {
  const payload = boardPayload();
  must(Boolean(payload && Array.isArray(payload.sites) && payload.sites.length), "the board has no sites");
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

  // ---- (a) an allied step: ONE line, the original's literal, on the city, on the bar --------------
  const allied = probe(payload, "allied");
  must(Boolean(allied), "no nation on this board can be turned allied by one blue gift");
  const mine = logLines(allied.match, "blue", allied.events, allied.match.round);
  const allyLines = mine.filter((line) => String(line.text) === ALLY);
  eq("(a) the allied step prints the ally line exactly once", allyLines.length, 1);
  eq("(a) the ally line is the exe's literal, untagged", allyLines[0].text, ALLY);
  eq("(a) the ally line carries no trailing space", /\s$/.test(allyLines[0].text), false);
  eq("(a) the ally line rides the Message Bar", allyLines[0].bar, true);
  eq("(a) the ally line carries no warning tag (the bar is what carries it)", allyLines[0].tag, undefined);
  eq("(a) the ally line sits on the city's own cell", [allyLines[0].x, allyLines[0].y], [Number(allied.site.x), Number(allied.site.y)]);
  eq("(a) the old 'aid reached' wording is gone from the allied step",
    texts(mine).some((text) => /^aid reached /.test(text)), false);
  eq("(a) the old parenthetical the build invented is gone from the allied step",
    texts(mine).some((text) => text.includes(OLD)), false);
  // The event the engine really emitted is the allied one, so this arm is not testing a hand-built shape.
  eq("(a) the producer's own event is the allied step", allied.event.turned, "allied");

  // ---- (b) the steps that keep today's line -------------------------------------------------------
  const banked = probe(payload, null);
  must(Boolean(banked), "no nation on this board can bank a blue gift without turning");
  const bankedLines = texts(logLines(banked.match, "blue", banked.events, banked.match.round));
  eq("(b) a banked gift prints no ally line", bankedLines.filter((text) => text === ALLY).length, 0);
  must(bankedLines.some((text) => /^aid reached /.test(text)),
    "(b) a banked gift lost its 'aid reached <city>' line: " + JSON.stringify(bankedLines));
  must(bankedLines.some((text) => text.includes(banked.event.name)),
    "(b) a banked gift's line no longer names its city: " + JSON.stringify(bankedLines));

  const neutral = probeNeutral(payload);
  must(Boolean(neutral), "no city on this board can be stepped hostile -> neutral by one blue gift");
  const neutralLines = texts(logLines(neutral.match, "blue", neutral.events, neutral.match.round));
  eq("(b) the hostile -> neutral step prints no ally line",
    neutralLines.filter((text) => text === ALLY).length, 0);
  must(neutralLines.some((text) => text === "aid reached " + neutral.event.name + " (its nation went neutral)"),
    "(b) the hostile -> neutral step lost its own wording: " + JSON.stringify(neutralLines));

  // ---- (c) the old text is gone from web/ ---------------------------------------------------------
  const hits = [];
  for (const file of webFiles(webRoot)) {
    if (readFileSync(file, "utf8").includes(OLD)) hits.push(path.relative(webRoot, file));
  }
  eq("(c) no file under web/ still carries " + JSON.stringify(OLD), hits, []);

  // ---- (d) the other seat reads ITS OWN sentence, not the payer's --------------------------------
  // PB-473 amends what this arm first carried (the other seat stayed silent): the exe tells it.
  const foe = texts(logLines(allied.match, "red", allied.events, allied.match.round));
  eq("(d) the other seat reads no ally line", foe.filter((text) => text === ALLY).length, 0);
  eq("(d) the other seat reads the exe's own line for an ally gain (PB-473)",
    foe.filter((text) => text === "The enemy got a crony").length, 1);
  eq("(d) the other seat reads no 'aid reached' line and no PB-236 announcement for this step",
    foe.filter((text) => /^aid reached |reports receiving foreign aid/.test(text)), []);

  // ---- (e) re-buildable ---------------------------------------------------------------------------
  const one = JSON.stringify(logLines(allied.match, "blue", allied.events, allied.match.round));
  const two = JSON.stringify(logLines(allied.match, "blue", allied.events, allied.match.round));
  eq("(e) rendering the same round twice is identical (idempotent rebuild)", one === two, true);

  // ---- (f) the string table ---------------------------------------------------------------------
  const root = process.env.OPENCHQ_DATA || "";
  const tablePath = root ? path.join(root, "data", "exe_strings.txt") : "";
  if (tablePath && existsSync(tablePath)) {
    const table = readFileSync(tablePath, "utf8").split(/\r?\n/);
    eq("(f) exe_strings.txt:628 is 'We gained an ally' with no trailing space", table[627], ALLY);
    console.log("pb464_ally_line: string table read at " + tablePath + " (line 628 = " + JSON.stringify(table[627]) + ")");
  } else {
    console.log("pb464_ally_line: no OPENCHQ_DATA string table on this host; the citation is the code comment's");
  }

  console.log(
    "pb464_ally_line: allied step -> " + JSON.stringify(ALLY) + " once, on " + allied.site.x + "," + allied.site.y +
      ", bar=on, untagged; banked and neutral steps keep 'aid reached'; " + OLD + " gone from web/"
  );
}