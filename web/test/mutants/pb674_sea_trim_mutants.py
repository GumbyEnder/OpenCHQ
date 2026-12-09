#!/usr/bin/env python3
"""PB-674 mutant battery - one mutation per rule, each must red the named token.

Subject: web/test/nodes/pb674_sea_trim.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                     untouched tree: green, ONE_CTX_OK
  M-1-no-trim               the route keeps the tail past its own end cell
                                                                   -> PB674-trim-a
  M-2-waypoints-untrimmed   the cells are trimmed, the waypoint list is not
                                                                   -> PB674-trim-wp
  M-3-last-arrival          the trim cuts at the LAST arrival (the appended anchor), not the first
                                                                   -> PB674-trim-a
  M-4-dock-dropped          the trim keeps the cells BEFORE the dock, so the route stops short
                                                                   -> PB674-trim-a

Usage:  python3 web/test/mutants/pb674_sea_trim_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb674_sea_trim_mutants", env_prefix="PB674")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb674_sea_trim.mjs"
RUNNER = "web/test/run-one-node.mjs"
LANES = "web/server/lanes.mjs"

TRIM_HEAD = ("  const arrived = steps.findIndex((cell) => cell.x === end.x && cell.y === end.y);\n"
             "  const walked = arrived > 0 && arrived < steps.length - 1 ? steps.slice(0, arrived + 1) : steps;\n")
TRIM_NOTRIM = "  const walked = steps; // MUTANT M-1: the route keeps the tail past its own end cell\n"

WP_HEAD = "  return { steps: walked, waypoints: visited };\n"
WP_UNTRIMMED = "  return { steps: walked, waypoints: wet.slice() }; // MUTANT M-2: stale waypoint list\n"

LAST_HEAD = TRIM_HEAD
LAST_ARRIVAL = ("  const arrived = steps.map((cell) => cell.x === end.x && cell.y === end.y).lastIndexOf(true);\n"
                "  const walked = arrived > 0 && arrived < steps.length - 1 ? steps.slice(0, arrived + 1) : steps; // MUTANT M-3\n")

DOCK_HEAD = "  const walked = arrived > 0 && arrived < steps.length - 1 ? steps.slice(0, arrived + 1) : steps;\n"
DOCK_DROPPED = "  const walked = arrived > 0 && arrived < steps.length - 1 ? steps.slice(0, arrived) : steps; // MUTANT M-4\n"

MUTANTS = [
    ("M-1-no-trim", LANES, TRIM_HEAD, TRIM_NOTRIM, "PB674-trim-a"),
    ("M-2-waypoints-untrimmed", LANES, WP_HEAD, WP_UNTRIMMED, "PB674-trim-wp"),
    ("M-3-last-arrival", LANES, LAST_HEAD, LAST_ARRIVAL, "PB674-trim-a"),
    ("M-4-dock-dropped", LANES, DOCK_HEAD, DOCK_DROPPED, "PB674-trim-a"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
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

    for name, rel, old, new, marker in MUTANTS:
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
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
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
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB674_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
