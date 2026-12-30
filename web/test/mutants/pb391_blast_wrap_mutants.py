#!/usr/bin/env python3
"""PB-391 mutant battery - put the flat-X radius back and the seam arms must notice.

PB-391 made inSquare wrap-aware on the port's cylinder (board.mjs: "Cell grid. X wraps, Y does
not."). The defect it removes is one expression, so this battery restores exactly that expression
and runs the seam pins that read it:

  M-1  blast.mjs   |wrapDx(ax,cx)| -> |cx-ax|   (the plain, pre-PB-391 delta)
       the pin in pb231_radius_kill.mjs must red on its seam arm (the geometry itself)
       the burst in pb377_killer_sat.mjs must red on its seam arm (killer aimed at x=2)

PB-1067 dropped the third row, M-1-nuke-site-arm (pb376_nuke_effects.mjs), and the arm itself was
the defect: PB-537 moved the nuke's kill zone off inSquare onto the decoded disc (nukestrike.mjs
asks blastHits for shape "disc" and reads inDisc for sites), while this mutation flattens the wrap
inside inSquare only. pb376 reads no inSquare surface, so the pre-PB-391 delta cannot red it - the
row could only ever grade FAIL(green). Its arm key was minted against the pre-PB-537 square nuke.
The mutation body stays byte-identical; pb376's own seam block still grades the disc's wrap
geometry on the clean tree, where it belongs.

Each pin is run on the clean tree first (must be green) and again under the mutation, so a red that
was already there cannot be credited to the mutant. "red as required" means rc != 0 AND the first
reported failure carries the seam arm; the mid-map arms in the same node run before it.

Usage:  python3 pb391_blast_wrap_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and every pin runs
against a throwaway OPENCHQ_WEB_DATA so the real account database is never opened. OPENCHQ_DATA (the
extracted board) is inherited.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb391_blast_wrap_mutants", env_prefix="PB391")
BLAST = WT / "web/server/blast.mjs"
PIN = "web/test/nodes/_only.mjs"

OLD = "  return Math.abs(wrapDx(ax, cx)) <= radius && Math.abs(cy - ay) <= radius;"
NEW = "  return Math.abs(cx - ax) <= radius && Math.abs(cy - ay) <= radius;  // MUTANT M-1: X is flat again"

# (name, node file, the arm text the red must carry)
MUTANTS = [
    ("M-1-radius-geometry", "pb231_radius_kill.mjs", "seam"),
    ("M-1-killer-burst", "pb377_killer_sat.mjs", "seam"),
]


def run_pin(node):
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb391-mut-")
    proc = subprocess.run(
        ["node", PIN, node], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    for name, node, arm in MUTANTS:
        rc, out = run_pin(node)
        rows.append((name + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
        if rc != 0:
            print("the clean tree is already red for %s - the mutant proves nothing" % node)

    original = BLAST.read_bytes()
    text = original.decode("utf-8")
    if text.count(OLD) != 1:
        print("the mutant anchor was found %d times in blast.mjs - refusing to guess" % text.count(OLD))
        return 1
    BLAST.write_bytes(text.replace(OLD, NEW).encode("utf-8"))
    try:
        for name, node, arm in MUTANTS:
            rc, out = run_pin(node)
            hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
            found = bool(hit) and hit.group(1) == arm
            verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
                "green" if rc == 0 else "red without the %s arm" % arm)
            rows.append((name, verdict, rc, out))
    finally:
        BLAST.write_bytes(original)

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-26s %s%s" % (name, verdict, tail))
    mutated = [row for row in rows if not row[0].endswith("-clean")]
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(mutated), len(mutated) - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
