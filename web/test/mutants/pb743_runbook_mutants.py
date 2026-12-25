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
PIN = "web/test/nodes/_only.mjs"
LEDGER = "docs/re/UNVERIFIED_LEDGER.md"
BOOK = "docs/re/DOSBOX_RUNBOOK.md"
NOTE = "docs/re/DOSBOX_DERIVATIONS.md"

# ---- PB-972: the M-5 arm, derived from the tree instead of frozen ----------------------------
# The guard's split-count red is a pure function of two counts it reads at run time: the named
# RUNTIME/LABEL lines in the row's `split` field (bookEntries + SPLIT_LINE), and the row's ledger
# hit-map count (hitCounts). M-5 replaces one named LABEL split line with a line the guard no
# longer counts, so the red it must produce names (named - 1) question(s) against the hit map's
# (hits). Freezing those numbers in the tuple is what reds M-5 the moment a hit lands: PB-959's
# R-53 split moved R-94's hit map 73 -> 75 and the frozen 72/73 arm went stale at base 25b6e1f9
# (guard red read 74 vs 75; frodo's merge-tip run at c0d204c9 read the same). Both parsers below
# mirror the guard's, so the arm tracks the tree: exact on this base, and exact through the merge
# queue (PB-966..PB-971) without a second repair when the next hit lands.
#
# The imports sit below the constants on purpose: the ledger's hit map carries a hit for this
# file's line 36 (the LEDGER constant), so no line above it may shift - a new import at the top
# would move it and stale the ledger. The derivation and the md5 helpers are appended below the
# pinned line, the way PB-885's anchor tooth keeps cited lines stable.
import hashlib  # noqa: E402 - below the ledger's pinned line 36, see above
import re  # noqa: E402 - the M-5 arm mirrors the guard's parsers

HIT_LINE = re.compile(r"^- `[^`]+:\d+` -> (R-\d{2,})\s")  # the guard's hitCounts(), per row
SPLIT_LINE = re.compile(r"^\s*-\s+(RUNTIME|LABEL)\b")  # the guard's SPLIT_LINE
ENTRY_HEAD = re.compile(r"^### (R-\d{2,}) - ")  # the guard's bookEntries() entry head
FIELD_LINE = re.compile(r"^- \*\*([^*]+)\*\*:")  # the guard's bookEntries() field
HEADING = re.compile(r"^#{1,3} ")  # the guard's bookEntries() field reset


def ledger_hit_count(text, row_id):
    """The guard's hitCounts() for one row: hit-map lines naming row_id."""
    count = 0
    for line in text.split("\n"):
        m = HIT_LINE.match(line)
        if m and m.group(1) == row_id:
            count += 1
    return count


def book_split_named(text, row_id):
    """The guard's named-line count for one row: RUNTIME/LABEL lines inside its `split` field."""
    named = 0
    current_id = None
    current_field = None
    for line in text.split("\n"):
        head = ENTRY_HEAD.match(line)
        if head:
            current_id, current_field = head.group(1), None
            continue
        if HEADING.match(line):
            current_field = None
            continue
        field = FIELD_LINE.match(line)
        if field:
            current_field = field.group(1).strip().lower()
            continue
        if current_id == row_id and current_field == "split" and SPLIT_LINE.match(line):
            named += 1
    return named


R94_NAMED = book_split_named((WT / BOOK).read_text(encoding="utf-8"), "R-94")
R94_HITS = ledger_hit_count((WT / LEDGER).read_text(encoding="utf-8"), "R-94")
# The off-by-one the guard states, derived: after the drop the split names R94_NAMED - 1.
M5_ARM = "R-94's split names %d question(s), the ledger's hit map has %d" % (R94_NAMED - 1, R94_HITS)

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
        (M5_ARM,),
    ),
    (
        "M-6-derivation-md5-dropped", NOTE,
        "**md5 547f99f9**",
        "**md5 547f9999**",
        ("does not name the export's md5",),
    ),
]


def run_node():
    # Nit #19249(1), carried: the guard is invoked strictly through _only.mjs - never bare node,
    # never a wrapper. ONE_OK on the clean tree; a thrown guard arms the red with its stack.
    proc = subprocess.run(["node", PIN, NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900)
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


# Every arm in the battery, so a mutant that reds an arm it does not declare fails 1:1: the guard
# throws one Error per run, so the output can name only one arm, and it must be the named one.
ALL_ARMS = [(name, arm) for name, _rel, _old, _new, armset in MUTANTS for arm in armset]


def main():
    print("M-5 arm derived from the tree: R-94 split names %d named line(s), ledger hit map has %d hit(s)"
          % (R94_NAMED, R94_HITS))
    baseline = dirty_set()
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
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes()
            restored_md5 = hashlib.md5(restored).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape):
            # a match backed by a visible value, not a bare token.
            print("md5 %s pre=%s restored=%s" % (rel, original_md5, restored_md5))
        missing = [arm for arm in arms if arm not in out]
        extra = [arm for _who, arm in ALL_ARMS if arm in out and arm not in arms]
        byte_ok = restored == original and restored_md5 == original_md5
        drift = dirty_set() != baseline
        if rc != 0 and not missing and not extra and byte_ok and not drift:
            verdict = "PASS(red %s)" % "+".join(arms)
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            if missing:
                reasons.append("red without " + ", ".join(missing))
            if extra:
                reasons.append("also red: " + ", ".join(extra))
            if not byte_ok:
                reasons.append("not restored byte-identically")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\nmd5 " + rel
                    + " pre=" + original_md5 + " restored=" + restored_md5 + "\n" + out)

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
