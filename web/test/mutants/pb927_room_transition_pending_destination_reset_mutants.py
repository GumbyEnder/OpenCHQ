#!/usr/bin/env python3
"""PB-927 mutant battery - GUARD battery (route b, ZERO product bytes): pull a layer out of the
fourth door's inertness, and the pin must red.

PB-927's subject is the verify-first verdict on `pendingDestination` - the fourth command slot
clearCommand disarms that the room handler's match-transition branch leaves armed. Unlike its three
siblings (PB-923), the destination door's only consumption path (the PB-843 branch) is gated on
`selected`, and a transition nulls `selected` before the new match's first click: the server answers
every quit / leave / new-game with `{op:"room", room:null}` on the same socket BEFORE the new room
view, and that null frame runs the PB-170 refresh, which finds no piece under a null room and
returns null. The door is inert; the base build is safe; this card ships no product bytes. The pin
that grades the two client-side layers is
web/test/nodes/pb927_room_transition_pending_destination_reset.mjs; the live leg that walks the
Quit -> New path and grades the wire is tests/e2e/pb927-pending-destination-reset-live.mjs (graded
separately, on the clean tree - a browser leg is not the mutation instrument here).

Two mutants, and the arm each one must red, as measured on this pin:

  M-1 consumption-gate-ungated      the PB-843 gate loses its `selected` guard
                                     -> (pb927-destination-consumption-not-gated) only: the
                                    selection clear is untouched.
  M-2 selection-clear-removed       `pendingDestination = null;` is dropped from the piece-selection
                                     path
                                     -> (pb927-destination-not-cleared-on-select) only: the gate is
                                    untouched.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb927_room_transition_pending_destination_reset_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore. The pin is a pure source read: no server, no store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb927_room_transition_pending_destination_reset_mutants", env_prefix="PB927")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb927_room_transition_pending_destination_reset.mjs"
TARGET = "web/public/app.js"

# Layer 1 - the PB-843 consumption gate, stated exactly as app.js carries it (unique: the arming
# read at the order dispatch carries no `selected &&` conjunct).
GATE = "if (pendingDestination && selected && String(pendingDestination) === String(selected.id)"
# Layer 2 - the piece-selection clear, 4-space indented and contiguous (unique: `selected =
# intent.piece;` appears exactly once in app.js).
SELECT_CLEAR = "selected = intent.piece;\n    pendingDestination = null;"

MUTANTS = [
    (
        "M-1-consumption-gate-ungated", TARGET, GATE,
        "if (pendingDestination && String(pendingDestination) === String(selected.id)",
        ["pb927-destination-consumption-not-gated"],
    ),
    (
        "M-2-selection-clear-removed", TARGET, SELECT_CLEAR,
        "selected = intent.piece;",
        ["pb927-destination-not-cleared-on-select"],
    ),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb927_room_transition_pending_destination_reset.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb927-[a-z0-9-]+)\)", out)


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
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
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
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB927_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())