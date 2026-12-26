#!/usr/bin/env python3
"""PB-983 mutant battery - GUARD battery for the AI turn's own entry-door chain: pull one rung out
of the refusals web/server/bot.mjs's ordersFor raises before any posture, budget or target logic
runs, and the pin must red by name and exactly.

PB-983's subject is the AI-side half of the order contract pb928/pb941/pb945/pb982 pinned for
every other surface, plus the target-selection precondition pb242 pinned on the nuke side. The
tick path guards the over door upstream (lobby.mjs:2796 skips over rooms), but the SETUP path does
not: resignOp (lobby.mjs:1147) writes over without clearing match.peace or the pending handover
invites, acceptHandover (:1862) carries no over check, and setupBuyAtDeal (:1223) checks only seat
kind, peaceActive and an empty seat before calling botOrders (:1233) - so ordersFor's :2527 is the
only refusal between a resigned cold-war room and a fresh setup army on a dead board. The capital
door (:2536) is the pass's object: with it short-circuited, approachCells (bot.mjs:107-108)
dereferences the missing or non-integer enemy capital and the pass dies mid-tick or marches at
coordinates the match never named. The census measured all three lines dark at cut time (base
25b6e1f9): no node drives ordersFor with a missing/malformed capital, a non-array piece list or an
over match, and no battery under web/test/mutants anchors any of them.

The pin that grades the seam is web/test/nodes/pb983_ai_turn_entry_doors.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule, and the post-run
dirty count is printed so the "dirty=0" claim is a value on the record, not a bare token.

Five mutants, and the arm sets they must red, as measured on this pin:

  M-1-capital-door-gone        the capital door refuses nothing        -> (s983-ai-capital-door)
                                                                       + (s983-ai-capital-door-malformed)
  M-2-over-door-gone           the over door refuses nothing           -> (s983-ai-over-door)
  M-3-pieces-door-gone         the pieces door refuses nothing         -> (s983-ai-pieces-door)
  M-4-capital-integer-gone     the door keeps `!capital` only, so a    -> (s983-ai-capital-door-malformed)
                               string coordinate crosses it
  M-5-over-door-always-shut    the over door refuses every match       -> (s983-ai-entry-control)
                               (live too)

M-1 and M-4 anchor the same capital-door line with different replacements (the pb982 M-3/M-5
shape): one pull kills both capital arms, the other narrows the door to the missing-capital case
and reds only the malformed arm. M-2 and M-5 share the over-door line the same way. Each anchor is
verified count==1 in web/server/bot.mjs at run time. The clean tree is graded first (must be
green). "red as required" means rc != 0 AND the pin's arms are exactly the set the mutant declares
- not a token found anywhere in the output, because a battery that credits a substring signs a
mutant that reds every arm.

Usage:  python3 web/test/mutants/pb983_ai_turn_entry_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb983_ai_turn_entry_doors_mutants", env_prefix="PB983")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb983_ai_turn_entry_doors.mjs"
TARGET = "web/server/bot.mjs"

# Anchors: the three door lines, each unique in web/server/bot.mjs at cut time (verified
# count==1; the battery re-checks before every mutation and refuses to guess otherwise).
CAPITAL_DOOR = "  if (!capital || !Number.isInteger(capital.x) || !Number.isInteger(capital.y)) return events;"
OVER_DOOR = "  if (match.over) return events;"
PIECES_DOOR = "  if (!Array.isArray(match.pieces)) return events;"

MUTANTS = [
    ("M-1-capital-door-gone", TARGET, CAPITAL_DOOR,
     "  if (false && (!capital || !Number.isInteger(capital.x) || !Number.isInteger(capital.y))) return events; // PB-983 M-1: the capital door is gone",
     ["s983-ai-capital-door", "s983-ai-capital-door-malformed"]),
    ("M-2-over-door-gone", TARGET, OVER_DOOR,
     "  if (false && match.over) return events; // PB-983 M-2: the over door is gone",
     ["s983-ai-over-door"]),
    ("M-3-pieces-door-gone", TARGET, PIECES_DOOR,
     "  if (false && !Array.isArray(match.pieces)) return events; // PB-983 M-3: the pieces door is gone",
     ["s983-ai-pieces-door"]),
    ("M-4-capital-integer-gone", TARGET, CAPITAL_DOOR,
     "  if (!capital) return events; // PB-983 M-4: the integer clauses are gone",
     ["s983-ai-capital-door-malformed"]),
    ("M-5-over-door-always-shut", TARGET, OVER_DOOR,
     "  if (true || match.over) return events; // PB-983 M-5: the over door refuses every match",
     ["s983-ai-entry-control"]),
]

refuse_self_mutation("pb983_ai_turn_entry_doors_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb983_ai_turn_entry_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((s983-[a-z0-9-]+)\)", out)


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
    print("\nPB983_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())