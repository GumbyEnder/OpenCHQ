#!/usr/bin/env python3
"""PB-977 mutant battery - GUARD battery for the contact-pin lifecycle in combat.mjs resolve():
the pin store and its event (:789-798), the unpin-on-disengagement door (:800-805), and the
fresh clock on re-engagement (:776-778). Pull one rung out of the lifecycle, and the pin must
red by name and exactly.

PB-977's subject is the contact-pin lifecycle - the bookkeeping a long land fight runs through,
and the doors that hand a piece back when the shooting stops. The census measured the lifecycle
DARK at cut time: the combat.mjs node's separation arm grades fighting/fightRounds and never
involves the pinned flag; combat_rules AC6 grades the flag's establishment (:176) and the sea
half of pinnedByBeat; combat_depth grades the ORDER clears-pin path (issueOrder), not the
resolve() door; and pb355's comment names the between-beats owner ("PB-072: unengaged land
unpins") without any PB-072 pin existing. The exchange, the terrain cover rows, the militia
damage/reach rows, the entrench doors, attrition, overrun and the shore cap are cited not
re-graded (combat, combat_rules, combat_vs_doc, combat_depth, pb441, pb693, pb211_pair_beat,
pb678, pb282, pb877, t016, pb694, pb216, pb286, pb288, pb936, pb355, pb906, pb974, pb127,
pb676, pb692, pb718, pb725, pb608).

The pin that grades the seam is web/test/nodes/pb977_combat_pin_lifecycle.mjs; tests-only, zero
product bytes - every mutant mutates a product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule.

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1-unpin-door-gone        the else branch no longer clears the flag -> (p977-unpin-on-disengagement)
  M-2-clock-kept-on-disengage the clock is no longer cleared            -> (p977-fresh-clock-on-reengage)
  M-3-pin-store-gone         the flag is never set (the event still
                             fires, so the arm that counts events must
                             also see the flag absent)
                                                                   -> (p977-pin-event-and-state)
                             (p977-unpin-on-disengagement) (p977-stays-pinned-while-engaged)
  M-4-pin-event-gone         the store sets, the event never fires -> (p977-pin-event-and-state)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb977_combat_pin_lifecycle_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb977_combat_pin_lifecycle_mutants", env_prefix="PB977")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb977_combat_pin_lifecycle.mjs"
COMBAT = "web/server/combat.mjs"

# Anchors, each verified count==1 in combat.mjs at cut time. M-3's anchor carries the pin
# condition's last line because `piece.pinned = true;` also occurs in the militia pin write
# (:948); M-2's carries the else branch's own comment so the removal-loop's identically-named
# two lines (:820) cannot match.
UNPIN_DOOR = """      if (piece.pinned === true) piece.pinned = false;"""
CLOCK_RESET = """      piece.fighting = null;
      piece.fightRounds = 0;
      // Time, not damage, unpins a land piece that is no longer engaged."""
PIN_STORE = """        piece.pinned !== true
      ) {
        piece.pinned = true;"""
PIN_EVENT = """        events.push({ type: "pinned", side: piece.side, pieceId: piece.id, x: piece.x, y: piece.y, round });"""

MUTANTS = [
    ("M-1-unpin-door-gone", COMBAT, UNPIN_DOOR,
     """      /* PB-977 M-1: the unpin door is gone */""",
     ["p977-unpin-on-disengagement"]),
    ("M-2-clock-kept-on-disengage", COMBAT, CLOCK_RESET,
     """      piece.fighting = null;
      /* PB-977 M-2: the disengagement clock reset is gone */
      // Time, not damage, unpins a land piece that is no longer engaged.""",
     ["p977-fresh-clock-on-reengage"]),
    ("M-3-pin-store-gone", COMBAT, PIN_STORE,
     """        piece.pinned !== true
      ) {
        /* PB-977 M-3: the pin store is gone */""",
     ["p977-pin-event-and-state", "p977-unpin-on-disengagement", "p977-stays-pinned-while-engaged"]),
    ("M-4-pin-event-gone", COMBAT, PIN_EVENT,
     """        /* PB-977 M-4: the pinned event is gone */""",
     ["p977-pin-event-and-state"]),
]

refuse_self_mutation("pb977_combat_pin_lifecycle", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb977_combat_pin_lifecycle.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p977-[a-z0-9-]+)\)", out)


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

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB977_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())