#!/usr/bin/env python3
"""PB-993 mutant battery - GUARD battery for the named-list rungs of a gate-skipped payday: pull one
piece out of payingCities / the skip note in pay(), and the pin must red by name and exactly.

PB-993's subject is the one rung of the economy census the dense pins left dark: the FORMATTING of
the named list a gate-skipped payday carries (economy.mjs, payingCities :812-830 + the note in pay()
:~895-908). Manual p.27 (70-page edition): "Each round, each of your cities produces 50 million
dollars in income"; p.30: "All city production is reduced by 25 per cent or more when this occurs."
The port decodes the cut as a 5n roll (PB-156/PB-564) and since PB-233 AC(b) a skipped payday names
the cities it took - but pb233 grades only the legibility CORE (roll, per cent, first name, other
side paid, two draws) on a fixture that requires a non-empty list and asserts just the first name,
the real board has one capital per side and every city named, and an overlap scan of every unmerged
sibling branch for payingCities / cityNames / income_skipped / "went unpaid" / "No pay this
round" found no hits. This battery proves the four formatting rungs are load-bearing: the eight-name
cap, the empty-list branch, the free-capital exclusion with its id sort, and the coordinate
fallback - each with a mutant that removes exactly one and reds exactly the arms that read it.

The pin that grades the seam is web/test/nodes/pb993_skygate_unpaid_names.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Five mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-eight-name-cap-gone        shown = names.slice(0, 99); the cap is gone
                            -> (pb993-unpaid-names-truncated): the note names all ten and loses
                               "and 2 more"; the record arms (cities, cityNames) stay green.
  M-2-empty-branch-never-fires   note: true; the ternary always takes the named branch
                            -> (pb993-unpaid-empty-list): the capital-only side prints
                               "these cities went unpaid: ." instead of "you hold no paying city".
  M-3-capital-exclusion-gone     paying = rows; the free-capital filter is gone
                            -> (pb993-unpaid-names-truncated + pb993-unpaid-empty-list +
                               pb993-free-capital-excluded-by-id): the capital joins every list
                               (11 names, 1 name, 3 names), so all three arms read a moved record.
  M-4-coordinate-fallback-gone   return name || ""; the coordinate fallback is gone
                            -> (pb993-unpaid-coordinate-fallback): the unnamed city prints "" and
                               the singular note loses its coordinates.
  M-5-id-sort-gone               the rows.sort line is gone
                            -> (pb993-free-capital-excluded-by-id): with the scan order scrambled
                               against id order, the WRONG capital (the first scanned) is dropped.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb993_skygate_unpaid_names_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb993_skygate_unpaid_names_mutants", env_prefix="PB993")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb993_skygate_unpaid_names.mjs"
ECONOMY = "web/server/economy.mjs"

# Anchors, each verified count==1 in web/server/economy.mjs at cut time (the payingCities body and
# the gate-skip note in pay(); none of these fragments occurs anywhere else in the file):
# - M-1 lifts the eight-name cap on the shown slice.
# - M-2 forces the note's ternary to the named branch.
# - M-3 drops the free-capital filter entirely.
# - M-4 empties the coordinate fallback.
# - M-5 drops the id sort.
CAP = "      const shown = names.slice(0, 8);"
CAP_MUTANT = "      const shown = names.slice(0, 99); // PB-993 M-1: the eight-name cap is gone"
TERNARY = "        note: names.length\n"
TERNARY_MUTANT = "        note: true // PB-993 M-2: the empty-list branch never fires\n"
FILTER = "  const paying = rows.filter((row, index) => !row.__capital || index !== firstCapital);"
FILTER_MUTANT = "  const paying = rows; // PB-993 M-3: the free-capital exclusion is gone"
FALLBACK = "    return name || `${row.x},${row.y}`;"
FALLBACK_MUTANT = '    return name || ""; // PB-993 M-4: the coordinate fallback is gone'
SORT = "  rows.sort((a, b) => Number(a.id) - Number(b.id));"
SORT_MUTANT = "  // PB-993 M-5: the id sort is gone"

MUTANTS = [
    ("M-1-eight-name-cap-gone", ECONOMY, CAP, CAP_MUTANT,
     ["pb993-unpaid-names-truncated"]),
    ("M-2-empty-branch-never-fires", ECONOMY, TERNARY, TERNARY_MUTANT,
     ["pb993-unpaid-empty-list"]),
    ("M-3-capital-exclusion-gone", ECONOMY, FILTER, FILTER_MUTANT,
     ["pb993-unpaid-names-truncated", "pb993-unpaid-empty-list",
      "pb993-free-capital-excluded-by-id"]),
    ("M-4-coordinate-fallback-gone", ECONOMY, FALLBACK, FALLBACK_MUTANT,
     ["pb993-unpaid-coordinate-fallback"]),
    ("M-5-id-sort-gone", ECONOMY, SORT, SORT_MUTANT,
     ["pb993-free-capital-excluded-by-id"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb993_skygate_unpaid_names.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb993-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored_bytes = target.read_bytes()
            restored = restored_bytes == original
            restored_md5_hex = hashlib.md5(restored_bytes).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape):
            # a match backed by a visible value, not a bare token.
            print("md5 %s pre=%s restored=%s" % (rel, original_md5, restored_md5_hex))
            restored_md5 = restored_md5_hex == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB993_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())