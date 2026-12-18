// Node pin: PB-850 - the Economy dialogue's Opponent view carries the OPPONENT's oil budget in the
// eras that spend one, omits it entirely in the free eras, and the opponent's cash never rides along.
//
// Verified against the manual FIRST (PM 17365, verify-first vs docs/re/):
//   * p.11 l.280-281: "Select the Alternate Function for Monitor One, and you'll see a similar
//     readout for your enemy's oil." - SIMILAR: the same readout in the same format, not a summary.
//   * p.17 l.482: "Monitor One shows you your oil status, in games that use oil. Selecting the
//     Alternate Function for Monitor One displays your opponent's oil situation." - "in games that
//     use oil": a free era's scenario shows nothing, on EITHER side.
//   * p.27 l.844-845: the Alternate Function toggles between your oil situation and the opponent's.
//   * p.17 l.498 / p.27 l.838: the opponent's available funds are secret - balance stays ???
//     (PB-152/PB-367), and this pin grades the dialog surface of that same boundary.
//   * docs/re/ECONOMY.md (T-033): the seat carries `oil` AND `foeOil` - the opponent's row has been
//     on the wire since f9b8994, numbers only, "public information in the original". The wire is
//     NOT re-cut here: pb366_oil_crunch pins that a free era still carries the readout with
//     uses=false so warnings can name the flow. What PB-850 grades is the DISPLAY gate and the row.
//
// Arms (the letter is the mutant battery's contract):
//   (a) every config oil era (eras table minus resources.fuel.freeEras, never a name written here):
//       the seat's foeOil IS the server's oilReadout for the other side (side + deep equality),
//       its wells/in are an independent count off the site table at the config's own per-well rate,
//       economyModel carries the same figures, and foeOilRow prints the player's OWN line format
//       (the same oilLine bytes, minus the prefix the label carries) with the wire's numbers.
//   (b) every config free era: the wire still carries the readout (pb366's boundary, re-asserted)
//       but foeOilRow is NULL - the Opponent view omits the row, agreeing with the purse chip.
//   (c) cash secrecy, both era families: sentinel purses planted on both sides survive nowhere in
//       the seat payload under ANY name, the opponent block is EXACTLY { income }, and neither the
//       model nor the row carries a cash figure.
//   (d) the shape: the row's gate is the server's own `uses` flag (never an era name in the client),
//       the page draws the row only through foeOilRow, and the note names the oil comparison.
//
// What breaks if this is removed: the Alternate Function stops being a comparison of oil (manual
// p.27), a free era starts printing oil words the purse refuses (PB-365/PB-812 regressed), or a
// renamed cash field rides the dialog's input into the paint.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { oilReadout, oilSpec } from "../../server/resources.mjs";
import { economyModel, foeOilRow, oilLine } from "../../public/dialogs.mjs";

export const name = "pb850_opponent_oil";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error("node test pb850_opponent_oil: " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": got " + a + ", want " + b);
}

function must(cond, label) {
  if (!cond) fail(label);
}

// Values no other field in the payload could carry by accident. If either survives into the
// viewer's JSON under ANY name, the opponent's purse was shipped (PB-367's rule, this surface).
const RED_CASH = 987654321;
const BLUE_CASH = 123456789;

// A war frame at a settled round, the way pb367 grades the purse: no peace clock, round past the
// setup frame, so the readout is the per-round recompute and not the opening roster.
function warMatch(era) {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  match.peace = null;
  match.round = 4;
  return match;
}

// The independent census: the foe's type-5 fields off the site table, and the In that follows from
// them at the config's own per-well rate (oilSpec.inPerWell) - pb367's realPayday pattern, counted
// from the table and the config, never a second call to the function under test.
function fieldCensus(match, side, spec) {
  let fields = 0;
  for (const site of match.sites) {
    if (!site || site.owner !== side) continue;
    if (Number(site.type) === Number(spec.oilFieldType)) fields += 1;
  }
  return { fields, in: Math.max(1, fields) * Number(spec.inPerWell) };
}

const ROW_FORMAT = /^\d+( of \d+)? held · In \d+ \/ Out \d+ a round( · short)?( · dry)?$/;

export async function run() {
  const spec = oilSpec();
  if (!spec || !Array.isArray(spec.freeEras)) fail("config carries no oil spec with freeEras");
  const freeEras = spec.freeEras.map(String);
  if (!freeEras.length) fail("the free-era list is empty; the omission arm would be vacuous");
  const table = JSON.parse(readFileSync(path.join(root, "web", "data", "eras.json"), "utf8"));
  const known = Object.keys((table && table.eras) || {});
  const oilEras = known.filter((era) => !freeEras.includes(era));
  if (!oilEras.length) fail("no era outside freeEras; the figures arm would be vacuous");
  if (!oilEras.includes("1986")) fail("1986 no longer spends a reserve, so the contrast arm is not graded here");

  for (const era of [...oilEras, ...freeEras]) {
    const match = warMatch(era);
    const usesOil = oilEras.includes(era);

    // (c) the boundary first: plant the sentinels, then read the payload. The foe's number must not
    // survive the filter under ANY name, and the opponent block keeps pb367's exact shape.
    match.sides.blue.cash = BLUE_CASH;
    match.sides.red.cash = RED_CASH;
    const view = forSeat(match, "blue");
    const wire = JSON.stringify(view);
    must(!wire.includes(String(RED_CASH)), "(c) " + era + ": the red purse survived into the blue payload");
    // The blue sentinel is the viewer's OWN purse: it must be there (the fixture planted it), and
    // only there - the arm above is the boundary.
    eq("(c) " + era + ": the blue sentinel is the viewer's own cash and nothing else carries it",
      [view.seat.cash, wire.split(String(BLUE_CASH)).length - 1], [BLUE_CASH, 1]);
    must(view.opponent && typeof view.opponent === "object", "(c) " + era + ": the seat carries no opponent block");
    eq("(c) " + era + ": the opponent block has exactly one key", Object.keys(view.opponent), ["income"]);

    const model = economyModel({
      you: "blue", sites: view.sites, seat: view.seat, pieces: view.pieces, opponent: view.opponent,
    });
    must(!JSON.stringify(model).includes(String(RED_CASH)), "(c) " + era + ": the red purse reached the dialog model");

    const row = foeOilRow(model);
    const serverFoe = oilReadout(match, "red");
    must(serverFoe && Number.isFinite(serverFoe.in) && Number.isFinite(serverFoe.out),
      "(a) " + era + ": the server's foe readout is not a real flow, so every arm below would be vacuous");

    if (!usesOil) {
      // ---- (b) the free eras: the wire carries the readout (pb366's boundary), the row is absent ----
      must(view.seat && view.seat.foeOil && typeof view.seat.foeOil === "object",
        "(b) " + era + ": the wire dropped foeOil - pb366_oil_crunch pins that a free era still carries it");
      eq("(b) " + era + ": the wire's foe readout says uses false", view.seat.foeOil.uses, false);
      must(model.foeOil && model.foeOil.uses === false,
        "(b) " + era + ": the model must carry the flagged leg, not a grown one");
      eq("(b) " + era + ": the Opponent view omits the oil row", row, null);
      must(oilLine(model.oil) === "oil: no oil use in this scenario",
        "(b) " + era + ": the player's own line must still say the scenario uses no oil (PB-162/PB-812)");
      continue;
    }

    // ---- (a) the oil eras: the wire row, the model leg, and the painted row --------------------
    const census = fieldCensus(match, "red", spec);
    must(census.fields > 0, "(a) " + era + ": red holds no type-5 fields, so the census arm proves nothing");

    // The seat carries the server's own readout FOR THE OTHER SIDE - side field and deep equality.
    // A mutant that ships the player's row, zeroes a figure, or drops the row dies here.
    eq("(a) " + era + ": the seat's foeOil is the foe's side", view.seat.foeOil.side, "red");
    eq("(a) " + era + ": the seat's foeOil is the server's oilReadout for red", view.seat.foeOil, serverFoe);
    eq("(a) " + era + ": the foe's wells are the site table's own count", view.seat.foeOil.wells, census.fields);
    eq("(a) " + era + ": the foe's In is the census at the config's per-well rate", view.seat.foeOil.in, census.in);

    // The dialog model carries the same figures, normalized - it may not recompute or round.
    must(model.foeOil && typeof model.foeOil === "object", "(a) " + era + ": the dialog model carries no foe oil leg");
    eq("(a) " + era + ": the model's foe leg is the wire's", [model.foeOil.held, model.foeOil.in, model.foeOil.out],
      [view.seat.foeOil.held, view.seat.foeOil.in, view.seat.foeOil.out]);
    eq("(a) " + era + ": the foe leg says uses true", model.foeOil.uses, true);

    // The row: the player's OWN line format (manual p.11: "a similar readout"), same bytes minus
    // the prefix the label carries, with the wire's own numbers inside it.
    must(row && typeof row === "object", "(a) " + era + ": the Opponent view draws no oil row");
    eq("(a) " + era + ": the row is labelled", row.label, "Opponent oil");
    eq("(a) " + era + ": the row is the player's line in the same format", row.value,
      oilLine(model.foeOil).replace(/^oil: /, ""));
    must(ROW_FORMAT.test(row.value), "(a) " + era + ": the row does not read as the oil budget", row.value);
    must(row.value.includes("In " + view.seat.foeOil.in) && row.value.includes("/ Out " + view.seat.foeOil.out),
      "(a) " + era + ": the row's flow is not the wire's flow", row.value);
    if (view.seat.foeOil.held !== null) {
      must(row.value.startsWith(String(view.seat.foeOil.held)), "(a) " + era + ": the row's reserve is not the wire's", row.value);
    }
    must(!row.value.includes(String(RED_CASH)), "(c) " + era + ": the row carries the red purse");
  }

  // ---- (d) the shape: the server's flag gates the client, the page draws through the pin -------
  const dialogs = readFileSync(path.join(root, "web", "public", "dialogs.mjs"), "utf8");
  const rowFn = dialogs.slice(dialogs.indexOf("export function foeOilRow"), dialogs.indexOf("export function foeOilRow") + 700);
  must(/oil\.uses !== true/.test(rowFn), "(d) dialogs.mjs: the row's gate is not the server's own uses flag");
  for (const era of [...freeEras, ...oilEras]) {
    must(!rowFn.includes('"' + era + '"'), "(d) dialogs.mjs: foeOilRow hard-codes the era " + era);
  }
  const app = readFileSync(path.join(root, "web", "public", "app.js"), "utf8");
  must(app.includes("foeOilRow(model)"), "(d) app.js: the Opponent view does not draw through foeOilRow");
  must(app.includes("if (oilRow) definition(foe, oilRow.label, oilRow.value)"),
    "(d) app.js: the row is not drawn conditionally on the gate");
  must(!app.includes('"Opponent oil"'), "(d) app.js: the label is hard-coded in the page instead of dialogs.mjs");
  must(app.includes("their income and their oil"), "(d) app.js: the comparison note does not name the oil leg");
}