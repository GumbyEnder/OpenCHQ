// PB-839: the gate suite must not be armed with OPENCHQ_LOAD_BASE_FILE. The relative arm runs only
// from a bench sitting (the OPENCHQ_LOAD_RELATIVE_FILE whole-sitting door); a base path left stale
// in the operator's shell arms load_test.mjs's BASE-file door instead, and the pb736/pb738 busy
// fixtures - which drive mod.run() with a fixture and never save or restore that key - then read
// the door's refusal as a failure, not as BUSY. So the suite ignores the key BY NAME at startup:
// the line below says so out loud, and the key is deleted from process.env before the server child
// (which inherits the environment wholesale) or any node runs. Nodes that legitimately need a base
// file - pb823's own base-file arm - set it inside their own run after this point and are untouched.
//
// WHY THIS IS ITS OWN MODULE: run.mjs - the suite's entry - ends in a top-level `await main()`, so
// while the suite runs that module sits suspended mid-evaluation. A node that imports the entry
// (statically or dynamically) blocks the suite's own `await import(node)` behind that suspension:
// the entry cannot finish evaluating until main() returns, and main() is awaiting the node's
// import - a circular top-level-await deadlock. Node names it ("Detected unsettled top-level
// await"); in the suite it is a silent hang, because the server's WS pings keep the loop alive.
// This module has no top-level await and evaluates instantly in every context - the suite entry,
// a node under run-one-node, and a spawned child script - so all three import the disarm from
// here and nothing ever imports the entry back.
export function disarmSuiteEnv(env = process.env) {
  const stale = env.OPENCHQ_LOAD_BASE_FILE;
  if (stale === undefined) return null;
  delete env.OPENCHQ_LOAD_BASE_FILE;
  return (
    "run: ignoring OPENCHQ_LOAD_BASE_FILE=" + stale +
    " - PB-839: the gate suite arms the relative arm only from a bench sitting (OPENCHQ_LOAD_RELATIVE_FILE);" +
    " a stale base path would arm the base-file door, and pb736/pb738 cannot read a door refusal as BUSY"
  );
}