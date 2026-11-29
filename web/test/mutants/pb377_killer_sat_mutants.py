#!/usr/bin/env python3
"""PB-377 mutant battery - one mutant per rule of the satellite killer.

The claim is narrow: for every rule PB-377 pins there is a code defect that puts the old or the
tempting-wrong behaviour back, and the pin notices it. A mutant that stays green means the arm it
targets does not exist.

  M-1  (p1-buy)      the killer is placed AT the picked cell instead of over its launch capital
  M-2  (p5-burst)    the blast spares the firer's own side (the tempting "only the enemy's sats" read)
  M-3  (p3-flight)   it bursts as soon as it has moved one round, not on arrival
  M-4  (p4-retarget) a new in-flight destination is recorded but the old flight line is kept

Usage:  python3 pb377_killer_sat_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.

The node driver is INLINED (written to a mkdtemp at run time): a battery that depends on a helper
under another ticket's evidence directory dies the day that directory is cleaned (PB-384's lesson).
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB377_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB377_WT", ".")).resolve()

SATELLITE = WT / "web/server/satellite.mjs"
NODE = "pb377_killer_sat.mjs"

DRIVER_SRC = """// Runs ONE web/test/nodes/*.mjs with the ctx shape run.mjs passes (a real fail()).
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = path.resolve(process.argv[2] || process.cwd());
const file = process.argv[3];
const mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
await mod.run({ fail: (message) => { throw new Error(message); } });
console.log("ONE_CTX_OK " + file);
"""

# (name, file, old, new, expected arm tag)
MUTANTS = [
    ("M-1-no-launch-capital", SATELLITE,
     "    x: from.x,\n    y: from.y,",
     "    x: wx,\n    y: py, // MUTANT M-1: the pick becomes the launch cell",
     "p1-buy"),
    ("M-2-own-satellites-spared", SATELLITE,
     "blastHits(listOf(match), at, { kinds: [KIND], radius: Number(killer.radius) })",
     "blastHits(listOf(match), at, { kinds: [KIND], radius: Number(killer.radius), sides: [killer.side === \"blue\" ? \"red\" : \"blue\"] })  // MUTANT M-2",
     "p5-burst"),
    ("M-3-bursts-on-the-way", SATELLITE,
     "      if (!Array.isArray(sat.path) || sat.path.length === 0) bursting.push(sat);",
     "      if (stepped > 0) bursting.push(sat); // MUTANT M-3: fires the round it starts moving",
     "p3-flight"),
    ("M-4-retarget-ignored", SATELLITE,
     "  sat.path = path;\n  sat.pace = 1;\n  // PB-377 AC4:",
     "  if (sat.kind !== KILLER) sat.path = path; // MUTANT M-4: an in-flight killer keeps its old line\n  sat.pace = 1;\n  // PB-377 AC4:",
     "p4-retarget"),
]


def run_node(driver, node):
    proc = subprocess.run(
        ["node", driver, str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    tmp = tempfile.mkdtemp(prefix="pb377-mut-")
    driver = pathlib.Path(tmp) / "run-node.mjs"
    driver.write_text(DRIVER_SRC, encoding="utf-8")
    rows = []
    rc, out = run_node(driver, NODE)
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, tag in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(driver, NODE)
        finally:
            path.write_bytes(original)
        hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        ok = rc != 0 and bool(hit) and hit.group(1) == tag
        verdict = ("PASS(red %s)" % tag if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm (saw %s)" % (tag, hit.group(1) if hit else "none")))
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows), encoding="utf-8")
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-30s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
