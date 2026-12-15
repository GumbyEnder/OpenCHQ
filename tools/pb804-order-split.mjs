#!/usr/bin/env node
// PB-804 — pair one perf run's answered orders with the server's own three stamps, and show the split.
//
//   node tools/pb804-order-split.mjs --perf=<perf-<sha>-<stamp>.json> [--base=<url>] [--out=<dir>]
//
// The probe (tools/pb790-perf-probe.mjs --phases=c --order-samples=N) measures the page's own round
// trip per answered order: tSend (the client's send of the order frame) and tAck (the socket's
// `ordered` frame). The server, started with OPENCHQ_ORDER_STAMPS=1, stamps three points per order
// and answers them at /api/order-stamps: arrival (i), after tellRoom's room frame (ii), after the
// `ordered` reply (iii). Both sides are keyed by the order's own id, so the arithmetic below never
// compares a client clock with a server clock:
//
//   rtt      = tAck - tSend                      (client clock, the whole round trip)
//   server   = (iii).at - (i).at                 (server clock, arrival to reply written)
//   edge     = rtt - server                      (everything not inside this process)
//   queueIn  = (ii).at - (i).at                  (read, parse, the order rule, tellRoom's write)
//   answer   = (iii).at - (ii).at                (the `ordered` reply's own write)
//
// A sample over 500 ms is split with that arithmetic and named, not labelled. The tool refuses when
// the served build has no stamps (404) rather than printing zeros: a missing stamp is not a fast one.
//
// Exit: 0 paired and written | 2 bad invocation | 3 the served build has no stamps | 4 unreadable perf
//       5 nothing paired.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function arg(name, fallback = "") {
  const hit = process.argv.find((v) => v.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
}

const perfPath = arg("perf");
if (!perfPath) {
  console.error("usage: node tools/pb804-order-split.mjs --perf=<perf json> [--base=<url>] [--out=<dir>]");
  process.exit(2);
}

let perf;
try {
  perf = JSON.parse(readFileSync(path.resolve(perfPath), "utf8"));
} catch (err) {
  console.error("cannot read the perf json at " + perfPath + ": " + (err && err.message ? err.message : err));
  process.exit(4);
}
const base = String(arg("base", perf.base || "")).replace(/\/+$/, "");
if (!base) {
  console.error("the perf json carries no base; pass --base=<url>");
  process.exit(2);
}
const sha = String(perf.sha || perf.short || "unknown");
const samples = (perf.order && Array.isArray(perf.order.samples)) ? perf.order.samples : [];

const res = await fetch(base + "/api/order-stamps");
const body = await res.json().catch(() => ({}));
if (res.status !== 200 || body.on !== true) {
  console.error("REFUSING: " + base + " answers " + res.status + " for /api/order-stamps (" +
    JSON.stringify(body.error || body) + "). A sample without stamps cannot be split.");
  process.exit(3);
}
if (String(body.commit || "") !== sha && !String(body.commit || "").startsWith(sha.slice(0, 7))) {
  console.error("REFUSING: the perf run measured " + sha + " but the stamps answer from " + String(body.commit || "unknown"));
  process.exit(3);
}

const rows = new Map();
for (const row of body.rows || []) if (row && row.id !== null && row.id !== undefined) rows.set(String(row.id), row);

const round3 = (v) => Math.round(Number(v) * 100) / 100;
const paired = [];
const unpaired = [];
for (const sample of samples) {
  if (!Number.isFinite(sample.ms) || sample.ackId === null || sample.ackId === undefined) {
    unpaired.push({ i: sample.i, why: sample.error ? "unanswered: " + sample.error : "no order id on the answer" });
    continue;
  }
  const row = rows.get(String(sample.ackId));
  if (!row) {
    unpaired.push({ i: sample.i, why: "no stamp row for id " + sample.ackId });
    continue;
  }
  const rtt = Number.isFinite(sample.tSend) && Number.isFinite(sample.tAck) ? sample.tAck - sample.tSend : null;
  const server = row.afterSend.at - row.arrival.at;
  const queueIn = row.afterTellRoom.at - row.arrival.at;
  const answer = row.afterSend.at - row.afterTellRoom.at;
  paired.push({
    i: sample.i,
    board: sample.board ?? null,
    round: row.round,
    piece: sample.piece || row.piece,
    id: String(sample.ackId),
    totalMs: round3(sample.ms),
    inputMs: sample.split ? sample.split.inputMs : null,
    paintMs: sample.split ? sample.split.paintMs : null,
    rttMs: rtt === null ? null : round3(rtt),
    serverMs: round3(server),
    edgeMs: rtt === null ? null : round3(rtt - server),
    queueInMs: round3(queueIn),
    answerMs: round3(answer),
    roomBytes: {
      arrival: row.arrival.roomBytes,
      afterTellRoom: row.afterTellRoom.roomBytes,
      afterSend: row.afterSend.roomBytes,
    },
    tickMs: {
      arrival: row.arrival.tickMs,
      afterTellRoom: row.afterTellRoom.tickMs,
      afterSend: row.afterSend.tickMs,
    },
    tickEndAgoMs: row.arrival.tickEndAgoMs,
  });
}

if (!paired.length) {
  console.error("REFUSING: none of " + samples.length + " samples paired with a stamp row (" +
    JSON.stringify(unpaired.slice(0, 5)) + ")");
  process.exit(5);
}

const stats = (values) => {
  const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  const at = (p) => list[Math.min(list.length - 1, Math.max(0, Math.round((p / 100) * (list.length - 1))))];
  return { n: list.length, p50: round3(at(50)), p95: round3(at(95)), max: round3(list[list.length - 1]) };
};

const summary = {
  sha,
  base,
  answered: paired.length,
  unpaired,
  rtt: stats(paired.map((s) => s.rttMs)),
  server: stats(paired.map((s) => s.serverMs)),
  edge: stats(paired.map((s) => s.edgeMs)),
  queueIn: stats(paired.map((s) => s.queueInMs)),
  answer: stats(paired.map((s) => s.answerMs)),
  over500: paired.filter((s) => s.totalMs > 500).length,
};

const lines = [];
lines.push("# PB-804 order stamp split — served " + sha + " from " + base);
lines.push("");
lines.push("answered " + paired.length + " / samples read " + samples.length + ", unpaired " + unpaired.length);
for (const key of ["rtt", "server", "edge", "queueIn", "answer"]) {
  const s = summary[key];
  lines.push("  " + key.padEnd(8) + (s ? " p50 " + s.p50 + "  p95 " + s.p95 + "  max " + s.max + "  (n " + s.n + ")" : " (none)"));
}
lines.push("");
lines.push("| i | board | round | piece | total | input | rtt | server | edge | queueIn | answer | roomBytes i/ii/iii | tickMs i/ii/iii | tickEndAgo |");
lines.push("|---|-------|-------|-------|-------|-------|-----|--------|------|---------|--------|--------------------|-----------------|------------|");
for (const s of paired) {
  lines.push("| " + [s.i, s.board, s.round, s.piece, s.totalMs, s.inputMs, s.rttMs, s.serverMs, s.edgeMs,
    s.queueInMs, s.answerMs,
    s.roomBytes.arrival + "/" + s.roomBytes.afterTellRoom + "/" + s.roomBytes.afterSend,
    s.tickMs.arrival + "/" + s.tickMs.afterTellRoom + "/" + s.tickMs.afterSend,
    s.tickEndAgoMs].join(" | ") + " |");
}
lines.push("");
const over = paired.filter((s) => s.totalMs > 500);
lines.push("## Every sample over 500 ms, split");
if (!over.length) lines.push("");
if (!over.length) lines.push("none of " + paired.length + " answered samples is over 500 ms (max " + stats(paired.map((s) => s.totalMs)).max + " ms)");
for (const s of over) {
  lines.push("");
  lines.push("i=" + s.i + " board " + s.board + " round " + s.round + " " + s.piece + ": " + s.totalMs + " ms total");
  lines.push("  " + s.totalMs + " = " + s.inputMs + " input + " + s.rttMs + " rtt + " + s.paintMs + " paint");
  lines.push("  " + s.rttMs + " rtt = " + s.edgeMs + " edge + " + s.serverMs + " server");
  lines.push("  " + s.serverMs + " server = " + s.queueInMs + " queueIn (arrival->afterTellRoom) + " + s.answerMs + " answer (afterTellRoom->afterSend)");
  lines.push("  room frame bytes " + s.roomBytes.arrival + " -> " + s.roomBytes.afterTellRoom + " -> " + s.roomBytes.afterSend +
    "; bot tick " + s.tickMs.arrival + "/" + s.tickMs.afterTellRoom + "/" + s.tickMs.afterSend + " ms, last tick ended " + s.tickEndAgoMs + " ms before arrival");
}
const report = lines.join("\n") + "\n";

const outDir = path.resolve(arg("out", path.dirname(path.resolve(perfPath))));
mkdirSync(outDir, { recursive: true });
const stamp = path.basename(perfPath, ".json").replace(/^perf-/, "");
writeFileSync(path.join(outDir, "split-" + stamp + ".json"), JSON.stringify({ summary, paired }, null, 2) + "\n");
writeFileSync(path.join(outDir, "split-" + stamp + ".md"), report);
process.stdout.write(report);
