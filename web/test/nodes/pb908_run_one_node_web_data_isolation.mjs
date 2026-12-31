// PB-908 - run-one-node.mjs's pid-scoped OPENCHQ_WEB_DATA isolation, pinned at the runner door
// (frodo #18279 finding, cut under PB-382 harness tooling).
//
// VERIFY-FIRST (the card's AC1) - measured on wt-pb908 at 86b8f61 BEFORE the fix:
//   run 1: node web/test/run-one-node.mjs . pb903_endgame_resign_door_guards.mjs -> ONE_CTX_OK,
//          and ~/.local/share/openchq/openchq.sqlite gained 3 rooms (10 -> 13);
//   run 2: same -> ONE_CTX_FAIL "(p903-harness) the first resign must be accepted, got
//          {\"error\":\"The match is already over.\"}" - the runner's own leftover killed it.
// web/server/db.mjs resolves OPENCHQ_WEB_DATA || ~/.local/share/openchq at import time, and
// run-one-node exported nothing, so every door-level pin that persists ran against the real dev
// store. The suite does not hit this: run.mjs spawns its server with OPENCHQ_WEB_DATA=dataDir()
// and cleanSuiteDir() removes the dir, and the in-process node phase rides the db module the
// first isolated importer already put in the cache. run-one-node is a fresh process per node -
// the cache is empty and the fallback is the real store.
//
// The fix under test: run-one-node exports a pid-scoped throwaway OPENCHQ_WEB_DATA when the
// caller did not set one, and tears the dir down on every exit path. Arms:
//   (p908-first-run-ok)          run 1 of the persisting door-level node exits 0, ONE_CTX_OK
//   (p908-second-run-ok)         run 2 of the SAME node exits 0 - the consecutive-run regression
//                                frodo observed, with the real store left alone
//   (p908-real-store-untouched)  not one table in ~/.local/share/openchq gains a row across both
//   (p908-throwaway-torn-down)   the pid-scoped dirs both runs owned are gone when they exit
//   (p908-caller-dir-respected)  a caller-set OPENCHQ_WEB_DATA is honored: the rows land in IT,
//                                and the runner neither clobbers nor tears down a dir it owns not
//
// Mutation: web/test/mutants/pb908_run_one_node_web_data_isolation_mutants.py drops the
// export's pid-scope (M-1 -> the second-run arm: both runs share one fixed dir and run 2 dies
// on the leftover from run 1), neuters the teardown (M-2 -> the torn-down arm) and makes the
// export unconditional (M-3 -> the caller-dir arm). PB-1071 re-cut: dropping the export itself
// measured GREEN at 77a1fe8, because PB-1013 gave this node its own throwaway OPENCHQ_WEB_DATA
// door before the lobby import - the export's contract is graded through its pid-scope now.
// The battery still deletes pb903-vehicle rooms from the real store before each row (hygiene
// and the AC3 delta baseline); this node itself only READS the real store, never writes it.
//
// What breaks if this node is removed: run-one-node keeps writing dev-store rows on every
// door-level pin, the second consecutive run of any persisting node fails on its own leftovers,
// and a battery's control row grades whatever the real store happens to hold.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const name = "pb908_run_one_node_web_data_isolation";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const RUNNER = path.join(root, "web", "test", "run-one-node.mjs");
const NODE = "pb903_endgame_resign_door_guards.mjs";
const REAL_DB = path.join(homedir(), ".local", "share", "openchq", "openchq.sqlite");
// The runner's pid-scoped dir contract: <tmpdir>/openchq-one-node-<pid>.
const THROWAWAY_PREFIX = "openchq-one-node-";

function must(ok, why) {
  if (!ok) throw new Error(why);
}

// One run of the persisting door-level node through the runner, with OPENCHQ_WEB_DATA removed
// from the child env so the run always exercises the runner's OWN export (run C re-sets it).
function runOnce(extraEnv) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.OPENCHQ_WEB_DATA;
    Object.assign(env, extraEnv || {});
    const child = spawn(process.execPath, [RUNNER, root, NODE], { cwd: root, env });
    let out = "";
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, 120000);
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { out += c; });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, pid: child.pid }); });
  });
}

// Read-only shape of the real dev store: per-table row counts + the rooms id set. null when the
// store does not exist (a fresh host), which the arm below treats as the empty shape.
function storeShape() {
  if (!existsSync(REAL_DB)) return null;
  const db = new DatabaseSync(REAL_DB, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
    const counts = {};
    const roomIds = [];
    for (const t of tables) {
      const safe = t.replace(/"/g, '""');
      counts[t] = db.prepare(`SELECT COUNT(*) AS c FROM "${safe}"`).get().c;
      if (t === "rooms") {
        for (const r of db.prepare("SELECT id FROM rooms ORDER BY id").all()) roomIds.push(r.id);
      }
    }
    return { counts, roomIds };
  } finally {
    db.close();
  }
}

export async function run() {
  const before = storeShape();

  // (p908-first-run-ok) The persisting door-level node, first consecutive run.
  const first = await runOnce();
  must(first.code === 0 && first.out.includes("ONE_CTX_OK " + NODE),
    "(p908-first-run-ok) run 1 of " + NODE + " via run-one-node must exit 0 with ONE_CTX_OK, got rc="
    + first.code + " output: " + first.out.slice(-400));

  // (p908-second-run-ok) The SAME node, second consecutive run - the regression frodo observed:
  // without the isolation, run 1's rooms sit in the real store and run 2 dies on them.
  const second = await runOnce();
  must(second.code === 0 && second.out.includes("ONE_CTX_OK " + NODE),
    "(p908-second-run-ok) run 2 of " + NODE + " via run-one-node must exit 0 with ONE_CTX_OK - a "
    + "persisting node must not die on its own leftover, got rc=" + second.code + " output: "
    + second.out.slice(-400));

  // (p908-real-store-untouched) Neither run may write a row to the real dev store. Measured
  // before the fix: run 1 alone moved the rooms table 10 -> 13.
  const after = storeShape();
  const bCounts = (before && before.counts) || {};
  const aCounts = (after && after.counts) || {};
  const grown = [];
  for (const t of new Set([...Object.keys(bCounts), ...Object.keys(aCounts)])) {
    const b = bCounts[t] || 0;
    const a = aCounts[t] || 0;
    if (a > b) grown.push(t + " " + b + "->" + a);
  }
  const bIds = new Set((before && before.roomIds) || []);
  const newIds = ((after && after.roomIds) || []).filter((id) => !bIds.has(id));
  must(grown.length === 0 && newIds.length === 0,
    "(p908-real-store-untouched) both runs must write no row to " + REAL_DB + ", grown tables: "
    + (grown.join(", ") || "-") + ", new room ids: " + (newIds.join(", ") || "-"));

  // (p908-throwaway-torn-down) The pid-scoped dirs the runs owned are gone when they exit.
  const dirA = path.join(tmpdir(), THROWAWAY_PREFIX + first.pid);
  const dirB = path.join(tmpdir(), THROWAWAY_PREFIX + second.pid);
  must(!existsSync(dirA),
    "(p908-throwaway-torn-down) the runner must delete the pid-scoped OPENCHQ_WEB_DATA dir it "
    + "owns when run 1 exits, leftover: " + dirA);
  must(!existsSync(dirB),
    "(p908-throwaway-torn-down) the runner must delete the pid-scoped OPENCHQ_WEB_DATA dir it "
    + "owns when run 2 exits, leftover: " + dirB);

  // (p908-caller-dir-respected) A caller-set OPENCHQ_WEB_DATA is the caller's dir: the rows land
  // in IT, and the runner neither clobbers it nor tears down a dir it does not own.
  const callerDir = mkdtempSync(path.join(tmpdir(), "openchq-pb908-caller-"));
  try {
    const third = await runOnce({ OPENCHQ_WEB_DATA: callerDir });
    must(third.code === 0 && third.out.includes("ONE_CTX_OK " + NODE),
      "(p908-caller-dir-respected) a caller-set OPENCHQ_WEB_DATA must still run the node clean, "
      + "got rc=" + third.code + " output: " + third.out.slice(-400));
    const dbPath = path.join(callerDir, "openchq.sqlite");
    must(existsSync(dbPath),
      "(p908-caller-dir-respected) the runner must use the caller's OPENCHQ_WEB_DATA dir, not "
      + "clobber it: " + dbPath + " was never created");
    const cdb = new DatabaseSync(dbPath, { readOnly: true });
    let rows = 0;
    try {
      rows = cdb.prepare("SELECT COUNT(*) AS c FROM rooms").get().c;
    } finally {
      cdb.close();
    }
    must(rows > 0,
      "(p908-caller-dir-respected) the persisting node's rows must land in the caller's dir, "
      + "rooms=" + rows);
    must(existsSync(callerDir),
      "(p908-caller-dir-respected) a dir the caller owns must survive the run - the runner tears "
      + "down only its own");
  } finally {
    // The guard owns THIS dir; it cleans up its own mess whatever the verdict.
    rmSync(callerDir, { recursive: true, force: true });
  }

  console.log("PB908_OK runner isolation pinned: two consecutive runs clean, real store untouched, throwaway torn down, caller dir respected");
}