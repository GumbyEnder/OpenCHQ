#!/usr/bin/env python3
"""PB-384 mutant battery - one mutant for the arm this ticket flips.

  M-1  restore the `touched.has(country_id)` filter: a nuke's aftermath moves only cities in the
       countries the blast touched, which is exactly the editorial substitution PB-384 removes.
       The pb233 a2(i) world arm must red ("no city outside the attacked countries moved").

  M-2  drop `blastCountries` from the success return: the record loses the blast's country list on
       the only path that moves a city, which is the shape bug frodo found at 10989. The a2(i)
       record arm must red.

  M-3  restore the old attribution ("the nations it hit had none left to move") at late.mjs:831:
       with the blast-country filter gone that sentence is false for every input that can still
       reach the branch. The a2(vii) word-for-word arm must red.

The node driver is INLINED here on purpose: a mutant harness must not depend on another ticket's
gate directory (/mnt/nas/host-ops/openchq/pb385/run-node.mjs) that cleaning that ticket would delete.

Usage:  python3 pb384_world_switch_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every file is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB384_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB384_WT", ".")).resolve()

AFTERMATH = WT / "web/server/aftermath.mjs"
LATE = WT / "web/server/late.mjs"

# The ctx shape run.mjs passes. `_only.mjs` calls run({}) and ownership.mjs destructures fail, so a
# bare driver turns a red into "fail is not a function" instead of naming the arm.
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

_driver_dir = pathlib.Path(tempfile.mkdtemp(prefix="pb384-driver-"))
DRIVER = _driver_dir / "run-node.mjs"
DRIVER.write_text(DRIVER_SRC)

MUTANTS = [
    ("M-1-blast-country-filter-restored", AFTERMATH,
     "    .filter((site) => site.country_id !== undefined && site.country_id !== null)\n"
     "    .filter((site) => site.owner === firer || site.owner === null || site.owner === undefined)",
     "    .filter((site) => site.country_id !== undefined && site.country_id !== null)\n"
     "    .filter((site) => touched.has(Number(site.country_id))) // MUTANT M-1: the old restriction\n"
     "    .filter((site) => site.owner === firer || site.owner === null || site.owner === undefined)",
     "no city outside the attacked countries moved"),
    ("M-2-blastcountries-dropped-on-success", AFTERMATH,
     "  return { roll, chance, first, wanted, switched, blastCountries };",
     "  return { roll, chance, first, wanted, switched }; // MUTANT M-2: the shape bug frodo found",
     "the record carries the blast's country list on the path that moved cities"),
    ("M-3-old-cause-restored", LATE,
     '          : "The strike turned no city: every city in the world is already held by the enemy or has no nation to turn.",',
     '          : "The strike turned no city: the nations it hit had none left to move.", // MUTANT M-3: the old attribution',
     "the log names the world cause: every city enemy-held"),
]


def run_node(node):
    proc = subprocess.run(
        ["node", str(DRIVER), str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node("pb233_switch.mjs")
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
            rc, out = run_node("pb233_switch.mjs")
        finally:
            path.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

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
