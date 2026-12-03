#!/usr/bin/env python3
"""PB-521 mutant battery - the cold war ends when a HUMAN presses Begin Hostilities.

Subject: web/test/nodes/pb521_coldwar_bot.mjs, driven through web/test/run-one-node.mjs with the
NODE argv shape the runner actually takes (`<repo-root> <node-file>`). No HTTP.

Rows:
  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-bot-declares      the PB-245b block is put back in the bot loop, so a bot seat calls
                        resumeWar the first tick canResume is true          -> a
                        (the exact deviation PM 12538 ruled against)
  M-2-line-dropped      the expiry transition never queues its line, so the window runs out in
                        silence                                           -> c
                        (proves arm (c) is graded by the line, not by the state)
  M-3-launch-dropped    the press no longer calls launchStartingDestinations, so a human's
                        starting destination is consumed nowhere         -> b
                        (PM 12547 s1 item 4: launch coverage is pinned)

Usage:  python3 web/test/mutants/pb521_coldwar_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb521_coldwar_mutants", env_prefix="PB521")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb521_coldwar_bot.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOBBY = "web/server/lobby.mjs"

DECLARE_BLOCK = (
    "        { const standing = peaceOf(room.match); "
    "if (standing && standing.active && standing.coldWar && standing.canResume) { "
    "const declared = resumeWar(room.match, side, room.match.round); "
    "if (declared && !declared.error) { queueEvents(room, declared.events); "
    "const launch = launchStartingDestinations(room.match); "
    "if (launch.events.length) queueEvents(room, launch.events); } } } "
    "// MUTANT M-1: the bot declares for itself\n"
)

MUTANTS = [
    (
        "M-1-bot-declares", LOBBY,
        "        let issued = [];",
        DECLARE_BLOCK + "        let issued = [];",
        ["a"],
    ),
    (
        "M-2-line-dropped", LOBBY,
        "        if (left > 0 && peaceOf(room.match).units <= 0) {",
        "        if (false && left > 0 && peaceOf(room.match).units <= 0) { // MUTANT M-2: no expiry line",
        ["c"],
    ),
    (
        "M-3-launch-dropped", LOBBY,
        "    const launch = launchStartingDestinations(room.match);\n"
        "    if (launch.events.length) queueEvents(room, launch.events);",
        "    const launch = { events: [] }; // MUTANT M-3: the press does not launch starting destinations\n"
        "    if (launch.events.length) queueEvents(room, launch.events);",
        ["b"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+([a-z]):", out)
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
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, rc, out))
    if not clean_ok:
        for name, verdict, code, body in rows:
            print("%-42s %s" % (name, verdict))
        print("\nPB521_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and before == after and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB521_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
