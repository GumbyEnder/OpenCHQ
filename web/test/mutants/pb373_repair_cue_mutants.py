#!/usr/bin/env python3
"""PB-964 mutant battery - the pb373 repair-cue pin gets its bite proven.

PB-964 (spec: Dev Tasks/PB-964, from the PB-959 census #19033): web/test/nodes/
pb373_repair_cue.mjs had NO mutant battery. pb447_base_repair_mutants.py grades
the badge's "Repairs" cue on a REAL board but mutates no cue seam, and pb439's
battery never runs pb373's file. The cue line in web/public/badges.mjs
(state.push("Repairs"), the manual L700-703 word) was untouched by every
existing battery.

The pin holds the four rules its header names, plus the cue-drop half of the
cap rule (Manual p.23 / L700-703: a unit in a friendly city, base or oil field
recovers strength each round, the "Repairs" word rides the badge while the bar
rises, sea units recover only in a city's dock spaces, never beyond starting
max, and a full piece drops the cue). Measured config at cut time:
combatRules() max=100, repairPerRound=5, so the dynamic arm tails below are
"reads 85, expected 80" and "repaired to 103, not 100" - the battery grades
the sentence FORM (anchor identity plus digit tails), never a substring found
anywhere in the output.

Seams, each anchor verified count==1 at cut time:
- web/public/badges.mjs cue line (N-1) - no existing battery touches it
- web/server/move.mjs repairSite sea branch (N-2) - the same line pb439's M-1
  mutates to `return true`; this battery flips it to the land table, which is
  pb373's dock-vs-city-cell arm from the other side
- web/server/move.mjs cue line (N-3) - untouched by every existing battery
- web/server/move.mjs cap line (N-4) - the same line pb439's M-3 and pb447's
  M-3 mutate for their own pins; cited, not duplicated in spirit: pb373's
  cap arm (max-2 -> exactly max, ten rounds never past) is this pin's

Arm grading: pb373's ctx.fail throws on the FIRST failed assertion (run.mjs's
fail is a throw), so a mutant can only ever emit one arm line. The contract is
therefore "reds the named arm FIRST": the battery fails if any other arm
fires first. Arms a mutation also breaks but cannot show (throw-on-first
hides them) are named in the row comments below. No new PORT DECISION or
UNVERIFIED marks - the ledger stays at its base count, pb743 split not owed.

Usage:  python3 web/test/mutants/pb373_repair_cue_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb373_repair_cue_mutants", env_prefix="PB373")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb373_repair_cue.mjs"
RUNNER = "web/test/run-one-node.mjs"

# Anchors, each verified count==1 at cut time (badges.mjs line 517; the three
# move.mjs lines inside repairStep/repairSite).
CUE_LINE = """  if (group.top && group.top.repairing === true) state.push("Repairs");"""
SEA_BRANCH = """  if (piece.domain === "sea") return site.kind === "dock" || site.kind === "docks";"""
CUE_SET = """    piece.repairing = piece.strength < max;"""
CAP_LINE = """    piece.strength = Math.min(max, before + rate);"""

# Each row's arms: (kind, value, label). kind "exact" compares the WHOLE
# emitted arm sentence; kind "re" fullmatches the pattern against it. One arm
# per mutant = the first the mutation breaks.
MUTANTS = [
    ("N-1-repair-cue-word-gone", "web/public/badges.mjs",
     CUE_LINE,
     """  // PB-964 N-1: the manual's word is gone (mutant)""",
     # First broken arm: the badge tooltip no longer carries the manual's word.
     # (The off-dock and full-strength hover arms pass: no cue exists to show.)
     [("re", r"pb373: the badge tooltip does not carry the manual's word: .+",
       "badge-tooltip-missing-manual-word")]),
    ("N-2-sea-repair-goes-ashore", "web/server/move.mjs",
     SEA_BRANCH,
     """  if (piece.domain === "sea") return LAND_REPAIR_KINDS.has(site.kind) || isOilField(site); // PB-964 N-2: hulls use the land table""",
     # First broken arm: the hull on a friendly CITY cell gains the rate
     # (measured: reads 85, expected 80). Hidden behind it (throw-on-first):
     # the repairing cue on the ashore hull, its hover cue, repair() accepting
     # it, AND the docked hull stopping repairs (a dock is not in the land
     # table) - all four break too but cannot show.
     [("re", r"pb373: blue:cruiser:2 reads \d+, expected \d+$",
       "ashore-hull-gains-the-rate")]),
    ("N-3-cue-never-drops", "web/server/move.mjs",
     CUE_SET,
     """    piece.repairing = true; // PB-964 N-3: the cue never drops""",
     # First broken arm: the piece at max keeps the repairing state. Hidden
     # behind it: its hover cue (the badge rides the state).
     [("exact", "pb373: a full-strength piece still carries the repairing state",
       "full-piece-keeps-the-cue")]),
    ("N-4-cap-gone", "web/server/move.mjs",
     CAP_LINE,
     """    piece.strength = before + rate; // PB-964 N-4: no cap""",
     # First broken arm: max-2 repaired past the maximum (measured: 103, not
     # 100). Hidden behind it: the ten-round run pushing the bar further past.
     [("re", r"pb373: a piece at max-2 repaired to \d+, not \d+$",
       "max-2-repaired-past-the-maximum")]),
]


def run_pin():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), "pb373_repair_cue.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arm sentence(s), in output order.

    pb373's ctx.fail throws on the first failure; run-one-node.mjs reports it
    as ONE_CTX_FAIL <file>: pb373: <sentence>. At most one can exist per run.
    """
    return re.findall(r"ONE_CTX_FAIL pb373_repair_cue\.mjs: (pb373: .+)", out)


def arm_matches(sentence, matcher):
    kind, value = matcher[0], matcher[1]
    if kind == "exact":
        return sentence == value
    return re.fullmatch(value, sentence) is not None


def main():
    refuse_self_mutation("pb373_repair_cue_mutants", PIN, MUTANTS)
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
        shaped = len(arms) == len(arms_wanted) and \
            all(arm_matches(a, m) for a, m in zip(arms, arms_wanted))
        red_ok = rc != 0 and shaped
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(m[2] for m in arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            elif not shaped:
                reasons.append("wrong arm: " + ("; ".join(arms) if arms else "(none)") +
                               " wanted " + "; ".join(m[2] for m in arms_wanted))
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
    print("\nPB373_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())