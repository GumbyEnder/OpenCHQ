// Node pb821_ledger_id_stability - PB-821 (frodo 16652, AC frozen): the ledger's generated ids are
// CITATION ANCHORS, and this node grades the map, not the row count.
//
//   arm 0  the branch moves no row: `python3 tools/pb719-ledger.py --check` is OK on the tree as
//          committed (the checked-in ledger is what the tree renders);
//   L1     idempotency - two renders of one tree are byte-identical and no two rows share an id;
//   L2     a new file that sorts ahead of docs/re/AI.md - existing ids unmoved, the probe mints at
//          the end;
//   L3     a heading inserted mid-file in MOVEMENT.md - existing ids unmoved, the probe mints at the
//          end;
//   L4     one heading renamed - that row alone re-mints, nothing else moves.
//
// Every leg runs the shipped generator against a throwaway copy of the tree (--root), so the node
// never writes to the repository. The legs live in web/test/nodes/_pb821_legs.mjs because
// pb821_ledger_id_mutants runs the SAME legs against a mutated generator and a mutated pin source:
// a leg that cannot be made to fail is not evidence, and this card's whole subject is an allocator
// that silently goes back to scan order.

import { spawnSync } from "node:child_process";
import { GENERATOR, LEGS, ROOT, SHIPPED, TOP_ID, fail, tempTree } from "./_pb821_legs.mjs";

export const name = "pb821_ledger_id_stability";

export async function run() {
  // ---- arm 0: the branch itself moves no row ------------------------------------------------
  const check = spawnSync("python3", [GENERATOR, "--check"], { cwd: ROOT, encoding: "utf8" });
  if (check.error) fail("arm 0", "could not run the generator: " + check.error.message);
  if (check.status !== 0) {
    fail("arm 0", "the checked-in ledger is not what the tree renders (rc=" + check.status + "), so the "
      + "branch moved a row before any probe ran:\n"
      + (check.stderr || "").trim().split("\n").slice(-4).join("\n"));
  }
  if (!/CHECK OK/.test(check.stdout || "")) {
    fail("arm 0", "the generator exited 0 without saying CHECK OK: " + JSON.stringify((check.stdout || "").trim()));
  }

  // One copy per leg: L2, L3 and L4 WRITE to the tree they grade (a new document, a mid-file
  // heading, a rename), so a tree shared between legs would be graded in a state the repository
  // never has.
  const notes = [];
  for (const [leg, fn] of LEGS) {
    const tree = tempTree(leg.toLowerCase());
    const result = fn(tree, GENERATOR);
    if (leg === "L1") {
      notes.push("L1 byte-identical on the second render, no shared pin, " + result.rows.length + " rows");
    } else if (leg === "L2") {
      notes.push("L2 probe minted " + result.minted + " at the end, existing ids unmoved");
    } else if (leg === "L3") {
      notes.push("L3 probe minted " + result.minted + " at the end, existing ids unmoved");
    } else {
      notes.push("L4 renamed row " + result.retired + " re-minted as " + result.minted + ", nothing else moved");
    }
  }

  console.log("pb821_ledger_id_stability ok: " + SHIPPED.length + " shipped rows, top id R-" + TOP_ID
    + ", --check OK on the tree; " + notes.join("; "));
}
