#!/usr/bin/env python3
"""PB-400 mutant battery - break the quit, and one of the two pins must notice.

PB-400 (the quit answer is `room: null`, and a live intel pass dereferenced it) is graded by two
instruments, because the defect lives in two places a single pin cannot both reach:

  * web/test/nodes/pb400_quit_scan.mjs   the RULE (a pass lives in a room) and the app.js call
                                          shape. Pure, fast, no browser.
  * tests/e2e/pb400-quit-live-scan.mjs   the PAGE: arm a real pass, quit inside the sweep, and read
                                          the player's own toast. Only a page can hold a pass.

This battery breaks each claim and runs the pin that owns it:

  M-1  public/scan.mjs   scanKeepsItself keeps a pass with no room            -> node pin red
                         ("a pass cannot survive the room it was sold in")
  M-2  public/scan.mjs   the rule keeps a pass while the sweep is unfinished   -> leg red on the
                         second throw (`null.pieces`) - the two-line trap
  M-3  public/app.js     the caller guards the COMPARE with `scan && room`      -> leg red on the
                         same second throw; the node pin stays green, which is
                         exactly why the leg exists (a call-site guard is not a
                         rule, and no source-text arm should pretend to grade it)
  M-4  public/app.js     `say(message.reason)` deleted                         -> leg red on the
                         sentence arm alone (the quit that ends the match says
                         nothing)

"red as required" means rc != 0 AND the output carries the arm's own sentence (or, for M-2/M-3, the
engine's own `null.pieces` throw). The clean tree is graded first, so a red that was already there
cannot be credited to a mutant.

Usage:  python3 web/test/mutants/pb400_quit_scan_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte. The leg starts its
own server on a throwaway OPENCHQ_WEB_DATA. OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB400_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB400_WT", ".")).resolve()

NODE = "pb400_quit_scan.mjs"
LEG = "tests/e2e/pb400-quit-live-scan.mjs"
PAGES_THROW = "Cannot read properties of null (reading 'pieces')"

MUTANTS = [
    (
        "M-1-rule-keeps-a-null-room", "web/public/scan.mjs",
        "  if (!room) return false;",
        "  if (!room) return true;  // MUTANT M-1: the pass outlives the room",
        "a pass cannot survive the room it was sold in",
        "node",
    ),
    (
        "M-2-rule-sweeps-over-nothing", "web/public/scan.mjs",
        "  if (!room) return false;",
        "  if (!room) return !scanState(scan.startedAt, now, scan.boardW).done;  // MUTANT M-2",
        PAGES_THROW,
        "leg",
    ),
    (
        "M-3-call-site-guards-the-compare", "web/public/app.js",
        "      if (!scanKeepsItself(scan, room, Date.now())) {",
        "      if (scan && room && !scanKeepsItself(scan, room, Date.now())) {  // MUTANT M-3",
        PAGES_THROW,
        "leg",
    ),
    (
        "M-4-sentence-dropped", "web/public/app.js",
        "      if (message.reason) say(message.reason);",
        "      // MUTANT M-4: the quit's own sentence is dropped",
        "the seat is told it left the match",
        "leg",
    ),
]


def run_node():
    assert WT is not None
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb400-mut-")
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180,
    )
    return proc.returncode, proc.stdout


def run_leg():
    assert WT is not None
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb400-mut-leg-")
    proc = subprocess.run(
        ["node", LEG], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=400,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, ""))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    rc, out = run_leg()
    rows.append((LEG + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, ""))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % LEG)
    logs.append("===== " + LEG + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm, which in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = (run_node if which == "node" else run_leg)()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> " + which, verdict, rc, ""))
        logs.append("===== " + name + " (" + which + ", rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc, _ in rows:
        print(("%-" + str(width) + "s  %-40s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB400_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
