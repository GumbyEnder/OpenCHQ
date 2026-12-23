#!/usr/bin/env python3
"""PB-932 mutant battery - pull a welcome-transition reset out of the branch, and the pin must red.

PB-932's subject is the welcome handler's room-change branch in web/public/app.js: the reconnect's
room delivery is a `welcome` frame, never preceded by `{op:"room", room:null}` on the same socket,
so when the welcome carries a different room than the page holds (the account's own second
endpoint re-seating the shared seat during an absence), the branch must end the old match's page
state INSIDE its own braces - the log ring (PB-466), the intel pass (PB-400) and the selection,
the cursors and all four command doors through clearCommand (PB-170/923). The piece ids are
per-domain (`blue:infantry`), so an inherited selection would re-point onto the new match's
same-domain piece instead of dying. The pin that grades the branch is
web/test/nodes/pb932_welcome_room_transition_reset.mjs.

Four mutants, and the arms each one must red, as measured on this pin:

  M-1 welcome-command-disarm-removed   the clearCommand() call is dropped from the branch
                                       -> (pb932-welcome-command-not-disarmed) only: the log
                                       ring and the intel pass still end.
  M-2 welcome-log-reset-removed        `log = emptyLog();` is dropped from the branch
                                       -> (pb932-welcome-log-not-reset) only: the door disarm
                                       and the pass end still run.
  M-3 welcome-scan-end-removed         the stopIntelScan()/scan null-out block is dropped from
                                       the branch -> (pb932-welcome-scan-not-ended) only.
  M-4 resets-outside-branch            every reset moves after the branch's closing brace and
                                       becomes unconditional -> ALL THREE outside-branch arms:
                                       the handler resets them, but an unconditional reset would
                                       also take a door, the log ring or an in-progress pass on
                                       a same-room reconnect, which the PB-134 resume and the
                                       PB-135 log merge are meant to keep.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output, because
a battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb932_welcome_room_transition_reset_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore. The pin is a pure source read: no server, no store.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb932_welcome_room_transition_reset_mutants", env_prefix="PB932")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb932_welcome_room_transition_reset.mjs"
TARGET = "web/public/app.js"

# The fixed branch body, 8-space indented and contiguous: unique to the welcome handler's
# transition branch (the room handler's branch carries the same seams at different indentation
# and shape - inline pendingTool/pendingLoad/pendingMission lines, no clearCommand call).
BRANCH = (
    '      if (message.room && room && message.room.id !== room.id) {\n'
    '        log = emptyLog();\n'
    '        clearBar(msgBar);\n'
    '        // PB-466: the bar dies with the match, and the buttons follow the cleared bar.\n'
    '        syncMsgBarButtons();\n'
    '        logView.pinned = true;\n'
    '        logView.pending = 0;\n'
    '        economyView = "own";\n'
    '        if (scan) {\n'
    '          stopIntelScan();\n'
    '          scan = null;\n'
    '        }\n'
    '        clearCommand();\n'
    '      }'
)

# Every reset out of the branch and unconditional: the branch keeps its condition (empty), and
# the same statements run after its closing brace on EVERY welcome frame.
UNCONDITIONAL = (
    '      // MUTANT: every reset is unconditional - a same-room reconnect loses a door it\n'
    '      // armed, the log ring PB-135 merges back, and an in-progress intel pass.\n'
    '      if (message.room && room && message.room.id !== room.id) {\n'
    '      }\n'
    '      log = emptyLog();\n'
    '      clearBar(msgBar);\n'
    '      syncMsgBarButtons();\n'
    '      logView.pinned = true;\n'
    '      logView.pending = 0;\n'
    '      economyView = "own";\n'
    '      if (scan) {\n'
    '        stopIntelScan();\n'
    '        scan = null;\n'
    '      }\n'
    '      clearCommand();'
)

MUTANTS = [
    (
        "M-1-welcome-command-disarm-removed", TARGET,
        '        clearCommand();\n      }',
        '      }',
        ["pb932-welcome-command-not-disarmed"],
    ),
    (
        "M-2-welcome-log-reset-removed", TARGET,
        '        log = emptyLog();\n        clearBar(msgBar);',
        '        clearBar(msgBar);',
        ["pb932-welcome-log-not-reset"],
    ),
    (
        "M-3-welcome-scan-end-removed", TARGET,
        '        if (scan) {\n'
        '          stopIntelScan();\n'
        '          scan = null;\n'
        '        }\n'
        '        clearCommand();',
        '        clearCommand();',
        ["pb932-welcome-scan-not-ended"],
    ),
    (
        "M-4-resets-outside-branch", TARGET,
        BRANCH,
        UNCONDITIONAL,
        ["pb932-welcome-command-disarm-outside-branch",
         "pb932-welcome-log-reset-outside-branch",
         "pb932-welcome-scan-end-outside-branch"],
    ),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb932_welcome_room_transition_reset.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb932-[a-z0-9-]+)\)", out)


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
    print("\nPB932_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())