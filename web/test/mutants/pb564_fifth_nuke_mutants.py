#!/usr/bin/env python3
"""PB-564 mutant battery - move the 25 per cent level off the fifth detonation, and pb564 must red.

The port's whole rule is `pct = 5n`, so a "threshold" mutant is an off-by-one on n: the same
players' experience as a gate that starts one nuke early or one nuke late. A guard nothing can red
is a comment, and PM 13313 asks for exactly these two directions.

  M-4  the cut lands one nuke EARLY: incomeSkipPercent uses (n + 1), so the 4th detonation already
       needs 25 per cent. The witness read at four now says 25 per cent.
       -> "the 4th detonation needs 20 per cent: 25"
  M-6  the cut lands one nuke LATE: incomeSkipPercent uses (n - 1), so the 5th detonation still
       needs only 20 per cent. The witness read at four now says 15 per cent.
       -> "the 4th detonation needs 20 per cent: 15"
  M-edge  the compare flips to `roll > percent`: the roll exactly equal to the level (25 at the
       5th nuke) stops paying, which the exe's `5n <= roll` does pay.
       -> "the 5th detonation pays the roll equal to its per cent"

Usage: python3 web/test/mutants/pb564_fifth_nuke_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every file is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb564_fifth_nuke_mutants", env_prefix="PB564")

NUKE = WT / "web/server/nukes.mjs"
ECON = WT / "web/server/economy.mjs"

DRIVER_SRC = """\
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(process.argv[2] || process.cwd());
const file = process.argv[3];
if (!file) {
  console.error("usage: node run-node.mjs <repo-root> <node-file>");
  process.exit(64);
}
const mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
await mod.run({
  fail: (message) => {
    throw new Error(message);
  },
  skip: (message) => {
    console.log("SKIP " + message);
    process.exit(0);
  },
});
console.log("ONE_CTX_OK " + file);
"""

_driver_dir = pathlib.Path(tempfile.mkdtemp(prefix="pb564-driver-"))
DRIVER = _driver_dir / "run-node.mjs"
DRIVER.write_text(DRIVER_SRC)

STEP = 'tunable("incomeSkipPerDetonation", FALLBACK.skipPct) * Math.max(0, Number(n) || 0)'
COMPARE = "return { paid: roll >= percent, detonated: n, percent, roll };"

MUTANTS = [
    ("M-4-the-cut-lands-early", NUKE, STEP,
     'tunable("incomeSkipPerDetonation", FALLBACK.skipPct) * (Math.max(0, Number(n) || 0) + 1) // MUTANT M-4',
     "the 4th detonation needs 20 per cent: 25"),
    ("M-6-the-cut-lands-late", NUKE, STEP,
     'tunable("incomeSkipPerDetonation", FALLBACK.skipPct) * Math.max(0, (Number(n) || 0) - 1) // MUTANT M-6',
     "the 4th detonation needs 20 per cent: 15"),
    ("M-edge-equal-roll-loses", ECON, COMPARE,
     "return { paid: roll > percent, detonated: n, percent, roll }; // MUTANT M-edge",
     "the 5th detonation pays the roll equal to its per cent"),
]

MARKERS = ("MUTANT M-4", "MUTANT M-6", "MUTANT M-edge")


def run_node():
    proc = subprocess.run(
        ["node", str(DRIVER), str(WT), "pb564_fifth_nuke_gate.mjs"], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, needle in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            path.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for marker in MARKERS:
        if any(marker in p.read_text(encoding="utf-8", errors="replace") for p in (NUKE, ECON)):
            rows.append(("M-markers-gone", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-42s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    sys.exit(0 if not bad else 1)


if __name__ == "__main__":
    main()
