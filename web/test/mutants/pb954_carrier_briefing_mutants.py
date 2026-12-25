#!/usr/bin/env python3
"""PB-954 mutant battery - the carrier-based air-readiness BRIEFING gate must bite on its own arm.

The subject is web/test/nodes/pb954_carrier_briefing_guard.mjs, driven through
web/test/run-one-node.mjs in the worktree under test. No HTTP: the node builds matches
in-process. The product file mutated is web/server/air.mjs - basedOnCarrier and the two
briefing consumers that read it (the carrierBased flag and the paradrop menu gate).

Rows (the declared red arm is the letter the node's first failing line names):

  clean                    the untouched tree: green, ONE_CTX_OK
  M-1-side-check-dropped   basedOnCarrier stops requiring a FRIENDLY carrier      -> (d)
  M-2-cell-check-dropped   basedOnCarrier stops requiring the cell to be held     -> (e)
  M-3-drop-gate-open       the paradrop menu stops excluding a carrier-based plane -> (b)
  M-4-flag-forced-false    the briefing's carrierBased flag is hardcoded false    -> (a)

Arm (c) is the control (a plane with no carrier); no mutant reddens it. M-1/M-2 attack the
predicate itself and are graded only through the briefing side - the order doors that read the
same predicate are pinned by pb296a/pb296b's own batteries, which this one does not run.

"red as required" means rc != 0 AND the output carries the arm's own letter and FAIL line.
The md5 of web/server/air.mjs is transcribed before and after every mutant (read from disk)
and must be byte-identical; the tree must be clean before and after.

Usage:  python3 web/test/mutants/pb954_carrier_briefing_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb954_carrier_briefing_mutants", env_prefix="PB954")
ROOT_DIR = WT

NODE_FILE = "pb954_carrier_briefing_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"

# basedOnCarrier's two-line callback body, unique to it: transferPlane's carrier search compares
# `Number(unit.x) === wx && Number(unit.y) === y`, not `=== at.x` / `=== at.y`.
BASED_ON_CARRIER = (
    "    (unit) => unit && unit !== plane && unit.side === side && unit.kind === \"carrier\" &&\n"
    "      Number(unit.x) === at.x && Number(unit.y) === at.y,\n"
)

MUTANTS = [
    (
        "M-1-side-check-dropped", AIR,
        BASED_ON_CARRIER,
        "    (unit) => unit && unit !== plane /* MUTANT M-1: friendly-carrier side check dropped */ && unit.kind === \"carrier\" &&\n"
        "      Number(unit.x) === at.x && Number(unit.y) === at.y,\n",
        ["d"],
    ),
    (
        "M-2-cell-check-dropped", AIR,
        BASED_ON_CARRIER,
        "    (unit) => unit && unit !== plane && unit.side === side && unit.kind === \"carrier\" &&\n"
        "      true /* MUTANT M-2: the cell equality check is dropped */,\n",
        ["e"],
    ),
    (
        "M-3-drop-gate-open", AIR,
        "          allowed: left === 0 && !basedOnCarrier(match, side, plane),\n",
        "          allowed: left === 0, /* MUTANT M-3: the carrier bar on Paradrop is dropped */\n",
        ["b"],
    ),
    (
        "M-4-flag-forced-false", AIR,
        "      carrierBased: basedOnCarrier(match, side, plane),\n",
        "      carrierBased: false, /* MUTANT M-4: the briefing never says carrier-based */\n",
        ["a"],
    ),
]


def md5(data):
    return hashlib.md5(data).hexdigest()


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb954: \(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    if not (ROOT_DIR / "web").is_dir():
        print("not a worktree: " + str(ROOT_DIR))
        return 64
    refuse_self_mutation("pb954_carrier_briefing_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
    rows = []
    logs = []

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    air_clean = md5((ROOT_DIR / AIR).read_bytes())
    rows.append((NODE_FILE + "-clean", "PASS air.md5=" + air_clean if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc))
    logs.append("===== clean (rc=%d) air.md5=%s\n%s" % (rc, air_clean, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        md5_before = md5(original)
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            md5_after = md5(target.read_bytes())
            drift = dirty_set() != baseline
        got = failed_arms(out)
        ok = rc != 0 and got == arms_wanted and restored and md5_before == md5_after and not drift
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ") air.md5=" + md5_before + "->" + md5_after) if ok else "WRONG (rc=%d arms=%s restored=%s md5=%s->%s drift=%s)" % (rc, ",".join(got), restored, md5_before, md5_after, drift), rc))
        logs.append("===== %s (rc=%d) air.md5 %s -> %s\n%s" % (name, rc, md5_before, md5_after, out))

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