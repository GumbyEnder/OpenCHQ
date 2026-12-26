#!/usr/bin/env python3
"""PB-996 mutant battery - GUARD battery for the Intel Scan's repeat-use and refusal rungs: pull
one piece out of the late.mjs intel branch (:668-693), and the pin must red by name and exactly.

Census (guard header carries the full one; the shape here): the intel/fog/satellite domain is
densely pinned - pb621 (peace gate, single-call charge), pb158/pb394/t022 (bar span, per-round x,
payload), pb223 (concealed-era gate), pb404/pb408 (attribution word), pb523 (era door), pb857
(fog/peace), the late_kit family (menu), and the satellite/fog families pb938's own header
censuses. MEASURED darkness, both legs (probe: /mnt/nas/host-ops/openchq/pb996/
probe-no-cooldown.txt): no pin in web/test calls useTool("intel") twice on one match - pb408's
three calls are three fixtures, t022's is one, pb621's two rows are two fresh fixtures, and
late_ops' single socket send only waits for ANY reply at the pre-contact refusal - so the
repeat-use rung has no arm anywhere; and the refusal sentence "There is nothing to reveal." has
zero hits under web/test at base, so the empty-board door is dark too.

Corroboration (MEASURED by the probe whose log is
/mnt/nas/host-ops/openchq/pb996/corroboration-probe.txt - all 13 base pins that call the intel
door, run under each mutant, md5 pre==restored on all six runs):
  M-1 cooldown door inserted:     0 of 13 red - MEASURED DARKNESS: no base pin reacts to the
                                  door that does not exist.
  M-2 charge zeroed:              3 red (pb621_intel_war, pb523_era_gate, pb857_fog_peace) -
                                  corroborated, disclosed, not claimed unique.
  M-3 slot cleared on use:        7 red (pb158_intel_server, pb394_intel_bar, pb223_intel_concealed,
                                  pb404_reveal_attribution, pb408_stacked_reveal, pb857_fog_peace,
                                  late_kit) - corroborated.
  M-4 notification push voided:   5 red (pb621_intel_war, pb158_intel_server, pb857_fog_peace,
                                  late_kit, late_kit_visible) - corroborated.
  M-5 producer stamp voided:      2 red (pb621_intel_war, pb857_fog_peace) - corroborated.
  M-6 refusal door opened:        0 of 13 red - MEASURED DARKNESS: no base pin reacts to the
                                  refusal being gone.
The two dark mutants are exactly the two new rungs this card grades; the four corroborated
mutants are disclosed here rather than claimed as unique. The mutated file's md5 at base is
02d2e28dcaea0390da63a4eb2ba82ec2 - the same literal the pb994 battery recorded, the file has not
moved since.

The pin that grades the seam is web/test/nodes/pb996_intel_no_cooldown.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The binding
header block (#19283/#19284) is line one (worktree=... HEAD=...) plus dirty(before)= and the md5
lines below.

Six mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-intel-cooldown-door      a cooldown refusal the product does NOT have is inserted into the
                            intel branch -> (pb996-second-use-no-cooldown +
                            pb996-told-twice): the repeat is refused and the second notification
                            never rides; D stays green (the first pass still holds the slot) and
                            E stays green (the first stamps stand).
  M-2-scan-charge-free        the charge deduction is zeroed -> (pb996-first-use +
                            pb996-second-use-no-cooldown): both scans land free; the events, the
                            slot and the stamps are untouched.
  M-3-slot-cleared-on-use     beginScan is replaced by a slot clear -> (pb996-first-use +
                            pb996-bar-rearmed): no pass is ever armed, so the bar-gate arms have
                            nothing to read; the charge, the stamps and the telling survive.
  M-4-intel-seen-gone         the notification push is voided -> (pb996-first-use +
                            pb996-told-twice): the opponent is never told; the scan itself still
                            lands.
  M-5-restamp-door-gone       the revealedBy stamp is voided -> (pb996-first-use +
                            pb996-restamp-idempotent): the pieces carry the round but no producer,
                            so the attribution the view reads is gone.
  M-6-nothing-door-open       the empty-board refusal is disabled -> (pb996-nothing-to-reveal):
                            the empty board is scanned for free instead of refused; every other
                            arm's fixture has enemies and never reaches the door.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb996_intel_no_cooldown_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb996_intel_no_cooldown_mutants", env_prefix="PB996")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb996_intel_no_cooldown.mjs"
LATE = "web/server/late.mjs"

# Anchors, each verified count==1 in web/server/late.mjs at cut time (the intel branch's own
# writes; none of these fragments occurs anywhere else in the file):
# - M-1 inserts a cooldown door the product does not have.
# - M-2 zeroes the charge deduction.
# - M-3 clears the slot instead of arming the pass.
# - M-4 voids the opponent notification.
# - M-5 voids the producer stamp.
# - M-6 disables the empty-board refusal.
COOLDOWN_ANCHOR = 'if (name === "intel") {'
COOLDOWN_MUTANT = ('if (name === "intel") {\n'
                   '    if (match.scan && match.scan.side === side && match.scan.round === round) '
                   'return { error: "The scan bar is still running." }; '
                   '// PB-996 M-1: a cooldown door that does not ship')
CHARGE = 'seat.cash -= price;'
CHARGE_MUTANT = 'seat.cash -= 0; // PB-996 M-2: the charge is free'
ARM = 'beginScan(match, side, Date.now(), round);'
ARM_MUTANT = 'match.scan = null; // PB-996 M-3: the slot is cleared, not armed'
SEEN = 'events.push({ type: "intel_seen", side: side === "blue" ? "red" : "blue", by: side, round });'
SEEN_MUTANT = 'void 0; // PB-996 M-4: the opponent is never told'
STAMP = 'piece.revealedBy = "intel";'
STAMP_MUTANT = 'void 0; // PB-996 M-5: the producer stamp is gone'
REFUSE = 'if (shown.length === 0) return { error: "There is nothing to reveal." };'
REFUSE_MUTANT = 'if (false) return { error: "There is nothing to reveal." }; // PB-996 M-6: the refusal is gone'

A = "pb996-first-use"
B = "pb996-nothing-to-reveal"
C = "pb996-second-use-no-cooldown"
D = "pb996-bar-rearmed"
E = "pb996-restamp-idempotent"
F = "pb996-told-twice"
G = "pb996-kit-still-offers"

MUTANTS = [
    ("M-1-intel-cooldown-door", LATE, COOLDOWN_ANCHOR, COOLDOWN_MUTANT, [C, F]),
    ("M-2-scan-charge-free", LATE, CHARGE, CHARGE_MUTANT, [A, C]),
    ("M-3-slot-cleared-on-use", LATE, ARM, ARM_MUTANT, [A, D]),
    ("M-4-intel-seen-gone", LATE, SEEN, SEEN_MUTANT, [A, F]),
    ("M-5-restamp-door-gone", LATE, STAMP, STAMP_MUTANT, [A, E]),
    ("M-6-nothing-door-open", LATE, REFUSE, REFUSE_MUTANT, [B]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb996_intel_no_cooldown.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb996-[a-z0-9-]+)\)", out)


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
    print("\nPB996_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())