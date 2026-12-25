#!/usr/bin/env python3
"""PB-956 mutant battery - the two PEACETIME-ONLY order doors must bite on their own arm.

The subject is web/test/nodes/pb956_peacetime_order_gates.mjs, driven through
web/test/run-one-node.mjs in the worktree under test. No HTTP: the node deals its matches
in-process. The product file mutated is web/server/move.mjs - the war gate of transferPiece
(move.mjs:666) and the war gate of setStartingDestination (move.mjs:783).

Rows (the declared red arm is the letter the node's first failing line names):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-transfer-gate-dropped      transferPiece's peace gate no longer refuses a war  -> (b)
  M-2-destination-gate-dropped   setStartingDestination's gate no longer refuses     -> (d)
  M-3-transfer-gate-forced-shut  transferPiece refuses even at peace                  -> (a)
  M-4-destination-gate-forced-shut  setStartingDestination refuses even at peace     -> (c)

Both DIRECTIONS of both gates are measured: dropping a gate reds the war arm, forcing it
shut reds the peace arm. That is what keeps the peace arms from passing by agreement - a
door that is simply closed for every call would satisfy "refused at war" on its own.

The two needles are the only two `if (!peaceActive(match)) return { error: ... }` lines in
move.mjs and each carries its own constant, so each occurs exactly once; the battery refuses
to guess if that stops being true. "red as required" means rc != 0 AND the output carries the
arm's own letter and FAIL line. The md5 of web/server/move.mjs is transcribed before and after
every mutant (read from disk) and must be byte-identical; the tree must be clean before and
after.

Usage:  python3 web/test/mutants/pb956_peacetime_order_gates_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb956_peacetime_order_gates_mutants", env_prefix="PB956")
ROOT_DIR = WT

NODE_FILE = "pb956_peacetime_order_gates.mjs"
RUNNER = "web/test/run-one-node.mjs"
MOVE = "web/server/move.mjs"

TRANSFER_GATE = "  if (!peaceActive(match)) return { error: TRANSFER_AT_WAR };\n"
DESTINATION_GATE = "  if (!peaceActive(match)) return { error: DESTINATION_AT_WAR };\n"

MUTANTS = [
    (
        "M-1-transfer-gate-dropped", MOVE,
        TRANSFER_GATE,
        "  if (false) return { error: TRANSFER_AT_WAR }; /* MUTANT M-1: a war-time transfer is let through */\n",
        ["b"],
    ),
    (
        "M-2-destination-gate-dropped", MOVE,
        DESTINATION_GATE,
        "  if (false) return { error: DESTINATION_AT_WAR }; /* MUTANT M-2: a war-time destination is let through */\n",
        ["d"],
    ),
    (
        "M-3-transfer-gate-forced-shut", MOVE,
        TRANSFER_GATE,
        "  if (true) return { error: TRANSFER_AT_WAR }; /* MUTANT M-3: the transfer door is shut even at peace */\n",
        ["a"],
    ),
    (
        "M-4-destination-gate-forced-shut", MOVE,
        DESTINATION_GATE,
        "  if (true) return { error: DESTINATION_AT_WAR }; /* MUTANT M-4: the destination door is shut even at peace */\n",
        ["c"],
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb956: \(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    if not (ROOT_DIR / "web").is_dir():
        print("not a worktree: " + str(ROOT_DIR))
        return 64
    refuse_self_mutation("pb956_peacetime_order_gates_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
    rows = []
    logs = []

    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    move_clean = md5((ROOT_DIR / MOVE).read_bytes())
    rows.append((NODE_FILE + "-clean", "PASS move.md5=" + move_clean if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc))
    logs.append("===== clean (rc=%d) move.md5=%s\n%s" % (rc, move_clean, out))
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
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ") move.md5=" + md5_before + "->" + md5_after) if ok else "WRONG (rc=%d arms=%s restored=%s md5=%s->%s drift=%s)" % (rc, ",".join(got), restored, md5_before, md5_after, drift), rc))
        logs.append("===== %s (rc=%d) move.md5 %s -> %s\n%s" % (name, rc, md5_before, md5_after, out))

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
