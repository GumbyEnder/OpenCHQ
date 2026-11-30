// PB-394 re-cut - the hook's `drawn` IS the painter's gate (frodo 11162, PM 11163 a/b).
//
// The bounce: window.__chq.scan().drawn called scanVisiblePieces(ground, scanOpts()), and scanOpts()
// returns {state, active, intelIds, pieces} - an object with no `.scan` - so the gate short-circuited
// and `drawn` was EVERY enemy in the seat's view at every instant. The live leg's two painter arms
// iterate `drawn`, so they graded the server payload instead of the painter (PB-158's property).
//
// The fix is one producer in public/scan.mjs: `drawnPieces(pieces, scan, own)` is the gate (moved
// out of render.mjs, same rule), the painter calls it, and the hook reports its enemy projection
// through `drawnEnemyIds(pieces, scan, own)`. This arm uses frodo's canonical hand board from 11165
// and grades the three sample rows plus the two properties that make the arm bite: the hook's set is
// the painter's set, and it is a STRICT subset of the payload's enemy ids (4 payload, 2/1/0 drawn).
import { readFileSync } from "node:fs";
import { SCAN, drawnEnemyIds, drawnPieces, scanState } from "../../public/scan.mjs";

export const name = "pb394-drawn-gate";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

const ids = (list) => list.map((piece) => piece.id).sort();
const set = (list) => JSON.stringify([...new Set(list)].sort());

// frodo 11165's hand board: own at 40, reds at 76/190/305 on the board, 308 in the pass's snapshot
// only (the seam copy - the piece the room has already dropped and the scan still holds).
export async function run() {
  const own = "blue";
  const board = [
    { id: "blue:infantry:1", side: "blue", x: 40, y: 60 },
    { id: "red:infantry:1", side: "red", x: 76, y: 60 },
    { id: "red:infantry:2", side: "red", x: 190, y: 60 },
    { id: "red:infantry:3", side: "red", x: 305, y: 60 },
  ];
  const snapshotOnly = { id: "red:infantry:4", side: "red", x: 308, y: 60 };
  const intelIds = new Set(["red:infantry:1", "red:infantry:2", "red:infantry:3", "red:infantry:4"]);
  const startedAt = 1_700_000_000_000;
  // The hook's own call shape: scanOpts(now) returns exactly this object, and it is what app.js
  // hands to drawnEnemyIds. No `.scan` wrapper - that wrapper is the defect being retired.
  const scanAt = (t) => ({ state: scanState(startedAt, startedAt + Math.round(t * 1000), SCAN.boardW), intelIds, pieces: [snapshotOnly] });

  const rows = [
    { t: 0, lead: 0.0, trail: -20.0, enemies: ["red:infantry:3", "red:infantry:4"] },
    { t: 10, lead: 201.9, trail: 181.9, enemies: ["red:infantry:2"] },
    { t: 16.5, lead: 333.1, trail: 313.1, enemies: [] },
  ];

  for (const row of rows) {
    const scan = scanAt(row.t);
    must(Math.abs(scan.state.lead - row.lead) < 0.05 && Math.abs(scan.state.trail - row.trail) < 0.05,
      "the hand board's t=" + row.t + " bar is not where frodo's table puts it: lead " + scan.state.lead + " trail " + scan.state.trail);
    // The painter: what render.mjs actually paints (drawnPieces is the gate it calls).
    const painter = drawnPieces(board, scan, own);
    const paintedEnemies = painter.filter((piece) => piece && piece.side !== own);
    // The hook: what window.__chq.scan().drawn reports.
    const hook = drawnEnemyIds(board, scan, own);

    must(set(ids(paintedEnemies)) === set(row.enemies),
      "t=" + row.t + ": the painter drafted " + set(ids(paintedEnemies)) + ", expected " + set(row.enemies));
    must(set(hook) === set(ids(paintedEnemies)),
      "t=" + row.t + ": the hook's drawn " + set(hook) + " is not the painter's set " + set(ids(paintedEnemies)) + " (AC a)");
    must(!hook.includes("blue:infantry:1"),
      "t=" + row.t + ": the hook reported the seat's own piece as a drawn enemy: " + set(hook));
    must(ids(painter).includes("blue:infantry:1"),
      "t=" + row.t + ": the painter must still draw the own piece (the bar gates enemies, not friends)");
    // The strict subset is what makes the arm fail when somebody 'fixes' it by returning the payload.
    const payload = [...intelIds].sort();
    const strict = hook.length < payload.length && hook.every((id) => intelIds.has(id));
    must(strict,
      "t=" + row.t + ": drawn " + set(hook) + " is not a STRICT subset of the " + payload.length + " payload enemies " + set(payload));
  }

  // The seam copy: red:infantry:4 is not in room.pieces at all, and the pass still draws it at t=0.
  // Drop the snapshot and T-022's merge stops being exercised by this arm.
  const atZero = drawnEnemyIds(board, scanAt(0), own);
  must(atZero.includes("red:infantry:4"),
    "the snapshot-only piece (the seam copy) must be drawn while the bar covers its column: " + set(atZero));
  must(!board.some((piece) => piece.id === "red:infantry:4"),
    "the arm must keep the seam copy OFF the room's piece list, or it grades the wrong path");

  // A finished pass draws no enemy at all, and the gate must not fall back to the payload.
  const done = scanAt(17);
  must(done.state.done === true, "the hand board's t=17 must be a finished pass");
  must(drawnEnemyIds(board, done, own).length === 0,
    "a finished pass must draw no enemy: " + set(drawnEnemyIds(board, done, own)));

  // ---- the hook's call site (the bounce was a CALL SHAPE, not a rule) ------------------------
  // A node arm cannot run app.js, and a live page cannot discriminate here: the server's own gate
  // (PB-158) keeps the payload bar-tight, so a hook that ignores the pass draws exactly the payload
  // and every painter arm stays green. Measured - the null-pass mutant came back 23/23 on the leg
  // before this arm existed. What CAN be graded is the shape: the hook calls the ONE producer with
  // the pass and the seat, and no second producer or null pass may come back.
  const appSource = readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
  const hookLine = "drawn: drawnEnemyIds(ground, opts, own)";
  must(appSource.split(hookLine).length - 1 === 1,
    "the hook must call drawnEnemyIds(ground, opts, own) exactly once - the pass is its second argument");
  must(!/drawn:\s*[^,\n]*scanVisiblePieces/.test(appSource),
    "the hook must not go back to scanVisiblePieces directly (that is the bounced call shape)");
  must(!/drawn:\s*drawnEnemyIds\(ground,\s*(null|undefined)/.test(appSource),
    "the hook must never hand drawnEnemyIds a null pass");
}
