#!/usr/bin/env python3
"""PB-459 mutant battery - every seam the capture announcement stands on has a bite.

web/test/nodes/pb459_capture_wording.mjs grades the sentence the server really emits:
  (a) a city: the capturer reads "We liberated <name>" (exe_strings.txt:629), the loser "X was lost";
  (b) an oil field: "We liberated the oil field <place>", and "We liberated an oil field" with none;
  (c) an observed neutral capture still reads "X changed hands";
  (d) no line says "captured";
  (e) the string table, when OPENCHQ_DATA is present: entry 629 is "We liberated ".

Four mutants:
  M-1 took-wording        the capturer reads the port's old "took " verb          -> (a) red
  M-2 field-loses-place   the unnamed field drops its locative clause            -> (b) red
  M-3 bar-marker-dropped  the announcement stops riding the Message Bar          -> (a) red
  M-4 observer-captured   the observer's line is reworded to "was captured"      -> (c) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb459_capture_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb459_capture_mutants", env_prefix="PB459")

NODE = "pb459_capture_wording.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-took-wording", "web/server/log.mjs",
        '"We liberated " + name + where : name + " was lost" + where, null, null, null, true);',
        '"took " + name + where : name + " was lost" + where, null, null, null, true);  // MUTANT M-1',
        "(a)",
    ),
    (
        "M-2-field-loses-place", "web/server/log.mjs",
        "        const where = realName || !place ? \"\" : \" \" + place;",
        "        const where = realName ? \"\" : \"\";  // MUTANT M-2: the unnamed field loses its place clause",
        "(b)",
    ),
    (
        "M-3-bar-marker-dropped", "web/server/log.mjs",
        '"We liberated " + name + where : name + " was lost" + where, null, null, null, true);',
        '"We liberated " + name + where : name + " was lost" + where, null, null, null);  // MUTANT M-3: off the bar',
        "(a)",
    ),
    (
        "M-4-observer-captured", "web/server/log.mjs",
        'push(name + " changed hands" + where, null, null, null, true);',
        'push(name + " was captured" + where, null, null, null, true);  // MUTANT M-4',
        "(c)",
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
    print("\nPB459_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
