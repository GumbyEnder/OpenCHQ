#!/usr/bin/env python3
"""PB-598 mutant battery - the dogfight's own four rounds, and the control that keeps it local.

FUN_1ac5_0dbe writes +4 at :8739 (the scramble) and FUN_1ac5_1156 writes +4 again at :8844 before
it reads the second roll. pb598_dogfight_cost.mjs grades both halves; this battery takes each half
away and requires the arm that owns it to go red.

  M-1-dogfight-write-off   the second +4 never lands -> "a dogfight costs the exe's SECOND 4 ..."
  M-2-dogfight-paid-at-range  the first write pays 8 instead of 4, so a DISTANT scramble is charged
                           the dogfight price -> the CONTROL arm on the 4 goes red

M-2 is the control mutant: without it, "8 after a dogfight" could be satisfied by a resolver that
simply charges 8 for every scramble, which is a different (wrong) rule.

"red as required" means rc != 0 AND the output carries the arm's own message. The clean tree runs
first and must be green. Every mutation is restored byte-for-byte in a finally, and the markers must
be gone afterwards.

Usage:  python3 web/test/mutants/pb598_dogfight_cost_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb598_dogfight_cost_mutants", env_prefix="PB598")

AIR_MJS = WT / "web/server/air.mjs"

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
});
console.log("ONE_CTX_OK " + file);
"""

_driver_dir = pathlib.Path(tempfile.mkdtemp(prefix="pb598-driver-"))
DRIVER = _driver_dir / "run-node.mjs"
DRIVER.write_text(DRIVER_SRC)

SECOND = "    if (intercept) scrambleAircraft(intercept.piece, round, SCRAMBLE_ROUNDS);"
SECOND_OFF = "    // MUTANT M-1: the dogfight's own 4 is off\n    if (false && intercept) scrambleAircraft(intercept.piece, round, SCRAMBLE_ROUNDS);"

FIRST = "  if (intercept) scrambleAircraft(intercept.piece, round);"
FIRST_AT_RANGE = "  // MUTANT M-2: the dogfight price is paid at range\n  if (intercept) scrambleAircraft(intercept.piece, round, SCRAMBLE_ROUNDS * 2);"

MUTANTS = [
    ("M-1-dogfight-write-off", AIR_MJS, SECOND, SECOND_OFF,
     "a dogfight costs the exe's SECOND 4"),
    ("M-2-dogfight-paid-at-range", AIR_MJS, FIRST, FIRST_AT_RANGE,
     "a scramble at range costs 4 and no more"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2")


def run_node(node):
    proc = subprocess.run(
        ["node", str(DRIVER), str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node("pb598_dogfight_cost.mjs")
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
            rc, out = run_node("pb598_dogfight_cost.mjs")
        finally:
            path.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for marker in MARKERS:
        if any(marker in path.read_text(encoding="utf-8", errors="replace")
               for path in (AIR_MJS,)):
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
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
