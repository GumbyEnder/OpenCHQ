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

PB-1010 (#19795) extends the BATTERY, not the pin: the pin is carried byte-identical from the
accepted PB-1006 tip ac64acb in this branch's first commit and is untouched here.
- M-7 (own-cell wording) and M-8 (off-map wording) join the battery. Per PM note #19771
  (@frodo #19768 section 2, #19776 section 5), each wording mutant moves BOTH sites of its pair -
  own-cell :477 (planOrder) + :677 (transferPiece), off-map :467 (planOrder) + :674 (transferPiece),
  line cites measured at base 3ed46f7 where move.mjs is byte-identical to ac64acb (md5
  19e92ddeaa63e1a102576da308255051) - because each sentence occurs TWICE and a single-site edit
  cannot say which occurrence the door grades. Each site's anchor carries the surrounding context
  and occurs exactly once (measured at cut time; the bare sentences occur twice and are never
  used as anchors).
- The single-site edits run as CONTROLS, measured separately (host-ops pb1010 leg), because the
  door delegates to planOrder (move.mjs :793-794) and returns ITS refusals: a planOrder-only edit
  is expected to red A (the door's answer moves off the pin's frozen literal) and a
  transferPiece-only edit is expected to stay green (the door never reads transferPiece's copy).
  The card's "one-site edits stay green" expectation is thereby measured, not assumed (#19795
  AC3: report the measured sets; do not weaken arm A to force a green).
- Every row now runs through BOTH legs (standalone _only.mjs and the in-suite
  OPENCHQ_NODES_ONLY ctx), the pb416/pb1009 arm-set equality per leg.

Eight mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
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
  M-7-own-cell-wording  PB-1010: the own-cell refusal sentence is reworded at BOTH sites
                        (planOrder :477 and transferPiece :677), so the door's answer no longer
                        matches the pin's frozen literal while the delegation equality still
                        holds (both sides move together)
                        -> (pb1000-preview-refusal) on the literal oracle alone; the off-map and
                        over-march candidates are untouched and B/C/D/E never read this string.
  M-8-off-map-wording   PB-1010: the off-map refusal sentence is reworded at BOTH sites
                        (planOrder :467 and transferPiece :674), the same shape as M-7
                        -> (pb1000-preview-refusal) on the literal oracle alone.

The clean tree is graded first through BOTH legs (must be green). "red as required" means rc != 0
AND the leg's red arms are exactly the set the mutant declares - not a token found anywhere in
the output, because a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb1000_peacetime_destination_order_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1000_peacetime_destination_order_mutants", env_prefix="PB1000")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb1000_peacetime_destination_order_guard.mjs"
PIN_FILE = "pb1000_peacetime_destination_order_guard.mjs"
MOVE = "web/server/move.mjs"

# Anchors, each verified count==1 in web/server/move.mjs at cut time (base 3ed46f7; move.mjs is
# byte-identical at 3ed46f7, ac64acb and the PB-1009 tips, md5 19e92ddeaa63e1a102576da308255051;
# every count re-measured before these rows were written):
# - M-1's preview-refusal line is unique (the fallback string occurs nowhere else).
# - M-2's export line is unique. M-3's event type and M-4's rounds line are each unique.
# - M-5's side gate alone occurs 5 times in the file, so the anchor carries the door's FOLLOWING
#   aircraft line, which no other occurrence has (the planOrder/entrench/issueOrder side gates are
#   followed by different lines).
# - M-6 (PB-1006) anchors on the over-march cost sentence, which occurs exactly ONCE (:297).
# - M-7/M-8 (PB-1010): the own-cell and off-map sentences each occur TWICE (:477/:677 and
#   :467/:674 - planOrder and transferPiece, measured), so each site's anchor carries the
#   surrounding context: the own-cell planOrder anchor is the wrapX(x) guard above the return and
#   the transferPiece anchor is the `const wx` line above it; the off-map anchors carry the
#   distinct whole-cells refusal above each site ("An order needs whole cells." vs "A transfer
#   needs whole cells."). All four context anchors occur exactly once; the bare sentences occur
#   twice and are never used as anchors. Each anchor is re-checked count==1 per edit at run time.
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
# PB-1010: both sites of each pair, context-anchored, each anchor count==1 (measured above).
OWNCELL_ORDER_OLD = '  if (wrapX(piece.x) === wrapX(x) && Number(piece.y) === y) {\n    return { error: "That piece is already on that cell." };'
OWNCELL_ORDER_NEW = '  if (wrapX(piece.x) === wrapX(x) && Number(piece.y) === y) {\n    return { error: "That unit already stands on that cell." }; // PB-1010 M-7: the own-cell wording is changed'
OWNCELL_TRANSFER_OLD = '  const wx = wrapX(x);\n  if (wrapX(piece.x) === wx && Number(piece.y) === y) {\n    return { error: "That piece is already on that cell." };'
OWNCELL_TRANSFER_NEW = '  const wx = wrapX(x);\n  if (wrapX(piece.x) === wx && Number(piece.y) === y) {\n    return { error: "That unit already stands on that cell." }; // PB-1010 M-7: the own-cell wording is changed'
OFFMAP_ORDER_OLD = '  if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: "An order needs whole cells." };\n  if (y < 0 || y >= CELL_H) return { error: "The destination is off the map." };'
OFFMAP_ORDER_NEW = '  if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: "An order needs whole cells." };\n  if (y < 0 || y >= CELL_H) return { error: "The destination lies beyond the map." }; // PB-1010 M-8: the off-map wording is changed'
OFFMAP_TRANSFER_OLD = '  if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: "A transfer needs whole cells." };\n  if (y < 0 || y >= CELL_H) return { error: "The destination is off the map." };'
OFFMAP_TRANSFER_NEW = '  if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: "A transfer needs whole cells." };\n  if (y < 0 || y >= CELL_H) return { error: "The destination lies beyond the map." }; // PB-1010 M-8: the off-map wording is changed'

A = "pb1000-preview-refusal"
B = "pb1000-foreign-piece-first"
C = "pb1000-note"
D = "pb1000-event"
E = "pb1000-rounds"

# (name, product file, [(old anchor, new text), ...], expected red arm set). The list-of-pairs
# shape carries the both-site mutants (M-7/M-8); the anchor sweep reads the same shape. Every
# anchor is re-checked count==1 per edit at run time - the battery refuses to guess.
MUTANTS = [
    ("M-1-preview-gone", MOVE, [(PREVIEW_LINE, PREVIEW_MUTANT)], [A]),
    ("M-2-note-changed", MOVE, [(NOTE_LINE, NOTE_MUTANT)], [C]),
    ("M-3-event-type-corrupt", MOVE, [(EVENT_TYPE, EVENT_MUTANT)], [D]),
    ("M-4-rounds-zero", MOVE, [(ROUNDS_LINE, ROUNDS_MUTANT)], [E]),
    ("M-5-side-gate-gone", MOVE, [(SIDE_PAIR, SIDE_MUTANT)], [B]),
    ("M-6-wording-changed", MOVE, [(OVERMARCH_LINE, OVERMARCH_MUTANT)], [A]),
    ("M-7-own-cell-wording", MOVE,
     [(OWNCELL_ORDER_OLD, OWNCELL_ORDER_NEW), (OWNCELL_TRANSFER_OLD, OWNCELL_TRANSFER_NEW)], [A]),
    ("M-8-off-map-wording", MOVE,
     [(OFFMAP_ORDER_OLD, OFFMAP_ORDER_NEW), (OFFMAP_TRANSFER_OLD, OFFMAP_TRANSFER_NEW)], [A]),
]


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the bundled board is used and the
    real account database is never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(ROOT_DIR), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_standalone(pin):
    return run_leg(["node", "web/test/nodes/_only.mjs", pin], {}, timeout=300)


def run_in_suite(pin):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": pin})


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms named in one leg's output. The pin collects every red arm and throws
    ONCE with them joined by newlines, so each failed arm's token appears in the failure text of
    both the `node test failed:` line and the `failed:` summary - the set is the same. A green
    leg names no arm: the pin's success sentence and board-read log carry no arm token."""
    return sorted(set(re.findall(r"\((pb1000-[a-z0-9-]+)\)", out)))


def main():
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT file.
    refuse_self_mutation("pb1000_peacetime_destination_order_mutants", [PIN], MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
    # M0: the control - the pin green through BOTH legs on the clean tree, no arms named.
    s_rc, s_out = run_standalone(PIN_FILE)
    i_rc, i_out = run_in_suite(PIN_FILE)
    s_arms, i_arms = failed_arms(s_out), failed_arms(i_out)
    m0_ok = s_rc == 0 and i_rc == 0 and not s_arms and not i_arms
    rows.append((PIN + "-clean",
                 "PASS" if m0_ok else "FAIL(GREEN REQUIRED: standalone rc=" + str(s_rc) +
                 " arms=" + str(s_arms) + ", in-suite rc=" + str(i_rc) + " arms=" + str(i_arms) + ")",
                 0,
                 "standalone rc=%s arms=%s\n%s\nin-suite rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, s_out, i_rc, i_arms, i_out)))
    if not m0_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, edits, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        anchor_bad = None
        for old, new in edits:
            n = text.count(old)
            if n != 1:
                anchor_bad = (n, old)
                break
            text = text.replace(old, new)
        if anchor_bad:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (anchor_bad[0], rel))
            return 1
        target.write_bytes(text.encode("utf-8"))
        try:
            s_rc, s_out = run_standalone(PIN_FILE)
            i_rc, i_out = run_in_suite(PIN_FILE)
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
        s_arms, i_arms = failed_arms(s_out), failed_arms(i_out)
        want = set(arms_wanted)
        standalone_red = s_rc != 0 and set(s_arms) == want
        insuite_red = i_rc != 0 and set(i_arms) == want
        if standalone_red and insuite_red and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if not standalone_red:
                reasons.append("standalone not red on the arm set (rc=%s arms=%s)" % (s_rc, s_arms))
            if not insuite_red:
                reasons.append("in-suite not red on the arm set (rc=%s arms=%s)" % (i_rc, i_arms))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, s_rc,
                     "standalone rc=%s\n%s\nin-suite rc=%s\n%s" % (s_rc, s_out, i_rc, i_out)))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    after_dirty = dirty_set()
    print("dirty(after)=%d" % len(after_dirty))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    ok = not wrong and not after_dirty
    print("\nPB1000_MUTANTS " + ("OK" if ok else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())