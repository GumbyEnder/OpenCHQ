#!/usr/bin/env python3
"""PB-923 mutant battery - pull a command-door disarm out of the transition branch, and the pin must red.

PB-923's subject is the room handler's match-transition branch in web/public/app.js: it must disarm
`pendingTool` (the aid/nuke picker), `pendingLoad` (the armed loader pick) and `pendingMission` (the
strike/transfer/bomb/drop door, back to its declared default through nextDoorMode) INSIDE its own
braces, so a quit or a room-switch that lands mid-arm cannot carry the old match's command into the
new map - where the first board click would spend it (PB-226: an armed tool takes the click and is
spent either way). The pin that grades the branch is
web/test/nodes/pb923_room_transition_pending_reset.mjs; the live leg that walks the Quit -> New path
is tests/e2e/pb923-pending-command-reset-live.mjs (graded separately, on the clean tree and on the
base build - a browser leg is not the mutation instrument here).

Four mutants, and the arms each one must red, as measured on this pin:

  M-1 pending-tool-reset-removed     `pendingTool = null;` is dropped from the branch
                                     -> (pb923-pending-tool-not-reset) only: load and mission still disarm.
  M-2 pending-load-reset-removed     `pendingLoad = null;` is dropped from the branch
                                     -> (pb923-pending-load-not-reset) only: tool and mission still disarm.
  M-3 pending-mission-reset-removed  the nextDoorMode(..., "cleared") line is dropped from the branch
                                     -> (pb923-pending-mission-not-reset) only: tool and load still disarm.
  M-4 disarms-outside-branch         the three disarms move after the branch's closing brace
                                     -> ALL THREE outside-branch arms: the handler disarms them, but an
                                    unconditional disarm would also clear a door the player armed
                                    mid-match on a same-match resync frame.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb923_room_transition_pending_reset_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore. The pin is a pure source read: no server, no store.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb923_room_transition_pending_reset_mutants", env_prefix="PB923")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb923_room_transition_pending_reset.mjs"
TARGET = "web/public/app.js"

# The fixed branch body, 8-space indented and contiguous: unique to the transition branch
# (clearCommand carries the same three disarms at 2 spaces with comments between them, and the
# click path's consumption sites are not in the room handler at all).
RESETS = (
    '        pendingTool = null;\n'
    '        pendingLoad = null;\n'
    '        pendingMission = nextDoorMode(pendingMission, "cleared");'
)

MUTANTS = [
    (
        "M-1-pending-tool-reset-removed", TARGET, RESETS,
        '        pendingLoad = null;\n'
        '        pendingMission = nextDoorMode(pendingMission, "cleared");',
        ["pb923-pending-tool-not-reset"],
    ),
    (
        "M-2-pending-load-reset-removed", TARGET, RESETS,
        '        pendingTool = null;\n'
        '        pendingMission = nextDoorMode(pendingMission, "cleared");',
        ["pb923-pending-load-not-reset"],
    ),
    (
        "M-3-pending-mission-reset-removed", TARGET, RESETS,
        '        pendingTool = null;\n'
        '        pendingLoad = null;',
        ["pb923-pending-mission-not-reset"],
    ),
    (
        "M-4-disarms-outside-branch", TARGET,
        RESETS + "\n        // PB-152: a different room starts the economy dialogue on your own page.\n"
        '        economyView = "own";\n      }\n      room = message.room;',
        '        // PB-152: a different room starts the economy dialogue on your own page.\n'
        '        economyView = "own";\n      }\n'
        "      // MUTANT M-4: the disarms are unconditional - they clear a door armed mid-match too\n"
        '      pendingTool = null;\n'
        '      pendingLoad = null;\n'
        '      pendingMission = nextDoorMode(pendingMission, "cleared");\n'
        "      room = message.room;",
        ["pb923-pending-tool-reset-outside-branch",
         "pb923-pending-load-reset-outside-branch",
         "pb923-pending-mission-reset-outside-branch"],
    ),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb923_room_transition_pending_reset.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb923-[a-z0-9-]+)\)", out)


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
    print("\nPB923_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())