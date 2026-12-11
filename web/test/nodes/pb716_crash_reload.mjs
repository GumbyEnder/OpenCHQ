// Node pb716_crash_reload - PB-716 AC(2): a hard kill loses no completed round.
//
// The card's durability clause is not "the process wrote something": it is that every round the
// server reported complete survives SIGKILL. This node runs the server's own store against real
// rooms in a child process, lets the child record each round AFTER flushRooms() has returned
// (probes/pb716_flush_child.mjs), kills it with SIGKILL, then opens the same directory from a
// FRESH process and reads every row back with loadRooms().
//
// Asserted:
//   1. the child completed at least 12 rounds and every one of them wrote a non-empty slice
//      (a mutant that drops the flush reports written 0 and reds here);
//   2. the fresh process sees all 120 rooms (nothing vanished);
//   3. for every completed round, every row that round committed is on disk at that round or
//      later - no completed round is lost;
//   4. the last completed round is exactly the newest round in the store (the last commit landed).
//
// The WAL is the only durable copy between checkpoints (PB-716 turned the autocheckpoint off in
// favour of a scheduled PASSIVE checkpoint), so this is also the arm that proves the new schedule
// did not weaken durability.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "pb716_crash_reload";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const CHILD = path.join(root, "web", "test", "probes", "pb716_flush_child.mjs");
const ROOMS = 120;
// Kill AFTER one whole flush window has passed, so every room has had its slice written at least
// once (window = flushWindow(0.14) = 15). At 12 rounds only 96-104 of the 120 rows exist yet, and
// that is correct behaviour, not a lost round.
const MIN_ROUNDS = 18;
const STALE_ROUNDS = 15; // flushWindow(0.14) - a row may lag its slice by one window

function must(ok, message) {
  if (!ok) throw new Error("node test pb716_crash_reload: " + message);
}

function parseProgress(file) {
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch { return []; }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* a kill can cut the last line short */ }
  }
  return out;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb716-crash-"));
  const dataDir = path.join(dir, "data");
  const progress = path.join(dir, "progress.jsonl");
  let stderr = "";
  let proc = null;
  try {
    const env = { ...process.env, OPENCHQ_WEB_DATA: dataDir };
    proc = spawn(process.execPath, [CHILD, dataDir, progress, String(ROOMS)], {
      cwd: root, env, stdio: ["ignore", "ignore", "pipe"],
    });
    proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });

    let lines = [];
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (proc.exitCode !== null || proc.signalCode !== null) break;
      lines = parseProgress(progress);
      if (lines.length >= MIN_ROUNDS) break;
      await sleep(50);
    }
    must(proc.exitCode === null && proc.signalCode === null,
      "the writer died before the kill: " + (stderr.trim().split("\n").slice(-3).join(" | ") || "no stderr"));
    must(lines.length >= MIN_ROUNDS, "the writer completed only " + lines.length + " rounds, need " + MIN_ROUNDS);

    // SIGKILL, mid-run: the writer may be inside a flush or between rounds.
    proc.kill("SIGKILL");
    await new Promise((resolve) => proc.once("exit", resolve));

    // Re-read after the kill: the last line may have been cut mid-write.
    const done = parseProgress(progress);
    must(done.length >= MIN_ROUNDS, "only " + done.length + " clean progress lines survived the kill");
    for (const line of done) {
      must(line.written > 0, "round " + line.round + " completed with an empty flush (written " + line.written + ")");
      must(Array.isArray(line.clean) && line.clean.length > 0,
        "round " + line.round + " reported no committed rows");
    }

    // A FRESH process opens the store. Its page cache is not the writer's.
    const verify = spawnSync(process.execPath, [CHILD, "--verify", dataDir], {
      cwd: root, env, encoding: "utf8", timeout: 60000,
    });
    must(verify.status === 0, "the reload process failed: " + String(verify.stderr || verify.error || "").trim().split("\n").slice(-3).join(" | "));
    const marker = String(verify.stdout || "").split("\n").find((row) => row.startsWith("PB716_LOAD "));
    must(Boolean(marker), "the reload process printed no PB716_LOAD row");
    const loaded = JSON.parse(marker.slice("PB716_LOAD ".length));
    const committed = new Set(done.flatMap((line) => line.clean));
    must(loaded.count >= committed.size,
      "the reload saw " + loaded.count + " rooms but " + committed.size + " distinct rows were committed");
    // Once the window has run, every room has had its slice: the count must be the full set.
    must(loaded.count === ROOMS, "the reload saw " + loaded.count + "/" + ROOMS + " rooms after " +
      (done.length >= STALE_ROUNDS ? "a full flush window" : done.length + " rounds"));

    // No completed round is lost: every row a completed round committed is at that round or newer.
    let checked = 0;
    for (const line of done) {
      for (const id of line.clean) {
        must(Object.prototype.hasOwnProperty.call(loaded.rounds, id), id + " was committed in round " + line.round + " and is gone after the kill");
        const at = loaded.rounds[id];
        must(Number.isFinite(at) && at >= line.round, id + " is at round " + at + " after committing round " + line.round);
        checked += 1;
      }
    }

    // The last completed round is in the store, and no row is staler than one flush window.
    const lastRound = done[done.length - 1].round;
    const newest = Math.max(...Object.values(loaded.rounds).filter(Number.isFinite));
    const oldest = Math.min(...Object.values(loaded.rounds).filter(Number.isFinite));
    must(newest === lastRound, "newest stored round " + newest + " is not the last completed round " + lastRound);
    must(oldest >= lastRound - STALE_ROUNDS, "a row lags at round " + oldest + " outside the " + STALE_ROUNDS + "-round window ending at " + lastRound);

    console.log("pb716_crash_reload ok: " + done.length + " rounds completed, SIGKILL, fresh process read " +
      loaded.count + "/" + ROOMS + " rooms; " + checked + " committed (room,round) rows all present; newest " +
      newest + " = last completed " + lastRound + ", oldest " + oldest + " within the window");
  } finally {
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      try { proc.kill("SIGKILL"); } catch { /* already gone */ }
    }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
