// PB-894: scenario selection and starting options - the setup door every war opens through.
// The manual's setup (p.6-8, p.14-16) names the scenarios (1918/1942/1986/2023), the side the
// player takes, the opponent/difficulty levels, and the starting options (Manual p.17: the
// opponent's starting-money spinner). The page offers them in the #launch form; the server's
// startBot is the one door that turns a choice into a seated room, and it refuses what it will
// not open. This node grades that door: what the form offers, what the door seats, and the exact
// sentences the door answers with when a choice is not a choice.
//
// Verify-first (the card's rule) - what this ground is NOT, cited instead of re-pinned:
//   start_money              the pool VALUES and the spinner wiring: per-era player pools, the
//                            per-era spinner defaults, and openMatch's own handicapSide/
//                            opponentPool deal (sides' cash, the recorded handicap, "the handicap
//                            follows the human's side"). This node grades the DOOR, not the deal.
//   t032_bot_level           the five opponents in DS:0x4fea order, their labels and the served
//                            /api/setup table (B1), and the spinner's independence from the level
//                            (B6). This node grades the door's level gate, not the roster.
//   pb312_no_opponent        the no-opponent GAME: no machine seat orders either side, Switch
//                            Sides, Show Common. This node grades only the door's acceptance of
//                            the sentinel and the frame's "no opponent level" report.
//   pb_era_key_throw         eraOf() is the one clamp: an era outside ERAS (or absent) becomes
//                            1986. This node grades the door's flow-through, not the clamp.
//   capital_open / era_roster / pb633_openings / pb646_seat_table
//                            what each era IS (roster, openings, seats, capitals).
//   t034_leaderboard (g)     the page's name for the concealed era is the lobby's own option text.
//   pb305_film_to_game       "Leave the current match first." - a second open on a seated account.
//
// Arms:
//   (p894-scenario-presets)  the era select offers the manual's scenarios and the port's
//                            concealed era, its option set is the server's own era list, it
//                            opens on 1986, and every era - plus an era that is not an era -
//                            opens the room the door says it will.
//   (p894-side-choice)       the side select offers exactly the two sides; the side picked seats
//                            the human and the frame says so; a side that is not a side seats
//                            blue, the port's own fallback.
//   (p894-level-gate)        the level select's static default is the server's default level; a
//                            level the five do not carry (9, or the two-human entry 0) is refused
//                            by the lobby's own sentence and seats no one; no level named opens
//                            the default; the no-opponent sentinel opens a room the frame reports
//                            with no opponent level.
//   (p894-starting-options)  the spinner's own attributes are the served spec (0/999/1); a
//                            spinner within the range is accepted; above, below and non-whole
//                            spinners are refused by the lobby's own sentence; a game with no
//                            opponent refuses a spinner by its own sentence.
//
// The port's own fallbacks, marked here so no leg has to guess them:
//   * The launch form carries a fifth era the manual's scenario list does not name - "Concealed
//     (fog of war)" (9999). The era's CONTENT is already marked where it lives (era_roster's
//     header for the ???? kit, START_MONEY.md's out-of-bank row for its start-money value,
//     t034 (g) for its name); this node grades only that the option set and the server's era
//     list agree, so the added scenario cannot drift from the list the door validates against.
//   * sideOf seats any request whose side is not "red" on blue. The manual fixes no answer for a
//     side that is not a side, so the fallback is the port's own; the arm grades it as the
//     fallback, not as a rule the manual states.
// Neither mark mints a new ledger row: both point at marks already carried elsewhere.
//
// What breaks if this is removed: the form could offer an era the door coerces away, a side that
// seats the wrong human, a level gate that silently turns "level 9" into the default (a different
// game than the one the player picked - T-032 B1's own reason), a spinner that walks past its
// range, and a no-opponent game that accepts starting money for nobody - and every one of those
// is a setup regression the cited legs cannot see, because they grade the deal, the roster and
// the game, not the door.
//
// Mutants that must red this file: web/test/mutants/pb894_scenario_options_mutants.py
//
// HEREMETIC ON PURPOSE, like pb890: the mutant battery runs this node through _only.mjs with an
// empty ctx, so the node reads no ctx. The lobby is the product's own createLobby over a
// throwaway data directory (clock_gate/pb809's pattern); the form is read from the product's own
// index.html; the expected numbers come from the server's own rules.mjs exports, never typed here.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ERAS } from "../../server/match.mjs";
import {
  defaultOpponentLevel,
  handicapSpec,
  noOpponentSpec,
  opponentName,
} from "../../server/rules.mjs";

export const name = "pb894_scenario_options_guard";

const here = path.dirname(fileURLToPath(import.meta.url));
const HTML = readFileSync(path.join(here, "..", "..", "public", "index.html"), "utf8");

function fail(message) {
  throw new Error(message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": got " + a + ", wanted " + b);
}

function ok(label, value) {
  if (!value) fail(label);
}

// The #launch form's own controls, read from the product's index.html: the option rows of a
// select and the attribute tag of the spinner. The page types no values of its own (the lobby
// refills the level select from /api/setup), so the static form is the no-JS default the server's
// tables must agree with.
function optionsOf(selectName) {
  const at = HTML.indexOf('<select name="' + selectName + '"');
  if (at < 0) fail("(p894-scenario-presets) the launch form has no select named " + selectName);
  const open = HTML.indexOf(">", at);
  const close = HTML.indexOf("</select>", open);
  if (open < 0 || close < 0) fail("(p894-scenario-presets) the " + selectName + " select is not closed");
  const block = HTML.slice(open + 1, close);
  const rows = [...block.matchAll(/<option value="([^"]+)"( selected)?>([^<]*)<\/option>/g)]
    .map((row) => ({ value: row[1], selected: Boolean(row[2]), label: row[3] }));
  if (!rows.length) fail("(p894-scenario-presets) the " + selectName + " select offers no option");
  return rows;
}

function handicapTag() {
  const at = HTML.indexOf('<input name="handicap"');
  if (at < 0) fail("(p894-starting-options) the launch form has no spinner");
  return HTML.slice(at, HTML.indexOf(">", at));
}

function attribute(tag, name) {
  const hit = tag.match(new RegExp(name + '="([^"]*)"'));
  return hit ? hit[1] : null;
}

// clock_gate/pb809's pattern: the lobby writes rooms to SQLite, so the node points
// OPENCHQ_WEB_DATA at a throwaway directory before the (possibly cached) lobby import. Under
// the suite the module is already loaded and the switch is inert; under _only.mjs it is fresh.
function fakePeer() {
  const box = [];
  return {
    box,
    closed: false,
    send(message) { box.push(message); },
    close() { this.closed = true; },
    onclose: null,
  };
}

function roomFrame(box) {
  const frames = box.filter((message) => message && message.op === "room" && message.room);
  return frames.length ? frames[frames.length - 1].room : null;
}

export async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb894-"));
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  let gate = null;
  let serial = 0;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    gate = createLobby();

    // One open per request: a fresh account, a fresh peer, the room frame the door sends back.
    function open(request) {
      serial += 1;
      const user = "pb894_user_" + serial;
      const peer = fakePeer();
      gate.join(user, peer);
      const result = gate.handle(user, { op: "bot", ...request });
      return { user, peer, result, room: roomFrame(peer.box) };
    }

    const spec = handicapSpec();
    const none = noOpponentSpec();
    const defaultLevel = defaultOpponentLevel();
    const LEVEL_NOTE = "The opponent must be one of the five computer levels (1 to 5), or no opponent.";
    const SPINNER_NOTE = "The opponent's starting money must be a whole number from "
      + spec.min + " to " + spec.max + " billion.";
    const NOOPP_NOTE = "A game with no opponent has nobody to give the starting money to. Leave that field empty.";
    const NO_SEAT = "You are not in a match.";

    // --- AC1: the scenario presets the form offers and the door seats -----------------------------
    {
      const eras = optionsOf("era");
      eq("(p894-scenario-presets) the era select offers the manual's scenarios and the port's concealed era",
        eras.map((row) => row.value), ["1986", "1918", "1942", "2023", "9999"]);
      eq("(p894-scenario-presets) the era select's option set is the server's own era list",
        [...new Set(eras.map((row) => row.value))].sort(), [...new Set(ERAS)].sort());
      const selected = eras.filter((row) => row.selected);
      eq("(p894-scenario-presets) the era select opens on one era, and it is the default 1986",
        selected.map((row) => row.value), ["1986"]);
      const concealed = eras.find((row) => row.value === "9999");
      eq("(p894-scenario-presets) the concealed era's option carries the lobby's own name",
        concealed && concealed.label, "Concealed (fog of war)");

      // Every era opens the room it names; an era that is not an era opens the default (the clamp
      // itself is pb_era_key_throw's; this grades the door's flow-through).
      for (const era of ERAS) {
        const opened = open({ era, side: "blue" });
        ok("(p894-scenario-presets) the " + era + " request opens a room", opened.result && opened.result.ok === true);
        eq("(p894-scenario-presets) every era opens a room of its own", opened.room && opened.room.era, era);
      }
      const notAnEra = open({ era: "1957", side: "blue" });
      ok("(p894-scenario-presets) an era that is not an era still opens", notAnEra.result && notAnEra.result.ok === true);
      eq("(p894-scenario-presets) an era that is not an era opens the default 1986 room",
        notAnEra.room && notAnEra.room.era, "1986");
    }

    // --- AC2: the side choice ---------------------------------------------------------------------
    {
      const sides = optionsOf("side");
      eq("(p894-side-choice) the side select offers exactly the two sides",
        sides.map((row) => row.value), ["blue", "red"]);
      eq("(p894-side-choice) the side select opens on blue",
        sides.filter((row) => row.selected).map((row) => row.value), ["blue"]);

      const red = open({ era: "1986", side: "red" });
      ok("(p894-side-choice) the red request opens a room", red.result && red.result.ok === true);
      eq("(p894-side-choice) the side picked seats the human, and the frame says so",
        [red.room && red.room.you, red.room && red.room.red.kind, red.room && red.room.blue.kind],
        ["red", "human", "bot"]);

      const blue = open({ era: "1986", side: "blue" });
      eq("(p894-side-choice) blue seats the mirror",
        [blue.room && blue.room.you, blue.room && blue.room.blue.kind, blue.room && blue.room.red.kind],
        ["blue", "human", "bot"]);

      // The manual fixes no answer for a side that is not a side; the door's own fallback is blue.
      const nonsense = open({ era: "1986", side: "purple" });
      eq("(p894-side-choice) a side that is not a side seats blue, the port's own fallback",
        nonsense.room && nonsense.room.you, "blue");
    }

    // --- AC3: the opponent/difficulty gate ---------------------------------------------------------
    {
      const levels = optionsOf("level");
      eq("(p894-level-gate) the level select's static default is the server's default level",
        levels.filter((row) => row.selected).map((row) => row.value), [String(defaultLevel)]);

      const nine = open({ era: "1986", side: "blue", level: 9 });
      eq("(p894-level-gate) a level the five do not carry is refused by the lobby's own sentence",
        nine.result && nine.result.error, LEVEL_NOTE);
      eq("(p894-level-gate) a refused open seats no one",
        gate.handle(nine.user, { op: "sync" }), { error: NO_SEAT });

      // The two-human entry (ANOTHER HUMAN, level 0) is not a bot level: the bot door refuses it.
      const human = open({ era: "1986", side: "blue", level: 0 });
      eq("(p894-level-gate) the two-human entry is not a bot level",
        human.result && human.result.error, LEVEL_NOTE);

      const plain = open({ era: "1986", side: "blue" });
      ok("(p894-level-gate) a request naming no level opens", plain.result && plain.result.ok === true);
      eq("(p894-level-gate) no level named opens the default level, by name",
        plain.room && plain.room.bot, { level: defaultLevel, name: opponentName(defaultLevel) });

      // The sentinel is accepted at the door; the GAME it opens is pb312_no_opponent's.
      ok("(p894-level-gate) the config carries the no-opponent sentinel", Boolean(none && none.value));
      const noneOpen = open({ era: "1986", side: "blue", level: none.value });
      ok("(p894-level-gate) the no-opponent sentinel opens a room", noneOpen.result && noneOpen.result.ok === true);
      eq("(p894-level-gate) the frame reports a no-opponent room with no opponent level",
        noneOpen.room && noneOpen.room.bot, null);
      eq("(p894-level-gate) the machine's seat is nobody's seat",
        noneOpen.room && noneOpen.room.red.kind, "none");
    }

    // --- AC4: the starting options (Manual p.17: the opponent's starting-money spinner) ------------
    {
      const tag = handicapTag();
      eq("(p894-starting-options) the spinner is a whole-number field", attribute(tag, "type"), "number");
      eq("(p894-starting-options) the spinner's own attributes are the served spec",
        [attribute(tag, "min"), attribute(tag, "max"), attribute(tag, "step")],
        [String(spec.min), String(spec.max), String(spec.step)]);

      const within = open({ era: "1942", side: "blue", handicap: 30 });
      ok("(p894-starting-options) a spinner within the range is accepted",
        within.result && within.result.ok === true);
      eq("(p894-starting-options) the accepted spinner still seats the default opponent",
        within.room && within.room.bot && within.room.bot.level, defaultLevel);

      for (const [value, why] of [[spec.max + 1, "above the range"], [-1, "below the range"], [1.5, "not whole"]]) {
        const refused = open({ era: "1942", side: "blue", handicap: value });
        eq("(p894-starting-options) a spinner " + why + " is refused by the lobby's own sentence",
          refused.result && refused.result.error, SPINNER_NOTE);
        eq("(p894-starting-options) a refused spinner seats no one",
          gate.handle(refused.user, { op: "sync" }), { error: NO_SEAT });
      }

      ok("(p894-starting-options) the config carries the no-opponent sentinel", Boolean(none && none.value));
      const noneSpinner = open({ era: "1942", side: "blue", level: none.value, handicap: 30 });
      eq("(p894-starting-options) a game with no opponent refuses a spinner by its own sentence",
        noneSpinner.result && noneSpinner.result.error, NOOPP_NOTE);
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    rmSync(dir, { recursive: true, force: true });
  }

  console.log(
    "pb894_scenario_options_guard: the form offers the manual's scenarios, both sides, the " +
    "server's default level and the served spinner spec; the door seats the side picked, refuses " +
    "a level the five do not carry and a spinner out of its range by its own sentences, and " +
    "refuses starting money where there is no opponent to spend it"
  );
}