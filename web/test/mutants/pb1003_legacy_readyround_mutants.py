#!/usr/bin/env python3
"""PB-1003 mutant battery - GUARD battery for the T-011 legacy unready conversion (rooms.mjs
unpackMatch's rebuild loop, :284-292): pull the rung out, break its map check, or stamp a round on
every site, and the pin must red by name and exactly.

PB-1003's subject is the rung a CURRENT-vintage pin can never reach: packMatch writes the unready
LIST and the recorded-round MAP as a pair (:166-172), so the only rows that exercise the legacy
leg - a [T-001, T-011) row with the boolean list and no map - are hand-edited or foreign rows, and
every pin at base plants the current shape (pb872 D1/D2, pb855's parity arms, pb124's legacy arm C
with an EMPTY unready list). Manual p.28 (70-page edition, verified): readiness resolves BY ROUND
("telling you in what round the city will be ready"); p.37: resume "restarts at the moment it
was saved". A legacy row has no round to restore, so the loader synthesizes the next round.

The census (this card; full notes in the pin header) measured the rung dark at base 25b6e1f9:
zero pins plant the legacy shape, and the corroboration probe (nine unpackMatch-driving pins under
each mutant, pb205 excluded as a suite-only pin, log /mnt/nas/host-ops/openchq/pb1003/corroboration.txt)
measured 0 reactions under M-1 - the rung's own output, the synthesized round+1, is read by nothing;
under M-2/M-3 pb872's D2 reddens (corroboration of the MAP fact, named, not claimed as unique) and
pb710's site fingerprint reacts to the field-level changes as collateral (it grades subtypes, and
stays green under M-1).

The pin that grades the seam is web/test/nodes/pb1003_legacy_readyround.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Four mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-legacy-door-gone        the rung never fires (legacy = false), so the boolean list is
                              ignored and destructured OUT of the row (rooms.mjs:237): ->
                              (pb1003-legacy-unready-returns-next-round) the legacy city comes
                              back with NO round field: readyRoundOf reads 0 (readiness.mjs:51-56),
                              so the city is READY at the saved round and produces early - the
                              unready state is ERASED, not stuck (readiness.mjs:24-26) AND
                              (pb1003-legacy-row-survives-the-whole-door) the same absence through
                              the full door. B stays green (the map path is untouched) and C stays
                              green (the unmarked site stays unmarked).
  M-2-map-check-dropped       legacy = unready.has(key) - the finiteness guard is gone, so a
                              CURRENT row's recorded round is overwritten with round+1:
                              -> (pb1003-current-vintage-keeps-its-recorded-round) the recorded 15
                              comes back 4. A stays green (the legacy row has no map either way),
                              C stays green (the unmarked site is not on the list), D stays green.
  M-3-map-check-inverted      the guard reads backwards - the rung fires only on rows that DID
                              record their round: -> A (the legacy row loses its synthesized 4),
                              B (the recorded 15 is overwritten with 4), D (the same absence as A).
                              C stays green (the unmarked site is not on the list).
  M-4-round-always-written    the finite-and-positive gate is replaced by an unconditional write:
                              -> (pb1003-ready-site-carries-no-round) the unmarked site gains a
                              readyRound field (NaN). A/B/D stay green - their sites carry real
                              finite rounds either way.

Note the nesting: M-1's set {A, D} is contained in M-3's set {A, B, D}. The sets are DISTINCT (the
battery's per-mutant equality is what 1:1 grades) and each tells a different story - M-1 is "the
rung is gone", M-3 is "the map check reads backwards" - but no mutation of this two-line leg can
red B without also reding A, because the recorded-round overwrite and the synthesized-round loss
are the same coin: any edit that moves the rung's firing condition off the map's finiteness breaks
both vintages at once. Measured sets are quoted in the ship row.

"red as required" means rc != 0 AND the pin's arms are exactly the set the mutant declares - not a
token found anywhere in the output, because a battery that credits a substring signs a mutant that
reds every arm. The clean tree is graded first (must be green).

Usage:  python3 web/test/mutants/pb1003_legacy_readyround_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1003_legacy_readyround_mutants", env_prefix="PB1003")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb1003_legacy_readyround.mjs"
ROOMS = "web/server/rooms.mjs"

# Anchors, verified count==1 in web/server/rooms.mjs at cut time (25b6e1f9): the rung's firing
# line, and the rebuild's round-write spread (the known-mark spread below it is a different string).
LEGACY_LINE = '    const legacy = unready.has(key) && !Number.isFinite(Number(readyRounds[key]));'
M1_MUTANT = '    const legacy = false;  // PB-1003 M-1: the legacy rung is gone - the boolean list is ignored'
M2_MUTANT = '    const legacy = unready.has(key);  // PB-1003 M-2: the map check is gone - recorded rounds are overwritten'
M3_MUTANT = '    const legacy = unready.has(key) && Number.isFinite(Number(readyRounds[key]));  // PB-1003 M-3: the map check reads backwards'
WRITE_LINE = '      ...(Number.isFinite(readyRound) && readyRound > 0 ? { readyRound } : {}),'
M4_MUTANT = '      ...({ readyRound }),  // PB-1003 M-4: every site gets a round field, marked or not'

A = "pb1003-legacy-unready-returns-next-round"
B = "pb1003-current-vintage-keeps-its-recorded-round"
C = "pb1003-ready-site-carries-no-round"
D = "pb1003-legacy-row-survives-the-whole-door"

MUTANTS = [
    ("M-1-legacy-door-gone", ROOMS, LEGACY_LINE, M1_MUTANT, [A, D]),
    ("M-2-map-check-dropped", ROOMS, LEGACY_LINE, M2_MUTANT, [B]),
    ("M-3-map-check-inverted", ROOMS, LEGACY_LINE, M3_MUTANT, [A, B, D]),
    ("M-4-round-always-written", ROOMS, WRITE_LINE, M4_MUTANT, [C]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb1003_legacy_readyround.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb1003-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % PIN)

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
    print("\nPB1003_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())