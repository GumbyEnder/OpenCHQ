// PB-992: the mandatory peace window is a COUNTDOWN THAT NEVER RISES. A beat stamped with a clock
// EARLIER than the window's last tick - a rewind: an NTP step, a save/resume, a reload, a stalled
// process whose stamp ran ahead - spends nothing and re-stamps, so the window can never mint peace
// time. Manual p.31 (70-page edition, verified against the printed page): "Peace lasts for a pre-set
// amount of time, depending upon the scenario. A counter in Monitor One tells you how much time
// remains in mandatory peace; after that, either player can start the war by pressing Begin
// Hostilities/Cease Fire." The window is a count of "time REMAINS" - it only runs down.
//
// Verify-first census (this card, house rule #19219 item 3): the peacetime / diplomacy / pacing
// domain is densely pinned, so the seam below was chosen against every merged guard AND the unmerged
// siblings on both remotes. pb507_peaceclock grades the window's arithmetic (seeds 7646/19115, rate
// 59.17, display divisor 63.717, hold pause, the no-backlog rule, clamp-at-zero, never-re-arm) and
// the lobby's speed-0 wiring; pb642_peace_deadline grades the deadline; pb245 / pb245b /
// pb245_peace_control grade the peace state and the Begin Hostilities control; pb268 grades peace
// income; t035 the cold-war economy. Diplomacy: pb874 / pb374 / pb226 / pb235 / pb236 grade foreign
// aid; pb200 / pb250 grade the ceasefire proposal and the bot answer; UNMERGED pb871_war_status
// (8fd62458) grades the resumeWar ladder and the consent gate, pb956_peacetime_order_gates (344e984f)
// the transfer/destination war doors, pb952 (14e9c28b) the launch side. Era gates: pb523 (nuke/intel),
// late_kit + t022 (the kit), UNMERGED pb955 (ac5fd302, oil), pb960 (5804a9f0, buy), pb973 (0b381dbc,
// satellite). Pacing: pb129 / pb164 / pb935 / speeds grade the speed ladder; UNMERGED pb978 (0c2ff37a)
// the round-clock stamps. pb656 grades the 2023 deal and its era scope (arm e: 1918/1942/1986/9999
// keep their byte-identical owner tables).
//
// DARK until this pin: stepPeace's rewind guard (peace.mjs, the `now < last` clause of the first-beat
// guard). pb507 drives the clock strictly FORWARD - first beat, forward beats, a hold, a 60 s FORWARD
// gap, the clamp - and never stamps a beat EARLIER than the last; no node on the tree, merged or
// unmerged, grades a rewound stamp. The guard is load-bearing: drop the `now < last` clause and a
// rewind falls through to the spend line, where (now - last) is NEGATIVE, so `units - (negative)`
// pushes the window ABOVE the deal's seed - the Monitor One counter would run UP, minting mandatory
// peace the scenario never dealt - and nothing on the tree would red. This pin completes pb507's
// "the window never rises" invariant for the rewind case; it does NOT re-grade pb507's forward
// arithmetic, the seeds, the display divisor, the hold pause or the backlog rule.
//
// Arms (stepPeace is pure arithmetic on match.peace - no tick, no board extract, no server, no clock):
//   (pb992-rewind-spends-nothing)               A. a beat stamped before the window's last tick spends
//                                                 nothing, leaves the units at the seed, and re-stamps
//                                                 tickedAt to the rewound stamp
//   (pb992-forward-resumes-from-rewound-stamp)  B. the next forward beat spends rate x the delta from
//                                                 the REWOUND stamp (not the stale one), and the units
//                                                 land at seed minus that spend
//   (pb992-window-never-rises)                  C. across a rewind-heavy beat sequence the units never
//                                                 exceed the seed - the counter cannot run up
//
// The rate is the shipped 59.17 units/s and the seed the shipped 1986 figure 7646 (0x1DDE), forced
// hermetically by withShippedPeace exactly the way pb507_peaceclock does, so the pin grades the same
// numbers under any ambient OPENCHQ_CONFIG (the suite's config clears the seeds; this pin carries its
// own). Every forward delta stays inside PEACE_BEAT_MAX_MS (2000) so the backlog guard never fires.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stepPeace } from "../../server/peace.mjs";
import { peaceRules, resetRules } from "../../server/rules.mjs";

export const name = "pb992_peace_window_rewind";

const here = path.dirname(fileURLToPath(import.meta.url));
const shippedPath = path.resolve(here, "..", "..", "..", "config", "game.json");

const SEED = 7646; // the shipped 1986 mandatory seed (0x1DDE), pb507 / PB-507
const RATE = 59.17; // the shipped unitsPerSecond, pb507 / PB-495 capture

function windowAt(units, tickedAt) {
  return {
    round: 0,
    over: false,
    peace: { active: true, since: 0, units, tickedAt, by: null, brokenBy: null, coldWar: true },
  };
}

// The window's numbers live in config, and the SUITE runs its server on a config that clears the
// seeds, so this pin forces the shipped peace block hermetically - the same withShippedPeace shape
// pb507_peaceclock uses. It restores the ambient OPENCHQ_CONFIG and the rules cache on the way out.
async function withShippedPeace(fn) {
  const base = process.env.OPENCHQ_CONFIG || shippedPath;
  const cfg = JSON.parse(readFileSync(base, "utf8"));
  cfg.peace = {
    ...(cfg.peace || {}),
    mandatoryUnits: { "1986": SEED, "2023": 19115 },
    unitsPerSecond: RATE,
    displayUnitsPerSecond: 63.717,
  };
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb992-cfg-"));
  const file = path.join(dir, "game.json");
  writeFileSync(file, JSON.stringify(cfg, null, 2));
  const before = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = file;
  resetRules();
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = before;
    resetRules();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover temp dir is not a failure */ }
  }
}

export async function run() {
  await withShippedPeace(() => {
    const fails = [];
    const want = (cond, arm, msg) => { if (!cond) fails.push("(" + arm + ") " + msg); };
    const near = (actual, expected, tol, arm, msg) => {
      if (!(Math.abs(Number(actual) - expected) <= tol)) {
        fails.push("(" + arm + ") " + msg + ": expected " + expected + " +/- " + tol + ", got " + actual);
      }
    };
    const rate = peaceRules().unitsPerSecond;

    // ---- A. a rewound beat spends nothing, holds the seed, and re-stamps ------------------------
    {
      const match = windowAt(SEED, 10000);
      const spent = stepPeace(match, 5000, true); // 5000 < 10000: a rewind
      want(spent === 0, "pb992-rewind-spends-nothing",
        "a rewound beat must spend nothing, got: " + spent);
      want(match.peace.units === SEED, "pb992-rewind-spends-nothing",
        "a rewound beat must leave the units at the seed, got: " + match.peace.units);
      want(match.peace.tickedAt === 5000, "pb992-rewind-spends-nothing",
        "a rewound beat must re-stamp tickedAt to the rewound stamp, got: " + match.peace.tickedAt);
    }

    // ---- B. the next forward beat spends from the REWOUND stamp, not the stale one ---------------
    {
      const match = windowAt(SEED, 10000);
      stepPeace(match, 5000, true); // rewind: tickedAt = 5000, units hold at the seed
      const spent = stepPeace(match, 6500, true); // forward: 6500 - 5000 = 1500 ms
      near(spent, rate * 1.5, 1e-6, "pb992-forward-resumes-from-rewound-stamp",
        "the forward beat must spend rate x the delta from the rewound stamp");
      near(match.peace.units, SEED - rate * 1.5, 1e-6, "pb992-forward-resumes-from-rewound-stamp",
        "the units must land at the seed minus the forward spend");
      want(match.peace.tickedAt === 6500, "pb992-forward-resumes-from-rewound-stamp",
        "the forward beat must stamp tickedAt, got: " + match.peace.tickedAt);
    }

    // ---- C. the window never rises across a rewind-heavy sequence --------------------------------
    {
      const match = windowAt(SEED, 10000);
      // forward, rewind, forward, rewind, forward, rewind - every forward delta inside the beat max.
      const beats = [11000, 9000, 10000, 8000, 9500, 7000];
      let rose = false;
      for (const stamp of beats) {
        stepPeace(match, stamp, true);
        if (match.peace.units > SEED) rose = true;
      }
      want(!rose, "pb992-window-never-rises",
        "the window rose above the seed across rewinds: units " + match.peace.units + " > " + SEED);
      want(match.peace.units <= SEED, "pb992-window-never-rises",
        "the final units must not exceed the seed, got: " + match.peace.units);
    }

    if (fails.length) throw new Error(fails.join("\n"));
    console.log("pb992 ok: the mandatory peace window never rises - a rewound beat spends nothing and "
      + "re-stamps, and the next forward beat spends from the rewound stamp (rate " + rate + " units/s, seed " + SEED + ")");
  });
}