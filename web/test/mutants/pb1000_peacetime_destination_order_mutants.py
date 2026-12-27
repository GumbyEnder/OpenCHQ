#!/usr/bin/env python3
"""PB-1000 mutant battery - GUARD battery for the peacetime STARTING-DESTINATION order door:
pull one rung out of setStartingDestination's answer contract (move.mjs :780-812), and the pin
must red by name and exactly.

PB-1000's subject is the peacetime destination door (manual p.31, 70-page edition, verified):
"A unit can be given a destination to which it will start to move the moment war begins ...
Destinations do not have to be within friendly territory. Air missions cannot be predetermined."
The census (this card, house rule #19219 item 3; full notes in the pin header) measured FIVE of
the door's rungs dark at order level: the walk's preview refusals reaching the door verbatim,
ownership answered before kind, the note sentence, the destination_set producer shape, and the
rounds quote. This card pins them; the battery proves each rung is load-bearing.

Already pinned at or around this door (cite, not re-pin): pb245b_coldwar AC4 (stores/queues-no/
no-round/hostile-accepted/air-refused/launch/consumed/AT_WAR), pb300_refusal_labels (No-such-piece
ladder), pb920_move_refusal (planOrder/issueOrder war refusals), order_wire:227 (friend-held cell
at plan time), pb941_postgame_order_refusal (over-gate), pb245_peace:307 (transfer quotes zero).
Unmerged siblings: pb956-peacetime-order-gates @ 344e984f6 (gate ORDERING - never reads the note/
event/rounds/preview rungs), pb995 @ 686297b (transferPiece air sentence - a different door),
pb971-transfer-state-clear @ b3a33d9 (transfer state - a different door). MEASURED darkness: a
census over web/test at base 25b6e1f9 returns 0 hits for "Destination set", for the destination_set
PRODUCER shape (pb321's hits are hand-built scope fixtures), for the door's done.rounds, for the
door->planOrder delegation, and for this door's ownership refusal (late_ops:106 grades entrench).

The pin that grades the seam is web/test/nodes/pb1000_peacetime_destination_order_guard.mjs;
tests-only, zero product bytes - every mutant mutates the product file and restores it
byte-for-byte (AC3's md5 proof), and the restored md5 literal is printed on its own line before
the comparison (the restored-value nit from #19018: a match backed by a visible value, not a bare
token). The binding header block (#19283/#19284) is line one (worktree=... HEAD=...) plus
dirty(before)= and the md5 lines below.

PB-1006 hardened the pin first (frodo's nits a/b, #19693): arm A now carries the door's own
refusal wording as frozen literals next to the delegation equality, and arm B orders a red aircraft
READ OFF THE SEEDED BOARD instead of a hand-built fixture. The battery adds M-6 for the wording
oracle and re-runs M-5 against the board-derived arm.

Six mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-preview-gone      the door's preview-refusal check is dropped, so an own-cell / off-map /
                        over-march cell is STORED instead of refused with the walk's answer
                        -> (pb1000-preview-refusal) on the delegation equality, the PB-1006
                        literal oracle and the stores-nothing limb at once; B/C/D/E stay green
                        (B's air gate and C/D/E's valid destination never reach the dropped check).
  M-2-note-changed      DESTINATION_NOTE is reworded
                        -> (pb1000-note); D stays green (it never reads the note), E green.
  M-3-event-type-corrupt  the event's type "destination_set" -> "destination-set"
                        -> (pb1000-event); C stays green (the event still exists, note intact).
  M-4-rounds-zero       the accepted order quotes rounds: 0 instead of the walk's own number
                        -> (pb1000-rounds); C/D stay green (note/event untouched).
  M-5-side-gate-gone    the door's ownership gate is dropped, so the FOREIGN AIRCRAFT - the red
                        one read off the seeded board (PB-1006) - falls through to the air gate
                        (layerOf answers "air" on kind alone) and is answered "Air missions
                        cannot be predetermined."
                        -> (pb1000-foreign-piece-first); A/C/D/E stay green (own-side pieces pass
                        the dropped gate anyway, and the valid destination is unaffected).
  M-6-wording-changed   PB-1006: the over-march refusal sentence planLandPath quotes is reworded,
                        so the door's answer no longer matches the pin's frozen literal while the
                        delegation equality still holds (both sides move together)
                        -> (pb1000-preview-refusal) on the literal oracle alone; the other two
                        candidates' sentences are untouched and B/C/D/E never read this string.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb1000_peacetime_destination_order_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1000_peacetime_destination_order_mutants", env_prefix="PB1000")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb1000_peacetime_destination_order_guard.mjs"
MOVE = "web/server/move.mjs"

# Anchors, each verified count==1 in web/server/move.mjs at cut time (25b6e1f9, and unchanged at
# 81a0e775 - neither PB-1000 nor PB-1006 touches the product):
# - M-1's preview-refusal line is unique (the fallback string occurs nowhere else).
# - M-2's export line is unique. M-3's event type and M-4's rounds line are each unique.
# - M-5's side gate alone occurs 5 times in the file, so the anchor carries the door's FOLLOWING
#   aircraft line, which no other occurrence has (the planOrder/entrench/issueOrder side gates are
#   followed by different lines).
# - M-6 (PB-1006) anchors on the over-march cost sentence, which occurs exactly ONCE (:297). The
#   own-cell and off-map sentences each occur TWICE (:477/:677, :467/:674 - planOrder and the
#   issueOrder/entrench rung), so a wording mutant there would need a wider anchor; M-6 covers the
#   literal-oracle class on the unique sentence and this comment discloses the rest.
PREVIEW_LINE = '  if (!plan || plan.error) return { error: (plan && plan.error) || "That destination was refused." };'
PREVIEW_MUTANT = '  // PB-1000 M-1: the walk\'s preview refusal is gone - the door stores blind'
NOTE_LINE = 'export const DESTINATION_NOTE = "Destination set. The unit starts to move the moment war begins.";'
NOTE_MUTANT = 'export const DESTINATION_NOTE = "Destination set. The unit will begin moving when war starts."; // PB-1000 M-2: the note is reworded'
EVENT_TYPE = 'type: "destination_set",'
EVENT_MUTANT = 'type: "destination-set",'
ROUNDS_LINE = 'rounds: plan.rounds || 0,'
ROUNDS_MUTANT = 'rounds: 0,'
SIDE_PAIR = '  if (piece.side !== side) return { error: "That piece belongs to " + piece.side + "." };\n  if (isAircraft(piece)) return { error: DESTINATION_AIR };'
SIDE_MUTANT = '  // PB-1000 M-5: the ownership door is gone\n  if (isAircraft(piece)) return { error: DESTINATION_AIR };'
OVERMARCH_LINE = '"No route: the ground on that line costs more than a march (Manual p.21, path cost 100)."'
OVERMARCH_MUTANT = '"No route: that ground line costs more than a single march (Manual p.21, path cost 100)." // PB-1006 M-6: the over-march wording is changed'

A = "pb1000-preview-refusal"
B = "pb1000-foreign-piece-first"
C = "pb1000-note"
D = "pb1000-event"
E = "pb1000-rounds"

MUTANTS = [
    ("M-1-preview-gone", MOVE, PREVIEW_LINE, PREVIEW_MUTANT, [A]),
    ("M-2-note-changed", MOVE, NOTE_LINE, NOTE_MUTANT, [C]),
    ("M-3-event-type-corrupt", MOVE, EVENT_TYPE, EVENT_MUTANT, [D]),
    ("M-4-rounds-zero", MOVE, ROUNDS_LINE, ROUNDS_MUTANT, [E]),
    ("M-5-side-gate-gone", MOVE, SIDE_PAIR, SIDE_MUTANT, [B]),
    ("M-6-wording-changed", MOVE, OVERMARCH_LINE, OVERMARCH_MUTANT, [A]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb1000_peacetime_destination_order_guard.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb1000-[a-z0-9-]+)\)", out)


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
    print("\nPB1000_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())