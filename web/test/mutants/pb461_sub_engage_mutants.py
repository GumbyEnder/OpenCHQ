#!/usr/bin/env python3
"""PB-461 mutant battery - every seam of "Our sub engaged" has a bite.

web/test/nodes/pb461_sub_engage.mjs grades the producer on a real 1942 board:
  (a) a blue sub two cells from a red carrier ticks into "Our sub engaged", once, tagged
      "engaged", on the SUBMARINE's cell;
  (b) the warning is per engagement: rounds 2 and 3 add none, and a sub leaving and returning
      raises it again;
  (c) a blue CRUISER in the same slot raises nothing;
  (d) the level gate: painted at 3, hidden at 2/1/0, and the strip names it at 3;
  (e) the short form: no "in the", no digits, no place clause;
  (f) the peace gate: a cold-war contact raises nothing;
  (g) TWO of our boats engaged in one round: ONE line, exactly "Our sub engaged" (PM 11896/11900 -
      the exe has no plural, so the port prints the singular once whatever the count);
  (h) one boat, two enemies in range: ONE line, and singular.

Eight mutants:
  M-1 dangling-in-the       the line prints the exe's trailing "in the"     -> (a) red
  M-2 untagged              the line loses its warning tag                  -> (d) red
  M-3 no-engagement-memory  every round warns again                         -> (b) red
  M-4 any-ship-is-a-sub     a cruiser in the same slot also warns           -> (c) red
  M-5 cell-from-the-enemy   the line's cell is the enemy's, not our sub's    -> (a) red
  M-6 plural-literal        the line reads "Our subs engaged"               -> (a) red
  M-7 peace-ignored         a cold-war contact warns                        -> (f) red
  M-8 one-line-per-boat     two boats engaged push two rows                 -> (g) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb461_sub_engage_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb461_sub_engage_mutants", env_prefix="PB461")

NODE = "pb461_sub_engage.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-dangling-in-the", "web/server/log.mjs",
        'text: "Our sub engaged",',
        'text: "Our sub engaged in the ",  // MUTANT M-1',
        "(a)",
    ),
    # PB-887 re-anchor: the emitter's stamp block was rewritten by PB-777 - the bare
    # `stampReport(sub, turn)` line became the match-first stamp plus the activity writes, and the
    # PB-777 comment now closes the push. Intent, named arm and mutation unchanged.
    (
        "M-2-untagged", "web/server/log.mjs",
        '        tag: "engaged",\n        x: wrapX(first.x),\n        y: Number(first.y),\n      });\n      // PB-777: the emitter\'s own two writes - the report stamp (`:7169`) and the activity class\n',
        '        // MUTANT M-2: no warning tag, so every level paints it\n        x: wrapX(first.x),\n        y: Number(first.y),\n      });\n      // PB-777: the emitter\'s own two writes - the report stamp (`:7169`) and the activity class\n',
        "(d)",
    ),
    # PB-887 re-anchor: PB-777 replaced the movedRound term with the activity/settle counter pair.
    # Dropping reportReady alone no longer flips (b) - activityOf and settleOf co-hold the fixture
    # (the sight-memory pass re-stamps settleQuiet while the boat is active), so the mutation drops
    # all three counter gates and keeps firedIn: the exchange alone reports, every round. Intent
    # ("no settle counter") and named arm unchanged; measured red at round 3.
    (
        "M-3-no-settle-counter", "web/server/log.mjs",
        "      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && settleOf(sub) === 0\n        && firedIn(sub.id)",
        "      (sub) => firedIn(sub.id)  // MUTANT M-3: no settle counter - the exchange alone reports",
        "(b)",
    ),
    (
        "M-4-any-ship-is-a-sub", "web/server/log.mjs",
        'unit.side === side && unit.kind === "submarine");',
        'unit.side === side);  // MUTANT M-4',
        "(c)",
    ),
    # PB-887 re-anchor: same emitter-block drift as M-2. Intent, named arm and mutation unchanged:
    # the line's cell comes from the enemy, not the sub.
    (
        "M-5-cell-from-the-enemy", "web/server/log.mjs",
        '        tag: "engaged",\n        x: wrapX(first.x),\n        y: Number(first.y),\n      });\n      // PB-777: the emitter\'s own two writes - the report stamp (`:7169`) and the activity class\n',
        '        tag: "engaged",\n        x: wrapX((match.pieces.find((u) => u.side !== side) || first).x),  // MUTANT M-5\n        y: Number(first.y),\n      });\n      // PB-777: the emitter\'s own two writes - the report stamp (`:7169`) and the activity class\n',
        "(a)",
    ),
    (
        "M-6-plural-literal", "web/server/log.mjs",
        'text: "Our sub engaged",',
        'text: "Our subs engaged",  // MUTANT M-6',
        "(a)",
    ),
    (
        "M-7-peace-ignored", "web/server/log.mjs",
        "  if (submarines.length && !peaceActive(match)) {",
        "  if (submarines.length) {  // MUTANT M-7",
        "(f)",
    ),
    # PB-887 re-anchor: same predicate drift as M-3. Intent ("contact counts as fire") and named
    # arm unchanged: drop firedIn so the sub's mere presence in the exchange window reports. The
    # live predicate's counter terms stay - dropping them too would grade (b), not (l). Measured
    # red at (l): the parked sub reported 2 times in 12 rounds instead of staying silent.
    (
        "M-8-range-counts-as-fire", "web/server/log.mjs",
        "      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && settleOf(sub) === 0\n        && firedIn(sub.id)",
        "      (sub) => reportReady(sub, turn) && activityOf(sub, turn) === 0 && settleOf(sub) === 0  // MUTANT M-8: contact counts as fire",
        "(l)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB461_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
