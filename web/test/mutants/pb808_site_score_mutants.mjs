// PB-808 mutants: the site shortlist and its pairing pass must have teeth.
//
//   node web/test/mutants/pb808_site_score_mutants.mjs [repo-root]
//
// Each mutant is one textual flip on web/server/bot.mjs, run through run-one-node.mjs on the node
// that owns the arm (pb808_site_score), then restored from the bytes read before the run (md5
// verified). This script is the only writer; it exits non-zero if a restore fails, a mutant stays
// green, or a mutant reds some OTHER arm than the one it names.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(here, "..", "..", ".."));
const BOT = path.join(ROOT, "web", "server", "bot.mjs");
const RUNNER = path.join(ROOT, "web", "test", "run-one-node.mjs");
const NODE = "pb808_site_score.mjs";

const md5 = (buffer) => createHash("md5").update(buffer).digest("hex");

const MUTANTS = [
  {
    // The retired form itself: the entry's weight back to strength/25. The shortlist still exists,
    // the pairing still runs, so only the arm that grades the MAGNITUDE can name this.
    id: "M-1-weight-is-strength-over-25",
    from: "    let weight = Math.trunc(((radius - route) * value) / 100);              // 107e:1321-1338\n",
    to: "    let weight = Math.trunc(value / 25);                                    // MUTANT\n",
    expect: "PB808-enemy-beside",
  },
  {
    // The pairing removed: the shortlist summed as it stands. Equal forces then read a difference
    // instead of a cancellation.
    id: "M-2-no-pairing-pass",
    from: "function pairSum(rows) {\n  let sum = 0;",
    to: "function pairSum(rows) {\n  if (rows) return rows.reduce((acc, row) => acc + row.score, 0);\n  let sum = 0;",
    expect: "PB808-paired",
  },
  {
    // The route floor dropped: a route under 3 cells keeps charging the piece, so a neighbour is
    // read as if it had to march to the site.
    id: "M-3-route-floor-dropped",
    from: "    if (route < 3) route = 0;                                               // 107e:1316-131c\n",
    to: "    if (route < 0) route = 0;                                               // MUTANT\n",
    expect: "PB808-route-floor",
  },
  {
    // The hostile ladder dropped: every hostile enters at the same confidence the first one does.
    id: "M-4-hostile-ladder-dropped",
    from: "      penalty += ladder;\n      ladder = ladder >> 1;\n",
    to: "      penalty += 0;                                                          // MUTANT\n",
    expect: "PB808-enemy-beside",
  },
  {
    // The exe's own-site flip dropped from the literal return value.
    id: "M-5-exe-sign-flip-dropped",
    from: "  if (siteSideBand(site, side) === side) sum = -sum;\n",
    to: "  if (siteSideBand(site, side) === side && false) sum = -sum;               // MUTANT\n",
    expect: "PB808-exe-sign",
  },
  {
    // The friend collection threshold dropped to the hostile's: a thin garrison starts answering
    // threats it should not be able to answer at all.
    id: "M-6-friend-threshold-dropped",
    from: "    if (value <= sign * 10 + 10) continue;                                  // 107e:12f3-1306\n",
    to: "    if (value <= sign * 10) continue;                                       // MUTANT\n",
    expect: "PB808-friend-threshold",
  },
  {
    // The neutral band dropped: the retired `piece.side === site.owner` reading, under which a
    // NEUTRAL site has no owner and the acting seat's own units are collected as hostiles.
    id: "M-7-neutral-band-uses-owner",
    from: "    const friend = piece.side === siteSideBand(site, side);                 // 107e:11c6-11db\n",
    to: "    const friend = piece.side === site.owner;                               // MUTANT\n",
    expect: "PB808-neutral-band",
  },
];

const original = readFileSync(BOT);
const originalMd5 = md5(original);
let reds = 0;
const failures = [];

for (const mutant of MUTANTS) {
  const text = original.toString("utf8");
  if (!text.includes(mutant.from)) {
    failures.push(mutant.id + ": the flip text is not in bot.mjs (drift)");
    continue;
  }
  writeFileSync(BOT, text.replace(mutant.from, mutant.to));
  const run = spawnSync(process.execPath, [RUNNER, ROOT, NODE], { encoding: "utf8" });
  writeFileSync(BOT, original);
  if (md5(readFileSync(BOT)) !== originalMd5) {
    failures.push(mutant.id + ": RESTORE FAILED - bot.mjs is not the bytes it started with");
    break;
  }
  const output = String(run.stdout || "") + String(run.stderr || "");
  const named = output.includes(mutant.expect);
  const red = run.status !== 0;
  if (red && named) {
    reds += 1;
    console.log("RED  " + mutant.id + " -> " + mutant.expect);
  } else {
    failures.push(mutant.id + ": " + (red ? "went red on the wrong arm" : "stayed GREEN")
      + " (expected " + mutant.expect + ")");
    console.log("BAD  " + mutant.id + "\n" + output.trim().split("\n").slice(-3).join("\n"));
  }
}

writeFileSync(BOT, original);
const finalMd5 = md5(readFileSync(BOT));
if (finalMd5 !== originalMd5) failures.push("final restore: bot.mjs md5 " + finalMd5 + " != " + originalMd5);

if (failures.length) {
  console.error("PB808_MUTANTS FAIL");
  for (const line of failures) console.error("  " + line);
  process.exit(1);
}
console.log("PB808_MUTANTS OK " + reds + "/" + MUTANTS.length + " red by name, control green, bot.mjs md5 " + finalMd5);
