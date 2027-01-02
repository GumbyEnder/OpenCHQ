// PB-1099 — peacetime unit placement legality: one served-path characterization.
//
// What fails if this is removed:
//   - the peace-vs-war placement rule stops being pinned: a product change to the mask's peace
//     branch (placement.mjs peaceGroundCells arm) or to the wartime site loop could move which
//     cells accept a tank at 1986 cold-war peace vs 1942 war, and nothing in the suite would
//     say so
//   - the AC3 mutant class (force-the-war-rule-in-peace / force-the-peace-rule-in-war) would
//     have no served path to redden: the battery pb1099_peace_placement_mutants.py grades this
//     pin's arms
//   - the highlight story (what the client paints) would rest on lobby.mjs's placementOp alone,
//     with no leg pinning the mask bytes the page actually draws
//
// The path (measured at base 18a2b3d, PB-1092 tip; evidence
// /mnt/nas/host-ops/openchq/pb1099/ac1-census.md + the probe stdouts):
//   1986 opens at peace (openingPeace seeds coldWar; the window's size is config-seeded -
//   7646 units under the shipped config - and the suite config clears mandatoryUnits per
//   PB-507, so the pin grades the STRUCTURAL state and records units, never pins them);
//   1942 opens at war (peace null).
//   The served buy path is economy.buy -> placement.canPlace -> placement.placementMask; the
//   client highlight is lobby.mjs placementOp sending placementMask's bytes (the page paints
//   exactly what the server decides, lobby.mjs:1990).
//
//   Rows, tank buys, one fresh match per row:
//     a  own city          1986 Reykjavik (133,14) / 1942 the same (first unoccupied blue city)
//     b  own base          SYNTHETIC: the shipped world has NO base-kind site in any era
//                          (world census: city/capital/dock/facility/oilfield only), so the base
//                          row measures a base-kind site added to the match, clearly labelled.
//     c  open land inside a friendly country   held-region ink, outside every footprint
//     d  open land outside                      ink is not blue
//
//   1986 (peace):  a ACCEPT -20000 byte1 | b ACCEPT -20000 byte1 | c ACCEPT -20000 byte1
//                  | d REFUSED 0 byte0 "that ground is neutral" + p.31 sentence
//   1942 (war):    a ACCEPT -20000 byte1 | b ACCEPT -20000 byte1 | c REFUSED 0 byte0
//                  "that is not a friendly city or base you hold" | d REFUSED 0 byte0 same
//   Row (c) is the discriminator: friendly ink but no site footprint - accepted at peace only.
//
// The pins below are CHARACTERIZATION, not a correctness verdict: the manual's rule refs
// (l.388 "place that unit in one of your cities or bases" vs l.1050 Show Ownership friendly
// countries "to help you in placing units during peacetime") leave WHICH rule the original
// served is an open question in the card of record (a DOSBox experiment would settle it).
// This leg records what the port does at base; if the served build drifts, the marks red with
// the actual figures - that is the pin working.
//
// Arms (the battery grades the exact red set):
//   V  the verdicts: accepted/refused per row
//   C  the cost charged: cash delta per row (0 when refused)
//   H  the highlight: the mask byte at each row cell + each era's mask count/ready/unready/
//      peace flag/rule sentence - what the client paints
//   T  the refusal text family per row (none/peace-neutral/peace-enemy/peace-water/occupied/
//      not-ready/war-site/other)
//   S0 the guards: board present, era peace state as expected, every row cell structurally
//      as measured - a guard fail is immediate, never a silent pass.
//
// Standalone: node web/test/nodes/_only.mjs pb1099_peace_placement.mjs
// In-suite:   OPENCHQ_NODES_ONLY=pb1099_peace_placement.mjs node web/test/run.mjs
// The board is whatever the host has (extract or the bundled world); both grids agree on
// every cell this leg reads (measured, ac1-census.md). A board that disagrees FAILS this leg
// by name - no silent skip, so the standalone and in-suite verdicts never diverge.

import { boardPayload, matchSites } from "../../server/board.mjs";
import { openMatch } from "../../server/match.mjs";
import { buy } from "../../server/economy.mjs";
import { peaceActive } from "../../server/peace.mjs";
import { cellsHeldBy, ownerAt } from "../../server/territory.mjs";
import { placementMask, footprintCells, layerOf } from "../../server/placement.mjs";

export const name = "pb1099_peace_placement";

// The measured pins at base 18a2b3d. Recorded, not judged.
const PIN = {
  "1986": {
    // Structural peace state only. The window's SIZE is a shipped-config detail (7646 units
    // at base under the shipped config); the suite config clears peace.mandatoryUnits per
    // PB-507 (run.mjs ensureSuiteConfig), so units is recorded per era, never pinned.
    // pb507_peaceclock.mjs grades the window against the shipped config.
    peace: { active: true, coldWar: true },
    mask: {
      count: 4825, ready: 4825, unready: 0, peace: true,
      rule: "At peace a land unit may be placed on any friendly ground.",
    },
    rows: {
      a: { verdict: "accepted", delta: -20000, byte: 1, family: "none" },
      b: { verdict: "accepted", delta: -20000, byte: 1, family: "none" },
      c: { verdict: "accepted", delta: -20000, byte: 1, family: "none" },
      d: { verdict: "refused", delta: 0, byte: 0, family: "peace-neutral" },
    },
  },
  "1942": {
    peace: { active: false, coldWar: false },
    mask: {
      count: 253, ready: 253, unready: 0, peace: false,
      rule: "Land units go only on a friendly city or base.",
    },
    rows: {
      a: { verdict: "accepted", delta: -20000, byte: 1, family: "none" },
      b: { verdict: "accepted", delta: -20000, byte: 1, family: "none" },
      c: { verdict: "refused", delta: 0, byte: 0, family: "war-site" },
      d: { verdict: "refused", delta: 0, byte: 0, family: "war-site" },
    },
  },
};

const ROW_LABEL = {
  a: "row a own city",
  b: "row b own base (SYNTHETIC base-kind site)",
  c: "row c open land inside a friendly country",
  d: "row d open land outside",
};

function open(era) {
  const match = openMatch(era, matchSites(era));
  match.clock = "running";
  match.round = 0;
  return match;
}

function occupiedGround(match) {
  const set = new Set();
  for (const p of match.pieces) {
    if (!p || layerOf(p) !== "ground") continue;
    set.add(Number(p.x) + "," + Number(p.y));
  }
  return set;
}

function isLand(board, x, y) {
  const id = Number(board.cells[y * board.width + x]);
  return Number.isFinite(id) && id > 2;
}

function familyOf(res) {
  if (!res.error) return "none";
  const e = String(res.error);
  if (e.includes("Units may not be produced in or transferred to neutral or enemy territory.")) {
    return e.includes("that ground is neutral.") ? "peace-neutral"
      : e.includes("that ground is the enemy's.") ? "peace-enemy"
      : e.includes("that is water") ? "peace-water" : "peace-other";
  }
  if (e.includes("already holds a unit")) return "occupied";
  if (e.includes("isn't ready")) return "not-ready";
  if (e.includes("that is not a friendly city or base you hold")) return "war-site";
  return "other";
}

export async function run(ctx) {
  const fail = typeof ctx.fail === "function" ? ctx.fail : (message) => { throw new Error(message); };

  // ---- the board guard: fail by name, never skip ----------------------------------------
  const board = boardPayload();
  if (!board || !board.cells || !board.cells.length) {
    fail("S0: no board on this host (neither extract nor bundled world) - the pin cannot grade");
  }

  const reds = [];
  const rowsOut = [];
  const mark = (arm, label, ok, detail) => {
    if (!ok) reds.push(arm + ": " + label + " — " + detail);
  };

  for (const era of ["1986", "1942"]) {
    const pin = PIN[era];

    // ---- S0 guards: the era state and the row cells must be structurally as measured ----
    const probe = open(era);
    const active = peaceActive(probe);
    const units = probe.peace ? Number(probe.peace.units) : null;
    const coldWar = Boolean(probe.peace && probe.peace.coldWar === true);
    if (active !== pin.peace.active || coldWar !== pin.peace.coldWar) {
      fail("S0: " + era + " peace state drifted: active=" + active + " coldWar=" + coldWar
        + " (want " + JSON.stringify(pin.peace) + ") - re-measure the card");
    }
    // The measured peace state goes on the record even when green (units included).
    console.log("pb1099 " + era + " peace state active=" + active + " coldWar=" + coldWar
      + " units=" + units + " (window size is config-seeded, PB-507)");

    const taken = occupiedGround(probe);
    const footprintUnion = new Set();
    for (const site of probe.sites) {
      if (!site) continue;
      for (const [x, y] of footprintCells(site, board)) footprintUnion.add(x + "," + y);
    }
    const blueFootprint = new Set();
    for (const site of probe.sites) {
      if (!site || site.owner !== "blue") continue;
      for (const [x, y] of footprintCells(site, board)) blueFootprint.add(x + "," + y);
    }

    // (a) first blue city (match order) whose own cell is unoccupied
    const citySite = probe.sites.find((s) => s && s.owner === "blue" && s.kind === "city"
      && !taken.has(s.x + "," + s.y));
    if (!citySite) fail("S0: " + era + " has no unoccupied blue city - the pin cannot grade");

    // (c) first held cell row-major that is land, outside the blue footprint union, unoccupied
    let cCell = null;
    const held = cellsHeldBy(probe, "blue").map(([x, y]) => [Number(x), Number(y)])
      .sort((p, q) => (p[1] - q[1]) || (p[0] - q[0]));
    for (const [x, y] of held) {
      if (!isLand(board, x, y)) continue;
      if (blueFootprint.has(x + "," + y)) continue;
      if (taken.has(x + "," + y)) continue;
      cCell = { x, y };
      break;
    }
    if (!cCell) fail("S0: " + era + " holds no open land cell outside its footprints - the pin cannot grade");
    if (ownerAt(probe, cCell.x, cCell.y) !== "blue") {
      fail("S0: " + era + " row (c) cell (" + cCell.x + "," + cCell.y + ") lost its blue ink");
    }

    // (d) first row-major land cell whose ink is not blue, outside the blue footprint, unoccupied
    let dCell = null;
    outerD:
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        if (!isLand(board, x, y)) continue;
        if (ownerAt(probe, x, y) === "blue") continue;
        if (blueFootprint.has(x + "," + y)) continue;
        if (taken.has(x + "," + y)) continue;
        dCell = { x, y };
        break outerD;
      }
    }
    if (!dCell) fail("S0: " + era + " has no non-blue open land cell - the pin cannot grade");

    // (b) SYNTHETIC base: first land cell row-major (inset 2), unoccupied, outside every
    //     footprint, >= 3 cells from every site and from the c/d cells - the rows never share
    //     a cell. The shipped world has NO base-kind site (world census, ac1-census.md), so
    //     this row measures the base branch of the rule on a site the test adds.
    const synthOk = (x, y) => {
      if (!isLand(board, x, y)) return false;
      if (taken.has(x + "," + y)) return false;
      if (footprintUnion.has(x + "," + y)) return false;
      for (const s of probe.sites) {
        if (!s) continue;
        if (Math.max(Math.abs(Number(s.x) - x), Math.abs(Number(s.y) - y)) < 3) return false;
      }
      for (const cell of [cCell, dCell]) {
        if (cell && Math.max(Math.abs(cell.x - x), Math.abs(cell.y - y)) < 3) return false;
      }
      return true;
    };
    let synth = null;
    outerB:
    for (let y = 2; y < board.height - 2; y++) {
      for (let x = 2; x < board.width - 2; x++) {
        if (synthOk(x, y)) { synth = { x, y }; break outerB; }
      }
    }
    if (!synth) fail("S0: " + era + " found no cell for the synthetic base - the pin cannot grade");

    const cells = { a: { x: citySite.x, y: citySite.y }, b: synth, c: cCell, d: dCell };

    // ---- the mask record: what the client highlight draws in this era --------------------
    const mask = placementMask(probe, "blue", "tank", board);
    if (mask.error) fail("S0: " + era + " tank mask errored: " + mask.error);
    mark("H", era + " mask count", mask.count === pin.mask.count,
      "count=" + mask.count + " (want " + pin.mask.count + ")");
    mark("H", era + " mask ready/unready",
      mask.ready === pin.mask.ready && mask.unready === pin.mask.unready,
      "ready=" + mask.ready + " unready=" + mask.unready
      + " (want " + pin.mask.ready + "/" + pin.mask.unready + ")");
    mark("H", era + " mask peace flag", (mask.peace === true) === pin.mask.peace,
      "peace=" + (mask.peace === true) + " (want " + pin.mask.peace + ")");
    mark("H", era + " mask rule sentence", mask.rule === pin.mask.rule,
      JSON.stringify(mask.rule) + " (want " + JSON.stringify(pin.mask.rule) + ")");

    // ---- the buy rows: one fresh match per row -------------------------------------------
    for (const key of ["a", "b", "c", "d"]) {
      const { x, y } = cells[key];
      const m = open(era);
      if (key === "b") {
        m.sites.push({ id: 9001, name: "PB1099 Synthetic Base", x, y, country_id: 0, kind: "base", owner: "blue" });
      }
      const cashBefore = m.sides.blue.cash;
      const mk = placementMask(m, "blue", "tank", board);
      const byte = mk.error ? "ERR" : mk.mask[y * mk.width + x];
      const res = buy(m, "blue", "tank", x, y, board);
      const delta = m.sides.blue.cash - cashBefore;
      const verdict = res.error ? "refused" : "accepted";
      const family = familyOf(res);
      const want = pin.rows[key];
      mark("V", era + " " + ROW_LABEL[key], verdict === want.verdict,
        verdict + (res.error ? " (" + res.error + ")" : "") + " (want " + want.verdict + ")");
      mark("C", era + " " + ROW_LABEL[key] + " cost", delta === want.delta,
        "cash delta=" + delta + " (want " + want.delta + ")");
      mark("H", era + " " + ROW_LABEL[key] + " mask byte", byte === want.byte,
        "byte=" + byte + " (want " + want.byte + ")");
      mark("T", era + " " + ROW_LABEL[key] + " refusal family", family === want.family,
        family + " (want " + want.family + ")");
      rowsOut.push({
        era, key, label: ROW_LABEL[key], x, y, byte, verdict, delta, family,
        piece: res.piece ? res.piece.x + "," + res.piece.y : null,
        readiness: res.readiness ? JSON.stringify(res.readiness) : null,
        text: res.error || null,
      });
    }
  }

  // The measurements go on the record even when green: the suite captures this stdout, and
  // the census doc cites it.
  for (const r of rowsOut) {
    console.log("pb1099 " + r.era + " " + r.label + " @(" + r.x + "," + r.y + ") byte=" + r.byte
      + " " + r.verdict + (r.text ? " text=" + JSON.stringify(r.text) : "")
      + " delta=" + r.delta + " family=" + r.family
      + (r.piece ? " piece@" + r.piece : "") + (r.readiness ? " readiness=" + r.readiness : ""));
  }

  if (reds.length) fail(reds.join(" | "));
}