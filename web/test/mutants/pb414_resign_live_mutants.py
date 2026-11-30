#!/usr/bin/env python3
"""PB-414 mutant battery - the resign leg has teeth, and each mutant owns its own arms.

The card is the live resign / end-of-game leg (tests/e2e/pb414-resign-live.mjs). The leg plays a
1942 war and a 1986 war to a resignation and grades 29 arms plus its own host row. A battery that
only asked "did the leg go red" would accept any breakage anywhere in the leg, so every mutant
declares the EXACT set of arm ids it must red, and every other arm must stay green:

  M-1 seat-never-reads-the-end  the seat's whole-room frame reports over=false while the match is
                                over -> the (b) family: {1942-b1,b3, 1986-b1,b3}
                                   (b2 reads winner/result, which this frame still carries; the Log
                                   line b4 rides its own frame; the server guards (c) are untouched,
                                   so b2/b4/c1-c4 stay green and the mutant owns (b) alone)
  M-2 orders-accepted-after-over  planOrder's over guard is dropped
                                -> (c) only: {1942-c2, 1986-c2}
                                   (the client guard still blocks a real click, so c1 stays green;
                                   the buy guard is a different door, so c3 stays green)

"Red as required" means rc != 0 AND the red id set EQUALS the declared set - no missing arm, no
extra arm. The clean tree is graded first and must be green.

Usage:  python3 web/test/mutants/pb414_resign_live_mutants.py [--worktree <path>] [--log <path>] [--out <dir>]
The tree must be clean before and after; each mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited - the leg starts its own server.
"""
import json
import os
import pathlib
import subprocess
import sys

WT = None
LOG = os.environ.get("PB414_LOG", "")
OUTDIR = None
rest = []
argv = sys.argv[1:]
i = 0
while i < len(argv):
    if argv[i] in ("--worktree", "--log", "--out") and i + 1 < len(argv):
        val = argv[i + 1]
        if argv[i] == "--worktree":
            WT = pathlib.Path(val).resolve()
        elif argv[i] == "--log":
            LOG = val
        else:
            OUTDIR = pathlib.Path(val).resolve()
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB414_WT", ".")).resolve()
assert WT is not None
if OUTDIR is None:
    OUTDIR = WT / "tests" / "e2e" / "pb414-mutants"

LEG = "tests/e2e/pb414-resign-live.mjs"
C_FAMILY = ["1942-c2", "1986-c2"]

MUTANTS = [
    (
        # The seat's whole-room frame is built in lobby.mjs, not from view.mjs: `over` there is read
        # straight off the match. A resignation that never reaches the SEAT's room is exactly what
        # the (b) family must catch. b4 (the Log) rides its own frame and the server's (c) guards are
        # untouched, so those stay green - which is what makes this mutant own the (b) family alone.
        "M-1-seat-never-reads-the-end",
        "web/server/lobby.mjs",
        "      over: room.match ? Boolean(room.match.over) : false,",
        "      over: false,  // MUTANT M-1: the seat's room never reads the end",
        ["1942-b1", "1942-b3", "1986-b1", "1986-b3"],
    ),
    (
        "M-2-orders-accepted-after-over",
        "web/server/move.mjs",
        "export function planOrder(match, side, pieceId, toX, toY) {\n"
        "  if (!match || !Array.isArray(match.pieces)) return { error: \"No match is running.\" };\n"
        "  if (match.over) return { error: \"This match is over.\" };",
        "export function planOrder(match, side, pieceId, toX, toY) {\n"
        "  if (!match || !Array.isArray(match.pieces)) return { error: \"No match is running.\" };\n"
        "  // MUTANT M-2: the over guard is gone, so a finished war takes orders again",
        C_FAMILY,
    ),
]


def run_leg(name):
    out = OUTDIR / name
    if out.exists():
        subprocess.run(["rm", "-rf", str(out)], check=False)
    proc = subprocess.run(
        ["node", LEG, "--out=" + str(out)],
        cwd=str(WT),
        env=dict(os.environ),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=900,
    )
    evidence = out / "pb414-resign-live.json"
    data = {}
    if evidence.exists():
        try:
            data = json.loads(evidence.read_text(encoding="utf-8"))
        except Exception as err:  # a half-written file is a leg failure, not a battery crash
            data = {"unreadable": str(err)}
    red = sorted(data.get("red") or [])
    return proc.returncode, proc.stdout, red, data, evidence


def main():
    rows = []
    logs = []

    rc, out, red, data, _ = run_leg("clean")
    rows.append(("clean tree", "PASS" if rc == 0 and not red else "FAIL(GREEN REQUIRED)", rc, red))
    logs.append("===== clean (rc=" + str(rc) + ") red=" + repr(red) + "\n" + out)

    for name, rel, old, new, declared in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out, red, data, _ = run_leg(name)
        finally:
            target.write_bytes(original)
        want = sorted(declared)
        if rc != 0 and red == want:
            verdict = "PASS(red exactly %s)" % ",".join(want)
        elif rc == 0:
            verdict = "FAIL(green)"
        else:
            verdict = "FAIL(red=%s want=%s)" % (",".join(red) or "-", ",".join(want))
        rows.append((name, verdict, rc, red))
        logs.append("===== " + name + " (rc=" + str(rc) + ") red=" + repr(red) + "\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc, red in rows:
        print(("%-" + str(width) + "s  %-64s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB414_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
