#!/usr/bin/env python3
"""PB-869 mutant battery - the satellite guard reds by name on each of its five cuts.

Subject: web/test/nodes/pb869_satellite_guard.mjs, driven through
web/test/run-one-node.mjs. No HTTP, no lobby: the node drives the real
tickSatellites()/buyKiller()/satelliteDistance() path on board fixtures and reads
the real config table.

Rows:
  clean                        untouched tree: green, ONE_CTX_OK
  M-1-scan-edge-wide           the scan radius opens by one cell at the Chebyshev
                               gate, so a unit one cell past the radius is exposed
                               (p.29: the radius exposes units INSIDE it).
                                                          -> PB869-scan-edge
  M-2-sub-scan-drop            the submarine clause never fires, so a submarine at
                               the scan edge is exposed like any other unit
                               (p.29 L326/L329/L936: submarines are always hidden).
                                                          -> PB869-sub-edge
  M-3-kill-radius-zero         the killer's burst asks blast.mjs for radius 0, so
                               nothing inside the kill radius dies - the edge, the
                               square corner and the firer's own satellite all live
                               (p.29: the burst destroys every satellite in radius).
                                                          -> PB869-kill-edge
  M-4-burst-early              the killer's path gate leaves the burst branch, so it
                               detonates the round it is ordered instead of on
                               arrival (p.29: "it will go off only when it reaches
                               the designated destination").
                                                          -> PB869-empty-burst
  M-5-distance-wrap-drop       the cylindrical X wrap leaves satelliteDistance, so
                               the seam measures the long way round and every
                               radius measured with the export is wrong.
                                                          -> PB869-distance

Usage:  python3 web/test/mutants/pb869_satellite_guard_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import re
import subprocess
import pathlib

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb869_satellite_guard_mutants", env_prefix="PB869")

NODE_FILE = "pb869_satellite_guard.mjs"
RUNNER = "web/test/run-one-node.mjs"
SATELLITE = "web/server/satellite.mjs"
BLAST = "web/server/blast.mjs"
PRODUCTION_FILES = (SATELLITE, BLAST)

SCAN_GATE = "    if ((dx > dy ? dx : dy) > radius) continue;"
SCAN_WIDE = "    if ((dx > dy ? dx : dy) > radius + 1) continue; // MUTANT M-1: the scan edge opens by one cell"

SUB_SKIP = '    if (unit.kind === "submarine") continue;'
SUB_DROP = '    if (unit.kind === "submarine" && false) continue; // MUTANT M-2: the submarine clause never fires'

BURST_CALL = "    const hits = blastHits(listOf(match), at, { kinds: [KIND], radius: Number(killer.radius) });"
BURST_ZERO = "    const hits = blastHits(listOf(match), at, { kinds: [KIND], radius: 0 }); // MUTANT M-3: the kill radius is zeroed"

PATH_GATE = "      if (!Array.isArray(sat.path) || sat.path.length === 0) bursting.push(sat);"
PATH_DROP = "      bursting.push(sat); // MUTANT M-4: the killer bursts the round it is ordered, not on arrival"

WRAP = "  const dx = Math.min(rawX, CELL_W - rawX);"
WRAP_DROP = "  const dx = rawX; // MUTANT M-5: the cylindrical X wrap leaves the distance"

MUTANTS = [
    ("M-1-scan-edge-wide", SATELLITE, SCAN_GATE, SCAN_WIDE, "PB869-scan-edge"),
    ("M-2-sub-scan-drop", SATELLITE, SUB_SKIP, SUB_DROP, "PB869-sub-edge"),
    ("M-3-kill-radius-zero", SATELLITE, BURST_CALL, BURST_ZERO, "PB869-kill-edge"),
    ("M-4-burst-early", SATELLITE, PATH_GATE, PATH_DROP, "PB869-empty-burst"),
    ("M-5-distance-wrap-drop", SATELLITE, WRAP, WRAP_DROP, "PB869-distance"),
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
    refuse_self_mutation("pb869_satellite_guard_mutants", NODE_FILE, MUTANTS)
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