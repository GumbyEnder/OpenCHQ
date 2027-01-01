#!/usr/bin/env python3
"""PB-799 mutant battery - the layout reader against the committed table.

web/test/nodes/pb799_layout_coverage.mjs runs `tools/pb633_layout.py --json` per era and compares the
rows it prints with web/data/dispositions.json, ordered, per side (kind, x, y), plus the 1942
`--self-check`.

Mutants (the card's two, plus the PB-792-regression one):
  M-1-1986-blue-row-moved      dispositions.json: 1986 blue row 0 x 157 -> 159   -> red naming 1986 blue row 0
  M-2-1986-red-air-dropped     the six 1986 red aircraft rows deleted           -> red naming 1986 red
  M-3-with-air-default-cut     pb633_layout.py: with_air=True -> with_air=False -> red naming 1942 (and 1986)

"red by name" means rc != 0 AND the node's own sentence, which carries the era, the side and the
record index. A crash with no named row is not a red. The clean tree is graded first and every
mutant is restored byte-for-byte (md5 checked).

PB-1086 reshaped all three mutants into static (target, anchor, replacement) triples in a
module-scope MUTANTS list (see below); each mutation's effect is unchanged.

Usage:  python3 web/test/mutants/pb799_layout_coverage_mutants.py [--worktree <path>] [--log <path>]
"""

import hashlib
import json
import pathlib
import re
import subprocess

from _harness import battery

WT, LOG = battery("pb799_layout_coverage_mutants", env_prefix="PB799")
LOG_PATH = pathlib.Path(LOG) if LOG else None

NODE = "pb799_layout_coverage.mjs"
RUNNER = "web/test/run-one-node.mjs"
DATA = "web/data/dispositions.json"
TOOL = "tools/pb633_layout.py"


def md5_bytes(raw):
    return hashlib.md5(raw).hexdigest()


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def named(output, *needles):
    return all(n in output for n in needles)


def clean_arm():
    rc, out = run_node()
    ok = rc == 0 and "PB799_LAYOUT_COVERAGE_OK" in out
    return ok, rc, out


# PB-1086 AC2 reshape: all three mutants were lambdas, which the sweep reported as
# DYNAMIC-CALLABLE (its base census lines MUTANTS[0..2] for this battery). M-3's anchors
# were already static strings inside cut_with_air_default(); M-1/M-2 were JSON surgeries.
# Now every mutant is a static (target, anchor, replacement) triple in a module-scope
# MUTANTS list; the mutation MEANING is unchanged: M-1 moves 1986 blue row 0 two cells
# right, M-2 deletes the six 1986 red aircraft rows, M-3 cuts the with_air default.
# M-1/M-2's anchors are computed from the live file at import: M-1 is row 0's own text
# with x bumped by two, M-2 is the contiguous block (leading comma included) spanning the
# six aircraft rows through the last red row. Both were measured before the reshape:
# each anchor occurs exactly once and each text mutation is byte-identical to what the
# old surgery produced. M-2 is a deletion: its replacement is the empty string, so its
# post-state is the block's absence - which cannot pre-exist while the anchor's count is
# 1. Run time re-checks uniqueness and replacement absence; the battery refuses to guess.


def _row_spans(text, era, side):
    """Every row-object span of one era/side array, in file order. The era block is located
    by its '"<era>": {\n  "blue"' literal so an earlier mention of the era inside _meta can
    never be picked up."""
    era_key = '"%s": {\n  "blue"' % era
    i = text.index(era_key)
    k = text.index('"%s": [' % side, i)
    pos = text.index("[", k) + 1
    spans = []
    while True:
        while pos < len(text) and text[pos] in " \n\t,":
            pos += 1
        if text[pos] == "]":
            break
        _row, end = json.JSONDecoder().raw_decode(text, pos)
        spans.append((pos, end))
        pos = end
    return spans


_DATA_TEXT = (WT / DATA).read_text(encoding="utf-8")
_DEC = json.JSONDecoder()

_blue_spans = _row_spans(_DATA_TEXT, "1986", "blue")
_row0, _row0_end = _DEC.raw_decode(_DATA_TEXT, _blue_spans[0][0])
M1_OLD = _DATA_TEXT[_blue_spans[0][0]:_row0_end]
M1_NEW = M1_OLD.replace('"x": %d,' % int(_row0["x"]), '"x": %d,' % (int(_row0["x"]) + 2))
assert M1_OLD.count('"x": %d,' % int(_row0["x"])) == 1 and M1_NEW != M1_OLD

_red_spans = _row_spans(_DATA_TEXT, "1986", "red")
_first_air = next(i for i, (s, _e) in enumerate(_red_spans)
                  if _DEC.raw_decode(_DATA_TEXT, s)[0].get("kind") == "aircraft")
M2_OLD = _DATA_TEXT[_red_spans[_first_air - 1][1]:_red_spans[-1][1]]
M2_NEW = ""

M3_OLD = "def rows_for(era, directory, with_air=True):"
M3_NEW = "def rows_for(era, directory, with_air=False):  # MUTANT M-3"

MUTANTS = [
    ("M-1-1986-blue-row-moved", DATA, M1_OLD, M1_NEW,
     lambda out: named(out, "1986 blue row 0: table")),
    ("M-2-1986-red-air-dropped", DATA, M2_OLD, M2_NEW,
     lambda out: named(out, "1986 red: the table holds 35 rows, the reader 41")),
    ("M-3-with-air-default-cut", TOOL, M3_OLD, M3_NEW,
     lambda out: named(out, "1942 blue: the table holds 36 rows, the reader 29")),
]


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT, flush=True)

    ok, rc, out = clean_arm()
    rows.append(("CLEAN", "PASS" if ok else "FAIL(GREEN REQUIRED)", rc))
    logs.append(("clean", out))
    print("CLEAN rc=%s %s" % (rc, "PASS" if ok else "FAIL(GREEN REQUIRED)"), flush=True)
    if not ok:
        print(out[-3000:])
        print("FAIL pb799_layout_coverage_mutants :: the clean tree is not green, mutants are not graded")
        return 1

    for name, rel, old, new, expect in MUTANTS:
        path = WT / rel
        original = path.read_bytes()
        try:
            text = original.decode("utf-8")
            if old is None or new is None or text.count(old) != 1:
                raise SystemExit("%s: the anchor was not found exactly once - refusing to guess" % name)
            if new and new in text:
                raise SystemExit("%s: the replacement already exists in the target - refusing to guess" % name)
            path.write_text(text.replace(old, new, 1), encoding="utf-8")
            rc, out = run_node()
        finally:
            path.write_bytes(original)
            restored = md5_bytes(path.read_bytes()) == md5_bytes(original)
        verdict = "PASS" if (rc != 0 and expect(out)) else (
            "FAIL(CRASH, NOT RED)" if "node test pb799_layout_coverage:" not in out
            else "FAIL(NOT RED BY NAME)")
        rows.append((name, verdict, rc))
        logs.append((name, out))
        print("%s rc=%s %s restored=%s" % (name, rc, verdict, restored), flush=True)

    bad = [r for r in rows if r[1] != "PASS"]
    summary = " ".join("%s=%s" % (r[0], r[1]) for r in rows)
    print("PB799_LAYOUT_COVERAGE_MUTANTS %s — %d arms, %d failed" % ("OK" if not bad else "FAIL", len(rows), len(bad)))
    print(summary)
    if LOG_PATH:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LOG_PATH.open("w", encoding="utf-8") as fh:
            fh.write(summary + "\n")
            for name, text in logs:
                fh.write("\n==== %s ====\n%s\n" % (name, text))
    if bad:
        for name, text in logs:
            print("---- %s ----\n%s" % (name, text[-2500:]))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())