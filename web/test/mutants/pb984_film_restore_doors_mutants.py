#!/usr/bin/env python3
"""PB-984 mutant battery - GUARD battery for the film re-arm decision on the restore path: pull one
rung out of history.mjs's armRestoredFilm, and the pin must red by name and exactly.

PB-984's subject is where the card's domains 3+4 meet: every boot, lobby.mjs:478 hands each stored
room back to armRestoredFilm carrying the PERSISTED mid-match state, and the function decides
between closing a finished war's stranded header (PB-248 §4 iv), keeping a live room's header row
byte-for-byte while it sets the film flag, opening a header-less room's film at the round it was
interrupted on, and failing closed when the store cannot answer. The census (base 25b6e1f9)
measured the door dark: t031_lifecycle exercises the filmExists branch but with a FRESH identical
room and never reads start_state, so a door-gone startFilm repaint - "re-opening here would repaint
round 0 with a mid-match state, which is worse than the gap", the code's own words - is invisible
to every existing leg; t031_seams drives the endings but not this door; no battery anchors any of
the four lines below; the sibling scan over every unmerged pb9xx branch found armRestoredFilm only
in the inherited t031 files.

The pin that grades the seam is web/test/nodes/pb984_film_restore_doors.mjs; tests-only, zero
product bytes - every mutant mutates the product file and restores it byte-for-byte (AC3's md5
proof), and the restored md5 literal is printed on its own line before the comparison (the
restored-value nit from #19018: a match backed by a visible value, not a bare token). The header
carries the shipped sha and the pre-run dirty count per the #19283/#19284 rule, and the post-run
dirty count is printed so the "dirty=0" claim is a value on the record, not a bare token.

Four mutants, and the arm sets they must red, as measured on this pin:

  M-1-filmex-door-gone      the live re-arm falls through to startFilm, whose ON CONFLICT
                            rewrites start_state + stored_bytes  -> (s984-restore-live-keeps-row)
                                                                    + (s984-restore-control)
                                                                    + (s984-restore-error-fails-closed)
  M-2-over-branch-gone      a finished war falls through to the filmExists branch and is
                            re-armed instead of closed          -> (s984-restore-over-closes-not-rearms)
  M-3-error-fails-open      the catch sets the film flag on a store that cannot answer
                            -> (s984-restore-error-fails-closed)
  M-4-norow-branch-gone     a header-less live room gets no film and no header
                            -> (s984-restore-no-header-opens-at-round)

M-1 is the hazard mutant: it reds both arms that compare start_state/stored_bytes bytes before and
after the restore, because a repaint with the mid-match pack is never byte-identical. It also reds
the error arm, and that third red is the same hazard's second face, measured on the first run of
this battery at 7901dda: filmExists is the live path's FIRST touch of the store, so with the door
gone a store that cannot answer (no schema) is no longer asked - startFilm's ensureHistorySchema
silently repairs it and arms the film, where the contract says fail closed. The declared set is the
measured set; the overlap is real, not a fixture accident (pb983's M-1/M-4 shared an arm the same
way). M-2 and M-3 narrow the same decision tree's other ends; M-4 kills the no-row branch's two
lines. Each anchor is verified count==1 in web/server/history.mjs at run time. The clean tree is
graded first (must be green). "red as required" means rc != 0 AND the pin's arms are exactly the set
the mutant declares - not a token found anywhere in the output, because a battery that credits a
substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb984_film_restore_doors_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb984_film_restore_doors_mutants", env_prefix="PB984")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb984_film_restore_doors.mjs"
TARGET = "web/server/history.mjs"

# Anchors: the four rungs of armRestoredFilm's decision tree, each unique in web/server/history.mjs
# at cut time (verified count==1; the battery re-checks before every mutation and refuses to guess
# otherwise). M-3's anchor spans the flag line AND the warn line because `room.film = false;` also
# appears in the over branch - the span including "[history] film not re-armed" is the unique one.
FILMEX_DOOR = "    if (filmExists(room.id, handle)) {"
OVER_BRANCH = "  if (room.match.over) {"
ERROR_OPEN = "    room.film = false;\n    console.warn(`[history] film not re-armed"
NOROW_BRANCH = "    room.film = Boolean(startFilm(room, handle));\n    return room.film;"

MUTANTS = [
    ("M-1-filmex-door-gone", TARGET, FILMEX_DOOR,
     "    if (false && filmExists(room.id, handle)) { // PB-984 M-1: the filmExists door is gone",
     ["s984-restore-live-keeps-row", "s984-restore-control", "s984-restore-error-fails-closed"]),
    ("M-2-over-branch-gone", TARGET, OVER_BRANCH,
     "  if (false && room.match.over) { // PB-984 M-2: the over branch is gone",
     ["s984-restore-over-closes-not-rearms"]),
    ("M-3-error-fails-open", TARGET, ERROR_OPEN,
     "    room.film = true;\n    console.warn(`[history] film not re-armed",
     ["s984-restore-error-fails-closed"]),
    ("M-4-norow-branch-gone", TARGET, NOROW_BRANCH,
     "    // PB-984 M-4: the no-row branch is gone",
     ["s984-restore-no-header-opens-at-round"]),
]

refuse_self_mutation("pb984_film_restore_doors_mutants", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb984_film_restore_doors.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((s984-[a-z0-9-]+)\)", out)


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
    print("\nPB984_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())