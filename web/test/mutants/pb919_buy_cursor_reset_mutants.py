#!/usr/bin/env python3
"""PB-919 mutant battery - pull the build-cursor reset out of the transition branch, and the pin must red.

PB-919's subject is the room handler's match-transition branch in web/public/app.js: it must clear
`buying` and `placement` INSIDE its own braces, so a quit that lands mid-arm (Buy cursor armed,
Quit, new match) cannot carry the old match's legal-cell highlights into the new map. The pin that
grades the branch is web/test/nodes/pb919_buy_cursor_reset.mjs; the live leg that walks the
playtest's exact path is tests/e2e/pb919-buy-cursor-reset-live.mjs (graded separately, on the clean
tree and on the base build - a browser leg is not the mutation instrument here).

Three mutants, and the arms each one must red, as measured on this pin:

  M-1 buying-reset-removed          `buying = null;` is dropped from the branch
                                    -> (pb919-buying-not-reset) only: placement still clears.
  M-2 placement-reset-removed       `placement = null;` is dropped from the branch
                                    -> (pb919-placement-not-reset) only: buying still clears.
  M-3 resets-outside-branch         the resets move after the branch's closing brace
                                    -> BOTH outside-branch arms: the handler clears them, but an
                                    unconditional reset would also clear a cursor the player armed
                                    mid-match on a same-match resync frame.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb919_buy_cursor_reset_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb919_buy_cursor_reset_mutants", env_prefix="PB919")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb919_buy_cursor_reset.mjs"
TARGET = "web/public/app.js"

# The fixed branch body, 8-space indented: unique to the transition branch (clearCommand and
# armTool carry the same pair at 2 spaces, the `bought` ack at 6).
RESETS = "        buying = null;\n        placement = null;"

MUTANTS = [
    (
        "M-1-buying-reset-removed", TARGET, RESETS, "        placement = null;",
        ["pb919-buying-not-reset"],
    ),
    (
        "M-2-placement-reset-removed", TARGET, RESETS, "        buying = null;",
        ["pb919-placement-not-reset"],
    ),
    (
        # PB-923 rebase: PB-923's command-door disarms grew the branch body between the cursor
        # resets and the PB-152 tail, so this anchor now spans the whole tail - the cursor resets
        # leave the branch, the PB-923 block and the PB-152 lines stay verbatim, and the cursor
        # resets are re-added after the closing brace. Same mutation, same two arms.
        "M-3-resets-outside-branch", TARGET,
        '        buying = null;\n        placement = null;\n        // PB-923: the command doors are match-scoped command state the same way the cursor above\n        // is (PB-919\'s third open disclosure named these three slots as the follow-up). pendingTool\n        // (the aid/nuke picker), pendingMission (the strike/transfer/bomb/drop door) and pendingLoad\n        // (the armed loader pick) otherwise ride a Quit or a room-switch into the next match, and\n        // the new match\'s FIRST board click spends the old match\'s command: an armed tool takes the\n        // click and is spent either way (PB-226, the click path above), and an armed mission door\n        // owns the first air click the same way. clearCommand is the same disarm an Escape or an\n        // accepted order performs in-match; a transition ends the match, so it performs it too.\n        // pendingMission returns to its declared default through the door\'s own producer (PB-193).\n        pendingTool = null;\n        pendingLoad = null;\n        pendingMission = nextDoorMode(pendingMission, "cleared");\n        // PB-152: a different room starts the economy dialogue on your own page.\n        economyView = "own";\n      }\n      room = message.room;',
        '        // PB-923: the command doors are match-scoped command state the same way the cursor above\n        // is (PB-919\'s third open disclosure named these three slots as the follow-up). pendingTool\n        // (the aid/nuke picker), pendingMission (the strike/transfer/bomb/drop door) and pendingLoad\n        // (the armed loader pick) otherwise ride a Quit or a room-switch into the next match, and\n        // the new match\'s FIRST board click spends the old match\'s command: an armed tool takes the\n        // click and is spent either way (PB-226, the click path above), and an armed mission door\n        // owns the first air click the same way. clearCommand is the same disarm an Escape or an\n        // accepted order performs in-match; a transition ends the match, so it performs it too.\n        // pendingMission returns to its declared default through the door\'s own producer (PB-193).\n        pendingTool = null;\n        pendingLoad = null;\n        pendingMission = nextDoorMode(pendingMission, "cleared");\n        // PB-152: a different room starts the economy dialogue on your own page.\n        economyView = "own";\n      }\n      // MUTANT M-3: the reset is unconditional - it clears a cursor armed mid-match too\n      buying = null;\n      placement = null;\n      room = message.room;',
        ["pb919-buying-reset-outside-branch", "pb919-placement-reset-outside-branch"],
    ),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb919_buy_cursor_reset.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb919-[a-z0-9-]+)\)", out)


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
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB919_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())