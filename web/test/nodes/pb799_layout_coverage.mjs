// PB-799: layout coverage — the READER's rows equal the committed table, 1918/1942/1986.
//
// `tools/pb633_layout.py` decodes HQLAYOUT.<era><side> (army 7-byte records, then the PB-792 air
// section of 3-byte records); `web/data/dispositions.json` is the table the PORT opens from. Both have
// their own node (pb633_openings, pb792_starting_air), and pb792's file arm re-decodes the bytes in JS
// "independently of the python tool" — so until this node, NOTHING in web/test executed the reader.
// Its only executable proof was its own `--self-check`, run by hand, and that covers the ARMY of 1942
// alone (self_check filters kind != aircraft and reads only the "1942" key).
//
// This is the fence between the two, for all three eras that have a layout file:
//   (a) the reader is RUN, not re-implemented: spawnSync("python3", tools/pb633_layout.py --dir DIR
//       --era E --json), exactly like pb555_register_rows / pb739_ledger_rows do. A JS re-decode here
//       would grade PB-792's arm a second time and leave the python tool still unexecuted.
//   (b) ROW EQUALITY, ordered: side, kind, x, y. Not strength/entrenched — the layout record has no
//       entrench bit (rows_for emits kind/domain/x/y only) and 1942's dug-in flags came from the live
//       0x906 read, so a whole-row diff would red on a field the reader cannot produce.
//   (c) SHAPE: domain is derived (sea for submarine/cruiser/carrier, land for everything else,
//       aircraft included), so it is graded as an assertion on the row, not as a second input.
//   (d) THE 1942 SELF-PROOF still passes: `--self-check` rc 0 with its army-equality sentence.
//   (e) OFF A LICENSED HOST the whole node SKIPS in PB-792's own words — the layout files are not in
//       the gate's OPENCHQ_DATA extract, so the dir resolves through OPENCHQ_LAYOUT_DIR
//       (pb792_starting_air.mjs:52 is the same resolution).
//
// Red by name means the era, the side and the record index: "1986 blue row 0: table tank@157,28 vs
// reader tank@159,28". Mutants: web/test/mutants/pb799_layout_coverage_mutants.py (one 1986 blue row
// moved +2 cells, the 1986 red aircraft rows dropped, and the reader's `with_air=True` default cut).
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb799_layout_coverage";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const TOOL = path.join(root, "tools", "pb633_layout.py");
const DATA = path.join(root, "web", "data", "dispositions.json");
const LAYOUT_DIR = process.env.OPENCHQ_LAYOUT_DIR || "/mnt/nas/Projects/Command HQ/COMMAND";
const ERAS = ["1918", "1942", "1986"];
const SEA = new Set(["submarine", "cruiser", "carrier"]);

function fail(message) {
  throw new Error("node test pb799_layout_coverage: " + message);
}

function runTool(args) {
  const proc = spawnSync("python3", [TOOL, ...args], { cwd: root, encoding: "utf8" });
  if (proc.error) fail("could not run the reader (python3 " + TOOL + "): " + proc.error.message);
  return proc;
}

function readerRows(era) {
  const proc = runTool(["--dir", LAYOUT_DIR, "--era", era, "--json"]);
  if (proc.status !== 0) {
    const tail = String(proc.stderr || "").trim().split("\n").slice(-3).join(" | ");
    fail(era + ": the reader exited " + proc.status + (tail ? " — " + tail : ""));
  }
  let parsed;
  try {
    parsed = JSON.parse(proc.stdout);
  } catch {
    fail(era + ": the reader's --json did not parse: " + String(proc.stdout || "").slice(0, 160));
  }
  if (!parsed || !parsed.rows || !Array.isArray(parsed.rows.blue) || !Array.isArray(parsed.rows.red)) {
    fail(era + ": the reader's --json carries no rows.blue / rows.red");
  }
  return parsed;
}

const shape = (row) => ({
  kind: String(row && row.kind || ""),
  domain: String(row && row.domain || ""),
  x: Number(row && row.x),
  y: Number(row && row.y),
});

// (a)+(b)+(c): the row lists, ordered, side by side.
function gradeEra(ctx, sheet, era) {
  const table = sheet[era];
  if (!table || !Array.isArray(table.blue) || !Array.isArray(table.red)) {
    fail("dispositions.json carries no " + era + " table to compare against");
  }
  const reader = readerRows(era);
  const lines = [];
  for (const side of ["blue", "red"]) {
    const want = table[side].map(shape);
    const got = reader.rows[side].map(shape);
    if (want.length !== got.length) {
      const at = Math.min(want.length, got.length);
      fail("(" + era + ") " + era + " " + side + ": the table holds " + want.length
        + " rows, the reader " + got.length
        + " — first divergence at record " + at
        + (want[at] ? " (table " + want[at].kind + "@" + want[at].x + "," + want[at].y + ")" : "")
        + (got[at] ? " (reader " + got[at].kind + "@" + got[at].x + "," + got[at].y + ")" : ""));
    }
    for (let i = 0; i < want.length; i += 1) {
      const t = want[i];
      const r = got[i];
      if (t.kind !== r.kind || t.x !== r.x || t.y !== r.y) {
        fail("(" + era + ") " + era + " " + side + " row " + i + ": table "
          + t.kind + "@" + t.x + "," + t.y + " vs reader " + r.kind + "@" + r.x + "," + r.y);
      }
      if (!Number.isInteger(r.x) || !Number.isInteger(r.y)) {
        fail("(" + era + ") " + era + " " + side + " row " + i + ": reader cell is not an integer pair: "
          + r.x + "," + r.y);
      }
      const derived = SEA.has(r.kind) ? "sea" : "land";
      if (r.domain !== derived) {
        fail("(" + era + ") " + era + " " + side + " row " + i + ": reader domain " + r.domain
          + " for kind " + r.kind + ", the row shape is " + derived);
      }
      if (t.domain && t.domain !== r.domain) {
        fail("(" + era + ") " + era + " " + side + " row " + i + ": table domain " + t.domain
          + " vs reader " + r.domain + " for kind " + r.kind);
      }
    }
    const aircraft = got.filter((row) => row.kind === "aircraft").length;
    lines.push(era + " " + side + " " + got.length + " rows equal (" + aircraft + " aircraft)");
  }
  return lines;
}

// (d): the 1942 self-proof is still a green run, not a manual step.
function gradeSelfCheck() {
  const proc = runTool(["--self-check"]);
  const out = String(proc.stdout || "");
  if (proc.status !== 0) {
    fail("the 1942 self-proof exited " + proc.status + " — " + String(proc.stderr || "").trim().split("\n").slice(-3).join(" | "));
  }
  for (const sentence of ["1942 blue 29 army records", "1942 red  31 army records", "air sections:"]) {
    if (!out.includes(sentence)) {
      fail("the 1942 self-proof did not print \"" + sentence + "\" — got: " + out.trim().split("\n").slice(0, 4).join(" | "));
    }
  }
  return out.trim().split("\n")[0];
}

export async function run(ctx) {
  // (e): no licensed tree, no comparison to make — a named skip, never a pass.
  if (!existsSync(path.join(LAYOUT_DIR, "HQLAYOUT.100"))) {
    const reason = "SKIPPED (no licensed tree at " + LAYOUT_DIR + ")";
    console.log("pb799 " + reason);
    if (ctx && typeof ctx.skip === "function") ctx.skip(reason);
    return reason;
  }
  const sheet = JSON.parse(readFileSync(DATA, "utf8"));
  console.log("pb799 layout dir=" + LAYOUT_DIR);
  const report = [];
  for (const era of ERAS) report.push(...gradeEra(ctx, sheet, era));
  report.push("1942 self-proof: " + gradeSelfCheck());
  for (const line of report) console.log("pb799 " + line);
  const totals = ERAS.map((era) => era + "=" + (sheet[era].blue.length + sheet[era].red.length)).join(" ");
  console.log("PB799_LAYOUT_COVERAGE_OK " + totals + " (table == reader, ordered, per side)");
  return report;
}
