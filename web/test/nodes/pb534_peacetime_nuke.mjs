// PB-534 node: a nuke fired during the 1986 cold war does not end the peace.
//
// The card comes from the exe, not from a guess: PB-531's two DOSBox arms (game 12676, PM 12678 s1)
// fired a nuke at 1986 peace with Begin Hostilities never pressed, and the peace clock DS:0x157E kept
// falling afterwards (7628 -> 7578 in arm A; -1 across the expiry in arm B) while the title stayed
// COLD WAR. The nuke path has no peace compare anywhere in FUN_2dfc_0d6e / 0a16 / 0c82. So in the
// remake a strike is an ORDER, not a declaration of war: `peace.active` must stay true, the window
// must keep spending, and only the Begin Hostilities press may leave the peace.
//
// What breaks if this node is removed: a launch that quietly flips peace off (or clears the window)
// would give the player a war without the press, and the War panel would tell both seats a story the
// board did not go through. The counter is the discriminator: after a strike, `units` must be exactly
// what it was, and the beats after it must keep taking units away at the config rate.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boardPayload, TERRAIN } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { priceOf, resetRules, rules } from "../../server/rules.mjs";
import { useTool } from "../../server/late.mjs";
import { PEACE_NOT_ELAPSED, peaceOf, resumeWar, stepPeace } from "../../server/peace.mjs";
import { blastDist2, cellCountry, homeCountriesOf, killRadius, shieldedCapital, wastelandCells } from "../../server/nukestrike.mjs";
import { assertShippedNukesArmed } from "./_nuke_default.mjs";

export const name = "pb534_peacetime_nuke";

const WATER = new Set(["ocean", "docks", "shallows"]);

function fail(message) {
  throw new Error(message);
}

function must(ok, message) {
  if (!ok) fail(message);
}

// The shipped file keeps nukes off for the fixture's own reasons; a test that fires one turns the
// block on and puts the file back. The peace window is patched in the SAME config because the suite's
// own config clears `peace.mandatoryUnits` (run.mjs) so its socket legs do not wait two minutes - a
// node that wants a live counter has to arm one itself, and 1986's own seed is the honest one.
function withTestConfig() {
  const custom = JSON.parse(JSON.stringify(rules()));
  custom.nukes = { ...(custom.nukes || {}), enabled: true };
  custom.peace = { ...(custom.peace || {}), mandatoryUnits: { 1986: 7646 } };
  const dir = mkdtempSync(path.join(tmpdir(), "pb534-"));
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

function terrainAt(grid, x, y) {
  return TERRAIN[grid[Number(y) * 320 + ((Number(x) % 320) + 320) % 320]];
}

function fixture() {
  const payload = boardPayload();
  const match = openMatch("1986", payload.sites, {});
  match.clock = "running";
  match.round = 4;
  match.over = false;
  match.sides = { blue: { cash: 500000 }, red: { cash: 500000 } };
  match.pieces = [];
  match.satellites = [];
  return { match, payload };
}

// A land cell in a country, outside Blue's own home country and outside every capital's shield: the
// same predicate PB-230 uses, scanned from the board so a board change moves the target with it.
function pickTarget(match, payload) {
  const home = homeCountriesOf(match, "blue") || new Set();
  const dist2 = blastDist2() ?? 8;
  for (let y = 3; y < 136 - 3; y += 1) {
    for (let x = 3; x < 320 - 3; x += 1) {
      const t = terrainAt(payload.cells, x, y);
      if (!t || WATER.has(t)) continue;
      if (shieldedCapital(match, { x, y })) continue;
      const here = cellCountry(match, x, y);
      if (!here || here.country === null) continue;
      if (home.has(here.country)) continue;
      if (wastelandCells(match, { x, y }, dist2).length < 18) continue;
      return { x, y, terrain: t, country: here.country };
    }
  }
  return null;
}

export async function run(ctx) {
  assertShippedNukesArmed();
  const restore = withTestConfig();
  try {
    let match;
    let payload;
    try {
      ({ match, payload } = fixture());
      must(Boolean(payload && payload.cells), "the board has no terrain grid");
    } catch (err) {
      ctx.skip("no extracted board on this host (set OPENCHQ_DATA / OPENCHQ_EXTRACT)");
      return;
    }

    // ---- the fixture really is a cold war with a live window -----------------------------------
    const opening = peaceOf(match);
    must(opening && opening.active === true, "the 1986 fixture does not open at peace: " + JSON.stringify(opening));
    must(opening.coldWar === true, "the opening peace is not the cold war: " + JSON.stringify(opening));
    must(opening.units > 0, "the opening peace window carries no units: " + JSON.stringify(opening));
    must(opening.canResume === false, "the opening window already reads ready to resume: " + JSON.stringify(opening));
    const unitsBefore = opening.units;

    // ---- one legal strike during that peace -----------------------------------------------------
    const target = pickTarget(match, payload);
    must(Boolean(target), "no legal nuke target (land, in a country, outside home and the capital shield) on this board");
    const before = { over: Boolean(match.over), peak: Number(match.round) };
    const fired = useTool(match, "blue", "nuke", { x: target.x, y: target.y });
    must(!fired.error, "a legal peacetime nuke was refused: " + JSON.stringify(fired));
    const strike = (fired.events || []).find((event) => event.type === "nuke");
    must(Boolean(strike), "the accepted launch carried no nuke event: " + JSON.stringify(fired.events && fired.events.map((e) => e.type)));
    must(Number(strike.radius) === killRadius(), "the strike's manual count is not the config's: " + strike.radius);
    must(Number(strike.blastDist2) === blastDist2(), "the strike's shape is not the config's: " + strike.blastDist2);
    must(Number(strike.cost) === Number(priceOf("nuke")),
      "the strike did not charge the nuke's own price: " + strike.cost + " vs " + priceOf("nuke"));

    // ---- the peace is untouched by it -----------------------------------------------------------
    const after = peaceOf(match);
    must(after && after.active === true,
      "A NUKE ENDED THE PEACE: peace.active went " + opening.active + " -> " + (after && after.active));
    must(after.brokenBy === null && after.by === null,
      "the strike named a seat as having broken or made the peace: " + JSON.stringify(after));
    must(after.coldWar === true, "the strike turned the cold war into something else: " + JSON.stringify(after));
    must(Number(after.units) === Number(unitsBefore),
      "the strike spent the peace window: units " + unitsBefore + " -> " + after.units);
    must(after.canResume === false, "after the strike the window reads ready to resume: " + JSON.stringify(after));
    must(Boolean(match.over) === before.over, "the strike moved the match's over flag: " + before.over + " -> " + match.over);
    must(Number(match.round) === before.peak, "the strike moved the round: " + before.peak + " -> " + match.round);

    // ---- Begin Hostilities is still the only door -----------------------------------------------
    const refused = resumeWar(match, "blue", match.round);
    must(Boolean(refused && refused.error), "Begin Hostilities was accepted while the window still held units");
    must(String(refused.error).startsWith(PEACE_NOT_ELAPSED),
      "the press was refused, but not with the window's sentence: " + refused.error);
    must(Number(refused.remainingUnits) === Number(unitsBefore),
      "the refusal's remaining units disagree with the window: " + refused.remainingUnits + " vs " + unitsBefore);
    must(peaceOf(match).active === true, "a REFUSED press left the peace anyway");

    // ---- and the counter keeps falling, at the config's rate ------------------------------------
    const rate = Number(rules().peace.unitsPerSecond);
    must(Number.isFinite(rate) && rate > 0, "config peace.unitsPerSecond is not a usable rate: " + rate);
    let now = 1000;
    stepPeace(match, now, true);           // first beat stamps the clock, spends nothing
    must(Number(peaceOf(match).units) === Number(unitsBefore),
      "the first beat spent units it should only have stamped");
    const samples = [];
    let beats = 0;
    while (Number(peaceOf(match).units) > 0 && beats < 400) {
      now += 1000;
      stepPeace(match, now, true);
      beats += 1;
      const seen = peaceOf(match);
      must(seen.active === true, "the peace fell during beat " + beats + ": " + JSON.stringify(seen));
      const last = samples.length ? samples[samples.length - 1] : unitsBefore;
      must(Number(seen.units) <= Number(last),
        "the window rose during beat " + beats + ": " + last + " -> " + seen.units);
      samples.push(Number(seen.units));
    }
    const drained = peaceOf(match);
    must(Number(drained.units) === 0, "the window did not reach zero in " + beats + " one-second beats: " + drained.units);
    must(drained.active === true, "the peace fell when its counter reached zero - zero is not a war");
    const spent = unitsBefore - 0;
    const expected = rate * beats;
    must(Math.abs(spent - expected) / Math.max(1, expected) < 0.02,
      "the window spent " + spent + " units over " + beats + " beats, not the config's " + rate + "/s");

    // ---- only the press leaves the peace --------------------------------------------------------
    const pressed = resumeWar(match, "blue", match.round);
    must(Boolean(pressed && pressed.ok), "Begin Hostilities was refused after the window was spent: " + JSON.stringify(pressed));
    must(peaceOf(match).active === false, "the accepted press did not leave the peace: " + JSON.stringify(peaceOf(match)));
    must(peaceOf(match).brokenBy === "blue", "the press did not record who broke the peace: " + JSON.stringify(peaceOf(match)));

    console.log("pb534_peacetime_nuke: a strike at 1986 peace leaves peace.active true, spends 0 of the window, the counter keeps falling at config rate, and only Begin Hostilities opens the war");
  } finally {
    restore();
  }
}
