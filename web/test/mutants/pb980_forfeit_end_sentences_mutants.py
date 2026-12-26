#!/usr/bin/env python3
"""PB-980 mutant battery - make a dropped war read as an abandoned one, and the pin must red by
name and exactly.

PB-980's subject is the T-034 step 3 branch of view.resultNote (view.mjs:952): the end screen's
sentence for a war one seat's absence ended. The branch's own comment carries the rule - "an
abandoned war and a dropped war are named as themselves ... 'resigned' would be a different fact
about the player, so the sentence says which one happened" - and resultOf's forfeit comment names
the same contract: the end screen prints the server's sentence instead of "the resignation line,
which would accuse a player of resigning". The AC1 census on base 25b6e1f9 measured the dropped
war's sentence dark: "dropped out and did not return" has zero hits in all 1052 test files under
web/test and tests/e2e; t034_absence (a) pins the ABANDON sentence exactly (room note, over-frame
note, resultNote regex), t034_absence (e)/(g) drive the disconnect end but grade the row, the
ledger and the ratings - never the sentence; t034_absence_mutants M-3 mutates the grace window,
not the ternary; and across 1041 unmerged pb* tips on the NAS bare and GitHub (git grep, 11
batches) zero test trees carry the sentence while 602 tips carry the string in the product
view.mjs.

The pin that grades the seam is web/test/nodes/pb980_forfeit_end_sentences.mjs; tests-only, zero
product bytes - the mutant mutates a product file and restores it byte-for-byte (AC3's md5 proof),
and the restored md5 literal is printed on its own line before the comparison (the restored-value
nit from #19018: a match backed by a visible value, not a bare token). The header carries the
shipped sha and the pre-run dirty count per the #19283/#19284 rule, and the post-run dirty count
is printed so the "dirty=0" claim is a value on the record, not a bare token.

ONE mutant, and the arm set it must red, as measured on this pin:

  M-1-dropped-reads-as-abandoned  the ternary collapses to the abandon sentence ->
                           (p980-disconnect-forfeit-sentence) +
                           (p980-sentence-follows-the-recorded-reason) +
                           (p980-the-sentence-names-the-absent-side)

Why one: this rung has exactly one dark door - the sentence the dropped war reads. Every other
single-site mutation of the branch reddens a rung pinned elsewhere: swapping the two sentences
reddens the abandon sentence t034_absence (a) pins exactly; reading the winner as the actor
(sideWord(result.winner) in place of result.by) reddens the same regex; and dropping the
`match.endReason ||` read is observationally identical to M-1 on every state the door writes,
because endByAbsence writes endReason and winReason.kind together (lobby.mjs). PB-945 and PB-979
shipped single-mutant batteries on the same grounds.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb980_forfeit_end_sentences_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb980_forfeit_end_sentences_mutants", env_prefix="PB980")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb980_forfeit_end_sentences.mjs"
VIEW = "web/server/view.mjs"

# The forfeit ternary of resultNote (view.mjs:952-954), 4/6-space indented, verified count==1 at
# cut time - no other text in the tree contains `match.endReason || result.reason` (grep at cut
# time: zero hits under web/test/mutants, so no battery anchor overlaps this block), and the
# battery refuses to guess if the anchor is not found exactly once.
ANCHOR = """    const why = String(match.endReason || result.reason) === "disconnect"
      ? " dropped out and did not return"
      : " abandoned the war";"""

# M-1 keeps every other fact in the branch intact - the forfeit gate, the actor composition, the
# return shape - and changes only the sentence the dropped war reads: the ternary collapses to the
# abandon sentence, so a war ended by a dropped connection tells the player the player abandoned
# the war. The abandon sentence itself is untouched, so arm (a) stays green under the mutant and
# only the dropped-war legs (the dark rung, the pair swap, the mirror) can red.
ANCHOR_MUTANT = """    const why = " abandoned the war"; // PB-980 M-1: the dropped war reads as the abandoned one"""

MUTANTS = [
    ("M-1-dropped-reads-as-abandoned", VIEW, ANCHOR, ANCHOR_MUTANT,
     ["p980-disconnect-forfeit-sentence", "p980-sentence-follows-the-recorded-reason",
      "p980-the-sentence-names-the-absent-side"]),
]

refuse_self_mutation("pb980_forfeit_end_sentences", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb980_forfeit_end_sentences.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p980-[a-z0-9-]+)\)", out)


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
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape), with
            # the comparison itself printed on the line (#19283/#19284 rule): a match backed by a
            # visible value, not a bare token.
            print("md5 %s pre=%s restored=%s equal=%s" % (rel, original_md5, restored_md5_hex,
                                                          str(restored_md5_hex == original_md5).lower()))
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

    after = dirty_set()
    print("dirty(after)=%d" % len(after))
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB980_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())