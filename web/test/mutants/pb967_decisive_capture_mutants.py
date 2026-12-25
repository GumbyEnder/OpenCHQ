#!/usr/bin/env python3
"""PB-967 mutant battery - GUARD battery for the endgame's victory-REASON seam: the naming of the
capital that decided a capital-capture win, and the capture-driven gate the win check runs behind.

PB-967's subject is the three product lines tick.mjs owns at the end of a capital-capture war:
decisiveCapture's backwards walk (:139-157, "the first restore that leaves the winner short is the
capture that decided the match"), the winReason/win-event write (:333-349, the reason and the
event a seat reads), and the capture-driven gate (:323, "the original calls its check from the
capture handler, and only a capture can complete the set"). The census (AC1, at base 25b6e1f9)
measured the seam dark on both counts: every battery that anchors tick.mjs (pb403/pb406/pb594/
pb741/pb755) mutates checkWin's OWN predicate, none touches the naming or the gate; and every
existing pin (capital_win, pb303, pb403, pb594) captures ONE capital per round, where the scan's
answer equals the naive last-emitted - a first-emitted regression is invisible to all of them.
The cease-fire half of the card's p.46 surface is the dense half of the census (pb200 node, pb416
e2e battery, pb903/pb941 doors, pb250 bot answer); this battery guards the p.6/p.18 victory reason.

The pin that grades the seam is web/test/nodes/pb967_decisive_capture.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
#19018 nit shape: a match backed by a visible value, not a bare token).

Four mutants, one per line, and the arm sets they must red, as measured on this pin:

  M-1-decisive-names-the-first-capital  the backwards walk runs forwards, so a same-round double
                                        is named by its FIRST emission
                                        -> (pb967-decisive-is-the-last-capital-of-the-round)
  M-2-win-event-loses-the-name          the win event's name field is emptied; the reason keeps
                                        the capital, the event does not
                                        -> (pb967-the-end-is-told-in-the-same-words)
  M-3-reason-forgets-the-former-owner   winReason.from is hardcoded null; the reason no longer
                                        says what the capital was
                                        -> (pb967-the-reason-carries-what-the-capital-was)
  M-4-check-runs-every-round            the capture-driven gate is dropped; a full board with no
                                        capture this round ends the war
                                        -> (pb967-the-check-runs-only-on-a-capture-round)

M-1 is the mutant the census exists for: on a single-capture round (every existing pin) a forward
scan names the same capital as the backwards walk, so M-1 is green against capital_win/pb303/
pb403/pb594 fixtures and red only against the same-round double this pin builds.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb967_decisive_capture_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb967_decisive_capture_mutants", env_prefix="PB967")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb967_decisive_capture.mjs"
TICK = "web/server/tick.mjs"

# Anchors, each verified count==1 in web/server/tick.mjs at cut time (25b6e1f9):
# - the backwards walk's loop head (:143) is the only `for (let i = captures...` in the file;
# - the win event's name field (:345) is unique (the reason block's own name line reads `last`);
# - the reason's from line (:338) is unique (the event's from line reads `match.winReason`);
# - the capture-driven gate (:323) is unique.
SCAN_LOOP = "  for (let i = captures.length - 1; i >= 0; i--) {"
SCAN_LOOP_MUTANT = "  for (let i = 0; i < captures.length; i++) { // PB-967 M-1: forward scan names the first emission"
EVENT_NAME = "      name: match.winReason.name,"
EVENT_NAME_MUTANT = '      name: "", // PB-967 M-2: the win event loses the capital name'
REASON_FROM = "      from: last ? (last.from || null) : null,"
REASON_FROM_MUTANT = "      from: null, // PB-967 M-3: the reason forgets what the capital was"
GATE = "  const winner = capitalCaptures.length ? checkWin(match) : null;"
GATE_MUTANT = "  const winner = checkWin(match); // PB-967 M-4: the check runs every round"

MUTANTS = [
    ("M-1-decisive-names-the-first-capital", TICK, SCAN_LOOP, SCAN_LOOP_MUTANT,
     ["pb967-decisive-is-the-last-capital-of-the-round"]),
    ("M-2-win-event-loses-the-name", TICK, EVENT_NAME, EVENT_NAME_MUTANT,
     ["pb967-the-end-is-told-in-the-same-words"]),
    ("M-3-reason-forgets-the-former-owner", TICK, REASON_FROM, REASON_FROM_MUTANT,
     ["pb967-the-reason-carries-what-the-capital-was"]),
    ("M-4-check-runs-every-round", TICK, GATE, GATE_MUTANT,
     ["pb967-the-check-runs-only-on-a-capture-round"]),
]

refuse_self_mutation("pb967_decisive_capture_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb967_decisive_capture.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb967-[a-z0-9-]+)\)", out)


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
    print("\nPB967_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())