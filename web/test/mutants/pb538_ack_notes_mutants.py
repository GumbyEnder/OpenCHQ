#!/usr/bin/env python3
"""PB-538 mutant battery - the ack-note page leg must bite when a kept note is no longer kept.

tests/e2e/pb538-acknotes.mjs flies two missions whose event notes the Log does NOT carry and grades
each note on the message bar exactly once (ring row present, and still one three seconds later):

  paradrop            the drop writes no Log row at all;
  cap_while_inactive  a CAP flown while the plane is still away stacks its rounds; the Log has none.

The gate is ACK_NOTE_KEEPS in web/public/app.js: an event's note is suppressed on the ack that
settles the seat's own mission unless the event type is in that set. The card (PM 12707) asks for one
mutant that removes paradrop from the set and turns the leg red. M-2 does the same for the CAP row,
because a battery that only proves one of the two kept types is only half the leg's subject.

M-1 paradrop-not-kept      "paradrop" dropped from ACK_NOTE_KEEPS        -> the drop note arm
M-2 inactive-cap-not-kept  "cap_while_inactive" dropped from the set      -> the CAP note arm

"red as required" means rc != 0 AND the output carries the arm's own FAIL line.

Usage:  python3 web/test/mutants/pb538_ack_notes_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

from _harness import battery, run_under_host_lock

WT, LOG = battery("pb538_ack_notes_mutants", env_prefix="PB538")

LEG = "tests/e2e/pb538-acknotes.mjs"
APP = "web/public/app.js"
ANCHOR = 'const ACK_NOTE_KEEPS = new Set(["transfer", "paradrop", "cap_while_inactive"]);'

ARMS = {
    "paradrop": "the paradrop note reaches the bar exactly once",
    "cap": "the inactive-CAP note reaches the bar exactly once",
}

MUTANTS = [
    ("M-1-paradrop-not-kept", ANCHOR,
     'const ACK_NOTE_KEEPS = new Set(["transfer", "cap_while_inactive"]); // MUTANT M-1',
     ARMS["paradrop"]),
    ("M-2-inactive-cap-not-kept", ANCHOR,
     'const ACK_NOTE_KEEPS = new Set(["transfer", "paradrop"]); // MUTANT M-2',
     ARMS["cap"]),
]


def run_leg(tag):
    out = pathlib.Path(tempfile.mkdtemp(prefix="pb538-" + tag + "-"))
    proc = subprocess.run(
        ["node", LEG, "--out=" + str(out)], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=420,
    )
    return proc.returncode, proc.stdout


def run_battery():
    rows = []
    logs = []

    rc, out = run_leg("clean")
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % LEG)
    logs.append("===== clean (rc=%d)\n%s" % (rc, out))

    for name, old, new, arm in MUTANTS:
        target = WT / APP
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess"
                  % (text.count(old), APP))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_leg(name)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = ("PASS(red %s)" % arm) if (rc != 0 and found) else ("FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm))
        rows.append((name + " -> " + LEG, verdict, rc))
        logs.append("===== %s (rc=%d)\n%s" % (name, rc, out))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-56s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB538_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


def main():
    """PB-1091: refuse a concurrent run instead of grading a load-contaminated wall window."""
    return run_under_host_lock("PB538", run_battery, why=(
        "this battery's leg grades note stillness across fixed three-second windows (tests/e2e/pb538-acknotes.mjs:324-326,:374-376); a concurrent run stretches or delays what lands inside them."))

if __name__ == "__main__":
    sys.exit(main())
