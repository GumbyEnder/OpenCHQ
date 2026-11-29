// PB-389 - the strike's own log line names the side that fired (PM 10984).
//
// The gap: the line was "a nuke was launched" on the firing seat's pane and "an enemy nuke was
// launched" on the other seat's. Neither sentence names the actor, so the only way a reader learned
// who fired was to infer it from the peace line (PB-386) or from which pane they were looking at -
// and a seat rebuilding its own history after a save/resume had no way to tell at all. The card:
// "the strike's own log line (late.mjs producer) names the side that fired, so a reader never has to
// infer it from the peace line", AC "blue strike reads with Blue/you as firer on both panes".
//
// What fails if this node is removed:
//   (p1-blue-fires)   the blue launch loses the actor's name on either pane (firer's voice or the
//                     other seat's), reverts to "a nuke was launched" / "an enemy nuke was launched",
//                     or names the READER instead of the actor;
//   (p2-red-fires)    the same for a red launch - the direction is not the rule, the actor is;
//   (p3-no-side)      an event that carries no side still produces a legible sentence and never
//                     "undefined" or a nameless "a nuke was launched";
//   (p4-one-line)     the launch produces exactly ONE line per seat, so a name cannot arrive twice.
//
// The board fixture is pb156_nuke.mjs's (2023-era corners are not needed here): a 1986 match whose
// two capitals sit in non-board countries, so the home-ground guard does not decide this test, and
// nukes enabled through a throwaway OPENCHQ_CONFIG file.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { configPath, resetRules, rules } from "../../server/rules.mjs";
import { useTool } from "../../server/late.mjs";
import { logLines } from "../../server/log.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb389_strike_names_firer";

function fail(message) {
  throw new Error(message);
}
function must(ok, message) {
  if (!ok) fail(message);
}

function match(extra = {}) {
  const sites = [
    { id: 1, kind: "capital", name: "Corner Blue", x: 0, y: 0, owner: "blue", country_id: 900 },
    { id: 2, kind: "capital", name: "Corner Red", x: 300, y: 135, owner: "red", country_id: 901 },
  ];
  return {
    era: "1986",
    round: 6,
    capitalSeed: 11,
    sides: { blue: { cash: 50000 }, red: { cash: 50000 } },
    pieces: [],
    sites,
    capitalSet: {
      era: "1986",
      source: "fixture",
      list: [
        { siteId: 1, name: "Corner Blue", x: 0, y: 0, owner: "blue" },
        { siteId: 2, name: "Corner Red", x: 300, y: 135, owner: "red" },
      ],
      missing: [],
    },
    capitals: { blue: { x: 0, y: 0 }, red: { x: 300, y: 135 } },
    ...extra,
  };
}

function withNukes() {
  const shipped = JSON.parse(JSON.stringify(rules()));
  const custom = JSON.parse(JSON.stringify(shipped));
  custom.nukes = { ...(custom.nukes || {}), enabled: true };
  const dir = mkdtempSync(path.join(tmpdir(), "pb389-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(custom, null, 2));
  const previous = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  return () => {
    if (previous === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = previous;
    resetRules();
    rmSync(dir, { recursive: true, force: true });
  };
}

// Both seats' lines for one batch, split by seat, so an arm can say which pane it graded.
function readBoth(m, events) {
  const rows = [];
  for (const seat of ["blue", "red"]) {
    const lines = logLines(m, seat, events, m.round).map((line) => String(line.text || ""));
    rows.push({ seat, lines, nuke: lines.filter((text) => /nuke/.test(text)) });
  }
  return rows;
}

function launch(side) {
  const m = match();
  const out = useTool(m, side, "nuke", { x: 100, y: 100 });
  if (out.error) fail(side + " launch was refused by the fixture: " + out.error);
  const events = out.events || [];
  if (!events.some((event) => event.type === "nuke")) fail(side + " launch produced no nuke event");
  return { m, events };
}

const FORBIDDEN = [/^a nuke was launched$/, /^an enemy nuke was launched$/, /undefined/];

function grade(side, other) {
  const { m, events } = launch(side);
  const rows = readBoth(m, events);
  const mineRow = rows.find((row) => row.seat === side);
  const otherRow = rows.find((row) => row.seat === other);
  must(mineRow.nuke.length === 1, side + " pane should read exactly one nuke line, got " +
    JSON.stringify(mineRow.nuke) + " (all lines: " + JSON.stringify(mineRow.lines) + ")");
  must(otherRow.nuke.length === 1, other + " pane should read exactly one nuke line, got " +
    JSON.stringify(otherRow.nuke) + " (all lines: " + JSON.stringify(otherRow.lines) + ")");
  const voice = String(side === "blue" ? "Blue" : "Red");
  const mineText = mineRow.nuke[0];
  const otherText = otherRow.nuke[0];
  must(mineText === "you (" + voice + ") launched a nuke",
    "the firing seat's line should name its own side: expected \"you (" + voice +
    ") launched a nuke\", got " + JSON.stringify(mineText));
  must(otherText === voice + " launched a nuke",
    "the other seat's line should name the FIRER: expected \"" + voice +
    " launched a nuke\", got " + JSON.stringify(otherText));
  for (const text of [mineText, otherText]) {
    for (const pattern of FORBIDDEN) {
      must(!pattern.test(text), "the launch line kept the old nameless wording: " + JSON.stringify(text));
    }
  }
  // The actor is not the reader: the other seat must not read its OWN name as the firer.
  const reader = String(other === "blue" ? "Blue" : "Red");
  must(!otherText.startsWith(reader), "the other seat read its own name as the firer: " + JSON.stringify(otherText));
  return { mineText, otherText };
}

export async function run(ctx) {
  assertShippedNukesArmed();
  must(typeof configPath === "function", "rules.mjs exposes no configPath - the fixture cannot mount");
  const restore = withNukes();
  try {
    must(rules().nukes && rules().nukes.enabled === true, "the test config did not turn nukes on");

    // --- p1: blue fires -----------------------------------------------------------------------
    {
      const { mineText, otherText } = grade("blue", "red");
      console.log("pb389 blue launch :: blue pane " + JSON.stringify(mineText) +
        " :: red pane " + JSON.stringify(otherText));
    }

    // --- p2: red fires (the direction is not the rule) ----------------------------------------
    {
      const { mineText, otherText } = grade("red", "blue");
      console.log("pb389 red launch :: red pane " + JSON.stringify(mineText) +
        " :: blue pane " + JSON.stringify(otherText));
    }

    // --- p3: an event with no side is still legible -------------------------------------------
    {
      const m = match();
      const bare = [{ type: "nuke", side: null, x: 100, y: 100, round: m.round, radius: 4 }];
      const rows = readBoth(m, bare);
      for (const row of rows) {
        must(row.nuke.length === 1, row.seat + " pane dropped a sideless nuke event: " + JSON.stringify(row.lines));
        must(!/undefined/.test(row.nuke[0]), row.seat + " pane printed undefined: " + JSON.stringify(row.nuke[0]));
        must(/launched a nuke$/.test(row.nuke[0]), row.seat + " pane read a nameless launch: " + JSON.stringify(row.nuke[0]));
      }
      console.log("pb389 sideless event :: blue " + JSON.stringify(rows[0].nuke[0]) +
        " :: red " + JSON.stringify(rows[1].nuke[0]));
    }

    // --- p4: two launches in one batch are two lines, not one ---------------------------------
    {
      const m = match();
      const first = useTool(m, "blue", "nuke", { x: 100, y: 100 });
      const second = useTool(m, "red", "nuke", { x: 100, y: 100 });
      if (first.error || second.error) fail("p4 fixture refused a launch: " + (first.error || second.error));
      const rows = readBoth(m, [...first.events, ...second.events]);
      for (const row of rows) {
        must(row.nuke.length === 2, row.seat + " pane should read two launch lines, got " +
          JSON.stringify(row.nuke));
      }
      const blueRow = rows.find((row) => row.seat === "blue").nuke;
      const redRow = rows.find((row) => row.seat === "red").nuke;
      must(blueRow.indexOf("you (Blue) launched a nuke") !== -1,
        "blue pane lost its own claim among two launches: " + JSON.stringify(blueRow));
      must(blueRow.indexOf("Red launched a nuke") !== -1,
        "blue pane lost the named firer among two launches: " + JSON.stringify(blueRow));
      must(redRow.indexOf("Blue launched a nuke") !== -1,
        "red pane lost the other side's name among two launches: " + JSON.stringify(redRow));
    }
  } finally {
    restore();
  }
}
