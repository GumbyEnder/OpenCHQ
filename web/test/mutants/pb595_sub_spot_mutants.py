#!/usr/bin/env python3
"""PB-595 mutant battery - one mutant per viewer class, each red on its own arm.

The subject is web/test/nodes/pb595_sub_spot.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP: the node builds matches in-process.

  clean                 the untouched tree: green, ONE_CTX_OK
  M-1-land-bound-1      the land bound is 1 instead of the exe's 2            -> (a)
  M-2-sea-bound-4       a sea viewer reads 4 instead of its own column 5     -> (b)
  M-3-sub-bound-17      a submarine viewer reads class 2's own 17, not 10    -> (c)
  M-4-air-sees-subs     an aircraft stops refusing a submarine               -> (d)

"red as required" means rc != 0 AND the output carries the arm's own letter in the FAIL line.

Usage:  python3 web/test/mutants/pb595_sub_spot_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import pathlib
import re
import sys

from _harness import battery

WT, LOG = battery("pb595_sub_spot_mutants", env_prefix="PB595")
ROOT_DIR = WT

NODE_FILE = "pb595_sub_spot.mjs"
RUNNER = "web/test/run-one-node.mjs"
VIEW = "web/server/view.mjs"

MUTANTS = [
    (
        "M-1-land-bound-1", VIEW,
        "if (!seaLike) return viewerStill && targetOrdered ? 0 : 2;",
        "if (!seaLike) return viewerStill && targetOrdered ? 0 : 1; // MUTANT M-1",
        ["a"],
    ),
    (
        "M-2-sea-bound-4", VIEW,
        "  return Number.isFinite(own) ? own : 0;",
        "  return 4; // MUTANT M-2",
        ["b"],
    ),
    (
        "M-3-sub-bound-17", VIEW,
        "if (kind === 7 && !targetOrdered) return 10;",
        "if (kind === 7 && !targetOrdered) return 17; // MUTANT M-3",
        ["c"],
    ),
    (
        "M-4-air-sees-subs", VIEW,
        "        if (unit.kind === \"submarine\") return false;",
        "        // MUTANT M-4: an aircraft reveals submarines too",
        ["d"],
    ),
]


def run_node():
    proc = subprocess_run()
    return proc


def subprocess_run():
    import os
    import subprocess
    return subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb595: \(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    import subprocess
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
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ")") if ok else "WRONG (rc=%d arms=%s restored=%s drift=%s)" % (proc.returncode, ",".join(got), restored, drift), proc.returncode))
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
