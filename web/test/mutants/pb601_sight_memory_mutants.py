#!/usr/bin/env python3
"""PB-601 mutant battery - each mutant must go red on the arm it breaks, and only that arm.

The subject is web/test/nodes/pb601_sight_memory.mjs, driven through web/test/run-one-node.mjs in
the worktree under test. No HTTP: the node builds matches in-process and ticks them with
move.advance().

  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-surface-6-passes  the surface counter is stamped at 2 (dwell 7 -> 6)            -> (b)
  M-2-sub-7-passes      a submarine is stamped at the surface value (dwell 2 -> 7)    -> (c)
  M-3-ghost-cell        a remembered piece is drawn one cell off its live position    -> (f)

Both dwell mutants are the config's two numbers, because the dwell is the arithmetic's consequence
(FUN_194c_061c :7318-7322) and nothing else in the tree types a dwell: changing the stamp is the
only way to change how many passes the counter survives.

"red as required" means rc != 0 AND the ONE_CTX_FAIL line carries that arm's own letter.

Usage:  python3 web/test/mutants/pb601_sight_memory_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb601_sight_memory_mutants", env_prefix="PB601")
ROOT_DIR = WT

NODE_FILE = "pb601_sight_memory.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
VIEW = "web/server/view.mjs"

MUTANTS = [
    (
        "M-1-surface-6-passes", CONFIG,
        '"spotState": { "surface": 1, "submarine": 6, "max": 7 }',
        '"spotState": { "surface": 2, "submarine": 6, "max": 7 }',
        ["b"],
    ),
    (
        "M-2-sub-7-passes", CONFIG,
        '"spotState": { "surface": 1, "submarine": 6, "max": 7 }',
        '"spotState": { "surface": 1, "submarine": 1, "max": 7 }',
        ["c"],
    ),
    (
        "M-3-ghost-cell", VIEW,
        "    x: unit.x,\n    y: unit.y,",
        "    x: memory ? (((Number(unit.x) - 1) % CELL_W) + CELL_W) % CELL_W : unit.x,\n    y: unit.y,",
        ["f"],
    ),
]


def subprocess_run():
    return subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb601: \(([a-f])\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    if not (ROOT_DIR / "web").is_dir():
        print("not a worktree: " + str(ROOT_DIR))
        return 64
    baseline = dirty_set()
    rows = []
    logs = []

    proc = subprocess_run()
    clean_ok = proc.returncode == 0 and "ONE_CTX_OK" in proc.stdout
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(proc.returncode) + ")", proc.returncode))
    logs.append("===== clean (rc=%d)\n%s" % (proc.returncode, proc.stdout))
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
            proc = subprocess_run()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        got = failed_arms(proc.stdout)
        ok = proc.returncode != 0 and got == arms_wanted and restored and not drift
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ")") if ok else
                     "WRONG (rc=%d arms=%s restored=%s drift=%s)" % (proc.returncode, ",".join(got), restored, drift),
                     proc.returncode))
        logs.append("===== %s (rc=%d)\n%s" % (name, proc.returncode, proc.stdout))

    print("")
    width = max(len(r[0]) for r in rows) + 2
    for name, verdict, rc in rows:
        print(name.ljust(width) + verdict)
    if LOG:
        pathlib.Path(LOG).expanduser().write_text("\n".join(logs))
        print("log: " + LOG)
    bad = [r for r in rows if not r[1].startswith(("PASS", "RED-AS-REQUIRED"))]
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
