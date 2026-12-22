#!/usr/bin/env python3
"""PB-568 mutant battery - take away one property of the ownerless ruin, and pb568 must red.

PM 13148 ruled the strike zeroes the WHOLE 0x1102 byte (decompiled.c 12056-12057), and bits 7:6 of
that byte are the owner (the & 0xc0 test at decompiled.c 2693). A guard nothing can red is a comment:

  M-1  keep the owner at strike (drop `site.owner = null`): the ruin still paints its regions.
       -> "a struck city's owner is null (0x1102 bits 7:6 = 0)"
  M-2  pay the capture reward on a ruin (widen economy's type 3/4 test to every city kind).
       -> "(capture) the ruin paid a capture reward"
  M-3  refuse to occupy a cleared row (skip type 0 in economy.occupy): the ruin can never be re-owned.
       -> "(capture) a blue infantry on the ownerless ruin ... did not take it

Usage: python3 web/test/mutants/pb568_ownerless_ruin_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every file is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb568_ownerless_ruin_mutants", env_prefix="PB568")

NUKE = WT / "web/server/nukestrike.mjs"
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

_driver_dir = pathlib.Path(tempfile.mkdtemp(prefix="pb568-driver-"))
DRIVER = _driver_dir / "run-node.mjs"
DRIVER.write_text(DRIVER_SRC)

# PB-909 batch-5 re-anchor: PB-707 routed the strike's owner clear through setOwner().
OWNER_LINE = "    setOwner(match, site, null);\n"
REWARD_TEST = "      if (type === 3 || type === 4) {"
KIND_LINE = "    const kind = site.kind;"

MUTANTS = [
    ("M-1-the-owner-is-kept", NUKE, OWNER_LINE,
     "    // MUTANT M-1: the owner survives the strike\n",
     "a struck city's owner is null"),
    ("M-2-a-ruin-pays-a-reward", ECON, REWARD_TEST,
     '      if (type === 3 || type === 4 || String(kind) === "city") { // MUTANT M-2',
     "the ruin paid a capture reward"),
    ("M-3-a-ruin-cannot-be-taken", ECON, KIND_LINE,
     KIND_LINE + "\n    if (siteTypeOf(site) === 0) continue; // MUTANT M-3: a cleared row is never occupied",
     "did not take it"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3")


def run_node(node):
    proc = subprocess.run(
        ["node", str(DRIVER), str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node("pb568_ownerless_ruin.mjs")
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
            rc, out = run_node("pb568_ownerless_ruin.mjs")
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
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
