#!/usr/bin/env python3
"""PB-393 mutants: the pin is web/test/nodes/pb393_sight_entry.mjs.

AC (b) of the card: one spotted crisis per enemy piece per ENTRY into sight, keyed by the piece;
seen r1-r5 gives 1 line, it leaves at r6 and returns at r8 and that gives 2 lines; a mutant goes
red. Each mutant below breaks ONE half of that shape, so the pin is shown to grade the rule and not
just "some sighting line appeared":

  M-1 identity back on the CELL (PB-196's reading) - a walk inside sight re-reports every round.
  M-2 no entry memory at all - a held enemy re-reports every round (the heartbeat PB-196 killed).
  M-3 grouping dropped - two enemies entering one cell read as two lines (PB-123 / T-021 AC8).
  M-4 the key not scoped to the round - the r8 re-entry reuses the r1 key, and the page's key
      dedupe (logview.mjs appendLog) swallows the second sighting. This is the arm that makes the
      round suffix load-bearing rather than decoration.

Usage:  python3 web/test/mutants/pb393_sight_entry_mutants.py <worktree>
The tree must be clean before and after; a mutant that leaves it dirty aborts the run.
"""
import os
import subprocess
import sys
import pathlib

args = [a for a in sys.argv[1:] if not a.startswith("--")]
WT = pathlib.Path(args[0] if args else ".").resolve()
LOG = WT / "web/server/log.mjs"

NODE = (
    "import('./web/test/nodes/pb393_sight_entry.mjs')"
    ".then(m => m.run({ fail: (msg) => { throw new Error(msg); } }))"
    ".then(() => console.log('PIN_GREEN'))"
    ".catch(e => { console.log('PIN_RED: ' + e.message); process.exit(1); })"
)

ID_BY_PIECE = '    const id = unit.id === undefined || unit.id === null || unit.id === "" ? fallback : String(unit.id);'
ID_BY_CELL = '    const id = fallback; // MUTANT M-1: identity keyed by the CELL again (PB-196)'
MEMORY = "    if (reportedIds.has(id)) continue;"
NO_MEMORY = "    if (false) continue; // MUTANT M-2: every visible enemy reports every round"
GROUPED = '    const cellKey = cell.x + "," + cell.y;'
PER_PIECE = "    const cellKey = id; // MUTANT M-3: one line per piece, the cell grouping dropped"
KEY_SCOPED = '      key: "sight:" + ids.join("+") + ":" + turn,'
KEY_FLAT = '      key: "sight:" + ids.join("+") + ":1", // MUTANT M-4: the key is not scoped to the round'

MUTANTS = [
    ("M-1-cell-identity", ID_BY_PIECE, ID_BY_CELL, "RED", "must name the PIECE",
     "a walk inside sight must not read as a new sighting"),
    ("M-2-every-round", MEMORY, NO_MEMORY, "RED", "must raise ONE spotted line",
     "the entry memory is what keeps a held enemy quiet"),
    ("M-3-no-grouping", GROUPED, PER_PIECE, "RED", "two enemies entering one cell",
     "one cell of entries is one line that says how many (PB-123)"),
    ("M-4-key-not-round-scoped", KEY_SCOPED, KEY_FLAT, "RED", "must not reuse the first entry's key",
     "the r8 re-entry must reach the page, not be deduped by the r1 key"),
]


def git(*a):
    return subprocess.run(["git", "-C", str(WT)] + list(a), capture_output=True, text=True)


def clean_check(stage):
    out = git("status", "--porcelain").stdout.strip()
    if out:
        print("ABORT: tree not clean %s:\n%s" % (stage, out))
        sys.exit(2)


def main():
    clean_check("before the run")
    head = git("rev-parse", "--short", "HEAD").stdout.strip()
    print("worktree %s at %s" % (WT, head))
    rows = []
    for name, old, new, expect, want, why in MUTANTS:
        src = LOG.read_text()
        if src.count(old) != 1:
            print("ABORT: %s: anchor occurs %d times" % (name, src.count(old)))
            sys.exit(2)
        LOG.write_text(src.replace(old, new))
        try:
            run = subprocess.run(["node", "-e", NODE], cwd=str(WT), capture_output=True, text=True,
                                 env=os.environ.copy())
            verdict = "RED" if run.returncode != 0 else "GREEN"
            detail = (run.stdout + run.stderr).strip().splitlines()
            detail = detail[0] if detail else "(no output)"
            ok = verdict == expect and (want in detail if want else True)
            print("%-26s %-5s expected %-5s %-2s %s" % (name, verdict, expect, "OK" if ok else "!!", why))
            print("    %s" % detail[:300])
            rows.append((name, verdict, expect, ok))
        finally:
            LOG.write_text(src)
        clean_check("after mutant " + name)

    bad = [r for r in rows if not r[3]]
    print()
    print("%d mutants, %d as expected, %d mismatched" % (len(rows), len(rows) - len(bad), len(bad)))
    if bad:
        for r in bad:
            print("  MISMATCH %s: got %s, expected %s" % r[:3])
        sys.exit(1)
    print("MUTANTS_OK")


if __name__ == "__main__":
    main()
