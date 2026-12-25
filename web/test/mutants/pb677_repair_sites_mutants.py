#!/usr/bin/env python3
"""PB-964 mutant battery - the pb677 exe-terrain-table pin gets its bite proven.

PB-964 (spec: Dev Tasks/PB-964, from the PB-959 census #19033): web/test/nodes/
pb677_repair_sites.mjs had NO mutant battery. pb439_repairs_mutants.py and
pb447_base_repair_mutants.py mutate adjacent seams but grade their own pins
(pb439's walk, pb447's real-board base rows); neither ever runs pb677's file.

The pin grades repairStep against the exe's terrain table (FUN_1c0d_0656,
decompiled.c 9291-9297: docks 2, capital/base/city/oilfield 1): resting on an
own city/base/capital or oil field repairs a land piece, an own dock repairs a
ship only, moving/enemy/full-strength repair nothing. The capital row is the
manual's un-asterisked row (Manual p.21 vs exe 0x1986[4]=1) - a MANUAL-EXE
DIFFERENCE the port settles in the exe's favour; the node header carries that,
not a new PORT DECISION mark, and this battery adds no marks (ledger stays
305/104, pb743 split not owed).

Seams (web/server/move.mjs, each anchor verified count==1 at cut time):
- LAND_REPAIR_KINDS set (M-1, M-3)
- repairStep's gate line (M-2) - the same line pb963's M-5 mutates for the
  fighting term; this battery mutates the MOVING term for pb677's arm
- repairSite's sea branch (M-4) - the same line pb439's M-1 mutates to
  `return true`; this battery mutates it to `return false` for pb677's ship arm

Arm grading: pb677's must() throws on the FIRST failed arm, so a mutant can
only ever emit one arm line. "Exact arm-set equality" here means the single
emitted sentence equals the one the mutation is declared to break - the
battery fails if a different arm fires first, which is the real question for
a throw-on-first pin (does the mutation red the rung it names, or an earlier
one?). Each expected sentence is quoted verbatim from the node at cut time;
the counts inside them ("emitted 0 repair events") are the deterministic
values the mutation produces.

Usage:  python3 web/test/mutants/pb677_repair_sites_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte
and the restored md5 literal is printed on its own line before the comparison
(the #19018 nit shape).
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb677_repair_sites_mutants", env_prefix="PB677")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb677_repair_sites.mjs"
RUNNER = "web/test/run-one-node.mjs"

# Anchors, each verified count==1 in web/server/move.mjs at cut time.
KIND_SET = """const LAND_REPAIR_KINDS = new Set(["city", "capital", "base"]);"""
GATE = """    if (!friendly || moving || fighting || dryNoRepair) {"""
SEA_BRANCH = """  if (piece.domain === "sea") return site.kind === "dock" || site.kind === "docks";"""

MUTANTS = [
    ("M-1-capital-row-gone", "web/server/move.mjs",
     KIND_SET,
     """const LAND_REPAIR_KINDS = new Set(["city", "base"]); // PB-964 M-1: a capital is not repair ground""",
     ["resting on an own capital emitted 0 repair events, expected 1"]),
    ("M-2-moving-door-gone", "web/server/move.mjs",
     GATE,
     """    if (!friendly || fighting || dryNoRepair) { // PB-964 M-2: the moving term is gone""",
     ["MOVING over an own city emitted a repair event"]),
    ("M-3-land-on-dock-gains", "web/server/move.mjs",
     KIND_SET,
     """const LAND_REPAIR_KINDS = new Set(["city", "capital", "base", "dock"]); // PB-964 M-3: a dock becomes land repair ground""",
     ["a LAND piece on a dock repaired; repair there is for ships only (p.23)"]),
    ("M-4-ship-dock-gone", "web/server/move.mjs",
     SEA_BRANCH,
     """  if (piece.domain === "sea") return false; // PB-964 M-4: no hull repairs anywhere""",
     ["a ship resting in an own dock emitted 0 repair events, expected 1"]),
]


def run_pin():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), "pb677_repair_sites.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arm sentences, in output order.

    pb677's must() throws on the first failure; run-one-node.mjs reports it as
    ONE_CTX_FAIL <file>: node test pb677_repair_sites: <sentence>. Exactly one
    such sentence can exist per run.
    """
    return re.findall(r"node test pb677_repair_sites: (.+)", out)


def main():
    refuse_self_mutation("pb677_repair_sites_mutants", PIN, MUTANTS)
    baseline = dirty_set()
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
                    reasons.append("no arm for: " + "; ".join(missing))
                if extra:
                    reasons.append("also red: " + "; ".join(extra))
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
    print("\nPB677_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())