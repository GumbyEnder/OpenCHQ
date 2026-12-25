#!/usr/bin/env python3
"""PB-966 mutant battery - GUARD battery for the oil field's upkeep well-take bookkeeping: break
the cached-tally patch, the well-list sync, the take's own call site or the take's own-side gate,
and the pin must red by name and exactly.

PB-966's subject is the bookkeeping capture() (economy.mjs:442-462) owes the rest of the round
when an oil field changes hands OUTSIDE occupy()'s walk — upkeep()'s well-take (:1049, reached
only from there) must move the cached income tally's well counts (the loser's behind a
`wells > 0` guard, the winner's) and sync both seats' well lists in the SAME call, so the payday
T-003 places a few steps later (occupy, air, upkeep, pay — tick.mjs:178) reads post-capture
counts (resources.mjs:325). The census (AC1, at base 25b6e1f9) measured the seam dark: pb155
arm 4 pins the oil flip through occupy()'s walk, pb925 arms 3/4 pin capture()'s flip-first
ordering, pb374 R1 pins the class-3 provenance mark, pb937 arm 3 pins the payday's
consumes-the-tally shape — but no node read incomeSummary or the seat wells lists on the oil
path. A take that flipped the field and left the cached counts stale would hand pay() a
pre-capture tally and the suite stayed green.

The pin that grades the seam is web/test/nodes/pb966_oilfield_tally_follows.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token).

Six mutants, and the arm sets they must red, as measured on this pin:

  M-1 tally-patch-gone        the cached tally is not patched at all
                              -> (pb966-tally-follows-the-take
                                  + pb966-payday-reads-the-moved-count)
  M-2 loser-count-stays       the loser's well count is not moved down
                              -> (pb966-tally-follows-the-take
                                  + pb966-payday-reads-the-moved-count)
  M-3 winner-count-stays      the winner's well count is not moved up
                              -> (pb966-tally-follows-the-take
                                  + pb966-payday-reads-the-moved-count)
  M-4 well-lists-frozen       syncWellLists is not called
                              -> (pb966-well-lists-follow)
  M-5 upkeep-take-gone        upkeep()'s well-take call never fires
                              -> (pb966-tally-follows-the-take
                                  + pb966-well-lists-follow
                                  + pb966-payday-reads-the-moved-count
                                  + pb966-take-is-once)
  M-6 own-side-gate-gone      capture()'s own-field early return is dropped
                              -> (pb966-take-is-once)

M-1/M-2/M-3 share one arm set on purpose: the patch is one block and the two count lines live in
it, so the pin's reads (the tally after the take, the payday after it) cannot separate "no patch"
from "half a patch" - the battery still proves each LINE is load-bearing, one mutation at a time.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb966_oilfield_tally_follows_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb966_oilfield_tally_follows_mutants", env_prefix="PB966")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb966_oilfield_tally_follows.mjs"

# Anchors, each verified count==1 in web/server/economy.mjs at cut time:
# - the tally patch block (:456-460) is the only `match.incomeSummary` read inside capture();
# - the two count lines are unique (the occupy walk writes `row.wells`, a different receiver);
# - the syncWellLists CALL (:453) is unique (the definition at :433 reads `function syncWellLists`);
# - upkeep's well-take line (:1049) is unique;
# - the own-side gate (:447) is unique.
BLOCK = """  const tally = match.incomeSummary;
  if (tally && from !== side) {
    if ((from === "blue" || from === "red") && tally[from].wells > 0) tally[from].wells -= 1;
    if (side === "blue" || side === "red") tally[side].wells += 1;
  }"""
BLOCK_GONE = "  // PB-966 M-1: the cached tally is not patched (block removed)"
DECREMENT = """    if ((from === "blue" || from === "red") && tally[from].wells > 0) tally[from].wells -= 1;"""
DECREMENT_GONE = "    // PB-966 M-2: the loser's well count is not moved"
INCREMENT = """    if (side === "blue" || side === "red") tally[side].wells += 1;"""
INCREMENT_GONE = "    // PB-966 M-3: the winner's well count is not moved"
SYNC = "  syncWellLists(match, field.id, side);"
SYNC_GONE = "  // PB-966 M-4: the seat well lists are not synced"
TAKE = "      if (field && field.owner !== side) events.push(...capture(match, side, piece.x, piece.y));"
TAKE_GONE = "      if (field && field.owner !== side && false) events.push(...capture(match, side, piece.x, piece.y)); // PB-966 M-5: the well-take never fires"
GATE = "  if (field.owner === side) return [];"
GATE_GONE = "  if (false) return []; // PB-966 M-6: the own-side gate is gone"

MUTANTS = [
    ("M-1-tally-patch-gone", "web/server/economy.mjs", BLOCK, BLOCK_GONE,
     ["pb966-tally-follows-the-take", "pb966-payday-reads-the-moved-count"]),
    ("M-2-loser-count-stays", "web/server/economy.mjs", DECREMENT, DECREMENT_GONE,
     ["pb966-tally-follows-the-take", "pb966-payday-reads-the-moved-count"]),
    ("M-3-winner-count-stays", "web/server/economy.mjs", INCREMENT, INCREMENT_GONE,
     ["pb966-tally-follows-the-take", "pb966-payday-reads-the-moved-count"]),
    ("M-4-well-lists-frozen", "web/server/economy.mjs", SYNC, SYNC_GONE,
     ["pb966-well-lists-follow"]),
    ("M-5-upkeep-take-gone", "web/server/economy.mjs", TAKE, TAKE_GONE,
     ["pb966-tally-follows-the-take", "pb966-well-lists-follow",
      "pb966-payday-reads-the-moved-count", "pb966-take-is-once"]),
    ("M-6-own-side-gate-gone", "web/server/economy.mjs", GATE, GATE_GONE,
     ["pb966-take-is-once"]),
]

refuse_self_mutation("pb966_oilfield_tally_follows_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb966_oilfield_tally_follows.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb966-[a-z0-9-]+)\)", out)


def main():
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
    print("\nPB966_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
