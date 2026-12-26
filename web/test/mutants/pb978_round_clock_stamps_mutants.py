#!/usr/bin/env python3
"""PB-978 mutant battery - GUARD battery for the round clock's two stamp doors in lobby.mjs and
the server's own clock/speed wording: pull one rung out, and the pin must red by name and
exactly.

PB-978's subject is the server side of the speed/pause controls - lobby.mjs:2697-2698 (setClock's
run stamp: "A started clock begins its own round now, not at whatever the last held room left
behind"), lobby.mjs:2741-2743 (setSpeed's rephase: "A change of speed restarts the room's round
clock, so a slow round already half spent does not make a fast speed look slow for one beat"),
and the three notes the status line renders (app.js:2847): the speed-0 alternative-pause sentence
(lobby.mjs:2744-2746), the held sentence (:2676) and the running sentence (:2700). The census
measured all five dark at cut time: every speed pin sets the speed before the run or grades the
wire with no timing (pb809, clock_gate, pb129, pb164, speeds.mjs), the handshake pins stop at
who-holds-what (pb315, pb134), and grep found zero anchors for any of the three note strings in
web/test or tests/. The rate cap, no-backlog door, freeze, peace window, expiry announcement,
over-match and layout refusals are cited not re-graded (pb809, tick.mjs, pb507, pb642, pb521,
pb199, pb903, PB-304).

The pin that grades the seam is web/test/nodes/pb978_round_clock_stamps.mjs; tests-only, zero
product bytes - every mutant mutates a product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule.

Five mutants, and the arm sets they must red, as measured on this pin:

  M-1-speed-rephase-gone   the rephase line is gone      -> (p978-speed-rephase)
  M-2-run-stamp-gone       the run stamp is gone         -> (p978-play-fresh-beat)
  M-3-speed0-note-drift    the speed-0 note drifts       -> (p978-speed-0-note)
  M-4-hold-note-drift      the hold note drifts          -> (p978-hold-note)
  M-5-run-note-drift       the run note drifts           -> (p978-run-note)

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output, because
a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb978_round_clock_stamps_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb978_round_clock_stamps_mutants", env_prefix="PB978")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb978_round_clock_stamps.mjs"
LOBBY = "web/server/lobby.mjs"

# Anchors, each verified count==1 in lobby.mjs at cut time. The held sentence also ships as the
# room-creation note (:1357/:1936), but those are object literals ("note: ..."), so the setClock
# assignment line stays unique.
REPHASE_LINE = """    if (room.clock === "running") room.tickedAt = Date.now();"""
RUN_STAMP = """    // A started clock begins its own round now, not at whatever the last held room left behind.
    room.tickedAt = Date.now();"""
SPEED0_NOTE = """      ? "Speed 0. Orders are accepted; game time does not pass.\""""
HOLD_NOTE = """      room.note = "Clock held. The board is waiting for orders.";"""
RUN_NOTE = """    room.note = "Clock running. Pieces move one cell a round.";"""

MUTANTS = [
    ("M-1-speed-rephase-gone", LOBBY, REPHASE_LINE,
     """    // PB-978 M-1: the speed-change rephase is gone - a change inherits the old grid""",
     ["p978-speed-rephase"]),
    ("M-2-run-stamp-gone", LOBBY, RUN_STAMP,
     """    // PB-978 M-2: the run stamp is gone - a resumed room keeps the held grid""",
     ["p978-play-fresh-beat"]),
    ("M-3-speed0-note-drift", LOBBY, SPEED0_NOTE,
     """      ? "Speed 0. Orders are accepted; the clock is stopped." // PB-978 M-3""",
     ["p978-speed-0-note"]),
    ("M-4-hold-note-drift", LOBBY, HOLD_NOTE,
     """      room.note = "Clock held. Orders may be given." // PB-978 M-4""",
     ["p978-hold-note"]),
    ("M-5-run-note-drift", LOBBY, RUN_NOTE,
     """    room.note = "Clock running. Pieces move." // PB-978 M-5""",
     ["p978-run-note"]),
]

refuse_self_mutation("pb978_round_clock_stamps", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb978_round_clock_stamps.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p978-[a-z0-9-]+)\)", out)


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
    print("\nPB978_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
