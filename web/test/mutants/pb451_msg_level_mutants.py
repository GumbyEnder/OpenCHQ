#!/usr/bin/env python3
"""PB-451 mutant battery - each warning surface that used to ignore the Message Level has a bite.

web/test/nodes/pb451_msg_level_surfaces.mjs drives a real 1942 board: a red tank five cells from the
blue capital raises the serious alarm AND a spotted sighting in one round, and a second board makes
two tanks fight so an UNTAGGED crisis line with a cell exists.

  M-1 strip-ignores-level   newestCrisis reads the raw buffer -> (c) red, the strip names a sighting
                            the level hides
  M-2 banner-ignores-level  alarmVisibleAt returns true -> (a) red, level 0 keeps the alarm
  M-3 no-repaint            cycleMessageLevel stops repainting the strip and the banner -> (e) red,
                            the level changes on the readout only

Each mutant must red on ITS OWN arm; "red as required" means rc != 0 AND the arm's sentence is in
the output. The clean tree is graded first and the tree is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb451_msg_level_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after. OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb451_msg_level_mutants", env_prefix="PB451")

NODE = "pb451_msg_level_surfaces.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-strip-ignores-level", "web/public/logview.mjs",
        "export function newestCrisis(state, level = null) {\n  const lines = paintedLines(state, level);",
        "export function newestCrisis(state, level = null) {\n  const lines = state.lines.slice();  // MUTANT M-1: the level is not consulted",
        "(c)",
    ),
    (
        "M-2-banner-ignores-level", "web/public/messagelevel.mjs",
        "export function alarmVisibleAt(level) {\n  return showsLineAt(level, \"serious\");",
        "export function alarmVisibleAt(level) {\n  return true;  // MUTANT M-2: the alarm is always up",
        "(a)",
    ),
    (
        # PB-909 batch-5 re-anchor: PB-774 inserted the dispatch-pick repaint (drawMatch) between
        # paintAlarm() and the say() line, so the 3-line anchor no longer exists. The 2-line pair
        # is unique in app.js; the mutation still removes both repaints the (e) arm grades.
        "M-3-no-repaint", "web/public/app.js",
        "  paintCrisisStrip();\n  paintAlarm();\n",
        "  // MUTANT M-3: a level change repaints nothing but the readout\n",
        "(e)",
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
    print("\nPB451_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
