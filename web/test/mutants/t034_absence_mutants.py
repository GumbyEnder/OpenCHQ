#!/usr/bin/env python3
"""T-034 step 3 mutant battery - break each of the three absences and its window.

The subject is web/test/nodes/t034_absence.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. That node needs no HTTP, so no server is started here.

Rows (the declared red set is the arm letter the node's first failing line names):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-leave-never-forfeits       leave() no longer asks absenceShape()
                                 -> (a) a live two-human war is thrown away again
  M-2-setup-is-a-live-war        liveWar() stops requiring a started war
                                 -> (b) a round-0 setup is rated as an abandonment
  M-3-window-never-armed         the socket close stops calling armGrace()
                                 -> (c) a dropped seat leaves no window
  M-4-window-not-cleared         the rejoin stops clearing the window
                                 -> (d) the seat forfeits while it is standing there
  M-5-window-never-expires       graceExpired() always answers false
                                 -> (e) an expired window scores nothing
  M-6-no-contest-becomes-a-win   noContestEnd() invents a winner
                                 -> (f) both seats gone is scored as a blue win
  M-7-window-is-a-literal        graceDeadline() uses 60 s, not the config
                                 -> (i) the window is not the configured 120 s

Usage:  python3 web/test/mutants/t034_absence_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("t034_absence_mutants", env_prefix="T034ABS")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "t034_absence.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOBBY = "web/server/lobby.mjs"
FORFEIT = "web/server/forfeit.mjs"

MUTANTS = [
    (
        "M-1-leave-never-forfeits", LOBBY,
        "    if (side && absenceShape(room).kind !== \"none\") {\n",
        "    if (false && side && absenceShape(room).kind !== \"none\") { // MUTANT M-1: leaving never forfeits\n",
        ["a"],
    ),
    (
        "M-2-setup-is-a-live-war", FORFEIT,
        "  return started ? match : null;\n",
        "  return match; // MUTANT M-2: even a round-0 setup is a live war\n",
        ["b"],
    ),
    (
        "M-3-window-never-armed", LOBBY,
        "        if (seat && room.resume !== true) armGrace(room, seat);\n",
        "        // MUTANT M-3: a dropped seat opens no window\n",
        ["c"],
    ),
    (
        "M-4-window-not-cleared", LOBBY,
        "      if (clearGrace(room, backSide)) saveRoom(room);\n",
        "      if (false && clearGrace(room, backSide)) saveRoom(room); // MUTANT M-4: a rejoin keeps the window\n",
        ["d"],
    ),
    (
        "M-5-window-never-expires", FORFEIT,
        "  return Number.isFinite(due) && Number.isFinite(at) && due <= at;\n",
        "  return false; // MUTANT M-5: a window never comes up\n",
        ["e"],
    ),
    (
        "M-6-no-contest-becomes-a-win", LOBBY,
        "    room.match.winner = null;\n",
        "    room.match.winner = \"blue\"; // MUTANT M-6: the no-contest invents a winner\n",
        ["f"],
    ),
    (
        "M-7-window-is-a-literal", FORFEIT,
        "  return (Number.isFinite(at) ? at : Date.now()) + graceMs();\n",
        "  return (Number.isFinite(at) ? at : Date.now()) + 60000; // MUTANT M-7: a literal, not the config\n",
        ["i"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(__import__("os").environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    """The node throws on its first false assertion, so ONE_CTX_FAIL carries exactly one arm."""
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+\(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nT034ABS_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
