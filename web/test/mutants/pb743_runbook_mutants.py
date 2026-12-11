#!/usr/bin/env python3
"""PB-743a mutant battery - the runbook's coverage, graded from the outside.

web/test/nodes/pb743_dosbox_runbook.mjs reads the ledger's OPEN status cells and the book's entries
and reds on a gap. This battery proves the node is not asleep on the four ways the deliverable can
be got wrong:

  M-1-link-removed     one open row's id cell loses its runbook link (a hand-edited ledger, or a  -> the R-33 link line
                       regeneration that dropped the cell)
  M-2-entry-for-settled  the book grows an entry for a row whose status cell is SETTLED (R-18 is   -> the R-18 line
                       the trap: it keeps `DOSBOX` in its method cell)
  M-3-field-dropped    a COMPLETE entry's `read` field is renamed, so the entry no longer says     -> the R-59 read line
                       what to read
  M-4-breakpoint-invented  a COMPLETE entry's `seg:off` is moved to an address no cite backs       -> the 3711:0999 line

Each mutant must red the NODE (rc != 0) AND the output must carry the named line - "red as
required" is rc != 0 plus the named text, because a node that dies early would otherwise pass as a
catch. The clean tree is graded first and every mutant is restored byte-for-byte.

M-4 is the rule the card states: no invented breakpoint. A runbook that quietly retargets a
breakpoint is worse than no runbook, because the run then reads a real number off the wrong code.

Usage:  python3 web/test/mutants/pb743_runbook_mutants.py [--worktree <path>] [--log <path>]
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb743_runbook_mutants", env_prefix="PB743")

NODE = "pb743_dosbox_runbook.mjs"
RUNNER = "web/test/run-one-node.mjs"
LEDGER = "docs/re/UNVERIFIED_LEDGER.md"
BOOK = "docs/re/DOSBOX_RUNBOOK.md"
NOTE = "docs/re/DOSBOX_DERIVATIONS.md"

MUTANTS = [
    (
        "M-1-link-removed", LEDGER,
        " [runbook](DOSBOX_RUNBOOK.md#r-33)",
        "",
        ("R-33 is open but its ledger row carries no runbook link",),
    ),
    (
        "M-2-entry-for-settled", BOOK,
        '<a id="r-33"></a>',
        '<a id="r-18"></a>\n\n### R-18 - a retired row walked back in\n\n'
        '- **status**: EXPERIMENT NOT YET DERIVED\n'
        '- **what is missing**: nothing; this entry exists only to prove the node reads the status cell\n\n'
        '<a id="r-33"></a>',
        ("the runbook has an entry for R-18, which the ledger does not mark open",),
    ),
    (
        "M-3-field-dropped", BOOK,
        "- **read**: at the breakpoint, the site's subtype byte",
        "- **look**: at the breakpoint, the site's subtype byte",
        ("R-59 is COMPLETE but has no read",),
    ),
    (
        "M-4-breakpoint-invented", BOOK,
        "and `3711:031a` (the monitor redraw:",
        "and `3711:0999` (the monitor redraw:",
        ("R-15 breaks at 3711:0999, but no cite",),
    ),
    (
        "M-5-split-line-dropped", BOOK,
        "  - LABEL web/test/nodes/territory.mjs:334 - pinned in that file:",
        "  - dropped web/test/nodes/territory.mjs:334 -",
        ("R-92's split names 72 question(s), the ledger's hit map has 73",),
    ),
    (
        "M-6-derivation-md5-dropped", NOTE,
        "**md5 547f99f9**",
        "**md5 547f9999**",
        ("does not name the export's md5",),
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE)
        logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arms in MUTANTS:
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
        missing = [arm for arm in arms if arm not in out]
        verdict = "PASS(red %s)" % "+".join(arms) if (rc != 0 and not missing) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without " + ", ".join(missing))
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    mutants = len(rows) - 1
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB743_MUTANTS " + ("OK" if not bad else "FAIL") + " - clean + "
          + str(mutants - len([row for row in bad if row[0] != NODE + "-clean"])) + "/"
          + str(mutants) + " mutants")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
