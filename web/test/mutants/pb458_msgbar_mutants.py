#!/usr/bin/env python3
"""PB-458 mutant battery - every seam the Previous Message control stands on has a bite.

web/test/nodes/pb458_previous_message.mjs grades the module on its own state machine plus the page's
own source:
  (a) the ring: exactly 30 kept, a 31st drops the oldest, one copy per message (a resync replay is
      not 30 copies);
  (b) the message level decides what a step can reach: a sighting is unreachable at level 2, a threat
      and a serious warning survive it, and level 0 leaves only the lines that were never warnings;
  (c) the step: back walks one message at a time (skipping what the level hides), forward walks back
      up, past the newest the bar is LIVE again rather than stuck on the last review, and a new
      message while reviewing lands the bar back on live;
  (d) a reviewed line is HELD, not toasted: it must not expire on PB-137's acknowledgement timer;
  (e) the page carries the control and feeds the ring from the LIVE log frame only;
  (f) the four kinds Manual p.19 l.502-504 puts on the bar reach it - a crisis warning, an opponent's
      typed message, a capture announcement and an air-mission result - and the level gates them at
      ENTRY, so a line a level hides never enters the ring at all.

Eight mutants:
  M-1 keep-31            the ring keeps one more than the manual's number            -> (a) red
  M-2 level-ignored      a step ignores the message level and reaches every line      -> (b) red
  M-3 forward-never-live forward past the newest clamps instead of going live        -> (c) red
  M-4 review-toasted     a reviewed line is armed on the ack timer after all         -> (d) red
  M-5 push-keeps-review  a new message no longer returns the bar to live             -> (c) red
  M-6 entry-gate-open    the level no longer gates what enters the ring              -> (f) red
  M-7 warnings-only      the page drops the capture and air lines the server marked  -> (e) red
  M-8 capture-unmarked   the server stops marking a capture for the bar              -> (f) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb458_msgbar_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb458_msgbar_mutants", env_prefix="PB458")

NODE = "pb458_previous_message.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-keep-31", "web/public/msgbar.mjs",
        "  if (state.lines.length > keep) {",
        "  if (state.lines.length > keep + 1) {  // MUTANT M-1",
        "(a)",
    ),
    (
        "M-2-level-ignored", "web/public/msgbar.mjs",
        "    if (showsLineAt(level, state.lines[i].tag)) out.push(i);",
        "    if (true) out.push(i);  // MUTANT M-2: the level no longer decides what a step reaches",
        "(b)",
    ),
    (
        "M-3-forward-never-live", "web/public/msgbar.mjs",
        "  if (!after.length) {\n    state.at = -1;\n    return null;\n  }",
        "  if (!after.length) {  // MUTANT M-3: forward sticks on the newest instead of going live\n    state.at = shown[shown.length - 1];\n    return state.lines[state.at];\n  }",
        "(c)",
    ),
    (
        "M-4-review-toasted", "web/public/flash.mjs",
        "  function hold(text) {\n    if (timer !== null) {\n      clearTimer(timer);\n      timer = null;\n    }\n    if (element) element.textContent = text || \"\";\n  }",
        "  function hold(text) {  // MUTANT M-4: a reviewed line expires on the ack timer anyway\n    say(text);\n  }",
        "(d)",
    ),
    (
        "M-5-push-keeps-review", "web/public/msgbar.mjs",
        "  state.at = -1;\n  return 1;",
        "  return 1;  // MUTANT M-5: a new message leaves the review where it was",
        "(c)",
    ),
    (
        "M-6-entry-gate-open", "web/public/msgbar.mjs",
        "  if (!showsLineAt(level, line.tag)) return 0;",
        "  if (false) return 0;  // MUTANT M-6: the level no longer gates what enters the ring",
        "(f)",
    ),
    (
        "M-7-warnings-only", "web/public/app.js",
        "        if (line && (line.tag || line.bar === true)) {",
        "        if (line && line.tag) {  // MUTANT M-7: the marked capture and air lines never reach the bar",
        "(e)",
    ),
    (
        "M-8-capture-unmarked", "web/server/log.mjs",
        '"We liberated " + name + where : name + " was lost" + where, null, null, null, true);',
        '"We liberated " + name + where : name + " was lost" + where);  // MUTANT M-8: the capture is never marked for the bar',
        "(f)",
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
    print("\nPB458_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
