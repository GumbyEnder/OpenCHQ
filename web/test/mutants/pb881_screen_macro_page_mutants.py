#!/usr/bin/env python3
"""PB-881 mutant battery - one mutant per assertion of the screen-macro page wiring guard.

The claim is narrow: for every arm PB-881 pins, there is a code defect that puts the page wiring
back to a state the manual does not describe, and the pin notices it. A mutant that stays green
means the arm it targets does not exist.

Verify-first (the card's rule): pb274_macros pins the preset boxes against the served site table,
store->recall round-trips, persistence, re-store overwrite and Undo Macro at module level;
pb281_macro_fit pins recall's zoom retention and cap; pb289_resize_keep pins that the recall and
the resize read one zoom for one box; camera_zoom carries no macro ground (it imports only
render.mjs's zoom exports). This battery's rows therefore edit the PAGE wiring in app.js only -
the ground between the macros.mjs module and the keys - and cite the nodes above instead of
re-pinning them.

  M-1  (p881-key-claim)     the page stops claiming the macro gesture (classifier call refused)
  M-2  (p881-mode-rides)    the page stores a fixed background mode instead of the one on screen
  M-3  (p881-mode-rides)    recall stops restoring the stored background mode
  M-4  (p881-browser-wide)  the book opens empty every session (the localStorage read refused)
  M-5  (p881-browser-wide)  the book never rebuilds against a new site list
  M-6  (p881-empty-slot)    an empty slot is no longer announced - the divergence record's tooth:
                            the manual's "pressing that number alone would send you to the
                            pre-set window" (p.33) assumes every number has a view; the port marks
                            the empty case, and this mutant removes the marking. (PB-987 erratum:
                            this line cited p.34; the sentence ENDS on printed p.33 - layout
                            l.1332-1336, the page footered 33 under "3. SPECIAL FUNCTIONS / GAME
                            AIDS / Screen Macros"; frodo #19489/#19491 revised census. The node's
                            own L3-5 already cite this sentence as p.33 - only the battery
                            inherited the wrong page.)

Six rows against the card's floor of three. Each row reports the failing assertion LABEL, not
only its RC (the PB-880 condition-3 discipline): a mutant red for the wrong reason does not count.
Each row also records the md5 of the edited file before the edit and after the restore and
requires the restore to be byte-identical.

Usage:  python3 pb881_screen_macro_page_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb881_screen_macro_page_mutants", env_prefix="PB881")
APP = WT / "web/public/app.js"
PIN = "web/test/nodes/_only.mjs"
GRADED = "pb881_screen_macro_page.mjs"

# (name, file, old, new, the arm the red must carry, the assertion LABEL the red must carry)
MUTANTS = [
    ("M-1-key-claim-dropped", APP,
     "  const macroKey = macroKeyAction(event);",
     "  const macroKey = null; // MUTANT M-1: the page stops claiming the macro gesture",
     "(p881-key-claim)",
     "the page claims the macro gesture, prevents the browser default, and returns before its own key branches"),
    ("M-2-store-fixed-mode", APP,
     "  const saved = macroBook().store(id, view, viewMode);",
     "  const saved = macroBook().store(id, view, \"terrain\"); // MUTANT M-2: the page stores a fixed background mode instead of the one on screen",
     "(p881-mode-rides)",
     "a stored macro keeps the background mode on screen, not a fixed one"),
    ("M-3-recall-drops-mode", APP,
     "  if (got.mode !== viewMode) setViewMode(got.mode);",
     "  if (false) setViewMode(got.mode); // MUTANT M-3: recall stops restoring the stored background mode",
     "(p881-mode-rides)",
     "recall puts the stored background mode back on the canvas"),
    ("M-4-book-opens-empty", APP,
     "      get: (key) => localStorage.getItem(key),",
     "      get: (key) => null, // MUTANT M-4: the book opens empty every session",
     "(p881-browser-wide)",
     "the macro book is a browser-wide localStorage setting, not a per-session or per-seat one"),
    ("M-5-book-never-rebuilds", APP,
     "  if (macroBookCache && macroBookSites === sites) return macroBookCache;",
     "  if (macroBookCache && true) return macroBookCache; // MUTANT M-5: the book never rebuilds against a new site list",
     "(p881-browser-wide)",
     "the book rebuilds once against the site list it derives its presets from"),
    ("M-6-empty-slot-silent", APP,
     "    say(\"Macro \" + id + \" is empty: hold Alt+\" + id + \" to store the view you are on.\");",
     "    void 0; // MUTANT M-6: an empty slot is no longer announced",
     "(p881-empty-slot)",
     "an empty slot announces itself instead of sending the player to a view that was never stored"),
]


def run_pin():
    proc = subprocess.run(
        ["node", PIN, GRADED], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def main():
    refuse_self_mutation("pb881_screen_macro_page_mutants", GRADED, MUTANTS)
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out, "", "", "", ""))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm, label in MUTANTS:
        before = md5(path)
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, "", "", "", "", ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        after = md5(path)
        restored = "byte-identical" if before == after and path.read_bytes() == original else "DIFFERS"
        arms = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        arm_ok = bool(arms) and arms.group(1) == arm.strip("()")
        # Condition-3 discipline (PB-880, frodo 17983): the red must carry the expected assertion
        # LABEL, not merely the arm token - red for the wrong reason proves nothing about this arm.
        label_ok = label in out
        if rc == 0:
            verdict = "FAIL(green)"
        elif not arm_ok:
            verdict = "FAIL(red without the %s arm)" % arm
        elif not label_ok:
            verdict = "FAIL(red on the wrong label, expected %r)" % label
        else:
            verdict = "PASS(red %s: %s)" % (arm, label)
        rows.append((name, verdict, rc, out, before, after, restored, label))

    log = LOG or os.environ.get("PB881_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out, *_ in rows))

    # The card's table: mutant - edit - arm - label that failed - md5 before/after - restore
    print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
          ("mutant", "verdict", "arm", "label ok", "md5 before", "md5 after", "restore"))
    for name, verdict, rc, out, before, after, restored, label in rows:
        arm = "" if not before else next(
            (m[4] for m in MUTANTS if m[0] == name), "")
        print("%-38s %-52s %-14s %-10s %-32s %-32s %s" %
              (name, verdict[:52], arm, ("yes" if label and label in out else "n/a"),
               before or "-", after or "-", restored or "-"))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())