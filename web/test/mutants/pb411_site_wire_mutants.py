#!/usr/bin/env python3
"""PB-411 mutant battery - put the spread back, and the seat-wire pin must red.

PB-411's subject is the seat's site table: an explicit field list instead of `{ ...site }`, so a
server-side bookkeeping marker (PB-194's `oilCutRound`) cannot reach either seat by being written.
web/test/nodes/pb411_site_wire_keys.mjs owns the arms. Two mutants, each owning a different arm:

  M-1 the-spread-returns      the seat view goes back to `{ ...site }`           -> (b) red,
                              while the key set and the values are untouched, so (c)/(d) stay GREEN
  M-2 a-field-falls-off-wire  siteKind is dropped from the field list            -> (d) red,
                              the marker arm (b) stays GREEN because nothing leaked

That split is the point: (b) is "a marker escaped", (d) is "the page lost a field". A battery where
both mutants red both arms could not tell those two apart.

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first.

Usage:  python3 web/test/mutants/pb411_site_wire_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte. OPENCHQ_DATA (the
extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB411_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB411_WT", ".")).resolve()
if not (WT / "web").is_dir():
    print("not a worktree: " + str(WT))
    sys.exit(64)

NODE = "pb411_site_wire_keys.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-the-spread-returns", "web/server/view.mjs",
        "    .map((site) => siteOnTheWire(site));",
        "    .map((site) => ({ ...site }));  // MUTANT M-1: the spread returns",
        "(b) blue's view carries oilCutRound",
    ),
    (
        "M-2-a-field-falls-off-the-wire", "web/server/view.mjs",
        '  "id", "name", "x", "y", "country_id", "country", "kind", "type", "siteKind", "region", "port",',
        '  "id", "name", "x", "y", "country_id", "country", "kind", "type", "region", "port",  // MUTANT M-2: siteKind off the wire',
        "(d) ",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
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
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB411_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
