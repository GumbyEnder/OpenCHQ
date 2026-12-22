#!/usr/bin/env python3
"""PB-903 mutant battery - one mutant per resign-door contract, six arms, six defects.

Each mutant restores a defect in ONE part of the resign door and the pin's own arm must notice
it (web/test/nodes/pb903_endgame_resign_door_guards.mjs):

  M-1-over-lock-gate   resignOp stops refusing a second resign on a finished match
  M-2-no-match-gate    resignOp stops refusing a resign from a username in no room
  M-3-layout-gate      resignOp stops refusing a resign inside a layout (pregame setup)
  M-4-winner-write     resignOp writes the resigner as the winner instead of the other side
  M-5-author-write     resignOp writes the winner's side as the resignation's author
  M-6-holds-reset      resignOp stops clearing the seat holds (the PB-134 seam)

Usage:  python3 pb903_endgame_resign_door_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and the pin runs
against a throwaway OPENCHQ_WEB_DATA so the real account database is never opened.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb903_endgame_resign_door_mutants", env_prefix="PB903")
LOBBY = WT / "web/server/lobby.mjs"
PIN = "web/test/nodes/_only.mjs"

# The resignOp head is the one unique anchor for the no-match mutant: the function signature exists
# once, so the gate below it cannot collide with the twin gates in the other ops (buyOp, setClock,
# newGameOp all carry the same two lines under their own names).
RESIGNOP_HEAD = """  function resignOp(username) {
    const room = roomFor(username);
"""

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-over-lock-gate", LOBBY,
     '    if (room.match.over) return { error: "The match is already over." };',
     '    if (false) return { error: "The match is already over." }; // MUTANT M-1: the already-over gate never fires',
     "p903-over-lock"),
    ("M-2-no-match-gate", LOBBY,
     RESIGNOP_HEAD + '    if (!room || !room.match) return { error: "You are not in a match." };',
     RESIGNOP_HEAD + '    if (false) return { error: "You are not in a match." }; // MUTANT M-2: the no-room gate never fires',
     "p903-no-match"),
    ("M-3-layout-gate", LOBBY,
     '    if (isLayoutRoom(room)) return { error: "This is a layout, not a war. Save the setup or leave it." };\n'
     '    if (room.match.over) return { error: "The match is already over." };',
     '    if (false) return { error: "This is a layout, not a war. Save the setup or leave it." }; // MUTANT M-3: the layout gate never fires\n'
     '    if (room.match.over) return { error: "The match is already over." };',
     "p903-layout"),
    ("M-4-winner-write", LOBBY,
     '    room.match.winner = other;',
     '    room.match.winner = mine; // MUTANT M-4: the winner is the resigner, not the other side',
     "p903-defeat-side"),
    ("M-5-author-write", LOBBY,
     '      kind: "resignation",\n      side: mine,',
     '      kind: "resignation",\n      side: other, // MUTANT M-5: the author is the winner, not the resigner',
     "p903-author"),
    ("M-6-holds-reset", LOBBY,
     '    // PB-134: this stop belongs to the result, not to a seat. A seat hold left over from before the\n'
     '    // resignation would make the next `run` read as "held by <seat>" over a finished match.\n'
     '    room.holds = { blue: false, red: false };',
     '    // PB-134: this stop belongs to the result, not to a seat. A seat hold left over from before the\n'
     '    // resignation would make the next `run` read as "held by <seat>" over a finished match.\n'
     '    if (false) room.holds = { blue: false, red: false }; // MUTANT M-6: the seat holds survive the resignation',
     "p903-holds-reset"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb903-mut-")
    proc = subprocess.run(
        ["node", PIN, "pb903_endgame_resign_door_guards.mjs"], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, arm in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        found = bool(hit) and hit.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = LOG
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-22s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())