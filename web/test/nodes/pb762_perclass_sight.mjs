// Node pb762_perclass_sight — PB-762: the port's one 8-cell Chebyshev sight box is replaced by the
// exe's per-class radius column, compared as a SQUARED distance.
//
// What this node grades:
//
//   (1) the six class radii are pinned as literals AND as config, and - when the image is on this
//       host - the bytes at file 0x341fc (class map) and 0x34206 (the 6x6 matrix, column 5) must be
//       the bytes both this node and the note name. A config that drifts from the image reds here;
//   (2) the metric is FUN_188b_0216: wrapped dx^2 + dy^2, X wraps only when |dx| > 0xa0, Y never
//       wraps, and the sweep's compare is INCLUSIVE (`<=`) at exactly the radius;
//   (3) every one of the six classes has a border pair: a cell whose squared distance is exactly the
//       class radius is INSIDE, and the next cell out is OUTSIDE - twelve cells, six classes;
//   (4) the port's kinds land in the exe's classes (infantry/tank 0, cargo 1, submarine 2, cruiser 3,
//       carrier 4) and an aircraft has no lane at all, so it keeps the sightCells stand-in. Class 5
//       (radius 20) is the table's own sixth row and no piece kind reaches it;
//   (5) a real 1942 seat frame is viewer-shaped: a blue carrier sees a red tank at 6 cells (dist2 37)
//       and not at 7 (40), while a blue infantry at the same cell sees nothing (37 > 26);
//   (6) the stationary-submarine rule is unchanged: a still boat is absent, a boat that moved is seen;
//   (7) save/reload is unchanged: packMatch/unpackMatch keep the match's sight memory, derive the
//       same radii, and persist NO radius (the radius is config, not match state).
//
// What reds here: a table that disagrees with the image, a metric that stops wrapping or becomes
// exclusive, a border cell that flips somewhere except at the radius, a kind that lands in the wrong
// class, an aircraft that silently gains a table lane, a seat frame that uses the TARGET's kind or
// one radius for every viewer, a changed stationary-sub rule, or a radius written into the saved row.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { warMatch } from "../wartime.mjs";
import { matchSites, CELL_W } from "../../server/board.mjs";
import { seedOwners } from "../../server/economy.mjs";
import { forSeat } from "../../server/view.mjs";
import { packMatch, unpackMatch } from "../../server/rooms.mjs";
import {
  distance2, insideSight, sightClassOf, sightCells, sightRadius2, sightRadiusClasses,
} from "../../server/rules.mjs";

export const name = "pb762_perclass_sight";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const CONFIG = path.join(ROOT, "config", "game.json");

// The exe's own-radius column (DS:0x195b, stride 6). Literals on purpose: a node that read them out
// of the config it grades would pass whenever the config agreed with itself.
const CLASS_RADII = [26, 10, 17, 26, 37, 20];
// One cell at each class radius, and the next cell out. Written as [dx, dy]; X is wrapped by the
// metric, Y is not, and every pair sits inside the board away from both edges.
const BORDER_INSIDE = [[5, 1], [3, 1], [4, 1], [5, 1], [6, 1], [4, 2]];
const BORDER_OUTSIDE = [[5, 2], [4, 0], [5, 0], [5, 2], [6, 2], [5, 0]];
// DS:0x194c as the executable stores it (file 0x328b0 + DS).
const CLASS_MAP = [0, 0, 0, 0, 0, 1, 1, 2, 3, 4];
const CLASS_FILE = 0x341fc;
const MATRIX_FILE = 0x34206;

function must(ok, message) {
  if (!ok) throw new Error(message);
}

function imagePath() {
  const data = process.env.OPENCHQ_DATA;
  const tries = [];
  if (data) tries.push(path.join(data, "exe", "CHQ_unpacked.EXE"));
  tries.push("/mnt/nas/Projects/Command HQ/modern/extracted/exe/CHQ_unpacked.EXE");
  for (const candidate of tries) if (existsSync(candidate)) return candidate;
  return null;
}

function unit(id, side, kind, domain, x, y, extra = {}) {
  return {
    id, side, domain, kind, x, y, path: [], credit: 0, pace: 1, facing: null,
    fighting: null, shots: 0, strength: 100, maxStrength: 100, transport: false,
    entrenched: false, pinned: false, ...extra,
  };
}

const idsIn = (view) => view.pieces.map((piece) => piece.id);
const pieceIn = (view, id) => view.pieces.find((piece) => piece.id === id) || null;

export async function run(ctx) {
  const { fail } = ctx;

  // ---- (1) the table: literals, config, and the image -----------------------------------------
  const config = JSON.parse(readFileSync(CONFIG, "utf8"));
  const spec = config.sightRadius;
  must(spec && typeof spec === "object", "pb762 (1): config/game.json has no sightRadius block");
  must(spec.classOf && typeof spec.classOf === "object",
    "pb762 (1): config.sightRadius carries no classOf map for the viewer's kind");
  // The radii are PINNED by class - but where the port keeps them, which is column 5 of the 6x6
  // matrix the combat table already carries. A second list in the config is a drift risk, so its
  // absence is graded too.
  const matrix = config.combat && config.combat.measured && config.combat.measured.value
    && config.combat.measured.value.rangeMatrix && config.combat.measured.value.rangeMatrix.classes;
  must(Array.isArray(matrix) && matrix.length >= 6,
    "pb762 (1): config has no 6x6 rangeMatrix to read column 5 from");
  for (let cls = 0; cls < CLASS_RADII.length; cls += 1) {
    must(Array.isArray(matrix[cls]) && matrix[cls].length >= 6,
      "pb762 (1): rangeMatrix row " + cls + " is not 6 wide");
    must(Number(matrix[cls][5]) === CLASS_RADII[cls],
      "pb762 (1): rangeMatrix column 5 of class " + cls + " is " + matrix[cls][5] + ", the exe byte is " + CLASS_RADII[cls]);
  }
  must(spec.dist2 === undefined,
    "pb762 (1): config.sightRadius carries a second copy of the radii (dist2); column 5 of the matrix is the one copy");
  const fromConfig = sightRadiusClasses();
  must(Array.isArray(fromConfig), "pb762 (1): rules.sightRadiusClasses() returned no table");
  must(fromConfig.length === CLASS_RADII.length,
    "pb762 (1): the table has " + fromConfig.length + " classes, the exe column has " + CLASS_RADII.length);
  for (let cls = 0; cls < CLASS_RADII.length; cls += 1) {
    must(fromConfig[cls] === CLASS_RADII[cls],
      "pb762 (1): class " + cls + " is " + fromConfig[cls] + " through rules.mjs, " + CLASS_RADII[cls] + " in the exe");
  }
  // The class map is TEN bytes (kinds 0-9). The old comment's "10-11->5" tail is gone and kind 10 has
  // no class at all here.
  for (let kind = 0; kind < CLASS_MAP.length; kind += 1) {
    must(Number(spec.classOf[String(kind)] ?? CLASS_MAP[kind]) === CLASS_MAP[kind],
      "pb762 (1): classOf disagrees with DS:0x194c at kind " + kind);
  }
  must(!("10" in spec.classOf) && !("11" in spec.classOf),
    "pb762 (1): classOf still claims a class for kind 10/11; DS:0x194c is ten bytes");
  const image = imagePath();
  let imageNote = "image not on this host";
  if (image) {
    const bytes = readFileSync(image);
    const map = bytes.subarray(CLASS_FILE, CLASS_FILE + CLASS_MAP.length);
    for (let index = 0; index < CLASS_MAP.length; index += 1) {
      must(map[index] === CLASS_MAP[index],
        "pb762 (1): DS:0x194c byte " + index + " is " + map[index] + " (file 0x" + CLASS_FILE.toString(16) + "), expected " + CLASS_MAP[index]);
    }
    for (let cls = 0; cls < CLASS_RADII.length; cls += 1) {
      const got = bytes[MATRIX_FILE + cls * 6 + 5];
      must(got === CLASS_RADII[cls],
        "pb762 (1): DS:0x195b class " + cls + " is " + got + " (file 0x" + (MATRIX_FILE + cls * 6 + 5).toString(16) + "), expected " + CLASS_RADII[cls]);
    }
    imageNote = "class map + column 5 read from " + path.basename(image) + " (file 0x"
      + CLASS_FILE.toString(16) + " / 0x" + MATRIX_FILE.toString(16) + ")";
  }

  // ---- (2) the metric: FUN_188b_0216 ----------------------------------------------------------
  const origin = { x: 2, y: 20 };
  must(distance2(origin, { x: 2, y: 20 }) === 0, "pb762 (2): the same cell is not dist2 0");
  must(distance2(origin, { x: 5, y: 21 }) === 10, "pb762 (2): plain dx^2+dy^2 is wrong");
  // Y never wraps: 60 rows away is 3600, not the shorter way round.
  must(distance2(origin, { x: 2, y: 80 }) === 3600, "pb762 (2): Y wrapped (FUN_188b_0216 wraps X only)");
  // X wraps only past half the board: |dx| = 160 is a straight 160, |dx| = 161 is 159 the other way.
  must(distance2(origin, { x: 162, y: 20 }) === 160 * 160, "pb762 (2): |dx| = 160 must not wrap");
  must(distance2(origin, { x: 163, y: 20 }) === 159 * 159, "pb762 (2): |dx| = 161 must wrap to 159");
  // Across the seam: x 319 against x 2 is 3 cells the other way round the cylinder.
  must(distance2(origin, { x: CELL_W - 1, y: 20 }) === 9, "pb762 (2): the seam is not the shorter way round");

  // ---- (3) the border pair, one per class -----------------------------------------------------
  const border = [];
  for (let cls = 0; cls < CLASS_RADII.length; cls += 1) {
    const radius = CLASS_RADII[cls];
    const [inDx, inDy] = BORDER_INSIDE[cls];
    const [outDx, outDy] = BORDER_OUTSIDE[cls];
    const inside = inDx * inDx + inDy * inDy;
    const outside = outDx * outDx + outDy * outDy;
    must(inside === radius,
      "pb762 (3): class " + cls + " border cell (" + inDx + "," + inDy + ") is dist2 " + inside + ", not the radius " + radius);
    must(outside > radius,
      "pb762 (3): class " + cls + " outside cell (" + outDx + "," + outDy + ") is dist2 " + outside + ", not outside " + radius);
    // The predicate must say the same thing a piece of that class would say.
    const viewerOfClass = [
      { kind: "infantry" },
      { kind: "infantry", transport: true },
      { kind: "submarine" },
      { kind: "cruiser" },
      { kind: "carrier" },
      null,
    ];
    const viewer = { x: 10, y: 50, ...(viewerOfClass[cls] || { kind: "none" }) };
    if (cls < 5) {
      must(sightRadius2(viewer) === radius, "pb762 (3): a " + viewer.kind + " viewer does not carry class " + cls);
      must(insideSight(viewer, { x: 10 + inDx, y: 50 + inDy }),
        "pb762 (3): class " + cls + " border cell is reported OUTSIDE");
      must(!insideSight(viewer, { x: 10 + outDx, y: 50 + outDy }),
        "pb762 (3): class " + cls + " outside cell is reported INSIDE");
    } else {
      // Class 5 (radius 20) has no reachable piece kind - it is the table's sixth row - so the border
      // is graded on the metric the table is read with, not through a piece that cannot exist.
      must(distance2(origin, { x: 2 + inDx, y: 20 + inDy }) <= radius,
        "pb762 (3): class 5's border cell is not inside its own radius");
      must(distance2(origin, { x: 2 + outDx, y: 20 + outDy }) > radius,
        "pb762 (3): class 5's outside cell is not outside its own radius");
    }
    border.push("class " + cls + " r2=" + radius + " in(" + inDx + "," + inDy + ") out(" + outDx + "," + outDy + ")");
  }

  // The same border pair ACROSS THE SEAM. X wraps, so a viewer at x=3 with a target at x=318 are five
  // cells apart the other way round the cylinder (raw |dx| = 315 > 0xa0, wrapped by 0x140 to 5), and
  // the border must read exactly as it does in the flat middle of the board. Graded for class 0
  // (r2 26) and class 4 (r2 37), the widest and the second-widest radius.
  const seam = [];
  for (const [cls, kind, inDx, inDy] of [[0, "infantry", 5, 1], [4, "carrier", 6, 1]]) {
    const radius = CLASS_RADII[cls];
    const viewer = { kind, x: 3, y: 50 };
    const wrapTarget = (dx, dy) => ({ x: 3 - dx + CELL_W, y: 50 + dy });
    must(distance2(viewer, wrapTarget(inDx, inDy)) === radius,
      "pb762 (3): the seam pair for class " + cls + " is dist2 " + distance2(viewer, wrapTarget(inDx, inDy))
      + ", not the radius " + radius);
    must(insideSight(viewer, wrapTarget(inDx, inDy)),
      "pb762 (3): a class " + cls + " viewer at x=3 does not see the border cell across the seam");
    must(!insideSight(viewer, wrapTarget(inDx, inDy + 1)),
      "pb762 (3): a class " + cls + " viewer sees one cell past the border across the seam");
    seam.push("class " + cls + " seam in(5/" + inDx + "," + inDy + ") out(+1y)");
  }

  // ---- (4) kinds to classes -------------------------------------------------------------------
  const kinds = [
    ["infantry", false, 0], ["tank", false, 0], ["infantry", true, 1],
    ["submarine", false, 2], ["cruiser", false, 3], ["carrier", false, 4],
  ];
  for (const [kind, transport, expected] of kinds) {
    const cls = sightClassOf({ kind, transport });
    must(cls === expected,
      "pb762 (4): kind " + kind + (transport ? " (cargo)" : "") + " lands in class " + cls + ", expected " + expected);
  }
  must(sightClassOf({ kind: "aircraft" }) === null,
    "pb762 (4): an aircraft acquired a table class; the exe's plane array never reaches this lane");
  must(sightRadius2({ kind: "aircraft" }) === null,
    "pb762 (4): an aircraft acquired a table radius");
  const airCells = Number(sightCells());
  must(airCells === 8, "pb762 (4): the aircraft stand-in (config sightCells) is " + airCells + ", expected 8");

  // ---- (5) a real seat frame is viewer-shaped -------------------------------------------------
  const board = warMatch("1942", matchSites("1942"));
  seedOwners(board);
  board.clock = "running";
  board.pieces = [];
  const carrier = unit("blue:carrier:sight", "blue", "carrier", "sea", 100, 60);
  const foot = unit("blue:infantry:sight", "blue", "infantry", "land", 100, 60);
  const target = unit("red:tank:sight", "red", "tank", "land", 106, 61);
  board.pieces = [carrier, target];
  const wide = forSeat(board, "blue", 0);
  must(idsIn(wide).includes(target.id),
    "pb762 (5): a carrier does not see a tank at 6,1 (dist2 37 = its radius)");
  must(pieceIn(wide, carrier.id).sightR2 === 37,
    "pb762 (5): the carrier's wire piece does not carry sightR2 37");
  target.y = 62;
  must(!idsIn(forSeat(board, "blue", 0)).includes(target.id),
    "pb762 (5): a carrier sees a tank at 6,2 (dist2 40 > 37)");
  target.y = 61;
  board.pieces = [foot, target];
  must(!idsIn(forSeat(board, "blue", 0)).includes(target.id),
    "pb762 (5): an infantry sees a tank at dist2 37 (> 26) - the frame is not using the VIEWER's radius");
  const near = unit("red:tank:near", "red", "tank", "land", 105, 60);
  board.pieces = [foot, near];
  must(idsIn(forSeat(board, "blue", 0)).includes(near.id),
    "pb762 (5): an infantry does not see a tank at 5 cells (dist2 25 <= 26)");
  must(pieceIn(forSeat(board, "blue", 0), foot.id).sightR2 === 26,
    "pb762 (5): the infantry's wire piece does not carry sightR2 26");
  // The aircraft arm keeps the sightCells box: 8 Chebyshev in, 9 out, even where dist2 is far > 37.
  const plane = unit("blue:aircraft:sight", "blue", "aircraft", "air", 100, 60, { inactiveUntil: 0 });
  target.y = 63;
  target.x = 108;
  board.pieces = [plane, target];
  must(idsIn(forSeat(board, "blue", 0)).includes(target.id),
    "pb762 (5): an aircraft does not see 8 Chebyshev cells out (its stand-in is sightCells)");
  target.x = 109;
  must(!idsIn(forSeat(board, "blue", 0)).includes(target.id),
    "pb762 (5): an aircraft sees 9 Chebyshev cells out - the stand-in moved");

  // ---- (6) the stationary-submarine rule is unchanged -----------------------------------------
  const boat = unit("red:sub:sight", "red", "submarine", "sea", 104, 60);
  board.pieces = [foot, boat];
  must(!idsIn(forSeat(board, "blue", 0)).includes(boat.id),
    "pb762 (6): a submarine that has not moved is on the surface (the PB-593 rule was dropped)");
  boat.path = [{ x: 103, y: 60 }];
  must(idsIn(forSeat(board, "blue", 0)).includes(boat.id),
    "pb762 (6): a submarine that moved this round is still hidden inside the infantry's radius");

  // ---- (7) save/reload: same radii, nothing persisted -----------------------------------------
  const saved = packMatch(board);
  must(saved && typeof saved === "object", "pb762 (7): packMatch returned nothing");
  must(JSON.stringify(saved).indexOf("sightR2") === -1,
    "pb762 (7): sightR2 is persisted in the saved row - the radius is config, not match state");
  const reloaded = unpackMatch(saved);
  must(reloaded && Array.isArray(reloaded.pieces), "pb762 (7): unpackMatch did not rebuild the row");
  const before = forSeat(board, "blue", 0).pieces.map((piece) => piece.id + ":" + piece.sightR2).sort();
  const after = forSeat(reloaded, "blue", 0).pieces.map((piece) => piece.id + ":" + piece.sightR2).sort();
  must(JSON.stringify(before) === JSON.stringify(after),
    "pb762 (7): the reloaded frame derives different radii: " + JSON.stringify(before) + " vs " + JSON.stringify(after));

  console.log("pb762 (1): class radii " + CLASS_RADII.join(",") + " pinned in config and, where present, against the exe - " + imageNote);
  console.log("pb762 (2): metric = wrapped dx^2 + dy^2 (FUN_188b_0216), X wraps past 160, Y never wraps, compare inclusive");
  console.log("pb762 (3): " + border.join("; "));
  console.log("pb762 (3): across the seam (raw |dx| 315 wrapping to 5) - " + seam.join("; "));
  console.log("pb762 (4): kinds -> classes infantry/tank 0, cargo 1, submarine 2, cruiser 3, carrier 4; aircraft has no lane (sightCells " + airCells + " stands in); class 5 reaches no kind");
  console.log("pb762 (5): carrier sees 6,1 (37) not 6,2 (40); infantry sees 5,0 (25) not 37; aircraft keeps 8 Chebyshev");
  console.log("pb762 (6): still submarine absent, moved submarine present - the PB-593 rule is untouched");
  console.log("pb762 (7): packMatch/unpackMatch keep the same radii and persist none");
}
