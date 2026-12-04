#!/usr/bin/env python3
"""PB-576 mutant battery - take the scramble write-back away and pb576_scramble must red.

PM 13193 AC3: "Mutant: write-back off must go red." The node pins the exe rule
(FUN_1ac5_0dbe :8735-8739 -> FUN_1c0d_0cb4(plane,4) before the dogfight branch); a pin nothing
can red is a comment, so this battery disables the one call and grades the arm that should fail.

  M-1-write-back-off   the resolver still FINDS the plane, it just never scrambles it
                       -> "the plane in range is scrambled for the exe's 4"

"red as required" means rc != 0 AND the output carries the arm's own message. The clean tree runs
first and must be green. The mutation is restored byte-for-byte in a finally, and the marker must be
gone afterwards.

Usage:  python3 web/test/mutants/pb576_scramble_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb576_scramble_mutants", env_prefix="PB576")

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

_driver_dir = pathlib.Path(tempfile.mkdtemp(prefix="pb576-driver-"))
DRIVER = _driver_dir / "run-node.mjs"
DRIVER.write_text(DRIVER_SRC)

CALL = "  if (intercept) scrambleAircraft(intercept.piece, round);"
MUTANT_CALL = ("  // MUTANT M-1: the scramble write-back is off\n"
               "  if (false && intercept) scrambleAircraft(intercept.piece, round);")

MUTANTS = [
    ("M-1-write-back-off", AIR_MJS, CALL, MUTANT_CALL,
     "the plane in range is scrambled for the exe's 4"),
]

MARKERS = ("MUTANT M-1",)


def run_node(node):
    proc = subprocess.run(
        ["node", str(DRIVER), str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node("pb576_scramble.mjs")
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
            rc, out = run_node("pb576_scramble.mjs")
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
