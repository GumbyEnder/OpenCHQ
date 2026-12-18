// tests/e2e/pb856-payday-guard-leg.mjs
//
// PB-856 — standalone runner for the node guard web/test/nodes/pb856_payday_ledger.mjs.
// The suite runs the guard in-process through web/test/run.mjs; the mutant battery
// (tests/e2e/pb856_payday_mutants.mjs) runs it here instead, where the first failed
// assertion prints "FAIL <message>" and exits 1 - the shape the battery grades.
// Green on the clean tree, red on a mutant, byte-identical product file after.
//
// Run: node tests/e2e/pb856-payday-guard-leg.mjs

import { run } from "../../web/test/nodes/pb856_payday_ledger.mjs";

const ctx = {
  fail(message) {
    console.log("FAIL " + message);
    process.exit(1);
  },
};

run(ctx)
  .then(() => {
    console.log("pb856 payday ledger guard: GREEN");
  })
  .catch((err) => {
    console.log("FAIL guard threw: " + ((err && err.stack) || err));
    process.exit(1);
  });