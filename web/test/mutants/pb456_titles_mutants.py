#!/usr/bin/env python3
"""PB-456 mutant battery - each half of the title gate has a bite.

web/test/nodes/pb456_titles.mjs grades two things: the sentence a player reads (and hears) on the
Message Level control, and every `.title =` / aria-label assignment under web/public. A battery that
only restores the old tooltip would prove the sentence arm; these four also prove the source scanner
and the "the note moved, it was not deleted" arm.

  M-1-title-prose        messageLevelTitle() puts provenance and the line reference back -> (A) red,
                         the tooltip is no longer the pinned sentence
  M-2-satellite-prose    the Satellites tooltip gains a ticket id -> (B) red, the source scanner sees an
                         assignment line with bookkeeping in it (this is the class the ticket named,
                         on a control the ticket did not touch)
  M-3-paths-prose        the Show Paths tooltip grows a clause -> (C) red, the pinned sentence is gone
                         (this arm is the one the scanner cannot catch: no ticket id, no line ref)
  M-4-note-deleted       render.mjs's comment loses the default-off note -> (C) red, the fact died
                         with the sentence instead of moving into the source

Each mutant must red on ITS OWN arm: rc != 0 AND the arm's sentence in the output. The clean tree is
graded first and the tree is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb456_titles_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after. OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb456_titles_mutants", env_prefix="PB456")

NODE = "pb456_titles.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-title-prose", "web/public/messagelevel.mjs",
        '  return "Message level " + at + " of 3: " + MESSAGE_LEVEL_MEANING[at] + ". Click to cycle.";',
        '  return "Message level " + at + " of 3: " + MESSAGE_LEVEL_MEANING[at] + ". Click to cycle."\n'
        '    + " The original sets no default level (PB-451: manual p.32 l.1031).";',
        "messageLevelTitle(3) reads",
    ),
    (
        "M-2-satellite-prose", "web/public/app.js",
        '  sats.title = "Satellite Mode (S): both sides\' satellites and the ground each one scans. The same view "\n'
        '    + "the key reaches.";',
        '  sats.title = "Satellite Mode (S): both sides\' satellites and the ground each one scans. The same view "\n'
        '    + "the key reaches (PB-272).";',
        "title assignment(s) carry port bookkeeping",
    ),
    (
        "M-3-paths-prose", "web/public/app.js",
        '  paths.title = "Show Paths (D): every own unit\'s ordered path as a line, in the whole-world view and "\n'
        '    + "in zoom.";',
        '  paths.title = "Show Paths (D): every own unit\'s ordered path as a line, in the whole-world view and "\n'
        '    + "in zoom. Off on first load is the setting\'s own default.";',
        "the Show Paths tooltip reads",
    ),
    (
        "M-4-note-deleted", "web/public/render.mjs",
        "  // is this port's choice (PB-456: the note lives here, not in the button's tooltip). It gates the",
        "  // is the toggle's own state. It gates the",
        "render.mjs no longer records",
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
    print("\nPB456_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
