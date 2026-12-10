// PB-473: the seat that did NOT give the aid reads the ORIGINAL's own sentence for an ally gain.
//
// PB-464 read "We gained an ally" (data/exe_strings.txt:628) for the PAYER and deliberately left the
// other seat silent (its arm (d)). PM 11948 amends that AC: the code shows the other seat is told.
//
// THE BRANCH. FUN_1eb5_156a @ 1eb5:156a (decompiled.c 12268-12401) resolves one aid step and then
// picks its message BY SEAT at :12387-12398: the admiral whose id is 0xdb02 gets 0xe2, every other
// seat gets 0xe3. Both go to FUN_259b_055e with a 0 where an argument would be (:12391 / :12397), so
// neither sentence takes one - no place name, no amount.
//
// THE STRINGS. The message catalogue is the word table the bar renderer reads at :18942
// (`*(int *)(iVar1 * 2 + 0x5052)`, a segment offset into 3f2b). Decoded from CHQ_unpacked.EXE:
// 0xe2 -> 0x4cd1 = exe_strings.txt:628 "We gained an ally"; 0xe3 -> 0x4ce3 = :583
// "The enemy got a crony". Same adjacent-id seat pair as 0x14/0x15 (the air mission's own two
// sentences), which is what arm (e) asserts against the EXE bytes rather than against a copy here.
//
// Arms, all through the production door (`late.useTool` -> `log.logLines`):
//   (a) an aid step that turns a nation allied prints the other seat exactly ONE line, literally
//       "The enemy got a crony", carrying the Message Bar marker, untagged, on NO cell;
//   (b) the payer's own line is unchanged: "We gained an ally" once, on the city, bar on, and the
//       payer never reads the crony line;
//   (c) one act, one sentence: an allied step into a nation at or above the announce cut does not
//       ALSO print PB-236's "<Nation> reports receiving foreign aid" to the other seat;
//   (d) the steps that did not turn a nation keep PB-236 exactly as it was - a large nation's banked
//       gift still announces, a small nation's is still silent, and neither reads the crony line;
//   (e) the literal, read twice: exe_strings.txt:583 with no trailing space, and the catalogue word
//       at DS:0x5052[0xe3] in CHQ_unpacked.EXE, anchored on 0x14 = "Our air mission failed" (the id
//       FUN_1ac5_0dbe passes on the abort path, decompiled.c :8768), which is what makes the
//       segment base a measurement and not a guess;
//   (f) the log is re-buildable: two renders of the same event batch are identical.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { boardPayload } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { announceFromCities } from "../../server/rules.mjs";
import { logLines } from "../../server/log.mjs";

export const name = "pb473_crony_line";

const CRONY = "The enemy got a crony";
const ALLY = "We gained an ally";

function fail(message) {
  throw new Error("pb473: " + message);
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
  // PB-710: the arm is about which nation a banked gift can reach, not about the opening line-up.
  // openMatch now takes the era's opening (type and the file's owners) for a type-less roster, and
  // an era-owned 1986 board leaves no giftable city at or above the cut. The fixture states the
  // neutral board it was written on.
  const match = openMatch("1986", payload.sites, { eraOpening: false });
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

// PB-236 is fog-gated as well as size-gated, and a bare fixture has no red piece at all - so every
// arm that grades the PB-236 question gives red an eye on the city. Otherwise "large and unseen stays
// silent" would pass such an arm without ever reaching the size test.
const withEye = (g) => {
  if (!(g.match.pieces || []).some((piece) => piece.side === "red")) {
    g.match.pieces = [...(g.match.pieces || []), {
      id: "eye-" + g.site.id, side: "red", domain: "land", kind: "infantry",
      x: Number(g.site.x), y: Number(g.site.y), strength: 100, path: [], pace: 1,
    }];
  }
  return g;
};

// Every gift the engine will actually accept from blue, in board order. The engine owns which cities
// are aidable, so the arms ask it instead of hard-coding a cell that could drift with the board.
function probeAll(payload) {
  const out = [];
  for (const site of (payload.sites || []).filter((s) => s && s.kind === "city")) {
    const match = fixture(payload);
    const gift = useTool(match, "blue", "aid", { x: site.x, y: site.y });
    if (!gift || !gift.ok) continue;
    const event = (gift.events || []).find((e) => e && e.type === "aid");
    if (!event) continue;
    out.push({ site, match, event, events: gift.events });
  }
  return out;
}

// The catalogue decode. DS:0x5052 holds near offsets into the string run at segment 3f2b; that run's
// base in CHQ_unpacked.EXE is 0x328b0, which is what 3f2b:4e12 ("We discovered ", PB-469) and
// 3f2b:4215 ("Our air mission failed", PB-469's own address) both land on. Nothing here is typed from
// the sentence being graded: the anchor arm reads a DIFFERENT id and compares it to a different
// literal, so a wrong base cannot pass.
const SEG_BASE = 0x328b0;
const CATALOGUE = 0x5052;
function catalogueWord(exe, token) {
  const at = SEG_BASE + CATALOGUE + token * 2;
  return exe.readUInt16LE(at);
}
function catalogueString(exe, token) {
  const start = SEG_BASE + catalogueWord(exe, token);
  const end = exe.indexOf(0, start);
  return exe.toString("latin1", start, end);
}

export async function run() {
  const payload = boardPayload();
  must(Boolean(payload && Array.isArray(payload.sites) && payload.sites.length), "the board has no sites");
  const cut = announceFromCities();
  must(Number.isFinite(cut) && cut >= 1, "the announce cut is unreadable, so arm (c) cannot grade anything");

  const gifts = probeAll(payload);
  must(gifts.length > 0, "no city on this board takes a blue gift at all");

  // ---- (a) the other seat's line --------------------------------------------------------------
  const allied = gifts.find((g) => g.event.turned === "allied");
  must(Boolean(allied), "no nation on this board can be turned allied by one blue gift");
  const foe = logLines(allied.match, "red", allied.events, allied.match.round);
  const crony = foe.filter((line) => String(line.text) === CRONY);
  eq("(a) the allied step prints the crony line to the other seat exactly once", crony.length, 1);
  eq("(a) the crony line is the exe's literal, untagged", crony[0].text, CRONY);
  eq("(a) the crony line carries no trailing space", /\s$/.test(crony[0].text), false);
  eq("(a) the crony line rides the Message Bar", crony[0].bar, true);
  eq("(a) the crony line carries no warning tag (the bar is what carries it)", crony[0].tag, undefined);
  // The exe composes no argument for 0xe3, so the sentence names no place and must not pin a cell:
  // a cell here would hand the other seat the city of a gift it may not be able to see.
  eq("(a) the crony line sits on no cell", [crony[0].x, crony[0].y], [undefined, undefined]);
  eq("(a) the other seat reads nothing else for this gift",
    texts(foe).filter((text) => text !== CRONY), []);

  // ---- (b) the payer's line is the one PB-464 shipped ------------------------------------------
  const mine = logLines(allied.match, "blue", allied.events, allied.match.round);
  const mineTexts = texts(mine);
  eq("(b) the payer still reads 'We gained an ally' exactly once",
    mineTexts.filter((text) => text === ALLY).length, 1);
  eq("(b) the payer never reads the crony line", mineTexts.filter((text) => text === CRONY), []);
  const allyLine = mine.find((line) => String(line.text) === ALLY);
  eq("(b) the payer's ally line still sits on the city's own cell",
    [allyLine.x, allyLine.y], [Number(allied.site.x), Number(allied.site.y)]);
  eq("(b) the payer's ally line still rides the bar", allyLine.bar, true);

  // ---- (c) one act, one sentence ---------------------------------------------------------------
  // No nation at or above the cut turns allied in ONE gift on this board (giftsPerCity prices a
  // nation's size), so this arm takes the producer's own event and raises only `nationCities` to the
  // cut. It grades the ORDER of the two branches, not the producer - the produced value of that
  // field is graded by (d) below.
  const large = { ...allied.event, nationCities: cut, cities: Number(allied.event.cities) || 1 };
  const largeFoe = texts(logLines(withEye(allied).match, "red", [large], allied.match.round));
  eq("(c) a large nation's allied step reads the crony line", largeFoe.filter((text) => text === CRONY).length, 1);
  eq("(c) it does NOT also announce the gift the PB-236 way",
    largeFoe.filter((text) => /reports receiving foreign aid$/.test(text)), []);
  eq("(c) and that is the only line", largeFoe.filter((text) => text !== CRONY), []);

  // ---- (d) PB-236 is untouched on every step that did not turn a nation -------------------------
  const banked = gifts.filter((g) => g.event.turned === undefined || g.event.turned === null);
  must(banked.length > 0, "no nation on this board can bank a blue gift");
  eq("(d) a banked gift reads no crony line to the other seat",
    banked.flatMap((g) => texts(logLines(g.match, "red", g.events, g.match.round)))
      .filter((text) => text === CRONY), []);

  // PB-236 is fog-gated as well as size-gated, and a bare fixture has no red piece at all - so both
  // arms below give red an eye on the city (withEye, above). Otherwise "large and unseen stays
  // silent" would pass this arm without ever reaching the size test.
  const largeBanked = banked.find((g) => Number(g.event.nationCities) >= cut);
  const smallBanked = banked.find((g) => Number(g.event.nationCities) < cut);
  must(Boolean(largeBanked), "no banked gift on this board goes into a nation at or above the cut");
  must(Boolean(smallBanked), "no banked gift on this board goes into a nation below the cut");
  const largeBankedTexts = texts(logLines(withEye(largeBanked).match, "red", largeBanked.events, largeBanked.match.round));
  eq("(d) a large nation's banked gift still announces (PB-236 intact)",
    largeBankedTexts.filter((text) => /reports receiving foreign aid$/.test(text)).length, 1);
  eq("(d) the small nation's banked gift is still silent",
    texts(logLines(withEye(smallBanked).match, "red", smallBanked.events, smallBanked.match.round))
      .filter((text) => /reports receiving foreign aid$|^aid reached /.test(text)), []);

  const neutral = gifts.find((g) => g.event.turned === "neutral");
  if (neutral) {
    eq("(d) the hostile -> neutral step reads no crony line",
      texts(logLines(neutral.match, "red", neutral.events, neutral.match.round)).filter((text) => text === CRONY), []);
  }

  // ---- (e) the literal, twice: the string table and the catalogue in the EXE -------------------
  const root = process.env.OPENCHQ_DATA || "";
  const tablePath = root ? path.join(root, "data", "exe_strings.txt") : "";
  const exePath = root ? path.join(root, "exe", "CHQ_unpacked.EXE") : "";
  if (tablePath && existsSync(tablePath)) {
    const table = readFileSync(tablePath, "utf8").split(/\r?\n/);
    eq("(e) exe_strings.txt:583 is 'The enemy got a crony' with no trailing space", table[582], CRONY);
    eq("(e) exe_strings.txt:628 is still 'We gained an ally'", table[627], ALLY);
    console.log("pb473_crony_line: string table at " + tablePath + " (:583 = " + JSON.stringify(table[582]) + ")");
  } else {
    console.log("pb473_crony_line: no OPENCHQ_DATA string table on this host; the citation is the code comment's");
  }
  if (exePath && existsSync(exePath)) {
    const exe = readFileSync(exePath);
    // Anchor: 0x14 is the id FUN_1ac5_0dbe passes on the air abort path (decompiled.c :8768), and
    // its string is known independently of this arm.
    eq("(e) catalogue anchor: 0x14 resolves to 'Our air mission failed'",
      catalogueString(exe, 0x14), "Our air mission failed");
    eq("(e) catalogue 0xe3 resolves to 'The enemy got a crony'", catalogueString(exe, 0xe3), CRONY);
    eq("(e) catalogue 0xe2 resolves to 'We gained an ally' - the twin this seat does NOT read",
      catalogueString(exe, 0xe2), ALLY);
    eq("(e) 0xe2/0xe3 are adjacent catalogue entries", catalogueWord(exe, 0xe3) > catalogueWord(exe, 0xe2), true);
    console.log("pb473_crony_line: catalogue DS:0x5052 read from " + exePath +
      " (0x14 anchor ok, 0xe3 -> 0x" + catalogueWord(exe, 0xe3).toString(16) + ")");
  } else {
    console.log("pb473_crony_line: no CHQ_unpacked.EXE on this host; the catalogue arm did not run");
  }

  // ---- (f) re-buildable -------------------------------------------------------------------------
  const one = JSON.stringify(logLines(allied.match, "red", allied.events, allied.match.round));
  const two = JSON.stringify(logLines(allied.match, "red", allied.events, allied.match.round));
  eq("(f) rendering the same round twice is identical (idempotent rebuild)", one, two);

  console.log(
    "pb473_crony_line: allied step -> other seat reads " + JSON.stringify(CRONY) +
      " once, bar=on, untagged, no cell; payer keeps " + JSON.stringify(ALLY) +
      "; the large-nation step prints one line, not two; PB-236 unchanged on banked and neutral steps"
  );
}
