// Node pin: PB-854 - the purse chip (Ctrl+V / click) and the Economy dialogue's Opponent view
// tell ONE oil story from ONE wire frame: the same figures in the eras that spend a reserve,
// silence on BOTH surfaces in the free eras, and the opponent's balance ??? on the dialogue
// while the chip carries no cash figure at all.
//
// Verified against the manual FIRST (PM 17423, verify-first vs docs/re/):
//   * p.11 l.280-281: "Select the Alternate Function for Monitor One, and you'll see a similar
//     readout for your enemy's oil." - ONE readout, two doors: the chip (Monitor Four's
//     alternate, p.27 l.844-845, DS:0xe184 = 5) and the dialogue's Opponent view must never
//     tell different stories about the same budget.
//   * p.17 l.482: "Monitor One shows you your oil status, in games that use oil." - a free era's
//     scenario shows nothing, on EITHER door (PB-365/PB-812's boundary, here as a PARITY arm).
//   * p.17 l.498 / p.27 l.838: the opponent's available funds are secret - the dialogue prints
//     ??? (PB-152), and the chip has no code path that could print a figure (PB-180). Both
//     surfaces are graded against the same planted sentinels.
//
// What the existing pins already hold, and what this one adds (verify-first, PM 17423):
//   * pb850_opponent_oil: the DIALOGUE side (foeOilRow's row, the model leg, the wire's
//     seat.foeOil = the server's oilReadout) and the dialogue's cash secrecy.
//   * pb365_purse_oil_eras: the CHIP side's era gate - the shape of the clause and its absence
//     in free eras - but NOT that the foe-mode figures are the FOE's figures.
//   * pb369_purse_hint: the hint's wording. pb180_purse_summary: the summary's shape.
//     pb812_free_era_oil: the view's free-era silence. pb304_layouts: the sandbox, not oil.
//   * PB-854 grades what nothing else grades: the TWO TRIGGERS AGAINST EACH OTHER. A mutant
//     that swaps one producer's source (foeOilRow reads the player's own oil, or the chip's
//     foe mode reads seat.oil) leaves pb850 green AND pb365 green - each side still agrees
//     with its own wire - while the player is shown two different budgets. Arm (b)'s fixture
//     is deliberately asymmetric (pb365's room: blue 600 in / 850 out / 4000 held, red 400 /
//     500 / 1200) so the swap is always visible.
//
// Arms (the letter is the mutant battery's contract):
//   (a) every config oil era (eras table minus resources.fuel.freeEras, never a name written
//       here), on the REAL wire frame (warMatch + seedOwners + forSeat): the chip's foe clause
//       and the dialogue's row both exist, and the figures extracted from the two painted
//       strings - and from the wire's own foeOil - are the SAME tuple (in/need/out/held/cap).
//   (b) the asymmetric fixture, 1986: the chip's own and foe tuples DIFFER (the precondition
//       that makes a source-swap mutant visible), then the same parity holds.
//   (c) every config free era: the wire still carries the flagged readout (pb366's boundary),
//       the chip prints no oil words in EITHER mode (pb365's boundary), the dialogue's row is
//       null - both doors silent, agreed.
//   (d) cash secrecy, both era families, one frame: the planted sentinels survive nowhere in
//       the chip's strings, the summary parts, or the dialogue model - and the page literally
//       draws the dialogue's opponent balance as "???".
//   (e) the trigger's shape: Ctrl+V routes to toggleOilAlternate ahead of the paste gesture,
//       the toggle flips the flag and repaints #purseChip, and the chip's long string is built
//       with the flag - the functions above are only half the door if the key never reaches them.
//
// What breaks if this is removed: the two doors drift (one shows the player's own budget
// labelled as the foe's, the other shows the real one), a free era starts printing on one door
// only, or a cash figure reaches one surface while the other keeps the secret.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatBillions, formatWholeBillions, purseText, purseSummaryParts } from "../../public/command.mjs";
import { economyModel, foeOilRow } from "../../public/dialogs.mjs";
import { openMatch } from "../../server/match.mjs";
import { matchSites } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { oilSpec } from "../../server/resources.mjs";

export const name = "pb854_purse_oil_parity";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function fail(message) {
  throw new Error("node test pb854_purse_oil_parity: " + message);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) fail(label + ": got " + a + ", want " + b);
}

function must(cond, label) {
  if (!cond) fail(label);
}

// Values no other field in the payload could carry by accident (pb850's sentinels, same values:
// a leak here is the same boundary pb850 grades on the dialogue side, re-graded across BOTH doors).
const RED_CASH = 987654321;
const BLUE_CASH = 123456789;

// A war frame at a settled round, the way pb850 grades the wire: no peace clock, round past the
// setup frame, so the readout is the per-round recompute and not the opening roster.
function warMatch(era) {
  const match = openMatch(era, matchSites(era));
  seedOwners(match);
  match.peace = null;
  match.round = 4;
  return match;
}

// The asymmetric fixture, pb365's room verbatim: 3 wells at 200 = 600 in, 13 cities at 50 plus
// the 200 base = 850 out, 4000 held for blue; 2 wells / 6 cities / 1200 for red. Own and foe can
// never be confused, so a producer that reads the wrong seat's budget is caught.
function fixtureRoom(era) {
  const match = openMatch(era, []);
  match.sites = [];
  match.pieces = [];
  match.round = 4;
  match.clock = "running";
  match.peace = null;
  let id = 100;
  const add = (owner, wells, cities, held) => {
    for (let i = 0; i < wells; i += 1) {
      match.sites.push({ id: id += 1, name: "well " + id, kind: "facility", type: 5, owner, x: 10 + i, y: 10 });
    }
    for (let i = 0; i < cities; i += 1) {
      match.sites.push({ id: id += 1, name: "city " + id, kind: "city", type: 4, owner, x: 20 + (i % 20), y: 30 + Math.floor(i / 20) });
    }
    match.sides[owner].resources = { fuel: { held, dry: false } };
    match.sides[owner].fuel = held;
    match.sides[owner].dry = false;
  };
  add("blue", 3, 13, 4000);
  add("red", 2, 6, 1200);
  return match;
}

// The chip's clause, as command.mjs oilText paints it: "foe oil in X[ / need D] / out Y /
// reserve H[ of C][ OIL SHORT]" (the own-mode label is "oil"). Groups: 1 in, 3 need, 4 out,
// 5 held, 6 cap (the need wrapper is group 2, the " of " wrapper is non-capturing).
const CHIP_FOE = /foe oil in (\d+)( \/ need (\d+))? \/ out (\d+) \/ reserve (\d+)(?: of (\d+))?(?: OIL SHORT)?/;
const CHIP_OWN = /(?:^| · )oil in (\d+)( \/ need (\d+))? \/ out (\d+) \/ reserve (\d+)(?: of (\d+))?/;

// The dialogue's row, as dialogs.mjs oilLine paints it through foeOilRow (the "oil: " prefix the
// label already carries is gone): "H[ of C] held · In X[ / need D] / Out Y a round[ · short][ · dry]".
const ROW = /^(\d+)(?: of (\d+))? held · In (\d+)( \/ need (\d+))? \/ Out (\d+) a round(?: · short)?(?: · dry)?$/;

const chipFigs = (m) => ({
  in: Number(m[1]),
  need: m[3] === undefined ? null : Number(m[3]),
  out: Number(m[4]),
  held: Number(m[5]),
  cap: m[6] === undefined ? null : Number(m[6]),
});

const rowFigs = (m) => ({
  in: Number(m[3]),
  need: m[5] === undefined ? null : Number(m[5]),
  out: Number(m[6]),
  held: Number(m[1]),
  cap: m[2] === undefined ? null : Number(m[2]),
});

// The wire's own figures, read the way the two producers read them: need only where the server
// says unmet AND carries a finite demand; cap only where it is a finite number.
const wireFigs = (o) => ({
  in: o.in,
  need: o.unmet === true && Number.isFinite(Number(o.demand)) ? Number(o.demand) : null,
  out: o.out,
  held: o.held,
  cap: Number.isFinite(Number(o.cap)) ? Number(o.cap) : null,
});

function bothDoors(era, seat, view, label) {
  const model = economyModel({
    you: "blue", sites: view.sites, seat, pieces: view.pieces, opponent: view.opponent,
  });
  const chip = purseText(seat, true);
  const row = foeOilRow(model);
  const mChip = chip.match(CHIP_FOE);
  must(mChip, label + ": the chip's foe mode prints no oil clause - " + JSON.stringify(chip));
  must(row && typeof row === "object", label + ": the dialogue's Opponent view draws no oil row");
  eq(label + ": the row is labelled", row.label, "Opponent oil");
  const mRow = String(row.value).match(ROW);
  must(mRow, label + ": the row does not read as the oil budget - " + JSON.stringify(row.value));
  const chipTuple = chipFigs(mChip);
  const rowTuple = rowFigs(mRow);
  const wireTuple = wireFigs(seat.foeOil);
  // THE parity: one frame, two doors, one story. The strings differ by design (the chip shouts,
  // the dialogue is a ledger); the FIGURES may not.
  eq(label + ": the chip's figures are the dialogue's figures", chipTuple, rowTuple);
  eq(label + ": the dialogue's figures are the wire's foeOil", rowTuple, wireTuple);
  return { chip, row, chipTuple };
}

export async function run() {
  const spec = oilSpec();
  if (!spec || !Array.isArray(spec.freeEras)) fail("config carries no oil spec with freeEras");
  const freeEras = spec.freeEras.map(String);
  if (!freeEras.length) fail("the free-era list is empty; the omission arm would be vacuous");
  const table = JSON.parse(readFileSync(path.join(root, "web", "data", "eras.json"), "utf8"));
  const known = Object.keys((table && table.eras) || {});
  const oilEras = known.filter((era) => !freeEras.includes(era));
  if (!oilEras.length) fail("no era outside freeEras; the figures arm would be vacuous");
  // Precondition, not the rule: the shipped main era is one of the figures arms (pb365/pb850),
  // and it is the fixture era of arm (b) - one literal, so the battery's M-0 can hold the pin to it.
  const FIXTURE_ERA = "1986";
  if (!oilEras.includes(FIXTURE_ERA)) fail(FIXTURE_ERA + " no longer spends a reserve, so the contrast arm is not graded here");

  // ---- (a)+(c)+(d) every era, on the real wire frame -----------------------------------------
  for (const era of [...oilEras, ...freeEras]) {
    const usesOil = oilEras.includes(era);
    const match = warMatch(era);
    match.sides.blue.cash = BLUE_CASH;
    match.sides.red.cash = RED_CASH;
    const view = forSeat(match, "blue");
    const seat = view.seat;
    const wire = seat && seat.foeOil;
    must(wire && typeof wire === "object", era + ": the wire carries no foeOil row");
    for (const key of ["in", "out", "held"]) {
      must(Number.isFinite(Number(wire[key])),
        era + ": the wire's foe " + key + " is not a finite figure, so every arm below would be vacuous");
    }

    // (d) the sentinels first, on BOTH doors, from this one frame.
    const model = economyModel({
      you: "blue", sites: view.sites, seat, pieces: view.pieces, opponent: view.opponent,
    });
    const chipFoe = purseText(seat, true);
    const chipOwn = purseText(seat, false);
    const summaries = [
      purseSummaryParts(seat, null),
      purseSummaryParts(seat, view.opponent && view.opponent.income ? view.opponent.income : null),
    ].map((p) => (p.cash + " " + p.income).trim());
    // The chip paints cash in billions, so a leaked purse can arrive formatted ("987654.321b",
    // "987654b") instead of raw - every rendering of the sentinel is a leak. The whole-billions
    // leg carries its "b" the way purseSummaryParts draws it, so no bare digit run is checked.
    const redRenderings = [String(RED_CASH), formatBillions(RED_CASH), formatWholeBillions(RED_CASH) + "b"]
      .filter((s) => typeof s === "string" && s.length);
    const surfaces = { chipFoe, chipOwn, model: JSON.stringify(model) };
    for (const [label, s] of summaries.entries()) surfaces["summary" + label] = s;
    for (const [door, text] of Object.entries(surfaces)) {
      for (const rendering of redRenderings) {
        must(!String(text).includes(rendering),
          "(d) " + era + ": the opponent's purse reached the " + door + " as " + rendering + " - " + JSON.stringify(text).slice(0, 160));
      }
    }

    if (!usesOil) {
      // ---- (c) the free eras: BOTH doors silent, on the wire's own flag ----------------------
      eq("(c) " + era + ": the wire's foe readout says uses false", wire.uses, false);
      must(model.foeOil && model.foeOil.uses === false,
        "(c) " + era + ": the model must carry the flagged leg, not a grown one");
      must(!/foe oil/i.test(chipFoe) && !/reserve/i.test(chipFoe),
        "(c) " + era + ": the chip's foe mode prints oil figures in a free era - " + JSON.stringify(chipFoe));
      must(!/\boil\b/i.test(chipOwn) && !/reserve/i.test(chipOwn),
        "(c) " + era + ": the chip's own mode prints oil figures in a free era - " + JSON.stringify(chipOwn));
      // The rest of the purse still draws, so "nothing printed" is not the reason the arm passes.
      must(/pool/i.test(chipFoe), "(c) " + era + ": the chip lost even the pool line - " + JSON.stringify(chipFoe));
      eq("(c) " + era + ": the dialogue's Opponent view omits the oil row", foeOilRow(model), null);
      continue;
    }

    // ---- (a) the oil eras: the two doors and the wire agree ----------------------------------
    const doors = bothDoors(era, seat, view, "(a) " + era);
    must(!doors.row.value.includes(String(RED_CASH)), "(d) " + era + ": the row carries the red purse");
  }

  // ---- (b) the asymmetric fixture: the swap is visible, then the parity holds ------------------
  {
    const match = fixtureRoom(FIXTURE_ERA);
    const view = forSeat(match, "blue");
    const seat = view.seat;
    const chipOwn = purseText(seat, false);
    const mOwn = chipOwn.match(CHIP_OWN);
    must(mOwn, "(b) the fixture's own mode prints no oil clause - " + JSON.stringify(chipOwn));
    const ownTuple = chipFigs(mOwn);
    const doors = bothDoors(FIXTURE_ERA + " fixture", seat, view, "(b)");
    must(JSON.stringify(ownTuple) !== JSON.stringify(doors.chipTuple),
      "(b) the fixture's own and foe budgets are the same figures, so a source-swap mutant would be invisible");
    eq("(b) the fixture's foe clause is the RED budget", doors.chipTuple.in, 400);
    eq("(b) the fixture's own clause is the BLUE budget", ownTuple.in, 600);
  }

  // ---- (e) the trigger's shape: the key reaches the functions, the flag reaches the paint ------
  const app = readFileSync(path.join(root, "web", "public", "app.js"), "utf8");
  const ctrlV = app.indexOf('if (event.ctrlKey && !event.altKey && !event.metaKey && (event.key === "v" || event.key === "V")) {');
  must(ctrlV >= 0, "(e) app.js: Ctrl+V is not routed ahead of the paste gesture");
  const branch = app.slice(ctrlV, ctrlV + 220);
  must(/preventDefault\(\)/.test(branch) && /toggleOilAlternate\(\)/.test(branch),
    "(e) app.js: the Ctrl+V branch does not swallow the paste and flip the alternate");
  const toggle = app.slice(app.indexOf("function toggleOilAlternate"), app.indexOf("function toggleOilAlternate") + 300);
  must(/oilFoe = !oilFoe/.test(toggle) && /getElementById\("purseChip"\)/.test(toggle) && /paintPurse\(/.test(toggle),
    "(e) app.js: the toggle does not flip the flag and repaint the chip");
  must(app.includes('const full = seat ? purseText(seat, oilFoe) : "";'),
    "(e) app.js: the chip's long string is not built with the alternate flag");
  must(app.includes('el.setAttribute("data-oil-side", oilFoe ? "foe" : "own");'),
    "(e) app.js: the chip does not name which side it is showing");
  // The dialogue's ??? is drawn, not implied (pb152's boundary, on the door this pin parity-checks).
  must(app.includes('definition(foe, "Opponent balance", "???")'),
    "(e) app.js: the dialogue does not draw the opponent's balance as ???");
  // This pin grades BOTH producers: an import that quietly drops one side makes the parity arms
  // vacuous, so the imports are part of the contract.
  const pin = readFileSync(path.join(root, "web", "test", "nodes", "pb854_purse_oil_parity.mjs"), "utf8");
  must(/import \{[^}]*\bpurseText\b[^}]*\} from "\.\.\/\.\.\/public\/command\.mjs";/.test(pin)
    && /import \{ economyModel, foeOilRow \} from "\.\.\/\.\.\/public\/dialogs\.mjs";/.test(pin),
    "(e) the pin does not import both doors' producers");
}