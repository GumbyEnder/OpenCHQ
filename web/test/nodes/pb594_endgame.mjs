// PB-594: the three ways a war ends, each pinned with a control and its archive citation.
//
// PM 13398. The manual's object (p.6, p.18) is to hold every capital; p.30 adds a chance that a
// true nuclear winter ends the war as a loss for both; the exe also has resignation. The report in
// the card carries the table; this pin is the mechanical half:
//
//   (1) CAPITALS - 1942 has six capitals (three a side). Blue taking Berlin and Paris is one short
//       and must NOT win; taking Tokyo as well wins it, because the exe's check requires EVERY
//       active site with subtype < 3 to carry the capturer's owner bits (FUN_1c0d_000c @ 1c0d:000c,
//       decompiled.c 8980-9001) - "all capitals", not "all enemy capitals". The check runs only
//       from the capture handler (FUN_1c0d_02ce @ 1c0d:02ce, decompiled.c 9223/9237), and only
//       when the captured site's subtype < 3.
//   (2) WINTER - from 10 detonations, rnd(100) < 100/(20-n) (FUN_1eb5_0eae @ 1eb5:0eae,
//       decompiled.c 12193). At 19 detonations the chance is 100, so the 19th always winters
//       (control). At 20 the exe's `sub 0x14,%cx; div %cx` divides by zero; the port does not
//       reproduce a crash, and above 20 the 16-bit subtract wraps and the quotient is 0, so the
//       20th must NOT winter (PB-594's fix).
//   (3) RESIGNATION - the resigner reads "We resigned" then "Our noble quest was lost!"; the
//       opponent reads "Opponent resigned" then "We triumphed over villainy!" (strings at
//       3f2b:4e8a/4e96/4dc5/4de1). A live match has no end lines at all (control), and a capital
//       win carries no resign line.

import { matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { useTool } from "../../server/late.mjs";
import { tickMatch, checkWin } from "../../server/tick.mjs";
import { winterChancePercent, detonatedCount } from "../../server/nukes.mjs";
import { END_SENTENCES, endLinesFor, resultOf } from "../../server/view.mjs";

export const name = "pb594_endgame";

function fail(message) {
  throw new Error("pb594: " + message);
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(message + ": " + a + " !== " + b);
}

function siteId(match, id) {
  const site = (match.sites || []).find((place) => place && Number(place.id) === Number(id));
  if (!site) fail("the 1942 match has no site " + id);
  return site;
}

// Stand a probe piece on a capital so economy.occupy writes the owner and tickMatch emits the
// real capture event - the same path a player's tank takes, with no route to walk.
function take(match, side, id) {
  const site = siteId(match, id);
  const piece = { id: side + ":probe:" + id, side, domain: "land", kind: null, x: site.x, y: site.y, path: [] };
  const kept = match.pieces;
  match.pieces = [piece];
  const { events } = tickMatch(match);
  match.pieces = kept;
  const capture = (events || []).find((event) => event.type === "capture" && Number(event.site) === Number(id));
  if (!capture) fail("standing a " + side + " piece on capital " + id + " produced no capture: " + JSON.stringify(events));
  return capture;
}

function fresh1942() {
  const match = openMatch(1942, matchSites(1942));
  match.clock = "running";
  match.pieces = [];
  return match;
}

// The same fixture pb156_nuke uses: a 1986 board with both capitals parked at corners, so a launch
// at (100,100) is foreign ground and the ABM guard does not decide the test.
function nukeMatch(extra = {}) {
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

function ended(over, winReason, winner = null) {
  return {
    over,
    winner,
    winReason,
    round: 12,
    sites: [],
    pieces: [],
    capitalSet: { era: "1942", source: "fixture", list: [], missing: [] },
    sides: { blue: {}, red: {} },
  };
}

export async function run(ctx) {
  const failCtx = ctx.fail || fail;

  // ---- 1. capitals: one short does not win; every capital does -------------------------------
  {
    const short = fresh1942();
    if (!short.capitalSet || short.capitalSet.list.length !== 6) {
      failCtx("1942's capital set is not the six the archive names: " + JSON.stringify(short.capitalSet));
    }
    take(short, "blue", 11); // Berlin, red
    if (short.over) failCtx("the match ended before the set was complete (after Berlin)");
    take(short, "blue", 17); // Paris, red
    if (short.over) failCtx("the match ended before the set was complete (after Paris)");
    eq("one capital short of the set is not a win", checkWin(short), null);
    eq("and the match is still live", Boolean(short.over), false);

    const won = fresh1942();
    take(won, "blue", 11);
    take(won, "blue", 17);
    take(won, "blue", 35); // Tokyo, the last red capital: Berlin + Paris + Tokyo are not enough
    eq("taking every capital wins it", checkWin(won), "blue");
    eq("the match is over", Boolean(won.over), true);
    eq("the reason is the capital set", won.winReason && won.winReason.kind, "capitals");
    eq("the decisive capital is the one that completed the set", won.winReason && won.winReason.siteId, 35);
  }

  // ---- 2. winter: 19 always winters (control); 20 does not (PB-594) ---------------------------
  {
    eq("the chance at 10 is 100/(20-10)", winterChancePercent(10), 10);
    eq("the chance at 19 is 100 (the exe's quotient)", winterChancePercent(19), 100);
    eq("the chance at 20 is 0: the exe divides by zero, the port does not crash", winterChancePercent(20), 0);
    eq("the chance above 20 is 0: the 16-bit subtract wraps", winterChancePercent(25), 0);

    // Control: the 19th detonation is reached from 18 and its chance is 100, so it always winters.
    let controlWinters = 0;
    for (let seed = 0; seed < 5; seed += 1) {
      const m = nukeMatch({ capitalSeed: seed, nukes: { detonated: 18 } });
      const result = useTool(m, "blue", "nuke", { x: 100, y: 100 });
      if (result.error) failCtx("the 19th detonation was refused: " + result.error);
      eq("the control reached detonation 19", detonatedCount(m), 19);
      if (m.over) controlWinters += 1;
    }
    eq("a 100 per cent chance winters on every seed", controlWinters, 5);

    // The fix: detonation 20 has chance 0, so no seed may winter (the exe faults here instead).
    for (let seed = 0; seed < 20; seed += 1) {
      const m = nukeMatch({ capitalSeed: seed, nukes: { detonated: 19 } });
      const result = useTool(m, "blue", "nuke", { x: 100, y: 100 });
      if (result.error) failCtx("the 20th detonation was refused: " + result.error);
      eq("the arm reached detonation 20", detonatedCount(m), 20);
      if (m.over) failCtx("detonation 20 wintered on seed " + seed + " (the exe's divisor is zero there)");
    }
  }

  // ---- 3. resignation: each seat reads its own two lines; a live match reads none --------------
  {
    const live = ended(false, null);
    eq("a live match has no result", resultOf(live), null);
    eq("and no end lines", endLinesFor(live, "blue"), []);

    const resign = ended(true, { kind: "resignation", side: "blue" }, "red");
    const blue = endLinesFor(resign, "blue");
    const red = endLinesFor(resign, "red");
    eq("the resigner reads the resign line first", blue, [END_SENTENCES.resigned, END_SENTENCES.lost]);
    eq("the opponent reads the opponent line first", red, [END_SENTENCES.opponentResigned, END_SENTENCES.triumphed]);
    eq("the resign line is the archive's literal", blue[0], "We resigned");
    eq("the opponent line is the archive's literal", red[0], "Opponent resigned");

    const won = ended(true, { kind: "capitals", siteId: 35, name: "Tokyo", from: "red", round: 12 }, "blue");
    eq("a capital win carries no resign line", endLinesFor(won, "blue"), [END_SENTENCES.triumphed]);
    eq("and the loser reads only the loss", endLinesFor(won, "red"), [END_SENTENCES.lost]);
  }
}
