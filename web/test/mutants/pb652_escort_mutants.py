#!/usr/bin/env python3
"""PB-652 / PB-663 / PB-664 mutant battery - the escort arm's clauses, each broken on purpose.

Subject: web/test/nodes/pb652_escort_arm.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP, no browser.

Rows:

  clean                       the untouched tree: green, ONE_CTX_OK
  M-1-escort-walks-the-route   followEscorts hands the ship the transport's whole remaining path
                              instead of a station of its own ("finds a route of its own")
                              -> arm b reds: the station is not a cell beside the cargo's landing cell
  M-2-link-not-written        orderEscort records the ship's side only and never writes the
                              transport's back-reference -> arm a reds: "the transport does not
                              carry the ship id"
  M-3-one-point-path-restored the pre-663 defect: one path point, whatever the distance, so a hull
                              sixty cells out emits ONE move event across the whole gap
                              -> arm e reds on the step
  M-4-station-aims-at-the-transport  a STOPPED cargo's station is its own cell, which no piece may
                              occupy and the planner refuses -> arm f reds: no station
  M-5-station-is-the-next-cell  the station is computed beside the cargo's NEXT cell instead of the
                              cell it lands on this round - the chase PB-664 removes
                              -> arm g reds: "not a cell beside where the cargo lands"

All anchors are the shipped lines in web/server/escort.mjs; the restored file must be byte-identical
and the worktree's dirty set must not move.

Usage:  python3 web/test/mutants/pb652_escort_mutants.py [--worktree PATH] [--log PATH]
"""
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb652_escort_mutants", env_prefix="PB652")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb652_escort_arm.mjs"
RUNNER = "web/test/run-one-node.mjs"
ESCORT = "web/server/escort.mjs"

# The station the escort is planned to (PB-664: beside the cell the cargo lands on).
CHOSEN = "      ship.path = chosen.plan.path;\n"
# The landing cell itself (PB-664: the cell the cargo ENDS the round on).
LANDING = "    const landing = walk.length ? walk[walk.length - 1] : { x: Number(transport.x), y: Number(transport.y) };\n"
# The stopped-cargo station (PB-664: the nearest free cell beside the cargo).
STOPPED = "      for (const spot of freeCellsBeside(match, transport, ship)) {\n"
LINK = (
    "  ship.escorting = transport.id;\n"
    "  transport.escortedBy = ship.id;\n"
)
NOT_BESIDE = "not a cell BESIDE the cell the cargo lands on"

MUTANTS = [
    ("M-1-escort-walks-the-route", ESCORT,
     CHOSEN,
     "      // MUTANT M-1: the escort copies the transport's route instead of taking its station\n"
     "      ship.path = Array.isArray(transport.path) ? transport.path.map((cell) => ({ ...cell })) : [];\n",
     NOT_BESIDE),
    ("M-2-link-not-written", ESCORT,
     LINK,
     "  // MUTANT M-2: only the ship's side of the link is written\n"
     "  ship.escorting = transport.id;\n",
     "does not carry the ship id"),
    ("M-4-station-aims-at-the-transport", ESCORT,
     STOPPED,
     "      // MUTANT M-4 (PB-664): the station is the transport's own cell, which no piece may occupy\n"
     "      for (const spot of [{ x: Number(transport.x), y: Number(transport.y) }]) {\n",
     "gave its escort no station"),
    ("M-3-one-point-path-restored", ESCORT,
     CHOSEN,
     "      // MUTANT M-3 (PB-663): the pre-fix one-point path, whatever the distance\n"
     "      ship.path = [{ x: chosen.plan.path[chosen.plan.path.length - 1].x,\n"
     "        y: chosen.plan.path[chosen.plan.path.length - 1].y, pace: 1 }];\n",
     "moved"),
    ("M-5-station-is-the-next-cell", ESCORT,
     LANDING,
     "    // MUTANT M-5 (PB-664): the station is beside the cargo's NEXT cell - the chase\n"
     "    const landing = { x: Number(transport.path[0].x), y: Number(transport.path[0].y) };\n",
     "not a cell beside where the cargo lands"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env={**os.environ, "OPENCHQ_DEBUG": ""},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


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

    for name, rel, old, new, want_text in MUTANTS:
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
        red_line = want_text in out
        if rc != 0 and red_line and restored and not drift:
            verdict = "PASS(red: " + want_text + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not red_line:
                reasons.append("the failure line does not carry " + repr(want_text))
            if not restored:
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
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB652_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
