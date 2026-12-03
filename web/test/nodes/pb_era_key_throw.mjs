// Node test: the air table's era key NAMES an unknown era instead of silently handing it 1986's
// circles (PB-540 rider, PM 12753 §5).
//
// Every creation path clamps through eraOf() - match.mjs:85/135/220, lobby.mjs:1082/1191/1504, and
// invite rows are eraOf(era) at :1504 - so a room can only carry an unknown era if something writes
// one AFTER creation. eraKeyOf used to answer "1986" for that value, which is how a stand-in outlives
// its own refutation: the bad room flies 1986's circles and nothing in the log says so.
//
// Arms:
//   (a) era "1944" through airBriefing throws, and the message names the raw value;
//   (b) the five ERAS keys still resolve - reach/restricted come back as positive numbers and
//       nothing throws, so the throw is scoped to the unknown value and not to the table;
//   (c) a match carrying NO era throws as well (PM 12761): eraOf() is where an absent value becomes
//       a year (match.mjs:33-36), so a match that reaches the table without one is malformed.
//
// Mutant that must red (a): restore `return ERA_KEYS.includes(raw) ? raw : "1986";`
// Mutant that must red (c): restore `String((match && match.era) ?? "1986")`.
import { warMatch } from "../wartime.mjs";
import { airBriefing } from "../../server/air.mjs";

export const name = "pb_era_key_throw";

const ERAS = ["1918", "1942", "1986", "2023", "9999"];

// A plane-bearing fixture: airBriefing reads the circle before it maps the planes, but a briefing
// with one aircraft is the call the air path actually makes.
function fixture(era) {
  const match = warMatch("1986", []);
  match.round = 3;
  match.sites = [{ id: 10, name: "Home", x: 80, y: 40, kind: "city", type: 4, owner: "blue" }];
  match.capitals = { blue: { x: 80, y: 40 }, red: { x: 300, y: 100 } };
  match.pieces = [
    { id: "blue:air:1", side: "blue", domain: "air", kind: "aircraft", x: 80, y: 40, path: [], pace: 1, strength: 100, maxStrength: 100, inactiveUntil: 0 },
  ];
  if (era !== undefined) match.era = era;
  return match;
}

export async function run(ctx) {
  const { fail } = ctx;
  const reds = [];
  const arm = (label, body) => {
    try {
      body();
      console.log("pb_era_key_throw arm " + label + " ok");
    } catch (err) {
      reds.push("arm " + label + ": " + (err && err.message ? err.message : String(err)));
    }
  };

  arm("unknown-era-throws", () => {
    let threw = null;
    try {
      airBriefing(fixture("1944"), "blue");
    } catch (err) {
      threw = err;
    }
    if (!threw) fail('era "1944" produced a briefing; the table answered it silently');
    if (!/unknown era/.test(String(threw.message))) {
      fail('the throw does not say "unknown era": ' + String(threw.message));
    }
    if (!/"1944"/.test(String(threw.message))) {
      fail("the throw does not name the raw value: " + String(threw.message));
    }
  });

  arm("known-eras-resolve", () => {
    for (const era of ERAS) {
      const line = airBriefing(fixture(era), "blue")[0] || {};
      if (!Number.isFinite(Number(line.reach)) || Number(line.reach) <= 0) {
        fail(era + ": the briefing ships no reach (" + JSON.stringify(line.reach) + ")");
      }
      if (!Number.isFinite(Number(line.restrictedReach)) || Number(line.restrictedReach) <= 0) {
        fail(era + ": the briefing ships no restrictedReach (" + JSON.stringify(line.restrictedReach) + ")");
      }
    }
  });

  arm("absent-era-throws", () => {
    // PM 12761 on arm (c): an absent era is not a 1986 room. eraOf() is the one place an absent
    // value becomes a year (match.mjs:33-36, `String(value ?? "1986")`), so a match that reaches the
    // air table with no era at all is a malformed object - a fixture, or a caller that skipped the
    // room. The table names it instead of flying 1986's circles.
    let threw = null;
    const bare = fixture("1986");
    delete bare.era; // warMatch("1986", []) always stamps one; this is the "no era at all" object
    try {
      airBriefing(bare, "blue");
    } catch (err) {
      threw = err;
    }
    if (!threw) fail("a match with no era produced a briefing; the table answered it with 1986");
    if (!/carries no era/.test(String(threw.message))) {
      fail('the throw does not say the match carries no era: ' + String(threw.message));
    }
  });

  if (reds.length) {
    throw new Error(reds.length + " arm(s) red: " + reds.join(" | "));
  }
}
