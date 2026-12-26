#!/usr/bin/env python3
"""PB-999 mutant battery - the ESCALATION WARNING rung (web/server/late.mjs): the warning gate's
floor, the warning note's live text, and the kit briefing's escalation readout. One defect at a
time, and the pin must red by name and exactly.

Subject: web/test/nodes/pb999_escalation_warning.mjs, driven through web/test/nodes/_only.mjs. No
HTTP, no lobby: the pin deals real 1986 matches through the production useTool and reads the
warning events and the kit row the client payload carries.

Census (the pin's header carries the full one; the shape here): the nuclear domain is densely
pinned - pb156 the lead gate, the 5th-detonation warning EVENT and the draw order, pb230/pb376/
pb537 the strike geometry and effects, pb233_winter_source the config sourcing of the thresholds
AT THE GATES, pb594/pb618 the winter formula and terminal behaviour, pb514/pb516 the shield and
refusal order, pb555/pb562/pb233_attitude/pb233_switch/pb563/pb384/pb546/pb568 the aftermath,
late_kit_visible/pb244 the kit prose. Unmerged siblings: pb968 @ b1d45ae owns the WINTER TERMINAL
branch (not re-graded here), pb982 @ 5b2bbd4 the satellite over-doors, pb951 @ e3e9b23 the
bomb-unready clamp, pb990 @ 0da8d64 / pb998 @ 62b14fb the air adjacency. pb916 (merged) M-2
anchors the SAME gate line at a DIFFERENT defect (threshold + 1); M-1 here changes the comparison
to a single rung and M-4 opens the floor - three defects, one line. MEASURED DARKNESS: the
corroboration probe (/mnt/nas/host-ops/openchq/pb999/corroboration.txt) runs the six mutants
against the 31 runnable pins that import late.mjs and reference nuke or kitBriefing: M-2/M-3/M-5/
M-6 (the note text and the briefing readout) produce ZERO new reactions; M-1/M-4 each produce one
- pb233_winter_source, named there as corroboration of the config-floor rungs it already grades.
late.mjs md5 02d2e28dcaea0390da63a4eb2ba82ec2 pre==restored.

Six mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-floor-single-rung     the gate compares equality, so the warning fires exactly once, at the
                            threshold -> (pb999-warning-repeats-from-the-floor) only; the 5th
                            detonation still warns (5 === 5) and the config arms sit at or above
                            their own thresholds.
  M-2-note-count-stale      the note reports the PRE-launch count -> (pb999-warning-at-the-
                            threshold) + (pb999-warning-repeats-from-the-floor): the 5th note says
                            4 and the 8th says 7; the config note arm checks only the winter rung.
  M-3-note-winter-literal   the note hardcodes 10 instead of reading winterFrom() ->
                            (pb999-warning-note-reads-config) only; the default-config arms read
                            10 from config anyway.
  M-4-floor-always-open     the gate opens at 1, so every detonation warns ->
                            (pb999-below-the-floor-silent) only; the at/above-threshold arms see
                            exactly one warning either way.
  M-5-briefing-count-frozen the briefing's count is hardcoded 0 ->
                            (pb999-briefing-carries-the-count) only; the config arm checks the
                            threshold clause, not the count.
  M-6-briefing-thresholds-literal the briefing hardcodes 5/10 instead of reading config ->
                            (pb999-briefing-thresholds-read-config) only; the default-config arm
                            reads 5/10 from config anyway.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output. Every mutant
restores web/server/late.mjs byte-for-byte; the md5 line (pre==restored, printed on its own line
before the comparison, the #19018 nit shape) and the worktree dirty-set check bind each row. The
#19283/#19284 contract header and dirty(before)=0 / dirty=0 bind the run.

Usage:  python3 web/test/mutants/pb999_escalation_warning_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb999_escalation_warning_mutants", env_prefix="PB999")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb999_escalation_warning.mjs"
LATE = "web/server/late.mjs"

# Anchors, each verified count==1 in web/server/late.mjs at cut time.
GATE_OLD = "    if (detonated >= warnFrom()) {"
NOTE_OLD = ("        note: `${detonated} detonations. Nuclear winter can end the war from "
            "${winterFrom()}.`,")
COUNT_OLD = ("    const countText = `Detonations so far: ${detonated}. From ${warnFrom()} the sky "
             "is warned; from ${winterFrom()} each launch can end the war for both sides.`;")

A = "pb999-warning-at-the-threshold"
B = "pb999-warning-repeats-from-the-floor"
C = "pb999-below-the-floor-silent"
D = "pb999-briefing-carries-the-count"
E = "pb999-briefing-thresholds-read-config"
F = "pb999-warning-note-reads-config"

MUTANTS = [
    ("M-1-floor-single-rung", LATE, GATE_OLD,
     "    if (detonated === warnFrom()) { // PB-999 M-1: the warning is one rung, not a floor",
     [B]),
    ("M-2-note-count-stale", LATE, NOTE_OLD,
     "        note: `${detonated - 1} detonations. Nuclear winter can end the war from "
     "${winterFrom()}.`, // PB-999 M-2",
     [A, B]),
    ("M-3-note-winter-literal", LATE, NOTE_OLD,
     "        note: `${detonated} detonations. Nuclear winter can end the war from 10.`, "
     "// PB-999 M-3",
     [F]),
    ("M-4-floor-always-open", LATE, GATE_OLD,
     "    if (detonated >= 1) { // PB-999 M-4: the warning floor is always open",
     [C]),
    ("M-5-briefing-count-frozen", LATE, COUNT_OLD,
     "    const countText = `Detonations so far: 0. From ${warnFrom()} the sky is warned; from "
     "${winterFrom()} each launch can end the war for both sides.`; // PB-999 M-5",
     [D]),
    ("M-6-briefing-thresholds-literal", LATE, COUNT_OLD,
     "    const countText = `Detonations so far: ${detonated}. From 5 the sky is warned; from 10 "
     "each launch can end the war for both sides.`; // PB-999 M-6",
     [E]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb999_escalation_warning.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb999-[a-z0-9-]+)\)", out)


def main():
    print("pb999 battery contract #19283 #19284: clean tree first, each mutant red on exactly its "
          "declared arm set, late.mjs md5 pre==restored on its own line, dirty(before)=0 and dirty=0")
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

    final = dirty_set()
    print("dirty(after)=%d" % len(final))
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB999_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())