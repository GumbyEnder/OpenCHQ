#!/usr/bin/env python3
"""PB-876 mutant battery - each paradrop/air-transport seam must bite on its own arm.

The subject is web/test/nodes/pb876_paradrop_air_transport_guard.mjs, driven through
web/test/run-one-node.mjs in the worktree under test. No HTTP: the node builds matches
in-process.

Rows (the declared red arm is the letter the node's first failing line names):

  clean                           the untouched tree: green, ONE_CTX_OK
  M-1-paradrop-loss-removed       the drop pays nothing: the lever is gone               -> (d)
  M-2-tank-paradrop-allowed       the kind gate widens: a tank can drop                  -> (a)
  M-3-tank-transfer-allowed       the load gate widens: a tank can ride                  -> (a)
  M-4-paradrop-requires-entrench  the transfer's entrenchment clause leaks into the drop -> (c)
  M-5-friendly-city-drop-refused  the drop refuses a friendly city                       -> (d)

"red as required" means rc != 0 AND the first ONE_CTX_FAIL line names the arm.

M-2 and M-3 both name (a) on purpose: (a) is the kind-door arm and carries both doors - the
paradrop kind gate (M-2 reds it) and the loaded-transfer load gate (M-3 reds it). M-1 and M-5
both name (d) on purpose: (d) is the friendly-city arm and carries the drop's bill (M-1) and
the drop's target legality (M-5). The carrier-based-drop refusal and the enemy-site refusal
already live in the pb296b and pb540 batteries; this battery's mutants target the seams
pb876 adds.

Usage:  python3 web/test/mutants/pb876_paradrop_air_transport_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited; without it the node cannot mount terrain.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb876_paradrop_air_transport_mutants", env_prefix="PB876")
ROOT_DIR = WT

NODE_FILE = "pb876_paradrop_air_transport_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"

MUTANTS = [
    ("M-1-paradrop-loss-removed", AIR,
     "const loss = Math.trunc(Number((before * combat.paradropLoss).toFixed(6)));",
     "const loss = 0;", ["d"]),
    ("M-2-tank-paradrop-allowed", AIR,
     'if (piece.kind !== "infantry") return { error: "Only infantry can drop." };',
     'if (piece.kind !== "infantry" && piece.kind !== "tank") return { error: "Only infantry can drop." };', ["a"]),
    ("M-3-tank-transfer-allowed", AIR,
     'if (rider.kind !== "infantry" || rider.domain === "sea" || rider.transport === true) {',
     'if ((rider.kind !== "infantry" || rider.domain === "sea" || rider.transport === true) && rider.kind !== "tank") {', ["a"]),
    ("M-4-paradrop-requires-entrench", AIR,
     "const away = paces(plane, piece);",
     'if (piece.entrenched !== true) return { error: "The infantry must be entrenched." };\n  const away = paces(plane, piece);', ["c"]),
    ("M-5-friendly-city-drop-refused", AIR,
     "if (site && site.owner && site.owner !== side) {",
     "if (site) {", ["d"]),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb876: \(([a-z])\)", out)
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
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ")") if ok else
                   "WRONG (rc=%d arms=%s restored=%s drift=%s)" % (rc, got, restored, drift), rc))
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