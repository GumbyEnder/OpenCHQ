#!/usr/bin/env python3
"""PB-593 mutant battery - each submarine-visibility rule must bite on its own arm.

The subject is web/test/nodes/pb593_sub_visibility.mjs, driven through web/test/run-one-node.mjs
in the worktree under test. No HTTP: the node builds matches in-process.

Rows (the declared red arm is the letter the node's first failing line names):

  clean                   the untouched tree: green, ONE_CTX_OK
  M-1-sub-always-visible  the hiding clause is gone: a still boat is drawn       -> (a)
  M-2-sub-never-visible   the hiding clause never lets a moving boat through      -> (b)
  M-3-air-sees-subs       an aircraft stops refusing a submarine                  -> (c)
  M-4-satellite-stamps    a satellite pass stops refusing a submarine             -> (c)
  M-5-dock-door-closed    the reader's own dock area stops revealing              -> (d)
  M-6-attack-not-a-door   a boat in a fight is hidden again                       -> (e)

PB-879 re-anchored M-1, M-3, M-5 and M-6 to the live text: the hiding clause now sits inline in
liveSight (view.mjs) where the old `const subHidden` binding used to be, and the aircraft clause
sits at six spaces inside the ownPieces.some() callback. Row names, intents and arms are unchanged.

"red as required" means rc != 0 AND the output carries the arm's own letter and FAIL line.

Usage:  python3 web/test/mutants/pb593_sub_visibility_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb593_sub_visibility_mutants", env_prefix="PB593")
ROOT_DIR = WT

NODE_FILE = "pb593_sub_visibility.mjs"
RUNNER = "web/test/run-one-node.mjs"
VIEW = "web/server/view.mjs"
SAT = "web/server/satellite.mjs"

SUBMASK = (
    "  if (unit.kind === \"submarine\" && !movedThisRound(unit, match) && !unit.fighting\n"
    "    && !inOwnDock(match, side, unit)) return false;\n"
)

MUTANTS = [
    (
        "M-1-sub-always-visible", VIEW,
        SUBMASK,
        "  // MUTANT M-1: every submarine is on the surface\n",
        ["a"],
    ),
    (
        "M-2-sub-never-visible", VIEW,
        "unit.kind === \"submarine\" && !movedThisRound(unit, match)",
        "unit.kind === \"submarine\" && true /* MUTANT M-2: a moved boat is still hidden */",
        ["b"],
    ),
    (
        "M-3-air-sees-subs", VIEW,
        "      if (unit.kind === \"submarine\") return false;\n",
        "      // MUTANT M-3: an aircraft reveals submarines too\n",
        ["c"],
    ),
    (
        "M-4-satellite-stamps", SAT,
        "    if (unit.kind === \"submarine\") continue;\n",
        "    // MUTANT M-4: a satellite pass stamps submarines too\n",
        ["c"],
    ),
    (
        "M-5-dock-door-closed", VIEW,
        "    && !inOwnDock(match, side, unit)) return false;\n",
        "    ) return false; // MUTANT M-5: the reader's dock area is not a door\n",
        ["d"],
    ),
    (
        "M-6-attack-not-a-door", VIEW,
        " && !unit.fighting\n    && !inOwnDock(match, side, unit)) return false;",
        "\n    && !inOwnDock(match, side, unit)) return false;"
        " // MUTANT M-6: a fighting boat is hidden",
        ["e"],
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb593: \(([a-z])\)", out)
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

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc))
    logs.append("===== clean (rc=%d)\n%s" % (rc, out))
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
        got = failed_arms(out)
        ok = rc != 0 and got == arms_wanted and restored and not drift
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ")") if ok else "WRONG (rc=%d arms=%s restored=%s drift=%s)" % (rc, ",".join(got), restored, drift), rc))
        logs.append("===== %s (rc=%d)\n%s" % (name, rc, out))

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
