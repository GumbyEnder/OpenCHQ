#!/usr/bin/env python3
"""PB-866 mutant battery - the air-missions guard reds by name on each of its four cuts.

Subject: web/test/nodes/pb866_air_missions_guard.mjs, driven through
web/test/run-one-node.mjs. No HTTP, no lobby: the node drives the real sendMission()/
transferPlane()/bomb path on the decoded board and reads the real config table.

Rows:
  clean                        untouched tree: green, ONE_CTX_OK
  M-1-transfer-carrier-drop    the carrier leaves the berth search, so a friendly
                               carrier's cell stops being an unloaded-transfer
                               destination (p.22/p.25 name it).
                                                          -> PB866-transfer-carrier
  M-2-loaded-carrier-allowed   the loaded-destination gate is dropped, so a loaded
                               transfer lands on a carrier's cell (p.25: a loaded
                               transfer lands at a city or base).
                                                          -> PB866-transfer-loaded-no-carrier
  M-3-bomb-stack-overwrite     the bomb's max(round, readyRound) base collapses to the
                               round, so the stop OVERWRITES a site's existing timer
                               instead of adding (p.25 "five additional rounds").
                                                          -> PB866-bomb-stack
  M-4-oil-get-stop             the !facility gate is dropped, so a bombed oil field
                               takes the production stop too; the stop is the
                               city/base path only (pb478's & 7 == 5 split).
                                                          -> PB866-bomb-oil-no-stop

Usage:  python3 web/test/mutants/pb866_air_missions_guard_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import re
import subprocess
import pathlib

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb866_air_missions_guard_mutants", env_prefix="PB866")

NODE_FILE = "pb866_air_missions_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"
PRODUCTION_FILES = (AIR,)

CARRIER_BERTH = 'unit.kind === "carrier" &&\n      Number(unit.x) === wx && Number(unit.y) === y,'
CARRIER_GONE = 'unit.kind === "carrier_x" &&\n      Number(unit.x) === wx && Number(unit.y) === y, // MUTANT M-1: the carrier is not a berth'

LOADED_GATE = "if (loaded && !siteOk) {"
LOADED_OPEN = "if (false) { // MUTANT M-2: a loaded transfer may land on a carrier"

STACK_BASE = "const base = Math.max(round, readyRoundOf(bombTarget));"
STACK_FLAT = "const base = round; // MUTANT M-3: the site's existing timer is overwritten"

FACILITY_GATE = "if (!facility && bomb.unreadyRounds > 0) {"
FACILITY_OPEN = "if (bomb.unreadyRounds > 0) { // MUTANT M-4: the field takes the production stop too"

MUTANTS = [
    ("M-1-transfer-carrier-drop", AIR, CARRIER_BERTH, CARRIER_GONE, "PB866-transfer-carrier"),
    ("M-2-loaded-carrier-allowed", AIR, LOADED_GATE, LOADED_OPEN, "PB866-transfer-loaded-no-carrier"),
    ("M-3-bomb-stack-overwrite", AIR, STACK_BASE, STACK_FLAT, "PB866-bomb-stack"),
    ("M-4-oil-get-stop", AIR, FACILITY_GATE, FACILITY_OPEN, "PB866-bomb-oil-no-stop"),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE_FILE], cwd=str(WT),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def md5_set():
    out = {}
    for rel in PRODUCTION_FILES:
        digest = hashlib.md5((WT / rel).read_bytes()).hexdigest()
        out[rel] = digest
    return out


def main():
    refuse_self_mutation("pb866_air_missions_guard_mutants", NODE_FILE, MUTANTS)
    baseline = dirty_set()
    md5_before = md5_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append(("clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%s)" % rc, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arm in MUTANTS:
        path = WT / rel
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d in %s)" % (text.count(old), rel), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        hit = re.search(r"ONE_CTX_FAIL [^:]+: ([A-Za-z0-9-]+)", out) or re.search(r"Error: ([A-Za-z0-9-]+)", out)
        saw = hit.group(1) if hit else "no arm tag"
        ok = rc != 0 and saw == arm
        rows.append((name, "PASS(red %s)" % arm if ok else "FAIL(%s)" % ("green" if rc == 0 else "red on %s" % saw), rc, out))

    after = dirty_set()
    md5_after = md5_set()
    restore_ok = after == baseline and md5_after == md5_before
    detail = "byte-identical" if restore_ok else "tree dirty: %s; md5 drift: %s" % (after, {k: (md5_before[k], md5_after[k]) for k in md5_before if md5_before[k] != md5_after[k]})
    rows.append(("restore", "PASS(tree %s)" % detail if restore_ok else "FAIL(%s)" % detail, 0, ""))

    if LOG:
        lines = ["md5 before: %s" % md5_before, "md5 after:  %s" % md5_after]
        lines += ["=== %s rc=%s\n%s" % (name, rc, out) for name, _, rc, out in rows]
        pathlib.Path(LOG).write_text("\n\n".join(lines))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"ONE_CTX_FAIL .*|Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-28s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    red_ok = len([row for row in rows if row[1].startswith("PASS(red")])
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), red_ok, len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())