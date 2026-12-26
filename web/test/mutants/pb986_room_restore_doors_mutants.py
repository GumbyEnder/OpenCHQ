#!/usr/bin/env python3
"""PB-986 mutant battery - GUARD battery for the room store's RESTORE door: pull one rung out of
loadRooms' restart decision, and the pin must red by name and exactly.

PB-986's subject is the door between "a restarted process brings the war back as the players left
it" and "a restarted process resurrects every room it can read". The census (base 25b6e1f9)
measured the door dark: "Resumed after a deploy." appears nowhere under web/test; the resuming
triple conjunction is never graded negatively (pb809(b)/t031_history use the POSITIVE triple as a
fixture for other doors); the grace discard on the resume path is ungraded (t034_absence (c)
grades the non-resuming survival side); the corrupt ROOM-row husk is ungraded (pb942 - unmerged -
grades the SAVES table's refusal door, a different store); the restore-side speed clamp is
ungraded (pb129/pb164/pb315/pb507/pb935 grade the speed doors, not the clamp); and the
`resuming ? false` holdRoom leg is ungraded (pb809 grades the idle hold that FOLLOWS a restored
room). The sibling scan over every unmerged pb9xx branch on both remotes found pb950 owning the
takeover stale-close, pb942/pb946/pb957 owning the slot-table doors, and pb970 owning the
resume-claim lifecycle - none of them touches loadRooms' restore decision.

The pin that grades the seam is web/test/nodes/pb986_room_restore_doors.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule, and the post-run
dirty count is printed so the "dirty=0" claim is a value on the record, not a bare token.

Nine mutants, and the arm sets they must red, as measured on this pin:

  M-1-clock-conjunct-gone      the clock leg of the conjunction is gone: a resume+HELD row
                               comes back running                 -> (s986-resume-clock-door)
  M-2-seats-conjunct-gone      the seats leg is gone: a resume+running row with no seats field
                               comes back running                 -> (s986-resume-seats-door)
  M-3-marker-conjunct-gone     the marker leg is gone: a marker-less running row comes back
                               running                            -> (s986-resume-marker-door)
  M-4-grace-discard-gone       the resuming room keeps the deploy's own forfeit windows
                               -> (s986-resume-drops-grace)
  M-5-deploy-note-gone         the restored room keeps the row's stale note instead of "Resumed
                               after a deploy."                    -> (s986-resume-restore-runs)
  M-6-marker-not-spent         the restored room keeps resume:true, so a re-save writes the
                               marker back and the next restart resumes again
                                                                 -> (s986-resume-spend)
  M-7-husk-door-gone           the parse has no catch: one corrupt row takes the whole load
                               (and the table) down                -> (s986-corrupt-row-husk)
  M-8-speed-clamp-gone         the [0,6] clamp is gone: a hand-edited speed runs unclamped
                                                                 -> (s986-speed-clamp)
  M-9-resuming-room-still-held the `resuming ? false` leg is gone: a drained room comes back
                               held by its own stale roomHold     -> (s986-resume-unheld)

Every declared set is the measured set and every set is a singleton - the arms were cut so each
mutant reds exactly its named arm (M-3's two fixtures - absent and spent marker - are the same
door, so both sit in one arm; M-7's corrupt row is deleted even when the load throws, so the
later arms load a clean table and the red does not cascade). The clean tree is graded first (must
be green). "red as required" means rc != 0 AND the pin's arms are exactly the set the mutant
declares - not a token found anywhere in the output, because a battery that credits a substring
signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb986_room_restore_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb986_room_restore_doors_mutants", env_prefix="PB986")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb986_room_restore_doors.mjs"
TARGET = "web/server/rooms.mjs"

# Anchors: the rungs of loadRooms' restore decision, each unique in web/server/rooms.mjs at cut
# time (verified count==1; the battery re-checks before every mutation and refuses to guess
# otherwise). M-1/M-2/M-3 share the conjunction anchor - the three ways one line can lose a leg.
RESUMING = 'const resuming = state.resume === true && row.clock === "running" && Boolean(state.seats);'
GRACE_DISCARD = "grace: resuming ? {} : graceWindows(state.grace),"
DEPLOY_NOTE = 'note: resuming ? "Resumed after a deploy." : String(row.note || ""),'
RESUME_FIELD = "      resume: false,"
HUSK_CATCH = ('    try {\n'
              '      state = JSON.parse(row.state) || {};\n'
              '    } catch {\n'
              '      state = {};\n'
              '    }')
SPEED_CLAMP = "speed: Number.isInteger(state.speed) ? Math.min(6, Math.max(0, state.speed)) : 1,"
HOLDROOM_LEGS = "holdRoom: resuming ? false : state.roomHold === true || row.clock !== \"running\","

MUTANTS = [
    ("M-1-clock-conjunct-gone", TARGET, RESUMING,
     'const resuming = state.resume === true && Boolean(state.seats); // PB-986 M-1: the clock conjunct is gone',
     ["s986-resume-clock-door"]),
    ("M-2-seats-conjunct-gone", TARGET, RESUMING,
     'const resuming = state.resume === true && row.clock === "running"; // PB-986 M-2: the seats conjunct is gone',
     ["s986-resume-seats-door"]),
    ("M-3-marker-conjunct-gone", TARGET, RESUMING,
     'const resuming = row.clock === "running" && Boolean(state.seats); // PB-986 M-3: the marker conjunct is gone',
     ["s986-resume-marker-door"]),
    ("M-4-grace-discard-gone", TARGET, GRACE_DISCARD,
     "grace: graceWindows(state.grace), // PB-986 M-4: the resuming discard is gone",
     ["s986-resume-drops-grace"]),
    ("M-5-deploy-note-gone", TARGET, DEPLOY_NOTE,
     'note: String(row.note || ""), // PB-986 M-5: the deploy note is gone',
     ["s986-resume-restore-runs"]),
    ("M-6-marker-not-spent", TARGET, RESUME_FIELD,
     "      resume: state.resume === true, // PB-986 M-6: the marker is not spent",
     ["s986-resume-spend"]),
    ("M-7-husk-door-gone", TARGET, HUSK_CATCH,
     "    state = JSON.parse(row.state) || {}; // PB-986 M-7: the husk door is gone",
     ["s986-corrupt-row-husk"]),
    ("M-8-speed-clamp-gone", TARGET, SPEED_CLAMP,
     "speed: Number.isInteger(state.speed) ? state.speed : 1, // PB-986 M-8: the clamp is gone",
     ["s986-speed-clamp"]),
    ("M-9-resuming-room-still-held", TARGET, HOLDROOM_LEGS,
     'holdRoom: state.roomHold === true || row.clock !== "running", // PB-986 M-9: the resuming unhold is gone',
     ["s986-resume-unheld"]),
]

refuse_self_mutation("pb986_room_restore_doors_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb986_room_restore_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((s986-[a-z0-9-]+)\)", out)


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
    print("\nPB986_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())