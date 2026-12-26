#!/usr/bin/env python3
"""PB-995 mutant battery - GUARD battery for the peacetime order-transfer door's AIR-BRANCH
refusal sentence in move.mjs (:694): edit the sentence, and the pin must red by name and exactly.

Verify-first census (this card, house rule #19219 item 3; full notes in
/mnt/nas/host-ops/openchq/pb995/census-notes.md): the naval + carrier-air domain is saturated at
base 25b6e1f9 and across ten unmerged siblings. The sendMission no-base sentence ("No friendly
city, base or carrier within reach.", air.mjs:910) is pb975-air-berth-doors @ 879c226f's; the
mission-transfer sentence ("Can't transfer there: air units go only to a friendly city, base or
carrier.", air.mjs:466) is pb296a's and pb990(d)'s. What stays dark - a census over web/test
returns 0 hits for "No friendly city", "friendly city, base or carrier", "base or carrier", "No
friendly", "Air units transfer only" and "transfer only to a friendly" - is transferPiece's
air-branch sentence (move.mjs:694), "Air units transfer only to a friendly city, base or
carrier." pb245_peace.mjs:382 drives this exact door but grades only `ok(refused.error)`
(truthiness); pb245:364 grades the strip positive and pb975bd grades the carrier positive at
transferPlane, so the ORDER-transfer door's sentence and its carrier berth are graded by nothing.
MEASURED (corroboration probe): pb245_peace, pb941_postgame_order_refusal and pb300_refusal_labels
- the three base pins that call transferPiece - are green on the clean tree and stay GREEN under
all five mutants below, so the darkness is measured, not assumed.
Manual p.22 (70-page edition, verified with pdftotext; 21 form feeds before the line): "Air units
may only be transferred to cities, bases, and aircraft carriers." The sentence names exactly that
triple, and it is the only place a player at the order-transfer door learns a CARRIER is a berth.

The pin that grades the seam is web/test/nodes/pb995_transfer_piece_air_berth_sentence.mjs;
tests-only, zero product bytes - every mutant mutates the product file and restores it
byte-for-byte (AC3's md5 proof), and the restored md5 literal is printed on its own line before
the comparison (the restored-value nit from #19018: a match backed by a visible value, not a bare
token). The binding header block (#19283/#19284) is line one (worktree=... HEAD=...) plus
dirty(before)= and the md5 lines below.

Five mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-drop-or-carrier       the sentence loses "or carrier"
                            -> (pb995-air-transfer-open-ground-sentence +
                               pb995-air-transfer-dock-sentence +
                               pb995-air-transfer-oilfield-sentence): the player is told two of
                               the three legal berths; D stays green (it never reads the error).
  M-2-carrier-to-ship       "carrier" -> "ship" in the sentence
                            -> (the same three): the door teaches a rule it does not run - a
                               cruiser is a ship but is NOT a berth (t021:315); D stays green.
  M-3-drop-city             the sentence loses "city, "
                            -> (the same three): one berth short of the manual's list; D green.
  M-4-generic-refusal       the sentence becomes "Transfer refused."
                            -> (the same three): the specific three-berth naming is gone; D green.
  M-5-carrier-not-a-berth   the air branch's carrier test `unit.kind === "carrier"` ->
                            `"carrierX"`, so a friendly carrier is no longer found
                            -> (pb995-air-transfer-carrier-berth): the carrier cell now falls
                               through to the sentence, so the accepted transfer D grades comes
                               back as a refusal; A/B/C stay green (their fixtures carry no
                               carrier, so the broken test changes nothing for them).

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb995_transfer_piece_air_berth_sentence_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb995_transfer_piece_air_berth_sentence_mutants", env_prefix="PB995")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb995_transfer_piece_air_berth_sentence.mjs"
MOVE = "web/server/move.mjs"

# Anchors, each verified count==1 in web/server/move.mjs at cut time:
# - the air-branch refusal sentence (M-1..M-4 edit it; the string occurs nowhere else), and
# - the air branch's carrier test (M-5; `unit.kind === "carrier"` occurs once, at :689).
SENTENCE = '"Air units transfer only to a friendly city, base or carrier."'
M1 = '"Air units transfer only to a friendly city, base."'
M2 = '"Air units transfer only to a friendly city, base or ship."'
M3 = '"Air units transfer only to a friendly base or carrier."'
M4 = '"Transfer refused."'
CARRIER_TEST = 'unit.kind === "carrier"'
M5 = 'unit.kind === "carrierX"'

A = "pb995-air-transfer-open-ground-sentence"
B = "pb995-air-transfer-dock-sentence"
C = "pb995-air-transfer-oilfield-sentence"
D = "pb995-air-transfer-carrier-berth"

MUTANTS = [
    ("M-1-drop-or-carrier", MOVE, SENTENCE, M1, [A, B, C]),
    ("M-2-carrier-to-ship", MOVE, SENTENCE, M2, [A, B, C]),
    ("M-3-drop-city", MOVE, SENTENCE, M3, [A, B, C]),
    ("M-4-generic-refusal", MOVE, SENTENCE, M4, [A, B, C]),
    ("M-5-carrier-not-a-berth", MOVE, CARRIER_TEST, M5, [D]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb995_transfer_piece_air_berth_sentence.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb995-[a-z0-9-]+)\)", out)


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
    print("\nPB995_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())